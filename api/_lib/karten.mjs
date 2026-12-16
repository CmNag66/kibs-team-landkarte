// Kacheln, die Admins mit eigenem HTML/CSS anlegen: prüfen, aufräumen, einpacken.
// Aufgeräumt wird mit denselben Regeln wie die Karten aus karten/*.html (bau/aufraeumen.mjs),
// einmal beim Speichern und noch einmal beim Ausliefern, falls jemand direkt in der Datenbank ändert.
import { aufraeumen, GRENZE } from "../../bau/aufraeumen.mjs";
import { KARTE } from "./http.mjs";

const MAX_KARTEN = 500;

// Erlaubt ist der Inhalt einer Karte, wahlweise mit dem äußeren <article>. Das äußere <article>
// setzt immer der Server, damit die id stimmt und nichts aus der Karte herausragt.
export function kachelBauen(karte, roh) {
  let inhalt = String(roh).trim();
  const aussen = /^<article\b[^>]*>([\s\S]*)<\/article\s*>$/i.exec(inhalt);
  if (aussen) inhalt = aussen[1];
  // Erst den Inhalt allein aufräumen: Ein eingeschmuggeltes </article> fällt dabei als
  // überzähliges Schluss-Tag weg und kann die Karte nicht vorzeitig schließen.
  const sauber = aufraeumen(inhalt);
  return aufraeumen(`<article id="karte-${karte}">\n${sauber.trim()}\n</article>`);
}

export function kachelPruefen(karte, roh) {
  if (typeof roh !== "string" || !roh.trim()) return "Die Kachel ist leer";
  if (roh.length > GRENZE) return `Die Kachel ist zu lang (höchstens ${GRENZE} Zeichen)`;
  return null;
}

// Für die Wand: nur, was sie braucht. Ausgeblendete Kacheln ohne HTML.
export function fuerWand(zeilen) {
  return zeilen.map((z) => {
    const aus = {
      karte: z.karte,
      position: Number.isInteger(z.position) ? z.position : null,
      hervorgehoben: z.hervorgehoben === true,
      geloescht: z.geloescht === true,
    };
    if (z.html && !aus.geloescht) {
      try {
        aus.html = kachelBauen(z.karte, z.html);
      } catch {
        // Lässt sich nicht aufräumen: lieber gar nicht zeigen.
      }
    }
    return aus;
  });
}

// Übersetzt eine Aktion in Zeilen für die Tabelle. Gibt { zeilen } oder { fehler } zurück.
export function aktionUebersetzen(d) {
  const karte = typeof d.karte === "string" ? d.karte : "";
  const brauchtKarte = d.aktion !== "reihenfolge";
  if (brauchtKarte && !KARTE.test(karte)) {
    return { fehler: "Ungültiger Name. Erlaubt: a–z, 0–9 und Bindestrich, höchstens 60 Zeichen." };
  }
  switch (d.aktion) {
    case "reihenfolge": {
      const liste = d.karten;
      if (!Array.isArray(liste) || liste.length === 0 || liste.length > MAX_KARTEN) return { fehler: "Ungültige Reihenfolge" };
      if (!liste.every((n) => typeof n === "string" && KARTE.test(n))) return { fehler: "Ungültiger Name in der Reihenfolge" };
      if (new Set(liste).size !== liste.length) return { fehler: "Eine Kachel kommt doppelt vor" };
      return { zeilen: liste.map((n, i) => ({ karte: n, position: (i + 1) * 10 })) };
    }
    case "hervorheben":
      if (typeof d.wert !== "boolean") return { fehler: "wert muss true oder false sein" };
      return { zeilen: [{ karte, hervorgehoben: d.wert }] };
    case "loeschen":
      return { zeilen: [{ karte, geloescht: true }] };
    case "wiederherstellen":
      return { zeilen: [{ karte, geloescht: false }] };
    case "speichern": {
      const problem = kachelPruefen(karte, d.html);
      if (problem) return { fehler: problem };
      let html;
      try {
        html = kachelBauen(karte, d.html);
      } catch {
        return { fehler: "Die Kachel lässt sich nicht aufräumen. Bitte das HTML prüfen." };
      }
      return { zeilen: [{ karte, html }] };
    }
    default:
      return { fehler: "Unbekannte Aktion" };
  }
}
