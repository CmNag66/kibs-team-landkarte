# Admin-Bereich der Wand

Unter **https://modul4-wand.vercel.app/admin/** können Admins die Kacheln der Wand verschieben,
hervorheben, löschen (ausblenden) und eigene Kacheln mit HTML/CSS hinzufügen. Die Anmeldung läuft
über einen Einmal-Code per Mail. Die Daten liegen in einer Supabase-Datenbank im Rechenzentrum
Frankfurt.

Solange Supabase nicht eingerichtet ist, läuft die Wand genau wie bisher, und `/admin/` zeigt
„noch nicht eingerichtet“.

## Wie es zusammenhängt

```
Browser ──► middleware.js (Gruppen-Code) ──► _site/ (Wand, /admin/)
                                         └─► api/ (Vercel-Funktionen) ──► Supabase Frankfurt
                                                                          (Auth + Postgres)
```

- `karten/*.html` bleiben, wie sie sind. Admins ändern keine Dateien auf GitHub.
- In Supabase steht pro Kachel nur: Position, hervorgehoben, ausgeblendet und bei Admin-Kacheln das HTML.
- `bau/wand.js` holt diesen Stand von `/api/wand` und setzt ihn beim Laden und alle 10 Sekunden ein.
- Löschen blendet nur aus und lässt sich unter `/admin/` mit „Wiederherstellen“ rückgängig machen.

> **Wichtig:** Ausblenden ist keine Moderation für heikle Inhalte. Eine ausgeblendete Karte aus
> `karten/` steht weiter im Quelltext der Seite und ist kurz zu sehen, wenn `/api/wand` langsam
> antwortet oder ausfällt. Steht in einer Karte etwas Vertrauliches (z. B. ein Kundenname), die
> Datei auf GitHub ändern oder löschen.

## Einrichten (einmalig, etwa 20 Minuten)

### 1. Supabase-Projekt in Frankfurt anlegen

1. Auf supabase.com ein neues Projekt anlegen. Bei **Region** „Central EU (Frankfurt)“
   (`eu-central-1`) wählen. Die Region lässt sich später nicht mehr ändern.
2. Datenschutz: Das Rechenzentrum steht in Frankfurt, der Anbieter Supabase Inc. sitzt in den USA.
   Unter *Organization → Legal Documents* den Auftragsverarbeitungsvertrag (DPA) abschließen und
   das im eigenen Verzeichnis der Verarbeitungstätigkeiten vermerken. Gespeichert werden nur die
   Mail-Adressen der Admins, ihre Login-Sitzungen und das Änderungsprotokoll.

### 2. Tabellen und Regeln anlegen

1. Im Projekt *SQL Editor* öffnen, den Inhalt von [`supabase/schema.sql`](supabase/schema.sql)
   einfügen und ausführen.
2. Admins eintragen, im selben Editor:
   ```sql
   insert into public.admins (email, name) values ('vorname@beispiel.de', 'Vorname');
   ```
   Admins entfernen: `delete from public.admins where email = '…';`. Das wirkt sofort, auch bei
   laufender Sitzung.

### 3. Anmeldung per Mail einstellen

Unter *Authentication*:

1. **Sign In / Providers → Email**: aktiviert lassen. **„Allow new users to sign up“ ausschalten.**
   Konten entstehen nur, wenn Du sie selbst anlegst.
2. **Email OTP Expiration** auf `600` Sekunden (10 Minuten) setzen, **Email OTP Length** auf 6 lassen.
3. **Users → Add user → Create new user**: für jede Admin-Adresse ein Konto anlegen, „Auto Confirm
   User“ anhaken. Das Passwort wird nie benutzt, also ein langes, zufälliges nehmen.
