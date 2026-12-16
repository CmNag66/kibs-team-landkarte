// POST /api/admin/anmelden  { email }
// Bittet Supabase, einen Einmal-Code an die Adresse zu schicken. Neue Konten legt das nie an
// (create_user: false). Die Antwort ist immer gleich, damit niemand ausprobieren kann,
// welche Adressen Admin sind.
import { EMAIL, fehler, herkunftPruefen, json, koerperLesen } from "../_lib/http.mjs";
import { anfrage, konfig } from "../_lib/supabase.mjs";

const HINWEIS = "Wenn die Adresse als Admin eingetragen ist, kommt gleich eine Mail mit einem Code.";

export async function POST(request) {
  const k = konfig();
  if (!k) return fehler(503, "Der Admin-Bereich ist noch nicht eingerichtet");
  const nichtErlaubt = herkunftPruefen(request);
  if (nichtErlaubt) return fehler(403, nichtErlaubt);

  let email;
  try {
    email = String((await koerperLesen(request)).email || "").trim().toLowerCase();
  } catch {
    return fehler(400, "Ungültige Anfrage");
  }
  if (email.length > 254 || !EMAIL.test(email)) return fehler(400, "Bitte eine gültige E-Mail-Adresse eingeben");

  try {
    const r = await anfrage(k, "/auth/v1/otp", { methode: "POST", koerper: { email, create_user: false } });
    if (r.status === 429) return fehler(429, "Gerade zu viele Anfragen. Bitte in ein paar Minuten noch einmal.");
    // Unbekannte Adressen lehnt Supabase ab. Das verraten wir nicht.
    if (r.status >= 500) console.error("anmelden: Supabase antwortet mit Status", r.status);
  } catch (e) {
    console.error("anmelden:", e.message);
    return fehler(503, "Supabase ist gerade nicht erreichbar");
  }
  return json(200, { ok: true, hinweis: HINWEIS });
}
