// Elternansicht: Termin wählen, anmelden, Code erhalten, mit Code ändern oder stornieren.
// Aufbau, Texte und Abläufe folgen der Demo (referenz/Demo-Anmeldetool-TdoT.html).
import './styles.css';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import {
  BuchungsFehler, NICHT_OFFEN, anmelden, buchungsStatus, codeAnzeigen, codeBereinigen, codeGueltig, fehlerText,
  ladeAnmeldung, schwerpunktAendern, stornieren, umbuchen,
} from './buchung.js';
import {
  $, SCHULE, STANDARD, box, chips, esc, farbeSetzen, firebase, fmtDT, fmtDate, fokusUeberschrift, frei, herunterladen,
  kalenderDatei, nl2p, slotLabel, slotTime, sortSlots, speicher, speicherText, telefonHinweis,
} from './gemeinsam.js';

const { db, auth } = firebase();
const SPEICHER_CODE = 'tdot-code';
const MINDESTZEIT_MS = 3000;

const S = {
  v: null, // Veranstaltung
  slots: [],
  bereit: { v: false, slots: false, auth: false },
  ansicht: 'buchen', // buchen | erfolg | verwalten
  form: {},
  fehler: [],
  meldung: null,
  code: null,
  anm: null,
  laedt: false,
  fokus: false, // nach einem Seitenwechsel die Überschrift fokussieren
  geoeffnet: Date.now(),
};

const v = () => ({ ...STANDARD, ...(S.v || {}) });
const slotById = (id) => S.slots.find((s) => s.id === id);

// ---------------------------------------------------------- Laden
onSnapshot(doc(db, 'oeffentlich', 'veranstaltung'), (snap) => {
  S.v = snap.exists() ? snap.data() : null;
  S.bereit.v = true;
  farbeSetzen(v().farbe);
  if (S.v?.titel) document.title = `${S.v.titel} · ${SCHULE}`;
  render();
}, () => { S.bereit.v = true; S.fehler = ['Die Seite konnte nicht geladen werden. Bitte versuchen Sie es später noch einmal.']; render(); });

onSnapshot(collection(db, 'slots'), (snap) => {
  S.slots = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  S.bereit.slots = true;
  render();
}, () => { S.bereit.slots = true; render(); });

onAuthStateChanged(auth, (u) => {
  if (u) { S.bereit.auth = true; render(); }
});
signInAnonymously(auth).catch(() => { S.fehler = ['Die Verbindung zum Server ist fehlgeschlagen. Bitte laden Sie die Seite neu.']; S.bereit.auth = true; render(); });

// Link mit Code (z. B. aus dem Kalendereintrag): …/#code=ABCD-EFGH-JKLM
function codeAusAdresse() {
  const m = location.hash.match(/code=([A-Za-z0-9-]+)/);
  return m ? codeBereinigen(m[1]) : null;
}

// ---------------------------------------------------------- Bausteine
function slotPicker(gewaehlt = null, aktuell = null, waehlbar = true) {
  const gruppen = {};
  sortSlots(S.slots).forEach((s) => { (gruppen[s.datum] ||= []).push(s); });
  return `<div class="slots" role="radiogroup" aria-label="Termin">${Object.entries(gruppen).map(([d, liste]) => `<h3 class="slot-date">${fmtDate(d)}</h3><div class="slot-grid">${liste.map((s) => {
    const f = frei(s);
    const cur = aktuell === s.id;
    const dis = !waehlbar || cur || f < 1;
    const badge = cur ? '<span class="badge current">Ihr Termin</span>'
      : f < 1 ? '<span class="badge full">ausgebucht</span>'
        : f <= 3 ? `<span class="badge few">noch ${f} frei</span>`
          : `<span class="badge ok">${f} Plätze frei</span>`;
    return `<label class="slot${dis ? ' disabled' : ''}"><input type="radio" name="slot" value="${esc(s.id)}"${dis ? ' disabled' : ''}${gewaehlt === s.id ? ' checked' : ''} required><span class="slot-time">${esc(slotTime(s))}</span>${s.bezeichnung ? `<span class="slot-label">${esc(s.bezeichnung)}</span>` : ''}${badge}</label>`;
  }).join('')}</div>`).join('')}</div>`;
}

const fuss = () => `<footer class="foot">${SCHULE} · <a href="${esc(v().datenschutzUrl)}" target="_blank" rel="noopener">Datenschutz</a></footer>`;
const fehlerBoxen = () => S.fehler.map((e) => box('error', esc(e + telefonHinweis(v().telefon)))).join('');

