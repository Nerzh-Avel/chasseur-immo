import type { Commune, Fetcher, RawAd, Settings, SourceTaskResult } from "../types";
import { decodeEntities, httpGet, parseFrNumber, sleep, stripTags } from "../http";
import { officialName, slugify } from "../settings";

/**
 * ParuVendu : pages publiques de résultats par commune (/immobilier/vente/maison/<commune>-<cp>/),
 * non interdites par robots.txt. Lecture du HTML des cartes d'annonces.
 */
export async function fetchParuvendu(fetcher: Fetcher, _settings: Settings, communes: Commune[]): Promise<SourceTaskResult> {
  const t0 = Date.now();
  const warnings: string[] = [];
  const ads: RawAd[] = [];
  const covered: string[] = [];
  let calls = 0;
  let failures = 0;
  for (const c of communes) {
    const base = `https://www.paruvendu.fr/immobilier/vente/maison/${slugify(officialName(c))}-${c.postalCodes[0]}/`;
    try {
      for (let p = 1; p <= 6; p++) {
        const html = await httpGet(fetcher, p === 1 ? base : `${base}?p=${p}`);
        calls++;
        const page = parseParuvenduPage(html);
        if (p === 1 && page.ads.length === 0 && !/0 annonce|aucune annonce/i.test(html) && !/blocAnnonce/.test(html)) {
          throw new Error("Aucune carte d'annonce reconnue (structure modifiée ?)");
        }
        // garder uniquement la commune demandée (les pages peuvent inclure des communes voisines)
        for (const a of page.ads) if (!a.city || slugify(a.city) === slugify(officialName(c))) ads.push({ ...a, insee: c.insee });
        if (!page.hasNext) break;
        await sleep(700);
      }
      covered.push(c.insee);
    } catch (e) {
      failures++;
      warnings.push(`${c.name} : ${(e as Error).message}`);
    }
    await sleep(500);
  }
  const ok = failures < communes.length;
  return { source: "paruvendu", task: "all", ok, ads, error: ok ? undefined : `Toutes les pages ont échoué (${warnings[0] ?? ""})`, warnings, httpCalls: calls, durationMs: Date.now() - t0, covered };
}

export function parseParuvenduPage(html: string): { ads: RawAd[]; hasNext: boolean } {
  const starts = [...html.matchAll(/<div\s+class="blocAnnonce[^"]*"[^>]*data-id="(\d+)"/g)];
  const ads: RawAd[] = [];
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i].index!;
    const e = i + 1 < starts.length ? starts[i + 1].index! : Math.min(html.length, s + 30000);
    const block = html.slice(s, e);
    const ad = parseBlock(starts[i][1], block);
    if (ad) ads.push(ad);
  }
  const hasNext = /href="[^"]*[?&]p=\d+"[^>]*>\s*(?:<[^>]+>\s*)*(?:Suivant|&gt;|›)/i.test(html) || /rel="next"/i.test(html);
  return { ads, hasNext };
}

function parseBlock(id: string, block: string): RawAd | null {
  const noScript = block.replace(/<script[\s\S]*?<\/script>/g, "");
  const link = block.match(/href="(\/immobilier\/vente\/maison\/[^"]+)"/);
  if (!link) return null;
  const priceM = noScript.match(/<!--\s*Prix\s*-->\s*<div>\s*([\d\s  .]+)\s*(?:&euro;|€)/);
  const titleM = noScript.match(/<h3[\s\S]*?<span>([\s\S]*?)<\/span>/);
  const titleTxt = titleM ? stripTags(titleM[1]) : "";
  const cityM = titleTxt.match(/m\s*2\s+(.+?)\s*\((\d{2,3})\)/) ?? titleTxt.match(/(.+?)\s*\((\d{2,3})\)/);
  const text = stripTags(noScript);
  const num = (re: RegExp) => parseFrNumber(text.match(re)?.[1]);
  const imgs = [...block.matchAll(/(?:src|data-src)\s*=\s*['"](https:\/\/img\.paruvendu\.fr\/media_ext\/[^'"]+)['"]/g)].map((m) => m[1].replace(/func=crop&w=\d+/, "func=crop&w=1024"));
  const descM = noScript.match(/<p class="text-sm text-justify[^"]*"[^>]*>([\s\S]*?)<\/p>/);
  const sellerM = block.match(/title="Toutes les annonces de ([^"]+)"/);
  const dpeM = text.match(/DPE\s*:\s*([A-G])\b/);
  const isNew = /Maison neuve|Terrain à bâtir|maison sur mesure|à construire/i.test(text.slice(0, 600));
  const isPro = /data-cdp="[^"]+"/.test(block);
  return {
    source: "paruvendu",
    sourceId: id,
    url: "https://www.paruvendu.fr" + decodeEntities(link[1]),
    title: titleTxt.replace(/\s+/g, " ").replace(/m 2/g, "m²") || undefined,
    description: descM ? stripTags(descM[1]) : undefined,
    descriptionTruncated: true,
    price: parseFrNumber(priceM?.[1]),
    priceIncludesFees: true,
    surface: num(/Maison\s+([\d\s,.]+)\s*m\s*2/),
    land: num(/Terrain\s+([\d\s ,.]+)\s*m\s*2/),
    rooms: num(/(\d+)\s*pièces?/),
    bedrooms: num(/(\d+)\s*chambres?/),
    dpe: dpeM?.[1],
    dpeValue: num(/DPE\s*:\s*[A-G]\s*([\d\s]+)\s*kWh/),
    city: cityM ? cityM[1].replace(/^Maison\s+[\d\s,.]+m²?\s*/i, "").trim() : undefined,
    geoPrecision: "commune",
    photos: [...new Set(imgs)],
    sellerType: isPro ? "agency" : "unknown",
    sellerName: sellerM ? decodeEntities(sellerM[1]) : undefined,
    propertyType: "house",
    isNewBuild: isNew || undefined,
  };
}
