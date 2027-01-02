const crypto = require('crypto');
const zlib = require('zlib');
const { HttpError, getAll, sb: rest, cfg, settingsReady, bad, q, missing, db } = require('./_lib');
const M = require('./_mfa');

const iso = days => new Date(Date.now() - days * 864e5).toISOString();

async function hardDeleteUser(id) {
  const del = t => db.sbq('DELETE', t + '?user_id=eq.' + q(id), { prefer: 'return=minimal' });
  await del('shifts');
  await del('profiles');
  await del('mfa_totp');
  await del('mfa_credentials');
  await del('login_fail');
  await del('mfa_fail');
  await del('user_sessions');
  await del('email_codes');
  await M.cleanup(id);
  await del('accounts');
}

async function sweep() {
  if (!settingsReady()) throw new HttpError(503, 'SETTINGS_UNAVAILABLE', 'Chưa đọc được cài đặt hệ thống, đã hủy dọn dẹp');
  const out = { shifts: 0, accounts: 0, logs: 0 };
  out.shifts = (await db.sbq('DELETE', 'shifts?select=id&deleted_at=lt.' + q(iso(cfg.TRASH_DAYS)), { prefer: 'return=representation' })).length;
  const old = await db.sbq('GET', 'accounts?select=user_id&status=eq.DISABLED&deleted_at=lt.' + q(iso(cfg.ACCOUNT_TRASH_DAYS)) + '&limit=50');
  for (const a of old) { await hardDeleteUser(a.user_id); out.accounts++; }
  for (const t of ['admin_log', 'visit_log']) {
    out.logs += (await db.sbq('DELETE', t + '?select=id&at=lt.' + q(iso(cfg.LOG_DAYS)), { prefer: 'return=representation' })).length;
  }
  out.logs += await db.sbq('DELETE', 'shift_log?select=id&at=lt.' + q(iso(cfg.LOG_DAYS)), { prefer: 'return=representation' })
    .then(r => r.length).catch(e => { console.error('[sweep shift_log]', e.detail || e.message); return 0; });
  for (const t of ['login_fail', 'mfa_fail']) {
    await db.sbq('DELETE', t + '?first_at=lt.' + q(iso(1)), { prefer: 'return=minimal' });
  }
  await db.sbq('DELETE', 'user_sessions?expires_at=lt.' + q(iso(1)), { prefer: 'return=minimal' });
  return out;
}

const MAX_FILE = 4_200_000;
const SPEC = [
  { t: 'accounts', pk: ['user_id'], secure: true },
  { t: 'mfa_totp', pk: ['user_id'], secure: true, own: true },
  { t: 'mfa_credentials', pk: ['credential_id'], secure: true, own: true },
  { t: 'mfa_recovery', pk: ['user_id', 'code_hash'], secure: true, own: true },
  { t: 'profiles', pk: ['user_id'] },
  { t: 'catalog_ranks', pk: ['rank', 'type'] },
  { t: 'catalog_bus', pk: ['bu'] },
  { t: 'catalog_types', pk: ['type'] },
  { t: 'catalog_shifts', pk: ['shift'] },
  { t: 'catalog_rank_versions', pk: ['effective_from'] },
  { t: 'catalog_pay_rules', pk: ['type', 'effective_from'] },
  { t: 'app_settings', pk: ['key'] },
  { t: 'shifts', pk: ['id'] }
];

const phrase = v => {
  const p = String(v || '');
  if (p.length < 12 || p.length > 200) throw bad('Mật khẩu sao lưu phải từ 12 đến 200 ký tự');
  return p;
};
const derive = (p, salt) => new Promise((res, rej) =>
  crypto.scrypt(p, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));

const readTable = s => getAll(s.t + '?select=*&order=' + s.pk.join(','));

