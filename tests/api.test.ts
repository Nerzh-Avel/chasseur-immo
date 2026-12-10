import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processEmailQueue } from "../src/engine/email-queue";
import { loadSettings } from "../src/engine/pipeline";
import { openDb } from "../scripts/node-db";
import worker from "../src/worker/index";

let env: any;
const pending: Promise<unknown>[] = [];
const ctx: any = { waitUntil: (p: Promise<unknown>) => pending.push(p.catch(() => {})), passThroughOnException() {} };
const call = (path: string, init: RequestInit & { cookie?: string } = {}) =>
  worker.fetch(new Request(`https://app.example.invalid${path}`, { ...init, headers: { ...(init.headers as any), ...(init.cookie ? { Cookie: init.cookie } : {}), ...(init.body ? { "Content-Type": "application/json" } : {}) } }), env, ctx);

async function login(pw = "bon-mot-de-passe") {
  const r = await call("/api/login", { method: "POST", body: JSON.stringify({ password: pw }) });
  return { r, cookie: (r.headers.get("Set-Cookie") ?? "").split(";")[0] };
}

beforeEach(() => {
  env = {
    DB: openDb(":memory:"), ASSETS: { fetch: async () => new Response("<html>app</html>", { headers: { "Content-Type": "text/html" } }) },
    GITHUB_REPO: "exemple/chasseur-immo", GITHUB_TOKEN: "jeton-github-test",
    APP_PASSWORD: "bon-mot-de-passe", SESSION_SECRET: "s".repeat(40), INGEST_TOKEN: "jeton-ingest", APP_URL: "https://app.example.invalid", CRON_MINUTES: "5",
  };
});

afterEach(() => vi.restoreAllMocks());

/** Intercepte les appels à GitHub (aucun appel réel pendant les tests). */
function fakeGithub(status = 204) {
  const calls: { url: string; body: any; auth: string | null }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (u: any, init?: any) => {
    calls.push({ url: String(u), body: JSON.parse(init?.body ?? "{}"), auth: new Headers(init?.headers).get("Authorization") });
    return new Response(null, { status });
  });
  return calls;
}

