import type { AiAnalysis, Analysis, Category, Commune, CriterionResult, Fact, RawAd, ScoreLine, Settings } from "./types";
import { analyzeText, CONDITION_LABEL, type Condition, normalize } from "./text-analysis";
import { activeCommunes, slugify } from "./settings";

export const ANALYSIS_VERSION = 8;

/** Données fusionnées d'un bien (toutes plateformes confondues). */
export interface PropertyInput {
  price?: number;
  priceIncludesFees?: boolean;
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
  geoPrecision: RawAd["geoPrecision"];
  geoRadius?: number;
  propertyType: "house" | "other";
  isNewBuild?: boolean;
  isViager?: boolean;
  isAuction?: boolean;
  flagGarage?: boolean;
  flagGarden?: boolean;
  flagWorks?: boolean;
  text: string; // titre + descriptions concaténés
  descriptionTruncated?: boolean;
}

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const fmt = (n: number) => Math.round(n).toLocaleString("fr-FR");
const euros = (n: number) => `${fmt(n)} €`;

export function findCommune(p: Pick<PropertyInput, "insee" | "city" | "postalCode">, communes: Commune[]): Commune | undefined {
  if (p.insee) {
    const c = communes.find((x) => x.insee === p.insee);
    if (c) return c;
  }
  if (p.city) {
    const s = slugify(p.city.replace(/\s*\d.*$/, ""));
    const byName = communes.filter((x) => slugify(x.name.replace(/\s*\(.*\)/, "")) === s || slugify(x.name) === s);
    if (byName.length === 1) return byName[0];
    if (byName.length > 1 && p.postalCode) return byName.find((x) => x.postalCodes.includes(p.postalCode!));
  }
  return undefined;
}

function conditionScore(c: Condition | null): number {
  switch (c) {
    case "neuf": return 1;
    case "renove": return 0.95;
    case "bon_etat": return 0.8;
    case "rafraichir": return 0.65;
    case "travaux": return 0.45;
    case "travaux_importants": return 0.25;
    case "renovation_complete": case "ruine": return 0;
    default: return 0.5;
  }
}

const AI_COND: Record<string, Condition | null> = {
  excellent: "renove", bon: "bon_etat", correct: "rafraichir", travaux_importants: "travaux_importants", renovation_complete: "renovation_complete", inconnu: null,
};

