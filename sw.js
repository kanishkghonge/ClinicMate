/* Service worker: the pad opens and works without internet.
   Versions come from the registration URL (sw.js?v=APP_V&d=DATA_V), set in rx.js / index.html:
   - APP_V: bump ?v= in index.html on every release.
   - DATA_V: bump in rx.js only when files in data/ are regenerated.
   App files are re-checked with the server when online; cached copies are used offline.
   Medicine files are stored in the background once (~9 MB). Diagnosis and procedure files are
   cached as they are used. */
const params = new URL(self.location).searchParams;
const APP_V = params.get('v') || 'dev';
const DATA_V = params.get('d') || 'd1';
const APP_CACHE = `clinicmate-app-${APP_V}`;
const DATA_CACHE = `clinicmate-data-${DATA_V}`;
const CORE = ['./', ...['rx.css', 'rx.js', 'psych-data.js', 'specs.js', 'fhir.js', 'samples.js', 'install.js', 'tour.js', 'config.js', 'sync.js'].map(f => `${f}?v=${APP_V}`),
  'manifest.webmanifest', 'logo.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
const DATA_CORE = ['data/complaints.json', 'data/investigations.json', 'data/advice.json'];
const EXTERNAL = [
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js'
];
const SHARDS = '0abcdefghijklmnopqrstuvwxyz'.split('').map(c => `data/meds/${c}.json`);
const fresh = u => new Request(u, { cache: 'no-cache' });

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const app = await caches.open(APP_CACHE);
    await Promise.all(CORE.map(async u => { const r = await fetch(fresh(u)); if (!r.ok) throw new Error(u); await app.put(u, r); }));
    await Promise.all(EXTERNAL.map(u => app.add(u).catch(() => {})));
    const data = await caches.open(DATA_CACHE);
    await Promise.all(DATA_CORE.map(async u => { if (!(await data.match(u))) { const r = await fetch(fresh(u)); if (r.ok) await data.put(u, r); } }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('clinicmate-') && k !== APP_CACHE && k !== DATA_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', e => {
  if (e.data !== 'warm-meds') return;
  e.waitUntil((async () => {
    const c = await caches.open(DATA_CACHE);
    for (const u of SHARDS) {
      if (await c.match(u)) continue;
      try { const r = await fetch(u); if (r.ok) await c.put(u, r); } catch { return; }
    }
    (await self.clients.matchAll()).forEach(cl => cl.postMessage('meds-warm-done'));
  })());
});
async function networkFirst(req, key) {
  const c = await caches.open(APP_CACHE);
  try {
    const r = await Promise.race([fetch(fresh(req.url)), new Promise((_, j) => setTimeout(() => j(new Error('slow')), 5000))]);
    if (r.ok) await c.put(key || req, r.clone());
    return r;
  } catch {
    return (await c.match(key || req)) || (await c.match('./')) || Response.error();
  }
}
async function cacheFirst(cacheName, req) {
  const c = await caches.open(cacheName);
  const hit = await c.match(req, { ignoreSearch: cacheName === DATA_CACHE });
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') c.put(req, r.clone());
  return r;
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (url.origin === scope.origin && url.pathname.startsWith(scope.pathname)) {
    // The reception portal is its own page: never cache it as (or serve it in place of) the doctor's app.
    if (url.pathname.startsWith(scope.pathname + 'reception')) return e.respondWith(networkFirst(req));
    if (req.mode === 'navigate') return e.respondWith(networkFirst(req, './'));
    if (url.pathname.includes('/data/')) return e.respondWith(cacheFirst(DATA_CACHE, req));
    return e.respondWith(networkFirst(req));
  }
  if (/^(fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)$/.test(url.hostname)) return e.respondWith(cacheFirst(APP_CACHE, req));
  // everything else (FHIR servers, Supabase, WhatsApp) goes straight to the network
});
