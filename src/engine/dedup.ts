import type { RawAd } from "./types";
import type { PropertyInput } from "./scoring";
import { normalize } from "./text-analysis";
import { slugify } from "./settings";

/** Similarité de textes (Jaccard sur des triplets de mots). */
export function textSimilarity(a?: string, b?: string): number {
  if (!a || !b) return 0;
  const sh = (s: string) => {
    const w = normalize(s).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((x) => x.length > 2);
    const out = new Set<string>();
    for (let i = 0; i + 2 < w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
    return out;
  };
  const A = sh(a), B = sh(b);
  if (A.size < 5 || B.size < 5) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / Math.min(A.size, B.size);
}

const near = (a: number | undefined, b: number | undefined, abs: number, rel: number) =>
  a == null || b == null ? null : Math.abs(a - b) <= Math.max(abs, rel * Math.max(a, b));

/**
 * Probabilité qu'une nouvelle annonce corresponde au même bien qu'une annonce existante.
 * Retourne un score ≥ 1 pour un doublon probable, avec la raison.
 */
export function matchScore(a: RawAd, b: RawAd): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  const sameCity = (a.insee && b.insee && a.insee === b.insee) || (a.city && b.city && slugify(a.city) === slugify(b.city));
  if (!sameCity) return { score: 0, reasons: ["communes différentes"] };
  if (a.source === b.source && a.sourceId === b.sourceId) return { score: 10, reasons: ["même annonce"] };
  let s = 0;
  const surf = near(a.surface, b.surface, 2, 0.025);
  const land = near(a.land, b.land, 15, 0.04);
  const price = near(a.price, b.price, 3000, 0.05);
  const beds = a.bedrooms != null && b.bedrooms != null ? a.bedrooms === b.bedrooms : null;
  const txt = textSimilarity(a.description, b.description);
  if (surf === false) return { score: 0, reasons: ["surfaces différentes"] };
  if (land === false && a.land && b.land && Math.abs(a.land - b.land) > 100) return { score: 0, reasons: ["terrains différents"] };
  if (surf) { s += 0.45; reasons.push(`surface identique (${a.surface} / ${b.surface} m²)`); }
  if (land) { s += 0.3; reasons.push(`terrain identique (${a.land} / ${b.land} m²)`); }
  if (price) { s += 0.25; reasons.push("prix proches"); }
  else if (price === false) s -= 0.15;
  if (beds === true) s += 0.1;
  if (beds === false) s -= 0.3;
  if (txt >= 0.5) { s += 0.6; reasons.push(`descriptions très proches (${Math.round(txt * 100)} %)`); }
  else if (txt >= 0.25) { s += 0.3; reasons.push(`descriptions proches (${Math.round(txt * 100)} %)`); }
  if (a.dpeValue && b.dpeValue) { if (Math.abs(a.dpeValue - b.dpeValue) <= 2) { s += 0.2; reasons.push("même consommation DPE"); } else s -= 0.2; }
  // sans surface connue des deux côtés, exiger une forte similarité textuelle
  if (surf == null && txt < 0.5) s = Math.min(s, 0.6);
  return { score: s, reasons };
}

export const DUPLICATE_THRESHOLD = 1;

const PRECISION_RANK = { exact: 3, approx: 2, commune: 1, unknown: 0 } as const;

/** Fusionne les annonces actives d'un même bien en une fiche unique. */
export function mergeAds(ads: RawAd[]): PropertyInput & { title?: string; photos: string[]; descriptions: { source: string; text: string }[]; minPrice?: number; maxPrice?: number; publishedAt?: string; sellerNames: string[] } {
  const sorted = [...ads].sort((x, y) => (y.photos.length - x.photos.length) || ((y.description?.length ?? 0) - (x.description?.length ?? 0)));
  const pick = <K extends keyof RawAd>(k: K): RawAd[K] | undefined => sorted.find((a) => a[k] != null && a[k] !== "")?.[k];
  const prices = ads.map((a) => a.price).filter((x): x is number => typeof x === "number" && x > 0);
  const geo = [...ads].sort((x, y) => PRECISION_RANK[y.geoPrecision] - PRECISION_RANK[x.geoPrecision] || (x.geoRadius ?? 0) - (y.geoRadius ?? 0))[0];
  const descs: { source: string; text: string }[] = [];
  for (const a of sorted) if (a.description && !descs.some((d) => textSimilarity(d.text, a.description) > 0.8 || d.text === a.description)) descs.push({ source: a.source, text: a.description });
  const maxOf = (k: "surface" | "land" | "bedrooms" | "rooms") => {
    const v = ads.map((a) => a[k]).filter((x): x is number => typeof x === "number" && x > 0);
    return v.length ? Math.max(...v) : undefined;
  };
  const pub = ads.map((a) => a.publishedAt).filter(Boolean).sort()[0];
  return {
    title: pick("title"),
    price: prices.length ? Math.min(...prices) : undefined,
    minPrice: prices.length ? Math.min(...prices) : undefined,
    maxPrice: prices.length ? Math.max(...prices) : undefined,
    priceIncludesFees: ads.every((a) => a.priceIncludesFees === true) ? true : ads.some((a) => a.priceIncludesFees === false) ? false : undefined,
    surface: pick("surface"),
    land: maxOf("land"),
    rooms: maxOf("rooms"),
    bedrooms: maxOf("bedrooms"),
    floors: pick("floors"),
    dpe: pick("dpe"),
    ges: pick("ges"),
    dpeValue: pick("dpeValue"),
    city: pick("city"),
    postalCode: pick("postalCode"),
    insee: pick("insee"),
    lat: geo?.lat,
    lon: geo?.lon,
    geoPrecision: geo?.geoPrecision ?? "unknown",
    geoRadius: geo?.geoRadius,
    propertyType: ads.some((a) => a.propertyType === "house") ? "house" : "other",
    isNewBuild: ads.some((a) => a.isNewBuild) || undefined,
    isViager: ads.some((a) => a.isViager) || undefined,
    isAuction: ads.some((a) => a.isAuction) || undefined,
    flagGarage: ads.some((a) => a.flagGarage) || undefined,
    flagGarden: ads.some((a) => a.flagGarden) || undefined,
    flagWorks: ads.some((a) => a.flagWorks) || undefined,
    text: [pick("title"), ...descs.map((d) => d.text)].filter(Boolean).join("\n\n"),
    descriptionTruncated: descs.length > 0 && ads.every((a) => a.descriptionTruncated),
    photos: [...new Set(sorted.flatMap((a) => a.photos))].slice(0, 40),
    descriptions: descs,
    publishedAt: pub,
    sellerNames: [...new Set(ads.map((a) => a.sellerName).filter((x): x is string => !!x))],
  };
}
export type MergedProperty = ReturnType<typeof mergeAds>;
