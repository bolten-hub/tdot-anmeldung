// Gemeinsame Hilfsfunktionen für Eltern- und Admin-Seite
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { firebaseConfig } from './firebase-config.js';

export const SCHULE = 'Norbert-Gymnasium Knechtsteden';

// Standardtexte (gelten, solange im Admin-Bereich nichts anderes gespeichert ist)
export const STANDARD = {
  titel: 'Tag der offenen Tür',
  einleitung: 'Vielen Dank für Ihre Anmeldung zu einem Terminslot. Das erleichtert uns zur Planung, möglichst gut auf die Bedürfnisse aller Familien eingehen zu können.',
  hinweis: 'Treffpunkt: Foyer am Haupteingang. Bitte kommen Sie ca. 10 Minuten vor Beginn.',
  schwerpunkte: ['Sprachen', 'Sport', 'MINT', 'Musik', 'Projektarbeit'],
  datenschutzText: 'Ich bin einverstanden, dass die Angaben zur Organisation des Termins gespeichert und spätestens einige Wochen nach der Veranstaltung gelöscht werden.',
  datenschutzUrl: 'https://www.norbert-gymnasium.de/datenschutz/',
  kontaktHinweis: 'Code vergessen? Bitte wenden Sie sich an das Sekretariat der Schule. Dort kann man Ihre Anmeldung anhand des Familiennamens finden.',
  ort: 'Norbert-Gymnasium Knechtsteden',
  farbe: '#1f4e79',
  telefon: '',
  // {tage} wird durch die Löschfrist ersetzt
  speicherHinweis: 'Gespeichert werden: Familienname, E-Mail-Adresse, gewählter Schwerpunkt, gewählter Termin und Ihr persönlicher Code.\n\nWo: in Google Firebase (Google Ireland Ltd.), Rechenzentrum Frankfurt am Main (EU). Zusätzlich merkt sich Ihr Browser auf diesem Gerät den Code, damit Sie die Anmeldung wiederfinden.\n\nWie lange: Die Daten werden spätestens {tage} Tage nach dem letzten Termin automatisch gelöscht. Wenn Sie stornieren, wird Ihre Anmeldung sofort gelöscht.\n\nDie Daten werden nur von der Schule zur Organisation des Termins genutzt und nicht weitergegeben. Sie erhalten keine automatischen E-Mails.',
  loeschTage: 28,
  aktiv: false,
};

let _app;
export function firebase() {
  if (!_app) {
    _app = initializeApp(firebaseConfig);
    const db = getFirestore(_app);
    const auth = getAuth(_app);
    // Zum Ausprobieren auf dem eigenen Rechner: http://localhost:5173/?emulator
    if (['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('emulator')) {
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    }
  }
  return { app: _app, db: getFirestore(_app), auth: getAuth(_app) };
}

export const $ = (s, root = document) => root.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const nl2p = (s) => (s || '').trim().split(/\n{2,}/).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
// Fehler werden vom Screenreader sofort vorgelesen (alert), andere Meldungen höflich (status)
export const box = (t, html) => `<div class="alert alert-${t}" role="${t === 'error' ? 'alert' : 'status'}">${html}</div>`;

const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fmtDate = (s, wd = true) => { const d = new Date(`${s}T12:00`); return (wd ? `${WD[d.getDay()]}, ` : '') + `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`; };
export const ms = (ts) => (ts?.toMillis ? ts.toMillis() : ts || 0);
export const fmtDT = (ts) => { if (!ts) return '–'; const d = new Date(ms(ts)); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())} Uhr`; };
export const short = (ts) => { if (!ts) return '–'; const d = new Date(ms(ts)); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const dtInput = (ts) => { if (!ts) return ''; const d = new Date(ms(ts)); return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export const slotTime = (s) => `${s.beginn}${s.ende ? `–${s.ende}` : ''} Uhr`;
export const slotLabel = (s) => (s ? `${fmtDate(s.datum)}, ${slotTime(s)}${s.bezeichnung ? ` (${s.bezeichnung})` : ''}` : '?');
export const sortSlots = (list) => [...list].sort((a, b) => (a.datum + a.beginn).localeCompare(b.datum + b.beginn));
export const frei = (s) => Math.max(0, (s.kapazitaet || 0) - (s.belegt || 0));

export function farbeSetzen(farbe) {
  if (/^#[0-9a-f]{6}$/i.test(farbe || '')) document.documentElement.style.setProperty('--primary', farbe);
}

// Schwerpunkt-Auswahl als Chips (Radio-Verhalten), wie in der Demo
export const chips = (liste, gewaehlt = '', pflicht = true, name = 'Besonderes Interesse') => `<div class="chips" role="radiogroup" aria-label="${esc(name)}">${liste.map((i) => `<label class="chip"><input type="radio" name="int" value="${esc(i)}"${gewaehlt === i ? ' checked' : ''}${pflicht ? ' required' : ''}><span>${esc(i)}</span></label>`).join('')}</div>`;

// CSV-Zelle für Excel. Zellen, die mit = + - @ beginnen, würde Excel als Formel ausführen –
// ein vorangestelltes ' verhindert das.
export function csvZelle(c) {
  let t = String(c ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return `"${t.replace(/"/g, '""')}"`;
}

