import type { Db } from "./db";
import { kvGet, kvSet, nowIso } from "./db";
import { buildCard } from "./card";
import type { AiAnalysis, Analysis, Fetcher, RawAd, Settings, SourceId, SourceTaskResult } from "./types";
import { activeCommunes, mergeSettings, officialName } from "./settings";
import { analyzeProperty, ANALYSIS_VERSION, findCommune } from "./scoring";
import { DUPLICATE_THRESHOLD, matchScore, mergeAds, type MergedProperty } from "./dedup";
import { fetchBienici } from "./sources/bienici";
import { fetchNotaires } from "./sources/notaires";
import { fetchFigaro } from "./sources/figaro";
import { fetchParuvendu } from "./sources/paruvendu";

export interface EngineContext {
  db: Db;
  fetcher: Fetcher;
  log?: (msg: string) => void;
}

export async function loadSettings(db: Db): Promise<Settings> {
  return mergeSettings(await kvGet<Partial<Settings>>(db, "settings"));
}

export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function settingsHash(s: Settings): string {
  const { budgetMax, minSurface, maxSurface, maxLand, maxDpe, excludeSemiDetached, minGarden, minBedrooms, requireGarage, requireGarden, excludeViager, excludeFullRenovation, excludeNewBuildProjects, excludeAuctions, secondaryZoneEnabled, communes, weights, referencePricePerM2 } = s;
  return hashString(JSON.stringify({ budgetMax, minSurface, maxSurface, maxLand, maxDpe, excludeSemiDetached, minGarden, minBedrooms, requireGarage, requireGarden, excludeViager, excludeFullRenovation, excludeNewBuildProjects, excludeAuctions, secondaryZoneEnabled, communes: communes.map((c) => [c.insee, c.enabled, c.zone, c.locationScore, c.maxLat]), weights, referencePricePerM2 }));
}

export const SCRAPED_SOURCES: Exclude<SourceId, "email">[] = ["bienici", "notaires", "figaro", "paruvendu"];

async function fetchSource(ctx: EngineContext, source: SourceId, settings: Settings): Promise<SourceTaskResult> {
  const communes = activeCommunes(settings);
  switch (source) {
    case "bienici":
      return fetchBienici(ctx.fetcher, settings, communes);
    case "notaires": {
      const rows = (await ctx.db.prepare("SELECT source_id, updated_marker FROM ads WHERE source = 'notaires'").all<{ source_id: string; updated_marker: string }>()).results;
      return fetchNotaires(ctx.fetcher, settings, communes, new Map(rows.map((r) => [r.source_id, r.updated_marker])));
    }
    case "figaro":
      return fetchFigaro(ctx.fetcher, settings, communes);
    case "paruvendu":
      return fetchParuvendu(ctx.fetcher, settings, communes);
    default:
      throw new Error(`Source non collectable automatiquement : ${source}`);
  }
}

export interface RunSummary {
  source: SourceId;
  ok: boolean;
  found: number;
  newAds: number;
  updated: number;
  removed: number;
  error?: string;
  warnings: string[];
  newProperties: string[];
}

/** Collecte une source et enregistre les résultats. */
export async function runSource(ctx: EngineContext, source: SourceId, trigger: string): Promise<RunSummary> {
  const settings = await loadSettings(ctx.db);
  const started = nowIso();
  const ins = await ctx.db.prepare("INSERT INTO source_runs(source, started_at, trigger) VALUES(?, ?, ?) RETURNING id").bind(source, started, trigger).first<{ id: number }>();
  let result: SourceTaskResult;
  try {
    result = await fetchSource(ctx, source, settings);
  } catch (e) {
    result = { source, task: "all", ok: false, ads: [], error: (e as Error).message, warnings: [], httpCalls: 0, durationMs: 0, covered: [] };
  }
  const summary = await ingestResult(ctx, settings, result);
  await ctx.db
    .prepare("UPDATE source_runs SET finished_at = ?, ok = ?, ads_found = ?, new_ads = ?, updated_ads = ?, removed_ads = ?, http_calls = ?, duration_ms = ?, error = ?, warnings = ? WHERE id = ?")
    .bind(nowIso(), result.ok ? 1 : 0, summary.found, summary.newAds, summary.updated, summary.removed, result.httpCalls, result.durationMs, result.error ?? null, JSON.stringify(summary.warnings.slice(0, 30)), ins!.id)
    .run();
  ctx.log?.(`[${source}] ${result.ok ? "OK" : "ÉCHEC"} — ${result.ads.length} reçues, ${summary.found} pertinentes, ${summary.newAds} nouvelles, ${summary.updated} mises à jour, ${summary.removed} retirées${result.error ? " — " + result.error : ""}`);
  return summary;
}

