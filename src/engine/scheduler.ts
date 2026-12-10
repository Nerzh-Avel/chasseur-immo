import type { Db } from "./db";
import { SCRAPED_SOURCES } from "./pipeline";
import { kvGet, kvSet, nowIso } from "./db";
import type { Fetcher, SourceId } from "./types";
import { dueSources, loadSettings, reanalyzeAll, runSource, type RunSummary } from "./pipeline";
import { runAiAnalyses } from "./ai";
import { processEmailQueue } from "./email-queue";
import { processNotifications, sendEmail, sendNtfy, sendPushToAll, type NotifyEnv } from "./notify";
import { SOURCE_LABELS } from "./settings";

export interface TickEnv extends NotifyEnv {
  anthropicApiKey?: string;
}

/**
 * Un « tick » du moteur (appelé par le cron toutes les 5 minutes, ou manuellement) :
 * collecte des sources dues, analyse IA des biens présélectionnés, notifications.
 */
export async function tick(db: Db, fetcher: Fetcher, env: TickEnv, opts: { force?: boolean; trigger?: string; only?: SourceId[]; log?: (m: string) => void } = {}): Promise<{ runs: RunSummary[]; ai: number; notifications: number }> {
  const log = opts.log;
  const lock = await kvGet<{ at: string }>(db, "tick_lock");
  if (lock && Date.now() - Date.parse(lock.at) < 10 * 60000 && !opts.force) {
    log?.("Un passage est déjà en cours : ignoré.");
    return { runs: [], ai: 0, notifications: 0 };
  }
  await kvSet(db, "tick_lock", { at: nowIso() });
  try {
    const settings = await loadSettings(db);
    await reanalyzeAll(db, settings);
    let sources = await dueSources(db, settings, opts.force);
    if (opts.only) sources = sources.filter((s) => opts.only!.includes(s));
    // Recherches demandées depuis l'application et confiées au planificateur (sources lentes)
    const request = opts.only ? null : await kvGet<{ sources: SourceId[] }>(db, "run_request");
    if (request) {
      const extra = SCRAPED_SOURCES.filter((s) => request.sources.includes(s) && settings.sources[s]?.enabled);
      sources = SCRAPED_SOURCES.filter((s) => sources.includes(s) || extra.includes(s));
      await db.prepare("DELETE FROM kv WHERE key = 'run_request'").run();
    }
    const runs: RunSummary[] = [];
    const mail = await processEmailQueue(db, fetcher, settings, log);
    if (mail) runs.push(mail);
    for (const s of sources) runs.push(await runSource({ db, fetcher, log }, s, opts.trigger ?? "cron"));
    const ai = await runAiAnalyses(db, settings, env.anthropicApiKey, opts.force ? 6 : 3, log);
    const notifications = await processNotifications(db, settings, env, fetcher, log);
    await maybeSendInitialSummary(db, fetcher, env, settings.notifications.push, log);
    await kvSet(db, "last_tick", { at: nowIso(), trigger: opts.trigger ?? "cron", sources });
    return { runs, ai, notifications };
  } finally {
    await db.prepare("DELETE FROM kv WHERE key = 'tick_lock'").run();
  }
}

/** Après la toute première recherche complète, un seul message récapitulatif (pas une notification par annonce). */
async function maybeSendInitialSummary(db: Db, fetcher: Fetcher, env: TickEnv, push: boolean, log?: (m: string) => void) {
  if (await kvGet(db, "initial_summary")) return;
  const settings = await loadSettings(db);
  const enabled = (Object.keys(settings.sources) as SourceId[]).filter((s) => s !== "email" && settings.sources[s].enabled);
  const okRows = (await db.prepare("SELECT DISTINCT source FROM source_runs WHERE ok = 1").all<{ source: string }>()).results.map((r) => r.source);
  if (!enabled.every((s) => okRows.includes(s))) return;
  const c = await db.prepare("SELECT COUNT(*) AS total, SUM(compatible) AS comp, SUM(CASE WHEN compatible = 1 AND score >= 90 THEN 1 ELSE 0 END) AS exc FROM properties WHERE status = 'active'").first<{ total: number; comp: number; exc: number }>();
  const title = "Première recherche terminée";
  const body = `${c?.total ?? 0} maisons suivies sur ${enabled.map((s) => SOURCE_LABELS[s]).join(", ")} · ${c?.comp ?? 0} compatibles · ${c?.exc ?? 0} exceptionnelles. Les prochaines nouveautés vous seront signalées une par une.`;
  await kvSet(db, "initial_summary", { at: nowIso(), ...c });
  const content = { title, body, url: `${env.appUrl}/#/`, originalUrl: `${env.appUrl}/#/`, html: `<h2>${title}</h2><p>${body}</p><p><a href="${env.appUrl}">Ouvrir l'application</a></p>`, text: body, tag: "initial" };
  try {
    if (push) await sendPushToAll(db, fetcher, env, { title, body, url: content.url, tag: "initial" });
    if (settings.notifications.email && settings.notifications.emailTo && env.resendApiKey) await sendEmail(fetcher, env, settings.notifications.emailTo, content);
    if (settings.notifications.ntfyTopic) await sendNtfy(fetcher, settings.notifications.ntfyTopic, content);
  } catch (e) {
    log?.(`Récapitulatif initial non envoyé : ${(e as Error).message}`);
  }
}
