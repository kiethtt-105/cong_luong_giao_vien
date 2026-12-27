// Server chạy local, không cần Vercel. Dùng: node --watch dev.js  (Node 18.11 trở lên)
const http = require('http');
const fs = require('fs');
const path = require('path');
const util = require('util');
const { AsyncLocalStorage } = require('async_hooks');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'src');
const API = path.join(ROOT, 'api');
const PORT = Number(process.env.PORT) || 3000;

// Đọc .env.local rồi .env (không cần thư viện dotenv)
let envFile = '';
for (const name of ['.env.local', '.env']) {
  let buf;
  try { buf = fs.readFileSync(path.join(ROOT, name)); } catch { continue; }
  // PowerShell hay lưu file dạng UTF-16
  const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8');
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    if (!process.env[m[1]]) process.env[m[1]] = v;
  }
  envFile = envFile || name;
}
const missing = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SESSION_SECRET', 'PASSWORD_PEPPER', 'TOTP_ENC_KEY'].filter(k => !process.env[k]);
if (!envFile) console.warn('⚠ Không thấy .env.local hoặc .env trong ' + ROOT);
if (missing.length) console.warn('⚠ Thiếu biến: ' + missing.join(', ') + ' → đăng nhập và lưu dữ liệu sẽ lỗi');
try { require.resolve('nodemailer'); } catch { console.warn('⚠ Chưa cài thư viện, chạy: npm install'); }
if (process.env.NODE_ENV === 'production') delete process.env.NODE_ENV; // tránh cookie Secure trên http

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8'
};

// URL gọn -> file thật. Cấu trúc hiện tại: src/app/*.html (trang giáo viên), src/admin/index.html (trang quản trị)
const REWRITES = {
  '/': '/app/index.html',
  '/admin': '/admin/index.html',
  '/admin/': '/admin/index.html'
};
for (const n of ['index', 'cal', 'up', 'profile', 'recon', 'login', 'settings', 'stats', 'lop', 'oh', 'quick', 'countdown']) REWRITES['/' + n + '.html'] = '/app/' + n + '.html';

const notFound = res => { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('Not found'); };

// ===== Log kiểu Vercel: mỗi request một dòng, log của request đó thụt vào ngay bên dưới =====
// Muốn xem cả file tĩnh (css, js, ảnh, font): đặt LOG_ALL=1
const store = new AsyncLocalStorage();
const paint = (c, t) => (process.stdout.isTTY ? '\x1b[' + c + 'm' + t + '\x1b[0m' : t);
const clock = () => new Date().toTimeString().slice(0, 8) + '.' + String(Date.now() % 1000).padStart(3, '0');
const raw = { log: console.log.bind(console), info: console.info.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) };

// Lỗi: chỉ in mã, thông báo và các dòng code của dự án (bỏ phần nội bộ của Node)
function brief(a) {
  if (!(a instanceof Error)) return typeof a === 'string' ? a : util.inspect(a, { breakLength: 120, depth: 3 });
  const at = String(a.stack || '').split('\n').filter(l => l.includes(ROOT) && !l.includes('node_modules')).slice(0, 3)
    .map(l => '  ' + l.trim().split(ROOT + path.sep).join(''));
  return [(a.status ? a.status + ' ' : '') + (a.code ? a.code + ': ' : a.name + ': ') + a.message, ...at].join('\n');
}
for (const level of Object.keys(raw)) {
  console[level] = (...args) => {
    const ctx = store.getStore();
    const text = args.map(brief).join(' ');
    if (ctx && !ctx.done) ctx.lines.push([level, text]);
    else raw[level](text);
  };
}
function logRequest(req, res, u, handle) {
  const ctx = { lines: [], done: false }, start = process.hrtime.bigint();
  let printed = false;
  const print = () => {
    if (printed) return;
    printed = true;
    ctx.done = true;
    const code = res.writableFinished ? res.statusCode : 499; // 499: trình duyệt ngắt trước khi trả xong
    const isApi = u.pathname.startsWith('/api/'), isPage = /(\/|\.html)$/.test(u.pathname);
    if (!isApi && !isPage && code < 400 && !process.env.LOG_ALL) return;
    const ms = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
    const action = (req.body && req.body.action) || u.searchParams.get('action');
    raw.log([paint(90, clock()), req.method.padEnd(6), paint(code >= 500 ? 31 : code >= 400 ? 33 : 32, code), u.pathname + (action ? paint(36, ' [' + action + ']') : ''), paint(90, ms + 'ms')].join('  '));
    for (const [level, text] of ctx.lines) raw.log(paint(level === 'error' ? 31 : level === 'warn' ? 33 : 90, text.replace(/^/gm, '              ')));
  };
  res.on('finish', print);
  res.on('close', print);
  return store.run(ctx, handle);
}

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

// Chạy local thì tắt cache của service worker để sửa code là thấy ngay
const DEV_SW = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.map(n => caches.delete(n)))).then(() => clients.claim())));`;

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

function route(req, res, u) {
  if (u.pathname.startsWith('/api/')) return runApi(req, res, u);
  if (u.pathname === '/sw.js') { res.setHeader('Content-Type', MIME['.js']); res.setHeader('Cache-Control', 'no-store'); return res.end(DEV_SW); }
  if (u.pathname.startsWith('/mail/')) { res.statusCode = 302; res.setHeader('Location', '/'); return res.end(); }
  if (u.pathname === '/admin' || u.pathname === '/admin.html') { res.statusCode = 301; res.setHeader('Location', '/admin/'); return res.end(); }
  serveStatic(res, u);
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  logRequest(req, res, u, () => route(req, res, u));
})
  .on('error', e => {
    console.error(e.code === 'EADDRINUSE' ? 'Cổng ' + PORT + ' đang bận. Tắt server cũ hoặc đặt PORT khác.' : e);
    process.exit(1);
  })
  .listen(PORT, () => console.log('Local: http://localhost:' + PORT + '  |  Admin: http://localhost:' + PORT + '/admin/'));