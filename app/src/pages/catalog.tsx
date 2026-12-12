import { useMemo, useState } from "preact/hooks";
import { lazy, Suspense } from "preact/compat";
import { compareIds, go, hasDrop, Icon, isNew, loadError, ppm2, properties, route, type Prop } from "../lib";
import { Empty, ListRow, PropertyCard } from "../components";

const MapView = lazy(() => import("./map"));

export const CATEGORIES: { id: string; label: string; test: (p: Prop) => boolean }[] = [
  { id: "compatibles", label: "Compatibles", test: (p) => p.compatible && p.status === "active" && !["refuse", "archive"].includes(p.userStatus) },
  { id: "nouvelles", label: "Nouvelles annonces", test: (p) => isNew(p) && p.status === "active" && !["refuse", "archive"].includes(p.userStatus) },
  { id: "exceptionnelles", label: "Opportunités exceptionnelles", test: (p) => p.compatible && p.score >= 90 && p.status === "active" },
  { id: "favoris", label: "Favoris", test: (p) => p.favorite },
  { id: "a_contacter", label: "À contacter", test: (p) => p.userStatus === "a_contacter" },
  { id: "a_visiter", label: "À visiter", test: (p) => p.userStatus === "a_visiter" },
  { id: "visite", label: "Visitées", test: (p) => p.userStatus === "visite" },
  { id: "refusees", label: "Refusées", test: (p) => p.userStatus === "refuse" },
  { id: "baisses", label: "Baisses de prix", test: (p) => hasDrop(p) && p.status === "active" },
  { id: "archivees", label: "Archivées", test: (p) => p.userStatus === "archive" || p.status === "removed" },
  { id: "hors", label: "Hors critères", test: (p) => !p.compatible && p.status === "active" },
  { id: "toutes", label: "Toutes", test: (p) => p.status === "active" },
];

const SORTS: Record<string, { label: string; fn: (a: Prop, b: Prop) => number }> = {
  score: { label: "Meilleure note", fn: (a, b) => b.score - a.score },
  recent: { label: "Plus récentes", fn: (a, b) => (b.publishedAt ?? b.firstSeen).localeCompare(a.publishedAt ?? a.firstSeen) },
  prix: { label: "Prix croissant", fn: (a, b) => (a.price ?? 1e12) - (b.price ?? 1e12) },
  ppm2: { label: "Prix au m²", fn: (a, b) => (ppm2(a) ?? 1e9) - (ppm2(b) ?? 1e9) },
  jardin: { label: "Plus grand jardin", fn: (a, b) => (b.garden ?? 0) - (a.garden ?? 0) },
  surface: { label: "Plus grande surface", fn: (a, b) => (b.surface ?? 0) - (a.surface ?? 0) },
};

function params(): URLSearchParams {
  const q = route.value.split("?")[1] ?? "";
  return new URLSearchParams(q);
}

