const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const lsDel = k => { try { localStorage.removeItem(k); } catch {} };

const UID = lsGet('gv_uid') || '';
const uk = k => k + ':' + UID;
const CACHE_KEY = uk('gv_cache_v4');
const QUEUE_KEY = uk('gv_queue_v1');
const FLAG_KEY = uk('gv_flags_v1');
const NAV_KEY = uk('gv_nav');
const SAL_KEY = 'gv_sal';

const CACHE_PII = ['emailMindx', 'emailCaNhan', 'maHr', 'ngayVao'];
const CACHE_TTL = 14 * 864e5;
const stripPii = d => {
  if (!d || !d.cfg || typeof d.cfg !== 'object') return d;
  const cfg = { ...d.cfg };
  CACHE_PII.forEach(k => { delete cfg[k]; });
  return { ...d, cfg };
};
const readCache = () => {
  try {
    const d = JSON.parse(lsGet(CACHE_KEY) || 'null');
    // Chỉ xóa cache quá hạn khi đang online và không còn ca chờ gửi: offline thì dữ liệu cũ vẫn tốt hơn là màn hình trống
    if (d && d.savedAt && Date.now() - d.savedAt > CACHE_TTL && navigator.onLine && !readQueue().length) { lsDel(CACHE_KEY); return null; }
    return d;
  } catch { return null; }
};
const writeCache = d => {
  try { return lsSet(CACHE_KEY, JSON.stringify(stripPii(d))); } catch { return false; }
};
// Xin trình duyệt giữ dữ liệu lâu dài (tránh bị tự dọn khi thiếu bộ nhớ / lâu không mở)
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch {}
const patchCache = p => { const d = readCache(); if (d) writeCache({ ...d, ...p }); };
const readQueue = () => { try { const q = JSON.parse(lsGet(QUEUE_KEY) || '[]'); return Array.isArray(q) ? q : []; } catch { return []; } };

const Auth = {
  login(uid) {
    const prev = lsGet('gv_uid');

    if (prev && prev !== uid) {
      ['gv_cache_v4', 'gv_type', 'gv_bu', 'gv_nav'].forEach(k => lsDel(k + ':' + prev));
      lsDel('gv_mfa_' + prev);
      try { sessionStorage.removeItem('gv_cfgdraft:' + prev); sessionStorage.removeItem('gv_open'); } catch {}
    }
    ['gv_cache_v4', 'gv_queue_v1', 'gv_tab'].forEach(lsDel);
    lsSet('gv_uid', uid);
    lsSet('gv_code', uid);
  },
  wipe() {
    lsDel(CACHE_KEY);
    lsDel(QUEUE_KEY);
    lsDel(FLAG_KEY);
    lsDel(uk('gv_pdel'));
    lsDel(uk('gv_type'));
    lsDel(uk('gv_bu'));
    lsDel('gv_mfa_' + UID);
    try { sessionStorage.removeItem(NAV_KEY); sessionStorage.removeItem(SAL_KEY); sessionStorage.removeItem(uk('gv_rctext')); sessionStorage.removeItem('gv_cfgdraft:' + UID); sessionStorage.removeItem('gv_open'); } catch {}
    lsDel('gv_uid');
    lsDel('gv_seen');
  }
};

function gotoLogin(reason = '', msg = '') {
  try { sessionStorage.removeItem(SAL_KEY); } catch {}
  const q = new URLSearchParams();
  if (reason) q.set('r', reason);
  if (msg) q.set('m', msg);
  if (/settings\.html$/.test(location.pathname)) q.set('next', 'settings.html');
  location.replace('/login.html' + (q.toString() ? '?' + q : ''));
}

const Busy = (() => {
  let n = 0;
  return d => { n = Math.max(0, n + d); document.documentElement.classList.toggle('is-busy', n > 0); };
})();
const trackBtn = (b, r) => {
  if (!r || typeof r.then !== 'function') return;
  const isBtn = !!b && b.classList.contains('btn');
  if (isBtn) b.classList.add('loading');
  let k = 0;
  const timer = setTimeout(() => { if (!tPend && !toast.tok) k = toast.load('Đang xử lý...'); }, 350);
  const done = () => {
    clearTimeout(timer);
    if (isBtn) b.classList.remove('loading');
    if (k) toast.settle(k, '');
  };
  r.then(done, done);
};

const Api = (() => {
  class ApiError extends Error {
    constructor(message, code, status) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }

  let expiredHandler = () => {};

  async function request(method, url, body, opts = {}) {
    Busy(1);
    try { return await request0(method, url, body, opts); } finally { Busy(-1); }
  }

  async function request0(method, url, body, { silent = false, timeout = 20000 } = {}) {
    let res, json = null;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeout);
    try {
      try {
        res = await fetch(url, {
          method,
          credentials: 'same-origin',
          headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: ctl.signal
        });
        try { json = await res.json(); } catch {}
      } catch {
        if (ctl.signal.aborted) throw new ApiError('Máy chủ phản hồi quá chậm, hãy thử lại', 'TIMEOUT', 0);
        throw new ApiError('Không kết nối được máy chủ', 'NETWORK', 0);
      }
    } finally {
      clearTimeout(timer);
    }

    if (!json) throw new ApiError('Phản hồi không hợp lệ từ máy chủ', 'BAD_RESPONSE', res.status);

    if (!json.ok) {
      const err = new ApiError(json.error || 'Lỗi không xác định', json.code || 'ERROR', res.status);
      if (err.code === 'SESSION_EXPIRED' && !silent) expiredHandler(err.message);
      throw err;
    }
    return json.data;
  }

  const call = (action, body = {}) => {

    if (UID && lsGet('gv_uid') !== UID) {
      const msg = 'Tài khoản đã thay đổi ở tab khác, hãy đăng nhập lại';
      expiredHandler(msg);
      return Promise.reject(new ApiError(msg, 'SESSION_EXPIRED', 401));
    }

    return request('POST', '/api/data', { action, uid: UID, ...body });
  };

  return {
    ApiError,
    onExpired: fn => { expiredHandler = fn; },
    login: (code, pin) => request('POST', '/api/auth?action=login', { code, pin }),

    verifyPassword: async (code, pin) => {
      try { return await request('POST', '/api/auth?action=verifyPassword', { code, pin }, { silent: true }); }
      catch (e) { if ([404, 405, 501].includes(e.status)) return request('POST', '/api/auth?action=login', { code, pin }, { silent: true }); throw e; }
    },
    register: (code, pin, email) => request('POST', '/api/auth?action=register', { code, pin, email }),
    sendEmailCode: (email, pin) => request('POST', '/api/auth?action=sendEmailCode', { email, pin }),
    verifyEmail: code => request('POST', '/api/auth?action=verifyEmail', { code }),
    emailStatus: () => request('GET', '/api/auth?action=emailStatus'),
    mailPrefs: () => request('GET', '/api/auth?action=mailPrefs'),
    saveMailPrefs: off => request('POST', '/api/auth?action=mailPrefsSave', { off }),
    password: (old, pin) => request('POST', '/api/auth?action=password', { old, pin }),
    changeCode: (pin, code) => request('POST', '/api/auth?action=changeCode', { pin, code }),
    logout: () => request('POST', '/api/auth?action=logout', {}, { silent: true }),
    session: (silent = false) => request('GET', '/api/auth?action=session', undefined, { silent }),
    sessions: () => request('GET', '/api/auth?action=sessions'),
    revokeSession: id => request('POST', '/api/auth?action=revokeSession', { id }),
    revokeOthers: () => request('POST', '/api/auth?action=revokeOthers', {}),
    revokeAll: () => request('POST', '/api/auth?action=revokeAll', {}),
    bootstrap: year => call('bootstrap', { year }),
    saveShifts: rows => call('save', { rows }),
    deleteShifts: ids => call('remove', { ids }),
    history: () => call('history'),
    trash: () => call('trash'),
    restoreShifts: ids => call('restore', { ids }),
    purgeShifts: ids => call('purge', { ids }),
    emptyTrash: () => call('emptyTrash'),
    catalog: () => call('catalog'),
    classList: () => call('classList'),
    classSave: cls => call('classSave', { cls }),
    classDelete: id => call('classDelete', { id }),
    adminStats: () => request('POST', '/api/admin', { action: 'adminStats' }),
    addShift: (start, end) => call('shiftAdd', { start, end }),
    sendFeedback: f => call('feedbackSend', f),
    getProfile: () => call('getProfile'),
    saveProfile: config => call('saveProfile', { config }),
    passkeyBegin: () => request('POST', '/api/auth?action=passkeyBegin', {}),
    passkeyLogin: body => request('POST', '/api/auth?action=passkeyLogin', body),
    mfaOptions: token => request('POST', '/api/auth?action=mfaOptions', { token }),
    mfaVerify: body => request('POST', '/api/auth?action=mfaVerify', body),
    mfa: (action, body = {}) => request('POST', '/api/mfa', { action, ...body })
  };
})();

