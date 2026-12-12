import type { Db } from "../engine/db";
import { kvGet, kvSet, nowIso } from "../engine/db";
import type { Analysis, Fetcher, Settings, SourceId } from "../engine/types";
import { ingestResult, lastRuns, loadSettings, reanalyzeAll, SCRAPED_SOURCES, type PropertyData } from "../engine/pipeline";
import { mergeSettings, SOURCE_LABELS, slugify } from "../engine/settings";
import { tick, type TickEnv } from "../engine/scheduler";
import { getVapidKeys, sendPushToAll } from "../engine/notify";
import { MODEL_PRICES } from "../engine/ai";
import { dispatchEngine, type DispatchEnv, type DispatchState, type EngineMode } from "./dispatch";
import { CARD_SQL } from "../engine/card";
import { bearerOk, checkPassword, clearSessionCookie, createSessionCookie, isAuthenticated } from "./auth";

export interface ApiDeps {
  db: Db;
  fetcher: Fetcher;
  env: TickEnv & DispatchEnv & { appPassword?: string; sessionSecret?: string; ingestToken?: string; cronMinutes: number; plan?: string; engine: EngineMode };
  waitUntil: (p: Promise<unknown>) => void;
  secure: boolean;
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });

const BLOCKED_PLATFORMS = [
  { name: "Leboncoin", reason: "Collecte automatique refusée (protection anti-robot, conditions d'utilisation). Suivi via les alertes e-mail officielles." },
  { name: "SeLoger", reason: "Collecte automatique refusée (protection anti-robot). Suivi via les alertes e-mail officielles." },
  { name: "Logic-Immo", reason: "Intégré à SeLoger, même protection. Suivi via les alertes e-mail officielles." },
  { name: "PAP", reason: "Collecte automatique refusée (HTTP 403). Suivi via les alertes e-mail officielles." },
  { name: "Agences et mandataires (iad, Safti, Capifrance, Orpi, Century 21…)", reason: "Leurs annonces sont très majoritairement diffusées sur Bien'ici et Figaro Immobilier, déjà surveillés ; Capifrance et Safti bloquent la collecte directe." },
];

