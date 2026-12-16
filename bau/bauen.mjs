// Setzt alle Karten aus karten/*.html in den Rahmen und schreibt _site/index.html.
// Läuft bei jedem Push auf Vercel (vercel.json, buildCommand).
//
// Jede Karte wird vor dem Einsetzen aufgeräumt (bau/aufraeumen.mjs), damit keine Karte die Wand
// kaputt macht: Skripte, on…-Attribute und javascript:-Links fallen weg, überzählige Schluss-Tags auch,
// und was offen geblieben ist, wird am Ende der Karte geschlossen. Die Datei der Karte bleibt,
// wie sie ist. Der eigentliche Schutz gegen Skripte ist die Content-Security-Policy in
// vercel.json; das Aufräumen hier sorgt dafür, dass die Wand auch optisch ganz bleibt.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aufraeumen, esc } from "./aufraeumen.mjs";

const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rahmen = fs.readFileSync(path.join(wurzel, "bau", "rahmen.html"), "utf8");

function ersatz(f, inhalt) {
  const name = esc(path.basename(f, ".html"));
  return `<article id="karte-${name}"><h2>${name}</h2><p>${esc(inhalt.trim().slice(0, 300))}</p></article>`;
}

const dateien = fs.readdirSync(path.join(wurzel, "karten")).filter((f) => f.endsWith(".html")).sort();
const karten = dateien.map((f) => {
  const roh = fs.readFileSync(path.join(wurzel, "karten", f), "utf8");
  let t;
  try {
    t = aufraeumen(roh);
    if (!t.includes("<article")) t = ersatz(f, t);
  } catch (fehler) {
    console.warn(`${f}: ${fehler.message}, Ersatzkarte eingesetzt`);
    t = ersatz(f, "Diese Karte konnte nicht gebaut werden. Bitte die Datei prüfen.");
  }
  return `<!-- ${esc(f)} -->\n${t.trim()}`;
});

// Was Vercel beim Bauen über den letzten Push weiß: Nachricht, Person, Commit.
const e = process.env;
const nachricht = e.VERCEL_GIT_COMMIT_MESSAGE ? e.VERCEL_GIT_COMMIT_MESSAGE.split("\n")[0] : "lokal gebaut";
const wer = e.VERCEL_GIT_COMMIT_AUTHOR_LOGIN || e.VERCEL_GIT_COMMIT_AUTHOR_NAME || "";
const sha = (e.VERCEL_GIT_COMMIT_SHA || "").slice(0, 7);
const jetzt = new Date().toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin" });
const leer = Math.max(0, 6 - (karten.length % 6 || 6)) + (karten.length < 12 ? 6 : 0);
const platzhalter = Array.from({ length: leer }, () => '<div class="frei"><span>Hier kommt Deine Karte.</span></div>').join("\n");

// Ersetzen immer mit einer Funktion: Ein „$“ in einer Karte oder Commit-Nachricht bleibt dann ein „$“.
const werte = {
  KARTEN: karten.join("\n") + "\n" + platzhalter,
  ZAHL: String(karten.length),
  NACHRICHT: esc(nachricht),
  WER: wer ? esc("@" + wer) : "",
  SHA: esc(sha || "–"),
  ZEIT: esc(jetzt),
};
const seite = rahmen.replace(/\{\{(KARTEN|ZAHL|NACHRICHT|WER|SHA|ZEIT)\}\}/g, (_, name) => werte[name]);

fs.mkdirSync(path.join(wurzel, "_site"), { recursive: true });
fs.writeFileSync(path.join(wurzel, "_site", "index.html"), seite);
fs.copyFileSync(path.join(wurzel, "bau", "wand.js"), path.join(wurzel, "_site", "wand.js"));

// Admin-Bereich unter /admin/. Die Daten kommen zur Laufzeit über api/admin/ aus Supabase.
// aufraeumen.mjs geht mit, damit die Vorschau im Browser dieselben Regeln nutzt wie der Server.
fs.mkdirSync(path.join(wurzel, "_site", "admin"), { recursive: true });
fs.copyFileSync(path.join(wurzel, "bau", "admin.html"), path.join(wurzel, "_site", "admin", "index.html"));
fs.copyFileSync(path.join(wurzel, "bau", "admin.js"), path.join(wurzel, "_site", "admin", "admin.js"));
fs.copyFileSync(path.join(wurzel, "bau", "aufraeumen.mjs"), path.join(wurzel, "_site", "admin", "aufraeumen.js"));
console.log(`${karten.length} Karten gebaut`);
