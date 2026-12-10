// Passage du moteur dans GitHub Actions (version gratuite).
// 1. copie de la base Cloudflare D1 → 2. recherche, analyse, notifications (code identique) → 3. renvoi des modifications.
// Toute erreur fait échouer le passage (visible dans GitHub et dans la page Santé) : rien n'est maquillé en succès.
import { d1Http, replay, snapshot, type Remote } from "./mirror";
import { openDb } from "./node-db";
import { tick } from "../src/engine/scheduler";
import { kvSet, nowIso } from "../src/engine/db";

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Secret GitHub manquant : ${k}`);
  return v;
};
const t0 = Date.now();
// MIROIR_LOCAL=chemin.db : essai complet en local, la « base distante » étant un fichier SQLite.
const remote: Remote = process.env.MIROIR_LOCAL
  ? (() => { const f = openDb(process.env.MIROIR_LOCAL!); return { async exec(sts: string[]) { return sts.map((s) => f.raw.prepare(s).all() as Record<string, unknown>[]); } }; })()
  : d1Http(need("CF_ACCOUNT_ID"), need("D1_DATABASE_ID"), need("CF_API_TOKEN"));
const env = {
  appUrl: need("APP_URL").replace(/\/+$/, ""),
  vapidSubject: "mailto:chasseur-immo@users.noreply.invalid",
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
  resendApiKey: process.env.RESEND_API_KEY || undefined,
  emailFrom: process.env.EMAIL_FROM || undefined,
};

const db = await snapshot(remote);
console.log(`Copie de la base : ${((Date.now() - t0) / 1000).toFixed(1)} s`);

let failure: unknown = null;
let res: Awaited<ReturnType<typeof tick>> | null = null;
try {
  res = await tick(db, fetch, env, { trigger: process.env.RAISON || "github", force: false, log: (m) => console.log(m) });
} catch (e) {
  failure = e;
  console.error("Le passage du moteur a échoué :", e);
}
await kvSet(db, "engine_info", {
  at: nowIso(),
  ai: !!env.anthropicApiKey,
  email: !!env.resendApiKey,
  run: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  error: failure ? String((failure as Error).message ?? failure).slice(0, 300) : null,
});

// Ménage (une fois par jour) : vieux historiques de passages et événements déjà traités.
const lastPrune = db.raw.prepare("SELECT value FROM kv WHERE key = 'last_prune'").get() as { value: string } | undefined;
if (!lastPrune || Date.now() - Date.parse(JSON.parse(lastPrune.value)) > 864e5) {
  const old = new Date(Date.now() - 90 * 864e5).toISOString();
  db.log.push(`DELETE FROM source_runs WHERE started_at < '${old}'`, `DELETE FROM events WHERE notified != 0 AND at < '${new Date(Date.now() - 365 * 864e5).toISOString()}'`);
  await kvSet(db, "last_prune", nowIso());
}

const r = await replay(remote, db.log);
console.log(`Modifications renvoyées : ${r.statements} écriture(s) en ${r.requests} requête(s). Durée totale ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (res) console.log(JSON.stringify(res.runs.map((x) => ({ source: x.source, ok: x.ok, trouvees: x.found, nouvelles: x.newAds, erreur: x.error }))));
if (failure || res?.runs.some((x) => !x.ok)) {
  console.error("Au moins une source a échoué : voir ci-dessus et la page Santé de l'application.");
  process.exit(failure ? 1 : 0); // une source en erreur est déjà signalée dans l'application ; un plantage du moteur fait échouer le passage
}
