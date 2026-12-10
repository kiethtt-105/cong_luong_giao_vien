// Gửi mail xác thực và mail cảnh báo bảo mật. Hai cách gửi, ưu tiên theo thứ tự:
//   1) SMTP (Gmail...): cần SMTP_USER, SMTP_PASS (và package nodemailer). Tùy chọn: SMTP_HOST, SMTP_PORT.
//   2) Resend qua REST: cần RESEND_API_KEY.
// Chung: MAIL_FROM (tùy chọn), APP_URL (vd: https://bcc.vercel.app)
// Không cấu hình gì thì chỉ in ra console (tiện chạy local, mã xác thực hiện trong terminal).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, getEnv } = require('./_lib');

const BASE = fs.readFileSync(path.join(__dirname, '_mail', 'base.html'), 'utf8');
const RED = '#a81019', AMBER = '#b45309';
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const appUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');

// Danh sách mail. warn = true: hiện khối "Không phải bạn?" và dùng màu cam.
const EVENTS = {
  verify:           { subject: 'Mã xác thực email', title: 'Xác thực email của bạn', intro: v => `Xin chào <b>${esc(v.name)}</b>, nhập mã dưới đây để xác thực email cho tài khoản BCC.`, code: true },
  login_new:        { subject: 'Đăng nhập mới vào tài khoản', title: 'Có đăng nhập mới', intro: v => `Tài khoản <b>${esc(v.name)}</b> vừa đăng nhập từ một thiết bị.`, details: true, warn: true },
  password_changed: { subject: 'Mật khẩu đã được đổi', title: 'Mật khẩu đã được đổi', intro: v => `Mật khẩu của tài khoản <b>${esc(v.name)}</b> vừa được thay đổi. Các thiết bị khác đã bị đăng xuất.`, details: true, warn: true },
  code_changed:     { subject: 'Mã giáo viên đã được đổi', title: 'Mã giáo viên đã được đổi', intro: v => `Mã đăng nhập của bạn đổi từ <b>${esc(v.oldCode)}</b> thành <b>${esc(v.name)}</b>.`, details: true, warn: true },
  email_changed:    { subject: 'Email tài khoản đã được đổi', title: 'Email tài khoản đã được đổi', intro: v => `Email nhận thông báo của tài khoản <b>${esc(v.name)}</b> vừa đổi sang <b>${esc(v.newEmail)}</b>. Bạn nhận thư này vì đây là email cũ.`, details: true, warn: true },
  mfa_enabled:      { subject: 'Đã bật xác thực 2 lớp', title: 'Đã bật xác thực 2 lớp', intro: v => `Phương thức <b>${esc(v.method)}</b> vừa được bật cho tài khoản <b>${esc(v.name)}</b>.`, details: true, warn: true },
  mfa_disabled:     { subject: 'Đã tắt xác thực 2 lớp', title: 'Đã tắt xác thực 2 lớp', intro: v => `Phương thức <b>${esc(v.method)}</b> vừa bị tắt trên tài khoản <b>${esc(v.name)}</b>. Tài khoản của bạn đang kém an toàn hơn.`, details: true, warn: true },
  recovery_used:    { subject: 'Mã dự phòng đã được dùng', title: 'Một mã dự phòng đã được dùng', intro: v => `Một mã dự phòng vừa dùng để đăng nhập vào <b>${esc(v.name)}</b>.`, details: true, warn: true },
  recovery_regen:   { subject: 'Đã tạo lại mã dự phòng', title: 'Đã tạo lại mã dự phòng', intro: v => `Bộ mã dự phòng của <b>${esc(v.name)}</b> vừa được tạo mới. Các mã cũ không còn dùng được.`, details: true, warn: true },
  sessions_revoked: { subject: 'Đã đăng xuất các thiết bị', title: 'Đã đăng xuất các thiết bị khác', intro: v => `Các phiên đăng nhập của <b>${esc(v.name)}</b> vừa bị thu hồi.`, details: true, warn: true },
  locked:           { subject: 'Nhiều lần đăng nhập sai', title: 'Nhiều lần đăng nhập sai', intro: v => `Tài khoản <b>${esc(v.name)}</b> bị khóa tạm thời vì nhập sai nhiều lần.`, details: true, warn: true },
  disabled:         { subject: 'Tài khoản đã bị vô hiệu hóa', title: 'Tài khoản đã bị vô hiệu hóa', intro: v => `Tài khoản <b>${esc(v.name)}</b> đã bị quản trị viên vô hiệu hóa. Liên hệ quản trị viên nếu bạn cần hỗ trợ.` }
};

