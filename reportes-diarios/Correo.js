// Arma el HTML de los correos. Estilos en línea: Gmail ignora buena parte del <style>.

const E = {
  hoja: "max-width:640px;margin:0 auto;background:#ffffff;padding:20px 22px 26px;font-family:Helvetica,Arial,sans-serif;color:#2b2420",
  h1: "font-size:20px;margin:0 0 2px",
  sub: "color:#7a6d63;font-size:13px;margin:0 0 14px",
  h2: "font-size:14px;margin:20px 0 6px;padding-bottom:4px;border-bottom:2px solid #c8a27a",
  kpiTabla: "width:100%;border-collapse:separate;border-spacing:6px 0;margin:0 -6px",
  kpi: "border:1px solid #eadfd3;border-radius:10px;padding:9px 11px;vertical-align:top",
  kpiL: "font-size:11px;color:#7a6d63;text-transform:uppercase",
  kpiV: "font-size:21px;font-weight:bold;margin-top:2px",
  tabla: "width:100%;border-collapse:collapse;font-size:13px",
  th: "text-align:left;color:#7a6d63;font-weight:600;font-size:11px;text-transform:uppercase;padding:4px 6px",
  thN: "text-align:right;color:#7a6d63;font-weight:600;font-size:11px;text-transform:uppercase;padding:4px 6px",
  td: "padding:5px 6px;border-top:1px solid #f0e8df",
  tdN: "padding:5px 6px;border-top:1px solid #f0e8df;text-align:right",
  ul: "margin:4px 0 0;padding-left:18px;font-size:13px;line-height:1.5",
  ojo: "background:#fbeeee;border-left:3px solid #b3261e;padding:8px 10px;font-size:13px;margin-top:6px",
  nota: "font-size:11px;color:#9a8d83;margin-top:18px;line-height:1.5",
  prueba: "background:#fff3cd;border:1px solid #e0c46c;color:#6b5300;font-size:12px;padding:6px 10px;border-radius:6px;margin-bottom:12px"
};
const COLOR_SIGNO = { "1": "#1e7a43", "0": "#7a6d63", "-1": "#b3261e" };

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function spanCambio(actual, anterior) {
  const c = cambio(actual, anterior);
  return '<span style="color:' + COLOR_SIGNO[String(c.signo)] + '">' + c.texto + "</span>";
}

function kpis(lista) {
  return '<table style="' + E.kpiTabla + '"><tr>' + lista.map(k =>
    '<td style="' + E.kpi + '"><div style="' + E.kpiL + '">' + k[0] + '</div><div style="' + E.kpiV + '">' + k[1] +
    '</div><div style="font-size:12px;margin-top:2px">' + (k[2] || "") + "</div></td>").join("") + "</tr></table>";
}

function tabla(encabezados, filas) {
  const head = encabezados.map((h, n) => '<th style="' + (n ? E.thN : E.th) + '">' + h + "</th>").join("");
  const body = filas.map(f => "<tr>" + f.map((c, n) => '<td style="' + (n ? E.tdN : E.td) + '">' + c + "</td>").join("") + "</tr>").join("");
  return '<table style="' + E.tabla + '"><tr>' + head + "</tr>" + body + "</table>";
}

function lista(items) {
  return items.length ? '<ul style="' + E.ul + '">' + items.map(i => "<li>" + i + "</li>").join("") + "</ul>" : "";
}

function h2(t) {
  return '<div style="' + E.h2 + '">' + t + "</div>";
}

// ---------- Bloques ----------

function bloqueKpisDia(d) {
  const a = d.actual, b = d.anterior;
  return kpis([
    ["Venta", pesos(a.total.venta), spanCambio(a.total.venta, b.total.venta) + " vs " + pesos(b.total.venta)],
    ["Tickets mostrador", entero(a.mostrador.tickets), spanCambio(a.mostrador.tickets, b.mostrador.tickets) + " vs " + entero(b.mostrador.tickets)],
    ["Ticket promedio", pesos(a.mostrador.ticketPromedio), spanCambio(a.mostrador.ticketPromedio, b.mostrador.ticketPromedio) + " vs " + pesos(b.mostrador.ticketPromedio)],
    ["Piezas", entero(a.total.piezas), spanCambio(a.total.piezas, b.total.piezas) + " vs " + entero(b.total.piezas)]
  ]);
}

