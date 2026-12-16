// POST /api/admin/abmelden: beendet die Sitzung bei Supabase und löscht die Cookies.
import { cookiesLesen, herkunftPruefen, json, fehler } from "../_lib/http.mjs";
import { anfrage, konfig } from "../_lib/supabase.mjs";
import { abmeldeCookies, COOKIE_TOKEN } from "../_lib/sitzung.mjs";

export async function POST(request) {
  const nichtErlaubt = herkunftPruefen(request);
  if (nichtErlaubt) return fehler(403, nichtErlaubt);
  const k = konfig();
  const token = cookiesLesen(request)[COOKIE_TOKEN];
  if (k && token) {
    // Macht auch das Erneuerungs-Token bei Supabase ungültig.
    await anfrage(k, "/auth/v1/logout?scope=local", { methode: "POST", token }).catch(() => {});
  }
  return json(200, { ok: true }, abmeldeCookies());
}
