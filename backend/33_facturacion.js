// =================================================================================
// FACTURACIÓN CON FACTURAPI (v8.2 — Alex 9-dic-2026)
// =================================================================================
// Cómo funciona:
//  - Cada recibo de venta lleva un "folio para facturar", una clave de 6 letras y un QR
//    a la página factura.html (GitHub Pages). La clave NO se guarda: se calcula al
//    vuelo con HMAC del folio y un secreto del proyecto, así que imprimir el recibo no
//    escribe nada ni llama a Facturapi (la impresión en tienda no se frena).
//  - El cliente abre la página, ve su compra (forma de pago, productos, total), pone sus
//    datos fiscales y el sistema timbra la factura en Facturapi y se la manda por correo.
//  - Al cierre de cada mes, lo que nadie facturó va a facturas globales a público en
//    general (una por forma de pago), fechadas el último día del mes.
//
// Reglas fiscales (Braun Huerin, 13-nov y 17-dic-2026):
//  - Tartas: IVA 0%, clave SAT 50182000 "Tartas y empanadas y pastas" (alterna 50192301).
//  - Envío a domicilio: IVA 16%, clave SAT 90101802 "Servicios de comidas a domicilio".
//  - Sin retenciones de IVA ni ISR (ni en tartas ni en envío), sea cual sea el cliente.
//  - IEPS: Alex decidió (17-dic-2026) NO cobrar IEPS. fact_ieps_tasa se queda en 0.
//  - Tarjeta: 04 crédito, 28 débito (columna tipo_tarjeta de Ventas; vacío = crédito).
//  - Rappi, Uber Eats y Shopify: van en la global con forma de pago 31 "Intermediario de pagos".
//  - Plazo del cliente (Alex, 9-dic-2026; Braun lo aprobó el 17-dic): hasta el fin del mes de su
//    compra; las del último día del mes, hasta el día 2 del mes siguiente. La global sale desde el
//    día 3, con el nodo de información global (mes y año) y fecha del último día del mes.
//  - Cliente que pide factura de una compra que ya entró en la global (Braun, 17-dic-2026): se
//    cancela la global con motivo 04, se emite otra global sin esa compra y se hace la nominativa
//    (facturaSacarDeGlobal, desde facturas.html).
//
// Configuración (hoja "Configuración", Parámetro/Valor) — todo tiene valor por defecto:
//   fact_activo            "si" para imprimir clave y QR en los recibos y abrir la página. Default "no".
//                          "prueba": solo para los tickets que cobren los usuarios de fact_usuarios_prueba
//                          (p. ej. "yessenia"); los demás recibos salen igual que siempre.
//   fact_usuarios_prueba   usuarios separados por coma para el modo "prueba".
//   fact_portal_url        URL de la página de autofactura.
//   fact_clave_producto    50182000      fact_unidad_producto  H87 (pieza)
//   fact_clave_envio       90101802      fact_unidad_envio     E48 (unidad de servicio)
//   fact_ieps_tasa         0  (sin IEPS por decisión de Alex, 17-dic-2026; 0.08 = IEPS 8%)
//   fact_cp_expedicion     05129
//   fact_desde             aaaa-mm-dd desde la que factura la S.A. (vacío = sin corte)
//   fact_global_auto       "si" para que la global del mes anterior salga sola desde el día 3 (activador diario).
// Propiedades del script (Configuración del proyecto → Propiedades del script):
//   FACTURAPI_KEY          llave secreta de Facturapi (sk_test_… en pruebas, sk_live_… en vivo).
//                          La pone Alex a mano; nunca va en el código ni en el chat.
//   FACT_SECRETO           se crea sola la primera vez (no tocar: si cambia, las claves impresas dejan de servir).
// =================================================================================

const FACT_API = "https://www.facturapi.io/v2";
const FACT_PORTAL_DEFAULT = "https://grinbergalex.github.io/tarta-vasca/factura.html";
const FACT_ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // sin 0/O ni 1/I para que no se confundan
const FACT_REGIMENES = {
  "601": "General de Ley Personas Morales", "603": "Personas Morales con Fines no Lucrativos",
  "605": "Sueldos y Salarios e Ingresos Asimilados a Salarios", "606": "Arrendamiento",
  "607": "Enajenación o Adquisición de Bienes", "608": "Demás ingresos",
  "610": "Residentes en el Extranjero sin Establecimiento Permanente en México",
  "611": "Ingresos por Dividendos (socios y accionistas)",
  "612": "Personas Físicas con Actividades Empresariales y Profesionales",
  "614": "Ingresos por intereses", "615": "Ingresos por obtención de premios",
  "616": "Sin obligaciones fiscales", "620": "Sociedades Cooperativas de Producción",
  "621": "Incorporación Fiscal", "622": "Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras",
  "623": "Opcional para Grupos de Sociedades", "624": "Coordinados",
  "625": "Actividades Empresariales con ingresos a través de Plataformas Tecnológicas",
  "626": "Régimen Simplificado de Confianza"
};
const FACT_USOS = { "G01": "Adquisición de mercancías", "G03": "Gastos en general", "S01": "Sin efectos fiscales" };
const FACT_HOJA = "Facturas";
const FACT_HEADERS = ["fecha", "tipo", "folios_ticket", "facturapi_id", "uuid", "serie_folio", "rfc", "razon_social",
                      "email", "total", "forma_pago", "periodo", "estado", "usuario", "notas"];

// ---------------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------------
function _factCfg(ss) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  const mapa = {};
  try {   // una sola lectura de la hoja (el recibo no debe tardar más)
    const h = ss.getSheetByName("Configuración");
    if (h) h.getDataRange().getValues().forEach(function (r) { if (r[0] !== "" && r[1] !== "" && r[1] != null) mapa[String(r[0])] = r[1]; });
  } catch (e) {}
  const val = function (k, def) { return String(mapa[k] != null ? mapa[k] : def).trim(); };
  let ieps = Number(val("fact_ieps_tasa", "0").replace("%", "")) || 0;
  if (ieps >= 1) ieps = ieps / 100;          // "8" o "8%" -> 0.08
  const modo = val("fact_activo", "no").toLowerCase();
  return {
    // "si" = todos los tickets; "prueba" = solo los tickets que cobran los usuarios de
    // fact_usuarios_prueba (para probar en la tienda real con la llave sk_test sin tocar a los clientes).
    modo: modo === "si" || modo === "prueba" ? modo : "no",
    activo: modo === "si" || modo === "prueba",
    usuariosPrueba: val("fact_usuarios_prueba", "").toLowerCase().split(/[\s,]+/).filter(String),
    globalAuto: modo === "si" && val("fact_global_auto", "no").toLowerCase() === "si",
    portal: val("fact_portal_url", FACT_PORTAL_DEFAULT),
    claveProducto: val("fact_clave_producto", "50182000"),
    unidadProducto: val("fact_unidad_producto", "H87"),
    claveEnvio: val("fact_clave_envio", "90101802"),
    unidadEnvio: val("fact_unidad_envio", "E48"),
    ieps: ieps,
    cp: val("fact_cp_expedicion", "05129"),
    // Fecha (aaaa-mm-dd) desde la que factura Tarta Vasca S.A. de C.V. Las ventas anteriores
    // son de otro contribuyente: ni clave en el recibo, ni autofactura, ni global.
    desde: _factFechaCfg(mapa["fact_desde"])
  };
}

function _factFechaCfg(v) {
  if (!v) return "";
  if (v instanceof Date) return Utilities.formatDate(v, TZ_MX, "yyyy-MM-dd");
  const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}
function _factDia(fecha) { return Utilities.formatDate(fecha instanceof Date ? fecha : new Date(fecha), TZ_MX, "yyyy-MM-dd"); }
function _factAntesDeInicio(cfg, fecha) { return !!cfg.desde && _factDia(fecha) < cfg.desde; }
// En modo "prueba" solo cuentan los tickets que cobró un usuario de prueba.
function _factTicketPermitido(cfg, usuario) {
  if (cfg.modo === "si") return true;
  if (cfg.modo !== "prueba") return false;
  return cfg.usuariosPrueba.indexOf(String(usuario || "").toLowerCase()) !== -1;
}

