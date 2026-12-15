// Lee la hoja del sistema (solo lectura) y la convierte en registros simples.
// Las columnas se buscan por su encabezado, no por posición: si el sistema agrega
// columnas, esto sigue funcionando. Si falta una columna obligatoria, truena con
// un mensaje claro (y llega el aviso de error).

function leerFuente() {
  const ss = SpreadsheetApp.openById(ID_HOJA_SISTEMA);
  return {
    ventas: normalizarVentas(valoresDe(ss, "Ventas")),
    inventario: normalizarInventario(valoresDe(ss, "Inventario")),
    sesiones: normalizarSesiones(valoresDe(ss, "Caja_Sesiones")),
    objetivos: normalizarObjetivos(valoresDe(ss, "Objetivos"))
  };
}

function valoresDe(ss, nombre) {
  const h = ss.getSheetByName(nombre);
  if (!h) throw new Error("No existe la pestaña " + nombre + " en la hoja del sistema.");
  return h.getDataRange().getValues();
}

function indices(encabezados, nombres, obligatorios) {
  const idx = {};
  Object.keys(nombres).forEach(k => {
    idx[k] = encabezados.indexOf(nombres[k]);
    if (idx[k] === -1 && obligatorios.indexOf(k) !== -1) {
      throw new Error("Falta la columna \"" + nombres[k] + "\" en la hoja del sistema.");
    }
  });
  return idx;
}

function celda(fila, i) {
  return i === -1 ? "" : fila[i];
}

function texto(v) {
  return v === null || v === undefined ? "" : String(v).trim();
}

function numero(v) {
  const n = Number(v);
  return isNaN(n) ? 0 : n;
}

// Las fechas llegan como Date, como texto ISO ("2026-05-17T17:52:15.962Z") o como
// texto "14/12/2026 11:26:58" (hora de CDMX).
function aFecha(v) {
  if (v instanceof Date) return v;
  const s = texto(v);
  if (!s) return null;
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmy) {
    return new Date(Date.UTC(+dmy[3], +dmy[2] - 1, +dmy[1], +(dmy[4] || 0) - DESFASE_CDMX_HORAS, +(dmy[5] || 0), +(dmy[6] || 0)));
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

// Fecha sin hora → "YYYY-MM-DD" (para fecha de entrega y fecha de caja).
function aYmd(v) {
  if (v instanceof Date) return partesCdmx(v).ymd;
  const s = texto(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const f = aFecha(s);
  return f ? partesCdmx(f).ymd : "";
}

function normalizarVentas(datos) {
  const i = indices(datos[0], {
    id: "ID", fecha: "Fecha", sucursal: "Sucursal", sabor: "Sabor", tamano: "Tamaño", cantidad: "Cantidad",
    total: "Total", canal: "Canal", metodo: "Método Pago", cliente: "Cliente Nombre", notas: "Notas",
    anul: "estado_anul", tipo: "tipo_op", fechaEntrega: "fecha_entrega", pagos: "pagos",
    referencia: "referencia", estadoPedido: "estado_pedido", origen: "origen_pedido"
  }, ["id", "fecha", "sucursal", "sabor", "tamano", "cantidad", "total", "canal", "metodo"]);
  const out = [];
  for (let n = 1; n < datos.length; n++) {
    const f = datos[n], fecha = aFecha(celda(f, i.fecha));
    if (!f[i.id] || !fecha) continue;
    out.push({
      id: texto(f[i.id]), fecha, partes: partesCdmx(fecha),
      sucursal: texto(f[i.sucursal]), sabor: texto(f[i.sabor]), tamano: texto(f[i.tamano]),
      cantidad: numero(f[i.cantidad]), total: numero(f[i.total]),
      canal: texto(f[i.canal]), metodo: texto(f[i.metodo]), cliente: texto(celda(f, i.cliente)),
      notas: texto(celda(f, i.notas)), anul: texto(celda(f, i.anul)), tipo: texto(celda(f, i.tipo)),
      fechaEntrega: aYmd(celda(f, i.fechaEntrega)), pagos: texto(celda(f, i.pagos)),
      referencia: texto(celda(f, i.referencia)), estadoPedido: texto(celda(f, i.estadoPedido)),
      origen: texto(celda(f, i.origen))
    });
  }
  return out;
}

function normalizarInventario(datos) {
  const i = indices(datos[0], { sabor: "Sabor", tamano: "Tamaño", sucursal: "Sucursal", cantidad: "Cantidad Actual" },
    ["sabor", "tamano", "sucursal", "cantidad"]);
  return datos.slice(1).filter(f => f[0]).map(f => ({
    sabor: texto(f[i.sabor]), tamano: texto(f[i.tamano]), sucursal: texto(f[i.sucursal]), cantidad: numero(f[i.cantidad])
  }));
}

function normalizarSesiones(datos) {
  const i = indices(datos[0], {
    sucursal: "sucursal", fecha: "fecha", estado: "estado", aperturaPor: "apertura_por",
    efectivoApertura: "efectivo_fisico_ini", cierrePor: "cierre_por"
  }, ["sucursal", "fecha", "estado"]);
  return datos.slice(1).filter(f => f[0]).map(f => ({
    sucursal: texto(f[i.sucursal]), fecha: aYmd(f[i.fecha]), estado: texto(f[i.estado]),
    aperturaPor: texto(celda(f, i.aperturaPor)), efectivoApertura: numero(celda(f, i.efectivoApertura)),
    cierrePor: texto(celda(f, i.cierrePor))
  }));
}

function normalizarObjetivos(datos) {
  const i = indices(datos[0], { sucursal: "Sucursal", mes: "Mes", anio: "Año", meta: "Meta Total (uds)", activo: "Activo" },
    ["sucursal", "mes", "anio", "meta"]);
  return datos.slice(1).filter(f => f[0]).map(f => ({
    sucursal: texto(f[i.sucursal]), mes: numero(f[i.mes]), anio: numero(f[i.anio]), meta: numero(f[i.meta]),
    activo: i.activo === -1 || f[i.activo] === true || texto(f[i.activo]).toUpperCase() === "TRUE"
  }));
}
