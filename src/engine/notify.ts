import type { Db } from "./db";
import { kvGet, kvSet, nowIso } from "./db";
import type { Analysis, Fetcher, Settings } from "./types";
import type { PropertyData } from "./pipeline";
import { generateVapidKeys, sendWebPush, type PushSubscriptionRow, type VapidKeys } from "./webpush";

export interface NotifyEnv {
  appUrl: string; // ex. https://chasseur-immo.<compte>.workers.dev
  resendApiKey?: string;
  emailFrom?: string;
  vapidSubject: string;
}

export async function getVapidKeys(db: Db): Promise<VapidKeys> {
  let k = await kvGet<VapidKeys>(db, "vapid");
  if (!k) {
    // jamais d'écrasement : si une autre exécution a créé des clés entre-temps, on garde les siennes
    await db.prepare("INSERT INTO kv(key, value) VALUES('vapid', ?) ON CONFLICT(key) DO NOTHING").bind(JSON.stringify(await generateVapidKeys())).run();
    k = (await kvGet<VapidKeys>(db, "vapid"))!;
  }
  return k;
}

const fmt = (n: number | null | undefined) => (n == null ? "?" : Math.round(n).toLocaleString("fr-FR"));
const CAT = { exceptionnelle: "Opportunité exceptionnelle", tres_interessante: "Très intéressante", a_etudier: "À étudier", faible: "Faible intérêt" } as const;

export interface NotificationContent {
  title: string;
  body: string;
  image?: string;
  url: string; // fiche dans l'application
  originalUrl: string;
  html: string;
  text: string;
  tag: string;
}

