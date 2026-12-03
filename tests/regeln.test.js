// Tests der Firestore-Regeln und der Buchungslogik im Firebase-Emulator.
// Start: npm test  (startet den Emulator automatisch)
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertFails, assertSucceeds, initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp, collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc, writeBatch,
} from 'firebase/firestore';
import {
  anmelden, erzeugeCode, ladeAnmeldung, schwerpunktAendern, stornieren, umbuchen,
} from '../src/buchung.js';

let env;
const jetzt = Date.now();
const tag = 86400000;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-tdot',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

async function grunddaten({ buchbarAb = jetzt - tag, schluss = jetzt + 7 * tag, aktiv = true } = {}) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'oeffentlich', 'veranstaltung'), {
      titel: 'Tag der offenen Tür 2027', aktiv,
      buchbarAb: Timestamp.fromMillis(buchbarAb), schluss: Timestamp.fromMillis(schluss),
      schwerpunkte: ['Sprachen', 'Sport', 'MINT', 'Musik', 'Projektarbeit'],
    });
    await setDoc(doc(db, 'slots', 's1'), { datum: '2027-01-23', beginn: '08:00', ende: '', bezeichnung: '', kapazitaet: 15, belegt: 0, letzte: '' });
    await setDoc(doc(db, 'slots', 's2'), { datum: '2027-01-23', beginn: '09:15', ende: '', bezeichnung: '', kapazitaet: 1, belegt: 0, letzte: '' });
    await setDoc(doc(db, 'rollen', 'chefin'), { rolle: 'admin' });
    await setDoc(doc(db, 'rollen', 'sekretariat'), { rolle: 'viewer' });
  });
}

const familie = (uid) => env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const gast = () => env.unauthenticatedContext().firestore();
const admin = () => env.authenticatedContext('chefin').firestore();
const viewer = () => env.authenticatedContext('sekretariat').firestore();
let zaehler = 0;
const daten = (slotId = 's1', extra = {}) => ({ slotId, familie: 'Becker', schwerpunkt: 'MINT', email: `familie${(zaehler += 1)}@example.de`, ...extra });

async function slot(id) {
  let s;
  await env.withSecurityRulesDisabled(async (ctx) => { s = (await getDoc(doc(ctx.firestore(), 'slots', id))).data(); });
  return s;
}

describe('Lesen', () => {
  beforeEach(() => grunddaten());

  test('Veranstaltung und Slots sind öffentlich lesbar', async () => {
    await assertSucceeds(getDoc(doc(gast(), 'oeffentlich', 'veranstaltung')));
    await assertSucceeds(getDocs(collection(gast(), 'slots')));
  });

  test('Niemand außer dem Team kann Anmeldungen auflisten', async () => {
    await anmelden(familie('f1'), 'f1', daten());
    await assertFails(getDocs(collection(gast(), 'anmeldungen')));
    await assertFails(getDocs(collection(familie('f2'), 'anmeldungen')));
    await assertSucceeds(getDocs(collection(viewer(), 'anmeldungen')));
    await assertSucceeds(getDocs(collection(admin(), 'anmeldungen')));
  });

  test('Mit Code kann man genau die eigene Anmeldung lesen, ohne Login nicht', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten());
    const a = await ladeAnmeldung(familie('anderesGeraet'), code);
    assert.equal(a.familie, 'Becker');
    await assertFails(getDoc(doc(gast(), 'anmeldungen', code)));
    assert.equal(await ladeAnmeldung(familie('f2'), erzeugeCode()), null);
  });

  test('Notizen, Protokoll und Rollen sind geschützt', async () => {
    await assertFails(getDocs(collection(familie('f1'), 'notizen')));
    await assertFails(getDocs(collection(familie('f1'), 'protokoll')));
    await assertFails(getDocs(collection(viewer(), 'rollen')));
    await assertSucceeds(getDocs(collection(viewer(), 'protokoll')));
    await assertSucceeds(getDocs(collection(admin(), 'rollen')));
    await assertSucceeds(getDoc(doc(viewer(), 'rollen', 'sekretariat')));
  });
});

