// Einheiten- und Ablauftests für api/ (ohne Browser). Aufruf: node --test tests/
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { attrappeStarten, SCHLUESSEL, CODE } from "./hilfen/supabase-attrappe.mjs";
import { aktionUebersetzen, kachelBauen, fuerWand } from "../api/_lib/karten.mjs";
import { herkunftPruefen } from "../api/_lib/http.mjs";
import { cssPruefen, kartePruefen, doppelteIds } from "../bau/regelcheck.mjs";
import { aufraeumen } from "../bau/aufraeumen.mjs";
import fs from "node:fs";

const HOST = "https://wand.test";
let sb;
let zaehler = 0;

// Jedes Modul frisch laden, damit der Zwischenspeicher in api/wand.mjs nicht zwischen Tests hängt.
const laden = (pfad) => import(`${pfad}?n=${++zaehler}`);

function anfrage(pfad, { methode = "GET", daten, cookies = {}, origin = HOST, typ = "application/json" } = {}) {
  const kopf = new Headers();
  if (daten !== undefined) kopf.set("content-type", typ);
  if (origin) kopf.set("origin", origin);
  const c = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  if (c) kopf.set("cookie", c);
  return new Request(HOST + pfad, { method: methode, headers: kopf, body: daten === undefined ? undefined : JSON.stringify(daten) });
}

function cookiesAus(antwort) {
  const aus = {};
  for (const z of antwort.headers.getSetCookie()) {
    const [paar] = z.split(";");
    const i = paar.indexOf("=");
    aus[paar.slice(0, i)] = { wert: paar.slice(i + 1), zeile: z };
  }
  return aus;
}

async function anmelden(email = "admin@beispiel.de") {
  sb.letzteMail.delete(email); // das 60-Sekunden-Limit des Nachbaus gilt hier nicht
  const code = await laden("../api/admin/code.mjs");
  await (await laden("../api/admin/anmelden.mjs")).POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email } }));
  const r = await code.POST(anfrage("/api/admin/code", { methode: "POST", daten: { email, code: CODE } }));
  const c = cookiesAus(r);
  return { antwort: r, cookies: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.wert])) };
}

before(async () => {
  sb = await attrappeStarten({ konten: ["admin@beispiel.de", "fremd@beispiel.de"], admins: ["admin@beispiel.de"] });
});
after(() => sb.stoppen());
beforeEach(() => {
  process.env.SUPABASE_URL = sb.url;
  process.env.SUPABASE_ANON_KEY = SCHLUESSEL;
  sb.zeilen.clear();
  sb.letzteMail.clear();
  sb.tokenGueltigSek = 3600;
  sb.reaktionen.clear();
  sb.reaktionenEingerichtet = true;
  sb.grenzeProGeraet = 300;
});

