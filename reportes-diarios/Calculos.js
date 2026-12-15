// Cálculos puros: reciben registros ya normalizados (ver Lectura.js) y devuelven números.
// No usan ningún servicio de Google, así que se pueden probar fuera de Apps Script.

// ---------- Fechas en hora de CDMX ----------

function partesCdmx(fecha) {
  const x = new Date(fecha.getTime() + DESFASE_CDMX_HORAS * 3600000);
  const y = x.getUTCFullYear(), m = x.getUTCMonth() + 1, d = x.getUTCDate();
  return { y, m, d, h: x.getUTCHours(), min: x.getUTCMinutes(), diaSemana: x.getUTCDay(), ymd: armarYmd(y, m, d) };
}

function armarYmd(y, m, d) {
  return y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}

function sumarDias(ymd, dias) {
  const p = ymd.split("-").map(Number);
  const x = new Date(Date.UTC(p[0], p[1] - 1, p[2] + dias));
  return armarYmd(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate());
}

function diasDelMes(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const NOMBRES_DIA = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const NOMBRES_DIA_LARGO = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const NOMBRES_MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
  "septiembre", "octubre", "noviembre", "diciembre"];

function diaSemanaDeYmd(ymd) {
  const p = ymd.split("-").map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
}

function etiquetaDia(ymd) {
  const p = ymd.split("-").map(Number);
  return NOMBRES_DIA_LARGO[diaSemanaDeYmd(ymd)] + " " + p[2] + " de " + NOMBRES_MES[p[1] - 1];
}

function etiquetaDiaCorta(ymd) {
  const p = ymd.split("-").map(Number);
  return NOMBRES_DIA[diaSemanaDeYmd(ymd)] + " " + p[2];
}

// ---------- Qué cuenta como venta ----------

// Igual que el sistema (_ventaVendidaDeVerdad): ni anulada ni reserva sin entregar.
// Además fuera las mermas y las cortesías (regalos a $0), que viven en la misma hoja.
function esVenta(r) {
  if (estaAnulada(r)) return false;
  if (r.tipo === "Reservado") return false;
  return !esMerma(r) && !esCortesia(r);
}

function estaAnulada(r) {
  return r.anul === "ANULADO" || r.anul === "ELIMINADO";
}

function esCortesia(r) {
  return r.tipo === "Regalo" || r.metodo === "Regalo";
}

function esMerma(r) {
  return r.canal === "Merma" || r.metodo === "Merma";
}

function esReservaViva(r) {
  return r.tipo === "Reservado" && !estaAnulada(r);
}

function grupoDe(r) {
  return r.canal === "Ruta" ? GRUPO_RUTAS : r.sucursal;
}

function minutoDelDia(p) {
  return p.h * 60 + p.min;
}

// ---------- Resumen de un conjunto de ventas ----------

function resumenVacio() {
  return { venta: 0, piezas: 0, tickets: 0, efectivo: 0, _ids: {} };
}

function sumarAResumen(res, r) {
  res.venta += r.total;
  res.piezas += r.cantidad;
  res.efectivo += efectivoDeFila(r);
  if (!res._ids[r.id]) { res._ids[r.id] = true; res.tickets++; }
}

// Efectivo de una fila. Pago dividido: el desglose va como JSON en la primera fila del ticket.
function efectivoDeFila(r) {
  if (r.metodo === "Efectivo") return r.total;
  if (r.metodo !== "Mixto" || !r.pagos) return 0;
  try {
    const det = JSON.parse(r.pagos);
    return (det.pagos || []).filter(p => p.metodo === "Efectivo").reduce((s, p) => s + Number(p.monto || 0), 0);
  } catch (e) { return 0; }
}

function limpiarResumen(res) {
  delete res._ids;
  res.ticketPromedio = res.tickets ? res.venta / res.tickets : 0;
  return res;
}

