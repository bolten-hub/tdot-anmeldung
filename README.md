# Anmeldetool „Tag der offenen Tür“

Norbert-Gymnasium Knechtsteden · ersetzt Doodle für die Anmeldung zu den Terminslots am Tag der offenen Tür.

- **Elternseite:** https://bolten-hub.github.io/tdot-anmeldung/
- **Admin-Bereich:** https://bolten-hub.github.io/tdot-anmeldung/admin/ (wird auf der Elternseite nicht verlinkt)

Die Vorlage für Aussehen, Texte und Abläufe ist die von der Schulleitung freigegebene Demo in
[`referenz/Demo-Anmeldetool-TdoT.html`](referenz/Demo-Anmeldetool-TdoT.html).

## So funktioniert es

1. Familien wählen einen Termin und geben **Familienname**, **E-Mail-Adresse** (Pflicht) und **einen Schwerpunkt** an. Je E-Mail-Adresse ist nur **eine** Anmeldung möglich; beim zweiten Versuch erscheint der Hinweis, dass mit dieser Adresse schon angemeldet wurde.
2. Nach dem Absenden erscheint ein **persönlicher Code** (z. B. `K7M4-Q9XT-2HPA`). Den notieren, fotografieren oder drucken die Familien. Ein Knopf trägt den Termin samt Code und Erinnerung (1 Tag vorher) in den Kalender ein.
3. Mit dem Code können Familien die Anmeldung **ansehen, umbuchen, den Schwerpunkt ändern oder stornieren** – bis zum Buchungsschluss.
4. Wer den Code verloren hat, meldet sich im Sekretariat. Dort findet man die Anmeldung im Admin-Bereich über den Namen. Die Telefonnummer des Sekretariats lässt sich unter „Veranstaltung“ eintragen; sie erscheint dann bei Fehlermeldungen und beim Hinweis „Code vergessen“.

Das Tool verschickt **keine E-Mails**. Für kurzfristige Informationen gibt es im Admin-Bereich die Seite
„E-Mail-Adressen“: Adressen kopieren und aus dem Schulpostfach im **BCC** verschicken.

Alles läuft im **kostenlosen Spark-Tarif** von Firebase. Es gibt keine Cloud Functions und keine Kosten.

## Technik in Kürze

| Teil | Wo | Was |
|---|---|---|
| Seiten | GitHub Pages | Vite, reines HTML/CSS/JS, Firebase-SDK mitgebündelt, keine externen Schriften oder CDNs |
| Daten | Firebase Firestore, Region europe-west3 (Frankfurt) | Veranstaltung, Zeitslots, Anmeldungen |
| Login | Firebase Authentication | Admin/Sekretariat: E-Mail und Passwort. Familien: automatisch anonym (nur technisch, ohne Daten) |
| Schutz | `firestore.rules` | Regeln entscheiden, wer was lesen und schreiben darf |
| Automatik | GitHub Actions | Tests, Seiten veröffentlichen, Regeln veröffentlichen, tägliche Löschung |

**Sicherheit**

- Eine Anmeldung kann man nur mit ihrem Code lesen oder ändern. Der Code hat 12 zufällige Zeichen (über 10<sup>18</sup> Möglichkeiten) und lässt sich nicht erraten.
- Eine Liste aller Anmeldungen sehen nur angemeldete Konten mit der Rolle `admin` oder `viewer`.
- **Keine Überbuchung:** Eine Anmeldung darf nur zusammen mit dem Platzzähler des Slots geschrieben werden, und der Zähler darf nie über die Kapazität steigen. Das prüft Firebase bei jedem Schreibvorgang selbst, auch wenn viele Familien gleichzeitig buchen.
- Je Gerät und je E-Mail-Adresse ist nur eine aktive Anmeldung möglich (Bremse gegen Massen-Anmeldungen). Wer eine Adresse eingibt, erfährt nur, ob sie schon benutzt wurde, nie den Code der anderen Anmeldung. Fake-Anmeldungen kann der Admin entfernen.
- Zeitslots mit Anmeldungen lassen sich nicht löschen. Die Kapazität kann jederzeit geändert werden, aber nicht unter die Zahl der schon angemeldeten Familien.
- Der CSV-Export entschärft Zellen, die Excel sonst als Formel ausführen würde.
- Vor „buchbar ab“ und nach dem Buchungsschluss lehnen die Regeln jede Anmeldung, Änderung und Stornierung durch Familien ab.

**Rollen** stehen in der Firestore-Sammlung `rollen` (Dokument-ID = UID des Kontos, Feld `rolle` = `admin` oder `viewer`).