interface AdRow {
  key: string;
  property_id: string;
  source: string;
  source_id: string;
  raw: string;
  price: number | null;
  status: string;
  missed: number;
  insee: string | null;
  last_seen?: string | null;
}

/** Enregistre le résultat d'une collecte : nouveautés, prix, doublons, retraits. Exporté pour l'ingestion des e-mails. */
export async function ingestResult(ctx: EngineContext, settings: Settings, result: SourceTaskResult): Promise<RunSummary> {
  const db = ctx.db;
  const now = nowIso();
  const summary: RunSummary = { source: result.source, ok: result.ok, found: result.ads.length, newAds: 0, updated: 0, removed: 0, error: result.error, warnings: result.warnings, newProperties: [] };
  // Première collecte réussie d'une source = inventaire initial (pas de notification par annonce).
  // Mémorisé dans kv : l'historique des passages, lui, est purgé au bout de 90 jours.
  const initialized = (await kvGet<string[]>(db, "initialized_sources")) ?? [];
  const priorOk = initialized.includes(result.source) ? { n: 1 } : await db.prepare("SELECT COUNT(*) AS n FROM source_runs WHERE source = ? AND ok = 1 AND finished_at IS NOT NULL").bind(result.source).first<{ n: number }>();
  const initial = result.source !== "email" && (priorOk?.n ?? 0) === 0; // les alertes e-mail sont toujours des nouveautés
  if (result.ok && !initialized.includes(result.source)) await kvSet(db, "initialized_sources", [...initialized, result.source]);
  const dirty = new Set<string>();
  const communes = settings.communes;

  // Doublons internes à la collecte
  const byKey = new Map<string, RawAd>();
  let ignored = 0;
  for (const a of result.ads) {
    if (!a.insee) a.insee = findCommune(a, communes)?.insee;
    // Présélection : on ne conserve que ce qui peut devenir pertinent (les pages incluent des communes voisines).
    const relevant =
      a.propertyType === "house" &&
      !!a.insee && communes.some((c) => c.insee === a.insee) &&
      !(a.price && a.price > settings.budgetMax * 1.25) &&
      !(a.surface && a.surface < settings.minSurface * 0.75) &&
      !isClearlyNorthClermont(a, communes);
    if (!relevant) { ignored++; continue; }
    byKey.set(`${a.source}:${a.sourceId}`, a);
  }
  if (ignored) summary.warnings = [...summary.warnings, `${ignored} annonce(s) hors cible ignorée(s) (commune hors secteur, prix > budget + 25 %, surface trop faible ou autre type de bien)`];
  summary.found = byKey.size;

  for (const [key, ad] of byKey) {
    const existing = await db.prepare("SELECT key, property_id, source, source_id, raw, price, status, missed, insee, last_seen FROM ads WHERE key = ?").bind(key).first<AdRow>();
    if (existing) {
      const prevRaw: RawAd = JSON.parse(existing.raw);
      // conserver les données détaillées déjà obtenues si la collecte n'a ramené qu'un résumé
      const merged: RawAd = { ...prevRaw, ...stripUndefined(ad), photos: ad.photos.length ? ad.photos : prevRaw.photos, description: ad.description && (!ad.descriptionTruncated || !prevRaw.description || prevRaw.descriptionTruncated) ? ad.description : prevRaw.description };
      // Écriture seulement si quelque chose a changé (ou une fois par 12 h pour la date de dernière vue) :
      // l'offre gratuite de la base limite les écritures quotidiennes.
      const rawJson = JSON.stringify(merged);
      const stale = !existing.last_seen || Date.parse(now) - Date.parse(existing.last_seen) > 12 * 3600e3;
      if (rawJson !== existing.raw || existing.missed || existing.status !== "active" || (ad.price ?? null) !== existing.price || stale)
        await db.prepare("UPDATE ads SET raw = ?, price = ?, last_seen = ?, missed = 0, status = 'active', removed_at = NULL, url = ?, insee = ?, updated_marker = ? WHERE key = ?")
          .bind(rawJson, ad.price ?? null, now, ad.url, ad.insee ?? existing.insee, ad.updatedAt ?? null, key).run();
      if (existing.status === "removed") {
        await addEvent(db, existing.property_id, "relisted", { source: ad.source, url: ad.url });
        await db.prepare("UPDATE properties SET status = 'active', relisted_at = ?, removed_at = NULL WHERE id = ?").bind(now, existing.property_id).run();
      }
      if (ad.price && existing.price && ad.price !== existing.price) {
        await db.prepare("INSERT INTO price_history(property_id, ad_key, source, price, at) VALUES(?, ?, ?, ?, ?)").bind(existing.property_id, key, ad.source, ad.price, now).run();
        await addEvent(db, existing.property_id, ad.price < existing.price ? "price_drop" : "price_up", { from: existing.price, to: ad.price, source: ad.source });
        if (ad.price < existing.price) await db.prepare("UPDATE properties SET last_price_drop_at = ? WHERE id = ?").bind(now, existing.property_id).run();
      }
      if (existing.status === "removed" || existing.price !== (ad.price ?? null) || existing.raw !== JSON.stringify(merged)) {
        summary.updated++;
        dirty.add(existing.property_id);
      }
      continue;
    }

    // Nouvelle annonce : rattacher à un bien existant (doublon multi-plateformes) ou créer un bien
    summary.newAds++;
    const propertyId = await findDuplicate(db, ad);
    let pid = propertyId;
    if (!pid) {
      pid = "p_" + hashString(key) + hashString(key + "x").slice(0, 3);
      await db.prepare("INSERT INTO properties(id, created_at, updated_at, first_seen, last_seen, published_at, data, price, first_price, insee, city) VALUES(?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?)")
        .bind(pid, now, now, now, now, ad.publishedAt ?? null, ad.price ?? null, ad.price ?? null, ad.insee ?? null, ad.city ?? null).run();
      await addEvent(db, pid, "new", { source: ad.source, url: ad.url, initial }, initial ? 2 : 0);
      summary.newProperties.push(pid);
    } else {
      await addEvent(db, pid, "new_source", { source: ad.source, url: ad.url }, 2);
      const prop = await db.prepare("SELECT status FROM properties WHERE id = ?").bind(pid).first<{ status: string }>();
      if (prop?.status === "removed") {
        await db.prepare("UPDATE properties SET status = 'active', relisted_at = ?, removed_at = NULL WHERE id = ?").bind(now, pid).run();
        await addEvent(db, pid, "relisted", { source: ad.source, url: ad.url });
      }
    }
    await db.prepare("INSERT INTO ads(key, property_id, source, source_id, url, raw, price, insee, first_seen, last_seen, updated_marker) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(key, pid, ad.source, ad.sourceId, ad.url, JSON.stringify(ad), ad.price ?? null, ad.insee ?? null, now, now, ad.updatedAt ?? null).run();
    if (ad.price) await db.prepare("INSERT INTO price_history(property_id, ad_key, source, price, at) VALUES(?, ?, ?, ?, ?)").bind(pid, key, ad.source, ad.price, now).run();
    dirty.add(pid);
  }

  // Retraits : uniquement sur une collecte réussie, et uniquement pour les communes effectivement couvertes.
  if (result.ok && result.source !== "email" && result.covered.length) {
    const covered = new Set(result.covered);
    const active = (await db.prepare("SELECT key, property_id, insee, missed FROM ads WHERE source = ? AND status = 'active'").bind(result.source).all<AdRow>()).results;
    for (const a of active) {
      if (byKey.has(a.key) || !a.insee || !covered.has(a.insee)) continue;
      const missed = a.missed + 1;
      // deux collectes réussies consécutives sans l'annonce => retirée (évite les faux retraits)
      if (missed >= 2) {
        await db.prepare("UPDATE ads SET missed = ?, status = 'removed', removed_at = ? WHERE key = ?").bind(missed, now, a.key).run();
        summary.removed++;
        dirty.add(a.property_id);
        const left = await db.prepare("SELECT COUNT(*) AS n FROM ads WHERE property_id = ? AND status = 'active'").bind(a.property_id).first<{ n: number }>();
        if ((left?.n ?? 0) === 0) {
          await db.prepare("UPDATE properties SET status = 'removed', removed_at = ? WHERE id = ? AND status = 'active'").bind(now, a.property_id).run();
          await addEvent(db, a.property_id, "removed", { source: result.source });
        }
      } else await db.prepare("UPDATE ads SET missed = ? WHERE key = ?").bind(missed, a.key).run();
    }
  }

  for (const pid of dirty) await refreshProperty(db, settings, pid);
  return summary;
}

export function isClearlyNorthClermont(a: RawAd, communes: Settings["communes"]): boolean {
  const c = communes.find((x) => x.insee === a.insee);
  if (!c?.maxLat) return false;
  if (a.postalCode === "63100") return true;
  return !!(a.lat && a.geoPrecision !== "commune" && (a.geoRadius ?? 0) <= 1000 && a.lat > c.maxLat + 0.01);
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0))) as Partial<T>;
}

