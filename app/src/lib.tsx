import { signal, type Signal } from "@preact/signals";

// ------------------------------------------------------------ Types
export interface Prop {
  id: string; price: number | null; firstPrice: number | null; city: string | null; insee: string | null;
  surface: number | null; land: number | null; garden: number | null; gardenCertainty: string;
  bedrooms: number | null; bedroomsCertainty: string; garage: string | null; dpe: string | null;
  score: number; category: Category; compatible: boolean; withUnknowns: boolean; summary: string;
  photo: string | null; photos: string[]; title: string | null; publishedAt: string | null; firstSeen: string;
  lastPriceDropAt: string | null; removedAt: string | null; relistedAt: string | null; becameCompatibleAt: string | null;
  status: "active" | "removed"; userStatus: UserStatus; favorite: boolean; swipe: string | null; swipeStale: boolean; hasNotes: boolean;
  lat: number | null; lon: number | null; geoPrecision: string; geoRadius: number | null; sources: string[];
  strengths: string[]; weaknesses: string[]; toVerify: number; hasAi: boolean;
}
export type Category = "exceptionnelle" | "tres_interessante" | "a_etudier" | "faible";
export type UserStatus = "nouveau" | "a_contacter" | "a_visiter" | "visite" | "refuse" | "archive";

export const CAT_LABEL: Record<Category, string> = { exceptionnelle: "Opportunité exceptionnelle", tres_interessante: "Très intéressante", a_etudier: "À étudier", faible: "Faible intérêt" };
export const STATUS_LABEL: Record<UserStatus, string> = { nouveau: "Nouveau", a_contacter: "À contacter", a_visiter: "À visiter", visite: "Visitée", refuse: "Refusée", archive: "Archivée" };
export const SOURCE_NAME: Record<string, string> = { bienici: "Bien'ici", notaires: "Notaires", figaro: "Figaro Immo", paruvendu: "ParuVendu", email: "Alerte e-mail" };

// ------------------------------------------------------------ API
export class ApiError extends Error { constructor(msg: string, public status: number) { super(msg); } }
export const authed = signal<boolean | null>(null);

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  if (res.status === 401 && path !== "/api/login") { authed.value = false; throw new ApiError("Non connecté", 401); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? data.message ?? `Erreur ${res.status}`, res.status);
  return data as T;
}

// ------------------------------------------------------------ Store
export const properties = signal<Prop[] | null>(loadCache());
export const loadError = signal<string | null>(null);
export const compareIds = signal<string[]>(JSON.parse(localStorage.getItem("ci_compare") ?? "[]"));
export const toastMsg = signal<string | null>(null);

function loadCache(): Prop[] | null {
  try { return JSON.parse(localStorage.getItem("ci_props") ?? "null"); } catch { return null; }
}
let lastLoad = 0;
export async function refreshProperties(force = false) {
  if (!force && Date.now() - lastLoad < 15000) return;
  lastLoad = Date.now();
  try {
    const r = await api<{ properties: Prop[] }>("/api/properties");
    properties.value = r.properties;
    loadError.value = null;
    try { localStorage.setItem("ci_props", JSON.stringify(r.properties)); } catch { /* quota */ }
  } catch (e) {
    if ((e as ApiError).status !== 401) loadError.value = (e as Error).message;
  }
}
export function patchLocal(id: string, patch: Partial<Prop>) {
  if (properties.value) properties.value = properties.value.map((p) => (p.id === id ? { ...p, ...patch } : p));
}
export async function updateProperty(id: string, patch: { user_status?: UserStatus; favorite?: boolean; notes?: string; swipe?: string | null }) {
  const local: Partial<Prop> = {};
  if (patch.user_status) local.userStatus = patch.user_status;
  if (patch.favorite !== undefined) local.favorite = patch.favorite;
  if (patch.swipe !== undefined) { local.swipe = patch.swipe; local.swipeStale = false; }
  patchLocal(id, local);
  await api(`/api/properties/${id}`, { method: "PATCH", body: patch });
}
export function toggleCompare(id: string) {
  const cur = compareIds.value;
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-4);
  compareIds.value = next;
  localStorage.setItem("ci_compare", JSON.stringify(next));
  if (!cur.includes(id) && cur.length >= 4) toast("Comparateur limité à 4 maisons");
}
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  toastMsg.value = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastMsg.value = null), 2800);
}

// ------------------------------------------------------------ Routage (hash)
export const route = signal(location.hash.slice(1) || "/");
window.addEventListener("hashchange", () => { route.value = location.hash.slice(1) || "/"; window.scrollTo({ top: 0 }); });
export const go = (path: string) => { location.hash = path; };