const Fido = (() => {
  const enc = b => { let s = ''; new Uint8Array(b).forEach(x => { s += String.fromCharCode(x); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const dec = s => { let t = String(s).replace(/-/g, '+').replace(/_/g, '/'); t += '='.repeat((4 - t.length % 4) % 4); return Uint8Array.from(atob(t), c => c.charCodeAt(0)); };
  const ok = () => !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
  async function create(o) {
    const pk = { ...o, challenge: dec(o.challenge), user: { ...o.user, id: dec(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map(x => ({ ...x, id: dec(x.id) })) };

    if (!Array.isArray(pk.pubKeyCredParams) || !pk.pubKeyCredParams.length) pk.pubKeyCredParams = [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }];

    if (pk.attestation === 'direct' || pk.attestation === 'enterprise' || pk.attestation === 'indirect') pk.attestation = 'none';

    const sel = pk.authenticatorSelection;
    if (sel && sel.authenticatorAttachment === 'platform') {
      let has = false;
      try { has = !!(window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable && await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch {}
      if (!has) pk.authenticatorSelection = { ...sel, authenticatorAttachment: undefined };
    }
    let c;
    try { c = await navigator.credentials.create({ publicKey: pk }); }
    catch (e) { try { console.warn('[passkey] create thất bại', e.name, e.message, { rpId: pk.rp && pk.rp.id, host: location.hostname, attachment: pk.authenticatorSelection && pk.authenticatorSelection.authenticatorAttachment, attestation: pk.attestation }); } catch {} throw e; }
    return { id: c.id, type: c.type, transports: c.response.getTransports ? c.response.getTransports() : [], response: { clientDataJSON: enc(c.response.clientDataJSON), attestationObject: enc(c.response.attestationObject) } };
  }
  async function get(o) {
    const c = await navigator.credentials.get({ publicKey: { ...o, challenge: dec(o.challenge), allowCredentials: (o.allowCredentials || []).map(x => ({ ...x, id: dec(x.id) })) } });
    const r = c.response;
    return { id: c.id, type: c.type, response: { clientDataJSON: enc(r.clientDataJSON), authenticatorData: enc(r.authenticatorData), signature: enc(r.signature), userHandle: r.userHandle ? enc(r.userHandle) : '' } };
  }
  const msg = e => {
    const n = e && e.name;
    if (n === 'NotAllowedError') return 'Hộp thoại passkey bị đóng, hết thời gian chờ hoặc máy chưa cài đặt khóa. Thử lại và chọn Windows Hello / khóa USB / quét mã QR bằng điện thoại. Nếu dùng Windows Hello, hãy chắc chắn đã bật PIN hoặc vân tay trong Cài đặt Windows (NotAllowedError)';
    if (n === 'AbortError') return 'Yêu cầu passkey bị hủy, hãy thử lại (AbortError)';
    if (n === 'InvalidStateError') return 'Khóa này đã được đăng ký cho tài khoản';
    if (n === 'SecurityError') return 'Tên miền không khớp với cấu hình passkey của máy chủ (RP ID). Hãy mở đúng địa chỉ chính thức của trang, không dùng IP hoặc tên miền phụ khác (SecurityError)';
    if (n === 'NotSupportedError') return 'Thiết bị hoặc trình duyệt không hỗ trợ loại khóa mà máy chủ yêu cầu (NotSupportedError)';
    if (n === 'TypeError') return 'Tùy chọn passkey từ máy chủ không hợp lệ: ' + ((e && e.message) || '') + ' (TypeError)';
    return (e && e.message) || 'Có lỗi xảy ra';
  };
  return { ok, create, get, msg };
})();

const IC = {
  home: '<path d="M3 11l9-8 9 8v9a2 2 0 0 1-2 2h-4v-6H9v6H5a2 2 0 0 1-2-2z"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  up: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.7C3.9 8.4 2 12 2 12s3.5 7 10 7c1.6 0 3-.4 4.3-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  pin: '<path d="M12 21s-6-5.3-6-10.5a6 6 0 0 1 12 0C18 15.7 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.2"/>',
  chat: '<path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1-4.2A8 8 0 1 1 20 12z"/><path d="M8.5 11h7M8.5 14h4"/>',
  check: '<path d="M5 12l4 4 10-10"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  caret: '<path d="M6 9l6 6 6-6"/>',
  recon: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 12l3 3 5-6"/>',
  out: '<path d="M9 4H5v16h4M16 8l4 4-4 4M20 12H9"/>',
  list: '<path d="M5 6h14M5 12h14M5 18h9"/>',
  db: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  key: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4-2v-4z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  sound: '<path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.6v.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.01"/>',
  set: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  kbd: '<rect x="2.5" y="6" width="19" height="12" rx="3"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 15v2"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 8l9 6 9-6"/>'
};
const ico = n => '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + IC[n] + '</svg>';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const DAYS = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const parseYmd = iso => {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(y, m - 1, d);
};
const fmtDate = iso => {
  const d = parseYmd(iso);
  return DAYS[d.getDay()] + ', ' + pad(d.getDate()) + '/' + pad(d.getMonth() + 1);
};
const fmtFull = iso => (iso ? iso.split('-').reverse().join('/') : '');
const addDays = (iso, n) => {
  const d = parseYmd(iso);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 864e5);
const monthLabel = ym => 'Tháng ' + Number(ym.slice(5, 7)) + '/' + ym.slice(0, 4);
const today = () => ymd(new Date());
const ymOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1);
const stepMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  return ymOf(new Date(y, m - 1 + n, 1));
};
const newId = () => 'c' + [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('');
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const byDateAsc = (a, b) => a.date.localeCompare(b.date) || (a.start || '').localeCompare(b.start || '');
const byDateDesc = (a, b) => b.date.localeCompare(a.date) || (a.start || '').localeCompare(b.start || '');
const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : '');
// ID ca (office hour) nằm trong link LMS dạng ...?tab=0&id=%22<24 ký tự>%22. Nhận cả link, đoạn mail hoặc riêng ID
const lmsId = s => {
  let t = String(s || '');
  try { t = decodeURIComponent(t); } catch { t = t.replace(/%22/g, '"'); }
  return ((t.match(/[?&]id="?([a-f0-9]{24})(?![a-f0-9])/i) || t.match(/^\s*"?([a-f0-9]{24})"?\s*$/i) || [])[1] || '').toLowerCase();
};
const lmsUrl = id => 'https://lms.mindx.edu.vn/admin/office-hour?tab=0&id=%22' + id + '%22';
const stOf = (s, e) => {
  if (!s || !e) return 0;
  const [a, b] = s.split(':').map(Number);
  const [c, d] = e.split(':').map(Number);
  return Math.max(0, ((c * 60 + d) - (a * 60 + b)) / 60);
};
const fmtSt = n => n.toFixed(2).replace('.', ',');
const money = n => (n || 0).toLocaleString('vi-VN') + ' đ';
const initials = n => String(n || '').trim().split(/\s+/).filter(Boolean).slice(-2).map(w => w[0]).join('').toUpperCase() || 'GV';

let cfg = {}, KEYS = {};
let tPend = null;

const SEEN_KEY = 'gv_seen';
const LOCK_MSG = 'Đã khóa. Nhập mật khẩu để tiếp tục';
const lockMin = () => { const n = parseInt(GVUI.get('gv_lock'), 10); return [1, 5, 15].includes(n) ? n : 0; };
const markSeen = () => { try { localStorage.setItem(SEEN_KEY, String(Date.now())); } catch {} };
const lockDue = () => {
  const m = lockMin(), t = parseInt(GVUI.get(SEEN_KEY), 10);
  return m > 0 && t > 0 && Date.now() - t > m * 60000;
};

const FX_EVENTS = [['tap', 'Chạm nút', 'tick'], ['save', 'Lưu ca', 'chime'], ['check', 'Check ca', 'pop'], ['del', 'Xóa ca', 'thud'], ['err', 'Lỗi / cảnh báo', 'buzz']];
const FX_STYLES = [['off', 'Tắt'], ['tick', 'Tích'], ['pop', 'Pop'], ['click', 'Click'], ['chime', 'Chuông ngân'], ['bell', 'Chuông'], ['thud', 'Trầm'], ['buzz', 'Cảnh báo']];
const Sfx = (() => {
  const def = () => ({ on: true, haptic: true, vol: 0.7, ev: Object.fromEntries(FX_EVENTS.map(([k, , s]) => [k, s])) });
  const st = def();
  let ac = null;
  const ctx = () => {
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A) return null;
    if (!ac) ac = new A();
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return ac;
  };
  const note = (c, t0, f, d, type = 'sine', g = 1, f2 = 0) => {
    const o = c.createOscillator(), a = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + d);
    const v = Math.max(0.0001, g * st.vol * 0.4);
    a.gain.setValueAtTime(0.0001, t0);
    a.gain.exponentialRampToValueAtTime(v, t0 + 0.005);
    a.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    o.connect(a);
    a.connect(c.destination);
    o.start(t0);
    o.stop(t0 + d + 0.02);
  };
  const SHAPES = {
    tick: c => note(c, c.currentTime, 1900, 0.035, 'sine', 0.6),
    click: c => note(c, c.currentTime, 700, 0.03, 'square', 0.35),
    pop: c => note(c, c.currentTime, 420, 0.09, 'sine', 0.9, 760),
    chime: c => { const t = c.currentTime; note(c, t, 784, 0.18, 'sine', 0.8); note(c, t + 0.09, 1175, 0.26, 'sine', 0.8); },
    bell: c => { const t = c.currentTime; note(c, t, 1318, 0.5, 'sine', 0.7); note(c, t, 1976, 0.35, 'sine', 0.3); },
    thud: c => note(c, c.currentTime, 220, 0.14, 'sine', 1, 110),
    buzz: c => { const t = c.currentTime; note(c, t, 220, 0.09, 'sawtooth', 0.5); note(c, t + 0.11, 180, 0.12, 'sawtooth', 0.5); }
  };
  const HAP = { save: 14, check: 10, del: [14, 40, 14], err: [30, 50, 30] };
  return {
    get: () => st,
    save() {},
    unlock() { if (st.on) ctx(); },
    play(ev) {
      const style = st.ev[ev];
      if (st.on && style && style !== 'off' && SHAPES[style]) {
        const c = ctx();
        if (c) { try { SHAPES[style](c); } catch {} }
      }
      if (st.haptic && HAP[ev] && navigator.vibrate) navigator.vibrate(HAP[ev]);
    },
    preview(style) {
      const c = ctx();
      if (c && SHAPES[style]) { try { SHAPES[style](c); } catch {} }
    },
    reset() {}
  };
})();

document.addEventListener('pointerdown', () => Sfx.unlock(), { passive: true });
document.addEventListener('click', e => {
  if (e.target.tagName !== 'INPUT' && e.target.closest('button,.it,.chip,.pill,.cal-cell,.switch,[data-tab]') && !e.target.closest('[data-act="chk"],[data-act="selChk"],[data-act="selDel"],#fSave,#fNext,#fDel')) Sfx.play('tap');
}, true);
let tTok = 0;
function toast(m, o = {}) {
  const t = $('toast');
  if (/^(Lỗi|Còn thiếu|Giờ kết thúc|Link (?:LMS|checkout)|Chọn |Tối đa|Đang offline|Các ca)/.test(String(m))) Sfx.play('err');
  clearTimeout(toast.h);
  if (tPend) {
    const p = tPend;
    tPend = null;
    p();
  }
  toast.tok = 0;
  const ms = String(m);
  const kind = o.kind || (/^(Lỗi|Còn thiếu|Giờ kết thúc|Link (?:LMS|checkout)|Chọn |Tối đa|Đang offline|Các ca|Máy chủ|Chưa|Nhập|Sai|Không|Mỗi hành|Phím .* trùng|TPS)/.test(ms) ? 'err' : /^Đã |^Rank /.test(ms) ? 'ok' : 'info');
  t.dataset.k = kind;
  t.innerHTML = '<i class="t-ic">' + (kind === 'load' ? '<b class="t-spin"></b>' : ico(kind === 'ok' ? 'check' : kind === 'err' ? 'alert' : 'info')) + '</i>';
  const sp = document.createElement('span');
  sp.className = 't-tx';
  sp.textContent = ms;
  t.appendChild(sp);
  t.style.setProperty('--dur', (o.ms || 2600) + 'ms');
  t.classList.remove('on');
  void t.offsetWidth;
  if (o.label) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-act';
    b.textContent = o.label;
    b.onclick = () => {
      if (!tPend) return;
      tPend = null;
      clearTimeout(toast.h);
      t.classList.remove('on');
      if (o.onAction) o.onAction();
    };
    t.appendChild(b);
  }
  t.classList.add('on');
  if (o.sticky) {
    tPend = null;
    return;
  }
  tPend = o.onEnd || (o.label ? () => {} : null);
  toast.h = setTimeout(() => {
    t.classList.remove('on');
    if (tPend) {
      const p = tPend;
      tPend = null;
      p();
    }
  }, o.ms || 2600);
}

toast.hide = keepLoad => {
  if (keepLoad && toast.tok) return;
  clearTimeout(toast.h);
  toast.tok = 0;
  const t = $('toast');
  if (t) t.classList.remove('on');
  if (tPend) {
    const p = tPend;
    tPend = null;
    p();
  }
};
toast.load = m => {
  toast(m, { kind: 'load', sticky: true });
  toast.tok = ++tTok;
  return toast.tok;
};
toast.settle = (k, m, o) => {
  if (!k || toast.tok !== k) return;
  if (m) toast(m, o);
  else toast.hide();
};
window.addEventListener('pageshow', e => { if (e.persisted) toast.hide(); });
window.addEventListener('pagehide', () => {
  const t = $('toast');
  if (t) t.classList.remove('on');
});

function showConfirm(msg, title = 'Xác nhận') {
  return new Promise(resolve => {
    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = msg;
    $('confirmDlg').showModal();
    $('confirmOk').focus();
    const done = v => {
      $('confirmDlg').onclose = null;
      if ($('confirmDlg').open) $('confirmDlg').close();
      $('confirmOk').onclick = null;
      $('confirmCancel').onclick = null;
      resolve(v);
    };
    $('confirmDlg').onclose = () => done(false);
    $('confirmOk').onclick = () => done(true);
    $('confirmCancel').onclick = () => done(false);
  });
}

function parseHist() {
  try {
    const a = JSON.parse(cfg.rankHistory || '[]');
    return Array.isArray(a) ? a.filter(x => x && x.from && x.rank).sort((p, q) => p.from.localeCompare(q.from)) : [];
  } catch {
    return [];
  }
}
function rankIn(h, date) {
  if (!h.length) return '';
  let r = h[0].rank;
  for (const x of h) {
    if (x.from <= date) r = x.rank;
    else break;
  }
  return r;
}
function rankAt(date) {
  const h = parseHist();
  return h.length ? rankIn(h, date) : (cfg.rank || '');
}

const DEFAULT_KEYS = [
  ['home', 'Tổng quan', '1'], ['cal', 'Lịch', '2'], ['profile', 'Hồ sơ', '3'], ['recon', 'Đối soát', '4'], ['lop', 'Lớp', '5'], ['set', 'Cài đặt', '6'], ['quick', 'Chức năng nhanh', '7'],
  ['add', 'Thêm ca', 'N'], ['prev', 'Tháng / năm trước', '←'], ['next', 'Tháng / năm sau', '→'], ['sal', 'Xem / ẩn lương', 'S'], ['find', 'Tìm kiếm', 'F'],
  ['all', 'Chọn tất cả', 'A'], ['check', 'Check / bỏ check', 'C'], ['dup', 'Nhân đôi', 'D'], ['del', 'Xóa', 'Del']
];
const keyOf = id => (DEFAULT_KEYS.find(x => x[0] === id) || [])[2] || '';

function keyHints() {
  document.querySelectorAll('#tabbar button').forEach(b => {
    if (b.querySelector('.kh')) return;
    const id = b.id === 'tabAdd' ? 'add' : (b.dataset.tab || '');
    const k = keyOf(id);
    if (!k) return;
    const el = document.createElement('kbd');
    el.className = 'kh';
    el.textContent = k;
    b.appendChild(el);
    b.title = (b.textContent.replace(k, '').trim() || id) + ' (' + k + ')';
  });
}
const KEY_GROUPS = [['Chuyển trang', ['home', 'cal', 'profile', 'recon', 'lop', 'set', 'quick']], ['Thao tác chung', ['add', 'prev', 'next', 'sal', 'find']], ['Với ca làm', ['all', 'check', 'dup', 'del']]];
const keysBody = () => ''
  + KEY_GROUPS.map(([title, ids]) => '<div class="keys-sec"><h4>' + title + '</h4><div class="keys-grid">'
    + DEFAULT_KEYS.filter(x => ids.includes(x[0])).map(([, name, k]) => '<div class="keys-it"><span>' + esc(name) + '</span><kbd class="kh on">' + esc(k) + '</kbd></div>').join('')
    + '</div></div>').join('');
function keysCard() {
  return '<div class="card keys-card" style="grid-column:1/-1"><div class="head"><h3>Phím tắt</h3><span class="rk">Bàn phím</span></div>' + keysBody() + '</div>';
}

function showKeys() {
  let d = document.getElementById('keysDlg');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'keysDlg';
    d.className = 'sheet';
    d.setAttribute('aria-label', 'Phím tắt');
    d.innerHTML = '<div class="sh-head"><h2>Phím tắt</h2></div><div class="sh-body">' + keysBody() + '</div><div class="sh-foot end"><button type="button" class="btn primary">Đóng</button></div>';
    d.querySelector('.sh-foot .btn').onclick = () => d.close();
    d.addEventListener('click', ev => { if (ev.target === d) d.close(); });
    document.body.appendChild(d);
  }
  if (!d.open) d.showModal();
}
document.addEventListener('keydown', e => {
  if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  const t = e.target, app = document.getElementById('app');
  if (!app || app.hidden || (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable))) return;
  const k = document.getElementById('keysDlg');
  if (document.querySelector('dialog[open]') && !(k && k.open)) return;
  e.preventDefault();
  if (k && k.open) k.close(); else showKeys();
});

function kbButton() {
  const bar = document.querySelector('#app .appbar');
  if (!bar || document.getElementById('kbBtn')) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'kbBtn';
  b.className = 'kb-btn';
  b.title = 'Phím tắt (?)';
  b.setAttribute('aria-label', 'Xem phím tắt');
  b.innerHTML = ico('kbd') + '<span>Phím tắt</span><kbd class="kh on">?</kbd>';
  b.onclick = showKeys;
  bar.appendChild(b);
}
function keyFootHint() {
  document.querySelectorAll('.pg-by .kb-hint').forEach(el => { if (el.previousSibling && el.previousSibling.nodeName === 'BR') el.previousSibling.remove(); el.remove(); });
}

function dockTools() {
  const bar = document.getElementById('tabbar'), ab = document.querySelector('#app .appbar'), app = document.getElementById('app');
  if (!bar || !ab || !app) return;
  const wide = matchMedia('(min-width:1024px)').matches;
  [['sync', bar, ab], ['fbFab', bar, ab], ['kbBtn', bar, ab], ['admBtn', bar, app]].forEach(([id, onWide, onNarrow]) => {
    const el = id === 'admBtn' ? document.querySelector('.adm-btn') : document.getElementById(id);
    const to = wide ? onWide : onNarrow;
    if (el && el.parentNode !== to) to.appendChild(el);
  });
}
matchMedia('(min-width:1024px)').addEventListener('change', dockTools);
const initHints = () => { keyHints(); keyFootHint(); kbButton(); dockTools(); };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initHints); else initHints();
const normKey = e => {
  if (e.key === 'ArrowLeft') return '←';
  if (e.key === 'ArrowRight') return '→';
  if (e.key === 'Delete' || e.key === 'Backspace') return 'Del';
  return e.key.length === 1 ? e.key.toUpperCase() : '';
};

