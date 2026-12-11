let cur = 'set', rows = [], ranks = [], savedAt = 0;
const TITLES = { set: 'Cài đặt', dev: 'Thiết bị đăng nhập', mfa: 'Bảo mật 2 lớp', trash: 'Thùng rác', pass: 'Đổi mật khẩu', email: 'Xác thực email', mail: 'Thông báo email', fb: 'Góp ý và đánh giá', keys: 'Phím tắt' };
const isWide = () => window.matchMedia('(min-width:1024px)').matches;

let mfa = null, mfaErr = '', mfaSetup = null, mfaCodes = null, mfaPwVal = '';
const QR_URL = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
const loadQr = () => window.qrcode ? Promise.resolve() : new Promise(res => {
  const s = document.createElement('script');
  s.src = QR_URL; s.onload = res; s.onerror = res;
  document.head.appendChild(s);
});
const MFA_KEY = () => 'gv_mfa_' + UID;
const readMfaCache = () => { try { const v = JSON.parse(lsGet(MFA_KEY()) || 'null'); return v && Array.isArray(v.passkeys) ? v : null; } catch { return null; } };
const setMfa = v => { mfa = v; mfaPwVal = ''; if (v) lsSet(MFA_KEY(), JSON.stringify(v)); };
const mfaOn = () => !!(mfa && (mfa.totp || mfa.passkeys.length));

async function loadMfa() {
  if (!navigator.onLine) return;
  const before = JSON.stringify(mfa);
  try { setMfa(await Api.mfa('status')); mfaErr = ''; }
  catch (e) { if (e.code === 'SESSION_EXPIRED') return; if (cur === 'mfa') mfaErr = e.message || 'Không tải được trạng thái'; }
  if (JSON.stringify(mfa) !== before || mfaErr) render();
}

function mfaCard() {
  if (!mfa) return `<div class="card"><div class="head"><h3>Bảo mật 2 lớp</h3><span class="rk">…</span></div><p class="hint" style="animation:blink 1.2s infinite">Đang kiểm tra…</p><button type="button" class="btn lg block" disabled>Quản lý bảo mật 2 lớp</button></div>`;
  const row = (t, s, on) => `<div class="mfa-st"><div><b>${t}</b><span>${s}</span></div><em class="mfa-b ${on ? 'on' : ''}">${on ? 'Đã bật' : 'Chưa bật'}</em></div>`;
  return `<div class="card"><div class="head"><h3>Bảo mật 2 lớp</h3><span class="rk">${mfaOn() ? 'Đã bật' : 'Chưa bật'}</span></div>`
    + row('Ứng dụng xác thực (TOTP)', 'Mã 6 số từ Google / Microsoft Authenticator', mfa.totp)
    + row('Passkey / khóa bảo mật (FIDO2)', mfa.passkeys.length ? mfa.passkeys.length + ' khóa đã đăng ký' : 'Vân tay, khuôn mặt, khóa USB / NFC', mfa.passkeys.length > 0)
    + `<button type="button" class="btn primary lg block" data-act="go" data-v="mfa">Quản lý bảo mật 2 lớp</button></div>`;
}

const mfaHead = (t, rk, tone = 'mut') => `<div class="card"><div class="head"><h3>${t}</h3><span class="rk ${tone}">${rk}</span></div>`;
const mfaDate = t => esc(new Date(t).toLocaleDateString('vi-VN'));

function mfaSummary() {
  const n = (mfa.totp ? 1 : 0) + mfa.passkeys.length;
  if (!n) return mfaHead('Bảo mật 2 lớp', 'Chưa bật') + `<p class="hint">Chỉ cần bật một cách bên dưới. Passkey (vân tay, khuôn mặt) nhanh nhất, ứng dụng xác thực dùng được trên mọi máy.</p></div>`;
  return '';
}

function mfaTotpCard() {
  let h = mfaHead('Ứng dụng xác thực (TOTP)', mfa.totp ? 'Đã bật' : mfaSetup ? 'Đang cài' : 'Chưa bật', mfa.totp ? 'ok' : 'mut');
  if (mfa.totp) {
    h += `<p class="hint">Khi đăng nhập sẽ cần thêm mã 6 số từ ứng dụng.</p><button type="button" class="btn danger block" data-act="mfaTotpOff">Tắt TOTP</button>`;
  } else if (mfaSetup) {
    h += `<p class="hint">1. Quét mã QR bằng ứng dụng xác thực.<br>2. Nhập mã 6 số hiện trên ứng dụng để hoàn tất.</p>`
      + `<div class="mfa-qr" id="mfaQr"></div>`
      + `<p class="hint">Không quét được? Nhập khóa này thủ công:</p><div class="mfa-sec">${esc(mfaSetup.secret)}</div>`
      + `<p class="hint"><a href="${esc(mfaSetup.uri)}">Mở bằng ứng dụng xác thực trên máy này</a></p>`
      + `<label class="f"><span>Mã 6 số</span><input type="text" id="mfaCode" inputmode="numeric" autocomplete="one-time-code" maxlength="8" /></label>`
      + `<div class="mfa-act"><button type="button" class="btn" data-act="mfaTotpCancel">Hủy</button><button type="button" class="btn primary" data-act="mfaTotpOk">Xác nhận và bật</button></div>`;
  } else {
    h += `<p class="hint">Dùng Google Authenticator, Microsoft Authenticator, Authy, 1Password, ...</p><button type="button" class="btn${mfaOn() ? '' : ' primary'} block" data-act="mfaTotpOn">Bật TOTP</button>`;
  }
  return h + `</div>`;
}