export async function handleApi(req: Request, deps: ApiDeps): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = req.method;
  const { db } = deps;

  // ------------- Routes publiques -------------
  if (path === "/api/login" && method === "POST") {
    if (!deps.env.appPassword || !deps.env.sessionSecret) return json({ error: "Mot de passe de l'application non configuré" }, 500);
    const body = (await req.json().catch(() => ({}))) as { password?: string };
    const r = await checkPassword(db, body.password ?? "", deps.env.appPassword);
    if (r.locked) return json({ error: "Trop de tentatives. Réessayez dans 15 minutes." }, 429);
    if (!r.ok) return json({ error: "Mot de passe incorrect" }, 401);
    return json({ ok: true }, 200, { "Set-Cookie": await createSessionCookie(deps.env.sessionSecret, deps.secure) });
  }
  if (path === "/api/logout" && method === "POST") return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(deps.secure) });
  if (path === "/api/ingest/email" && method === "POST") {
    if (!bearerOk(req, deps.env.ingestToken)) return json({ error: "Non autorisé" }, 401);
    // Stockage brut sans analyse (l'analyse, coûteuse en calcul, est faite par le moteur au passage suivant).
    const body = await req.text();
    if (!body.trim().startsWith("{") && !body.trim().startsWith("[")) return json({ error: "Corps JSON attendu" }, 400);
    if (body.length > 1_800_000) return json({ error: "Envoi trop volumineux : envoyez moins d'e-mails à la fois" }, 413);
    await db.prepare("INSERT INTO email_queue(received_at, body) VALUES(?, ?)").bind(nowIso(), body).run();
    if (deps.env.engine === "github") deps.waitUntil(dispatchEngine(db, deps.env, "email").catch(() => {}));
    return json({ ok: true, queued: true, message: "Alertes reçues : elles seront analysées au prochain passage du moteur." });
  }

  // ------------- Authentification requise -------------
  if (!deps.env.sessionSecret || !(await isAuthenticated(req, deps.env.sessionSecret))) return json({ error: "Non connecté" }, 401);

  if (path === "/api/me") return json({ ok: true });

  if (path === "/api/dashboard") return json(await dashboard(db, deps));

  if (path === "/api/properties" && method === "GET") return new Response(await listPropertiesRaw(db), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

  let m = path.match(/^\/api\/properties\/([\w-]+)$/);
  if (m && method === "GET") {
    const p = await propertyDetail(db, m[1]);
    return p ? json(p) : json({ error: "Bien introuvable" }, 404);
  }
  if (m && method === "PATCH") {
    const body = (await req.json()) as { user_status?: string; favorite?: boolean; notes?: string; swipe?: string | null };
    const allowed = ["nouveau", "a_contacter", "a_visiter", "visite", "refuse", "archive"];
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (body.user_status !== undefined) { if (!allowed.includes(body.user_status)) return json({ error: "Statut invalide" }, 400); sets.push("user_status = ?"); vals.push(body.user_status); }
    if (body.favorite !== undefined) { sets.push("favorite = ?"); vals.push(body.favorite ? 1 : 0); }
    if (body.notes !== undefined) { sets.push("notes = ?"); vals.push(String(body.notes).slice(0, 20000)); }
    if (body.swipe !== undefined) {
      sets.push("swipe = ?", "swipe_fingerprint = fingerprint");
      vals.push(body.swipe);
    }
    if (!sets.length) return json({ error: "Rien à modifier" }, 400);
    await db.prepare(`UPDATE properties SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, m[1]).run();
    return json({ ok: true });
  }
  m = path.match(/^\/api\/properties\/([\w-]+)\/comments$/);
  if (m && method === "POST") {
    const { text } = (await req.json()) as { text: string };
    if (!text?.trim()) return json({ error: "Commentaire vide" }, 400);
    await db.prepare("INSERT INTO comments(property_id, at, text) VALUES(?, ?, ?)").bind(m[1], nowIso(), text.trim().slice(0, 5000)).run();
    return json({ ok: true });
  }
  m = path.match(/^\/api\/comments\/(\d+)$/);
  if (m && method === "DELETE") {
    await db.prepare("DELETE FROM comments WHERE id = ?").bind(Number(m[1])).run();
    return json({ ok: true });
  }

  if (path === "/api/settings" && method === "GET") {
    const info = await engineInfo(db, deps);
    return json({ settings: await loadSettings(db), models: MODEL_PRICES, sourceLabels: SOURCE_LABELS, aiConfigured: info.ai, emailConfigured: info.email });
  }
  if (path === "/api/settings" && method === "PUT") {
    const incoming = (await req.json()) as Partial<Settings>;
    const s = mergeSettings(incoming);
    const err = validateSettings(s);
    if (err) return json({ error: err }, 400);
    await kvSet(db, "settings", s);
    if (deps.env.engine === "worker") {
      const n = await reanalyzeAll(db, s);
      return json({ ok: true, reanalyzed: n, settings: s, message: `Réglages enregistrés · ${n} biens réévalués` });
    }
    // Moteur GitHub : la réévaluation (coûteuse) est faite par le moteur, lancé immédiatement.
    const d = await dispatchEngine(db, deps.env, "réglages");
    return json({ ok: true, settings: s, message: d.ok ? "Réglages enregistrés · réévaluation des maisons en cours (1 à 3 min)" : "Réglages enregistrés · réévaluation au prochain passage du moteur" });
  }

  if (path === "/api/health") return json(await health(db, deps));

  if (path === "/api/run" && method === "POST") {
    const body = (await req.json().catch(() => ({}))) as { source?: SourceId };
    const wanted: SourceId[] = body.source ? [body.source] : [...SCRAPED_SOURCES];
    if (deps.env.engine === "github") {
      const prev = await kvGet<{ sources: SourceId[] }>(db, "run_request");
      await kvSet(db, "run_request", { at: nowIso(), sources: [...new Set([...(prev?.sources ?? []), ...wanted])] });
      const d = await dispatchEngine(db, deps.env, "manuel");
      return json({ ok: d.ok, message: d.ok ? "Recherche lancée : résultats dans 1 à 3 minutes." : `Lancement immédiat impossible (${d.error}) : la recherche sera faite au prochain passage automatique.` }, d.ok ? 200 : 502);
    }
    const running = await kvGet<{ at: string }>(db, "tick_lock");
    if (running && Date.now() - Date.parse(running.at) < 10 * 60000) return json({ ok: false, message: "Une recherche est déjà en cours." }, 409);
    // Moteur dans le Worker (offre payante) : un travail poursuivi après la réponse est limité à 30 s,
    // les sources lentes sont donc confiées au planificateur.
    const FAST: SourceId[] = ["bienici", "notaires"];
    const now = wanted.filter((s) => FAST.includes(s));
    const later = wanted.filter((s) => !FAST.includes(s));
    if (later.length) {
      const prev = await kvGet<{ sources: SourceId[] }>(db, "run_request");
      await kvSet(db, "run_request", { at: nowIso(), sources: [...new Set([...(prev?.sources ?? []), ...later])] });
    }
    if (now.length) deps.waitUntil(tick(db, deps.fetcher, deps.env, { force: true, trigger: "manuel", only: now }).catch((e) => console.error(e)));
    const names = (l: SourceId[]) => l.map((s) => SOURCE_LABELS[s] ?? s).join(", ");
    return json({ ok: true, message: [now.length ? `${names(now)} : recherche lancée` : "", later.length ? `${names(later)} : programmée dans moins de ${deps.env.cronMinutes} min` : ""].filter(Boolean).join(" · ") });
  }

  if (path === "/api/push/key") return json({ publicKey: (await getVapidKeys(db)).publicKey });
  if (path === "/api/push/subscribe" && method === "POST") {
    const sub = (await req.json()) as { endpoint: string; keys: { p256dh: string; auth: string } };
    if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) return json({ error: "Abonnement invalide" }, 400);
    await db.prepare("INSERT INTO push_subscriptions(endpoint, p256dh, auth, created_at, user_agent) VALUES(?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth")
      .bind(sub.endpoint, sub.keys.p256dh, sub.keys.auth, nowIso(), req.headers.get("User-Agent")?.slice(0, 200) ?? null).run();
    return json({ ok: true });
  }
  if (path === "/api/push/unsubscribe" && method === "POST") {
    const { endpoint } = (await req.json()) as { endpoint: string };
    await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
    return json({ ok: true });
  }
  if (path === "/api/push/test" && method === "POST") {
    const r = await sendPushToAll(db, deps.fetcher, deps.env, { title: "Chasseur Immo", body: "Les notifications fonctionnent sur cet appareil.", url: `${deps.env.appUrl}/#/`, tag: "test" });
    return json(r);
  }

  if (path === "/api/communes/lookup") return json(await lookupCommune(deps.fetcher, url.searchParams.get("q") ?? ""));

  return json({ error: "Route inconnue" }, 404);
}

function validateSettings(s: Settings): string | null {
  if (!(s.budgetMax > 10000 && s.budgetMax < 10_000_000)) return "Budget invalide";
  if (!(s.minSurface >= 0 && s.minSurface < 1000)) return "Surface invalide";
  if (!(s.maxSurface >= 0 && s.maxSurface < 10000)) return "Surface maximale invalide";
  if (s.maxSurface > 0 && s.maxSurface < s.minSurface) return "La surface maximale doit être supérieure à la surface minimale";
  if (!/^[A-G]?$/.test(s.maxDpe ?? "")) return "Classe DPE invalide";
  if (!(s.maxLand >= 0 && s.maxLand < 1_000_000)) return "Terrain maximal invalide";
  if (!(s.minGarden >= 0 && s.minGarden < 100000)) return "Jardin invalide";
  if (!(s.minBedrooms >= 0 && s.minBedrooms < 20)) return "Nombre de chambres invalide";
  if (!s.communes.length) return "Au moins une commune est nécessaire";
  if (Object.values(s.weights).some((w) => !(w >= 0 && w <= 100))) return "Pondération invalide";
  if (!MODEL_PRICES[s.ai.model]) return "Modèle d'IA inconnu";
  if (s.notifications.ntfyTopic && !/^[\w-]{6,64}$/.test(s.notifications.ntfyTopic)) return "Sujet ntfy invalide (6 à 64 caractères, lettres, chiffres, - et _)";
  if (s.notifications.emailTo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.notifications.emailTo)) return "Adresse e-mail invalide";
  return null;
}

