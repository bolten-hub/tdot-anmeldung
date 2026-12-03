// Buchungslogik der Elternansicht. Alles läuft in Firestore-Transaktionen,
// die Regeln (firestore.rules) prüfen jeden Schritt noch einmal.
// Diese Datei wird auch von den Tests (tests/) benutzt.
import {
  doc, getDoc, runTransaction, serverTimestamp,
} from 'firebase/firestore';

// 32 Zeichen ohne 0/O und 1/I, damit man den Code gut abschreiben kann
export const CODE_ZEICHEN = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LAENGE = 12;

export function erzeugeCode() {
  const bytes = new Uint8Array(CODE_LAENGE);
  crypto.getRandomValues(bytes);
  // 256 ist ein Vielfaches von 32: jedes Zeichen ist gleich wahrscheinlich
  return Array.from(bytes, (b) => CODE_ZEICHEN[b % 32]).join('');
}

// Wenn viele Familien gleichzeitig buchen, lehnen die Regeln einen Schreibvorgang ab, der auf einem
// veralteten Zählerstand beruht. Dann einfach mit frischen Daten neu versuchen.
// (Überbuchen ist dabei nie möglich – das verhindern die Regeln.)
// Bei einer Ablehnung wird zuerst geprüft, ob die Anmeldung überhaupt (noch) offen ist –
// dann kommt die Meldung sofort statt nach mehreren vergeblichen Versuchen.
export const NICHT_OFFEN = 'Die Online-Anmeldung ist zurzeit nicht möglich (noch nicht freigeschaltet oder Buchungsschluss). Bitte laden Sie die Seite neu.';
async function mitWiederholung(db, aktion, versuche = 8) {
  for (let i = 1; ; i++) {
    try {
      return await aktion();
    } catch (e) {
      const nochmal = !(e instanceof BuchungsFehler)
        && ['permission-denied', 'aborted', 'failed-precondition'].includes(e?.code);
      if (!nochmal || i >= versuche) throw e;
      if (e.code === 'permission-denied' && i === 1) {
        const v = await getDoc(doc(db, 'oeffentlich', 'veranstaltung')).catch(() => null);
        if (v && buchungsStatus(v.exists() ? v.data() : null) !== 'offen') throw new BuchungsFehler('geschlossen', NICHT_OFFEN);
      }
      await new Promise((r) => setTimeout(r, 80 + Math.random() * 250 * i));
    }
  }
}

// E-Mail-Adresse: Pflicht, klein geschrieben, ohne Schrägstrich (wird als Dokument-ID benutzt)
export const emailNormal = (e) => String(e || '').trim().toLowerCase();
export const emailGueltig = (e) => e.length >= 5 && e.length <= 254 && /^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(e);

export const EMAIL_VERGEBEN = 'Mit dieser E-Mail-Adresse wurde bereits eine Anmeldung vorgenommen. Sie können sie über „Bereits angemeldet? Termin ändern oder stornieren“ mit Ihrem Code ansehen und ändern.';

export function codeAnzeigen(code) {
  return String(code || '').replace(/(.{4})(?=.)/g, '$1-');
}

