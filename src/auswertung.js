// Admin-Seite „Auswertung“: Anmeldungen pro Tag und Woche, kumulierter Verlauf, Schwerpunkte je Slot.
// Die Diagramme werden als SVG selbst gezeichnet (keine externe Bibliothek).
//
// Datengrundlage:
//  - gültige Anmeldungen: Zeitpunkt "erstellt" jeder bestehenden Anmeldung
//  - Stornierungen durch Familien: Protokolleinträge der Art "storno" (Zeitpunkt der Stornierung).
//    Stornierte Anmeldungen selbst sind gelöscht und zählen deshalb in den Kurven nicht mit.
import {
  esc, fmtDate, ms, slotLabel, slotTime, sortSlots, ymd,
} from './gemeinsam.js';

const TAG = 86400000;
const tagVon = (t) => ymd(new Date(t));
const plusTage = (d, n) => { const x = new Date(`${d}T12:00`); x.setDate(x.getDate() + n); return ymd(x); };

// ISO-Kalenderwoche
export function kalenderwoche(datum) {
  const d = new Date(`${datum}T12:00`);
  const wt = (d.getDay() + 6) % 7; // Montag = 0
  d.setDate(d.getDate() - wt + 3); // Donnerstag dieser Woche
  const jahr = d.getFullYear();
  const erster = new Date(jahr, 0, 4, 12);
  const kw = 1 + Math.round(((d - erster) / TAG - 3 + ((erster.getDay() + 6) % 7)) / 7);
  return { jahr, kw };
}
const montag = (datum) => { const d = new Date(`${datum}T12:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };
const kurz = (datum) => { const [, m, t] = datum.split('-'); return `${t}.${m}.`; };

// Tage von Beginn bis Ende (höchstens 400, falls ein Datum verrutscht ist)
function tage(von, bis) {
  const liste = [];
  for (let d = von; d <= bis && liste.length < 400; d = plusTage(d, 1)) liste.push(d);
  return liste;
}

// Achsenschritte: 1, 2, 5, 10, 20, 50 …
function schritt(max) {
  const roh = Math.max(1, max) / 4;
  const p = 10 ** Math.floor(Math.log10(roh));
  return [1, 2, 5, 10].map((f) => f * p).find((s) => s >= roh);
}

const B = 720; const H = 240; const L = 40; const R = 14; const O = 14; const U = 30;

function achsen(ymax, labels) {
  const st = schritt(ymax);
  const top = Math.max(st, Math.ceil(ymax / st) * st);
  const y = (v) => O + (H - O - U) * (1 - v / top);
  let g = '';
  for (let v = 0; v <= top; v += st) {
    g += `<line x1="${L}" x2="${B - R}" y1="${y(v)}" y2="${y(v)}" class="gitter"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  }
  const n = labels.length;
  const jedes = Math.max(1, Math.ceil(n / 12));
  const x = (i) => L + ((B - L - R) * (i + 0.5)) / n;
  labels.forEach((t, i) => { if (i % jedes === 0) g += `<text x="${x(i)}" y="${H - 10}" text-anchor="middle">${esc(t)}</text>`; });
  return { g, y, x, top };
}

function saeulen(werte, labels, titel, einheit) {
  const { g, y, x } = achsen(Math.max(...werte, 1), labels);
  const breite = Math.max(2, Math.min(28, ((B - L - R) / werte.length) * 0.7));
  const bars = werte.map((w, i) => {
    const hoehe = y(0) - y(w);
    return `<g class="ziel"><rect x="${x(i) - breite / 2 - 2}" y="${O}" width="${breite + 4}" height="${H - O - U}" fill="transparent"/>`
      + (w ? `<path d="${saeulenPfad(x(i) - breite / 2, y(0), breite, hoehe)}" class="saeule"/>` : '')
      + `<title>${esc(labels[i])}: ${w} ${einheit}</title></g>`;
  }).join('');
  return `<svg viewBox="0 0 ${B} ${H}" class="diagramm" role="img" aria-label="${esc(titel)}">${g}${bars}</svg>`;
}

// Säule mit oben abgerundeten Ecken (4px), unten gerade auf der Grundlinie
function saeulenPfad(x0, y0, b, h) {
  const r = Math.min(4, b / 2, h);
  return `M${x0},${y0}V${y0 - h + r}Q${x0},${y0 - h} ${x0 + r},${y0 - h}H${x0 + b - r}Q${x0 + b},${y0 - h} ${x0 + b},${y0 - h + r}V${y0}Z`;
}

