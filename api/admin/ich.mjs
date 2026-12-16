// GET /api/admin/ich: Bin ich als Admin angemeldet? Antwortet mit der E-Mail oder 401/403.
import { fehler, json } from "../_lib/http.mjs";
import { konfig } from "../_lib/supabase.mjs";
import { sitzungPruefen } from "../_lib/sitzung.mjs";

export async function GET(request) {
  const k = konfig();
  if (!k) return fehler(503, "Der Admin-Bereich ist noch nicht eingerichtet");
  try {
    const s = await sitzungPruefen(k, request);
    if (s.antwort) return s.antwort;
    return json(200, { email: s.email }, s.cookies);
  } catch (e) {
    console.error("ich:", e.message);
    return fehler(503, "Supabase ist gerade nicht erreichbar");
  }
}