function _factSecreto() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty("FACT_SECRETO");
  if (!s) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      s = props.getProperty("FACT_SECRETO");
      if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props.setProperty("FACT_SECRETO", s); }
    } finally { lock.releaseLock(); }
  }
  return s;
}

// Folio de venta normalizado: acepta "VTA-1796…", "vta 1796…", "RES-1796…" o solo los dígitos
// (los dígitos solos se buscan como VTA y, si no existe, como RES: los pedidos entregados son RES).
function _factNormFolio(folio, ss) {
  const s = String(folio || "").toUpperCase();
  const d = s.replace(/\D/g, "");
  if (!d) return "";
  if (s.indexOf("RES") !== -1 || /^\s*R\d/.test(s)) return "RES-" + d;   // en el recibo los pedidos van como "R1796…"
  if (s.indexOf("VTA") !== -1 || !ss) return "VTA-" + d;
  const ids = ss.getSheetByName("Ventas").getRange(2, 1, Math.max(1, ss.getSheetByName("Ventas").getLastRow() - 1), 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === "VTA-" + d) return "VTA-" + d;
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === "RES-" + d) return "RES-" + d;
  return "VTA-" + d;
}

// Clave de 6 caracteres derivada del folio. Determinista: imprimir no escribe nada.
function factClave(idVenta) {
  const bytes = Utilities.computeHmacSha256Signature(String(idVenta), _factSecreto());
  let out = "";
  for (let i = 0; i < 6; i++) out += FACT_ALFABETO.charAt((bytes[i] & 0xFF) % FACT_ALFABETO.length);
  return out;
}

function _factClaveValida(idVenta, clave) {
  const c = String(clave || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === 6 && c === factClave(idVenta);
}

// Freno a quien prueba claves a ciegas: 8 intentos fallidos por folio cada hora.
function _factIntentos(idVenta, fallo) {
  const cache = CacheService.getScriptCache();
  const k = "factfail_" + idVenta;
  const n = Number(cache.get(k) || 0);
  if (fallo) cache.put(k, String(n + 1), 3600);
  return n;
}

// ---------------------------------------------------------------------------------
// Llamadas a Facturapi
// ---------------------------------------------------------------------------------
function _fapi(metodo, ruta, payload, comoArchivo) {
  const key = PropertiesService.getScriptProperties().getProperty("FACTURAPI_KEY");
  if (!key) throw new Error("Falta la llave de Facturapi (propiedad FACTURAPI_KEY).");
  const opts = { method: metodo, headers: { Authorization: "Bearer " + key }, muteHttpExceptions: true };
  if (payload) { opts.contentType = "application/json"; opts.payload = JSON.stringify(payload); }
  const resp = UrlFetchApp.fetch(FACT_API + ruta, opts);
  const code = resp.getResponseCode();
  if (comoArchivo && code < 400) return resp.getBlob();
  let body = {};
  try { body = JSON.parse(resp.getContentText() || "{}"); } catch (e) { body = { message: resp.getContentText() }; }
  if (code >= 400) throw new Error(body.message || ("Facturapi respondió " + code));
  return body;
}

function _factEsPrueba() {
  const key = PropertiesService.getScriptProperties().getProperty("FACTURAPI_KEY") || "";
  return key.indexOf("sk_test") === 0;
}

// ---------------------------------------------------------------------------------
// Lectura de un ticket
// ---------------------------------------------------------------------------------
function _factHojaVentas(ss) {
  const h = ss.getSheetByName("Ventas");
  const datos = h.getDataRange().getValues();
  const H = datos[0];
  return {
    hoja: h, datos: datos,
    i: { anul: H.indexOf("estado_anul"), env: H.indexOf("envio_monto"), pagos: H.indexOf("pagos"),
         tarj: H.indexOf("tipo_tarjeta"), tipo: H.indexOf("tipo_op"), fact: H.indexOf("factura") }
  };
}

function _factArmarTicket(V, filasIdx) {
  const t = { idVenta: "", lineas: [], totalProductos: 0, envio: 0, pagos: [], tipoTarjeta: "", factura: "",
              anulado: true, filas: [] };
  filasIdx.forEach(function (i) {
    const r = V.datos[i];
    t.filas.push(i + 1);
    if (V.i.anul !== -1 && r[V.i.anul] === "ANULADO") return;
    t.anulado = false;
    if (!t.idVenta) {
      t.idVenta = String(r[0]); t.fecha = r[1]; t.usuario = String(r[2] || ""); t.sucursal = r[3]; t.canal = String(r[9] || "");
      t.metodo = String(r[10] || ""); t.cliente = r[12];
      t.tipoOp = V.i.tipo !== -1 ? String(r[V.i.tipo] || "") : "";
    }
    const cant = Number(r[6]) || 0, sub = Number(r[8]) || 0;
    t.lineas.push({ sabor: String(r[4] || ""), tamano: String(r[5] || ""), cant: cant, precio: Number(r[7]) || 0, sub: sub });
    t.totalProductos += sub;
    if (V.i.env !== -1 && Number(r[V.i.env]) > 0) t.envio = Number(r[V.i.env]);
    if (V.i.pagos !== -1 && r[V.i.pagos] && !t.pagos.length) t.pagos = _pagosLeer(r[V.i.pagos]).pagos;
    if (V.i.tarj !== -1 && r[V.i.tarj] && !t.tipoTarjeta) t.tipoTarjeta = String(r[V.i.tarj]);
    if (V.i.fact !== -1 && r[V.i.fact] && !t.factura) t.factura = String(r[V.i.fact]);
  });
  t.total = t.totalProductos + t.envio;
  return t;
}

function _factLeerTicket(ss, idVenta) {
  const V = _factHojaVentas(ss);
  const idx = [];
  for (let i = 1; i < V.datos.length; i++) if (String(V.datos[i][0]) === idVenta) idx.push(i);
  if (!idx.length) return null;
  return _factArmarTicket(V, idx);
}

function _factMes(fecha) {
  const f = fecha instanceof Date ? fecha : new Date(fecha);
  return Utilities.formatDate(f, TZ_MX, "yyyy-MM");
}

// Último día para facturar una venta (Alex, 9-dic-2026): el último día de su mes; las compras
// del último día del mes tienen 2 días más (hasta el día 2 del mes siguiente).
function _factFinDeMes(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }   // m = 1..12
function _factLimitePeriodo(periodo) {   // límite de la última compra del mes = día 2 del mes siguiente
  const p = periodo.split("-");
  let y = Number(p[0]), m = Number(p[1]) + 1;
  if (m > 12) { m = 1; y++; }
  return y + "-" + ("0" + m).slice(-2) + "-02";
}
function _factLimite(fecha) {
  const p = _factDia(fecha).split("-");
  const y = Number(p[0]), m = Number(p[1]), d = Number(p[2]), fin = _factFinDeMes(y, m);
  if (d === fin) return _factLimitePeriodo(p[0] + "-" + p[1]);
  return p[0] + "-" + p[1] + "-" + ("0" + fin).slice(-2);
}

function _factEsShopify(t) { return t.metodo === "Shopify" || /shopify/i.test(t.canal); }
function _factEsPlataforma(t) { return t.canal === "Rappi" || t.canal === "Uber Eats"; }
function _factEsVenta(t) {
  return !t.anulado && t.total > 0 && (t.tipoOp === "Venta" || t.tipoOp === "") && t.canal !== "Cortesía" && t.metodo !== "Regalo";
}

// Forma de pago SAT. En pago dividido manda el método con más monto (Alex, 9-dic-2026).
// Plataformas (Rappi, Uber Eats, Shopify) cobran por nosotros: 31 "Intermediario pagos" (Braun lo confirmó el 17-dic-2026).
function _factFormaPago(t) {
  if (_factEsPlataforma(t) || _factEsShopify(t)) return "31";
  let metodo = t.metodo;
  if (metodo === METODO_MIXTO && t.pagos.length) {
    metodo = t.pagos.slice().sort(function (a, b) { return (Number(b.monto) || 0) - (Number(a.monto) || 0); })[0].metodo;
  }
  if (metodo === "Efectivo") return "01";
  if (metodo === "Transferencia") return "03";
  if (metodo === "Tarjeta") return t.tipoTarjeta === "Débito" ? "28" : "04";
  return "";
}
const FACT_FORMAS_TXT = { "01": "Efectivo", "03": "Transferencia", "04": "Tarjeta de crédito", "28": "Tarjeta de débito", "31": "Intermediario de pagos" };

function _factImpuestosProducto(cfg) {
  const t = [{ type: "IVA", rate: 0 }];
  if (cfg.ieps > 0) t.unshift({ type: "IEPS", rate: cfg.ieps });
  return t;
}

function _factRedondear(n) { return Math.round(n * 100) / 100; }

// ---------------------------------------------------------------------------------
// Recibo: clave, folio y QR (lo llama generarReciboPDF). Nunca lanza: sin esto el recibo sale igual.
// ---------------------------------------------------------------------------------
// t: {fecha, canal, metodo, tipoOp, total} que generarReciboPDF ya leyó (así no se relee la hoja Ventas).
function factDatosRecibo(ss, idVenta, t) {
  try {
    const cfg = _factCfg(ss);
    if (!_factTicketPermitido(cfg, t.usuario)) return null;
    const id = String(idVenta);
    if (id.indexOf("VTA-") !== 0 && id.indexOf("RES-") !== 0) return null;
    t = { fecha: t.fecha, canal: String(t.canal || ""), metodo: String(t.metodo || ""), tipoOp: String(t.tipoOp || ""), total: Number(t.total) || 0, anulado: false };
    if (!_factEsVenta(t) || _factEsPlataforma(t) || _factEsShopify(t) || _factAntesDeInicio(cfg, t.fecha)) return null;
    const folio = id.indexOf("RES-") === 0 ? "R" + id.replace(/\D/g, "") : id.replace(/\D/g, "");
    const clave = factClave(idVenta);
    const url = cfg.portal + "?f=" + folio + "&c=" + clave;
    return { folio: folio, clave: clave, url: url, portal: cfg.portal.replace(/^https?:\/\//, ""),
             limite: _factLimite(t.fecha).split("-").reverse().join("/"), qr: qrPngBase64(url, 5) };   // 5 puntos por módulo: ~225 puntos, se imprime a tamaño natural
  } catch (e) {
    Logger.log("factDatosRecibo: " + e);
    return null;
  }
}

// ---------------------------------------------------------------------------------
// Acciones públicas (página de autofactura). No usan sesión: las protege la clave.
// ---------------------------------------------------------------------------------
function _factValidarAcceso(ss, body) {
  const cfg = _factCfg(ss);
  if (!cfg.activo) return { error: "La facturación en línea todavía no está disponible." };
  const idVenta = _factNormFolio(body.folio, ss);
  if (!idVenta) return { error: "Escribe el folio de tu ticket." };
  if (_factIntentos(idVenta, false) >= 8) return { error: "Demasiados intentos. Espera una hora e inténtalo de nuevo." };
  if (!_factClaveValida(idVenta, body.clave)) {
    _factIntentos(idVenta, true);
    return { error: "El folio y la clave no coinciden. Revísalos en tu ticket." };
  }
  const t = _factLeerTicket(ss, idVenta);
  if (!t || !_factEsVenta(t) || !_factTicketPermitido(cfg, t.usuario)) return { error: "No encontramos esa compra. Escríbenos y te ayudamos." };
  if (_factEsPlataforma(t) || _factEsShopify(t)) return { error: "Esta compra se hizo por plataforma. Escríbenos y te ayudamos con tu factura." };
  if (_factAntesDeInicio(cfg, t.fecha)) return { error: "Esta compra no se puede facturar en línea. Escríbenos y te ayudamos." };
  return { cfg: cfg, t: t, idVenta: idVenta };
}

function _factResumenTicket(t) {
  const forma = _factFormaPago(t);
  return {
    folio: t.idVenta, fecha: Utilities.formatDate(t.fecha instanceof Date ? t.fecha : new Date(t.fecha), TZ_MX, "dd/MM/yyyy HH:mm"),
    sucursal: t.sucursal, lineas: t.lineas.map(function (l) { return { cant: l.cant, producto: (l.sabor + " " + l.tamano).trim(), importe: l.sub }; }),
    envio: t.envio, total: t.total, formaPago: forma ? forma + " " + FACT_FORMAS_TXT[forma] : "",
    limite: _factLimite(t.fecha)
  };
}

function facturaConsultar(body) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const a = _factValidarAcceso(ss, body || {});
  if (a.error) return { ok: false, error: a.error };
  const res = { ok: true, ticket: _factResumenTicket(a.t), regimenes: FACT_REGIMENES, usos: FACT_USOS, prueba: _factEsPrueba() };
  if (a.t.factura) {
    const p = a.t.factura.split("|");
    if (p[0] === "G") { res.ok = false; res.error = "Esta compra ya entró en la factura global del mes. Escríbenos y te la facturamos."; return res; }
    if (p[0] === "P") { res.ok = false; res.error = "Tu factura está en proceso. Escríbenos y te ayudamos."; return res; }
    res.yaFacturado = true; res.uuid = p[2] || "";
    return res;
  }
  const hoy = Utilities.formatDate(new Date(), TZ_MX, "yyyy-MM-dd");
  if (hoy > _factLimite(a.t.fecha)) return { ok: false, error: "El plazo para facturar esta compra venció el " + _factLimite(a.t.fecha).split("-").reverse().join("/") + "." };
  if (!_factFormaPago(a.t)) return { ok: false, error: "A esta compra le falta la forma de pago. Escríbenos y te ayudamos." };
  return res;
}

function _factValidarCliente(c) {
  const rfc = String(c.rfc || "").toUpperCase().replace(/\s/g, "");
  const razon = String(c.razonSocial || "").toUpperCase().replace(/\s+/g, " ").trim();
  const regimen = String(c.regimen || "").trim();
  const cp = String(c.cp || "").trim();
  const uso = String(c.uso || "").trim();
  const email = String(c.email || "").trim();
  if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfc)) return { error: "El RFC no es válido." };
  if (rfc === "XAXX010101000" || rfc === "XEXX010101000") return { error: "Con RFC genérico no hace falta factura: tu compra entra en la factura global." };
  if (!razon) return { error: "Escribe tu nombre o razón social tal como aparece en tu constancia." };
  if (!FACT_REGIMENES[regimen]) return { error: "Elige tu régimen fiscal." };
  if (!/^\d{5}$/.test(cp)) return { error: "El código postal debe tener 5 dígitos." };
  if (!FACT_USOS[uso]) return { error: "Elige el uso de la factura." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Escribe un correo válido." };
  return { rfc: rfc, razon: razon, regimen: regimen, cp: cp, uso: uso, email: email };
}

