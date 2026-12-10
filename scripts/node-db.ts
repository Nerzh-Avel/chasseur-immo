// Adaptateur « D1 » sur node:sqlite pour les tests, l'exécution locale et le moteur GitHub Actions.
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import type { Db, DbStatement } from "../src/engine/db";

const MIGRATIONS = new URL("../migrations/", import.meta.url);

class Stmt implements DbStatement {
  constructor(private db: DatabaseSync, private sql: string, private params: unknown[] = []) {}
  bind(...values: unknown[]): DbStatement { return new Stmt(this.db, this.sql, values); }
  private p() { return this.params.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v)) as any[]; }
  async first<T>(): Promise<T | null> { return (this.db.prepare(this.sql).get(...this.p()) as T) ?? null; }
  async all<T>(): Promise<{ results: T[] }> { return { results: this.db.prepare(this.sql).all(...this.p()) as T[] }; }
  async run() { const r = this.db.prepare(this.sql).run(...this.p()); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
}

/** Applique les migrations manquantes (même table de suivi que wrangler : d1_migrations). */
export function migrate(raw: DatabaseSync) {
  raw.exec("CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
  const done = new Set((raw.prepare("SELECT name FROM d1_migrations").all() as { name: string }[]).map((r) => r.name));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    raw.exec("BEGIN");
    try {
      raw.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
      raw.prepare("INSERT INTO d1_migrations(name) VALUES(?)").run(f);
      raw.exec("COMMIT");
    } catch (e) { raw.exec("ROLLBACK"); throw e; }
  }
}

export function wrapRaw(raw: DatabaseSync): Db & { raw: DatabaseSync } {
  return {
    raw,
    prepare: (sql: string) => new Stmt(raw, sql),
    batch: async (stmts: DbStatement[]) => { const out = []; for (const s of stmts) out.push(await s.run()); return out; },
  };
}

export function openDb(path: string, doMigrate = true): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  if (doMigrate) migrate(raw);
  return wrapRaw(raw);
}
