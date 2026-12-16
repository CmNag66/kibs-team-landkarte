// Hält die offene Wand aktuell: alle 10 Sekunden nachsehen, nur geänderte Karten tauschen.
// Neue Karten fliegen rein, alle anderen bleiben stehen und ihre Animationen laufen weiter.
// Dazu kommt, was Admins in /admin festgelegt haben (Reihenfolge, hervorgehoben, ausgeblendet,
// eigene Kacheln). Das liefert /api/wand. Ist der Admin-Bereich nicht eingerichtet oder gerade
// nicht erreichbar, bleibt die Wand, wie sie gebaut wurde, bzw. beim letzten bekannten Stand.
// Unter jeder Karte stehen Reaktionen (👏 💡 🔥) aus /api/reaktionen, für alle mit dem Gruppen-Code.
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
          // Die Reaktionsleiste gehört nicht zur gebauten Karte und zählt beim Vergleich nicht mit.
          if (ohneLeiste(da) !== n.outerHTML) da.replaceWith(document.importNode(n, true));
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

  // ---- Reaktionen (👏 💡 🔥) -------------------------------------------------------------
  // Unter jeder Karte eine kleine Leiste. Sie steckt in einem Shadow DOM: So verbiegt das CSS der
  // Karte die Knöpfe nicht, und die Knöpfe wirken nicht auf die Karte. Zähler kommen von
  // /api/reaktionen. Ist das nicht eingerichtet (aktiv: false), erscheint keine Leiste.
  const ARTEN = [
    ["applaus", "👏", "Applaus"],
    ["idee", "💡", "Gute Idee"],
    ["feuer", "🔥", "Feuer und Flamme"],
  ];
  const LEISTE = "wand-reaktionen";
  const LEISTE_CSS = `
    :host { all: initial; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 14px;
      position: relative; z-index: 3; font: 600 13px/1 Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    button { all: unset; box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
      min-height: 32px; min-width: 32px; padding: 4px 10px; border-radius: 999px; color: #fff;
      background: rgba(2, 30, 43, .72); border: 1px solid rgba(255, 255, 255, .28);
      -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); transition: transform .15s, background .15s; }
    button:hover { transform: translateY(-1px); background: rgba(2, 30, 43, .9); }
    button:focus-visible { outline: 3px solid #FFBD59; outline-offset: 2px; }
    button[aria-pressed="true"] { background: #FFBD59; border-color: #FFBD59; color: #021E2B; }
    .zahl { font-variant-numeric: tabular-nums; }
    .zahl:empty { display: none; }
    .emoji { display: inline-block; font-size: 15px; }
    .hops .emoji { animation: hops .4s cubic-bezier(.2, .9, .3, 1.4); }
    @keyframes hops { 40% { transform: scale(1.5) rotate(-12deg); } }
    .meldung { padding: 4px 8px; border-radius: 8px; background: rgba(2, 30, 43, .9); color: #FFDFA8; font-weight: 500; }
    .meldung:empty { display: none; }
    @media (prefers-reduced-motion: reduce) { button { transition: none; } .hops .emoji { animation: none; } }
  `;
  // { zaehler: { karte: { art: Anzahl } }, meine: Set("karte:art") } oder null (keine Reaktionen).
  let reaktionen = null;
  const unterwegs = new Set(); // "karte:art", deren Klick gerade gespeichert wird

  function ohneLeiste(el) {
    if (!el.querySelector(":scope > " + LEISTE)) return el.outerHTML;
    const kopie = el.cloneNode(true);
    for (const l of kopie.querySelectorAll(":scope > " + LEISTE)) l.remove();
    return kopie.outerHTML;
  }

  async function reaktionenHolen() {
    try {
      const r = await fetch("/api/reaktionen?t=" + Date.now(), { cache: "no-store", headers: { accept: "application/json" } });
      if (!r.ok) return reaktionen;
      const d = await r.json();
      if (!d || !d.aktiv) return null;
      return { zaehler: d.zaehler && typeof d.zaehler === "object" ? d.zaehler : {}, meine: new Set(Array.isArray(d.meine) ? d.meine : []) };
    } catch {
      return reaktionen;
    }
  }

  // Neuer Stand vom Server. Was gerade gespeichert wird, behält den Stand des Klicks.
  function reaktionenUebernehmen(neu) {
    if (neu && reaktionen && neu !== reaktionen) {
      for (const schluessel of unterwegs) {
        const [karte, art] = schluessel.split(":");
        (neu.zaehler[karte] ||= {})[art] = (reaktionen.zaehler[karte] || {})[art] || 0;
        if (reaktionen.meine.has(schluessel)) neu.meine.add(schluessel);
        else neu.meine.delete(schluessel);
      }
    }
    reaktionen = neu;
  }

  const kartenName = (a) => ((a.querySelector("h2") || {}).textContent || a.id.slice(6)).trim().slice(0, 60);

  function leisteBauen(a) {
    const host = document.createElement(LEISTE);
    const schatten = host.attachShadow({ mode: "open" });
    const stil = document.createElement("style");
    stil.textContent = LEISTE_CSS;
    schatten.append(stil);
    for (const [art, emoji] of ARTEN) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.art = art;
      b.setAttribute("aria-pressed", "false");
      const e = document.createElement("span");
      e.className = "emoji";
      e.setAttribute("aria-hidden", "true");
      e.textContent = emoji;
      const z = document.createElement("span");
      z.className = "zahl";
      b.append(e, z);
      b.addEventListener("click", () => klicken(a.id.slice(6), art, b, schatten));
      b.addEventListener("animationend", () => b.classList.remove("hops"));
      schatten.append(b);
    }
    const meldung = document.createElement("span");
    meldung.className = "meldung";
    meldung.setAttribute("role", "status");
    schatten.append(meldung);
    return host;
  }

  function leisteFuellen(a, host) {
    const karte = a.id.slice(6);
    const name = kartenName(a);
    const z = reaktionen.zaehler[karte] || {};
    for (const b of host.shadowRoot.querySelectorAll("button")) {
      const [, , text] = ARTEN.find((x) => x[0] === b.dataset.art);
      const n = Number.isInteger(z[b.dataset.art]) ? z[b.dataset.art] : 0;
      const meins = reaktionen.meine.has(karte + ":" + b.dataset.art);
      b.setAttribute("aria-pressed", String(meins));
      b.querySelector(".zahl").textContent = n > 0 ? String(n) : "";
      b.setAttribute("aria-label", `${text} für ${name}: ${n}`);
      b.title = meins ? `${text} zurücknehmen` : text;
    }
  }

  function leistenSetzen() {
    const wand = document.getElementById("wand");
    if (!wand) return;
    for (const a of wand.children) {
      if (a.tagName !== "ARTICLE" || !a.id.startsWith("karte-")) continue;
      let host = a.querySelector(":scope > " + LEISTE);
      if (!reaktionen) {
        if (host) host.remove();
        continue;
      }
      if (!host) {
        host = leisteBauen(a);
        a.append(host);
      }
      leisteFuellen(a, host);
    }
  }

  function setzen(karte, art, anzahl, an) {
    if (!reaktionen) return;
    (reaktionen.zaehler[karte] ||= {})[art] = Math.max(0, anzahl);
    if (an) reaktionen.meine.add(karte + ":" + art);
    else reaktionen.meine.delete(karte + ":" + art);
  }

  async function klicken(karte, art, knopf, schatten) {
    const schluessel = karte + ":" + art;
    if (!reaktionen || unterwegs.has(schluessel)) return;
    const an = !reaktionen.meine.has(schluessel);
    const vorher = (reaktionen.zaehler[karte] || {})[art] || 0;
    unterwegs.add(schluessel);
    setzen(karte, art, vorher + (an ? 1 : -1), an);
    if (an) knopf.classList.add("hops");
    leistenSetzen();
    const meldung = schatten.querySelector(".meldung");
    try {
      const r = await fetch("/api/reaktionen", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ karte, art, an }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !Number.isInteger(d.anzahl)) throw new Error(d.fehler || "Hat nicht geklappt, bitte noch einmal.");
      setzen(karte, art, d.anzahl, an);
    } catch (e) {
      setzen(karte, art, vorher, !an);
      if (meldung) {
        meldung.textContent = e.message;
        setTimeout(() => (meldung.textContent = ""), 4000);
      }
    } finally {
      unterwegs.delete(schluessel);
      leistenSetzen();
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

  // Reaktionen kommen unabhängig dazu, damit sie das Erscheinen der Wand nicht aufhalten.
  reaktionenHolen().then((r) => {
    reaktionenUebernehmen(r);
    leistenSetzen();
  });

  setInterval(async () => {
    try {
      const [r, daten, reakt] = await Promise.all([
        fetch(location.pathname + "?t=" + Date.now(), { cache: "no-store" }),
        adminHolen(),
        reaktionenHolen(),
      ]);
      admin = daten;
      reaktionenUebernehmen(reakt);
      leistenSetzen();
      // Zugang abgelaufen oder Code getauscht: Seite neu laden, dann erscheint das Eingabefeld.
      if (r.status === 401 || r.status === 403) return location.reload();
      if (!r.ok) return melden(true);
      const doc = new DOMParser().parseFromString(await r.text(), "text/html");
      const neu = doc.getElementById("wand");
      const alt = document.getElementById("wand");
      if (!neu || !alt) return melden(true);
      anwenden(neu, admin);
      abgleichen(alt, neu);
      leistenSetzen(); // ausgetauschte und neue Karten bekommen ihre Leiste
      for (const id of ["zahl", "zuletzt", "pruefung"]) {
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