function facturaEmitir(body) {
  body = body || {};
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cli = _factValidarCliente(body.cliente || {});
  if (cli.error) return { ok: false, error: cli.error };
  const lock = LockService.getScriptLock();
  try { lock.waitLock(30000); } catch (e) { return { ok: false, error: "El sistema está ocupado, intenta de nuevo en unos segundos." }; }
  try {
    const a = _factValidarAcceso(ss, body);
    if (a.error) return { ok: false, error: a.error };
    const t = a.t, cfg = a.cfg;
    if (t.factura) return { ok: false, error: "Esta compra ya está facturada." };
    const hoy = Utilities.formatDate(new Date(), TZ_MX, "yyyy-MM-dd");
    if (hoy > _factLimite(t.fecha)) return { ok: false, error: "El plazo para facturar esta compra ya venció." };
    if (!_factFormaPago(t)) return { ok: false, error: "A esta compra le falta la forma de pago. Escríbenos y te ayudamos." };
    return _factTimbrarIndividual(ss, cfg, t, cli, "autofactura");
  } catch (e) {
    return { ok: false, error: "No se pudo timbrar la factura: " + (e && e.message ? e.message : e) };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// Timbra la factura nominativa de un ticket, la marca en Ventas, la registra y la manda por correo.
// Quien llama ya validó el ticket y tiene el candado del script.
function _factTimbrarIndividual(ss, cfg, t, cli, usuario) {
  const forma = _factFormaPago(t);
  const items = t.lineas.map(function (l) {
    return { quantity: l.cant, product: { description: (l.sabor + " " + l.tamano).trim(), product_key: cfg.claveProducto,
             unit_key: cfg.unidadProducto, price: _factRedondear(l.cant ? l.sub / l.cant : l.precio), tax_included: true,
             taxes: _factImpuestosProducto(cfg) } };
  }).filter(function (it) { return it.quantity > 0 && it.product.price > 0; });
  if (t.envio > 0) items.push({ quantity: 1, product: { description: "Envío a domicilio", product_key: cfg.claveEnvio,
    unit_key: cfg.unidadEnvio, price: _factRedondear(t.envio), tax_included: true, taxes: [{ type: "IVA", rate: 0.16 }] } });

  const inv = _fapi("post", "/invoices", {
    customer: { legal_name: cli.razon, tax_id: cli.rfc, tax_system: cli.regimen, email: cli.email, address: { zip: cli.cp } },
    items: items, use: cli.uso, payment_form: forma, payment_method: "PUE", series: "T",
    external_id: t.idVenta
  });
  // Ya está timbrada: de aquí en adelante nada debe convertir el resultado en error.
  try { _factMarcarVentas(ss, [t.idVenta], "I|" + inv.id + "|" + (inv.uuid || "")); }
  catch (e) { try { registrarAuditoria(usuario, "", "FACTURA_SIN_MARCAR", t.idVenta + " " + inv.id + ": " + e.message); } catch (e2) {} }
  try {
    _factRegistrar(ss, ["Individual", t.idVenta, inv.id, inv.uuid || "", (inv.series || "") + (inv.folio_number || ""), cli.rfc, cli.razon,
                        cli.email, inv.total || t.total, forma, _factMes(t.fecha), inv.status || "valid", usuario, _factEsPrueba() ? "PRUEBA" : ""]);
  } catch (e) { Logger.log("Registro factura: " + e); }
  let enviado = true;
  try { _fapi("post", "/invoices/" + inv.id + "/email", { email: cli.email }); } catch (e) { enviado = false; Logger.log("Correo factura: " + e); }
  return { ok: true, uuid: inv.uuid || "", total: inv.total || t.total, enviado: enviado, email: cli.email, prueba: _factEsPrueba() };
}

function facturaDescargar(body) {
  body = body || {};
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const a = _factValidarAcceso(ss, body);
  if (a.error) return { ok: false, error: a.error };
  const p = String(a.t.factura || "").split("|");
  if (p[0] !== "I" || !p[1]) return { ok: false, error: "Esta compra no tiene factura individual." };
  const tipo = body.tipo === "xml" ? "xml" : "pdf";
  try {
    const blob = _fapi("get", "/invoices/" + p[1] + "/" + tipo, null, true);
    return { ok: true, tipo: tipo, nombre: "Factura_" + a.t.idVenta + "." + tipo, base64: Utilities.base64Encode(blob.getBytes()) };
  } catch (e) { return { ok: false, error: "No se pudo descargar: " + e.message }; }
}

// ---------------------------------------------------------------------------------
// Registro
// ---------------------------------------------------------------------------------
function _factHojaFacturas(ss) {
  let h = ss.getSheetByName(FACT_HOJA);
  if (!h) {
    h = ss.insertSheet(FACT_HOJA);
    h.getRange(1, 1, 1, FACT_HEADERS.length).setValues([FACT_HEADERS])
      .setBackground("#2E4756").setFontColor("#FFFFFF").setFontWeight("bold");
    h.setFrozenRows(1);
  }
  return h;
}

function _factRegistrar(ss, valores) {
  _factHojaFacturas(ss).appendRow([new Date()].concat(valores));
}

// Escribe la marca de factura en la columna "factura" de todas las filas de esos tickets.
// Quien llama ya tiene el candado del script.
function _factMarcarVentas(ss, ids, valorPorId) {
  _ensureColVentas(ss, "factura");
  const h = ss.getSheetByName("Ventas");
  const H = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0];
  const col = H.indexOf("factura") + 1;
  const n = h.getLastRow() - 1;
  if (n < 1) return;
  const idsCol = h.getRange(2, 1, n, 1).getValues();
  const factCol = h.getRange(2, col, n, 1).getValues();
  const mapa = {};
  if (typeof valorPorId === "string") ids.forEach(function (id) { mapa[id] = valorPorId; });
  else Object.keys(valorPorId).forEach(function (id) { mapa[id] = valorPorId[id]; });
  for (let i = 0; i < n; i++) { const v = mapa[String(idsCol[i][0])]; if (v) factCol[i][0] = v; }
  h.getRange(2, col, n, 1).setValues(factCol);
  SpreadsheetApp.flush();
}

// ---------------------------------------------------------------------------------
// Factura global del mes
// ---------------------------------------------------------------------------------
// Junta los tickets de venta del mes que nadie facturó y los agrupa por forma de pago.
function _factGlobalJuntar(ss, periodo) {
  const cfg = _factCfg(ss);
  const V = _factHojaVentas(ss);
  const porId = {};
  for (let i = 1; i < V.datos.length; i++) {
    const r = V.datos[i];
    if (!r[0] || String(r[0]).indexOf("VTA-") !== 0 && String(r[0]).indexOf("RES-") !== 0) continue;
    const f = r[1] instanceof Date ? r[1] : new Date(r[1]);
    if (isNaN(f.getTime()) || _factMes(f) !== periodo || _factAntesDeInicio(cfg, f)) continue;
    (porId[String(r[0])] = porId[String(r[0])] || []).push(i);
  }
  const grupos = {}, sinForma = [], yaFacturados = [];
  Object.keys(porId).forEach(function (id) {
    const t = _factArmarTicket(V, porId[id]);
    if (!_factEsVenta(t) || !_factTicketPermitido(cfg, t.usuario)) return;   // en modo prueba solo los tickets de prueba
    if (t.factura) { yaFacturados.push(id); return; }
    let forma = _factFormaPago(t);
    if (!forma) { sinForma.push(id); forma = "01"; }   // "Por definir": va como efectivo y se reporta
    (grupos[forma] = grupos[forma] || []).push(t);
  });
  return { grupos: grupos, sinForma: sinForma, yaFacturados: yaFacturados };
}

function _factPeriodoAnterior() {
  const hoy = new Date();
  const p = Utilities.formatDate(hoy, TZ_MX, "yyyy-MM").split("-");
  let y = Number(p[0]), m = Number(p[1]) - 1;
  if (m < 1) { m = 12; y--; }
  return y + "-" + ("0" + m).slice(-2);
}

function facturaGlobalVistaPrevia(periodo) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  periodo = periodo || _factPeriodoAnterior();
  const j = _factGlobalJuntar(ss, periodo);
  const resumen = Object.keys(j.grupos).map(function (forma) {
    const ts = j.grupos[forma];
    return { formaPago: forma + " " + (FACT_FORMAS_TXT[forma] || ""), tickets: ts.length,
             total: _factRedondear(ts.reduce(function (s, t) { return s + t.total; }, 0)) };
  });
  const out = { ok: true, periodo: periodo, grupos: resumen, sinFormaDePago: j.sinForma, yaFacturadosIndividual: j.yaFacturados.length };
  Logger.log(JSON.stringify(out, null, 2));
  return out;
}

