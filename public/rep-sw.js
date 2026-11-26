/* Keeps the rep's offline page (and the files it is built from) so it opens with no signal. It only ever answers requests for that page and this site's
   built files; everything else (the server's answers, the day, what the rep writes) is left alone so nothing sensitive is stored here. */
const CACHE = 'qsell-offline-van-v1';
const PAGE = '/rep/offline';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith('qsell-offline-van-') && name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

const isStatic = (url) => url.origin === self.location.origin && (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/fonts/') || /\.(?:woff2?|css|js|png|svg|ico)$/.test(url.pathname));

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // The offline page: the network when there is one (so it is always current), the kept copy when there is not. The day it is for is read from its address by the page itself.
  if (url.origin === self.location.origin && url.pathname === PAGE && (request.mode === 'navigate' || request.destination === 'document' || request.headers.get('accept')?.includes('text/html') === true)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const fresh = await fetch(request);
          if (fresh.ok) await cache.put(PAGE, fresh.clone());
          return fresh;
        } catch {
          const kept = await cache.match(PAGE);
          return kept ?? new Response('The day is not kept on this phone yet: open it in the rep app while you have signal, and press Get ready for no signal.', { status: 503, headers: { 'content-type': 'text/plain' } });
        }
      })(),
    );
    return;
  }
  // The files the page is built from: kept as they are fetched, used when there is no signal.
  if (isStatic(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const kept = await cache.match(request);
        const fetched = fetch(request).then(async (fresh) => {
          if (fresh.ok) await cache.put(request, fresh.clone());
          return fresh;
        });
        if (kept !== undefined) {
          void fetched.catch(() => undefined);
          return kept;
        }
        return await fetched;
      })(),
    );
  }
});
