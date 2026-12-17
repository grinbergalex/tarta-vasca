// Hoja "Tablero en vivo": lo que lee Claude cuando Rebeca pregunta desde el celular.
// Cada pestaña es una tabla ya calculada; Claude no tiene que hacer cuentas.

function abrirTablero() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(PROP_TABLERO_ID);
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.create(NOMBRE_TABLERO);
  props.setProperty(PROP_TABLERO_ID, ss.getId());
  return ss;
}

function ponerPrimera(ss, nombre) {
  const h = ss.getSheetByName(nombre);
  if (h.getIndex() === 1) return;
  ss.setActiveSheet(h);
  ss.moveActiveSheet(1);
}

function escribirPestana(ss, nombre, filas) {
  let h = ss.getSheetByName(nombre);
  if (!h) h = ss.insertSheet(nombre);
  h.clearContents();
  if (!filas.length) return;
  const ancho = Math.max.apply(null, filas.map(f => f.length));
  const parejas = filas.map(f => f.concat(new Array(ancho - f.length).fill("")));
  h.getRange(1, 1, parejas.length, ancho).setValues(parejas);
  h.setFrozenRows(1);
}

function filasResumenDia(titulo, d) {
  const filas = [[titulo], ["Grupo", "Venta", "Piezas", "Tickets", "Ticket promedio", "Efectivo",
    "Venta " + etiquetaDiaCorta(d.comparado) + " (mismo corte)", "Cambio"]];
  GRUPOS_REPORTE.forEach(g => {
    const x = d.actual.porGrupo[g], y = d.anterior.porGrupo[g];
    filas.push([g, x.venta, x.piezas, x.tickets, Math.round(x.ticketPromedio), x.efectivo, y.venta, cambio(x.venta, y.venta).texto]);
  });
  const t = d.actual.total, u = d.anterior.total;
  filas.push(["TOTAL", t.venta, t.piezas, t.tickets, Math.round(t.ticketPromedio), t.efectivo, u.venta, cambio(t.venta, u.venta).texto]);
  filas.push(["Mostrador (Polanco+Cuajimalpa+Bosques tienda)", d.actual.mostrador.venta, d.actual.mostrador.piezas,
    d.actual.mostrador.tickets, Math.round(d.actual.mostrador.ticketPromedio), "", d.anterior.mostrador.venta,
    cambio(d.actual.mostrador.venta, d.anterior.mostrador.venta).texto]);
  return filas;
}

function filasProductos(res) {
  return [["Sabor", "Tamaño", "Piezas", "Venta"]].concat(res.productos.map(p => [p.sabor, p.tamano, p.piezas, p.venta]));
}

function productosPorSucursal(ventas, filtro) {
  const mapa = {};
  ventas.forEach(r => {
    if (!esVenta(r) || !filtro(r.partes)) return;
    const k = grupoDe(r) + "|" + r.sabor + "|" + r.tamano;
    if (!mapa[k]) mapa[k] = [grupoDe(r), r.sabor, r.tamano, 0, 0];
    mapa[k][3] += r.cantidad;
    mapa[k][4] += r.total;
  });
  return [["Grupo", "Sabor", "Tamaño", "Piezas", "Venta"]].concat(
    Object.keys(mapa).map(k => mapa[k]).sort((a, b) => b[4] - a[4]));
}

function filasPedidos(pe) {
  const filas = [["Lista", "Referencia", "Sucursal", "Canal", "Entrega", "Estado", "Origen", "Cliente", "Qué lleva"]];
  [["Para hoy", pe.paraHoy], ["Por revisar", pe.porRevisar], ["Próximos 7 días", pe.proximos], ["Sin fecha", pe.sinFecha]]
    .forEach(([nombre, lista]) => lista.forEach(p =>
      filas.push([nombre, p.referencia, p.sucursal, p.canal, p.entrega, p.estado, p.origen, p.cliente, p.piezas.join(", ")])));
  return filas;
}

function filasInventario(inv) {
  const filas = [["Sucursal", "Sabor", "Tamaño", "Piezas", "Alerta"]];
  SUCURSALES_REPORTE.forEach(s => {
    const agotados = {};
    inv[s].agotados.forEach(a => { agotados[a.sabor + "|" + a.tamano] = true; });
    inv[s].detalle.forEach(i => {
      if (i.piezas <= 0 && !agotados[i.sabor + "|" + i.tamano]) return;
      filas.push([s, i.sabor, i.tamano, i.piezas, i.piezas <= 0 ? "AGOTADO" : (i.piezas <= UMBRAL_STOCK_BAJO ? "BAJO" : "")]);
    });
    inv[s].agotados.forEach(a => {
      if (!inv[s].detalle.some(i => i.sabor === a.sabor && i.tamano === a.tamano)) filas.push([s, a.sabor, a.tamano, 0, "AGOTADO"]);
    });
  });
  // Alertas primero: el conector de Drive solo le muestra a Claude las primeras ~40 filas de cada pestaña.
  const peso = f => (f[4] === "AGOTADO" ? 0 : (f[4] === "BAJO" ? 1 : 2));
  return [filas[0]].concat(filas.slice(1).sort((a, b) => peso(a) - peso(b)));
}