// ------------------------------------------------------------ Thème
export const theme = signal<string>(localStorage.getItem("ci_theme") ?? "auto");
export function applyTheme() {
  const t = theme.value === "auto" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : theme.value;
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#111513" : "#f6f3ee");
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

// ------------------------------------------------------------ Formatage
export const euro = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n).toLocaleString("fr-FR")} €`);
export const kEuro = (n: number | null | undefined) => (n == null ? "—" : n >= 1e6 ? `${(n / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} M€` : `${Math.round(n / 1000)} k€`);
export const m2 = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n).toLocaleString("fr-FR")} m²`);
export function ago(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = (Date.now() - Date.parse(iso)) / 1000;
  if (d < 0) { const m = -d / 60; return m < 60 ? `dans ${Math.max(1, Math.round(m))} min` : `dans ${Math.round(m / 60)} h`; }
  if (d < 60) return "à l'instant";
  if (d < 3600) return `il y a ${Math.round(d / 60)} min`;
  if (d < 86400) return `il y a ${Math.round(d / 3600)} h`;
  if (d < 86400 * 30) return `il y a ${Math.round(d / 86400)} j`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
}
export const dateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
export const isNew = (p: Prop) => Date.now() - Date.parse(p.firstSeen) < 2 * 864e5;
export const hasDrop = (p: Prop) => !!p.lastPriceDropAt && !!p.firstPrice && !!p.price && p.price < p.firstPrice;
export const ppm2 = (p: { price: number | null; surface: number | null }) => (p.price && p.surface ? p.price / p.surface : null);

// ------------------------------------------------------------ Icônes (traits 1.8)
const I = (d: string, extra = "") => (props: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={props.size} height={props.size} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: d + extra }} />
);
export const Icon = {
  home: I('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>'),
  grid: I('<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>'),
  list: I('<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>'),
  map: I('<path d="m9 4-6 2.5v13L9 17l6 2.5 6-2.5v-13L15 6.5z"/><path d="M9 4v13M15 6.5v13"/>'),
  cards: I('<rect x="6" y="3" width="13" height="17" rx="3"/><path d="M3.5 7v11a3 3 0 0 0 3 3h9"/>'),
  heart: I('<path d="M12 20.5s-7.5-4.6-9.3-9.4C1.4 7.6 3.6 4 7.2 4c2 0 3.4 1.1 4.8 2.9C13.4 5.1 14.8 4 16.8 4c3.6 0 5.8 3.6 4.5 7.1-1.8 4.8-9.3 9.4-9.3 9.4z"/>'),
  heartFill: (p: { size?: number }) => <svg viewBox="0 0 24 24" width={p.size} height={p.size} fill="currentColor" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.4C1.4 7.6 3.6 4 7.2 4c2 0 3.4 1.1 4.8 2.9C13.4 5.1 14.8 4 16.8 4c3.6 0 5.8 3.6 4.5 7.1-1.8 4.8-9.3 9.4-9.3 9.4z" /></svg>,
  x: I('<path d="M6 6l12 12M18 6 6 18"/>'),
  info: I('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>'),
  calendar: I('<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  phone: I('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>'),
  check: I('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  archive: I('<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>'),
  ban: I('<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>'),
  bed: I('<path d="M3 18V7M3 14h18v4M21 14v-2.5A3.5 3.5 0 0 0 17.5 8H11v6"/><circle cx="7" cy="11" r="1.8"/>'),
  area: I('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h3M4 14h2M9 4v3M14 4v2"/>'),
  tree: I('<path d="M12 21v-5"/><path d="M12 16c-4.4 0-7-2.3-7-5.5S7.7 3 12 3s7 4.3 7 7.5-2.6 5.5-7 5.5z"/>'),
  car: I('<path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3h-3M3 16v3h3"/><circle cx="7.5" cy="13" r=".8"/><circle cx="16.5" cy="13" r=".8"/>'),
  bolt: I('<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>'),
  pin: I('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  down: I('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  ext: I('<path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>'),
  back: I('<path d="M15 5 8 12l7 7"/>'),
  next: I('<path d="m9 5 7 7-7 7"/>'),
  pulse: I('<path d="M3 12h4l2.5-6 5 12 2.5-6H21"/>'),
  gear: I('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  scale: I('<path d="M12 4v16M5 20h14M7 8h10"/><path d="m4 15 3-7 3 7a3 3 0 0 1-6 0zM14 15l3-7 3 7a3 3 0 0 1-6 0z"/>'),
  refresh: I('<path d="M20 11a8 8 0 0 0-14.9-3.9M4 4v4h4M4 13a8 8 0 0 0 14.9 3.9M20 20v-4h-4"/>'),
  sparkle: I('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>'),
  bell: I('<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  more: I('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
  photo: I('<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-8 8"/>'),
  logout: I('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>'),
  euro: I('<path d="M17 6.5A7 7 0 1 0 17 17.5M4 10h9M4 14h9"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  trash: I('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  sun: I('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: I('<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4 7 7 0 0 0 20 14.5z"/>'),
  logo: I('<path d="M3 11 12 4l9 7"/><path d="M5.5 9.5V20h13V9.5"/><circle cx="12" cy="13.5" r="2.6"/><path d="m14 15.5 2.5 2.5"/>'),
};

export type SignalT<T> = Signal<T>;
