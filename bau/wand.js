// Hält die offene Wand aktuell: alle 10 Sekunden nachsehen, nur geänderte Karten tauschen.
// Neue Karten fliegen rein, alle anderen bleiben stehen und ihre Animationen laufen weiter.
// Dazu kommt, was Admins in /admin festgelegt haben (Reihenfolge, hervorgehoben, ausgeblendet,
// eigene Kacheln). Das liefert /api/wand. Ist der Admin-Bereich nicht eingerichtet oder gerade
// nicht erreichbar, bleibt die Wand, wie sie gebaut wurde, bzw. beim letzten bekannten Stand.
// Diese Datei wird beim Bauen nach _site/wand.js kopiert (bau/bauen.mjs).
(() => {
  // Steht der Gruppen-Code noch in der Adresszeile, verschwindet er dort.
  // Der Zugang selbst (Link, Cookie) bleibt, wie er ist.
  try {
    const u = new URL(location.href);
    if (u.searchParams.has("zugang")) {
      u.searchParams.delete("zugang");
      history.replaceState(null, "", u.pathname + u.search + u.hash);
    }
  } catch (e) {}

  const hinweis = document.getElementById("funkstille");
  let fehlversuche = 0;

  function melden(fehlt) {
    fehlversuche = fehlt ? fehlversuche + 1 : 0;
    if (hinweis) hinweis.hidden = fehlversuche < 3;
  }

  // Gleicht die Karten einzeln ab, statt die ganze Wand neu zu setzen.
  function abgleichen(alt, neu) {
    let zeiger = alt.firstElementChild;
    for (const n of Array.from(neu.children)) {
      if (n.id) {
        let da = zeiger;
        while (da && da.id !== n.id) da = da.nextElementSibling;
        if (da) {
          // Was zwischen Zeiger und dieser Karte steht, gibt es im neuen Stand nicht mehr.
          while (zeiger !== da) {
            const weg = zeiger;
            zeiger = zeiger.nextElementSibling;
            weg.remove();
          }
          zeiger = da.nextElementSibling;
          if (da.outerHTML !== n.outerHTML) da.replaceWith(document.importNode(n, true));
          continue;
        }
      } else if (zeiger && !zeiger.id && zeiger.outerHTML === n.outerHTML) {
        zeiger = zeiger.nextElementSibling;
        continue;
      }
      alt.insertBefore(document.importNode(n, true), zeiger);
    }
    while (zeiger) {
      const weg = zeiger;
      zeiger = zeiger.nextElementSibling;
      weg.remove();
    }
  }

  // Letzter bekannter Stand aus /api/wand. null: keine Admin-Änderungen.
  let admin = null;

  async function adminHolen() {
    try {
      const r = await fetch("/api/wand?t=" + Date.now(), { cache: "no-store", headers: { accept: "application/json" } });
      if (!r.ok) return admin;
      const d = await r.json();
      return d && d.aktiv && Array.isArray(d.karten) ? d : null;
    } catch {
      return admin;
    }
  }

  function kinderMitId(wand, id) {
    for (const k of wand.children) if (k.id === id) return k;
    return null;
  }

  // Setzt die Admin-Änderungen in eine Wand (die offene oder eine frisch geladene).
  function anwenden(wand, daten) {
    if (!daten) return;
    const info = new Map(daten.karten.map((k) => ["karte-" + k.karte, k]));
    const frei = Array.from(wand.children).find((k) => k.classList.contains("frei")) || null;

    // Eigene Kacheln der Admins. Eine Karte aus karten/ mit gleichem Namen hat Vorrang.
    for (const k of daten.karten) {
      if (!k.html || k.geloescht) continue;
      const id = "karte-" + k.karte;
      if (kinderMitId(wand, id)) continue;
      const neu = new DOMParser().parseFromString("<!doctype html><body>" + k.html, "text/html").body.firstElementChild;
      if (!neu || neu.tagName !== "ARTICLE" || neu.id !== id) continue;
      neu.setAttribute("data-admin", "");
      wand.insertBefore(wand.ownerDocument.importNode(neu, true), frei);
    }

    const karten = [];
    Array.from(wand.children).forEach((a, i) => {
      if (a.tagName !== "ARTICLE") return;
      const k = info.get(a.id);
      if (k && k.geloescht) return a.remove();
      if (k && k.hervorgehoben) a.setAttribute("data-hervorgehoben", "");
      else a.removeAttribute("data-hervorgehoben");
      karten.push({ a, i, pos: k && Number.isInteger(k.position) ? k.position : null });
    });

    // Sortierte Karten zuerst, die übrigen (z. B. ganz neue) danach in der gebauten Reihenfolge.
    karten.sort((x, y) => {
      if (x.pos !== null && y.pos !== null) return x.pos - y.pos || x.i - y.i;
      if (x.pos !== null) return -1;
      if (y.pos !== null) return 1;
      return x.i - y.i;
    });
    for (const { a } of karten) wand.insertBefore(a, frei);

    const zahl = wand.ownerDocument.getElementById("zahl");
    if (zahl) zahl.textContent = String(karten.length);
  }

  // Beim Laden: Admin-Stand holen, einsetzen, dann die Wand zeigen. Bis dahin hält
  // rahmen.html die Karten kurz unsichtbar (mit Sicherheitsnetz nach 1,5 Sekunden).
  (async () => {
    const wand = document.getElementById("wand");
    try {
      admin = await adminHolen();
      if (wand) anwenden(wand, admin);
    } finally {
      if (wand) wand.classList.add("bereit");
    }
  })();

  setInterval(async () => {
    try {
      const [r, daten] = await Promise.all([
        fetch(location.pathname + "?t=" + Date.now(), { cache: "no-store" }),
        adminHolen(),
      ]);
      admin = daten;
      // Zugang abgelaufen oder Code getauscht: Seite neu laden, dann erscheint das Eingabefeld.
      if (r.status === 401 || r.status === 403) return location.reload();
      if (!r.ok) return melden(true);
      const doc = new DOMParser().parseFromString(await r.text(), "text/html");
      const neu = doc.getElementById("wand");
      const alt = document.getElementById("wand");
      if (!neu || !alt) return melden(true);
      anwenden(neu, admin);
      abgleichen(alt, neu);
      for (const id of ["zahl", "zuletzt"]) {
        const n = doc.getElementById(id);
        const a = document.getElementById(id);
        if (n && a && n.innerHTML !== a.innerHTML) a.innerHTML = n.innerHTML;
      }
      melden(false);
    } catch (e) {
      melden(true);
    }
  }, 10000);
})();