describe('Anmelden', () => {
  beforeEach(() => grunddaten());

  test('Anmeldung legt Eintrag an und erhöht den Zähler', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten('s1', { email: 'a@b.de' }), 'Sa 08:00');
    assert.match(code, /^[A-HJ-NP-Z2-9]{12}$/);
    assert.equal((await slot('s1')).belegt, 1);
  });

  test('Ohne Login ist keine Anmeldung möglich', async () => {
    const db = gast();
    const code = erzeugeCode();
    const b = writeBatch(db);
    b.set(doc(db, 'anmeldungen', code), { slotId: 's1', familie: 'X', schwerpunkt: 'MINT', email: '', quelle: 'web', uid: 'x', erstellt: serverTimestamp(), geaendert: serverTimestamp() });
    b.update(doc(db, 'slots', 's1'), { belegt: 1, letzte: code });
    await assertFails(b.commit());
  });

  test('Anmeldung ohne Zählererhöhung wird abgelehnt', async () => {
    const db = familie('f1');
    const code = erzeugeCode();
    const b = writeBatch(db);
    b.set(doc(db, 'anmeldungen', code), { slotId: 's1', familie: 'Trick', schwerpunkt: 'MINT', email: '', quelle: 'web', uid: 'f1', erstellt: serverTimestamp(), geaendert: serverTimestamp() });
    b.set(doc(db, 'geraete', 'f1'), { code });
    await assertFails(b.commit());
  });

  test('Voller Slot: keine Anmeldung, auch nicht am Programm vorbei', async () => {
    await anmelden(familie('f1'), 'f1', daten('s2'));
    await assert.rejects(anmelden(familie('f2'), 'f2', daten('s2')), /ausgebucht/);
    const db = familie('f3');
    const code = erzeugeCode();
    const b = writeBatch(db);
    b.set(doc(db, 'anmeldungen', code), { slotId: 's2', familie: 'Trick', schwerpunkt: 'MINT', email: '', quelle: 'web', uid: 'f3', erstellt: serverTimestamp(), geaendert: serverTimestamp() });
    b.update(doc(db, 'slots', 's2'), { belegt: 2, letzte: code });
    b.set(doc(db, 'geraete', 'f3'), { code });
    await assertFails(b.commit());
    assert.equal((await slot('s2')).belegt, 1);
  });

  test('Gleichzeitig 20 Familien auf 15 Plätze: nie mehr als 15', async () => {
    const versuche = Array.from({ length: 20 }, (_, i) => anmelden(familie(`g${i}`), `g${i}`, daten('s1', { familie: `Familie${i}` })));
    const erg = await Promise.allSettled(versuche);
    const ok = erg.filter((e) => e.status === 'fulfilled').length;
    let anzahl;
    await env.withSecurityRulesDisabled(async (ctx) => { anzahl = (await getDocs(collection(ctx.firestore(), 'anmeldungen'))).size; });
    const s = await slot('s1');
    console.log(`Gleichzeitig: ${ok} von 20 angenommen, Platzzähler ${s.belegt}`);
    assert.ok(ok <= 15, `zu viele: ${ok}`);
    assert.ok(ok >= 10, `zu wenige: ${ok}`);
    assert.equal(s.belegt, ok);
    assert.equal(anzahl, ok);
  });

  test('Je Gerät nur eine aktive Anmeldung', async () => {
    await anmelden(familie('f1'), 'f1', daten());
    await assert.rejects(anmelden(familie('f1'), 'f1', daten()), /bereits eine Anmeldung/);
    // auch direkt am Programm vorbei nicht
    const db = familie('f1');
    const code = erzeugeCode();
    const b = writeBatch(db);
    b.set(doc(db, 'anmeldungen', code), { slotId: 's1', familie: 'Nochmal', schwerpunkt: 'MINT', email: '', quelle: 'web', uid: 'f1', erstellt: serverTimestamp(), geaendert: serverTimestamp() });
    b.update(doc(db, 'slots', 's1'), { belegt: 2, letzte: code });
    b.set(doc(db, 'geraete', 'f1'), { code });
    await assertFails(b.commit());
  });

  test('Nach Stornierung kann das Gerät neu buchen', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten());
    await stornieren(familie('f1'), code);
    await anmelden(familie('f1'), 'f1', daten());
    assert.equal((await slot('s1')).belegt, 1);
  });

  test('Eingaben werden geprüft', async () => {
    await assert.rejects(anmelden(familie('f1'), 'f1', daten('s1', { familie: 'X' })), /Familiennamen/);
    await assert.rejects(anmelden(familie('f1'), 'f1', daten('s1', { email: 'kaputt' })), /E-Mail/);
    await assertFails(anmelden(familie('f1'), 'f1', daten('s1', { schwerpunkt: 'Kochen' })));
  });

  test('Vor "buchbar ab" und nach Buchungsschluss keine Anmeldung', async () => {
    await grunddaten({ buchbarAb: jetzt + tag });
    await assert.rejects(anmelden(familie('f1'), 'f1', daten()), /nicht möglich/);
    await grunddaten({ buchbarAb: jetzt - 2 * tag, schluss: jetzt - tag });
    await assert.rejects(anmelden(familie('f1'), 'f1', daten()), /nicht möglich/);
    await grunddaten({ aktiv: false });
    await assert.rejects(anmelden(familie('f1'), 'f1', daten()), /nicht möglich/);
  });
});

