// Surfer's Blog Service Worker — 离线可读
// 策略：页面导航 = 网络优先；生产环境超过 3 秒没响应先回缓存，网络结果仍在后台写入缓存；离线时回缓存。
//       静态资源 = cache-first。
// 版本号由构建脚本按产物 hash 自动生成，内容一变就整体换新缓存，无需手动 bump。
const VERSION = '6be2bd0da85b'; // 构建后由 scripts/sw-version.mjs 注入 dist 内容 hash
const CACHE = `cache-${VERSION}`;
const NAV_TIMEOUT = 3000;
const putCache = (request, res) => {
  if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(request, copy)); }
  return res;
};

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 跨域（Waline 等）不缓存
  // dev 资源不缓存：/src/、/@vite/ 等模块路径无 hash，cache-first 会永远返回旧代码
  // （曾导致 View Transitions 修复不生效、主题导航后变暗的假象）
  if (url.pathname.startsWith('/src/') || url.pathname.includes('/@vite/') || url.pathname.includes('/@fs/') || url.pathname.includes('/@id/')) return;
  // 构建期生成但文件名不带 hash 的端点：新文章发布后内容会变，cache-first 会让老访客永远拿旧索引
  if (url.pathname === '/search-index.json' || url.pathname === '/rss.xml') return;

  // 页面导航：网络优先，生产环境超时回退缓存，离线回缓存
  if (request.mode === 'navigate') {
    // dev：localhost/127.0.0.1，或非标准端口（端口为空 = 默认端口 = 生产；80/443 之外 = dev server，含局域网 IP 真机调试）
    const port = self.location.port;
    const isDev = ['localhost', '127.0.0.1'].includes(self.location.hostname)
      || (port !== '' && !['80', '443'].includes(port));
    const network = fetch(request, { cache: 'no-store' }).then((res) => putCache(request, res));
    event.waitUntil(network.catch(() => {})); // 超时先回缓存后，网络结果仍要写入缓存
    event.respondWith((async () => {
      try {
        if (isDev) return await network; // dev 不设超时
        const winner = await Promise.race([network, new Promise((r) => setTimeout(r, NAV_TIMEOUT, 'timeout'))]);
        if (winner !== 'timeout') return winner;
        return (await caches.match(request)) || (await network); // 没有缓存就继续等网络
      } catch {
        return (await caches.match(request)) || Response.error(); // 离线回缓存
      }
    })());
    return;
  }

  // 静态资源：cache-first，未命中才拉取并缓存
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => putCache(request, res));
    }),
  );
});
