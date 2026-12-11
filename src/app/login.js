const qs = new URLSearchParams(location.search);
const reason = qs.get('r') || '';
const next = qs.get('next') === 'settings.html' ? 'settings.html' : 'index.html';
const CODE_RE = /^[a-z0-9._-]{3,30}$/;
const MFA_ORDER = ['passkey', 'totp', 'recovery'];
const MFA_LABEL = { passkey: 'Passkey', totp: 'Ứng dụng', recovery: 'Mã dự phòng' };
let mode = location.hash === '#register' ? 'register' : 'login';
let step = null;
let vf = null; // bước xác thực email sau khi đăng ký: { email }
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const REASONS = { lock: LOCK_MSG, expired: 'Phiên đăng nhập đã hết hạn' };

function showError(m) {
  $('loginError').hidden = !m;
  $('loginError').textContent = m || '';
}

const ADMIN_PAGE = '/admin/';
// admin vào trang quản trị, user vào trang người dùng
const dest = role => (role === 'admin' ? ADMIN_PAGE : next);

const errText = e => (e instanceof Api.ApiError ? e.message : Fido.msg(e));

function done(res, fallbackCode) {
  Auth.login(res.code || fallbackCode);
  markSeen();
  location.replace(dest(res.role));
}

function paintPk() {
  const idle = !step && !vf;
  const login = idle && mode === 'login' && Fido.ok();
  $('pkBox').hidden = !login;
  if (idle) {
    $('codeInput').closest('label').hidden = false;
    $('pinInput').closest('label').hidden = false;
    $('btnLogin').hidden = false;
  }
}

// Đăng ký: tự điền email theo mã giáo viên; người dùng đã sửa tay thì giữ nguyên
let autoMail = '';
function fillMail() {
  const el = $('emailInput');
  if (mode !== 'register' || (el.value && el.value !== autoMail)) return;
  const c = $('codeInput').value.trim().toLowerCase();
  autoMail = CODE_RE.test(c) ? c + '@mindx.net.vn' : '';
  el.value = autoMail;
}

function setMode(m) {
  mode = m;
  const reg = m === 'register';
  document.querySelectorAll('#authTabs [data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  $('pin2Box').hidden = !reg;
  $('emailBox').hidden = !reg;
  $('pinInput').autocomplete = reg ? 'new-password' : 'current-password';
  $('btnLogin').textContent = reg ? 'Tạo tài khoản' : 'Đăng nhập';
  $('loginTitle').textContent = reg ? 'Tạo tài khoản' : 'Bảng Công Giáo Viên';
  showError('');
  paintPk();
  const saved = lsGet('gv_code') || '', cv = $('codeInput').value;
  if (reg) { if (cv === saved) $('codeInput').value = ''; }
  else if (!cv) $('codeInput').value = saved;
  fillMail();
  history.replaceState(null, '', location.pathname + location.search + (reg ? '#register' : ''));
}

function pickMethod(m) {
  step.method = m;
  const tabs = $('mfaTabs');
  tabs.hidden = step.methods.length < 2;
  tabs.innerHTML = step.methods.map(x => '<button type="button" data-m="' + x + '"' + (x === m ? ' class="on"' : '') + '>' + MFA_LABEL[x] + '</button>').join('');
  tabs.querySelectorAll('[data-m]').forEach(b => { b.onclick = () => { showError(''); pickMethod(b.dataset.m); }; });
  const pk = m === 'passkey';
  $('mfaCodeBox').hidden = pk;
  $('mfaCodeLb').textContent = m === 'recovery' ? 'Mã dự phòng' : 'Mã 6 số';
  $('mfaCode').value = '';
  $('mfaCode').inputMode = m === 'recovery' ? 'text' : 'numeric';
  $('btnLogin').textContent = pk ? 'Dùng passkey' : 'Xác nhận';
  $('btnLogin').disabled = false;
  if (!pk) setTimeout(() => $('mfaCode').focus(), 50);
}

function setStep(s) {
  step = s;
  const on = !!s;
  $('authTabs').hidden = on;
  $('codeInput').closest('label').hidden = on;
  $('pinInput').closest('label').hidden = on;
  $('mfaBox').hidden = !on;
  $('mfaBack').hidden = !on;
  if (on) {
    $('pin2Box').hidden = true;
    $('loginTitle').textContent = 'Xác thực 2 lớp';
    paintPk();
    pickMethod(s.methods[0]);
  } else {
    $('mfaCode').value = '';
    setMode(mode);
  }
}

document.querySelectorAll('#authTabs [data-mode]').forEach(b => { b.onclick = () => setMode(b.dataset.mode); });

$('codeInput').addEventListener('input', fillMail);

$('pwEye').onclick = () => {
  const show = $('pinInput').type === 'password';
  [$('pinInput'), $('pin2Input')].forEach(i => { i.type = show ? 'text' : 'password'; });
  $('pwEye').innerHTML = ico(show ? 'eyeOff' : 'eye');
  $('pwEye').setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
};

$('mfaBack').onclick = () => {
  setStep(null);
  $('pinInput').value = '';
  $('pinInput').focus();
};

// Đếm ngược hạn mã: nút "Gửi lại mã" chỉ bật khi mã đã hết hạn
const CODE_TTL = 300; // giây, phải khớp hạn mã trên máy chủ
let vfTimer = 0;
function countdown() {
  clearInterval(vfTimer);
  const end = Date.now() + CODE_TTL * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    $('vfTime').textContent = left ? 'Mã hết hạn sau ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') : 'Mã đã hết hạn, hãy gửi lại mã';
    $('vfBar').style.width = (left / CODE_TTL * 100) + '%';
    $('vfResend').disabled = left > 0;
    if (!left) clearInterval(vfTimer);
  };
  $('vfTimeBox').hidden = false;
  tick();
  vfTimer = setInterval(tick, 1000);
}

