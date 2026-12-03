// Nur zum Ausprobieren auf dem eigenen Rechner: füllt den lokalen Firebase-Emulator mit Beispieldaten.
// Start: npx firebase emulators:start --only firestore,auth   und dann   node werkzeuge/beispieldaten-emulator.mjs
// Admin-Login danach: admin@test.de / geheim123 unter http://localhost:5173/admin/?emulator
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, doc, setDoc } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
const env = await initializeTestEnvironment({ projectId: 'ngk-anmeldung', firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('firestore.rules', 'utf8') } });
await env.clearFirestore();
// Admin-Konto im Auth-Emulator
const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@test.de', password: 'geheim123', returnSecureToken: true }) });
const j = await r.json();
const uid = j.localId;
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'rollen', uid), { rolle: 'admin', email: 'admin@test.de', name: 'Test' });
  const TAG = 86400000;
  const jetzt = Date.now();
  await setDoc(doc(db, 'oeffentlich', 'veranstaltung'), { titel: 'Tag der offenen Tür 2027', aktiv: true, buchbarAb: Timestamp.fromMillis(jetzt - 21 * TAG), schluss: Timestamp.fromMillis(jetzt + 20 * TAG), schwerpunkte: ['Sprachen', 'Sport', 'MINT', 'Musik', 'Projektarbeit'], telefon: '02133 0000-0' });
  // 3 Slots mit je 100 Plätzen und 140 Beispiel-Anmeldungen, verteilt über drei Wochen
  const schwerpunkte = ['Sprachen', 'Sport', 'MINT', 'MINT', 'Musik', 'Projektarbeit'];
  const belegt = { a: 0, b: 0, c: 0 };
  const zeichen = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let i = 0; i < 140; i++) {
    const slotId = i % 5 < 3 ? 'a' : i % 5 === 3 ? 'b' : 'c';
    const code = `BSPLAAAA${[3, 2, 1, 0].map((k) => zeichen[Math.floor(i / 32 ** k) % 32]).join('')}`;
    const tageZurueck = Math.floor(21 * (1 - Math.sqrt((i + 1) / 141)));
    const t = Timestamp.fromMillis(jetzt - tageZurueck * TAG - (i % 9) * 3600000);
    const email = `familie${i + 1}@example.de`;
    await setDoc(doc(db, 'anmeldungen', code), { slotId, familie: `Beispiel ${i + 1}`, schwerpunkt: schwerpunkte[i % 6], email, quelle: 'web', uid: '', erstellt: t, geaendert: t });
    await setDoc(doc(db, 'emails', email), { code });
    await setDoc(doc(db, 'protokoll', `${code}-anmeldung`), { zeit: t, art: 'anmeldung', code, familie: `Beispiel ${i + 1}`, text: slotId, von: 'familie' });
    belegt[slotId] += 1;
  }
  for (let i = 0; i < 6; i++) await setDoc(doc(db, 'protokoll', `STORNO${i}AAAAA-storno`), { zeit: Timestamp.fromMillis(jetzt - (i * 3 + 1) * TAG), art: 'storno', code: `STORNO${i}AAAAA`, familie: `Storno ${i}`, text: '', von: 'familie' });
  for (const [id, t] of [['a', '08:00'], ['b', '09:15'], ['c', '10:30']]) await setDoc(doc(db, 'slots', id), { datum: '2027-01-23', beginn: t, ende: '', bezeichnung: '', kapazitaet: 100, belegt: belegt[id], letzte: '' });
});
console.log('uid', uid);
await env.cleanup();
