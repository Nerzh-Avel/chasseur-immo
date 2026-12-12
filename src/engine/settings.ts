import type { Commune, Settings, SourceId } from "./types";

/**
 * Communes par défaut. La note de localisation (sur 25) est une préférence
 * modifiable depuis l'application : elle n'est pas une donnée de marché.
 */
export const DEFAULT_COMMUNES: Commune[] = [
  { insee: "63113", name: "Clermont-Ferrand (Sud)", postalCodes: ["63000"], zone: "primaire", enabled: true, locationScore: 21, center: [3.0965, 45.7605], maxLat: 45.772, note: "Seule la partie sud (latitude < 45,772) est retenue lorsque la position est connue." },
  { insee: "63032", name: "Beaumont", postalCodes: ["63110"], zone: "primaire", enabled: true, locationScore: 24, center: [3.0853, 45.75] },
  { insee: "63014", name: "Aubière", postalCodes: ["63170"], zone: "primaire", enabled: true, locationScore: 23, center: [3.1272, 45.752] },
  { insee: "63307", name: "Romagnat", postalCodes: ["63540"], zone: "primaire", enabled: true, locationScore: 24, center: [3.08, 45.7215] },
  { insee: "63070", name: "Ceyrat", postalCodes: ["63122"], zone: "primaire", enabled: true, locationScore: 25, center: [3.0651, 45.7403] },
  { insee: "63272", name: "Pérignat-lès-Sarliève", postalCodes: ["63170"], zone: "primaire", enabled: true, locationScore: 22, center: [3.1444, 45.7324] },
  { insee: "63124", name: "Cournon-d'Auvergne", postalCodes: ["63800"], zone: "primaire", enabled: true, locationScore: 20, center: [3.1885, 45.742] },
  { insee: "63069", name: "Le Cendre", postalCodes: ["63670"], zone: "primaire", enabled: true, locationScore: 19, center: [3.1947, 45.7164] },
  { insee: "63262", name: "Orcet", postalCodes: ["63670"], zone: "secondaire", enabled: true, locationScore: 17, center: [3.1749, 45.7077] },
  { insee: "63302", name: "La Roche-Blanche", postalCodes: ["63670"], zone: "secondaire", enabled: true, locationScore: 17, center: [3.1384, 45.7134] },
  { insee: "63084", name: "Chanonat", postalCodes: ["63450"], zone: "secondaire", enabled: true, locationScore: 16, center: [3.0784, 45.6985] },
  { insee: "63425", name: "Tallende", postalCodes: ["63450"], zone: "secondaire", enabled: true, locationScore: 15, center: [3.1324, 45.6599] },
  { insee: "63315", name: "Saint-Amant-Tallende", postalCodes: ["63450"], zone: "secondaire", enabled: true, locationScore: 15, center: [3.1104, 45.6676] },
];

/** Identifiants de zone Bien'ici (récupérés via l'autocomplétion publique de Bien'ici). */
export const BIENICI_ZONES: Record<string, string[]> = {
  "63113": ["-110866"],
  "63032": ["-138271"],
  "63014": ["-118479"],
  "63307": ["-138269"],
  "63070": ["-126386"],
  "63272": ["-125897"],
  "63124": ["-135795"],
  "63069": ["-125894"],
  "63262": ["-126316"],
  "63302": ["-532214"],
  "63084": ["-126782"],
  "63425": ["-532226"],
  "63315": ["-126360"],
};

export const SOURCE_LABELS: Record<SourceId, string> = {
  bienici: "Bien'ici",
  notaires: "Immobilier.notaires.fr",
  figaro: "Figaro Immobilier",
  paruvendu: "ParuVendu",
  email: "Alertes e-mail (Leboncoin, SeLoger, PAP, Logic-Immo…)",
};

export function defaultSettings(): Settings {
  return {
    budgetMax: 320000,
    minSurface: 100,
    maxSurface: 160,
    maxLand: 1500,
    maxDpe: "D",
    minGarden: 600,
    minBedrooms: 3,
    requireGarage: true,
    requireGarden: true,
    excludeViager: true,
    excludeSemiDetached: true,
    excludeFullRenovation: true,
    excludeNewBuildProjects: true,
    excludeAuctions: false,
    secondaryZoneEnabled: true,
    communes: DEFAULT_COMMUNES.map((c) => ({ ...c, bieniciZoneIds: BIENICI_ZONES[c.insee] })),
    sources: {
      bienici: { enabled: true, intervalMinutes: 15 },
      notaires: { enabled: true, intervalMinutes: 30 },
      figaro: { enabled: true, intervalMinutes: 30 },
      paruvendu: { enabled: true, intervalMinutes: 30 },
      email: { enabled: true, intervalMinutes: 15 },
    },
    searchIntervalMinutes: 15,
    weights: { location: 25, price: 25, surface: 15, garden: 15, garage: 10, condition: 10 },
    notifications: {
      push: true,
      email: false,
      emailTo: "",
      ntfyTopic: "",
      minScore: 60,
      onNewCompatible: true,
      onPriceDropToBudget: true,
      onPriceDropFavorite: true,
      onPriceDropCompatible: true,
      onExceptionalOnly: false,
      quietHours: { enabled: false, from: "22:00", to: "07:00" },
    },
    ai: { enabled: true, model: "claude-opus-5-5", minScoreForAi: 55, maxPerDay: 20, usePhotos: true, maxPhotos: 4 },
    referencePricePerM2: 2600,
  };
}

/** Fusionne des réglages enregistrés (éventuellement anciens) avec les valeurs par défaut. */
export function mergeSettings(stored: Partial<Settings> | null | undefined): Settings {
  const d = defaultSettings();
  if (!stored) return d;
  return {
    ...d,
    ...stored,
    communes: stored.communes?.length ? stored.communes : d.communes,
    sources: { ...d.sources, ...(stored.sources ?? {}) },
    weights: { ...d.weights, ...(stored.weights ?? {}) },
    notifications: {
      ...d.notifications,
      ...(stored.notifications ?? {}),
      quietHours: { ...d.notifications.quietHours, ...(stored.notifications?.quietHours ?? {}) },
    },
    ai: { ...d.ai, ...(stored.ai ?? {}) },
  };
}

export function activeCommunes(s: Settings): Commune[] {
  return s.communes.filter((c) => c.enabled && (c.zone === "primaire" || s.secondaryZoneEnabled));
}

export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/['’]/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Nom "officiel" sans suffixe ("Clermont-Ferrand (Sud)" -> "Clermont-Ferrand") */
export function officialName(c: Commune): string {
  return c.name.replace(/\s*\(.*\)\s*$/, "");
}
