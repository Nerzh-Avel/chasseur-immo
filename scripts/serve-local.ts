// Serveur local : exécute le vrai Worker (src/worker/index.ts) sous Node, avec la base data/local.db
// et l'interface compilée app/dist. Usage : APP_PASSWORD=... npm run local:serve  (port 8788)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { openDb } from "./node-db";
import worker from "../src/worker/index";

const PORT = Number(process.env.PORT ?? 8788);
const DIST = new URL("../app/dist/", import.meta.url).pathname;
const db = openDb(process.env.DB_PATH ?? new URL("../data/local.db", import.meta.url).pathname);
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };

const ASSETS = {
  async fetch(req: Request) {
    const p = normalize(decodeURIComponent(new URL(req.url).pathname)).replace(/^(\.\.[/\\])+/, "");
    for (let file of [join(DIST, p), join(DIST, "index.html")]) {
      try {
        if (!file.startsWith(DIST)) continue;
        if (file.endsWith("/")) file += "index.html";
        const body = await readFile(file);
        return new Response(body, { headers: { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" } });
      } catch { /* suivant */ }
    }
    return new Response("Not found", { status: 404 });
  },
};

const env: any = {
  DB: db, ASSETS,
  APP_PASSWORD: process.env.APP_PASSWORD ?? "local",
  SESSION_SECRET: process.env.SESSION_SECRET ?? "secret-local-de-developpement-uniquement",
  INGEST_TOKEN: process.env.INGEST_TOKEN ?? "jeton-local",
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, RESEND_API_KEY: process.env.RESEND_API_KEY,
  APP_URL: process.env.APP_URL ?? `http://localhost:${PORT}`, CRON_MINUTES: process.env.CRON_MINUTES ?? "10",
  ENGINE: process.env.ENGINE ?? "worker", GITHUB_REPO: process.env.GITHUB_REPO, GITHUB_TOKEN: process.env.GITHUB_TOKEN,
};

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers: req.headers as any, body: req.method === "GET" || req.method === "HEAD" ? undefined : body });
  const pending: Promise<unknown>[] = [];
  const r = await worker.fetch(request, env, { waitUntil: (p: Promise<unknown>) => pending.push(p.catch((e) => console.error(e))), passThroughOnException() {} } as any);
  const headers: Record<string, string | string[]> = {};
  r.headers.forEach((v, k) => { headers[k] = v; });
  const cookies = (r.headers as any).getSetCookie?.() ?? [];
  if (cookies.length) headers["set-cookie"] = cookies;
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(PORT, () => console.log(`Chasseur Immo local : http://localhost:${PORT}`));