function zusammenfassung(a, mitCode = false) {
  const s = slotById(a.slotId);
  return `<dl class="summary"><dt>Termin</dt><dd><strong>${esc(slotLabel(s))}</strong></dd><dt>Familienname</dt><dd>${esc(a.familie)}</dd>`
    + `${a.email ? `<dt>E-Mail</dt><dd>${esc(a.email)}</dd>` : ''}<dt>Besonderes Interesse</dt><dd>${esc(a.schwerpunkt || '–')}</dd>`
    + `${mitCode ? `<dt>Ihr Code</dt><dd><strong>${esc(codeAnzeigen(a.code))}</strong></dd>` : ''}</dl>`;
}

// ---------------------------------------------------------- Ansichten
function render() {
  const app = $('#app');
  if (!S.bereit.v || !S.bereit.slots || !S.bereit.auth) { app.innerHTML = '<p class="loading">Wird geladen …</p>'; return; }
  // Code aus der Adresse übernehmen (einmalig)
  const adressCode = codeAusAdresse();
  if (adressCode && S.code !== adressCode && !S.laedt) {
    history.replaceState(null, '', location.pathname + location.search);
    codeLaden(adressCode);
    return;
  }
  let h;
  if (S.ansicht === 'erfolg') h = ansichtErfolg();
  else if (S.ansicht === 'verwalten') h = ansichtVerwalten();
  else h = ansichtBuchen();
  app.innerHTML = h + fuss();
  S.fehler = [];
  if (S.fokus) { S.fokus = false; fokusUeberschrift(app); }
}

function ansichtBuchen() {
  const ev = v();
  const st = buchungsStatus(S.v);
  if (st === 'inaktiv') return `<h1>Anmeldung</h1>${fehlerBoxen()}${box('info', 'Zurzeit ist keine Veranstaltung zur Anmeldung freigeschaltet.')}`;
  const f = S.form;
  let h = `<h1>${esc(ev.titel)}</h1>${nl2p(ev.einleitung)}`;
  if (st === 'vorher') h += box('info', `Die Anmeldung ist ab <strong>${fmtDT(ev.buchbarAb)}</strong> möglich. Hier sehen Sie bereits die geplanten Termine.`);
  if (st === 'geschlossen') h += box('info', 'Die Online-Anmeldung ist geschlossen.');
  h += fehlerBoxen();
  const meinCode = speicher.get(SPEICHER_CODE);
  if (meinCode && st === 'offen') h += box('info', `Von diesem Gerät aus wurde bereits eine Anmeldung vorgenommen. <a href="#" data-act="meine">Anmeldung ansehen</a>`);
  if (!S.slots.length) return h + box('info', 'Es sind noch keine Termine eingetragen.');
  h += `<form data-form="anmelden" class="booking"><h2>1. Termin wählen</h2>${slotPicker(f.slot || null, null, st === 'offen')}`;
  if (st === 'offen') {
    h += `<h2>2. Ihre Angaben</h2><div class="card"><div class="row"><label class="field"><span>Familienname *</span><input name="familie" required minlength="2" maxlength="60" value="${esc(f.familie)}" autocomplete="family-name"></label>`
      + `<label class="field"><span>E-Mail-Adresse *</span><input type="email" name="email" required maxlength="254" value="${esc(f.email)}" autocomplete="email"><small>Pro E-Mail-Adresse ist eine Anmeldung möglich. Die Schule nutzt sie nur, falls sie Sie kurzfristig informieren muss. Sie erhalten keine automatischen E-Mails.</small></label>`
      + '</div>'
      + `<div class="field"><span>Besonderes Interesse * <small style="display:inline;font-weight:400">(bitte einen Schwerpunkt wählen)</small></span>${chips(ev.schwerpunkte, f.int || '')}</div>`
      + '<label class="hp" aria-hidden="true">Bitte leer lassen <input name="website" tabindex="-1" autocomplete="off"></label>'
      + (speicherText(ev).trim() ? `<details class="datenschutz-info"><summary>Welche Daten speichern wir, wo und wie lange?</summary>${nl2p(speicherText(ev))}</details>` : '')
      + `<label class="check"><input type="checkbox" name="datenschutz" value="1" required> <span>${esc(ev.datenschutzText)} <a href="${esc(ev.datenschutzUrl)}" target="_blank" rel="noopener">Datenschutzerklärung</a> *</span></label>`
      + `<button class="btn btn-big"${S.laedt ? ' disabled' : ''}>${S.laedt ? 'Wird gesendet …' : 'Verbindlich anmelden'}</button></div>`;
  }
  h += '</form><p class="small center"><a href="#" data-act="verwalten">Bereits angemeldet? Termin ändern oder stornieren</a></p>';
  return h;
}