function linie(werte, labels, kapazitaet, titel) {
  const { g, y, x } = achsen(Math.max(...werte, kapazitaet, 1), labels);
  const pts = werte.map((w, i) => `${x(i).toFixed(1)},${y(w).toFixed(1)}`).join(' ');
  const kap = kapazitaet ? `<line x1="${L}" x2="${B - R}" y1="${y(kapazitaet)}" y2="${y(kapazitaet)}" class="kapazitaet"/><text x="${B - R}" y="${y(kapazitaet) - 5}" text-anchor="end" class="kap-text">${kapazitaet} Plätze insgesamt</text>` : '';
  const punkte = werte.map((w, i) => `<g class="ziel"><rect x="${x(i) - 8}" y="${O}" width="16" height="${H - O - U}" fill="transparent"/><circle cx="${x(i)}" cy="${y(w)}" r="4" class="punkt"/><title>${esc(labels[i])}: ${w} Anmeldungen bis zu diesem Tag</title></g>`).join('');
  const letzter = werte.length - 1;
  const ende = `<text x="${x(letzter) - 6}" y="${y(werte[letzter]) - 9}" text-anchor="end" class="wert">${werte[letzter]}</text>`;
  return `<svg viewBox="0 0 ${B} ${H}" class="diagramm" role="img" aria-label="${esc(titel)}">${g}${kap}<polyline points="${pts}" class="verlauf"/>${punkte}${ende}</svg>`;
}

