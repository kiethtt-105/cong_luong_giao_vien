const crypto = require('crypto');
const { HttpError, getEnv, cfg, db } = require('./_lib');
const { sbq } = db;

const TOTP_STEP = 30;
const TOTP_WINDOW = 1;
const ISSUER = 'BCC';
const TOKEN_MS = 2 * 60000;
const MAX_CREDS = 10;
const failWin = () => cfg.LOGIN_WINDOW_MIN * 60000;
const TRANSPORTS = ['usb', 'nfc', 'ble', 'internal', 'hybrid', 'smart-card'];

const q = encodeURIComponent;
const bad = m => new HttpError(400, 'BAD_REQUEST', m || 'Xác thực không hợp lệ');
const b64u = b => Buffer.from(b).toString('base64url');
const unb64u = s => Buffer.from(String(s || ''), 'base64url');
const sha256 = d => crypto.createHash('sha256').update(d).digest();
const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

const mac = body => crypto.createHmac('sha256', getEnv().SESSION_SECRET).update('mfa.' + body).digest('base64url');
function signToken(p, ms = TOKEN_MS) {
  const body = Buffer.from(JSON.stringify({ ...p, exp: Date.now() + ms })).toString('base64url');
  return body + '.' + mac(body);
}
function readToken(tok, type) {
  const expired = () => new HttpError(401, 'MFA_EXPIRED', 'Phiên xác thực đã hết hạn, vui lòng đăng nhập lại');
  const [body, sig] = String(tok || '').split('.');
  if (!body || !sig) throw expired();
  const a = Buffer.from(sig), b = Buffer.from(mac(body));
  if (!eq(a, b)) throw expired();
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { throw expired(); }
  if (!p || p.t !== type || !p.uid || !(p.exp > Date.now())) throw expired();
  return p;
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32(buf) {
  let bits = 0, val = 0, out = '';
  for (const x of buf) {
    val = (val << 8) | x;
    bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
    val &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}

function encKey() {
  const k = Buffer.from(String(process.env.TOTP_ENC_KEY || '').trim(), 'base64');
  if (k.length !== 32) throw new HttpError(500, 'MISSING_ENV', 'Thiếu hoặc sai TOTP_ENC_KEY (cần 32 byte, mã hóa base64)');
  return k;
}
function seal(buf, uid) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  c.setAAD(Buffer.from(uid));
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function open(s, uid) {
  const b = Buffer.from(String(s), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(), b.subarray(0, 12));
  d.setAAD(Buffer.from(uid));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

function hotp(secret, counter) {
  const m = Buffer.alloc(8);
  m.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secret).update(m).digest();
  const o = h[19] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
function totpMatch(secret, code, now = Date.now()) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return 0;
  const step = Math.floor(now / 1000 / TOTP_STEP);
  let hit = 0;
  for (let d = -TOTP_WINDOW; d <= TOTP_WINDOW; d++) {
    if (eq(Buffer.from(hotp(secret, step + d)), Buffer.from(c))) hit = step + d;
  }
  return hit;
}
const otpUri = (uid, secretB32) =>
  `otpauth://totp/${q(ISSUER)}:${q(uid)}?secret=${secretB32}&issuer=${q(ISSUER)}&algorithm=SHA1&digits=6&period=${TOTP_STEP}`;

const totpRow = async uid => (await sbq('GET', 'mfa_totp?select=*&user_id=eq.' + q(uid)))[0] || null;
const credList = uid => sbq('GET', 'mfa_credentials?select=credential_id,name,created_at,last_used_at,transports&user_id=eq.' + q(uid) + '&order=created_at');
const recoveryLeft = async uid => (await sbq('GET', 'mfa_recovery?select=code_hash&user_id=eq.' + q(uid) + '&used_at=is.null')).length;

async function status(uid) {
  const [t, c, n] = await Promise.all([totpRow(uid), credList(uid), recoveryLeft(uid)]);
  return {
    totp: !!(t && t.enabled),
    pending: !!(t && !t.enabled),
    passkeys: c.map(x => ({ id: x.credential_id, name: x.name, createdAt: x.created_at, lastUsedAt: x.last_used_at })),
    recovery: n
  };
}
async function methods(uid) {
  const s = await status(uid);
  const m = [];
  if (s.totp) m.push('totp');
  if (s.passkeys.length) m.push('passkey');
  if (m.length && s.recovery) m.push('recovery');
  return m;
}

async function failCheck(uid) {
  const r = (await sbq('GET', 'mfa_fail?select=n,first_at&user_id=eq.' + q(uid)))[0];
  if (r && r.n >= cfg.LOGIN_MAX_FAILS) {
    const left = failWin() - (Date.now() - Date.parse(r.first_at));
    if (left > 0) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', `Nhập sai quá nhiều lần, thử lại sau ${Math.ceil(left / 60000)} phút`);
  }
}
const failHit = uid => sbq('POST', 'rpc/mfa_fail_hit', { body: { p_uid: uid, p_win_sec: Math.round(failWin() / 1000) } });
async function attempt(uid) {
  await failCheck(uid);
  await failHit(uid);
  const r = (await sbq('GET', 'mfa_fail?select=n&user_id=eq.' + q(uid)))[0];
  if (r && r.n > cfg.LOGIN_MAX_FAILS) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', `Nhập sai quá nhiều lần, thử lại sau ${cfg.LOGIN_WINDOW_MIN} phút`);
}
const failClear = uid => sbq('DELETE', 'mfa_fail?user_id=eq.' + q(uid), { prefer: 'return=minimal' });

async function checkTotp(uid, code) {
  const row = await totpRow(uid);
  if (!row || !row.enabled) return false;
  const step = totpMatch(open(row.secret_enc, uid), code);
  if (!step) return false;
  const got = await sbq('PATCH', 'mfa_totp?user_id=eq.' + q(uid) + '&last_step=lt.' + step, { body: { last_step: step }, prefer: 'return=representation' });
  return got.length > 0;
}

async function beginTotp(uid) {
  const secret = crypto.randomBytes(20);
  await sbq('POST', 'mfa_totp?on_conflict=user_id', {
    body: { user_id: uid, secret_enc: seal(secret, uid), enabled: false, last_step: 0, created_at: new Date().toISOString(), confirmed_at: null },
    prefer: 'resolution=merge-duplicates,return=minimal'
  });
  const s = b32(secret);
  return { secret: s, uri: otpUri(uid, s) };
}

async function confirmTotp(uid, code) {
  const row = await totpRow(uid);
  if (!row || row.enabled) throw bad('Chưa bắt đầu cài TOTP');
  const step = totpMatch(open(row.secret_enc, uid), code);
  if (!step) return false;
  await sbq('PATCH', 'mfa_totp?user_id=eq.' + q(uid), { body: { enabled: true, last_step: step, confirmed_at: new Date().toISOString() }, prefer: 'return=minimal' });
  return true;
}

const normRec = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const recHash = (uid, c) => crypto.createHmac('sha256', getEnv().PASSWORD_PEPPER).update('rec.' + uid + '.' + normRec(c)).digest('base64url');
function newRecoveryCodes() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 8 }, () => {
    let s = '';
    for (const x of crypto.randomBytes(10)) s += A[x % A.length];
    return s.slice(0, 5) + '-' + s.slice(5);
  });
}
async function makeRecovery(uid) {
  const codes = newRecoveryCodes();
  await sbq('DELETE', 'mfa_recovery?user_id=eq.' + q(uid), { prefer: 'return=minimal' });
  const rows = codes.map(c => {
    let enc = null;
    try { enc = seal(Buffer.from(c), uid); } catch {}
    return { user_id: uid, code_hash: recHash(uid, c), code_enc: enc };
  });
  await sbq('POST', 'mfa_recovery', { body: rows, prefer: 'return=minimal' });
  return codes;
}
async function useRecovery(uid, code) {
  if (normRec(code).length !== 10) return false;
  const got = await sbq('PATCH', 'mfa_recovery?user_id=eq.' + q(uid) + '&code_hash=eq.' + q(recHash(uid, code)) + '&used_at=is.null',
    { body: { used_at: new Date().toISOString() }, prefer: 'return=representation' });
  return got.length > 0;
}
async function cleanup(uid) {
  const s = await status(uid);
  if (!s.totp && !s.passkeys.length) await sbq('DELETE', 'mfa_recovery?user_id=eq.' + q(uid), { prefer: 'return=minimal' });
}