const Dd = (() => {
  let menu = null, cur = null;
  const fine = () => true;
  const close = () => { if (menu) menu.remove(); menu = null; cur = null; };
  function place() {
    if (!menu || !cur) return;
    const r = cur.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 200 && above > below;
    const max = Math.max(140, Math.min(320, up ? above : below));
    menu.style.maxHeight = max + 'px';
    menu.style.minWidth = Math.max(r.width, 140) + 'px';
    menu.style.left = Math.min(r.left, window.innerWidth - menu.offsetWidth - 8) + 'px';
    menu.style.top = up ? Math.max(8, r.top - 6 - Math.min(menu.scrollHeight + 12, max)) + 'px' : r.bottom + 6 + 'px';
  }
  function open(sel) {
    close();
    cur = sel;
    menu = document.createElement('div');
    menu.className = 'dd';
    menu.setAttribute('role', 'listbox');
    [...sel.options].forEach((o, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dd-o' + (o.selected ? ' on' : '');
      b.dataset.i = i;
      b.disabled = o.disabled;
      b.setAttribute('role', 'option');
      b.textContent = o.textContent;
      if (o.dataset.color) b.style.borderLeft = '6px solid ' + o.dataset.color;
      menu.appendChild(b);
    });
    (sel.closest('dialog[open]') || document.body).appendChild(menu);
    place();
    const on = menu.querySelector('.on') || menu.firstChild;
    if (on) { on.focus({ preventScroll: true }); on.scrollIntoView({ block: 'nearest' }); }
  }
  function pick(i) {
    const sel = cur;
    close();
    if (!sel || sel.selectedIndex === i) { if (sel) sel.blur(); return; }
    sel.selectedIndex = i;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    sel.blur();
  }
  document.addEventListener('mousedown', e => {
    const s = e.target.closest && e.target.closest('select');
    if (s) { if (!s.disabled) e.preventDefault(); }
    else if (menu && !e.target.closest('.dd')) close();
  }, true);
  document.addEventListener('click', e => {
    const s = e.target.closest && e.target.closest('select');
    if (!s || s.disabled) return;
    e.preventDefault();
    if (menu && cur === s) close(); else { s.focus(); open(s); }
  }, true);
  document.addEventListener('keydown', e => {
    if (menu) {
      const opts = [...menu.querySelectorAll('.dd-o:not(:disabled)')], i = opts.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const s = cur; close(); if (s) s.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); (opts[i + 1] || opts[0]).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (opts[i - 1] || opts[opts.length - 1]).focus(); }
      else if (e.key === 'Tab') close();
      return;
    }
    const s = e.target;
    if (s && s.tagName === 'SELECT' && fine() && !e.ctrlKey && !e.metaKey && ['ArrowDown', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(s); }
  }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('.dd-o');
    if (b && menu) pick(Number(b.dataset.i));
  });
  window.addEventListener('resize', close);
  window.addEventListener('scroll', e => { if (menu && !(e.target.closest && e.target.closest('.dd'))) close(); }, true);
  return { close };
})();

