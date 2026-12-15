// ============================================================================
// INVENTARIO HOJA -> SHOPIFY — La Tarta Vasca
//
// Copia a Shopify las piezas DISPONIBLES de cada sabor, tamaño y sucursal tal
// como las lleva el sistema de sucursales (pestaña Inventario, misma regla que
// invSaldos() de backend/02_invcore.js: disponible = total − res_ruta −
// res_apartado, ignorando filas ANULADO y reservas en lotes agotados).
//
// El sistema manda: Shopify solo refleja. Si en Shopify alguien mueve una
// cantidad a mano, la siguiente corrida la regresa a lo que diga el sistema.
// Un pedido en línea baja la cantidad en Shopify; registrarPedidosShopify lo
// aparta en el sistema y la siguiente corrida deja las dos iguales.
//
// No cambia "seguir vendiendo sin inventario": la tienda sigue aceptando
// pedidos sobre pedido aunque hoy no haya piezas. Solo hace reales los números.
//
// Dos modos (propiedad del script INVENTARIO_MODO):
//   REVISAR (default) — compara y avisa por correo. No escribe nada.
//   APLICAR           — además fija las cantidades en Shopify.
//
// Permisos que necesita la app de Shopify: read_inventory, write_inventory y
// read_locations (además de los de productos que ya tiene).
// ============================================================================

const MINUTOS_INVENTARIO = 5;

// Ubicación de Shopify de cada sucursal del sistema.
const UBICACION_DE_SUCURSAL = {
  "Cuajimalpa": "La Tarta Vasca",
  "Polanco": "La Tarta Vasca Polanco",
  "Bosques": "La Tarta Vasca Bosques"
};

// Las mutaciones de inventario piden la versión nueva de la API (con
// changeFromQuantity y llave de idempotencia).
const VERSION_API_INVENTARIO = "2026-10";
const RAZON_AJUSTE = "correction";
const CANTIDADES_POR_LLAMADA = 100;

// Freno: si la hoja dice que no hay NADA en ninguna sucursal pero Shopify sí
// tiene piezas, lo más probable es que la hoja se leyó mal. No se toca nada.
const MINIMO_PIEZAS_PARA_CONFIAR_EN_HOJA = 1;

// ---------------------------------------------------------------- Entradas

// Corrida manual desde el editor: manda el reporte y nunca escribe. Pide un token
// nuevo para que tome los permisos que se le acaben de dar a la app en Shopify
// (el token guardado dura 23 h y trae los permisos de cuando se emitió).
function revisarInventario() {
  CacheService.getScriptCache().remove("shopify_token");
  return sincronizarInventario_({ aplicar: false, correoSiempre: true });
}

// Interruptores desde el editor: la pantalla de Propiedades no deja editarlas
// cuando el proyecto pasa de 50 (los pedidos cerrados guardan una cada uno).
function encenderInventario() {
  PropertiesService.getScriptProperties().setProperty("INVENTARIO_MODO", "APLICAR");
  return sincronizarInventario();
}

function apagarInventario() {
  PropertiesService.getScriptProperties().setProperty("INVENTARIO_MODO", "REVISAR");
}

// La que corre el disparador. Aplica solo si INVENTARIO_MODO = APLICAR.
function sincronizarInventario() {
  const modo = String(PropertiesService.getScriptProperties().getProperty("INVENTARIO_MODO") || "REVISAR").toUpperCase();
  return sincronizarInventario_({ aplicar: modo === "APLICAR", correoSiempre: false });
}

function sincronizarInventario_(opciones) {
  const resultado = { plan: null, aplicado: 0, errores: [], frenado: null, aplico: false };
  try {
    const token = obtenerToken_();
    if (!token) throw new Error("Falta la llave de Shopify (SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET).");
    const disponible = leerDisponibleHoja_();
    const sabores = leerHoja_().sabores;
    const tienda = leerInventarioShopify_(token);
    resultado.plan = planificarInventario_(sabores, disponible, tienda);
    if (opciones.aplicar) {
      resultado.frenado = frenoInventario_(resultado.plan);
      if (!resultado.frenado) { aplicarInventario_(token, resultado.plan, resultado); resultado.aplico = true; }
    }
  } catch (e) {
    resultado.errores.push(e.message);
  }

  const texto = redactarReporteInventario_(resultado);
  Logger.log(texto);
  // Cada 5 min cambian cantidades: solo se avisa en corrida manual, error o freno.
  if (opciones.correoSiempre || resultado.errores.length || resultado.frenado) {
    MailApp.sendEmail(correoReporte_(), asuntoReporteInventario_(resultado), texto);
  }
  return resultado;
}

// ---------------------------------------------------------------- Hoja

