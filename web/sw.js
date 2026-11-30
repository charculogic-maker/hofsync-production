const CACHE_NAME = 'charculogic-v20261130-product-master-tenant-cache-v2';

const CACHE_SCHEMA = 'p0-mhd-erfasst-korrektur-oct2026';
/** Release – Remote Neu-Laden-Hinweis für Laden-iPhones (settings/appReload). */
const RELEASED_AT = '2026-11-05T14:20:00+01:00';

const CRITICAL_ASSETS = [
  '/',
  '/index.html',
  '/branding.js',
  '/dev-guards.js',
  '/tenant-db.js',
  '/style.css',
  '/avery-labels.css',
  '/libs/firebase-app.js',
  '/libs/firebase-auth.js',
  '/libs/firebase-firestore.js',
  '/libs/firebase-storage.js',
  '/app.js',
  '/app-version.js',
  '/remote-reload.js',
  '/app-check.js',
  '/firebase-config.js',
  '/firebase-init.js',
  '/firebase-functions.js',
  '/firebase-emulator.js',
  '/teamboard.js',
  '/team-tab.js',
  '/team-config.js',
  '/quick-alert.js',
  '/team-notify.js',
  '/customer-orders.js',
  '/order-packlist.js',
  '/order-print.css',
  '/auth.js',
  '/auth-errors.js',
  '/scanner.js',
  '/barcode-normalize.js',
  '/mhd.js',
  '/mhd-sla.js',
  '/mhd-record-meta.js',
  '/mhd-date-guard.js',
  '/receiving.js',
  '/receiving-finalize.js',
  '/mhd-monitor-filter.js',
  '/mhd-rabatt.js',
  '/discount-matrix.js',
  '/discount-matrix-ui.js',
  '/retter-box.js',
  '/date-input.js',
  '/delivery-upload.js',
  '/catalog-ean.js',
  '/haccp.js',
  '/tenant-presets.js',
  '/production.js',
  '/avery-labels.js',
  '/rezepte.js',
  '/recipes-counter.js',
  '/production-datasheet.js',
  '/beffe_calc.js',
  '/domain-core.js',
  '/cuts.js',
  '/sync.js',
  '/traceability.js',
  '/tenant-modules.js',
  '/dev-dashboard.js',
  '/csv-product-importer.js',
  '/dev-dashboard-haccp.js',
  '/dev-dashboard-haccp-floorplan.js',
  '/fast-onboarding.js',
  '/admin-tenant-models.js',
  '/tenant-admin-auth.js',
];

const SCANNER_LIBS = [
  '/libs/zxing-browser.min.js',
  '/libs/quagga2.min.js',
  '/libs/html5-qrcode.min.js',
  '/libs/webrtc-adapter.min.js',
];

const OPTIONAL_ASSETS = [
  '/manifest.json',
  '/vpe-master.csv',
  '/data/beffe_data.json',
];

const BYPASS_PATTERNS = [
  /firebasejs/,
  /firestore/,
  /googleapis\.com/,
  /script\.google\.com/,
  /firebaseio\.com/,
  /cloudfunctions\.net/,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(CRITICAL_ASSETS);

      for (const asset of SCANNER_LIBS) {
        try {
          await cache.add(asset);
        } catch (err) {
          console.warn(`[SW] Scanner-Lib optional nicht gecacht: ${asset}`, err);
        }
      }

      for (const asset of OPTIONAL_ASSETS) {
        try {
          await cache.add(asset);
        } catch (err) {
          console.warn(`[SW] Optionales Asset nicht gecacht: ${asset}`, err);
        }
      }

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => {
            console.info(`[SW] Veralteten Cache entfernt: ${key}`);
            return caches.delete(key);
          })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'GET_SW_VERSION') {
    event.source?.postMessage({
      type: 'SW_VERSION',
      cacheName: CACHE_NAME,
      cacheSchema: CACHE_SCHEMA,
      releasedAt: RELEASED_AT,
    });
  }

  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }

  if (event.data?.type === 'CLEAR_APP_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
    );
  }

  if (event.data?.type === 'SHOW_NOTIFICATION') {
    const payload = event.data.payload || {};
    const title = payload.title || 'CharcuLogic Team';
    const options = {
      body: payload.body || '',
      tag: payload.tag || 'team-entry',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: payload.url || '/' },
    };
    event.waitUntil(self.registration.showNotification(title, options));
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((c) => c.url && 'focus' in c);
      if (existing) return existing.focus();
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
      return undefined;
    }),
  );
});

const OFFLINE_FALLBACK_HTML = [
  '<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">',
  '<title>HofSync</title>',
  '<style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:system-ui,-apple-system,sans-serif;',
  'display:flex;align-items:center;justify-content:center;min-height:100vh;background:#1a1a2e;color:#e0e0e0;',
  'text-align:center;padding:24px}div{max-width:440px}h1{font-size:1.4rem;margin-bottom:12px}',
  'p{font-size:1rem;opacity:.8;margin-bottom:20px}button{padding:14px 28px;font-size:1rem;',
  'border:none;border-radius:8px;background:#4361ee;color:#fff;cursor:pointer;-webkit-tap-highlight-color:transparent}',
  '</style></head><body><div>',
  '<h1>HofSync wird aktualisiert&hellip;</h1>',
  '<p>Die App konnte nicht aus dem Cache geladen werden. Bitte kurz warten und erneut versuchen.</p>',
  '<button onclick="location.reload()">Neu laden</button>',
  '</div></body></html>',
].join('');

