// Puntos de entrada. Los activadores llaman a estas funciones; instalar() los crea.

function correoManana() { conAviso("Correo de las 7:00", () => mandarReporte("manana")); }
function correoMediodia() { conAviso("Correo de las 13:00", () => mandarReporte("corte")); }
function correoNoche() { conAviso("Correo de las 19:00", () => mandarReporte("corte")); }

function refrescarTablero() {
  const h = partesCdmx(new Date()).h;
  if (h < HORA_INICIO_TABLERO || h > HORA_FIN_TABLERO) return;
  conAviso("Refresco del Tablero", () => refrescarTableroCon(leerFuente(), new Date()));
}

function mandarReporte(momento) {
  const datos = armarDatos(leerFuente(), new Date(), momento);
  const prueba = modoPrueba();
  const correo = momento === "manana" ? correoMananaHtml(datos, prueba) : correoCorteHtml(datos, prueba);
  MailApp.sendEmail({ to: destinatarios(), subject: correo.asunto, htmlBody: correo.html, name: "La Tarta Vasca · Reportes" });
}

function destinatarios() {
  const lista = (PropertiesService.getScriptProperties().getProperty(PROP_DESTINATARIOS) || "").trim();
  return lista || Session.getEffectiveUser().getEmail();
}

function modoPrueba() {
  return (PropertiesService.getScriptProperties().getProperty(PROP_MODO_PRUEBA) || "SI").toUpperCase() !== "NO";
}

// Si algo falla, avisa por correo solo al dueño, máximo una vez cada 3 horas.
function conAviso(nombre, fn) {
  try {
    return fn();
  } catch (e) {
    console.error(nombre + ": " + e.stack);
    const props = PropertiesService.getScriptProperties();
    const ultimo = Number(props.getProperty(PROP_ULTIMO_AVISO_ERROR) || 0);
    if (Date.now() - ultimo > MINUTOS_ENTRE_AVISOS_ERROR * 60000) {
      props.setProperty(PROP_ULTIMO_AVISO_ERROR, String(Date.now()));
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "Tarta Vasca · reportes · falló: " + nombre,
        "No salió: " + nombre + "\n\nError: " + e.message + "\n\nNo se tocó nada del sistema; el punto de venta sigue igual.");
    }
  }
}

// ---------- Una sola vez, desde el editor ----------

// Crea los activadores (borra los anteriores de este proyecto) y hace un primer refresco.
function instalar() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("refrescarTablero").timeBased().everyMinutes(10).create();
  [["correoManana", HORA_CORREO_MANANA], ["correoMediodia", HORA_CORREO_MEDIODIA], ["correoNoche", HORA_CORREO_NOCHE]]
    .forEach(([fn, hora]) => ScriptApp.newTrigger(fn).timeBased().atHour(hora).nearMinute(0).everyDays(1)
      .inTimezone("America/Mexico_City").create());
  const url = refrescarTableroCon(leerFuente(), new Date());
  console.log("Listo. Tablero: " + url + " · correos a: " + destinatarios());
}

// Para probar sin esperar: manda ahora los dos tipos de correo y refresca el tablero.
function probarAhora() {
  mandarReporte("manana");
  mandarReporte("corte");
  console.log("Tablero: " + refrescarTableroCon(leerFuente(), new Date()));
}
