// GET  /api/reaktionen  Zähler aller Reaktionen und welche davon von diesem Browser stammen.
// POST /api/reaktionen  { karte, art, an }  Reaktion setzen (an: true) oder zurücknehmen (an: false).
//
// Jede Person mit dem Gruppen-Code darf reagieren (middleware.js steht davor), ein Login braucht
// es nicht. Damit jedes Gerät pro Karte und Art nur einmal zählt, bekommt der Browser einen
// Zufallswert als Cookie. In Supabase landet davon nur ein Hash, keine Person, keine IP-Adresse.
// Gelesen und geschrieben wird nur über die Funktionen reaktionen_lesen und reaktion_setzen aus
// supabase/schema.sql. Fehlen sie (Schema noch nicht eingespielt), meldet GET aktiv: false und die
// Wand zeigt einfach keine Knöpfe.
import { cookiesLesen, fehler, herkunftPruefen, json, koerperLesen, KARTE } from "./_lib/http.mjs";
import { anfrage, konfig } from "./_lib/supabase.mjs";

export const ARTEN = ["applaus", "idee", "feuer"];
const COOKIE = "__Secure-wand_geraet";
const GERAET = /^[0-9a-f]{32}$/;
const TAGE = 120;

function geraetLesen(request) {
  const wert = cookiesLesen(request)[COOKIE] || "";
  return GERAET.test(wert) ? wert : null;
}

function neuesGeraet() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

const geraetCookie = (id) => `${COOKIE}=${id}; Path=/api/reaktionen; Max-Age=${TAGE * 86400}; HttpOnly; Secure; SameSite=Strict`;

async function hash(id) {
  const roh = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("modul4-wand-reaktion:" + id));
  return Array.from(new Uint8Array(roh), (x) => x.toString(16).padStart(2, "0")).join("");
}

// PostgREST antwortet mit 404 (PGRST202), wenn es die Funktion nicht gibt.
const fehltNoch = (r) => r.status === 404 || (r.daten && r.daten.code === "PGRST202");

export async function GET(request) {
  const k = konfig();
  if (!k) return json(200, { aktiv: false });
  const id = geraetLesen(request);
  try {
    const r = await anfrage(k, "/rest/v1/rpc/reaktionen_lesen", {
      methode: "POST",
      koerper: { p_geraet: id ? await hash(id) : null },
    });
    if (fehltNoch(r)) return json(200, { aktiv: false });
    if (r.status !== 200 || !Array.isArray(r.daten)) {
      console.error("api/reaktionen GET: Supabase antwortet mit Status", r.status);
      return fehler(503, "Reaktionen gerade nicht erreichbar");
    }
    const zaehler = {};
    const meine = [];
    for (const z of r.daten) {
      if (!z || !KARTE.test(z.karte) || !ARTEN.includes(z.art) || !Number.isInteger(z.anzahl)) continue;
      (zaehler[z.karte] ||= {})[z.art] = z.anzahl;
      if (z.meine === true) meine.push(`${z.karte}:${z.art}`);
    }
    return json(200, { aktiv: true, zaehler, meine });
  } catch (e) {
    console.error("api/reaktionen GET:", e.message);
    return fehler(503, "Reaktionen gerade nicht erreichbar");
  }
}

export async function POST(request) {
  const k = konfig();
  if (!k) return fehler(503, "Reaktionen sind noch nicht eingerichtet");
  const nichtErlaubt = herkunftPruefen(request);
  if (nichtErlaubt) return fehler(403, nichtErlaubt);

  let d;
  try {
    d = await koerperLesen(request);
  } catch {
    return fehler(400, "Ungültige Anfrage");
  }
  if (typeof d.karte !== "string" || !KARTE.test(d.karte)) return fehler(400, "Ungültige Karte");
  if (!ARTEN.includes(d.art)) return fehler(400, "Ungültige Reaktion");
  if (typeof d.an !== "boolean") return fehler(400, "an muss true oder false sein");

  let id = geraetLesen(request);
  const cookies = [];
  if (!id) {
    id = neuesGeraet();
    cookies.push(geraetCookie(id));
  }

  try {
    const r = await anfrage(k, "/rest/v1/rpc/reaktion_setzen", {
      methode: "POST",
      koerper: { p_karte: d.karte, p_art: d.art, p_geraet: await hash(id), p_an: d.an },
    });
    if (r.status === 200 && Number.isInteger(r.daten)) {
      return json(200, { karte: d.karte, art: d.art, an: d.an, anzahl: r.daten }, cookies);
    }
    if (fehltNoch(r)) return fehler(503, "Reaktionen sind noch nicht eingerichtet", cookies);
    if (r.daten && r.daten.code === "P0001") return fehler(429, "Genug geklatscht für heute 🙂", cookies);
    if (r.daten && r.daten.code === "22023") return fehler(400, "Ungültige Anfrage", cookies);
    console.error("api/reaktionen POST: Supabase antwortet mit Status", r.status);
    return fehler(502, "Reaktion konnte nicht gespeichert werden", cookies);
  } catch (e) {
    console.error("api/reaktionen POST:", e.message);
    return fehler(503, "Reaktionen gerade nicht erreichbar", cookies);
  }
}
