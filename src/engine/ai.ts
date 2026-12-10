import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { Db } from "./db";
import { nowIso } from "./db";
import type { AiAnalysis, Analysis, Settings } from "./types";
import { hashString, refreshProperty, type PropertyData } from "./pipeline";

/** Tarifs publics ($ par million de jetons, entrée / sortie). */
export const MODEL_PRICES: Record<string, { input: number; output: number; label: string }> = {
  "claude-opus-5-5": { input: 4, output: 20, label: "Claude Opus 5.5 (meilleure qualité)" },
  "claude-sonnet-5-5": { input: 2, output: 10, label: "Claude Sonnet 5.5 (équilibré)" },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, label: "Claude Haiku 5.5 (le plus économique)" },
};

const Certainty = z.enum(["confirmé", "estimé", "inconnu"]);
const AiSchema = z.object({
  summary: z.string().describe("Synthèse en 2-3 phrases, en français, pour un acheteur"),
  garage: z.object({ present: z.enum(["oui", "non", "inconnu"]), detail: z.string() }),
  gardenAreaM2: z.object({ value: z.number().nullable(), certainty: Certainty, detail: z.string() }),
  bedrooms: z.object({ value: z.number().nullable(), certainty: Certainty, detail: z.string() }),
  condition: z.object({ level: z.enum(["excellent", "bon", "correct", "travaux_importants", "renovation_complete", "inconnu"]), detail: z.string() }),
  works: z.array(z.string()),
  habitableDuringWorks: z.enum(["oui", "non", "inconnu"]),
  potential: z.array(z.string()),
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  toVerify: z.array(z.string()),
  valueForMoney: z.string(),
  photoFindings: z.array(z.string()),
});

const SYSTEM = `Tu es un chasseur immobilier expert du secteur de Clermont-Ferrand. Tu analyses une annonce de maison pour un acheteur.
Règles impératives :
- N'invente rien. Si une information n'est ni dans le texte ni visible sur les photos, réponds "inconnu" / null et ajoute-la dans toVerify.
- "confirmé" = écrit explicitement dans l'annonce ; "estimé" = déduit (photos, calcul, indices) ; "inconnu" = aucune information.
- Distingue la surface du jardin de la surface totale du terrain (emprise de la maison, garage, cour, allée).
- Un garage doit être un local fermé pour véhicule ; un carport, une place ou un abri ne sont pas un garage.
- Évalue si la maison reste habitable pendant les travaux.
- Les photos peuvent être flatteuses : signale ce qui y est visible (état, défauts, travaux) sans extrapoler.
- Réponds en français, de façon concise (listes de 0 à 6 éléments courts).`;

export function aiInputHash(data: PropertyData): string {
  return hashString(JSON.stringify([data.text, data.price, data.surface, data.land, data.bedrooms, data.photos.slice(0, 4)]));
}

export async function aiCostToday(db: Db): Promise<{ count: number; cost: number }> {
  const since = new Date(Date.now() - 864e5).toISOString();
  const r = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(cost_usd),0) AS c FROM ai_usage WHERE at > ?").bind(since).first<{ n: number; c: number }>();
  return { count: r?.n ?? 0, cost: r?.c ?? 0 };
}

