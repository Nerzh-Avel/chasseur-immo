import type { Analysis } from "./types";
import type { PropertyData } from "./pipeline";

/**
 * Partie « statique » de la carte d'un bien (calculée par le moteur et stockée dans properties.card).
 * Les champs propres à l'utilisatrice (favori, statut, swipe…) sont ajoutés par la base au moment de la lecture,
 * ce qui évite au serveur (offre gratuite : 10 ms de calcul par requête) de décoder chaque fiche.
 */
export function buildCard(id: string, d: PropertyData, a: Analysis) {
  const f = a.facts;
  return {
    id,
    price: d.price ?? null,
    city: d.city ?? null,
    insee: d.insee ?? null,
    surface: d.surface ?? null,
    land: d.land ?? null,
    garden: f.garden.value,
    gardenCertainty: f.garden.certainty,
    bedrooms: f.bedrooms.value,
    bedroomsCertainty: f.bedrooms.certainty,
    garage: f.garage.value,
    dpe: f.dpe.value,
    score: a.score,
    category: a.category,
    compatible: a.compatible,
    withUnknowns: a.compatibleWithUnknowns,
    summary: a.ai?.summary ?? a.summary,
    photo: d.photos[0] ?? null,
    photos: d.photos.slice(0, 5),
    title: d.title ?? null,
    lat: d.lat ?? null,
    lon: d.lon ?? null,
    geoPrecision: d.geoPrecision,
    geoRadius: d.geoRadius ?? null,
    sources: [...new Set(d.sources.filter((s) => s.status === "active").map((s) => s.source))],
    strengths: a.strengths.slice(0, 3),
    weaknesses: a.weaknesses.slice(0, 3),
    toVerify: a.toVerify.length,
    hasAi: !!a.ai,
  };
}

/** Expression SQL : carte complète (statique + champs de l'utilisatrice + suivi), en JSON, sans calcul côté serveur. */
export const CARD_SQL = `json_patch(p.card, json_object(
  'firstPrice', p.first_price,
  'publishedAt', p.published_at,
  'firstSeen', p.first_seen,
  'lastPriceDropAt', p.last_price_drop_at,
  'removedAt', p.removed_at,
  'relistedAt', p.relisted_at,
  'becameCompatibleAt', p.became_compatible_at,
  'status', p.status,
  'userStatus', p.user_status,
  'favorite', json(CASE WHEN p.favorite = 1 THEN 'true' ELSE 'false' END),
  'swipe', p.swipe,
  'swipeStale', json(CASE WHEN p.swipe = 'dislike' AND p.swipe_fingerprint IS NOT NULL AND p.fingerprint IS NOT NULL AND p.swipe_fingerprint != p.fingerprint AND (
      (json_extract(p.swipe_fingerprint, '$.price') > 0 AND json_extract(p.fingerprint, '$.price') > 0 AND json_extract(p.fingerprint, '$.price') <= json_extract(p.swipe_fingerprint, '$.price') * 0.97)
      OR (json_extract(p.swipe_fingerprint, '$.compatible') = 0 AND json_extract(p.fingerprint, '$.compatible') = 1)
    ) THEN 'true' ELSE 'false' END),
  'hasNotes', json(CASE WHEN p.notes IS NOT NULL AND p.notes != '' THEN 'true' ELSE 'false' END)
))`;