async function findDuplicate(db: Db, ad: RawAd): Promise<string | null> {
  if (!ad.insee && !ad.city) return null;
  const rows = (
    await db
      .prepare("SELECT key, property_id, raw FROM ads WHERE (insee = ? OR insee IS NULL) AND (status = 'active' OR removed_at > ?) AND source_id != ?")
      .bind(ad.insee ?? "", new Date(Date.now() - 90 * 864e5).toISOString(), ad.sourceId)
      .all<{ key: string; property_id: string; raw: string }>()
  ).results;
  let best: { pid: string; score: number } | null = null;
  for (const r of rows) {
    const other: RawAd = JSON.parse(r.raw);
    const m = matchScore(ad, other);
    if (m.score >= DUPLICATE_THRESHOLD && (!best || m.score > best.score)) best = { pid: r.property_id, score: m.score };
  }
  return best?.pid ?? null;
}

export async function addEvent(db: Db, propertyId: string, type: string, payload: unknown, notified = 0): Promise<void> {
  await db.prepare("INSERT INTO events(property_id, type, at, payload, notified) VALUES(?, ?, ?, ?, ?)").bind(propertyId, type, nowIso(), JSON.stringify(payload), notified).run();
}

export interface PropertyData extends MergedProperty {
  sources: { key: string; source: string; url: string; price?: number; status: string; firstSeen: string; lastSeen: string; sellerName?: string }[];
}

