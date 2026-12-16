// Einheiten- und Ablauftests für api/ (ohne Browser). Aufruf: node --test tests/
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { attrappeStarten, SCHLUESSEL, CODE } from "./hilfen/supabase-attrappe.mjs";
import { aktionUebersetzen, kachelBauen, fuerWand } from "../api/_lib/karten.mjs";
import { herkunftPruefen } from "../api/_lib/http.mjs";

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