function mfaKeyCard() {
  let h = mfaHead('Passkey / khóa bảo mật (FIDO2)', mfa.passkeys.length ? mfa.passkeys.length + ' khóa' : Fido.ok() ? 'Khuyên dùng' : 'Không hỗ trợ', mfa.passkeys.length ? 'ok' : 'mut');
  h += mfa.passkeys.map(k => `<div class="mfa-st"><div><b>${esc(k.name || 'Khóa bảo mật')}</b><span>Thêm ${mfaDate(k.createdAt)}${k.lastUsedAt ? ' · dùng ' + mfaDate(k.lastUsedAt) : ''}</span></div><button type="button" class="btn sm danger" data-act="mfaKeyDel" data-id="${esc(k.id)}">Xóa</button></div>`).join('');
  if (Fido.ok()) {
    h += `<label class="f"><span>${mfa.passkeys.length ? 'Thêm khóa khác' : 'Tên gợi nhớ'} (tùy chọn)</span><input type="text" id="mfaKeyName" maxlength="60" placeholder="VD: YubiKey, Điện thoại" /></label>`
      + `<button type="button" class="btn${mfaOn() ? '' : ' primary'} block" data-act="mfaKeyAdd">Thêm passkey / khóa bảo mật</button>`;
  } else {
    h += `<p class="hint">Trình duyệt hoặc kết nối này không hỗ trợ passkey (cần HTTPS và trình duyệt mới).</p>`;
  }
  return h + `</div>`;
}

function mfaRecCard() {
  return mfaHead('Mã dự phòng', mfa.recovery ? 'Còn ' + mfa.recovery + ' mã' : 'Đã hết', mfa.recovery <= 2 ? 'warn' : 'mut') + `<p class="hint">${mfa.recovery <= 2 ? '<b>Nên tạo mã mới ngay.</b> ' : ''}Dùng khi mất điện thoại hoặc khóa. Tạo mã mới sẽ vô hiệu các mã cũ.</p><button type="button" class="btn block" data-act="mfaRecNew">Tạo mã dự phòng mới</button></div>`;
}

/* Sắp xếp theo việc cần làm: mã vừa tạo → tổng quan → mật khẩu → bước đang dở → việc khẩn (hết mã) → phương thức đã bật → chưa bật */
function vMfa() {
  if (mfaErr) return `<div class="empty"><b>${esc(mfaErr)}</b><button type="button" class="btn" data-act="mfaReload">Thử lại</button></div>`;
  if (!mfa) return '<p class="hint more">Đang tải…</p>';
  let h = '';
  if (mfaCodes) {
    h += `<div class="card"><div class="head"><h3>Mã dự phòng</h3></div><p class="hint">Lưu các mã này ở nơi an toàn (trình quản lý mật khẩu hoặc in ra). Mỗi mã chỉ dùng được <b>một lần</b> khi mất điện thoại hoặc khóa. Mã sẽ <b>không hiển thị lại</b>.</p>`
      + `<div class="mfa-codes">${mfaCodes.map(c => `<span>${esc(c)}</span>`).join('')}</div>`
      + `<div class="mfa-act"><button type="button" class="btn" data-act="mfaCodesCopy">Sao chép</button><button type="button" class="btn primary" data-act="mfaCodesDone">Tôi đã lưu</button></div></div>`;
  }
  h += mfaSummary();
  const cards = [];
  const totp = { on: mfa.totp, html: mfaTotpCard }, key = { on: mfa.passkeys.length > 0, html: mfaKeyCard };
  let order = mfaSetup ? [totp, key] : mfaOn() ? [totp, key].sort((a, b) => (b.on ? 1 : 0) - (a.on ? 1 : 0)) : Fido.ok() ? [key, totp] : [totp, key];
  order.forEach(c => cards.push(c.html()));
  if (mfaOn()) cards[mfa.recovery <= 2 ? 'unshift' : 'push'](mfaRecCard());
  return h + cards.join('');
}

function afterMfa() {
  const p = $('mfaPw');
  if (p) p.value = mfaPwVal;
  const el = $('mfaQr');
  if (el && mfaSetup && window.qrcode) {
    try { const qr = window.qrcode(0, 'M'); qr.addData(mfaSetup.uri); qr.make(); el.innerHTML = qr.createImgTag(5, 2); } catch {}
  }
}
document.addEventListener('input', e => { if (e.target && e.target.id === 'mfaPw') mfaPwVal = e.target.value; });

