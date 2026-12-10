import { describe, expect, it } from "vitest";
import { openDb } from "../scripts/node-db";
import { inlineParams, replay, snapshot, type Remote } from "../scripts/mirror";
import { ingestResult, loadSettings } from "../src/engine/pipeline";
import { processEmailQueue } from "../src/engine/email-queue";
import { CARD_SQL } from "../src/engine/card";
import type { RawAd, SourceTaskResult } from "../src/engine/types";

// Fausse base « distante » (SQLite) qui se comporte comme l'API D1 : instructions SQL sans paramètres.
function fakeRemote() {
  const db = openDb(":memory:");
  let calls = 0;
  const remote: Remote = {
    async exec(statements) {
      calls++;
      return statements.map((s) => db.raw.prepare(s).all() as Record<string, unknown>[]);
    },
  };
  return { db, remote, calls: () => calls };
}

// Données de TEST uniquement.
const house = (over: Partial<RawAd> = {}): RawAd => ({
  source: "bienici", sourceId: "M1", url: "https://example.invalid/M1", title: "Maison test miroir",
  description: "Maison de test : 4 chambres, garage double, jardin de 900 m², l'entrée « c'est ici ? » ; bon état.",
  price: 340000, priceIncludesFees: true, surface: 125, land: 1200, bedrooms: 4, floors: 1, dpe: "C",
  city: "Romagnat", postalCode: "63540", insee: "63307", geoPrecision: "commune", photos: ["https://example.invalid/p.jpg"], propertyType: "house", ...over,
});
const result = (ads: RawAd[]): SourceTaskResult => ({ source: "bienici", task: "all", ok: true, ads, warnings: [], httpCalls: 1, durationMs: 1, covered: ["63307"] });

async function mirrorPass(remote: Remote, fn: (db: Awaited<ReturnType<typeof snapshot>>) => Promise<void>, between?: () => void) {
  const local = await snapshot(remote);
  await fn(local);
  between?.();
  await replay(remote, local.log);
  return local.log;
}

describe("moteur miroir (version gratuite GitHub Actions)", () => {
  it("SQL littéral : apostrophes, points d'interrogation et valeurs spéciales", () => {
    expect(inlineParams("UPDATE t SET a = ?, b = ?, c = 'x?' WHERE d = ?", ["l'été ?", null, true])).toBe("UPDATE t SET a = 'l''été ?', b = NULL, c = 'x?' WHERE d = 1");
    expect(() => inlineParams("SELECT ?", [])).toThrow();
  });

  it("le résultat sur la base distante est celui d'une exécution directe, y compris les identifiants", async () => {
    const { db: remoteDb, remote } = fakeRemote();
    remoteDb.raw.exec("INSERT INTO source_runs(source, started_at, finished_at, ok) VALUES('bienici', '2026-01-01', '2026-01-01', 1)");
    // événement déjà traité, absent de la copie : les nouveaux identifiants doivent continuer après lui
    remoteDb.raw.exec("INSERT INTO events(property_id, type, at, payload, notified) VALUES('x', 'new', '2026-01-01', '{}', 1)");

    await mirrorPass(remote, async (db) => { await ingestResult({ db, fetcher: fetch }, await loadSettings(db), result([house()])); });
    let props = remoteDb.raw.prepare("SELECT * FROM properties").all() as any[];
    expect(props).toHaveLength(1);
    expect(props[0].compatible).toBe(0);
    expect(props[0].first_price).toBe(340000);
    expect(JSON.parse(props[0].data).description ?? JSON.parse(props[0].data).descriptions[0].text).toContain("« c'est ici ? »");
    const ev1 = remoteDb.raw.prepare("SELECT id, type FROM events ORDER BY id").all() as any[];
    expect(ev1.map((e) => e.type)).toEqual(["new", "new"]);
    expect(ev1[1].id).toBe(2);

    // Pendant le passage suivant, l'utilisatrice met le bien en favori depuis l'application : rien ne doit être écrasé.
    await mirrorPass(remote, async (db) => { await ingestResult({ db, fetcher: fetch }, await loadSettings(db), result([house({ price: 295000 })])); },
      () => remoteDb.raw.exec(`UPDATE properties SET favorite = 1, notes = 'visiter samedi' WHERE id = '${props[0].id}'`));
    props = remoteDb.raw.prepare("SELECT * FROM properties").all() as any[];
    expect(props[0].compatible).toBe(1);
    expect(props[0].favorite).toBe(1);
    expect(props[0].notes).toBe("visiter samedi");
    const types = (remoteDb.raw.prepare("SELECT type FROM events ORDER BY id").all() as any[]).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["price_drop", "became_compatible"]));
    expect((remoteDb.raw.prepare("SELECT COUNT(*) AS n FROM price_history").get() as any).n).toBe(2);

    // La carte assemblée par la base (ce que lit l'application) est un JSON valide et complet.
    const card = JSON.parse((remoteDb.raw.prepare(`SELECT ${CARD_SQL} AS j FROM properties p`).get() as any).j);
    expect(card).toMatchObject({ price: 295000, firstPrice: 340000, favorite: true, hasNotes: true, compatible: true, city: "Romagnat" });
  });

  it("un passage sans changement n'écrit presque rien (quota d'écritures gratuit)", async () => {
    const { db: remoteDb, remote } = fakeRemote();
    remoteDb.raw.exec("INSERT INTO source_runs(source, started_at, finished_at, ok) VALUES('bienici', '2026-01-01', '2026-01-01', 1)");
    await mirrorPass(remote, async (db) => { await ingestResult({ db, fetcher: fetch }, await loadSettings(db), result([house(), house({ sourceId: "M2", price: 250000, insee: "63070", city: "Ceyrat" })])); });
    const log = await mirrorPass(remote, async (db) => { await ingestResult({ db, fetcher: fetch }, await loadSettings(db), result([house(), house({ sourceId: "M2", price: 250000, insee: "63070", city: "Ceyrat" })])); });
    expect(log.length).toBeLessThanOrEqual(1);
  });

  it("les alertes e-mail mises en file sont traitées puis retirées de la file", async () => {
    const { db: remoteDb, remote } = fakeRemote();
    const html = `<a href="https://www.leboncoin.fr/ad/ventes_immobilieres/3333333333">Maison 6 pièces 140 m²</a> 279 000 € Romagnat 63540 4 chambres`;
    remoteDb.raw.prepare("INSERT INTO email_queue(received_at, body) VALUES(?, ?)").run("2026-01-01", JSON.stringify({ emails: [{ subject: "Alerte", html }] }));
    await mirrorPass(remote, async (db) => { await processEmailQueue(db, fetch, await loadSettings(db)); });
    expect((remoteDb.raw.prepare("SELECT COUNT(*) AS n FROM email_queue").get() as any).n).toBe(0);
    const ad = remoteDb.raw.prepare("SELECT raw FROM ads").get() as any;
    expect(JSON.parse(ad.raw)).toMatchObject({ price: 279000, surface: 140, city: "Romagnat" });
    expect((remoteDb.raw.prepare("SELECT ok FROM source_runs WHERE source = 'email'").get() as any).ok).toBe(1);
  });

  it("les écritures sont envoyées par paquets", async () => {
    const { remote, calls } = fakeRemote();
    const log = Array.from({ length: 30 }, (_, i) => `INSERT INTO kv(key, value) VALUES('k${i}', '${"x".repeat(100)}')`);
    const r = await replay(remote, log, 1000);
    expect(r.requests).toBeGreaterThan(3);
    expect(calls()).toBe(r.requests);
  });
});
