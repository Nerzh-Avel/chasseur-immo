import { useEffect, useRef, useState } from "preact/hooks";
import { ago, api, CAT_LABEL, compareIds, dateTime, euro, go, Icon, m2, patchLocal, SOURCE_NAME, STATUS_LABEL, toast, toggleCompare, updateProperty, type Prop, type UserStatus } from "../lib";
import { Cert, garageLabel, Photo, ScoreRing } from "../components";

interface Fact { value: any; certainty: string; source?: string }
interface Detail extends Prop {
  notes: string;
  data: { photos: string[]; descriptions: { source: string; text: string }[]; sources: { key: string; source: string; url: string; price?: number; status: string; firstSeen: string; lastSeen: string; sellerName?: string }[]; rooms?: number; floors?: number; dpeValue?: number; ges?: string; priceIncludesFees?: boolean; minPrice?: number; maxPrice?: number; sellerNames: string[]; postalCode?: string };
  analysis: {
    facts: Record<string, Fact>; works: string[]; strengths: string[]; weaknesses: string[]; toVerify: string[]; potential: string[];
    criteria: { key: string; label: string; status: string; detail: string }[]; compatible: boolean; compatibleWithUnknowns: boolean;
    score: number; scoreLines: { key: string; label: string; points: number; max: number; explanation: string }[]; category: string; summary: string;
    ai: null | { model: string; at: string; summary: string; valueForMoney: string; photoFindings: string[]; works: string[]; costUsd: number; condition: { level: string; detail: string }; habitableDuringWorks: string };
  };
  prices: { source: string; price: number; at: string }[];
  events: { type: string; at: string; payload: string }[];
  comments: { id: number; at: string; text: string }[];
}

const EVENT_LABEL: Record<string, string> = { new: "Première détection", new_source: "Aussi publiée sur", price_drop: "Baisse de prix", price_up: "Hausse de prix", removed: "Annonce retirée", relisted: "Remise en ligne", became_compatible: "Devenue compatible" };