async function mfaDo(b, fn) {
  if (!navigator.onLine) return toast('Đang offline');
  b.disabled = true;
  try { await fn(); }
  catch (e) { if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + Fido.msg(e)); }
  finally { b.disabled = false; }
}
function askPw(title, msg, ok = 'Xác nhận', danger = false) {
  return new Promise(resolve => {
    let d = $('pwDlg');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'pwDlg';
      d.className = 'sheet small';
      d.innerHTML = '<form id="pwForm" novalidate><div class="sh-head"><h2 id="pwT"></h2></div><div class="sh-body"><p id="pwM"></p><label class="f"><span>Mật khẩu hiện tại</span><input type="password" id="pwIn" autocomplete="current-password" /></label></div><div class="sh-foot end"><button type="button" class="btn" id="pwNo">Hủy</button><button type="submit" class="btn primary" id="pwOk"></button></div></form>';
      document.body.appendChild(d);
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
    }
    $('pwT').textContent = title;
    $('pwM').textContent = msg || '';
    $('pwIn').value = '';
    $('pwOk').textContent = ok;
    $('pwOk').className = 'btn ' + (danger ? 'danger' : 'primary');
    let done = false;
    const fin = v => { if (done) return; done = true; d.onclose = null; if (d.open) d.close(); resolve(v); };
    $('pwNo').onclick = () => fin(null);
    $('pwForm').onsubmit = e => {
      e.preventDefault();
      const v = $('pwIn').value;
      if (!v) { toast('Nhập mật khẩu hiện tại để tiếp tục', { kind: 'err' }); $('pwIn').focus(); return; }
      if (devRunning) busy(true);
      fin(v);
    };
    $('pwIn').onkeydown = e => { if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.preventDefault(); };
    d.onclose = () => fin(null);
    d.showModal();
    $('pwIn').focus();
  });
}
/* Email nhận thông báo bảo mật: xem trạng thái, thêm hoặc đổi email, nhập mã xác thực */
let emailSt = null, emailErr = '', emailBusy = false, emailStep = '';
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
async function loadEmail() {
  emailBusy = true;
  emailErr = '';
  try { emailSt = await Api.emailStatus(); }
  catch (e) {
    if (e.code === 'SESSION_EXPIRED') { emailBusy = false; return; }
    emailErr = e.message || 'Không tải được trạng thái email';
  }
  emailBusy = false;
  if (cur === 'email' || cur === 'set' || isWide()) render();
}
function vEmail() {
  if (emailErr) return `<div class="empty"><b>${esc(emailErr)}</b><button type="button" class="btn" data-act="emailReload">Thử lại</button></div>`;
  if (emailSt === null) return '<p class="hint more">Đang tải…</p>';
  const st = emailSt;
  let h = `<div class="card" style="max-width:560px"><div class="head"><h3>Email nhận thông báo</h3><span class="rk ${st.verified ? 'ok' : 'mut'}">${st.verified ? 'Đã xác thực' : 'Chưa xác thực'}</span></div>`
    + `<p class="hint">${st.email ? 'Email hiện tại: <b>' + esc(st.email) + '</b>. ' : ''}Cảnh báo bảo mật (đăng nhập mới, đổi mật khẩu, bật hoặc tắt xác thực 2 lớp, ...) chỉ được gửi tới email đã xác thực.</p>`;
  if (emailStep === 'code') {
    h += `<p class="hint">Nhập mã 6 số vừa gửi tới ${esc(st.pending || 'email của bạn')}. Mã có hiệu lực 10 phút, kiểm tra cả hộp thư rác.</p>`
      + `<label class="f"><span>Mã 6 số</span><input type="text" id="emCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" /></label>`
      + `<div class="mfa-act"><button type="button" class="btn" data-act="emailResend">Gửi lại mã</button><button type="button" class="btn primary" data-act="emailVerify">Xác thực</button></div>`
      + `<button type="button" class="btn block" data-act="emailBack" style="margin-top:8px">Dùng email khác</button>`;
  } else {
    h += `<label class="f"><span>${st.verified ? 'Đổi sang email khác' : 'Email của bạn'}</span><input type="email" id="emEmail" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" maxlength="254" /></label>`
      + `<button type="button" class="btn primary lg block" data-act="emailSend">Gửi mã xác thực</button>`
      + (st.pending ? `<button type="button" class="btn block" data-act="emailHave" style="margin-top:8px">Nhập mã đã gửi tới ${esc(st.pending)}</button><p class="hint">Mã có hiệu lực 10 phút kể từ lúc gửi. Hết hạn thì nút này tự ẩn, hãy gửi mã mới.</p>` : '');
  }
  return h + '</div>';
}
/* Thông báo email: bật/tắt từng loại mail tùy chọn. Loại liên quan an toàn tài khoản luôn gửi. */
let mailSt = null, mailErr = '';
async function loadMail() {
  mailErr = '';
  try { mailSt = await Api.mailPrefs(); }
  catch (e) {
    if (e.code === 'SESSION_EXPIRED') return;
    mailErr = e.message || 'Không tải được cài đặt email';
  }
  if (cur === 'mail' || isWide()) render();
}
function vMail() {
  if (mailErr) return `<div class="empty"><b>${esc(mailErr)}</b><button type="button" class="btn" data-act="mailReload">Thử lại</button></div>`;
  if (mailSt === null) return '<p class="hint more">Đang tải…</p>';
  const m = mailSt, can = m.canOptOut;
  const lockTxt = { must: 'Luôn gửi vì liên quan đến an toàn tài khoản', admin: 'Quản trị viên đã tắt loại email này' };
  const row = e => {
    const locked = !!e.lock || !can;
    const note = e.lock ? lockTxt[e.lock] : esc(e.when);
    return `<div class="mfa-st"><div><b>${esc(e.label)}</b><span>${note}</span></div>`
      + `<label class="switch"><input type="checkbox" data-act="mailTog" data-id="${esc(e.id)}"${e.on ? ' checked' : ''}${locked ? ' disabled' : ''} aria-label="${esc(e.label)}" /><i></i></label></div>`;
  };
  const opt = m.events.filter(e => e.kind === 'opt'), must = m.events.filter(e => e.kind === 'must');
  return `<div class="card" style="max-width:560px"><div class="head"><h3>Thông báo email</h3><span class="rk ${m.verified ? 'ok' : 'mut'}">${m.verified ? 'Đã xác thực email' : 'Chưa xác thực email'}</span></div>`
    + `<p class="hint">${m.verified ? 'Chọn loại email bạn muốn nhận.' : 'Email chỉ được gửi sau khi bạn xác thực email trong Hồ sơ.'}${can ? '' : ' Hiện không thể tự tắt email thông báo (do quản trị viên quy định).'}</p>`
    + opt.map(row).join('') + '</div>'
    + `<div class="card" style="max-width:560px"><div class="head"><h3>Luôn được gửi</h3></div><p class="hint">Các email dưới đây bảo vệ tài khoản của bạn nên không thể tắt.</p>`
    + must.map(e => `<div class="mfa-st"><div><b>${esc(e.label)}</b><span>${esc(e.when)}</span></div><em class="mfa-b on">Luôn gửi</em></div>`).join('') + '</div>';
}
/* Góp ý và đánh giá: gửi tới quản trị viên (số sao, loại, nội dung) */
const fb = { stars: 0, kind: 'gop_y', text: '', busy: false, sent: false };
const FB_KINDS = [['gop_y', 'Góp ý'], ['de_xuat', 'Đề xuất tính năng'], ['bao_loi', 'Báo lỗi']];
const FB_HINT = ['Chạm vào sao để đánh giá', 'Rất tệ', 'Chưa tốt', 'Tạm được', 'Tốt', 'Rất tốt'];
document.addEventListener('input', e => { if (e.target && e.target.id === 'fbText') { fb.text = e.target.value; const c = $('fbCount'); if (c) c.textContent = e.target.value.length + '/2000'; } });
function vFb() {
  const stars = [1, 2, 3, 4, 5].map(n => `<button type="button" data-act="fbStar" data-n="${n}" aria-label="${n} sao" aria-pressed="${fb.stars >= n}" style="background:none;border:0;padding:4px;cursor:pointer;color:${fb.stars >= n ? 'var(--pri)' : 'var(--line-hi, var(--line))'}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true" style="width:34px;height:34px;fill:${fb.stars >= n ? 'currentColor' : 'none'}">${IC.star}</svg></button>`).join('');
  return `<div class="card" style="max-width:560px"><div class="head"><h3>Góp ý và đánh giá</h3></div>`
    + `<p class="hint">Gửi trực tiếp tới quản trị viên. Họ tên và email trong hồ sơ của bạn được gửi kèm để quản trị viên biết liên hệ lại.</p>`
    + `<div class="f"><span>Đánh giá (không bắt buộc)</span><div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">${stars}<em style="font-style:normal;color:var(--mut);margin-left:8px">${FB_HINT[fb.stars]}</em>${fb.stars ? '<button type="button" class="btn sm" data-act="fbStar" data-n="0" style="margin-left:auto">Bỏ chọn</button>' : ''}</div></div>`
    + `<div class="f"><span>Loại phản hồi</span><div class="pills">${FB_KINDS.map(([k, l]) => `<button type="button" class="pill${fb.kind === k ? ' on' : ''}" data-act="fbKind" data-k="${k}">${l}</button>`).join('')}</div></div>`
    + `<label class="f"><span>Nội dung</span><textarea id="fbText" rows="6" maxlength="2000" placeholder="${fb.kind === 'bao_loi' ? 'Bạn thấy lỗi ở đâu, thao tác thế nào thì xảy ra?' : fb.kind === 'de_xuat' ? 'Bạn muốn ứng dụng có thêm tính năng gì?' : 'Bạn thấy ứng dụng thế nào, cần cải thiện điều gì?'}">${esc(fb.text)}</textarea><small id="fbCount" style="text-align:right;color:var(--mut)">${fb.text.length}/2000</small></label>`
    + `<button type="button" class="btn primary lg block" data-act="fbSend"${fb.busy ? ' disabled' : ''}>Gửi tới quản trị viên</button></div>`;
}
const dispName = () => cfg.hoTen || 'Giáo viên';
const hhmm = t => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