// ---------------------------------------------------------------------------
test("kachelBauen: Skripte, Ereignisse und javascript:-Links fallen weg, id kommt vom Server", () => {
  const html = kachelBauen(
    "neu",
    `<article id="karte-niklas"><style>#karte-neu{color:red}</style><h2 onclick="alert(1)">Hi</h2>
     <script>alert(1)</script><a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)></article>`,
  );
  assert.match(html, /^<article id="karte-neu">/);
  assert.doesNotMatch(html, /script|onclick|onerror|javascript:/i);
  assert.match(html, /<style>#karte-neu\{color:red\}<\/style>/);
});

test("kachelBauen: eingeschmuggeltes </article> schließt die Karte nicht vorzeitig", () => {
  const html = kachelBauen("neu", `<h2>A</h2></article><div id="draussen">B</div>`);
  assert.equal((html.match(/<\/article>/g) || []).length, 1);
  assert.ok(html.trim().endsWith("</article>"));
  assert.ok(html.indexOf('id="draussen"') < html.lastIndexOf("</article>"));
});

test("Bereinigung: <style>/<title> in SVG und MathML sind kein Rohtext (Review-Befund)", () => {
  for (const roh of [
    "<svg><style><img src=x onerror=alert(1)></style></svg>",
    "<svg><title><a href=javascript:alert(1)>x</a></title></svg>",
    "<math><style></main><div onclick=x>y</div></style></math>",
  ]) {
    const html = kachelBauen("neu", roh);
    assert.doesNotMatch(html, /onerror|onclick|javascript:|<\/main>/i, roh);
  }
  // Echtes CSS in SVG bleibt erhalten.
  assert.match(kachelBauen("neu", "<svg><style>.a{fill:red}</style></svg>"), /<style>\.a\{fill:red\}<\/style>/);
});

test("kachelBauen: wird die Kachel beim Aufräumen zu lang, kommt eine klare Ablehnung statt Abschneiden", () => {
  assert.throws(() => kachelBauen("neu", "<div>".repeat(3000)), RangeError);
  const fast = "<h2>x</h2>" + "a".repeat(19960) + "ENDE";
  assert.throws(() => kachelBauen("neu", fast), RangeError);
  const f = aktionUebersetzen({ aktion: "anlegen", karte: "neu", html: "<div>".repeat(3000) }).fehler;
  assert.match(f, /zu lang/);
  assert.match(kachelBauen("neu", "<h2>x</h2>" + "a".repeat(19000) + "ENDE"), /ENDE/);
});

test("aktionUebersetzen: gültige und ungültige Eingaben", () => {
  assert.deepEqual(aktionUebersetzen({ aktion: "reihenfolge", karten: ["b", "a"] }).zeilen, [
    { karte: "b", position: 10 },
    { karte: "a", position: 20 },
  ]);
  assert.deepEqual(aktionUebersetzen({ aktion: "loeschen", karte: "anna" }).zeilen, [{ karte: "anna", geloescht: true }]);
  assert.ok(aktionUebersetzen({ aktion: "reihenfolge", karten: ["a", "a"] }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "reihenfolge", karten: [] }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "reihenfolge", karten: ["Ä"] }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "loeschen", karte: "../x" }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "loeschen", karte: "-x" }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "hervorheben", karte: "a", wert: "ja" }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "anlegen", karte: "a", html: "" }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "aendern", karte: "a", html: "x".repeat(20001) }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "drop table" }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "speichern", karte: "a", html: "<h2>x</h2>" }).fehler);
  assert.ok(aktionUebersetzen({ aktion: "anlegen", karte: "ümlaut", html: "<h2>x</h2>" }).fehler);
});

test("fuerWand: ausgeblendete Kacheln ohne HTML, HTML wird erneut aufgeräumt", () => {
  const aus = fuerWand([
    { karte: "a", position: 10, hervorgehoben: true, geloescht: false, html: "<script>x</script><h2>A</h2>" },
    { karte: "b", position: null, hervorgehoben: false, geloescht: true, html: "<h2>B</h2>" },
  ]);
  assert.equal(aus[0].html.includes("script"), false);
  assert.match(aus[0].html, /^<article id="karte-a">/);
  assert.equal(aus[1].html, undefined);
});

test("herkunftPruefen: nur JSON von der eigenen Seite", () => {
  const r = (kopf) => herkunftPruefen(new Request(HOST + "/api/admin/x", { method: "POST", headers: kopf, body: "{}" }));
  assert.equal(r({ "content-type": "application/json", origin: HOST }), null);
  assert.equal(r({ "content-type": "application/json", "sec-fetch-site": "same-origin" }), null);
  assert.ok(r({ "content-type": "application/json", origin: "https://boese.test" }));
  assert.ok(r({ "content-type": "text/plain", origin: HOST }));
  assert.ok(r({ "content-type": "application/x-www-form-urlencoded", origin: HOST }));
  assert.ok(r({ "content-type": "application/json", "sec-fetch-site": "cross-site" }));
  assert.ok(r({ "content-type": "application/json" }));
});

// ---------------------------------------------------------------------------
test("ohne Supabase-Variablen: Wand inaktiv, Admin meldet 503", async () => {
  delete process.env.SUPABASE_URL;
  const w = await (await laden("../api/wand.mjs")).GET(anfrage("/api/wand"));
  assert.deepEqual(await w.json(), { aktiv: false });
  const a = await (await laden("../api/admin/anmelden.mjs")).POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email: "a@b.de" } }));
  assert.equal(a.status, 503);
  const i = await (await laden("../api/admin/ich.mjs")).GET(anfrage("/api/admin/ich"));
  assert.equal(i.status, 503);
});