const FACT_GLOBAL_MAX_TICKETS = 500;     // tickets por factura global
const FACT_FECHA_ATRAS_MAX_H = 71;        // el SAT acepta fechas de hasta 72 h atrás; 1 h de margen
const FACT_UTC_OFFSET_MX_H = 6;           // CDMX es UTC-6 todo el año (sin horario de verano desde 2022)

// Fecha del comprobante global (Braun, 17-dic-2026): el último día del mes, 23:59:59 de CDMX.
// Si ya pasaron más de 72 h del cierre, el SAT no acepta esa fecha: devuelve "" y la global sale con la de hoy.
function _factFechaGlobal(periodo) {
  const p = periodo.split("-");
  const cierre = new Date(Date.UTC(Number(p[0]), Number(p[1]), 1, FACT_UTC_OFFSET_MX_H, 0, 0) - 1000);   // día 1 del mes siguiente 00:00 CDMX, menos 1 s
  if (Date.now() - cierre.getTime() > FACT_FECHA_ATRAS_MAX_H * 3600 * 1000) return "";
  return cierre.toISOString();
}

// Timbra UNA factura global con esos tickets (todos de la misma forma de pago), los marca en Ventas y la registra.
// yaConCandado: quien llama ya tiene el candado del script (no se vuelve a pedir).
function _factEmitirGlobal(ss, cfg, periodo, forma, lote, usuario, nota, yaConCandado) {
  const p = periodo.split("-");
  const items = [];
  lote.forEach(function (t) {
    if (t.totalProductos > 0) items.push({ quantity: 1, product: { description: "Venta", product_key: "01010101", unit_key: "ACT",
      price: _factRedondear(t.totalProductos), tax_included: true, taxes: _factImpuestosProducto(cfg), sku: t.idVenta } });
    if (t.envio > 0) items.push({ quantity: 1, product: { description: "Venta", product_key: "01010101", unit_key: "ACT",
      price: _factRedondear(t.envio), tax_included: true, taxes: [{ type: "IVA", rate: 0.16 }], sku: t.idVenta } });
  });
  const fecha = _factFechaGlobal(periodo);
  const datos = {
    customer: { legal_name: "PUBLICO EN GENERAL", tax_id: "XAXX010101000", tax_system: "616", address: { zip: cfg.cp } },
    global: { periodicity: "month", months: p[1], year: Number(p[0]) },
    items: items, use: "S01", payment_form: forma, payment_method: "PUE", series: "G"
  };
  if (fecha) datos.date = fecha;
  const inv = _fapi("post", "/invoices", datos);
  const marcar = function () { _factMarcarVentas(ss, lote.map(function (t) { return t.idVenta; }), "G|" + inv.id + "|" + (inv.uuid || "")); };
  if (yaConCandado) marcar();
  else {
    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try { marcar(); } finally { lock.releaseLock(); }
  }
  const total = _factRedondear(lote.reduce(function (s, t) { return s + t.total; }, 0));
  const notas = [_factEsPrueba() ? "PRUEBA" : "", nota || "", fecha ? "" : "Fechada hoy: pasaron más de 72 h del cierre"].filter(String).join(" · ");
  _factRegistrar(ss, ["Global", lote.length + " tickets", inv.id, inv.uuid || "", (inv.series || "") + (inv.folio_number || ""),
                      "XAXX010101000", "PUBLICO EN GENERAL", "", inv.total || total, forma, periodo, inv.status || "valid", usuario, notas]);
  return { formaPago: forma, tickets: lote.length, total: inv.total || total, uuid: inv.uuid || "", id: inv.id, fechaUltimoDia: !!fecha };
}

