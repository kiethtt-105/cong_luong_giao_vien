const crypto = require('crypto');

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const bad = msg => new HttpError(400, 'BAD_REQUEST', msg);
const q = encodeURIComponent;
const missing = e => !!e && (['42703', '42P01', 'PGRST204', 'PGRST205'].includes(e.pg) || /does not exist|Could not find/i.test(e.detail || ''));

const COOKIE_NAME = 'gv_session';
const CFG_KEYS = ['maLms', 'hoTen', 'username', 'emailMindx', 'emailCaNhan', 'chiNhanh', 'khoi', 'viTri', 'ngayVao', 'maHr', 'rank', 'rankHistory'];
const CFG_MAX = { rankHistory: 4000 };
const REQUIRE_BASE = false;

const DEFAULTS = {
  REGISTER_ENABLED: true,
  SESSION_DAYS: 30,
  LOGIN_MAX_FAILS: 5,
  LOGIN_WINDOW_MIN: 15,
  MAX_BATCH: 200,
  TRASH_DAYS: 30,
  ACCOUNT_TRASH_DAYS: 30,
  LOG_DAYS: 180,
  MAIL_USER_OPTOUT: true,
  MAIL_OFF: []
};
const cfg = { ...DEFAULTS };
let cfgAt = 0;

function applySettings(rows) {
  const m = {};
  rows.forEach(r => { m[r.key] = String(r.value == null ? '' : r.value).trim(); });
  const n = k => {
    const v = Math.floor(Number(m[k]));
    return v > 0 ? v : DEFAULTS[k];
  };
  cfg.REGISTER_ENABLED = m.REGISTER_ENABLED ? m.REGISTER_ENABLED.toUpperCase() !== 'FALSE' : DEFAULTS.REGISTER_ENABLED;
  ['SESSION_DAYS', 'LOGIN_MAX_FAILS', 'LOGIN_WINDOW_MIN', 'MAX_BATCH', 'TRASH_DAYS', 'ACCOUNT_TRASH_DAYS', 'LOG_DAYS'].forEach(k => { cfg[k] = n(k); });
  // Email: người dùng có được tự tắt loại mail tùy chọn không; danh sách loại mail tùy chọn admin tắt cho toàn hệ thống
  cfg.MAIL_USER_OPTOUT = m.MAIL_USER_OPTOUT ? m.MAIL_USER_OPTOUT.toUpperCase() !== 'FALSE' : DEFAULTS.MAIL_USER_OPTOUT;
  cfg.MAIL_OFF = m.MAIL_OFF ? m.MAIL_OFF.split(',').map(x => x.trim()).filter(Boolean) : [];
}

let cfgOk = false, cfgJob = null, cfgSeq = 0, cfgApplied = 0;
const settingsReady = () => cfgOk;

function loadSettings(force) {
  if (!force) {
    if (cfgOk && Date.now() - cfgAt < 30000) return Promise.resolve(cfg);
    if (cfgJob) return cfgJob;
  }
  const seq = ++cfgSeq;
  const job = (async () => {
    try {
      const rows = await sb('GET', 'app_settings?select=key,value');
      if (seq > cfgApplied) {
        applySettings(rows);
        cfgApplied = seq;
        cfgAt = Date.now();
        cfgOk = true;
      }
    } catch (e) {
      console.error('[settings]', e.detail || e.message);
    }
    return cfg;
  })().finally(() => { if (cfgJob === job) cfgJob = null; });
  cfgJob = job;
  return job;
}

const sessionMs = () => cfg.SESSION_DAYS * 86400000;

function getEnv() {
  const { SESSION_SECRET, PASSWORD_PEPPER } = process.env;
  if (!SESSION_SECRET || !PASSWORD_PEPPER) {
    throw new HttpError(500, 'MISSING_ENV', 'Thiếu biến môi trường (SESSION_SECRET, PASSWORD_PEPPER)');
  }
  return { SESSION_SECRET, PASSWORD_PEPPER };
}

function conf() {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\/[a-z0-9]{10,40}\.supabase\.co$/.test(url) || !key) {
    throw new HttpError(500, 'MISSING_ENV', 'Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY');
  }
  return { url, key };
}

async function sb(method, path, opts = {}) {
  const { url, key } = conf();
  const headers = { apikey: key };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const pref = [opts.prefer, opts.count ? 'count=exact' : ''].filter(Boolean).join(',');
  if (pref) headers.Prefer = pref;
  let r;
  try {
    r = await fetch(url + '/rest/v1/' + path, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(8000)
    });
  } catch (e) {
    throw new HttpError(502, 'SUPABASE_UNREACHABLE', e && e.name === 'TimeoutError' ? 'Supabase phản hồi quá chậm' : 'Không gọi được Supabase');
  }
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!r.ok) {
    const e = new HttpError(502, 'SUPABASE_ERROR', 'Lỗi Supabase');
    e.pg = json && json.code ? String(json.code) : '';
    e.detail = json && json.message ? String(json.message) : text.slice(0, 200);
    if (/^2[23]/.test(e.pg)) { e.status = 400; e.code = 'BAD_DATA'; e.message = 'Dữ liệu không được cơ sở dữ liệu chấp nhận'; console.error('[db]', e.pg, e.detail); }
    throw e;
  }
  if (opts.count && Array.isArray(json)) {
    const m = /\/(\d+)$/.exec(r.headers.get('content-range') || '');
    json.total = m ? Number(m[1]) : json.length;
  }
  return json;
}

