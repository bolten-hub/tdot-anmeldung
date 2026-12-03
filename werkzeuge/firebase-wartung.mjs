// Wartung für die GitHub Actions (läuft NICHT im Browser):
//   node werkzeuge/firebase-wartung.mjs regeln    → firestore.rules in Firebase veröffentlichen
//   node werkzeuge/firebase-wartung.mjs loeschen  → personenbezogene Daten X Tage nach dem letzten Termin löschen
//
// Zugang: Umgebungsvariable FIREBASE_KEY mit dem JSON-Schlüssel eines Dienstkontos, das nur
// die Rollen "Firebase Rules Admin" und "Cloud Datastore User" hat.
import { readFileSync } from 'node:fs';
import { cert, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const key = JSON.parse(process.env.FIREBASE_KEY || 'null');
if (!key) { console.error('::error::FIREBASE_KEY fehlt (GitHub → Settings → Secrets and variables → Actions).'); process.exit(1); }
const projekt = key.project_id;
const app = initializeApp({ credential: cert(key), projectId: projekt });

async function token() {
  return (await app.options.credential.getAccessToken()).access_token;
}

async function regeln() {
  const quelle = readFileSync('firestore.rules', 'utf8');
  const kopf = { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' };
  const basis = `https://firebaserules.googleapis.com/v1/projects/${projekt}`;
  const r1 = await fetch(`${basis}/rulesets`, { method: 'POST', headers: kopf, body: JSON.stringify({ source: { files: [{ name: 'firestore.rules', content: quelle }] } }) });
  const rs = await r1.json();
  if (!r1.ok) { console.error('::error::Regeln abgelehnt:', JSON.stringify(rs, null, 2)); process.exit(1); }
  const release = `projects/${projekt}/releases/cloud.firestore`;
  let r2 = await fetch(`${basis}/releases/cloud.firestore`, { method: 'PATCH', headers: kopf, body: JSON.stringify({ release: { name: release, rulesetName: rs.name } }) });
  if (r2.status === 404) r2 = await fetch(`${basis}/releases`, { method: 'POST', headers: kopf, body: JSON.stringify({ name: release, rulesetName: rs.name }) });
  if (!r2.ok) { console.error('::error::Veröffentlichen fehlgeschlagen:', await r2.text()); process.exit(1); }
  console.log('Firestore-Regeln veröffentlicht:', rs.name);
}

async function allesLoeschen(db, sammlung) {
  const snap = await db.collection(sammlung).get();
  const w = db.bulkWriter();
  snap.docs.forEach((d) => w.delete(d.ref));
  await w.close();
  return snap.size;
}

async function loeschen() {
  const db = getFirestore();
  const v = (await db.doc('oeffentlich/veranstaltung').get()).data() || {};
  const tage = Number(v.loeschTage) || 28;
  const slots = (await db.collection('slots').get()).docs;
  if (!slots.length) { console.log('Keine Zeitslots – nichts zu tun.'); return; }
  const letzter = slots.map((d) => d.data().datum).sort().at(-1);
  const frist = new Date(`${letzter}T00:00:00Z`);
  frist.setUTCDate(frist.getUTCDate() + tage + 1);
  const heute = new Date();
  console.log(`Letzter Termin ${letzter}, Löschfrist ${tage} Tage → löschen ab ${frist.toISOString().slice(0, 10)}`);
  if (heute < frist) { console.log('Frist noch nicht erreicht – nichts gelöscht.'); return; }
  const n = await allesLoeschen(db, 'anmeldungen');
  if (!n) { console.log('Keine Anmeldungen vorhanden.'); return; }
  await allesLoeschen(db, 'notizen');
  await allesLoeschen(db, 'geraete');
  await allesLoeschen(db, 'emails');
  await allesLoeschen(db, 'protokoll');
  const b = db.batch();
  slots.forEach((d) => b.update(d.ref, { belegt: 0, letzte: '' }));
  await b.commit();
  await db.collection('protokoll').add({ zeit: FieldValue.serverTimestamp(), art: 'admin', code: '', familie: '', text: `Automatische Löschung: ${n} Anmeldungen gelöscht (${tage} Tage nach dem letzten Termin)`, von: 'admin' });
  console.log(`${n} Anmeldungen gelöscht.`);
}

const aufgabe = process.argv[2];
if (aufgabe === 'regeln') await regeln();
else if (aufgabe === 'loeschen') await loeschen();
else { console.error('Aufruf: node werkzeuge/firebase-wartung.mjs regeln|loeschen'); process.exit(1); }