describe('Ändern und Stornieren', () => {
  beforeEach(() => grunddaten());

  test('Umbuchen verschiebt beide Zähler', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten('s1'));
    await umbuchen(familie('f1'), code, 's2');
    assert.equal((await slot('s1')).belegt, 0);
    assert.equal((await slot('s2')).belegt, 1);
  });

  test('Umbuchen in vollen Slot scheitert, alter Platz bleibt', async () => {
    await anmelden(familie('f1'), 'f1', daten('s2'));
    const code = await anmelden(familie('f2'), 'f2', daten('s1'));
    await assert.rejects(umbuchen(familie('f2'), code, 's2'), /ausgebucht/);
    assert.equal((await slot('s1')).belegt, 1);
    assert.equal((await ladeAnmeldung(familie('f2'), code)).slotId, 's1');
  });

  test('Schwerpunkt ändern, aber nicht den Namen', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten());
    await schwerpunktAendern(familie('f1'), code, 'Musik');
    await assertFails(updateDoc(doc(familie('f1'), 'anmeldungen', code), { familie: 'Anders', geaendert: serverTimestamp() }));
    await assertFails(schwerpunktAendern(familie('f1'), code, 'Kochen'));
  });

  test('Stornieren mit Code von einem anderen Gerät', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten());
    await stornieren(familie('handy'), code);
    assert.equal((await slot('s1')).belegt, 0);
    assert.equal(await ladeAnmeldung(familie('f1'), code), null);
  });

  test('Löschen ohne Zähler oder Zähler ohne Löschen wird abgelehnt', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten());
    await assertFails(deleteDoc(doc(familie('f1'), 'anmeldungen', code)));
    await assertFails(updateDoc(doc(familie('f9'), 'slots', 's1'), { belegt: 0, letzte: code }));
    await assertFails(updateDoc(doc(familie('f9'), 'slots', 's1'), { kapazitaet: 99 }));
  });

  test('Nach Buchungsschluss keine Änderungen durch Familien', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten());
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'oeffentlich', 'veranstaltung'), { schluss: Timestamp.fromMillis(jetzt - 1000) });
    });
    // klare Meldung sofort (Regeln lehnen ab, dann wird der Buchungszeitraum geprüft)
    await assert.rejects(stornieren(familie('f1'), code), /nicht möglich/);
    await assert.rejects(umbuchen(familie('f1'), code, 's2'), /nicht möglich/);
    await assertFails(schwerpunktAendern(familie('f1'), code, 'Sport'));
  });

  test('Protokolleintrag nur zusammen mit einer echten Änderung', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten());
    await assertFails(setDoc(doc(familie('f1'), 'protokoll', `${code}-schwerpunkt`), {
      zeit: serverTimestamp(), art: 'schwerpunkt', code, familie: 'Spam', text: 'Spam', von: 'familie',
    }));
    await assertFails(setDoc(doc(familie('f1'), 'protokoll', 'beliebig'), {
      zeit: serverTimestamp(), art: 'storno', code, familie: 'Spam', text: 'Spam', von: 'familie',
    }));
  });
});