// Timbra las globales del periodo ("yyyy-MM"). Solo después del día 3 del mes siguiente,
// para no dejar fuera a un cliente que todavía está en plazo.
function facturaGlobalEmitir(periodo, forzar) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cfg = _factCfg(ss);
  periodo = periodo || _factPeriodoAnterior();
  const hoy = Utilities.formatDate(new Date(), TZ_MX, "yyyy-MM-dd");
  if (!forzar && hoy <= _factLimitePeriodo(periodo)) {
    throw new Error("Todavía corre el plazo de los clientes para facturar " + periodo + ". La global se emite a partir del día 3.");
  }
  const j = _factGlobalJuntar(ss, periodo);
  const emitidas = [], errores = [];
  let fueraDe72h = false;
  Object.keys(j.grupos).forEach(function (forma) {
    const tickets = j.grupos[forma];
    for (let k = 0; k < tickets.length; k += FACT_GLOBAL_MAX_TICKETS) {
      const lote = tickets.slice(k, k + FACT_GLOBAL_MAX_TICKETS);
      try {
        const nota = j.sinForma.length && forma === "01" ? "Incluye sin forma de pago: " + j.sinForma.join(", ") : "";
        const e = _factEmitirGlobal(ss, cfg, periodo, forma, lote, "sistema", nota);
        if (!e.fechaUltimoDia) fueraDe72h = true;
        emitidas.push(e);
      } catch (e) {
        errores.push({ formaPago: forma, tickets: lote.length, error: String(e && e.message || e) });
      }
    }
  });
  const out = { ok: errores.length === 0, periodo: periodo, emitidas: emitidas, errores: errores, sinFormaDePago: j.sinForma,
                aviso: fueraDe72h ? "Se emitió después de las 72 h del cierre: no se pudo fechar el último día del mes. Consultar a Braun." : "" };
  try { registrarAuditoria("sistema", "Owner", "FACTURA_GLOBAL", JSON.stringify(out)); } catch (e) {}
  Logger.log(JSON.stringify(out, null, 2));
  return out;
}

// Para correr desde el editor: primero la vista previa, luego la emisión.
function facturaGlobalMesAnteriorVistaPrevia() { return facturaGlobalVistaPrevia(_factPeriodoAnterior()); }
function facturaGlobalMesAnteriorEmitir() { return facturaGlobalEmitir(_factPeriodoAnterior(), false); }

// Automática (Alex, 9-dic-2026): un activador diario la corre; solo actúa del día 3 en adelante,
// solo con fact_global_auto = "si" y solo si quedan tickets del mes anterior sin factura (si un
// día falla, al día siguiente reintenta lo que falte). Avisa el resultado a la cuenta dueña del script.
function facturaGlobalAutomatica() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cfg = _factCfg(ss);
  if (!cfg.globalAuto) return "Apagada (fact_global_auto).";
  const periodo = _factPeriodoAnterior();
  const hoy = Utilities.formatDate(new Date(), TZ_MX, "yyyy-MM-dd");
  if (hoy <= _factLimitePeriodo(periodo)) return "Aún en plazo de clientes.";
  if (!Object.keys(_factGlobalJuntar(ss, periodo).grupos).length) return "Nada pendiente de " + periodo + ".";
  const res = facturaGlobalEmitir(periodo, false);
  try {
    const lineas = res.emitidas.map(function (e) { return "- " + e.formaPago + " " + (FACT_FORMAS_TXT[e.formaPago] || "") + ": " + e.tickets + " tickets, $" + e.total + " (UUID " + e.uuid + ")"; })
      .concat(res.errores.map(function (e) { return "- ERROR " + e.formaPago + " (" + e.tickets + " tickets): " + e.error; }));
    if (res.sinFormaDePago.length) lineas.push("", "Sin forma de pago (van como efectivo): " + res.sinFormaDePago.join(", "));
    if (res.aviso) lineas.push("", "AVISO: " + res.aviso);
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
      "Tarta Vasca — factura global " + periodo + (res.errores.length ? " (CON ERRORES)" : "") + (_factEsPrueba() ? " [PRUEBA]" : ""),
      "Factura global de " + periodo + ":\n\n" + lineas.join("\n") + "\n\nDetalle en la hoja Facturas.");
  } catch (e) { Logger.log("Aviso global: " + e); }
  return res;
}

// Ejecutar UNA VEZ desde el editor para dejar el activador diario (6 a.m.).
function facturaInstalarActivador() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "facturaGlobalAutomatica") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("facturaGlobalAutomatica").timeBased().everyDays(1).atHour(6).inTimezone(TZ_MX).create();
  return "Activador diario de la factura global instalado (6 a.m.). Se enciende con fact_global_auto = si.";
}

// ---------------------------------------------------------------------------------
// Consulta y cancelación de facturas (página facturas.html). Pide sesión con permiso de
// anular (Owner, Admin_Ventas o PermisosExtra.puedeAnular).
// ---------------------------------------------------------------------------------
// Motivos SAT que se ofrecen. 01 (con sustitución) no: exige timbrar antes la factura nueva.
const FACT_MOTIVOS = {
  "02": "Tiene errores (datos del cliente, forma de pago…). La compra queda libre para volver a facturarla.",
  "03": "La venta no se realizó (devolución o cancelación). Además hay que anular la venta en el sistema."
};
// Columnas de la hoja Facturas (base 0)
const FC = { fecha: 0, tipo: 1, folios: 2, id: 3, uuid: 4, serie: 5, rfc: 6, razon: 7, email: 8, total: 9, forma: 10, periodo: 11, estado: 12, usuario: 13, notas: 14 };

function _factFilaPorId(h, id) {
  const n = h.getLastRow() - 1;
  if (n < 1) return 0;
  const ids = h.getRange(2, FC.id + 1, n, 1).getValues();
  for (let i = 0; i < n; i++) if (String(ids[i][0]) === id) return i + 2;
  return 0;
}