test("Supabase-URL mit http (außer localhost) wird abgelehnt", async () => {
  process.env.SUPABASE_URL = "http://boese.test";
  const w = await (await laden("../api/wand.mjs")).GET(anfrage("/api/wand"));
  assert.deepEqual(await w.json(), { aktiv: false });
});

test("anmelden: gleiche Antwort für bekannte und unbekannte Adressen, kein Konto wird angelegt", async () => {
  const { POST } = await laden("../api/admin/anmelden.mjs");
  const a = await POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email: "Admin@Beispiel.de" } }));
  const b = await POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email: "niemand@beispiel.de" } }));
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.deepEqual(await a.json(), await b.json());
  assert.ok(sb.mails.includes("admin@beispiel.de"));
  assert.ok(!sb.mails.includes("niemand@beispiel.de"));
});

test("anmelden: Wartelimit bei bekannten Adressen wird nicht verraten (Review-Befund)", async () => {
  const { POST } = await laden("../api/admin/anmelden.mjs");
  const schicke = (email) => POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email } }));
  sb.letzteMail.clear();
  await schicke("fremd@beispiel.de");
  const zweite = await schicke("fremd@beispiel.de"); // Supabase-Nachbau antwortet hier 429
  const unbekannt = await schicke("niemand@beispiel.de");
  assert.equal(zweite.status, 200);
  assert.deepEqual(await zweite.json(), await unbekannt.json());
  sb.letzteMail.clear();
});

test("anmelden: ungültige Adresse, fremde Herkunft, Formular statt JSON", async () => {
  const { POST } = await laden("../api/admin/anmelden.mjs");
  assert.equal((await POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email: "kein-at" } }))).status, 400);
  assert.equal((await POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email: "a@b.de" }, origin: "https://boese.test" }))).status, 403);
  assert.equal((await POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email: "a@b.de" }, typ: "text/plain" }))).status, 403);
  const kaputt = new Request(HOST + "/api/admin/anmelden", { method: "POST", headers: { "content-type": "application/json", origin: HOST }, body: "{kaputt" });
  assert.equal((await POST(kaputt)).status, 400);
});

test("code: falscher Code 401, richtiger Code aber kein Admin 403, Admin bekommt sichere Cookies", async () => {
  const { POST } = await laden("../api/admin/code.mjs");
  await (await laden("../api/admin/anmelden.mjs")).POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email: "admin@beispiel.de" } }));
  const falsch = await POST(anfrage("/api/admin/code", { methode: "POST", daten: { email: "admin@beispiel.de", code: "000000" } }));
  assert.equal(falsch.status, 401);
  assert.equal(falsch.headers.getSetCookie().length, 0);

  await (await laden("../api/admin/anmelden.mjs")).POST(anfrage("/api/admin/anmelden", { methode: "POST", daten: { email: "fremd@beispiel.de" } }));
  const fremd = await POST(anfrage("/api/admin/code", { methode: "POST", daten: { email: "fremd@beispiel.de", code: CODE } }));
  assert.equal(fremd.status, 403);
  assert.equal(fremd.headers.getSetCookie().length, 0);

  const { antwort } = await anmelden();
  assert.equal(antwort.status, 200);
  const c = cookiesAus(antwort);
  for (const name of ["__Secure-wand_admin_a", "__Secure-wand_admin_r"]) {
    assert.ok(c[name], name);
    for (const teil of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/api/admin"]) assert.ok(c[name].zeile.includes(teil), `${name}: ${teil}`);
  }
  assert.deepEqual(await antwort.json(), { email: "admin@beispiel.de" });
});

test("ich: ohne Cookies 401, mit Cookies E-Mail, abgelaufenes Token wird erneuert", async () => {
  const { GET } = await laden("../api/admin/ich.mjs");
  assert.equal((await GET(anfrage("/api/admin/ich"))).status, 401);
  assert.equal((await GET(anfrage("/api/admin/ich", { cookies: { "__Secure-wand_admin_a": "x.y.z<script>", "__Secure-wand_admin_r": "abc" } }))).status, 401);

  const { cookies } = await anmelden();
  const ok = await GET(anfrage("/api/admin/ich", { cookies }));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.getSetCookie().length, 0);

  sb.tokenGueltigSek = 30; // läuft in weniger als 60 Sekunden ab: wird erneuert
  const kurz = await anmelden();
  const erneuert = await GET(anfrage("/api/admin/ich", { cookies: kurz.cookies }));
  assert.equal(erneuert.status, 200);
  const neu = cookiesAus(erneuert);
  assert.ok(neu["__Secure-wand_admin_a"].wert && neu["__Secure-wand_admin_a"].wert !== kurz.cookies["__Secure-wand_admin_a"]);
  // Das alte Erneuerungs-Token ist verbraucht.
  sb.tokenGueltigSek = 3600;
  const nochmal = await GET(anfrage("/api/admin/ich", { cookies: kurz.cookies }));
  assert.equal(nochmal.status, 401);
});

