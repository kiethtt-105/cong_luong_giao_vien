// Gửi mail xác thực và mail cảnh báo bảo mật. Template nằm riêng từng file trong src/mail/ (base.html, partials/, <sự-kiện>.html).
// Hai cách gửi (chọn bằng MAIL_PROVIDER = smtp | resend | auto, mặc định auto):
//   smtp   : cần SMTP_USER, SMTP_PASS (và package nodemailer). Tùy chọn: SMTP_HOST (mặc định smtp.gmail.com), SMTP_PORT (mặc định 465).
//   resend : cần RESEND_API_KEY và MAIL_FROM thuộc domain đã xác thực (không có thì chỉ gửi được tới chủ tài khoản Resend).
//   auto   : thử SMTP trước, lỗi thì thử Resend (chỉ khi cả hai đã cấu hình).
// Chung: MAIL_FROM (tùy chọn), APP_URL (vd: https://bcc.vercel.app, dùng cho logo và nút trong mail).
// Không cấu hình gì thì chỉ in ra console (tiện chạy local, mã xác thực hiện trong terminal).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, getEnv } = require('./_lib');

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
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const appUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');

// Mỗi sự kiện là một file src/mail/<tên>.html. Ở đây chỉ khai báo biến mặc định.
const EVENTS = {
  verify: {}, welcome: { btnText: 'Mở BCC', btnPath: '/index.html' }, login_new: {}, locked: {},
  password_changed: {}, password_reset_admin: {}, code_changed: {}, email_changed: {},
  mfa_enabled: {}, mfa_disabled: {}, mfa_off_admin: { btnText: 'Mở cài đặt', btnPath: '/settings.html' },
  recovery_used: {}, recovery_regen: {}, sessions_revoked: { scope: 'Các phiên đăng nhập vừa bị thu hồi' }, disabled: {}
};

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
function fill(tpl, v) {
  let o = tpl.replace(/\{\{> (\w+)\}\}/g, (_, n) => readT('partials/' + n + '.html'));
  o = o.replace(/\{\{#if (\w+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_, k, inner) => (v[k] ? inner : ''));
  o = o.replace(/\{\{\{(\w+)\}\}\}/g, (_, k) => String(v[k] == null ? '' : v[k]));
  return o.replace(/\{\{(\w+)\}\}/g, (_, k) => esc(v[k]));
}

function render(event, vars = {}) {
  if (!Object.hasOwn(EVENTS, event)) throw new Error('Mail không tồn tại: ' + event);
  const raw = readT(event + '.html');
  const meta = k => ((raw.match(new RegExp('<!--' + k + ': ([\\s\\S]*?)-->')) || [])[1] || '').trim();
  const def = EVENTS[event];
  const v = { expiresMin: 10, appUrl: appUrl(), ...def, ...vars };
  v.accent = meta('tone') === 'warn' ? AMBER : RED;
  if (def.btnPath) v.btnUrl = v.appUrl + def.btnPath;
  const body = raw.replace(/<!--[a-z]+: [\s\S]*?-->\n?/g, '');
  const title = fill(meta('subject'), v);
  const html = fill(readT('base.html'), { ...v, title, preheader: fill(meta('preheader'), v), content: fill(body, v) });
  const text = html.replace(/<(style|title)[\s\S]*?<\/\1>/g, '').replace(/<\/td>/g, ': ').replace(/<\/(p|tr|h1|table)>|<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&middot;/g, '·').replace(/&copy;/g, '©').replace(/&#8203;|&zwnj;/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/: \n/g, '\n').split('\n').map(s => s.trim()).filter(Boolean).join('\n');
  return { subject: '[BCC] ' + title, html, text };
}

let tx = null;
const smtp = () => tx || (tx = require('nodemailer').createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: Number(process.env.SMTP_PORT) || 465,
  secure: (Number(process.env.SMTP_PORT) || 465) === 465,
  auth: { user: process.env.SMTP_USER, pass: String(process.env.SMTP_PASS || '').replace(/\s+/g, '') },
  connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 8000
}));

const viaSmtp = (to, m) => smtp().sendMail({ from: process.env.MAIL_FROM || 'BCC <' + process.env.SMTP_USER + '>', to, subject: m.subject, html: m.html, text: m.text });

async function viaResend(to, m) {
  if (!process.env.MAIL_FROM) console.warn('[mail] Resend chưa có MAIL_FROM: đang dùng onboarding@resend.dev, chỉ gửi được tới email chủ tài khoản Resend');
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 6000);
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: ac.signal,
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.MAIL_FROM || 'BCC <onboarding@resend.dev>', to: [to], subject: m.subject, html: m.html, text: m.text })
    });
    if (!r.ok) throw new Error('resend ' + r.status + ' ' + (await r.text()).slice(0, 200));
  } finally { clearTimeout(t); }
}

// Thứ tự thử các cách gửi theo MAIL_PROVIDER và những gì đã cấu hình
function providers() {
  const hasS = !!(process.env.SMTP_USER && process.env.SMTP_PASS), hasR = !!process.env.RESEND_API_KEY;
  const p = String(process.env.MAIL_PROVIDER || 'auto').toLowerCase();
  const list = [];
  if (p === 'resend') { if (hasR) list.push(['resend', viaResend]); }
  else if (p === 'smtp') { if (hasS) list.push(['smtp', viaSmtp]); }
  else { if (hasS) list.push(['smtp', viaSmtp]); if (hasR) list.push(['resend', viaResend]); }
  return list;
}

// send() trả true (đã gửi), null (bỏ qua vì chạy local chưa có key), false (lỗi).
async function send(to, event, vars = {}) {
  const m = render(event, vars);
  const list = providers();
  if (!list.length) {
    // Local: bỏ qua và in mã ra terminal. Trên Vercel: coi là lỗi để không báo "đã gửi" sai sự thật.
    console.warn('[mail] Chưa cấu hình SMTP hoặc RESEND_API_KEY:', event, '->', to, vars.code && !process.env.VERCEL ? '(mã ' + vars.code + ')' : '');
    return process.env.VERCEL ? false : null;
  }
  for (const [name, fn] of list) {
    try { await fn(to, m); return true; }
    catch (e) { console.error('[mail ' + name + ']', e.message); }
  }
  return false;
}

// Gửi cho email ĐÃ XÁC THỰC của tài khoản. Không bao giờ ném lỗi để không làm hỏng luồng chính.
// req có thể là null (thao tác của admin/hệ thống). Phải await trên Vercel, vì tiến trình bị dừng ngay sau khi trả response.
async function notify(req, uid, event, vars = {}) {
  try {
    const r = (await db.sbq('GET', 'accounts?select=email,email_verified_at&user_id=eq.' + encodeURIComponent(uid)))[0];
    const to = vars.to || (r && r.email_verified_at && r.email);
    if (!to) return false;
    return await send(to, event, { name: uid, ...ctxOf(req), ...vars });
  } catch (e) {
    console.error('[mail]', e.message);
    return false;
  }
}

// Mã xác thực 6 số: lưu bản băm, không lưu mã gốc
const newCode = () => String(crypto.randomInt(0, 1e6)).padStart(6, '0');
const hashCode = (uid, email, code) => crypto.createHmac('sha256', getEnv().SESSION_SECRET).update([uid, String(email).toLowerCase(), code].join('|')).digest('hex');

module.exports = { notify, send, render, newCode, hashCode, EVENTS };