function rp(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (!/^[a-z0-9.-]+(:\d+)?$/.test(host)) throw bad('Tên miền không hợp lệ');
  const id = host.replace(/:\d+$/, '');
  return { id, origin: (id === 'localhost' ? 'http://' : 'https://') + host };
}

function cbor(buf, off = 0, depth = 0) {
  if (depth > 8 || off >= buf.length) throw bad();
  const b = buf[off], mt = b >> 5, ai = b & 31;
  let i = off + 1, len;
  if (ai < 24) len = ai;
  else if (ai === 24) { len = buf[i]; i += 1; }
  else if (ai === 25) { len = buf.readUInt16BE(i); i += 2; }
  else if (ai === 26) { len = buf.readUInt32BE(i); i += 4; }
  else if (ai === 27) { len = Number(buf.readBigUInt64BE(i)); i += 8; }
  else throw bad();
  switch (mt) {
    case 0: return [len, i];
    case 1: return [-1 - len, i];
    case 2: if (i + len > buf.length) throw bad(); return [buf.subarray(i, i + len), i + len];
    case 3: if (i + len > buf.length) throw bad(); return [buf.toString('utf8', i, i + len), i + len];
    case 4: {
      if (len > 64) throw bad();
      const a = [];
      for (let k = 0; k < len; k++) { const [v, n] = cbor(buf, i, depth + 1); a.push(v); i = n; }
      return [a, i];
    }
    case 5: {
      if (len > 64) throw bad();
      const m = new Map();
      for (let k = 0; k < len; k++) {
        const [kk, n1] = cbor(buf, i, depth + 1);
        const [v, n2] = cbor(buf, n1, depth + 1);
        m.set(kk, v);
        i = n2;
      }
      return [m, i];
    }
    case 6: return cbor(buf, i, depth + 1);
    default: return [ai === 20 ? false : ai === 21 ? true : null, i];
  }
}

