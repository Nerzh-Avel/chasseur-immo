import { useEffect, useState } from "preact/hooks";
import { ago, api, dateTime, euro, go, Icon, kEuro, refreshProperties, toast, type Prop } from "../lib";
import { Empty, ListRow, PropertyCard } from "../components";

interface Dash {
  counts: { watched: number; new_today: number; compatible: number; exceptional: number; very_good: number; favorites: number };
  priceDrops: { at: string; from: number; to: number; property: Prop }[];
  top: Prop[];
  recent: Prop[];
  agent: { state: string; lastTick: string | null; lastSuccess: string | null; nextRun: string | null; failing: string[]; running: boolean };
}

export function Home() {
  const [d, setD] = useState<Dash | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api<Dash>("/api/dashboard").then((x) => { setD(x); setErr(null); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);

  const run = async () => {
    try {
      const r = await api<{ message: string }>("/api/run", { method: "POST", body: {} });
      toast(r.message + " — résultats dans 1 à 3 minutes");
      setTimeout(() => { load(); refreshProperties(true); }, 60000);
      setTimeout(() => { load(); refreshProperties(true); }, 150000);
      load();
    } catch (e) { toast((e as Error).message); }
  };

  const hour = new Date().getHours();
  const hello = hour < 6 ? "Bonne nuit" : hour < 18 ? "Bonjour" : "Bonsoir";
  const a = d?.agent;
  const dotCls = !a ? "warn" : a.state === "actif" ? "" : a.state === "dégradé" ? "warn" : "bad";

  return (
    <div>
      <section class="hero">
        <div class="row between wrap" style={{ position: "relative", zIndex: 1 }}>
          <div>
            <h1>{hello} 👋</h1>
            <div class="sub">Votre chasseur immobilier surveille le sud de Clermont-Ferrand.</div>
          </div>
          <div class="row wrap">
            <span class="status-pill" onClick={() => go("/sante")} style={{ cursor: "pointer" }}>
              <span class={`dot ${dotCls}`} />
              {a ? (a.running ? "Recherche en cours…" : `Agent ${a.state}`) : "Chargement…"}
            </span>
            <button class="btn sm" style={{ background: "rgba(255,255,255,.95)", color: "#1f4a40", border: "none" }} onClick={run} disabled={a?.running}>
              <Icon.refresh /> Rechercher maintenant
            </button>
          </div>
        </div>
        <div class="small" style={{ marginTop: 12, opacity: 0.85, position: "relative", zIndex: 1 }}>
          Dernière recherche réussie : <b>{a?.lastSuccess ? `${dateTime(a.lastSuccess)} (${ago(a.lastSuccess)})` : "—"}</b>
          {a?.nextRun && <> · prochaine : <b>{dateTime(a.nextRun)}</b></>}
          {a && a.failing.length > 0 && <> · <span style={{ color: "#ffcf8a" }}>⚠ en échec : {a.failing.join(", ")}</span></>}
        </div>
        <div class="kpis">
          <div class="kpi" onClick={() => go("/maisons?cat=toutes")}><b>{d?.counts.watched ?? "—"}</b><span>maisons surveillées</span></div>
          <div class="kpi" onClick={() => go("/maisons?cat=nouvelles")}><b>{d?.counts.new_today ?? "—"}</b><span>nouvelles aujourd'hui</span></div>
          <div class="kpi" onClick={() => go("/maisons?cat=compatibles")}><b>{d?.counts.compatible ?? "—"}</b><span>biens compatibles</span></div>
          <div class="kpi" onClick={() => go("/maisons?cat=exceptionnelles")}><b>{d?.counts.exceptional ?? "—"}</b><span>opportunités exceptionnelles</span></div>
        </div>
      </section>

      {err && <div class="card pad section" style={{ color: "var(--bad)" }}>Impossible de charger le tableau de bord : {err}</div>}

      <section class="section">
        <div class="section-head">
          <h2>Les meilleures maisons du moment</h2>
          <a href="#/maisons?cat=compatibles" class="small" style={{ fontWeight: 600 }}>Tout voir →</a>
        </div>
        {!d ? <div class="hscroll">{[0, 1, 2].map((i) => <div key={i} class="skeleton" style={{ height: 330 }} />)}</div>
          : d.top.length ? <div class="hscroll">{d.top.map((p, i) => <PropertyCard key={p.id} p={p} delay={i} />)}</div>
          : <Empty title="Aucune maison compatible pour l'instant" text="L'agent continue de surveiller les nouvelles annonces." />}
      </section>

      <div class="dgrid" style={{ marginTop: 10 }}>
        <section class="section" style={{ marginTop: 18 }}>
          <div class="section-head"><h2>Dernières baisses de prix</h2><a href="#/maisons?cat=baisses" class="small" style={{ fontWeight: 600 }}>Toutes →</a></div>
          {d && d.priceDrops.length === 0 && <div class="card pad muted">Aucune baisse de prix détectée depuis le début de la surveillance. Elles apparaîtront ici dès la prochaine variation.</div>}
          <div class="list">
            {d?.priceDrops.map((x) => (
              <div key={x.property.id + x.at} class="card lrow" onClick={() => go(`/bien/${x.property.id}`)}>
                <div style={{ width: "100%", height: "100%" }}><img src={x.property.photo ?? ""} alt="" referrerpolicy="no-referrer" loading="lazy" /></div>
                <div>
                  <div class="row wrap"><b style={{ fontSize: 18 }}>{euro(x.to)}</b><span class="muted" style={{ textDecoration: "line-through" }}>{euro(x.from)}</span><span class="badge bad"><Icon.down />{kEuro(x.from - x.to)}</span></div>
                  <div class="small muted">{x.property.city} · {ago(x.at)}</div>
                </div>
                <div class="badge">{x.property.score}/100</div>
              </div>
            ))}
          </div>
        </section>
        <section class="section" style={{ marginTop: 18 }}>
          <div class="section-head"><h2>Nouveautés 24 h</h2><a href="#/maisons?cat=nouvelles" class="small" style={{ fontWeight: 600 }}>Voir →</a></div>
          {d && d.recent.length === 0 && <div class="card pad muted">Pas de nouvelle annonce dans les dernières 24 heures.</div>}
          <div class="list">{d?.recent.map((p) => <ListRow key={p.id} p={p} />)}</div>
        </section>
      </div>
    </div>
  );
}
