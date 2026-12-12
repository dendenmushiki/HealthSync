const CACHE_NAME = 'healthsync-shell-v4';
const BRAND_ASSETS = [
  '/manifest.json',
  '/logo192.png',
  '/logo512.png',
  '/images/healthsynclogo.png',
  '/images/estanciaseallogo.png',
];

async function getShellAssets(indexResponse) {
  const html = await indexResponse.clone().text();
  const assets = new Set();
  const tags = html.match(/<(?:script|link)\b[^>]*>/gi) || [];
  tags.forEach((tag) => {
    if (!/<script\b/i.test(tag) && !/\brel=["']stylesheet["']/i.test(tag)) return;
    const match = tag.match(/\b(?:src|href)=["']([^"']+)["']/i);
    if (!match) return;
    const url = new URL(match[1], self.location.origin);
    if (url.origin === self.location.origin && url.pathname.startsWith('/static/')) {
      assets.add(url.href);
    }
  });
  const manifestResponse = await fetch('/asset-manifest.json', { cache: 'reload' });
  if (!manifestResponse.ok) throw new Error('Unable to read the HealthSync asset manifest.');
  const manifest = await manifestResponse.json();
  Object.values(manifest.files || {}).forEach((asset) => {
    if (typeof asset !== 'string') return;
    const url = new URL(asset, self.location.origin);
    if (url.origin === self.location.origin &&
        url.pathname.startsWith('/static/') &&
        /\.(?:js|css)$/.test(url.pathname)) {
      assets.add(url.href);
    }
  });
  return Array.from(assets);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const indexResponse = await fetch('/index.html', { cache: 'reload' });
    if (!indexResponse.ok) throw new Error('Unable to cache the HealthSync app shell.');
    await cache.put('/index.html', indexResponse.clone());
    await cache.put('/', indexResponse.clone());
    await cache.addAll(await getShellAssets(indexResponse));
    await cache.addAll(BRAND_ASSETS);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => Promise.all(
      cacheNames
        .filter((cacheName) => cacheName.startsWith('healthsync-shell-') && cacheName !== CACHE_NAME)
        .map((cacheName) => caches.delete(cacheName))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        const cachedShell = await caches.match('/index.html') || await caches.match('/');
        if (cachedShell) return cachedShell;
        throw new Error('The HealthSync app shell is not available offline.');
      }
    })());
    return;
  }

  if (!url.pathname.startsWith('/static/') && !url.pathname.startsWith('/images/')) return;

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    return fetch(request);
  })());
});
