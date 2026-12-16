// Regel-Check für eine Karte: prüft die Regeln aus CLAUDE.md und repariert, was anderen Karten
// schaden würde. Läuft in bau/bauen.mjs nach dem Aufräumen (bau/aufraeumen.mjs), für jede Karte.
//
// Repariert wird:
//   - CSS-Regeln ohne #karte-<name> vorn bekommen es vorangestellt. body, html und :root werden zur
//     Karte selbst. So wirkt keine Regel auf andere Karten oder den Rahmen.
//   - @keyframes ohne den Namen als Präfix werden umbenannt (auch dort, wo die Karte sie benutzt),
//     damit zwei Karten mit „@keyframes wackeln“ sich nicht gegenseitig die Animation klauen.
//   - @import fällt weg (lädt fremde Dateien).
//   - position: fixed wird zu position: absolute, damit eine Karte nicht über der ganzen Wand liegt.
// Nur gemeldet wird: falsche oder doppelte id, Links ohne https://, Bilder und Schriften von fremden
// Servern (die blockiert ohnehin die Content-Security-Policy), eingebaute Skripte.
//
// Nie bricht der Check den Bau ab: Eine fehlerhafte Karte darf die Pushes der anderen nicht aufhalten.
// Reines JavaScript, nichts aus Node.

const NAME_ZEICHEN = /[A-Za-z0-9_\- -￿]/;
// At-Regeln, deren Inhalt wieder normale CSS-Regeln sind.
const GRUPPE = new Set(["media", "supports", "container", "layer", "document", "-moz-document", "starting-style"]);
const KEYFRAMES = /^(-webkit-|-moz-|-o-)?keyframes$/;

// Liest ab i bis zum ersten Zeichen aus `stopp` außerhalb von Strings, Kommentaren und Klammern.
function bis(css, i, stopp) {
  let tiefe = 0;
  while (i < css.length) {
    const c = css[i];
    if (c === "/" && css[i + 1] === "*") {
      const e = css.indexOf("*/", i + 2);
      i = e === -1 ? css.length : e + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      i = stringEnde(css, i);
      continue;
    }
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "(" || c === "[") tiefe++;
    else if ((c === ")" || c === "]") && tiefe > 0) tiefe--;
    else if (tiefe === 0 && stopp.includes(c)) return i;
    i++;
  }
  return css.length;
}

function stringEnde(css, i) {
  const q = css[i];
  i++;
  while (i < css.length && css[i] !== q && css[i] !== "\n") i += css[i] === "\\" ? 2 : 1;
  return Math.min(i + 1, css.length);
}

// i zeigt auf „{“. Gibt die Stelle nach der passenden „}“ zurück.
function blockEnde(css, i) {
  let tiefe = 0;
  while (i < css.length) {
    const j = bis(css, i, "{}");
    if (j >= css.length) return css.length;
    tiefe += css[j] === "{" ? 1 : -1;
    i = j + 1;
    if (tiefe === 0) return i;
  }
  return css.length;
}

// Teilt eine Selektorliste an Kommas auf oberster Ebene.
function selektoren(liste) {
  const aus = [];
  let i = 0;
  while (i <= liste.length) {
    const j = bis(liste, i, ",");
    aus.push(liste.slice(i, j));
    i = j + 1;
  }
  return aus;
}

function beginntMit(sel, id) {
  const s = sel.trim();
  return s.startsWith("#" + id) && !NAME_ZEICHEN.test(s.charAt(id.length + 1));
}