describe("sécurité de l'accès", () => {
  it("refuse l'accès aux données sans connexion", async () => {
    for (const p of ["/api/properties", "/api/settings", "/api/health", "/api/dashboard"]) expect((await call(p)).status).toBe(401);
  });
  it("connexion avec le bon mot de passe : cookie HttpOnly, Secure, SameSite=Strict", async () => {
    const { r, cookie } = await login();
    expect(r.status).toBe(200);
    const sc = r.headers.get("Set-Cookie")!;
    expect(sc).toMatch(/HttpOnly/i); expect(sc).toMatch(/Secure/i); expect(sc).toMatch(/SameSite=Strict/i);
    expect((await call("/api/properties", { cookie })).status).toBe(200);
  });
  it("un cookie falsifié est refusé", async () => {
    const { cookie } = await login();
    const forged = cookie.slice(0, -3) + "abc";
    expect((await call("/api/properties", { cookie: forged })).status).toBe(401);
  });
  it("bloque après 5 mauvais mots de passe", async () => {
    for (let i = 0; i < 5; i++) expect((await login("faux")).r.status).toBe(401);
    expect((await login()).r.status).toBe(429);
  });
  it("ajoute les en-têtes de sécurité", async () => {
    const r = await call("/");
    expect(r.headers.get("X-Frame-Options")).toBe("DENY");
    expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
  it("l'ingestion d'e-mails exige le jeton", async () => {
    expect((await call("/api/ingest/email", { method: "POST", body: "{}" })).status).toBe(401);
  });
});

describe("API", () => {
  it("réglages : lecture, modification validée, réévaluation confiée au moteur", async () => {
    const { cookie } = await login();
    const gh = fakeGithub();
    const g = await (await call("/api/settings", { cookie })).json() as any;
    expect(g.settings.budgetMax).toBe(300000);
    g.settings.budgetMax = 310000;
    const p = await call("/api/settings", { method: "PUT", cookie, body: JSON.stringify(g.settings) });
    expect(p.status).toBe(200);
    expect(((await p.json()) as any).settings.budgetMax).toBe(310000);
    expect(gh.map((c) => c.body.inputs.raison)).toEqual(["réglages"]);
    const bad = await call("/api/settings", { method: "PUT", cookie, body: JSON.stringify({ ...g.settings, budgetMax: -5 }) });
    expect(bad.status).toBe(400);
  });

  it("« Rechercher maintenant » lance le moteur GitHub et mémorise la demande", async () => {
    const { cookie } = await login();
    const gh = fakeGithub();
    const r = await call("/api/run", { method: "POST", cookie, body: JSON.stringify({ source: "figaro" }) });
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).message).toMatch(/lancée/);
    expect(gh).toHaveLength(1);
    expect(gh[0].url).toBe("https://api.github.com/repos/exemple/chasseur-immo/actions/workflows/moteur.yml/dispatches");
    expect(gh[0].body.ref).toBe("main");
    expect(gh[0].auth).toBe("Bearer jeton-github-test");
    const kv: any = await env.DB.prepare("SELECT value FROM kv WHERE key = 'run_request'").first();
    expect(JSON.parse(kv.value).sources).toEqual(["figaro"]);
  });

  it("si GitHub refuse, l'échec est annoncé (jamais présenté comme réussi) et visible dans la santé", async () => {
    const { cookie } = await login();
    fakeGithub(401);
    const r = await call("/api/run", { method: "POST", cookie, body: "{}" });
    expect(r.status).toBe(502);
    expect(((await r.json()) as any).message).toMatch(/impossible/);
    const h: any = await (await call("/api/health", { cookie })).json();
    expect(h.status.dispatch.ok).toBe(false);
    expect(h.status.dispatch.error).toMatch(/401/);
  });

  it("le planificateur Cloudflare réveille le moteur GitHub", async () => {
    const gh = fakeGithub();
    await worker.scheduled({} as any, env, ctx);
    await Promise.all(pending);
    expect(gh).toHaveLength(1);
    expect(gh[0].body.inputs.raison).toBe("cron");
  });

  it("alerte e-mail : chaque annonce garde ses propres prix et surfaces", async () => {
    // E-mail de TEST au format typique d'une alerte (deux annonces fictives)
    const html = `<html><body><p>Nouvelles annonces pour votre recherche</p>
      <table><tr><td><a href="https://www.leboncoin.fr/ad/ventes_immobilieres/1111111111"><img src="https://img.example.invalid/a.jpg"></a></td>
      <td><a href="https://www.leboncoin.fr/ad/ventes_immobilieres/1111111111">Maison 5 pièces 130 m²</a><br>285 000 €<br>Romagnat 63540<br>4 chambres · terrain 1 100 m²</td></tr>
      <tr><td><a href="https://www.leboncoin.fr/ad/ventes_immobilieres/2222222222"><img src="https://img.example.invalid/b.jpg"></a></td>
      <td><a href="https://www.leboncoin.fr/ad/ventes_immobilieres/2222222222">Maison 6 pièces 150 m²</a><br>299 000 €<br>Ceyrat 63122<br>5 chambres</td></tr></table></body></html>`;
    fakeGithub();
    const r = await call("/api/ingest/email", { method: "POST", headers: { Authorization: "Bearer jeton-ingest" }, body: JSON.stringify({ emails: [{ from: "Leboncoin <no-reply@leboncoin.fr>", subject: "Nouvelles annonces", html }] }) });
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).queued).toBe(true);
    await Promise.all(pending);
    // le moteur traite la file au passage suivant
    await processEmailQueue(env.DB, fetch, await loadSettings(env.DB));
    const rows = (await env.DB.prepare("SELECT raw FROM ads ORDER BY key").all()).results.map((x: any) => JSON.parse(x.raw));
    expect(rows.map((x: any) => [x.price, x.surface, x.city, x.photos[0]])).toEqual([
      [285000, 130, "Romagnat", "https://img.example.invalid/a.jpg"],
      [299000, 150, "Ceyrat", "https://img.example.invalid/b.jpg"],
    ]);
    expect(rows[0].land).toBe(1100);
  });
});