const Pk = (() => {
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  let pop = null, cur = null;
  const kind = el => el.dataset.pk;
  const disp = el => { const v = el._v || ''; desc.set.call(el, v ? (kind(el) === 'date' ? fmtFull(v) : v) : ''); };

  const parseTime = raw => {
    const t = String(raw || '').trim().toLowerCase();
    let h, m;
    const sep = /^(\d{1,2})\s*[:h.]\s*(\d{1,2})?$/.exec(t);
    if (sep) { h = +sep[1]; m = sep[2] == null ? 0 : (sep[2].length === 1 ? +sep[2] * 10 : +sep[2]); }
    else if (/^\d{1,4}$/.test(t)) {
      if (t.length <= 2) { h = +t; m = 0; }
      else { h = +t.slice(0, t.length - 2); m = +t.slice(-2); }
    } else return '';
    return h >= 0 && h <= 23 && m >= 0 && m <= 59 ? pad(h) + ':' + pad(m) : '';
  };
  const fire = el => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };

  function applyTyped(el) {
    const raw = desc.get.call(el);
    if (raw === (el._v || '')) return;
    const v = raw.trim() === '' ? '' : parseTime(raw);
    const bad = raw.trim() !== '' && !v;
    const changed = !bad && v !== el._v;
    if (!bad) el._v = v;
    disp(el);
    if (bad && typeof toast === 'function') toast('Giờ không hợp lệ, gõ dạng 18:30 hoặc 1830', { kind: 'err' });
    if (changed) fire(el);
  }
  function init(root = document) {
    root.querySelectorAll('input[data-pk]').forEach(el => {
      if (el._pk) return;
      el._pk = true;
      let v = el.getAttribute('value') || '';
      if (kind(el) === 'date') v = /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '';
      el._v = v;

      const typed = kind(el) === 'time' && matchMedia('(hover:hover) and (pointer:fine)').matches;
      el.readOnly = !typed;
      el.classList.add('pk');
      el.setAttribute('inputmode', typed ? 'numeric' : 'none');
      if (typed) { el.maxLength = 5; el.autocomplete = 'off'; el.spellcheck = false; el._typed = true; }
      el.placeholder = kind(el) === 'date' ? 'dd/mm/yyyy' : '--:--';
      Object.defineProperty(el, 'value', { configurable: true, get() { return this._v; }, set(x) { this._v = String(x == null ? '' : x); disp(this); } });
      disp(el);
    });
  }
  const close = () => { if (pop) pop.remove(); pop = null; cur = null; };
  function place() {
    if (!pop || !cur) return;
    const r = cur.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const below = window.innerHeight - r.bottom - 8, above = r.top - 8;
    let left = r.left, top;
    if (below >= h) top = r.bottom + 6;
    else if (above >= h) top = r.top - 6 - h;
    else {

      top = Math.min(r.top + r.height / 2 - h / 2, window.innerHeight - h - 8);
      if (r.left - w - 8 >= 8) left = r.left - w - 8;
      else if (r.right + 8 + w <= window.innerWidth - 8) left = r.right + 8;
    }
    pop.style.left = Math.max(8, Math.min(left, window.innerWidth - w - 8)) + 'px';
    pop.style.top = Math.max(8, top) + 'px';
  }
  function commit(v) {
    const el = cur;
    if (!el) return;
    close();
    if (el._v !== v) {
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    el.blur();
  }
  function drawDate(vm) {
    const sel = cur._v, t = today();
    const lead = (new Date(Number(vm.slice(0, 4)), Number(vm.slice(5, 7)) - 1, 1).getDay() + 6) % 7;
    const start = addDays(vm + '-01', -lead);
    let g = '';
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      g += `<button type="button" class="pk-d${d.startsWith(vm) ? '' : ' out'}${d === t ? ' today' : ''}${d === sel ? ' on' : ''}" data-d="${d}">${Number(d.slice(8))}</button>`;
    }
    pop.dataset.vm = vm;
    pop.innerHTML = `<div class="pk-h"><button type="button" class="pk-nav" data-n="-1" aria-label="Tháng trước">${ico('back')}</button><b>${monthLabel(vm)}</b><button type="button" class="pk-nav" data-n="1" aria-label="Tháng sau">${ico('chev')}</button></div>`
      + `<div class="pk-wd">${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(x => `<span>${x}</span>`).join('')}</div><div class="pk-g">${g}</div>`
      + '<div class="pk-f"><button type="button" data-clear>Xóa</button><button type="button" data-today>Hôm nay</button></div>';
    place();
  }
  function drawTime(h, mi) {
    const keep = [...pop.querySelectorAll('.pk-hs,.pk-ms')].map(x => x.scrollTop);
    pop.dataset.h = h;
    pop.dataset.mi = mi;
    const mins = [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), mi])].sort((a, b) => a - b);
    const c = (n, on, k) => `<button type="button" class="pk-c${on ? ' on' : ''}" data-${k}="${n}">${pad(n)}</button>`;
    pop.innerHTML = `<div class="pk-t"><div><h4>Giờ</h4><div class="pk-hs">${Array.from({ length: 24 }, (_, i) => c(i, i === h, 'h')).join('')}</div></div>`
      + `<div><h4>Phút</h4><div class="pk-ms">${mins.map(i => c(i, i === mi, 'm')).join('')}</div></div></div>`
      + `<div class="pk-f"><button type="button" data-clear>Xóa</button><button type="button" data-ok>Xong · ${pad(h)}:${pad(mi)}</button></div>`;
    place();

    pop.querySelectorAll('.pk-hs,.pk-ms').forEach((col, i) => {
      const on = col.querySelector('.on');
      col.scrollTop = keep.length ? keep[i] : on ? on.offsetTop - (col.clientHeight - on.offsetHeight) / 2 : 0;
    });
  }
  function open(el) {
    close();
    cur = el;
    pop = document.createElement('div');
    pop.className = 'pk-pop' + (kind(el) === 'time' ? ' time' : '');
    (el.closest('dialog[open]') || document.body).appendChild(pop);
    if (kind(el) === 'date') drawDate((/^\d{4}-\d{2}/.test(el._v) ? el._v : today()).slice(0, 7));
    else { const m = /^(\d{2}):(\d{2})$/.exec(el._v); drawTime(m ? +m[1] : 8, m ? +m[2] : 0); }
  }
  document.addEventListener('mousedown', e => {
    if (pop && !e.target.closest('.pk-pop') && e.target !== cur) close();
  }, true);
  document.addEventListener('click', e => {
    const i = e.target.closest && e.target.closest('input[data-pk]');
    if (i) { if (pop && cur === i) close(); else open(i); return; }
    const b = pop && e.target.closest && e.target.closest('.pk-pop button');
    if (!b) return;
    const d = b.dataset;
    if (d.d) commit(d.d);
    else if (d.n) drawDate(stepMonth(pop.dataset.vm, Number(d.n)));
    else if ('today' in d) commit(today());
    else if ('clear' in d) commit('');
    else if (d.h !== undefined) drawTime(Number(d.h), Number(pop.dataset.mi));
    else if (d.m !== undefined) drawTime(Number(pop.dataset.h), Number(d.m));
    else if ('ok' in d) commit(pad(Number(pop.dataset.h)) + ':' + pad(Number(pop.dataset.mi)));
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && pop) { e.preventDefault(); e.stopPropagation(); const el = cur; close(); if (el) el.focus(); return; }
    const t = e.target;
    if (t && t._typed && t.matches('input[data-pk]')) {

      if (e.key === 'Enter' && !e.isComposing) { applyTyped(t); close(); }

      else if (/^\d$/.test(e.key) && !e.ctrlKey && !e.metaKey && t.selectionStart === t.selectionEnd && /^\d{2}:\d{2}$/.test(desc.get.call(t))) t.select();
      return;
    }
    if (t && t.matches && t.matches('input[data-pk]') && (e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.metaKey && !e.isComposing) { e.preventDefault(); open(t); }
  }, true);

  document.addEventListener('input', e => {
    const t = e.target;
    if (!t || !t._typed || e.isTrusted === false) return;
    if (pop) close();
    const raw = desc.get.call(t);
    if (/^\d{4}$/.test(raw) || /^\d{1,2}[:h.]\d{2}$/.test(raw)) {
      const v = parseTime(raw);
      if (v) { t._v = v; disp(t); fire(t); }
    }
  }, true);
  document.addEventListener('focusout', e => { const t = e.target; if (t && t._typed) applyTyped(t); });
  window.addEventListener('resize', close);
  window.addEventListener('scroll', e => { if (pop && !(e.target.closest && e.target.closest('.pk-pop'))) close(); }, true);
  init(document);
  return { init, close };
})();