// Pestaña "Resumen": todo lo importante en renglones de texto, para que Claude lo lea completo
// aunque el conector recorte las pestañas largas.
function filasResumen(hoy, ayer, ahora) {
  const L = [];
  const linea = t => L.push([t]);
  const grupos = d => GRUPOS_REPORTE.map(g => g + " " + pesos(d.actual.porGrupo[g].venta) +
    " (" + cambio(d.actual.porGrupo[g].venta, d.anterior.porGrupo[g].venta).texto + ")").join(" · ");
  linea("RESUMEN DE LA TARTA VASCA · actualizado " + Utilities.formatDate(ahora, "America/Mexico_City", "yyyy-MM-dd HH:mm") + " (hora CDMX)");
  linea("");
  linea("HOY " + hoy.dia + " hasta las " + hoy.hora + ": venta " + pesos(hoy.actual.total.venta) + " vs " + pesos(hoy.anterior.total.venta) +
    " el " + etiquetaDiaCorta(hoy.comparado) + " a la misma hora (" + cambio(hoy.actual.total.venta, hoy.anterior.total.venta).texto + "). " +
    entero(hoy.actual.mostrador.tickets) + " tickets de mostrador, ticket promedio " + pesos(hoy.actual.mostrador.ticketPromedio) +
    ", " + entero(hoy.actual.total.piezas) + " piezas, efectivo " + pesos(hoy.actual.total.efectivo) + ".");
  linea("Hoy por sucursal: " + grupos(hoy));
  linea("Hoy lo más vendido: " + (hoy.actual.productos.slice(0, 5).map(p => p.sabor + " " + p.tamano.toLowerCase() + " " + entero(p.piezas) + " pz").join(", ") || "sin ventas aún"));
  linea("");
  linea("AYER " + ayer.dia + " (día completo): venta " + pesos(ayer.actual.total.venta) + " vs " + pesos(ayer.anterior.total.venta) +
    " el " + etiquetaDiaCorta(ayer.comparado) + " (" + cambio(ayer.actual.total.venta, ayer.anterior.total.venta).texto + "). " +
    entero(ayer.actual.mostrador.tickets) + " tickets de mostrador, ticket promedio " + pesos(ayer.actual.mostrador.ticketPromedio) +
    ", " + entero(ayer.actual.total.piezas) + " piezas.");
  linea("Ayer por sucursal: " + grupos(ayer));
  linea("Ayer lo más vendido: " + ayer.actual.productos.slice(0, 5).map(p => p.sabor + " " + p.tamano.toLowerCase() + " " + entero(p.piezas) + " pz").join(", "));
  linea("Ayer por forma de pago: " + Object.keys(ayer.actual.porMetodo).map(m => m + " " + pesos(ayer.actual.porMetodo[m])).join(" · "));
  if (ayer.mermas.length) linea("Mermas de ayer: " + ayer.mermas.map(m => m.sucursal + " " + entero(m.piezas) + " " + m.sabor + " " + m.tamano.toLowerCase()).join(", "));
  if (ayer.cortesias.length) linea("Cortesías de ayer: " + entero(ayer.cortesias.reduce((s, c) => s + c.piezas, 0)) + " piezas a $0");
  linea("");
  const m = hoy.mes;
  linea("MES " + m.nombreMes + " (1 al " + m.dia + "): venta " + pesos(m.actual.total.venta) + ", " + entero(m.actual.total.piezas) + " piezas. " +
    "Al cierre de ayer " + pesos(m.completo.total.venta) + " vs " + pesos(m.anterior.total.venta) + " en los mismos días de " + m.nombreMesAnterior +
    " (" + cambio(m.completo.total.venta, m.anterior.total.venta).texto + "). Si sigue el ritmo cierra en " + pesos(m.proyeccion) +
    "; " + m.nombreMesAnterior + " cerró en " + pesos(m.anteriorCompleto.total.venta) + ".");
  linea("Metas de piezas del mes: " + m.metasGrupo.filter(x => x.meta).map(x => x.grupo + " " + entero(x.piezas) + "/" + entero(x.meta) +
    " (" + Math.round(x.avance * 100) + "%, al ritmo " + entero(x.proyeccionPiezas) + ")").join(" · ") +
    ". Vamos en el día " + m.diasCompletos + " de " + m.totalDias + ".");
  linea("Semana pasada (lun " + ayer.semanaPasadaDesde + "): " + pesos(ayer.semanaPasada.total.venta) + ".");
  linea("");
  SUCURSALES_REPORTE.forEach(s => {
    const x = hoy.inventario[s];
    linea("INVENTARIO " + s + " (" + entero(x.total) + " piezas): agotado: " +
      (x.agotados.map(i => i.sabor + " " + i.tamano.toLowerCase()).join(", ") || "nada") +
      " · bajo: " + (x.bajos.map(i => i.sabor + " " + i.tamano.toLowerCase() + " " + i.piezas).join(", ") || "nada"));
  });
  linea("");
  const pe = hoy.pedidos, txt = p => p.referencia + " " + p.sucursal + (p.canal === "Domicilio" ? " a domicilio" : "") + ": " + p.piezas.join(", ") + (p.entrega ? " (" + p.entrega + ")" : "");
  linea("PEDIDOS para hoy: " + (pe.paraHoy.map(txt).join("; ") || "ninguno"));
  linea("Pedidos por revisar (no se registraron como entregados): " + (pe.porRevisar.map(txt).join("; ") || "ninguno"));
  linea("Pedidos próximos 7 días: " + (pe.proximos.map(txt).join("; ") || "ninguno"));
  linea("");
  linea("CAJA hoy: " + hoy.caja.map(c => c.sucursal + " " + c.estado).join(" · ") + ". Ayer: " + ayer.caja.map(c => c.sucursal + " " + c.estado).join(" · ") + ".");
  linea("");
  linea("Detalle completo en la pestaña Completo; también en las demás (Hoy, Ayer, Mes, Productos_*, Inventario, Pedidos, Caja, Dias). Reglas en Leeme.");
  return L;
}

