/* 由构建生成。首次打开即缓存整个应用与内置数据包，之后完全离线可用。 */
const VERSION = '__VERSION__';
const FILES = __FILES__;
// 前缀沿用更名前的 cominavi:，新版才能清掉旧版留下的缓存
const PREFIX = `cominavi:${new URL(self.registration.scope).pathname}:`;
const CACHE = PREFIX + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (e) => { if (e.data === 'skip-waiting') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    // 只接管应用自己的首页；同一网站下的其它页面（例如 /editor/）照常走网络
    if (req.mode === 'navigate' && url.pathname === new URL(self.registration.scope).pathname) { const page = await cache.match('index.html'); if (page) return page; }
    return fetch(req);
  })());
});