test("ich: wer aus admins entfernt wird, verliert den Zugang sofort", async () => {
  const { cookies } = await anmelden();
  sb.admins.delete("admin@beispiel.de");
  try {
    const r = await (await laden("../api/admin/ich.mjs")).GET(anfrage("/api/admin/ich", { cookies }));
    assert.equal(r.status, 403);
    assert.ok(cookiesAus(r)["__Secure-wand_admin_a"].zeile.includes("Max-Age=0"));
  } finally {
    sb.admins.add("admin@beispiel.de");
  }
});

test("karten: alle Aktionen landen in Supabase und auf der Wand", async () => {
  const { cookies } = await anmelden();
  const { POST, GET } = await laden("../api/admin/karten.mjs");
  const schicke = (daten) => POST(anfrage("/api/admin/karten", { methode: "POST", daten, cookies }));

  assert.equal((await schicke({ aktion: "reihenfolge", karten: ["ben", "anna"] })).status, 200);
  assert.equal((await schicke({ aktion: "hervorheben", karte: "anna", wert: true })).status, 200);
  assert.equal((await schicke({ aktion: "loeschen", karte: "ben" })).status, 200);
  assert.equal((await schicke({ aktion: "anlegen", karte: "neu", html: "<h2>Neu</h2><script>x</script>" })).status, 200);
  assert.equal((await schicke({ aktion: "anlegen", karte: "neu2", html: "" })).status, 400);

  assert.equal(sb.zeilen.get("ben").geloescht, true);
  assert.equal(sb.zeilen.get("anna").hervorgehoben, true);
  assert.equal(sb.zeilen.get("anna").position, 20);
  assert.doesNotMatch(sb.zeilen.get("neu").html, /script/);

  const liste = await (await GET(anfrage("/api/admin/karten", { cookies }))).json();
  assert.equal(liste.karten.length, 3);
  assert.ok(liste.protokoll.length >= 4);

  const wand = await (await (await laden("../api/wand.mjs")).GET(anfrage("/api/wand"))).json();
  assert.equal(wand.aktiv, true);
  const neu = wand.karten.find((k) => k.karte === "neu");
  assert.match(neu.html, /^<article id="karte-neu">/);
  assert.equal(wand.karten.find((k) => k.karte === "ben").geloescht, true);
});

test("karten: anlegen nur mit freiem Namen, ändern nur bei Admin-Kacheln (Review-Befund)", async () => {
  const { cookies } = await anmelden();
  const { POST } = await laden("../api/admin/karten.mjs");
  const schicke = (daten) => POST(anfrage("/api/admin/karten", { methode: "POST", daten, cookies }));
  assert.equal((await schicke({ aktion: "anlegen", karte: "info", html: "<h2>A</h2>" })).status, 200);
  assert.equal((await schicke({ aktion: "anlegen", karte: "info", html: "<h2>B</h2>" })).status, 409);
  assert.match(sb.zeilen.get("info").html, /<h2>A<\/h2>/);
  assert.equal((await schicke({ aktion: "aendern", karte: "info", html: "<h2>C</h2>" })).status, 200);
  assert.match(sb.zeilen.get("info").html, /<h2>C<\/h2>/);
  // Eine Karte aus karten/ (nur Reihenfolge gespeichert, kein HTML) lässt sich nicht überschreiben.
  await schicke({ aktion: "reihenfolge", karten: ["anna"] });
  assert.equal((await schicke({ aktion: "aendern", karte: "anna", html: "<h2>X</h2>" })).status, 404);
  assert.equal((await schicke({ aktion: "anlegen", karte: "anna", html: "<h2>X</h2>" })).status, 409);
  assert.equal(sb.zeilen.get("anna").html, null);
  assert.equal((await schicke({ aktion: "aendern", karte: "gibtsnicht", html: "<h2>X</h2>" })).status, 404);
});

