// Offline support: serve the app shell from cache, refresh it in the background.
const CACHE = 'inspection-app-v4';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'db.js', 'api-client.js', 'sync.js', 'joint.js', 'zip.js', 'template.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'pdf-export.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return; // never cache private data here
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(req, { ignoreSearch: true });
    const network = fetch(req).then(res => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    }).catch(() => cached);
    return cached || network;
  }));
});