const LIST_WHERE = "p.card IS NOT NULL AND (p.status = 'active' OR p.removed_at > ? OR p.favorite = 1 OR p.user_status != 'nouveau')";

/** Liste complète, assemblée par la base : aucun décodage JSON côté serveur. */
async function listPropertiesRaw(db: Db): Promise<string> {
  const rows = (await db.prepare(`SELECT ${CARD_SQL} AS j FROM properties p WHERE ${LIST_WHERE} ORDER BY p.score DESC`).bind(new Date(Date.now() - 60 * 864e5).toISOString()).all<{ j: string }>()).results;
  return `{"properties":[${rows.map((r) => r.j).join(",")}],"generatedAt":${JSON.stringify(nowIso())}}`;
}

async function cards(db: Db, where: string, ...binds: unknown[]): Promise<any[]> {
  const rows = (await db.prepare(`SELECT ${CARD_SQL} AS j FROM properties p WHERE p.card IS NOT NULL AND ${where}`).bind(...binds).all<{ j: string }>()).results;
  return rows.map((r) => JSON.parse(r.j));
}

async function propertyDetail(db: Db, id: string) {
  const r = await db.prepare(`SELECT p.data, p.analysis, p.notes, CASE WHEN p.card IS NULL THEN NULL ELSE ${CARD_SQL} END AS j FROM properties p WHERE p.id = ?`).bind(id).first<{ data: string; analysis: string | null; notes: string | null; j: string | null }>();
  if (!r || !r.analysis || !r.j) return null;
  const prices = (await db.prepare("SELECT source, price, at FROM price_history WHERE property_id = ? ORDER BY at").bind(id).all()).results;
  const events = (await db.prepare("SELECT type, at, payload FROM events WHERE property_id = ? ORDER BY id DESC LIMIT 50").bind(id).all()).results;
  const comments = (await db.prepare("SELECT id, at, text FROM comments WHERE property_id = ? ORDER BY id DESC").bind(id).all()).results;
  return { ...JSON.parse(r.j), data: JSON.parse(r.data), analysis: JSON.parse(r.analysis), notes: r.notes, prices, events, comments };
}

