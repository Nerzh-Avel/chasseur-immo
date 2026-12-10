// Service worker : cache de l'interface (hors-ligne), notifications push.
const CACHE = "ci-shell-v1";
const SHELL = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/communes-geo.json"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return; // l'API n'est jamais mise en cache ici
  // Réseau d'abord pour la page, cache d'abord pour les fichiers versionnés
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put("/", cp)); return r; }).catch(() => caches.match("/")));
    return;
  }
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((r) => {
      if (r.ok && (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/") || url.pathname === "/communes-geo.json")) {
        const cp = r.clone(); caches.open(CACHE).then((c) => c.put(req, cp));
      }
      return r;
    }))
  );
});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "Chasseur Immo", body: e.data ? e.data.text() : "" }; }
  const opts = {
    body: d.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    image: d.image || undefined,
    tag: d.tag || undefined,
    renotify: !!d.tag,
    data: { url: d.url || "/", originalUrl: d.originalUrl },
    actions: d.originalUrl ? [{ action: "fiche", title: "Voir la fiche" }, { action: "annonce", title: "Annonce d'origine" }] : [],
  };
  e.waitUntil(self.registration.showNotification(d.title || "Chasseur Immo", opts));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const target = e.action === "annonce" && data.originalUrl ? data.originalUrl : data.url || "/";
  e.waitUntil((async () => {
    const t = new URL(target, location.origin);
    if (t.origin === location.origin) {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of all) {
        if (new URL(c.url).origin === location.origin) {
          await c.focus();
          c.postMessage({ type: "open", url: t.hash.slice(1) || "/" });
          return;
        }
      }
    }
    await self.clients.openWindow(t.href);
  })());
});
