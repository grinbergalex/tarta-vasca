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
    Object.keys(mapa).map(k => mapa[k]).sort((a, b) => a[0].localeCompare(b[0]) || b[4] - a[4]));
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
  return filas;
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
  const ss = abrirTablero();
  const hoy = armarDatos(fuente, ahora, "corte");
  const ayer = armarDatos(fuente, ahora, "manana");
  const leeme = LEEME.map(f => f.slice());
  leeme[1][1] = Utilities.formatDate(ahora, "America/Mexico_City", "yyyy-MM-dd HH:mm");
  escribirPestana(ss, "Leeme", leeme);
  escribirPestana(ss, "Hoy", filasResumenDia("Hoy " + hoy.dia + " hasta las " + hoy.hora, hoy));
  escribirPestana(ss, "Ayer", filasResumenDia("Ayer " + ayer.dia + " (día completo)", ayer));
  escribirPestana(ss, "Productos_hoy", productosPorSucursal(fuente.ventas, p => p.ymd === hoy.dia));
  escribirPestana(ss, "Productos_ayer", productosPorSucursal(fuente.ventas, p => p.ymd === ayer.dia));
  escribirPestana(ss, "Mes", filasMes(hoy.mes));
  escribirPestana(ss, "Productos_mes", productosPorSucursal(fuente.ventas, p => p.y === hoy.mes.y && p.m === hoy.mes.m));
  escribirPestana(ss, "Inventario", filasInventario(hoy.inventario));
  escribirPestana(ss, "Pedidos", filasPedidos(hoy.pedidos));
  escribirPestana(ss, "Caja", [["Día", "Sucursal", "Estado", "Abrió", "Efectivo al abrir"]]
    .concat(hoy.caja.map(c => [hoy.dia, c.sucursal, c.estado, c.aperturaPor || "", c.efectivoApertura || ""]))
    .concat(ayer.caja.map(c => [ayer.dia, c.sucursal, c.estado, c.aperturaPor || "", c.efectivoApertura || ""])));
  escribirPestana(ss, "Dias", [["Fecha", "Grupo", "Venta", "Piezas", "Tickets", "Efectivo"]]
    .concat(ventasPorDia(fuente.ventas, hoy.dia, DIAS_HISTORIA_TABLERO).map(x => [x.ymd, x.grupo, x.venta, x.piezas, x.tickets, x.efectivo])));
  const sobrante = ss.getSheetByName("Hoja 1") || ss.getSheetByName("Sheet1");
  if (sobrante && ss.getSheets().length > 1) ss.deleteSheet(sobrante);
  return ss.getUrl();
}
