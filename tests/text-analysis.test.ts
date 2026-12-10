import { describe, expect, it } from "vitest";
import { analyzeText } from "../src/engine/text-analysis";

describe("analyse du texte des annonces", () => {
  it("détecte un garage double et les chambres", () => {
    const t = analyzeText("Belle maison de 120 m² avec 4 chambres, garage double, jardin arboré de 800 m² sur un terrain de 1000 m².");
    expect(t.garage.value).toBe("double");
    expect(t.bedrooms.value).toBe(4);
    expect(t.gardenArea.value).toBe(800);
    expect(t.landArea.value).toBe(1000);
  });
  it("distingue l'absence de garage", () => {
    expect(analyzeText("Maison sans garage, stationnement dans la rue.").garage.value).toBe("absent");
  });
  it("repère les viagers", () => {
    expect(analyzeText("Vente en viager occupé, bouquet de 80 000 €.").viager.value).toBe(true);
  });
  it("repère les ruines et rénovations intégrales", () => {
    expect(analyzeText("Maison à rénover entièrement, gros œuvre à reprendre, toiture à refaire.").fullRenovation.value).toBe(true);
    expect(analyzeText("Ancienne grange en ruine à restaurer.").ruin.value).toBe(true);
  });
  it("ne confond pas « pas de travaux » avec des travaux", () => {
    const t = analyzeText("Maison en parfait état, aucun travaux à prévoir, garage.");
    expect(t.fullRenovation.value).toBe(false);
    expect(["neuf", "renove", "bon_etat"]).toContain(t.condition.value);
  });
  it("repère un projet de construction", () => {
    expect(analyzeText("Projet de construction : terrain + maison, contrat CCMI, à bâtir.").buildProject.value).toBe(true);
  });
});

describe("état du bien : cas réels piégeux", () => {
  it("une chaudière de 2013 ne rend pas une maison de 1980 « récente »", () => {
    const t = analyzeText("Construite en 1980. Chauffage au gaz avec chaudière à condensation de 2013, isolation par les murs. Menuiseries à changer (simple vitrage). Des travaux de rénovation thermique et esthétique sont à prévoir.");
    expect(t.condition.value).toBe("travaux");
    expect(t.works).toContain("Menuiseries / fenêtres");
  });
  it("une maison construite en 2015 est récente", () => {
    expect(analyzeText("Maison construite en 2015, aux normes RT 2012.").condition.value).toBe("neuf");
  });
});
