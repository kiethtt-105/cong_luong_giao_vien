const C = 'gv-shell-v195';
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const FILES = ['/', '/index.html', '/cal.html', '/up.html', '/profile.html', '/recon.html', '/login.html', '/settings.html', '/lop.html', '/oh.html', '/quick.html', '/countdown.html', '/admin/', '/shared/app.css', '/fonts/lexend-latin-wght-normal.woff2', '/fonts/lexend-vietnamese-wght-normal.woff2', '/shared/ui.js', '/shared/core.js', '/app/app.js', '/app/stage.js', '/app/lop.js', '/app/oh.js', '/app/login.js', '/app/settings.js', '/admin/insights.js', '/admin/emoji.js', '/img/logo.svg', '/manifest.json', '/favicon.png', '/favicon.ico', '/img/icons/icon-192.png', '/img/icons/icon-512.png', '/img/icons/apple-touch-icon.png', '/img/icons/maskable-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(c => Promise.all(FILES.map(f => c.add(new Request(f, { cache: 'reload' })).catch(() => {})))));
  self.skipWaiting();
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  const ks = await caches.keys();
  const old = ks.filter(k => k !== C);
  await Promise.all(old.map(k => caches.delete(k)));
  await clients.claim();
  if (old.length) (await self.clients.matchAll()).forEach(c => c.postMessage({ type: 'UPDATED' }));
})()));
const swr = (e, c) => c.match(e.request).then(hit => {
  const net = fetch(e.request).then(r => {
    if (r.ok || r.type === 'opaque') c.put(e.request, r.clone());
    return r;
  }).catch(() => hit);
  e.waitUntil(net.catch(() => {}));
  return hit || net;
});
const fresh = (e, c) => new Promise(resolve => {
  let done = false;
  const fallback = async () => (await c.match(e.request)) || (await c.match('/index.html'));
  const timer = setTimeout(async () => { const h = await c.match(e.request); if (h && !done) { done = true; resolve(h); } }, 2500);
  const net = fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) c.put(e.request, r.clone());
    clearTimeout(timer);
    if (!done) { done = true; resolve(r); }
  }).catch(async () => {
    clearTimeout(timer);
    if (done) return;
    done = true;
    resolve((await fallback()) || Response.error());
  });
  e.waitUntil(net);
});
const DEV = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const shell = (e, c) => c.match(e.request, { ignoreSearch: true }).then(hit => {
  const key = new URL(e.request.url); key.search = '';
  const net = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(key.href, r.clone()); return r; }).catch(() => null);
  e.waitUntil(net);
  return hit || net.then(r => r || c.match('/index.html') || Response.error());
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (FONT_HOSTS.includes(u.hostname)) return e.respondWith(caches.open(C).then(c => swr(e, c)));
  if (u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/_vercel/')) return;
  if (u.pathname.startsWith('/img/') || u.pathname.startsWith('/fonts/') || u.pathname.startsWith('/favicon')) return e.respondWith(caches.open(C).then(c => swr(e, c)));
  e.respondWith(caches.open(C).then(c => (DEV ? fresh(e, c) : shell(e, c))));
});