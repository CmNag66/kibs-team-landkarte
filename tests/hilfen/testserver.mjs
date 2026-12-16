// Lokaler Server, der sich für die Tests verhält wie Vercel mit diesem Projekt:
// middleware.js davor, Header aus vercel.json, statische Dateien aus _site/, Funktionen aus api/.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const vercel = JSON.parse(fs.readFileSync(path.join(wurzel, "vercel.json"), "utf8"));
const TYPEN = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json" };

// Vercel-Muster wie "/admin/(.*)" in einen regulären Ausdruck übersetzen (reicht für vercel.json hier).
const muster = (q) => new RegExp("^" + q.replace(/\(\.\*\)/g, "(.*)") + "$");

async function funktion(pfad) {
  const datei = path.join(wurzel, pfad.replace(/^\//, "") + ".mjs");
  if (!datei.startsWith(path.join(wurzel, "api")) || !fs.existsSync(datei) || /[\\/]_/.test(path.relative(wurzel, datei))) return null;
  return import(pathToFileURL(datei).href);
}

export async function serverStarten() {
  const middleware = (await import(pathToFileURL(path.join(wurzel, "middleware.js")).href)).default;

  const server = http.createServer(async (req, res) => {
    const teile = [];
    for await (const t of req) teile.push(t);
    const koerper = Buffer.concat(teile);
    const url = `http://${req.headers.host}${req.url}`;
    const kopf = new Headers();
    for (const [k, v] of Object.entries(req.headers)) kopf.set(k, Array.isArray(v) ? v.join(", ") : v);
    const anfrage = () =>
      new Request(url, { method: req.method, headers: kopf, body: ["GET", "HEAD"].includes(req.method) ? undefined : koerper });

    let antwort = await middleware(anfrage());
    if (antwort.headers.get("x-middleware-next") === "1") antwort = await weiter(anfrage());

    const pfad = new URL(url).pathname;
    const aus = new Headers(antwort.headers);
    for (const regel of vercel.headers) {
      if (muster(regel.source).test(pfad)) for (const h of regel.headers) aus.set(h.key, h.value);
    }
    const kopfZeilen = {};
    aus.forEach((v, k) => {
      if (k !== "set-cookie") kopfZeilen[k] = v;
    });
    const cookies = antwort.headers.getSetCookie();
    if (cookies.length) kopfZeilen["set-cookie"] = cookies;
    res.writeHead(antwort.status, kopfZeilen);
    res.end(Buffer.from(await antwort.arrayBuffer()));
  });

  async function weiter(request) {
    const url = new URL(request.url);
    for (const r of vercel.redirects || []) {
      if (r.source === url.pathname) return new Response(null, { status: 307, headers: { location: r.destination } });
    }
    if (url.pathname.startsWith("/api/")) {
      const modul = await funktion(url.pathname);
      const handler = modul && modul[request.method];
      if (!handler) return new Response("Not Found", { status: modul ? 405 : 404 });
      return handler(request);
    }
    let datei = path.join(wurzel, "_site", decodeURIComponent(url.pathname));
    if (!datei.startsWith(path.join(wurzel, "_site"))) return new Response("Nein", { status: 400 });
    if (fs.existsSync(datei) && fs.statSync(datei).isDirectory()) datei = path.join(datei, "index.html");
    if (!fs.existsSync(datei)) return new Response("Not Found", { status: 404 });
    return new Response(fs.readFileSync(datei), { headers: { "content-type": TYPEN[path.extname(datei)] || "application/octet-stream" } });
  }

  return new Promise((fertig) => {
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      fertig({ url: `http://localhost:${port}`, stoppen: () => new Promise((r) => server.close(r)) });
    });
  });
}
