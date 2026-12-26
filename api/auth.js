const { str, HttpError, session, sessions, limiter, regLimiter, route, readBody, cfg, settingsReady, hashPassword, logVisit, missing, db, userLog } = require('./_lib');
const M = require('./_mfa');
const Mail = require('./_mail');
const crypto = require('crypto');
const q = encodeURIComponent;

const CODE_RE = /^[a-z0-9._-]{3,30}$/;
const userCode = v => {
  const c = str(v, 40).toLowerCase();
  if (!c) throw new HttpError(400, 'NO_CODE', 'Vui lòng nhập mã giáo viên');
  if (!CODE_RE.test(c)) throw new HttpError(400, 'BAD_CODE', 'Mã giáo viên không hợp lệ');
  return c;
};

// Quyền thật của tài khoản: 'admin' hoặc 'user'
const roleOf = a => (String((a && a.role) || '').toLowerCase() === 'admin' ? 'admin' : 'user');

const newPin = v => {
  const pin = String(v || '');
  if (pin.length < 8 || pin.length > 100) throw new HttpError(400, 'WEAK_PIN', 'Mật khẩu phải từ 8 đến 100 ký tự');
  return pin;
};

// ---- Email: xác thực và thông báo ----
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const mailOf = v => {
  const e = str(v, 254).toLowerCase();
  if (!EMAIL_RE.test(e)) throw new HttpError(400, 'BAD_EMAIL', 'Email không hợp lệ');
  return e;
};
const maskMail = e => { const [u, d] = String(e || '').split('@'); return u ? u.slice(0, 2) + '***@' + d : ''; };
const needPw = async (uid, pw) => {
  if (!(await db.tryPassword(uid, pw)).ok) throw new HttpError(401, 'BAD_LOGIN', 'Sai mật khẩu hiện tại');
};
const accMail = async uid => (await db.sbq('GET', 'accounts?select=email,email_verified_at&user_id=eq.' + q(uid)))[0] || {};

// email_codes của bạn: khóa (user_id, purpose), nên mỗi người một mã/purpose.
//   'register' = xác thực email lúc đăng ký (và khi chưa có email nào xác thực)
//   'email'    = đổi sang email khác khi đã có email xác thực
const pendingRow = async uid => (await db.sbq('GET', 'email_codes?select=purpose,email,code_hash,attempts,sent_at,expires_at&user_id=eq.' + q(uid) + '&purpose=in.(register,email)&order=sent_at.desc&limit=1'))[0];

// Tạo mã 6 số, lưu bản băm, gửi mail. Giới hạn: 1 mã/60 giây, 5 mã/giờ (đếm trong cột data).
async function issueEmailCode(uid, email, purpose) {
  const prev = (await db.sbq('GET', 'email_codes?select=sent_at,data&user_id=eq.' + q(uid) + '&purpose=eq.' + purpose))[0];
  const now = Date.now();
  if (prev && now - Date.parse(prev.sent_at) < 60000) throw new HttpError(429, 'TOO_FAST', 'Vui lòng đợi 1 phút rồi gửi lại mã');
  const d = (prev && prev.data) || {};
  const inWin = d.win && now - d.win < 3600000;
  const n = inWin ? (d.n || 0) : 0;
  if (n >= 5) throw new HttpError(429, 'TOO_MANY', 'Bạn đã yêu cầu quá nhiều mã, hãy thử lại sau 1 giờ');
  const code = Mail.newCode();
  await db.sbq('POST', 'email_codes?on_conflict=user_id,purpose', {
    body: {
      user_id: uid, purpose, email, code_hash: Mail.hashCode(uid, email, code), attempts: 0,
      data: { win: inWin ? d.win : now, n: n + 1 },
      sent_at: new Date(now).toISOString(), expires_at: new Date(now + 600000).toISOString()
    },
    prefer: 'resolution=merge-duplicates,return=minimal'
  });
  const sent = await Mail.send(email, 'verify', { name: await Mail.nameOf(uid), username: uid, code, expiresMin: 10 });
  if (sent === false) {
    // Gửi lỗi thì bỏ thời gian chờ 1 phút để người dùng bấm gửi lại được ngay (vẫn tính vào giới hạn 5 mã/giờ)
    await db.sbq('PATCH', 'email_codes?user_id=eq.' + q(uid) + '&purpose=eq.' + purpose, { body: { sent_at: new Date(now - 60000).toISOString() }, prefer: 'return=minimal' });
    throw new HttpError(502, 'MAIL_FAIL', 'Không gửi được email, hãy thử lại sau');
  }
  return true;
}