export function buildContent(kind: string, pid: string, data: PropertyData, a: Analysis, appUrl: string, extra?: { from?: number }): NotificationContent {
  const f = a.facts;
  const original = data.sources.find((s) => s.status === "active")?.url ?? data.sources[0]?.url ?? appUrl;
  const head =
    kind === "nouvelle" ? (a.category === "exceptionnelle" ? "Opportunité exceptionnelle" : "Nouvelle maison") :
    kind === "compatible" ? "Devenue compatible après baisse de prix" :
    kind === "baisse" ? "Baisse de prix" : "Mise à jour";
  const title = `${head} · ${a.score}/100 · ${data.city ?? ""}`.trim();
  const ppm2 = data.price && data.surface ? Math.round(data.price / data.surface) : null;
  const gardenTxt = f.garden.value != null ? `${fmt(f.garden.value)} m² (${f.garden.certainty})` : "inconnu";
  const garageTxt = f.garage.value == null ? "non précisé" : f.garage.value === "absent" ? "non" : f.garage.value === "double" ? "double" : f.garage.value === "carport" ? "abri voiture" : "oui";
  const lines = [
    `${fmt(data.price)} €${extra?.from ? ` (avant : ${fmt(extra.from)} €)` : ""} · ${data.city ?? "commune ?"}`,
    `${fmt(data.surface)} m² · terrain ${fmt(data.land)} m² · jardin ${gardenTxt}`,
    `${f.bedrooms.value ?? "?"} ch. · garage ${garageTxt} · ${ppm2 ? fmt(ppm2) + " €/m²" : "€/m² ?"} · DPE ${f.dpe.value ?? "?"}`,
  ];
  const pros = a.strengths.slice(0, 4);
  const cons = a.weaknesses.slice(0, 3);
  const verify = a.toVerify.slice(0, 4);
  const body = [...lines, pros.length ? `+ ${pros.join(" · ")}` : "", cons.length ? `− ${cons.join(" · ")}` : "", verify.length ? `? ${verify.join(" · ")}` : ""].filter(Boolean).join("\n");
  const url = `${appUrl}/#/bien/${pid}`;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const li = (xs: string[]) => xs.map((x) => `<li>${esc(x)}</li>`).join("");
  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#f5f3ef;margin:0;padding:16px">
<div style="max-width:560px;margin:auto;background:#fff;border-radius:16px;overflow:hidden">
${data.photos[0] ? `<img src="${esc(data.photos[0])}" alt="" style="width:100%;max-height:320px;object-fit:cover;display:block">` : ""}
<div style="padding:20px">
<div style="font-size:13px;color:#8a6d3b;font-weight:600;text-transform:uppercase;letter-spacing:.04em">${esc(head)} · ${esc(CAT[a.category])}</div>
<h1 style="font-size:24px;margin:6px 0">${fmt(data.price)} € · ${esc(data.city ?? "")}</h1>
<div style="display:inline-block;background:#1f3d36;color:#fff;border-radius:999px;padding:4px 12px;font-weight:700">${a.score}/100</div>
<table style="width:100%;margin:14px 0;font-size:14px;border-collapse:collapse">
<tr><td style="padding:4px 0;color:#666">Surface habitable</td><td><b>${fmt(data.surface)} m²</b></td></tr>
<tr><td style="padding:4px 0;color:#666">Terrain / jardin</td><td><b>${fmt(data.land)} m²</b> / ${esc(gardenTxt)}</td></tr>
<tr><td style="padding:4px 0;color:#666">Chambres</td><td><b>${f.bedrooms.value ?? "?"}</b> (${f.bedrooms.certainty})</td></tr>
<tr><td style="padding:4px 0;color:#666">Garage</td><td><b>${esc(garageTxt)}</b></td></tr>
<tr><td style="padding:4px 0;color:#666">Prix au m²</td><td><b>${ppm2 ? fmt(ppm2) + " €" : "?"}</b></td></tr>
<tr><td style="padding:4px 0;color:#666">DPE</td><td><b>${f.dpe.value ?? "non communiqué"}</b></td></tr>
</table>
<p style="font-size:14px;color:#333">${esc(a.ai?.summary ?? a.summary)}</p>
${pros.length ? `<h3 style="font-size:15px;margin:12px 0 4px;color:#2e7d5b">Points forts</h3><ul style="margin:0;padding-left:18px;font-size:14px">${li(pros)}</ul>` : ""}
${cons.length ? `<h3 style="font-size:15px;margin:12px 0 4px;color:#b4532a">Points faibles</h3><ul style="margin:0;padding-left:18px;font-size:14px">${li(cons)}</ul>` : ""}
${verify.length ? `<h3 style="font-size:15px;margin:12px 0 4px;color:#7a5c00">À vérifier</h3><ul style="margin:0;padding-left:18px;font-size:14px">${li(verify)}</ul>` : ""}
<p style="margin-top:20px"><a href="${esc(original)}" style="background:#1f3d36;color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:600">Voir l'annonce originale</a>
&nbsp; <a href="${esc(url)}" style="color:#1f3d36">Ouvrir dans l'application</a></p>
</div></div></body></html>`;
  const text = `${title}\n\n${body}\n\nAnnonce originale : ${original}\nFiche : ${url}`;
  return { title, body, image: data.photos[0], url, originalUrl: original, html, text, tag: pid };
}

function inQuietHours(s: Settings): boolean {
  if (!s.notifications.quietHours.enabled) return false;
  const hm = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const { from, to } = s.notifications.quietHours;
  return from <= to ? hm >= from && hm < to : hm >= from || hm < to;
}

interface EventRow { id: number; property_id: string; type: string; payload: string }

/** Transforme les événements en notifications (une seule par bien et par type de changement significatif). */
export async function processNotifications(db: Db, settings: Settings, env: NotifyEnv, fetcher: Fetcher, log?: (m: string) => void): Promise<number> {
  const quiet = inQuietHours(settings);
  const events = (await db.prepare("SELECT id, property_id, type, payload FROM events WHERE notified = 0 ORDER BY id LIMIT 100").all<EventRow>()).results;
  let sent = 0;
  for (const ev of events) {
    const prop = await db.prepare("SELECT data, analysis, favorite, user_status, status FROM properties WHERE id = ?").bind(ev.property_id).first<{ data: string; analysis: string; favorite: number; user_status: string; status: string }>();
    if (!prop?.analysis) { await markEvent(db, ev.id, 3); continue; }
    const a: Analysis = JSON.parse(prop.analysis);
    const data: PropertyData = JSON.parse(prop.data);
    const payload = JSON.parse(ev.payload ?? "{}");
    const n = settings.notifications;
    let kind: string | null = null;
    let fingerprint = "1";
    const qualifies = a.compatible && a.score >= n.minScore && (!n.onExceptionalOnly || a.category === "exceptionnelle") && prop.user_status !== "refuse" && prop.status === "active";
    if (ev.type === "new" && n.onNewCompatible && qualifies) kind = "nouvelle";
    else if (ev.type === "became_compatible" && n.onPriceDropToBudget && qualifies) { kind = "compatible"; fingerprint = String(data.price); }
    else if (ev.type === "price_drop" && prop.status === "active") {
      const drop = payload.from && payload.to ? (payload.from - payload.to) / payload.from : 0;
      if ((prop.favorite && n.onPriceDropFavorite) || (qualifies && n.onPriceDropCompatible && drop >= 0.02)) { kind = "baisse"; fingerprint = String(payload.to); }
    }
    if (!kind) { await markEvent(db, ev.id, 3); continue; }
    if (quiet) continue; // reporté après les heures de silence
    const content = buildContent(kind, ev.property_id, data, a, env.appUrl, { from: payload.from });
    const channels: string[] = [];
    if (n.push) channels.push("push");
    if (n.email && n.emailTo && env.resendApiKey) channels.push("email");
    if (n.ntfyTopic) channels.push("ntfy");
    for (const ch of channels) {
      const exists = await db.prepare("SELECT 1 AS x FROM notifications WHERE property_id = ? AND kind = ? AND fingerprint = ? AND channel = ?").bind(ev.property_id, kind, fingerprint, ch).first();
      if (exists) continue;
      let ok = true;
      let error: string | null = null;
      try {
        if (ch === "push") {
          const r = await sendPushToAll(db, fetcher, env, { title: content.title, body: content.body, image: content.image, url: content.url, originalUrl: content.originalUrl, tag: content.tag });
          if (r.sent === 0) { ok = r.total === 0 ? true : false; error = r.total === 0 ? "Aucun appareil abonné" : r.errors.join("; "); }
        } else if (ch === "email") await sendEmail(fetcher, env, n.emailTo, content);
        else if (ch === "ntfy") await sendNtfy(fetcher, n.ntfyTopic, content);
      } catch (e) {
        ok = false;
        error = (e as Error).message;
      }
      await db.prepare("INSERT OR IGNORE INTO notifications(property_id, kind, fingerprint, channel, at, ok, error) VALUES(?, ?, ?, ?, ?, ?, ?)").bind(ev.property_id, kind, fingerprint, ch, nowIso(), ok ? 1 : 0, error).run();
      if (ok && !error) sent++;
      log?.(`[notif] ${kind} ${ev.property_id} via ${ch} : ${ok ? "envoyée" : "échec"}${error ? " — " + error : ""}`);
    }
    await markEvent(db, ev.id, 1);
  }
  return sent;
}

async function markEvent(db: Db, id: number, v: number) {
  await db.prepare("UPDATE events SET notified = ? WHERE id = ?").bind(v, id).run();
}

export async function sendPushToAll(db: Db, fetcher: Fetcher, env: NotifyEnv, msg: Record<string, unknown>): Promise<{ total: number; sent: number; errors: string[] }> {
  const subs = (await db.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions").all<PushSubscriptionRow>()).results;
  const keys = await getVapidKeys(db);
  let sent = 0;
  const errors: string[] = [];
  for (const s of subs) {
    try {
      const r = await sendWebPush(fetcher, s, msg, keys, env.vapidSubject);
      if (r.status === 404 || r.status === 410) await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(s.endpoint).run();
      else if (r.status >= 200 && r.status < 300) sent++;
      else errors.push(`HTTP ${r.status} ${r.body}`);
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  return { total: subs.length, sent, errors };
}

export async function sendEmail(fetcher: Fetcher, env: NotifyEnv, to: string, c: NotificationContent): Promise<void> {
  if (!env.resendApiKey) throw new Error("Clé Resend absente");
  const res = await fetcher("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.resendApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.emailFrom ?? "Chasseur Immo <onboarding@resend.dev>", to: [to], subject: c.title, html: c.html, text: c.text }),
  });
  if (!res.ok) throw new Error(`E-mail : HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
}

export async function sendNtfy(fetcher: Fetcher, topic: string, c: NotificationContent): Promise<void> {
  const res = await fetcher("https://ntfy.sh/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topic, title: c.title, message: c.body, click: c.originalUrl, attach: c.image, tags: ["house"], priority: 4, actions: [{ action: "view", label: "Fiche", url: c.url }] }),
  });
  if (!res.ok) throw new Error(`ntfy : HTTP ${res.status}`);
}
