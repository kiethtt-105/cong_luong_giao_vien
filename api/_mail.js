// Gửi mail xác thực và mail cảnh báo bảo mật qua SMTP (Gmail / Google Workspace...). Template nằm riêng từng file trong src/mail/ (base.html, partials/, <sự-kiện>.html).
// Cần: SMTP_USER, SMTP_PASS (mật khẩu ứng dụng) và package nodemailer. Tùy chọn: SMTP_HOST (mặc định smtp.gmail.com), SMTP_PORT (mặc định 465), MAIL_FROM, APP_URL (vd: https://bcc.vercel.app, dùng cho logo và nút trong mail).
// Không cấu hình SMTP thì chỉ in ra console (tiện chạy local, mã xác thực hiện trong terminal).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, getEnv, cfg, missing } = require('./_lib');

// Thư mục template: src/mail (cần includeFiles trong vercel.json để deploy kèm), lùi về api/_mail nếu có.
const DIRS = [path.join(process.cwd(), 'src', 'mail'), path.join(__dirname, '..', 'src', 'mail'), path.join(__dirname, '_mail')];
const DIR = DIRS.find(d => fs.existsSync(path.join(d, 'base.html')));
const cache = new Map();
const readT = rel => {
  if (!DIR) throw new Error('Không tìm thấy thư mục template mail (src/mail)');
  if (!cache.has(rel)) cache.set(rel, fs.readFileSync(path.join(DIR, rel), 'utf8').replace(/\r/g, ''));
  return cache.get(rel);
};

