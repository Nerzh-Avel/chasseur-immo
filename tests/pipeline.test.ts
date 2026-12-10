import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../scripts/node-db";
import { ingestResult, loadSettings } from "../src/engine/pipeline";
import { processNotifications } from "../src/engine/notify";
import { kvSet } from "../src/engine/db";
import type { RawAd, SourceTaskResult } from "../src/engine/types";

// Données de TEST uniquement (annonces fictives, jamais présentées comme réelles).
const house = (over: Partial<RawAd> = {}): RawAd => ({
  source: "bienici", sourceId: "T1", url: "https://example.invalid/annonce/T1", title: "Maison test",
  description: "Maison de test : 4 chambres, garage double, jardin de 900 m², bon état.",
  price: 320000, priceIncludesFees: true, surface: 125, land: 1200, bedrooms: 4, floors: 1, dpe: "C",
  city: "Romagnat", postalCode: "63540", insee: "63307", geoPrecision: "commune", photos: [], propertyType: "house", ...over,
});
const result = (ads: RawAd[], over: Partial<SourceTaskResult> = {}): SourceTaskResult => ({ source: "bienici", task: "all", ok: true, ads, warnings: [], httpCalls: 1, durationMs: 1, covered: ["63307"], ...over });

let db: ReturnType<typeof openDb>;
const ctx = () => ({ db, fetcher: fetch });
const events = async () => (await db.prepare("SELECT type, notified FROM events ORDER BY id").all<{ type: string; notified: number }>()).results;
const prop = async () => (await db.prepare("SELECT * FROM properties").all<any>()).results;

beforeEach(async () => {
  db = openDb(":memory:");
  // une collecte réussie antérieure : les annonces suivantes ne sont plus « initiales »
  await db.prepare("INSERT INTO source_runs(source, started_at, finished_at, ok) VALUES('bienici', '2026-01-01', '2026-01-01', 1)").run();
});

describe("cycle de vie d'une annonce", () => {
  it("nouvelle annonce, baisse de prix qui la rend compatible, retrait, remise en ligne", async () => {
    const s = await loadSettings(db);
    await ingestResult(ctx(), s, result([house()]));
    let [p] = await prop();
    expect(p.compatible).toBe(0); // 320 000 € > budget
    expect((await events()).map((e) => e.type)).toEqual(["new"]);

    await ingestResult(ctx(), s, result([house({ price: 295000 })]));
    [p] = await prop();
    expect(p.compatible).toBe(1);
    expect(p.last_price_drop_at).not.toBeNull();
    const types = (await events()).map((e) => e.type);
    expect(types).toContain("price_drop");
    expect(types).toContain("became_compatible");

    // absente une fois : pas encore retirée ; deux fois : retirée
    await ingestResult(ctx(), s, result([]));
    expect((await prop())[0].status).toBe("active");
    await ingestResult(ctx(), s, result([]));
    expect((await prop())[0].status).toBe("removed");

    // une collecte en échec ne doit jamais provoquer de retrait ni passer pour un succès
    await ingestResult(ctx(), s, result([house({ price: 295000 })]));
    [p] = await prop();
    expect(p.status).toBe("active");
    expect(p.relisted_at).not.toBeNull();
    expect((await events()).map((e) => e.type)).toContain("relisted");
  });

  it("une collecte échouée ne retire aucune annonce", async () => {
    const s = await loadSettings(db);
    await ingestResult(ctx(), s, result([house({ price: 280000 })]));
    for (let i = 0; i < 3; i++) await ingestResult(ctx(), s, result([], { ok: false, error: "HTTP 503" }));
    expect((await prop())[0].status).toBe("active");
  });

  it("une commune non couverte par la collecte ne provoque pas de retrait", async () => {
    const s = await loadSettings(db);
    await ingestResult(ctx(), s, result([house({ price: 280000 })]));
    for (let i = 0; i < 3; i++) await ingestResult(ctx(), s, result([], { covered: ["63124"] }));
    expect((await prop())[0].status).toBe("active");
  });

  it("la même maison sur une autre plateforme est rattachée au même bien", async () => {
    const s = await loadSettings(db);
    await ingestResult(ctx(), s, result([house({ price: 289000 })]));
    await db.prepare("INSERT INTO source_runs(source, started_at, finished_at, ok) VALUES('figaro', '2026-01-01', '2026-01-01', 1)").run();
    await ingestResult(ctx(), s, result([house({ source: "figaro", sourceId: "F9", url: "https://example.invalid/f/F9", price: 292000, surface: 125.5 })], { source: "figaro" }));
    expect(await prop()).toHaveLength(1);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM ads").first<{ n: number }>())!.n).toBe(2);
  });

  it("hors secteur ou autre type de bien : ignoré", async () => {
    const s = await loadSettings(db);
    const r = await ingestResult(ctx(), s, result([house({ insee: "63430", city: "Thiers", postalCode: "63300", sourceId: "X" }), house({ propertyType: "other", sourceId: "Y" })]));
    expect(r.found).toBe(0);
    expect(await prop()).toHaveLength(0);
  });
});

describe("notifications", () => {
  it("une maison compatible est notifiée une seule fois, avec les infos essentielles", async () => {
    const s = await loadSettings(db);
    s.notifications.push = false;
    s.notifications.ntfyTopic = "test-topic";
    s.notifications.minScore = 0;
    s.notifications.quietHours.enabled = false;
    await kvSet(db, "settings", s);
    const sent: any[] = [];
    const fake = (async (url: string, init?: RequestInit) => { sent.push({ url, body: JSON.parse(String(init?.body)) }); return new Response("{}", { status: 200 }); }) as any;
    await ingestResult({ db, fetcher: fake }, s, result([house({ price: 279000 })]));
    const env = { appUrl: "https://app.example.invalid", vapidSubject: "mailto:x@example.invalid" };
    await processNotifications(db, s, env, fake);
    expect(sent).toHaveLength(1);
    const msg = sent[0].body;
    expect(msg.topic).toBe("test-topic");
    expect(msg.title + msg.message).toMatch(/279/);
    expect(msg.title + msg.message).toMatch(/Romagnat/);
    expect(msg.title + msg.message).toMatch(/\d{2}\/100/);
    // nouveau passage : aucun doublon
    await ingestResult({ db, fetcher: fake }, s, result([house({ price: 279000 })]));
    await processNotifications(db, s, env, fake);
    expect(sent).toHaveLength(1);
  });

  it("la première recherche ne déclenche pas une avalanche de notifications", async () => {
    const fresh = openDb(":memory:");
    const s = await loadSettings(fresh);
    s.notifications.push = false; s.notifications.ntfyTopic = "t"; s.notifications.minScore = 0; s.notifications.quietHours.enabled = false;
    const sent: any[] = [];
    const fake = (async (url: string, init?: RequestInit) => { sent.push(url); return new Response("{}"); }) as any;
    await ingestResult({ db: fresh, fetcher: fake }, s, result([house({ price: 279000 }), house({ sourceId: "T2", price: 250000, surface: 140, land: 2000, city: "Ceyrat", insee: "63070", postalCode: "63122", description: "Autre maison test, 5 chambres, garage, jardin 1500 m²" })]));
    await processNotifications(fresh, s, { appUrl: "https://a.invalid", vapidSubject: "mailto:x@example.invalid" }, fake);
    expect(sent).toHaveLength(0);
  });
});
