// Reportes diarios de La Tarta Vasca: proyecto de Apps Script APARTE del sistema.
// Solo LEE la hoja del sistema; nunca escribe en ella. Escribe en su propia hoja
// ("Tablero en vivo") y manda los correos de las 7:00, 13:00 y 19:00.

const ID_HOJA_SISTEMA = "1If_QmZL89krnRfX2DlJaHSp9VD7FE2fO766pd-rvcyI";
const NOMBRE_TABLERO = "Tarta Vasca — Tablero en vivo (se llena solo, no editar)";
const NOMBRE_DOCUMENTO = "Tarta Vasca — Reporte en vivo para Claude (se llena solo, no editar)";

// México no tiene horario de verano desde 2022: CDMX es UTC-6 todo el año.
const DESFASE_CDMX_HORAS = -6;

const SUCURSALES_REPORTE = ["Polanco", "Cuajimalpa", "Bosques"];
const GRUPO_RUTAS = "Rutas";                 // ventas con canal "Ruta" se reportan aparte
const GRUPOS_REPORTE = ["Polanco", "Cuajimalpa", "Bosques", GRUPO_RUTAS];

const UMBRAL_STOCK_BAJO = 2;                 // 2 piezas o menos = bajo (StockLimites está vacía)
const DIAS_PARA_AGOTADOS = 14;               // agotado = se vendió en estos días y hoy hay 0
const DIAS_HISTORIA_TABLERO = 90;
const PRODUCTOS_NO_TARTA = ["AGUA", "VELAS"];

// El tablero se refresca cada 10 min solo en este horario (cuida la cuota de Apps Script).
const HORA_INICIO_TABLERO = 7;
const HORA_FIN_TABLERO = 22;

const HORA_CORREO_MANANA = 7;
const HORA_CORREO_MEDIODIA = 13;
const HORA_CORREO_NOCHE = 19;

// Propiedades del script (Archivo → Configuración del proyecto → Propiedades):
//   DESTINATARIOS  correos separados por coma. Vacío = solo el dueño del script.
//   MODO_PRUEBA    "SI" (por defecto) pone [PRUEBA] en el asunto.
//   TABLERO_ID     lo llena solo el primer refresco.
const PROP_DESTINATARIOS = "DESTINATARIOS";
const PROP_MODO_PRUEBA = "MODO_PRUEBA";
const PROP_TABLERO_ID = "TABLERO_ID";
const PROP_DOCUMENTO_ID = "DOCUMENTO_ID";
const PROP_ULTIMO_AVISO_ERROR = "ULTIMO_AVISO_ERROR";
const MINUTOS_ENTRE_AVISOS_ERROR = 180;