// filtro(partes) decide qué ventas entran según su fecha y hora en CDMX.
function resumir(ventas, filtro) {
  const total = resumenVacio(), porGrupo = {}, porCanal = {}, porMetodo = {}, porProducto = {}, porSabor = {};
  const mostrador = resumenVacio();
  GRUPOS_REPORTE.forEach(g => { porGrupo[g] = resumenVacio(); });
  ventas.forEach(r => {
    if (!esVenta(r)) return;
    if (!filtro(r.partes)) return;
    sumarAResumen(total, r);
    const g = grupoDe(r);
    if (!porGrupo[g]) porGrupo[g] = resumenVacio();
    sumarAResumen(porGrupo[g], r);
    if (r.canal === "Tienda") sumarAResumen(mostrador, r);
    porCanal[r.canal] = (porCanal[r.canal] || 0) + r.total;
    porMetodo[r.metodo] = (porMetodo[r.metodo] || 0) + r.total;
    const kp = r.sabor + "|" + r.tamano;
    if (!porProducto[kp]) porProducto[kp] = { sabor: r.sabor, tamano: r.tamano, piezas: 0, venta: 0 };
    porProducto[kp].piezas += r.cantidad;
    porProducto[kp].venta += r.total;
    porSabor[r.sabor] = (porSabor[r.sabor] || 0) + r.cantidad;
  });
  Object.keys(porGrupo).forEach(g => limpiarResumen(porGrupo[g]));
  return {
    total: limpiarResumen(total),
    mostrador: limpiarResumen(mostrador),
    porGrupo, porCanal, porMetodo, porSabor,
    productos: Object.keys(porProducto).map(k => porProducto[k]).sort((a, b) => b.venta - a.venta)
  };
}

function resumenDia(ventas, ymd, hastaMinuto) {
  return resumir(ventas, p => p.ymd === ymd && (hastaMinuto === undefined || minutoDelDia(p) <= hastaMinuto));
}

// ---------- Mes ----------

// refYmd = último día que cuenta. diasCompletos = días cerrados (para el ritmo).
function resumenMes(ventas, refYmd, diasCompletos, metas) {
  const p = refYmd.split("-").map(Number);
  const y = p[0], m = p[1], dia = p[2];
  const prevY = m === 1 ? y - 1 : y, prevM = m === 1 ? 12 : m - 1;
  // La comparación contra el mes anterior usa solo días cerrados: a la 1 pm el día de hoy va a medias.
  const actual = resumir(ventas, q => q.y === y && q.m === m && q.d <= dia);
  const anterior = resumir(ventas, q => q.y === prevY && q.m === prevM && q.d <= diasCompletos);
  const anteriorCompleto = resumir(ventas, q => q.y === prevY && q.m === prevM);
  const completo = resumir(ventas, q => q.y === y && q.m === m && q.d <= diasCompletos);
  const totalDias = diasDelMes(y, m);
  const proyeccion = diasCompletos > 0 ? completo.total.venta / diasCompletos * totalDias : 0;
  const avanceMes = diasCompletos / totalDias;
  const metasGrupo = GRUPOS_REPORTE.map(g => {
    const meta = (metas[y + "-" + m] || {})[g] || 0;
    const piezas = (actual.porGrupo[g] || { piezas: 0 }).piezas;
    const piezasRitmo = (completo.porGrupo[g] || { piezas: 0 }).piezas;
    return {
      grupo: g, meta, piezas, venta: (actual.porGrupo[g] || { venta: 0 }).venta,
      avance: meta ? piezas / meta : 0,
      proyeccionPiezas: diasCompletos > 0 ? piezasRitmo / diasCompletos * totalDias : 0
    };
  });
  return {
    y, m, dia, totalDias, diasCompletos, avanceMes, actual, completo, anterior, anteriorCompleto, proyeccion, metasGrupo,
    nombreMes: NOMBRES_MES[m - 1], nombreMesAnterior: NOMBRES_MES[prevM - 1]
  };
}

// Objetivos: Sucursal, Mes, Año, Meta Total (uds). "Ruta" se reporta como Rutas.
function mapaMetas(objetivos) {
  const mapa = {};
  objetivos.forEach(o => {
    if (!o.activo) return;
    const k = o.anio + "-" + o.mes, g = o.sucursal === "Ruta" ? GRUPO_RUTAS : o.sucursal;
    if (!mapa[k]) mapa[k] = {};
    mapa[k][g] = o.meta;
  });
  return mapa;
}

// ---------- Pedidos (reservas de la hoja Ventas) ----------

