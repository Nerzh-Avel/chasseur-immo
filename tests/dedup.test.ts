import { describe, expect, it } from "vitest";
import { DUPLICATE_THRESHOLD, matchScore, mergeAds } from "../src/engine/dedup";
import type { RawAd } from "../src/engine/types";

const a: RawAd = { source: "bienici", sourceId: "1", url: "https://example.invalid/1", price: 265000, surface: 118, land: 950, bedrooms: 4, dpe: "D", insee: "63124", geoPrecision: "commune", photos: ["p1"], propertyType: "house",
  description: "Maison familiale lumineuse avec quatre chambres, garage double et jardin clos arboré, proche écoles et commerces." };

describe("détection des doublons", () => {
  it("reconnaît la même maison publiée sur deux plateformes avec un prix légèrement différent", () => {
    const b: RawAd = { ...a, source: "figaro", sourceId: "x", price: 269000, surface: 118.5, land: 950, description: "Maison familiale lumineuse avec quatre chambres, garage double et jardin clos arboré, proche des écoles." };
    expect(matchScore(a, b).score).toBeGreaterThanOrEqual(DUPLICATE_THRESHOLD);
  });
  it("ne fusionne pas deux maisons différentes de la même commune", () => {
    const c: RawAd = { ...a, source: "figaro", sourceId: "y", price: 289000, surface: 135, land: 600, bedrooms: 5, dpe: "B", description: "Contemporaine de 2015 avec piscine et vue." };
    expect(matchScore(a, c).score).toBeLessThan(DUPLICATE_THRESHOLD);
  });
  it("la fusion garde le prix le plus bas et l'union des photos", () => {
    const m = mergeAds([a, { ...a, source: "figaro", sourceId: "x", price: 259000, photos: ["p2"] }]);
    expect(m.price).toBe(259000);
    expect(m.photos).toEqual(expect.arrayContaining(["p1", "p2"]));
  });
});
