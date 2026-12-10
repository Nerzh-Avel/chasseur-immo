import { render } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import "./styles.css";
import { api, applyTheme, authed, compareIds, Icon, refreshProperties, route, toastMsg } from "./lib";
import { Home } from "./pages/home";
import { Catalog } from "./pages/catalog";
import { DetailPage } from "./pages/detail";
import { Discover } from "./pages/discover";
import { Compare } from "./pages/compare";
import { Health } from "./pages/health";
import { Settings } from "./pages/settings";

const MapPage = lazy(() => import("./pages/map").then((m) => ({ default: m.MapPage })));

applyTheme();

const NAV = [
  { path: "/", label: "Accueil", icon: Icon.home, tab: true },
  { path: "/maisons", label: "Maisons", icon: Icon.grid, tab: true },
  { path: "/decouvrir", label: "Découvrir", icon: Icon.cards, tab: true },
  { path: "/carte", label: "Carte", icon: Icon.map, tab: true },
  { path: "/comparer", label: "Comparer", icon: Icon.scale, tab: false },
  { path: "/sante", label: "Santé de l'agent", icon: Icon.pulse, tab: false },
  { path: "/reglages", label: "Réglages", icon: Icon.gear, tab: true },
];

function isOn(path: string) {
  const r = route.value.split("?")[0];
  return path === "/" ? r === "/" : r === path || r.startsWith(path + "/");
}

function Login() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await api("/api/login", { method: "POST", body: { password: pw } }); authed.value = true; refreshProperties(true); }
    catch (e2) { setErr((e2 as Error).message); }
    setBusy(false);
  };
  return (
    <div class="login">
      <form class="card" onSubmit={submit}>
        <div class="logo"><Icon.logo /></div>
        <h1 style={{ margin: "0 0 4px" }}>Chasseur Immo</h1>
        <p class="muted" style={{ marginTop: 0 }}>Votre agent de recherche personnel</p>
        <input type="password" autoComplete="current-password" placeholder="Mot de passe" value={pw} onInput={(e) => setPw((e.target as HTMLInputElement).value)} autoFocus style={{ margin: "14px 0 10px" }} />
        {err && <p class="small" style={{ color: "var(--bad)", margin: "0 0 10px" }}>{err}</p>}
        <button class="btn primary" style={{ width: "100%" }} disabled={busy || !pw}>{busy ? "Connexion…" : "Se connecter"}</button>
      </form>
    </div>
  );
}

function Page() {
  const r = route.value.split("?")[0];
  const m = r.match(/^\/bien\/([\w-]+)/);
  if (m) return <DetailPage key={m[1]} id={m[1]} />;
  switch (r) {
    case "/": return <Home />;
    case "/maisons": return <Catalog />;
    case "/decouvrir": return <Discover />;
    case "/carte": return <Suspense fallback={<div class="skeleton" style={{ height: "70vh" }} />}><MapPage /></Suspense>;
    case "/comparer": return <Compare />;
    case "/sante": return <Health />;
    case "/reglages": return <Settings />;
    default: return <Home />;
  }
}

function App() {
  useEffect(() => {
    api("/api/me").then(() => { authed.value = true; refreshProperties(true); }).catch(() => {});
    const onVis = () => { if (document.visibilityState === "visible" && authed.value) refreshProperties(); };
    document.addEventListener("visibilitychange", onVis);
    const t = setInterval(() => { if (authed.value && document.visibilityState === "visible") refreshProperties(true); }, 5 * 60000);
    return () => { document.removeEventListener("visibilitychange", onVis); clearInterval(t); };
  }, []);

  if (authed.value === null) return <div class="login"><div class="logo"><Icon.logo /></div></div>;
  if (authed.value === false) return <Login />;
  const nCmp = compareIds.value.length;
  return (
    <div class="app">
      <nav class="sidenav" aria-label="Navigation principale">
        <div class="brand"><span class="logo" style={{ width: 36, height: 36, margin: 0, borderRadius: 11 }}><Icon.logo size={22} /></span>Chasseur Immo</div>
        {NAV.map((n) => (
          <a key={n.path} href={`#${n.path}`} class={isOn(n.path) ? "on" : ""}><n.icon size={20} />{n.label}{n.path === "/comparer" && nCmp > 0 && <span class="badge accent" style={{ marginLeft: "auto" }}>{nCmp}</span>}</a>
        ))}
      </nav>
      <main class="main"><Page /></main>
      <nav class="tabbar" aria-label="Navigation">
        {NAV.filter((n) => n.tab).map((n) => (
          <a key={n.path} href={`#${n.path}`} class={isOn(n.path) ? "on" : ""}><n.icon />{n.label}</a>
        ))}
      </nav>
      {toastMsg.value && <div class="toast" role="status">{toastMsg.value}</div>}
    </div>
  );
}

render(<App />, document.getElementById("app")!);

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker?.register("/sw.js").catch(() => {});
}
// Ouverture depuis une notification : le service worker envoie l'URL cible
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.type === "open" && e.data.url) location.hash = e.data.url; });
