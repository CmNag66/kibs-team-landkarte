// GET  /api/admin/karten  Alle Einträge aus wand_karten (auch ausgeblendete) und das Protokoll.
// POST /api/admin/karten  Eine Aktion:
//   { aktion: "reihenfolge",      karten: ["anna", "ben", …] }
//   { aktion: "hervorheben",      karte, wert: true|false }
//   { aktion: "loeschen",         karte }      blendet aus, löscht nichts
//   { aktion: "wiederherstellen", karte }
//   { aktion: "speichern",        karte, html } eigene Kachel anlegen oder ändern
// Geschrieben wird mit dem Login-Token der Person. Die Datenbank prüft selbst, ob sie Admin ist.
import { fehler, herkunftPruefen, json, koerperLesen } from "../_lib/http.mjs";
import { anfrage, konfig } from "../_lib/supabase.mjs";
import { sitzungPruefen } from "../_lib/sitzung.mjs";
import { aktionUebersetzen } from "../_lib/karten.mjs";

export async function GET(request) {
  const k = konfig();
  if (!k) return fehler(503, "Der Admin-Bereich ist noch nicht eingerichtet");
  try {
    const s = await sitzungPruefen(k, request);
    if (s.antwort) return s.antwort;
    const [karten, protokoll] = await Promise.all([
      anfrage(k, "/rest/v1/wand_karten?select=karte,position,hervorgehoben,geloescht,html,geaendert_am,geaendert_von&order=karte", { token: s.token }),
      anfrage(k, "/rest/v1/admin_protokoll?select=wann,wer,aktion,karte&order=wann.desc&limit=30", { token: s.token }),
    ]);
    if (karten.status !== 200 || protokoll.status !== 200) {
      console.error("karten GET: Status", karten.status, protokoll.status);
      return fehler(502, "Daten konnten nicht geladen werden", s.cookies);
    }
    return json(200, { email: s.email, karten: karten.daten, protokoll: protokoll.daten }, s.cookies);
  } catch (e) {
    console.error("karten GET:", e.message);
    return fehler(503, "Supabase ist gerade nicht erreichbar");
  }
}

export async function POST(request) {
  const k = konfig();
  if (!k) return fehler(503, "Der Admin-Bereich ist noch nicht eingerichtet");
  const nichtErlaubt = herkunftPruefen(request);
  if (nichtErlaubt) return fehler(403, nichtErlaubt);

  let d;
  try {
    d = await koerperLesen(request);
  } catch {
    return fehler(400, "Ungültige Anfrage");
  }
  const { zeilen, fehler: problem } = aktionUebersetzen(d);
  if (problem) return fehler(400, problem);

  try {
    const s = await sitzungPruefen(k, request);
    if (s.antwort) return s.antwort;
    // Upsert: fehlt die Zeile, wird sie angelegt, sonst werden nur die genannten Spalten geändert.
    const r = await anfrage(k, "/rest/v1/wand_karten?on_conflict=karte", {
      methode: "POST",
      koerper: zeilen.length === 1 ? zeilen[0] : zeilen,
      token: s.token,
      prefer: "resolution=merge-duplicates,return=minimal",
    });
    if (r.status === 401 || r.status === 403) return fehler(403, "Keine Berechtigung", s.cookies);
    if (r.status < 200 || r.status > 299) {
      console.error("karten POST: Status", r.status, r.daten && r.daten.code);
      return fehler(502, "Speichern hat nicht geklappt", s.cookies);
    }
    return json(200, { ok: true }, s.cookies);
  } catch (e) {
    console.error("karten POST:", e.message);
    return fehler(503, "Supabase ist gerade nicht erreichbar");
  }
}