test("karten: ohne Sitzung 401, als Nicht-Admin 403, fremde Herkunft 403", async () => {
  const { POST, GET } = await laden("../api/admin/karten.mjs");
  const daten = { aktion: "loeschen", karte: "anna" };
  assert.equal((await POST(anfrage("/api/admin/karten", { methode: "POST", daten }))).status, 401);
  assert.equal((await GET(anfrage("/api/admin/karten"))).status, 401);
  const { cookies } = await anmelden();
  assert.equal((await POST(anfrage("/api/admin/karten", { methode: "POST", daten, cookies, origin: "https://boese.test" }))).status, 403);
  sb.admins.delete("admin@beispiel.de");
  try {
    assert.equal((await POST(anfrage("/api/admin/karten", { methode: "POST", daten, cookies }))).status, 403);
  } finally {
    sb.admins.add("admin@beispiel.de");
  }
  assert.equal(sb.zeilen.size, 0);
});

test("abmelden: Cookies weg und Erneuerungs-Token ungültig", async () => {
  const { cookies } = await anmelden();
  const r = await (await laden("../api/admin/abmelden.mjs")).POST(anfrage("/api/admin/abmelden", { methode: "POST", daten: {}, cookies }));
  assert.equal(r.status, 200);
  assert.ok(cookiesAus(r)["__Secure-wand_admin_r"].zeile.includes("Max-Age=0"));
  assert.ok(![...sb.erneuern.keys()].includes(cookies["__Secure-wand_admin_r"]));
});

test("abmelden mit abgelaufenem Token macht das Erneuerungs-Token trotzdem ungültig (Review-Befund)", async () => {
  const { cookies } = await anmelden();
  // Zugriffs-Token durch ein abgelaufenes ersetzen, wie nach einer Stunde Pause.
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  cookies["__Secure-wand_admin_a"] = `${b64({ alg: "HS256" })}.${b64({ email: "admin@beispiel.de", exp: Math.floor(Date.now() / 1000) - 60 })}.abgelaufen`;
  const erneuern = cookies["__Secure-wand_admin_r"];
  assert.ok(sb.erneuern.has(erneuern));
  const r = await (await laden("../api/admin/abmelden.mjs")).POST(anfrage("/api/admin/abmelden", { methode: "POST", daten: {}, cookies }));
  assert.equal(r.status, 200);
  assert.equal([...sb.erneuern.values()].includes("admin@beispiel.de"), false);
});

test("wand: Supabase nicht erreichbar gibt 503 statt Absturz", async () => {
  process.env.SUPABASE_URL = "http://127.0.0.1:1";
  const r = await (await laden("../api/wand.mjs")).GET(anfrage("/api/wand"));
  assert.equal(r.status, 503);
});

// ---------------------------------------------------------------------------
// Regel-Check (bau/regelcheck.mjs)
test("Regel-Check: alle Karten in karten/ bleiben unverändert, wenn sie regelkonform sind", () => {
  for (const f of fs.readdirSync(new URL("../karten/", import.meta.url))) {
    if (!f.endsWith(".html")) continue;
    const roh = fs.readFileSync(new URL(`../karten/${f}`, import.meta.url), "utf8");
    const t = aufraeumen(roh);
    const r = kartePruefen(t, f.slice(0, -5), roh);
    // Was gemeldet wird, muss auch repariert sein; ohne Meldung bleibt die Karte Byte für Byte gleich.
    if (!r.meldungen.some((m) => m.art === "repariert")) assert.equal(r.html, t, f);
  }
});

