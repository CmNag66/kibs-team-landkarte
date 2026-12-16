// Durchklicken im echten Browser (Chromium über Playwright) gegen den lokalen Testserver
// und den Supabase-Nachbau. Aufruf: node --test tests/browser.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { attrappeStarten, SCHLUESSEL, CODE } from "./hilfen/supabase-attrappe.mjs";
import { serverStarten } from "./hilfen/testserver.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const WAND_CODE = "test-gruppe";
let sb, server, browser;
const konsole = [];

async function neueSeite(breite = 1280) {
  const ctx = await browser.newContext({ viewport: { width: breite, height: 900 } });
  const seite = await ctx.newPage();
  seite.on("console", (m) => {
    if (m.type() === "error") konsole.push(m.text());
  });
  seite.on("pageerror", (e) => konsole.push(String(e)));
  await seite.goto(`${server.url}/?zugang=${WAND_CODE}`);
  return seite;
}

const wandIds = (seite) => seite.$$eval("#wand > article", (as) => as.map((a) => a.id));

before(async () => {
  execFileSync("node", ["bau/bauen.mjs"], { stdio: "ignore" });
  process.env.WAND_CODE = WAND_CODE;
  sb = await attrappeStarten({ konten: ["admin@beispiel.de"], admins: ["admin@beispiel.de"] });
  server = await serverStarten();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.stoppen();
  await sb?.stoppen();
});

test("ohne Supabase: Wand unverändert, Admin meldet „nicht eingerichtet“", async () => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  const seite = await neueSeite();
  await seite.waitForSelector("#wand.bereit");
  // Genau die gebaute Reihenfolge aus _site/index.html, nichts ausgeblendet.
  const gebaut = [...readFileSync("_site/index.html", "utf8").matchAll(/^<article id="(karte-[^"]+)"/gm)].map((m) => m[1]);
  assert.ok(gebaut.length > 5);
  assert.deepEqual(await wandIds(seite), gebaut);
  // Ohne Supabase gibt es auch keine Reaktionsknöpfe.
  await seite.waitForTimeout(300);
  assert.equal(await seite.$$eval("#wand wand-reaktionen", (l) => l.length), 0);
  // Regel-Check steht unter der Wand.
  assert.match(await seite.textContent("#pruefung"), /Regel-Check/);
  await seite.goto(`${server.url}/admin`);
  await seite.waitForSelector("#anmeldung:not([hidden])");
  assert.match(await seite.textContent("#anmeldung-meldung"), /nicht eingerichtet/);
  await seite.context().close();
});