export function codeBereinigen(eingabe) {
  return String(eingabe || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function codeGueltig(code) {
  return new RegExp(`^[${CODE_ZEICHEN}]{${CODE_LAENGE}}$`).test(code);
}

export class BuchungsFehler extends Error {
  constructor(art, text) {
    super(text);
    this.art = art;
  }
}

export function buchungsStatus(v, jetzt = Date.now()) {
  if (!v || !v.aktiv) return 'inaktiv';
  const ab = v.buchbarAb?.toMillis?.() ?? 0;
  const bis = v.schluss?.toMillis?.() ?? 0;
  if (jetzt < ab) return 'vorher';
  if (jetzt >= bis) return 'geschlossen';
  return 'offen';
}

// Firestore-Fehler in verständliche Meldungen übersetzen
export function fehlerText(e) {
  if (e instanceof BuchungsFehler) return e.message;
  if (e?.code === 'permission-denied') return 'Das hat leider nicht geklappt. Möglicherweise ist der Termin inzwischen ausgebucht oder die Anmeldung ist nicht mehr möglich. Bitte laden Sie die Seite neu.';
  if (e?.code === 'unavailable') return 'Keine Verbindung zum Server. Bitte prüfen Sie Ihre Internetverbindung.';
  return 'Es ist ein Fehler aufgetreten. Bitte versuchen Sie es noch einmal.';
}

/**
 * Neue Anmeldung. Gibt den Code zurück.
 * daten: { slotId, familie, schwerpunkt, email }
 */
export async function anmelden(db, uid, daten, slotText = '') {
  const familie = String(daten.familie || '').trim().replace(/\s+/g, ' ');
  const email = emailNormal(daten.email);
  if (familie.length < 2 || familie.length > 60) throw new BuchungsFehler('eingabe', 'Bitte geben Sie den Familiennamen an (2 bis 60 Zeichen).');
  if (!emailGueltig(email)) throw new BuchungsFehler('eingabe', 'Bitte geben Sie eine gültige E-Mail-Adresse an.');
  if (!daten.schwerpunkt) throw new BuchungsFehler('eingabe', 'Bitte wählen Sie einen Schwerpunkt.');
  if (!daten.slotId) throw new BuchungsFehler('eingabe', 'Bitte wählen Sie einen Termin.');

  const code = erzeugeCode();
  const slotRef = doc(db, 'slots', daten.slotId);
  const anmRef = doc(db, 'anmeldungen', code);
  const geraetRef = doc(db, 'geraete', uid);
  const emailRef = doc(db, 'emails', email);

  await mitWiederholung(db, () => runTransaction(db, async (tx) => {
    const slot = await tx.get(slotRef);
    if (!slot.exists()) throw new BuchungsFehler('eingabe', 'Bitte wählen Sie einen Termin.');
    // Gibt es zu dieser Adresse schon eine Anmeldung? Die Regeln erlauben das Lesen nur,
    // wenn es KEINE gibt – eine Ablehnung heißt also "schon angemeldet".
    try {
      await tx.get(emailRef);
    } catch (e) {
      if (e?.code === 'permission-denied') throw new BuchungsFehler('email', EMAIL_VERGEBEN);
      throw e;
    }
    const geraet = await tx.get(geraetRef);
    if (geraet.exists()) {
      const alt = await tx.get(doc(db, 'anmeldungen', geraet.data().code));
      if (alt.exists()) {
        throw new BuchungsFehler('geraet', 'Von diesem Gerät aus besteht bereits eine Anmeldung. Sie können sie über „Anmeldung ansehen“ ändern oder stornieren.');
      }
    }
    if (slot.data().belegt >= slot.data().kapazitaet) {
      throw new BuchungsFehler('voll', 'Dieser Termin ist leider inzwischen ausgebucht. Bitte wählen Sie einen anderen.');
    }
    tx.set(anmRef, {
      slotId: daten.slotId, familie, schwerpunkt: daten.schwerpunkt, email,
      quelle: 'web', uid, erstellt: serverTimestamp(), geaendert: serverTimestamp(),
    });
    tx.update(slotRef, { belegt: slot.data().belegt + 1, letzte: code });
    tx.set(geraetRef, { code });
    tx.set(emailRef, { code });
    tx.set(doc(db, 'protokoll', `${code}-anmeldung`), {
      zeit: serverTimestamp(), art: 'anmeldung', code, familie, text: slotText, von: 'familie',
    });
  }));
  return code;
}

export async function ladeAnmeldung(db, code) {
  const snap = await getDoc(doc(db, 'anmeldungen', code));
  return snap.exists() ? { code, ...snap.data() } : null;
}

export async function umbuchen(db, code, neuSlotId, slotText = '') {
  const anmRef = doc(db, 'anmeldungen', code);
  await mitWiederholung(db, () => runTransaction(db, async (tx) => {
    const anm = await tx.get(anmRef);
    if (!anm.exists()) throw new BuchungsFehler('weg', 'Zu diesem Code gibt es keine Anmeldung mehr.');
    const a = anm.data();
    if (a.slotId === neuSlotId) throw new BuchungsFehler('eingabe', 'Das ist bereits Ihr Termin.');
    const altRef = doc(db, 'slots', a.slotId);
    const neuRef = doc(db, 'slots', neuSlotId);
    const alt = await tx.get(altRef);
    const neu = await tx.get(neuRef);
    if (!neu.exists()) throw new BuchungsFehler('eingabe', 'Bitte wählen Sie einen Termin.');
    if (neu.data().belegt >= neu.data().kapazitaet) throw new BuchungsFehler('voll', 'Der gewählte Termin ist leider ausgebucht.');
    // Der alte Platz wird im selben Schritt frei – also erst, wenn der neue sicher ist.
    tx.update(anmRef, { slotId: neuSlotId, geaendert: serverTimestamp() });
    tx.update(neuRef, { belegt: neu.data().belegt + 1, letzte: code });
    if (alt.exists()) tx.update(altRef, { belegt: alt.data().belegt - 1, letzte: code });
    tx.set(doc(db, 'protokoll', `${code}-umbuchung`), {
      zeit: serverTimestamp(), art: 'umbuchung', code, familie: a.familie, text: slotText, von: 'familie',
    });
  }));
}

export async function schwerpunktAendern(db, code, schwerpunkt) {
  const anmRef = doc(db, 'anmeldungen', code);
  await runTransaction(db, async (tx) => {
    const anm = await tx.get(anmRef);
    if (!anm.exists()) throw new BuchungsFehler('weg', 'Zu diesem Code gibt es keine Anmeldung mehr.');
    tx.update(anmRef, { schwerpunkt, geaendert: serverTimestamp() });
    tx.set(doc(db, 'protokoll', `${code}-schwerpunkt`), {
      zeit: serverTimestamp(), art: 'schwerpunkt', code, familie: anm.data().familie, text: schwerpunkt, von: 'familie',
    });
  });
}

export async function stornieren(db, code, slotText = '') {
  const anmRef = doc(db, 'anmeldungen', code);
  await mitWiederholung(db, () => runTransaction(db, async (tx) => {
    const anm = await tx.get(anmRef);
    if (!anm.exists()) throw new BuchungsFehler('weg', 'Zu diesem Code gibt es keine Anmeldung mehr.');
    const a = anm.data();
    const slotRef = doc(db, 'slots', a.slotId);
    const slot = await tx.get(slotRef);
    tx.delete(anmRef);
    if (a.email) tx.delete(doc(db, 'emails', a.email));
    if (slot.exists()) tx.update(slotRef, { belegt: slot.data().belegt - 1, letzte: code });
    tx.set(doc(db, 'protokoll', `${code}-storno`), {
      zeit: serverTimestamp(), art: 'storno', code, familie: a.familie, text: slotText, von: 'familie',
    });
  }));
}