function ansichtErfolg() {
  const ev = v();
  const a = S.anm;
  if (!a) { S.ansicht = 'buchen'; return ansichtBuchen(); }
  return `<h1>${esc(ev.titel)}</h1>`
    + box('success', '<strong>Vielen Dank, die Anmeldung war erfolgreich!</strong>')
    + `<div class="card"><p><strong>Ihr persönlicher Code</strong></p><div class="code-box"><span aria-hidden="true">${esc(codeAnzeigen(a.code))}</span><span class="sr-only">${esc(a.code.split('').join(' '))}</span></div>`
    + '<p>Bitte notieren Sie sich diesen Code, drucken Sie die Seite aus oder machen Sie ein Foto davon. Mit dem Code können Sie Ihre Anmeldung später ansehen, ändern oder stornieren. Wir verschicken <strong>keine</strong> Bestätigung per E-Mail.</p>'
    + '<p class="actions no-print"><button class="btn" data-act="kalender">In den Kalender eintragen</button><button class="btn btn-ghost" data-act="drucken">Drucken</button></p></div>'
    + `<div class="card">${zusammenfassung(a)}${nl2p(ev.hinweis)}</div>`
    + '<p class="no-print"><button class="btn btn-ghost" data-act="zurueck">Zurück zur Übersicht</button></p>';
}

function ansichtVerwalten() {
  const ev = v();
  const a = S.anm;
  if (!a) {
    return `<h1>${esc(ev.titel)}</h1><h2>Anmeldung verwalten</h2>${S.meldung ? box('success', esc(S.meldung)) : ''}${fehlerBoxen()}`
      + '<p>Sie haben sich bereits angemeldet und möchten den Termin ändern oder stornieren? Geben Sie Ihren Code ein.</p>'
      + `<form data-form="code" class="card"><label class="field"><span>Ihr Code</span><input name="code" class="code-input" required autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX" maxlength="20"></label><button class="btn"${S.laedt ? ' disabled' : ''}>Anmeldung anzeigen</button> <button type="button" class="btn btn-ghost" data-act="zurueck">Zurück</button></form>`
      + `<p class="small">${esc(ev.kontaktHinweis + telefonHinweis(ev.telefon))}</p>`;
  }
  const st = buchungsStatus(S.v);
  let h = `<h1>Ihre Anmeldung</h1><p class="lead">${esc(ev.titel)}</p>${S.meldung ? box('success', esc(S.meldung)) : ''}${fehlerBoxen()}`;
  h += `<div class="card">${zusammenfassung(a, true)}${nl2p(ev.hinweis)}<p class="actions no-print"><button class="btn btn-small btn-ghost" data-act="kalender">In den Kalender eintragen</button><button class="btn btn-small btn-ghost" data-act="drucken">Drucken</button></p></div>`;
  if (st !== 'offen') {
    return h + (st === 'geschlossen' ? box('info', esc(`Online-Änderungen sind nicht mehr möglich. Bitte wenden Sie sich direkt an die Schule.${telefonHinweis(ev.telefon)}`)) : '')
      + '<p><button class="btn btn-ghost" data-act="abmelden">Fertig</button></p>';
  }
  h += `<h2>Termin ändern</h2><form data-form="umbuchen" class="booking"><p class="small">Der bisherige Platz wird erst freigegeben, wenn die Umbuchung geklappt hat.</p>${slotPicker(null, a.slotId)}<button class="btn">Termin ändern</button></form>`;
  h += `<h2>Schwerpunkt ändern</h2><form data-form="schwerpunkt" class="card">${chips(ev.schwerpunkte, a.schwerpunkt)}<button class="btn btn-ghost">Speichern</button></form>`;
  h += '<h2>Anmeldung stornieren</h2><form data-form="stornieren" class="card danger-zone"><label class="check"><input type="checkbox" name="ok" value="1" required> <span>Ja, ich möchte die Anmeldung stornieren. Der Platz wird für andere Familien freigegeben.</span></label><button class="btn btn-danger">Anmeldung stornieren</button></form>';
  h += '<p><button class="btn btn-ghost" data-act="abmelden">Fertig</button></p>';
  return h;
}

// ---------------------------------------------------------- Aktionen
async function codeLaden(code) {
  S.ansicht = 'verwalten';
  S.meldung = null;
  if (!codeGueltig(code)) { S.anm = null; S.fehler = ['Dieser Code ist ungültig. Bitte prüfen Sie die Eingabe (12 Zeichen, z. B. ABCD-EFGH-JKLM).']; render(); return; }
  S.laedt = true;
  try {
    const a = await ladeAnmeldung(db, code);
    S.code = code;
    S.anm = a;
    if (!a) S.fehler = ['Zu diesem Code gibt es keine Anmeldung. Bitte prüfen Sie die Eingabe.'];
  } catch (e) {
    S.fehler = [fehlerText(e)];
  }
  S.laedt = false;
  S.fokus = true;
  render();
  window.scrollTo(0, 0);
}

