// Lucarne : service worker minimal, pour que la page soit installable (et donc cible du menu Partager
// d'Android). Réseau d'abord et revalidé : on ne sert jamais une vieille version ; le cache ne sert que hors ligne.
// Les appels à tikwm.com et au CDN de TikTok ne passent pas par ici (autres origines).
const CACHE = 'lucarne-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    // no-cache : on revalide auprès du serveur à chaque fois (une 304 coûte presque rien). Sans ça, le cache HTTP
    // de GitHub Pages (max-age=600) resservait l'ancien app.css jusqu'à 10 minutes après une mise à jour.
    // (une requête de navigation ne peut pas être recréée avec des options : on refait la requête depuis son adresse)
    (req.mode === 'navigate' ? fetch(req.url, { cache: 'no-cache' }) : fetch(req, { cache: 'no-cache' })).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' }))
  );
});