function bloqueSucursales(d) {
  const filas = GRUPOS_REPORTE.map(g => {
    const x = d.actual.porGrupo[g], y = d.anterior.porGrupo[g];
    const nombre = g === GRUPO_RUTAS ? "Rutas (desde Bosques)" : (g === "Bosques" ? "Bosques (mostrador)" : g);
    return [nombre, pesos(x.venta), spanCambio(x.venta, y.venta), entero(x.tickets), pesos(x.efectivo)];
  });
  filas.push(["<b>Total</b>", "<b>" + pesos(d.actual.total.venta) + "</b>", spanCambio(d.actual.total.venta, d.anterior.total.venta),
    entero(d.actual.total.tickets), pesos(d.actual.total.efectivo)]);
  return h2("Por sucursal") + tabla(["Sucursal", "Venta", "vs " + etiquetaDiaCorta(d.comparado), "Tickets", "Efectivo"], filas);
}

function bloqueCanalesPagos(d) {
  const canales = Object.keys(d.actual.porCanal).sort((x, y) => d.actual.porCanal[y] - d.actual.porCanal[x]);
  const metodos = Object.keys(d.actual.porMetodo).sort((x, y) => d.actual.porMetodo[y] - d.actual.porMetodo[x]);
  const nombreCanal = c => ({ Tienda: "Mostrador", Ruta: "Rutas" })[c] || c;
  return h2("Por canal y forma de pago") +
    tabla(["Canal", "Venta", "vs " + etiquetaDiaCorta(d.comparado)],
      canales.map(c => [nombreCanal(c), pesos(d.actual.porCanal[c]), spanCambio(d.actual.porCanal[c], d.anterior.porCanal[c] || 0)])) +
    '<div style="height:8px"></div>' +
    tabla(["Forma de pago", "Monto"], metodos.map(m => [m, pesos(d.actual.porMetodo[m])]));
}

function bloqueProductos(d, cuantos) {
  const top = d.actual.productos.slice(0, cuantos);
  const sab = Object.keys(d.actual.porSabor).sort((x, y) => d.actual.porSabor[y] - d.actual.porSabor[x]);
  const totalPz = d.actual.total.piezas || 1;
  const notas = [];
  if (sab.length) {
    const s = sab[0];
    notas.push("<b>" + esc(s) + "</b> fue " + Math.round(d.actual.porSabor[s] / totalPz * 100) + "% de las piezas (" +
      entero(d.actual.porSabor[s]) + " de " + entero(d.actual.total.piezas) + ").");
  }
  const movs = sab.map(s => ({ s, a: d.actual.porSabor[s] || 0, b: d.anterior.porSabor[s] || 0 }))
    .concat(Object.keys(d.anterior.porSabor).filter(s => !d.actual.porSabor[s]).map(s => ({ s, a: 0, b: d.anterior.porSabor[s] })))
    .filter(x => Math.abs(x.a - x.b) >= 5).sort((x, y) => (y.a - y.b) - (x.a - x.b));
  const suben = movs.filter(x => x.a > x.b).slice(0, 2), bajan = movs.filter(x => x.a < x.b).slice(-2).reverse();
  if (suben.length || bajan.length) {
    notas.push((suben.length ? "Suben " + suben.map(x => "<b>" + esc(x.s) + "</b> (" + entero(x.a) + " vs " + entero(x.b) + ")").join(" y ") : "") +
      (suben.length && bajan.length ? "; " : "") +
      (bajan.length ? "bajan " + bajan.map(x => "<b>" + esc(x.s) + "</b> (" + entero(x.a) + " vs " + entero(x.b) + ")").join(" y ") : "") + ".");
  }
  return h2("Lo que más se vendió") +
    tabla(["Producto", "Piezas", "Venta"], top.map(p => [esc(p.sabor + " " + p.tamano.toLowerCase()), entero(p.piezas), pesos(p.venta)])) +
    lista(notas);
}