// Datenschutzhinweis mit eingesetzter Löschfrist
export const speicherText = (ev) => String(ev.speicherHinweis || '').replace(/\{tage\}/g, String(ev.loeschTage || 28));

// Hinweis mit Telefonnummer des Sekretariats (nur wenn im Admin-Bereich eingetragen)
export const telefonHinweis = (tel) => (tel ? ` Bei Fragen erreichen Sie das Sekretariat unter ${tel}.` : '');

// Fokus nach einem Seitenwechsel auf die Überschrift setzen (Tastatur und Screenreader)
export function fokusUeberschrift(root = document) {
  const h = root.querySelector('h1');
  if (!h) return;
  h.setAttribute('tabindex', '-1');
  h.focus({ preventScroll: true });
}

// ---------- Kalenderdatei (.ics) mit Erinnerung einen Tag vorher ----------
const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsZeit = (datum, zeit) => `${datum.replace(/-/g, '')}T${zeit.replace(':', '')}00`;
function plusStunde(zeit) { const [h, m] = zeit.split(':').map(Number); return `${pad(Math.min(23, h + 1))}:${pad(m)}`; }
function falten(zeile) { const teile = []; let z = zeile; while (z.length > 74) { teile.push(z.slice(0, 74)); z = ` ${z.slice(74)}`; } teile.push(z); return teile.join('\r\n'); }

export function kalenderDatei({ titel, slot, familie, schwerpunkt, code, hinweis, ort }) {
  const jetzt = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const beschreibung = [`Familie: ${familie}`, `Besonderes Interesse: ${schwerpunkt}`, `Ihr Code: ${code}`, '', 'Mit dem Code können Sie die Anmeldung ändern oder stornieren.', hinweis || ''].join('\n');
  const zeilen = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Norbert-Gymnasium Knechtsteden//Anmeldung//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE', 'TZID:Europe/Berlin',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:MESZ', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:MEZ', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT', `UID:${code}@anmeldung-ngk`, `DTSTAMP:${jetzt}`,
    `DTSTART;TZID=Europe/Berlin:${icsZeit(slot.datum, slot.beginn)}`,
    `DTEND;TZID=Europe/Berlin:${icsZeit(slot.datum, slot.ende || plusStunde(slot.beginn))}`,
    `SUMMARY:${icsText(titel)}`, `LOCATION:${icsText(ort)}`, `DESCRIPTION:${icsText(beschreibung)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(titel)}`, 'TRIGGER:-P1D', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return zeilen.map(falten).join('\r\n') + '\r\n';
}

export function herunterladen(inhalt, dateiname, typ) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([inhalt], { type: typ }));
  a.download = dateiname;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// localStorage kann gesperrt sein (privater Modus) – dann einfach ohne
export const speicher = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* egal */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* egal */ } },
};
