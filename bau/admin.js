// Admin-Bereich der Wand (/admin/). Spricht nur mit api/admin/ auf derselben Domain.
// Anmeldung: Adresse eingeben, Code aus der Mail eingeben. Die Sitzung steckt in HttpOnly-Cookies,
// dieses Skript sieht sie nie. Alles, was aus Daten kommt, wird als Text eingesetzt, nie als HTML,
// außer in der Vorschau, und die läuft durch dieselbe Bereinigung wie auf dem Server.
import { aufraeumen, GRENZE } from "/admin/aufraeumen.js";

const $ = (id) => document.getElementById(id);
const KARTE = /^[a-z0-9][a-z0-9-]{0,59}$/;
const AKTIONEN = {
  eingestellt: "eingestellt",
  verschoben: "verschoben",
  hervorgehoben: "hervorgehoben",
  nicht_mehr_hervorgehoben: "nicht mehr hervorgehoben",
  geloescht: "gelöscht (ausgeblendet)",
  wiederhergestellt: "wiederhergestellt",
  kachel_angelegt: "Kachel angelegt",
  kachel_geaendert: "Kachel geändert",
  entfernt: "entfernt",
};

const zustand = {
  email: "",
  dateiKarten: new Set(), // Namen der Karten aus karten/*.html
  liste: [], // [{ karte, titel, quelle: "datei"|"admin", hervor, weg, html }]
  reihenfolgeGeaendert: false,
  bearbeite: null, // Name der Admin-Kachel im Editor, sonst null
  vorlageUnberuehrt: true,
};

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------
async function api(pfad, { methode = "GET", daten } = {}) {
  let r;
  try {
    r = await fetch(pfad, {
      method: methode,
      headers: daten ? { "content-type": "application/json" } : {},
      body: daten ? JSON.stringify(daten) : undefined,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    return { status: 0, ok: false, daten: { fehler: "Keine Verbindung" } };
  }
  let d = {};
  try {
    d = await r.json();
  } catch {
    // z. B. die Seite mit dem Gruppen-Code statt JSON
  }
  return { status: r.status, ok: r.ok, daten: d || {} };
}

function melden(text, istFehler = false, wo = "meldung") {
  const el = $(wo);
  el.textContent = text;
  el.classList.toggle("fehler", istFehler);
}

function knopf(text, beschriftung, klick, extra = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "klein" + (extra.klasse ? " " + extra.klasse : "");
  b.textContent = text;
  b.setAttribute("aria-label", beschriftung);
  b.title = beschriftung;
  if (extra.gedrueckt !== undefined) b.setAttribute("aria-pressed", String(extra.gedrueckt));
  if (extra.aus) b.disabled = true;
  b.addEventListener("click", klick);
  return b;
}

// Wie api/_lib/karten.mjs: Inhalt aufräumen, dann in <article id="karte-…"> einpacken.
function kachelBauen(karte, roh) {
  let inhalt = String(roh).trim();
  const aussen = /^<article\b[^>]*>([\s\S]*)<\/article\s*>$/i.exec(inhalt);
  if (aussen) inhalt = aussen[1];
  const gewickelt = `<article id="karte-${karte}">\n${aufraeumen(inhalt).trim()}\n</article>`;
  if (gewickelt.length > GRENZE) throw new RangeError(`${gewickelt.length} von höchstens ${GRENZE} Zeichen`);
  return aufraeumen(gewickelt);
}

function titelAusHtml(html, ersatz) {
  const d = new DOMParser().parseFromString("<!doctype html><body>" + (html || ""), "text/html");
  const h = d.querySelector("h2");
  return (h && h.textContent.trim()) || ersatz;
}

const vorlage = (name) => `<style>
  #karte-${name} {
    background: linear-gradient(135deg, #0A3A52, #28A1D7);
  }
  #karte-${name} h2 { color: #FFBD59; }
</style>
<p class="rolle">Rolle</p>
<h2>Titel</h2>
<p>Was hier steht …</p>`;

// ---------------------------------------------------------------------------
// Anmeldung
// ---------------------------------------------------------------------------
function zeigeAnmeldung(hinweis = "", istFehler = false) {
  $("admin").hidden = true;
  $("abmelden").hidden = true;
  $("wer-email").textContent = "";
  $("anmeldung").hidden = false;
  $("form-email").hidden = false;
  $("form-code").hidden = true;
  melden(hinweis, istFehler, "anmeldung-meldung");
  $("email").focus();
}

$("form-email").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("email").value.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return melden("Bitte eine gültige E-Mail-Adresse eingeben.", true, "anmeldung-meldung");
  const knopfEl = e.submitter || $("form-email").querySelector("button");
  knopfEl.disabled = true;
  const r = await api("/api/admin/anmelden", { methode: "POST", daten: { email } });
  knopfEl.disabled = false;
  if (!r.ok) return melden(r.daten.fehler || "Das hat nicht geklappt.", true, "anmeldung-meldung");
  $("code-an").textContent = email;
  $("form-email").hidden = true;
  $("form-code").hidden = false;
  melden(r.daten.hinweis || "", false, "anmeldung-meldung");
  $("code").value = "";
  $("code").focus();
});

