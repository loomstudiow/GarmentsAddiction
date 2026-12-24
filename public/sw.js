const CACHE_VERSION = '__GA_CACHE_VERSION__';
const CORE_CACHE_NAME = `garmentsaddiction-core-${CACHE_VERSION}`;
const MODELS_CACHE_NAME = `garmentsaddiction-models-${CACHE_VERSION}`;

const CORE_ASSETS = /*__GA_CORE_ASSETS_START__*/ [
  './',
  'index.html',
  'manifest.webmanifest',
  'favicon.svg',
  'pwa-icon-192.png',
  'pwa-icon-512.png',
  'garments/oversized_tee_landing.jpg',
  'garments/hoodie_landing.jpg',
  'garments/oversized_tee.png',
  'garments/oversized_tee_back.png',
  'garments/hoodie.png',
  'garments/hoodie_back.png'
] /*__GA_CORE_ASSETS_END__*/;

const MODEL_ASSETS = /*__GA_MODEL_ASSETS_START__*/ [
  'models/tshirt-static.glb',
  'models/tshirt-sizingtest.gltf',
  'models/tshirt-sizingtest.bin',
  'models/garmentsaddiction_hoodie.glb',
  'models/studio_env.hdr',
  'models/normaldetailsv2.jpg',
  'models/NormalFabric.png',
  'models/ao_tshirt_outside.jpg',
  'models/hoodie_diffuse.jpg',
  'models/hoodie_normal.jpg',
  'models/hoodie_roughness.jpg',
  'draco/gltf/draco_decoder.js',
  'draco/gltf/draco_decoder.wasm',
  'draco/gltf/draco_wasm_wrapper.js'
] /*__GA_MODEL_ASSETS_END__*/;

function resolveScopedUrl(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

async function broadcastToClients(payload) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  clients.forEach((client) => {
    try {
      client.postMessage(payload);
    } catch (e) {}
  });
}

let isPreCachingModels = false;

async function cacheAllModels() {
  if (isPreCachingModels) return;
  isPreCachingModels = true;

  try {
    const cache = await caches.open(MODELS_CACHE_NAME);
    const total = MODEL_ASSETS.length;
    let cached = 0;

    for (const relPath of MODEL_ASSETS) {
      const targetUrl = resolveScopedUrl(relPath);
      try {
        const existing = await cache.match(targetUrl);
        if (!existing) {
          const response = await fetch(targetUrl);
          if (response && response.ok) {
            await cache.put(targetUrl, response.clone());
          }
        }
      } catch (err) {
        // Continue caching remaining assets even if one fails on intermittent connection
      }
      cached += 1;
      await broadcastToClients({
        type: 'OFFLINE_CACHE_PROGRESS',
        cached,
        total,
        progress: Math.round((cached / Math.max(1, total)) * 100),
        ready: cached >= total
      });
    }
  } finally {
    isPreCachingModels = false;
  }
}

async function checkOfflineCacheStatus() {
  try {
    const cache = await caches.open(MODELS_CACHE_NAME);
    const total = MODEL_ASSETS.length;
    let cached = 0;
    for (const relPath of MODEL_ASSETS) {
      const match = await cache.match(resolveScopedUrl(relPath));
      if (match) cached += 1;
    }
    return {
      cached,
      total,
      progress: Math.round((cached / Math.max(1, total)) * 100),
      ready: cached >= total
    };
  } catch (e) {
    return { cached: 0, total: MODEL_ASSETS.length, progress: 0, ready: false };
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CORE_CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        CORE_ASSETS.map(async (relPath) => {
          const url = resolveScopedUrl(relPath);
          const response = await fetch(url, { cache: 'no-cache' });
          if (response && response.ok) {
            await cache.put(url, response);
          }
        })
      );
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => {
          if (
            key.startsWith('garmentsaddiction-') &&
            key !== CORE_CACHE_NAME &&
            key !== MODELS_CACHE_NAME
          ) {
            return caches.delete(key);
          }
          return Promise.resolve();
        })
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'CACHE_ALL_MODELS') {
    event.waitUntil(cacheAllModels());
  } else if (data.type === 'GET_OFFLINE_STATUS') {
    event.waitUntil(
      checkOfflineCacheStatus().then((status) =>
        broadcastToClients({ type: 'OFFLINE_CACHE_PROGRESS', ...status })
      )
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.headers.get('range')) return;

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/@vite/') || url.pathname.includes('/src/') || url.pathname.includes('/node_modules/')) {
    return;
  }

  // Navigation requests: Network-first with instant cached index.html fallback offline
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const coreCache = await caches.open(CORE_CACHE_NAME);
        const indexFallbackUrl = resolveScopedUrl('index.html');
        try {
          const networkResp = await fetch(request);
          if (networkResp && networkResp.ok) {
            coreCache.put(indexFallbackUrl, networkResp.clone()).catch(() => {});
          }
          return networkResp;
        } catch (err) {
          const cachedIndex =
            (await coreCache.match(request.url)) ||
            (await coreCache.match(indexFallbackUrl)) ||
            (await coreCache.match(resolveScopedUrl('./')));
          if (cachedIndex) return cachedIndex;
          throw err;
        }
      })()
    );
    return;
  }

  // Static assets, JS/CSS bundles, 3D models & textures: Cache-First for instant offline load
  const isModelAsset =
    url.pathname.includes('/models/') ||
    url.pathname.includes('/garments/') ||
    url.pathname.includes('/draco/');

  event.respondWith(
    (async () => {
      const targetCacheName = isModelAsset ? MODELS_CACHE_NAME : CORE_CACHE_NAME;
      const cache = await caches.open(targetCacheName);

      const cached =
        (await cache.match(request)) ||
        (await caches.match(request, { ignoreSearch: true }));
      if (cached) {
        return cached;
      }

      const networkResp = await fetch(request);
      if (networkResp && networkResp.ok && networkResp.status === 200) {
        cache.put(request, networkResp.clone()).catch(() => {});
      }
      return networkResp;
    })()
  );
});