function filasMes(m) {
  const filas = [["Concepto", "Valor"],
    ["Mes", m.nombreMes + " " + m.y], ["Días con datos", m.dia], ["Días cerrados (para el ritmo)", m.diasCompletos],
    ["Días del mes", m.totalDias], ["Venta del mes", m.actual.total.venta], ["Piezas del mes", m.actual.total.piezas],
    ["Tickets del mes", m.actual.total.tickets],
    ["Venta del mes al cierre de ayer (días cerrados)", m.completo.total.venta],
    ["Venta " + m.nombreMesAnterior + " mismos días cerrados", m.anterior.total.venta],
    ["Cambio vs " + m.nombreMesAnterior + " (días cerrados)", cambio(m.completo.total.venta, m.anterior.total.venta).texto],
    [m.nombreMesAnterior + " completo", m.anteriorCompleto.total.venta],
    ["Proyección de cierre si sigue el ritmo", Math.round(m.proyeccion)], [],
    ["Grupo", "Piezas", "Meta (piezas)", "Avance", "Proyección piezas", "Venta"]];
  m.metasGrupo.forEach(x => filas.push([x.grupo, x.piezas, x.meta, x.meta ? Math.round(x.avance * 100) + "%" : "sin meta",
    Math.round(x.proyeccionPiezas), x.venta]));
  return filas;
}

const LEEME = [
  ["Tablero en vivo de La Tarta Vasca — se llena solo cada 10 minutos (7:00 a 22:00). No editar."],
  ["Actualizado (hora CDMX):", ""],
  [],
  ["Pestaña", "Qué tiene"],
  ["Resumen", "LEER PRIMERO. Todo lo importante en texto: hoy, ayer, mes, metas, inventario, pedidos y caja."],
  ["Completo", "LA QUE DEBE LEER CLAUDE: todas las pestañas juntas. Con el conector de Google Sheets, rango Completo!A1:B60. El conector de Drive recorta el contenido."],
  ["Hoy", "Ventas de hoy hasta la hora de actualización, por sucursal, contra el mismo día de la semana pasada a la misma hora."],
  ["Ayer", "Cierre completo de ayer contra el mismo día de la semana pasada."],
  ["Productos_hoy / Productos_ayer", "Piezas y venta por sucursal, sabor y tamaño."],
  ["Mes", "Mes a la fecha, contra el mes anterior a los mismos días, proyección y metas de piezas por sucursal (pestaña Objetivos del sistema)."],
  ["Productos_mes", "Piezas y venta del mes por sucursal, sabor y tamaño."],
  ["Inventario", "Existencias actuales por sucursal. BAJO = 2 piezas o menos. AGOTADO = se vendió en los últimos 14 días y hoy hay 0."],
  ["Pedidos", "Reservas vivas: para hoy, por revisar (no se registraron como entregadas), próximos 7 días y sin fecha."],
  ["Caja", "Apertura y cierre de caja de hoy y de ayer por sucursal."],
  ["Dias", "Venta, piezas, tickets y efectivo por día y sucursal, últimos 90 días."],
  [],
  ["Reglas", "Venta = sin anuladas, sin reservas sin entregar, sin mermas y sin cortesías (regalos a $0). 'Rutas' = ventas con canal Ruta (salen de Bosques). " +
    "'Bosques' = solo su mostrador. Ticket promedio de mostrador porque una ruta se registra como un solo ticket. Montos en pesos con IVA, como se capturan."]
];