function coseToKey(m) {
  const kty = m.get(1), alg = m.get(3);
  if (kty === 2 && alg === -7 && m.get(-1) === 1) {
    const x = m.get(-2), y = m.get(-3);
    if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) throw bad();
    return { alg: -7, jwk: { kty: 'EC', crv: 'P-256', x: b64u(x), y: b64u(y) } };
  }
  if (kty === 3 && alg === -257 && Buffer.isBuffer(m.get(-1)) && Buffer.isBuffer(m.get(-2))) {
    return { alg: -257, jwk: { kty: 'RSA', n: b64u(m.get(-1)), e: b64u(m.get(-2)) } };
  }
  throw bad('Khóa này dùng thuật toán chưa được hỗ trợ (cần ES256 hoặc RS256)');
}

function checkClient(raw, type, challenge, origin) {
  let c;
  try { c = JSON.parse(unb64u(raw).toString('utf8')); } catch { throw bad(); }
  if (!c || c.type !== type || c.origin !== origin || c.challenge !== challenge || c.crossOrigin === true) throw bad();
}
function parseAuth(ad, rpId) {
  if (!Buffer.isBuffer(ad) || ad.length < 37) throw bad();
  if (!eq(ad.subarray(0, 32), sha256(rpId))) throw bad();
  const flags = ad[32];
  if (!(flags & 1)) throw bad('Cần xác nhận có người dùng (chạm vào khóa)');
  return { flags, counter: ad.readUInt32BE(33) };
}

async function regOptions(req, uid) {
  const { id } = rp(req);
  const have = await credList(uid);
  if (have.length >= MAX_CREDS) throw bad('Tối đa ' + MAX_CREDS + ' khóa mỗi tài khoản');
  const ch = b64u(crypto.randomBytes(32));
  return {
    token: signToken({ t: 'reg', uid, ch }),
    options: {
      challenge: ch,
      rp: { id, name: ISSUER },
      user: { id: b64u(sha256('uid:' + uid)), name: uid, displayName: uid },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      timeout: 60000,
      attestation: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      excludeCredentials: have.map(c => ({ type: 'public-key', id: c.credential_id, transports: c.transports && c.transports.length ? c.transports : undefined }))
    }
  };
}

async function regVerify(req, uid, { token, credential, name }) {
  const t = readToken(token, 'reg');
  if (t.uid !== uid) throw bad();
  const r = credential && credential.response;
  if (!r) throw bad();
  const { id: rpId, origin } = rp(req);
  checkClient(r.clientDataJSON, 'webauthn.create', t.ch, origin);
  let ad;
  try { ad = cbor(unb64u(r.attestationObject))[0].get('authData'); } catch { throw bad(); }
  const info = parseAuth(ad, rpId);
  if (!(info.flags & 0x40) || ad.length < 55) throw bad();
  const idLen = ad.readUInt16BE(53);
  if (idLen < 1 || idLen > 1023 || ad.length < 55 + idLen) throw bad();
  const credId = b64u(ad.subarray(55, 55 + idLen));
  if (credential.id !== credId) throw bad();
  let key;
  try { key = coseToKey(cbor(ad, 55 + idLen)[0]); } catch (e) { throw e instanceof HttpError ? e : bad(); }
  const transports = Array.isArray(credential.transports) ? credential.transports.filter(x => TRANSPORTS.includes(x)) : [];
  try {
    await sbq('POST', 'mfa_credentials', {
      body: { credential_id: credId, user_id: uid, public_key: key.jwk, alg: key.alg, counter: info.counter, transports, name: String(name || '').trim().slice(0, 60) || 'Khóa bảo mật' },
      prefer: 'return=minimal'
    });
  } catch (e) {
    if (e.pg === '23505') throw new HttpError(409, 'EXISTS', 'Khóa này đã được đăng ký');
    throw e;
  }
  return { id: credId };
}

