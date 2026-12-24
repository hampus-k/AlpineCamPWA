// Gör att appen startar utan nät. Klippen ligger i IndexedDB och rörs aldrig härifrån.
// VERSION och FILES skrivs av `npm run version`. Ändra dem inte för hand.
const VERSION = '1aee380e';
const FILES = ["./","index.html","app.css","manifest.webmanifest","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png","js/app.js","js/camera.js","js/clip.js","js/coachen.js","js/config.js","js/db.js","js/domain.js","js/drawing.js","js/editor.js","js/gestures.js","js/jobs.js","js/media.js","js/more.js","js/mp4.js","js/panels.js","js/racers.js","js/recorder.js","js/sessions.js","js/settings.js","js/sslk.js","js/still.js","js/ui.js","js/update.js","js/version.js","js/youtube.js","js/zoom.js"];

const PREFIX = 'alpinecam-';
// Den första versionen kunde inte erbjuda uppdateringar. Den ersätts därför direkt.
const FIRST_VERSION = PREFIX + '3ced8677';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(PREFIX + VERSION);
    await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
    if (await caches.has(FIRST_VERSION)) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const replacesFirst = await caches.has(FIRST_VERSION);
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== PREFIX + VERSION) await caches.delete(key);
    }
    await self.clients.claim();
    if (!replacesFirst) return;
    for (const client of await self.clients.matchAll({ type: 'window' })) {
      // Med bara samma adress skulle sidan inte laddas om, eftersom vyn står efter #.
      const url = new URL(client.url);
      url.search = `?v=${VERSION}`;
      client.navigate(url.href).catch(() => { /* sidan hann stängas */ });
    }
  })());
});

self.addEventListener('message', ({ data }) => { if (data === 'uppdatera') self.skipWaiting(); });

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(PREFIX + VERSION);
    const hit = await cache.match(event.request, { ignoreSearch: true });
    return hit ?? fetch(event.request);
  })());
});