function refrescarTableroCon(fuente, ahora) {
  const hoy = armarDatos(fuente, ahora, "corte");
  const ayer = armarDatos(fuente, ahora, "manana");
  const leeme = LEEME.map(f => f.slice());
  leeme[1][1] = Utilities.formatDate(ahora, "America/Mexico_City", "yyyy-MM-dd HH:mm");
  const pestanas = [
    ["Resumen", filasResumen(hoy, ayer, ahora)],
    ["Leeme", leeme],
    ["Hoy", filasResumenDia("Hoy " + hoy.dia + " hasta las " + hoy.hora, hoy)],
    ["Ayer", filasResumenDia("Ayer " + ayer.dia + " (día completo)", ayer)],
    ["Productos_hoy", productosPorSucursal(fuente.ventas, p => p.ymd === hoy.dia)],
    ["Productos_ayer", productosPorSucursal(fuente.ventas, p => p.ymd === ayer.dia)],
    ["Mes", filasMes(hoy.mes)],
    ["Productos_mes", productosPorSucursal(fuente.ventas, p => p.y === hoy.mes.y && p.m === hoy.mes.m)],
    ["Inventario", filasInventario(hoy.inventario)],
    ["Pedidos", filasPedidos(hoy.pedidos)],
    ["Caja", [["Día", "Sucursal", "Estado", "Abrió", "Efectivo al abrir"]]
      .concat(hoy.caja.map(c => [hoy.dia, c.sucursal, c.estado, c.aperturaPor || "", c.efectivoApertura || ""]))
      .concat(ayer.caja.map(c => [ayer.dia, c.sucursal, c.estado, c.aperturaPor || "", c.efectivoApertura || ""]))],
    ["Dias", [["Fecha", "Grupo", "Venta", "Piezas", "Tickets", "Efectivo"]]
      .concat(ventasPorDia(fuente.ventas, hoy.dia, DIAS_HISTORIA_TABLERO).map(x => [x.ymd, x.grupo, x.venta, x.piezas, x.tickets, x.efectivo]))]
  ];
  const ss = abrirTablero();
  pestanas.forEach(([nombre, filas]) => escribirPestana(ss, nombre, filas));
  escribirPestana(ss, "Completo", filasCompleto(pestanas));
  ponerPrimera(ss, "Resumen");
  const sobrante = ss.getSheetByName("Hoja 1") || ss.getSheetByName("Sheet1");
  if (sobrante && ss.getSheets().length > 1) ss.deleteSheet(sobrante);
  return ss.getUrl();
}

// ---------- Todo el contenido en una sola pestaña, para Claude ----------
// Claude la lee completa de una vez con el conector de Google Sheets (rango Completo!A1:B60).
// El conector de Drive NO sirve para esto: recorta cada pestaña a ~10 filas y cada celda a ~600 letras.
// Antes era un Google Doc: reescribirlo cada 10 min lo volvió tan lento que dejó de abrir.

function filasCompleto(pestanas) {
  const filas = [["Sección", "Contenido"]];
  pestanas.forEach(([nombre, tabla]) => {
    let bloque = "";
    tabla.forEach(f => {
      const renglon = f.filter(v => v !== "" && v !== null && v !== undefined).join(" | ");
      if (!renglon) return;
      if (bloque && bloque.length + renglon.length > MAX_LETRAS_POR_CELDA) {
        filas.push([nombre, bloque]);
        bloque = "";
      }
      bloque += (bloque ? "\n" : "") + renglon;
    });
    if (bloque) filas.push([nombre, bloque]);
  });
  return filas;
}