test("Admin: anmelden, verschieben, hervorheben, löschen, neue Kachel; Wand übernimmt alles", async () => {
  process.env.SUPABASE_URL = sb.url;
  process.env.SUPABASE_ANON_KEY = SCHLUESSEL;
  const admin = await neueSeite();
  await admin.goto(`${server.url}/admin`);
  assert.ok(admin.url().endsWith("/admin/"), "Weiterleitung /admin → /admin/");

  // Anmeldung: unbekannte Adresse sieht genauso aus wie bekannte.
  await admin.fill("#email", "admin@beispiel.de");
  await admin.click("#form-email button[type=submit]");
  await admin.waitForSelector("#form-code:not([hidden])");
  await admin.fill("#code", "999999");
  await admin.click("#form-code button[type=submit]");
  await admin.waitForFunction(() => /stimmt nicht/.test(document.getElementById("anmeldung-meldung").textContent));
  await admin.fill("#code", CODE);
  await admin.click("#form-code button[type=submit]");
  await admin.waitForSelector("#admin:not([hidden])");
  await admin.waitForSelector("#liste li");
  assert.equal(await admin.textContent("#wer-email"), "admin@beispiel.de");

  // Cookies sind für JavaScript unsichtbar.
  assert.equal(await admin.evaluate(() => document.cookie.includes("wand_admin")), false);

  const vorher = await admin.$$eval("#liste li", (lis) => lis.map((l) => l.dataset.karte));
  const zweite = vorher[1];

  // Zweite Kachel nach oben schieben und speichern.
  await admin.click(`#liste li[data-karte="${zweite}"] button.hoch`);
  assert.equal(await admin.isEnabled("#reihenfolge-speichern"), true);
  await admin.click("#reihenfolge-speichern");
  await admin.waitForFunction(() => /Reihenfolge gespeichert/.test(document.getElementById("meldung").textContent));

  // Erste Kachel (jetzt zweite Position) löschen, dritte hervorheben.
  const geloescht = vorher[0];
  const hervor = vorher[2];
  await admin.click(`#liste li[data-karte="${geloescht}"] button.gefahr`);
  await admin.waitForSelector(`#liste li.weg[data-karte="${geloescht}"]`);
  await admin.click(`#liste li[data-karte="${hervor}"] button[aria-pressed]`);
  await admin.waitForSelector(`#liste li.hervor[data-karte="${hervor}"]`);

  // Neue Kachel mit Schadcode: Vorschau und Wand zeigen sie ohne.
  await admin.fill("#kachel-name", "info");
  await admin.fill(
    "#kachel-html",
    `<style>#karte-info { background: #5a1; }</style><h2>Info</h2><p>Hallo</p><script>window.boese=1</script><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onerror="window.boese=1">`,
  );
  await admin.waitForSelector("#vorschau #karte-info");
  assert.equal(await admin.$("#vorschau script, #vorschau [onerror]"), null);
  await admin.click("#kachel-speichern");
  await admin.waitForSelector('#liste li[data-karte="info"]');

  // Bearbeiten. Kachel-CSS wirkt nur in der Vorschau, nicht auf die Admin-Oberfläche.
  await admin.click('#liste li[data-karte="info"] button:has-text("Bearbeiten")');
  assert.equal(await admin.inputValue("#kachel-name"), "info");
  await admin.fill("#kachel-html", `<style>button { display: none !important; } h2 { color: rgb(1, 2, 3); }</style><h2>Info neu</h2>`);
  await admin.waitForFunction(() => document.getElementById("vorschau").shadowRoot?.querySelector("h2")?.textContent === "Info neu");
  assert.equal(await admin.isVisible("#kachel-speichern"), true, "Admin-Knöpfe bleiben sichtbar");
  assert.notEqual(await admin.$eval("#editor-titel", (h) => getComputedStyle(h).color), "rgb(1, 2, 3)");
  await admin.click("#kachel-speichern");
  await admin.waitForFunction(() => /Info neu/.test(document.querySelector('#liste li[data-karte="info"]')?.textContent || ""));

  // Name einer Datei-Karte ist gesperrt.
  await admin.fill("#kachel-name", vorher[3]);
  await admin.fill("#kachel-html", "<h2>x</h2>");
  await admin.click("#kachel-speichern");
  await admin.waitForFunction(() => /gehört schon/.test(document.getElementById("meldung").textContent));

  // Protokoll zeigt Einträge.
  assert.ok((await admin.$$("#protokoll li")).length >= 3);

  // Wand in einem zweiten Fenster. /api/wand hält Daten bis zu 3 Sekunden zwischen.
  await admin.waitForTimeout(3200);
  const wand = await neueSeite();
  await wand.waitForSelector("#wand.bereit");
  const ids = await wandIds(wand);
  assert.equal(ids[0], `karte-${zweite}`, "verschobene Karte steht vorn");
  assert.ok(!ids.includes(`karte-${geloescht}`), "gelöschte Karte ist weg");
  assert.ok(ids.includes("karte-info"), "neue Kachel ist da");
  assert.equal(await wand.$eval("#karte-info h2", (h) => h.textContent), "Info neu");
  assert.equal(await wand.$eval(`#karte-${hervor}`, (a) => a.hasAttribute("data-hervorgehoben")), true);
  assert.equal(await wand.$eval("#karte-info", (a) => a.querySelector("script, [onerror]")), null);
  assert.equal(await wand.evaluate(() => window.boese), undefined);
  assert.equal(await wand.textContent("#zahl"), String(ids.length));
  await wand.screenshot({ path: process.env.SCREENSHOT_WAND || "/dev/null" }).catch(() => {});

  // Wiederherstellen: Die offene Wand holt die Karte beim nächsten Abgleich (alle 10 s) zurück.
  await admin.click(`#liste li[data-karte="${geloescht}"] .knoepfe button:last-child`);
  await admin.waitForSelector(`#liste li:not(.weg)[data-karte="${geloescht}"]`);
  await wand.waitForSelector(`#karte-${geloescht}`, { timeout: 15000 });

  // Abmelden: danach ist /api/admin/ich 401.
  await admin.screenshot({ path: process.env.SCREENSHOT_ADMIN || "/dev/null", fullPage: true }).catch(() => {});
  await admin.click("#abmelden");
  await admin.waitForSelector("#anmeldung:not([hidden])");
  const ich = await admin.evaluate(() => fetch("/api/admin/ich").then((r) => r.status));
  assert.equal(ich, 401);

  await wand.context().close();
  await admin.context().close();
});

