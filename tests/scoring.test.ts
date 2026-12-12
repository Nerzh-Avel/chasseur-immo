import { describe, expect, it } from "vitest";
import { analyzeProperty, type PropertyInput } from "../src/engine/scoring";
import { defaultSettings } from "../src/engine/settings";

const base: PropertyInput = {
  price: 270000, priceIncludesFees: true, surface: 120, land: 1100, bedrooms: 4, floors: 1, dpe: "C",
  city: "Romagnat", postalCode: "63540", insee: "63307", geoPrecision: "commune", propertyType: "house",
  text: "Maison de plain-pied en bon état, 4 chambres, garage double, beau jardin de 900 m².",
};

describe("notation et compatibilité", () => {
  const s = defaultSettings();
  it("une maison qui coche tout est compatible et bien notée, avec explication", () => {
    const a = analyzeProperty(base, s);
    expect(a.compatible).toBe(true);
    expect(a.score).toBeGreaterThanOrEqual(75);
    expect(a.scoreLines.reduce((x, l) => x + l.max, 0)).toBeCloseTo(100, 0);
    expect(a.scoreLines.every((l) => l.explanation.length > 5)).toBe(true);
    expect(a.facts.garden.certainty).toBe("confirmé");
  });
  it("un prix hors budget rend le bien incompatible quelle que soit la note", () => {
    const a = analyzeProperty({ ...base, price: 340000 }, s);
    expect(a.compatible).toBe(false);
  });
  it("l'absence confirmée de garage exclut le bien", () => {
    const a = analyzeProperty({ ...base, text: "Maison 4 chambres, sans garage, jardin de 900 m²." }, s);
    expect(a.compatible).toBe(false);
  });
  it("un viager est exclu", () => {
    expect(analyzeProperty({ ...base, isViager: true }, s).compatible).toBe(false);
  });
  it("une information manquante n'élimine pas le bien mais est signalée « à vérifier »", () => {
    const a = analyzeProperty({ ...base, land: undefined, text: "Maison 4 chambres avec garage." }, s);
    expect(a.facts.garden.certainty).toBe("inconnu");
    expect(a.compatible).toBe(true);
    expect(a.compatibleWithUnknowns).toBe(true);
    expect(a.toVerify.join(" ")).toMatch(/jardin/i);
  });
  it("le jardin estimé à partir du terrain est marqué « estimé » et jamais confirmé", () => {
    const a = analyzeProperty({ ...base, text: "Maison 4 chambres, garage." }, s);
    expect(a.facts.garden.certainty).toBe("estimé");
    expect(a.facts.garden.value).toBeLessThan(1100);
  });
  it("un terrain trop petit exclut le bien", () => {
    const a = analyzeProperty({ ...base, land: 400, text: "Maison 4 chambres, garage." }, s);
    expect(a.compatible).toBe(false);
  });
  it("les catégories suivent les seuils 90/75/60", () => {
    const a = analyzeProperty(base, s);
    const expected = a.score >= 90 ? "exceptionnelle" : a.score >= 75 ? "tres_interessante" : a.score >= 60 ? "a_etudier" : "faible";
    expect(a.category).toBe(expected);
  });
});

describe("nouveaux critères : surface maximale, terrain maximal, mitoyenneté", () => {
  const s = defaultSettings();
  it("budget relevé à 320 000 € : une maison à 315 000 € est compatible", () => {
    expect(s.budgetMax).toBe(320000);
    expect(analyzeProperty({ ...base, price: 315000 }, s).compatible).toBe(true);
  });
  it("au-delà de 160 m² habitables, le bien est exclu ; 160 m² pile passe", () => {
    const a = analyzeProperty({ ...base, surface: 175 }, s);
    expect(a.compatible).toBe(false);
    expect(a.criteria.find((c) => c.key === "surface")?.detail).toMatch(/dépasse/);
    expect(analyzeProperty({ ...base, surface: 160 }, s).compatible).toBe(true);
  });
  it("au-delà de 1 500 m² de terrain, le bien est exclu ; terrain inconnu = à vérifier", () => {
    expect(analyzeProperty({ ...base, land: 1800 }, s).compatible).toBe(false);
    expect(analyzeProperty({ ...base, land: 1500 }, s).compatible).toBe(true);
    const u = analyzeProperty({ ...base, land: undefined }, s);
    expect(u.criteria.find((c) => c.key === "terrain")?.status).toBe("inconnu");
  });
  it("une maison mitoyenne, même d'un seul côté, est exclue", () => {
    expect(analyzeProperty({ ...base, text: base.text + " Maison mitoyenne par le garage." }, s).compatible).toBe(false);
    expect(analyzeProperty({ ...base, text: base.text + " Pavillon jumelé." }, s).compatible).toBe(false);
  });
  it("« non mitoyenne », « sans mitoyenneté » ou « mur mitoyen » n'excluent pas le bien", () => {
    for (const extra of [" Maison individuelle non mitoyenne.", " Aucune mitoyenneté.", " Terrain clos par un mur mitoyen."])
      expect(analyzeProperty({ ...base, text: base.text + extra }, s).compatible, extra).toBe(true);
  });
  it("les limites peuvent être désactivées (0 = sans limite)", () => {
    const s2 = { ...s, maxSurface: 0, maxLand: 0, excludeSemiDetached: false };
    expect(analyzeProperty({ ...base, surface: 200, land: 3000 }, s2).compatible).toBe(true);
  });
});

describe("critère DPE", () => {
  const s = defaultSettings();
  it("par défaut, DPE de A à D ; sans seuil, tous les DPE sont acceptés", () => {
    expect(s.maxDpe).toBe("D");
    expect(analyzeProperty({ ...base, dpe: "G" }, s).compatible).toBe(false);
    expect(analyzeProperty({ ...base, dpe: "G" }, { ...s, maxDpe: "" }).compatible).toBe(true);
  });
  it("avec « A à D », un DPE E est exclu, un DPE D passe, un DPE inconnu est à vérifier", () => {
    const s2 = { ...s, maxDpe: "D" };
    expect(analyzeProperty({ ...base, dpe: "E" }, s2).compatible).toBe(false);
    expect(analyzeProperty({ ...base, dpe: "D" }, s2).compatible).toBe(true);
    const u = analyzeProperty({ ...base, dpe: undefined }, s2);
    expect(u.compatible).toBe(true);
    expect(u.criteria.find((c) => c.key === "dpe")?.status).toBe("inconnu");
  });
});