function agruparReservas(filas) {
  const porRef = {};
  filas.forEach(r => {
    const k = r.referencia || r.id;
    if (!porRef[k]) porRef[k] = { referencia: k, sucursal: r.sucursal, canal: r.canal, entrega: r.fechaEntrega,
      estado: r.estadoPedido || "", origen: r.origen || "", cliente: r.cliente || "", piezas: [] };
    porRef[k].piezas.push(r.cantidad + " " + r.sabor + " " + r.tamano.toLowerCase());
  });
  return Object.keys(porRef).map(k => porRef[k]).sort((a, b) => (a.entrega || "9").localeCompare(b.entrega || "9"));
}

function resumenPedidos(ventas, hoyYmd, nuevosDesdeYmd) {
  const vivas = ventas.filter(esReservaViva);
  const limiteProximos = sumarDias(hoyYmd, 7);
  return {
    paraHoy: agruparReservas(vivas.filter(r => r.fechaEntrega === hoyYmd)),
    porRevisar: agruparReservas(vivas.filter(r => r.estadoPedido === "POR REVISAR")),
    proximos: agruparReservas(vivas.filter(r => r.fechaEntrega > hoyYmd && r.fechaEntrega <= limiteProximos)),
    sinFecha: agruparReservas(vivas.filter(r => !r.fechaEntrega)),
    nuevos: agruparReservas(ventas.filter(r => r.tipo === "Reservado" && r.partes.ymd >= nuevosDesdeYmd && r.partes.ymd <= hoyYmd))
  };
}

// ---------- Mermas ----------

function mermasDe(ventas, desdeYmd, hastaYmd) {
  return filasDelDia(ventas, esMerma, desdeYmd, hastaYmd);
}

function cortesiasDe(ventas, desdeYmd, hastaYmd) {
  return filasDelDia(ventas, esCortesia, desdeYmd, hastaYmd);
}

function filasDelDia(ventas, cumple, desdeYmd, hastaYmd) {
  return ventas.filter(r => cumple(r) && !estaAnulada(r) && r.partes.ymd >= desdeYmd && r.partes.ymd <= hastaYmd)
    .map(r => ({ sucursal: r.sucursal, sabor: r.sabor, tamano: r.tamano, piezas: r.cantidad, nota: r.notas }));
}

// ---------- Inventario ----------

function resumenInventario(inventario, ventas, hoyYmd) {
  const stock = {};
  inventario.forEach(i => {
    if (PRODUCTOS_NO_TARTA.indexOf(i.sabor) !== -1) return;
    const k = i.sucursal + "|" + i.sabor + "|" + i.tamano;
    stock[k] = (stock[k] || 0) + i.cantidad;
  });
  const desde = sumarDias(hoyYmd, -DIAS_PARA_AGOTADOS), vendidos = {};
  ventas.forEach(r => {
    if (!esVenta(r) || r.canal === "Ruta" || r.partes.ymd < desde) return;
    if (PRODUCTOS_NO_TARTA.indexOf(r.sabor) !== -1) return;
    vendidos[r.sucursal + "|" + r.sabor + "|" + r.tamano] = true;
  });
  const porSucursal = {};
  SUCURSALES_REPORTE.forEach(s => { porSucursal[s] = { total: 0, bajos: [], agotados: [], detalle: [] }; });
  Object.keys(stock).forEach(k => {
    const [suc, sabor, tamano] = k.split("|"), q = stock[k];
    if (!porSucursal[suc]) return;
    porSucursal[suc].detalle.push({ sabor, tamano, piezas: q });
    if (q > 0) porSucursal[suc].total += q;
    if (q > 0 && q <= UMBRAL_STOCK_BAJO) porSucursal[suc].bajos.push({ sabor, tamano, piezas: q });
  });
  Object.keys(vendidos).forEach(k => {
    const [suc, sabor, tamano] = k.split("|");
    if (porSucursal[suc] && !(stock[k] > 0)) porSucursal[suc].agotados.push({ sabor, tamano, piezas: 0 });
  });
  const orden = (a, b) => (a.sabor + a.tamano).localeCompare(b.sabor + b.tamano);
  SUCURSALES_REPORTE.forEach(s => { ["bajos", "agotados", "detalle"].forEach(c => porSucursal[s][c].sort(orden)); });
  return porSucursal;
}

