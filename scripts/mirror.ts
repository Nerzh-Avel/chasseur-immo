// Moteur « miroir » : copie locale de la base Cloudflare D1, exécution du moteur, renvoi des seules modifications.
// Utilisé par GitHub Actions (version gratuite). Testé par tests/mirror.test.ts sur une fausse base distante.
import { DatabaseSync } from "node:sqlite";
import type { Db, DbStatement } from "../src/engine/db";
import { migrate } from "./node-db";

/** Accès à la base distante : exécute des requêtes SQL (sans paramètres) et renvoie les lignes de chacune. */
export interface Remote {
  exec(statements: string[]): Promise<Record<string, unknown>[][]>;
}

/** Base D1 via l'API HTTP Cloudflare (même point d'accès que `wrangler d1 execute --remote --command`). */
export function d1Http(accountId: string, databaseId: string, token: string, fetcher: typeof fetch = fetch): Remote {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
  return {
    async exec(statements) {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetcher(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ sql: statements.join(";\n") }) });
          const body = (await res.json().catch(() => null)) as { success?: boolean; errors?: { message: string }[]; result?: { results?: Record<string, unknown>[]; success?: boolean }[] } | null;
          if (!res.ok || !body?.success) throw new Error(`D1 HTTP ${res.status} : ${body?.errors?.map((e) => e.message).join(" ; ") ?? "réponse invalide"}`);
          const out = (body.result ?? []).map((r) => r.results ?? []);
          return out;
        } catch (e) {
          lastErr = e;
          // une erreur SQL ne sert à rien d'être répétée ; une coupure réseau, si
          if (/D1 HTTP 4\d\d/.test(String((e as Error).message)) && !/HTTP 429/.test(String((e as Error).message))) break;
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
      throw lastErr;
    },
  };
}

/** Tables à ID auto-incrémenté dans lesquelles seul le moteur insère : on fixe l'ID pour une réécriture exacte. */
const AUTO_ID = ["events", "source_runs", "price_history", "ai_usage", "notifications"];

/** Ce que le moteur lit (et seulement cela, pour économiser les lectures de l'offre gratuite). */
function snapshotQueries(): [string, string][] {
  const since2d = new Date(Date.now() - 2 * 864e5).toISOString();
  return [
    ["properties", "SELECT * FROM properties"],
    ["ads", "SELECT * FROM ads"],
    ["kv", "SELECT * FROM kv"],
    ["push_subscriptions", "SELECT * FROM push_subscriptions"],
    ["notifications", "SELECT * FROM notifications WHERE property_id IN (SELECT property_id FROM events WHERE notified = 0)"],
    ["events", "SELECT * FROM events WHERE notified = 0"],
    // derniers passages par source (lecture indexée, quelques lignes seulement)
    ...["bienici", "notaires", "figaro", "paruvendu", "email"].map((s): [string, string] => ["source_runs", `SELECT * FROM source_runs WHERE source = '${s}' ORDER BY started_at DESC LIMIT 2`]),
    ["ai_usage", `SELECT * FROM ai_usage WHERE at > '${since2d}'`],
    ["email_queue", "SELECT * FROM email_queue ORDER BY id LIMIT 50"],
  ];
}

export function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number" || typeof v === "bigint") {
    if (typeof v === "number" && !Number.isFinite(v)) return "NULL";
    return String(v);
  }
  return `'${String(v).replace(/'/g, "''")}'`;
}

/** Remplace les « ? » (hors chaînes SQL) par les valeurs littérales. */
export function inlineParams(sql: string, params: unknown[]): string {
  let out = "";
  let i = 0;
  let inStr = false;
  for (let k = 0; k < sql.length; k++) {
    const c = sql[k];
    if (c === "'") inStr = !inStr;
    if (c === "?" && !inStr) {
      if (i >= params.length) throw new Error(`Paramètre manquant dans : ${sql.slice(0, 80)}`);
      out += sqlLiteral(params[i++]);
    } else out += c;
  }
  if (i !== params.length) throw new Error(`Trop de paramètres pour : ${sql.slice(0, 80)}`);
  return out;
}

const isWrite = (sql: string) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql);

/** Base locale qui enregistre chaque écriture (sous forme SQL littérale) pour la rejouer sur la base distante. */
export class RecordingDb implements Db {
  readonly log: string[] = [];
  constructor(readonly raw: DatabaseSync) {}
  prepare(sql: string): DbStatement { return new RecStmt(this, sql, []); }
  async batch(stmts: DbStatement[]) { const out = []; for (const s of stmts) out.push(await s.run()); return out; }