$("andere-adresse").addEventListener("click", () => zeigeAnmeldung());

$("form-code").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("email").value.trim().toLowerCase();
  const code = $("code").value.replace(/\s+/g, "");
  if (!/^\d{6,10}$/.test(code)) return melden("Der Code besteht aus Ziffern.", true, "anmeldung-meldung");
  const knopfEl = e.submitter || $("form-code").querySelector("button[type=submit]");
  knopfEl.disabled = true;
  const r = await api("/api/admin/code", { methode: "POST", daten: { email, code } });
  knopfEl.disabled = false;
  if (!r.ok) return melden(r.daten.fehler || "Das hat nicht geklappt.", true, "anmeldung-meldung");
  await zeigeAdmin(r.daten.email);
});

$("abmelden").addEventListener("click", async () => {
  await api("/api/admin/abmelden", { methode: "POST", daten: {} });
  zeigeAnmeldung("Du bist abgemeldet.");
});

// ---------------------------------------------------------------------------
// Kacheln laden und anzeigen
// ---------------------------------------------------------------------------
async function zeigeAdmin(email) {
  zustand.email = email;
  $("anmeldung").hidden = true;
  $("admin").hidden = false;
  $("abmelden").hidden = false;
  $("wer-email").textContent = email;
  editorNeu();
  await laden();
}

function abgemeldet(r) {
  if (r.status === 401 || r.status === 403) {
    zeigeAnmeldung(r.daten.fehler || "Bitte neu anmelden.", true);
    return true;
  }
  return false;
}

async function laden() {
  const [seite, r] = await Promise.all([
    fetch("/?t=" + Date.now(), { cache: "no-store", credentials: "same-origin" })
      .then((x) => (x.ok ? x.text() : ""))
      .catch(() => ""),
    api("/api/admin/karten"),
  ]);
  if (abgemeldet(r)) return;
  if (!r.ok) return melden(r.daten.fehler || "Daten konnten nicht geladen werden.", true);

  // Karten aus karten/*.html, so wie die Wand gebaut wurde.
  const doc = new DOMParser().parseFromString(seite, "text/html");
  // Karten mit ungültigem oder doppeltem Namen (z. B. id="karte-Anna" oder kopiert und nicht
  // umbenannt) lassen sich nicht verwalten. Sie bleiben, wo sie sind, und werden gemeldet,
  // statt das Speichern für alle anderen zu blockieren.
  const datei = [];
  const unbrauchbar = [];
  for (const a of doc.querySelectorAll("#wand > article[id^='karte-']")) {
    const karte = a.id.slice(6);
    if (!KARTE.test(karte) || datei.some((d) => d.karte === karte)) {
      unbrauchbar.push(a.id);
      continue;
    }
    const h = a.querySelector("h2");
    datei.push({ karte, titel: (h && h.textContent.trim()) || karte, quelle: "datei" });
  }
  zustand.dateiKarten = new Set(datei.map((d) => d.karte));
  const zeilen = new Map((r.daten.karten || []).map((z) => [z.karte, z]));

  const eintraege = [...datei];
  for (const z of zeilen.values()) {
    if (z.html && !zustand.dateiKarten.has(z.karte)) {
      eintraege.push({ karte: z.karte, titel: titelAusHtml(z.html, z.karte), quelle: "admin", html: z.html });
    }
  }
  // Dieselbe Reihenfolge wie auf der Wand (bau/wand.js): erst sortierte, dann die übrigen.
  const mitPos = eintraege.map((e, i) => {
    const z = zeilen.get(e.karte) || {};
    e.hervor = z.hervorgehoben === true;
    e.weg = z.geloescht === true;
    return { e, i, pos: Number.isInteger(z.position) ? z.position : null };
  });
  mitPos.sort((x, y) => {
    if (x.pos !== null && y.pos !== null) return x.pos - y.pos || x.i - y.i;
    if (x.pos !== null) return -1;
    if (y.pos !== null) return 1;
    return x.i - y.i;
  });
  zustand.liste = mitPos.map((m) => m.e);
  zustand.reihenfolgeGeaendert = false;
  $("reihenfolge-speichern").disabled = true;
  listeZeigen();
  protokollZeigen(r.daten.protokoll || []);
  if (unbrauchbar.length) {
    melden(`Nicht verwaltbar (Name ungültig oder doppelt): ${unbrauchbar.join(", ")}. Bitte die Datei in karten/ korrigieren.`, true);
  }
}