export function analyzeProperty(p: PropertyInput, settings: Settings, ai?: AiAnalysis | null): Analysis {
  const tf = analyzeText(p.text);
  const toVerify: string[] = [];
  const strengths: string[] = [];
  const weaknesses: string[] = [];
  const criteria: CriterionResult[] = [];
  const w = settings.weights;
  const wSum = w.location + w.price + w.surface + w.garden + w.garage + w.condition || 100;
  const k = 100 / wSum;

  // ---------------- Faits ----------------
  const price: Fact<number> = p.price ? { value: p.price, certainty: "confirmé", source: p.priceIncludesFees ? "prix affiché (frais d'agence inclus)" : "prix affiché" } : { value: null, certainty: "inconnu" };
  const surface: Fact<number> = p.surface ? { value: p.surface, certainty: "confirmé", source: "surface annoncée" } : { value: null, certainty: "inconnu" };

  let bedrooms: Fact<number>;
  if (p.bedrooms) bedrooms = { value: p.bedrooms, certainty: "confirmé", source: "champ structuré de l'annonce" };
  else if (tf.bedrooms.value) bedrooms = { value: tf.bedrooms.value, certainty: "confirmé", source: `texte : « ${tf.bedrooms.evidence} »` };
  else if (ai?.bedrooms.value) bedrooms = { value: ai.bedrooms.value, certainty: ai.bedrooms.certainty, source: `analyse IA : ${ai.bedrooms.detail}` };
  else if (p.rooms && p.rooms >= 2) bedrooms = { value: p.rooms - 1, certainty: "estimé", source: `estimation : ${p.rooms} pièces − 1 séjour` };
  else bedrooms = { value: null, certainty: "inconnu" };

  const landVal = p.land ?? tf.landArea.value ?? null;
  const land: Fact<number> = p.land ? { value: p.land, certainty: "confirmé", source: "surface du terrain annoncée" } : tf.landArea.value ? { value: tf.landArea.value, certainty: "confirmé", source: `texte : « ${tf.landArea.evidence} »` } : { value: null, certainty: "inconnu" };

  // Jardin : distinct du terrain total
  let garden: Fact<number>;
  if (tf.gardenArea.value && (!landVal || tf.gardenArea.value <= landVal)) garden = { value: tf.gardenArea.value, certainty: "confirmé", source: `texte : « ${tf.gardenArea.evidence} »` };
  else if (ai?.gardenAreaM2.value != null) garden = { value: ai.gardenAreaM2.value, certainty: ai.gardenAreaM2.certainty, source: `analyse IA : ${ai.gardenAreaM2.detail}` };
  else if (landVal && p.surface) {
    const levels = p.floors ?? tf.levels ?? null;
    const footprint = levels ? p.surface / levels : p.surface / 1.5;
    const garageFoot = tf.garage.value === "double" ? 35 : tf.garage.value === "simple" ? 20 : 0;
    const est = Math.max(0, Math.round((landVal - footprint - garageFoot - 40) / 10) * 10);
    garden = {
      value: est,
      certainty: "estimé",
      source: `estimation : terrain ${fmt(landVal)} m² − emprise au sol ≈ ${fmt(footprint)} m² (${levels ? levels + " niveau(x)" : "nombre de niveaux inconnu"})${garageFoot ? ` − garage ≈ ${garageFoot} m²` : ""} − abords/accès ≈ 40 m²`,
    };
  } else garden = { value: null, certainty: "inconnu" };

  let garage: Fact<string>;
  if (tf.garage.value === "absent") garage = { value: "absent", certainty: "confirmé", source: `texte : « ${tf.garage.evidence} »` };
  else if (tf.garage.value === "double" || tf.garage.value === "simple") garage = { value: tf.garage.value === "double" ? "double" : "oui", certainty: "confirmé", source: `texte : « ${tf.garage.evidence} »` };
  else if (p.flagGarage) garage = { value: "oui", certainty: "confirmé", source: "caractéristique « garage » indiquée par la plateforme" };
  else if (ai && ai.garage.present !== "inconnu") garage = { value: ai.garage.present === "oui" ? "oui" : "absent", certainty: "estimé", source: `analyse IA : ${ai.garage.detail}` };
  else if (tf.garage.value === "carport") garage = { value: "carport", certainty: "confirmé", source: `texte : « ${tf.garage.evidence} »` };
  else garage = { value: null, certainty: "inconnu" };

  let condValue: Condition | null = tf.condition.value;
  let condSource = tf.condition.evidence ? `texte : « ${tf.condition.evidence} »` : undefined;
  if (!condValue && p.isNewBuild) { condValue = "neuf"; condSource = "bien neuf selon la plateforme"; }
  if (!condValue && ai && AI_COND[ai.condition.level]) { condValue = AI_COND[ai.condition.level]; condSource = `analyse IA : ${ai.condition.detail}`; }
  if (!condValue && p.flagWorks) { condValue = "travaux"; condSource = "option « travaux » indiquée par la plateforme"; }
  const condition: Fact<string> = condValue ? { value: CONDITION_LABEL[condValue], certainty: condSource?.startsWith("analyse IA") ? "estimé" : "confirmé", source: condSource } : { value: null, certainty: "inconnu" };

  const habitable: Fact<boolean> =
    tf.habitable.value != null
      ? { value: tf.habitable.value, certainty: tf.habitable.value ? "estimé" : "confirmé", source: tf.habitable.evidence ? `texte : « ${tf.habitable.evidence} »` : undefined }
      : ai && ai.habitableDuringWorks !== "inconnu"
        ? { value: ai.habitableDuringWorks === "oui", certainty: "estimé", source: "analyse IA" }
        : condValue && ["neuf", "renove", "bon_etat", "rafraichir"].includes(condValue)
          ? { value: true, certainty: "estimé", source: `déduit de l'état : ${CONDITION_LABEL[condValue]}` }
          : { value: null, certainty: "inconnu" };

  const dpe: Fact<string> = p.dpe && /^[A-G]$/i.test(p.dpe) ? { value: p.dpe.toUpperCase(), certainty: "confirmé", source: p.dpeValue ? `${p.dpeValue} kWh/m²/an` : "DPE annoncé" } : { value: null, certainty: "inconnu" };
  const viagerFlag = p.isViager || tf.viager.value;
  const viager: Fact<boolean> = viagerFlag ? { value: true, certainty: "confirmé", source: tf.viager.evidence ? `texte : « ${tf.viager.evidence} »` : "type de vente indiqué par la plateforme" } : { value: false, certainty: "estimé", source: "aucune mention de viager" };

  // ---------------- Critères obligatoires ----------------
  const communes = activeCommunes(settings);
  const commune = findCommune(p, communes);
  const anyCommune = findCommune(p, settings.communes);

  // 1. Type de bien
  if (p.propertyType !== "house") criteria.push({ key: "type", label: "Maison individuelle", status: "ko", detail: "Le bien n'est pas une maison." });
  else if (tf.buildProject.value || (settings.excludeNewBuildProjects && p.isNewBuild && /construire|sur mesure|ccmi|terrain \+/i.test(normalize(p.text).slice(0, 800))))
    criteria.push({ key: "type", label: "Maison individuelle", status: "ko", detail: `Projet de construction (maison à construire), pas une maison existante${tf.buildProject.evidence ? ` : « ${tf.buildProject.evidence} »` : ""}.` });
  else if (tf.semiDetached.value === "deux_cotes") criteria.push({ key: "type", label: "Maison individuelle", status: "ko", detail: `Maison mitoyenne : « ${tf.semiDetached.evidence} ».` });
  else if (tf.semiDetached.value === "un_cote" && settings.excludeSemiDetached)
    criteria.push({ key: "type", label: "Maison individuelle", status: "ko", detail: `Maison mitoyenne (au moins d'un côté) : « ${tf.semiDetached.evidence} ».` });
  else if (tf.semiDetached.value === "un_cote") {
    criteria.push({ key: "type", label: "Maison individuelle", status: "inconnu", detail: `Mitoyenneté partielle signalée : « ${tf.semiDetached.evidence} ».` });
    toVerify.push("Mitoyenneté : vérifier si la maison est réellement individuelle.");
  } else criteria.push({ key: "type", label: "Maison individuelle", status: "ok", detail: "Maison (aucune mitoyenneté mentionnée)." });

  // 2. Secteur
  let locPoints = 0;
  let locExplain = "";
  if (!commune) {
    criteria.push({ key: "secteur", label: "Secteur géographique", status: "ko", detail: anyCommune ? `${anyCommune.name} est désactivée dans les réglages.` : `${p.city ?? "Commune inconnue"} est hors du secteur surveillé.` });
    locExplain = "Hors secteur.";
  } else {
    let status: CriterionResult["status"] = "ok";
    let detail = `${commune.name} (${commune.zone === "primaire" ? "secteur prioritaire" : "secteur secondaire"}).`;
    if (commune.maxLat) {
      if (p.postalCode === "63100") { status = "ko"; detail = "Clermont-Ferrand 63100 : quartiers nord, hors secteur sud."; }
      else if (p.lat && p.geoPrecision !== "commune" && (p.geoRadius ?? 0) <= 1000) {
        if (p.lat > commune.maxLat + 0.003) { status = "ko"; detail = `Position ${p.geoPrecision === "exact" ? "exacte" : "approximative"} au nord de Clermont-Ferrand (latitude ${p.lat.toFixed(3)}).`; }
        else detail = `Partie sud de Clermont-Ferrand (position ${p.geoPrecision === "exact" ? "exacte" : "approximative"}).`;
      } else {
        status = "inconnu";
        detail = "Clermont-Ferrand : quartier non précisé.";
        toVerify.push("Quartier exact à Clermont-Ferrand (le secteur recherché est le sud).");
      }
    }
    criteria.push({ key: "secteur", label: "Secteur géographique", status, detail });
    locPoints = status === "ko" ? 0 : (commune.locationScore / 25) * w.location * (status === "inconnu" ? 0.85 : 1);
    locExplain = `${commune.name} : préférence ${commune.locationScore}/25${status === "inconnu" ? " (réduite : quartier à confirmer)" : ""}.`;
  }

  // 3. Budget
  if (!p.price) {
    criteria.push({ key: "budget", label: `Budget ≤ ${euros(settings.budgetMax)}`, status: "inconnu", detail: "Prix non communiqué." });
    toVerify.push("Prix de vente.");
  } else if (p.price > settings.budgetMax) {
    criteria.push({ key: "budget", label: `Budget ≤ ${euros(settings.budgetMax)}`, status: "ko", detail: `${euros(p.price)} : dépasse le budget de ${euros(p.price - settings.budgetMax)}.` });
  } else {
    criteria.push({ key: "budget", label: `Budget ≤ ${euros(settings.budgetMax)}`, status: p.priceIncludesFees === false ? "inconnu" : "ok", detail: `${euros(p.price)}${p.priceIncludesFees ? " frais d'agence inclus" : ""}.` });
    if (p.priceIncludesFees !== true) toVerify.push("Confirmer que le prix inclut les frais d'agence.");
  }

  // 4. Surface
  const surfLabel = settings.maxSurface > 0 ? `Surface ${settings.minSurface} à ${settings.maxSurface} m²` : `Surface ≥ ${settings.minSurface} m²`;
  if (!p.surface) { criteria.push({ key: "surface", label: surfLabel, status: "inconnu", detail: "Surface non communiquée." }); toVerify.push("Surface habitable."); }
  else {
    const tooBig = settings.maxSurface > 0 && p.surface > settings.maxSurface;
    criteria.push({ key: "surface", label: surfLabel, status: p.surface >= settings.minSurface && !tooBig ? "ok" : "ko", detail: `${fmt(p.surface)} m² habitables${tooBig ? ` : dépasse le maximum de ${settings.maxSurface} m²` : ""}.` });
  }

  // 5. Chambres
  if (bedrooms.value == null) { criteria.push({ key: "chambres", label: `${settings.minBedrooms} chambres minimum`, status: "inconnu", detail: "Nombre de chambres non communiqué." }); toVerify.push("Nombre réel de chambres."); }
  else if (bedrooms.value >= settings.minBedrooms) {
    criteria.push({ key: "chambres", label: `${settings.minBedrooms} chambres minimum`, status: bedrooms.certainty === "confirmé" ? "ok" : "inconnu", detail: `${bedrooms.value} chambres (${bedrooms.certainty}).` });
    if (bedrooms.certainty !== "confirmé") toVerify.push("Nombre réel de chambres (estimé à partir du nombre de pièces).");
  } else if (bedrooms.certainty === "confirmé") criteria.push({ key: "chambres", label: `${settings.minBedrooms} chambres minimum`, status: "ko", detail: `${bedrooms.value} chambre(s) seulement.` });
  else { criteria.push({ key: "chambres", label: `${settings.minBedrooms} chambres minimum`, status: "inconnu", detail: `${bedrooms.value} chambre(s) estimée(s).` }); toVerify.push("Nombre réel de chambres."); }

  // 6. Garage
  if (settings.requireGarage) {
    if (garage.value === "oui" || garage.value === "double") criteria.push({ key: "garage", label: "Garage", status: garage.certainty === "confirmé" ? "ok" : "inconnu", detail: `${garage.value === "double" ? "Garage double" : "Garage"} — ${garage.source}.` });
    else if (garage.value === "absent") criteria.push({ key: "garage", label: "Garage", status: "ko", detail: `Pas de garage — ${garage.source}.` });
    else if (garage.value === "carport") { criteria.push({ key: "garage", label: "Garage", status: "inconnu", detail: "Seulement un abri voiture / carport mentionné." }); toVerify.push("Présence d'un véritable garage fermé (seul un abri voiture est mentionné)."); }
    else { criteria.push({ key: "garage", label: "Garage", status: "inconnu", detail: "Aucune mention de garage dans l'annonce." }); toVerify.push("Présence d'un garage (non mentionné)."); }
    if (garage.certainty === "estimé") toVerify.push("Garage : déduit par l'IA, à confirmer.");
  }

  // 7. Jardin
  if (settings.requireGarden) {
    const lbl = `Jardin ≥ ${fmt(settings.minGarden)} m²`;
    if (garden.value == null) {
      criteria.push({ key: "jardin", label: lbl, status: "inconnu", detail: "Surface du jardin et du terrain non communiquées." });
      toVerify.push("Surface du jardin privatif.");
    } else if (garden.value >= settings.minGarden) {
      criteria.push({ key: "jardin", label: lbl, status: garden.certainty === "confirmé" ? "ok" : "inconnu", detail: `≈ ${fmt(garden.value)} m² (${garden.certainty}).` });
      if (garden.certainty !== "confirmé") toVerify.push(`Surface réelle du jardin privatif (estimée à ${fmt(garden.value)} m² à partir du terrain).`);
    } else if (garden.certainty === "confirmé" || (landVal != null && landVal < settings.minGarden)) {
      criteria.push({ key: "jardin", label: lbl, status: "ko", detail: landVal != null && landVal < settings.minGarden ? `Terrain total de ${fmt(landVal)} m² seulement.` : `Jardin de ${fmt(garden.value)} m².` });
    } else {
      // estimation inférieure au minimum mais terrain suffisant : on ne l'élimine pas
      criteria.push({ key: "jardin", label: lbl, status: "inconnu", detail: `Jardin estimé à ≈ ${fmt(garden.value)} m² (terrain ${fmt(landVal ?? 0)} m²) : limite.` });
      toVerify.push("Surface réelle du jardin : l'estimation est proche ou sous le minimum.");
    }
  }

  // 7 bis. Terrain maximum
  if (settings.maxLand > 0) {
    const lbl = `Terrain ≤ ${fmt(settings.maxLand)} m²`;
    if (land.value == null) {
      criteria.push({ key: "terrain", label: lbl, status: "inconnu", detail: "Surface du terrain non communiquée." });
      toVerify.push("Surface totale du terrain.");
    } else criteria.push({ key: "terrain", label: lbl, status: land.value <= settings.maxLand ? "ok" : "ko", detail: `Terrain de ${fmt(land.value)} m²${land.value > settings.maxLand ? ` : dépasse le maximum de ${fmt(settings.maxLand)} m²` : ""}.` });
  }

  // 7 ter. DPE
  if (settings.maxDpe) {
    const lbl = `DPE ${settings.maxDpe === "A" ? "A" : `A à ${settings.maxDpe}`}`;
    if (!dpe.value) criteria.push({ key: "dpe", label: lbl, status: "inconnu", detail: "DPE non communiqué." });
    else {
      const ok = dpe.value <= settings.maxDpe;
      criteria.push({ key: "dpe", label: lbl, status: ok ? "ok" : "ko", detail: `DPE ${dpe.value}${dpe.source && dpe.source !== "DPE annoncé" ? ` (${dpe.source})` : ""}${ok ? "" : ` : moins bon que ${settings.maxDpe}`}.` });
    }
  }

  // 8. Viager
  if (settings.excludeViager) criteria.push({ key: "viager", label: "Pas de viager", status: viagerFlag ? "ko" : "ok", detail: viagerFlag ? `Vente en viager — ${viager.source}.` : "Vente classique." });

  // 9. État
  if (settings.excludeFullRenovation) {
    if (tf.ruin.value) criteria.push({ key: "etat", label: "Habitable (pas de rénovation intégrale)", status: "ko", detail: `Ruine / bâtiment à réhabiliter : « ${tf.ruin.evidence} ».` });
    else if (tf.fullRenovation.value || condValue === "renovation_complete") criteria.push({ key: "etat", label: "Habitable (pas de rénovation intégrale)", status: "ko", detail: `Rénovation intégrale nécessaire : « ${tf.fullRenovation.evidence ?? condSource} ».` });
    else if (condValue === "travaux_importants") { criteria.push({ key: "etat", label: "Habitable (pas de rénovation intégrale)", status: "inconnu", detail: "Travaux importants annoncés : habitabilité pendant les travaux à vérifier." }); toVerify.push("Ampleur des travaux et possibilité d'habiter pendant leur réalisation."); }
    else criteria.push({ key: "etat", label: "Habitable (pas de rénovation intégrale)", status: "ok", detail: condValue ? `État : ${CONDITION_LABEL[condValue]}.` : "Aucune rénovation lourde mentionnée." });
  }

  // 10. Enchères
  if (p.isAuction) {
    criteria.push({ key: "encheres", label: "Vente classique", status: settings.excludeAuctions ? "ko" : "inconnu", detail: "Vente aux enchères / vente notariale interactive : le prix final peut dépasser la mise à prix." });
    toVerify.push("Vente aux enchères : prix final inconnu.");
  }

  // ---------------- Notation ----------------
  const lines: ScoreLine[] = [];
  lines.push({ key: "location", label: "Localisation", max: w.location, points: locPoints, explanation: locExplain });

  // Prix
  let pricePts = 0;
  let priceExpl = "Prix inconnu.";
  if (p.price && p.price <= settings.budgetMax) {
    const headroom = clamp((settings.budgetMax - p.price) / settings.budgetMax / 0.2);
    if (p.surface) {
      const ppm2 = p.price / p.surface;
      const ratio = ppm2 / settings.referencePricePerM2;
      const valueScore = clamp((1.3 - ratio) / 0.6);
      pricePts = w.price * (0.65 * valueScore + 0.35 * headroom);
      priceExpl = `${euros(ppm2)}/m² (référence ${euros(settings.referencePricePerM2)}/m² : ${ratio < 1 ? `${Math.round((1 - ratio) * 100)} % en dessous` : `${Math.round((ratio - 1) * 100)} % au-dessus`}) ; marge sous le budget : ${euros(settings.budgetMax - p.price)}.`;
    } else {
      pricePts = w.price * 0.35 * headroom;
      priceExpl = `Marge sous le budget : ${euros(settings.budgetMax - p.price)} (prix au m² non calculable).`;
    }
  } else if (p.price) priceExpl = `Au-dessus du budget (${euros(p.price)}).`;
  lines.push({ key: "price", label: "Prix", max: w.price, points: pricePts, explanation: priceExpl });

  // Surface et chambres
  let surfPts = 0;
  const sExpl: string[] = [];
  if (p.surface) {
    const s = p.surface >= settings.minSurface ? 0.45 + 0.55 * clamp((p.surface - settings.minSurface) / 60) : clamp(p.surface / settings.minSurface) * 0.3;
    surfPts += w.surface * 0.6 * s;
    sExpl.push(`${fmt(p.surface)} m²`);
  } else sExpl.push("surface inconnue");
  if (bedrooms.value != null) {
    const b = bedrooms.value >= settings.minBedrooms + 2 ? 1 : bedrooms.value === settings.minBedrooms + 1 ? 0.85 : bedrooms.value === settings.minBedrooms ? 0.6 : 0.1;
    surfPts += w.surface * 0.4 * b * (bedrooms.certainty === "confirmé" ? 1 : 0.85);
    sExpl.push(`${bedrooms.value} chambres${bedrooms.certainty !== "confirmé" ? " (estimé)" : ""}`);
  } else { surfPts += w.surface * 0.4 * 0.4; sExpl.push("chambres inconnues"); }
  lines.push({ key: "surface", label: "Surface et chambres", max: w.surface, points: surfPts, explanation: sExpl.join(", ") + "." });

  // Jardin
  let gPts: number;
  let gExpl: string;
  if (garden.value == null) { gPts = w.garden * 0.3; gExpl = "Jardin inconnu (note neutre basse)."; }
  else if (garden.value >= settings.minGarden) {
    gPts = w.garden * (0.5 + 0.5 * clamp((garden.value - settings.minGarden) / 900)) * (garden.certainty === "confirmé" ? 1 : 0.9);
    gExpl = `≈ ${fmt(garden.value)} m² (${garden.certainty})${landVal ? `, terrain ${fmt(landVal)} m²` : ""}.`;
  } else { gPts = w.garden * 0.4 * clamp(garden.value / settings.minGarden); gExpl = `≈ ${fmt(garden.value)} m² (${garden.certainty}), sous le minimum.`; }
  lines.push({ key: "garden", label: "Jardin", max: w.garden, points: gPts, explanation: gExpl });

  // Garage
  const gv = garage.value;
  const garPts = w.garage * (gv === "double" ? 1 : gv === "oui" ? 0.9 : gv === "carport" ? 0.3 : gv === "absent" ? 0 : 0.3) * (garage.certainty === "estimé" ? 0.85 : 1);
  lines.push({ key: "garage", label: "Garage", max: w.garage, points: garPts, explanation: gv === "double" ? "Garage double." : gv === "oui" ? "Garage." : gv === "carport" ? "Abri voiture seulement." : gv === "absent" ? "Pas de garage." : "Non mentionné." });

  // État et potentiel
  const potential = [...new Set([...tf.potential, ...(ai?.potential ?? [])])];
  let cPts = w.condition * clamp(conditionScore(condValue) + (potential.length ? 0.1 : 0));
  if (dpe.value && ["F", "G"].includes(dpe.value)) cPts *= 0.8;
  lines.push({
    key: "condition", label: "État et potentiel", max: w.condition, points: cPts,
    explanation: `${condValue ? CONDITION_LABEL[condValue] : "état non précisé"}${potential.length ? ` ; potentiel : ${potential.join(", ").toLowerCase()}` : ""}${dpe.value && ["F", "G"].includes(dpe.value) ? ` ; DPE ${dpe.value} (pénalité)` : ""}.`,
  });

  for (const l of lines) { l.points = Math.round(l.points * k * 10) / 10; l.max = Math.round(l.max * k * 10) / 10; }
  const score = Math.round(lines.reduce((s, l) => s + l.points, 0));
  const category: Category = score >= 90 ? "exceptionnelle" : score >= 75 ? "tres_interessante" : score >= 60 ? "a_etudier" : "faible";
  const compatible = !criteria.some((c) => c.status === "ko");
  const compatibleWithUnknowns = compatible && criteria.some((c) => c.status === "inconnu");

  // ---------------- Points forts / faibles ----------------
  if (p.price && p.surface && p.price / p.surface < settings.referencePricePerM2 * 0.85) strengths.push(`Prix au m² attractif (${euros(p.price / p.surface)}/m²)`);
  if (p.surface && p.surface >= settings.minSurface + 30) strengths.push(`Grande surface (${fmt(p.surface)} m²)`);
  if (bedrooms.value && bedrooms.value >= settings.minBedrooms + 1) strengths.push(`${bedrooms.value} chambres`);
  if (garden.value && garden.value >= settings.minGarden * 1.5) strengths.push(`Grand jardin (≈ ${fmt(garden.value)} m²)`);
  if (garage.value === "double") strengths.push("Garage double");
  if (condValue && ["neuf", "renove", "bon_etat"].includes(condValue)) strengths.push(`État : ${CONDITION_LABEL[condValue]}`);
  if (dpe.value && ["A", "B", "C"].includes(dpe.value)) strengths.push(`Bon DPE (${dpe.value})`);
  strengths.push(...tf.positives, ...potential.map((x) => `Potentiel : ${x.toLowerCase()}`));
  if (dpe.value && ["E", "F", "G"].includes(dpe.value)) weaknesses.push(`DPE ${dpe.value} : consommation énergétique élevée`);
  if (p.price && p.surface && p.price / p.surface > settings.referencePricePerM2 * 1.15) weaknesses.push(`Prix au m² élevé (${euros(p.price / p.surface)}/m²)`);
  if (p.price && p.price > settings.budgetMax * 0.97 && p.price <= settings.budgetMax) weaknesses.push("Prix au plafond du budget");
  if (condValue && ["travaux", "travaux_importants"].includes(condValue)) weaknesses.push(`État : ${CONDITION_LABEL[condValue]}`);
  weaknesses.push(...tf.vigilance);
  if (!dpe.value) toVerify.push("DPE (non communiqué).");
  if (p.descriptionTruncated) toVerify.push("Description complète à lire sur l'annonce originale (texte tronqué par la plateforme).");
  if (p.geoPrecision !== "exact") toVerify.push("Adresse exacte (non communiquée).");

  if (ai) {
    strengths.push(...ai.strengths);
    weaknesses.push(...ai.weaknesses);
    toVerify.push(...ai.toVerify);
  }
  const works = [...new Set([...tf.works, ...(ai?.works ?? [])])];

  const catLabel = { exceptionnelle: "opportunité exceptionnelle", tres_interessante: "très intéressante", a_etudier: "à étudier", faible: "faible intérêt" }[category];
  const kos = criteria.filter((c) => c.status === "ko");
  const summary = !compatible
    ? `Non compatible : ${kos.map((c) => c.label.toLowerCase()).join(", ")}. Note indicative ${score}/100.`
    : `${score}/100 — ${catLabel}${compatibleWithUnknowns ? `, sous réserve de vérifier : ${criteria.filter((c) => c.status === "inconnu").map((c) => c.label.toLowerCase()).join(", ")}` : ""}.`;

  return {
    version: ANALYSIS_VERSION,
    facts: { price, surface, bedrooms, land, garden, garage, condition, habitableDuringWorks: habitable, dpe, viager },
    works,
    strengths: dedupe(strengths),
    weaknesses: dedupe(weaknesses),
    toVerify: dedupe(toVerify),
    potential,
    criteria,
    compatible,
    compatibleWithUnknowns,
    score,
    scoreLines: lines,
    category,
    summary,
    ai: ai ?? null,
  };
}

function dedupe(a: string[]): string[] {
  const seen = new Set<string>();
  return a.filter((x) => { const k = normalize(x).trim(); if (!k || seen.has(k)) return false; seen.add(k); return true; });
}