function textoPedido(p) {
  return esc(p.sucursal + (p.canal === "Domicilio" ? " (domicilio)" : "") + ": " + p.piezas.join(", ") +
    (p.entrega ? " · entrega " + p.entrega.slice(8) + "/" + p.entrega.slice(5, 7) : "") + (p.estado ? " · " + p.estado : ""));
}

function bloquePedidos(d) {
  const pe = d.pedidos;
  let html = h2("Pedidos (Shopify, bot, teléfono)");
  html += lista(["<b>Para hoy (" + pe.paraHoy.length + "):</b>"]) + lista(pe.paraHoy.map(textoPedido));
  if (pe.proximos.length) html += lista(["<b>Próximos 7 días (" + pe.proximos.length + "):</b>"]) + lista(pe.proximos.slice(0, 8).map(textoPedido));
  if (pe.sinFecha.length) html += lista(["<b>Sin fecha de entrega (" + pe.sinFecha.length + "):</b>"]) + lista(pe.sinFecha.map(textoPedido));
  html += lista(["Entraron " + (d.momento === "manana" ? "ayer" : "hoy") + ": " + pe.nuevos.length + "."]);
  if (pe.porRevisar.length) {
    html += '<div style="' + E.ojo + '"><b>Por revisar (' + pe.porRevisar.length + "):</b> no se registraron como entregados." +
      lista(pe.porRevisar.map(textoPedido)) + "</div>";
  }
  return html;
}

function textoPieza(m) {
  return esc(m.sucursal + ": " + entero(m.piezas) + " " + m.sabor + " " + m.tamano.toLowerCase() + (m.nota ? " · " + m.nota : ""));
}

function bloqueMermas(d) {
  const piezasCortesia = d.cortesias.reduce((s, c) => s + c.piezas, 0);
  return h2("Mermas y cortesías") +
    lista([d.mermas.length ? "<b>Mermas:</b>" : "Sin mermas registradas."]) + lista(d.mermas.map(textoPieza)) +
    lista([d.cortesias.length ? "<b>Cortesías (" + entero(piezasCortesia) + " piezas a $0):</b>" : "Sin cortesías."]) +
    lista(d.cortesias.map(textoPieza));
}

function bloqueCaja(d) {
  return h2("Caja") + lista(d.caja.map(c => "<b>" + c.sucursal + ":</b> " + esc(c.estado) +
    (c.aperturaPor ? " · abrió " + esc(c.aperturaPor) + " con " + pesos(c.efectivoApertura) : "")));
}

function bloqueInventario(d, soloAlertas) {
  const items = SUCURSALES_REPORTE.map(s => {
    const x = d.inventario[s];
    const partes = [];
    if (x.agotados.length) partes.push('<span style="color:#b3261e">agotado: ' + x.agotados.map(i => esc(i.sabor + " " + i.tamano.toLowerCase())).join(", ") + "</span>");
    if (x.bajos.length) partes.push("bajo: " + x.bajos.map(i => esc(i.sabor + " " + i.tamano.toLowerCase()) + " " + i.piezas).join(", "));
    return "<b>" + s + "</b> (" + entero(x.total) + " piezas): " + (partes.length ? partes.join(" · ") : "todo con más de " + UMBRAL_STOCK_BAJO + " piezas.");
  });
  return h2(soloAlertas ? "Inventario ahora" : "Inventario al abrir hoy") + lista(items);
}