function applyData(d) {
  cfg = d.cfg || {};
  KEYS = d.keys || {};
  ranks = d.ranks || [];
  rows = d.rows || [];
  savedAt = d.savedAt || 0;
}

async function loadData() {
  const c = readCache();
  if (c && (!c.uid || c.uid === UID)) { applyData(c); return; }
  const d = await Api.bootstrap('');
  if (d.uid && d.uid !== UID) { gotoLogin('expired'); return; }
  writeCache({ uid: UID, rows: d.rows || [], ranks: d.ranks || [], rankVers: d.rankVersions || [], ruleRows: d.types || [], cfg: d.cfg || {}, BUS: d.bus || [], shifts: d.shifts || [], sig: JSON.stringify([d.rows, d.ranks, d.cfg, d.bus, d.shifts, d.keys]), keys: d.keys || {}, savedAt: Date.now() });
  applyData({ rows: d.rows, ranks: d.ranks, cfg: d.cfg, keys: d.keys });
  savedAt = Date.now();
}

function paintSync() {
  const e = $('sync'), n = readQueue().length;
  let st = 'ok', txt;
  if (!navigator.onLine) { st = 'off'; txt = 'Offline' + (n ? ' · ' + n + ' chờ gửi' : ''); }
  else if (n) { st = 'busy'; txt = n + ' chờ gửi'; }
  else txt = 'Đã đồng bộ' + (savedAt ? ' · ' + hhmm(savedAt) : '');
  e.dataset.s = st;
  $('syncTxt').textContent = txt;
  e.title = txt;
}

function bootDone() {
  const b = $('boot');
  if (!b || b.hidden) return;
  b.classList.add('out');
  setTimeout(() => { b.hidden = true; }, 320);
}

function profileCard() {
  const now = rankAt(today());
  const nm = dispName();
  return `<section class="pf-card"><div class="pf-ban"><span class="pf-av">${esc(nm.trim().charAt(0).toUpperCase() || 'G')}</span><div class="pf-nm"><b>${esc(nm.toUpperCase())}</b><span>${esc(cfg.username || cfg.maLms || UID)}</span></div>${now ? `<a class="pf-rk" href="profile.html" title="Xem đơn giá">${esc(now)}</a>` : '<a class="pf-rk" href="profile.html">Chọn rank</a>'}</div></section>`;
}

function overviewCard() {
  const rk = rankAt(today());
  const on = mfa ? mfaOn() : null;
  const nPk = mfa ? mfa.passkeys.length : 0;
  const mfaSub = mfa ? [mfa.totp ? 'Ứng dụng xác thực' : '', nPk ? nPk + ' passkey' : ''].filter(Boolean).join(' · ') || 'Chưa bật' : 'Đang kiểm tra…';
  const tile = (tag, attrs, lb, val, sub, cls = '') => `<${tag} class="ov-t ${cls}" ${attrs}><span>${lb}</span><b>${val}</b><em>${sub}</em></${tag}>`;
  return '<section class="set-ov">'
    + tile('a', 'href="profile.html"', 'Rank hiện tại', rk ? esc(rk) : 'Chưa chọn', rk ? 'Xem đơn giá' : 'Chọn trong Hồ sơ', rk ? '' : 'is-warn')
    + tile('button', 'type="button" data-act="go" data-v="mfa"', 'Bảo mật 2 lớp', on === null ? '…' : on ? 'Đã bật' : 'Chưa bật', mfaSub, on === false ? 'is-warn' : on ? 'ok' : '')
    + tile('button', 'type="button" data-act="go" data-v="dev"', 'Thiết bị đăng nhập', devList ? devList.length : '…', devList ? 'Xem và đăng xuất' : 'Đang tải…')
    + '</section>';
}