let netBar;
function netState() {
  if (!navigator.onLine) {
    if (!netBar) {
      netBar = document.createElement('div');
      netBar.className = 'net-bar';
      netBar.textContent = 'Đang offline';
      document.body.appendChild(netBar);
    }
  } else if (netBar) {
    netBar.remove();
    netBar = null;
  }
}
window.addEventListener('online', netState);
window.addEventListener('offline', netState);
netState();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.type === 'UPDATED' && !document.querySelector('.upd-bar')) {
      const d = document.createElement('div');
      d.className = 'upd-bar';
      d.innerHTML = '<span>Có bản mới</span><button type="button">Cập nhật</button>';
      d.querySelector('button').onclick = () => location.reload();
      document.body.appendChild(d);
    }
  });
}

document.querySelectorAll('[data-ic]').forEach(el => { el.innerHTML = ico(el.dataset.ic); });

(function () {
  const t = document.getElementById('toast');
  if (!t || typeof t.showPopover !== 'function') return;
  t.setAttribute('popover', 'manual');
  let h = 0;
  new MutationObserver(() => {
    clearTimeout(h);
    try {
      if (t.classList.contains('on')) {
        if (t.matches(':popover-open')) t.hidePopover();
        t.showPopover();
      } else h = setTimeout(() => { try { t.hidePopover(); } catch {} }, 350);
    } catch {}
  }).observe(t, { attributes: true, attributeFilter: ['class'] });
})();

// Mục "Lớp" trên thanh menu, chèn một chỗ cho mọi trang
(() => {
  const set = document.querySelector('#tabbar [data-tab="set"]');
  if (!set) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.tab = 'lop';
  b.innerHTML = ico('list') + '<span>Lớp</span>';
  set.before(b);
  const q = document.createElement('button');
  q.type = 'button';
  q.dataset.tab = 'quick';
  q.innerHTML = ico('star') + '<span>Nhanh</span>';
  set.after(q);
})();

const PAGE = { home: 'index.html', cal: 'cal.html', profile: 'profile.html', recon: 'recon.html', lop: 'lop.html', set: 'settings.html', quick: 'quick.html' };
const navTo = url => { try { sessionStorage.setItem('gv_nav', '1'); } catch {} location.href = url; };
const navDone = () => { try { sessionStorage.removeItem('gv_nav'); } catch {} };

// Form đang sửa dở: hỏi lại trước khi đóng bằng nút X, Hủy, phím Esc hoặc bấm ra ngoài
(function () {
  const FORMS = ['dlg', 'rowDlg', 'shDlg'], CLOSERS = '#fClose, #rowX, #shX, #shNo';
  const snaps = new WeakMap();
  const read = d => JSON.stringify([
    [...d.querySelectorAll('input, select, textarea')].map(i => (i.type === 'checkbox' || i.type === 'radio' ? i.checked : i.value)),
    [...d.querySelectorAll('.on, [aria-pressed="true"]')].map(x => x.textContent)
  ]);
  const formOf = t => { const d = t && t.closest && t.closest('dialog'); return d && d.open && FORMS.includes(d.id) ? d : null; };
  const changed = d => snaps.has(d) && snaps.get(d) !== read(d);
  // Chụp giá trị ngay trước thao tác đầu tiên trong form
  const remember = e => { const d = formOf(e.target); if (d && !snaps.has(d)) snaps.set(d, read(d)); };
  window.addEventListener('pointerdown', remember, true);
  window.addEventListener('keydown', remember, true);
  window.addEventListener('close', e => { if (e.target.tagName === 'DIALOG') snaps.delete(e.target); }, true);
  window.formClean = d => snaps.delete(d);

  function confirmDiscard(d) {
    const c = document.createElement('dialog');
    c.className = 'sheet small';
    c.innerHTML = '<div class="sh-head"><h2>Chưa lưu</h2></div><div class="sh-body"><p>Bạn đã sửa nhưng chưa bấm Lưu. Đóng và bỏ thay đổi?</p></div><div class="sh-foot end"><button type="button" class="btn" autofocus>Sửa tiếp</button><button type="button" class="btn danger">Bỏ thay đổi</button></div>';
    const [stay, drop] = c.querySelectorAll('button');
    stay.onclick = () => c.close();
    drop.onclick = () => { c.close(); snaps.delete(d); d.close(); };
    c.addEventListener('close', () => c.remove());
    document.body.appendChild(c);
    c.showModal();
  }
  const stop = (e, d) => { e.preventDefault(); e.stopImmediatePropagation(); confirmDiscard(d); };
  let down = null;
  window.addEventListener('pointerdown', e => { down = e.target; }, true);
  window.addEventListener('click', e => {
    const d = formOf(e.target);
    if (d && changed(d) && ((e.target === d && down === d) || e.target.closest(CLOSERS))) stop(e, d);
  }, true);
  window.addEventListener('keydown', e => { const d = e.key === 'Escape' && formOf(e.target); if (d && changed(d)) stop(e, d); }, true);
  window.addEventListener('cancel', e => { const d = formOf(e.target); if (d && changed(d)) stop(e, d); }, true);
  window.addEventListener('beforeunload', e => {
    if (FORMS.some(id => { const d = document.getElementById(id); return d && d.open && changed(d); })) { e.preventDefault(); e.returnValue = ''; }
  });
})();

let bdDown = null;
document.addEventListener('pointerdown', e => { bdDown = e.target; }, true);
document.addEventListener('click', e => {
  const d = e.target;
  if (!d || d.tagName !== 'DIALOG' || !d.open || bdDown !== d) return;
  if (d.id === 'confirmDlg') $('confirmCancel').click();
  else d.close();
}, true);

(function () {
  const bar = document.getElementById('tabbar');
  if (!bar || location.pathname.startsWith('/admin')) return;
  const open = () => { window.open('/admin/', '_blank', 'noopener'); };

  const key = 'gv_role:' + UID;
  let role = '';
  try { role = sessionStorage.getItem(key) || ''; } catch {}
  (role ? Promise.resolve({ role }) : Api.session(true)).then(s => {
    try { if (s && s.role) sessionStorage.setItem(key, s.role); } catch {}
    if (!s || s.role !== 'admin') return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'adm-btn';
    b.title = 'Trang quản trị (Q)';
    b.innerHTML = '<span>Quản trị</span><kbd class="kh">Q</kbd>';
    b.onclick = open;
    document.getElementById('app').appendChild(b);
    dockTools();
    document.addEventListener('keydown', e => {
      if (String(e.key).toLowerCase() !== 'q' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const t = e.target;
      if (document.getElementById('app').hidden || document.querySelector('dialog[open]') || (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable))) return;
      e.preventDefault();
      open();
    });
  }).catch(() => {});
})();