  record(sql: string, params: unknown[], changes: number | null) {
    if (changes === 0) return; // sans effet : inutile de consommer une écriture distante
    const p = params.map((v) => (v === undefined ? null : v));
    if (p.includes("tick_lock") || /'tick_lock'/.test(sql)) return; // verrou local, sans objet à distance (GitHub sérialise les passages)
    let lit = inlineParams(sql, p);
    const m = lit.match(/^\s*INSERT\s+INTO\s+(\w+)\s*\(([^)]*)\)\s*VALUES\s*\(/i);
    if (m && AUTO_ID.includes(m[1]) && !/\bid\b/.test(m[2])) {
      const id = Number((this.raw.prepare("SELECT last_insert_rowid() AS id").get() as { id: number }).id);
      lit = lit.replace(m[0], `INSERT INTO ${m[1]}(id, ${m[2]}) VALUES(${id}, `);
    }
    this.log.push(lit);
  }
}

class RecStmt implements DbStatement {
  constructor(private db: RecordingDb, private sql: string, private params: unknown[]) {}
  bind(...values: unknown[]): DbStatement { return new RecStmt(this.db, this.sql, values); }
  private p() { return this.params.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v)) as any[]; }
  async first<T>(): Promise<T | null> {
    const row = (this.db.raw.prepare(this.sql).get(...this.p()) as T) ?? null;
    if (isWrite(this.sql)) this.db.record(this.sql, this.p(), null);
    return row;
  }
  async all<T>(): Promise<{ results: T[] }> {
    const rows = this.db.raw.prepare(this.sql).all(...this.p()) as T[];
    if (isWrite(this.sql)) this.db.record(this.sql, this.p(), null);
    return { results: rows };
  }
  async run() {
    const r = this.db.raw.prepare(this.sql).run(...this.p());
    if (isWrite(this.sql)) this.db.record(this.sql, this.p(), Number(r.changes));
    return { meta: { changes: Number(r.changes) } };
  }
}

/** Copie locale (en mémoire) de ce dont le moteur a besoin. */
export async function snapshot(remote: Remote): Promise<RecordingDb> {
  const raw = new DatabaseSync(":memory:");
  migrate(raw);
  const qs = snapshotQueries();
  const seqSql = `SELECT ${AUTO_ID.map((t) => `(SELECT COALESCE(MAX(id), 0) FROM ${t}) AS ${t}`).join(", ")}`;
  const res = await remote.exec([...qs.map(([, q]) => q), seqSql]);
  if (res.length !== qs.length + 1) throw new Error(`Copie incomplète de la base (${res.length}/${qs.length + 1} résultats)`);
  raw.exec("BEGIN");
  qs.forEach(([table], i) => {
    for (const row of res[i]) {
      const cols = Object.keys(row);
      raw.prepare(`INSERT OR REPLACE INTO ${table}(${cols.join(", ")}) VALUES(${cols.map(() => "?").join(", ")})`).run(...(cols.map((c) => row[c] ?? null) as any[]));
    }
  });
  // Les identifiants locaux continuent exactement là où en est la base distante.
  const seq = res[qs.length][0] ?? {};
  for (const t of AUTO_ID) {
    raw.prepare("DELETE FROM sqlite_sequence WHERE name = ?").run(t);
    raw.prepare("INSERT INTO sqlite_sequence(name, seq) VALUES(?, ?)").run(t, Number(seq[t] ?? 0));
  }
  raw.exec("COMMIT");
  return new RecordingDb(raw);
}

/** Renvoie les écritures, par paquets (une instruction D1 est limitée à 100 Ko). */
export async function replay(remote: Remote, log: string[], maxChunk = 90_000): Promise<{ statements: number; requests: number }> {
  let chunk: string[] = [];
  let size = 0;
  let requests = 0;
  const flush = async () => {
    if (!chunk.length) return;
    await remote.exec(chunk);
    requests++;
    chunk = [];
    size = 0;
  };
  for (const s of log) {
    if (size + s.length > maxChunk || chunk.length >= 100) await flush();
    chunk.push(s);
    size += s.length;
  }
  await flush();
  return { statements: log.length, requests };
}
