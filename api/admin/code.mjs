// POST /api/admin/code  { email, code }
// Prüft den Code aus der Mail bei Supabase. Nur wer in public.admins steht, bekommt eine Sitzung.
import { CODE, EMAIL, fehler, herkunftPruefen, json, koerperLesen } from "../_lib/http.mjs";
import { anfrage, konfig } from "../_lib/supabase.mjs";
import { istAdmin, sitzungsCookies } from "../_lib/sitzung.mjs";

export async function POST(request) {
  const k = konfig();
  if (!k) return fehler(503, "Der Admin-Bereich ist noch nicht eingerichtet");
  const nichtErlaubt = herkunftPruefen(request);
  if (nichtErlaubt) return fehler(403, nichtErlaubt);

  let email, code;
  try {
    const d = await koerperLesen(request);
    email = String(d.email || "").trim().toLowerCase();
    code = String(d.code || "").replace(/\s+/g, "");
  } catch {
    return fehler(400, "Ungültige Anfrage");
  }
  if (!EMAIL.test(email) || !CODE.test(code)) return fehler(400, "Bitte Adresse und Code aus der Mail eingeben");

  try {
    const r = await anfrage(k, "/auth/v1/verify", { methode: "POST", koerper: { type: "email", email, token: code } });
    if (r.status === 429) return fehler(429, "Zu viele Versuche. Bitte in ein paar Minuten noch einmal.");
    if (r.status !== 200 || !r.daten || !r.daten.access_token || !r.daten.refresh_token) {
      return fehler(401, "Der Code stimmt nicht oder ist abgelaufen");
    }
    if (!(await istAdmin(k, r.daten.access_token))) {
      // Gültiges Konto, aber kein Admin: Sitzung bei Supabase gleich wieder beenden.
      await anfrage(k, "/auth/v1/logout?scope=local", { methode: "POST", token: r.daten.access_token }).catch(() => {});
      return fehler(403, "Diese Adresse ist nicht als Admin eingetragen");
    }
    return json(200, { email }, sitzungsCookies(r.daten));
  } catch (e) {
    console.error("code:", e.message);
    return fehler(503, "Supabase ist gerade nicht erreichbar");
  }
}