(function () {
  const app = document.getElementById('app');
  if (!app || !document.getElementById('tabbar') || !UID || location.pathname.startsWith('/admin')) return;
  const PAGES = { home: 'Tổng quan', cal: 'Lịch', profile: 'Hồ sơ', recon: 'Đối soát', lop: 'Lớp', quick: 'Chức năng nhanh' };
  const KINDS = [['gop_y', 'Góp ý'], ['de_xuat', 'Đề xuất tính năng'], ['bao_loi', 'Báo lỗi']];
  const LV = ['', 'Rất tệ', 'Chưa tốt', 'Tạm được', 'Tốt', 'Rất tốt'];
  const MAX = 1900;
  const st = { stars: 0, kind: 'gop_y', text: '', busy: false, open: false };
  const where = () => {
    const base = PAGES[document.body.dataset.page] || 'Cài đặt';
    const t = ((document.getElementById('abTitle') || {}).textContent || '').trim();
    return t && t !== base ? base + ' › ' + t : base;
  };
  const w = document.createElement('div');
  w.className = 'fbw';
  w.innerHTML = '<section class="fb-pop" id="fbPop" role="dialog" aria-label="Góp ý và đánh giá" hidden></section>'
    + '<button type="button" class="icon-btn fb-top" id="fbFab" title="Góp ý" aria-label="Góp ý và đánh giá" aria-expanded="false">' + ico('chat') + '</button>';
  app.appendChild(w);
  const pop = w.querySelector('#fbPop'), fab = w.querySelector('#fbFab');
  app.querySelector('.appbar').appendChild(fab); // nút nằm trên thanh trên, dockTools chuyển vị trí theo bề rộng
  function paint() {
    const stars = [1, 2, 3, 4, 5].map(n => '<button type="button" class="fb-star' + (st.stars >= n ? ' on' : '') + '" data-fb="star" data-n="' + n + '" aria-label="' + n + ' sao" aria-pressed="' + (st.stars >= n) + '"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + IC.star + '</svg></button>').join('');
    pop.innerHTML = '<div class="fb-head"><b>Góp ý và đánh giá</b><button type="button" class="icon-btn" data-fb="close" aria-label="Đóng">' + ico('close') + '</button></div>'
      + '<div class="fb-body">'
      + '<div class="fb-where">' + ico('pin') + '<span>Bạn đang ở: <b>' + esc(where()) + '</b></span></div>'
      + '<div class="fb-stars">' + stars + '<em>' + LV[st.stars] + '</em>' + (st.stars ? '<button type="button" class="btn sm" data-fb="star" data-n="0">Bỏ chọn</button>' : '') + '</div>'
      + '<div class="pills">' + KINDS.map(([k, l]) => '<button type="button" class="pill' + (st.kind === k ? ' on' : '') + '" data-fb="kind" data-k="' + k + '">' + l + '</button>').join('') + '</div>'
      + '<label class="f"><span>Nội dung</span><textarea id="fbText" rows="5" maxlength="' + MAX + '">' + esc(st.text) + '</textarea><small class="fb-n" id="fbN">' + st.text.length + '/' + MAX + '</small></label>'
      + '<button type="button" class="btn primary block" data-fb="send"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? 'Đang gửi…' : 'Gửi tới quản trị viên') + '</button>'
      + '</div>';
  }
  function show(on) {
    st.open = on;
    if (on) paint();
    pop.hidden = !on;
    w.classList.toggle('on', on);
    fab.setAttribute('aria-expanded', String(on));
    fab.innerHTML = ico(on ? 'close' : 'chat');
    if (on) setTimeout(() => { const t = document.getElementById('fbText'); if (t) t.focus(); }, 60);
  }
  async function send() {
    const text = st.text.trim();
    if (text.length < 5) return toast('Nhập nội dung ít nhất 5 ký tự', { kind: 'err' });
    if (!navigator.onLine) return toast('Đang offline');
    if (st.busy) return;
    st.busy = true; paint();
    try {
      await Api.sendFeedback({ stars: st.stars, kind: st.kind, content: '[Màn hình: ' + where() + ']\n' + text, page: where() });
      Object.assign(st, { stars: 0, kind: 'gop_y', text: '' });
      Sfx.play('save');
      show(false);
      toast('Đã gửi góp ý, cảm ơn bạn!');
    } catch (e) {
      if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message, { kind: 'err' });
    } finally {
      st.busy = false;
      if (st.open) paint();
    }
  }
  fab.onclick = () => show(!st.open);
  pop.addEventListener('click', e => {
    const b = e.target.closest('[data-fb]');
    if (!b || b.disabled) return;
    const a = b.dataset.fb;
    if (a === 'close') return show(false);
    if (a === 'star') { st.stars = Number(b.dataset.n) || 0; return paint(); }
    if (a === 'kind') { st.kind = b.dataset.k; return paint(); }
    if (a === 'send') return send();
  });
  pop.addEventListener('input', e => {
    if (e.target.id !== 'fbText') return;
    st.text = e.target.value;
    const n = document.getElementById('fbN');
    if (n) n.textContent = st.text.length + '/' + MAX;
  });
  pop.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id === 'fbText') { e.preventDefault(); send(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && st.open && !document.querySelector('dialog[open]')) show(false); });
  document.addEventListener('pointerdown', e => { if (st.open && !w.contains(e.target) && !fab.contains(e.target) && !e.target.closest('#toast')) show(false); });
})();
/* ===== Hiệu ứng thêm: vuốt trên ca, số tiền chạy. Xóa từ đây đến cuối file để tắt ===== */
(() => {
  // Vuốt phải: check / bỏ check. Vuốt trái: mở ca để sửa. Không xóa gì bằng cử chỉ.
  let s = null, swiped = 0;
  const reset = () => {
    if (!s) return;
    s.el.style.transition = 'translate .3s cubic-bezier(.34,1.4,.64,1)';
    s.el.style.translate = '';
    delete s.el.dataset.swipe;
    s = null;
  };
  document.addEventListener('pointerdown', e => {
    const el = e.target.closest('#view .it[data-id]');
    const bar = document.getElementById('selBar');
    if (!el || e.pointerType === 'mouse' || (bar && !bar.hidden) || e.target.closest('a,button')) return;
    s = { el, x: e.clientX, y: e.clientY, dx: 0, on: false };
  });
  document.addEventListener('pointermove', e => {
    if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.on) {
      if (Math.abs(dy) > 10) { s = null; return; }
      if (Math.abs(dx) < 12) return;
      s.on = true;
      if (typeof lpT !== 'undefined') clearTimeout(lpT); // đang vuốt thì không kích hoạt nhấn giữ
      s.el.style.transition = 'none';
    }
    s.dx = Math.max(-96, Math.min(96, dx));
    s.el.style.translate = s.dx + 'px 0';
    s.el.dataset.swipe = Math.abs(s.dx) < 70 ? '' : s.dx > 0 ? 'chk' : 'edit';
  });
  document.addEventListener('pointerup', () => {
    if (!s || !s.on) { s = null; return; }
    const { el, dx } = s;
    reset();
    swiped = Date.now();
    if (dx >= 70) { const b = el.querySelector('[data-act="chk"]'); if (b) b.click(); }
    else if (dx <= -70) { swiped = 0; el.click(); swiped = Date.now(); }
    if (Math.abs(dx) >= 70 && navigator.vibrate) navigator.vibrate(12);
  });
  document.addEventListener('pointercancel', reset);
  // Chặn cú chạm thật phát sinh ngay sau khi vuốt
  document.addEventListener('click', e => {
    if (e.isTrusted && Date.now() - swiped < 350) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  // Số tổng lương chạy từ giá trị cũ tới giá trị mới (bỏ qua khi đang ẩn lương)
  const view = document.getElementById('view');
  if (!view || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let last = null, raf = 0;
  new MutationObserver(() => {
    const el = view.querySelector('.hero .amt');
    if (!el || el.children.length || el.dataset.run) return;
    const text = el.textContent, m = text.match(/\d[\d.]*/);
    if (!m) { last = null; return; }
    const to = Number(m[0].replace(/\./g, '')), from = last;
    last = to;
    if (from === null || from === to) return;
    cancelAnimationFrame(raf);
    el.dataset.run = '1';
    const t0 = performance.now();
    const step = t => {
      const p = Math.min(1, (t - t0) / 500), v = Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)));
      el.textContent = p < 1 ? text.replace(m[0], v.toLocaleString('vi-VN')) : text;
      if (p < 1) raf = requestAnimationFrame(step);
      else setTimeout(() => delete el.dataset.run);
    };
    raf = requestAnimationFrame(step);
  }).observe(view, { childList: true, subtree: true });
})();
// Xác nhận tại chỗ: nút biến thành câu hỏi + Hủy/Đồng ý (chuyển thể từ component ConfirmMorph)
function morphConfirm(btn, { prompt, confirmLabel = 'Xóa', onConfirm }) {
  if (btn.hidden) return;
  const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const box = document.createElement('span');
  box.className = 'cm';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', prompt);
  box.tabIndex = -1;
  const from = btn.offsetWidth, askedAt = performance.now();
  let timer = 0, busy = false;
  const close = () => {
    clearTimeout(timer);
    document.removeEventListener('pointerdown', outside, true);
    const had = box.contains(document.activeElement);
    box.remove();
    btn.hidden = false;
    if (had) btn.focus({ preventScroll: true });
  };
  const outside = e => { if (!busy && !box.contains(e.target)) close(); };
  const arm = () => { clearTimeout(timer); timer = setTimeout(close, 6000); };
  const face = (text, buttons) => {
    box.innerHTML = '<span class="cm-t" role="status"></span>';
    box.firstChild.textContent = text;
    buttons.forEach(([label, cls, fn]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn sm ' + cls;
      b.textContent = label;
      b.onclick = e => { e.preventDefault(); e.stopPropagation(); fn(); };
      box.appendChild(b);
    });
    const main = box.querySelector('button:last-of-type');
    if (main) main.focus({ preventScroll: true }); else box.focus({ preventScroll: true });
  };
  const run = async () => {
    // Bấm quá sát lúc mở là dư âm của cú bấm đầu, không tính là đồng ý
    if (busy || performance.now() - askedAt < 280) return;
    busy = true;
    clearTimeout(timer);
    face('Đang xóa…', []);
    try { await onConfirm(); close(); }
    catch (e) {
      busy = false;
      face(e.message || 'Không xóa được', [['Đóng', 'ghost', close], ['Thử lại', '', run]]);
    }
  };
  box.onkeydown = e => { if (e.key === 'Escape' && !busy) { e.preventDefault(); e.stopPropagation(); close(); } };
  box.onpointerenter = () => clearTimeout(timer);
  box.onpointerleave = () => { if (!busy) arm(); };
  btn.after(box);
  btn.hidden = true;
  face(prompt, [['Hủy', 'ghost', close], [confirmLabel, 'danger', run]]);
  if (!reduced) box.animate([{ maxWidth: from + 'px', opacity: .4 }, { maxWidth: box.offsetWidth + 'px', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
  document.addEventListener('pointerdown', outside, true);
  arm();
}
/* ===== Hiệu ứng dùng chung: nút (đổi nhãn, đang tải), nhóm nút (nền trượt), xem nhanh thẻ ===== */
(() => {
  if (window.__gvFx) return;
  window.__gvFx = true;
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const seen = new WeakMap(), lastHi = new Map();

  function button(b) {
    const text = b.textContent, width = b.offsetWidth, old = seen.get(b);
    const busy = b.disabled && /(\.\.\.|…)\s*$/.test(text);
    if (busy !== b.hasAttribute('aria-busy')) busy ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy');
    if (old && old.text !== text && old.width && width && !calm() && b.animate) {
      b.animate([{ width: old.width + 'px' }, { width: b.offsetWidth + 'px' }], { duration: 220, easing: 'ease-out' });
    }
    seen.set(b, { text, width: b.offsetWidth });
  }

  function segment(s) {
    const on = s.querySelector(':scope > button.on');
    let hi = s.querySelector(':scope > .fx-hi');
    if (!on || !on.offsetWidth) { hi?.remove(); s.classList.remove('fx'); return; }
    const key = s.id || [...s.querySelectorAll(':scope > button')].map(b => b.textContent).join('|');
    const to = { transform: `translate(${on.offsetLeft}px, ${on.offsetTop}px)`, width: on.offsetWidth + 'px', height: on.offsetHeight + 'px' };
    if (!hi) {
      hi = document.createElement('span');
      hi.className = 'fx-hi';
      hi.setAttribute('aria-hidden', 'true');
      // nhóm bị vẽ lại: bắt đầu từ vị trí cũ để nền vẫn trượt
      Object.assign(hi.style, lastHi.get(key) || to);
      s.prepend(hi);
      s.classList.add('fx');
      hi.getBoundingClientRect();
    }
    Object.assign(hi.style, to);
    lastHi.set(key, to);
  }

  // Chỉ thẻ thuần hiển thị mới xem nhanh được, vì bản phóng to là bản sao không có sự kiện
  function zoomable(c) {
    const ok = !c.closest('dialog') && c.querySelector('h2, h3') && !c.querySelector('button, input, select, textarea, a');
    c.classList.toggle('fx-zoom', !!ok);
    if (ok) c.tabIndex = 0;
  }

  function look(card) {
    const from = card.getBoundingClientRect();
    const d = document.createElement('dialog');
    d.className = 'fx-look st';
    d.innerHTML = '<button type="button" class="btn sm">Đóng</button>';
    const copy = card.cloneNode(true);
    copy.classList.remove('fx-zoom');
    copy.removeAttribute('tabindex');
    copy.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    d.append(copy);
    document.body.append(d);
    d.showModal();
    const to = d.getBoundingClientRect();
    const start = { transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: .4 };
    const end = { transformOrigin: '0 0', transform: 'none', opacity: 1 };
    const time = { duration: calm() ? 0 : 340, easing: 'cubic-bezier(.4,.1,.4,1)' };
    d.animate([start, end], time);
    let closing = false;
    const close = () => {
      if (closing) return;
      closing = true;
      d.animate([end, start], { ...time, fill: 'forwards' }).onfinish = () => { d.close(); d.remove(); card.focus({ preventScroll: true }); };
    };
    d.firstChild.onclick = close;
    d.onclick = e => { if (e.target === d) close(); };
    d.oncancel = e => { e.preventDefault(); close(); };
  }

  let queued = false;
  const scan = () => {
    queued = false;
    document.querySelectorAll('.btn').forEach(button);
    document.querySelectorAll('.seg').forEach(segment);
    document.querySelectorAll('.card, .st section').forEach(zoomable);
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(scan); } };
  new MutationObserver(queue).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'disabled', 'open'] });
  addEventListener('resize', queue);
  document.addEventListener('click', e => {
    const c = e.target.closest?.('.fx-zoom');
    if (c && !getSelection().toString()) look(c);
  });
  document.addEventListener('keydown', e => {
    const t = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && t.classList?.contains('fx-zoom')) { e.preventDefault(); look(t); return; }
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || !t.parentElement?.classList.contains('seg')) return;
    const list = [...t.parentElement.querySelectorAll(':scope > button:not(:disabled)')];
    const next = list[(list.indexOf(t) + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
    if (next) { e.preventDefault(); next.focus(); }
  });
  queue();
})();