describe('E-Mail-Adresse', () => {
  beforeEach(() => grunddaten());

  test('Ohne E-Mail-Adresse keine Anmeldung', async () => {
    await assert.rejects(anmelden(familie('f1'), 'f1', daten('s1', { email: '' })), /E-Mail/);
  });

  test('Je E-Mail-Adresse nur eine Anmeldung, Hinweis beim zweiten Versuch', async () => {
    await anmelden(familie('f1'), 'f1', daten('s1', { email: 'Becker@Example.de ' }));
    await assert.rejects(anmelden(familie('f2'), 'f2', daten('s2', { email: 'becker@example.de' })), /bereits eine Anmeldung/);
    assert.equal((await slot('s2')).belegt, 0);
  });

  test('Der Code der fremden Anmeldung ist nicht lesbar', async () => {
    await anmelden(familie('f1'), 'f1', daten('s1', { email: 'a@b.de' }));
    await assertFails(getDoc(doc(familie('f2'), 'emails', 'a@b.de')));
    await assertSucceeds(getDoc(doc(familie('f2'), 'emails', 'frei@b.de')));
    await assertSucceeds(getDoc(doc(viewer(), 'emails', 'a@b.de')));
  });

  test('Nach Stornierung ist die Adresse wieder frei', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten('s1', { email: 'a@b.de' }));
    await stornieren(familie('f1'), code);
    await anmelden(familie('f2'), 'f2', daten('s1', { email: 'a@b.de' }));
    assert.equal((await slot('s1')).belegt, 1);
  });

  test('Stornieren ohne die Adresse freizugeben wird abgelehnt', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten('s1', { email: 'a@b.de' }));
    const db = familie('f1');
    const b = writeBatch(db);
    b.delete(doc(db, 'anmeldungen', code));
    b.update(doc(db, 'slots', 's1'), { belegt: 0, letzte: code });
    await assertFails(b.commit());
  });

  test('Fremde Adresse kann man weder freigeben noch vorab belegen', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten('s1', { email: 'a@b.de' }));
    await assertFails(deleteDoc(doc(familie('f2'), 'emails', 'a@b.de')));
    await assertFails(setDoc(doc(familie('f2'), 'emails', 'opfer@b.de'), { code }));
    await assertFails(setDoc(doc(familie('f2'), 'emails', 'opfer@b.de'), { code: erzeugeCode() }));
  });

  test('Admin kann eine Adresse eintragen, danach ist sie für Familien belegt', async () => {
    const db = admin();
    const code = erzeugeCode();
    const b = writeBatch(db);
    b.set(doc(db, 'anmeldungen', code), { slotId: 's1', familie: 'Telefon', schwerpunkt: 'Sport', email: 'tel@b.de', quelle: 'admin', uid: '', erstellt: serverTimestamp(), geaendert: serverTimestamp() });
    b.update(doc(db, 'slots', 's1'), { belegt: 1, letzte: code });
    b.set(doc(db, 'emails', 'tel@b.de'), { code });
    await assertSucceeds(b.commit());
    await assert.rejects(anmelden(familie('f1'), 'f1', daten('s1', { email: 'tel@b.de' })), /bereits eine Anmeldung/);
    // Familie storniert die vom Admin eingetragene Anmeldung mit dem Code: Adresse wird frei
    await stornieren(familie('f1'), code);
    await anmelden(familie('f1'), 'f1', daten('s1', { email: 'tel@b.de' }));
  });

  test('Gleichzeitig zweimal dieselbe Adresse: nur eine Anmeldung', async () => {
    const erg = await Promise.allSettled([1, 2, 3].map((i) => anmelden(familie(`d${i}`), `d${i}`, daten('s1', { email: 'doppelt@b.de' }))));
    assert.equal(erg.filter((e) => e.status === 'fulfilled').length, 1);
    assert.equal((await slot('s1')).belegt, 1);
  });
});