function kalender() {
  const a = S.anm;
  const s = a && slotById(a.slotId);
  if (!s) return;
  const ev = v();
  herunterladen(kalenderDatei({
    titel: ev.titel, slot: s, familie: a.familie, schwerpunkt: a.schwerpunkt, code: codeAnzeigen(a.code), hinweis: ev.hinweis, ort: ev.ort,
  }), 'tag-der-offenen-tuer.ics', 'text/calendar');
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  e.preventDefault();
  switch (el.dataset.act) {
    case 'verwalten': S.ansicht = 'verwalten'; S.anm = null; S.meldung = null; break;
    case 'meine': codeLaden(speicher.get(SPEICHER_CODE)); return;
    case 'zurueck': case 'abmelden': S.ansicht = 'buchen'; S.anm = null; S.meldung = null; S.form = {}; break;
    case 'kalender': kalender(); return;
    case 'drucken': window.print(); return;
    default: return;
  }
  S.fokus = true;
  render();
  window.scrollTo(0, 0);
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]');
  if (!f) return;
  e.preventDefault();
  if (S.laedt) return;
  const fd = new FormData(f);
  const d = Object.fromEntries(fd);
  const uid = auth.currentUser?.uid;
  S.meldung = null;
  try {
    // Buchungsschluss o. Ä.: sofort melden, ohne erst beim Server anzufragen
    if (['anmelden', 'umbuchen', 'schwerpunkt', 'stornieren'].includes(f.dataset.form) && buchungsStatus(S.v) !== 'offen') {
      throw new BuchungsFehler('geschlossen', NICHT_OFFEN);
    }
    switch (f.dataset.form) {
      case 'anmelden': {
        S.form = { ...d, int: d.int };
        // einfacher Schutz gegen Formular-Roboter: verstecktes Feld und Mindestzeit
        if (d.website) { S.anm = { code: 'XXXXXXXXXXXX', slotId: d.slot, familie: d.familie, schwerpunkt: d.int, email: '' }; S.ansicht = 'erfolg'; break; }
        if (Date.now() - S.geoeffnet < MINDESTZEIT_MS) throw new BuchungsFehler('eingabe', 'Bitte prüfen Sie Ihre Angaben und senden Sie das Formular noch einmal ab.');
        if (!uid) throw new BuchungsFehler('eingabe', 'Keine Verbindung zum Server. Bitte laden Sie die Seite neu.');
        S.laedt = true; render();
        const s = slotById(d.slot);
        const code = await anmelden(db, uid, { slotId: d.slot, familie: d.familie, schwerpunkt: d.int, email: d.email }, s ? slotLabel(s) : '');
        speicher.set(SPEICHER_CODE, code);
        S.anm = await ladeAnmeldung(db, code);
        S.code = code;
        S.form = {};
        S.ansicht = 'erfolg';
        break;
      }
      case 'code':
        await codeLaden(codeBereinigen(d.code));
        return;
      case 'umbuchen': {
        S.laedt = true;
        const s = slotById(d.slot);
        await umbuchen(db, S.code, d.slot, s ? slotLabel(s) : '');
        S.anm = await ladeAnmeldung(db, S.code);
        S.meldung = 'Der Termin wurde geändert.';
        break;
      }
      case 'schwerpunkt':
        S.laedt = true;
        await schwerpunktAendern(db, S.code, d.int);
        S.anm = await ladeAnmeldung(db, S.code);
        S.meldung = 'Ihre Angaben wurden gespeichert.';
        break;
      case 'stornieren': {
        S.laedt = true;
        const s = slotById(S.anm.slotId);
        await stornieren(db, S.code, s ? slotLabel(s) : '');
        if (speicher.get(SPEICHER_CODE) === S.code) speicher.del(SPEICHER_CODE);
        S.anm = null;
        S.code = null;
        S.ansicht = 'verwalten';
        S.meldung = 'Die Anmeldung wurde storniert. Der Platz ist wieder frei. Sie können sich jederzeit neu anmelden, solange noch Plätze frei sind.';
        break;
      }
      default: return;
    }
  } catch (err) {
    S.fehler = [fehlerText(err)];
    if (err instanceof BuchungsFehler && err.art === 'weg') { S.anm = null; }
  }
  S.laedt = false;
  S.fokus = true;
  render();
  window.scrollTo(0, 0);
});