// Quita la marca de factura de los tickets que apuntan a esa factura: quedan libres para
// volver a facturarse (el cliente con su clave) o para entrar en la global.
function _factLiberarVentas(ss, facturapiId) {
  const h = ss.getSheetByName("Ventas");
  const H = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0];
  const col = H.indexOf("factura") + 1;
  const n = h.getLastRow() - 1;
  if (!col || n < 1) return 0;
  const vals = h.getRange(2, col, n, 1).getValues();
  const ids = {};
  const idsCol = h.getRange(2, 1, n, 1).getValues();
  for (let i = 0; i < n; i++) {
    if (String(vals[i][0]).split("|")[1] === facturapiId) { vals[i][0] = ""; ids[String(idsCol[i][0])] = true; }
  }
  h.getRange(2, col, n, 1).setValues(vals);
  SpreadsheetApp.flush();
  return Object.keys(ids).length;
}

function _factFilaAObjeto(r, fila) {
  const tipo = String(r[FC.tipo]);
  const folio = String(r[FC.folios]);
  return {
    fila: fila, fecha: r[FC.fecha] instanceof Date ? Utilities.formatDate(r[FC.fecha], TZ_MX, "dd/MM/yyyy HH:mm") : String(r[FC.fecha]),
    tipo: tipo, folios: folio, id: String(r[FC.id]), uuid: String(r[FC.uuid]), serieFolio: String(r[FC.serie]),
    rfc: String(r[FC.rfc]), razon: String(r[FC.razon]), email: String(r[FC.email]), total: Number(r[FC.total]) || 0,
    forma: String(r[FC.forma]), periodo: String(r[FC.periodo]), estado: String(r[FC.estado]), notas: String(r[FC.notas]),
    // Para reimprimirle al cliente su clave si la perdió (solo facturas individuales)
    clave: tipo === "Individual" && /^(VTA|RES)-/.test(folio) ? factClave(folio) : ""
  };
}

// Si una cancelación quedó esperando que el cliente la acepte, pregunta a Facturapi cómo va.
function _factRevisarPendiente(ss, h, fila, r) {
  try {
    const inv = _fapi("get", "/invoices/" + r[FC.id]);
    if (inv.status === "canceled") {
      h.getRange(fila, FC.estado + 1).setValue("cancelada");
      _factLiberarVentas(ss, String(r[FC.id]));
      r[FC.estado] = "cancelada";
    } else if (inv.cancellation_status === "rejected") {
      h.getRange(fila, FC.estado + 1).setValue("vigente (el cliente rechazó la cancelación)");
      r[FC.estado] = "vigente (el cliente rechazó la cancelación)";
    }
  } catch (e) { Logger.log("Revisar cancelación: " + e); }
}

function facturaListar(body, sesion) {
  requierePuedeAnular(sesion);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const h = _factHojaFacturas(ss);
  const n = h.getLastRow() - 1;
  if (n < 1) return { ok: true, facturas: [], motivos: FACT_MOTIVOS, regimenes: FACT_REGIMENES, usos: FACT_USOS, prueba: _factEsPrueba() };
  const datos = h.getRange(2, 1, n, FACT_HEADERS.length).getValues();
  const q = String(body.q || "").trim().toUpperCase();
  const out = [];
  let revisadas = 0;
  for (let i = n - 1; i >= 0 && out.length < 100; i--) {
    const r = datos[i];
    if (q) {
      const texto = [r[FC.folios], r[FC.rfc], r[FC.razon], r[FC.uuid], r[FC.serie], r[FC.email]].join(" ").toUpperCase();
      if (texto.indexOf(q) === -1 && texto.indexOf(q.replace(/\D/g, "") || "§") === -1) continue;
    }
    if (String(r[FC.estado]) === "cancelacion_pendiente" && revisadas < 10) { revisadas++; _factRevisarPendiente(ss, h, i + 2, r); }
    out.push(_factFilaAObjeto(r, i + 2));
  }
  return { ok: true, facturas: out, motivos: FACT_MOTIVOS, regimenes: FACT_REGIMENES, usos: FACT_USOS, prueba: _factEsPrueba() };
}