export function Catalog() {
  const all = properties.value;
  const p = params();
  const cat = p.get("cat") ?? "compatibles";
  const [view, setView] = useState<"grid" | "list" | "map">((localStorage.getItem("ci_view") as any) ?? "grid");
  const [sort, setSort] = useState("score");
  const [commune, setCommune] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [minScore, setMinScore] = useState(0);
  const [dpeMax, setDpeMax] = useState("");
  const [q, setQ] = useState("");
  const setV = (v: typeof view) => { setView(v); localStorage.setItem("ci_view", v); };

  const counts = useMemo(() => Object.fromEntries(CATEGORIES.map((c) => [c.id, all?.filter(c.test).length ?? 0])), [all]);
  const cities = useMemo(() => [...new Set((all ?? []).map((x) => x.city).filter(Boolean) as string[])].sort(), [all]);
  const list = useMemo(() => {
    if (!all) return null;
    const c = CATEGORIES.find((x) => x.id === cat) ?? CATEGORIES[0];
    const needle = q.trim().toLowerCase();
    return all
      .filter(c.test)
      .filter((x) => !commune || x.city === commune)
      .filter((x) => !maxPrice || (x.price ?? 0) <= Number(maxPrice))
      .filter((x) => x.score >= minScore)
      .filter((x) => !dpeMax || (dpeMax === "?" ? !x.dpe : !!x.dpe && x.dpe <= dpeMax))
      .filter((x) => !needle || `${x.city} ${x.title ?? ""} ${x.summary}`.toLowerCase().includes(needle))
      .sort(SORTS[sort].fn);
  }, [all, cat, commune, maxPrice, minScore, dpeMax, sort, q]);

  return (
    <div>
      <div class="page-head">
        <div>
          <h1>Maisons</h1>
          <p>{list ? `${list.length} bien${list.length > 1 ? "s" : ""}` : "Chargement…"} · {CATEGORIES.find((x) => x.id === cat)?.label}</p>
        </div>
        <div class="seg" role="tablist">
          <button class={view === "grid" ? "on" : ""} onClick={() => setV("grid")}><Icon.grid />Grille</button>
          <button class={view === "list" ? "on" : ""} onClick={() => setV("list")}><Icon.list />Liste</button>
          <button class={view === "map" ? "on" : ""} onClick={() => setV("map")}><Icon.map />Carte</button>
        </div>
      </div>

      <div class="chips">
        {CATEGORIES.map((c) => (
          <button key={c.id} class={`chip ${cat === c.id ? "on" : ""}`} onClick={() => go(`/maisons?cat=${c.id}`)}>
            {c.label}<span class="n">{counts[c.id]}</span>
          </button>
        ))}
      </div>

      <div class="filters">
        <input type="search" placeholder="Rechercher (commune, mot-clé…)" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <select value={commune} onChange={(e) => setCommune((e.target as HTMLSelectElement).value)}>
          <option value="">Toutes les communes</option>
          {cities.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select value={maxPrice} onChange={(e) => setMaxPrice((e.target as HTMLSelectElement).value)}>
          <option value="">Prix max : tous</option>
          {[200000, 225000, 250000, 275000, 300000, 320000].map((v) => <option key={v} value={v}>≤ {v.toLocaleString("fr-FR")} €</option>)}
        </select>
        <select value={String(minScore)} onChange={(e) => setMinScore(Number((e.target as HTMLSelectElement).value))}>
          <option value="0">Note : toutes</option>
          <option value="60">≥ 60 (à étudier)</option>
          <option value="75">≥ 75 (très intéressante)</option>
          <option value="90">≥ 90 (exceptionnelle)</option>
        </select>
        <select value={dpeMax} onChange={(e) => setDpeMax((e.target as HTMLSelectElement).value)}>
          <option value="">DPE : tous</option>
          {["A", "B", "C", "D", "E", "F"].map((l) => <option key={l} value={l}>{l === "A" ? "DPE A" : `DPE A à ${l}`}</option>)}
          <option value="?">DPE non communiqué</option>
        </select>
        <select value={sort} onChange={(e) => setSort((e.target as HTMLSelectElement).value)}>
          {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>Tri : {v.label}</option>)}
        </select>
      </div>

      {loadError.value && !all && <div class="card pad" style={{ color: "var(--bad)" }}>Chargement impossible : {loadError.value}</div>}
      {!list ? (
        <div class="grid">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} class="skeleton" style={{ height: 320 }} />)}</div>
      ) : list.length === 0 ? (
        <Empty title="Aucune maison dans cette catégorie" text="Modifiez les filtres ou revenez plus tard : l'agent surveille en continu." />
      ) : view === "map" ? (
        <Suspense fallback={<div class="mapwrap skeleton" />}><MapView items={list} /></Suspense>
      ) : view === "list" ? (
        <div class="list">{list.map((x) => <ListRow key={x.id} p={x} />)}</div>
      ) : (
        <div class="grid">{list.map((x, i) => <PropertyCard key={x.id} p={x} delay={i} />)}</div>
      )}

      {compareIds.value.length > 0 && (
        <button class="btn primary fab-cmp" onClick={() => go("/comparer")}><Icon.scale /> Comparer ({compareIds.value.length})</button>
      )}
    </div>
  );
}