function menuHtml(active) {
  const row = (act, v, ic, label, o = {}) => `<button type="button" class="${o.cls || ''}${active === v && v ? ' on' : ''}" data-act="${act}"${v ? ` data-v="${v}"` : ''}><span class="mi">${ico(ic)}</span>${label}${o.badge ? `<em class="mfa-b${o.ok ? ' on' : ''}" style="margin-left:auto">${o.badge}</em>` : ''}<span class="chev"${o.badge ? ' style="margin-left:8px"' : ''}>${ico('chev')}</span></button>`;
  const st = mfa ? (mfaOn() ? ['Đã bật', true] : ['Chưa bật', false]) : ['', false];
  const grp = (title, rowsHtml) => `<div class="menu"><div class="menu-t">${title}</div>${rowsHtml}</div>`;
  const em = emailSt ? (emailSt.verified ? ['Đã xong', true] : ['Nên làm', false]) : ['', false];
  return grp('Tài khoản', row('go', 'pass', 'lock', 'Đổi mật khẩu') + row('go', 'mail', 'mail', 'Thông báo email'))
    + grp('Bảo mật', row('go', 'mfa', 'check', 'Bảo mật 2 lớp', { badge: st[1] ? 'Đã bật' : st[0], ok: st[1] }) + row('go', 'dev', 'screen', 'Thiết bị đăng nhập', { badge: devList ? String(devList.length) : '' }))
    + grp('Hỗ trợ', row('go', 'fb', 'star', 'Góp ý và đánh giá') + row('go', 'trash', 'trash', 'Thùng rác'))
    + `<div class="menu">${row('logout', '', 'out', 'Đăng xuất', { cls: 'out' })}</div>`;
}

const vKeys = () => keysCard();

function vSet() {
  return profileCard() + overviewCard() + menuHtml('');
}

/* Màn hình rộng: thanh chọn bên trái, nội dung bên phải, bấm mục nào chỉ đổi nội dung, không chuyển trang */
function vWide() {
  return profileCard() + `<div class="set-nav">${menuHtml(cur)}</div><div class="set-pane${cur === 'mfa' && mfa && !mfaErr ? ' cols' : ''}">${({ mfa: vMfa, pass: vPass, email: vEmail, mail: vMail, fb: vFb, dev: vDev, trash: vTrash, keys: vKeys })[cur]()}</div>`;
}

function vPass() {
  return `<div class="card" style="max-width:560px"><div class="head"><h3>Đổi mật khẩu</h3></div>`
    + `<label class="f"><span>Mật khẩu hiện tại</span><input type="password" id="pwOld" autocomplete="current-password" /></label>`
    + `<label class="f"><span>Mật khẩu mới</span><input type="password" id="pwNew" autocomplete="new-password" /></label>`
    + `<label class="f"><span>Nhập lại mật khẩu mới</span><input type="password" id="pwNew2" autocomplete="new-password" /></label>`
    + `<button type="button" class="btn primary lg block" data-act="savePass">Đổi mật khẩu</button></div>`;
}

let trashList = null, trashErr = '', trashBusy = false;

async function loadTrash() {
  trashBusy = true;
  trashErr = '';
  try {
    trashList = await Api.trash();
  } catch (e) {
    if (e.code === 'SESSION_EXPIRED') { trashBusy = false; return; }
    trashErr = e.message || 'Không tải được thùng rác';
  }
  trashBusy = false;
  if (cur === 'trash') render();
}

function vTrash() {
  if (trashErr) return `<div class="empty"><b>${esc(trashErr)}</b><button type="button" class="btn" data-act="trashReload">Thử lại</button></div>`;
  if (trashList === null) return '<p class="hint more">Đang tải…</p>';
  if (!trashList.length) return '<div class="empty"><b>Thùng rác trống</b></div>';
  const items = trashList.map(r => {
    const t = r.start ? esc(r.start) + (r.end ? ' – ' + esc(r.end) : '') : '—';
    const sub = [r.type, r.bu, r.classCode].filter(Boolean).join(' · ');
    return `<div class="tr-it"><div class="tr-main"><b>${esc(fmtFull(r.date))} · ${t}</b><span>${esc(sub)}</span><em>Xóa lúc ${esc(r.deletedAt)}</em></div><div class="tr-act"><button type="button" class="btn sm" data-act="restore" data-id="${esc(r.id)}">Khôi phục</button><button type="button" class="btn sm danger" data-act="purge" data-id="${esc(r.id)}">Xóa hẳn</button></div></div>`;
  }).join('');
  return `<div class="card"><div class="head"><h3>Thùng rác</h3><span class="head-r"><span class="rk">${trashList.length} ca</span><button type="button" class="btn sm danger" data-act="emptyTrash">Dọn sạch</button></span></div>${items}</div>`;
}

let devList = null, devErr = '', devBusy = false;

async function loadDev() {
  devBusy = true;
  devErr = '';
  try { devList = await Api.sessions(); }
  catch (e) {
    if (e.code === 'SESSION_EXPIRED') { devBusy = false; return; }
    devErr = e.message || 'Không tải được danh sách thiết bị';
  }
  devBusy = false;
  if (cur === 'dev' || cur === 'set' || isWide()) render();
}

function devName(ua) {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Thiết bị khác';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Trình duyệt';
  return br + ' · ' + os;
}
const devTime = t => new Date(t).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function vDev() {
  const all = `<div class="card"><div class="head"><h3>Đăng xuất hàng loạt</h3></div><p class="hint">Dùng khi mất máy hoặc nghi có người khác đang dùng tài khoản. Thiết bị bị đăng xuất mất quyền sau tối đa 30 giây.</p>`
    + `<div class="mfa-act"><button type="button" class="btn" data-act="devOthers">Đăng xuất thiết bị khác</button><button type="button" class="btn danger" data-act="devAll">Đăng xuất mọi thiết bị</button></div></div>`;
  if (devErr) return `<div class="empty"><b>${esc(devErr)}</b><button type="button" class="btn" data-act="devReload">Thử lại</button></div>`;
  if (devList === null) return '<p class="hint more">Đang tải…</p>';
  const items = devList.map(d => `<div class="mfa-st"><div><b>${esc(devName(d.ua))}</b><span>${esc([d.geo, 'hoạt động ' + devTime(d.lastSeenAt), 'đăng nhập ' + devTime(d.startedAt)].filter(Boolean).join(' · '))}</span></div>`
    + (d.current ? '<em class="mfa-b on">Máy này</em>' : `<button type="button" class="btn sm danger" data-act="devOne" data-id="${esc(d.id)}">Đăng xuất</button>`) + '</div>').join('');
  return `<div class="card"><div class="head"><h3>Đang đăng nhập</h3><span class="rk">${devList.length} thiết bị</span></div>${items || '<p class="hint">Chưa ghi nhận thiết bị nào.</p>'}</div>` + all;
}