function facturaCancelar(body, sesion) {
  requierePuedeAnular(sesion);
  const id = String(body.facturapiId || "");
  const motivo = String(body.motivo || "");
  if (!id) return { ok: false, error: "Falta la factura." };
  if (!FACT_MOTIVOS[motivo]) return { ok: false, error: "Elige el motivo de la cancelación." };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const lock = LockService.getScriptLock();
  try { lock.waitLock(30000); } catch (e) { return { ok: false, error: "El sistema está ocupado, intenta de nuevo en unos segundos." }; }
  try {
    const h = _factHojaFacturas(ss);
    const fila = _factFilaPorId(h, id);
    if (!fila) return { ok: false, error: "No encontré esa factura en la hoja Facturas." };
    const r = h.getRange(fila, 1, 1, FACT_HEADERS.length).getValues()[0];
    const estadoAntes = String(r[FC.estado]);
    if (estadoAntes === "cancelada") return { ok: false, error: "Esa factura ya está cancelada." };
    if (estadoAntes === "cancelacion_pendiente") return { ok: false, error: "Esa cancelación ya se pidió y está esperando que el cliente la acepte en el buzón del SAT." };

    const inv = _fapi("delete", "/invoices/" + encodeURIComponent(id) + "?motive=" + motivo);
    const cancelada = inv.status === "canceled";
    const pendiente = !cancelada && inv.cancellation_status === "pending";
    const estado = cancelada ? "cancelada" : pendiente ? "cancelacion_pendiente" : String(inv.status || "valid");
    const nota = "Cancelación " + motivo + " por " + sesion.usuario + " el " + Utilities.formatDate(new Date(), TZ_MX, "dd/MM/yyyy HH:mm");
    h.getRange(fila, FC.estado + 1).setValue(estado);
    h.getRange(fila, FC.notas + 1).setValue((r[FC.notas] ? r[FC.notas] + " · " : "") + nota);
    const liberados = cancelada ? _factLiberarVentas(ss, id) : 0;
    try { registrarAuditoria(sesion.usuario, sesion.rol, "FACTURA_CANCELADA", id + " " + r[FC.uuid] + " motivo " + motivo + " → " + estado); } catch (e) {}
    return {
      ok: true, estado: estado, liberados: liberados, prueba: _factEsPrueba(),
      mensaje: cancelada
        ? "Factura cancelada ante el SAT." + (liberados ? " La compra quedó libre: " + (motivo === "02" ? "el cliente puede volver a facturarla con su folio y clave (dentro del plazo)." : "si la venta no se realizó, anúlala también en el sistema.") : "")
        : pendiente ? "Cancelación pedida. El SAT le pide al cliente aceptarla en su buzón tributario (tiene 3 días hábiles; si no contesta, se da por aceptada). Revisa esta pantalla después."
        : "Facturapi respondió con estado " + estado + "."
    };
  } catch (e) {
    return { ok: false, error: "No se pudo cancelar: " + (e && e.message ? e.message : e) };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// Cliente que pide factura de una compra que ya entró en la global (Braun, 17-dic-2026), en este orden:
//  1. se cancela la global con motivo 04 "Operación nominativa relacionada en una factura global";
//  2. se emite otra global (mismo periodo y forma de pago) con los demás tickets;
//  3. se timbra la factura nominativa del cliente.
// Mientras tanto el ticket queda marcado "P|<global>" para que ninguna global lo vuelva a tomar. Si el
// paso 3 falla, se reintenta con la misma acción (con la marca P| se salta directo al paso 3).
// También sirve para facturar desde aquí una compra que nadie ha facturado (sin marca).
function facturaSacarDeGlobal(body, sesion) {
  requierePuedeAnular(sesion);
  body = body || {};
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cfg = _factCfg(ss);
  if (!cfg.activo) return { ok: false, error: "La facturación no está encendida." };
  const cli = _factValidarCliente(body.cliente || {});
  if (cli.error) return { ok: false, error: cli.error };
  const lock = LockService.getScriptLock();
  try { lock.waitLock(30000); } catch (e) { return { ok: false, error: "El sistema está ocupado, intenta de nuevo en unos segundos." }; }
  try {
    const idVenta = _factNormFolio(body.folio, ss);
    const t = idVenta ? _factLeerTicket(ss, idVenta) : null;
    if (!t || !_factEsVenta(t)) return { ok: false, error: "No encontré esa venta." };
    if (_factAntesDeInicio(cfg, t.fecha)) return { ok: false, error: "Esa venta es anterior a la fecha de arranque de la facturación (fact_desde)." };
    if (!_factFormaPago(t)) return { ok: false, error: "A esa venta le falta la forma de pago." };
    const marca = String(t.factura || "").split("|");
    if (marca[0] === "I") return { ok: false, error: "Esa venta ya tiene factura individual." };
    if (marca[0] !== "" && marca[0] !== "G" && marca[0] !== "P") return { ok: false, error: "Marca de factura desconocida en esa venta: " + t.factura };

    let globalNueva = null, errorGlobal = "";
    if (marca[0] === "G") {
      const r = _factSacarDeGlobalCancelar(ss, cfg, idVenta, marca[1], sesion);
      if (r.error) return { ok: false, error: r.error };
      globalNueva = r.globalNueva; errorGlobal = r.errorGlobal;
    }
    const res = _factTimbrarIndividual(ss, cfg, t, cli, sesion.usuario);
    res.globalCancelada = marca[0] === "G" ? marca[1] : "";
    res.globalNueva = globalNueva;
    res.errorGlobal = errorGlobal;
    try { registrarAuditoria(sesion.usuario, sesion.rol, "FACTURA_SACADA_DE_GLOBAL", idVenta + " → " + res.uuid + (res.globalCancelada ? " (global " + res.globalCancelada + " cancelada 04)" : "")); } catch (e) {}
    return res;
  } catch (e) {
    return { ok: false, error: "No se pudo terminar: " + (e && e.message ? e.message : e) + ". Busca la venta antes de reintentar: si ya salió de la global, el reintento solo timbra la factura del cliente." };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// Pasos 1 y 2 de facturaSacarDeGlobal. Quien llama tiene el candado del script.
function _factSacarDeGlobalCancelar(ss, cfg, idVenta, globalId, sesion) {
  const h = _factHojaFacturas(ss);
  const fila = _factFilaPorId(h, globalId);
  if (!fila) return { error: "No encontré la factura global " + globalId + " en la hoja Facturas." };
  const r = h.getRange(fila, 1, 1, FACT_HEADERS.length).getValues()[0];
  const periodo = String(r[FC.periodo]), forma = String(r[FC.forma]);

  // Los demás tickets de esa global, para volver a timbrarlos en la global nueva
  const V = _factHojaVentas(ss);
  const porId = {};
  for (let i = 1; i < V.datos.length; i++) {
    const id = String(V.datos[i][0]);
    if (id !== idVenta && String(V.datos[i][V.i.fact]).split("|")[1] === globalId) (porId[id] = porId[id] || []).push(i);
  }
  const resto = Object.keys(porId).map(function (id) { return _factArmarTicket(V, porId[id]); })
    .filter(function (x) { return !x.anulado; });

  const inv = _fapi("delete", "/invoices/" + encodeURIComponent(globalId) + "?motive=04");
  if (inv.status !== "canceled") {
    h.getRange(fila, FC.estado + 1).setValue(inv.cancellation_status === "pending" ? "cancelacion_pendiente" : String(inv.status || "valid"));
    return { error: "El SAT no confirmó la cancelación de la global (estado " + (inv.cancellation_status || inv.status) + "). Revísala en esta pantalla antes de reintentar." };
  }
  const nota = "Cancelación 04 por " + sesion.usuario + " el " + Utilities.formatDate(new Date(), TZ_MX, "dd/MM/yyyy HH:mm") + " para facturar " + idVenta;
  h.getRange(fila, FC.estado + 1).setValue("cancelada");
  h.getRange(fila, FC.notas + 1).setValue((r[FC.notas] ? r[FC.notas] + " · " : "") + nota);
  _factLiberarVentas(ss, globalId);
  _factMarcarVentas(ss, [idVenta], "P|" + globalId);

  if (!resto.length) return { globalNueva: null, errorGlobal: "" };
  try {
    const e = _factEmitirGlobal(ss, cfg, periodo, forma, resto, sesion.usuario, "Sustituye a " + (r[FC.serie] || globalId) + " sin " + idVenta, true);
    return { globalNueva: e, errorGlobal: "" };
  } catch (e) {
    return { globalNueva: null,
             errorGlobal: "La global nueva no se pudo timbrar (" + (e && e.message || e) + "). Sus " + resto.length +
                          " tickets quedaron libres: hay que correr facturaGlobalEmitir(\"" + periodo + "\", true) desde el editor." };
  }
}

function facturaDescargarAdmin(body, sesion) {
  requierePuedeAnular(sesion);
  const id = String(body.facturapiId || "");
  if (!id) return { ok: false, error: "Falta la factura." };
  const tipo = body.tipo === "xml" ? "xml" : "pdf";
  try {
    const blob = _fapi("get", "/invoices/" + encodeURIComponent(id) + "/" + tipo, null, true);
    return { ok: true, tipo: tipo, nombre: "Factura_" + id + "." + tipo, base64: Utilities.base64Encode(blob.getBytes()) };
  } catch (e) { return { ok: false, error: "No se pudo descargar: " + e.message }; }
}

// Para pasar de pruebas a vivo: correr UNA VEZ desde el editor, después de poner la llave sk_live.
// Quita de Ventas las marcas de las facturas de prueba (notas "PRUEBA…") para que esos tickets
// no se queden fuera de la global real, y las deja en la hoja Facturas como "prueba_archivada".
function facturaLimpiarPruebas() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const h = _factHojaFacturas(ss);
  const n = h.getLastRow() - 1;
  if (n < 1) return "Sin facturas.";
  const datos = h.getRange(2, 1, n, FACT_HEADERS.length).getValues();
  let facturas = 0, tickets = 0;
  for (let i = 0; i < n; i++) {
    if (String(datos[i][FC.notas]).indexOf("PRUEBA") !== 0 || datos[i][FC.estado] === "prueba_archivada") continue;
    tickets += _factLiberarVentas(ss, String(datos[i][FC.id]));
    h.getRange(i + 2, FC.estado + 1).setValue("prueba_archivada");
    facturas++;
  }
  const msg = "Facturas de prueba archivadas: " + facturas + ". Tickets liberados: " + tickets + ".";
  Logger.log(msg);
  return msg;
}

// Acciones con sesión (solo Owner) para usarlas desde la app más adelante.
function facturaGlobalAccion(body, sesion) {
  soloOwner(sesion);
  if (body.emitir === true) return facturaGlobalEmitir(body.periodo, false);
  return facturaGlobalVistaPrevia(body.periodo);
}

// Prueba de conexión: correr desde el editor después de poner FACTURAPI_KEY.
function facturaProbarConexion() {
  const org = _fapi("get", "/organizations/me", null);
  Logger.log("Modo: " + (_factEsPrueba() ? "PRUEBA" : "EN VIVO") + " | Organización: " + JSON.stringify(org).substring(0, 300));
  return org;
}

// =================================================================================
// QR en PNG (sin red): codificador QR modo byte, corrección M, versiones 1 a 10,
// y PNG de 1 bit sin comprimir. Basado en el algoritmo de referencia de la norma.
// =================================================================================
const _QR_ECC_M = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const _QR_BLOQUES_M = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

function _qrRawModulos(v) {
  let r = (16 * v + 128) * v + 64;
  if (v >= 2) { const na = Math.floor(v / 7) + 2; r -= (25 * na - 10) * na - 55; if (v >= 7) r -= 36; }
  return r;
}
function _qrDataCodewords(v) { return Math.floor(_qrRawModulos(v) / 8) - _QR_ECC_M[v] * _QR_BLOQUES_M[v]; }
function _gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
  return z & 0xFF;
}
function _rsDivisor(grado) {
  const r = []; for (let i = 0; i < grado - 1; i++) r.push(0); r.push(1);
  let raiz = 1;
  for (let i = 0; i < grado; i++) {
    for (let j = 0; j < r.length; j++) { r[j] = _gfMul(r[j], raiz); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
    raiz = _gfMul(raiz, 0x02);
  }
  return r;
}
function _rsResto(datos, div) {
  const r = div.map(function () { return 0; });
  datos.forEach(function (b) {
    const f = b ^ r.shift(); r.push(0);
    div.forEach(function (c, i) { r[i] ^= _gfMul(c, f); });
  });
  return r;
}

function qrMatriz(texto) {
  const bytes = [];
  const utf = Utilities.newBlob(String(texto)).getBytes();
  for (let i = 0; i < utf.length; i++) bytes.push(utf[i] & 0xFF);
  let v = 1;
  for (; v <= 10; v++) { const cc = v < 10 ? 8 : 16; if (4 + cc + 8 * bytes.length <= _qrDataCodewords(v) * 8) break; }
  if (v > 10) throw new Error("Texto demasiado largo para el QR.");
  // Bits de datos
  const bits = [];
  const poner = function (val, n) { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  poner(4, 4); poner(bytes.length, v < 10 ? 8 : 16);
  bytes.forEach(function (b) { poner(b, 8); });
  const cap = _qrDataCodewords(v) * 8;
  poner(0, Math.min(4, cap - bits.length));
  poner(0, (8 - bits.length % 8) % 8);
  for (let pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) poner(pad, 8);
  const datos = [];
  for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k]; datos.push(b); }
  // Corrección de errores e intercalado
  const nb = _QR_BLOQUES_M[v], ecl = _QR_ECC_M[v], raw = Math.floor(_qrRawModulos(v) / 8);
  const cortos = nb - raw % nb, largoCorto = Math.floor(raw / nb);
  const div = _rsDivisor(ecl), bloques = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const d = datos.slice(k, k + largoCorto - ecl + (i < cortos ? 0 : 1)); k += d.length;
    const e = _rsResto(d, div);
    if (i < cortos) d.push(0);
    bloques.push(d.concat(e));
  }
  const cw = [];
  for (let i = 0; i < bloques[0].length; i++) bloques.forEach(function (b, j) { if (i !== largoCorto - ecl || j >= cortos) cw.push(b[i]); });
  // Matriz
  const n = v * 4 + 17;
  const m = [], fn = [];
  for (let y = 0; y < n; y++) { m.push(new Array(n).fill(false)); fn.push(new Array(n).fill(false)); }
  const set = function (x, y, d) { m[y][x] = d; fn[y][x] = true; };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = function (cx, cy) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy;
      if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(n - 4, 3); finder(3, n - 4);
  if (v > 1) {
    const na = Math.floor(v / 7) + 2, paso = Math.ceil((v * 4 + 4) / (na * 2 - 2)) * 2, pos = [6];
    for (let p = n - 7; pos.length < na; p -= paso) pos.splice(1, 0, p);
    for (let i = 0; i < na; i++) for (let j = 0; j < na; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  const formato = function (mask) {
    const d = (0 << 3) | mask;     // nivel M = 00
    let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = ((d << 10) | r) ^ 0x5412, bit = function (i) { return ((b >>> i) & 1) !== 0; };
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, true);
  };
  formato(0);
  if (v >= 7) {
    let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
    const b = (v << 12) | r;
    for (let i = 0; i < 18; i++) { const bt = ((b >>> i) & 1) !== 0, a = n - 11 + i % 3, c = Math.floor(i / 3); set(a, c, bt); set(c, a, bt); }
  }
  // Datos en zigzag
  let i = 0;
  for (let der = n - 1; der >= 1; der -= 2) {
    if (der === 6) der = 5;
    for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) {
      const x = der - j, arriba = ((der + 1) & 2) === 0, y = arriba ? n - 1 - vert : vert;
      if (!fn[y][x] && i < cw.length * 8) { m[y][x] = ((cw[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0; i++; }
    }
  }
  // Máscara con menor penalización
  const invierte = function (mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0; case 1: return y % 2 === 0; case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0; case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return x * y % 2 + x * y % 3 === 0; case 6: return (x * y % 2 + x * y % 3) % 2 === 0;
      default: return ((x + y) % 2 + x * y % 3) % 2 === 0;
    }
  };
  const aplicar = function (mask) {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fn[y][x] && invierte(mask, x, y)) m[y][x] = !m[y][x];
  };
  let mejor = 0, minPen = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    aplicar(mask); formato(mask);
    const pen = _qrPenalizacion(m, n);
    if (pen < minPen) { minPen = pen; mejor = mask; }
    aplicar(mask);
  }
  aplicar(mejor); formato(mejor);
  return m;
}

function _qrPenalizacion(m, n) {
  let pen = 0, oscuros = 0;
  const patA = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], patB = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const linea = function (get) {
    let run = 1;
    for (let k = 1; k < n; k++) {
      if (get(k) === get(k - 1)) { run++; if (run === 5) pen += 3; else if (run > 5) pen++; }
      else run = 1;
    }
    for (let k = 0; k + 11 <= n; k++) {
      let a = true, b = true;
      for (let q = 0; q < 11; q++) { const c = get(k + q) ? 1 : 0; if (c !== patA[q]) a = false; if (c !== patB[q]) b = false; }
      if (a) pen += 40; if (b) pen += 40;
    }
  };
  for (let y = 0; y < n; y++) linea(function (x) { return m[y][x]; });
  for (let x = 0; x < n; x++) linea(function (y) { return m[y][x]; });
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    const c = m[y][x];
    if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) pen += 3;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) oscuros++;
  const total = n * n;
  pen += (Math.ceil(Math.abs(oscuros * 20 - total * 10) / total) - 1) * 10;
  return pen;
}

