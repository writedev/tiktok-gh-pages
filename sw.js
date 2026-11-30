// Lucarne : service worker minimal, pour que la page soit installable (et donc cible du menu Partager
// d'Android). Réseau d'abord : on ne sert jamais une vieille version ; le cache ne sert que hors ligne.
// Les appels à tikwm.com et au CDN de TikTok ne passent pas par ici (autres origines).
const CACHE = 'lucarne-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' }))
  );
});