// Lớp chờ: hiện ngay sau khi nhập mật khẩu để biết máy đang xử lý
let devRunning = 0;
function busy(on) {
  let d = $('busyDlg');
  if (!on) { if (d && d.open) d.close(); return; }
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'busyDlg';
    d.className = 'busy';
    d.innerHTML = '<i></i><span role="status">Đang xử lý, chờ chút…</span>';
    d.addEventListener('cancel', e => e.preventDefault());
    document.body.appendChild(d);
  }
  if (!d.open) d.showModal();
}
async function devDo(b, fn) {
  if (!navigator.onLine) return toast('Đang offline');
  b.disabled = true;
  devRunning++;
  try { await fn(); }
  catch (e) { if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message); }
  finally { devRunning--; busy(false); b.disabled = false; }
}

function renderChrome() {
  $('abTitle').textContent = isWide() ? TITLES.set : TITLES[cur];
  $('back').hidden = cur === 'set' || isWide();
  document.querySelectorAll('#tabbar [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === 'set'));
  const up = rows.filter(r => r.date > today()).length;
  $('upN').hidden = !up;
  $('upN').textContent = up > 99 ? '99+' : up;
  paintSync();
}

function render(top = false) {
  const y = window.scrollY;
  Dd.close();
  if (isWide() && cur === 'set') cur = 'mfa';
  renderChrome();
  $('view').innerHTML = '<div class="tps narrow">' + (isWide() ? vWide() : ({ set: vSet, mfa: vMfa, trash: vTrash, pass: vPass, email: vEmail, mail: vMail, dev: vDev, keys: vKeys })[cur]()) + '</div>';
  if (cur === 'trash' && trashList === null && !trashBusy && !trashErr) loadTrash();
  if (cur === 'mfa') afterMfa();
  if (cur === 'email' && emailSt === null && !emailBusy && !emailErr) loadEmail();
  if (cur === 'mail' && mailSt === null && !mailErr) loadMail();
  if ((cur === 'dev' || cur === 'set' || isWide()) && devList === null && !devBusy && !devErr) loadDev();
  window.scrollTo(0, top ? 0 : y);
}

function go(v, opts = {}) {
  const was = cur;
  if (isWide() && v === 'set') v = 'mfa';
  cur = v;
  if (v !== 'set' && !opts.pop && was !== v && !isWide()) history.pushState({ v }, '');
  if (v === 'trash' && was !== 'trash') { trashList = null; trashErr = ''; }
  if (v === 'dev' && was !== 'dev') { devList = null; devErr = ''; }
  if (v === 'email' && was !== 'email') { emailSt = null; emailErr = ''; emailStep = ''; }
  if (v === 'mail' && was !== 'mail') { mailSt = null; mailErr = ''; }
  if (v === 'mfa' && was !== 'mfa') { mfaErr = ''; mfaSetup = null; mfaCodes = null; loadMfa(); }
  if (v !== 'mfa') { mfaPwVal = ''; mfaSetup = null; mfaCodes = null; }
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  render(!isWide());
}

async function logout() {
  const q = readQueue();
  if (!(await showConfirm(q.length ? 'Còn ' + q.length + ' thay đổi chưa đồng bộ sẽ mất. Vẫn đăng xuất?' : 'Đăng xuất khỏi tài khoản này?', 'Đăng xuất'))) return;
  try { await Api.logout(); }
  catch { return toast('Lỗi: chưa đăng xuất được vì không liên lạc được máy chủ, hãy thử lại', { kind: 'err' }); }
  try { localStorage.removeItem(MFA_KEY()); } catch {}
  Auth.wipe();
  location.replace('login.html?r=out');
}

const ACT = {
  mfaReload: () => { mfaErr = ''; mfa = null; render(); loadMfa(); },
  mfaTotpOn: b => mfaDo(b, async () => {
    const pw = await askPw('Bật ứng dụng xác thực', 'Nhập mật khẩu hiện tại để tiếp tục.'); if (!pw) return;
    mfaSetup = await Api.mfa('totpBegin', { pw });
    await loadQr();
    render();
    const c = $('mfaCode'); if (c) c.focus();
  }),
  mfaTotpCancel: () => { mfaSetup = null; render(); },
  mfaTotpOk: b => mfaDo(b, async () => {
    const code = ($('mfaCode').value || '').trim();
    if (!code) return toast('Nhập mã 6 số', { kind: 'err' });
    const r = await Api.mfa('totpConfirm', { code });
    mfaSetup = null;
    mfaCodes = r.recovery || null;
    setMfa(await Api.mfa('status'));
    render(true);
    Sfx.play('save');
    toast('Đã bật TOTP');
  }),
  mfaTotpOff: b => mfaDo(b, async () => {
    const pw = await askPw('Tắt TOTP?', 'Tài khoản sẽ kém an toàn hơn. Nhập mật khẩu để xác nhận.', 'Tắt TOTP', true); if (!pw) return;
    await Api.mfa('totpOff', { pw });
    setMfa(await Api.mfa('status'));
    render();
    toast('Đã tắt TOTP');
  }),
  mfaKeyAdd: b => mfaDo(b, async () => {
    const pw = await askPw('Thêm passkey', 'Nhập mật khẩu hiện tại để tiếp tục.'); if (!pw) return;
    const o = await Api.mfa('passkeyOptions', { pw });
    const credential = await Fido.create(o.options);
    const r = await Api.mfa('passkeyAdd', { token: o.token, credential, name: ($('mfaKeyName') || {}).value || '' });
    if (r.recovery) mfaCodes = r.recovery;
    setMfa(await Api.mfa('status'));
    render(true);
    Sfx.play('save');
    toast('Đã thêm khóa');
  }),
  mfaKeyDel: b => mfaDo(b, async () => {
    const pw = await askPw('Xóa khóa này?', 'Nhập mật khẩu để xóa khóa khỏi tài khoản.', 'Xóa khóa', true); if (!pw) return;
    await Api.mfa('passkeyRemove', { pw, id: b.dataset.id });
    setMfa(await Api.mfa('status'));
    render();
    toast('Đã xóa khóa');
  }),
  mfaRecNew: b => mfaDo(b, async () => {
    const pw = await askPw('Tạo mã dự phòng mới?', 'Các mã cũ sẽ không dùng được nữa. Nhập mật khẩu để xác nhận.', 'Tạo mã mới'); if (!pw) return;
    const r = await Api.mfa('recoveryNew', { pw });
    mfaCodes = r.recovery;
    setMfa(await Api.mfa('status'));
    render(true);
  }),
  mfaCodesCopy: async () => {
    try { await navigator.clipboard.writeText((mfaCodes || []).join('\n')); toast('Đã sao chép'); }
    catch { toast('Không sao chép được, hãy chép tay'); }
  },
  mfaCodesDone: () => { mfaCodes = null; render(true); },
  go: b => go(b.dataset.v),
  emailReload: () => { emailSt = null; emailErr = ''; render(); },
  fbStar: b => { fb.stars = Number(b.dataset.n) || 0; render(); },
  fbKind: b => { fb.kind = b.dataset.k; render(); },
  fbSend: async b => {
    const text = ((($('fbText') || {}).value) || fb.text).trim();
    fb.text = text;
    if (text.length < 5) return toast('Nhập nội dung ít nhất 5 ký tự', { kind: 'err' });
    if (!navigator.onLine) return toast('Đang offline');
    if (fb.busy) return;
    fb.busy = true; b.disabled = true;
    try {
      await Api.sendFeedback({ stars: fb.stars, kind: fb.kind, content: text });
      Object.assign(fb, { stars: 0, text: '', kind: 'gop_y' });
      Sfx.play('save');
      toast('Đã gửi góp ý, cảm ơn bạn!');
    } catch (e) {
      if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message, { kind: 'err' });
    } finally {
      fb.busy = false;
      render();
    }
  },
  mailReload: () => { mailSt = null; mailErr = ''; render(); },
  // Bật/tắt xong lưu ngay; lỗi thì trả công tắc về trạng thái thật của máy chủ
  mailTog: async b => {
    if (!navigator.onLine) { b.checked = !b.checked; return toast('Đang offline'); }
    const off = [...document.querySelectorAll('[data-act="mailTog"]')].filter(i => !i.checked && !i.disabled).map(i => i.dataset.id);
    try {
      await Api.saveMailPrefs(off);
      mailSt.events.forEach(e => { if (e.kind === 'opt' && !e.lock) e.on = !off.includes(e.id); });
      toast(b.checked ? 'Đã bật email này' : 'Đã tắt email này');
    } catch (e) {
      b.checked = !b.checked;
      if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message, { kind: 'err' });
    }
  },
  emailHave: () => { emailStep = 'code'; render(); },
  emailBack: () => { emailStep = ''; render(); },
  emailSend: b => devDo(b, async () => {
    const v = (($('emEmail') || {}).value || '').trim().toLowerCase();
    if (!EMAIL_RE.test(v)) return toast('Email không hợp lệ', { kind: 'err' });
    // Đã có email xác thực thì đổi sang email khác phải nhập mật khẩu
    let pin;
    if (emailSt && emailSt.verified) { pin = await askPw('Đổi email', 'Nhập mật khẩu hiện tại để tiếp tục.'); if (!pin) return; }
    await Api.sendEmailCode(v, pin);
    emailSt = await Api.emailStatus();
    emailStep = 'code';
    render();
    toast('Đã gửi mã xác thực');
  }),
  emailResend: b => devDo(b, async () => {
    let pin;
    if (emailSt && emailSt.verified) { pin = await askPw('Gửi lại mã', 'Nhập mật khẩu hiện tại để tiếp tục.'); if (!pin) return; }
    await Api.sendEmailCode(undefined, pin);
    toast('Đã gửi lại mã');
  }),
  emailVerify: b => devDo(b, async () => {
    const code = (($('emCode') || {}).value || '').replace(/\D/g, '');
    if (code.length !== 6) return toast('Mã gồm 6 số', { kind: 'err' });
    await Api.verifyEmail(code);
    emailStep = '';
    emailSt = await Api.emailStatus();
    render();
    toast('Đã xác thực email');
  }),
  devReload: () => { devList = null; devErr = ''; render(); },
  devOne: b => devDo(b, async () => {
    if (!(await showConfirm('Đăng xuất thiết bị này?', 'Đăng xuất thiết bị'))) return;
    await Api.revokeSession(b.dataset.id);
    devList = null; render(); toast('Đã đăng xuất thiết bị');
  }),
  devOthers: b => devDo(b, async () => {
    if (!(await showConfirm('Đăng xuất tất cả thiết bị khác, giữ lại máy này?', 'Đăng xuất thiết bị khác'))) return;
    await Api.revokeOthers();
    devList = null; render(); toast('Đã đăng xuất các thiết bị khác');
  }),
  devAll: b => devDo(b, async () => {
    const q = readQueue();
    if (!(await showConfirm('Đăng xuất mọi thiết bị, gồm cả máy này?' + (q.length ? ' Còn ' + q.length + ' thay đổi chưa đồng bộ sẽ mất.' : ''), 'Đăng xuất mọi thiết bị'))) return;
    await Api.revokeAll();
    try { localStorage.removeItem(MFA_KEY()); } catch {}
    Auth.wipe();
    location.replace('login.html?r=out');
  }),
  logout,
  trashReload: () => { trashList = null; trashErr = ''; render(); },
  restore: async b => {
    const r = (trashList || []).find(x => x.id === b.dataset.id);
    if (!r) return;
    if (!navigator.onLine) return toast('Đang offline');
    b.disabled = true;
    try {
      const out = await Api.restoreShifts([r.id]);
      lsDel(uk('gv_pulled'));
      trashList = trashList.filter(x => x.id !== r.id);
      const { deletedAt, ...shift } = r;
      shift.updatedAt = (out && out.stamps && out.stamps[r.id]) || '';
      const c = readCache();
      if (c) writeCache({ ...c, rows: (c.rows || []).filter(x => x.id !== shift.id).concat(shift) });
      rows = rows.filter(x => x.id !== shift.id).concat(shift);
      // Bỏ lệnh xóa đang chờ gửi (hoặc đang trong 6s hoàn tác) của ca vừa khôi phục để nó không bị xóa lại
      try {
        const q = readQueue().map(o => (o.k === 'remove' ? { ...o, ids: (o.ids || []).filter(i => i !== r.id) } : o)).filter(o => o.k !== 'remove' || o.ids.length);
        lsSet(QUEUE_KEY, JSON.stringify(q));
        const pk = uk('gv_pdel'), pd = JSON.parse(lsGet(pk) || 'null');
        if (Array.isArray(pd)) { const left = pd.filter(i => i !== r.id); if (left.length) lsSet(pk, JSON.stringify(left)); else lsDel(pk); }
      } catch {}
      render();
      Sfx.play('save');
      toast('Đã khôi phục ca ' + fmtFull(r.date));
    } catch (e) {
      b.disabled = false;
      if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message);
    }
  },
  purge: async b => {
    const r = (trashList || []).find(x => x.id === b.dataset.id);
    if (!r) return;
    if (!navigator.onLine) return toast('Đang offline');
    if (!(await showConfirm('Xóa vĩnh viễn ca ngày ' + fmtFull(r.date) + '? Không thể khôi phục lại.', 'Xóa vĩnh viễn'))) return;
    b.disabled = true;
    try {
      await Api.purgeShifts([r.id]);
      trashList = trashList.filter(x => x.id !== r.id);
      render();
      toast('Đã xóa vĩnh viễn ca ' + fmtFull(r.date));
    } catch (e) {
      b.disabled = false;
      if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message);
    }
  },
  emptyTrash: async b => {
    const n = (trashList || []).length;
    if (!n) return;
    if (!navigator.onLine) return toast('Đang offline');
    if (!(await showConfirm('Xóa vĩnh viễn toàn bộ ' + n + ' ca trong thùng rác? Không thể khôi phục lại.', 'Dọn sạch thùng rác'))) return;
    b.disabled = true;
    try {
      await Api.emptyTrash();
      trashList = [];
      render();
      toast('Đã dọn sạch thùng rác');
    } catch (e) {
      b.disabled = false;
      if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message);
    }
  },
  savePass: async b => {
    const o = $('pwOld').value.trim(), n = $('pwNew').value.trim(), n2 = $('pwNew2').value.trim();
    const bad = m => toast(m, { kind: 'err' });
    if (!o) return bad('Nhập mật khẩu hiện tại');
    if (n.length < 8 || n.length > 100) return bad('Mật khẩu mới phải từ 8 đến 100 ký tự');
    if (n !== n2) return bad('Mật khẩu nhập lại không khớp');
    if (n === o) return bad('Mật khẩu mới phải khác mật khẩu hiện tại');
    if (!navigator.onLine) return bad('Đang offline');
    b.disabled = true;
    try {
      await Api.password(o, n);
      ['pwOld', 'pwNew', 'pwNew2'].forEach(id => { $(id).value = ''; });
      toast('Đã đổi mật khẩu');
    } catch (e) {
      if (e.code !== 'SESSION_EXPIRED') bad('Lỗi: ' + e.message);
    } finally {
      b.disabled = false;
    }
  }
};

