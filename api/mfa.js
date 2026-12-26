const { route, readBody, HttpError, str, db } = require('./_lib');
const { userLog } = require('./_lib');
const M = require('./_mfa');
const Mail = require('./_mail');
const q = encodeURIComponent;

async function needPassword(uid, pw) {
  if (!(await db.tryPassword(uid, pw)).ok) throw new HttpError(401, 'BAD_LOGIN', 'Sai mật khẩu hiện tại');
}

async function firstRecovery(uid) {
  return (await M.recoveryLeft(uid)) ? null : M.makeRecovery(uid);
}

const ACTIONS = {
  status: (b, uid) => M.status(uid),

  totpBegin: async (b, uid) => {
    await needPassword(uid, b.pw);
    const s = await M.status(uid);
    if (s.totp) throw new HttpError(409, 'EXISTS', 'TOTP đã được bật');
    return M.beginTotp(uid);
  },

  totpConfirm: async (b, uid, req) => {
    await M.attempt(uid);
    if (!(await M.confirmTotp(uid, b.code))) {
      throw new HttpError(400, 'BAD_MFA', 'Mã không đúng, kiểm tra lại giờ trên điện thoại');
    }
    await M.failClear(uid);
    const recovery = await firstRecovery(uid);
    await Mail.notify(req, uid, 'mfa_enabled', { method: 'Ứng dụng xác thực (TOTP)' });
    return { recovery };
  },

  totpOff: async (b, uid, req) => {
    await needPassword(uid, b.pw);
    await db.sbq('DELETE', 'mfa_totp?user_id=eq.' + q(uid), { prefer: 'return=minimal' });
    await M.cleanup(uid);
    await Mail.notify(req, uid, 'mfa_disabled', { method: 'Ứng dụng xác thực (TOTP)' });
    return true;
  },

  passkeyOptions: async (b, uid, req) => {
    await needPassword(uid, b.pw);
    return M.regOptions(req, uid);
  },

  passkeyAdd: async (b, uid, req) => {
    await M.regVerify(req, uid, { token: b.token, credential: b.credential, name: str(b.name, 60) });
    const recovery = await firstRecovery(uid);
    await Mail.notify(req, uid, 'mfa_enabled', { method: 'Passkey' });
    return { recovery };
  },

  passkeyRemove: async (b, uid, req) => {
    await needPassword(uid, b.pw);
    await db.sbq('DELETE', 'mfa_credentials?user_id=eq.' + q(uid) + '&credential_id=eq.' + q(str(b.id, 1024)), { prefer: 'return=minimal' });
    await M.cleanup(uid);
    await Mail.notify(req, uid, 'mfa_disabled', { method: 'Passkey' });
    return true;
  },

  recoveryNew: async (b, uid, req) => {
    await needPassword(uid, b.pw);
    const s = await M.status(uid);
    if (!s.totp && !s.passkeys.length) throw new HttpError(400, 'BAD_REQUEST', 'Hãy bật TOTP hoặc thêm passkey trước');
    const recovery = await M.makeRecovery(uid);
    await Mail.notify(req, uid, 'recovery_regen');
    return { recovery };
  }
};
module.exports = route(['POST'], async req => {
  const b = readBody(req);
  const fn = Object.hasOwn(ACTIONS, b.action) ? ACTIONS[b.action] : null;
  if (!fn) throw new HttpError(400, 'UNKNOWN_ACTION', 'Hành động không hợp lệ');
  const out = await fn(b, req.session.uid, req);
  if (['totpConfirm', 'totpOff', 'passkeyAdd', 'passkeyRemove', 'recoveryNew'].includes(b.action)) await userLog(req, req.session.uid, 'u_mfa', b.action);
  return out;
});