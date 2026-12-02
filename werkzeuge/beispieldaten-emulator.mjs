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
  await setDoc(doc(db, 'oeffentlich', 'veranstaltung'), { titel: 'Tag der offenen Tür 2027', aktiv: true, buchbarAb: Timestamp.fromMillis(Date.now() - 86400000), schluss: Timestamp.fromMillis(Date.now() + 20 * 86400000), schwerpunkte: ['Sprachen', 'Sport', 'MINT', 'Musik', 'Projektarbeit'], emailAbfragen: true });
  for (const [id, t, kap, bel] of [['a', '08:00', 15, 15], ['b', '09:15', 15, 9], ['c', '10:30', 15, 4]]) await setDoc(doc(db, 'slots', id), { datum: '2027-01-23', beginn: t, ende: '', bezeichnung: '', kapazitaet: kap, belegt: bel, letzte: '' });
});
console.log('uid', uid);
await env.cleanup();