async function create(passphrase) {
  const p = phrase(passphrase);
  const tables = {}, counts = {};
  for (const s of SPEC) {
    const rows = await readTable(s);
    tables[s.t] = rows;
    counts[s.t] = rows.length;
  }
  const at = new Date().toISOString();
  const plain = zlib.gzipSync(Buffer.from(JSON.stringify({ at, tables })));
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', await derive(p, salt), iv);
  c.setAAD(Buffer.from('gv-backup:1'));
  const data = Buffer.concat([c.update(plain), c.final()]);
  const file = JSON.stringify({ format: 'gv-backup', v: 1, at, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
  if (file.length > MAX_FILE) throw bad('Dữ liệu quá lớn để sao lưu qua web (trên 4 MB). Hãy dùng chức năng backup / pg_dump của Supabase.');
  return { file, name: 'gv-backup-' + at.slice(0, 16).replace(/[:T]/g, '-') + '.json', counts, at };
}

async function openFile(file, passphrase) {
  const p = phrase(passphrase);
  if (typeof file !== 'string' || !file || file.length > MAX_FILE) throw bad('Tệp sao lưu không hợp lệ hoặc quá lớn');
  let f;
  try { f = JSON.parse(file); } catch { throw bad('Tệp sao lưu không phải JSON'); }
  if (!f || f.format !== 'gv-backup' || f.v !== 1) throw bad('Không phải tệp sao lưu của ứng dụng này');
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', await derive(p, Buffer.from(f.salt, 'base64')), Buffer.from(f.iv, 'base64'), { authTagLength: 16 });
    d.setAAD(Buffer.from('gv-backup:1'));
    d.setAuthTag(Buffer.from(f.tag, 'base64'));
    const plain = Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]);
    const body = JSON.parse(zlib.gunzipSync(plain, { maxOutputLength: 100 * 1024 * 1024 }).toString());
    if (!body || typeof body.tables !== 'object') throw new Error('shape');
    return body;
  } catch { throw bad('Sai mật khẩu sao lưu hoặc tệp đã hỏng'); }
}

const keyOf = (s, r) => JSON.stringify(s.pk.map(k => String(r[k])));

async function plan(body) {
  const out = [];
  for (const s of SPEC) {
    const rows = body.tables[s.t];
    if (!Array.isArray(rows)) continue;
    const live = await getAll(s.t + '?select=' + s.pk.join(',') + '&order=' + s.pk.join(','));
    const have = new Set(live.map(r => keyOf(s, r)));
    const fresh = [], old = [];
    rows.forEach(r => { if (r && s.pk.every(k => r[k] != null)) (have.has(keyOf(s, r)) ? old : fresh).push(r); });
    out.push({ s, rows, fresh, old });
  }
  return out;
}

async function inspect(file, passphrase) {
  const body = await openFile(file, passphrase);
  return {
    at: body.at,
    tables: (await plan(body)).map(x => ({ name: x.s.t, inFile: x.rows.length, missing: x.fresh.length, existing: x.old.length, secure: !!x.s.secure }))
  };
}

async function write(path, rows, prefer, res) {
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500);
    try { await rest('POST', path, { body: part, prefer }); res.written += part.length; }
    catch (e) {
      if (!/^23/.test(e.pg || '')) throw e;
      for (const r of part) {
        try { await rest('POST', path, { body: [r], prefer }); res.written++; }
        catch (e2) { if (!/^23/.test(e2.pg || '')) throw e2; res.failed++; }
      }
    }
  }
}

async function restore(file, passphrase, mode) {
  const body = await openFile(file, passphrase);
  const list = await plan(body);
  const result = {};
  const newUsers = new Set();
  const now = new Date().toISOString();
  for (const x of list) {
    const { s } = x;
    const res = result[s.t] = { written: 0, failed: 0, skipped: 0 };
    let fresh = x.fresh, old = !s.secure && mode === 'overwrite' ? x.old : [];
    if (s.t === 'accounts') {
      fresh = fresh.map(r => ('sessions_valid_after' in r ? { ...r, sessions_valid_after: now, sessions_keep_sid: null } : r));
    }
    if (s.own) fresh = fresh.filter(r => newUsers.has(r.user_id));
    const base = s.t + '?on_conflict=' + s.pk.map(q).join(',');
    await write(base, fresh, 'resolution=ignore-duplicates,return=minimal', res);
    if (s.t === 'accounts') fresh.forEach(r => newUsers.add(r.user_id));
    await write(base, old, 'resolution=merge-duplicates,return=minimal', res);
    res.skipped = x.rows.length - res.written - res.failed;
  }
  return { mode, at: body.at, tables: result };
}

