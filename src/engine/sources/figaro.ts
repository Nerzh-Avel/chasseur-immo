import type { Commune, Fetcher, RawAd, Settings, SourceTaskResult } from "../types";
import { httpGet, SourceError, sleep } from "../http";
import { officialName, slugify } from "../settings";

/**
 * Figaro Immobilier : pages publiques de résultats par commune
 * (/annonces/immobilier-vente-maison-<commune>+<cp>.html, autorisées par robots.txt),
 * dont on lit les données structurées embarquées (Nuxt).
 */
export async function fetchFigaro(fetcher: Fetcher, _settings: Settings, communes: Commune[]): Promise<SourceTaskResult> {
  const t0 = Date.now();
  const warnings: string[] = [];
  const ads: RawAd[] = [];
  let calls = 0;
  let failures = 0;
  const errors: string[] = [];
  const covered: string[] = [];
  for (const c of communes) {
    let communeOk = true;
    for (const cp of c.postalCodes) {
      const base = `https://immobilier.lefigaro.fr/annonces/immobilier-vente-maison-${slugify(officialName(c)).replace(/-/g, "+")}+${cp}.html`;
      try {
        let page = 1;
        let maxPage = 1;
        while (page <= maxPage && page <= 8) {
          const html = await httpGet(fetcher, page === 1 ? base : `${base}?page=${page}`);
          calls++;
          const res = parseFigaroPage(html);
          for (const a of res.classifieds) ads.push(mapFigaro(a));
          maxPage = res.pages;
          page++;
          await sleep(700);
        }
      } catch (e) {
        failures++;
        communeOk = false;
        errors.push(`${c.name} (${cp}) : ${(e as Error).message}`);
      }
    }
    if (communeOk) covered.push(c.insee);
  }
  const total = communes.reduce((n, c) => n + c.postalCodes.length, 0);
  if (failures) warnings.push(...errors);
  const ok = failures < total; // échec total = échec ; échecs partiels = avertissements
  return {
    source: "figaro",
    task: "all",
    ok,
    ads,
    error: ok ? undefined : `Toutes les pages ont échoué : ${errors[0] ?? ""}`,
    warnings,
    httpCalls: calls,
    durationMs: Date.now() - t0,
    covered,
  };
}

/** Décode le format "devalue" de Nuxt (__NUXT_DATA__) */
export function decodeNuxtData(json: string): any {
  const arr: any[] = JSON.parse(json);
  const cache = new Map<number, any>();
  const rev = (i: number): any => {
    if (typeof i !== "number") return i;
    if (i < 0) return undefined;
    if (cache.has(i)) return cache.get(i);
    const v = arr[i];
    let out: any;
    if (Array.isArray(v)) {
      if (typeof v[0] === "string" && ["Reactive", "ShallowReactive", "Ref", "ShallowRef", "EmptyRef", "Date", "Set", "Map", "null", "NuxtError"].includes(v[0])) {
        out = v.length > 1 ? rev(v[1]) : null;
      } else {
        out = [];
        cache.set(i, out);
        for (const x of v) out.push(rev(x));
        return out;
      }
    } else if (v && typeof v === "object") {
      out = {};
      cache.set(i, out);
      for (const [k, x] of Object.entries(v)) out[k] = rev(x as number);
      return out;
    } else out = v;
    cache.set(i, out);
    return out;
  };
  return rev(0);
}

export function parseFigaroPage(html: string): { classifieds: any[]; pages: number } {
  const m = html.match(/id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new SourceError("Données de la page Figaro introuvables (structure modifiée ?)");
  const root = decodeNuxtData(m[1]);
  const data = root?.data ?? {};
  const block = Object.values(data).find((v: any) => v && typeof v === "object" && Array.isArray(v.classifieds)) as any;
  if (!block) {
    // page sans résultat : vérifier qu'il ne s'agit pas d'une erreur
    if (/0 annonce|Aucune annonce/i.test(html)) return { classifieds: [], pages: 0 };
    throw new SourceError("Liste d'annonces Figaro introuvable");
  }
  const pag = block.pagination ?? {};
  const pages = Number(pag.totalPage ?? pag.totalPages ?? pag.nbPages ?? pag.pageCount ?? (block.total && pag.perPage ? Math.ceil(block.total / pag.perPage) : 1)) || 1;
  return { classifieds: block.classifieds.filter((c: any) => c && c.type === "maison" && c.transaction === "vente"), pages };
}

export function mapFigaro(a: any): RawAd {
  const loc = a.location ?? {};
  const origin = String(a.origin ?? "");
  return {
    source: "figaro",
    sourceId: String(a.id),
    url: a.recordLink ?? `https://immobilier.lefigaro.fr/annonces/annonce-${a.id}.html`,
    title: [a.type === "maison" ? "Maison" : a.type, a.roomCountLabel, a.area ? `${a.area} m²` : null].filter(Boolean).join(" · "),
    description: a.description,
    price: typeof a.price === "number" ? a.price : undefined,
    priceIncludesFees: true,
    surface: a.area ?? undefined,
    land: a.areaGround ?? undefined,
    rooms: Array.isArray(a.roomCount) ? a.roomCount[0] : a.roomCount,
    bedrooms: a.bedRoomCount ?? undefined,
    dpe: a.dpe?.energyCategory || undefined,
    ges: a.dpe?.gesCategory || undefined,
    dpeValue: a.dpe?.energy || undefined,
    city: String(loc.city ?? "").replace(/\s*\(\d+\)\s*$/, "") || undefined,
    postalCode: loc.postalCode,
    lat: loc.latitude ?? undefined,
    lon: loc.longitude ?? undefined,
    geoPrecision: loc.latitude ? "approx" : "commune",
    geoRadius: loc.latitude ? 800 : undefined,
    photos: (a.images?.photos ?? []).map((p: any) => p?.url?.medium ?? p?.url?.large).filter(Boolean).map((u: string) => u.replace(/=rw-w700-h660-l80$/, "=rw-w1200-h900-l80")),
    publishedAt: a.firstPublicationDate ? a.firstPublicationDate + (a.firstPublicationDate.endsWith("Z") ? "" : "+01:00") : undefined,
    updatedAt: a.updatedAt,
    sellerType: /particulier/i.test(origin) ? "private" : /professionnel/i.test(origin) ? "agency" : "unknown",
    sellerName: a.client?.brandName ?? a.client?.name,
    propertyType: a.type === "maison" ? "house" : "other",
    isNewBuild: a.originSite === "figimmoneuf" || (a.program && Object.keys(a.program).length > 0) ? true : undefined,
    flagGarage: Array.isArray(a.options) && a.options.includes("garage") ? true : undefined,
    flagGarden: Array.isArray(a.options) && a.options.includes("jardin") ? true : undefined,
    flagWorks: Array.isArray(a.options) && a.options.includes("travaux") ? true : undefined,
    previousPrice: a.priceBefore && a.priceBefore > a.price ? a.priceBefore : undefined,
  };
}
