# Reportes diarios (proyecto de Apps Script aparte)

Manda el reporte a las 7:00 (cierre de ayer + mes) y a las 13:00 y 19:00 (cómo va hoy a esa hora contra el mismo día de la semana pasada + mes), todos los días. Además llena la hoja "Tablero en vivo" cada 10 minutos (7:00 a 22:00), que es lo que lee Claude cuando Rebeca pregunta desde el celular: pestaña **Completo**, con el conector de **Google Sheets** (rango `Completo!A1:B60`). El conector de Drive recorta las pestañas y no sirve para el detalle.

- **Solo lee** la hoja del sistema (`ID_HOJA_SISTEMA`). Nunca escribe en ella ni toca `backend/`.
- Proyecto: https://script.google.com/d/1QDPL2jt2l_S0bb9Rj_k-4vkTOQhE9EWHyQAMPKDB95qWXjqjszueGqfk/edit (cuenta grinbergalex@gmail.com).
- Subir cambios: `cd reportes-diarios && clasp push`. No hay implementación web: los activadores usan siempre el código más reciente.

## Archivos

| Archivo | Qué hace |
|---|---|
| `Config.js` | Constantes y nombres de propiedades |
| `Lectura.js` | Lee la hoja del sistema por nombre de columna y normaliza fechas |
| `Calculos.js` | Cálculos puros (sin servicios de Google: se prueban con Node) |
| `Correo.js` | HTML de los correos (estilos en línea) |
| `Tablero.js` | Escribe las pestañas del Tablero en vivo |
| `Principal.js` | Funciones de los activadores, `instalar()` y `probarAhora()` |

## Puesta en marcha (una vez, desde el editor)

1. Ejecutar `instalar` y autorizar. Crea los activadores y el Tablero (su ID queda en la propiedad `TABLERO_ID`).
2. Opcional: `probarAhora` manda los dos correos en ese momento.

## Propiedades del script

- `DESTINATARIOS`: correos separados por coma. Vacío = solo el dueño del script.
- `MODO_PRUEBA`: `SI` por defecto (pone [PRUEBA] en el asunto). `NO` para quitarlo.

A Rebeca no se le agrega sin el OK de Alex.

## Reglas de los números

- Venta = como `_ventaVendidaDeVerdad` del sistema (ni anulada ni reserva sin entregar), y además sin mermas ni cortesías (`tipo_op = Regalo`).
- "Rutas" = canal Ruta (sale de Bosques). "Bosques" = solo su mostrador.
- Ticket promedio solo de mostrador: una ruta se captura como un solo ticket.
- Bajo = 2 piezas o menos (la pestaña StockLimites está vacía). Agotado = se vendió en los últimos 14 días y hoy hay 0.
- Metas = pestaña Objetivos (piezas por sucursal y mes).