function deviceOf(ua) {
  ua = String(ua || '');
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Không rõ';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Trình duyệt';
  return br + ' trên ' + os;
}
function ctxOf(req) {
  const h = (req && req.headers) || {};
  const dec = v => { try { return decodeURIComponent(v); } catch { return v; } };
  const place = [h['x-vercel-ip-city'], h['x-vercel-ip-country']].filter(Boolean).map(dec).join(', ');
  return { time: new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }), device: deviceOf(h['user-agent']), place: place || 'Không xác định' };
}

const row = (k, v) => `<tr><td style="padding:6px 0;font-size:13px;color:#7a6a6e;width:90px;">${esc(k)}</td><td style="padding:6px 0;font-size:14px;color:#2a1a1e;"><b>${esc(v)}</b></td></tr>`;

function render(event, v) {
  const e = EVENTS[event];
  if (!e) throw new Error('Mail không tồn tại: ' + event);
  let block = '';
  if (e.code) {
    block = `<div style="text-align:center;margin:0 0 12px;"><span style="display:inline-block;padding:14px 26px;background:#fbeff0;border:1px dashed #d9a3a8;border-radius:12px;font-family:Consolas,'Courier New',monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:${RED};">${esc(v.code)}</span></div>`
      + `<p style="margin:0 0 20px;font-size:13px;color:#7a6a6e;text-align:center;">Mã hết hạn sau <b>${esc(v.expiresMin || 10)} phút</b>.</p>`;
  } else if (e.details) {
    block = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px;width:100%;background:#faf6f7;border-radius:10px;padding:8px 14px;">${row('Thời gian', v.time)}${row('Thiết bị', v.device)}${row('Vị trí', v.place)}</table>`;
  }
  const url = appUrl() + '/settings.html';
  const warn = e.warn ? `<div style="margin:0 0 20px;padding:14px 16px;background:#fff7ed;border-left:4px solid ${AMBER};border-radius:6px;font-size:13px;line-height:1.6;color:#7c2d12;"><b>Không phải bạn?</b> Hãy đổi mật khẩu và đăng xuất các thiết bị ngay.${appUrl() ? ` <a href="${esc(url)}" style="color:${AMBER};font-weight:600;">Mở cài đặt</a>` : ''}</div>` : '';
  const note = e.code ? 'Nếu bạn không yêu cầu mã này, hãy bỏ qua email. Không chia sẻ mã với bất kỳ ai, kể cả người tự xưng là quản trị viên.' : 'Thông báo này gửi tự động để bạn nắm được hoạt động trên tài khoản.';
  const intro = e.intro(v);
  const map = { title: esc(e.title), preheader: esc(e.code ? 'Mã của bạn là ' + v.code : e.title), accent: e.warn ? AMBER : RED, intro, block, warn, note };
  const html = BASE.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in map ? map[k] : ''));
  const text = [e.title, intro.replace(/<[^>]+>/g, ''), e.code ? 'Mã: ' + v.code : e.details ? `Thời gian: ${v.time}\nThiết bị: ${v.device}\nVị trí: ${v.place}` : '', e.warn ? 'Không phải bạn? Hãy đổi mật khẩu và đăng xuất các thiết bị ngay.' : ''].filter(Boolean).join('\n\n');
  return { subject: '[BCC] ' + e.subject, html, text };
}

let tx = null;
const smtp = () => tx || (tx = require('nodemailer').createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: Number(process.env.SMTP_PORT) || 465,
  secure: (Number(process.env.SMTP_PORT) || 465) === 465,
  auth: { user: process.env.SMTP_USER, pass: String(process.env.SMTP_PASS || '').replace(/\s+/g, '') },
  connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 8000
}));

async function send(to, event, vars) {
  const m = render(event, vars);
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    try {
      await smtp().sendMail({ from: process.env.MAIL_FROM || 'BCC <' + process.env.SMTP_USER + '>', to, subject: m.subject, html: m.html, text: m.text });
      return true;
    } catch (e) { console.error('[mail smtp]', e.message); return false; }
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    // Local: bỏ qua và in mã ra terminal. Trên Vercel: coi là lỗi để không báo "đã gửi" sai sự thật.
    console.warn('[mail] Chưa cấu hình SMTP hoặc RESEND_API_KEY:', event, '->', to, vars.code && !process.env.VERCEL ? '(mã ' + vars.code + ')' : '');
    return process.env.VERCEL ? false : null;
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 6000);
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: ac.signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.MAIL_FROM || 'BCC <onboarding@resend.dev>', to: [to], subject: m.subject, html: m.html, text: m.text })
    });
    if (!r.ok) console.error('[mail]', r.status, (await r.text()).slice(0, 200));
    return r.ok;
  } finally { clearTimeout(t); }
}

// send() trả true (đã gửi), null (bỏ qua vì chạy local chưa có key), false (lỗi).
// Gửi cho email ĐÃ XÁC THỰC của tài khoản. Không bao giờ ném lỗi để không làm hỏng luồng chính.
// Phải await trên Vercel, vì tiến trình bị dừng ngay sau khi trả response.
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