// { "Lotus|Mediana|Polanco": 3, ... } con las piezas disponibles (nunca negativas).
function leerDisponibleHoja_() {
  const hoja = SpreadsheetApp.openById(ID_HOJA_SISTEMA).getSheetByName("Inventario");
  if (!hoja) throw new Error("No encontré la pestaña Inventario en la hoja del sistema.");
  const datos = hoja.getDataRange().getValues();
  const encabezado = datos[0];
  const col = { anul: encabezado.indexOf("estado_anul"), ruta: encabezado.indexOf("res_ruta"), apart: encabezado.indexOf("res_apartado") };
  const saldos = {};
  datos.slice(1).forEach(r => {
    if (col.anul !== -1 && r[col.anul] === "ANULADO") return;
    const llave = String(r[1]).trim() + "|" + String(r[2]).trim() + "|" + String(r[3]).trim();
    const cantidad = Number(r[5]) || 0;
    const s = saldos[llave] || (saldos[llave] = { total: 0, reservado: 0 });
    s.total += cantidad;
    if (cantidad > 0) s.reservado += (col.ruta !== -1 ? Number(r[col.ruta]) || 0 : 0) + (col.apart !== -1 ? Number(r[col.apart]) || 0 : 0);
  });
  return Object.keys(saldos).reduce((acc, llave) => {
    acc[llave] = Math.max(0, saldos[llave].total - saldos[llave].reservado);
    return acc;
  }, {});
}

// ---------------------------------------------------------------- Shopify

// { ubicaciones: { "Polanco": "gid://...Location/1" }, productos: [ { titulo, estado, etiquetas,
//   esTarjetaRegalo, variantes: { Mediana: { itemId, seguido, niveles: { <locationId>: available } } } } ] }
function leerInventarioShopify_(token) {
  const nodos = llamarShopify_(token, "query { locations(first: 20) { nodes { id name isActive } } }", {}).locations.nodes;
  const ubicaciones = {};
  Object.keys(UBICACION_DE_SUCURSAL).forEach(sucursal => {
    const ubicacion = nodos.filter(n => n.isActive && n.name.trim() === UBICACION_DE_SUCURSAL[sucursal])[0];
    if (!ubicacion) throw new Error("No encontré en Shopify la ubicación \"" + UBICACION_DE_SUCURSAL[sucursal] + "\" (" + sucursal + "). Veo: " + nodos.map(n => n.name).join(", "));
    ubicaciones[sucursal] = ubicacion.id;
  });

  const consulta = "query Inv($cursor: String) { products(first: 50, after: $cursor) { pageInfo { hasNextPage endCursor } " +
    "nodes { title status tags isGiftCard variants(first: 10) { nodes { title inventoryItem { id tracked " +
    "inventoryLevels(first: 10) { nodes { location { id } quantities(names: [\"available\"]) { quantity } } } } } } } } }";
  const productos = [];
  let cursor = null;
  do {
    const pagina = llamarShopify_(token, consulta, { cursor: cursor }).products;
    pagina.nodes.forEach(p => productos.push({
      titulo: p.title, estado: p.status, etiquetas: p.tags, esTarjetaRegalo: p.isGiftCard,
      variantes: p.variants.nodes.reduce((acc, v) => {
        acc[tamanoDeVariante_(v.title)] = {
          itemId: v.inventoryItem.id,
          seguido: v.inventoryItem.tracked,
          niveles: v.inventoryItem.inventoryLevels.nodes.reduce((n, nivel) => { n[nivel.location.id] = nivel.quantities[0].quantity; return n; }, {})
        };
        return acc;
      }, {})
    }));
    cursor = pagina.pageInfo.hasNextPage ? pagina.pageInfo.endCursor : null;
  } while (cursor);
  return { ubicaciones: ubicaciones, productos: productos };
}

// ---------------------------------------------------------------- Plan

function planificarInventario_(sabores, disponible, tienda) {
  const plan = { seguir: [], activar: [], cambios: [], sinProducto: [], piezasHoja: 0, piezasShopify: 0 };
  const vigentes = tienda.productos.filter(p => p.estado !== "ARCHIVED" && !p.esTarjetaRegalo);

  sabores.forEach(sabor => {
    const producto = buscarProducto_(sabor, vigentes);
    if (!producto) { plan.sinProducto.push(sabor); return; }
    TAMANOS_EN_LINEA.forEach(tamano => {
      const variante = producto.variantes[tamano];
      if (!variante) return;
      if (!variante.seguido) plan.seguir.push({ itemId: variante.itemId, etiqueta: sabor + " " + tamano });
      Object.keys(tienda.ubicaciones).forEach(sucursal => {
        const locationId = tienda.ubicaciones[sucursal];
        const meta = disponible[sabor + "|" + tamano + "|" + sucursal] || 0;
        const actual = variante.niveles[locationId];
        plan.piezasHoja += meta;
        const etiqueta = sabor + " " + tamano + " · " + sucursal;
        if (actual === undefined) { plan.activar.push({ itemId: variante.itemId, locationId: locationId, cantidad: meta, etiqueta: etiqueta }); return; }
        plan.piezasShopify += Math.max(0, actual);
        if (actual !== meta) plan.cambios.push({ itemId: variante.itemId, locationId: locationId, de: actual, a: meta, etiqueta: etiqueta });
      });
    });
  });
  return plan;
}