async function findCachedIndexHtml(primaryRequest) {
  const direct = await caches.match(primaryRequest);
  if (direct) return direct;

  const relativeHit = await caches.match('./index.html');
  if (relativeHit) return relativeHit;

  const absoluteHit = await caches.match('/index.html', { ignoreSearch: true });
  if (absoluteHit) return absoluteHit;

  const allKeys = await caches.keys();
  for (const name of allKeys) {
    const cache = await caches.open(name);
    const keys = await cache.keys();
    const htmlKey = keys.find((r) => {
      const p = new URL(r.url).pathname;
      return p === '/' || p.endsWith('/index.html');
    });
    if (htmlKey) {
      const hit = await cache.match(htmlKey);
      if (hit) return hit;
    }
  }

  return null;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  if (BYPASS_PATTERNS.some((rx) => rx.test(request.url))) return;

  const url = new URL(request.url);
  const pathname = url.pathname;
  const isOwnOrigin = url.origin === self.location.origin;

  const isSpaShellPath = pathname === '/dev-dashboard'
    || pathname.endsWith('/dev-dashboard')
    || pathname.endsWith('/dev-dashboard/');

  const isStaticAsset = isOwnOrigin && (
    pathname.endsWith('/index.html')
    || pathname.endsWith('.css')
    || pathname.endsWith('.js')
    || pathname.endsWith('/manifest.json')
    || pathname.endsWith('/vpe-master.csv')
    || pathname.endsWith('/data/beffe_data.json')
    || pathname.includes('/libs/')
    || pathname.endsWith('/')
  );

  // Eigenständige HTML-Seiten (Portal, Datenschutz, …) nie durch die PWA-Shell ersetzen.
  const isStandaloneHtmlDoc = pathname.endsWith('.html')
    && pathname !== '/index.html'
    && !pathname.endsWith('/index.html');

  // SPA-Shell: /dev-dashboard muss immer index.html liefern (auch ohne navigate-Mode).
  const isNavigation = request.mode === 'navigate'
    || pathname.endsWith('/')
    || pathname.endsWith('/index.html')
    || isSpaShellPath;

  if (isOwnOrigin && isStandaloneHtmlDoc) {
    // bestellen.html / Datenschutz etc. network-first – nicht durch PWA-Shell ersetzen.
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache));
          }
          return networkResponse;
        })
        .catch(() => caches.match(request).then((cached) => cached || fetch(request)))
    );
    return;
  }

  if (isNavigation && isOwnOrigin) {
    // Immer die App-Shell (index.html) laden — nie eine leere /dev-dashboard-Antwort cachen.
    const shellRequest = new Request('/index.html', {
      headers: request.headers,
      mode: 'same-origin',
      credentials: request.credentials,
      redirect: 'follow',
    });

    event.respondWith(
      fetch(shellRequest)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const responseToCache = networkResponse.clone();
            const responseToCacheRoot = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put('/index.html', responseToCache);
              cache.put('/', responseToCacheRoot);
            });
          }
          return networkResponse;
        })
        .catch(() => findCachedIndexHtml(shellRequest))
        .then((response) => {
          if (response) return response;
          return new Response(OFFLINE_FALLBACK_HTML, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        })
    );
    return;
  }

  // Kern-JS: Network-first, kein stale Cache bei Direct-Nav zu /dev-dashboard.
  const isCoreModule = isOwnOrigin && (
    pathname.endsWith('/app.js')
    || pathname.endsWith('/dev-dashboard.js')
    || pathname.endsWith('/tenant-admin-auth.js')
    || pathname.endsWith('/auth.js')
    || pathname.endsWith('/auth-errors.js')
    || pathname.endsWith('/sw.js')
    || pathname.endsWith('/sync.js')
    || pathname.endsWith('/mhd.js')
    || pathname.endsWith('/mhd-sla.js')
    || pathname.endsWith('/mhd-record-meta.js')
    || pathname.endsWith('/mhd-date-guard.js')
    || pathname.endsWith('/receiving.js')
    || pathname.endsWith('/receiving-finalize.js')
    || pathname.endsWith('/delivery-upload.js')
    || pathname.endsWith('/catalog-ean.js')
    || pathname.endsWith('/scanner.js')
    || pathname.endsWith('/tenant-db.js')
  );
  if (isCoreModule) {
    const cleanRequest = new Request(url.pathname, {
      headers: request.headers,
      mode: request.mode,
      credentials: request.credentials,
      redirect: request.redirect,
    });
    event.respondWith(
      fetch(cleanRequest, { cache: 'no-store' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(cleanRequest, responseToCache));
          }
          return networkResponse;
        })
        .catch(() => caches.match(cleanRequest))
    );
    return;
  }

  if (isStaticAsset) {
    const cleanRequest = new Request(url.pathname + url.hash, {
      headers: request.headers,
      mode: request.mode,
      credentials: request.credentials,
      redirect: request.redirect,
    });

    event.respondWith(
      fetch(cleanRequest).then((networkResponse) => {
        if (networkResponse && networkResponse.ok) {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(cleanRequest, responseToCache));
        }
        return networkResponse;
      }).catch(() =>
        caches.match(cleanRequest).then((cached) => {
          if (cached) return cached;
          return fetch(cleanRequest).then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(cleanRequest, responseToCache));
          }
          return networkResponse;
          }).catch(() => caches.match(cleanRequest));
        })
      )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request))
  );
});