| Rolle | darf |
|---|---|
| `admin` | alles |
| `viewer` (z. B. Sekretariat) | Übersicht, Listen, Suche, Auswertung, CSV-Export, Druckliste, Protokoll |

## Einrichtung (einmalig)

### 1. Firebase-Projekt

1. https://console.firebase.google.com → Projekt hinzufügen (z. B. `ngk-anmeldung`), Analytics aus. **Tarif Spark lassen, nie „Upgrade“ drücken.**
2. **Firestore Database** → Datenbank erstellen → Standard-Edition, ID `(default)` → Standort **europe-west3 (Frankfurt)** → Produktionsmodus. Der Standort lässt sich später nicht ändern.
3. **Web-App** registrieren (</>), ohne Hosting. Die angezeigte `firebaseConfig` kommt in [`src/firebase-config.js`](src/firebase-config.js). Diese Angaben sind nicht geheim.
4. **Authentication** → Anmeldemethode: **E-Mail/Passwort** und **Anonym** aktivieren.

### 2. Dienstkonto für die GitHub Actions

Damit GitHub die Regeln veröffentlichen und alte Daten löschen kann:

1. Firebase-Konsole → Zahnrad → Projekteinstellungen → **Dienstkonten** → Link „Berechtigungen für Dienstkonten verwalten“ (öffnet die Google Cloud Console im richtigen Projekt und Konto).
2. **Dienstkonto erstellen**, Name `github-firebase`.
3. Rollen: **Firebase Rules Admin** und **Cloud Datastore User**. Keine weiteren.
4. Beim Dienstkonto → Schlüssel → Schlüssel hinzufügen → JSON. Die Datei wird heruntergeladen.
5. GitHub → Repository → Settings → Secrets and variables → Actions → **New repository secret**: Name `FIREBASE_KEY`, Inhalt der JSON-Datei. Danach die Datei vom Rechner löschen.
6. GitHub → Actions → „Firebase (Regeln und Löschung)“ → **Run workflow** → `regeln`. Danach gelten die Regeln aus `firestore.rules`.

Den Schlüssel nie per Mail oder Chat weitergeben und nie ins Repository legen.

### 3. Erster Admin

1. Firebase-Konsole → Authentication → Nutzer → **Nutzer hinzufügen** (E-Mail, Passwort). Die angezeigte **Nutzer-UID** kopieren.
2. Firestore Database → **Sammlung starten**: ID `rollen` → Dokument-ID = die kopierte UID → Feld `rolle` (string) = `admin`, optional Feld `email` (string).
3. Im Admin-Bereich anmelden. Weitere Konten (z. B. Sekretariat mit `viewer`) legt man danach unter **Einstellungen → Benutzer anlegen** an.

### 4. GitHub Pages

Repository → Settings → **Pages** → Source: **GitHub Actions**. Jede Änderung auf `main` veröffentlicht die Seiten neu (Action „Seiten veröffentlichen“).

Eigene Adresse wie `anmeldung.norbert-gymnasium.de`: beim Webhoster einen CNAME-Eintrag auf `bolten-hub.github.io` setzen und die Adresse unter Settings → Pages → Custom domain eintragen.

## Jährlicher Ablauf

1. **Veranstaltung** (Admin): Titel, Texte, „buchbar ab“, Buchungsschluss, Schwerpunkte prüfen, **aktiv** anhaken, speichern.
2. **Zeitslots**: Beim ersten Mal „Schnellstart“: drei Slots um 08:00, 09:15 und 10:30 Uhr mit je **100 Plätzen**. Die Zahl der Plätze kann jederzeit geändert werden (Kapazität = Zahl der Familien pro Slot).
3. Link auf der Homepage veröffentlichen (siehe unten).
4. Während der Anmeldung: Übersicht und **Auswertung** ansehen (Anmeldungen pro Tag und Woche, kumulierter Verlauf, Schwerpunkte je Slot), telefonische Anmeldungen über „Familie manuell eintragen“ (der Code wird angezeigt und kann am Telefon genannt werden; E-Mail-Adresse dort freiwillig).
5. Kurz vorher: **Druckliste** je Slot mit Abhakspalte, ggf. **CSV-Export** für Excel.
6. Danach: **Jahrgang abschließen** (Veranstaltung → „Daten jetzt löschen“). Vor dem letzten Termin verlangt das Tool eine zusätzliche Bestätigung. Sonst löscht die tägliche Action alles automatisch X Tage nach dem letzten Termin (Standard 28).

