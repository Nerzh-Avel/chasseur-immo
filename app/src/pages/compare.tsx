import { useEffect, useState } from "preact/hooks";
import { api, compareIds, euro, go, Icon, m2, toggleCompare } from "../lib";
import { Empty, garageLabel, ScoreRing } from "../components";

export function Compare() {
  const ids = compareIds.value;
  const [items, setItems] = useState<any[] | null>(null);
  useEffect(() => { Promise.all(ids.map((id) => api(`/api/properties/${id}`).catch(() => null))).then((r) => setItems(r.filter(Boolean))); }, [ids.join(",")]);
  if (!ids.length) return <div><div class="page-head"><h1>Comparateur</h1></div><Empty title="Aucune maison sélectionnée" text="Utilisez le bouton « Comparer » sur les cartes ou les fiches (jusqu'à 4 maisons)." icon={<Icon.scale />} /></div>;
  if (!items) return <div class="skeleton" style={{ height: 400 }} />;

  type Row = { label: string; get: (x: any) => number | null; fmt: (v: any, x: any) => preact.ComponentChild; best?: "min" | "max" };
  const rows: Row[] = [
    { label: "Prix", get: (x) => x.price, fmt: (v) => euro(v), best: "min" },
    { label: "Prix au m²", get: (x) => (x.price && x.surface ? x.price / x.surface : null), fmt: (v) => (v ? `${Math.round(v).toLocaleString("fr-FR")} €` : "—"), best: "min" },
    { label: "Surface", get: (x) => x.surface, fmt: (v) => m2(v), best: "max" },
    { label: "Jardin", get: (x) => x.garden, fmt: (v, x) => (v != null ? `≈ ${m2(v)} (${x.gardenCertainty})` : "inconnu"), best: "max" },
    { label: "Terrain", get: (x) => x.land, fmt: (v) => m2(v), best: "max" },
    { label: "Chambres", get: (x) => x.bedrooms, fmt: (v, x) => (v != null ? `${v}${x.bedroomsCertainty !== "confirmé" ? " (estimé)" : ""}` : "?"), best: "max" },
    { label: "Garage", get: (x) => (x.garage === "double" ? 2 : x.garage === "oui" ? 1 : 0), fmt: (_, x) => garageLabel(x.garage), best: "max" },
    { label: "DPE", get: (x) => (x.dpe ? "ABCDEFG".indexOf(x.dpe) : null), fmt: (_, x) => x.dpe ?? "?", best: "min" },
    { label: "Note globale", get: (x) => x.score, fmt: (v) => <b>{v}/100</b>, best: "max" },
  ];
  const bestOf = (r: Row) => {
    const vals = items.map(r.get).filter((v): v is number => v != null);
    if (vals.length < 2 || !r.best) return null;
    return r.best === "min" ? Math.min(...vals) : Math.max(...vals);
  };

  return (
    <div>
      <div class="page-head"><div><h1>Comparateur</h1><p>{items.length} maisons côte à côte · la meilleure valeur est surlignée</p></div></div>
      <div class="card scrollx">
        <table class="cmp-table">
          <thead>
            <tr>
              <th />
              {items.map((x) => (
                <td key={x.id} style={{ minWidth: 200 }}>
                  <img src={x.photo ?? ""} alt="" referrerpolicy="no-referrer" onClick={() => go(`/bien/${x.id}`)} style={{ cursor: "pointer" }} />
                  <div class="row between" style={{ marginTop: 8 }}>
                    <div><b>{x.city}</b><div class="tiny muted">{x.analysis.compatible ? "Compatible" : "Hors critères"}</div></div>
                    <ScoreRing score={x.score} category={x.analysis.compatible ? x.category : "faible"} size={44} />
                  </div>
                  <button class="btn sm ghost danger" onClick={() => toggleCompare(x.id)}><Icon.x /> Retirer</button>
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const b = bestOf(r);
              return (
                <tr key={r.label}>
                  <th>{r.label}</th>
                  {items.map((x) => { const v = r.get(x); return <td key={x.id} class={b != null && v === b ? "best" : ""}>{r.fmt(v, x)}</td>; })}
                </tr>
              );
            })}
            <tr><th>Travaux</th>{items.map((x) => <td key={x.id} class="small">{x.analysis.works.length ? x.analysis.works.join(", ") : <span class="muted">Aucun mentionné</span>}<div class="tiny muted">{x.analysis.facts.condition.value ?? "état non précisé"}</div></td>)}</tr>
            <tr><th>Points forts</th>{items.map((x) => <td key={x.id}><ul class="clean pros small">{x.analysis.strengths.slice(0, 5).map((s: string) => <li key={s}>{s}</li>)}</ul></td>)}</tr>
            <tr><th>Points faibles</th>{items.map((x) => <td key={x.id}><ul class="clean cons small">{x.analysis.weaknesses.slice(0, 5).map((s: string) => <li key={s}>{s}</li>)}</ul></td>)}</tr>
            <tr><th>À vérifier</th>{items.map((x) => <td key={x.id}><ul class="clean verify small">{x.analysis.toVerify.slice(0, 5).map((s: string) => <li key={s}>{s}</li>)}</ul></td>)}</tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
