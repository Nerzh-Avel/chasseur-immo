// Types partagés par le moteur de recherche, l'analyse et l'API.

export type SourceId = "bienici" | "notaires" | "figaro" | "paruvendu" | "email";

export type GeoPrecision = "exact" | "approx" | "commune" | "unknown";

/** Annonce telle que récupérée sur une plateforme, normalisée. */
export interface RawAd {
  source: SourceId;
  sourceId: string;
  url: string;
  title?: string;
  description?: string;
  descriptionTruncated?: boolean;
  price?: number;
  /** true = prix frais d'agence inclus confirmé ; false = hors frais ; undefined = inconnu */
  priceIncludesFees?: boolean;
  feesPercent?: number;
  surface?: number;
  land?: number;
  rooms?: number;
  bedrooms?: number;
  floors?: number;
  dpe?: string;
  ges?: string;
  dpeValue?: number;
  city?: string;
  postalCode?: string;
  insee?: string;
  lat?: number;
  lon?: number;
  geoPrecision: GeoPrecision;
  geoRadius?: number;
  photos: string[];
  publishedAt?: string;
  updatedAt?: string;
  sellerType?: "agency" | "private" | "notary" | "mandatary" | "builder" | "unknown";
  sellerName?: string;
  propertyType: "house" | "other";
  isNewBuild?: boolean;
  isViager?: boolean;
  isAuction?: boolean;
  /** Indicateur fourni par la plateforme (structuré) */
  flagGarage?: boolean;
  flagGarden?: boolean;
  flagWorks?: boolean;
  previousPrice?: number;
}

export type Certainty = "confirmé" | "estimé" | "inconnu";

export interface Fact<T> {
  value: T | null;
  certainty: Certainty;
  source?: string; // ex. "champ structuré Bien'ici", "texte : « garage double »"
}

export type CriterionStatus = "ok" | "ko" | "inconnu";

export interface CriterionResult {
  key: string;
  label: string;
  status: CriterionStatus;
  detail: string;
}

export interface ScoreLine {
  key: "location" | "price" | "surface" | "garden" | "garage" | "condition";
  label: string;
  points: number;
  max: number;
  explanation: string;
}

export type Category = "exceptionnelle" | "tres_interessante" | "a_etudier" | "faible";

export interface Analysis {
  version: number;
  facts: {
    price: Fact<number>;
    surface: Fact<number>;
    bedrooms: Fact<number>;
    land: Fact<number>;
    garden: Fact<number>;
    garage: Fact<string>; // "simple", "double", "absent", "carport"...
    condition: Fact<string>; // "neuf/récent", "rénové", "bon état", "rafraîchissement", "travaux importants", "rénovation complète", "ruine"
    habitableDuringWorks: Fact<boolean>;
    dpe: Fact<string>;
    viager: Fact<boolean>;
  };
  works: string[];
  strengths: string[];
  weaknesses: string[];
  toVerify: string[];
  potential: string[];
  criteria: CriterionResult[];
  compatible: boolean;
  /** compatible mais avec au moins un critère obligatoire non vérifié */
  compatibleWithUnknowns: boolean;
  score: number;
  scoreLines: ScoreLine[];
  category: Category;
  summary: string;
  ai?: AiAnalysis | null;
}

export interface AiAnalysis {
  model: string;
  at: string;
  summary: string;
  garage: { present: "oui" | "non" | "inconnu"; detail: string };
  gardenAreaM2: { value: number | null; certainty: Certainty; detail: string };
  bedrooms: { value: number | null; certainty: Certainty; detail: string };
  condition: { level: "excellent" | "bon" | "correct" | "travaux_importants" | "renovation_complete" | "inconnu"; detail: string };
  works: string[];
  habitableDuringWorks: "oui" | "non" | "inconnu";
  potential: string[];
  strengths: string[];
  weaknesses: string[];
  toVerify: string[];
  valueForMoney: string;
  photoFindings: string[];
  costUsd: number;
}

export interface Commune {
  insee: string;
  name: string;
  postalCodes: string[];
  zone: "primaire" | "secondaire";
  enabled: boolean;
  /** Note de localisation sur 25 */
  locationScore: number;
  center: [number, number]; // [lon, lat]
  bieniciZoneIds?: string[];
  /** Pour Clermont-Ferrand : ne garder que la partie sud (latitude max) */
  maxLat?: number;
  note?: string;
}

export interface Settings {
  budgetMax: number;
  minSurface: number;
  /** Surface habitable maximale (0 = sans limite). */
  maxSurface: number;
  /** Surface de terrain maximale (0 = sans limite). */
  maxLand: number;
  /** Pire classe DPE acceptée ("" = toutes). */
  maxDpe: string;
  minGarden: number;
  minBedrooms: number;
  requireGarage: boolean;
  requireGarden: boolean;
  excludeViager: boolean;
  /** Exclure toute maison mitoyenne, même d'un seul côté. */
  excludeSemiDetached: boolean;
  excludeFullRenovation: boolean;
  excludeNewBuildProjects: boolean;
  excludeAuctions: boolean;
  secondaryZoneEnabled: boolean;
  communes: Commune[];
  sources: Record<SourceId, { enabled: boolean; intervalMinutes: number }>;
  searchIntervalMinutes: number;
  weights: { location: number; price: number; surface: number; garden: number; garage: number; condition: number };
  notifications: {
    push: boolean;
    email: boolean;
    emailTo: string;
    ntfyTopic: string;
    minScore: number;
    onNewCompatible: boolean;
    onPriceDropToBudget: boolean;
    onPriceDropFavorite: boolean;
    onPriceDropCompatible: boolean;
    onExceptionalOnly: boolean;
    quietHours: { enabled: boolean; from: string; to: string };
  };
  ai: { enabled: boolean; model: string; minScoreForAi: number; maxPerDay: number; usePhotos: boolean; maxPhotos: number };
  referencePricePerM2: number;
}

export interface SourceTaskResult {
  source: SourceId;
  task: string; // ex. "romagnat" ou "all"
  ok: boolean;
  ads: RawAd[];
  error?: string;
  warnings: string[];
  httpCalls: number;
  durationMs: number;
  /** Codes INSEE effectivement couverts avec succès (pour la détection des annonces retirées). */
  covered: string[];
}

export interface Fetcher {
  (url: string, init?: RequestInit): Promise<Response>;
}
