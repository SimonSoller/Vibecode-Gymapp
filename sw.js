// Offline cache. VERSION is a content hash of the precached files: `npm run stamp`.
const VERSION = '9aa1b567efa0';
const PREFIX = 'workout-tracker-';
const CACHE = PREFIX + VERSION;
const PRECACHE = [
  './',
  'index.html',
  'theme.js',
  'style.css',
  'app.js',
  'version.js',
  'types.js',
  'sessions.js',
  'shorten.js',
  'stats.js',
  'muscles.js',
  'links.js',
  'ui/dom.js',
  'ui/motion.js',
  'ui/parts.js',
  'ui/actions.js',
  'ui/ai.js',
  'ui/picker.js',
  'ui/plan.js',
  'ui/shorten.js',
  'ui/home.js',
  'ui/workout.js',
  'ui/history.js',
  'ui/data.js',
  'ui/stats.js',
  'ui/chart.js',
  'ui/body.js',
  'ui/figure.js',
  'ui/timer.js',
  'ui/share.js',
  'logic.js',
  'progression.js',
  'plan.js',
  'formats.js',
  'aireport.js',
  'advice.js',
  'gemini.js',
  'db.js',
  'nav.js',
  'demo-plan.json',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // 'reload' bypasses the HTTP cache, so a new version never precaches stale files.
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  // The origin is shared with other GitHub Pages projects: delete only our caches.
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith(PREFIX) && key !== CACHE)
    .map((key) => caches.delete(key)))));
});

// No automatic skipWaiting: the page decides when it is safe to switch versions.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(respond(request));
});

async function respond(request) {
  const cache = await caches.open(CACHE);
  const navigation = request.mode === 'navigate';
  const cached = await cache.match(request, { ignoreVary: true, ignoreSearch: navigation })
    ?? (navigation ? await cache.match('index.html', { ignoreVary: true }) : undefined);
  return cached ?? fetch(request);
}