**Wichtig zur automatischen Löschung:** GitHub schaltet zeitgesteuerte Actions ab, wenn im Repository 60 Tage lang nichts geändert wurde. Deshalb kurz vor dem Tag der offenen Tür unter Actions → „Firebase (Regeln und Löschung)“ prüfen, ob der Workflow aktiv ist (sonst „Enable workflow“), und ihn einmal mit `loeschen` von Hand starten. Er löscht nur, wenn die Frist erreicht ist.
7. Nächstes Jahr: Veranstaltung → **Nächstes Jahr vorbereiten**: alle Slots auf das neue Datum verschieben. Dann wieder bei Schritt 1 beginnen.

## Link für die Homepage

Auf der WordPress-Seite nur einen Link setzen, z. B.:

> **Anmeldung zum Tag der offenen Tür:** https://bolten-hub.github.io/tdot-anmeldung/

Den Admin-Bereich nicht verlinken.

## Datenschutz

| Was | Wo | Wie lange |
|---|---|---|
| Familienname, Schwerpunkt, gewählter Termin, Code | Firestore, Google Cloud Region europe-west3 (Frankfurt) | bis „Jahrgang abschließen“, spätestens X Tage nach dem letzten Termin (Standard 28) |
| E-Mail-Adresse (Pflicht bei Online-Anmeldung; zusätzlich als Eintrag „Adresse ist vergeben“ in der Sammlung `emails`) | wie oben | wie oben |
| Interne Notizen der Schule | wie oben | wie oben |
| Protokoll (wer hat wann gebucht, umgebucht, storniert) | wie oben | wie oben |
| Anonyme technische Kennung des Geräts | Firebase Authentication | unbegrenzt, aber ohne Bezug zu einer Person; die Zuordnung zur Anmeldung wird mit gelöscht |
| Code der eigenen Anmeldung | im Browser der Familie (localStorage), damit „Anmeldung ansehen“ funktioniert | bis zur Stornierung oder bis der Browser-Speicher gelöscht wird |

- Auf der Anmeldeseite steht über der Einwilligung ein aufklappbarer **Datenschutzhinweis**: welche Daten, wo, wie lange (die Löschfrist wird automatisch eingesetzt). Der Text ist im Admin-Bereich unter „Veranstaltung“ änderbar.
- Es werden **keine** Vornamen, Kindernamen, Grundschulen oder Personenzahlen abgefragt.
- Es werden **keine** externen Schriften, Skripte oder Tracker geladen. Es gibt kein Google reCAPTCHA.
- Die Seiten liegen bei **GitHub Pages** (GitHub Inc., USA). GitHub speichert dabei technisch bedingt die IP-Adresse der Besucher in Server-Protokollen. Die Anmeldedaten selbst gehen nicht über GitHub.
- Firebase ist ein Dienst der Google Ireland Ltd. bzw. Google LLC. Für die Nutzung ist der **Auftragsverarbeitungsvertrag** (Data Processing and Security Terms) vom Inhaber des Projekts in den Projekteinstellungen der Firebase-Konsole bzw. der Google Cloud Console zu akzeptieren. Das Firebase-Projekt sollte einem dienstlichen Konto der Schule gehören.
- Vor dem Einsatz bitte mit der/dem **Datenschutzbeauftragten der Schule** abstimmen: Eintrag ins Verzeichnis der Verarbeitungstätigkeiten, Text der Einwilligung (im Admin-Bereich unter „Veranstaltung“ einstellbar) und Ergänzung der Datenschutzerklärung der Schule.

## Für Entwickler

```bash
npm install
npm test            # Regeln und Buchungslogik im Firebase-Emulator (braucht Java)
npm run dev         # lokale Vorschau
npm run build       # baut nach dist/
```

Zum Ausprobieren ohne echtes Projekt: `npx firebase emulators:start --only firestore,auth`,
dann `node werkzeuge/beispieldaten-emulator.mjs` und die Seiten mit `?emulator` öffnen,
z. B. http://localhost:5173/?emulator und http://localhost:5173/admin/?emulator (Login `admin@test.de` / `geheim123`).

| Datei | Inhalt |
|---|---|
| `index.html`, `src/eltern.js` | Elternansicht |
| `admin/index.html`, `src/admin.js` | Admin-Bereich |
| `src/auswertung.js` | Admin-Seite „Auswertung“ (Diagramme ohne externe Bibliothek) |
| `src/buchung.js` | Buchungslogik (Anmelden, Umbuchen, Stornieren), auch von den Tests benutzt |
| `src/gemeinsam.js` | Hilfsfunktionen, Standardtexte, Kalenderdatei |
| `src/styles.css` | Gestaltung aus der Demo |
| `firestore.rules` | Zugriffsregeln |
| `tests/regeln.test.js` | Tests im Emulator |
| `tests/hilfen.test.js` | Tests für CSV-Export und Kalenderwoche |
| `werkzeuge/firebase-wartung.mjs` | Regeln veröffentlichen, automatische Löschung (für die Actions) |
