import type { Commune, RawAd } from "../types";
import { decodeEntities, parseFrNumber, stripTags } from "../http";
import { findCommune } from "../scoring";
import { hashString } from "../pipeline";

/**
 * Alertes e-mail officielles des plateformes qui interdisent la collecte automatique
 * (Leboncoin, SeLoger, Logic-Immo, PAP…). Le script Google Apps Script fourni transmet
 * ces e-mails à l'application ; ce module en extrait les annonces.
 */
const PLATFORMS: { name: string; host: RegExp; id: RegExp }[] = [
  { name: "Leboncoin", host: /leboncoin\.fr/, id: /\/(?:ad\/ventes_immobilieres|ventes_immobilieres|vi)\/(\d{6,})/ },
  { name: "SeLoger", host: /seloger\.com/, id: /\/annonces\/[^"'\s]*?\/(\d{6,})(?:\.htm)?/ },
  { name: "Logic-Immo", host: /logic-immo\.com/, id: /detail-vente-([\w-]+)\.htm|\/(\d{6,})/ },
  { name: "PAP", host: /pap\.fr/, id: /-r(\d{6,})|\/annonces\/[^"'\s]*?(\d{6,})/ },
  { name: "Bien'ici", host: /bienici\.com/, id: /\/annonce\/[^"'\s]*\/([\w-]{6,})/ },
  { name: "Figaro Immobilier", host: /lefigaro\.fr/, id: /annonce-(\d{6,})/ },
  { name: "Notaires", host: /notaires\.fr/, id: /\/(\d{6,})(?:$|[?#"'])/ },
  { name: "ParuVendu", host: /paruvendu\.fr/, id: /\/(\d{9,}[A-Z0-9]*)/ },
];

export interface IncomingEmail { from?: string; subject?: string; html?: string; text?: string; receivedAt?: string }

function unwrapTracking(url: string): string {
  try {
    const u = new URL(url);
    for (const [, v] of u.searchParams) {
      if (/^https?%3A|^https?:\/\//i.test(v)) {
        const inner = decodeURIComponent(v);
        if (PLATFORMS.some((p) => p.host.test(inner))) return unwrapTracking(inner);
      }
    }
  } catch { /* lien invalide */ }
  return url;
}

export function parseAlertEmail(mail: IncomingEmail, communes: Commune[]): { ads: RawAd[]; platform: string | null; links: number } {
  const html = mail.html ?? "";
  const hay = `${mail.from ?? ""} ${mail.subject ?? ""} ${html.slice(0, 5000)}`;
  const platform = PLATFORMS.find((p) => p.host.test(hay))?.name ?? null;
  const ads: RawAd[] = [];
  // 1) Repérer tous les liens d'annonce, regroupés par annonce (image + titre + « voir » pointent souvent vers la même).
  const anchors = [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  type Group = { id: string; url: string; p: (typeof PLATFORMS)[number]; first: number; last: number; labels: string[] };
  const groups: Group[] = [];
  let links = 0;
  for (const m of anchors) {
    const url = unwrapTracking(decodeEntities(m[1]));
    const p = PLATFORMS.find((x) => x.host.test(url) && x.id.test(url));
    if (!p) continue;
    links++;
    const idm = url.match(p.id)!;
    const id = `${p.name}:${idm[1] ?? idm[2] ?? hashString(url)}`;
    const pos = m.index ?? 0;
    const g = groups.find((x) => x.id === id);
    if (g) { g.last = pos + m[0].length; g.labels.push(stripTags(m[2])); }
    else groups.push({ id, url, p, first: pos, last: pos + m[0].length, labels: [stripTags(m[2])] });
  }
  // 2) Chaque annonce n'utilise que le texte compris entre l'annonce précédente et la suivante.
  groups.sort((a, b) => a.first - b.first);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const p = g.p;
    const url = g.url;
    const id = g.id;
    // Le texte d'une annonce suit généralement ses liens ; à défaut, on regarde juste avant.
    const to = i === groups.length - 1 ? Math.min(html.length, g.last + 1500) : groups[i + 1].first;
    const before = html.slice(i === 0 ? Math.max(0, g.first - 600) : groups[i - 1].last, g.first);
    const segment = html.slice(g.first, to);
    const after = stripTags(segment);
    const near = /\d{2,3}[\s\u00a0\u202f.]?\d{3}\s?€/.test(after) ? after : `${stripTags(before)} ${after}`;
    const label = g.labels.find((l) => l.length > 3) ?? "";
    const price = parseFrNumber(near.match(/(\d{2,3}[\s  .]?\d{3})\s?€/)?.[1]);
    const surface = parseFrNumber(near.match(/(?<!\d[\s.]?)(\d{2,3}(?:[,.]\d+)?)\s?m(?:²|2)(?![\w²])(?!\s*de terrain)/)?.[1]);
    const land = parseFrNumber(near.match(/terrain[^\d]{0,12}(\d[\d\s.]{1,6})\s?m(?:²|2)|(\d[\d\s.]{1,6})\s?m(?:²|2)\s*de terrain/i)?.slice(1).find(Boolean));
    const rooms = parseFrNumber(near.match(/(\d{1,2})\s?pi[eè]ces?/i)?.[1]);
    const beds = parseFrNumber(near.match(/(\d{1,2})\s?chambres?/i)?.[1]);
    const cityM = near.match(/([A-ZÉÈ][\wÀ-ÿ'’-]+(?:[\s-][A-ZÉÈa-zà-ÿ'’-]+){0,3})\s\(?(63\d{3})\)?/);
    const img = [...segment.matchAll(/<img[^>]+src="(https:[^"]+)"/gi)].map((x) => x[1]).find((x) => !/logo|pixel|tracking|spacer|icon|picto/i.test(x));
    const ad: RawAd = {
      source: "email",
      sourceId: id,
      url,
      title: `${p.name} : ${label.slice(0, 120) || "annonce reçue par alerte"}`,
      description: `Annonce reçue par alerte e-mail ${p.name} (${mail.subject ?? ""}). Extrait : ${near.slice(0, 600)}`,
      descriptionTruncated: true,
      price,
      surface,
      land,
      rooms,
      bedrooms: beds,
      city: cityM?.[1],
      postalCode: cityM?.[2],
      geoPrecision: "commune",
      photos: img ? [decodeEntities(img)] : [],
      publishedAt: mail.receivedAt,
      sellerName: p.name,
      sellerType: "unknown",
      propertyType: /appartement|studio|terrain à bâtir|parking/i.test(label + " " + near.slice(0, 400)) && !/maison|villa|pavillon/i.test(label + " " + near.slice(0, 400)) ? "other" : "house",
    };
    ad.insee = findCommune(ad, communes)?.insee;
    ads.push(ad);
  }
  return { ads, platform, links };
}