function bloqueMes(d) {
  const m = d.mes;
  let html = h2("Cómo vamos en " + m.nombreMes + " (1 al " + m.dia + (m.dia > m.diasCompletos ? ", hoy hasta ahora" : "") + ")");
  html += kpis([
    ["Venta del mes", pesos(m.actual.total.venta), m.diasCompletos
      ? "al cierre del día " + m.diasCompletos + ": " + spanCambio(m.completo.total.venta, m.anterior.total.venta) + " vs 1-" + m.diasCompletos + " " + m.nombreMesAnterior.slice(0, 3)
      : "primer día del mes"],
    ["Si sigue este ritmo", m.proyeccion ? pesos(m.proyeccion) : "—", m.nombreMesAnterior + " cerró en " + pesos(m.anteriorCompleto.total.venta)]
  ]);
  const conMeta = m.metasGrupo.filter(x => x.meta > 0);
  if (conMeta.length) {
    html += '<div style="height:8px"></div>' + tabla(["Meta de piezas", "Llevamos", "Meta", "Avance", "Al ritmo"],
      conMeta.map(x => {
        const va = x.proyeccionPiezas >= x.meta;
        return [x.grupo, entero(x.piezas), entero(x.meta),
          '<span style="color:' + (x.avance >= 1 ? "#1e7a43" : (x.avance >= m.avanceMes ? "#7a6d63" : "#b3261e")) + '">' + Math.round(x.avance * 100) + "%</span>",
          '<span style="color:' + (va ? "#1e7a43" : "#b3261e") + '">' + entero(x.proyeccionPiezas) + (va ? " ✓" : "") + "</span>"];
      }));
    html += lista(["Vamos en el día " + m.diasCompletos + " de " + m.totalDias + " (" + Math.round(m.avanceMes * 100) + "% del mes). \"Al ritmo\" = piezas con las que cerraría el mes si sigue igual."]);
  }
  return html;
}

function bloqueSemana(d) {
  const s = d.semanaPasada;
  return lista(["La semana pasada (lun " + Number(d.semanaPasadaDesde.slice(8)) + " a dom " + Number(sumarDias(d.semanaPasadaDesde, 6).slice(8)) +
    ") cerró en <b>" + pesos(s.total.venta) + "</b>, con " + entero(s.total.tickets) + " tickets."]);
}

// ---------- Correos completos ----------

function encabezado(titulo, sub, prueba) {
  return '<div style="background:#f4efe8;padding:12px 0"><div style="' + E.hoja + '">' +
    (prueba ? '<div style="' + E.prueba + '">PRUEBA · por ahora solo le llega a Alex</div>' : "") +
    '<div style="' + E.h1 + '">' + titulo + '</div><div style="' + E.sub + '">' + sub + "</div>";
}

const PIE = '<div style="' + E.nota + '">Se arma solo con lo capturado en el sistema. Venta = sin anuladas y sin pedidos que aún no se entregan. ' +
  "Las cortesías (regalos a $0) no cuentan como venta ni como piezas. Ticket promedio solo de mostrador: una ruta se registra como un solo ticket. Bajo = " + UMBRAL_STOCK_BAJO + " piezas o menos.</div></div></div>";

function correoMananaHtml(d, prueba) {
  const html = encabezado("Buenos días, Rebeca", "Así cerró el <b>" + etiquetaDia(d.dia) + "</b> · comparado con el " + etiquetaDia(d.comparado), prueba) +
    bloqueKpisDia(d) + bloqueSucursales(d) + bloqueCanalesPagos(d) + bloqueProductos(d, 6) + bloquePedidos(d) +
    bloqueMermas(d) + bloqueCaja(d) + bloqueInventario(d, false) + bloqueMes(d) + bloqueSemana(d) + PIE;
  const asunto = "Tarta Vasca · cierre del " + etiquetaDiaCorta(d.dia) + " · " + pesos(d.actual.total.venta) +
    " (" + cambio(d.actual.total.venta, d.anterior.total.venta).texto + ")";
  return { asunto: (prueba ? "[PRUEBA] " : "") + asunto, html };
}

function correoCorteHtml(d, prueba) {
  const html = encabezado("Cómo vamos hoy a las " + d.hora, etiquetaDia(d.dia) + " · comparado con el " + etiquetaDia(d.comparado) + " a la misma hora", prueba) +
    bloqueKpisDia(d) + bloqueSucursales(d) + bloqueProductos(d, 4) + bloquePedidos(d) + bloqueInventario(d, true) +
    (d.mermas.length || d.cortesias.length ? bloqueMermas(d) : "") + bloqueCaja(d) + bloqueMes(d) + PIE;
  const asunto = "Tarta Vasca · hoy a las " + d.hora + " · " + pesos(d.actual.total.venta) +
    " (" + cambio(d.actual.total.venta, d.anterior.total.venta).texto + " vs " + etiquetaDiaCorta(d.comparado) + ")";
  return { asunto: (prueba ? "[PRUEBA] " : "") + asunto, html };
}