describe('Fehler aus der Prüfung vom 03.12.', () => {
  beforeEach(() => grunddaten());

  test('Umbuchen klappt, auch wenn der Schwerpunkt umbenannt wurde', async () => {
    const code = await anmelden(familie('f1'), 'f1', daten('s1', { schwerpunkt: 'MINT' }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'oeffentlich', 'veranstaltung'), { schwerpunkte: ['Naturwissenschaften', 'Sport'] });
    });
    await umbuchen(familie('f1'), code, 's2');
    assert.equal((await slot('s2')).belegt, 1);
    // auf einen nicht vorhandenen Schwerpunkt wechseln geht weiterhin nicht
    await assertFails(schwerpunktAendern(familie('f1'), code, 'Kochen'));
  });

  test('Belegter Slot kann auch vom Admin nicht gelöscht werden, leerer schon', async () => {
    await anmelden(familie('f1'), 'f1', daten('s1'));
    await assertFails(deleteDoc(doc(admin(), 'slots', 's1')));
    await assertSucceeds(deleteDoc(doc(admin(), 'slots', 's2')));
  });
});

describe('Buchungszeitraum', () => {
  test('Vor „buchbar ab“: sofort verständliche Meldung statt vieler Versuche', async () => {
    await grunddaten({ buchbarAb: jetzt + tag });
    const start = Date.now();
    await assert.rejects(anmelden(familie('f1'), 'f1', daten()), /nicht möglich/);
    assert.ok(Date.now() - start < 3000, 'Meldung kam zu spät');
  });

  test('Inaktive Veranstaltung: keine Anmeldung', async () => {
    await grunddaten({ aktiv: false });
    await assert.rejects(anmelden(familie('f1'), 'f1', daten()), /nicht möglich/);
    assert.equal((await slot('s1')).belegt, 0);
  });
});

describe('Team', () => {
  beforeEach(() => grunddaten());

  test('Viewer darf nichts schreiben', async () => {
    await assertFails(setDoc(doc(viewer(), 'slots', 's3'), { kapazitaet: 5, belegt: 0 }));
    await assertFails(updateDoc(doc(viewer(), 'oeffentlich', 'veranstaltung'), { titel: 'x' }));
    await assertFails(setDoc(doc(viewer(), 'rollen', 'sekretariat'), { rolle: 'admin' }));
  });

  test('Familie kann sich nicht selbst zum Admin machen', async () => {
    await assertFails(setDoc(doc(familie('f1'), 'rollen', 'f1'), { rolle: 'admin' }));
  });

  test('Admin darf eintragen und überbuchen', async () => {
    const db = admin();
    const b = writeBatch(db);
    const code = erzeugeCode();
    b.set(doc(db, 'anmeldungen', code), { slotId: 's2', familie: 'Telefon', schwerpunkt: 'Sport', email: '', quelle: 'admin', uid: '', erstellt: serverTimestamp(), geaendert: serverTimestamp() });
    b.update(doc(db, 'slots', 's2'), { belegt: 5, letzte: code });
    await assertSucceeds(b.commit());
  });
});