function frenoInventario_(plan) {
  if (plan.piezasHoja < MINIMO_PIEZAS_PARA_CONFIAR_EN_HOJA && plan.piezasShopify > 0) {
    return "dejar TODO en cero (la hoja no muestra ninguna pieza disponible en ninguna sucursal)";
  }
  return null;
}

// ---------------------------------------------------------------- Aplicar

function aplicarInventario_(token, plan, resultado) {
  const intentar = (descripcion, accion) => {
    try { accion(); } catch (e) { resultado.errores.push(descripcion + ": " + e.message); }
  };

  plan.seguir.forEach(s => intentar("Activar inventario de " + s.etiqueta, () => {
    mutarInventario_(token, "mutation Seguir($id: ID!, $input: InventoryItemInput!) { inventoryItemUpdate(id: $id, input: $input) { userErrors { field message } } }",
      { id: s.itemId, input: { tracked: true } }, "inventoryItemUpdate");
    resultado.aplicado++;
  }));

  plan.activar.forEach(a => intentar("Dar de alta " + a.etiqueta, () => {
    mutarInventario_(token, "mutation Activar($item: ID!, $loc: ID!, $cant: Int, $llave: String!) { inventoryActivate(inventoryItemId: $item, locationId: $loc, available: $cant) @idempotent(key: $llave) { userErrors { field message } } }",
      { item: a.itemId, loc: a.locationId, cant: a.cantidad, llave: Utilities.getUuid() }, "inventoryActivate");
    resultado.aplicado++;
  }));

  for (let i = 0; i < plan.cambios.length; i += CANTIDADES_POR_LLAMADA) {
    const lote = plan.cambios.slice(i, i + CANTIDADES_POR_LLAMADA);
    intentar("Fijar " + lote.length + " cantidades", () => {
      mutarInventario_(token, "mutation Fijar($input: InventorySetQuantitiesInput!, $llave: String!) { inventorySetQuantities(input: $input) @idempotent(key: $llave) { userErrors { field message } } }", {
        llave: Utilities.getUuid(),
        input: {
          name: "available", reason: RAZON_AJUSTE,
          // changeFromQuantity: si alguien vendió en este instante, Shopify rechaza y la
          // siguiente corrida lo vuelve a intentar con el número nuevo.
          quantities: lote.map(c => ({ inventoryItemId: c.itemId, locationId: c.locationId, quantity: c.a, changeFromQuantity: c.de }))
        }
      }, "inventorySetQuantities");
      resultado.aplicado += lote.length;
    });
  }
}

function mutarInventario_(token, mutacion, variables, campo) {
  const errores = llamarShopify_(token, mutacion, variables, VERSION_API_INVENTARIO)[campo].userErrors;
  if (errores && errores.length) throw new Error(errores.map(e => e.message).join("; "));
}

// ---------------------------------------------------------------- Reporte

function asuntoReporteInventario_(r) {
  if (r.errores.length) return "⚠️ Tarta Vasca — el inventario en línea tuvo errores";
  if (r.frenado) return "🛑 Tarta Vasca — el inventario en línea se frenó por seguridad";
  if (r.aplico) return "Tarta Vasca — inventario en línea actualizado (" + r.aplicado + " cambios)";
  const n = r.plan ? r.plan.cambios.length + r.plan.activar.length + r.plan.seguir.length : 0;
  return n ? "Tarta Vasca — " + n + " diferencias de inventario entre el sistema y la página" : "Tarta Vasca — el inventario de la página coincide con el sistema ✅";
}

function redactarReporteInventario_(r) {
  const seccion = (titulo, lista) => titulo + " (" + lista.length + ")\n" + (lista.length ? lista.map(x => "  • " + x).join("\n") : "  —") + "\n\n";
  let texto;
  if (r.aplico) texto = "INVENTARIO SISTEMA → PÁGINA (se aplicaron " + r.aplicado + " cambios)\n\n";
  else if (r.frenado) texto = "🛑 FRENO DE SEGURIDAD: la corrida quería " + r.frenado + ". No se cambió nada. Revisa la pestaña Inventario.\n\n";
  else texto = "REVISIÓN DE INVENTARIO SISTEMA vs PÁGINA (solo lectura, no se cambió nada)\n\n";
  if (r.errores.length) texto += seccion("Errores", r.errores);
  if (!r.plan) return texto;
  const p = r.plan;
  return texto +
    "Piezas disponibles según el sistema: " + p.piezasHoja + " · según la página hoy: " + p.piezasShopify + "\n\n" +
    seccion("Cantidades distintas (página → sistema)", p.cambios.map(c => c.etiqueta + ": " + c.de + " → " + c.a)) +
    seccion("Sucursales donde el tamaño no está dado de alta", p.activar.map(a => a.etiqueta + " (quedaría en " + a.cantidad + ")")) +
    seccion("Tamaños sin inventario activado en la página", p.seguir.map(s => s.etiqueta)) +
    seccion("Sabores activos en el sistema sin producto en la página", p.sinProducto);
}
