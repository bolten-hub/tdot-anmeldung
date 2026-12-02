// Admin-Bereich: Login mit E-Mail/Passwort, Rollen admin (alles) und viewer (Listen, Export, Druck).
// Layout und Texte folgen der Demo (referenz/Demo-Anmeldetool-TdoT.html).
import './styles.css';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword, getAuth, onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut,
} from 'firebase/auth';
import {
  Timestamp, addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query,
  runTransaction, serverTimestamp, setDoc, updateDoc, writeBatch,
} from 'firebase/firestore';
import { buchungsStatus, codeAnzeigen, codeBereinigen, erzeugeCode } from './buchung.js';
import {
  $, STANDARD, box, chips, dtInput, esc, farbeSetzen, firebase, fmtDT, fmtDate,
  frei, herunterladen, ms, short, slotLabel, slotTime, sortSlots, ymd,
} from './gemeinsam.js';
import { firebaseConfig } from './firebase-config.js';

const { db, auth } = firebase();

const S = {
  user: null, rolle: null, geprueft: false,
  v: null, slots: [], anm: [], notizen: {}, protokoll: [], rollen: [],
  ap: 'home', regCode: null, slotFilter: '', flash: [], fehler: [], ziel: 'alle',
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
  if (S.rolle === 'admin') abos.push(onSnapshot(collection(db, 'rollen'), (s) => { S.rollen = s.docs.map((d) => ({ uid: d.id, ...d.data() })); render(); }, fehler));
}

// ---------------------------------------------------------- Schreibaktionen (nur admin)
async function familieEintragen({ slotId, familie, email, schwerpunkt, notiz, ueberbuchen }) {
  const code = erzeugeCode();
  await runTransaction(db, async (tx) => {
    const slotRef = doc(db, 'slots', slotId);
    const s = await tx.get(slotRef);
    if (!s.exists()) throw new Error('Bitte wählen Sie einen Termin.');
    if (s.data().belegt >= s.data().kapazitaet && !ueberbuchen) throw new Error('Dieser Termin ist leider ausgebucht. Zum Überbuchen das Häkchen setzen.');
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
    tx.delete(aRef);
    tx.delete(doc(db, 'notizen', code));
    if (s.exists()) tx.update(sRef, { belegt: Math.max(0, s.data().belegt - 1), letzte: code });
  });
  await log(`Entfernt durch Admin: Familie ${a?.familie} – ${slotLabel(slotById(a?.slotId))}${grund ? ` (${grund})` : ''}`);
}

async function zaehlerPruefen() {
  const anz = {};
  S.anm.forEach((a) => { anz[a.slotId] = (anz[a.slotId] || 0) + 1; });
  const b = writeBatch(db);
  let n = 0;
  S.slots.forEach((s) => { const soll = anz[s.id] || 0; if (s.belegt !== soll) { b.update(doc(db, 'slots', s.id), { belegt: soll }); n += 1; } });
  if (n) { await b.commit(); await log(`Platzzähler korrigiert (${n} Slots)`); }
  return n;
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
function csvExport() {
  const rows = [['Datum', 'Beginn', 'Familienname', 'E-Mail', 'Schwerpunkt', 'Code', 'Quelle', 'Angemeldet', 'Notiz']];
  sortSlots(S.slots).forEach((s) => regsOf(s).forEach((a) => rows.push([
    fmtDate(s.datum, false), s.beginn, a.familie, a.email, a.schwerpunkt, codeAnzeigen(a.code), a.quelle === 'admin' ? 'manuell' : 'online', fmtDT(a.erstellt), S.notizen[a.code] || '',
  ])));
  const csv = `﻿${rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')}`;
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
    app.innerHTML = `<div class="wrap"><div class="card" style="max-width:520px;margin:30px auto">${box('warning', `Das Konto <strong>${esc(S.user.email)}</strong> ist nicht freigeschaltet. Bitte wenden Sie sich an die Administration.`)}<p class="small">Ihre Kennung (UID): <code>${esc(S.user.uid)}</code></p><button class="btn" data-act="logout">Abmelden</button></div></div>`;
    return;
  }
  const nav = istAdmin()
    ? { home: 'Übersicht', regs: 'Anmeldungen', slots: 'Zeitslots', event: 'Veranstaltung', mail: 'E-Mail-Adressen', log: 'Protokoll', settings: 'Einstellungen' }
    : { home: 'Übersicht', regs: 'Anmeldungen', log: 'Protokoll' };
  if (!nav[S.ap] && !(istAdmin() && ['reg', 'add'].includes(S.ap))) S.ap = 'home';
  let h = `<nav class="topbar"><div class="inner"><span class="brand">Anmeldung · ${istAdmin() ? 'Admin' : 'Ansicht'}</span>${Object.entries(nav).map(([k, l]) => `<a href="#" data-act="ap" data-v="${k}"${S.ap === k ? ' class="active"' : ''}>${l}</a>`).join('')}`
    + `<span class="right">${esc(S.user.email)} · <a href="#" data-act="logout">Abmelden</a></span></div></nav><div class="wrap">`
    + S.flash.map(([t, m]) => box(t, esc(m))).join('') + S.fehler.map((m) => box('error', esc(m))).join('');
  // Meldungen bleiben stehen, bis die nächste Aktion beginnt (Live-Aktualisierungen löschen sie nicht)
  const ansicht = { home: ansichtHome, regs: ansichtRegs, reg: ansichtReg, add: ansichtAdd, slots: ansichtSlots, event: ansichtEvent, mail: ansichtMail, log: ansichtLog, settings: ansichtSettings }[S.ap];
  h += ansicht();
  app.innerHTML = `${h}</div>`;
}

