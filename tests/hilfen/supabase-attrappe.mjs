// Nachbau der wenigen Supabase-Schnittstellen, die api/ benutzt, für Tests ohne echtes Projekt.
// Die Regeln der echten Datenbank prüft tests/sql/ gegen Postgres. Hier geht es um den Ablauf:
// Code schicken, Code prüfen, Token erneuern, abmelden, lesen und schreiben mit Admin-Prüfung.
import http from "node:http";
import crypto from "node:crypto";

export const SCHLUESSEL = "test-anon-key";
export const CODE = "123456";

function jwt(email, gueltigSek) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jetzt = Math.floor(Date.now() / 1000);
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ email, role: "authenticated", iat: jetzt, exp: jetzt + gueltigSek })}.${crypto.randomBytes(16).toString("base64url")}`;
}

export function attrappeStarten({ konten = [], admins = [], tokenGueltigSek = 3600 } = {}) {
  const s = {
    konten: new Set(konten),
    admins: new Set(admins),
    codes: new Map(), // email -> code
    zugriff: new Map(), // access_token -> { email, exp }
    erneuern: new Map(), // refresh_token -> email
    zeilen: new Map(),
    protokoll: [],
    mails: [],
    letzteMail: new Map(),
    aufrufe: [],
    tokenGueltigSek,
    reaktionen: new Map(), // "karte|art|geraet" -> true
    reaktionenEingerichtet: true, // false: Funktionen fehlen, wie vor dem Einspielen des Schemas
    grenzeProGeraet: 300,
  };

  function sitzung(email) {
    const access_token = jwt(email, s.tokenGueltigSek);
    const refresh_token = crypto.randomBytes(12).toString("hex");
    s.zugriff.set(access_token, { email, exp: Date.now() / 1000 + s.tokenGueltigSek });
    s.erneuern.set(refresh_token, email);
    return { access_token, refresh_token, token_type: "bearer", expires_in: s.tokenGueltigSek };
  }

  function wer(req) {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!m) return { rolle: "anon" };
    const z = s.zugriff.get(m[1]);
    if (!z || z.exp < Date.now() / 1000) return { ungueltig: true };
    return { rolle: "authenticated", email: z.email };
  }

  const server = http.createServer(async (req, res) => {
    let text = "";
    for await (const t of req) text += t;
    const koerper = text ? JSON.parse(text) : {};
    const url = new URL(req.url, "http://x");
    s.aufrufe.push(`${req.method} ${url.pathname}`);
    const antwort = (status, daten) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(daten === undefined ? "" : JSON.stringify(daten));
    };
    if (req.headers.apikey !== SCHLUESSEL) return antwort(401, { message: "Invalid API key" });

    // --- Auth ---
    if (req.method === "POST" && url.pathname === "/auth/v1/otp") {
      if (koerper.create_user !== false) return antwort(400, { msg: "Test erwartet create_user: false" });
      if (!s.konten.has(koerper.email)) return antwort(422, { msg: "Signups not allowed for otp" });
      if (s.letzteMail.get(koerper.email) > Date.now() - 60000) return antwort(429, { msg: "For security purposes, you can only request this after 60 seconds" });
      s.letzteMail.set(koerper.email, Date.now());
      s.codes.set(koerper.email, CODE);
      s.mails.push(koerper.email);
      return antwort(200, {});
    }
    if (req.method === "POST" && url.pathname === "/auth/v1/verify") {
      if (koerper.type !== "email" || s.codes.get(koerper.email) !== koerper.token) {
        return antwort(403, { msg: "Token has expired or is invalid" });
      }
      s.codes.delete(koerper.email);
      return antwort(200, { ...sitzung(koerper.email), user: { email: koerper.email } });
    }
    if (req.method === "POST" && url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
      const email = s.erneuern.get(koerper.refresh_token);
      if (!email) return antwort(400, { msg: "Invalid Refresh Token" });
      s.erneuern.delete(koerper.refresh_token);
      return antwort(200, sitzung(email));
    }
    if (req.method === "POST" && url.pathname === "/auth/v1/logout") {
      const w = wer(req);
      if (w.email) for (const [t, e] of s.erneuern) if (e === w.email) s.erneuern.delete(t);
      return antwort(204);
    }

    // --- Datenbank ---
    const w = wer(req);
    if (w.ungueltig) return antwort(401, { code: "PGRST301", message: "JWT expired" });
    const istAdmin = w.rolle === "authenticated" && s.admins.has(w.email);

    if (req.method === "POST" && url.pathname === "/rest/v1/rpc/ist_admin") {
      if (w.rolle !== "authenticated") return antwort(401, { code: "42501" });
      return antwort(200, istAdmin);
    }
    if (req.method === "GET" && url.pathname === "/rest/v1/wand_karten") {
      return antwort(200, [...s.zeilen.values()].sort((a, b) => a.karte.localeCompare(b.karte)));
    }
    if (req.method === "POST" && url.pathname === "/rest/v1/wand_karten" && !url.searchParams.has("on_conflict")) {
      if (!istAdmin) return antwort(w.rolle === "anon" ? 401 : 403, { code: "42501" });
      if (s.zeilen.has(koerper.karte)) return antwort(409, { code: "23505", message: "duplicate key" });
      s.zeilen.set(koerper.karte, { position: null, hervorgehoben: false, geloescht: false, html: null, ...koerper, geaendert_von: w.email });
      s.protokoll.unshift({ wann: new Date().toISOString(), wer: w.email, aktion: "kachel_angelegt", karte: koerper.karte });
      return antwort(201);
    }
    if (req.method === "PATCH" && url.pathname === "/rest/v1/wand_karten") {
      if (!istAdmin) return antwort(w.rolle === "anon" ? 401 : 403, { code: "42501" });
      const karte = (url.searchParams.get("karte") || "").replace(/^eq\./, "");
      const z = s.zeilen.get(karte);
      if (url.searchParams.get("html") !== "not.is.null") return antwort(400, { msg: "Filter html fehlt" });
      if (!z || z.html === null) return antwort(200, []);
      s.zeilen.set(karte, { ...z, ...koerper, geaendert_von: w.email });
      s.protokoll.unshift({ wann: new Date().toISOString(), wer: w.email, aktion: "kachel_geaendert", karte });
      return antwort(200, [{ karte }]);
    }
    if (req.method === "POST" && url.pathname === "/rest/v1/wand_karten") {
      if (url.searchParams.get("on_conflict") !== "karte") return antwort(400, { msg: "on_conflict fehlt" });
      if (!/resolution=merge-duplicates/.test(req.headers.prefer || "")) return antwort(400, { msg: "Prefer fehlt" });
      if (!istAdmin) return antwort(w.rolle === "anon" ? 401 : 403, { code: "42501", message: "row-level security" });
      const liste = Array.isArray(koerper) ? koerper : [koerper];
      for (const z of liste) {
        const alt = s.zeilen.get(z.karte) || { karte: z.karte, position: null, hervorgehoben: false, geloescht: false, html: null };
        s.zeilen.set(z.karte, { ...alt, ...z, geaendert_von: w.email, geaendert_am: new Date().toISOString() });
        s.protokoll.unshift({ wann: new Date().toISOString(), wer: w.email, aktion: Object.keys(z).filter((k) => k !== "karte").join(","), karte: z.karte });
      }
      return antwort(201);
    }
    // Reaktionen: gleiche Prüfungen wie reaktion_setzen / reaktionen_lesen in supabase/schema.sql.
    if (req.method === "POST" && /^\/rest\/v1\/rpc\/reaktion(_setzen|en_lesen)$/.test(url.pathname)) {
      if (!s.reaktionenEingerichtet) return antwort(404, { code: "PGRST202", message: "Could not find the function" });
      const liste = [...s.reaktionen.keys()].map((k) => k.split("|"));
      if (url.pathname.endsWith("reaktionen_lesen")) {
        const gruppen = new Map();
        for (const [karte, art, geraet] of liste) {
          const g = gruppen.get(karte + "|" + art) || { karte, art, anzahl: 0, meine: false };
          g.anzahl++;
          if (geraet === koerper.p_geraet) g.meine = true;
          gruppen.set(karte + "|" + art, g);
        }
        return antwort(200, [...gruppen.values()].sort((a, b) => (a.karte + a.art).localeCompare(b.karte + b.art)));
      }
      const { p_karte: karte, p_art: art, p_geraet: geraet, p_an: an } = koerper;
      if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(karte || "") || !["applaus", "idee", "feuer"].includes(art) ||
          !/^[0-9a-f]{64}$/.test(geraet || "") || typeof an !== "boolean") {
        return antwort(400, { code: "22023", message: "ungültig" });
      }
      const schluessel = `${karte}|${art}|${geraet}`;
      if (an && !s.reaktionen.has(schluessel)) {
        if (liste.filter((z) => z[2] === geraet).length >= s.grenzeProGeraet) return antwort(400, { code: "P0001", message: "grenze" });
        s.reaktionen.set(schluessel, true);
      }
      if (!an) s.reaktionen.delete(schluessel);
      return antwort(200, [...s.reaktionen.keys()].filter((k) => k.startsWith(`${karte}|${art}|`)).length);
    }
    if (req.method === "GET" && url.pathname === "/rest/v1/admin_protokoll") {
      return antwort(200, istAdmin ? s.protokoll.slice(0, 30) : []);
    }
    return antwort(404, { msg: "unbekannt" });
  });

  return new Promise((fertig) => {
    server.listen(0, "127.0.0.1", () => {
      s.url = `http://127.0.0.1:${server.address().port}`;
      s.stoppen = () => new Promise((r) => server.close(r));
      fertig(s);
    });
  });
}
