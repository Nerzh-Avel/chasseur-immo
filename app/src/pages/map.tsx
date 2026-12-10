import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api, euro, go, kEuro, m2, properties, type Prop } from "../lib";

interface Geo { [insee: string]: { nom: string; centre?: [number, number] | { coordinates: [number, number] }; contour: GeoJSON.Geometry | null } }
const centreOf = (g: Geo[string]): [number, number] | null => (Array.isArray(g.centre) ? g.centre : g.centre?.coordinates ?? null);
interface CommuneCfg { insee: string; name: string; zone: string; enabled: boolean }

let geoCache: Promise<Geo> | null = null;
const loadGeo = () => (geoCache ??= fetch("/communes-geo.json").then((r) => r.json()));
let cfgCache: Promise<{ communes: CommuneCfg[]; secondaryZoneEnabled: boolean; extraGeo: Geo }> | null = null;
const loadCfg = () =>
  (cfgCache ??= api("/api/settings").then((r) => ({
    communes: r.settings.communes,
    secondaryZoneEnabled: r.settings.secondaryZoneEnabled,
    extraGeo: Object.fromEntries(r.settings.communes.map((c: any) => [c.insee, { nom: c.name, centre: c.center, contour: null }])),
  })));

const catColor = (p: Prop) => (!p.compatible ? "var(--c-fai)" : `var(--c-${p.category === "exceptionnelle" ? "exc" : p.category === "tres_interessante" ? "tres" : p.category === "a_etudier" ? "etu" : "fai"})`);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function popupHtml(p: Prop): string {
  const prec = p.geoPrecision === "exact" ? "Position exacte" : p.geoPrecision === "approx" ? `Position approximative (± ${Math.round((p.geoRadius ?? 800) / 100) * 100} m)` : "Commune seulement (adresse non communiquée)";
  return `<div class="popcard">${p.photo ? `<img src="${esc(p.photo)}" referrerpolicy="no-referrer" alt="">` : ""}
  <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b style="font-size:17px">${euro(p.price)}</b><span class="badge">${p.score}/100</span></div>
  <div class="small" style="margin:2px 0 6px">${esc(p.city ?? "")} · ${m2(p.surface)} · ${p.bedrooms ?? "?"} ch. · jardin ${p.garden != null ? "≈ " + m2(p.garden) : "?"}</div>
  <div class="tiny muted" style="margin-bottom:8px">${prec}</div>
  <a href="#/bien/${p.id}" class="btn sm primary" style="width:100%">Voir la fiche</a></div>`;
}