function listeZeigen(fokus) {
  const ul = $("liste");
  ul.textContent = "";
  zustand.liste.forEach((e, i) => {
    const li = document.createElement("li");
    li.dataset.karte = e.karte;
    li.draggable = true;
    li.classList.toggle("weg", e.weg);
    li.classList.toggle("hervor", e.hervor);

    const griff = document.createElement("span");
    griff.className = "griff";
    griff.textContent = "⠿";
    griff.setAttribute("aria-hidden", "true");

    const name = document.createElement("div");
    name.className = "name";
    const b = document.createElement("b");
    b.textContent = e.titel;
    const s = document.createElement("small");
    s.textContent = e.quelle === "datei" ? `karten/${e.karte}.html` : `Admin-Kachel · ${e.karte}`;
    name.append(b, s);
    if (e.hervor) name.append(marke("hervorgehoben"));
    if (e.weg) name.append(marke("ausgeblendet"));

    const k = document.createElement("div");
    k.className = "knoepfe";
    k.append(
      knopf("↑", `${e.titel} nach oben`, () => verschieben(i, i - 1, "hoch"), { aus: i === 0, klasse: "hoch" }),
      knopf("↓", `${e.titel} nach unten`, () => verschieben(i, i + 1, "runter"), { aus: i === zustand.liste.length - 1, klasse: "runter" }),
      knopf("★", `${e.titel} hervorheben`, () => aendern(e, "hervorheben", { wert: !e.hervor }), { gedrueckt: e.hervor, aus: e.weg }),
    );
    if (e.quelle === "admin") k.append(knopf("Bearbeiten", `${e.titel} bearbeiten`, () => editorOeffnen(e)));
    k.append(
      e.weg
        ? knopf("Wiederherstellen", `${e.titel} wiederherstellen`, () => aendern(e, "wiederherstellen"))
        : knopf("Löschen", `${e.titel} löschen (ausblenden)`, () => aendern(e, "loeschen"), { klasse: "gefahr" }),
    );

    li.append(griff, name, k);
    ziehenErlauben(li);
    ul.append(li);
  });
  if (fokus) {
    const zeile = ul.querySelector(`li[data-karte="${CSS.escape(fokus.karte)}"]`);
    const ziel = zeile && zeile.querySelector(`button.${fokus.klasse}`);
    if (ziel && !ziel.disabled) ziel.focus();
    else if (zeile) zeile.querySelector("button").focus();
  }
}

function marke(text) {
  const m = document.createElement("span");
  m.className = "marke";
  m.textContent = text;
  return m;
}

// ---------------------------------------------------------------------------
// Verschieben (Knöpfe und Ziehen)
// ---------------------------------------------------------------------------
function verschieben(von, nach, klasse) {
  if (nach < 0 || nach >= zustand.liste.length || von === nach) return;
  const [e] = zustand.liste.splice(von, 1);
  zustand.liste.splice(nach, 0, e);
  zustand.reihenfolgeGeaendert = true;
  $("reihenfolge-speichern").disabled = false;
  melden("Reihenfolge geändert, noch nicht gespeichert.");
  listeZeigen(klasse ? { karte: e.karte, klasse } : null);
}