/** Recalcule la fiche fusionnée et l'analyse d'un bien. */
export async function refreshProperty(db: Db, settings: Settings, pid: string, opts: { force?: boolean } = {}): Promise<Analysis | null> {
  const ads = (await db.prepare("SELECT key, source, url, raw, price, status, first_seen, last_seen FROM ads WHERE property_id = ?").bind(pid).all<{ key: string; source: string; url: string; raw: string; price: number | null; status: string; first_seen: string; last_seen: string }>()).results;
  if (!ads.length) return null;
  const activeAds = ads.filter((a) => a.status === "active");
  const raws = (activeAds.length ? activeAds : ads).map((a) => JSON.parse(a.raw) as RawAd);
  const merged = mergeAds(raws);
  const com = merged.insee ? settings.communes.find((c) => c.insee === merged.insee) : undefined;
  if (com) merged.city = officialName(com);
  const data: PropertyData = {
    ...merged,
    sources: ads.map((a) => {
      const r = JSON.parse(a.raw) as RawAd;
      return { key: a.key, source: a.source, url: a.url, price: a.price ?? undefined, status: a.status, firstSeen: a.first_seen, lastSeen: a.last_seen, sellerName: r.sellerName };
    }),
  };
  const prev = await db.prepare("SELECT compatible, analysis, analysis_key, fingerprint FROM properties WHERE id = ?").bind(pid).first<{ compatible: number; analysis: string | null; analysis_key: string | null; fingerprint: string | null }>();
  const prevAnalysis: Analysis | null = prev?.analysis ? JSON.parse(prev.analysis) : null;
  const ai: AiAnalysis | null = prevAnalysis?.ai ?? null;
  const analysis = analyzeProperty(merged, settings, ai);
  const key = `${ANALYSIS_VERSION}:${settingsHash(settings)}`;
  const fingerprint = JSON.stringify({ price: merged.price ?? null, compatible: analysis.compatible });
  const now = nowIso();
  const firstSeen = ads.map((a) => a.first_seen).sort()[0];
  const lastSeen = ads.map((a) => a.last_seen).sort().slice(-1)[0];
  await db
    .prepare("UPDATE properties SET updated_at = ?, first_seen = ?, last_seen = ?, published_at = COALESCE(?, published_at), data = ?, analysis = ?, card = ?, analysis_key = ?, score = ?, compatible = ?, category = ?, price = ?, insee = ?, city = ?, lat = ?, lon = ?, fingerprint = ? WHERE id = ?")
    .bind(now, firstSeen, lastSeen, merged.publishedAt ?? null, JSON.stringify(data), JSON.stringify(analysis), JSON.stringify(buildCard(pid, data, analysis)), key, analysis.score, analysis.compatible ? 1 : 0, analysis.category, merged.price ?? null, merged.insee ?? null, merged.city ?? null, merged.lat ?? null, merged.lon ?? null, fingerprint, pid)
    .run();
  if (prev && prevAnalysis && prev.compatible === 0 && analysis.compatible) {
    await db.prepare("UPDATE properties SET became_compatible_at = ? WHERE id = ?").bind(now, pid).run();
    const budgetKo = prevAnalysis.criteria.find((c) => c.key === "budget")?.status === "ko";
    await addEvent(db, pid, "became_compatible", { reason: budgetKo ? "price_drop" : "update", price: merged.price });
  }
  return analysis;
}

