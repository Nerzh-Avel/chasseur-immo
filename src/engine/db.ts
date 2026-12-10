/**
 * Interface minimale compatible Cloudflare D1, implémentée aussi sur node:sqlite
 * pour les tests et l'exécution locale.
 */
export interface DbStatement {
  bind(...values: unknown[]): DbStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface Db {
  prepare(sql: string): DbStatement;
  batch(stmts: DbStatement[]): Promise<unknown[]>;
}

export async function kvGet<T>(db: Db, key: string): Promise<T | null> {
  const row = await db.prepare("SELECT value FROM kv WHERE key = ?").bind(key).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as T) : null;
}
export async function kvSet(db: Db, key: string, value: unknown): Promise<void> {
  await db.prepare("INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, JSON.stringify(value)).run();
}

export const nowIso = () => new Date().toISOString();