function setVerify(v, sent) {
  vf = v;
  $('authTabs').hidden = true;
  $('codeInput').closest('label').hidden = true;
  $('pinInput').closest('label').hidden = true;
  $('pin2Box').hidden = true;
  $('emailBox').hidden = true;
  $('vfBox').hidden = false;
  $('vfSkip').hidden = false;
  $('loginTitle').textContent = 'Xác thực email';
  $('btnLogin').textContent = 'Xác thực';
  $('vfMsg').textContent = (sent ? 'Đã gửi mã 6 số tới ' : 'Chưa gửi được mã tới ') + v.email + (sent ? '. Kiểm tra cả hộp thư rác.' : '. Bấm "Gửi lại mã".');
  paintPk();
  if (sent) countdown(); // gửi lỗi thì để nút gửi lại bấm được ngay
  setTimeout(() => $('vfCode').focus(), 50);
}

const finishRegister = () => location.replace('profile.html');

async function submitVerify() {
  const code = $('vfCode').value.replace(/\D/g, '');
  if (code.length !== 6) { showError('Mã gồm 6 số'); $('vfCode').focus(); return; }
  const btn = $('btnLogin'), label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Đang kiểm tra...';
  showError('');
  try {
    await Api.verifyEmail(code);
    finishRegister();
  } catch (err) {
    showError(errText(err));
    btn.disabled = false;
    btn.textContent = label;
    $('vfCode').select();
  }
}

$('vfSkip').onclick = finishRegister;
$('vfResend').onclick = async () => {
  const b = $('vfResend');
  b.disabled = true;
  showError('');
  try {
    await Api.sendEmailCode();
    $('vfMsg').textContent = 'Đã gửi lại mã tới ' + vf.email + '.';
    countdown();
  } catch (err) {
    showError(errText(err));
    b.disabled = false;
  }
};