/** Recalcule toutes les analyses (après modification des réglages ou changement de version). */
export async function reanalyzeAll(db: Db, settings?: Settings): Promise<number> {
  const s = settings ?? (await loadSettings(db));
  const key = `${ANALYSIS_VERSION}:${settingsHash(s)}`;
  const rows = (await db.prepare("SELECT id FROM properties WHERE analysis_key IS NULL OR analysis_key != ?").bind(key).all<{ id: string }>()).results;
  for (const r of rows) await refreshProperty(db, s, r.id);
  return rows.length;
}

export async function lastRuns(db: Db): Promise<Record<string, { started_at: string; ok: number; finished_at: string | null }>> {
  // une lecture indexée par source (et non un parcours de tout l'historique)
  const out: Record<string, { started_at: string; ok: number; finished_at: string | null }> = {};
  for (const s of [...SCRAPED_SOURCES, "email"]) {
    const row = await db.prepare("SELECT started_at, ok, finished_at FROM source_runs WHERE source = ? ORDER BY started_at DESC LIMIT 1").bind(s).first<{ started_at: string; ok: number; finished_at: string | null }>();
    if (row) out[s] = row;
  }
  return out;
}

export async function dueSources(db: Db, settings: Settings, force = false): Promise<SourceId[]> {
  const last = await lastRuns(db);
  const now = Date.now();
  return SCRAPED_SOURCES.filter((s) => {
    const cfg = settings.sources[s];
    if (!cfg?.enabled) return false;
    if (force) return true;
    const l = last[s];
    if (!l) return true;
    const interval = Math.max(cfg.intervalMinutes, settings.searchIntervalMinutes, 5) * 60000;
    // une collecte bloquée (pas de fin) depuis plus de 20 minutes est considérée comme abandonnée
    if (!l.finished_at && now - Date.parse(l.started_at) < 20 * 60000) return false;
    return now - Date.parse(l.started_at) >= interval - 60000;
  });
}

export async function markTick(db: Db): Promise<void> {
  await kvSet(db, "last_tick", nowIso());
}