function ansichtLogin() {
  return `<div class="wrap"><div class="card" style="max-width:420px;margin:30px auto;background:#fff"><h1>Admin-Anmeldung</h1>${S.fehler.map((e) => box('error', esc(e))).join('')}${S.flash.map(([t, m]) => box(t, esc(m))).join('')}`
    + '<form data-form="login"><label class="field"><span>E-Mail-Adresse</span><input type="email" name="email" required autocomplete="username"></label><label class="field"><span>Passwort</span><input type="password" name="pw" required autocomplete="current-password"></label><button class="btn">Anmelden</button></form>'
    + '<p class="small" style="margin-top:14px"><a href="#" data-act="pwreset">Passwort vergessen?</a></p></div></div>';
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
    + '<div class="table-wrap"><table class="t"><tr><th>Termin</th><th>Belegung</th><th>Besonderes Interesse</th><th></th></tr>'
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
  let h = `<h1>Anmeldungen</h1><div class="evbar"><select data-change="slotFilter"><option value="">Alle Zeitslots</option>${slots.map((s) => `<option value="${esc(s.id)}"${flt === s.id ? ' selected' : ''}>${esc(slotLabel(s))}</option>`).join('')}</select>`
    + `<button class="btn btn-small btn-ghost" data-act="csv">CSV</button><button class="btn btn-small btn-ghost" data-act="print" data-v="${esc(flt)}">Drucken</button>${istAdmin() ? '<button class="btn btn-small" data-act="ap" data-v="add">+ Familie eintragen</button>' : ''}`
    + '<input type="search" data-change="suche" placeholder="Familie oder Code suchen" style="max-width:240px"></div>';
  slots.filter((s) => !flt || s.id === flt).forEach((s) => {
    const liste = regsOf(s);
    h += `<h2>${esc(slotLabel(s))} <span class="small">– ${liste.length}/${s.kapazitaet} Familien · ${intSummary(liste)}</span></h2><div class="table-wrap"><table class="t"><tr><th>Familienname</th><th>E-Mail</th><th>Besonderes Interesse</th><th>Code</th><th>Angemeldet</th><th></th></tr>`
      + (liste.map((a) => `<tr data-suche="${esc(`${a.familie} ${a.code} ${codeAnzeigen(a.code)}`.toLowerCase())}"><td><strong>${esc(a.familie)}</strong>${S.notizen[a.code] ? `<br><span class="small">${esc(S.notizen[a.code])}</span>` : ''}</td><td>${a.email ? esc(a.email) : '<span class="muted">–</span>'}</td><td>${esc(a.schwerpunkt || '–')}</td>`
        + `<td><code>${esc(codeAnzeigen(a.code))}</code>${a.quelle === 'admin' ? ' <span class="badge muted">manuell</span>' : ''}</td><td class="small">${short(a.erstellt)}</td>`
        + `<td class="actions">${istAdmin() ? `<button class="btn btn-small btn-ghost" data-act="editreg" data-v="${esc(a.code)}">Bearbeiten</button><button class="btn btn-small btn-danger" data-act="quickremove" data-v="${esc(a.code)}">Entfernen</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Keine Anmeldungen.</td></tr>') + '</table></div>';
  });
  return h;
}

function ansichtReg() {
  const a = anmByCode(S.regCode);
  if (!a) { S.ap = 'regs'; return ansichtRegs(); }
  const slots = sortSlots(S.slots);
  return `<p><a href="#" data-act="ap" data-v="regs">← zurück zur Liste</a></p><h1>Familie ${esc(a.familie)}</h1><p>${esc(slotLabel(slotById(a.slotId)))} · angemeldet ${fmtDT(a.erstellt)} · Code <code>${esc(codeAnzeigen(a.code))}</code></p>`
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
    + `<label class="field"><span>E-Mail (optional)</span><input type="email" name="email"></label><div class="field"><span>Besonderes Interesse</span>${chips(ev().schwerpunkte, '', false)}</div>`
    + '<label class="field"><span>Interne Notiz</span><input name="notiz" placeholder="z. B. telefonisch angemeldet"></label><label class="check"><input type="checkbox" name="force" value="1"> <span>Auch eintragen, wenn der Slot voll ist (überbuchen)</span></label><button class="btn">Eintragen</button></form>';
}

function ansichtSlots() {
  const slots = sortSlots(S.slots);
  const vorschlag = slots[0]?.datum || ymd(new Date(Date.now() + 30 * 86400000));
  return `<h1>Zeitslots – ${esc(ev().titel)}</h1><p class="small">„Kapazität“ ist die maximale Zahl an <strong>Anmeldungen (Familien)</strong> pro Slot. Sie kann jederzeit erhöht oder verringert werden. Ein Ende ist optional – ohne Ende wird nur die Startzeit angezeigt.</p>`
    + '<div class="table-wrap"><table class="t"><tr><th>Datum</th><th>Beginn</th><th>Ende (optional)</th><th>Bezeichnung</th><th>Kapazität</th><th>Belegt</th><th></th></tr>'
    + (slots.map((s) => `<tr data-row="${esc(s.id)}"><td><input type="date" name="datum" value="${esc(s.datum)}"></td><td><input type="time" name="beginn" value="${esc(s.beginn)}" style="width:110px"></td><td><input type="time" name="ende" value="${esc(s.ende)}" style="width:110px"></td><td><input name="bezeichnung" value="${esc(s.bezeichnung)}" placeholder="z. B. Führung A"></td><td><input type="number" min="0" name="kapazitaet" value="${s.kapazitaet}" style="width:90px"></td>`
      + `<td class="num">${regsOf(s).length}</td><td class="actions"><button class="btn btn-small" data-act="slotsave" data-v="${esc(s.id)}">Speichern</button><button class="btn btn-small btn-ghost" data-act="slotdel" data-v="${esc(s.id)}">Löschen</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Noch keine Zeitslots.</td></tr>') + '</table></div>'
    + `<div class="grid2"><form data-form="addslot" class="card"><h2 style="margin-top:0">Slot hinzufügen</h2><label class="field"><span>Datum</span><input type="date" name="datum" value="${esc(vorschlag)}" required></label>`
    + '<div class="row"><label class="field"><span>Beginn</span><input type="time" name="beginn" value="08:00" required></label><label class="field"><span>Ende (optional)</span><input type="time" name="ende"></label></div>'
    + '<div class="row"><label class="field"><span>Kapazität</span><input type="number" name="kapazitaet" value="15" min="1"></label><label class="field"><span>Bezeichnung</span><input name="bezeichnung"></label></div><button class="btn">Hinzufügen</button></form>'
    + `${slots.length ? '' : `<form data-form="standardslots" class="card"><h2 style="margin-top:0">Schnellstart</h2><p>Legt die drei üblichen Terminschienen 08:00, 09:15 und 10:30 Uhr mit je 15 Plätzen an.</p><label class="field"><span>Datum</span><input type="date" name="datum" value="${esc(vorschlag)}" required></label><button class="btn btn-ghost">Drei Slots anlegen</button></form>`}</div>`;
}

function ansichtEvent() {
  const e = ev();
  return `<h1>Veranstaltung</h1><form data-form="event"><div class="card"><h2 style="margin-top:0">Allgemein</h2><label class="field"><span>Titel</span><input name="titel" value="${esc(e.titel)}" required></label>`
    + `<label class="field"><span>Text oben auf der Anmeldeseite</span><textarea name="einleitung">${esc(e.einleitung)}</textarea></label><label class="field"><span>Hinweise (nach der Anmeldung und im Kalendereintrag)</span><textarea name="hinweis">${esc(e.hinweis)}</textarea></label>`
    + `<label class="field"><span>Ort (für den Kalendereintrag)</span><input name="ort" value="${esc(e.ort)}"></label>`
    + `<label class="check"><input type="checkbox" name="aktiv" value="1"${e.aktiv ? ' checked' : ''}> <span>Auf der öffentlichen Seite anzeigen (aktiv)</span></label></div>`
    + `<div class="card"><h2 style="margin-top:0">Buchungszeitraum</h2><div class="row"><label class="field"><span>Buchbar ab</span><input type="datetime-local" name="buchbarAb" value="${dtInput(e.buchbarAb)}" required><small>Vorher sind die Termine sichtbar, aber nicht buchbar.</small></label>`
    + `<label class="field"><span>Buchungsschluss</span><input type="datetime-local" name="schluss" value="${dtInput(e.schluss)}" required><small>Danach keine Online-Anmeldung, -Änderung oder -Stornierung mehr.</small></label></div></div>`
    + `<div class="card"><h2 style="margin-top:0">Angaben der Familien</h2><label class="check"><input type="checkbox" name="emailAbfragen" value="1"${e.emailAbfragen ? ' checked' : ''}> <span>Freiwilliges Feld „E-Mail-Adresse“ anzeigen (für Rückfragen der Schule)</span></label>`
    + `<div class="field"><span>Schwerpunkte für „Besonderes Interesse“</span><small>Ein Schwerpunkt pro Zeile. Familien wählen bei der Anmeldung genau einen davon.</small><textarea name="schwerpunkte" style="min-height:130px">${esc(e.schwerpunkte.join('\n'))}</textarea></div>`
    + `<label class="field"><span>Text der Einwilligung (Datenschutz)</span><textarea name="datenschutzText" style="min-height:70px">${esc(e.datenschutzText)}</textarea></label>`
    + `<label class="field"><span>Adresse der Datenschutzerklärung</span><input type="url" name="datenschutzUrl" value="${esc(e.datenschutzUrl)}"></label>`
    + `<label class="field"><span>Hinweis „Code vergessen“</span><input name="kontaktHinweis" value="${esc(e.kontaktHinweis)}"></label></div>`
    + `<div class="card"><h2 style="margin-top:0">Löschfrist</h2><label class="field field-small"><span>Daten löschen … Tage nach dem letzten Termin</span><input type="number" min="1" name="loeschTage" value="${e.loeschTage}"><small>Erledigt eine tägliche GitHub Action automatisch.</small></label></div>`
    + '<button class="btn btn-big">Speichern</button></form>'
    + `<div class="grid2" style="margin-top:18px"><form data-form="nextyear" class="card"><h2 style="margin-top:0">Nächstes Jahr vorbereiten</h2><p>Übernimmt Texte, Schwerpunkte, Einstellungen und alle Zeitslots – verschoben auf das neue Datum. Geht nur, wenn keine Anmeldungen mehr da sind (erst „Jahrgang abschließen“). Die Veranstaltung wird dabei inaktiv gesetzt.</p><label class="field"><span>Neues Datum des ersten Termins</span><input type="date" name="datum" required></label><button class="btn btn-ghost">Zeitslots verschieben</button></form>`
    + `<form data-form="purge" class="card danger-zone"><h2 style="margin-top:0">Jahrgang abschließen</h2><p>Löscht alle ${S.anm.length} Anmeldungen mit Namen, E-Mail-Adressen und Notizen sowie das Protokoll (Datenschutz). Passiert sonst automatisch ${e.loeschTage} Tage nach dem letzten Termin. Die Zeitslots bleiben als Vorlage erhalten.</p><label class="field"><span>Zur Bestätigung LÖSCHEN eintippen</span><input name="ok" autocomplete="off"></label><button class="btn btn-danger">Daten jetzt löschen</button></form></div>`;
}

function ansichtMail() {
  const slots = sortSlots(S.slots);
  const e = ev();
  let liste = S.anm.filter((a) => a.email);
  if (S.ziel.startsWith('s:')) liste = liste.filter((a) => a.slotId === S.ziel.slice(2));
  else if (S.ziel.startsWith('i:')) liste = liste.filter((a) => a.schwerpunkt === S.ziel.slice(2));
  const adressen = [...new Set(liste.map((a) => a.email))];
  return '<h1>E-Mail-Adressen</h1><p>Das Tool verschickt selbst keine E-Mails. Für kurzfristige Informationen (anderer Treffpunkt, verschobener Beginn …) schreiben Sie aus dem Schulpostfach eine E-Mail und setzen die Adressen ins <strong>BCC</strong>, damit die Familien die Adressen der anderen nicht sehen.</p>'
    + `<div class="card" style="max-width:820px"><label class="field"><span>Empfänger</span><select data-change="ziel"><option value="alle">Alle Familien mit E-Mail-Adresse</option>${slots.map((s) => `<option value="s:${esc(s.id)}"${S.ziel === `s:${s.id}` ? ' selected' : ''}>Slot ${esc(slotLabel(s))}</option>`).join('')}${e.schwerpunkte.map((i) => `<option value="i:${esc(i)}"${S.ziel === `i:${i}` ? ' selected' : ''}>Alle mit Interesse „${esc(i)}“</option>`).join('')}</select></label>`
    + `<p><strong>${adressen.length}</strong> Adressen (von ${S.anm.length} Anmeldungen haben ${S.anm.filter((a) => a.email).length} eine E-Mail-Adresse angegeben).</p>`
    + `<textarea readonly id="adressen" style="min-height:120px">${esc(adressen.join('; '))}</textarea>`
    + `<p class="actions" style="margin-top:10px"><button class="btn" data-act="kopieren">Adressen kopieren</button><a class="btn btn-ghost" href="mailto:?bcc=${encodeURIComponent(adressen.join(','))}&subject=${encodeURIComponent(`${e.titel}: Wichtige Information`)}">E-Mail-Programm öffnen</a></p></div>`;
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
        const kap = Math.max(0, parseInt(g('kapazitaet'), 10) || 0);
        await updateDoc(doc(db, 'slots', v), { datum: g('datum'), beginn: g('beginn'), ende: g('ende'), bezeichnung: g('bezeichnung').trim(), kapazitaet: kap });
        const n = regsOf(s).length;
        flash(n > kap ? 'warning' : 'success', `Zeitslot gespeichert.${n > kap ? ` Hinweis: Es sind bereits ${n} Familien angemeldet – diese Anmeldungen bleiben bestehen, neue werden nicht angenommen.` : ''}`);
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
      case 'zaehler': { const n = await zaehlerPruefen(); flash('success', n ? `${n} Zähler korrigiert.` : 'Alle Zähler stimmen.'); break; }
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
        const a = anmByCode(S.regCode);
        const b = writeBatch(db);
        b.update(doc(db, 'anmeldungen', a.code), { familie: d.familie.trim(), email: (d.email || '').trim().toLowerCase(), schwerpunkt: d.int || '', geaendert: serverTimestamp() });
        if (d.notiz?.trim()) b.set(doc(db, 'notizen', a.code), { text: d.notiz.trim() });
        else b.delete(doc(db, 'notizen', a.code));
        await b.commit();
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
        const code = await familieEintragen({ slotId: d.slot, familie: d.familie.trim(), email: (d.email || '').trim().toLowerCase(), schwerpunkt: d.int || '', notiz: (d.notiz || '').trim(), ueberbuchen: d.force === '1' });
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
        ['08:00', '09:15', '10:30'].forEach((t) => b.set(doc(collection(db, 'slots')), { datum: d.datum, beginn: t, ende: '', bezeichnung: '', kapazitaet: 15, belegt: 0, letzte: '' }));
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
          buchbarAb: Timestamp.fromMillis(ab), schluss: Timestamp.fromMillis(bis), emailAbfragen: d.emailAbfragen === '1',
          schwerpunkte: liste, datenschutzText: d.datenschutzText.trim(), datenschutzUrl: d.datenschutzUrl.trim(), kontaktHinweis: d.kontaktHinweis.trim(),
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
  render();
  window.scrollTo(0, 0);
});

