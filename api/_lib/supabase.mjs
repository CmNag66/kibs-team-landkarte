// Spricht mit Supabase (Auth und Datenbank) über die normale HTTP-Schnittstelle, ohne Bibliothek.
// Das Projekt hat bewusst kein npm install (vercel.json: installCommand leer).
//
// Gebraucht werden nur zwei Umgebungsvariablen im Vercel-Projekt:
//   SUPABASE_URL       z. B. https://abcdefgh.supabase.co  (Projekt in Region Frankfurt)
//   SUPABASE_ANON_KEY  der öffentliche Schlüssel („anon“ oder „publishable“)
// Fehlen sie, läuft die Wand wie bisher, und der Admin-Bereich meldet „nicht eingerichtet“.

const ZEITLIMIT_MS = 8000;

export function konfig() {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const schluessel = (process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || "").trim();
  if (!url || !schluessel) return null;
  // Nur https. http nur für lokale Tests gegen einen Nachbau auf dem eigenen Rechner.
  const erlaubt = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url);
  if (!erlaubt) return null;
  return { url, schluessel };
}

// Ein Aufruf an Supabase. Gibt { status, daten } zurück, wirft nur bei Netzwerkfehlern.
export async function anfrage(k, pfad, { methode = "GET", koerper, token, prefer } = {}) {
  const kopf = { apikey: k.schluessel, accept: "application/json" };
  // Mit Login-Token sieht die Datenbank die Person (auth.jwt()), sonst die Rolle anon.
  if (token) kopf.authorization = `Bearer ${token}`;
  if (koerper !== undefined) kopf["content-type"] = "application/json";
  if (prefer) kopf.prefer = prefer;
  const antwort = await fetch(k.url + pfad, {
    method: methode,
    headers: kopf,
    body: koerper === undefined ? undefined : JSON.stringify(koerper),
    signal: AbortSignal.timeout(ZEITLIMIT_MS),
  });
  const text = await antwort.text();
  let daten = null;
  try {
    daten = text ? JSON.parse(text) : null;
  } catch {
    daten = { roh: text.slice(0, 200) };
  }
  return { status: antwort.status, daten };
}

// Liest die Nutzdaten eines JWT, ohne die Signatur zu prüfen. Nur für Ablaufzeit und Anzeige:
// Ob das Token echt ist, prüft Supabase bei jedem Aufruf selbst.
export function tokenLesen(token) {
  try {
    const teil = String(token).split(".")[1];
    return JSON.parse(Buffer.from(teil.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  } catch {
    return null;
  }
}