export function ansichtAuswertung(S, ev) {
  const anm = S.anm.filter((a) => a.erstellt);
  const stornos = S.stornos.filter((p) => p.zeit);
  const slots = sortSlots(S.slots);
  const kapazitaet = slots.reduce((a, s) => a + (s.kapazitaet || 0), 0);
  let h = '<h1>Auswertung</h1>';
  if (!anm.length) return `${h}<p>Noch keine Anmeldungen – die Diagramme erscheinen mit der ersten Anmeldung.</p>`;

  // Zeitraum: ab "buchbar ab" (bzw. erster Anmeldung) bis heute, höchstens bis zum Buchungsschluss
  const zeiten = anm.map((a) => ms(a.erstellt));
  const erste = Math.min(...zeiten, ...stornos.map((p) => ms(p.zeit)));
  const von = tagVon(ev.buchbarAb ? Math.min(ms(ev.buchbarAb), erste) : erste);
  const heute = ymd(new Date());
  const schluss = ev.schluss ? tagVon(ms(ev.schluss)) : heute;
  const letzteAktivitaet = tagVon(Math.max(...zeiten, ...stornos.map((p) => ms(p.zeit))));
  const bis = [heute < schluss ? heute : schluss, letzteAktivitaet].sort().at(-1);
  const tageListe = tage(von, bis);

  const proTag = Object.fromEntries(tageListe.map((d) => [d, 0]));
  anm.forEach((a) => { const d = tagVon(ms(a.erstellt)); if (d in proTag) proTag[d] += 1; });
  const stornoTag = {};
  stornos.forEach((p) => { const d = tagVon(ms(p.zeit)); stornoTag[d] = (stornoTag[d] || 0) + 1; });

  let summe = 0;
  const kumuliert = tageListe.map((d) => { summe += proTag[d]; return summe; });
  const spitze = tageListe.reduce((a, d) => (proTag[d] > proTag[a] ? d : a), tageListe[0]);

  h += `<div class="stats"><div class="stat"><b>${anm.length}</b><span>gültige Anmeldungen</span></div><div class="stat"><b>${stornos.length}</b><span>Stornierungen durch Familien</span></div>`
    + `<div class="stat"><b>${kapazitaet ? Math.round((anm.length / kapazitaet) * 100) : 0} %</b><span>der Plätze belegt</span></div><div class="stat"><b>${proTag[spitze]}</b><span>meiste an einem Tag (${kurz(spitze)})</span></div></div>`;

  h += '<div class="card"><h2 style="margin-top:0">Anmeldungen pro Tag</h2><p class="small">Gültige Anmeldungen nach dem Tag, an dem sie gebucht wurden. Mit der Maus (oder dem Finger) auf eine Säule zeigen, um die Zahl zu sehen.</p>'
    + saeulen(tageListe.map((d) => proTag[d]), tageListe.map(kurz), 'Anmeldungen pro Tag', 'Anmeldungen') + '</div>';

  h += '<div class="card"><h2 style="margin-top:0">Anmeldungen kumuliert</h2><p class="small">Wie viele gültige Anmeldungen es am Ende jedes Tages insgesamt gab. Die gestrichelte Linie zeigt alle Plätze zusammen.</p>'
    + linie(kumuliert, tageListe.map(kurz), kapazitaet, 'Anmeldungen kumuliert') + '</div>';

  // Wochen
  const wochen = [];
  tageListe.forEach((d) => {
    const m = montag(d);
    let w = wochen.at(-1);
    if (!w || w.montag !== m) { w = { montag: m, ...kalenderwoche(d), anm: 0, storno: 0 }; wochen.push(w); }
    w.anm += proTag[d];
    w.storno += stornoTag[d] || 0;
  });
  const wmax = Math.max(1, ...wochen.map((w) => w.anm));
  h += '<div class="card"><h2 style="margin-top:0">Pro Woche</h2><div class="table-wrap"><table class="t"><tr><th>Woche</th><th>Zeitraum</th><th>Anmeldungen</th><th class="num">Stornierungen</th></tr>'
    + wochen.map((w) => `<tr><td>KW ${w.kw}</td><td class="small">${kurz(w.montag)}–${kurz(plusTage(w.montag, 6))}${w.jahr}</td><td><div class="hbar"><div class="bar"><i style="width:${Math.round((w.anm / wmax) * 100)}%"></i></div><b>${w.anm}</b></div></td><td class="num">${w.storno}</td></tr>`).join('')
    + '</table></div><p class="small">Stornierte Anmeldungen sind gelöscht und zählen deshalb oben nicht mit. Die Spalte „Stornierungen“ zeigt, wann Familien storniert haben (aus dem Protokoll). Vom Admin entfernte Anmeldungen stehen nur im Protokoll.</p></div>';

  // Schwerpunkt × Slot
  const namen = [...ev.schwerpunkte];
  anm.forEach((a) => { if (a.schwerpunkt && !namen.includes(a.schwerpunkt)) namen.push(a.schwerpunkt); });
  if (anm.some((a) => !a.schwerpunkt)) namen.push('');
  const zelle = (n, gesamt) => (n ? `${n} <span class="small">(${Math.round((n / gesamt) * 100)} %)</span>` : '<span class="muted">–</span>');
  const proSlot = Object.fromEntries(slots.map((s) => [s.id, anm.filter((a) => a.slotId === s.id)]));
  h += '<div class="card"><h2 style="margin-top:0">Schwerpunkte je Slot</h2><p class="small">Anzahl der Familien je Schwerpunkt; in Klammern der Anteil an allen Familien dieses Slots (bzw. insgesamt).</p><div class="table-wrap"><table class="t kreuz">'
    + `<tr><th>Schwerpunkt</th>${slots.map((s) => `<th class="num" title="${esc(slotLabel(s))}">${esc(fmtDate(s.datum, false).slice(0, 6))} ${esc(slotTime(s).replace(' Uhr', ''))}</th>`).join('')}<th class="num">Gesamt</th></tr>`
    + namen.map((n) => {
      const ges = anm.filter((a) => (a.schwerpunkt || '') === n).length;
      return `<tr><td>${n ? esc(n) : '<span class="muted">ohne Angabe</span>'}${n && !ev.schwerpunkte.includes(n) ? ' <span class="badge muted">nicht mehr in der Liste</span>' : ''}</td>${slots.map((s) => `<td class="num">${zelle(proSlot[s.id].filter((a) => (a.schwerpunkt || '') === n).length, proSlot[s.id].length)}</td>`).join('')}<td class="num"><strong>${zelle(ges, anm.length)}</strong></td></tr>`;
    }).join('')
    + `<tr class="summe"><td><strong>Familien</strong></td>${slots.map((s) => `<td class="num"><strong>${proSlot[s.id].length}</strong></td>`).join('')}<td class="num"><strong>${anm.length}</strong></td></tr>`
    + '</table></div></div>';
  return h;
}