const NAV_TABS = ['home', 'cal', 'up', 'profile', 'recon'];
const KEY_ACT = Object.fromEntries(NAV_TABS.map(t => [t, () => { navTo(PAGE[t]); }]));
KEY_ACT.add = () => navTo('index.html#add');
KEY_ACT.home = () => navTo(PAGE.home);
$('tabAdd').onclick = () => navTo('index.html#add');

document.addEventListener('keydown', e => {
  const t = e.target;
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
  if (document.querySelector('dialog[open]')) return;
  const k = normKey(e);
  if (!k) return;
  const hit = DEFAULT_KEYS.find(([id]) => keyOf(id) === k);
  if (!hit || !KEY_ACT[hit[0]]) return;
  e.preventDefault();
  KEY_ACT[hit[0]]();
});

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b && ACT[b.dataset.act]) trackBtn(b, ACT[b.dataset.act](b, e));
});

$('tabbar').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  if (b.dataset.tab === 'set') { if (cur !== 'set' && !isWide()) go('set'); else window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  navTo(PAGE[b.dataset.tab] || 'index.html');
});
$('back').onclick = () => {
  if (history.state && history.state.v) history.back();
  else go('set', { pop: true });
};
window.addEventListener('popstate', () => { if (!isWide() && cur !== 'set') go('set', { pop: true }); });
window.matchMedia('(min-width:1024px)').addEventListener('change', () => render());
document.querySelectorAll('dialog.sheet').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));

Api.onExpired(() => gotoLogin('expired'));

window.addEventListener('online', paintSync);
window.addEventListener('offline', paintSync);
window.addEventListener('storage', paintSync);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { markSeen(); return; }
  if (lockDue()) { gotoLogin('lock'); return; }
  markSeen();
  paintSync();
});
window.addEventListener('pagehide', markSeen);
setInterval(() => { if (!document.hidden) markSeen(); }, 20000);

document.addEventListener('DOMContentLoaded', async () => {
  if (!UID) { gotoLogin(); return; }
  if (lockDue()) { bootDone(); gotoLogin('lock'); return; }
  markSeen();
  const c = readCache();
  if (c) applyData(c);
  mfa = readMfaCache();
  render(true);
  navDone();
  $('app').hidden = false;
  bootDone();
  loadMfa();
  if (!c) {
    try { await loadData(); render(true); }
    catch (e) { if (e.code !== 'SESSION_EXPIRED') toast('Lỗi tải dữ liệu: ' + e.message); }
  }
});