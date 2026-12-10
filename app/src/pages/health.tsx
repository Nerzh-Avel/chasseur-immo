import { useEffect, useState } from "preact/hooks";
import { ago, api, dateTime, Icon, SOURCE_NAME, toast } from "../lib";

export function Health() {
  const [h, setH] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api("/api/health").then((x) => { setH(x); setErr(null); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, []);
  const run = async (source?: string) => {
    try { const r = await api<{ message: string }>("/api/run", { method: "POST", body: source ? { source } : {} }); toast(r.message); setTimeout(load, 4000); }
    catch (e) { toast((e as Error).message); }
  };
  if (err) return <div class="card pad" style={{ color: "var(--bad)" }}>Santé indisponible : {err}</div>;
  if (!h) return <div class="skeleton" style={{ height: 400 }} />;
  const st = h.status;
  const color = st.state === "actif" ? "var(--good)" : st.state === "dégradé" ? "var(--warn)" : "var(--bad)";
  return (
    <div>
      <div class="page-head">
        <div><h1>Santé de l'agent</h1><p>Fonctionnement réel, sans maquillage : une recherche échouée est affichée comme telle.</p></div>
        <button class="btn primary" onClick={() => run()} disabled={st.running}><Icon.refresh /> {st.running ? "Recherche en cours…" : "Lancer une recherche"}</button>
      </div>

      <div class="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
        <div class="card pad"><div class="small muted">État</div><div style={{ fontSize: 24, fontWeight: 800, color, textTransform: "capitalize" }}>{st.state}</div><div class="tiny muted">{st.failing.length ? `En échec : ${st.failing.join(", ")}` : "Toutes les sources répondent"}</div></div>
        <div class="card pad"><div class="small muted">Dernière recherche réussie</div><div style={{ fontSize: 20, fontWeight: 800 }}>{ago(st.lastSuccess)}</div><div class="tiny muted">{dateTime(st.lastSuccess)}</div></div>
        <div class="card pad"><div class="small muted">Prochaine recherche programmée</div><div style={{ fontSize: 20, fontWeight: 800 }}>{st.nextRun ? ago(st.nextRun) : "—"}</div><div class="tiny muted">{dateTime(st.nextRun)} · vérification toutes les {h.cronMinutes} min</div></div>
        <div class="card pad"><div class="small muted">Dernier passage du moteur</div><div style={{ fontSize: 20, fontWeight: 800 }}>{ago(st.lastTick)}</div><div class="tiny muted">{st.state === "arrêté" ? "⚠ le moteur ne tourne plus" : st.engine === "github" ? "Moteur GitHub Actions" : "Moteur Cloudflare"}</div></div>
      </div>

      {st.engine === "github" && (
        <div class="card pad" style={{ marginTop: 14 }}>
          <div class="row between wrap">
            <div>
              <b>Moteur de recherche (GitHub Actions, gratuit)</b>
              <div class="small muted">Réveillé toutes les {h.cronMinutes} min par Cloudflare. Un passage dure 1 à 3 minutes.</div>
            </div>
            {h.engineInfo?.run && <a class="btn sm" href={h.engineInfo.run} target="_blank" rel="noopener noreferrer"><Icon.ext />Dernier passage sur GitHub</a>}
          </div>
          <div class="small" style={{ marginTop: 10 }}>
            Dernier réveil : {st.dispatch ? <>{ago(st.dispatch.at)} · <span style={{ color: st.dispatch.ok ? "var(--good)" : "var(--bad)", fontWeight: 700 }}>{st.dispatch.ok ? "accepté par GitHub" : "ÉCHEC"}</span>{st.dispatch.error && <div style={{ color: "var(--bad)" }}>{st.dispatch.error}</div>}</> : <span class="muted">jamais</span>}
          </div>
          {h.engineInfo?.error && <div class="small" style={{ color: "var(--bad)", marginTop: 6 }}>Dernier passage en erreur : {h.engineInfo.error}</div>}
        </div>
      )}

      <section class="section">
        <h2 style={{ marginBottom: 12 }}>Plateformes surveillées</h2>
        <div class="card scrollx">
          <table class="simple">
            <thead><tr><th>Plateforme</th><th>État</th><th>Annonces suivies</th><th>Dernier passage</th><th>Dernier succès</th><th>Erreurs 24 h</th><th /></tr></thead>
            <tbody>
              {h.sources.map((s: any) => (
                <tr key={s.id}>
                  <td><b>{s.label}</b><div class="tiny muted">{s.enabled ? (s.id === "email" ? "à réception des alertes" : `toutes les ${s.intervalMinutes} min`) : "désactivée"}</div></td>
                  <td><span class={`badge ${s.state === "opérationnelle" || s.state === "active" ? "good" : s.state === "en erreur" || s.state === "interrompue" ? "bad" : "warn"}`}>{s.state}</span>
                    {s.lastRun?.error && <div class="tiny" style={{ color: "var(--bad)", marginTop: 4, maxWidth: 280 }}>{s.lastRun.error}</div>}
                    {s.lastRun?.warnings?.length > 0 && <details class="more tiny" style={{ marginTop: 4 }}><summary>{s.lastRun.warnings.length} avertissement(s)</summary><ul style={{ paddingLeft: 16, margin: "4px 0" }}>{s.lastRun.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul></details>}
                  </td>
                  <td><b>{s.activeAds}</b><div class="tiny muted">{s.lastRun ? `${s.lastRun.ads_found} pertinentes au dernier passage` : ""}</div></td>
                  <td>{s.lastRun ? <>{ago(s.lastRun.started_at)}<div class="tiny muted">{s.lastRun.finished_at ? `${(s.lastRun.duration_ms / 1000).toFixed(1)} s · ${s.lastRun.http_calls} requêtes` : "en cours"}</div></> : "—"}</td>
                  <td>{s.lastSuccess ? ago(s.lastSuccess.finished_at) : <span class="muted">jamais</span>}</td>
                  <td>{s.errors24h} / {s.runs24h}</td>
                  <td>{s.id !== "email" && s.enabled && <button class="btn sm" onClick={() => run(s.id)}>Relancer</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section class="section">
        <h2 style={{ marginBottom: 12 }}>Plateformes non collectables directement</h2>
        <div class="card pad">
          {h.blockedPlatforms.map((b: any) => <div key={b.name} class="crit"><span class="ic inconnu">!</span><div><b>{b.name}</b><div class="small muted">{b.reason}</div></div></div>)}
        </div>
      </section>

      <div class="dgrid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
        <section class="card pad">
          <h3>Coûts de fonctionnement</h3>
          <table class="simple" style={{ marginTop: 8 }}>
            <tbody>
              <tr><td>Hébergement</td><td><b>{h.costs.hosting}</b> — 0 €</td></tr>
              <tr><td>Analyse IA (30 jours)</td><td>{h.costs.ai30d.configured ? <><b>{h.costs.ai30d.usd.toFixed(2)} $</b> · {h.costs.ai30d.analyses} analyses ({h.costs.ai30d.model}){h.costs.ai30d.errors ? ` · ${h.costs.ai30d.errors} échec(s)` : ""}</> : <span class="muted">non activée (clé API absente) — 0 €</span>}</td></tr>
              <tr><td>Notifications push</td><td>0 € · {h.notifications.pushDevices} appareil(s) abonné(s)</td></tr>
              <tr><td>E-mails</td><td>{h.notifications.emailConfigured ? "Resend (offre gratuite)" : <span class="muted">non configuré</span>}</td></tr>
            </tbody>
          </table>
          {h.costs.ai30d.lastError && <div class="tiny" style={{ color: "var(--bad)", marginTop: 8 }}>Dernière erreur IA ({dateTime(h.costs.ai30d.lastError.at)}) : {h.costs.ai30d.lastError.error}</div>}
          {h.notifications.lastError && <div class="tiny" style={{ color: "var(--bad)", marginTop: 8 }}>Dernière erreur de notification ({h.notifications.lastError.channel}, {dateTime(h.notifications.lastError.at)}) : {h.notifications.lastError.error}</div>}
        </section>
        <section class="card pad">
          <h3>Base de données</h3>
          <table class="simple" style={{ marginTop: 8 }}><tbody>
            <tr><td>Biens</td><td><b>{h.database.properties}</b></td></tr>
            <tr><td>Annonces (toutes plateformes)</td><td><b>{h.database.ads}</b></td></tr>
            <tr><td>Recherches enregistrées</td><td><b>{h.database.runs}</b></td></tr>
            <tr><td>Notifications envoyées (30 j)</td><td>{h.notifications.byChannel.map((c: any) => `${c.channel} : ${c.n}${c.errors ? ` (${c.errors} échec)` : ""}`).join(" · ") || "aucune"}</td></tr>
          </tbody></table>
        </section>
      </div>

      <section class="section">
        <h2 style={{ marginBottom: 12 }}>Historique des recherches</h2>
        <div class="card scrollx">
          <table class="simple">
            <thead><tr><th>Date</th><th>Plateforme</th><th>Résultat</th><th>Pertinentes</th><th>Nouvelles</th><th>MAJ</th><th>Retirées</th><th>Durée</th><th>Déclencheur</th></tr></thead>
            <tbody>
              {h.history.map((r: any) => (
                <tr key={r.id}>
                  <td>{dateTime(r.started_at)}</td>
                  <td>{SOURCE_NAME[r.source] ?? r.source}</td>
                  <td>{!r.finished_at ? <span class="badge warn">en cours / interrompue</span> : r.ok ? <span class="badge good">réussie</span> : <span class="badge bad" title={r.error}>échec</span>}{r.error && <div class="tiny" style={{ color: "var(--bad)" }}>{r.error}</div>}</td>
                  <td>{r.ads_found}</td><td>{r.new_ads}</td><td>{r.updated_ads}</td><td>{r.removed_ads}</td>
                  <td>{r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)} s` : "—"}</td>
                  <td class="muted">{r.trigger}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