export function DetailPage({ id }: { id: string }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [comment, setComment] = useState("");
  const [idx, setIdx] = useState(0);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = () => api<Detail>(`/api/properties/${id}`).then((x) => { setD(x); setNotes(x.notes ?? ""); }).catch((e) => setErr(e.message));
  useEffect(() => { setD(null); load(); }, [id]);

  if (err) return <div class="card pad">Impossible d'afficher ce bien : {err} <button class="btn sm" onClick={() => history.back()}>Retour</button></div>;
  if (!d) return <div class="detail"><div class="skeleton" style={{ aspectRatio: "16/10" }} /><div class="skeleton" style={{ height: 200, marginTop: 20 }} /></div>;

  const a = d.analysis;
  const f = a.facts;
  const photos = d.data.photos.length ? d.data.photos : [null];
  const activeSources = d.data.sources.filter((s) => s.status === "active");
  const original = activeSources[0] ?? d.data.sources[0];
  const scrollTo = (i: number) => { const t = track.current; if (t) t.scrollTo({ left: t.clientWidth * i, behavior: "smooth" }); };

  const setStatus = async (s: UserStatus) => {
    const next = d.userStatus === s ? "nouveau" : s;
    await updateProperty(d.id, { user_status: next });
    setD({ ...d, userStatus: next });
    toast(next === "nouveau" ? "Statut retiré" : `Classée : ${STATUS_LABEL[next]}`);
  };
  const toggleFav = async () => { await updateProperty(d.id, { favorite: !d.favorite }); setD({ ...d, favorite: !d.favorite }); };
  const onNotes = (v: string) => {
    setNotes(v);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { updateProperty(d.id, { notes: v }).then(() => patchLocal(d.id, { hasNotes: !!v })); }, 700);
  };
  const addComment = async () => {
    if (!comment.trim()) return;
    await api(`/api/properties/${d.id}/comments`, { method: "POST", body: { text: comment } });
    setComment("");
    load();
  };
  const delComment = async (cid: number) => { await api(`/api/comments/${cid}`, { method: "DELETE" }); load(); };
  const ppm = d.price && d.surface ? Math.round(d.price / d.surface) : null;
  const statusBtns: [UserStatus, string, preact.ComponentChild][] = [["a_contacter", "À contacter", <Icon.phone />], ["a_visiter", "À visiter", <Icon.calendar />], ["visite", "Visitée", <Icon.check />], ["refuse", "Refuser", <Icon.ban />], ["archive", "Archiver", <Icon.archive />]];

  return (
    <div class="detail">
      <div class="gallery">
        <div class="track" ref={track} onScroll={(e) => { const t = e.currentTarget; setIdx(Math.round(t.scrollLeft / t.clientWidth)); }}>
          {photos.map((src, i) => src ? <img key={i} src={src} alt={`Photo ${i + 1}`} loading={i < 2 ? "eager" : "lazy"} referrerpolicy="no-referrer" onClick={() => setLightbox(i)} /> : <div key={i} style={{ flex: "none", width: "100%" }}><Photo src={null} /></div>)}
        </div>
        <button class="icon-btn back" onClick={() => (history.length > 1 ? history.back() : go("/maisons"))} aria-label="Retour"><Icon.back /></button>
        {photos.length > 1 && <>
          <button class="icon-btn nav l" onClick={() => scrollTo(Math.max(0, idx - 1))} aria-label="Photo précédente"><Icon.back /></button>
          <button class="icon-btn nav r" onClick={() => scrollTo(Math.min(photos.length - 1, idx + 1))} aria-label="Photo suivante"><Icon.next /></button>
          <span class="count">{idx + 1} / {photos.length}</span>
        </>}
      </div>
      {photos.length > 1 && <div class="thumbs">{d.data.photos.map((src, i) => <img key={i} src={src} class={i === idx ? "on" : ""} loading="lazy" referrerpolicy="no-referrer" onClick={() => scrollTo(i)} alt="" />)}</div>}

      <div class="dgrid">
        <div class="stack">
          <div class="card pad">
            <div class="row between" style={{ alignItems: "flex-start" }}>
              <div>
                <div class="row wrap" style={{ gap: 8, marginBottom: 6 }}>
                  <span class={`cat-pill cat-${a.compatible ? a.category : "faible"}`}>{a.compatible ? CAT_LABEL[a.category as keyof typeof CAT_LABEL] : "Non compatible"}</span>
                  {d.status === "removed" && <span class="badge bad">Retirée de la vente {ago(d.removedAt)}</span>}
                  {d.relistedAt && <span class="badge warn">Remise en ligne {ago(d.relistedAt)}</span>}
                  {d.userStatus !== "nouveau" && <span class="badge brand">{STATUS_LABEL[d.userStatus]}</span>}
                </div>
                <h1>{euro(d.price)}</h1>
                <div class="muted" style={{ marginTop: 4 }}>
                  {d.data.minPrice && d.data.maxPrice && d.data.minPrice !== d.data.maxPrice ? `De ${euro(d.data.minPrice)} à ${euro(d.data.maxPrice)} selon l'annonceur · ` : ""}
                  {d.data.priceIncludesFees ? "frais d'agence inclus" : "frais d'agence : à vérifier"} {ppm && `· ${ppm.toLocaleString("fr-FR")} €/m²`}
                </div>
                <div style={{ marginTop: 6, fontWeight: 600 }}><Icon.pin size={16} /> {d.city} {d.data.postalCode ? `(${d.data.postalCode})` : ""}</div>
              </div>
              <ScoreRing score={a.score} category={a.compatible ? a.category : "faible"} size={78} />
            </div>
            <p style={{ lineHeight: 1.55, marginBottom: 0 }}>{a.ai?.summary ?? a.summary}</p>
          </div>

          <div class="card pad">
            <h3 style={{ marginBottom: 12 }}>Caractéristiques</h3>
            <div class="keyfacts">
              <KF k="Surface" v={m2(f.surface.value)} c={f.surface.certainty} />
              <KF k="Chambres" v={f.bedrooms.value ?? "?"} c={f.bedrooms.certainty} src={f.bedrooms.source} />
              <KF k="Pièces" v={d.data.rooms ?? "?"} c={d.data.rooms ? "confirmé" : "inconnu"} />
              <KF k="Terrain" v={m2(f.land.value)} c={f.land.certainty} src={f.land.source} />
              <KF k="Jardin" v={f.garden.value != null ? `≈ ${m2(f.garden.value)}` : "?"} c={f.garden.certainty} src={f.garden.source} />
              <KF k="Garage" v={garageLabel(f.garage.value)} c={f.garage.certainty} src={f.garage.source} />
              <KF k="DPE" v={f.dpe.value ?? "?"} c={f.dpe.certainty} src={f.dpe.source} />
              <KF k="État" v={f.condition.value ?? "?"} c={f.condition.certainty} src={f.condition.source} />
              <KF k="Habitable pendant travaux" v={f.habitableDuringWorks.value == null ? "?" : f.habitableDuringWorks.value ? "Oui" : "Non"} c={f.habitableDuringWorks.certainty} src={f.habitableDuringWorks.source} />
            </div>
            <p class="tiny muted" style={{ marginBottom: 0 }}>Survolez ou touchez une valeur pour voir sa provenance. <b>Confirmé</b> = écrit dans l'annonce · <b>Estimé</b> = calculé ou déduit · <b>Inconnu</b> = non communiqué.</p>
          </div>

          <div class="card pad">
            <div class="row between"><h3>Détail de la note</h3><b style={{ fontSize: 22 }}>{a.score}<span class="muted" style={{ fontSize: 14 }}>/100</span></b></div>
            <div class="stack" style={{ marginTop: 14 }}>
              {a.scoreLines.map((l) => (
                <div key={l.key}>
                  <div class="row between small"><b>{l.label}</b><span>{l.points.toFixed(1).replace(".", ",")} / {l.max}</span></div>
                  <div class={`bar cat-${a.category}`} style={{ margin: "6px 0 4px" }}><i style={{ width: `${(l.points / Math.max(l.max, 0.1)) * 100}%` }} /></div>
                  <div class="tiny muted">{l.explanation}</div>
                </div>
              ))}
            </div>
          </div>

          <div class="card pad">
            <h3>Critères obligatoires</h3>
            <div style={{ marginTop: 8 }}>
              {a.criteria.map((c) => (
                <div key={c.key} class="crit">
                  <span class={`ic ${c.status}`}>{c.status === "ok" ? "✓" : c.status === "ko" ? "✕" : "?"}</span>
                  <div><b>{c.label}</b><div class="small muted">{c.detail}</div></div>
                </div>
              ))}
            </div>
          </div>

          {a.ai && (
            <div class="card pad ai-box">
              <div class="row between"><h3><Icon.sparkle size={18} /> Analyse de l'intelligence artificielle</h3><span class="tiny muted">{a.ai.model.replace("claude-", "Claude ").replace(/-/g, " ")} · {ago(a.ai.at)}</span></div>
              <p style={{ lineHeight: 1.55 }}>{a.ai.summary}</p>
              <div class="small"><b>Rapport qualité-prix :</b> {a.ai.valueForMoney}</div>
              <div class="small" style={{ marginTop: 6 }}><b>État :</b> {a.ai.condition.detail} · <b>Habitable pendant les travaux :</b> {a.ai.habitableDuringWorks}</div>
              {a.ai.photoFindings.length > 0 && <><h3 style={{ marginTop: 14, fontSize: 15 }}>Ce que montrent les photos</h3><ul class="clean pot">{a.ai.photoFindings.map((x) => <li key={x}>{x}</li>)}</ul></>}
            </div>
          )}

          <div class="card pad">
            <div class="dgrid" style={{ marginTop: 0, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
              <div><h3 style={{ color: "var(--good)" }}>Points forts</h3>{a.strengths.length ? <ul class="clean pros">{a.strengths.map((x) => <li key={x}>{x}</li>)}</ul> : <p class="muted small">Aucun identifié.</p>}</div>
              <div><h3 style={{ color: "var(--bad)" }}>Points faibles / vigilance</h3>{a.weaknesses.length ? <ul class="clean cons">{a.weaknesses.map((x) => <li key={x}>{x}</li>)}</ul> : <p class="muted small">Aucun identifié dans l'annonce.</p>}</div>
              <div><h3 style={{ color: "var(--accent)" }}>Travaux potentiels</h3>{a.works.length ? <ul class="clean works">{a.works.map((x) => <li key={x}>{x}</li>)}</ul> : <p class="muted small">Aucun travaux mentionné.</p>}
                {a.potential.length > 0 && <><h3 style={{ color: "var(--accent)", marginTop: 12 }}>Potentiel</h3><ul class="clean pot">{a.potential.map((x) => <li key={x}>{x}</li>)}</ul></>}
              </div>
              <div><h3 style={{ color: "var(--warn)" }}>À vérifier</h3>{a.toVerify.length ? <ul class="clean verify">{a.toVerify.map((x) => <li key={x}>{x}</li>)}</ul> : <p class="muted small">Rien de particulier.</p>}</div>
            </div>
          </div>

          <div class="card pad">
            <h3>Description originale</h3>
            {d.data.descriptions.length === 0 && <p class="muted">Pas de description fournie.</p>}
            {d.data.descriptions.map((x, i) => (
              <div key={i} style={{ marginTop: 12 }}>
                <div class="tiny muted" style={{ marginBottom: 6, fontWeight: 700 }}>SOURCE : {SOURCE_NAME[x.source] ?? x.source}</div>
                <div class="desc">{x.text}</div>
              </div>
            ))}
          </div>
        </div>

        <aside class="stack sticky">
          <div class="card pad stack">
            <a class="btn primary" href={original?.url} target="_blank" rel="noopener noreferrer" style={{ width: "100%" }}><Icon.ext /> Voir l'annonce originale</a>
            <div class="row">
              <button class="btn grow" onClick={toggleFav} style={d.favorite ? { color: "#e0465a" } : {}}>{d.favorite ? <Icon.heartFill /> : <Icon.heart />}{d.favorite ? "Favori" : "Ajouter aux favoris"}</button>
              <button class={`btn ${compareIds.value.includes(d.id) ? "primary" : ""}`} onClick={() => toggleCompare(d.id)} title="Comparer"><Icon.scale /></button>
            </div>
            <div class="status-bar">
              {statusBtns.map(([s, label, icon]) => (
                <button key={s} class={`btn ${d.userStatus === s ? "on" : ""} ${s === "refuse" ? "bad" : ""}`} onClick={() => setStatus(s)}>{icon}{label}</button>
              ))}
            </div>
          </div>

          <div class="card pad">
            <h3>Mes notes</h3>
            <textarea placeholder="Impressions, questions pour l'agence, date de visite…" value={notes} onInput={(e) => onNotes((e.target as HTMLTextAreaElement).value)} style={{ marginTop: 10 }} />
            <div class="tiny muted" style={{ marginTop: 4 }}>Enregistrement automatique.</div>
            <h3 style={{ marginTop: 16, fontSize: 15 }}>Commentaires</h3>
            <div class="row" style={{ marginTop: 8 }}>
              <input type="text" placeholder="Ajouter un commentaire…" value={comment} onInput={(e) => setComment((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === "Enter" && addComment()} />
              <button class="btn" onClick={addComment} aria-label="Ajouter"><Icon.plus /></button>
            </div>
            {d.comments.map((c) => (
              <div key={c.id} class="row between" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", alignItems: "flex-start" }}>
                <div><div class="small">{c.text}</div><div class="tiny muted">{dateTime(c.at)}</div></div>
                <button class="btn ghost sm" onClick={() => delComment(c.id)} aria-label="Supprimer"><Icon.trash /></button>
              </div>
            ))}
          </div>

          <div class="card pad">
            <h3>Historique du prix</h3>
            <PriceChart prices={d.prices} />
            <div class="timeline" style={{ marginTop: 10 }}>
              {d.events.map((e, i) => {
                const p = JSON.parse(e.payload ?? "{}");
                return <div key={i}><b>{EVENT_LABEL[e.type] ?? e.type}</b>{e.type === "new_source" ? ` ${SOURCE_NAME[p.source] ?? p.source}` : ""}{p.from && p.to ? ` : ${euro(p.from)} → ${euro(p.to)}` : ""}<div class="tiny muted">{dateTime(e.at)}</div></div>;
              })}
            </div>
          </div>

          <div class="card pad">
            <h3>Publiée sur {activeSources.length} plateforme{activeSources.length > 1 ? "s" : ""}</h3>
            {d.data.sources.map((s) => (
              <a key={s.key} href={s.url} target="_blank" rel="noopener noreferrer" class="row between" style={{ padding: "10px 0", borderBottom: "1px solid var(--line)", color: "var(--ink)" }}>
                <div><b>{SOURCE_NAME[s.source] ?? s.source}</b><div class="tiny muted">{s.sellerName ?? ""} · vue {ago(s.firstSeen)}{s.status === "removed" ? " · retirée" : ""}</div></div>
                <div class="row"><span class="small">{euro(s.price)}</span><Icon.ext size={16} /></div>
              </a>
            ))}
            {d.data.sellerNames.length > 0 && <div class="tiny muted" style={{ marginTop: 8 }}>Annonceur(s) : {d.data.sellerNames.join(", ")}</div>}
          </div>

          <div class="card pad">
            <h3>Localisation</h3>
            <div class="small muted" style={{ margin: "6px 0 10px" }}>
              {d.geoPrecision === "exact" ? "Position exacte communiquée par l'annonceur." : d.geoPrecision === "approx" ? `Position approximative (zone d'environ ${Math.round((d.geoRadius ?? 800) / 100) * 100} m) — l'adresse exacte n'est pas communiquée.` : "Seule la commune est connue : l'adresse n'est pas communiquée."}
            </div>
            <MiniMap p={d} />
          </div>
        </aside>
      </div>

      {lightbox != null && d.data.photos[lightbox] && (
        <div class="lightbox" onClick={() => setLightbox(null)}>
          <img src={d.data.photos[lightbox]} referrerpolicy="no-referrer" alt="" onClick={(e) => e.stopPropagation()} />
          <button class="icon-btn" style={{ top: 16, right: 16 }} onClick={() => setLightbox(null)} aria-label="Fermer"><Icon.x /></button>
          {lightbox > 0 && <button class="icon-btn" style={{ left: 16, top: "50%" }} onClick={(e) => { e.stopPropagation(); setLightbox(lightbox - 1); }}><Icon.back /></button>}
          {lightbox < d.data.photos.length - 1 && <button class="icon-btn" style={{ right: 16, top: "50%" }} onClick={(e) => { e.stopPropagation(); setLightbox(lightbox + 1); }}><Icon.next /></button>}
        </div>
      )}
    </div>
  );
}

function KF({ k, v, c, src }: { k: string; v: preact.ComponentChild; c: string; src?: string }) {
  return (
    <div class="kf" title={src ?? ""}>
      <div class="k">{k}</div>
      <div class="v">{v} <Cert c={c} /></div>
      {src && <div class="tiny muted" style={{ marginTop: 4, lineHeight: 1.35 }}>{src.length > 90 ? src.slice(0, 90) + "…" : src}</div>}
    </div>
  );
}

function PriceChart({ prices }: { prices: { price: number; at: string }[] }) {
  if (!prices.length) return <p class="muted small">Aucun prix enregistré.</p>;
  const pts = prices.map((p) => ({ t: Date.parse(p.at), v: p.price }));
  pts.push({ t: Date.now(), v: pts[pts.length - 1].v });
  const minV = Math.min(...pts.map((p) => p.v)), maxV = Math.max(...pts.map((p) => p.v));
  const minT = pts[0].t, maxT = Math.max(pts[pts.length - 1].t, minT + 1);
  const W = 320, H = 110, pad = 8;
  const x = (t: number) => pad + ((t - minT) / (maxT - minT)) * (W - 2 * pad);
  const y = (v: number) => (maxV === minV ? H / 2 : pad + (1 - (v - minV) / (maxV - minV)) * (H - 2 * pad));
  let dpath = `M${x(pts[0].t)},${y(pts[0].v)}`;
  for (let i = 1; i < pts.length; i++) dpath += ` H${x(pts[i].t)} V${y(pts[i].v)}`;
  const changed = minV !== maxV;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 110, marginTop: 8 }}>
        <path d={dpath} fill="none" stroke="var(--brand)" stroke-width="2.5" />
        {pts.slice(0, -1).map((p, i) => <circle key={i} cx={x(p.t)} cy={y(p.v)} r="4" fill="var(--bg-elev)" stroke="var(--brand)" stroke-width="2" />)}
      </svg>
      <div class="tiny muted">{changed ? `De ${euro(maxV)} à ${euro(minV)}` : `Prix stable depuis ${dateTime(prices[0].at)}`}</div>
    </div>
  );
}

function MiniMap({ p }: { p: Detail }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let map: any;
    Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css"), fetch("/communes-geo.json").then((r) => r.json())]).then(([{ default: L }, , geo]) => {
      if (!el.current) return;
      const g = p.insee ? geo[p.insee] : null;
      const center: [number, number] = p.lat && p.lon && p.geoPrecision !== "commune" ? [p.lat, p.lon] : g?.centre ? ((c: any) => [c[1], c[0]] as [number, number])(Array.isArray(g.centre) ? g.centre : g.centre.coordinates) : [45.74, 3.1];
      const dark = document.documentElement.dataset.theme === "dark";
      map = L.map(el.current, { zoomControl: false, attributionControl: true, scrollWheelZoom: false }).setView(center, 13);
      L.tileLayer(`https://{s}.basemaps.cartocdn.com/${dark ? "dark_all" : "rastertiles/voyager"}/{z}/{x}/{y}{r}.png`, { subdomains: "abcd", attribution: "© OpenStreetMap © CARTO" }).addTo(map);
      if (g?.contour) L.geoJSON(g.contour, { style: { color: "#2f8a5d", weight: 2, fillOpacity: p.geoPrecision === "commune" ? 0.12 : 0.03 } }).addTo(map);
      if (p.geoPrecision === "exact") L.circleMarker(center, { radius: 8, color: "#1f4a40", fillOpacity: 1 }).addTo(map);
      else if (p.geoPrecision === "approx") L.circle(center, { radius: p.geoRadius ?? 800, color: "#c0843a", dashArray: "5 5", fillOpacity: 0.15 }).addTo(map);
      if (g?.contour && p.geoPrecision === "commune") map.fitBounds(L.geoJSON(g.contour).getBounds());
    });
    return () => map?.remove();
  }, [p.id]);
  return <div class="minimap" ref={el} />;
}