const TZ = 7 * 36e5;
const dayVN = t => new Date(new Date(t).getTime() + TZ).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const startUtc = iso => new Date(Date.parse(iso + 'T00:00:00Z') - TZ).toISOString();
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z')) && addDays(v, 0) === v;

function range(b, maxDays) {
  const today = dayVN(Date.now());
  const to = b.to ? String(b.to) : today;
  const from = b.from ? String(b.from) : addDays(to, -29);
  if (!isDate(from) || !isDate(to) || from > to) throw bad('Khoảng ngày không hợp lệ');
  if ((Date.parse(to) - Date.parse(from)) / 864e5 >= maxDays) throw bad('Khoảng ngày tối đa ' + maxDays + ' ngày');
  return { from, to, today };
}
const liveShifts = (from, to, cols) => getAll('shifts?select=' + cols + '&deleted_at=is.null&date=gte.' + from + '&date=lte.' + to + '&order=date,id');
const profiles = async () => new Map((await getAll('profiles?select=user_id,config&order=user_id')).map(p => [p.user_id, p.config || {}]));

const blank = () => ({ shifts: 0, cancel: 0, checked: 0, students: 0, salary: 0, hours: 0 });
const mins = t => { const m = /^(\d{2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
const hoursOf = r => { const a = mins(r.start_time), b = mins(r.end_time); return a == null || b == null || b <= a ? 0 : (b - a) / 60; };
function addTo(o, r) {
  o.shifts++;
  if (r.cancel === true) o.cancel++; else { o.students += Number(r.students) || 0; o.hours += hoursOf(r); }
  if (r.checked === true) o.checked++;
  o.salary += Number(r.salary) || 0;
}

async function report(b) {
  const { from, to } = range(b, 400);
  const [rows, prof] = await Promise.all([liveShifts(from, to, 'user_id,date,type,bu,start_time,end_time,students,salary,cancel,checked'), profiles()]);
  const total = blank(), groups = { user: new Map(), bu: new Map(), type: new Map(), month: new Map() };
  const put = (g, k, r) => { if (!groups[g].has(k)) groups[g].set(k, blank()); addTo(groups[g].get(k), r); };
  rows.forEach(r => {
    addTo(total, r);
    put('user', r.user_id, r);
    put('bu', r.bu || '(trống)', r);
    put('type', r.type || '(trống)', r);
    put('month', String(r.date).slice(0, 7), r);
  });
  const out = g => [...groups[g]].map(([key, v]) => ({ key, ...v, hours: Math.round(v.hours * 100) / 100 }));
  const bySalary = (a, b) => b.salary - a.salary || a.key.localeCompare(b.key);
  return {
    from, to,
    total: { ...total, hours: Math.round(total.hours * 100) / 100, teachers: groups.user.size },
    byUser: out('user').map(x => ({ ...x, name: String((prof.get(x.key) || {}).hoTen || '') })).sort(bySalary),
    byBu: out('bu').sort(bySalary),
    byType: out('type').sort(bySalary),
    byMonth: out('month').sort((a, b) => a.key.localeCompare(b.key))
  };
}

const bucketOf = (iso, by) => {
  if (by === 'month') return iso.slice(0, 7);
  if (by === 'week') return addDays(iso, -((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7));
  return iso;
};

async function trend(b) {
  const by = ['day', 'week', 'month'].includes(b.by) ? b.by : 'day';
  const { from, to } = range(b, by === 'day' ? 186 : 800);
  const since = q(startUtc(from)), until = q(startUtc(addDays(to, 1)));
  const [rows, visits, accs] = await Promise.all([
    liveShifts(from, to, 'user_id,date,start_time,end_time,students,salary,cancel,checked'),
    getAll('visit_log?select=at,user_id,result&at=gte.' + since + '&at=lt.' + until + '&order=at,id'),
    getAll('accounts?select=user_id,created_at&created_at=gte.' + since + '&created_at=lt.' + until + '&order=user_id')
  ]);
  const map = new Map();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const k = bucketOf(d, by);
    if (!map.has(k)) map.set(k, { key: k, shifts: 0, salary: 0, logins: 0, fails: 0, signups: 0, teachers: new Set(), users: new Set() });
  }
  const at = iso => map.get(bucketOf(iso, by));
  rows.forEach(r => { const x = at(r.date); if (!x) return; x.shifts++; x.salary += Number(r.salary) || 0; x.teachers.add(r.user_id); });
  visits.forEach(v => {
    const x = at(dayVN(v.at)); if (!x) return;
    if (v.result === 'login' || v.result === 'register') { x.logins++; x.users.add(v.user_id); }
    else if (/^fail/.test(v.result)) x.fails++;
  });
  accs.forEach(a => { const x = at(dayVN(a.created_at)); if (x) x.signups++; });
  return { from, to, by, logDays: cfg.LOG_DAYS, points: [...map.values()].map(x => ({ ...x, teachers: x.teachers.size, users: x.users.size })) };
}

function rankOf(config, date) {
  let h = [];
  try { h = JSON.parse(config.rankHistory || '[]'); } catch {}
  h = (Array.isArray(h) ? h : []).filter(x => x && x.from && x.rank).sort((a, b) => String(a.from).localeCompare(String(b.from)));
  if (!h.length) return config.rank || '';
  let r = h[0].rank;
  for (const x of h) { if (x.from <= date) r = x.rank; else break; }
  return r;
}
function expected(r, config, cat) {
  const pay = db.payAt(cat.payRules, r.type, r.date);
  if (db.isTrialCfg(pay)) return db.calcSalary(r, cat.payRules);
  if (pay.mode === 'manual') return null;
  const rank = rankOf(config, r.date);
  const k = db.ranksAt(cat, r.date).find(x => x.rank === rank && x.type === r.type);
  if (k && k.flat) return k.rate;
  const hours = hoursOf(r);
  if (!k || !hours) return null;
  if (pay.mode === 'pct') return db.calcSalary(r, cat.payRules, k.rate, hours);
  if (k.usePct) return Math.round(k.rate * hours * ((r.pct === '' || r.pct == null ? 100 : Number(r.pct)) / 100));
  return Math.round(k.rate * hours);
}

const KINDS = {
  overlap: 'Trùng giờ', salary: 'Lương lệch đơn giá', zero: 'Lương bằng 0', long: 'Ca quá dài', day: 'Quá nhiều giờ trong ngày',
  future: 'Check ca chưa diễn ra', time: 'Giờ không hợp lệ', brute: 'Dò mật khẩu', breach: 'Đăng nhập sau nhiều lần sai', geo: 'Đăng nhập từ nơi lạ'
};
const MAX_FINDINGS = 500;
const vnd = n => Number(n || 0).toLocaleString('vi-VN') + ' đ';

function shiftFindings(rows, prof, cat, today) {
  const out = [], days = new Map();
  const push = (level, kind, r, msg, ids) => out.push({ level, kind, user: r.user_id, date: r.date, msg, ids: ids || [r.id] });
  rows.forEach(r => {
    const h = hoursOf(r), cancel = r.cancel === true, sal = Number(r.salary) || 0;
    const label = r.type + ' ' + (r.start_time || '') + (r.end_time ? '–' + r.end_time : '');
    if (r.start_time && r.end_time && r.start_time >= r.end_time) push('wn', 'time', r, label + ': giờ bắt đầu không trước giờ kết thúc');
    if (!cancel && h > 8) push('wn', 'long', r, label + ': dài ' + Math.round(h * 10) / 10 + ' giờ');
    if (r.checked === true && r.date > today) push('wn', 'future', r, label + ': đã check nhưng chưa tới ngày');
    const exp = expected(r, prof.get(r.user_id) || {}, cat);
    if (!sal && !cancel) push('wn', 'zero', r, label + ': lương 0' + (exp ? ', đơn giá tính ra ' + vnd(exp) : ''));
    else if (exp != null && sal && Math.abs(sal - exp) > 1) push(sal > exp ? 'bad' : 'wn', 'salary', r, label + ': đã lưu ' + vnd(sal) + ', đơn giá tính ra ' + vnd(exp));
    if (!cancel) { const k = r.user_id + '|' + r.date; if (!days.has(k)) days.set(k, []); days.get(k).push(r); }
  });
  days.forEach(list => {
    const total = list.reduce((a, r) => a + hoursOf(r), 0);
    if (total > 12) push('wn', 'day', list[0], 'Tổng ' + Math.round(total * 10) / 10 + ' giờ trong một ngày', list.map(r => r.id));
    const t = list.filter(r => hoursOf(r) > 0).sort((a, b) => a.start_time.localeCompare(b.start_time));
    let last = null;
    t.forEach(r => {
      if (last && r.start_time < last.end_time) push('bad', 'overlap', r, last.type + ' ' + last.start_time + '–' + last.end_time + ' chồng lên ' + r.type + ' ' + r.start_time + '–' + r.end_time, [last.id, r.id]);
      if (!last || r.end_time > last.end_time) last = r;
    });
  });
  return out;
}

function loginFindings(visits, from) {
  const out = [], byUser = new Map();
  visits.forEach(v => { if (!byUser.has(v.user_id)) byUser.set(v.user_id, []); byUser.get(v.user_id).push(v); });
  byUser.forEach((list, user) => {
    const known = new Set(), flagged = new Set();
    let fails = [], logins = 0;
    list.forEach(v => {
      const t = Date.parse(v.at), date = dayVN(v.at), inRange = date >= from;
      const push = (level, kind, msg) => {
        const k = kind + date;
        if (inRange && !flagged.has(k)) { flagged.add(k); out.push({ level, kind, user, date, msg, ids: [] }); }
      };
      fails = fails.filter(x => t - x < 864e5);
      if (/^fail/.test(v.result)) {
        fails.push(t);
        if (fails.length >= 5) push('wn', 'brute', fails.length + ' lần đăng nhập sai trong 24 giờ' + (v.geo ? ' (' + v.geo + ')' : ''));
      } else if (v.result === 'login' || v.result === 'register') {
        if (fails.length >= 3) push('bad', 'breach', 'Đăng nhập thành công sau ' + fails.length + ' lần sai' + (v.geo ? ' (' + v.geo + ')' : ''));
        if (v.geo && logins >= 3 && !known.has(v.geo)) push('wn', 'geo', 'Đăng nhập từ ' + v.geo + ', trước đó chưa từng thấy');
        if (v.geo) known.add(v.geo);
        logins++;
        fails = [];
      }
    });
  });
  return out;
}

async function anomalies(b) {
  const { from, to, today } = range(b, 186);
  const [rows, prof, cat, visits] = await Promise.all([
    liveShifts(from, to, 'id,user_id,date,type,start_time,end_time,students,salary,pct,cancel,checked'),
    profiles(),
    db.catalog(true),
    getAll('visit_log?select=at,user_id,result,geo&at=gte.' + q(startUtc(addDays(from, -60))) + '&at=lt.' + q(startUtc(addDays(to, 1))) + '&order=at,id')
  ]);
  const all = shiftFindings(rows, prof, cat, today).concat(loginFindings(visits, from))
    .sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1) || b.date.localeCompare(a.date) || a.user.localeCompare(b.user));
  const counts = {};
  all.forEach(x => { counts[x.kind] = (counts[x.kind] || 0) + 1; });
  return { from, to, kinds: KINDS, counts, total: all.length, items: all.slice(0, MAX_FINDINGS), scanned: { shifts: rows.length, visits: visits.length } };
}

const TABLES = ['accounts', 'profiles', 'shifts', 'catalog_ranks', 'catalog_bus', 'catalog_types', 'catalog_shifts', 'catalog_rank_versions',
  'catalog_pay_rules', 'app_settings', 'mfa_totp', 'mfa_credentials', 'mfa_recovery', 'login_fail', 'mfa_fail', 'user_sessions', 'admin_log', 'visit_log', 'shift_log'];

async function health() {
  const checks = [];
  const add = (group, name, level, detail) => checks.push({ group, name, level, detail });
  const env = process.env;
  const has = k => !!String(env[k] || '').trim();
  [['SESSION_SECRET', 'bad'], ['PASSWORD_PEPPER', 'bad'], ['SUPABASE_URL', 'bad'], ['SUPABASE_SERVICE_ROLE_KEY', 'bad'], ['CRON_SECRET', 'wn']]
    .forEach(([k, lv]) => add('Cấu hình', k, has(k) ? 'ok' : lv, has(k) ? 'Đã đặt' : 'Chưa đặt'));
  const totpOk = Buffer.from(String(env.TOTP_ENC_KEY || '').trim(), 'base64').length === 32;
  add('Cấu hình', 'TOTP_ENC_KEY', totpOk ? 'ok' : 'bad', totpOk ? 'Đúng 32 byte' : 'Thiếu hoặc không đủ 32 byte (base64)');
  ['SESSION_SECRET', 'PASSWORD_PEPPER'].forEach(k => { if (has(k) && env[k].length < 32) add('Cấu hình', k + ' (độ dài)', 'wn', 'Ngắn hơn 32 ký tự'); });

  const t0 = Date.now();
  try {
    await rest('GET', 'app_settings?select=key&limit=1');
    const ms = Date.now() - t0;
    add('Cơ sở dữ liệu', 'Độ trễ Supabase', ms > 1500 ? 'wn' : 'ok', ms + ' ms');
  } catch (e) { add('Cơ sở dữ liệu', 'Kết nối Supabase', 'bad', e.message); }

  const tables = await Promise.all(TABLES.map(async name => {
    try { const r = await rest('GET', name + '?select=*&limit=1', { count: true }); return { name, count: r.total }; }
    catch (e) { return { name, count: null, error: missing(e) ? 'Chưa tạo bảng' : 'Không đọc được' }; }
  }));
  tables.filter(t => t.error).forEach(t => add('Cơ sở dữ liệu', 'Bảng ' + t.name, 'bad', t.error));

  try {
    const m = Object.fromEntries((await rest('GET', 'app_settings?select=key,value&key=in.(LAST_CRON_AT,LAST_CRON_STATUS)')).map(x => [x.key, x.value]));
    if (!m.LAST_CRON_AT) add('Tác vụ nền', 'Cron dọn dẹp', 'wn', 'Chưa ghi nhận lần chạy nào');
    else {
      const h = (Date.now() - Date.parse(m.LAST_CRON_AT)) / 36e5;
      add('Tác vụ nền', 'Cron dọn dẹp', m.LAST_CRON_STATUS !== 'OK' ? 'bad' : h > 36 ? 'wn' : 'ok',
        'Lần cuối ' + Math.round(h) + ' giờ trước' + (m.LAST_CRON_STATUS !== 'OK' ? ', bị lỗi' : ''));
    }
  } catch { add('Tác vụ nền', 'Cron dọn dẹp', 'wn', 'Không đọc được'); }

  try {
    const v = await getAll('visit_log?select=result&at=gte.' + q(new Date(Date.now() - 864e5).toISOString()) + '&order=id');
    const f = v.filter(x => /^fail/.test(x.result)).length;
    add('Bảo mật', 'Đăng nhập sai 24 giờ', f >= 20 ? 'wn' : 'ok', f + ' lần / ' + v.length + ' lượt');
  } catch {}
  try {
    const [adm, tp, pk] = await Promise.all([
      rest('GET', 'accounts?select=user_id&role=eq.admin&status=eq.ACTIVE'),
      getAll('mfa_totp?select=user_id&enabled=is.true&order=user_id'),
      getAll('mfa_credentials?select=user_id&order=user_id')
    ]);
    const two = new Set(tp.concat(pk).map(x => x.user_id));
    const no = adm.filter(a => !two.has(a.user_id)).length;
    add('Bảo mật', 'Admin bật 2 lớp', no ? 'wn' : 'ok', no ? no + '/' + adm.length + ' admin chưa bật' : adm.length + ' admin đều đã bật');
  } catch {}

  const rank = { bad: 0, wn: 1, ok: 2 };
  checks.sort((a, b) => rank[a.level] - rank[b.level] || a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  return { at: new Date().toISOString(), node: process.version, region: env.VERCEL_REGION || '', commit: String(env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7), checks, tables };
}

module.exports = {
  sweep, hardDeleteUser,
  backup: { create, inspect, restore },
  insights: { report, trend, anomalies, health, _t: { shiftFindings, loginFindings, expected, bucketOf } }
};