test("Reaktionen: klicken, zählen, zurücknehmen, zweites Gerät, kein Flackern beim Abgleich", async () => {
  process.env.SUPABASE_URL = sb.url;
  process.env.SUPABASE_ANON_KEY = SCHLUESSEL;
  sb.reaktionen.clear();
  const a = await neueSeite();
  await a.waitForSelector("#wand.bereit");
  await a.waitForSelector("#wand > article > wand-reaktionen");
  const id = (await wandIds(a))[0];
  // Playwright-Selektoren gehen durch offene Shadow-Roots hindurch.
  const knopf = (art) => `#${id} > wand-reaktionen button[data-art="${art}"]`;
  const stand = (seite, art) =>
    seite.$eval(knopf(art), (b) => [b.getAttribute("aria-pressed"), b.querySelector(".zahl").textContent]);

  // Jede Karte hat genau eine Leiste mit drei Knöpfen; die Leiste ändert nichts an den ids.
  const leisten = await a.$$eval("#wand > article", (as) => as.map((x) => x.querySelectorAll(":scope > wand-reaktionen").length));
  assert.ok(leisten.every((n) => n === 1));
  assert.equal(await a.$$eval(`#${id} > wand-reaktionen`, (l) => l[0].shadowRoot.querySelectorAll("button").length), 3);

  await a.click(knopf("applaus"));
  await a.waitForFunction((s) => document.querySelector(s.split(" button")[0])?.shadowRoot
    ?.querySelector('button[data-art="applaus"] .zahl')?.textContent === "1", knopf("applaus"));
  assert.deepEqual(await stand(a, "applaus"), ["true", "1"]);
  assert.match(await a.$eval(knopf("applaus"), (b) => b.getAttribute("aria-label")), /^Applaus für .+: 1$/);
  // Cookie des Geräts ist für JavaScript unsichtbar.
  assert.equal(await a.evaluate(() => document.cookie.includes("wand_geraet")), false);

  // Zweites Gerät: sieht die 1, hat selbst nicht gedrückt, klatscht mit.
  const b = await neueSeite();
  await b.waitForSelector(knopf("applaus"));
  await b.waitForFunction((s) => document.querySelector(s)?.shadowRoot, `#${id} > wand-reaktionen`);
  assert.deepEqual(await stand(b, "applaus"), ["false", "1"]);
  await b.click(knopf("applaus"));
  await b.waitForFunction((s) => document.querySelector(s).shadowRoot.querySelector('button[data-art="applaus"] .zahl').textContent === "2", `#${id} > wand-reaktionen`);

  // Die offene Wand von Gerät A holt die 2 beim nächsten Abgleich, ohne die Leiste neu zu bauen.
  await a.$eval(`#${id} > wand-reaktionen`, (l) => (l.merker = 1));
  await a.waitForFunction((s) => document.querySelector(s).shadowRoot.querySelector('button[data-art="applaus"] .zahl').textContent === "2", `#${id} > wand-reaktionen`, { timeout: 15000 });
  assert.equal(await a.$eval(`#${id} > wand-reaktionen`, (l) => l.merker), 1, "Leiste und Karte bleiben stehen");
  await a.screenshot({ path: process.env.SCREENSHOT_REAKTION || "/dev/null" }).catch(() => {});

  // Nach dem Neuladen weiß Gerät A noch, dass es geklatscht hat, und kann zurücknehmen.
  await a.reload();
  await a.waitForFunction((s) => document.querySelector(s)?.shadowRoot?.querySelector('button[aria-pressed="true"]'), `#${id} > wand-reaktionen`);
  await a.click(knopf("applaus"));
  await a.waitForFunction((s) => document.querySelector(s).shadowRoot.querySelector('button[data-art="applaus"]').getAttribute("aria-pressed") === "false", `#${id} > wand-reaktionen`);
  assert.deepEqual(await stand(a, "applaus"), ["false", "1"]);
  assert.equal(sb.reaktionen.size, 1);

  await a.context().close();
  await b.context().close();
});

test("Handy (390 px): Wand und Admin ohne seitliches Scrollen", async () => {
  for (const pfad of ["/", "/admin/"]) {
    const seite = await neueSeite(390);
    await seite.goto(server.url + pfad);
    await seite.waitForTimeout(1800);
    const zuBreit = await seite.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(zuBreit, false, pfad);
    await seite.context().close();
  }
});

test("keine Fehler in der Browser-Konsole (z. B. durch die Content-Security-Policy)", () => {
  // Gewollt: 401/403 (falscher Code, abgemeldet) und 503 (Supabase nicht eingerichtet). Sonst nichts.
  const echte = konsole.filter((t) => !/status of (401|403|503)/.test(t));
  assert.deepEqual(echte, []);
});
