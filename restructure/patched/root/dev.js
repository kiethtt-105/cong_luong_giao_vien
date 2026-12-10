// Server chạy local, không cần Vercel. Dùng: node --watch dev.js  (Node 18.11 trở lên)
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'src');
const API = path.join(ROOT, 'api');
const PORT = Number(process.env.PORT) || 3000;

// Đọc .env.local (không cần thư viện dotenv)
try {
  for (const line of fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
} catch {
  console.warn('Không đọc được .env.local');
}
if (process.env.NODE_ENV === 'production') delete process.env.NODE_ENV; // tránh cookie Secure trên http

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8'
};

// Giống rewrites trong vercel.json: URL cũ -> file thật trong src/main/html và src/admin/html
const REWRITES = {
  '/': '/main/html/index.html',
  '/admin/': '/admin/html/index.html',
  '/admin/index.html': '/admin/html/index.html'
};
for (const n of ['index', 'cal', 'up', 'profile', 'recon', 'login', 'settings']) REWRITES['/' + n + '.html'] = '/main/html/' + n + '.html';

const notFound = res => { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('Not found'); };

async function runApi(req, res, u) {
  const name = u.pathname.slice(5).replace(/\/+$/, '');
  if (!/^[a-z0-9]+$/i.test(name)) return notFound(res); // chặn _lib, _sb, _mfa và đường dẫn lạ
  const file = path.join(API, name + '.js');
  if (!fs.existsSync(file)) return notFound(res);

  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  req.query = Object.fromEntries(u.searchParams);
  req.body = raw || undefined;
  if (raw && /json/.test(req.headers['content-type'] || '')) {
    try { req.body = JSON.parse(raw); } catch {}
  }
  res.status = c => { res.statusCode = c; return res; };
  res.json = o => { if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); return res; };

  try {
    await require(file)(req, res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.status(500).json({ ok: false, code: 'INTERNAL', error: 'Lỗi máy chủ' });
  }
}

function serveStatic(res, u) {
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { return notFound(res); }
  if (REWRITES[p]) p = REWRITES[p];
  else if (p.endsWith('/')) p += 'index.html';
  const file = path.join(SRC, p);
  if (!file.startsWith(SRC + path.sep)) { res.statusCode = 403; return res.end('Forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) return notFound(res);
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.end(buf);
  });
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname.startsWith('/api/')) return runApi(req, res, u);
  if (u.pathname === '/admin' || u.pathname === '/admin.html') { res.statusCode = 301; res.setHeader('Location', '/admin/'); return res.end(); }
  serveStatic(res, u);
}).listen(PORT, () => console.log('Local: http://localhost:' + PORT));