/** Analyse IA des biens présélectionnés (compatibles ou à vérifier, note suffisante), une seule fois par contenu. */
export async function runAiAnalyses(db: Db, settings: Settings, apiKey: string | undefined, maxNow = 3, log?: (m: string) => void): Promise<number> {
  if (!settings.ai.enabled || !apiKey) return 0;
  const today = await aiCostToday(db);
  const budget = Math.min(maxNow, Math.max(0, settings.ai.maxPerDay - today.count));
  if (!budget) return 0;
  const rows = (
    await db
      .prepare("SELECT id, data, analysis, ai_hash FROM properties WHERE status = 'active' AND compatible = 1 AND score >= ? AND user_status != 'refuse' ORDER BY score DESC LIMIT 40")
      .bind(settings.ai.minScoreForAi)
      .all<{ id: string; data: string; analysis: string; ai_hash: string | null }>()
  ).results;
  const client = new Anthropic({ apiKey, maxRetries: 1 });
  let done = 0;
  for (const r of rows) {
    if (done >= budget) break;
    const data: PropertyData = JSON.parse(r.data);
    const h = aiInputHash(data);
    if (r.ai_hash === h) continue;
    const analysis: Analysis = JSON.parse(r.analysis);
    try {
      const ai = await analyzeWithClaude(client, settings, data, analysis);
      const current: Analysis = JSON.parse(r.analysis);
      current.ai = ai;
      await db.prepare("UPDATE properties SET analysis = ?, ai_hash = ?, ai_at = ? WHERE id = ?").bind(JSON.stringify(current), h, nowIso(), r.id).run();
      await db.prepare("INSERT INTO ai_usage(property_id, at, model, input_tokens, output_tokens, cost_usd, ok) VALUES(?, ?, ?, ?, ?, ?, 1)").bind(r.id, nowIso(), ai.model, (ai as any)._in ?? 0, (ai as any)._out ?? 0, ai.costUsd).run();
      await refreshProperty(db, settings, r.id);
      log?.(`[IA] ${r.id} analysé (${ai.costUsd.toFixed(4)} $)`);
      done++;
    } catch (e) {
      const msg = e instanceof Anthropic.APIError ? `${e.status ?? ""} ${e.message}` : (e as Error).message;
      await db.prepare("INSERT INTO ai_usage(property_id, at, model, ok, error, cost_usd) VALUES(?, ?, ?, 0, ?, 0)").bind(r.id, nowIso(), settings.ai.model, msg.slice(0, 500)).run();
      // marquer pour ne pas réessayer en boucle sur le même contenu
      await db.prepare("UPDATE properties SET ai_hash = ? WHERE id = ?").bind(h, r.id).run();
      log?.(`[IA] échec pour ${r.id} : ${msg}`);
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) break;
    }
  }
  return done;
}

async function analyzeWithClaude(client: Anthropic, settings: Settings, data: PropertyData, analysis: Analysis): Promise<AiAnalysis> {
  const facts = {
    prix: data.price,
    prix_frais_inclus: data.priceIncludesFees ?? "inconnu",
    surface_habitable_m2: data.surface,
    terrain_total_m2: data.land,
    pieces: data.rooms,
    chambres_annoncees: data.bedrooms,
    dpe: data.dpe,
    commune: data.city,
    criteres_acheteur: {
      budget_max_frais_inclus: settings.budgetMax,
      surface_min: settings.minSurface,
      jardin_min_m2: settings.minGarden,
      chambres_min: settings.minBedrooms,
      garage: settings.requireGarage ? "obligatoire" : "souhaité",
      travaux: "acceptés si la maison reste habitable pendant les travaux ; pas de rénovation intégrale, pas de ruine, pas de viager",
    },
    pre_analyse_automatique: { a_verifier: analysis.toVerify, criteres: analysis.criteria.map((c) => `${c.label} : ${c.status} (${c.detail})`) },
  };
  const photos = settings.ai.usePhotos ? data.photos.slice(0, settings.ai.maxPhotos) : [];
  const buildContent = (withPhotos: boolean): Anthropic.ContentBlockParam[] => [
    ...(withPhotos ? photos.map((url) => ({ type: "image" as const, source: { type: "url" as const, url } })) : []),
    { type: "text", text: `Données structurées :\n${JSON.stringify(facts, null, 1)}\n\nTexte de l'annonce :\n${data.text.slice(0, 12000)}\n\n${withPhotos && photos.length ? `${photos.length} photo(s) jointe(s) ci-dessus.` : "Aucune photo jointe."}` },
  ];
  const call = (withPhotos: boolean) =>
    client.messages.parse({
      model: settings.ai.model,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: "low", format: zodOutputFormat(AiSchema) },
      messages: [{ role: "user", content: buildContent(withPhotos) }],
    });
  let res;
  try {
    res = await call(photos.length > 0);
  } catch (e) {
    // une photo inaccessible fait échouer la requête : nouvelle tentative sans photos
    if (photos.length && e instanceof Anthropic.BadRequestError) res = await call(false);
    else throw e;
  }
  if (res.stop_reason === "refusal") throw new Error("Analyse refusée par le modèle");
  if (!res.parsed_output) throw new Error(`Réponse IA non exploitable (${res.stop_reason})`);
  const price = MODEL_PRICES[settings.ai.model] ?? MODEL_PRICES["claude-opus-5-5"];
  const inTok = res.usage.input_tokens + (res.usage.cache_creation_input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0);
  const cost = (inTok * price.input + res.usage.output_tokens * price.output) / 1e6;
  return Object.assign({ ...res.parsed_output, model: settings.ai.model, at: nowIso(), costUsd: Math.round(cost * 10000) / 10000 }, { _in: inTok, _out: res.usage.output_tokens });
}