// ---------- Caja ----------

function resumenCaja(sesiones, ymd) {
  return SUCURSALES_REPORTE.map(suc => {
    const del = sesiones.filter(s => s.sucursal === suc && s.fecha === ymd);
    if (!del.length) return { sucursal: suc, estado: "sin apertura" };
    const s = del[del.length - 1];
    let estado = "abierta";
    if (s.estado === "CERRADA_AUTO" || s.cierrePor === "Sistema") estado = "cierre automático (nadie la cerró)";
    else if (s.estado === "CERRADA") estado = "cerrada por " + s.cierrePor;
    return { sucursal: suc, estado, aperturaPor: s.aperturaPor, efectivoApertura: s.efectivoApertura };
  });
}

// ---------- Historia por día (para el tablero) ----------

function ventasPorDia(ventas, hastaYmd, dias) {
  const desde = sumarDias(hastaYmd, -(dias - 1)), mapa = {};
  ventas.forEach(r => {
    if (!esVenta(r) || r.partes.ymd < desde || r.partes.ymd > hastaYmd) return;
    const k = r.partes.ymd + "|" + grupoDe(r);
    if (!mapa[k]) mapa[k] = resumenVacio();
    sumarAResumen(mapa[k], r);
  });
  return Object.keys(mapa).sort().reverse().map(k => {
    const [ymd, grupo] = k.split("|"), res = limpiarResumen(mapa[k]);
    return { ymd, grupo, venta: res.venta, piezas: res.piezas, tickets: res.tickets, efectivo: res.efectivo };
  });
}

// ---------- Paquete completo para un momento ----------

// momento: "manana" (cierre de ayer) | "corte" (hoy hasta ahora).
function armarDatos(fuente, ahora, momento) {
  const p = partesCdmx(ahora), hoy = p.ymd, ayer = sumarDias(hoy, -1);
  const metas = mapaMetas(fuente.objetivos);
  const esManana = momento === "manana";
  const dia = esManana ? ayer : hoy;
  const comparado = sumarDias(dia, -7);
  const hastaMin = esManana ? undefined : minutoDelDia(p);
  const diasCompletos = Number(ayer.split("-")[2]) <= Number(dia.split("-")[2]) ? Number(ayer.split("-")[2]) : 0;
  return {
    momento, hoy, dia, comparado,
    hora: String(p.h).padStart(2, "0") + ":" + String(p.min).padStart(2, "0"),
    actual: resumenDia(fuente.ventas, dia, hastaMin),
    anterior: resumenDia(fuente.ventas, comparado, hastaMin),
    mes: resumenMes(fuente.ventas, dia, esManana ? Number(dia.split("-")[2]) : diasCompletos, metas),
    semanaPasada: resumir(fuente.ventas, q => q.ymd >= sumarDias(dia, -7 - diaSemanaLunes(dia)) && q.ymd <= sumarDias(dia, -1 - diaSemanaLunes(dia))),
    semanaPasadaDesde: sumarDias(dia, -7 - diaSemanaLunes(dia)),
    pedidos: resumenPedidos(fuente.ventas, hoy, esManana ? ayer : hoy),
    mermas: mermasDe(fuente.ventas, dia, dia),
    cortesias: cortesiasDe(fuente.ventas, dia, dia),
    inventario: resumenInventario(fuente.inventario, fuente.ventas, hoy),
    caja: resumenCaja(fuente.sesiones, dia)
  };
}

// Días desde el lunes (lunes = 0 … domingo = 6).
function diaSemanaLunes(ymd) {
  return (diaSemanaDeYmd(ymd) + 6) % 7;
}

// ---------- Formato ----------

function pesos(n) {
  return "$" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function entero(n) {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function cambio(actual, anterior) {
  if (!anterior) return { texto: actual ? "nuevo" : "—", signo: 0 };
  const v = (actual - anterior) / anterior;
  const pct = Math.round(v * 100);
  return { texto: (pct > 0 ? "+" : "") + pct + "%", signo: pct > 1 ? 1 : (pct < -1 ? -1 : 0) };
}