let gezogen = null;
function ziehenErlauben(li) {
  li.addEventListener("dragstart", (ev) => {
    gezogen = li.dataset.karte;
    li.classList.add("zieht");
    ev.dataTransfer.effectAllowed = "move";
    ev.dataTransfer.setData("text/plain", gezogen);
  });
  li.addEventListener("dragend", () => {
    gezogen = null;
    document.querySelectorAll("#liste li").forEach((x) => x.classList.remove("zieht", "ueber"));
  });
  li.addEventListener("dragover", (ev) => {
    if (!gezogen) return;
    ev.preventDefault();
    li.classList.add("ueber");
  });
  li.addEventListener("dragleave", () => li.classList.remove("ueber"));
  li.addEventListener("drop", (ev) => {
    ev.preventDefault();
    if (!gezogen || gezogen === li.dataset.karte) return;
    const von = zustand.liste.findIndex((e) => e.karte === gezogen);
    let nach = zustand.liste.findIndex((e) => e.karte === li.dataset.karte);
    const box = li.getBoundingClientRect();
    const untereHaelfte = ev.clientY > box.top + box.height / 2;
    if (untereHaelfte) nach += 1;
    if (von < nach) nach -= 1;
    verschieben(von, nach);
  });
}

$("reihenfolge-speichern").addEventListener("click", async () => {
  const r = await api("/api/admin/karten", {
    methode: "POST",
    daten: { aktion: "reihenfolge", karten: zustand.liste.map((e) => e.karte) },
  });
  if (abgemeldet(r)) return;
  if (!r.ok) return melden(r.daten.fehler || "Speichern hat nicht geklappt.", true);
  melden("Reihenfolge gespeichert. Die Wand übernimmt sie in wenigen Sekunden.");
  await laden();
});

// ---------------------------------------------------------------------------
// Hervorheben, löschen, wiederherstellen: sofort speichern
// ---------------------------------------------------------------------------
async function aendern(e, aktion, extra = {}) {
  if (zustand.reihenfolgeGeaendert && !confirm("Die geänderte Reihenfolge ist noch nicht gespeichert und geht verloren. Trotzdem fortfahren?")) return;
  const r = await api("/api/admin/karten", { methode: "POST", daten: { aktion, karte: e.karte, ...extra } });
  if (abgemeldet(r)) return;
  if (!r.ok) return melden(r.daten.fehler || "Das hat nicht geklappt.", true);
  const text = {
    hervorheben: extra.wert ? "hervorgehoben" : "nicht mehr hervorgehoben",
    loeschen: "ausgeblendet. Mit „Wiederherstellen“ holst Du sie zurück",
    wiederherstellen: "wiederhergestellt",
  }[aktion];
  melden(`„${e.titel}“ ${text}.`);
  await laden();
}

// ---------------------------------------------------------------------------
// Editor für eigene Kacheln
// ---------------------------------------------------------------------------
function editorNeu() {
  zustand.bearbeite = null;
  zustand.vorlageUnberuehrt = true;
  $("editor-titel").textContent = "Neue Kachel";
  $("editor-neu").hidden = true;
  $("kachel-name").readOnly = false;
  $("kachel-name").value = "";
  $("kachel-html").value = vorlage("name");
  vorschauZeigen();
}

function editorOeffnen(e) {
  zustand.bearbeite = e.karte;
  zustand.vorlageUnberuehrt = false;
  $("editor-titel").textContent = `Kachel bearbeiten: ${e.titel}`;
  $("editor-neu").hidden = false;
  $("kachel-name").readOnly = true;
  $("kachel-name").value = e.karte;
  // Ohne das äußere <article>, das setzt der Server selbst.
  const m = /^<article\b[^>]*>([\s\S]*)<\/article\s*>$/i.exec(String(e.html || "").trim());
  $("kachel-html").value = (m ? m[1] : e.html || "").trim();
  vorschauZeigen();
  $("kachel-html").focus();
}

$("editor-neu").addEventListener("click", editorNeu);

$("kachel-name").addEventListener("input", () => {
  const name = $("kachel-name").value.trim();
  if (zustand.vorlageUnberuehrt) $("kachel-html").value = vorlage(KARTE.test(name) ? name : "name");
  vorschauZeigen();
});

let warten;
$("kachel-html").addEventListener("input", () => {
  zustand.vorlageUnberuehrt = false;
  clearTimeout(warten);
  warten = setTimeout(vorschauZeigen, 250);
});

