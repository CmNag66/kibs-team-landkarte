// Kleine Helfer für die Vercel-Funktionen in api/: Antworten, Cookies, Schutz vor fremden Seiten.
// Ordner mit _ am Anfang macht Vercel nicht zu eigenen Funktionen.

export const MAX_KOERPER = 64 * 1024;

export function json(status, daten, cookies = []) {
  const kopf = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  for (const c of cookies) kopf.append("set-cookie", c);
  return new Response(JSON.stringify(daten), { status, headers: kopf });
}

export const fehler = (status, text, cookies) => json(status, { fehler: text }, cookies);

export function cookiesLesen(request) {
  const aus = {};
  for (const teil of (request.headers.get("cookie") || "").split(";")) {
    const i = teil.indexOf("=");
    if (i < 1) continue;
    aus[teil.slice(0, i).trim()] = teil.slice(i + 1).trim();
  }
  return aus;
}

// Admin-Cookies: nur für /api/admin, nicht per JavaScript lesbar, nie an fremde Seiten.
export function cookieSetzen(name, wert, maxAlterSek) {
  return `${name}=${wert}; Path=/api/admin; Max-Age=${maxAlterSek}; HttpOnly; Secure; SameSite=Strict`;
}
export const cookieLoeschen = (name) => cookieSetzen(name, "", 0);

// Schreibende Anfragen nur von der eigenen Seite (Schutz gegen Cross-Site Request Forgery).
// Zusätzlich zu SameSite=Strict: Herkunft prüfen und JSON verlangen, das ein fremdes
// Formular nicht ohne CORS-Freigabe schicken kann.
export function herkunftPruefen(request) {
  const typ = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (typ !== "application/json") return "Nur JSON erlaubt";
  const eigene = eigeneHerkunft(request);
  const origin = request.headers.get("origin");
  if (origin) return origin === eigene ? null : "Fremde Herkunft";
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" ? null : "Fremde Herkunft";
  return "Herkunft unbekannt";
}

function eigeneHerkunft(request) {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || url.host;
  const proto = request.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export async function koerperLesen(request) {
  const laenge = Number(request.headers.get("content-length") || 0);
  if (laenge > MAX_KOERPER) throw new Error("zu groß");
  const text = await request.text();
  if (text.length > MAX_KOERPER) throw new Error("zu groß");
  const daten = JSON.parse(text || "{}");
  if (!daten || typeof daten !== "object" || Array.isArray(daten)) throw new Error("kein Objekt");
  return daten;
}

export const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{2,}$/;
export const KARTE = /^[a-z0-9][a-z0-9-]{0,59}$/;
export const CODE = /^\d{6,10}$/;
