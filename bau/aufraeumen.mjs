// Räumt eine Karte auf, bevor sie auf die Wand kommt: Skripte, on…-Attribute und javascript:-Links
// fallen weg, überzählige Schluss-Tags auch, und was offen geblieben ist, wird am Ende geschlossen.
// Wird an drei Stellen benutzt, damit überall dieselben Regeln gelten:
//   - bau/bauen.mjs beim Bauen der Wand aus karten/*.html,
//   - api/ beim Speichern und Ausliefern der Kacheln, die Admins anlegen,
//   - /admin im Browser für die Vorschau (wird beim Bauen nach _site/admin/ kopiert).
// Darum hier nur reines JavaScript, nichts aus Node.

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export const GRENZE = 20000;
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

    // style, textarea und title sind nur in HTML Rohtext. In SVG und MathML liest der Browser
    // ihren Inhalt als Markup, dort muss er also wie alles andere aufgeräumt werden.
    const inFremd = offen.includes("svg") || offen.includes("math");
    if (ROHTEXT.has(name) && !inFremd) {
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

export function aufraeumen(roh) {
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