/* ===== Menu chuột phải cho ca dạy, xác nhận chống bấm nhầm, phản hồi sao chép ===== */
(() => {
  if (window.__gvFx2) return;
  window.__gvFx2 = true;
  let pressed = null, mouse = true, menu = null, asked = 0;
  document.addEventListener('pointerdown', e => {
    mouse = e.pointerType === 'mouse';
    pressed = e.target.closest?.('button') || pressed;
    if (menu && !menu.contains(e.target)) closeMenu();
  }, true);

  const closeMenu = () => { menu?.remove(); menu = null; };
  addEventListener('scroll', closeMenu, true);
  addEventListener('resize', closeMenu);

  // Chỉ dùng cho chuột: trên điện thoại giữ nguyên thao tác nhấn giữ sẵn có
  document.addEventListener('contextmenu', e => {
    const row = e.target.closest?.('#view [data-id]');
    if (!row || !mouse || e.target.closest('input, textarea, a') || row.dataset.act === 'rcFix' || row.dataset.act === 'rcChk') return;
    e.preventDefault();
    closeMenu();
    const id = row.dataset.id, text = row.innerText || row.title;
    const find = () => document.querySelector('#view [data-id="' + CSS.escape(id) + '"]');
    const form = btn => { find()?.click(); const b = document.getElementById(btn); if (b && !b.hidden && document.getElementById('dlg')?.open) b.click(); };
    const chk = row.querySelector('[data-act=chk]');
    const items = [
      ['Mở ca', () => find()?.click()],
      chk && ['Đổi trạng thái check', () => find()?.querySelector('[data-act=chk]')?.click()],
      ['Nhân đôi', () => form('fDup')],
      ['Sao chép thông tin', () => navigator.clipboard.writeText(text).then(() => typeof toast === 'function' && toast('Đã sao chép'), () => typeof toast === 'function' && toast('Không sao chép được'))],
      ['Xóa ca', () => form('fDel'), 'danger']
    ].filter(Boolean);
    menu = document.createElement('div');
    menu.className = 'fx-menu';
    menu.setAttribute('role', 'menu');
    for (const [label, run, tone] of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.className = tone || '';
      b.textContent = label;
      b.onclick = () => { closeMenu(); run(); };
      menu.append(b);
    }
    menu.onkeydown = k => {
      const list = [...menu.children], i = list.indexOf(document.activeElement);
      if (k.key === 'Escape') closeMenu();
      else if (k.key === 'ArrowDown' || k.key === 'ArrowUp') list[(i + (k.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length].focus();
      else return;
      k.preventDefault();
      k.stopPropagation();
    };
    document.body.append(menu);
    menu.style.left = Math.max(8, Math.min(e.clientX, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(e.clientY, innerHeight - menu.offsetHeight - 8)) + 'px';
    menu.firstChild.focus();
  });

  const dlg = document.getElementById('confirmDlg');
  if (dlg) {
    new MutationObserver(() => {
      if (!dlg.open) return;
      asked = performance.now();
      const danger = /xóa|xoá|thu hồi|đăng xuất|tắt/i.test(dlg.textContent.replace('Đồng ý', ''));
      dlg.dataset.tone = danger ? 'danger' : '';
      const from = pressed?.isConnected && pressed.getBoundingClientRect();
      if (!from || !from.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const to = dlg.getBoundingClientRect();
      dlg.animate([{ translate: `${from.x + from.width / 2 - to.x - to.width / 2}px ${from.y + from.height / 2 - to.y - to.height / 2}px`, scale: .3, opacity: 0 }, { translate: '0 0', scale: 1, opacity: 1 }], { duration: 280, easing: 'cubic-bezier(.3,1.1,.4,1)' });
    }).observe(dlg, { attributes: true, attributeFilter: ['open'] });
    // Cú bấm ngay khi hộp vừa hiện là phần đuôi của cú bấm trước, bỏ qua
    document.addEventListener('click', e => {
      if (e.target.closest?.('#confirmOk') && performance.now() - asked < 280) e.stopImmediatePropagation();
    }, true);
  }

  if (navigator.clipboard?.writeText) {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = text => {
      const b = pressed;
      return write(text).then(() => {
        if (b?.isConnected) { b.setAttribute('data-fx-done', ''); setTimeout(() => b.removeAttribute('data-fx-done'), 1800); }
      });
    };
  }
})();

/* ===== Kéo xuống để đóng bảng trượt (điện thoại), đếm ký tự ===== */
(() => {
  if (window.__gvFx3) return;
  window.__gvFx3 = true;
  let drag = null;
  document.addEventListener('pointerdown', e => {
    const head = e.target.closest?.('dialog.sheet .sh-head');
    if (!head || e.pointerType !== 'touch' || innerWidth > 640 || e.target.closest('button, a, input, select')) return;
    const d = head.closest('dialog'), close = d.querySelector('.sh-head [id$="Close"]');
    if (close) drag = { d, close, y: e.clientY, at: e.timeStamp, move: 0 };
  });
  document.addEventListener('pointermove', e => {
    if (!drag) return;
    drag.move = Math.max(0, e.clientY - drag.y);
    drag.d.style.translate = '0 ' + drag.move + 'px';
  });
  const release = e => {
    if (!drag) return;
    const { d, close, move, at } = drag;
    drag = null;
    const shut = e.type === 'pointerup' && (move > d.offsetHeight / 3 || (move > 40 && move / (e.timeStamp - at) > .5));
    d.style.translate = '';
    // Đóng qua nút đóng sẵn có để giữ nguyên xử lý của app
    if (shut) close.click();
    else if (move) d.animate([{ translate: '0 ' + move + 'px' }, { translate: '0 0' }], { duration: 200, easing: 'ease-out' });
  };
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);

  const count = e => {
    const t = e.target;
    if (!t.matches?.('textarea[maxlength]')) return;
    let n = t.nextElementSibling;
    if (!n?.classList.contains('fx-count')) {
      n = document.createElement('em');
      n.className = 'fx-count';
      t.after(n);
    }
    n.textContent = t.value.length + '/' + t.maxLength;
    n.toggleAttribute('data-near', t.value.length >= t.maxLength * .9);
  };
  document.addEventListener('input', count);
  document.addEventListener('focusin', count);
})();

/* ===== Gợi ý độ mạnh mật khẩu mới, giữ nút +/- để tăng giảm liên tục ===== */
(() => {
  if (window.__gvFx4) return;
  window.__gvFx4 = true;
  // Chỉ gợi ý, không chặn: điều kiện bắt buộc vẫn do form và máy chủ kiểm tra
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.autocomplete !== 'new-password' || /2|confirm/i.test(t.id)) return;
    const host = t.closest('.pw') || t;
    let box = host.nextElementSibling;
    if (!box?.classList.contains('fx-pw')) {
      box = document.createElement('em');
      box.className = 'fx-pw';
      box.setAttribute('aria-live', 'polite');
      box.innerHTML = '<i><b></b><b></b><b></b><b></b></i><span></span>';
      host.after(box);
    }
    const v = t.value;
    box.hidden = !v;
    const has = [v.length >= 12, /\p{Ll}/u.test(v) && /\p{Lu}/u.test(v), /\p{N}/u.test(v), /[^\p{L}\p{N}\s]/u.test(v)];
    const level = v.length < 8 ? 1 : Math.max(1, has.filter(Boolean).length);
    const tips = ['từ 12 ký tự', 'chữ hoa và thường', 'số', 'ký hiệu'].filter((_, i) => !has[i]);
    const word = v.length < 8 ? 'Quá ngắn, cần ít nhất 8 ký tự' : ['Yếu', 'Tạm được', 'Khá', 'Mạnh'][level - 1] + (tips.length ? '. Thêm ' + tips.join(', ') : '');
    box.dataset.l = level;
    box.lastChild.textContent = word;
  });
  // Chuyển giữa Đăng nhập và Đăng ký thì bỏ thanh cũ
  document.addEventListener('click', e => {
    if (e.target.closest?.('#authTabs')) document.querySelectorAll('.fx-pw').forEach(x => x.remove());
  });

  let wait = 0, repeated = false;
  const stop = () => clearTimeout(wait);
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest?.('.stepper button');
    if (!b || e.button !== 0) return;
    stop();
    repeated = false;
    let delay = 160;
    const tick = () => {
      if (!b.isConnected || b.disabled) return;
      repeated = true;
      b.click();
      delay = Math.max(50, delay * .86);
      wait = setTimeout(tick, delay);
    };
    wait = setTimeout(tick, 400);
  });
  ['pointerup', 'pointercancel'].forEach(n => document.addEventListener(n, stop));
  document.addEventListener('pointerout', e => { if (e.target.closest?.('.stepper button')) stop(); });
  addEventListener('blur', stop);
  // Đã lặp rồi thì bỏ cú click khi nhả tay, tránh cộng thêm một lần
  document.addEventListener('click', e => {
    if (e.isTrusted && repeated && e.target.closest?.('.stepper button')) { repeated = false; e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
})();

/* ===== Lịch: chiều cao lưới giờ vừa đúng màn hình để trang không trượt thêm ===== */
(() => {
  if (window.__gvFit) return;
  window.__gvFit = true;
  let queued = false;
  const fit = () => {
    queued = false;
    const box = document.querySelector('#view .gc .tg-scroll');
    if (!box) return;
    if (!matchMedia('(min-width:1024px) and (min-height:600px)').matches) { box.style.maxHeight = ''; return; }
    const root = document.documentElement;
    let height = innerHeight - (box.getBoundingClientRect().top + scrollY) - 14;
    box.style.maxHeight = Math.max(240, height) + 'px';
    // Trừ nốt phần lề còn thừa bên dưới (nếu có)
    const over = root.scrollHeight - root.clientHeight;
    if (over > 0) box.style.maxHeight = Math.max(240, height - over) + 'px';
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(fit); } };
  new MutationObserver(queue).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
  addEventListener('resize', queue);
  queue();
})();