const RED = '#a81019', AMBER = '#b45309';
// Chặn "{{" trong giá trị để dữ liệu người dùng không bị khai triển lần nữa khi ghép template
const esc = v => String(v == null ? '' : v).replace(/[&<>"'{]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '{': '&#123;' }[c]));
const appUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');

// Biến mặc định cho từng sự kiện (mỗi sự kiện là một file src/mail/<tên>.html)
const EVENTS = {
  verify: {},
  welcome: { btnText: 'Mở BCC', btnPath: '/index.html' },
  login_new: { btnText: 'Xem thiết bị đăng nhập', btnPath: '/settings.html' },
  locked: {},
  password_changed: {},
  password_reset_admin: {},
  code_changed: {},
  email_changed: {},
  mfa_enabled: { btnText: 'Mở cài đặt bảo mật', btnPath: '/settings.html' },
  mfa_disabled: { btnText: 'Bật lại bảo mật 2 lớp', btnPath: '/settings.html' },
  mfa_off_admin: { btnText: 'Mở cài đặt', btnPath: '/settings.html' },
  recovery_used: { btnText: 'Tạo mã dự phòng mới', btnPath: '/settings.html' },
  recovery_regen: {},
  sessions_revoked: { scope: 'Các phiên đăng nhập vừa bị thu hồi' },
  disabled: {}
};

// kind: 'must' = luôn gửi (liên quan an toàn tài khoản), 'opt' = người dùng hoặc quản trị viên được phép tắt.
const META = {
  verify: { kind: 'must', label: 'Mã xác thực email', when: 'Khi đăng ký, thêm hoặc đổi email' },
  locked: { kind: 'must', label: 'Tài khoản bị tạm khóa', when: 'Nhập sai mật khẩu quá số lần cho phép' },
  password_changed: { kind: 'must', label: 'Đã đổi mật khẩu', when: 'Người dùng đổi mật khẩu' },
  password_reset_admin: { kind: 'must', label: 'Quản trị viên đặt lại mật khẩu', when: 'Admin bấm đặt lại mật khẩu' },
  code_changed: { kind: 'must', label: 'Đổi mã đăng nhập', when: 'Người dùng đổi username' },
  email_changed: { kind: 'must', label: 'Đổi email', when: 'Gửi tới email cũ khi đổi sang email khác' },
  mfa_disabled: { kind: 'must', label: 'Tắt xác thực 2 lớp', when: 'Người dùng tắt TOTP hoặc xóa passkey' },
  mfa_off_admin: { kind: 'must', label: 'Admin tắt xác thực 2 lớp', when: 'Admin tắt 2 lớp cho tài khoản' },
  recovery_used: { kind: 'must', label: 'Đã dùng mã dự phòng', when: 'Đăng nhập bằng mã dự phòng' },
  disabled: { kind: 'must', label: 'Tài khoản bị khóa', when: 'Admin khóa tài khoản' },
  welcome: { kind: 'opt', label: 'Email chào mừng', when: 'Một lần duy nhất, khi đã xác thực email và hoàn thiện hồ sơ' },
  login_new: { kind: 'opt', label: 'Đăng nhập trên thiết bị mới', when: 'Đăng nhập từ trình duyệt chưa từng dùng' },
  mfa_enabled: { kind: 'opt', label: 'Bật xác thực 2 lớp', when: 'Bật TOTP hoặc thêm passkey' },
  recovery_regen: { kind: 'opt', label: 'Tạo mã dự phòng mới', when: 'Tạo lại bộ mã dự phòng' },
  sessions_revoked: { kind: 'opt', label: 'Đăng xuất thiết bị', when: 'Đăng xuất một, nhiều hoặc mọi thiết bị' }
};
const CATALOG = Object.keys(EVENTS).map(id => ({ id, ...META[id] }));
const OPTIONAL = CATALOG.filter(x => x.kind === 'opt');

function deviceOf(ua) {
  ua = String(ua || '');
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Không rõ';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Trình duyệt';
  return br + ' trên ' + os;
}
// Không có req (thao tác của admin, hệ thống): chỉ có giờ, không có thiết bị/vị trí để khỏi hiển thị sai.
function ctxOf(req) {
  const time = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) + ' (GMT+7)';
  if (!req || !req.headers) return { time };
  const h = req.headers;
  const dec = v => { try { return decodeURIComponent(v); } catch { return v; } };
  const place = [h['x-vercel-ip-city'], h['x-vercel-ip-country']].filter(Boolean).map(dec).join(', ');
  return { time, device: deviceOf(h['user-agent']), place: place || 'Không xác định' };
}

// {{> partial}}, {{#if k}}...{{/if}} (không lồng nhau), {{{raw}}}, {{escaped}}
function fill(tpl, v, plain) {
  let o = tpl.replace(/\{\{> (\w+)\}\}/g, (_, n) => readT('partials/' + n + '.html'));
  o = o.replace(/\{\{#if (\w+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_, k, inner) => (v[k] ? inner : ''));
  o = o.replace(/\{\{\{(\w+)\}\}\}/g, (_, k) => String(v[k] == null ? '' : v[k]));
  return o.replace(/\{\{(\w+)\}\}/g, (_, k) => (plain ? String(v[k] == null ? '' : v[k]) : esc(v[k])));
}

function render(event, vars = {}) {
  if (!Object.hasOwn(EVENTS, event)) throw new Error('Mail không tồn tại: ' + event);
  const raw = readT(event + '.html');
  const meta = k => ((raw.match(new RegExp('<!--' + k + ': ([\\s\\S]*?)-->')) || [])[1] || '').trim();
  const def = EVENTS[event];
  const v = { expiresMin: 10, appUrl: appUrl(), ...def, ...vars };
  v.accent = meta('tone') === 'warn' ? AMBER : RED;
  if (def.btnPath && v.appUrl) v.btnUrl = v.appUrl + def.btnPath;
  if (v.logoUrl == null && v.appUrl) v.logoUrl = v.appUrl + '/img/icons/icon-192.png';
  const body = raw.replace(/<!--[a-z]+: [\s\S]*?-->\n?/g, '');
  const title = fill(meta('subject'), v);
  const heading = meta('heading') ? fill(meta('heading'), v) : title;
  const html = fill(readT('base.html'), { ...v, title, heading, preheader: fill(meta('preheader'), v), content: fill(body, v) });
  const text = html.replace(/<(style|title)[\s\S]*?<\/\1>/g, '').replace(/<\/td>/g, ': ').replace(/<\/(p|tr|h1|table)>|<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, '').replace(/&middot;/g, '·').replace(/&copy;/g, '©').replace(/&#8203;|&zwnj;/g, '').replace(/&#123;/g, '{').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/: \n/g, '\n').split('\n').map(s => s.trim()).filter(Boolean).join('\n');
  return { subject: '[BCC] ' + fill(meta('subject'), v, true), html, text };
}

let tx = null;
const smtp = () => tx || (tx = require('nodemailer').createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: Number(process.env.SMTP_PORT) || 465,
  secure: (Number(process.env.SMTP_PORT) || 465) === 465,
  auth: { user: process.env.SMTP_USER, pass: String(process.env.SMTP_PASS || '').replace(/\s+/g, '') },
  connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 8000
}));

const configured = () => !!(process.env.SMTP_USER && process.env.SMTP_PASS);

// send() trả true (đã gửi), null (bỏ qua vì chạy local chưa có key), false (lỗi).
async function send(to, event, vars = {}) {
  const m = render(event, vars);
  if (!configured()) {
    // Local: bỏ qua và in mã ra terminal. Trên Vercel: coi là lỗi để không báo "đã gửi" sai sự thật.
    console.warn('[mail] Chưa cấu hình SMTP_USER / SMTP_PASS:', event, '->', to, vars.code && !process.env.VERCEL ? '(mã ' + vars.code + ')' : '');
    return process.env.VERCEL ? false : null;
  }
  try {
    await smtp().sendMail({ from: process.env.MAIL_FROM || 'BCC <' + process.env.SMTP_USER + '>', to, subject: m.subject, html: m.html, text: m.text });
    return true;
  } catch (e) { console.error('[mail smtp]', e.message); return false; }
}

// Thông tin hiển thị trong mail: họ tên trong hồ sơ (chưa có thì dùng mã tài khoản), mã LMS, cơ sở.
async function profileOf(uid) {
  try {
    const c = (await db.profileGet(uid)).config || {};
    return { name: String(c.hoTen || '').trim() || uid, username: uid, maLms: String(c.maLms || '').trim(), chiNhanh: String(c.chiNhanh || '').trim(), hasName: !!String(c.hoTen || '').trim() };
  } catch { return { name: uid, username: uid, maLms: '', chiNhanh: '', hasName: false }; }
}
const nameOf = async uid => (await profileOf(uid)).name;

// Dòng tài khoản; chưa chạy migration (thiếu cột mail_off, welcome_sent_at) thì đọc bản rút gọn.
async function accRow(uid) {
  const id = encodeURIComponent(uid);
  try { return (await db.sbq('GET', 'accounts?select=email,email_verified_at,mail_off,welcome_sent_at&user_id=eq.' + id))[0] || null; }
  catch (e) {
    if (!missing(e)) throw e;
    const r = (await db.sbq('GET', 'accounts?select=email,email_verified_at&user_id=eq.' + id))[0];
    return r ? { ...r, legacy: true } : null;
  }
}

// Có được gửi loại mail này không: loại bắt buộc luôn gửi; loại tùy chọn bị chặn nếu admin tắt toàn hệ thống hoặc người dùng tự tắt.
function allowed(event, row) {
  if (META[event].kind === 'must') return true;
  if ((cfg.MAIL_OFF || []).includes(event)) return false;
  if (cfg.MAIL_USER_OPTOUT && Array.isArray(row && row.mail_off) && row.mail_off.includes(event)) return false;
  return true;
}

// Gửi cho email ĐÃ XÁC THỰC của tài khoản. Không bao giờ ném lỗi để không làm hỏng luồng chính.
// req có thể là null (thao tác của admin/hệ thống). Phải await trên Vercel, vì tiến trình bị dừng ngay sau khi trả response.
// Trả true (đã gửi), null (bỏ qua: bị tắt, chưa có email xác thực hoặc chạy local chưa có SMTP), false (lỗi).
// vars.force = true: bỏ qua cấu hình bật/tắt (dùng cho "gửi thử" của admin).
async function notify(req, uid, event, vars = {}) {
  try {
    const { force, ...rest } = vars;
    const r = await accRow(uid);
    const to = rest.to || (r && r.email_verified_at && r.email);
    if (!to) return null;
    if (!force && !allowed(event, r)) return null;
    const p = await profileOf(uid);
    return await send(to, event, { name: p.name, username: uid, maLms: p.maLms, chiNhanh: p.chiNhanh, ...ctxOf(req), ...rest });
  } catch (e) {
    console.error('[mail]', e.message);
    return false;
  }
}

// Gửi thử cho chính admin: báo rõ lý do nếu không gửi được, trả về địa chỉ đã nhận.
async function test(uid, event, vars) {
  const r = await accRow(uid);
  if (!r || !r.email) return { error: 'Tài khoản ' + uid + ' chưa có email' };
  if (!r.email_verified_at) return { error: 'Email ' + r.email + ' chưa được xác thực' };
  if (!configured()) return { error: 'Máy chủ chưa có SMTP_USER / SMTP_PASS (chạy local: thêm vào .env.local rồi khởi động lại)' };
  try {
    const p = await profileOf(uid), m = render(event, { name: p.name, username: uid, maLms: p.maLms, chiNhanh: p.chiNhanh, ...ctxOf(null), ...vars });
    await smtp().sendMail({ from: process.env.MAIL_FROM || 'BCC <' + process.env.SMTP_USER + '>', to: r.email, subject: m.subject, html: m.html, text: m.text });
    return { to: r.email };
  } catch (e) { console.error('[mail test]', e.message); return { error: 'Lỗi SMTP: ' + e.message }; }
}

// Mail chào mừng: đúng một lần cho mỗi tài khoản, khi ĐÃ xác thực email VÀ đã có họ tên trong hồ sơ.
// Gọi được ở nhiều chỗ (sau xác thực email, sau khi lưu hồ sơ): thứ tự nào đến trước thì điều kiện sau mới đủ, và cột welcome_sent_at
// được "giành" bằng một lệnh UPDATE có điều kiện nên hai yêu cầu chạy song song cũng không gửi đôi.
async function welcomeOnce(req, uid) {
  try {
    const r = await accRow(uid);
    if (!r || !r.email_verified_at || !r.email) return null;
    const p = await profileOf(uid);
    if (!p.hasName) return null;
    const id = encodeURIComponent(uid);
    if (r.legacy) return null; // chưa chạy migration: không có cột đánh dấu nên không dám gửi, tránh gửi lặp
    if (r.welcome_sent_at) return null;
    const got = await db.sbq('PATCH', 'accounts?select=user_id&user_id=eq.' + id + '&welcome_sent_at=is.null', { body: { welcome_sent_at: new Date().toISOString() }, prefer: 'return=representation' });
    if (!got.length) return null;
    const ok = await notify(req, uid, 'welcome');
    if (ok === false) await db.sbq('PATCH', 'accounts?user_id=eq.' + id, { body: { welcome_sent_at: null }, prefer: 'return=minimal' }).catch(() => {});
    return ok;
  } catch (e) {
    console.error('[mail welcome]', e.detail || e.message);
    return false;
  }
}

// Mã xác thực 6 số: lưu bản băm, không lưu mã gốc
const newCode = () => String(crypto.randomInt(0, 1e6)).padStart(6, '0');
const hashCode = (uid, email, code) => crypto.createHmac('sha256', getEnv().SESSION_SECRET).update([uid, String(email).toLowerCase(), code].join('|')).digest('hex');

module.exports = { test, notify, send, render, newCode, hashCode, nameOf, profileOf, welcomeOnce, accRow, allowed, EVENTS, META, CATALOG, OPTIONAL };