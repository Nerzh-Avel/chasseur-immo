/**
 * Analyse du texte des annonces (sans IA) : extraction prudente d'indices.
 * Chaque résultat indique sa provenance (extrait du texte) ; en l'absence d'indice,
 * la valeur reste inconnue — rien n'est inventé.
 */

export function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’`]/g, "'")
    .replace(/m\s?2|m²|metres? carres?/gi, "m2")
    .replace(/[  ]/g, " ")
    .toLowerCase();
}

const NUM_WORDS: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8 };

function toNum(s: string): number | null {
  const w = NUM_WORDS[s.trim()];
  if (w) return w;
  const n = Number(s.replace(/[\s.]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function snippet(t: string, idx: number, len: number): string {
  const a = Math.max(0, idx - 25);
  const b = Math.min(t.length, idx + len + 25);
  return (a > 0 ? "…" : "") + t.slice(a, b).replace(/\s+/g, " ").trim() + (b < t.length ? "…" : "");
}

export interface TextFindings {
  garage: { value: "double" | "simple" | "carport" | "absent" | null; evidence?: string };
  gardenArea: { value: number | null; evidence?: string };
  landArea: { value: number | null; evidence?: string };
  bedrooms: { value: number | null; evidence?: string };
  plainPied: boolean;
  levels: number | null;
  condition: { value: Condition | null; evidence?: string };
  works: string[];
  habitable: { value: boolean | null; evidence?: string };
  viager: { value: boolean; evidence?: string };
  ruin: { value: boolean; evidence?: string };
  fullRenovation: { value: boolean; evidence?: string };
  buildProject: { value: boolean; evidence?: string };
  semiDetached: { value: "deux_cotes" | "un_cote" | null; evidence?: string };
  potential: string[];
  vigilance: string[];
  positives: string[];
  yearBuilt: number | null;
}

export type Condition = "neuf" | "renove" | "bon_etat" | "rafraichir" | "travaux" | "travaux_importants" | "renovation_complete" | "ruine";

export const CONDITION_LABEL: Record<Condition, string> = {
  neuf: "neuve / récente",
  renove: "rénovée",
  bon_etat: "bon état",
  rafraichir: "rafraîchissement à prévoir",
  travaux: "travaux à prévoir",
  travaux_importants: "travaux importants",
  renovation_complete: "rénovation complète nécessaire",
  ruine: "ruine / à réhabiliter",
};

function find(t: string, re: RegExp): RegExpExecArray | null {
  re.lastIndex = 0;
  return re.exec(t);
}

export function analyzeText(raw: string): TextFindings {
  const t = normalize(raw ?? "");
  const out: TextFindings = {
    garage: { value: null },
    gardenArea: { value: null },
    landArea: { value: null },
    bedrooms: { value: null },
    plainPied: false,
    levels: null,
    condition: { value: null },
    works: [],
    habitable: { value: null },
    viager: { value: false },
    ruin: { value: false },
    fullRenovation: { value: false },
    buildProject: { value: false },
    semiDetached: { value: null },
    potential: [],
    vigilance: [],
    positives: [],
    yearBuilt: null,
  };
  if (!t.trim()) return out;

  // --- Garage -------------------------------------------------------------
  let m: RegExpExecArray | null;
  if ((m = find(t, /\b(sans|pas de|aucun)\s+garage/))) out.garage = { value: "absent", evidence: snippet(t, m.index, m[0].length) };
  else if ((m = find(t, /\b(double garage|garage double|garages? (?:pour |de )?(?:2|deux) (?:voitures|vehicules)|deux garages|2 garages|garage de (?:4\d|[5-9]\d|\d{3}) ?m2)/)))
    out.garage = { value: "double", evidence: snippet(t, m.index, m[0].length) };
  else if ((m = find(t, /\b(garages?|box ferme|box)\b(?! a velo)/))) out.garage = { value: "simple", evidence: snippet(t, m.index, m[0].length) };
  else if ((m = find(t, /\b(carport|abri (?:de )?voitures?|auvent pour voiture|stationnement couvert)/))) out.garage = { value: "carport", evidence: snippet(t, m.index, m[0].length) };

  // --- Surfaces extérieures -------------------------------------------------
  const AREA = "(\\d{1,2}[ .]?\\d{3}|\\d{2,5})(?:[,.]\\d+)?\\s?(?:m2|ca\\b)";
  if ((m = find(t, new RegExp(`jardin(?: \\w+){0,4}? (?:de|d'environ|d'env\\.?|d'un peu plus de|de plus de|d'au moins|d'une surface de|d'une superficie de)?\\s?(?:environ |pres de |plus de )?${AREA}`))))
    out.gardenArea = { value: toNum(m[1]), evidence: snippet(t, m.index, m[0].length) };
  else if ((m = find(t, new RegExp(`${AREA} de jardin`)))) out.gardenArea = { value: toNum(m[1]), evidence: snippet(t, m.index, m[0].length) };
  if ((m = find(t, new RegExp(`(?:terrain|parcelle|foncier|propriete)(?: \\w+){0,3}? (?:de|d'environ|d'une superficie de|d'une surface de|de plus de)?\\s?(?:environ |pres de )?${AREA}`))))
    out.landArea = { value: toNum(m[1]), evidence: snippet(t, m.index, m[0].length) };
  else if ((m = find(t, new RegExp(`(?:sur|edifiee? sur|implantee? sur)\\s(?:un |une )?(?:beau |belle |joli |jolie )?(?:terrain|parcelle)?\\s?(?:de |d'environ )?${AREA}`))))
    out.landArea = { value: toNum(m[1]), evidence: snippet(t, m.index, m[0].length) };
  if (out.gardenArea.value && out.gardenArea.value < 20) out.gardenArea = { value: null };
  if (out.landArea.value && out.landArea.value < 20) out.landArea = { value: null };

  // --- Chambres ------------------------------------------------------------
  if ((m = find(t, /\b(\d|un|une|deux|trois|quatre|cinq|six|sept|huit)\s+(?:belles |grandes |vastes |spacieuses |petites )?chambres?\b/)))
    out.bedrooms = { value: toNum(m[1]), evidence: snippet(t, m.index, m[0].length) };
  // plusieurs mentions « 3 chambres ... + 1 chambre en rdc » : on garde la plus grande mention explicite
  const allBeds = [...t.matchAll(/\b(\d|deux|trois|quatre|cinq|six|sept)\s+chambres\b/g)].map((x) => toNum(x[1]) ?? 0);
  if (allBeds.length) {
    const mx = Math.max(...allBeds);
    if (out.bedrooms.value == null || mx > out.bedrooms.value) {
      const i = t.search(new RegExp(`\\b${mx}\\s+chambres`));
      out.bedrooms = { value: mx, evidence: i >= 0 ? snippet(t, i, 12) : out.bedrooms.evidence };
    }
  }

  out.plainPied = /plain[- ]pied/.test(t) && !/(semi|demi)[- ]plain[- ]pied/.test(t);
  if ((m = find(t, /\b(?:sur|de|en)\s+(deux|trois|2|3)\s+niveaux\b/))) out.levels = toNum(m[1]);
  else if (out.plainPied) out.levels = 1;
  else if (/\b(a l'etage|etage :|r\+1|1er etage|a l'etage :)/.test(t)) out.levels = 2;
  if ((m = find(t, /\b(?:construite?|batie|edifiee?|datant)\s+(?:en|de)\s+((?:19|20)\d{2})/))) out.yearBuilt = Number(m[1]);
  else if ((m = find(t, /\bannees\s+(\d{2})\b/))) out.yearBuilt = 1900 + Number(m[1]);

  // --- Viager, ruine, rénovation intégrale, projet de construction -------------
  if ((m = find(t, /\b(vente en viager|viager (?:occupe|libre)|en viager|bouquet de|rente (?:mensuelle|viagere))/)) && !/pas de viager|hors viager/.test(t))
    out.viager = { value: true, evidence: snippet(t, m.index, m[0].length) };
  if ((m = find(t, /\b(ruine|a rehabiliter entierement|batiment agricole a transformer|grange a renover|clos et couvert uniquement|hors d'eau hors d'air)\b/)))
    out.ruin = { value: true, evidence: snippet(t, m.index, m[0].length) };
  if ((m = find(t, /\b(renovation (?:complete|totale|integrale|lourde)|entierement a renover|a renover entierement|tout est a refaire|tout a refaire|a renover de fond en comble|a rehabiliter|plateau a amenager|necessite une renovation complete|gros travaux|inhabitable)/)))
    out.fullRenovation = { value: true, evidence: snippet(t, m.index, m[0].length) };
  if ((m = find(t, /\b(maison a construire|terrain \+ maison|projet de construction|contrat de construction|ccmi|maison sur mesure|votre future maison|frais de notaire reduits)/)))
    out.buildProject = { value: true, evidence: snippet(t, m.index, m[0].length) };

  // --- Mitoyenneté ----------------------------------------------------------
  const notNegated = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = 0;
    let r: RegExpExecArray | null;
    while ((r = re.exec(t))) {
      const before = t.slice(Math.max(0, r.index - 25), r.index);
      if (/\b(non|pas|aucune?|sans|ni)\b[^.,;]{0,12}$/.test(before)) continue; // « non mitoyenne », « sans mitoyenneté »
      if (/\b(murs?|clotures?|haies?|limites?)\s*$/.test(before)) continue; // « mur mitoyen » : limite de propriété, pas la maison
      return r;
    }
    return null;
  };
  if ((m = notNegated(/\b(mitoyenne des deux cotes|mitoyenne de chaque cote|maison de ville mitoyenne|maison mitoyenne\b(?! (?:d'un|par un|sur un) )|maison en bande)/g)))
    out.semiDetached = { value: "deux_cotes", evidence: snippet(t, m.index, m[0].length) };
  else if ((m = notNegated(/\b(mitoyenn?e?s? (?:d'un|par un|sur un) (?:seul )?cote|mitoyenn?e? par (?:le|un) garage|jumelee?s?|semi[- ]mitoyenn?e?|mitoyennete|mitoyenn?e?s?)(?![a-z])/g)))
    out.semiDetached = { value: "un_cote", evidence: snippet(t, m.index, m[0].length) };

  // --- État général ---------------------------------------------------------
  const COND: [Condition, RegExp][] = [
    ["ruine", /\bruine\b/],
    ["renovation_complete", /\b(renovation (?:complete|totale|integrale|lourde)|entierement a renover|tout a refaire|a renover entierement|a rehabiliter)/],
    ["travaux_importants", /\b(importants travaux|travaux importants|gros travaux|travaux de renovation a prevoir|a renover\b|maison a renover|necessite des travaux)/],
    ["travaux", /\b(travaux a prevoir|travaux [^.]{0,50}(?:sont |seront )?a prevoir|renovation [^.]{0,40}a prevoir|quelques travaux|travaux a envisager|des travaux sont a prevoir|a moderniser|a remettre au gout du jour|a mettre au gout du jour|potentiel a exploiter|a personnaliser)/],
    ["rafraichir", /\b(rafraichissement|a rafraichir|un coup de peinture|travaux de decoration|petits travaux|legers travaux|habitable en l'etat|habitable de suite)/],
    ["neuf", /\b(maison neuve|construction recente|maison recente|villa recente|(?:maison|villa|construction|pavillon) de 20(?:1\d|2\d)\b|(?:construite|batie|edifiee|datant) (?:en |de )20(?:1\d|2\d)|normes rt ?2012|re ?2020)/],
    ["renove", /\b(renovee|entierement renovee|refaite a neuf|renovation recente|recemment renovee|aucun travaux|aucuns travaux|sans travaux|pas de travaux)/],
    ["bon_etat", /\b(tres bon etat|bon etat|bien entretenue|parfaitement entretenue|impeccable|en excellent etat)/],
  ];
  for (const [c, re] of COND) {
    const mm = find(t, re);
    if (mm) {
      // « sans travaux » doit l'emporter sur « travaux » générique : on garde le premier niveau trouvé dans l'ordre ci-dessus,
      // sauf si une mention positive explicite contredit des travaux légers.
      out.condition = { value: c, evidence: snippet(t, mm.index, mm[0].length) };
      break;
    }
  }
  if (out.condition.value === "travaux" && /\b(aucun travaux|sans travaux|pas de travaux)/.test(t)) {
    const mm = find(t, /\b(aucun travaux|sans travaux|pas de travaux)/)!;
    out.condition = { value: "renove", evidence: snippet(t, mm.index, mm[0].length) };
  }

  // --- Travaux identifiés ---------------------------------------------------
  const WORKS: [string, RegExp][] = [
    ["Toiture / couverture", /\b(toiture|couverture|charpente)\b[^.]{0,40}\b(a refaire|a revoir|a reprendre|a renover|a prevoir|en mauvais etat|fuite)/],
    ["Électricité", /\b(electricite|installation electrique|tableau electrique)\b[^.]{0,40}\b(a refaire|a revoir|a reprendre|a mettre aux normes|ancienne|vetuste)/],
    ["Isolation", /\b(isolation)\b[^.]{0,40}\b(a refaire|a revoir|a prevoir|a ameliorer|inexistante|insuffisante)|\ba isoler\b/],
    ["Menuiseries / fenêtres", /\b(menuiseries|fenetres|huisseries)\b[^.]{0,40}\b(a changer|a remplacer|a refaire|simple vitrage|anciennes)|\bsimple vitrage\b/],
    ["Chauffage", /\b(chauffage|chaudiere)\b[^.]{0,40}\b(a remplacer|a changer|a revoir|ancien(?:ne)?|vetuste)/],
    ["Cuisine", /\bcuisine\b[^.]{0,30}\b(a refaire|a moderniser|a renover|a amenager|a creer|a rafraichir)/],
    ["Salle de bain", /\b(salle de bains?|salle d'eau|sdb)\b[^.]{0,30}\b(a refaire|a moderniser|a renover|a rafraichir|a creer)/],
    ["Assainissement", /\b(assainissement|fosse septique|fosse toutes eaux)\b[^.]{0,40}\b(a refaire|non conforme|a mettre aux normes|a prevoir)|\bassainissement non conforme\b/],
    ["Façade / ravalement", /\b(facade|crepi|ravalement)\b[^.]{0,30}\b(a refaire|a prevoir|a reprendre)/],
    ["Rafraîchissement / décoration", /\b(rafraichissement|peintures? a refaire|revetements? a refaire|sols a refaire|decoration a revoir|a rafraichir)\b/],
    ["Mise aux normes", /\bmise aux normes\b/],
  ];
  for (const [label, re] of WORKS) if (re.test(t)) out.works.push(label);
  // Un état « bon / récent » déduit d'un indice isolé ne doit pas masquer des travaux explicitement listés.
  if (out.condition.value && ["neuf", "renove", "bon_etat"].includes(out.condition.value) && out.works.length) {
    out.condition = { value: out.works.length >= 2 ? "travaux" : "rafraichir", evidence: `travaux mentionnés : ${out.works.join(", ").toLowerCase()}` };
  }

  // --- Habitabilité pendant les travaux -------------------------------------
  if (out.fullRenovation.value || out.ruin.value || /\binhabitable\b/.test(t)) out.habitable = { value: false, evidence: out.fullRenovation.evidence ?? out.ruin.evidence };
  else if ((m = find(t, /\b(habitable (?:en l'etat|de suite|immediatement|rapidement|des maintenant)|a habiter (?:de suite|immediatement|sans travaux)|travaux possibles en habitant|vous pourrez habiter|habitable pendant les travaux)/)))
    out.habitable = { value: true, evidence: snippet(t, m.index, m[0].length) };
  else if ((m = find(t, /\b(aucun travaux|sans travaux|pas de travaux|refaite a neuf|entierement renovee|tres bon etat|bon etat|bien entretenue)/)))
    out.habitable = { value: true, evidence: snippet(t, m.index, m[0].length) };

  // --- Potentiel ------------------------------------------------------------
  const POT: [string, RegExp][] = [
    ["Combles aménageables", /\bcombles? amenageables?\b/],
    ["Sous-sol complet (rangement, atelier, extension possible)", /\bsous-sol (?:complet|total|enterre|semi-enterre)|\bsous-sol\b/],
    ["Possibilité d'extension", /\b(possibilite d'extension|extension possible|agrandissement possible|possibilite d'agrandissement)/],
    ["Terrain divisible / constructible", /\b(terrain (?:divisible|constructible)|possibilite de division|detachement de parcelle)/],
    ["Piscine possible", /\bpiscine possible|place pour une piscine\b/],
    ["Grenier / dépendance", /\b(grenier|dependance|atelier|grange)\b/],
  ];
  for (const [label, re] of POT) if (re.test(t)) out.potential.push(label);

  // --- Points de vigilance ----------------------------------------------------
  const VIG: [string, RegExp][] = [
    ["Mitoyenneté signalée", /\bmitoyenne?\b|\bjumelee\b/],
    ["Copropriété / lotissement avec charges", /\bcopropriete\b|\bcharges de copropriete\b/],
    ["Chauffage au fioul", /\bfioul\b|\bfuel\b/],
    ["Assainissement individuel (contrôle à vérifier)", /\bassainissement (?:individuel|autonome|non collectif)|fosse septique|micro-station/],
    ["Terrain en pente", /\bterrain en (?:pente|restanques|terrasses)|\bfort denivele\b/],
    ["Proximité d'un axe passant", /\b(route passante|axe passant|proche (?:de la |d'une )?(?:route|autoroute|voie rapide|rocade)|bord de route)/],
    ["Servitude mentionnée", /\bservitude\b/],
    ["Zone à risque (inondation, mouvements de terrain…)", /\b(zone inondable|ppri|inondation|retrait-gonflement)\b/],
    ["Vente avec locataire en place", /\b(vendue? louee|locataire en place|bail en cours)\b/],
    ["Jardin non attenant / terrain séparé", /\b(jardin (?:non attenant|separe|a part|a proximite|de l'autre cote)|terrain (?:non attenant|separe))/],
  ];
  for (const [label, re] of VIG) if (re.test(t)) out.vigilance.push(label);

  const POS: [string, RegExp][] = [
    ["Vue dégagée", /\bvue (?:degagee|imprenable|panoramique|sur la chaine des puys|sur les volcans|sur le puy de dome)/],
    ["Quartier calme", /\b(quartier calme|environnement calme|au calme|secteur calme|impasse)\b/],
    ["Terrain clos", /\bterrain (?:entierement )?clos|jardin clos|clos de murs/],
    ["Pompe à chaleur", /\bpompe a chaleur|\bpac\b/],
    ["Panneaux solaires / photovoltaïque", /\b(panneaux solaires|photovoltaique)/],
    ["Proximité écoles / commerces", /\b(proche|a proximite|a pied)\b[^.]{0,40}\b(ecoles?|commerces|college|lycee)/],
    ["Piscine", /\bpiscine\b(?! possible)/],
    ["Suite parentale", /\bsuite parentale\b/],
    ["Terrasse", /\bterrasse\b/],
    ["Cave / cellier", /\b(cave|cellier)\b/],
  ];
  for (const [label, re] of POS) if (re.test(t)) out.positives.push(label);

  return out;
}