async function dashboard(db: Db, deps: ApiDeps) {
  const since = new Date(Date.now() - 864e5).toISOString();
  const dayStart = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" }));
  dayStart.setHours(0, 0, 0, 0);
  const offset = new Date().getTime() - new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Paris" })).getTime();
  const todayIso = new Date(dayStart.getTime() + offset).toISOString();
  const c = await db.prepare(
    `SELECT COUNT(*) AS watched,
      SUM(CASE WHEN first_seen >= ? THEN 1 ELSE 0 END) AS new_today,
      SUM(compatible) AS compatible,
      SUM(CASE WHEN compatible = 1 AND score >= 90 THEN 1 ELSE 0 END) AS exceptional,
      SUM(CASE WHEN compatible = 1 AND score >= 75 THEN 1 ELSE 0 END) AS very_good,
      SUM(favorite) AS favorites
     FROM properties WHERE status = 'active'`).bind(todayIso).first<Record<string, number>>();
  const initial = await kvGet<{ at: string }>(db, "initial_summary");
  const newToday = initial && initial.at > todayIso
    ? (await db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'new' AND at >= ? AND notified != 2").bind(todayIso).first<{ n: number }>())?.n ?? 0
    : c?.new_today ?? 0;
  const drops = (await db.prepare(
    `SELECT e.property_id, e.at, e.payload FROM events e JOIN properties p ON p.id = e.property_id
     WHERE e.type = 'price_drop' AND p.status = 'active' ORDER BY e.id DESC LIMIT 8`).all<{ property_id: string; at: string; payload: string }>()).results;
  const ids = [...new Set(drops.map((d) => d.property_id))];
  const top = await cards(db, "p.status = 'active' AND p.compatible = 1 AND p.user_status NOT IN ('refuse','archive') ORDER BY p.score DESC LIMIT 6");
  const dmap = new Map((ids.length ? await cards(db, `p.id IN (${ids.map(() => "?").join(",")})`, ...ids) : []).map((p) => [p.id, p]));
  const recent = await cards(db, "p.status = 'active' AND p.first_seen >= ? ORDER BY p.first_seen DESC LIMIT 6", since);
  const h = await agentStatus(db, deps);
  return {
    counts: { ...c, new_today: newToday },
    priceDrops: drops.map((d) => ({ at: d.at, ...JSON.parse(d.payload), property: dmap.get(d.property_id) })).filter((x) => x.property),
    top,
    recent,
    agent: h,
  };
}

/** Clés configurées : dans le Worker (mode worker) ou déclarées par le moteur GitHub à chaque passage. */
async function engineInfo(db: Db, deps: ApiDeps): Promise<{ ai: boolean; email: boolean }> {
  if (deps.env.engine === "worker") return { ai: !!deps.env.anthropicApiKey, email: !!deps.env.resendApiKey };
  const i = await kvGet<{ ai: boolean; email: boolean }>(db, "engine_info");
  return { ai: !!i?.ai, email: !!i?.email };
}

async function agentStatus(db: Db, deps: ApiDeps) {
  const settings = await loadSettings(db);
  const lastTick = await kvGet<{ at: string }>(db, "last_tick");
  const runs = await lastRuns(db);
  const enabled = SCRAPED_SOURCES.filter((s) => settings.sources[s].enabled);
  const lastOk = await db.prepare("SELECT finished_at AS at FROM source_runs WHERE ok = 1 AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 1").first<{ at: string | null }>();
  const failing = enabled.filter((s) => runs[s] && runs[s].finished_at && !runs[s].ok);
  const stale = !lastTick || Date.now() - Date.parse(lastTick.at) > Math.max(30, deps.env.cronMinutes * 4) * 60000;
  const nexts = enabled.map((s) => (runs[s] ? Date.parse(runs[s].started_at) + Math.max(settings.sources[s].intervalMinutes, settings.searchIntervalMinutes) * 60000 : Date.now()));
  const nextAt = nexts.length ? new Date(Math.max(Date.now(), Math.min(...nexts))) : null;
  // le cron passe toutes les N minutes : arrondir au prochain passage
  const step = deps.env.cronMinutes * 60000;
  const nextRun = nextAt ? new Date(Math.ceil(nextAt.getTime() / step) * step).toISOString() : null;
  return {
    state: stale ? "arrêté" : failing.length === enabled.length && enabled.length ? "en panne" : failing.length ? "dégradé" : "actif",
    lastTick: lastTick?.at ?? null,
    lastSuccess: lastOk?.at ?? null,
    nextRun,
    failing: failing.map((s) => SOURCE_LABELS[s]),
    running: !!(await kvGet(db, "tick_lock")),
    engine: deps.env.engine,
    dispatch: deps.env.engine === "github" ? await kvGet<DispatchState>(db, "dispatch") : null,
  };
}

async function health(db: Db, deps: ApiDeps) {
  const settings = await loadSettings(db);
  const status = await agentStatus(db, deps);
  const info = await engineInfo(db, deps);
  const day = new Date(Date.now() - 864e5).toISOString();
  const sources = [];
  for (const s of [...SCRAPED_SOURCES, "email" as const]) {
    const last = await db.prepare("SELECT * FROM source_runs WHERE source = ? ORDER BY id DESC LIMIT 1").bind(s).first<Record<string, unknown>>();
    const lastOk = await db.prepare("SELECT finished_at, ads_found FROM source_runs WHERE source = ? AND ok = 1 ORDER BY started_at DESC LIMIT 1").bind(s).first<{ finished_at: string; ads_found: number }>();
    const errors24 = await db.prepare("SELECT COUNT(*) AS n FROM source_runs WHERE source = ? AND ok = 0 AND started_at > ?").bind(s, day).first<{ n: number }>();
    const runs24 = await db.prepare("SELECT COUNT(*) AS n FROM source_runs WHERE source = ? AND started_at > ?").bind(s, day).first<{ n: number }>();
    const active = await db.prepare("SELECT COUNT(*) AS n FROM ads WHERE source = ? AND status = 'active'").bind(s).first<{ n: number }>();
    const unfinished = last && !last.finished_at && Date.now() - Date.parse(String(last.started_at)) > 20 * 60000;
    sources.push({
      id: s,
      label: SOURCE_LABELS[s],
      enabled: settings.sources[s]?.enabled ?? false,
      intervalMinutes: settings.sources[s]?.intervalMinutes,
      activeAds: active?.n ?? 0,
      lastRun: last ? { ...last, warnings: JSON.parse(String(last.warnings ?? "[]")), interrupted: unfinished } : null,
      lastSuccess: lastOk ?? null,
      errors24h: errors24?.n ?? 0,
      runs24h: runs24?.n ?? 0,
      state: !settings.sources[s]?.enabled ? "désactivée" : s === "email" ? (lastOk ? "active" : "en attente d'alertes") : !last ? "jamais lancée" : unfinished ? "interrompue" : last.ok ? "opérationnelle" : "en erreur",
    });
  }
  const history = (await db.prepare("SELECT id, source, started_at, finished_at, ok, ads_found, new_ads, updated_ads, removed_ads, http_calls, duration_ms, error, trigger FROM source_runs ORDER BY id DESC LIMIT 80").all()).results;
  const ai30 = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(cost_usd), 0) AS cost, SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS errors FROM ai_usage WHERE at > ?").bind(new Date(Date.now() - 30 * 864e5).toISOString()).first<{ n: number; cost: number; errors: number }>();
  const aiLastErr = await db.prepare("SELECT at, error FROM ai_usage WHERE ok = 0 ORDER BY id DESC LIMIT 1").first();
  const notif = (await db.prepare("SELECT channel, COUNT(*) AS n, SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS errors, MAX(at) AS last FROM notifications WHERE at > ? GROUP BY channel").bind(new Date(Date.now() - 30 * 864e5).toISOString()).all()).results;
  const notifErr = await db.prepare("SELECT at, channel, error FROM notifications WHERE ok = 0 ORDER BY id DESC LIMIT 1").first();
  const subs = await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").first<{ n: number }>();
  const dbSize = await db.prepare("SELECT (SELECT COUNT(*) FROM properties) AS properties, (SELECT COUNT(*) FROM ads) AS ads, (SELECT COUNT(*) FROM source_runs) AS runs").first();
  return {
    status,
    sources,
    blockedPlatforms: BLOCKED_PLATFORMS,
    history,
    costs: {
      ai30d: { analyses: ai30?.n ?? 0, usd: Math.round((ai30?.cost ?? 0) * 100) / 100, errors: ai30?.errors ?? 0, lastError: aiLastErr ?? null, configured: info.ai, model: settings.ai.model },
      hosting: deps.env.plan ?? "Cloudflare Workers",
    },
    notifications: { byChannel: notif, lastError: notifErr ?? null, pushDevices: subs?.n ?? 0, emailConfigured: info.email },
    database: dbSize,
    cronMinutes: deps.env.cronMinutes,
    engineInfo: deps.env.engine === "github" ? await kvGet(db, "engine_info") : null,
  };
}

async function lookupCommune(fetcher: Fetcher, q: string) {
  if (q.trim().length < 2) return { results: [] };
  const res = await fetcher(`https://geo.api.gouv.fr/communes?nom=${encodeURIComponent(q)}&fields=nom,code,codesPostaux,centre,departement&boost=population&limit=8`);
  if (!res.ok) return { results: [], error: `Service géographique indisponible (HTTP ${res.status})` };
  const list = (await res.json()) as { nom: string; code: string; codesPostaux: string[]; centre: { coordinates: [number, number] } }[];
  const out = [];
  for (const c of list) {
    let zoneIds: string[] | undefined;
    try {
      const s = (await (await fetcher(`https://www.bienici.com/suggest.json?q=${encodeURIComponent(c.nom)}`)).json()) as { insee_code?: string; zoneIds?: string[] }[];
      zoneIds = s.find((x) => x.insee_code === c.code)?.zoneIds;
    } catch { /* zone Bien'ici facultative */ }
    out.push({ insee: c.code, name: c.nom, postalCodes: c.codesPostaux, center: c.centre.coordinates, bieniciZoneIds: zoneIds, slug: slugify(c.nom) });
  }
  return { results: out };
}