4. **Emails → Templates → Magic Link**: Der Code muss in der Mail stehen. Betreff und Text zum Beispiel:
   - Betreff: `Dein Code für die Modul-4-Wand`
   - Text:
     ```html
     <p>Dein Code für den Admin-Bereich der Modul-4-Wand:</p>
     <p style="font-size:28px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
     <p>Er gilt 10 Minuten. Wenn Du ihn nicht angefordert hast, ignoriere diese Mail.</p>
     ```
   Den Link (`{{ .ConfirmationURL }}`) bitte weglassen. Mail-Scanner öffnen solche Links
   automatisch und verbrauchen sie damit.
5. **Emails → SMTP Settings**: einen eigenen Mail-Versand eintragen, am besten einen Anbieter mit
   Servern in der EU. Der eingebaute Versand von Supabase ist nur zum Ausprobieren gedacht: Er
   schickt nur wenige Mails pro Stunde und nur an Mitglieder des Supabase-Teams.
6. **Rate Limits**: Die Voreinstellungen begrenzen, wie viele Mails und Code-Versuche möglich sind.
   So lassen.

### 4. Vercel verbinden

Im Vercel-Projekt unter *Settings → Environment Variables* für Production (und Preview) anlegen:

| Name | Wert | Wo in Supabase |
|---|---|---|
| `SUPABASE_URL` | `https://<projekt>.supabase.co` | *Project Settings → Data API* |
| `SUPABASE_ANON_KEY` | der öffentliche Schlüssel (`anon` bzw. `sb_publishable_…`) | *Project Settings → API Keys* |

Den **service_role-** bzw. **secret-Schlüssel nicht** eintragen, er wird nicht gebraucht.
Danach im Vercel-Projekt unter *Deployments* das letzte Deployment neu bauen („Redeploy“).

### 5. Ausprobieren

1. https://modul4-wand.vercel.app/admin/ öffnen (Gruppen-Code wie gewohnt).
2. Admin-Adresse eingeben, Code aus der Mail eintragen.
3. Eine Kachel mit ↑ verschieben, „Reihenfolge speichern“ drücken, Wand neu laden.

## Sicherheit im Überblick

- **Standort:** Datenbank in Frankfurt (Supabase `eu-central-1`), die Vercel-Funktionen laufen
  ebenfalls in Frankfurt (`regions: ["fra1"]` in `vercel.json`).
- **Zwei Türen:** Erst der Gruppen-Code (`middleware.js`), dann der Mail-Code. Es gibt keine
  Passwörter, die gestohlen oder wiederverwendet werden könnten.
- **Die Datenbank entscheidet:** Row Level Security in `supabase/schema.sql`. Lesen darf die Wand,
  schreiben dürfen nur Adressen aus `public.admins`. Die Funktionen in `api/` haben nur den
  öffentlichen Schlüssel und reichen das Login-Token der Person durch. Selbst ein Fehler dort
  erlaubt nicht mehr, als die Datenbank zulässt.
- **Keine Kontenflut:** Codes gehen nur an bestehende Konten (`create_user: false`), Registrierung
  ist aus. Die Antwort auf „Code schicken“ ist immer gleich. So lässt sich nicht ausprobieren,
  welche Adressen Admin sind.
- **Sitzung:** zwei Cookies, `HttpOnly`, `Secure`, `SameSite=Strict`, nur für `/api/admin`. Für
  JavaScript sind sie unsichtbar. Nach etwa 12 Stunden ohne Nutzung ist man abgemeldet. „Abmelden“
  macht die Sitzung auch bei Supabase ungültig.
- **Fremde Seiten:** Schreibende Anfragen müssen JSON sein und von der eigenen Domain kommen
  (Origin-Prüfung). `/admin` und `/api` dürfen nicht in fremde Seiten eingebettet werden.
- **Eigene Kacheln:** Das HTML läuft beim Speichern und beim Ausliefern durch dieselbe Bereinigung
  wie die Karten aus `karten/` (`bau/aufraeumen.mjs`): Skripte, `on…`-Attribute und
  `javascript:`-Links fallen weg. Die Content-Security-Policy in `vercel.json` blockiert Skripte
  zusätzlich. CSS bleibt frei. Wie bei den Karten der Gruppe gilt: Regeln mit `#karte-<name>`
  beginnen, sonst wirken sie auf andere Kacheln.
