// Admin-Sitzung: Login-Token von Supabase in zwei HttpOnly-Cookies, Erneuern bei Ablauf,
// und bei jeder Anfrage die Frage an die Datenbank, ob die Person (noch) Admin ist.
import { anfrage, tokenLesen } from "./supabase.mjs";
import { cookieLoeschen, cookieSetzen, cookiesLesen, fehler } from "./http.mjs";

export const COOKIE_TOKEN = "__Secure-wand_admin_a";
export const COOKIE_ERNEUERN = "__Secure-wand_admin_r";
// Wer 12 Stunden nichts tut, muss sich neu anmelden.
const SITZUNG_SEK = 12 * 3600;

export function sitzungsCookies(sitzung) {
  return [
    cookieSetzen(COOKIE_TOKEN, sitzung.access_token, SITZUNG_SEK),
    cookieSetzen(COOKIE_ERNEUERN, sitzung.refresh_token, SITZUNG_SEK),
  ];
}

export const abmeldeCookies = () => [cookieLoeschen(COOKIE_TOKEN), cookieLoeschen(COOKIE_ERNEUERN)];

const TOKEN_FORM = /^[A-Za-z0-9._-]{10,4096}$/;

// Fragt die Datenbank. Die Antwort kommt aus public.ist_admin() und damit aus der Tabelle admins.
export async function istAdmin(k, token) {
  const r = await anfrage(k, "/rest/v1/rpc/ist_admin", { methode: "POST", koerper: {}, token });
  if (r.status === 200) return r.daten === true;
  if (r.status === 401 || r.status === 403) return false;
  throw new Error(`ist_admin: Status ${r.status}`);
}

// Liefert { token, email, cookies } für eine gültige Admin-Sitzung oder { antwort } mit Fehler.
export async function sitzungPruefen(k, request) {
  const c = cookiesLesen(request);
  let token = c[COOKIE_TOKEN] || "";
  const erneuern = c[COOKIE_ERNEUERN] || "";
  if (!TOKEN_FORM.test(token) || !TOKEN_FORM.test(erneuern)) {
    return { antwort: fehler(401, "Nicht angemeldet") };
  }

  let cookies = [];
  const inhalt = tokenLesen(token);
  const laeuftAb = inhalt && typeof inhalt.exp === "number" ? inhalt.exp : 0;
  if (laeuftAb - 60 < Date.now() / 1000) {
    const r = await anfrage(k, "/auth/v1/token?grant_type=refresh_token", {
      methode: "POST",
      koerper: { refresh_token: erneuern },
    });
    if (r.status !== 200 || !r.daten || !r.daten.access_token || !r.daten.refresh_token) {
      return { antwort: fehler(401, "Sitzung abgelaufen, bitte neu anmelden", abmeldeCookies()) };
    }
    token = r.daten.access_token;
    cookies = sitzungsCookies(r.daten);
  }

  if (!(await istAdmin(k, token))) {
    return { antwort: fehler(403, "Diese Adresse ist nicht (mehr) als Admin eingetragen", abmeldeCookies()) };
  }
  const email = String((tokenLesen(token) || {}).email || "").toLowerCase();
  return { token, email, cookies };
}