// Macht aus einem Selektor einen, der nur innerhalb der Karte wirkt.
function scopen(sel, id) {
  const vorn = sel.match(/^\s*/)[0];
  const hinten = sel.match(/\s*$/)[0];
  let s = sel.trim();
  if (!s) return sel;
  // html, body und :root meinen „die ganze Seite“. Gemeint ist hier: die eigene Karte.
  // „body.dunkel“ bleibt an der Karte, „body .x“ meint etwas in der Karte.
  const seite = /^(?:(?:html|body|:root)(?![A-Za-z0-9_-])\s*)+/i.exec(s);
  if (seite) {
    const rest = s.slice(seite[0].length);
    const anhaengen = rest && !/\s$/.test(seite[0]) && /^[:.[#]/.test(rest);
    return `${vorn}#${id}${rest ? (anhaengen ? "" : " ") + rest : ""}${hinten}`;
  }
  return `${vorn}#${id} ${s}${hinten}`;
}

// Geht eine Folge von CSS-Regeln durch. Gibt das reparierte CSS zurück, Funde landen in `f`.
function regeln(css, id, f) {
  let aus = "";
  let i = 0;
  while (i < css.length) {
    // Leerraum und Kommentare unverändert übernehmen.
    const ws = /^(?:\s+|\/\*[\s\S]*?(?:\*\/|$))+/.exec(css.slice(i));
    if (ws) {
      aus += ws[0];
      i += ws[0].length;
      continue;
    }
    if (css[i] === "}" || css[i] === ";") {
      // Überzählige Klammer oder leere Anweisung: weglassen.
      i++;
      continue;
    }
    if (css[i] === "@") {
      const name = /^@([A-Za-z-]+)/.exec(css.slice(i));
      const at = name ? name[1].toLowerCase() : "";
      const kopfEnde = bis(css, i, "{;");
      const kopf = css.slice(i, kopfEnde);
      if (kopfEnde >= css.length || css[kopfEnde] === ";") {
        if (at === "import") f.importe++;
        else aus += kopf + (css[kopfEnde] === ";" ? ";" : "");
        i = kopfEnde + 1;
        continue;
      }
      const ende = blockEnde(css, kopfEnde);
      const innen = css.slice(kopfEnde + 1, css[ende - 1] === "}" ? ende - 1 : ende);
      if (GRUPPE.has(at)) {
        aus += kopf + "{" + regeln(innen, id, f) + "}";
      } else if (KEYFRAMES.test(at)) {
        aus += keyframes(kopf, at, id, f) + "{" + innen + "}";
      } else {
        aus += kopf + "{" + innen + "}";
      }
      i = ende;
      continue;
    }
    // Normale Regel: Selektoren { Deklarationen }
    const kopfEnde = bis(css, i, "{");
    if (kopfEnde >= css.length) {
      // Kein Block mehr, nur noch Reste: weglassen.
      f.reste = true;
      break;
    }
    const kopf = css.slice(i, kopfEnde);
    const ende = blockEnde(css, kopfEnde);
    const liste = selektoren(kopf);
    const falsch = liste.filter((s) => s.trim() && !beginntMit(s, id));
    if (falsch.length) {
      for (const s of falsch) f.selektoren.push(s.trim().replace(/\s+/g, " "));
      aus += liste.map((s) => (beginntMit(s, id) ? s : scopen(s, id))).join(",");
    } else {
      aus += kopf;
    }
    aus += css.slice(kopfEnde, ende);
    if (css[ende - 1] !== "}") aus += "}";
    i = ende;
  }
  return aus;
}

function keyframes(kopf, at, id, f) {
  const praefix = id.replace(/^karte-/, "") + "-";
  const m = /^(@[A-Za-z-]+\s+)(["']?)([^\s"'{]+)\2(\s*)$/.exec(kopf);
  if (!m || m[3].startsWith(praefix)) return kopf;
  const neu = praefix + m[3];
  f.keyframes.set(m[3], neu);
  return `${m[1]}${neu}${m[4]}`;
}

// Ersetzt umbenannte Keyframes dort, wo sie benutzt werden (animation, animation-name).
function keyframesNachziehen(css, umbenannt) {
  if (!umbenannt.size) return css;
  return css.replace(/(animation(?:-name)?\s*:)([^;{}]*)/gi, (_, prop, wert) => {
    let w = wert;
    for (const [alt, neu] of umbenannt) {
      const muster = new RegExp(`(^|[\\s,])${alt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s,!])`, "g");
      w = w.replace(muster, `$1${neu}`);
    }
    return prop + w;
  });
}

function fixedRaus(css, f) {
  return css.replace(/(position\s*:\s*)fixed\b/gi, (_, p) => {
    f.fixed++;
    return p + "absolute";
  });
}

// CSS aus einem <style> der Karte prüfen und reparieren.
export function cssPruefen(css, id) {
  const f = { selektoren: [], keyframes: new Map(), importe: 0, fixed: 0, reste: false };
  let aus = regeln(css, id, f);
  aus = keyframesNachziehen(aus, f.keyframes);
  aus = fixedRaus(aus, f);
  return { css: aus, funde: f };
}

const kurz = (s, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// Prüft eine aufgeräumte Karte. `roh` ist der Inhalt der Datei vor dem Aufräumen (für die Meldung
// über Skripte), `name` der Dateiname ohne .html. Gibt { html, meldungen } zurück; jede Meldung ist
// { art: "repariert" | "hinweis", text }.
export function kartePruefen(html, name, roh = html) {
  const meldungen = [];
  const melden = (art, text) => meldungen.push({ art, text });
  const soll = "karte-" + name;

  const artikel = /<article\b[^>]*?\bid\s*=\s*(["']?)([^"'\s>]*)\1/i.exec(html);
  const id = artikel ? artikel[2] : "";
  if (!artikel) melden("hinweis", `Kein <article id="${soll}"> gefunden.`);
  else if (id !== soll) melden("hinweis", `Die id heißt „${id}“, erwartet ist „${soll}“ (wie der Dateiname).`);
  const scope = id || soll;

  if (/<script\b/i.test(roh)) melden("repariert", "<script> entfernt. Skripte sind auf der Wand nicht erlaubt.");

  // Jedes <style> prüfen. In SVG steht CSS manchmal ohne <style>-Rohtext, das ist hier egal:
  // gesucht wird nur der Text zwischen <style> und </style>.
  const f = { selektoren: [], keyframes: new Map(), importe: 0, fixed: 0, reste: false };
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_, auf, css, zu) => {
    const r = cssPruefen(css, scope);
    f.selektoren.push(...r.funde.selektoren);
    for (const [a, n] of r.funde.keyframes) f.keyframes.set(a, n);
    f.importe += r.funde.importe;
    f.fixed += r.funde.fixed;
    f.reste ||= r.funde.reste;
    return auf + r.css + zu;
  });

  // Inline-Styles: nur position: fixed ist gefährlich, alles andere wirkt nur auf das Element selbst.
  html = html.replace(/(\sstyle\s*=\s*)(["'])([^"']*)\2/gi, (alles, a, q, wert) => {
    const neu = fixedRaus(wert, f);
    return neu === wert ? alles : a + q + neu + q;
  });

  if (f.selektoren.length) {
    const beispiele = [...new Set(f.selektoren)].slice(0, 3).map((s) => `„${kurz(s, 40)}“`).join(", ");
    const mehr = f.selektoren.length > 3 ? ` und ${f.selektoren.length - 3} weitere` : "";
    melden("repariert", `${f.selektoren.length} CSS-Selektor(en) ohne #${scope} vorn: ${beispiele}${mehr}. Sie wirken jetzt nur noch in dieser Karte.`);
  }
  if (f.keyframes.size) {
    const liste = [...f.keyframes].map(([a, n]) => `${a} → ${n}`).join(", ");
    melden("repariert", `@keyframes ohne Präfix umbenannt: ${kurz(liste, 120)}.`);
  }
  if (f.importe) melden("repariert", "@import entfernt. Fremde Dateien dürfen nicht geladen werden.");
  if (f.fixed) melden("repariert", "position: fixed durch position: absolute ersetzt, damit die Karte nicht über der Wand schwebt.");
  if (f.reste) melden("repariert", "Unvollständiges CSS am Ende des <style> entfernt.");

  // Links nur mit https:// (Anker im selben Dokument und mailto: sind in Ordnung).
  const links = [...html.matchAll(/<a\b[^>]*?\shref\s*=\s*(["']?)([^"'\s>]*)\1/gi)].map((m) => m[2]);
  const unsicher = links.filter((h) => h && !/^(https:\/\/|#|mailto:)/i.test(h));
  if (unsicher.length) melden("hinweis", `Link ohne https://: ${unsicher.slice(0, 2).map((h) => `„${kurz(h, 50)}“`).join(", ")}.`);

  // Bilder und Schriften von fremden Servern blockiert die Content-Security-Policy ohnehin.
  // Melden, damit klar ist, warum sie nicht erscheinen.
  const fremd = /(?:\ssrc\s*=\s*["']?|url\(\s*["']?)(https?:)?\/\//i;
  if (fremd.test(html)) melden("hinweis", "Bild, Schrift oder Datei von einem fremden Server: wird nicht geladen.");

  return { html, meldungen };
}

// Prüft, ob mehrere Karten dieselbe id haben. Bekommt [{ name, html }], gibt Meldungen pro Name zurück.
export function doppelteIds(karten) {
  const nachId = new Map();
  for (const k of karten) {
    const m = /<article\b[^>]*?\bid\s*=\s*(["']?)([^"'\s>]*)\1/i.exec(k.html);
    if (!m) continue;
    if (!nachId.has(m[2])) nachId.set(m[2], []);
    nachId.get(m[2]).push(k.name);
  }
  const aus = new Map();
  for (const [id, namen] of nachId) {
    if (namen.length < 2) continue;
    for (const n of namen) {
      const andere = namen.filter((x) => x !== n).map((x) => `${x}.html`).join(", ");
      aus.set(n, { art: "hinweis", text: `Die id „${id}“ steht auch in ${andere}. Die Karten stören sich gegenseitig.` });
    }
  }
  return aus;
}
