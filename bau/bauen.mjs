// Setzt alle Karten aus karten/*.html in den Rahmen und schreibt _site/index.html.
// Läuft bei jedem Push auf Vercel (vercel.json, buildCommand).
//
// Jede Karte wird vor dem Einsetzen aufgeräumt, damit keine Karte die Wand kaputt macht:
// Skripte, on…-Attribute und javascript:-Links fallen weg, überzählige Schluss-Tags auch,
// und was offen geblieben ist, wird am Ende der Karte geschlossen. Die Datei der Karte bleibt,
// wie sie ist. Der eigentliche Schutz gegen Skripte ist die Content-Security-Policy in
// vercel.json; das Aufräumen hier sorgt dafür, dass die Wand auch optisch ganz bleibt.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rahmen = fs.readFileSync(path.join(wurzel, "bau", "rahmen.html"), "utf8");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const GRENZE = 20000;
// Tags, die in einer Karte nichts zu suchen haben. Sie fallen ersatzlos weg.
const VERBOTEN = new Set(["script", "iframe", "frame", "frameset", "object", "embed", "base", "meta", "link", "html", "head", "body", "main"]);
// Elemente ohne Schluss-Tag.
const LEER = new Set(["area", "br", "col", "hr", "img", "input", "param", "source", "track", "wbr"]);
// Elemente, deren Schluss-Tag der Browser selbst ergänzt. Sie werden nicht mitgezählt.
const VON_SELBST = new Set(["p", "li", "dt", "dd", "tr", "td", "th", "thead", "tbody", "tfoot", "option", "optgroup", "colgroup", "caption", "rp", "rt"]);
// Elemente, deren Inhalt der Browser nicht als HTML liest.
const ROHTEXT = new Set(["style", "textarea", "title"]);
const ADRESSE = new Set(["href", "src", "action", "formaction", "xlink:href", "poster", "data"]);

const TAG = /<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<(\/?)([a-zA-Z][^\s\/<>]*)((?:"[^"]*"|'[^']*'|[^'"<>])*)>/g;
const ATTRIBUT = /([^\s"'<>\/=]+)(\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g;

// Text zwischen den Tags: Ein „<“, das wie ein Tag beginnt, aber keines geworden ist, wird entschärft.
const text = (s) => s.replace(/<(?=[a-zA-Z\/!?])/g, "&lt;");

function gefaehrlicheAdresse(wert) {
  const roh = wert.replace(/^\s*=\s*/, "").replace(/^["']|["']$/g, "");
  const klar = roh
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 32))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(parseInt(d, 10) || 32))
    .replace(/&colon;?/gi, ":")
    .replace(/&(tab|newline);?/gi, "")
    .replace(/[\s\u0000-\u001f]+/g, "")
    .toLowerCase();
  return /^(javascript|vbscript):/.test(klar) || klar.startsWith("data:text/html");
}

function attribute(roh) {
  let geaendert = false;
  const aus = roh.replace(ATTRIBUT, (alles, name, wert) => {
    const n = name.toLowerCase();
    if (n.startsWith("on") || n === "srcdoc") {
      geaendert = true;
      return "";
    }
    if (wert && ADRESSE.has(n) && gefaehrlicheAdresse(wert)) {
      geaendert = true;
      return `${name}="#"`;
    }
    return alles;
  });
  return geaendert ? aus.replace(/\s+/g, " ").replace(/\s+$/, "") : roh;
}

// Ein Durchgang: verbotene Tags und Attribute raus, überzählige Schluss-Tags raus, Offenes schließen.
function durchgang(t) {
  const offen = [];
  let aus = "";
  let pos = 0;
  TAG.lastIndex = 0;
  let m;
  while ((m = TAG.exec(t))) {
    aus += text(t.slice(pos, m.index));
    pos = TAG.lastIndex;
    const ganz = m[0];
    if (ganz.startsWith("<!--")) {
      aus += /^<!---?>$|--!?>$/.test(ganz) ? ganz : ganz + "-->";
      continue;
    }
    const zu = m[1] === "/";
    const name = m[2].toLowerCase();

    if (VERBOTEN.has(name)) {
      if (name === "script" && !zu) {
        // Den Inhalt eines Skripts mit entfernen, wenn es geschlossen wird.
        const ende = /<\/script\s*>/gi;
        ende.lastIndex = pos;
        const e = ende.exec(t);
        if (e) pos = TAG.lastIndex = ende.lastIndex;
      }
      continue;
    }

    if (zu) {
      if (VON_SELBST.has(name) || LEER.has(name)) {
        aus += ganz;
        continue;
      }
      const stelle = offen.lastIndexOf(name);
      if (stelle === -1) continue; // überzähliges Schluss-Tag: würde den Rahmen der Wand schließen
      // Was innen noch offen ist, ausdrücklich schließen. Sonst läuft zum Beispiel ein offenes <b>
      // in die nächste Karte weiter.
      while (offen.length > stelle + 1) aus += `</${offen.pop()}>`;
      offen.pop();
      aus += ganz;
      continue;
    }

    const attr = attribute(m[3]);
    aus += attr === m[3] ? ganz : `<${m[2]}${attr}>`;
    if (LEER.has(name) || VON_SELBST.has(name)) continue;

    if (ROHTEXT.has(name)) {
      const ende = new RegExp(`</${name}\\s*>`, "gi");
      ende.lastIndex = pos;
      const e = ende.exec(t);
      if (e) {
        aus += t.slice(pos, ende.lastIndex);
        pos = TAG.lastIndex = ende.lastIndex;
      } else {
        aus += t.slice(pos) + `</${name}>`;
        pos = TAG.lastIndex = t.length;
      }
      continue;
    }

    // In SVG und MathML schließt „/>“ ein Element, in HTML nicht.
    const fremd = offen.includes("svg") || offen.includes("math") || name === "svg" || name === "math";
    if (fremd && /\/\s*$/.test(m[3])) continue;
    offen.push(name);
  }
  aus += text(t.slice(pos));
  while (offen.length) aus += `</${offen.pop()}>`;
  return aus;
}

function aufraeumen(roh) {
  let t = roh;
  if (t.length > GRENZE) {
    t = t.slice(0, GRENZE);
    // Nicht mitten in einem Tag abschneiden.
    const auf = t.lastIndexOf("<");
    if (auf > t.lastIndexOf(">")) t = t.slice(0, auf);
  }
  // Wiederholen, bis sich nichts mehr ändert: Aus zwei Bruchstücken darf kein neues Tag entstehen.
  for (let i = 0; i < 10; i++) {
    const neu = durchgang(t);
    if (neu === t) return t;
    t = neu;
  }
  throw new Error("Karte lässt sich nicht aufräumen");
}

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
console.log(`${karten.length} Karten gebaut`);