async function authOptions(req, uid) {
  const { id } = rp(req);
  const list = await credList(uid);
  if (!list.length) throw bad('Chưa đăng ký passkey');
  const ch = b64u(crypto.randomBytes(32));
  return {
    token: signToken({ t: 'auth', uid, ch }),
    options: {
      challenge: ch,
      rpId: id,
      timeout: 60000,
      userVerification: 'preferred',
      allowCredentials: list.map(c => ({ type: 'public-key', id: c.credential_id, transports: c.transports && c.transports.length ? c.transports : undefined }))
    }
  };
}

async function assertion(req, row, token, credential, needUv) {
  const r = credential && credential.response;
  if (!r || !row) return false;
  const { id: rpId, origin } = rp(req);
  checkClient(r.clientDataJSON, 'webauthn.get', token.ch, origin);
  const ad = unb64u(r.authenticatorData);
  const info = parseAuth(ad, rpId);
  if (needUv && !(info.flags & 4)) return false;
  const data = Buffer.concat([ad, sha256(unb64u(r.clientDataJSON))]);
  const key = crypto.createPublicKey({ key: row.public_key, format: 'jwk' });
  if (!crypto.verify('sha256', data, key, unb64u(r.signature))) return false;
  if ((info.counter > 0 || Number(row.counter) > 0) && info.counter <= Number(row.counter)) return false;
  await sbq('PATCH', 'mfa_credentials?credential_id=eq.' + q(row.credential_id) + '&user_id=eq.' + q(row.user_id),
    { body: { counter: info.counter, last_used_at: new Date().toISOString() }, prefer: 'return=minimal' });
  return true;
}

async function authVerify(req, uid, { ctoken, credential }) {
  try {
    const t = readToken(ctoken, 'auth');
    if (t.uid !== uid) return false;
    const row = (await sbq('GET', 'mfa_credentials?select=*&user_id=eq.' + q(uid) + '&credential_id=eq.' + q(String((credential && credential.id) || ''))))[0];
    return await assertion(req, row, t, credential, false);
  } catch (e) {
    if (e instanceof HttpError && e.status >= 500) throw e;
    return false;
  }
}

function loginOptions(req) {
  const { id } = rp(req);
  const ch = b64u(crypto.randomBytes(32));
  return {
    token: signToken({ t: 'plogin', uid: '*', ch }),
    options: { challenge: ch, rpId: id, timeout: 60000, userVerification: 'required' }
  };
}

async function loginVerify(req, { ctoken, credential }) {
  try {
    const t = readToken(ctoken, 'plogin');
    const cid = String((credential && credential.id) || '');
    if (!cid) return '';
    const row = (await sbq('GET', 'mfa_credentials?select=*&credential_id=eq.' + q(cid)))[0];
    if (!row) return '';
    return (await assertion(req, row, t, credential, true)) ? row.user_id : '';
  } catch (e) {
    if (e instanceof HttpError && e.status >= 500) throw e;
    return '';
  }
}

async function rekey(oldId, newId) {
  const t = await totpRow(oldId);
  const rec = await sbq('GET', 'mfa_recovery?select=code_hash,code_enc,used_at&user_id=eq.' + q(oldId));
  const out = { totp: t ? seal(open(t.secret_enc, oldId), newId) : null, rec: [], lost: 0 };
  rec.forEach(r => {
    let code = null;
    try { code = r.code_enc ? open(r.code_enc, oldId).toString() : null; } catch {}
    if (code) out.rec.push({ old_hash: r.code_hash, new_hash: recHash(newId, code), new_enc: seal(Buffer.from(code), newId) });
    else if (!r.used_at) out.lost++;
  });
  return out;
}

module.exports = {
  rekey, signToken, readToken, status, methods, failCheck, failHit, failClear, attempt,
  checkTotp, beginTotp, confirmTotp, makeRecovery, useRecovery, cleanup,
  regOptions, regVerify, authOptions, authVerify, loginOptions, loginVerify,
  totpRow, credList, recoveryLeft,
  _t: { b32, hotp, totpMatch, cbor, coseToKey, seal, open, otpUri, b64u }
};
