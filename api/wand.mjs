// GET /api/wand: Was Admins an der Wand geändert haben (Reihenfolge, hervorgehoben, ausgeblendet,
// eigene Kacheln). bau/wand.js holt das beim Laden und alle 10 Sekunden.
// Liegt wie alles hinter dem Gruppen-Code (middleware.js).
import { json } from "./_lib/http.mjs";
import { anfrage, konfig } from "./_lib/supabase.mjs";
import { fuerWand } from "./_lib/karten.mjs";

// Viele offene Wände fragen gleichzeitig. Ein paar Sekunden Zwischenspeicher pro Instanz reichen.
const ZWISCHENSPEICHER_MS = 3000;
let zuletzt = { zeit: 0, daten: null };

export async function GET() {
  const k = konfig();
  if (!k) return json(200, { aktiv: false });

  if (zuletzt.daten && Date.now() - zuletzt.zeit < ZWISCHENSPEICHER_MS) return json(200, zuletzt.daten);
  try {
    const r = await anfrage(k, "/rest/v1/wand_karten?select=karte,position,hervorgehoben,geloescht,html&order=karte");
    if (r.status !== 200 || !Array.isArray(r.daten)) {
      console.error("api/wand: Supabase antwortet mit Status", r.status);
      return json(503, { aktiv: true, fehler: "Daten gerade nicht erreichbar" });
    }
    const daten = { aktiv: true, karten: fuerWand(r.daten) };
    zuletzt = { zeit: Date.now(), daten };
    return json(200, daten);
  } catch (e) {
    console.error("api/wand:", e.message);
    return json(503, { aktiv: true, fehler: "Daten gerade nicht erreichbar" });
  }
}
