const { str, HttpError, session, sessions, limiter, regLimiter, route, readBody, cfg, settingsReady, hashPassword, logVisit, db } = require('./_lib');
const M = require('./_mfa');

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
    const s = await session.start(req, res, uid);
    await logVisit(req, uid, 'login');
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
    const hash = await hashPassword(pin);
    await db.accCreate(code, hash);
    const s = await session.start(req, res, code);
    await logVisit(req, code, 'register');
    return { code, role: 'user', expiresAt: s.exp };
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
    return { code, role: roleOf(await db.accInfo(code)), expiresAt: s.exp, recoveryLost: mfa.lost };
  }),

  logout: route(['POST'], async (req, res) => {
    await session.end(req, res);
    return true;
  }, { auth: false }),

  session: route(['GET'], async req => ({ expiresAt: req.session.exp, code: req.session.uid, role: roleOf(await db.accInfo(req.session.uid)) })),

  sessions: route(['GET'], async req => sessions.list(req.session.uid, req.session.sid)),

  revokeSession: route(['POST'], async req => {
    const sid = str(readBody(req).id, 64);
    if (!/^[a-f0-9]{32}$/.test(sid)) throw new HttpError(400, 'BAD_REQUEST', 'Phiên không hợp lệ');
    if (sid === req.session.sid) throw new HttpError(400, 'BAD_REQUEST', 'Dùng nút Đăng xuất để thoát thiết bị này');
    return { done: await sessions.revokeOne(req.session.uid, sid) };
  }),

  revokeOthers: route(['POST'], async req => sessions.revokeAll(req.session.uid, req.session.sid)),

  revokeAll: route(['POST'], async (req, res) => {
    await sessions.revokeAll(req.session.uid);
    await session.end(req, res);
    return true;
  })
};

module.exports = (req, res) => {
  const a = req.query && req.query.action;
  const h = Object.hasOwn(ACTIONS, a) ? ACTIONS[a] : null;
  if (!h) return res.status(404).json({ ok: false, code: 'NOT_FOUND', error: 'Không tìm thấy' });
  return h(req, res);
};