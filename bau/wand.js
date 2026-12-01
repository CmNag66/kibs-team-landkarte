// Hält die offene Wand aktuell: alle 10 Sekunden nachsehen, nur geänderte Karten tauschen.
// Neue Karten fliegen rein, alle anderen bleiben stehen und ihre Animationen laufen weiter.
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

  setInterval(async () => {
    try {
      const r = await fetch(location.pathname + "?t=" + Date.now(), { cache: "no-store" });
      // Zugang abgelaufen oder Code getauscht: Seite neu laden, dann erscheint das Eingabefeld.
      if (r.status === 401 || r.status === 403) return location.reload();
      if (!r.ok) return melden(true);
      const doc = new DOMParser().parseFromString(await r.text(), "text/html");
      const neu = doc.getElementById("wand");
      const alt = document.getElementById("wand");
      if (!neu || !alt) return melden(true);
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
