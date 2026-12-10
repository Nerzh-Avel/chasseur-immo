import type { Commune, Fetcher, RawAd, Settings, SourceTaskResult } from "../types";
import { httpGet, SourceError, sleep } from "../http";

const BASE = "https://www.immobilier.notaires.fr/pub-services/inotr-www-annonces/v1/annonces";

/**
 * Immobilier.notaires.fr : API JSON publique du site des notaires de France.
 * Requête départementale (63), filtrée ensuite sur les codes INSEE surveillés,
 * puis lecture du détail (description complète, photos) des annonces retenues.
 * `knownUpdates` permet d'éviter de relire le détail d'une annonce inchangée.
 */
export async function fetchNotaires(
  fetcher: Fetcher,
  settings: Settings,
  communes: Commune[],
  knownUpdates: Map<string, string> = new Map(),
): Promise<SourceTaskResult> {
  const t0 = Date.now();
  const warnings: string[] = [];
  const ads: RawAd[] = [];
  let calls = 0;
  const insees = new Set(communes.map((c) => c.insee));
  const depts = [...new Set(communes.map((c) => c.insee.slice(0, 2)))];
  try {
    const list: any[] = [];
    for (const dep of depts) {
      let page = 1;
      let nbPages = 1;
      while (page <= nbPages && page <= 10) {
        const url = `${BASE}?offset=${(page - 1) * 100}&page=${page}&parPage=100&perimetre=0&typeBiens=MAI&typeTransactions=VENTE,VNI,VAE&departements=${dep}&prixMax=${Math.round(settings.budgetMax * 1.2)}`;
        const body = await httpGet(fetcher, url, { accept: "application/json" });
        calls++;
        let data: any;
        try {
          data = JSON.parse(body);
        } catch {
          throw new SourceError("Réponse notaires illisible");
        }
        if (!Array.isArray(data.annonceResumeDto)) throw new SourceError("Format de réponse notaires inattendu");
        list.push(...data.annonceResumeDto);
        nbPages = data.nbPages ?? 1;
        page++;
        if (page <= nbPages) await sleep(600);
      }
    }
    const kept = list.filter((a) => insees.has(String(a.inseeCommune)));
    let detailCount = 0;
    for (const a of kept) {
      const id = String(a.annonceId);
      let detail: any = null;
      if (knownUpdates.get(id) !== a.dateMaj && detailCount < 40) {
        try {
          detail = JSON.parse(await httpGet(fetcher, `${BASE}/${id}`, { accept: "application/json" }));
          calls++;
          detailCount++;
          await sleep(400);
        } catch (e) {
          warnings.push(`Détail indisponible pour l'annonce notaires ${id} : ${(e as Error).message}`);
        }
      }
      ads.push(mapNotaires(a, detail));
    }
    return { source: "notaires", task: "all", ok: true, ads, warnings, httpCalls: calls, durationMs: Date.now() - t0, covered: [...insees] };
  } catch (e) {
    return { source: "notaires", task: "all", ok: false, ads, error: (e as Error).message, warnings, httpCalls: calls, durationMs: Date.now() - t0, covered: [] };
  }
}

export function mapNotaires(a: any, detail: any | null): RawAd {
  const maison = detail?.bien?.maison ?? {};
  const desc: string | undefined = detail?.vente?.descriptions?.find((d: any) => d.langue === "fr")?.descLongue ?? a.descriptionFr;
  const photos: string[] = detail?.vente?.multimedias
    ? detail.vente.multimedias
        .filter((m: any) => String(m.type ?? "").startsWith("image"))
        .sort((x: any, y: any) => (x.photoPrincipale === "OUI" ? -1 : y.photoPrincipale === "OUI" ? 1 : (x.numDocument ?? 0) - (y.numDocument ?? 0)))
        .map((m: any) => m.urlHighestResolution ?? m.vga?.url)
        .filter(Boolean)
    : a.urlPhotoPrincipale
      ? [a.urlPhotoPrincipale]
      : [];
  const hist: any[] = detail?.vente?.historiques ?? [];
  const prev = hist.length ? hist[hist.length - 1]?.prix : undefined;
  return {
    source: "notaires",
    sourceId: String(a.annonceId),
    url: a.urlDetailAnnonceFr,
    title: detail?.vente?.descriptions?.find((d: any) => d.langue === "fr")?.descCourte,
    description: desc,
    descriptionTruncated: !detail && typeof a.descriptionFr === "string" && a.descriptionFr.endsWith("..."),
    // prixTotal = prix + émoluments de négociation à charge de l'acquéreur
    price: a.prixTotal ?? a.prixAffiche,
    priceIncludesFees: a.prixTotal != null ? true : undefined,
    feesPercent: a.pourcentageEmoluments,
    surface: a.surface ?? maison.surfaceHabitable,
    land: a.surfaceTerrain ?? maison.surfaceTerrain,
    rooms: a.nbPieces ?? maison.nbPieces,
    bedrooms: a.nbChambres ?? maison.nbChambres,
    floors: maison.nbNiveaux ?? undefined,
    dpe: maison.consommationClasse ?? undefined,
    ges: maison.emissionGesClasse ?? undefined,
    dpeValue: maison.consommation ?? undefined,
    city: a.communeNom,
    postalCode: a.codePostal,
    insee: String(a.inseeCommune),
    geoPrecision: "commune",
    photos,
    publishedAt: a.dateCreation,
    updatedAt: a.dateMaj,
    sellerType: "notary",
    sellerName: detail?.contact?.nom ? `Notaire – ${detail.contact.nom}` : `Office notarial ${a.crpcen ?? ""}`.trim(),
    propertyType: a.typeBien === "MAI" ? "house" : "other",
    isNewBuild: a.ancienNeuf === "NEUF" ? true : undefined,
    isViager: a.viager === "OUI",
    isAuction: a.typeTransaction === "VNI" || a.typeTransaction === "VAE",
    flagGarage: maison.nbGarages > 0 || maison.garage === "OUI" ? true : undefined,
    previousPrice: a.variation === "BAISSE" && prev && prev > (a.prixAffiche ?? 0) ? prev + (a.emoluments ?? 0) : undefined,
  };
}