export default function MapView({ items }: { items: Prop[] }) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const zoneRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const dark = document.documentElement.dataset.theme === "dark";
    const map = L.map(el.current, { zoomControl: false, attributionControl: true }).setView([45.735, 3.12], 12);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    L.tileLayer(`https://{s}.basemaps.cartocdn.com/${dark ? "dark_all" : "rastertiles/voyager"}/{z}/{x}/{y}{r}.png`, {
      maxZoom: 19, subdomains: "abcd",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(map);
    zoneRef.current = L.layerGroup().addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    Promise.all([loadGeo(), loadCfg()]).then(([geo, cfg]) => {
      for (const c of cfg.communes) {
        const g = geo[c.insee];
        if (!g?.contour) continue;
        const active = c.enabled && (c.zone === "primaire" || cfg.secondaryZoneEnabled);
        L.geoJSON(g.contour as any, {
          style: { color: c.zone === "primaire" ? "#2f8a5d" : "#c0843a", weight: 2, dashArray: c.zone === "primaire" ? undefined : "6 6", fillOpacity: active ? 0.07 : 0.01, opacity: active ? 0.85 : 0.3 },
        }).bindTooltip(`${c.name}${active ? "" : " (désactivée)"} · secteur ${c.zone}`, { sticky: true }).addTo(zoneRef.current!);
      }
    });
    return () => map.remove();
  }, []);

  useEffect(() => {
    const map = mapRef.current, layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const byCommune = new Map<string, Prop[]>();
    const bounds: L.LatLngExpression[] = [];
    for (const p of items) {
      if (p.lat != null && p.lon != null && p.geoPrecision !== "commune") {
        const icon = L.divIcon({ className: "", html: `<span class="pricepin ${p.geoPrecision === "approx" ? "approx" : ""}" style="--c:${catColor(p)}">${kEuro(p.price)}</span>`, iconSize: [0, 0] });
        const mk = L.marker([p.lat, p.lon], { icon, riseOnHover: true }).bindPopup(popupHtml(p), { maxWidth: 260 });
        let circle: L.Circle | null = null;
        mk.on("popupopen", () => { if (p.geoPrecision === "approx") circle = L.circle([p.lat!, p.lon!], { radius: p.geoRadius ?? 800, color: "#c0843a", weight: 1, dashArray: "4 4", fillOpacity: 0.08 }).addTo(layer); });
        mk.on("popupclose", () => { circle?.remove(); });
        mk.addTo(layer);
        bounds.push([p.lat, p.lon]);
      } else if (p.insee) {
        byCommune.set(p.insee, [...(byCommune.get(p.insee) ?? []), p]);
      }
    }
    Promise.all([loadGeo(), loadCfg()]).then(([geo, cfg]) => {
      for (const [insee, ps] of byCommune) {
        const g = geo[insee] ?? cfg.extraGeo[insee];
        const c = g && centreOf(g);
        if (!g || !c) continue;
        const [lon, lat] = c;
        const min = Math.min(...ps.map((x) => x.price ?? Infinity));
        const icon = L.divIcon({ className: "", html: `<span class="pricepin commune">${ps.length} bien${ps.length > 1 ? "s" : ""} · dès ${kEuro(min)}</span>`, iconSize: [0, 0] });
        const html = `<div style="max-height:300px;overflow:auto"><b>${esc(g.nom)}</b><div class="tiny muted" style="margin:2px 0 8px">Adresse non communiquée : biens rattachés à la commune</div>${ps
          .sort((a, b) => b.score - a.score)
          .map((p) => `<a href="#/bien/${p.id}" style="display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid var(--line);color:var(--ink)"><span><b>${euro(p.price)}</b> · ${m2(p.surface)}</span><span class="badge">${p.score}</span></a>`)
          .join("")}</div>`;
        L.marker([lat, lon], { icon }).bindPopup(html, { maxWidth: 280 }).addTo(layer);
        bounds.push([lat, lon]);
      }
      if (bounds.length) map.fitBounds(L.latLngBounds(bounds).pad(0.15), { maxZoom: 14 });
    });
  }, [items]);

  return (
    <div class="mapwrap">
      <div ref={el} style={{ height: "100%" }} />
      <div class="legend card">
        <div><i style={{ background: "#2f8a5d" }} />Secteur prioritaire</div>
        <div><i style={{ border: "2px dashed #c0843a" }} />Secteur secondaire</div>
        <div class="muted" style={{ marginTop: 4 }}>Pointillés = position approximative. Pastille verte foncée = commune seulement.</div>
      </div>
    </div>
  );
}

export function MapPage() {
  const all = properties.value;
  const [onlyCompat, setOnly] = useState(true);
  const [maxPrice, setMax] = useState(0);
  const items = useMemo(() => (all ?? []).filter((p) => p.status === "active" && (!onlyCompat || p.compatible) && (!maxPrice || (p.price ?? 0) <= maxPrice) && p.userStatus !== "refuse"), [all, onlyCompat, maxPrice]);
  return (
    <div>
      <div class="page-head">
        <div><h1>Carte</h1><p>{items.length} biens affichés · aucune adresse n'est inventée</p></div>
        <div class="row wrap">
          <div class="seg">
            <button class={onlyCompat ? "on" : ""} onClick={() => setOnly(true)}>Compatibles</button>
            <button class={!onlyCompat ? "on" : ""} onClick={() => setOnly(false)}>Tous</button>
          </div>
          <select style={{ width: "auto" }} value={String(maxPrice)} onChange={(e) => setMax(Number((e.target as HTMLSelectElement).value))}>
            <option value="0">Tous les prix</option>
            {[200000, 250000, 275000, 300000].map((v) => <option key={v} value={v}>≤ {kEuro(v)}</option>)}
          </select>
          <button class="btn sm" onClick={() => go("/maisons?cat=compatibles")}>Liste</button>
        </div>
      </div>
      <MapView items={items} />
    </div>
  );
}
