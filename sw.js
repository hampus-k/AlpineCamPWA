// Gör att appen startar utan nät. Klippen ligger i IndexedDB och rörs aldrig härifrån.
// VERSION och FILES skrivs av `npm run version`. Ändra dem inte för hand.
const VERSION = '6f973731';
const FILES = ["./","index.html","app.css","manifest.webmanifest","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png","js/app.js","js/camera.js","js/clip.js","js/coachen.js","js/config.js","js/db.js","js/domain.js","js/drawing.js","js/editor.js","js/gestures.js","js/jobs.js","js/media.js","js/more.js","js/mp4.js","js/panels.js","js/racers.js","js/recorder.js","js/sessions.js","js/settings.js","js/sslk.js","js/still.js","js/ui.js","js/youtube.js","js/zoom.js"];

const PREFIX = 'alpinecam-';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(PREFIX + VERSION);
    await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== PREFIX + VERSION) await caches.delete(key);
    }
    await self.clients.claim();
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