- **Protokoll:** Jede Änderung schreibt ein Trigger in der Datenbank mit Person und Zeit in
  `admin_protokoll`. Über die Website lässt es sich weder fälschen noch löschen.
- **Namen:** „Neue Kachel“ legt nur an, wenn der Name frei ist. „Bearbeiten“ ändert nur Kacheln,
  die Admins angelegt haben. Karten aus `karten/` lassen sich über den Admin-Bereich nicht
  überschreiben.
- **Die Admin-Oberfläche selbst:** Die Vorschau läuft in einem abgeschotteten Bereich (Shadow DOM).
  Das CSS einer Kachel kann die Knöpfe im Admin-Bereich nicht verändern.

### Bekannte Grenzen

- Supabase begrenzt Mails und Code-Versuche pro IP-Adresse. Alle Anfragen kommen über die
  Vercel-Funktionen. Wer den Gruppen-Code kennt, könnte also mit vielen Anfragen das gemeinsame
  Kontingent aufbrauchen. Admins müssten dann ein paar Minuten warten. Raten lässt sich ein
  Code dabei nicht sinnvoll: 6 Ziffern, 10 Minuten gültig, wenige Versuche pro Minute.
- Das CSS einer Admin-Kachel wirkt auf der Wand wie das CSS jeder anderen Karte. Regeln ohne
  `#karte-<name>` vorn treffen auch andere Kacheln.
- Ausblenden siehe Hinweis oben.

## Tests

```bash
node bau/bauen.mjs
node --test tests/einheit.test.mjs tests/browser.test.mjs
```

Die Regeln der Datenbank lassen sich gegen ein lokales Postgres prüfen (nicht gegen Supabase):

```bash
PGHOST=/pfad/zum/socket PGPORT=5432 PGUSER=postgres tests/sql/pruefen.sh
```

## Reaktionen (👏 💡 🔥)

Unter jeder Karte stehen drei Reaktionsknöpfe. Alle mit dem Gruppen-Code dürfen reagieren, ohne
Login. Pro Gerät zählt jede Reaktion einmal und lässt sich mit einem zweiten Klick zurücknehmen.

- **Einrichten:** `supabase/schema.sql` noch einmal im SQL-Editor ausführen. Das Skript ist
  wiederholbar und legt nur die Tabelle `wand_reaktionen` und die Funktionen `reaktion_setzen` und
  `reaktionen_lesen` dazu. Solange das nicht passiert ist, zeigt die Wand einfach keine Knöpfe.
- **Daten:** Keine Namen, keine IP-Adressen. Der Browser bekommt einen Zufallswert als Cookie
  (`__Secure-wand_geraet`, nur für `/api/reaktionen`); in Supabase steht davon nur ein SHA-256-Hash.
- **Grenzen:** 300 Reaktionen pro Gerät, 50.000 insgesamt. Wer den Cookie löscht, kann erneut
  reagieren. Das ist Applaus unter Kolleginnen und Kollegen, keine fälschungssichere Abstimmung.
- **Zurücksetzen:** `delete from public.wand_reaktionen;` im SQL-Editor (oder `where karte = '…'`).

## Regel-Check beim Bauen

`bau/regelcheck.mjs` prüft bei jedem Bau jede Karte gegen die Regeln aus `CLAUDE.md`. CSS ohne
`#karte-<name>` vorn, Keyframes ohne Präfix, `@import` und `position: fixed` werden auf der Wand
repariert, damit keine Karte andere stört. Falsche oder doppelte ids, Links ohne `https://` und
fremde Bilder werden gemeldet. Das Ergebnis steht unter der Wand und im Bau-Protokoll von Vercel.
Der Bau bricht nie ab; die Dateien in `karten/` bleiben unverändert.