// PNG en escala de grises de 1 bit (0 = negro). "escala" = pixeles por módulo; margen de 4 módulos.
function qrPngBase64(texto, escala) {
  const m = qrMatriz(texto), n = m.length, borde = 4;
  escala = escala || 4;
  const lado = (n + borde * 2) * escala, bpr = Math.ceil(lado / 8);
  const raw = [];
  for (let py = 0; py < lado; py++) {
    raw.push(0);                       // filtro "ninguno"
    const my = Math.floor(py / escala) - borde;
    for (let bx = 0; bx < bpr; bx++) {
      let byte = 0;
      for (let k = 0; k < 8; k++) {
        const px = bx * 8 + k, mx = Math.floor(px / escala) - borde;
        const oscuro = px < lado && my >= 0 && my < n && mx >= 0 && mx < n && m[my][mx];
        byte = (byte << 1) | (oscuro ? 0 : 1);
      }
      raw.push(byte);
    }
  }
  // zlib sin comprimir (bloques "stored")
  const z = [0x78, 0x01];
  for (let off = 0; off < raw.length || off === 0; off += 65535) {
    const len = Math.min(65535, raw.length - off), ultimo = off + len >= raw.length;
    z.push(ultimo ? 1 : 0, len & 0xFF, len >>> 8, (~len) & 0xFF, ((~len) >>> 8) & 0xFF);
    for (let k = 0; k < len; k++) z.push(raw[off + k]);
    if (ultimo) break;
  }
  let a = 1, b = 0;
  for (let k = 0; k < raw.length; k++) { a = (a + raw[k]) % 65521; b = (b + a) % 65521; }
  z.push((b >>> 8) & 0xFF, b & 0xFF, (a >>> 8) & 0xFF, a & 0xFF);
  const u32 = function (x) { return [(x >>> 24) & 0xFF, (x >>> 16) & 0xFF, (x >>> 8) & 0xFF, x & 0xFF]; };
  const crcTabla = [];
  for (let k = 0; k < 256; k++) { let c = k; for (let q = 0; q < 8; q++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); crcTabla.push(c >>> 0); }
  const chunk = function (tipo, datos) {
    const t = [tipo.charCodeAt(0), tipo.charCodeAt(1), tipo.charCodeAt(2), tipo.charCodeAt(3)];
    let c = 0xFFFFFFFF;
    t.concat(datos).forEach(function (x) { c = crcTabla[(c ^ x) & 0xFF] ^ (c >>> 8); });
    return u32(datos.length).concat(t, datos, u32((c ^ 0xFFFFFFFF) >>> 0));
  };
  const ihdr = u32(lado).concat(u32(lado), [1, 0, 0, 0, 0]);
  const png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A].concat(chunk("IHDR", ihdr), chunk("IDAT", z), chunk("IEND", []));
  return Utilities.base64Encode(png.map(function (x) { return x > 127 ? x - 256 : x; }));
}
