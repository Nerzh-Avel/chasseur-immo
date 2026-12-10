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
