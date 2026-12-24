// Opens instantly from the device (works in airplane mode). When online it checks for newer
// files in the background and tells the app, so edits to questions.js arrive without any version number.
const CACHE = 'quickfire-v1';
const FILES = ['./', 'index.html', 'style.css', 'marking.js', 'questions.js', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('quickfire-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
async function refresh(key, cache, old) {
  const res = await fetch(key, {cache: 'no-cache'});
  if (!res.ok || res.redirected) return res;
  const changed = old && (await old.text()) !== (await res.clone().text());
  await cache.put(key, res.clone());
  if (changed) (await self.clients.matchAll()).forEach(c => c.postMessage('updated'));
  return res;
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const key = req.mode === 'navigate' ? new URL('index.html', self.registration.scope).href : req.url.split(/[?#]/)[0];
  const work = caches.open(CACHE).then(async cache => {
    const hit = await cache.match(key);
    return {hit, fresh: refresh(key, cache, hit && hit.clone())};
  });
  e.waitUntil(work.then(w => w.fresh).catch(() => {}));
  e.respondWith(work.then(w => { if (w.hit) { w.fresh.catch(() => {}); return w.hit; } return w.fresh; }));
});