async function submitMfa() {
  const m = step.method, btn = $('btnLogin'), code = $('mfaCode').value.trim();
  if (m !== 'passkey' && !code) {
    showError('Vui lòng nhập mã');
    $('mfaCode').focus();
    return;
  }
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Đang kiểm tra...';
  showError('');
  try {
    const body = { token: step.token, method: m };
    if (m === 'passkey') {
      const o = await Api.mfaOptions(step.token);
      body.ctoken = o.token;
      body.credential = await Fido.get(o.options);
    } else body.code = code;
    const res = await Api.mfaVerify(body);
    done(res, step.code);
  } catch (err) {
    if (err.code === 'MFA_EXPIRED') {
      setStep(null);
      $('pinInput').value = '';
      showError(err.message);
      return;
    }
    showError(errText(err));
    btn.disabled = false;
    btn.textContent = label;
    if (m !== 'passkey') $('mfaCode').select();
  }
}

$('btnPasskey').innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/></svg><span>Tiếp tục bằng passkey</span>';
$('btnPasskey').onclick = async () => {
  const btn = $('btnPasskey');
  btn.disabled = true;
  btn.classList.add('loading');
  showError('');
  try {
    const o = await Api.passkeyBegin();
    const credential = await Fido.get(o.options);
    const res = await Api.passkeyLogin({ ctoken: o.token, credential });
    done(res);
  } catch (err) {
    showError(errText(err));
    btn.disabled = false;
    btn.classList.remove('loading');
  }
};

$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (vf) return submitVerify();
  if (step) return submitMfa();
  const reg = mode === 'register';
  const code = $('codeInput').value.trim().toLowerCase();
  const pin = $('pinInput').value.trim();
  const fail = (m, id) => { showError(m); $(id).focus(); };
  if (!code) return fail('Vui lòng nhập mã giáo viên', 'codeInput');
  if (!pin) return fail('Vui lòng nhập mật khẩu', 'pinInput');
  if (reg) {
    if (!CODE_RE.test(code)) return fail('Mã giáo viên gồm 3 đến 30 ký tự: chữ thường, số, dấu chấm, gạch dưới hoặc gạch ngang', 'codeInput');
    if (pin.length < 8 || pin.length > 100) return fail('Mật khẩu phải từ 8 đến 100 ký tự', 'pinInput');
    if (pin !== $('pin2Input').value.trim()) return fail('Mật khẩu nhập lại không khớp', 'pin2Input');
    if (!EMAIL_RE.test($('emailInput').value.trim())) return fail('Email không hợp lệ', 'emailInput');
  }
  const btn = $('btnLogin'), label = btn.textContent;
  btn.disabled = true;
  btn.textContent = reg ? 'Đang tạo tài khoản...' : 'Đang kiểm tra...';
  showError('');
  try {
    const res = reg ? await Api.register(code, pin, $('emailInput').value.trim().toLowerCase()) : await Api.login(code, pin);
    if (res && res.mfa) {
      btn.disabled = false;
      setStep({ token: res.token, code: res.code || code, methods: MFA_ORDER.filter(x => (res.methods || []).includes(x)) });
      return;
    }
    if (reg) {
      Auth.login(res.code || code);
      // Nhớ email vừa đăng ký để trang Hồ sơ hiện sẵn (kể cả khi bấm "Để sau")
      lsSet('gv_regmail:' + (res.code || code), $('emailInput').value.trim().toLowerCase());
      markSeen();
      btn.disabled = false;
      btn.textContent = label;
      if (res.emailPending) return setVerify({ email: res.emailPending }, res.emailSent);
      finishRegister();
      return;
    }
    done(res, code);
  } catch (err) {
    showError(err.message || (reg ? 'Không tạo được tài khoản' : 'Sai mật khẩu hoặc mã giáo viên'));
    btn.disabled = false;
    btn.textContent = label;
  }
});

setMode(mode);
showError(qs.get('m') || REASONS[reason] || '');
setTimeout(() => ($('codeInput').value ? $('pinInput') : $('codeInput')).focus(), 80);

if (!reason && UID && !lockDue()) {
  Api.session(true).then(s => { if (s && s.code === UID) location.replace(dest(s.role)); }).catch(() => {});
}