test("Regel-Check: Selektoren ohne #karte-<name> wirken nur noch in der Karte", () => {
  const { css, funde } = cssPruefen(
    `body{background:pink} body.dunkel{a:1} html body .x,:root{--a:1} h2, #karte-anna p{color:red}
     #karte-annabell p{x:1} * {margin:0} @media (max-width:600px){.rolle{display:none} #karte-anna{padding:0}}
     #karte-anna a[href*="}"]{color:blue} #karte-anna::after{content:"a{b}"}`,
    "karte-anna",
  );
  assert.match(css, /#karte-anna\{background:pink\}/);
  assert.match(css, /#karte-anna\.dunkel\{a:1\}/);
  assert.match(css, /#karte-anna \.x,#karte-anna\{--a:1\}/);
  assert.match(css, /#karte-anna h2, #karte-anna p\{color:red\}/);
  assert.match(css, /#karte-anna #karte-annabell p\{x:1\}/);
  assert.match(css, /#karte-anna \* \{margin:0\}/);
  assert.match(css, /@media \(max-width:600px\)\{#karte-anna \.rolle\{display:none\} #karte-anna\{padding:0\}\}/);
  assert.match(css, /#karte-anna a\[href\*="\}"\]\{color:blue\} #karte-anna::after\{content:"a\{b\}"\}/);
  assert.equal(funde.selektoren.length, 8);
});

test("Regel-Check: Keyframes bekommen den Namen als Präfix, @import und position: fixed fallen weg", () => {
  const { css, funde } = cssPruefen(
    `@import url(https://fonts.example/x.css);
     #karte-anna{animation: wackeln 2s infinite, anna-ok 1s; position : fixed}
     #karte-anna h2{animation-name:wackeln}
     @keyframes wackeln{to{transform:rotate(3deg)}} @keyframes anna-ok{50%{opacity:.5}}`,
    "karte-anna",
  );
  assert.doesNotMatch(css, /@import/);
  assert.match(css, /animation: anna-wackeln 2s infinite, anna-ok 1s; position : absolute/);
  assert.match(css, /animation-name:anna-wackeln/);
  assert.match(css, /@keyframes anna-wackeln\{/);
  assert.match(css, /@keyframes anna-ok\{/);
  assert.equal(funde.importe, 1);
  assert.equal(funde.fixed, 1);
});

test("Regel-Check: Meldungen für Skripte, falsche id, http-Links, fremde Bilder und doppelte ids", () => {
  const roh = `<article id="karte-bob"><style>h2{color:red}</style><h2 style="position:fixed">A</h2>
    <a href="http://beispiel.de">x</a><img src="https://example.com/a.png"><script>alert(1)</script></article>`;
  const r = kartePruefen(aufraeumen(roh), "anna", roh);
  const texte = r.meldungen.map((m) => m.text).join("\n");
  assert.match(texte, /<script> entfernt/);
  assert.match(texte, /„karte-bob“, erwartet ist „karte-anna“/);
  assert.match(texte, /Link ohne https:\/\//);
  assert.match(texte, /fremden Server/);
  assert.match(texte, /position: fixed/);
  // Gescopt wird auf die tatsächliche id, damit die Karte so aussieht, wie sie gemeint ist.
  assert.match(r.html, /<style>#karte-bob h2\{color:red\}<\/style>/);
  assert.match(r.html, /style="position:absolute"/);

  const doppelt = doppelteIds([
    { name: "anna", html: '<article id="karte-anna">' },
    { name: "anna-m", html: '<article id="karte-anna">' },
    { name: "ben", html: '<article id="karte-ben">' },
  ]);
  assert.deepEqual([...doppelt.keys()].sort(), ["anna", "anna-m"]);
});

test("Regel-Check: kaputtes CSS bringt den Check nicht zum Absturz", () => {
  for (const css of ["h2{color:red", "}}}", "@media{", '"', "/* offen", "a{b:url(", "@keyframes", "#karte-anna{x:1}}h2{"]) {
    assert.doesNotThrow(() => cssPruefen(css, "karte-anna"), css);
  }
});

// ---------------------------------------------------------------------------
// Reaktionen (api/reaktionen.mjs)
const geraetAus = (antwort) => {
  const z = antwort.headers.getSetCookie().find((c) => c.startsWith("__Secure-wand_geraet="));
  return z ? z.split(";")[0].split("=")[1] : null;
};

test("reaktionen: ohne Supabase oder ohne eingespieltes Schema inaktiv", async () => {
  const api = await laden("../api/reaktionen.mjs");
  sb.reaktionenEingerichtet = false;
  assert.deepEqual(await (await api.GET(anfrage("/api/reaktionen"))).json(), { aktiv: false });
  const r = await api.POST(anfrage("/api/reaktionen", { methode: "POST", daten: { karte: "anna", art: "feuer", an: true } }));
  assert.equal(r.status, 503);
  delete process.env.SUPABASE_URL;
  assert.deepEqual(await (await api.GET(anfrage("/api/reaktionen"))).json(), { aktiv: false });
});

test("reaktionen: setzen, zählen, zurücknehmen; Gerät per Cookie, in Supabase nur als Hash", async () => {
  const api = await laden("../api/reaktionen.mjs");
  const post = (daten, cookies) => api.POST(anfrage("/api/reaktionen", { methode: "POST", daten, cookies }));

  const r1 = await post({ karte: "anna", art: "feuer", an: true });
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), { karte: "anna", art: "feuer", an: true, anzahl: 1 });
  const geraet = geraetAus(r1);
  assert.match(geraet, /^[0-9a-f]{32}$/);
  const zeile = r1.headers.getSetCookie().find((c) => c.startsWith("__Secure-wand_geraet="));
  assert.match(zeile, /HttpOnly/);
  assert.match(zeile, /Secure/);
  assert.match(zeile, /SameSite=Strict/);
  assert.match(zeile, /Path=\/api\/reaktionen/);
  // Gespeichert ist nur der Hash, nie der Cookie-Wert selbst.
  const gespeichert = [...sb.reaktionen.keys()][0].split("|")[2];
  assert.match(gespeichert, /^[0-9a-f]{64}$/);
  assert.notEqual(gespeichert, geraet);

  const c = { "__Secure-wand_geraet": geraet };
  // Gleiches Gerät zählt nur einmal und bekommt keinen neuen Cookie.
  const r2 = await post({ karte: "anna", art: "feuer", an: true }, c);
  assert.equal((await r2.json()).anzahl, 1);
  assert.equal(geraetAus(r2), null);
  // Ein anderes Gerät zählt dazu.
  assert.equal((await (await post({ karte: "anna", art: "feuer", an: true })).json()).anzahl, 2);
  await post({ karte: "ben", art: "idee", an: true }, c);

  const g = await (await api.GET(anfrage("/api/reaktionen", { cookies: c }))).json();
  assert.deepEqual(g, { aktiv: true, zaehler: { anna: { feuer: 2 }, ben: { idee: 1 } }, meine: ["anna:feuer", "ben:idee"] });
  const fremd = await (await api.GET(anfrage("/api/reaktionen"))).json();
  assert.deepEqual(fremd.meine, []);

  assert.equal((await (await post({ karte: "anna", art: "feuer", an: false }, c)).json()).anzahl, 1);
});

test("reaktionen: ungültige Eingaben, fremde Herkunft, Formular, Obergrenze", async () => {
  const api = await laden("../api/reaktionen.mjs");
  const post = (daten, extra = {}) => api.POST(anfrage("/api/reaktionen", { methode: "POST", daten, ...extra }));
  for (const daten of [
    { karte: "Anna!", art: "feuer", an: true },
    { karte: "anna", art: "herz", an: true },
    { karte: "anna", art: "feuer", an: "ja" },
    { karte: "anna", art: "feuer" },
  ]) {
    assert.equal((await post(daten)).status, 400, JSON.stringify(daten));
  }
  assert.equal((await post({ karte: "anna", art: "feuer", an: true }, { origin: "https://boese.example" })).status, 403);
  assert.equal((await post({ karte: "anna", art: "feuer", an: true }, { typ: "text/plain" })).status, 403);
  assert.equal(sb.reaktionen.size, 0);

  sb.grenzeProGeraet = 1;
  const r = await post({ karte: "anna", art: "feuer", an: true });
  const c = { "__Secure-wand_geraet": geraetAus(r) };
  const zuViel = await post({ karte: "anna", art: "idee", an: true }, { cookies: c });
  assert.equal(zuViel.status, 429);
});

test("reaktionen: Supabase nicht erreichbar gibt 503 statt Absturz", async () => {
  const api = await laden("../api/reaktionen.mjs");
  process.env.SUPABASE_URL = "http://127.0.0.1:9";
  assert.equal((await api.GET(anfrage("/api/reaktionen"))).status, 503);
  assert.equal((await api.POST(anfrage("/api/reaktionen", { methode: "POST", daten: { karte: "anna", art: "feuer", an: true } }))).status, 503);
});
