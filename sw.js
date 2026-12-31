/* PWA service worker — generated for dev-toolbox (version dev-toolbox-v1) */
const VERSION = 'dev-toolbox-v1';
const CACHE = 'pwa-' + VERSION;
const SHELL = ['./','./index.html','./offline.html','./manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map(u => c.add(new Request(u, {cache:'reload'})).catch(() => {})));
    self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE && k.indexOf('pwa-') === 0).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});
async function networkFirst(req) {
  const c = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res && res.status === 200) c.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await c.match(req, {ignoreSearch:true});
    if (hit) return hit;
    return (await c.match('./index.html')) || (await c.match('./offline.html')) || Response.error();
  }
}
async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req, {ignoreSearch:false});
  if (hit) {
    fetch(req).then(r => { if (r && r.status === 200) c.put(req, r.clone()); }).catch(() => {});
    return hit;
  }
  try {
    const res = await fetch(req);
    if (res && res.status === 200) c.put(req, res.clone());
    return res;
  } catch (err) { return Response.error(); }
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') { e.respondWith(networkFirst(req)); return; }
  e.respondWith(cacheFirst(req));
});
