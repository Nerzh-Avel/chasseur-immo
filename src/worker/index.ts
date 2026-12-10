import { handleApi, type ApiDeps } from "./api";
import { tick } from "../engine/scheduler";
import { dispatchEngine } from "./dispatch";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_PASSWORD?: string;
  SESSION_SECRET?: string;
  INGEST_TOKEN?: string;
  ANTHROPIC_API_KEY?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  APP_URL?: string;
  CRON_MINUTES?: string;
  PLAN?: string;
  /** « github » (par défaut, gratuit) ou « worker » (offre payante) */
  ENGINE?: string;
  GITHUB_REPO?: string;
  GITHUB_TOKEN?: string;
  GITHUB_WORKFLOW?: string;
  GITHUB_REF?: string;
}

function envFor(env: Env, origin: string): ApiDeps["env"] {
  return {
    appUrl: env.APP_URL || origin,
    vapidSubject: "mailto:chasseur-immo@users.noreply.invalid",
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    resendApiKey: env.RESEND_API_KEY,
    emailFrom: env.EMAIL_FROM,
    appPassword: env.APP_PASSWORD,
    sessionSecret: env.SESSION_SECRET,
    ingestToken: env.INGEST_TOKEN,
    cronMinutes: Number(env.CRON_MINUTES ?? 5),
    plan: env.PLAN,
    engine: env.ENGINE === "worker" ? "worker" : "github",
    githubRepo: env.GITHUB_REPO,
    githubToken: env.GITHUB_TOKEN,
    githubWorkflow: env.GITHUB_WORKFLOW,
    githubRef: env.GITHUB_REF,
  };
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(self)",
  "Strict-Transport-Security": "max-age=31536000",
};

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    let res: Response;
    if (url.pathname.startsWith("/api/")) {
      try {
        res = await handleApi(req, {
          db: env.DB as any,
          fetcher: (u, i) => fetch(u, i),
          env: envFor(env, url.origin),
          waitUntil: (p) => ctx.waitUntil(p),
          secure: url.protocol === "https:",
        });
      } catch (e) {
        console.error(e);
        res = new Response(JSON.stringify({ error: "Erreur interne", detail: (e as Error).message }), { status: 500, headers: { "Content-Type": "application/json" } });
      }
    } else {
      res = await env.ASSETS.fetch(req);
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    const e = envFor(env, env.APP_URL ?? "");
    if (e.engine === "github") {
      // Offre gratuite : le Worker se contente de réveiller le moteur hébergé par GitHub Actions.
      ctx.waitUntil(dispatchEngine(env.DB as any, e, "cron").then((r) => console.log(JSON.stringify(r))));
      return;
    }
    ctx.waitUntil(
      tick(env.DB as any, (u, i) => fetch(u, i), e, { trigger: "cron", log: (m) => console.log(m) }).then((r) =>
        console.log(JSON.stringify({ runs: r.runs.map((x) => [x.source, x.ok, x.found, x.newAds]), ai: r.ai, notifications: r.notifications })),
      ),
    );
  },
};
