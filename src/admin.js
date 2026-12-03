// Admin-Bereich: Login mit E-Mail/Passwort, Rollen admin (alles) und viewer (Listen, Export, Druck).
// Layout und Texte folgen der Demo (referenz/Demo-Anmeldetool-TdoT.html).
import './styles.css';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword, getAuth, onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut,
} from 'firebase/auth';
import {
  Timestamp, addDoc, collection, deleteDoc, doc, getCountFromServer, getDoc, getDocs, limit, onSnapshot, orderBy, query,
  runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import {
  buchungsStatus, codeAnzeigen, codeBereinigen, emailGueltig, emailNormal, erzeugeCode,
} from './buchung.js';
import {
  $, STANDARD, box, chips, csvZelle, dtInput, esc, farbeSetzen, firebase, fmtDT, fmtDate, fokusUeberschrift,
  frei, herunterladen, ms, short, slotLabel, slotTime, sortSlots, ymd,
} from './gemeinsam.js';
import { ansichtAuswertung } from './auswertung.js';
import { firebaseConfig } from './firebase-config.js';

const { db, auth } = firebase();

const S = {
  user: null, rolle: null, geprueft: false,
  v: null, slots: [], anm: [], notizen: {}, protokoll: [], stornos: [], rollen: [],
  fokus: false, ap: 'home', regCode: null, slotFilter: '', flash: [], fehler: [], ziel: 'alle',
};
let abos = [];

function buchungsStatusText(v) {
  switch (buchungsStatus(v)) {
    case 'inaktiv': return { typ: 'warning', text: 'Die Veranstaltung ist nicht aktiv. Familien sehen nur „Zurzeit ist keine Veranstaltung zur Anmeldung freigeschaltet“.' };
    case 'vorher': return { typ: 'info', text: `Anmeldung öffnet am ${fmtDT(v.buchbarAb)}` };
    case 'offen': return { typ: 'success', text: `Anmeldung ist geöffnet (bis ${fmtDT(v.schluss)})` };
    default: return { typ: 'info', text: 'Anmeldung ist geschlossen' };
  }
}

const ev = () => ({ ...STANDARD, ...(S.v || {}) });
const istAdmin = () => S.rolle === 'admin';
const slotById = (id) => S.slots.find((s) => s.id === id);
const anmByCode = (c) => S.anm.find((a) => a.code === c);
const regsOf = (s) => S.anm.filter((a) => a.slotId === s.id).sort((a, b) => ms(a.erstellt) - ms(b.erstellt));
const flash = (t, m) => S.flash.push([t, m]);

function zaehleSchwerpunkte(liste) {
  const c = {};
  ev().schwerpunkte.forEach((i) => { c[i] = 0; });
  liste.forEach((a) => { if (a.schwerpunkt in c) c[a.schwerpunkt] += 1; else if (a.schwerpunkt) c[a.schwerpunkt] = (c[a.schwerpunkt] || 0) + 1; });
  return c;
}
const bar = (u, c) => { const p = c ? Math.min(100, Math.round((u / c) * 100)) : 100; return `<div class="bar"><i class="${p >= 100 ? 'full' : p >= 80 ? 'warn' : ''}" style="width:${p}%"></i></div>`; };
const intSummary = (liste) => Object.entries(zaehleSchwerpunkte(liste)).filter(([, n]) => n).map(([k, n]) => `${esc(k)} ${n}`).join(' · ') || '<span class="muted">–</span>';

function protokollText(p) {
  if (p.von === 'admin') return p.text;
  const fam = `Familie ${p.familie}`;
  switch (p.art) {
    case 'anmeldung': return `Anmeldung: ${fam} – ${p.text}`;
    case 'umbuchung': return `Umbuchung: ${fam} → ${p.text}`;
    case 'schwerpunkt': return `Schwerpunkt geändert: ${fam} → ${p.text}`;
    case 'storno': return `Storniert: ${fam} – ${p.text}`;
    default: return p.text;
  }
}
async function log(text) {
  await addDoc(collection(db, 'protokoll'), { zeit: serverTimestamp(), art: 'admin', code: '', familie: '', text: `${text} [${S.user?.email || 'Admin'}]`, von: 'admin' });
}

// ---------------------------------------------------------- Anmeldung und Daten
onAuthStateChanged(auth, async (u) => {
  abos.forEach((f) => f());
  abos = [];
  S.user = u && !u.isAnonymous ? u : null;
  S.rolle = null;
  S.geprueft = false;
  if (S.user) {
    try {
      const r = await getDoc(doc(db, 'rollen', S.user.uid));
      S.rolle = r.exists() ? r.data().rolle : null;
    } catch { S.rolle = null; }
    if (S.rolle === 'admin' || S.rolle === 'viewer') datenAbonnieren();
  }
  S.geprueft = true;
  render();
});

function datenAbonnieren() {
  const fehler = () => { S.fehler = ['Daten konnten nicht geladen werden (fehlende Berechtigung?).']; render(); };
  abos.push(onSnapshot(doc(db, 'oeffentlich', 'veranstaltung'), (s) => { S.v = s.exists() ? s.data() : null; farbeSetzen(ev().farbe); render(); }, fehler));
  abos.push(onSnapshot(collection(db, 'slots'), (s) => { S.slots = s.docs.map((d) => ({ id: d.id, ...d.data() })); render(); }, fehler));
  abos.push(onSnapshot(collection(db, 'anmeldungen'), (s) => { S.anm = s.docs.map((d) => ({ code: d.id, ...d.data() })); render(); }, fehler));
  abos.push(onSnapshot(collection(db, 'notizen'), (s) => { S.notizen = Object.fromEntries(s.docs.map((d) => [d.id, d.data().text || ''])); render(); }, fehler));
  abos.push(onSnapshot(query(collection(db, 'protokoll'), orderBy('zeit', 'desc'), limit(300)), (s) => { S.protokoll = s.docs.map((d) => ({ id: d.id, ...d.data() })); render(); }, fehler));
  // alle Stornierungen durch Familien (für die Auswertung; das Protokoll oben ist auf 300 Einträge begrenzt)
  abos.push(onSnapshot(query(collection(db, 'protokoll'), where('art', '==', 'storno')), (s) => { S.stornos = s.docs.map((d) => d.data()); render(); }, fehler));
  if (S.rolle === 'admin') abos.push(onSnapshot(collection(db, 'rollen'), (s) => { S.rollen = s.docs.map((d) => ({ uid: d.id, ...d.data() })); render(); }, fehler));
}

// ---------------------------------------------------------- Schreibaktionen (nur admin)
// E-Mail-Adresse prüfen: gültig und noch nicht von einer anderen (bestehenden) Anmeldung belegt
async function emailFrei(tx, email, eigenerCode = '') {
  if (!emailGueltig(email)) throw new Error('Bitte eine gültige E-Mail-Adresse eintragen oder das Feld leer lassen.');
  const e = await tx.get(doc(db, 'emails', email));
  if (!e.exists() || e.data().code === eigenerCode) return;
  const andere = await tx.get(doc(db, 'anmeldungen', e.data().code));
  if (andere.exists()) throw new Error(`Mit dieser E-Mail-Adresse ist bereits Familie ${andere.data().familie} angemeldet (Code ${codeAnzeigen(andere.id)}).`);
}

async function familieEintragen({ slotId, familie, email, schwerpunkt, notiz, ueberbuchen }) {
  const code = erzeugeCode();
  await runTransaction(db, async (tx) => {
    const slotRef = doc(db, 'slots', slotId);
    const s = await tx.get(slotRef);
    if (!s.exists()) throw new Error('Bitte wählen Sie einen Termin.');
    if (email) await emailFrei(tx, email);
    if (s.data().belegt >= s.data().kapazitaet && !ueberbuchen) throw new Error('Dieser Termin ist leider ausgebucht. Zum Überbuchen das Häkchen setzen.');
    if (email) tx.set(doc(db, 'emails', email), { code });
    tx.set(doc(db, 'anmeldungen', code), { slotId, familie, schwerpunkt: schwerpunkt || '', email: email || '', quelle: 'admin', uid: '', erstellt: serverTimestamp(), geaendert: serverTimestamp() });
    tx.update(slotRef, { belegt: s.data().belegt + 1, letzte: code });
    if (notiz) tx.set(doc(db, 'notizen', code), { text: notiz });
  });
  await log(`Anmeldung durch Admin: Familie ${familie} – ${slotLabel(slotById(slotId))}`);
  return code;
}

async function verschieben(code, neuId, ueberbuchen) {
  await runTransaction(db, async (tx) => {
    const aRef = doc(db, 'anmeldungen', code);
    const a = await tx.get(aRef);
    if (!a.exists()) throw new Error('Die Anmeldung gibt es nicht mehr.');
    if (a.data().slotId === neuId) throw new Error('Die Anmeldung ist bereits in diesem Slot.');
    const altRef = doc(db, 'slots', a.data().slotId);
    const neuRef = doc(db, 'slots', neuId);
    const alt = await tx.get(altRef);
    const neu = await tx.get(neuRef);
    if (neu.data().belegt >= neu.data().kapazitaet && !ueberbuchen) throw new Error('Der gewählte Termin ist leider ausgebucht. Zum Überbuchen das Häkchen setzen.');
    tx.update(aRef, { slotId: neuId, geaendert: serverTimestamp() });
    tx.update(neuRef, { belegt: neu.data().belegt + 1, letzte: code });
    if (alt.exists()) tx.update(altRef, { belegt: Math.max(0, alt.data().belegt - 1), letzte: code });
  });
  const a = anmByCode(code);
  await log(`Umbuchung durch Admin: Familie ${a?.familie} nach ${slotLabel(slotById(neuId))}`);
}

async function entfernen(code, grund = '') {
  const a = anmByCode(code);
  await runTransaction(db, async (tx) => {
    const aRef = doc(db, 'anmeldungen', code);
    const x = await tx.get(aRef);
    if (!x.exists()) return;
    const sRef = doc(db, 'slots', x.data().slotId);
    const s = await tx.get(sRef);
    const emailLoeschen = await emailFreigeben(tx, x.data().email, code);
    tx.delete(aRef);
    tx.delete(doc(db, 'notizen', code));
    emailLoeschen();
    if (s.exists()) tx.update(sRef, { belegt: Math.max(0, s.data().belegt - 1), letzte: code });
  });
  await log(`Entfernt durch Admin: Familie ${a?.familie} – ${slotLabel(slotById(a?.slotId))}${grund ? ` (${grund})` : ''}`);
}

// Eintrag in emails/ löschen, aber nur, wenn er wirklich zu dieser Anmeldung gehört.
// Liest zuerst (Transaktionen: erst alle Lesezugriffe, dann Schreiben) und gibt die Löschaktion zurück.
async function emailFreigeben(tx, email, code) {
  if (!email) return () => {};
  const ref = doc(db, 'emails', email);
  const e = await tx.get(ref);
  return () => { if (e.exists() && e.data().code === code) tx.delete(ref); };
}

// Zählt je Slot die Anmeldungen auf dem Server und korrigiert "belegt".
// Bucht währenddessen jemand in diesem Slot, ändert sich der Zähler – dann wird der Slot
// übersprungen statt falsch überschrieben.
async function zaehlerPruefen() {
  let korrigiert = 0;
  let uebersprungen = 0;
  for (const s of S.slots) {
    const ref = doc(db, 'slots', s.id);
    const vorher = await getDoc(ref);
    if (!vorher.exists()) continue;
    const ist = (await getCountFromServer(query(collection(db, 'anmeldungen'), where('slotId', '==', s.id)))).data().count;
    const ergebnis = await runTransaction(db, async (tx) => {
      const jetzt = await tx.get(ref);
      if (!jetzt.exists()) return 'weg';
      if (jetzt.data().belegt !== vorher.data().belegt || jetzt.data().letzte !== vorher.data().letzte) return 'geaendert';
      if (jetzt.data().belegt === ist) return 'ok';
      tx.update(ref, { belegt: ist });
      return 'korrigiert';
    });
    if (ergebnis === 'korrigiert') korrigiert += 1;
    if (ergebnis === 'geaendert') uebersprungen += 1;
  }
  if (korrigiert) await log(`Platzzähler korrigiert (${korrigiert} Slots)`);
  return { korrigiert, uebersprungen };
}

async function allesLoeschen(sammlung) {
  const snap = await getDocs(collection(db, sammlung));
  for (let i = 0; i < snap.docs.length; i += 400) {
    const b = writeBatch(db);
    snap.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
    await b.commit();
  }
  return snap.size;
}

async function jahrgangAbschliessen() {
  const n = await allesLoeschen('anmeldungen');
  await allesLoeschen('notizen');
  await allesLoeschen('geraete');
  await allesLoeschen('emails');
  await allesLoeschen('protokoll');
  const b = writeBatch(db);
  S.slots.forEach((s) => b.update(doc(db, 'slots', s.id), { belegt: 0, letzte: '' }));
  await b.commit();
  await log(`Jahrgang abgeschlossen: personenbezogene Daten gelöscht (${n} Anmeldungen)`);
  return n;
}

async function naechstesJahr(neuesDatum) {
  const slots = sortSlots(S.slots);
  const tage = Math.round((new Date(`${neuesDatum}T12:00`) - new Date(`${slots[0].datum}T12:00`)) / 86400000);
  const b = writeBatch(db);
  slots.forEach((s) => {
    const d = new Date(`${s.datum}T12:00`);
    d.setDate(d.getDate() + tage);
    b.update(doc(db, 'slots', s.id), { datum: ymd(d), belegt: 0, letzte: '' });
  });
  const altJahr = slots[0].datum.slice(0, 4);
  const neuJahr = neuesDatum.slice(0, 4);
  b.set(doc(db, 'oeffentlich', 'veranstaltung'), { titel: ev().titel.replace(altJahr, neuJahr), aktiv: false }, { merge: true });
  await b.commit();
  await log(`Für ${neuJahr} vorbereitet: ${slots.length} Zeitslots um ${tage} Tage verschoben, Veranstaltung inaktiv gesetzt`);
}

async function benutzerAnlegen(email, passwort, rolle, name) {
  // Zweite Firebase-Instanz, damit der Admin selbst angemeldet bleibt
  const zweit = initializeApp(firebaseConfig, `anlegen-${Date.now()}`);
  try {
    const cred = await createUserWithEmailAndPassword(getAuth(zweit), email, passwort);
    await setDoc(doc(db, 'rollen', cred.user.uid), { rolle, email, name: name || '' });
    await signOut(getAuth(zweit));
  } finally {
    await deleteApp(zweit);
  }
  await log(`Benutzer angelegt: ${email} (${rolle})`);
}

// ---------------------------------------------------------- Export und Druck
// "zuletzt geändert", nur wenn sich nach der Anmeldung etwas geändert hat
const geaendertText = (a) => (ms(a.geaendert) - ms(a.erstellt) > 2000 ? fmtDT(a.geaendert) : '');

function csvExport() {
  const rows = [['Datum', 'Beginn', 'Familienname', 'E-Mail', 'Schwerpunkt', 'Code', 'Quelle', 'Angemeldet', 'Zuletzt geändert', 'Notiz']];
  sortSlots(S.slots).forEach((s) => regsOf(s).forEach((a) => rows.push([
    fmtDate(s.datum, false), s.beginn, a.familie, a.email, a.schwerpunkt, codeAnzeigen(a.code), a.quelle === 'admin' ? 'manuell' : 'online', fmtDT(a.erstellt), geaendertText(a) || '', S.notizen[a.code] || '',
  ])));
  const csv = `\ufeff${rows.map((r) => r.map(csvZelle).join(';')).join('\r\n')}`;
  herunterladen(csv, `anmeldungen-${ymd(new Date())}.csv`, 'text/csv;charset=utf-8');
}

function drucken(slotId) {
  const html = sortSlots(S.slots).filter((s) => !slotId || s.id === slotId).map((s) => {
    const liste = [...regsOf(s)].sort((a, b) => a.familie.localeCompare(b.familie, 'de'));
    return `<section class="print-slot"><h2>${esc(ev().titel)} – ${esc(slotLabel(s))}</h2><p>${liste.length} Familien · ${intSummary(liste)}</p><table class="t"><tr><th style="width:40px">✓</th><th>Familienname</th><th>Besonderes Interesse</th><th>Notiz</th></tr>`
      + `${liste.map((a) => `<tr><td>☐</td><td>${esc(a.familie)}</td><td>${esc(a.schwerpunkt)}</td><td>${esc(S.notizen[a.code] || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Keine Anmeldungen.</td></tr>'}</table></section>`;
  }).join('');
  let el = $('#druck');
  if (!el) { el = document.createElement('div'); el.id = 'druck'; document.body.append(el); }
  el.innerHTML = html;
  document.body.classList.add('drucken');
  window.print();
  setTimeout(() => document.body.classList.remove('drucken'), 500);
}

// ---------------------------------------------------------- Ansichten
function render() {
  const app = $('#app');
  if (!S.geprueft) { app.innerHTML = '<p class="loading">Wird geladen …</p>'; return; }
  if (!S.user) { app.innerHTML = ansichtLogin(); return; }
  if (!S.rolle) {
    app.innerHTML = `<main class="wrap"><div class="card" style="max-width:520px;margin:30px auto">${box('warning', `Das Konto <strong>${esc(S.user.email)}</strong> ist nicht freigeschaltet. Bitte wenden Sie sich an die Administration.`)}<p class="small">Ihre Kennung (UID): <code>${esc(S.user.uid)}</code></p><button class="btn" data-act="logout">Abmelden</button></div></main>`;
    return;
  }
  const nav = istAdmin()
    ? { home: 'Übersicht', regs: 'Anmeldungen', stats: 'Auswertung', slots: 'Zeitslots', event: 'Veranstaltung', mail: 'E-Mail-Adressen', log: 'Protokoll', settings: 'Einstellungen' }
    : { home: 'Übersicht', regs: 'Anmeldungen', stats: 'Auswertung', log: 'Protokoll' };
  if (!nav[S.ap] && !(istAdmin() && ['reg', 'add'].includes(S.ap))) S.ap = 'home';
  let h = `<nav class="topbar" aria-label="Hauptmenü"><div class="inner"><span class="brand">Anmeldung · ${istAdmin() ? 'Admin' : 'Ansicht'}</span>${Object.entries(nav).map(([k, l]) => `<a href="#" data-act="ap" data-v="${k}"${S.ap === k ? ' class="active"' : ''}>${l}</a>`).join('')}`
    + `<span class="right">${esc(S.user.email)} · <a href="#" data-act="logout">Abmelden</a></span></div></nav><main class="wrap">`
    + S.flash.map(([t, m]) => box(t, esc(m))).join('') + S.fehler.map((m) => box('error', esc(m))).join('');
  // Meldungen bleiben stehen, bis die nächste Aktion beginnt (Live-Aktualisierungen löschen sie nicht)
  const ansicht = { home: ansichtHome, regs: ansichtRegs, stats: () => ansichtAuswertung(S, ev()), reg: ansichtReg, add: ansichtAdd, slots: ansichtSlots, event: ansichtEvent, mail: ansichtMail, log: ansichtLog, settings: ansichtSettings }[S.ap];
  h += ansicht();
  app.innerHTML = `${h}</main>`;
  if (S.fokus) { S.fokus = false; fokusUeberschrift(app); }
}

function ansichtLogin() {
  return `<main class="wrap"><div class="card" style="max-width:420px;margin:30px auto;background:#fff"><h1>Admin-Anmeldung</h1>${S.fehler.map((e) => box('error', esc(e))).join('')}${S.flash.map(([t, m]) => box(t, esc(m))).join('')}`
    + '<form data-form="login"><label class="field"><span>E-Mail-Adresse</span><input type="email" name="email" required autocomplete="username"></label><label class="field"><span>Passwort</span><input type="password" name="pw" required autocomplete="current-password"></label><button class="btn">Anmelden</button></form>'
    + '<p class="small" style="margin-top:14px"><a href="#" data-act="pwreset">Passwort vergessen?</a></p></div></main>';
}

function ansichtHome() {
  const e = ev();
  const slots = sortSlots(S.slots);
  const cap = slots.reduce((a, s) => a + (s.kapazitaet || 0), 0);
  const n = S.anm.length;
  const ic = zaehleSchwerpunkte(S.anm);
  const max = Math.max(1, ...Object.values(ic));
  const st = buchungsStatusText(S.v);
  let h = `<h1>${esc(e.titel)}</h1>`;
  if (!S.v && istAdmin()) h += box('warning', 'Noch keine Veranstaltung gespeichert. Bitte unter „Veranstaltung“ Texte und Buchungszeitraum eintragen und speichern, dann unter „Zeitslots“ die Termine anlegen.');
  h += box(st.typ, st.text)
    + `<div class="stats"><div class="stat"><b>${n} / ${cap}</b><span>angemeldete Familien / Plätze</span></div><div class="stat"><b>${Math.max(0, cap - n)}</b><span>freie Plätze</span></div><div class="stat"><b>${S.anm.filter((a) => a.quelle === 'admin').length}</b><span>manuell eingetragen</span></div></div>`
    + `<div class="actions" style="margin-bottom:12px"><button class="btn btn-small" data-act="csv">Excel-Export (CSV)</button><button class="btn btn-small btn-ghost" data-act="print" data-v="">Druckliste (alle Slots)</button>${istAdmin() ? '<button class="btn btn-small btn-ghost" data-act="ap" data-v="add">Familie manuell eintragen</button>' : ''}</div>`
    + '<div class="table-wrap"><table class="t"><tr><th>Termin</th><th>Belegung</th><th>Besonderes Interesse</th><th><span class="sr-only">Aktionen</span></th></tr>'
    + (slots.map((s) => `<tr><td><strong>${fmtDate(s.datum)}</strong><br>${esc(slotTime(s))}${s.bezeichnung ? ` · ${esc(s.bezeichnung)}` : ''}</td><td>${regsOf(s).length} / ${s.kapazitaet} Familien${bar(regsOf(s).length, s.kapazitaet)}</td><td class="small">${intSummary(regsOf(s))}</td>`
      + `<td class="actions"><button class="btn btn-small btn-ghost" data-act="regs" data-v="${esc(s.id)}">Liste</button><button class="btn btn-small btn-ghost" data-act="print" data-v="${esc(s.id)}">Drucken</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Noch keine Zeitslots.</td></tr>') + '</table></div>'
    + '<div class="grid2"><div class="card"><h2 style="margin-top:0">Schwerpunkte (alle Slots)</h2><p class="small">Je Familie ein Schwerpunkt – hilft bei der Planung, z. B. wie viele Kolleginnen und Kollegen aus welchem Bereich je Slot gebraucht werden.</p>'
    + Object.entries(ic).map(([k, x]) => `<div class="hbar"><span>${esc(k)}</span><div class="bar"><i style="width:${Math.round((x / max) * 100)}%"></i></div><b>${x}</b></div>`).join('') + '</div>'
    + `<div class="card"><h2 style="margin-top:0">Letzte Aktivitäten</h2><table class="t">${S.protokoll.slice(0, 8).map((p) => `<tr><td class="muted" style="white-space:nowrap">${short(p.zeit)}</td><td>${esc(protokollText(p))}</td></tr>`).join('') || '<tr><td class="muted">Noch nichts.</td></tr>'}</table></div></div>`;
  return h;
}

function ansichtRegs() {
  const slots = sortSlots(S.slots);
  const flt = S.slotFilter;
  let h = `<h1>Anmeldungen</h1><div class="evbar"><select data-change="slotFilter" aria-label="Zeitslot auswählen"><option value="">Alle Zeitslots</option>${slots.map((s) => `<option value="${esc(s.id)}"${flt === s.id ? ' selected' : ''}>${esc(slotLabel(s))}</option>`).join('')}</select>`
    + `<button class="btn btn-small btn-ghost" data-act="csv">CSV</button><button class="btn btn-small btn-ghost" data-act="print" data-v="${esc(flt)}">Drucken</button>${istAdmin() ? '<button class="btn btn-small" data-act="ap" data-v="add">+ Familie eintragen</button>' : ''}`
    + '<input type="search" data-change="suche" aria-label="Familie oder Code suchen" placeholder="Familie oder Code suchen" style="max-width:240px"></div>';
  slots.filter((s) => !flt || s.id === flt).forEach((s) => {
    const liste = regsOf(s);
    h += `<h2>${esc(slotLabel(s))} <span class="small">– ${liste.length}/${s.kapazitaet} Familien · ${intSummary(liste)}</span></h2><div class="table-wrap"><table class="t"><tr><th>Familienname</th><th>E-Mail</th><th>Besonderes Interesse</th><th>Code</th><th>Angemeldet</th><th><span class="sr-only">Aktionen</span></th></tr>`
      + (liste.map((a) => `<tr data-suche="${esc(`${a.familie} ${a.code} ${codeAnzeigen(a.code)}`.toLowerCase())}"><td><strong>${esc(a.familie)}</strong>${S.notizen[a.code] ? `<br><span class="small">${esc(S.notizen[a.code])}</span>` : ''}</td><td>${a.email ? esc(a.email) : '<span class="muted">–</span>'}</td><td>${esc(a.schwerpunkt || '–')}</td>`
        + `<td><code>${esc(codeAnzeigen(a.code))}</code>${a.quelle === 'admin' ? ' <span class="badge muted">manuell</span>' : ''}</td><td class="small">${short(a.erstellt)}${geaendertText(a) ? `<br>geändert ${short(a.geaendert)}` : ''}</td>`
        + `<td class="actions">${istAdmin() ? `<button class="btn btn-small btn-ghost" data-act="editreg" data-v="${esc(a.code)}">Bearbeiten</button><button class="btn btn-small btn-danger" data-act="quickremove" data-v="${esc(a.code)}">Entfernen</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Keine Anmeldungen.</td></tr>') + '</table></div>';
  });
  return h;
}

function ansichtReg() {
  const a = anmByCode(S.regCode);
  if (!a) { S.ap = 'regs'; return ansichtRegs(); }
  const slots = sortSlots(S.slots);
  return `<p><a href="#" data-act="ap" data-v="regs">← zurück zur Liste</a></p><h1>Familie ${esc(a.familie)}</h1><p>${esc(slotLabel(slotById(a.slotId)))} · angemeldet ${fmtDT(a.erstellt)}${geaendertText(a) ? ` · zuletzt geändert ${geaendertText(a)}` : ''} · Code <code>${esc(codeAnzeigen(a.code))}</code></p>`
    + `<div class="grid2"><form data-form="regsave" class="card"><h2 style="margin-top:0">Daten ändern</h2><label class="field"><span>Familienname</span><input name="familie" value="${esc(a.familie)}" required maxlength="60"></label>`
    + `<label class="field"><span>E-Mail</span><input type="email" name="email" value="${esc(a.email)}"></label><div class="field"><span>Besonderes Interesse</span>${chips(ev().schwerpunkte, a.schwerpunkt, false)}</div>`
    + `<label class="field"><span>Interne Notiz</span><input name="notiz" value="${esc(S.notizen[a.code] || '')}"></label><button class="btn">Speichern</button></form>`
    + `<div><form data-form="move" class="card"><h2 style="margin-top:0">In anderen Slot verschieben</h2><label class="field"><span>Neuer Termin</span><select name="slot">${slots.map((s) => `<option value="${esc(s.id)}"${s.id === a.slotId ? ' selected' : ''}>${esc(slotLabel(s))} – ${frei(s)} frei</option>`).join('')}</select></label>`
    + '<label class="check"><input type="checkbox" name="force" value="1"> <span>Auch wenn der Slot voll ist (überbuchen)</span></label><p class="small">Die Familie wird nicht automatisch informiert. Bei Bedarf bitte anrufen oder eine E-Mail schreiben.</p><button class="btn">Verschieben</button></form>'
    + '<form data-form="remove" class="card danger-zone"><h2 style="margin-top:0">Aus dem Slot entfernen</h2><label class="field"><span>Grund (nur fürs Protokoll, optional)</span><input name="grund"></label><button class="btn btn-danger">Entfernen</button></form></div></div>';
}

function ansichtAdd() {
  const slots = sortSlots(S.slots);
  return '<h1>Familie manuell eintragen</h1><p>Zum Beispiel für Familien, die telefonisch anfragen. Die E-Mail-Adresse ist optional. Nach dem Eintragen wird der Code angezeigt, den Sie der Familie nennen können.</p><form data-form="add" class="card" style="max-width:720px">'
    + `<label class="field"><span>Termin</span><select name="slot">${slots.map((s) => `<option value="${esc(s.id)}">${esc(slotLabel(s))} – ${frei(s)} frei</option>`).join('')}</select></label>`
    + '<label class="field"><span>Familienname *</span><input name="familie" required maxlength="60"></label>'
    + `<label class="field"><span>E-Mail (optional)</span><input type="email" name="email"><small>Je E-Mail-Adresse ist nur eine Anmeldung möglich.</small></label><div class="field"><span>Besonderes Interesse</span>${chips(ev().schwerpunkte, '', false)}</div>`
    + '<label class="field"><span>Interne Notiz</span><input name="notiz" placeholder="z. B. telefonisch angemeldet"></label><label class="check"><input type="checkbox" name="force" value="1"> <span>Auch eintragen, wenn der Slot voll ist (überbuchen)</span></label><button class="btn">Eintragen</button></form>';
}

function ansichtSlots() {
  const slots = sortSlots(S.slots);
  const vorschlag = slots[0]?.datum || ymd(new Date(Date.now() + 30 * 86400000));
  return `<h1>Zeitslots – ${esc(ev().titel)}</h1><p class="small">„Kapazität“ ist die maximale Zahl an <strong>Anmeldungen (Familien)</strong> pro Slot. Sie kann jederzeit erhöht oder verringert werden, aber nicht unter die Zahl der schon angemeldeten Familien. Ein Ende ist optional – ohne Ende wird nur die Startzeit angezeigt.</p>`
    + '<div class="table-wrap"><table class="t"><tr><th>Datum</th><th>Beginn</th><th>Ende (optional)</th><th>Bezeichnung</th><th>Kapazität</th><th>Belegt</th><th><span class="sr-only">Aktionen</span></th></tr>'
    + (slots.map((s) => { const l = esc(slotLabel(s)); return `<tr data-row="${esc(s.id)}"><td><input type="date" name="datum" value="${esc(s.datum)}" aria-label="Datum (${l})"></td><td><input type="time" name="beginn" value="${esc(s.beginn)}" style="width:110px" aria-label="Beginn (${l})"></td><td><input type="time" name="ende" value="${esc(s.ende)}" style="width:110px" aria-label="Ende (${l})"></td><td><input name="bezeichnung" value="${esc(s.bezeichnung)}" placeholder="z. B. Führung A" aria-label="Bezeichnung (${l})"></td><td><input type="number" min="${regsOf(s).length}" name="kapazitaet" value="${s.kapazitaet}" style="width:90px" aria-label="Kapazität (${l})"></td>`
      + `<td class="num">${regsOf(s).length}</td><td class="actions"><button class="btn btn-small" data-act="slotsave" data-v="${esc(s.id)}">Speichern</button><button class="btn btn-small btn-ghost" data-act="slotdel" data-v="${esc(s.id)}">Löschen</button></td></tr>`; }).join('') || '<tr><td colspan="7" class="muted">Noch keine Zeitslots.</td></tr>') + '</table></div>'
    + `<div class="grid2"><form data-form="addslot" class="card"><h2 style="margin-top:0">Slot hinzufügen</h2><label class="field"><span>Datum</span><input type="date" name="datum" value="${esc(vorschlag)}" required></label>`
    + '<div class="row"><label class="field"><span>Beginn</span><input type="time" name="beginn" value="08:00" required></label><label class="field"><span>Ende (optional)</span><input type="time" name="ende"></label></div>'
    + '<div class="row"><label class="field"><span>Kapazität</span><input type="number" name="kapazitaet" value="100" min="1"></label><label class="field"><span>Bezeichnung</span><input name="bezeichnung"></label></div><button class="btn">Hinzufügen</button></form>'
    + `${slots.length ? '' : `<form data-form="standardslots" class="card"><h2 style="margin-top:0">Schnellstart</h2><p>Legt die drei üblichen Terminschienen 08:00, 09:15 und 10:30 Uhr mit je 100 Plätzen an. Die Plätze können Sie danach jederzeit ändern.</p><label class="field"><span>Datum</span><input type="date" name="datum" value="${esc(vorschlag)}" required></label><button class="btn btn-ghost">Drei Slots anlegen</button></form>`}</div>`;
}

const letzterTermin = () => sortSlots(S.slots).at(-1)?.datum || '';
const vorDemTermin = () => !!letzterTermin() && letzterTermin() >= ymd(new Date());

function ansichtEvent() {
  const e = ev();
  return `<h1>Veranstaltung</h1><form data-form="event"><div class="card"><h2 style="margin-top:0">Allgemein</h2><label class="field"><span>Titel</span><input name="titel" value="${esc(e.titel)}" required></label>`
    + `<label class="field"><span>Text oben auf der Anmeldeseite</span><textarea name="einleitung">${esc(e.einleitung)}</textarea></label><label class="field"><span>Hinweise (nach der Anmeldung und im Kalendereintrag)</span><textarea name="hinweis">${esc(e.hinweis)}</textarea></label>`
    + `<label class="field"><span>Ort (für den Kalendereintrag)</span><input name="ort" value="${esc(e.ort)}"></label>`
    + `<label class="check"><input type="checkbox" name="aktiv" value="1"${e.aktiv ? ' checked' : ''}> <span>Auf der öffentlichen Seite anzeigen (aktiv)</span></label></div>`
    + `<div class="card"><h2 style="margin-top:0">Buchungszeitraum</h2><div class="row"><label class="field"><span>Buchbar ab</span><input type="datetime-local" name="buchbarAb" value="${dtInput(e.buchbarAb)}" required><small>Vorher sind die Termine sichtbar, aber nicht buchbar.</small></label>`
    + `<label class="field"><span>Buchungsschluss</span><input type="datetime-local" name="schluss" value="${dtInput(e.schluss)}" required><small>Danach keine Online-Anmeldung, -Änderung oder -Stornierung mehr.</small></label></div></div>`
    + '<div class="card"><h2 style="margin-top:0">Angaben der Familien</h2><p class="small">Familienname, E-Mail-Adresse (Pflicht, je Adresse eine Anmeldung) und ein Schwerpunkt.</p>'
    + `<label class="field"><span>Schwerpunkte für „Besonderes Interesse“</span><small>Ein Schwerpunkt pro Zeile. Familien wählen bei der Anmeldung genau einen davon.</small><textarea name="schwerpunkte" style="min-height:130px">${esc(e.schwerpunkte.join('\n'))}</textarea></label>`
    + `<label class="field"><span>Datenschutzhinweis (aufklappbar über der Einwilligung)</span><textarea name="speicherHinweis" style="min-height:160px">${esc(e.speicherHinweis)}</textarea><small>{tage} wird automatisch durch die Löschfrist (unten) ersetzt. Leer lassen, um den Kasten auszublenden.</small></label>`
    + `<label class="field"><span>Text der Einwilligung (Datenschutz)</span><textarea name="datenschutzText" style="min-height:70px">${esc(e.datenschutzText)}</textarea></label>`
    + `<label class="field"><span>Adresse der Datenschutzerklärung</span><input type="url" name="datenschutzUrl" value="${esc(e.datenschutzUrl)}"></label>`
    + `<label class="field"><span>Hinweis „Code vergessen“</span><input name="kontaktHinweis" value="${esc(e.kontaktHinweis)}"></label>`
    + `<label class="field"><span>Telefonnummer des Sekretariats</span><input type="tel" name="telefon" value="${esc(e.telefon)}" placeholder="z. B. 02133 1234-0"><small>Erscheint bei Fehlermeldungen und beim Hinweis „Code vergessen“. Leer lassen, wenn keine Nummer angezeigt werden soll.</small></label></div>`
    + `<div class="card"><h2 style="margin-top:0">Löschfrist</h2><label class="field field-small"><span>Daten löschen … Tage nach dem letzten Termin</span><input type="number" min="1" name="loeschTage" value="${e.loeschTage}"><small>Erledigt eine tägliche GitHub Action automatisch.</small></label></div>`
    + '<button class="btn btn-big">Speichern</button></form>'
    + `<div class="grid2" style="margin-top:18px"><form data-form="nextyear" class="card"><h2 style="margin-top:0">Nächstes Jahr vorbereiten</h2><p>Übernimmt Texte, Schwerpunkte, Einstellungen und alle Zeitslots – verschoben auf das neue Datum. Geht nur, wenn keine Anmeldungen mehr da sind (erst „Jahrgang abschließen“). Die Veranstaltung wird dabei inaktiv gesetzt.</p><label class="field"><span>Neues Datum des ersten Termins</span><input type="date" name="datum" required></label><button class="btn btn-ghost">Zeitslots verschieben</button></form>`
    + `<form data-form="purge" class="card danger-zone"><h2 style="margin-top:0">Jahrgang abschließen</h2><p>Löscht alle ${S.anm.length} Anmeldungen mit Namen, E-Mail-Adressen und Notizen sowie das Protokoll (Datenschutz). Passiert sonst automatisch ${e.loeschTage} Tage nach dem letzten Termin. Die Zeitslots bleiben als Vorlage erhalten.</p>`
    + `${vorDemTermin() ? `${box('warning', `<strong>Achtung:</strong> Der letzte Termin (${fmtDate(letzterTermin())}) ist noch nicht vorbei. Wenn Sie jetzt löschen, fehlen die Anmeldungen am Tag der offenen Tür.`)}<label class="check"><input type="checkbox" name="trotzdem" value="1" required> <span>Ich weiß, dass der Termin noch bevorsteht, und möchte trotzdem alles löschen.</span></label>` : ''}<label class="field"><span>Zur Bestätigung LÖSCHEN eintippen</span><input name="ok" autocomplete="off"></label><button class="btn btn-danger">Daten jetzt löschen</button></form></div>`;
}

// Längere mailto-Links schneiden manche Programme (z. B. Outlook) ab
const MAILTO_MAX = 50;

function ansichtMail() {
  const slots = sortSlots(S.slots);
  const e = ev();
  let liste = S.anm.filter((a) => a.email);
  if (S.ziel.startsWith('s:')) liste = liste.filter((a) => a.slotId === S.ziel.slice(2));
  else if (S.ziel.startsWith('i:')) liste = liste.filter((a) => a.schwerpunkt === S.ziel.slice(2));
  const adressen = [...new Set(liste.map((a) => a.email))];
  return '<h1>E-Mail-Adressen</h1><p>Das Tool verschickt selbst keine E-Mails. Für kurzfristige Informationen (anderer Treffpunkt, verschobener Beginn …) schreiben Sie aus dem Schulpostfach eine E-Mail und setzen die Adressen ins <strong>BCC</strong>, damit die Familien die Adressen der anderen nicht sehen.</p>'
    + `<div class="card" style="max-width:820px"><label class="field"><span>Empfänger</span><select data-change="ziel" name="ziel"><option value="alle">Alle Familien mit E-Mail-Adresse</option>${slots.map((s) => `<option value="s:${esc(s.id)}"${S.ziel === `s:${s.id}` ? ' selected' : ''}>Slot ${esc(slotLabel(s))}</option>`).join('')}${e.schwerpunkte.map((i) => `<option value="i:${esc(i)}"${S.ziel === `i:${i}` ? ' selected' : ''}>Alle mit Interesse „${esc(i)}“</option>`).join('')}</select></label>`
    + `<p><strong>${adressen.length}</strong> Adressen (von ${S.anm.length} Anmeldungen haben ${S.anm.filter((a) => a.email).length} eine E-Mail-Adresse angegeben).</p>`
    + `<textarea readonly id="adressen" aria-label="E-Mail-Adressen" style="min-height:120px">${esc(adressen.join('; '))}</textarea>`
    + `<p class="actions" style="margin-top:10px"><button class="btn" data-act="kopieren">Adressen kopieren</button>${adressen.length && adressen.length <= MAILTO_MAX ? `<a class="btn btn-ghost" href="mailto:?bcc=${encodeURIComponent(adressen.join(','))}&subject=${encodeURIComponent(`${e.titel}: Wichtige Information`)}">E-Mail-Programm öffnen</a>` : ''}</p>`
    + `${adressen.length > MAILTO_MAX ? `<p class="small">Bei mehr als ${MAILTO_MAX} Adressen öffnen viele E-Mail-Programme den Link nicht zuverlässig. Bitte „Adressen kopieren“ nutzen und die Adressen ins BCC-Feld einfügen.</p>` : ''}</div>`;
}

function ansichtLog() {
  return `<h1>Protokoll</h1><div class="table-wrap"><table class="t">${S.protokoll.map((p) => `<tr><td class="small" style="white-space:nowrap">${short(p.zeit)}</td><td>${esc(protokollText(p))}</td></tr>`).join('') || '<tr><td class="muted">Noch keine Einträge.</td></tr>'}</table></div>`;
}

function ansichtSettings() {
  return `<h1>Einstellungen</h1><form data-form="settings" class="card"><h2 style="margin-top:0">Aussehen</h2><div class="row"><label class="field field-small"><span>Hauptfarbe</span><input type="color" name="farbe" value="${esc(ev().farbe)}"></label></div><button class="btn">Speichern</button></form>`
    + `<div class="grid2"><div class="card"><h2 style="margin-top:0">Benutzer</h2><table class="t">${S.rollen.map((r) => `<tr><td>${esc(r.email || r.uid)}${r.name ? `<br><span class="small">${esc(r.name)}</span>` : ''}</td><td>${r.rolle === 'admin' ? 'Admin (alle Rechte)' : 'Lesezugriff (Listen, Export, Druck)'}</td><td class="actions">${r.uid !== S.user.uid ? `<button class="btn btn-small btn-ghost" data-act="rolle" data-v="${esc(r.uid)}">${r.rolle === 'admin' ? 'zu Lesezugriff' : 'zu Admin'}</button><button class="btn btn-small btn-danger" data-act="rolleweg" data-v="${esc(r.uid)}">Zugang entziehen</button>` : '<span class="small">das sind Sie</span>'}</td></tr>`).join('')}</table>`
    + '<p class="small">Passwörter verwaltet Firebase. Nach mehreren Fehlversuchen sperrt Firebase die Anmeldung vorübergehend.</p></div>'
    + '<form data-form="newuser" class="card"><h2 style="margin-top:0">Benutzer anlegen</h2><label class="field"><span>Name</span><input name="name" placeholder="z. B. Sekretariat"></label><label class="field"><span>E-Mail-Adresse</span><input type="email" name="email" required></label><label class="field"><span>Vorläufiges Passwort (mind. 8 Zeichen)</span><input name="pw" minlength="8" required autocomplete="new-password"></label>'
    + '<label class="field"><span>Rolle</span><select name="rolle"><option value="viewer">Lesezugriff (Listen, Export, Druck)</option><option value="admin">Admin (alle Rechte)</option></select></label><button class="btn">Anlegen</button><p class="small">Die Person kann das Passwort danach über „Passwort vergessen?“ selbst ändern.</p></form></div>'
    + '<div class="card"><h2 style="margin-top:0">Platzzähler prüfen</h2><p class="small">Vergleicht die Zahl „belegt“ jedes Slots mit den tatsächlichen Anmeldungen und korrigiert Abweichungen.</p><button class="btn btn-ghost" data-act="zaehler">Jetzt prüfen</button></div>';
}

// ---------------------------------------------------------- Ereignisse
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const v = el.dataset.v;
  const act = el.dataset.act;
  if (el.tagName === 'A' && el.getAttribute('href')?.startsWith('mailto:')) return;
  e.preventDefault();
  S.flash = [];
  S.fehler = [];
  try {
    switch (act) {
      case 'ap': S.ap = v; if (v === 'regs') S.slotFilter = ''; break;
      case 'regs': S.ap = 'regs'; S.slotFilter = v; break;
      case 'editreg': S.ap = 'reg'; S.regCode = v; break;
      case 'logout': await signOut(auth); return;
      case 'pwreset': {
        const email = $('input[name=email]')?.value.trim();
        if (!email) { S.fehler = ['Bitte zuerst die E-Mail-Adresse eintragen.']; break; }
        await sendPasswordResetEmail(auth, email).catch(() => {});
        flash('info', 'Falls es zu dieser Adresse ein Konto gibt, wurde eine E-Mail zum Zurücksetzen des Passworts verschickt.');
        break;
      }
      case 'csv': csvExport(); return;
      case 'print': drucken(v); return;
      case 'quickremove': {
        const a = anmByCode(v);
        if (!window.confirm(`Anmeldung von Familie ${a.familie} entfernen? Die Familie wird nicht automatisch informiert.`)) return;
        await entfernen(v);
        flash('success', `Anmeldung von Familie ${a.familie} entfernt.`);
        break;
      }
      case 'slotsave': {
        const row = el.closest('tr');
        const g = (n) => row.querySelector(`[name=${n}]`).value;
        const s = slotById(v);
        const kap = parseInt(g('kapazitaet'), 10);
        if (!(kap >= 0)) throw new Error('Bitte eine Zahl als Kapazität eintragen.');
        // in einer Transaktion, damit eine gleichzeitige Buchung mitgezählt wird
        await runTransaction(db, async (tx) => {
          const ref = doc(db, 'slots', v);
          const x = await tx.get(ref);
          if (!x.exists()) throw new Error('Den Zeitslot gibt es nicht mehr.');
          if (kap < x.data().belegt) throw new Error(`In diesem Slot sind bereits ${x.data().belegt} Familien angemeldet. Die Kapazität kann nicht kleiner sein. Bitte zuerst Familien verschieben.`);
          tx.update(ref, { datum: g('datum'), beginn: g('beginn'), ende: g('ende'), bezeichnung: g('bezeichnung').trim(), kapazitaet: kap });
        });
        flash('success', `Zeitslot ${slotLabel(s)} gespeichert (${kap} Plätze).`);
        break;
      }
      case 'slotdel': {
        const n = S.anm.filter((a) => a.slotId === v).length;
        if (n) { flash('error', `Dieser Zeitslot hat noch ${n} Anmeldung(en). Bitte zuerst verschieben oder entfernen.`); break; }
        if (!window.confirm('Zeitslot wirklich löschen?')) return;
        await deleteDoc(doc(db, 'slots', v));
        flash('success', 'Zeitslot gelöscht.');
        break;
      }
      case 'kopieren': {
        const t = $('#adressen');
        try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand('copy'); }
        flash('success', 'Adressen kopiert. In Outlook bitte ins Feld „BCC“ einfügen.');
        break;
      }
      case 'zaehler': {
        const { korrigiert, uebersprungen } = await zaehlerPruefen();
        flash(uebersprungen ? 'warning' : 'success', `${korrigiert ? `${korrigiert} Zähler korrigiert.` : 'Alle geprüften Zähler stimmen.'}${uebersprungen ? ` ${uebersprungen} Slot(s) übersprungen, weil gerade gebucht wurde. Bitte gleich noch einmal prüfen.` : ''}`);
        break;
      }
      case 'rolle': {
        const r = S.rollen.find((x) => x.uid === v);
        const neu = r.rolle === 'admin' ? 'viewer' : 'admin';
        await updateDoc(doc(db, 'rollen', v), { rolle: neu });
        await log(`Rolle geändert: ${r.email} → ${neu}`);
        break;
      }
      case 'rolleweg': {
        const r = S.rollen.find((x) => x.uid === v);
        if (!window.confirm(`${r.email} den Zugang entziehen?`)) return;
        await deleteDoc(doc(db, 'rollen', v));
        await log(`Zugang entzogen: ${r.email}`);
        flash('success', 'Zugang entzogen. Das Konto selbst können Sie in der Firebase-Konsole unter Authentication löschen.');
        break;
      }
      default: return;
    }
  } catch (err) {
    S.fehler = [err.message || 'Fehler beim Speichern.'];
  }
  S.fokus = true;
  render();
  window.scrollTo(0, 0);
});

document.addEventListener('change', (e) => {
  const k = e.target.dataset.change;
  if (k === 'slotFilter') { S.slotFilter = e.target.value; render(); }
  if (k === 'ziel') { S.ziel = e.target.value; render(); }
});
document.addEventListener('input', (e) => {
  if (e.target.dataset.change !== 'suche') return;
  const q = codeBereinigen(e.target.value).toLowerCase() || e.target.value.trim().toLowerCase();
  const roh = e.target.value.trim().toLowerCase();
  document.querySelectorAll('tr[data-suche]').forEach((tr) => { tr.hidden = !!roh && !tr.dataset.suche.includes(roh) && !tr.dataset.suche.includes(q); });
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]');
  if (!f) return;
  e.preventDefault();
  const fd = new FormData(f);
  const d = Object.fromEntries(fd);
  S.flash = [];
  S.fehler = [];
  try {
    switch (f.dataset.form) {
      case 'login':
        try {
          await signInWithEmailAndPassword(auth, d.email.trim(), d.pw);
        } catch (err) {
          S.fehler = [err.code === 'auth/too-many-requests' ? 'Zu viele Fehlversuche. Bitte warten Sie einige Minuten.' : 'E-Mail-Adresse oder Passwort falsch.'];
        }
        break;
      case 'regsave': {
        const code = S.regCode;
        const email = emailNormal(d.email);
        await runTransaction(db, async (tx) => {
          const aRef = doc(db, 'anmeldungen', code);
          const a = await tx.get(aRef);
          if (!a.exists()) throw new Error('Die Anmeldung gibt es nicht mehr.');
          const alt = a.data().email || '';
          let altLoeschen = () => {};
          if (email !== alt) {
            if (email) await emailFrei(tx, email, code);
            altLoeschen = await emailFreigeben(tx, alt, code);
          }
          tx.update(aRef, { familie: d.familie.trim(), email, schwerpunkt: d.int || '', geaendert: serverTimestamp() });
          if (email !== alt) {
            altLoeschen();
            if (email) tx.set(doc(db, 'emails', email), { code });
          }
          if (d.notiz?.trim()) tx.set(doc(db, 'notizen', code), { text: d.notiz.trim() });
          else tx.delete(doc(db, 'notizen', code));
        });
        flash('success', 'Änderungen gespeichert.');
        break;
      }
      case 'move':
        await verschieben(S.regCode, d.slot, d.force === '1');
        flash('success', 'Anmeldung verschoben. Bitte informieren Sie die Familie bei Bedarf selbst.');
        break;
      case 'remove': {
        const a = anmByCode(S.regCode);
        await entfernen(S.regCode, (d.grund || '').trim());
        flash('success', `Anmeldung von Familie ${a.familie} entfernt.`);
        S.ap = 'regs';
        break;
      }
      case 'add': {
        const code = await familieEintragen({ slotId: d.slot, familie: d.familie.trim(), email: emailNormal(d.email), schwerpunkt: d.int || '', notiz: (d.notiz || '').trim(), ueberbuchen: d.force === '1' });
        flash('success', `Anmeldung eingetragen. Code für die Familie: ${codeAnzeigen(code)}`);
        S.ap = 'regs';
        S.slotFilter = d.slot;
        break;
      }
      case 'addslot':
        await addDoc(collection(db, 'slots'), { datum: d.datum, beginn: d.beginn, ende: d.ende || '', bezeichnung: (d.bezeichnung || '').trim(), kapazitaet: Math.max(1, parseInt(d.kapazitaet, 10) || 1), belegt: 0, letzte: '' });
        flash('success', 'Zeitslot angelegt.');
        break;
      case 'standardslots': {
        const b = writeBatch(db);
        ['08:00', '09:15', '10:30'].forEach((t) => b.set(doc(collection(db, 'slots')), { datum: d.datum, beginn: t, ende: '', bezeichnung: '', kapazitaet: 100, belegt: 0, letzte: '' }));
        await b.commit();
        flash('success', 'Drei Zeitslots angelegt.');
        break;
      }
      case 'event': {
        const liste = d.schwerpunkte.split('\n').map((x) => x.trim()).filter(Boolean);
        if (!liste.length) throw new Error('Bitte mindestens einen Schwerpunkt eintragen.');
        const ab = new Date(d.buchbarAb).getTime();
        const bis = new Date(d.schluss).getTime();
        if (!(bis > ab)) throw new Error('Der Buchungsschluss muss nach „buchbar ab“ liegen.');
        await setDoc(doc(db, 'oeffentlich', 'veranstaltung'), {
          titel: d.titel.trim(), einleitung: d.einleitung, hinweis: d.hinweis, ort: d.ort.trim(), aktiv: d.aktiv === '1',
          buchbarAb: Timestamp.fromMillis(ab), schluss: Timestamp.fromMillis(bis), telefon: (d.telefon || '').trim(),
          schwerpunkte: liste, speicherHinweis: (d.speicherHinweis || '').trim(), datenschutzText: d.datenschutzText.trim(), datenschutzUrl: d.datenschutzUrl.trim(), kontaktHinweis: d.kontaktHinweis.trim(),
          loeschTage: Math.max(1, parseInt(d.loeschTage, 10) || 28),
        }, { merge: true });
        await log('Veranstaltung gespeichert');
        flash('success', 'Veranstaltung gespeichert. Schauen Sie sich die Änderungen in der Elternansicht an.');
        break;
      }
      case 'nextyear':
        if (S.anm.length) throw new Error('Es gibt noch Anmeldungen. Bitte zuerst „Jahrgang abschließen“.');
        if (!S.slots.length) throw new Error('Es gibt keine Zeitslots.');
        await naechstesJahr(d.datum);
        flash('success', 'Zeitslots verschoben. Bitte Titel, Buchungszeitraum und Texte prüfen und die Veranstaltung dann wieder auf „aktiv“ setzen.');
        break;
      case 'purge': {
        if (d.ok !== 'LÖSCHEN') throw new Error('Bitte zur Bestätigung LÖSCHEN eintippen.');
        if (vorDemTermin() && d.trotzdem !== '1') throw new Error('Der letzte Termin ist noch nicht vorbei. Bitte das Häkchen zur Bestätigung setzen.');
        if (vorDemTermin() && !window.confirm('Der Tag der offenen Tür ist noch nicht vorbei. Wirklich ALLE Anmeldungen löschen?')) return;
        const n = await jahrgangAbschliessen();
        flash('success', `Jahrgang abgeschlossen: ${n} Anmeldungen gelöscht. Die Zeitslots bleiben als Vorlage erhalten.`);
        break;
      }
      case 'settings':
        await setDoc(doc(db, 'oeffentlich', 'veranstaltung'), { farbe: d.farbe }, { merge: true });
        flash('success', 'Einstellungen gespeichert.');
        break;
      case 'newuser':
        await benutzerAnlegen(d.email.trim(), d.pw, d.rolle, d.name.trim());
        flash('success', `Benutzer ${d.email.trim()} angelegt.`);
        break;
      default: return;
    }
  } catch (err) {
    S.fehler = [err.code === 'auth/email-already-in-use' ? 'Zu dieser E-Mail-Adresse gibt es bereits ein Konto.' : (err.message || 'Fehler beim Speichern.')];
  }
  S.fokus = true;
  render();
  window.scrollTo(0, 0);
});