function vorschauZeigen() {
  const name = $("kachel-name").value.trim();
  const karte = KARTE.test(name) ? name : "name";
  $("hinweis-id").textContent = `#karte-${karte}`;
  // Eigener Schatten-Bereich: Das CSS der Kachel wirkt nur in der Vorschau, nicht auf die
  // Admin-Oberfläche (sonst könnte eine Kachel z. B. Knöpfe verstecken).
  const wirt = $("vorschau");
  const ziel = wirt.shadowRoot || wirt.attachShadow({ mode: "open" });
  ziel.textContent = "";
  const grundform = document.createElement("style");
  grundform.textContent = VORSCHAU_GRUNDFORM;
  ziel.append(grundform);
  try {
    const html = kachelBauen(karte, $("kachel-html").value);
    const el = new DOMParser().parseFromString("<!doctype html><body>" + html, "text/html").body.firstElementChild;
    if (el) ziel.append(document.importNode(el, true));
  } catch (e) {
    const p = document.createElement("p");
    p.textContent = e instanceof RangeError ? `Zu lang nach dem Aufräumen (${e.message}).` : "Diese Kachel lässt sich nicht aufräumen.";
    ziel.append(p);
  }
}

// Grundform wie auf der Wand (bau/rahmen.html), damit die Vorschau stimmt.
const VORSCHAU_GRUNDFORM = `
  :host { display: block; max-width: 360px; color: #fff; font: 16px/1.5 Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  * { box-sizing: border-box; }
  :host > article { position: relative; min-height: 190px; padding: 22px; border-radius: 18px; overflow: hidden;
    background: #0A3A52; border: 1px solid rgba(40,161,215,.3); }
  :host > article h2 { margin: 0 0 4px; font-size: 26px; }
  :host > article p { margin: 6px 0 0; line-height: 1.45; }
  :host > article a { color: inherit; }`;

$("form-kachel").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const karte = $("kachel-name").value.trim();
  const html = $("kachel-html").value;
  if (!KARTE.test(karte)) return melden("Name: nur a–z, 0–9 und Bindestrich, am Anfang kein Bindestrich.", true);
  if (!zustand.bearbeite && zustand.dateiKarten.has(karte)) {
    return melden(`„${karte}“ gehört schon einer Karte aus karten/. Bitte einen anderen Namen wählen.`, true);
  }
  if (!zustand.bearbeite && zustand.liste.some((e) => e.karte === karte)) {
    return melden(`Eine Kachel „${karte}“ gibt es schon. Zum Ändern dort auf „Bearbeiten“ klicken.`, true);
  }
  if (!html.trim()) return melden("Die Kachel ist leer.", true);
  const aktion = zustand.bearbeite ? "aendern" : "anlegen";
  const r = await api("/api/admin/karten", { methode: "POST", daten: { aktion, karte, html } });
  if (abgemeldet(r)) return;
  if (!r.ok) return melden(r.daten.fehler || "Speichern hat nicht geklappt.", true);
  melden(`Kachel „${karte}“ gespeichert. Sie erscheint in wenigen Sekunden auf der Wand.`);
  editorNeu();
  await laden();
});

// ---------------------------------------------------------------------------
// Protokoll
// ---------------------------------------------------------------------------
function protokollZeigen(eintraege) {
  const ul = $("protokoll");
  ul.textContent = "";
  if (!eintraege.length) {
    const li = document.createElement("li");
    li.textContent = "Noch keine Änderungen.";
    ul.append(li);
    return;
  }
  for (const p of eintraege) {
    const li = document.createElement("li");
    const t = document.createElement("time");
    t.dateTime = p.wann;
    t.textContent = new Date(p.wann).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" });
    const was = String(p.aktion || "")
      .split(",")
      .map((a) => AKTIONEN[a] || a)
      .join(", ");
    li.append(t, document.createTextNode(`${p.karte || "–"}: ${was} · ${p.wer || "unbekannt"}`));
    ul.append(li);
  }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
(async () => {
  const r = await api("/api/admin/ich");
  $("laden").hidden = true;
  if (r.ok) return zeigeAdmin(r.daten.email);
  if (r.status === 503) {
    zeigeAnmeldung(r.daten.fehler || "Der Admin-Bereich ist noch nicht eingerichtet.", true);
    $("form-email").querySelector("button").disabled = true;
    return;
  }
  zeigeAnmeldung();
})();