async function getAll(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const page = await sb('GET', path + '&limit=1000&offset=' + from);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

const hmac = data => crypto.createHmac('sha256', getEnv().SESSION_SECRET).update(data).digest('base64url');

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + hmac(body);
}

function verify(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(hmac(body));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let p;
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    return null;
  }
  if (!p || !p.sid || !p.uid || !p.exp || p.exp <= Date.now()) return null;
  return p;
}

function readCookie(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE_NAME) return part.slice(i + 1).trim();
  }
  return '';
}

function writeCookie(req, res, token, maxAgeSec) {
  const parts = [`${COOKIE_NAME}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (maxAgeSec !== null) parts.push(`Max-Age=${maxAgeSec}`);
  const https = String(req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https';
  if (https || process.env.NODE_ENV === 'production') parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

const fresh = (sid, uid, iat, now = Date.now()) => ({ sid, uid, iat, exp: now + sessionMs() });
const CACHE_MS = 30000;
const TOUCH_MS = 600000;
const sessions = (() => {
  const cache = new Map();
  const seen = new Map();
  const gone = () => new HttpError(401, 'SESSION_EXPIRED', 'Phiên đăng nhập đã bị thu hồi');

  const meta = req => {
    const h = (req && req.headers) || {};
    const dec = v => { try { return decodeURIComponent(v); } catch { return v; } };
    return {
      ua: String(h['user-agent'] || '').slice(0, 200),
      geo: [h['x-vercel-ip-city'], h['x-vercel-ip-country-region'], h['x-vercel-ip-country']].filter(Boolean).map(dec).join(', ').slice(0, 120)
    };
  };
  const row = (req, p, now) => ({
    sid: p.sid, user_id: p.uid, ...meta(req),
    started_at: new Date(p.iat || now).toISOString(),
    last_seen_at: new Date(now).toISOString(),
    expires_at: new Date(now + sessionMs()).toISOString()
  });
  const insert = (req, p, now) => sb('POST', 'user_sessions?on_conflict=sid', { body: row(req, p, now), prefer: 'resolution=ignore-duplicates,return=minimal' });

  async function add(req, p) {
    seen.set(p.sid, Date.now());
    try { await insert(req, p, Date.now()); }
    catch (e) { console.error('[user_sessions]', e.detail || e.message); }
  }

  async function touch(req, p, exists) {
    const now = Date.now();
    if (now - (seen.get(p.sid) || 0) < TOUCH_MS) return;
    if (seen.size > 1000) seen.clear();
    seen.set(p.sid, now);
    try {
      if (!exists) await insert(req, p, now);
      else await sb('PATCH', 'user_sessions?sid=eq.' + q(p.sid) + '&revoked_at=is.null', {
        body: { last_seen_at: new Date(now).toISOString(), expires_at: new Date(now + sessionMs()).toISOString() }, prefer: 'return=minimal'
      });
    } catch (e) { console.error('[user_sessions]', e.detail || e.message); }
  }

  async function check(req, p) {
    const hit = cache.get(p.sid);
    if (hit && Date.now() - hit.at < CACHE_MS) return;
    const [acc, ses] = await Promise.all([
      sb('GET', 'accounts?select=sessions_valid_after,sessions_keep_sid,status&user_id=eq.' + q(p.uid)),
      sb('GET', 'user_sessions?select=revoked_at&sid=eq.' + q(p.sid))
    ]);
    const a = acc[0];
    if (!a || a.status !== 'ACTIVE') throw gone();
    const cut = a.sessions_valid_after ? Date.parse(a.sessions_valid_after) : 0;
    if (cut && (p.iat || 0) < cut && a.sessions_keep_sid !== p.sid) throw gone();
    if (ses[0] && ses[0].revoked_at) throw gone();
    if (cache.size > 1000) cache.clear();
    cache.set(p.sid, { at: Date.now(), uid: p.uid });
    await touch(req, p, !!ses[0]);
  }

  const forget = uid => { for (const [sid, v] of cache) if (v.uid === uid) cache.delete(sid); };

  async function list(uid, currentSid) {
    const [acc, rows] = await Promise.all([
      sb('GET', 'accounts?select=sessions_valid_after,sessions_keep_sid&user_id=eq.' + q(uid)),
      sb('GET', 'user_sessions?select=sid,ua,geo,started_at,last_seen_at&user_id=eq.' + q(uid) +
        '&revoked_at=is.null&expires_at=gt.' + q(new Date().toISOString()) + '&order=last_seen_at.desc&limit=100')
    ]);
    const a = acc[0] || {};
    const cut = a.sessions_valid_after ? Date.parse(a.sessions_valid_after) : 0;
    return rows.filter(r => !cut || Date.parse(r.started_at) >= cut || r.sid === a.sessions_keep_sid)
      .map(r => ({ id: r.sid, ua: r.ua || '', geo: r.geo || '', startedAt: r.started_at, lastSeenAt: r.last_seen_at, current: r.sid === currentSid }));
  }

  async function revokeOne(uid, sid) {
    const got = await sb('PATCH', 'user_sessions?select=sid&user_id=eq.' + q(uid) + '&sid=eq.' + q(sid) + '&revoked_at=is.null',
      { body: { revoked_at: new Date().toISOString() }, prefer: 'return=representation' });
    cache.delete(sid);
    return got.length;
  }

  async function revokeAll(uid, keepSid = '') {
    const at = new Date().toISOString();
    const got = await sb('PATCH', 'accounts?select=user_id&user_id=eq.' + q(uid),
      { body: { sessions_valid_after: at, sessions_keep_sid: keepSid || null }, prefer: 'return=representation' });
    if (!got.length) throw new HttpError(400, 'BAD_REQUEST', 'Tài khoản không tồn tại');
    await sb('PATCH', 'user_sessions?user_id=eq.' + q(uid) + '&revoked_at=is.null' + (keepSid ? '&sid=neq.' + q(keepSid) : ''),
      { body: { revoked_at: at }, prefer: 'return=minimal' });
    forget(uid);
    return true;
  }

  async function close(req, p) {
    cache.delete(p.sid);
    try {
      await insert(req, p, Date.now());
      await sb('PATCH', 'user_sessions?sid=eq.' + q(p.sid) + '&user_id=eq.' + q(p.uid), { body: { revoked_at: new Date().toISOString() }, prefer: 'return=minimal' });
    } catch (e) { console.error('[user_sessions]', e.detail || e.message); }
  }

  return { add, check, list, revokeOne, revokeAll, close, forget };
})();

const session = {
  async start(req, res, uid) {
    const s = fresh(crypto.randomBytes(16).toString('hex'), uid, Date.now());
    await sessions.add(req, s);
    writeCookie(req, res, sign(s), Math.floor(sessionMs() / 1000));
    return s;
  },
  async require(req, res) {
    const p = verify(readCookie(req));
    if (!p) throw new HttpError(401, 'SESSION_EXPIRED', 'Phiên đăng nhập đã hết hạn');
    await sessions.check(req, p);
    const next = fresh(p.sid, p.uid, p.iat || 0);
    if (res) writeCookie(req, res, sign(next), Math.floor(sessionMs() / 1000));
    return next;
  },
  async end(req, res) {
    const p = verify(readCookie(req));
    if (p) await sessions.close(req, p);
    writeCookie(req, res, '', 0);
  }
};

const keyOf = req => String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || 'unknown').split(',')[0].trim();

function makeLimiter() {
  const hits = new Map();
  const max = () => cfg.LOGIN_MAX_FAILS;
  const win = () => cfg.LOGIN_WINDOW_MIN * 60000;
  return {
    check(req) {
      const h = hits.get(keyOf(req));
      if (h && h.n >= max() && Date.now() - h.first < win()) {
        const mins = Math.ceil((win() - (Date.now() - h.first)) / 60000);
        throw new HttpError(429, 'TOO_MANY_ATTEMPTS', `Nhập sai quá nhiều lần, thử lại sau ${mins} phút`);
      }
    },
    fail(req) {
      const k = keyOf(req);
      const now = Date.now();
      const h = hits.get(k);
      if (!h || now - h.first >= win()) hits.set(k, { n: 1, first: now });
      else h.n++;
      if (hits.size > 500) for (const [kk, v] of hits) if (now - v.first >= win()) hits.delete(kk);
    },
    reset: req => hits.delete(keyOf(req))
  };
}

const limiter = makeLimiter();
const regLimiter = makeLimiter();

const pepper = pw => crypto.createHmac('sha256', getEnv().PASSWORD_PEPPER).update(String(pw)).digest();
const scrypt = (buf, salt) => new Promise((resolve, reject) => {
  crypto.scrypt(buf, salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? reject(e) : resolve(k)));
});
const DUMMY_SALT = Buffer.alloc(16);

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pepper(pw), salt);
  return 'scrypt$' + salt.toString('base64url') + '$' + key.toString('base64url');
}

async function checkPassword(pw, stored) {
  const [alg, s, k] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !s || !k) {
    await scrypt(pepper(pw), DUMMY_SALT);
    return false;
  }
  const key = await scrypt(pepper(pw), Buffer.from(s, 'base64url'));
  const want = Buffer.from(k, 'base64url');
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}

function readBody(req) {
  let b = req.body;
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch {
      throw new HttpError(400, 'BAD_JSON', 'JSON không hợp lệ');
    }
  }
  return b && typeof b === 'object' && !Array.isArray(b) ? b : {};
}

function route(methods, handler, opts = {}) {
  const needAuth = opts.auth !== false;
  return async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!methods.includes(req.method)) {
        res.setHeader('Allow', methods.join(', '));
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Phương thức không được hỗ trợ');
      }
      await loadSettings();
      if (needAuth) req.session = await session.require(req, res);
      const data = await handler(req, res);
      res.status(200).json({ ok: true, data });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      res.status(status).json({
        ok: false,
        code: e.code || 'INTERNAL',
        error: e.status ? e.message : 'Lỗi máy chủ'
      });
    }
  };
}

function logVisit(req, uid, result) {
  const h = (req && req.headers) || {};
  const dec = v => { try { return decodeURIComponent(v); } catch { return v; } };
  const geo = [h['x-vercel-ip-city'], h['x-vercel-ip-country-region'], h['x-vercel-ip-country']].filter(Boolean).map(dec).join(', ').slice(0, 120);
  return sb('POST', 'visit_log', {
    body: { at: new Date().toISOString(), user_id: String(uid || '').trim().toLowerCase().slice(0, 40), result, geo, ua: String(h['user-agent'] || '').slice(0, 200) },
    prefer: 'return=minimal'
  }).catch(e => console.error('[visit_log]', e.detail || e.message));
}

const seenAt = new Map();
async function touchSeen(uid) {
  const now = Date.now();
  const last = seenAt.get(uid);
  if (last && now - last < 600000) return;
  if (seenAt.size > 500) seenAt.clear();
  seenAt.set(uid, now);
  try {
    await sb('PATCH', 'accounts?user_id=eq.' + encodeURIComponent(uid), { body: { last_seen_at: new Date(now).toISOString() }, prefer: 'return=minimal' });
  } catch (e) {
    console.error('[last_seen_at]', e.detail || e.message);
  }
}

const str = (v, max = 300) => String(v == null ? '' : v).trim().slice(0, max);
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const HHMM = /^\d{2}:\d{2}$/;

function parseYear(v) {
  const y = String(v || '').trim();
  return /^\d{4}$/.test(y) ? y : '';
}

function cleanRow(r, canCancel) {
  if (!r || typeof r !== 'object') throw bad('Thiếu dữ liệu ca');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str(r.date))) throw bad('Ngày không hợp lệ');
  if (!str(r.type)) throw bad('Thiếu loại trực');
  const start = str(r.start, 5);
  const end = str(r.end, 5);
  const cancel = canCancel(r.type) && (r.cancel === true || String(r.cancel).toLowerCase() === 'true');
  return {
    id: str(r.id, 40),
    base: str(r.updatedAt || r.base, 40),
    date: str(r.date),
    type: str(r.type, 40),
    bu: str(r.bu, 40),
    shift: str(r.shift, 60),
    start: HHMM.test(start) ? start : '',
    end: HHMM.test(end) ? end : '',
    salary: Math.max(0, num(r.salary)),
    link: str(r.link, 500),
    classCode: str(r.classCode, 40),
    pct: r.pct === '' || r.pct == null ? '' : num(r.pct),
    note: str(r.note, 1000),
    students: cancel ? 0 : Math.min(50, Math.max(0, Math.floor(num(r.students)))),
    checkouts: Array.isArray(r.checkouts) ? r.checkouts.slice(0, 50) : [],
    cancel,
    check: r.check === true
  };
}

const asList = (v, what) => {
  if (!Array.isArray(v) || !v.length) throw bad('Thiếu ' + what);
  if (v.length > cfg.MAX_BATCH) throw bad(`Tối đa ${cfg.MAX_BATCH} ca mỗi lần`);
  return v;
};

const cleanRows = (v, rules) => {
  const canCancel = t => !rules || !rules.length || isTrialCfg(payAt(rules, t));
  return asList(v, 'dữ liệu ca').map(r => cleanRow(r, canCancel));
};

const cleanIds = v => {
  const ids = [...new Set(asList(v, 'id ca').map(x => str(x, 40)).filter(Boolean))];
  if (!ids.length) throw bad('Thiếu id ca');
  return ids;
};

function cleanConfig(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw bad('Thiếu dữ liệu hồ sơ');
  const out = {};
  CFG_KEYS.forEach(k => {
    if (k in c) out[k] = str(c[k], CFG_MAX[k] || 200);
  });
  return out;
}

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_STRICT = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const up = v => String(v == null ? '' : v).trim().toUpperCase();
const newId = () => 'c' + crypto.randomBytes(6).toString('hex');

// Công thức lương đọc từ bảng catalog_pay_rules (giống payOf / trialPay trong src/app/app.js)
const typeKey = t => up(String(t == null ? '' : t).normalize('NFC'));

// FIXED = trực cố định: giá cố định trong code (giống FIXED_PAY trong src/app/app.js)
const FIXED_PAY = { mode: 'students', base: 80000, perStudent: 30000, cap: 300000, cancel: 50000 };

function payAt(rules, type, date) {
  if (['FIXED', 'CỐ ĐỊNH'].includes(typeKey(type))) return FIXED_PAY;
  const list = (rules || []).filter(x => typeKey(x.type) === typeKey(type)).sort((a, b) => String(a.from).localeCompare(String(b.from)));
  let hit = list[0];
  for (const x of list) if (!date || x.from <= date) hit = x;
  return hit ? hit.config : {};
}

const isTrialCfg = c => (c.mode === 'students' && Number.isFinite(Number(c.base))) || (c.mode === 'tiers' && !!c.tiers);

function trialPay(c, students, cancel) {
  if (cancel) return Number(c.cancel) || 0;
  const n = Math.max(0, Math.floor(Number(students) || 0));
  if (c.mode === 'tiers') return Object.keys(c.tiers).map(Number).sort((a, b) => a - b).reduce((v, k) => (n >= k ? Number(c.tiers[k]) || 0 : v), 0);
  const v = (Number(c.base) || 0) + n * (Number(c.perStudent) || 0);
  return Number(c.cap) > 0 ? Math.min(v, Number(c.cap)) : v;
}

function calcSalary(r, rules, rate, hours) {
  const c = payAt(rules, r.type, r.date);
  if (isTrialCfg(c)) return trialPay(c, r.students, r.cancel === true);
  const st = r.cancel === true ? 0 : Math.max(0, Math.floor(Number(r.students) || 0));
  const pct = c.mode === 'pct' ? (st > c.moreThan ? c.fullPct : c.partialPct) / 100 : 1;
  return Math.round((Number(rate) || 0) * (Number(hours) || 0) * pct);
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

const fromDb = r => ({
  id: r.id,
  user: r.user_id,
  date: r.date,
  type: r.type || '',
  bu: r.bu || '',
  shift: r.shift || '',
  time: r.start_time && r.end_time ? r.start_time + ' - ' + r.end_time : '',
  start: r.start_time || '',
  end: r.end_time || '',
  salary: Number(r.salary) || 0,
  link: r.link || '',
  pct: r.pct == null ? '' : Number(r.pct),
  note: r.note || '',
  classCode: r.class_code || '',
  students: Number(r.students) || 0,
  checkouts: Array.isArray(r.checkouts) ? r.checkouts : [],
  cancel: r.cancel === true,
  check: r.checked === true,
  updatedAt: r.updated_at || ''
});

const CO_STATUS = ['WAITING', 'PASSED', 'FAIL', 'CANCELED'];
const CO_KEYS = ['title', 'createdAt', 'candidate', 'course', 'link', 'note', 'crm', 'tps', 'consultant', 'lms', 'done', 'stuClass', 'lesson', 'present'];
const coClean = v => {
  const t = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const a = (Array.isArray(v) ? v : []).slice(0, 50).map(x => {
    x = x || {};
    const st = t(x.status, 20).toUpperCase();
    return {
      title: t(x.title, 200), createdAt: t(x.createdAt, 32), candidate: t(x.candidate, 100), course: t(x.course, 60),
      status: CO_STATUS.includes(st) ? st : 'WAITING',
      link: t(x.link, 500), note: t(x.note, 1000), crm: t(x.crm, 500), tps: t(x.tps, 500),
      consultant: t(x.consultant, 100), stuClass: t(x.stuClass, 40), lesson: t(x.lesson, 60), present: x.present === true, done: x.done === true && !!t(x.link, 500), lms: x.lms === true && !(x.done === true && !!t(x.link, 500))
    };
  });
  while (a.length && !CO_KEYS.some(k => a[a.length - 1][k]) && a[a.length - 1].status === 'WAITING') a.pop();
  return a;
};

const toDb = (r, uid, id) => ({
  id,
  user_id: uid,
  date: r.date,
  type: String(r.type || '').trim(),
  bu: String(r.bu || '').trim(),
  shift: String(r.shift || '').trim(),
  start_time: String(r.start || ''),
  end_time: String(r.end || ''),
  salary: Math.max(0, Number(r.salary) || 0),
  link: String(r.link || ''),
  pct: r.pct === '' || r.pct == null ? null : Number(r.pct),
  note: String(r.note || ''),
  class_code: String(r.classCode || '').trim(),
  students: r.cancel === true ? 0 : Math.max(0, Math.floor(Number(r.students) || 0)),
  checkouts: coClean(r.checkouts),
  cancel: r.cancel === true,
  checked: r.check === true
});

const dupKey = o => [up(o.user), String(o.date || ''), up(o.type), up(o.bu), up(o.shift), String(o.start || ''), String(o.end || ''), up(o.classCode), o.cancel ? 1 : 0].join('|');

const rulesOf = types => Object.fromEntries((Array.isArray(types) ? types : []).map(x => [up(x.type), x]));

function catalogSets(cat) {
  const types = {}, bus = {};
  ((cat && cat.ranks) || []).forEach(x => { types[up(x.type)] = true; });
  ((cat && cat.rankVersions) || []).forEach(v => v.ranks.forEach(x => { types[up(x.type)] = true; }));
  const pay = (cat && cat.payRules) || [];
  const hasTypes = Object.keys(types).length > 0;
  types.FIXED = true;
  pay.forEach(x => { types[up(x.type)] = true; });
  ((cat && cat.bus) || []).forEach(x => { bus[up(x.bu)] = true; });
  return { types, bus, rules: rulesOf(cat && cat.types), hasTypes: hasTypes && pay.length > 0, hasBus: Object.keys(bus).length > 0 };
}

function problems(r, sets) {
  const m = [];
  const iso = String(r.date || '');
  const d = ISO_RE.test(iso) ? new Date(iso + 'T00:00:00Z') : null;
  if (!d || isNaN(d) || d.toISOString().slice(0, 10) !== iso) m.push('Ngày không hợp lệ');
  if (sets && sets.hasTypes && up(r.type) && !sets.types[up(r.type)]) m.push('Loại trực không có trong danh mục lương');
  if ((r.start && !HHMM_STRICT.test(String(r.start))) || (r.end && !HHMM_STRICT.test(String(r.end)))) m.push('Giờ phải dạng HH:MM');
  if (r.checkouts != null && (!Array.isArray(r.checkouts) || r.checkouts.length > 50)) m.push('Danh sách link checkout không hợp lệ');
  if (r.start && r.end && String(r.start) >= String(r.end)) m.push('Giờ bắt đầu phải trước giờ kết thúc');
  if ((Number(r.salary) || 0) < 0) m.push('Lương không được âm');
  const st = Number(r.students) || 0;
  if (!(st >= 0 && st <= 50 && Math.floor(st) === st)) m.push('Số học viên phải là số nguyên 0-50');
  if (r.pct !== '' && r.pct != null && !(Number(r.pct) >= 0 && Number(r.pct) <= 100)) m.push('% phải trong khoảng 0-100');
  return m;
}

function ruleMissing(r, rules, edit) {
  const m = [], rl = (rules || {})[up(r.type)] || {};
  if (rl.needClass && !String(r.classCode || '').trim()) m.push('Mã lớp');
  if (r.cancel !== true) {
    if (rl.needLink && !edit && !String(r.link || '').trim()) m.push('Link LMS');
  }
  return m;
}

function missingFields(r, rules) {
  const m = [];
  if (!ISO_RE.test(String(r.date || ''))) m.push('Ngày');
  if (!String(r.type || '').trim()) m.push('Loại trực');
  if (!String(r.bu || '').trim()) m.push('Cơ sở');
  if (!String(r.shift || '').trim() && !(r.start && r.end)) m.push('Shift');
  return m.concat(ruleMissing(r, rules, false));
}

async function sbList(uid, year) {
  const y = /^\d{4}$/.test(String(year || '')) ? String(year) : '';
  let path = 'shifts?select=*&user_id=eq.' + q(uid) + '&deleted_at=is.null';
  if (y) path += '&date=gte.' + y + '-01-01&date=lte.' + y + '-12-31';
  return (await getAll(path + '&order=date,start_time,id')).map(fromDb);
}

async function sbSave(uid, rows, sets) {
  const items = rows.map(r => {
    const id = String(r.id || '').trim();
    return { ...r, user: uid, id: ID_RE.test(id) ? id : '' };
  });
  const asked = items.map(r => r.id).filter(Boolean);
  const have = {};
  if (asked.length) {
    (await sb('GET', 'shifts?select=id,user_id,updated_at,deleted_at&id=in.(' + asked.join(',') + ')')).forEach(x => { have[x.id] = x; });
  }

  items.forEach(r => {
    const hit = r.id ? have[r.id] : null;
    if (hit && hit.user_id !== uid) throw bad('Ca không tồn tại');
    const label = 'Ca ' + r.date;
    const p = problems(r, hit ? null : sets);
    if (p.length) throw bad(label + ': ' + p.join('; '));
    if (hit) {
      const m = ruleMissing(r, sets && sets.rules, true);
      if (m.length) throw bad(label + ' thiếu: ' + m.join(', '));
      return;
    }
    const m = missingFields(r, sets && sets.rules);
    if (m.length) throw bad(label + ' thiếu: ' + m.join(', '));
  });

  if (!items.length) return { ids: [], skipped: [], conflicts: [], stamps: {} };
  const dates = items.map(r => r.date).sort();
  const live = await getAll('shifts?select=id,user_id,date,type,bu,shift,start_time,end_time,class_code,cancel&user_id=eq.' + q(uid) +
    '&deleted_at=is.null&date=gte.' + dates[0] + '&date=lte.' + dates[dates.length - 1] + '&order=id');
  const byKey = {}, byId = {};
  live.forEach(x => {
    const o = fromDb(x);
    const k = dupKey(o);
    byId[o.id] = k;
    (byKey[k] = byKey[k] || []).push(o.id);
  });

  const out = { ids: [], skipped: [], conflicts: [], stamps: {} };
  const inserts = [], updates = [];
  items.forEach(r => {
    const hit = r.id ? have[r.id] : null;
    const id = r.id || newId();
    if (hit && hit.deleted_at) { out.conflicts.push(id); return; }
    if (hit && !r.base && REQUIRE_BASE) { out.conflicts.push(id); return; }
    if (hit && r.base && hit.updated_at !== String(r.base)) { out.conflicts.push(id); return; }
    const k = dupKey(r);
    const clash = (byKey[k] || []).some(x => x !== id);
    if (clash && byId[id] !== k) { out.skipped.push(id); return; }
    if (byId[id] && byId[id] !== k) byKey[byId[id]] = byKey[byId[id]].filter(x => x !== id);
    if (byId[id] !== k) (byKey[k] = byKey[k] || []).push(id);
    byId[id] = k;
    (hit ? updates : inserts).push({ id, r });
  });

  if (inserts.length) {
    const body = inserts.map(x => toDb(x.r, uid, x.id));
    try {
      const got = await sb('POST', 'shifts', { body, prefer: 'return=representation' });
      got.forEach(x => { out.ids.push(x.id); out.stamps[x.id] = x.updated_at; });
    } catch (e) {
      if (e.pg !== '23505') throw e;
      for (const b of body) {
        try {
          const got = await sb('POST', 'shifts', { body: [b], prefer: 'return=representation' });
          out.ids.push(b.id);
          out.stamps[b.id] = got[0].updated_at;
        } catch (e2) {
          if (e2.pg !== '23505') throw e2;
          out.skipped.push(b.id);
        }
      }
    }
  }

  await pool(updates, 8, async x => {
    const b = toDb(x.r, uid, x.id);
    delete b.id;
    delete b.user_id;
    let path = 'shifts?id=eq.' + q(x.id) + '&user_id=eq.' + q(uid) + '&deleted_at=is.null';
    if (x.r.base) path += '&updated_at=eq.' + q(String(x.r.base));
    try {
      const got = await sb('PATCH', path, { body: b, prefer: 'return=representation' });
      if (!got.length) out.conflicts.push(x.id);
      else { out.ids.push(x.id); out.stamps[x.id] = got[0].updated_at; }
    } catch (e) {
      if (e.pg !== '23505') throw e;
      out.skipped.push(x.id);
    }
  });
  return out;
}

const purge = async () => {
  if (!settingsReady()) return;
  await sb('DELETE', 'shifts?deleted_at=lt.' + q(new Date(Date.now() - cfg.TRASH_DAYS * 864e5).toISOString()), { prefer: 'return=minimal' });
};

async function sbRemove(uid, ids) {
  const clean = [...new Set(ids.map(String))].filter(x => ID_RE.test(x));
  if (!clean.length) return { removed: 0 };
  const got = await sb('PATCH', 'shifts?select=id&user_id=eq.' + q(uid) + '&deleted_at=is.null&id=in.(' + clean.join(',') + ')',
    { body: { deleted_at: new Date().toISOString() }, prefer: 'return=representation' });
  await purge().catch(() => {});
  return { removed: got.length };
}

function fmtVn(iso) {
  const p = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(iso)).forEach(x => { p[x.type] = x.value; });
  return p.day + '/' + p.month + '/' + p.year + ' ' + p.hour + ':' + p.minute;
}

async function sbTrash(uid) {
  await purge().catch(() => {});
  const rows = await getAll('shifts?select=*&user_id=eq.' + q(uid) + '&deleted_at=not.is.null&order=deleted_at.desc,id');
  return rows.map(r => ({ ...fromDb(r), deletedAt: fmtVn(r.deleted_at) }));
}

async function sbRestore(uid, ids) {
  const clean = [...new Set(ids.map(String))].filter(x => ID_RE.test(x));
  if (!clean.length) return { restored: 0 };
  const base = 'shifts?select=id,updated_at&user_id=eq.' + q(uid) + '&deleted_at=not.is.null&';
  const stamps = {};
  const take = got => { got.forEach(x => { stamps[x.id] = x.updated_at; }); return got.length; };
  try {
    const got = await sb('PATCH', base + 'id=in.(' + clean.join(',') + ')', { body: { deleted_at: null }, prefer: 'return=representation' });
    return { restored: take(got), stamps };
  } catch (e) {
    if (e.pg !== '23505') throw e;
    let n = 0;
    for (const id of clean) {
      try {
        const got = await sb('PATCH', base + 'id=eq.' + q(id), { body: { deleted_at: null }, prefer: 'return=representation' });
        n += take(got);
      } catch (e2) {
        if (e2.pg !== '23505') throw e2;
      }
    }
    return { restored: n, stamps };
  }
}

async function sbPurge(uid, ids) {
  let path = 'shifts?select=id&user_id=eq.' + q(uid) + '&deleted_at=not.is.null';
  if (ids) {
    const clean = [...new Set(ids.map(String))].filter(x => ID_RE.test(x));
    if (!clean.length) return { purged: 0 };
    path += '&id=in.(' + clean.join(',') + ')';
  }
  const got = await sb('DELETE', path, { prefer: 'return=representation' });
  return { purged: got.length };
}

const rankOut = x => ({ rank: x.rank, type: x.type, rate: Number(x.rate) || 0, usePct: x.use_pct === true, flat: x.flat === true });
function ranksAt(cat, date) {
  let r = cat.ranks;
  for (const v of cat.rankVersions || []) { if (v.from <= date) r = v.ranks; else break; }
  return r;
}

let catBox = { at: 0, v: null };

async function catalog(force) {
  if (!force && catBox.v && Date.now() - catBox.at < 60000) return catBox.v;
  const [ranks, bus, shifts, types, vers, links, pay] = await Promise.all([
    getAll('catalog_ranks?select=rank,type,rate,use_pct,flat&order=rank,type'),
    getAll('catalog_bus?select=bu,name,lane&order=sort,bu'),
    getAll('catalog_shifts?select=shift,time,hours&order=sort,shift'),
    getAll('catalog_types?select=*&order=sort,type'),
    getAll('catalog_rank_versions?select=effective_from,ranks,note,created_by,created_at&order=effective_from'),
    // Chưa chạy quick-links.sql thì thẻ liên kết để trống, app vẫn chạy
    getAll('quick_links?select=label,url,icon&active=is.true&order=sort,id').catch(() => []),
    // Chưa chạy sql/pay-rules.sql thì để trống; lỗi khác phải báo, tránh tính sai lương
    getAll('catalog_pay_rules?select=type,effective_from,config&order=type,effective_from').catch(e => { if (missing(e)) return []; throw e; })
  ]);
  const v = {
    ranks: ranks.map(rankOut),
    rankVersions: vers.map(v => ({ from: v.effective_from, note: v.note || '', by: v.created_by || '', createdAt: v.created_at || '', ranks: (Array.isArray(v.ranks) ? v.ranks : []).map(rankOut) })),
    bus: bus.map(x => ({ bu: x.bu, name: x.name || '', lane: x.lane || '' })),
    shifts: shifts.map(x => ({ shift: x.shift, time: x.time || '', hours: x.hours == null ? '' : Number(x.hours) })),
    payRules: pay.map(x => ({ type: x.type, from: x.effective_from, config: x.config || {} })),
    links: links.map(x => ({ label: x.label || '', url: x.url || '', icon: x.icon || '' })),
    types: types.map(x => ({ type: x.type, needLink: x.need_link === true, needStudents: x.need_students === true, needClass: x.need_class === true, color: x.color || '' }))
  };
  catBox = { at: Date.now(), v };
  return v;
}

const catalogBust = () => { catBox = { at: 0, v: null }; };

// Thêm ca nhập tay vào bảng catalog_shifts: tên ca và giờ đều dạng HH:MM-HH:MM; đã có ca cùng giờ thì dùng lại, không thêm trùng.
const SHIFT_MAX = 300;
async function catalogShiftAdd(start, end) {
  if (!HHMM_STRICT.test(String(start)) || !HHMM_STRICT.test(String(end)) || String(start) >= String(end)) throw bad('Giờ ca không hợp lệ');
  const key = start + '-' + end;
  const norm = x => String(x || '').replace(/\s/g, '').replace(/–/g, '-');
  const list = await getAll('catalog_shifts?select=shift,time,hours,sort&order=sort,shift');
  const hit = list.find(x => norm(x.time) === key || norm(x.shift) === key);
  if (hit) return { shift: hit.shift, added: false };
  if (list.length >= SHIFT_MAX) throw bad('Bảng shift đã đầy, hãy báo quản trị viên');
  const mins = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const row = { shift: key, time: key, hours: Math.round((mins(end) - mins(start)) / 60 * 100) / 100, sort: list.reduce((m, x) => Math.max(m, Number(x.sort) || 0), 0) + 1 };
  await sb('POST', 'catalog_shifts?on_conflict=shift', { body: row, prefer: 'resolution=ignore-duplicates,return=minimal' });
  catalogBust();
  return { shift: key, added: true };
}

async function profileGet(uid) {
  const r = (await sb('GET', 'profiles?select=config&user_id=eq.' + q(uid)))[0];
  const config = r && r.config && typeof r.config === 'object' && !Array.isArray(r.config) ? r.config : {};
  return { config };
}

async function profileSave(uid, incoming) {
  const cur = (await profileGet(uid)).config;
  await sb('POST', 'profiles?on_conflict=user_id', {
    body: { user_id: uid, config: { ...cur, ...incoming } },
    prefer: 'resolution=merge-duplicates,return=minimal'
  });
  return true;
}

async function accInfo(uid) {
  const a = (await sb('GET', 'accounts?select=role,status&user_id=eq.' + q(uid)))[0];
  return a ? { found: true, role: a.role, status: a.status } : { found: false, role: '', status: '' };
}

async function failState(uid) {
  const r = (await sb('GET', 'login_fail?select=n,first_at&user_id=eq.' + q(uid)))[0];
  const win = cfg.LOGIN_WINDOW_MIN * 60000;
  const left = r ? win - (Date.now() - Date.parse(r.first_at)) : 0;
  if (!r || left <= 0) return { n: 0, wait: 0 };
  return { n: r.n, wait: r.n >= cfg.LOGIN_MAX_FAILS ? Math.max(1, Math.ceil(left / 60000)) : 0 };
}

async function accGet(uid) {
  const [rows, st] = await Promise.all([
    sb('GET', 'accounts?select=hash,role,status&user_id=eq.' + q(uid)),
    failState(uid)
  ]);
  const a = rows[0];
  if (!a) return { found: false, wait: st.wait, fails: st.n };
  return { found: true, hash: a.hash, role: a.role, status: a.status, wait: st.wait, fails: st.n };
}

const failHit = uid => sb('POST', 'rpc/login_fail_hit', { body: { p_uid: uid, p_win_sec: cfg.LOGIN_WINDOW_MIN * 60 } });
const failClear = uid => sb('DELETE', 'login_fail?user_id=eq.' + q(uid), { prefer: 'return=minimal' });

const tooMany = mins => new HttpError(429, 'TOO_MANY_ATTEMPTS', `Nhập sai quá nhiều lần, thử lại sau ${mins} phút`);
async function tryPassword(uid, pw) {
  const acc = await accGet(uid);
  if (acc.wait) throw tooMany(acc.wait);
  if (acc.found) {
    await failHit(uid);
    const st = await failState(uid);
    if (st.n > cfg.LOGIN_MAX_FAILS) throw tooMany(st.wait || cfg.LOGIN_WINDOW_MIN);
  }
  const ok = (await checkPassword(String(pw || ''), acc.found ? acc.hash : '')) && acc.found;
  if (ok) await failClear(uid).catch(() => {});
  else if (!acc.found) await failHit(uid).catch(() => {});
  // Lần sai chạm ngưỡng khóa: báo chủ tài khoản (các lần sau bị chặn ở acc.wait nên không gửi lặp)
  if (!ok && acc.found && (await failState(uid)).n === cfg.LOGIN_MAX_FAILS) {
    await require('./_mail').notify(null, uid, 'locked', { minutes: cfg.LOGIN_WINDOW_MIN });
  }
  return { ...acc, ok };
}

async function accCreate(uid, hash) {
  try {
    await sb('POST', 'accounts', {
      body: { user_id: uid, hash, role: 'user', status: 'ACTIVE', sessions_valid_after: new Date().toISOString() },
      prefer: 'return=minimal'
    });
  } catch (e) {
    if (e.pg === '23505') throw new HttpError(409, 'EXISTS', 'Mã giáo viên đã được đăng ký');
    throw e;
  }
  return true;
}

async function accSetPass(uid, hash) {
  const got = await sb('PATCH', 'accounts?select=user_id&user_id=eq.' + q(uid), { body: { hash }, prefer: 'return=representation' });
  if (!got.length) throw bad('Tài khoản không tồn tại');
  return true;
}

const db = {
  sbq: sb, sbList, sbSave, sbRemove, sbTrash, sbRestore, sbPurge, catalogSets, catalog, catalogBust,
  catalogShiftAdd, profileGet, profileSave, accInfo, accGet, tryPassword, accCreate, accSetPass, failHit, failClear,
  calcSalary, ranksAt, payAt, isTrialCfg
};

// Ghi thao tác của người dùng vào cùng bảng nhật ký với admin. Lỗi ghi log không được làm hỏng thao tác.
function userLog(req, uid, action, target, detail = {}) {
  const ip = String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim().slice(0, 64);
  const ua = String(req.headers['user-agent'] || '').slice(0, 160);
  return db.sbq('POST', 'admin_log', { body: { actor: uid, action, target: String(target || '').slice(0, 200), detail: { ...detail, ip, ua } }, prefer: 'return=minimal' })
    .catch(e => console.error('[admin_log]', e.detail || e.message));
}

module.exports = {
  userLog, str, HttpError, getEnv, session, sessions, limiter, regLimiter, route, readBody, sb, getAll,
  cfg, loadSettings, settingsReady, REQUIRE_BASE, hashPassword, checkPassword, logVisit, touchSeen,
  parseYear, cleanRows, cleanIds, cleanConfig, bad, q, missing, db
};