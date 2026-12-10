// Exécute un passage complet du moteur en local (base SQLite data/local.db).
// Usage : npm run local:run [-- --force] [-- --only=bienici,figaro]
import { openDb } from "./node-db";
import { tick } from "../src/engine/scheduler";

const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith("--only="))?.slice(7).split(",") as any;
const db = openDb(new URL("../data/local.db", import.meta.url).pathname);
const t0 = Date.now();
const res = await tick(db, fetch, {
  appUrl: process.env.APP_URL ?? "http://localhost:8787",
  vapidSubject: "mailto:chasseur-immo@example.invalid",
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  resendApiKey: process.env.RESEND_API_KEY,
}, { force: args.includes("--force"), trigger: "local", only, log: (m) => console.log(m) });
console.log(`Terminé en ${((Date.now() - t0) / 1000).toFixed(1)} s`, JSON.stringify(res.runs.map((r) => ({ s: r.source, ok: r.ok, found: r.found, new: r.newAds, err: r.error, warn: r.warnings.length }))));