// Mail "đăng nhập mới" chỉ gửi khi thiết bị (user-agent) chưa từng có phiên nào của tài khoản này
async function afterLogin(req, uid, s) {
  try {
    const ua = String((req.headers || {})['user-agent'] || '').slice(0, 200);
    const old = await db.sbq('GET', 'user_sessions?select=sid&user_id=eq.' + q(uid) + '&ua=eq.' + q(ua) + '&sid=neq.' + q(s.sid) + '&limit=1');
    if (!old.length) await Mail.notify(req, uid, 'login_new');
  } catch (e) { console.error('[mail]', e.message); }
}

const ACTIONS = {
  login: route(['POST'], async (req, res) => {
    limiter.check(req);
    const body = readBody(req);
    const code = userCode(body.code);
    const pin = String(body.pin || '');
    if (!pin) throw new HttpError(400, 'NO_PIN', 'Vui lòng nhập mật khẩu');
    const acc = await db.tryPassword(code, pin);
    if (!acc.ok || acc.status !== 'ACTIVE') {
      limiter.fail(req);
      await logVisit(req, code, 'fail');
      throw new HttpError(401, 'BAD_LOGIN', 'Sai mã giáo viên hoặc mật khẩu');
    }
    const mfa = await M.methods(code);
    if (mfa.length) return { mfa: true, code, methods: mfa, token: M.signToken({ t: 'mfa', uid: code }) };
    limiter.reset(req);
    const s = await session.start(req, res, code);
    await logVisit(req, code, 'login');
    await afterLogin(req, code, s);
    return { code, role: roleOf(acc), expiresAt: s.exp };
  }, { auth: false }),

  passkeyBegin: route(['POST'], async req => {
    limiter.check(req);
    return M.loginOptions(req);
  }, { auth: false }),

  passkeyLogin: route(['POST'], async (req, res) => {
    limiter.check(req);
    const uid = await M.loginVerify(req, readBody(req));
    if (!uid) {
      limiter.fail(req);
      throw new HttpError(401, 'BAD_MFA', 'Xác thực passkey thất bại');
    }
    const acc = await db.accInfo(uid);
    if (!acc.found || acc.status !== 'ACTIVE') throw new HttpError(401, 'BAD_LOGIN', 'Tài khoản không còn hoạt động');
    limiter.reset(req);
    const s = await session.start(req, res, uid);
    await logVisit(req, uid, 'login');
    await afterLogin(req, uid, s);
    return { code: uid, role: roleOf(acc), expiresAt: s.exp };
  }, { auth: false }),

  mfaOptions: route(['POST'], async req => {
    limiter.check(req);
    const t = M.readToken(readBody(req).token, 'mfa');
    await M.failCheck(t.uid);
    return M.authOptions(req, t.uid);
  }, { auth: false }),

  mfaVerify: route(['POST'], async (req, res) => {
    limiter.check(req);
    const body = readBody(req);
    const uid = M.readToken(body.token, 'mfa').uid;
    const method = String(body.method || '');
    if (!['totp', 'recovery', 'passkey'].includes(method)) throw new HttpError(400, 'BAD_REQUEST', 'Phương thức không hợp lệ');
    await M.attempt(uid);
    let ok = false;
    if (method === 'totp') ok = await M.checkTotp(uid, body.code);
    else if (method === 'recovery') ok = await M.useRecovery(uid, body.code);
    else ok = await M.authVerify(req, uid, body);
    if (!ok) {
      limiter.fail(req);
      await logVisit(req, uid, 'fail_mfa');
      throw new HttpError(401, 'BAD_MFA', method === 'passkey' ? 'Xác thực passkey thất bại' : 'Mã không đúng hoặc đã dùng rồi');
    }
    const acc = await db.accInfo(uid);
    if (!acc.found || acc.status !== 'ACTIVE') throw new HttpError(401, 'BAD_LOGIN', 'Tài khoản không còn hoạt động');
    await M.failClear(uid);
    limiter.reset(req);
    await db.failClear(uid).catch(() => {});
    if (method === 'recovery') await Mail.notify(req, uid, 'recovery_used');
    const s = await session.start(req, res, uid);
    await logVisit(req, uid, 'login');
    await afterLogin(req, uid, s);
    return { code: uid, role: roleOf(acc), expiresAt: s.exp };
  }, { auth: false }),

  register: route(['POST'], async (req, res) => {
    regLimiter.check(req);
    regLimiter.fail(req);
    if (!settingsReady()) throw new HttpError(503, 'SETTINGS_UNAVAILABLE', 'Máy chủ chưa sẵn sàng, hãy thử lại sau');
    if (!cfg.REGISTER_ENABLED) throw new HttpError(403, 'REGISTER_OFF', 'Đăng ký đang tắt');
    const body = readBody(req);
    const code = userCode(body.code);
    const pin = newPin(body.pin);
    const email = mailOf(body.email);
    const hash = await hashPassword(pin);
    await db.accCreate(code, hash);
    const s = await session.start(req, res, code);
    await logVisit(req, code, 'register');
    // Tài khoản đã tạo xong; gửi mã lỗi thì người dùng bấm "Gửi lại" sau
    let emailSent = false;
    try { emailSent = await issueEmailCode(code, email, 'register'); } catch (e) { console.error('[email code]', e.detail || e.message); }
    return { code, role: 'user', expiresAt: s.exp, emailPending: email, emailSent };
  }, { auth: false }),

  password: route(['POST'], async req => {
    const body = readBody(req);
    const uid = req.session.uid;
    if (!(await db.tryPassword(uid, body.old)).ok) throw new HttpError(401, 'BAD_LOGIN', 'Sai mật khẩu hiện tại');
    const pin = newPin(body.pin);
    const hash = await hashPassword(pin);
    await db.accSetPass(uid, hash);
    // đổi mật khẩu thì đăng xuất các thiết bị khác (bỏ qua nếu chưa chạy migrate)
    await sessions.revokeAll(uid, req.session.sid).catch(e => console.error('[revoke]', e.detail || e.message));
    await Mail.notify(req, uid, 'password_changed');
    await userLog(req, uid, 'u_password', '');
    return true;
  }),

  // Chỉ kiểm tra mật khẩu của người đang đăng nhập, không tạo phiên mới
  verifyPassword: route(['POST'], async req => {
    if (!(await db.tryPassword(req.session.uid, readBody(req).pin)).ok) throw new HttpError(401, 'BAD_LOGIN', 'Sai mật khẩu');
    return true;
  }),

  changeCode: route(['POST'], async (req, res) => {
    const body = readBody(req);
    const old = req.session.uid, code = userCode(body.code);
    if (code === old) throw new HttpError(400, 'BAD_CODE', 'Mã mới phải khác mã hiện tại');
    if (!(await db.tryPassword(old, body.pin)).ok) throw new HttpError(401, 'BAD_LOGIN', 'Sai mật khẩu hiện tại');
    const mfa = await M.rekey(old, code);
    try {
      await db.sbq('POST', 'rpc/change_user_code', { body: { p_old: old, p_new: code, p_totp: mfa.totp, p_rec: mfa.rec } });
    } catch (e) {
      if (e.pg === '23505') throw new HttpError(409, 'EXISTS', 'Mã giáo viên đã được sử dụng');
      throw e;
    }
    sessions.forget(old);
    const s = await session.start(req, res, code);
    await sessions.revokeAll(code, s.sid).catch(e => console.error('[revoke]', e.detail || e.message));
    await logVisit(req, code, 'rename');
    await Mail.notify(req, code, 'code_changed', { oldCode: old });
    return { code, role: roleOf(await db.accInfo(code)), expiresAt: s.exp, recoveryLost: mfa.lost };
  }),

  // Gửi mã xác thực. Có email -> xác thực email đó; không có email -> gửi lại cho email đang chờ.
  // Đổi sang email khác khi tài khoản đã có email xác thực thì phải nhập mật khẩu (pin).
  sendEmailCode: route(['POST'], async req => {
    const uid = req.session.uid, body = readBody(req);
    const cur = await accMail(uid);
    let email = body.email ? mailOf(body.email) : null;
    if (!email) {
      const last = await pendingRow(uid);
      if (!last) throw new HttpError(400, 'NO_EMAIL', 'Vui lòng nhập email');
      email = last.email;
    }
    if (cur.email_verified_at) throw new HttpError(403, 'EMAIL_LOCKED', 'Email đã xác thực, không thể đổi');
    await issueEmailCode(uid, email, 'register');
    return { email: maskMail(email) };
  }),

  verifyEmail: route(['POST'], async req => {
    const uid = req.session.uid;
    const code = String(readBody(req).code || '').replace(/\D/g, '');
    if (code.length !== 6) throw new HttpError(400, 'BAD_CODE', 'Mã gồm 6 số');
    if ((await accMail(uid)).email_verified_at) throw new HttpError(403, 'EMAIL_LOCKED', 'Email đã xác thực, không thể đổi');
    const row = await pendingRow(uid);
    if (!row || Date.parse(row.expires_at) < Date.now()) throw new HttpError(400, 'CODE_EXPIRED', 'Mã đã hết hạn, hãy gửi mã mới');
    if (row.attempts >= 5) throw new HttpError(429, 'TOO_MANY', 'Nhập sai quá nhiều lần, hãy gửi mã mới');
    // Giành lượt thử TRƯỚC khi so mã: chỉ ghi được khi attempts chưa bị request khác tăng, tránh đoán song song
    const claim = await db.sbq('PATCH', 'email_codes?select=user_id&user_id=eq.' + q(uid) + '&purpose=eq.' + row.purpose + '&attempts=eq.' + row.attempts,
      { body: { attempts: row.attempts + 1 }, prefer: 'return=representation' });
    if (!claim.length) throw new HttpError(429, 'TOO_FAST', 'Đang kiểm tra mã khác, hãy thử lại');
    const a = Buffer.from(Mail.hashCode(uid, row.email, code)), b = Buffer.from(String(row.code_hash));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new HttpError(400, 'BAD_CODE', 'Mã không đúng');
    }
    const prev = await accMail(uid);
    try {
      await db.sbq('PATCH', 'accounts?user_id=eq.' + q(uid), { body: { email: row.email, email_verified_at: new Date().toISOString() }, prefer: 'return=minimal' });
    } catch (e) {
      if (e.pg === '23505') throw new HttpError(409, 'EXISTS', 'Email này đã được dùng cho tài khoản khác');
      throw e;
    }
    await db.sbq('DELETE', 'email_codes?user_id=eq.' + q(uid) + '&purpose=in.(register,email)', { prefer: 'return=minimal' });
    if (prev.email_verified_at && prev.email && prev.email !== row.email) await Mail.notify(req, uid, 'email_changed', { to: prev.email, newEmail: row.email });
    else if (!prev.email_verified_at) await Mail.welcomeOnce(req, uid);
    await userLog(req, uid, 'u_email', maskMail(row.email));
    return { email: maskMail(row.email) };
  }),

  emailStatus: route(['GET'], async req => {
    const uid = req.session.uid, cur = await accMail(uid), p = await pendingRow(uid);
    return {
      email: cur.email_verified_at ? maskMail(cur.email) : '',
      verified: !!cur.email_verified_at,
      pending: p && Date.parse(p.expires_at) > Date.now() ? maskMail(p.email) : ''
    };
  }),

  // Tùy chọn nhận email của chính tài khoản: loại bắt buộc luôn bật, loại tùy chọn bật/tắt được (trừ khi admin tắt hoặc cấm tự tắt)
  mailPrefs: route(['GET'], async req => {
    const r = (await Mail.accRow(req.session.uid)) || {};
    const mine = Array.isArray(r.mail_off) ? r.mail_off : [];
    return {
      verified: !!r.email_verified_at,
      canOptOut: !!cfg.MAIL_USER_OPTOUT && !r.legacy,
      events: Mail.CATALOG.map(e => ({
        id: e.id, label: e.label, when: e.when, kind: e.kind,
        on: e.kind === 'must' ? true : !(cfg.MAIL_OFF || []).includes(e.id) && !(cfg.MAIL_USER_OPTOUT && mine.includes(e.id)),
        lock: e.kind === 'must' ? 'must' : (cfg.MAIL_OFF || []).includes(e.id) ? 'admin' : ''
      }))
    };
  }),

  mailPrefsSave: route(['POST'], async req => {
    if (!cfg.MAIL_USER_OPTOUT) throw new HttpError(403, 'MAIL_PREFS_OFF', 'Quản trị viên không cho tự tắt email thông báo');
    const ids = Mail.OPTIONAL.map(x => x.id);
    const off = [...new Set((Array.isArray(readBody(req).off) ? readBody(req).off : []).map(x => str(x, 40)))];
    if (off.some(x => !ids.includes(x))) throw new HttpError(400, 'BAD_REQUEST', 'Loại email không hợp lệ');
    try {
      await db.sbq('PATCH', 'accounts?user_id=eq.' + q(req.session.uid), { body: { mail_off: off }, prefer: 'return=minimal' });
    } catch (e) {
      if (missing(e)) throw new HttpError(503, 'NEED_MIGRATION', 'Cơ sở dữ liệu chưa được nâng cấp (thiếu cột mail_off), hãy báo quản trị viên');
      throw e;
    }
    await userLog(req, req.session.uid, 'u_mailPrefs', '', { off });
    return { off };
  }),

  logout: route(['POST'], async (req, res) => {
    // Lấy mã người dùng trước khi hủy phiên; phiên đã hết hạn thì bỏ qua
    const who = await session.require(req).catch(() => null);
    if (who) await userLog(req, who.uid, 'u_logout', '');
    await session.end(req, res);
    return true;
  }, { auth: false }),

  session: route(['GET'], async req => ({ expiresAt: req.session.exp, code: req.session.uid, role: roleOf(await db.accInfo(req.session.uid)) })),

  sessions: route(['GET'], async req => sessions.list(req.session.uid, req.session.sid)),

  revokeSession: route(['POST'], async req => {
    const sid = str(readBody(req).id, 64);
    if (!/^[a-f0-9]{32}$/.test(sid)) throw new HttpError(400, 'BAD_REQUEST', 'Phiên không hợp lệ');
    if (sid === req.session.sid) throw new HttpError(400, 'BAD_REQUEST', 'Dùng nút Đăng xuất để thoát thiết bị này');
    const done = await sessions.revokeOne(req.session.uid, sid);
    if (done) await Mail.notify(req, req.session.uid, 'sessions_revoked', { scope: 'Một thiết bị vừa bị đăng xuất khỏi tài khoản' });
    if (done) await userLog(req, req.session.uid, 'u_revoke', 'một thiết bị');
    return { done };
  }),

  revokeOthers: route(['POST'], async req => {
    const r = await sessions.revokeAll(req.session.uid, req.session.sid);
    await Mail.notify(req, req.session.uid, 'sessions_revoked', { scope: 'Tất cả thiết bị khác vừa bị đăng xuất khỏi tài khoản' });
    await userLog(req, req.session.uid, 'u_revoke', 'các thiết bị khác');
    return r;
  }),

  revokeAll: route(['POST'], async (req, res) => {
    await sessions.revokeAll(req.session.uid);
    await Mail.notify(req, req.session.uid, 'sessions_revoked', { scope: 'Mọi thiết bị vừa bị đăng xuất khỏi tài khoản' });
    await session.end(req, res);
    await userLog(req, req.session.uid, 'u_revoke', 'mọi thiết bị');
    return true;
  })
};

module.exports = (req, res) => {
  const a = req.query && req.query.action;
  const h = Object.hasOwn(ACTIONS, a) ? ACTIONS[a] : null;
  if (!h) return res.status(404).json({ ok: false, code: 'NOT_FOUND', error: 'Không tìm thấy' });
  return h(req, res);
};