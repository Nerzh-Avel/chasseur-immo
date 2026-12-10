import type { Db } from "./db";
import { nowIso } from "./db";
import type { RawAd, Settings } from "./types";
import { parseAlertEmail, type IncomingEmail } from "./sources/email";
import { ingestResult, type RunSummary } from "./pipeline";
import type { Fetcher } from "./types";

/** Corps accepté par /api/ingest/email : un e-mail, une liste, ou { emails: [...] }. */
export function emailsFromBody(body: unknown): IncomingEmail[] {
  if (!body || typeof body !== "object") return [];
  if (Array.isArray(body)) return body as IncomingEmail[];
  const b = body as { emails?: IncomingEmail[] };
  return Array.isArray(b.emails) ? b.emails : [body as IncomingEmail];
}

/** Traite les alertes e-mail mises en file par le serveur. */
export async function processEmailQueue(db: Db, fetcher: Fetcher, settings: Settings, log?: (m: string) => void): Promise<RunSummary | null> {
  const rows = (await db.prepare("SELECT id, received_at, body FROM email_queue ORDER BY id LIMIT 50").all<{ id: number; received_at: string; body: string }>()).results;
  if (!rows.length) return null;
  const started = nowIso();
  const t0 = Date.now();
  const ads: RawAd[] = [];
  const warnings: string[] = [];
  let mails = 0;
  for (const r of rows) {
    let list: IncomingEmail[] = [];
    try { list = emailsFromBody(JSON.parse(r.body)); } catch { warnings.push(`Envoi du ${r.received_at} illisible (JSON invalide)`); }
    for (const m of list) {
      mails++;
      const p = parseAlertEmail(m, settings.communes);
      if (!p.links) warnings.push(`Aucune annonce reconnue dans « ${(m.subject ?? "(sans objet)").slice(0, 80)} »`);
      ads.push(...p.ads);
    }
  }
  const run = await db.prepare("INSERT INTO source_runs(source, started_at, trigger) VALUES('email', ?, 'email') RETURNING id").bind(started).first<{ id: number }>();
  const summary = await ingestResult({ db, fetcher, log }, settings, { source: "email", task: "email", ok: true, ads, warnings, httpCalls: 0, durationMs: Date.now() - t0, covered: [] });
  await db.prepare("UPDATE source_runs SET finished_at = ?, ok = 1, ads_found = ?, new_ads = ?, updated_ads = ?, duration_ms = ?, warnings = ? WHERE id = ?")
    .bind(nowIso(), summary.found, summary.newAds, summary.updated, Date.now() - t0, JSON.stringify(summary.warnings.slice(0, 30)), run!.id).run();
  await db.prepare(`DELETE FROM email_queue WHERE id <= ?`).bind(rows[rows.length - 1].id).run();
  log?.(`[email] ${mails} e-mail(s), ${ads.length} annonce(s) lue(s), ${summary.found} pertinente(s), ${summary.newAds} nouvelle(s)`);
  return summary;
}
