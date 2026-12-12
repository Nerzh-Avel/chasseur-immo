import { useEffect, useState } from "preact/hooks";
import { api, applyTheme, authed, Icon, refreshProperties, theme, toast } from "../lib";
import { Switch } from "../components";

type S = any;

function urlB64ToUint8Array(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export function Settings() {
  const [s, setS] = useState<S | null>(null);
  const [meta, setMeta] = useState<any>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pushState, setPushState] = useState<"unsupported" | "off" | "on" | "denied" | "loading">("loading");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<any[]>([]);

  useEffect(() => {
    api("/api/settings").then((r) => { setS(r.settings); setMeta(r); });
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setPushState("unsupported");
      if (Notification.permission === "denied") return setPushState("denied");
      setPushState((await currentSubscription()) ? "on" : "off");
    })();
  }, []);

  if (!s) return <div class="skeleton" style={{ height: 500 }} />;
  const set = (path: string, v: unknown) => {
    const next = structuredClone(s);
    const keys = path.split(".");
    let o = next;
    for (const k of keys.slice(0, -1)) o = o[k];
    o[keys[keys.length - 1]] = v;
    setS(next);
    setDirty(true);
  };
  const save = async () => {
    setSaving(true);
    try {
      const r = await api("/api/settings", { method: "PUT", body: s });
      setS(r.settings); setDirty(false);
      toast(r.message ?? "Réglages enregistrés");
      setTimeout(() => refreshProperties(true), 150000);
      refreshProperties(true);
    } catch (e) { toast((e as Error).message); }
    setSaving(false);
  };

  const enablePush = async () => {
    try {
      setPushState("loading");
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setPushState(perm === "denied" ? "denied" : "off"); return; }
      const { publicKey } = await api("/api/push/key");
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(publicKey) });
      await api("/api/push/subscribe", { method: "POST", body: sub.toJSON() });
      setPushState("on");
      toast("Notifications activées sur cet appareil");
    } catch (e) { setPushState("off"); toast(`Activation impossible : ${(e as Error).message}`); }
  };
  const disablePush = async () => {
    const sub = await currentSubscription();
    if (sub) { await api("/api/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
    setPushState("off");
  };
  const testPush = async () => {
    const r = await api("/api/push/test", { method: "POST" });
    toast(r.sent ? `Notification de test envoyée à ${r.sent} appareil(s)` : r.total ? `Échec : ${r.errors.join(", ")}` : "Aucun appareil abonné");
  };
  const search = async (v: string) => {
    setQ(v);
    if (v.length < 2) return setFound([]);
    const r = await api(`/api/communes/lookup?q=${encodeURIComponent(v)}`);
    setFound(r.results);
  };
  const addCommune = (c: any) => {
    if (s.communes.some((x: any) => x.insee === c.insee)) return toast("Commune déjà présente");
    set("communes", [...s.communes, { insee: c.insee, name: c.name, postalCodes: c.postalCodes, zone: "secondaire", enabled: true, locationScore: 15, center: c.center, bieniciZoneIds: c.bieniciZoneIds }]);
    setQ(""); setFound([]);
    toast(`${c.name} ajoutée${c.bieniciZoneIds ? "" : " (non reconnue par Bien'ici)"}`);
  };
  const wSum = Object.values(s.weights as Record<string, number>).reduce((a, b) => a + b, 0);
  const priceInfo = meta?.models?.[s.ai.model];
  const estCost = priceInfo ? ((9000 * priceInfo.input + 2500 * priceInfo.output) / 1e6) : 0;

  const Num = ({ label, path, step = 1, suffix }: { label: string; path: string; step?: number; suffix?: string }) => {
    const v = path.split(".").reduce((o: any, k) => o[k], s);
    return <label class="field"><span>{label}{suffix ? ` (${suffix})` : ""}</span><input type="number" step={step} value={v} onChange={(e) => set(path, Number((e.target as HTMLInputElement).value))} /></label>;
  };
  const Toggle = ({ label, hint, path }: { label: string; hint?: string; path: string }) => {
    const v = path.split(".").reduce((o: any, k) => o[k], s);
    return <div class="setting-row"><div><div class="label">{label}</div>{hint && <div class="hint">{hint}</div>}</div><Switch checked={!!v} onChange={(x) => set(path, x)} label={label} /></div>;
  };

  return (
    <div style={{ maxWidth: 860 }}>
      <div class="page-head">
        <div><h1>Réglages</h1><p>Les modifications sont prises en compte immédiatement par l'agent.</p></div>
        <button class="btn primary" onClick={save} disabled={!dirty || saving}>{saving ? "Enregistrement…" : dirty ? "Enregistrer" : "Enregistré ✓"}</button>
      </div>

      <div class="quicklinks">
        <a class="card" href="#/sante"><Icon.pulse />Santé de l'agent</a>
        <a class="card" href="#/comparer"><Icon.scale />Comparateur</a>
      </div>

      <section class="card pad section">
        <h2>Critères de recherche</h2>
        <div class="filters" style={{ marginTop: 14 }}>
          <Num label="Budget maximum" path="budgetMax" step={5000} suffix="€, frais inclus" />
          <Num label="Surface habitable min." path="minSurface" suffix="m²" />
          <Num label="Surface habitable max." path="maxSurface" step={5} suffix="m², 0 = sans limite" />
          <Num label="Jardin minimum" path="minGarden" step={50} suffix="m²" />
          <Num label="Terrain maximum" path="maxLand" step={50} suffix="m², 0 = sans limite" />
          <label class="field"><span>DPE minimum exigé</span>
            <select value={s.maxDpe ?? ""} onChange={(e) => set("maxDpe", (e.target as HTMLSelectElement).value)}>
              <option value="">Tous les DPE acceptés</option>
              {["A", "B", "C", "D", "E", "F"].map((l) => <option key={l} value={l}>{l === "A" ? "A uniquement" : `A à ${l} (exclut ${"ABCDEFG".slice("ABCDEFG".indexOf(l) + 1).split("").join(", ")})`}</option>)}
            </select>
          </label>
          <Num label="Chambres minimum" path="minBedrooms" />
          <Num label="Prix de référence" path="referencePricePerM2" step={50} suffix="€/m²" />
        </div>
        <h3 style={{ marginTop: 10 }}>Critères obligatoires</h3>
        <Toggle label="Garage obligatoire" path="requireGarage" />
        <Toggle label="Jardin minimum obligatoire" path="requireGarden" />
        <Toggle label="Exclure les maisons mitoyennes" hint="Même mitoyennes d'un seul côté ou par le garage." path="excludeSemiDetached" />
        <Toggle label="Exclure les viagers" path="excludeViager" />
        <Toggle label="Exclure rénovation intégrale et ruines" hint="Les travaux restent acceptés si la maison est habitable." path="excludeFullRenovation" />
        <Toggle label="Exclure les projets de construction" hint="Offres « terrain + maison à construire »." path="excludeNewBuildProjects" />
        <Toggle label="Exclure les ventes aux enchères" hint="Sinon, signalées « à vérifier »." path="excludeAuctions" />
      </section>

      <section class="card pad section">
        <div class="row between"><h2>Communes surveillées</h2><div class="row"><span class="small muted">Secteur secondaire</span><Switch checked={s.secondaryZoneEnabled} onChange={(v) => set("secondaryZoneEnabled", v)} label="Secteur secondaire" /></div></div>
        <p class="small muted">La note de localisation (sur 25) traduit votre préférence pour chaque commune.</p>
        {s.communes.map((c: any, i: number) => (
          <div key={c.insee} class="setting-row" style={{ opacity: c.enabled && (c.zone === "primaire" || s.secondaryZoneEnabled) ? 1 : 0.5 }}>
            <div class="grow">
              <div class="label">{c.name} <span class={`badge ${c.zone === "primaire" ? "good" : "accent"}`}>{c.zone}</span></div>
              <div class="row" style={{ marginTop: 6 }}>
                <span class="tiny muted" style={{ width: 92 }}>Note {c.locationScore}/25</span>
                <input type="range" min="0" max="25" value={c.locationScore} onInput={(e) => { const n = [...s.communes]; n[i] = { ...c, locationScore: Number((e.target as HTMLInputElement).value) }; set("communes", n); }} />
              </div>
            </div>
            <select style={{ width: "auto" }} value={c.zone} onChange={(e) => { const n = [...s.communes]; n[i] = { ...c, zone: (e.target as HTMLSelectElement).value }; set("communes", n); }}>
              <option value="primaire">Prioritaire</option><option value="secondaire">Secondaire</option>
            </select>
            <Switch checked={c.enabled} onChange={(v) => { const n = [...s.communes]; n[i] = { ...c, enabled: v }; set("communes", n); }} label={c.name} />
            <button class="btn ghost sm" aria-label="Supprimer" onClick={() => set("communes", s.communes.filter((x: any) => x.insee !== c.insee))}><Icon.trash /></button>
          </div>
        ))}
        <div style={{ marginTop: 12, position: "relative" }}>
          <input type="search" placeholder="Ajouter une commune…" value={q} onInput={(e) => search((e.target as HTMLInputElement).value)} />
          {found.length > 0 && <div class="card" style={{ position: "absolute", zIndex: 10, left: 0, right: 0, marginTop: 4 }}>
            {found.map((c) => <div key={c.insee} class="setting-row" style={{ padding: "10px 14px", cursor: "pointer" }} onClick={() => addCommune(c)}><span>{c.name} <span class="muted small">({c.postalCodes.join(", ")})</span></span><Icon.plus /></div>)}
          </div>}
        </div>
      </section>

      <section class="card pad section">
        <h2>Sources et fréquence</h2>
        <label class="field" style={{ marginTop: 12 }}><span>Fréquence minimale des recherches</span>
          <select value={s.searchIntervalMinutes} onChange={(e) => set("searchIntervalMinutes", Number((e.target as HTMLSelectElement).value))}>
            {[5, 10, 15, 30, 60, 120].map((m) => <option key={m} value={m}>Toutes les {m} minutes</option>)}
          </select>
        </label>
        {Object.entries(s.sources).map(([id, cfg]: [string, any]) => (
          <div key={id} class="setting-row">
            <div class="grow"><div class="label">{meta?.sourceLabels?.[id] ?? id}</div>
              {id !== "email" && <div class="row" style={{ marginTop: 6 }}><span class="tiny muted">Toutes les</span>
                <select style={{ width: "auto", padding: "4px 8px" }} value={cfg.intervalMinutes} onChange={(e) => set(`sources.${id}.intervalMinutes`, Number((e.target as HTMLSelectElement).value))}>
                  {[15, 30, 60, 120, 240].map((m) => <option key={m} value={m}>{m} min</option>)}
                </select></div>}
              {id === "email" && <div class="hint">Alimentée par vos alertes e-mail (voir la documentation).</div>}
            </div>
            <Switch checked={cfg.enabled} onChange={(v) => set(`sources.${id}.enabled`, v)} label={id} />
          </div>
        ))}
      </section>

      <section class="card pad section">
        <h2>Notifications</h2>
        <div class="setting-row">
          <div><div class="label">Notifications sur cet appareil</div>
            <div class="hint">{pushState === "unsupported" ? "Non disponible ici. Sur iPhone : installez d'abord l'application sur l'écran d'accueil (Partager → Sur l'écran d'accueil)." : pushState === "denied" ? "Bloquées dans les réglages du navigateur." : pushState === "on" ? "Activées." : "Recevez une alerte dès qu'une maison intéressante apparaît."}</div></div>
          {pushState === "on" ? <div class="row"><button class="btn sm" onClick={testPush}>Tester</button><button class="btn sm" onClick={disablePush}>Désactiver</button></div>
            : <button class="btn sm primary" disabled={pushState === "unsupported" || pushState === "denied" || pushState === "loading"} onClick={enablePush}><Icon.bell />Activer</button>}
        </div>
        <Toggle label="Notifications push" hint="Pour tous les appareils abonnés." path="notifications.push" />
        <Toggle label="Notifications par e-mail" hint={meta?.emailConfigured ? "Service d'envoi configuré." : "Nécessite la configuration du service d'envoi (voir documentation)."} path="notifications.email" />
        {s.notifications.email && <label class="field" style={{ margin: "8px 0" }}><span>Adresse e-mail</span><input type="email" value={s.notifications.emailTo} onChange={(e) => set("notifications.emailTo", (e.target as HTMLInputElement).value)} /></label>}
        <label class="field" style={{ margin: "8px 0" }}><span>Sujet ntfy (facultatif, application ntfy sur téléphone)</span><input type="text" placeholder="ex. maison-clermont-x7k2" value={s.notifications.ntfyTopic} onChange={(e) => set("notifications.ntfyTopic", (e.target as HTMLInputElement).value.trim())} /></label>
        <label class="field" style={{ margin: "12px 0" }}><span>Note minimale pour être averti : {s.notifications.minScore}/100</span><input type="range" min="0" max="100" step="5" value={s.notifications.minScore} onInput={(e) => set("notifications.minScore", Number((e.target as HTMLInputElement).value))} /></label>
        <Toggle label="Nouvelle maison compatible" path="notifications.onNewCompatible" />
        <Toggle label="Maison devenue compatible après une baisse de prix" path="notifications.onPriceDropToBudget" />
        <Toggle label="Baisse de prix d'un favori" path="notifications.onPriceDropFavorite" />
        <Toggle label="Baisse de prix (≥ 2 %) d'une maison compatible" path="notifications.onPriceDropCompatible" />
        <Toggle label="Seulement les opportunités exceptionnelles" path="notifications.onExceptionalOnly" />
        <Toggle label="Heures de silence" path="notifications.quietHours.enabled" />
        {s.notifications.quietHours.enabled && <div class="row"><label class="field grow"><span>De</span><input type="text" value={s.notifications.quietHours.from} onChange={(e) => set("notifications.quietHours.from", (e.target as HTMLInputElement).value)} /></label><label class="field grow"><span>À</span><input type="text" value={s.notifications.quietHours.to} onChange={(e) => set("notifications.quietHours.to", (e.target as HTMLInputElement).value)} /></label></div>}
      </section>

      <section class="card pad section">
        <div class="row between"><h2>Pondération de la note</h2><span class={`badge ${wSum === 100 ? "good" : "warn"}`}>Total {wSum} {wSum !== 100 ? "(ramené à 100)" : ""}</span></div>
        {([["location", "Localisation"], ["price", "Prix"], ["surface", "Surface et chambres"], ["garden", "Jardin"], ["garage", "Garage"], ["condition", "État et potentiel"]] as const).map(([k, l]) => (
          <label key={k} class="field" style={{ marginTop: 12 }}><span>{l} : {s.weights[k]} points</span><input type="range" min="0" max="50" value={s.weights[k]} onInput={(e) => set(`weights.${k}`, Number((e.target as HTMLInputElement).value))} /></label>
        ))}
      </section>

      <section class="card pad section">
        <h2>Analyse par intelligence artificielle</h2>
        <p class="small muted">{meta?.aiConfigured ? "Clé API Claude configurée." : "Aucune clé API Claude configurée : l'analyse automatique du texte fonctionne, mais pas l'analyse IA approfondie (texte + photos)."}</p>
        <Toggle label="Analyse IA des maisons présélectionnées" hint="Uniquement les biens compatibles au-dessus du seuil, une seule fois par version de l'annonce." path="ai.enabled" />
        <label class="field" style={{ marginTop: 10 }}><span>Modèle</span>
          <select value={s.ai.model} onChange={(e) => set("ai.model", (e.target as HTMLSelectElement).value)}>
            {Object.entries(meta?.models ?? {}).map(([id, m]: [string, any]) => <option key={id} value={id}>{m.label} — {m.input} $ / {m.output} $ par million de jetons</option>)}
          </select>
        </label>
        <div class="tiny muted" style={{ marginTop: 6 }}>Estimation : ≈ {estCost.toFixed(3)} $ par analyse avec photos · plafond {s.ai.maxPerDay}/jour ≈ {(estCost * s.ai.maxPerDay * 30).toFixed(0)} $ / mois au maximum (en pratique bien moins : seules les nouvelles annonces pertinentes sont analysées).</div>
        <div class="filters" style={{ marginTop: 10 }}>
          <Num label="Note minimale pour l'IA" path="ai.minScoreForAi" />
          <Num label="Analyses max. par jour" path="ai.maxPerDay" />
          <Num label="Photos analysées" path="ai.maxPhotos" />
        </div>
        <Toggle label="Analyser les photos" path="ai.usePhotos" />
      </section>

      <section class="card pad section">
        <h2>Apparence et compte</h2>
        <div class="setting-row"><div class="label">Thème</div>
          <div class="seg">{[["auto", "Auto"], ["light", "Clair"], ["dark", "Sombre"]].map(([v, l]) => <button key={v} class={theme.value === v ? "on" : ""} onClick={() => { theme.value = v; localStorage.setItem("ci_theme", v); applyTheme(); }}>{v === "light" ? <Icon.sun /> : v === "dark" ? <Icon.moon /> : null}{l}</button>)}</div>
        </div>
        <div class="setting-row"><div class="label">Déconnexion</div><button class="btn sm danger" onClick={async () => { await api("/api/logout", { method: "POST" }); authed.value = false; }}><Icon.logout />Se déconnecter</button></div>
      </section>
      {dirty && <div style={{ position: "sticky", bottom: 90, textAlign: "center", marginTop: 16 }}><button class="btn primary" onClick={save} disabled={saving} style={{ boxShadow: "var(--shadow-lg)" }}>{saving ? "Enregistrement…" : "Enregistrer les modifications"}</button></div>}
    </div>
  );
}
