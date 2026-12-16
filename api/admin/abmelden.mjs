// POST /api/admin/abmelden: beendet die Sitzung bei Supabase und löscht die Cookies.
import { cookiesLesen, herkunftPruefen, json, fehler } from "../_lib/http.mjs";
import { anfrage, konfig, tokenLesen } from "../_lib/supabase.mjs";
import { abmeldeCookies, COOKIE_ERNEUERN, COOKIE_TOKEN } from "../_lib/sitzung.mjs";

export async function POST(request) {
  const nichtErlaubt = herkunftPruefen(request);
  if (nichtErlaubt) return fehler(403, nichtErlaubt);
  const k = konfig();
  const c = cookiesLesen(request);
  let token = c[COOKIE_TOKEN];
  if (k && c[COOKIE_ERNEUERN]) {
    // Mit abgelaufenem Token wirkt der Logout bei Supabase nicht. Dann erst erneuern, damit
    // auch das Erneuerungs-Token dort ungültig wird.
    const exp = (tokenLesen(token) || {}).exp || 0;
    if (exp - 30 < Date.now() / 1000) {
      const r = await anfrage(k, "/auth/v1/token?grant_type=refresh_token", {
        methode: "POST",
        koerper: { refresh_token: c[COOKIE_ERNEUERN] },
      }).catch(() => null);
      token = r && r.status === 200 && r.daten ? r.daten.access_token : null;
    }
  }
  if (k && token) {
    await anfrage(k, "/auth/v1/logout?scope=local", { methode: "POST", token }).catch(() => {});
  }
  return json(200, { ok: true }, abmeldeCookies());
}
