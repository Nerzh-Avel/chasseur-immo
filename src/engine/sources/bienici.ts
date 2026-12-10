import type { Commune, Fetcher, RawAd, Settings, SourceTaskResult } from "../types";
import { httpGet, SourceError, sleep, stripTags } from "../http";
import { slugify } from "../settings";

/**
 * Bien'ici : API JSON publique utilisée par le site (realEstateAds.json).
 * Le robots.txt de Bien'ici n'interdit pas ce point d'accès. Une seule requête couvre
 * toutes les communes (zoneIds), paginée par 100.
 */
export async function fetchBienici(fetcher: Fetcher, settings: Settings, communes: Commune[]): Promise<SourceTaskResult> {
  const t0 = Date.now();
  const warnings: string[] = [];
  const zoneIds = communes.flatMap((c) => c.bieniciZoneIds ?? []);
  const missing = communes.filter((c) => !c.bieniciZoneIds?.length).map((c) => c.name);
  if (missing.length) warnings.push(`Zone Bien'ici inconnue pour : ${missing.join(", ")}`);
  const ads: RawAd[] = [];
  let calls = 0;
  if (!zoneIds.length) return { source: "bienici", task: "all", ok: false, ads, error: "Aucune zone Bien'ici à interroger", warnings, httpCalls: 0, durationMs: 0, covered: [] };
  try {
    let from = 0;
    let total = Infinity;
    while (from < total && from < 1000) {
      const filters = {
        size: 100,
        from,
        filterType: "buy",
        propertyType: ["house"],
        maxPrice: Math.round(settings.budgetMax * 1.2),
        minArea: Math.round(settings.minSurface * 0.85),
        page: Math.floor(from / 100) + 1,
        sortBy: "publicationDate",
        sortOrder: "desc",
        onTheMarket: [true],
        zoneIdsByTypes: { zoneIds },
      };
      const url = "https://www.bienici.com/realEstateAds.json?filters=" + encodeURIComponent(JSON.stringify(filters));
      const body = await httpGet(fetcher, url, { accept: "application/json" });
      calls++;
      let data: { total: number; realEstateAds: any[] };
      try {
        data = JSON.parse(body);
      } catch {
        throw new SourceError("Réponse Bien'ici illisible (format modifié ?)");
      }
      if (!Array.isArray(data.realEstateAds)) throw new SourceError("Format de réponse Bien'ici inattendu");
      total = data.total;
      for (const a of data.realEstateAds) ads.push(mapBienici(a));
      from += 100;
      if (data.realEstateAds.length < 100) break;
      await sleep(800);
    }
    return { source: "bienici", task: "all", ok: true, ads, warnings, httpCalls: calls, durationMs: Date.now() - t0, covered: communes.filter((c) => c.bieniciZoneIds?.length).map((c) => c.insee) };
  } catch (e) {
    return { source: "bienici", task: "all", ok: false, ads, error: (e as Error).message, warnings, httpCalls: calls, durationMs: Date.now() - t0, covered: [] };
  }
}

export function mapBienici(a: any): RawAd {
  const blur = a.blurInfo ?? {};
  const pos = blur.position ?? blur.centroid;
  const rooms = a.roomsQuantity;
  const city = a.city as string | undefined;
  const url = `https://www.bienici.com/annonce/vente/${slugify(city ?? "france")}/maison/${rooms ? rooms + "pieces" : "1piece"}/${a.id}`;
  const sellerType: RawAd["sellerType"] =
    a.accountType === "agency" ? "agency" : a.accountType === "mandatary" ? "mandatary" : a.accountType === "particulier" || a.adCreatedByPro === false ? "private" : "unknown";
  const description = a.description ? stripTags(String(a.description)) : undefined;
  const isBuildProject = a.newProperty === true || /maison\s+[àa]\s+construire|terrain\s*\+\s*maison|projet\s+de\s+construction|CCMI/i.test(`${a.title ?? ""} ${description ?? ""}`.slice(0, 600));
  return {
    source: "bienici",
    sourceId: String(a.id),
    url,
    title: a.title,
    description,
    price: typeof a.price === "number" ? a.price : Array.isArray(a.price) ? a.price[0] : undefined,
    // En France, le prix affiché d'une annonce d'agence inclut les honoraires à charge de l'acquéreur.
    priceIncludesFees: true,
    feesPercent: a.agencyFeePercentage,
    surface: a.surfaceArea,
    land: a.landSurfaceArea,
    rooms,
    bedrooms: a.bedroomsQuantity,
    floors: a.floorQuantity,
    dpe: a.energyClassification ?? undefined,
    ges: a.greenhouseGazClassification ?? undefined,
    dpeValue: a.energyValue ?? undefined,
    city,
    postalCode: a.postalCode,
    lat: pos?.lat,
    lon: pos?.lon,
    geoPrecision: blur.type === "exact" ? "exact" : pos ? "approx" : "commune",
    geoRadius: blur.radius,
    photos: (a.photos ?? []).map((p: any) => p.url).filter(Boolean),
    publishedAt: a.publicationDate && !String(a.publicationDate).startsWith("1970") ? a.publicationDate : undefined,
    updatedAt: a.modificationDate,
    sellerType,
    sellerName: a.accountDisplayName,
    propertyType: a.propertyType === "house" ? "house" : "other",
    isNewBuild: isBuildProject,
    flagGarden: a.hasGarden ?? undefined,
    flagWorks: a.workToDo ?? undefined,
    previousPrice: undefined,
  };
}