/* ===== Mọi cửa sổ bật lên phóng to từ chỗ vừa bấm, giống thẻ xem nhanh ===== */
(() => {
  if (window.__gvGrow) return;
  let from = null, at = 0;
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const time = { duration: 340, easing: 'cubic-bezier(.4,.1,.4,1)' };
  const mark = el => {
    const t = el?.closest?.('button, a, [data-id], .card, .ql-tile') || el;
    const r = t?.getBoundingClientRect?.();
    if (r && r.width) { from = r; at = Date.now(); }
  };
  document.addEventListener('pointerdown', e => mark(e.target), true);
  document.addEventListener('keydown', e => { if (e.key !== 'Escape') mark(document.activeElement === document.body ? null : document.activeElement); }, true);
  const frames = (a, b) => [{ transformOrigin: '0 0', transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})`, opacity: .4 }, { transformOrigin: '0 0', transform: 'none', opacity: 1 }];
  window.__gvGrow = el => {
    el._gvFrom = null;
    if (calm() || !el.animate) return;
    el.getAnimations().forEach(a => a.cancel()); // bỏ hiệu ứng mở cũ để không chồng nhau
    const to = el.getBoundingClientRect();
    if (!to.width || !to.height) return;
    // Mở bằng phím tắt hoặc tự bật: phóng nhẹ từ giữa
    const src = from && Date.now() - at < 1500 ? from : { left: to.left + to.width * .05, top: to.top + to.height * .05, width: to.width * .9, height: to.height * .9 };
    el._gvFrom = src;
    el.animate(frames(src, to), time);
  };
  const p = window.HTMLDialogElement?.prototype;
  if (!p) return;
  const show = p.showModal, close = p.close;
  p.showModal = function () {
    const was = this.open;
    show.call(this);
    if (!was && !this.classList.contains('fx-look')) window.__gvGrow(this);
  };
  // Đóng: thu một bản sao về chỗ cũ, hộp thật đóng ngay nên không ảnh hưởng thao tác tiếp theo
  p.close = function (v) {
    if (this.open && this._gvFrom && !calm()) {
      const to = this.getBoundingClientRect(), ghost = this.cloneNode(true);
      ghost.removeAttribute('id');
      ghost.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
      ghost.inert = true;
      Object.assign(ghost.style, { position: 'fixed', left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px', maxWidth: 'none', maxHeight: 'none', margin: '0', zIndex: '100000', overflow: 'hidden', animation: 'none', transition: 'none' });
      document.body.appendChild(ghost);
      const [a, b] = frames(this._gvFrom, to);
      ghost.animate([b, { ...a, opacity: 0 }], { ...time, fill: 'forwards' });
      setTimeout(() => ghost.remove(), time.duration);
    }
    v === undefined ? close.call(this) : close.call(this, v);
  };
})();