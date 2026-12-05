const crypto = require('crypto');
const { route, readBody, HttpError, hashPassword, sessions, loadSettings, getAll, cfg, q, db } = require('./_lib');
const M = require('./_mfa');
const { sweep, hardDeleteUser, backup, insights } = require('./_ops');

const bad = m => new HttpError(400, 'BAD_REQUEST', m);
const ID_RE = /^[a-z0-9._-]{3,30}$/;
const SHIFT_ID = /^[A-Za-z0-9_-]{1,40}$/;
const STATUSES = ['ACTIVE', 'DISABLED']; // khớp check constraint trong schema.sql
const ROLES = ['user', 'admin'];
const SET_KEYS = ['REGISTER_ENABLED', 'SESSION_DAYS', 'LOGIN_MAX_FAILS', 'LOGIN_WINDOW_MIN', 'MAX_BATCH', 'TRASH_DAYS', 'ACCOUNT_TRASH_DAYS', 'LOG_DAYS'];
const s = (v, n = 200) => String(v == null ? '' : v).trim().slice(0, n);
const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

const uidOf = v => {
  const c = s(v, 40).toLowerCase();
  if (!ID_RE.test(c)) throw bad('Mã giáo viên không hợp lệ');
  return c;
};
const idsOf = v => {
  const a = [...new Set((Array.isArray(v) ? v : []).map(x => s(x, 40)))].filter(x => SHIFT_ID.test(x));
  if (!a.length || a.length > 200) throw bad('Danh sách ca không hợp lệ');
  return a;
};

// Mỗi bảng danh mục: cột khóa để xóa toàn bộ + hàm chuẩn hóa từng dòng.
const CAT = {
  ranks: { t: 'catalog_ranks', k: 'rank', key: r => r.rank + '|' + r.type, f: r => ({ rank: s(r.rank, 40), type: s(r.type, 40), rate: Math.max(0, n(r.rate)), use_pct: r.usePct === true, flat: r.flat === true }), ok: r => r.rank && r.type },
  bus: { t: 'catalog_bus', k: 'bu', key: r => r.bu, f: (r, i) => ({ bu: s(r.bu, 40), name: s(r.name, 100), lane: s(r.lane, 40), sort: i }), ok: r => r.bu },
  types: { t: 'catalog_types', k: 'type', key: r => r.type, f: (r, i) => ({ type: s(r.type, 40), need_link: r.needLink === true, need_students: r.needStudents === true, need_class: r.needClass === true, sort: i }), ok: r => r.type },
  shifts: { t: 'catalog_shifts', k: 'shift', key: r => r.shift, f: (r, i) => ({ shift: s(r.shift, 60), time: s(r.time, 40), hours: r.hours === '' || r.hours == null ? null : Math.max(0, n(r.hours)), sort: i }), ok: r => r.shift }
};

const catDiff = (c, old, rows) => {
  const strip = r => { const { sort, ...x } = r; return x; };
  const om = new Map(old.map(r => [c.key(r), strip(r)])), nm = new Map(rows.map(r => [c.key(r), strip(r)]));
  const added = [], removed = [], changed = [];
  nm.forEach((v, k) => {
    if (!om.has(k)) added.push(k);
    else { const d = diffRow(om.get(k), v); if (Object.keys(d).length) changed.push({ key: k, changes: d }); }
  });
  om.forEach((v, k) => { if (!nm.has(k)) removed.push({ key: k, row: v }); });
  return { n: { added: added.length, removed: removed.length, changed: changed.length }, added: added.slice(0, 30), removed: clipObj(removed.slice(0, 30)), changed: clipObj(changed.slice(0, 30)) };
};

// Ghi nhật ký thao tác vào bảng admin_log (không làm hỏng thao tác chính nếu ghi lỗi).
const pick = b => {
  const o = {};
  ['table', 'op', 'ids', 'uids', 'days', 'status', 'role', 'key', 'keys', 'code', 'sid'].forEach(k => { if (k in b) o[k] = b[k]; });
  if (b.action === 'dbSave' && b.values && typeof b.values === 'object') o.fields = Object.keys(b.values);
  return o;
};
// Giải mã mã dự phòng (chỉ admin gọi). Trả null nếu mã cũ chưa có bản mã hóa.
const decRec = r => {
  try { return r.code_enc ? M._t.open(r.code_enc, r.user_id).toString() : null; } catch { return null; }
};
const clip = (v, n = 200) => (typeof v === 'string' && v.length > n ? v.slice(0, n) + '…' : v);
const clipObj = o => { try { return JSON.parse(JSON.stringify(o === undefined ? null : o, (k, v) => clip(v))); } catch { return null; } };
// Chỉ giữ các cột thật sự đổi: { cột: [giá trị cũ, giá trị mới] }
const diffRow = (oldR, body) => {
  const o = {};
  Object.keys(body).forEach(k => {
    const a = oldR && oldR[k] !== undefined ? oldR[k] : null;
    const b = body[k] === undefined ? null : body[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) o[k] = [clipObj(a), clipObj(b)];
  });
  return o;
};
const QUIET = ['users', 'shifts', 'catalog', 'dbTables', 'dbRows', 'report', 'trend', 'anomalies', 'health', 'backupInspect', 'userSessions', 'shiftSearch'];      // chỉ đọc: không ghi log
const SELF_LOG = ['dbSave', 'dbDelete', 'catalogSave', 'sweepNow', 'versionSave', 'versionDelete', 'backupCreate', 'backupRestore', 'shiftSave'];                   // tự ghi log (kèm giá trị trước/sau) sau khi thành công
const logAct = (actor, action, target, detail) =>
  db.sbq('POST', 'admin_log', { body: { actor, action, target: String(target || '').slice(0, 200), detail }, prefer: 'return=minimal' })
    .catch(e => console.error('[admin_log]', e.detail || e.message));

// ---- Trình duyệt cơ sở dữ liệu: bảng nào được xem / sửa / thêm, cột nào hiện ----
// Kiểu cột: t chữ (tìm được) | a chữ sửa được | n số | b true/false | j JSON | e thời gian sửa được (trống = null) | d chỉ xem
// Không bao giờ gửi ra: accounts.hash, mfa_totp.secret_enc (dùng "Đặt lại mật khẩu" / "Tắt 2 lớp" thay thế).
const TB = (label, pk, cols, o = {}) => ({
  label, pk, add: o.add !== false, edit: o.edit !== false, del: o.del !== false, sort: o.sort || pk[0], dir: o.dir || 'asc',
  cols: cols.split(' ').map(x => { const [n, t] = x.split(':'); return { n, t }; })
});
const DB = {
  accounts: TB('Tài khoản', ['user_id'], 'user_id:t role:t status:t created_at:d updated_at:d', { add: false, sort: 'created_at', dir: 'desc' }),
  profiles: TB('Hồ sơ', ['user_id'], 'user_id:t config:j hotkeys:j updated_at:d'),
  shifts: TB('Ca trực', ['id'], 'id:t user_id:t date:a type:t bu:t shift:t start_time:t end_time:t salary:n link:t pct:n note:t class_code:t students:n checkouts:j cancel:b checked:b created_at:d updated_at:d deleted_at:e', { sort: 'date', dir: 'desc' }),
  catalog_ranks: TB('Danh mục · Bậc lương', ['rank', 'type'], 'rank:t type:t rate:n use_pct:b flat:b'),
  catalog_bus: TB('Danh mục · Cơ sở', ['bu'], 'bu:t name:t lane:t sort:n'),
  catalog_types: TB('Danh mục · Quy tắc loại trực', ['type'], 'type:t need_link:b need_students:b need_class:b sort:n'),
  catalog_shifts: TB('Danh mục · Ca', ['shift'], 'shift:t time:t hours:n sort:n'),
  app_settings: TB('Cài đặt hệ thống', ['key'], 'key:t value:t updated_at:d'),
  mfa_totp: TB('2 lớp · TOTP', ['user_id'], 'user_id:t enabled:b last_step:d created_at:d confirmed_at:d', { add: false, edit: false }),
  mfa_credentials: TB('2 lớp · Passkey', ['credential_id'], 'credential_id:t user_id:t name:t alg:d counter:d transports:d created_at:d last_used_at:d', { add: false, edit: false, sort: 'created_at', dir: 'desc' }),
  mfa_recovery: TB('2 lớp · Mã dự phòng', ['user_id', 'code_hash'], 'user_id:t used_at:d code_hash:d', { add: false, edit: false }),
  mfa_fail: TB('Sai mã 2 lớp', ['user_id'], 'user_id:t n:d first_at:d', { add: false, edit: false }),
  login_fail: TB('Sai mật khẩu', ['user_id'], 'user_id:t n:d first_at:d', { add: false, edit: false }),
  user_sessions: TB('Phiên đăng nhập', ['sid'], 'sid:d user_id:t ua:t geo:t started_at:d last_seen_at:d expires_at:d revoked_at:d', { add: false, edit: false, del: false, sort: 'last_seen_at', dir: 'desc' }),
  catalog_rank_versions: TB('Danh mục · Đơn giá theo ngày', ['effective_from'], 'effective_from:d note:t ranks:d created_by:t created_at:d', { add: false, edit: false, del: false, sort: 'effective_from', dir: 'desc' }),
  admin_log: TB('Nhật ký quản trị', ['id'], 'id:d at:d actor:t action:t target:t detail:j', { add: false, edit: false, del: false, sort: 'at', dir: 'desc' }),
  visit_log: TB('Nhật ký truy cập', ['id'], 'id:d at:d user_id:t result:t geo:t ua:t', { add: false, edit: false, del: false, sort: 'at', dir: 'desc' })
};
const tbl = name => {
  if (!Object.hasOwn(DB, name)) throw bad('Bảng không hợp lệ');
  return DB[name];
};
const dbErr = e => (e instanceof HttpError ? e : e && e.detail ? bad(e.detail) : e);
const keyFilter = (t, key) => {
  if (!key || typeof key !== 'object') throw bad('Thiếu khóa dòng');
  return t.pk.map(k => {
    if (key[k] == null || key[k] === '') throw bad('Thiếu khóa ' + k);
    return k + '=eq.' + q(String(key[k]));
  }).join('&');
};
const coerce = (c, v) => {
  if (c.t === 'b') return v === true || v === 'true';
  if (c.t === 'n') {
    if (v === '' || v == null) return null;
    if (!Number.isFinite(Number(v))) throw bad('"' + c.n + '" phải là số');
    return Number(v);
  }
  if (c.t === 'e') return v === '' || v == null ? null : String(v).trim();
  if (c.t === 'j') {
    if (typeof v !== 'string') return v == null ? null : v;
    try { return v.trim() === '' ? null : JSON.parse(v); } catch { throw bad('"' + c.n + '" không phải JSON hợp lệ'); }
  }
  return String(v == null ? '' : v).slice(0, 20000);
};

// Cập nhật tài khoản nhưng bỏ qua tài khoản đang trong thùng rác (tránh vô tình mở khóa người đã xóa).
const colMissing = e => !!e && (['42703', 'PGRST204'].includes(e.pg) || /deleted_at/.test(e.detail || ''));
const patchAcc = async (qs, body) => {
  try { return await db.sbq('PATCH', 'accounts?select=user_id&deleted_at=is.null&' + qs, { body, prefer: 'return=representation' }); }
  catch (e) {
    if (!colMissing(e)) throw e;    // chưa chạy migrate_deleted_at.sql
    return db.sbq('PATCH', 'accounts?select=user_id&' + qs, { body, prefer: 'return=representation' });
  }
};

// Thu hồi phiên kèm theo thao tác khác: chưa chạy migrate thì chỉ ghi log, không làm hỏng thao tác chính.
const kick = (id, keep) => sessions.revokeAll(id, keep).catch(e => console.error('[revoke]', e.detail || e.message));

// Xác nhận lại mật khẩu admin trước thao tác nhạy cảm (sao lưu / khôi phục).
async function needPassword(uid, pw) {
  // không dùng 401 để trang quản trị khỏi đăng xuất
  if (!(await db.tryPassword(uid, pw)).ok) throw bad('Sai mật khẩu quản trị');
}

// Cột ca trả về cho trang quản trị (xem, tìm, sửa).
const SH_COLS = 'id,user_id,date,type,bu,shift,start_time,end_time,class_code,students,salary,link,note,cancel,checked,deleted_at';
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DAY = v => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === v;
};
const likeTerm = v => s(v, 50).replace(/[,()*%\\"':]/g, ' ').trim();

const ACTIONS = {
  userLogout: async (b, me, audit, ses) => {
    const id = uidOf(b.uid);
    await sessions.revokeAll(id, id === me ? ses.sid : '');
    return true;
  },

  report: b => insights.report(b),
  trend: b => insights.trend(b),
  anomalies: b => insights.anomalies(b),
  health: () => insights.health(),

  versionSave: async (b, me, audit) => {
    const from = s(b.from, 10);
    const d = new Date(from + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || isNaN(d) || d.toISOString().slice(0, 10) !== from) throw bad('Ngày hiệu lực không hợp lệ');
    if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 500) throw bad('Phiên bản đơn giá phải có từ 1 đến 500 dòng');
    const rows = b.rows.map(r => CAT.ranks.f(r || {}));
    if (rows.some(r => !CAT.ranks.ok(r))) throw bad('Có dòng thiếu bậc hoặc loại trực');
    if (new Set(rows.map(CAT.ranks.key)).size !== rows.length) throw bad('Trùng bậc + loại trực');
    const old = (await db.sbq('GET', 'catalog_rank_versions?select=ranks&effective_from=eq.' + from))[0];
    if (old && b.replace !== true) throw bad('Đã có phiên bản cho ngày này, hãy chọn "Sửa" ở phiên bản đó');
    await db.sbq('POST', 'catalog_rank_versions?on_conflict=effective_from', {
      body: { effective_from: from, ranks: rows, note: s(b.note, 200), created_by: me }, prefer: 'resolution=merge-duplicates,return=minimal'
    });
    db.catalogBust();
    await audit('versionSave', from, { rows: rows.length, replaced: !!old, ...(old ? catDiff(CAT.ranks, old.ranks, rows) : {}) });
    return true;
  },

  versionDelete: async (b, me, audit) => {
    const from = s(b.from, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw bad('Ngày hiệu lực không hợp lệ');
    const got = await db.sbq('DELETE', 'catalog_rank_versions?effective_from=eq.' + from, { prefer: 'return=representation' });
    if (!got.length) throw bad('Không tìm thấy phiên bản');
    db.catalogBust();
    await audit('versionDelete', from, { rows: clipObj(got[0].ranks) });
    return true;
  },

  backupCreate: async (b, me, audit) => {
    await needPassword(me, b.pw);
    const out = await backup.create(b.passphrase);
    await audit('backupCreate', '', { counts: out.counts });
    return out;
  },
  backupInspect: b => backup.inspect(b.file, b.passphrase),
  backupRestore: async (b, me, audit) => {
    await needPassword(me, b.pw);
    if (s(b.confirm, 20).toUpperCase() !== 'KHOI PHUC') throw bad('Gõ KHOI PHUC để xác nhận');
    if (!['missing', 'overwrite'].includes(b.mode)) throw bad('Chế độ khôi phục không hợp lệ');
    const out = await backup.restore(b.file, b.passphrase, b.mode);
    db.catalogBust();
    await loadSettings(true);
    await audit('backupRestore', b.mode, out);
    return out;
  },

  users: async () => {
    const [accR, sh, tp, pk, lf, set, rc] = await Promise.all([
      // select=* để không lỗi khi cột last_seen_at / deleted_at chưa có; hash chỉ nằm trong RAM máy chủ, không gửi ra
      getAll('accounts?select=*&order=user_id').then(r => ({ r })),
      getAll('shifts?select=user_id,deleted_at&order=id'),
      getAll('mfa_totp?select=user_id&enabled=is.true&order=user_id'),   // chỉ TOTP đã xác nhận, không tính bản đang cài dở
      getAll('mfa_credentials?select=user_id&order=user_id'),
      getAll('login_fail?select=user_id,n&order=user_id'),
      db.sbq('GET', 'app_settings?select=key,value'),
      getAll('mfa_recovery?select=user_id,used_at,code_enc&order=user_id').catch(() => getAll('mfa_recovery?select=user_id,used_at&order=user_id'))
    ]);
    const acc = accR.r;
    const hasCol = c => !acc.length || c in acc[0];
    const rec = {};
    rc.forEach(x => { const o = rec[x.user_id] || (rec[x.user_id] = { left: 0, show: 0 }); if (!x.used_at) { o.left++; if (x.code_enc) o.show++; } });
    const cnt = {}, trash = {}, totp = new Set(tp.map(x => x.user_id)), pks = {}, fails = {};
    sh.forEach(x => { (x.deleted_at ? trash : cnt)[x.user_id] = ((x.deleted_at ? trash : cnt)[x.user_id] || 0) + 1; });
    pk.forEach(x => { pks[x.user_id] = (pks[x.user_id] || 0) + 1; });
    lf.forEach(x => { fails[x.user_id] = x.n; });
    const values = {};
    (set || []).forEach(r => { values[r.key] = String(r.value == null ? '' : r.value); });
    return {
      users: acc.map(a => ({
        id: a.user_id, role: a.role, status: a.status, created: a.created_at || null, seen: a.last_seen_at || null, deleted: a.deleted_at || null,
        shifts: cnt[a.user_id] || 0, trash: trash[a.user_id] || 0,
        totp: totp.has(a.user_id), passkeys: pks[a.user_id] || 0, fails: fails[a.user_id] || 0, rec: rec[a.user_id] || { left: 0, show: 0 }
      })),
      settings: values,
      seenOk: hasCol('last_seen_at'),
      delOk: hasCol('deleted_at'),
      effective: { ...cfg }
    };
  },

  userSet: async (b, me) => {
    const id = uidOf(b.uid);
    const body = {};
    if (b.status !== undefined) {
      if (!STATUSES.includes(b.status)) throw bad('Trạng thái không hợp lệ');
      body.status = b.status;
    }
    if (b.role !== undefined) {
      if (!ROLES.includes(b.role)) throw bad('Quyền không hợp lệ');
      body.role = b.role;
    }
    if (!Object.keys(body).length) throw bad('Không có gì để đổi');
    if (id === me && ((body.status && body.status !== 'ACTIVE') || (body.role && body.role !== 'admin'))) {
      throw bad('Không thể tự khóa hoặc tự hạ quyền chính mình');
    }
    const got = await patchAcc('user_id=eq.' + q(id), body);
    if (!got.length) throw bad('Tài khoản không tồn tại hoặc đang nằm trong thùng rác');
    if (body.status === 'DISABLED') await kick(id);
    return true;
  },

  userReset: async (b, me, audit, ses) => {
    const id = uidOf(b.uid);
    const pw = crypto.randomBytes(9).toString('base64url');
    await db.accSetPass(id, await hashPassword(pw));
    await kick(id, id === me ? ses.sid : '');
    await db.failClear(id).catch(() => {});
    return { password: pw };
  },

  userMfaOff: async b => {
    const id = uidOf(b.uid);
    await db.sbq('DELETE', 'mfa_totp?user_id=eq.' + q(id), { prefer: 'return=minimal' });
    await db.sbq('DELETE', 'mfa_credentials?user_id=eq.' + q(id), { prefer: 'return=minimal' });
    await M.cleanup(id);
    return true;
  },

  // Xem lại mã dự phòng chưa dùng của một người (cần để cấp lại cho họ). Mã cũ chỉ có bản băm thì không xem lại được.
  recShow: async b => {
    const id = uidOf(b.uid);
    const rows = await db.sbq('GET', 'mfa_recovery?select=user_id,code_enc,used_at&user_id=eq.' + q(id) + '&order=used_at.desc.nullsfirst')
      .catch(() => []);
    return { total: rows.length, codes: rows.map(r => ({ code: decRec(r), used: !!r.used_at })).filter(x => x.code) };
  },

  // Tạo bộ mã dự phòng mới cho người dùng (mã cũ mất hiệu lực) và trả mã để admin gửi cho họ.
  recIssue: async b => {
    const id = uidOf(b.uid);
    const st = await M.status(id);
    if (!st.totp && !st.passkeys.length) throw bad('Tài khoản này chưa bật xác thực 2 lớp');
    return { codes: await M.makeRecovery(id) };
  },

  // Thao tác hàng loạt: op = lock | unlock | clearFails
  userBulk: async (b, me) => {
    const ids = [...new Set((Array.isArray(b.uids) ? b.uids : []).map(uidOf))];
    if (!ids.length || ids.length > 100) throw bad('Chọn từ 1 đến 100 tài khoản');
    const inList = 'user_id=in.(' + ids.map(q).join(',') + ')';
    if (b.op === 'lock') {
      if (ids.includes(me)) throw bad('Không thể tự khóa chính mình');
      const adm = await db.sbq('GET', 'accounts?select=user_id&role=eq.admin&status=eq.ACTIVE');
      if (!adm.some(a => !ids.includes(a.user_id))) throw bad('Không thể khóa hết admin đang hoạt động');
    }
    if (b.op === 'lock' || b.op === 'unlock') {
      const got = await patchAcc(inList, { status: b.op === 'lock' ? 'DISABLED' : 'ACTIVE' });
      if (b.op === 'lock') for (const a of got) await kick(a.user_id);
      return { done: got.length };
    }
    if (b.op === 'logout') {
      const others = ids.filter(id => id !== me);
      for (const id of others) await sessions.revokeAll(id);
      return { done: others.length };
    }
    if (b.op === 'clearFails') {
      for (const id of ids) await db.failClear(id).catch(() => {});
      return { done: ids.length };
    }
    throw bad('Thao tác không hợp lệ');
  },

  userUnlock: async b => {
    await db.failClear(uidOf(b.uid));
    return true;
  },

  // Xóa mềm: khóa tài khoản + đánh dấu deleted_at. Dữ liệu giữ nguyên, tự xóa vĩnh viễn sau ACCOUNT_TRASH_DAYS ngày.
  userDelete: async (b, me) => {
    const id = uidOf(b.uid);
    if (id === me) throw bad('Không thể tự xóa chính mình');
    const a = await db.accInfo(id);
    if (!a.found) throw bad('Tài khoản không tồn tại');
    if (String(a.role).toLowerCase() === 'admin' && a.status === 'ACTIVE') {
      const adm = await db.sbq('GET', 'accounts?select=user_id&role=eq.admin&status=eq.ACTIVE');
      if (!adm.some(x => x.user_id !== id)) throw bad('Không thể xóa admin cuối cùng');
    }
    try {
      await db.sbq('PATCH', 'accounts?select=user_id&user_id=eq.' + q(id), { body: { status: 'DISABLED', deleted_at: new Date().toISOString() }, prefer: 'return=minimal' });
    } catch (e) {
      if (colMissing(e)) throw bad('Chưa có cột accounts.deleted_at: hãy chạy migrate_deleted_at.sql trên Supabase');
      throw e;
    }
    await kick(id);
    return true;
  },

  userRestore: async b => {
    const id = uidOf(b.uid);
    const got = await db.sbq('PATCH', 'accounts?select=user_id&deleted_at=not.is.null&user_id=eq.' + q(id), { body: { deleted_at: null, status: 'ACTIVE' }, prefer: 'return=representation' });
    if (!got.length) throw bad('Tài khoản này không nằm trong thùng rác');
    return true;
  },

  // Xóa vĩnh viễn: chỉ áp dụng cho tài khoản đang trong thùng rác, phải gõ lại mã để xác nhận.
  userPurge: async (b, me) => {
    const id = uidOf(b.uid);
    if (id === me) throw bad('Không thể tự xóa chính mình');
    if (s(b.confirm, 40).toLowerCase() !== id) throw bad('Mã xác nhận không khớp');
    const row = await db.sbq('GET', 'accounts?select=user_id&deleted_at=not.is.null&user_id=eq.' + q(id));
    if (!row.length) throw bad('Chỉ xóa vĩnh viễn được tài khoản đang nằm trong thùng rác');
    await hardDeleteUser(id);
    return true;
  },

  // Dọn ngay: ca trong thùng rác, tài khoản đã xóa và nhật ký quá hạn.
  sweepNow: async (b, me, audit) => {
    const r = await sweep();
    await audit('sweepNow', '', r);
    return r;
  },

  // Tạo tài khoản giáo viên: hệ thống sinh mật khẩu tạm, trả về một lần để admin gửi cho họ.
  userCreate: async b => {
    const id = uidOf(b.uid);
    const pw = crypto.randomBytes(9).toString('base64url');
    await db.accCreate(id, await hashPassword(pw));
    return { uid: id, password: pw };
  },

  // Đổi mã giáo viên: giữ ca, hồ sơ và 2 lớp (mã hóa lại theo mã mới), đăng xuất mọi thiết bị của họ.
  userRename: async (b, me) => {
    const old = uidOf(b.uid), code = uidOf(b.code);
    if (old === me) throw bad('Không đổi mã của chính bạn ở đây: hãy đổi trong phần tài khoản của ứng dụng');
    if (code === old) throw bad('Mã mới phải khác mã hiện tại');
    const a = await db.accInfo(old);
    if (!a.found) throw bad('Tài khoản không tồn tại');
    const mfa = await M.rekey(old, code);
    try {
      await db.sbq('POST', 'rpc/change_user_code', { body: { p_old: old, p_new: code, p_totp: mfa.totp, p_rec: mfa.rec } });
    } catch (e) {
      if (e.pg === '23505') throw new HttpError(409, 'EXISTS', 'Mã giáo viên đã được sử dụng');
      throw dbErr(e);
    }
    sessions.forget(old);
    await kick(code);
    return { code, recoveryLost: mfa.lost };
  },

  // Danh sách thiết bị đang đăng nhập của một người.
  userSessions: async (b, me, audit, ses) => sessions.list(uidOf(b.uid), ses.sid),

  // Thu hồi đúng một phiên (không đụng các thiết bị khác).
  userSessionRevoke: async (b, me, audit, ses) => {
    const id = uidOf(b.uid), sid = s(b.sid, 64);
    if (!/^[a-f0-9]{32}$/.test(sid)) throw bad('Phiên không hợp lệ');
    if (id === me && sid === ses.sid) throw bad('Đây là phiên bạn đang dùng, hãy dùng nút Đăng xuất của trang');
    return { done: await sessions.revokeOne(id, sid) };
  },

  // Tìm ca của mọi giáo viên. Lọc: uid (một phần), q (lớp / ghi chú / link), from, to, type, bu, status = active | trash | all.
  shiftSearch: async b => {
    const size = Math.min(100, Math.max(10, Math.floor(n(b.size)) || 50));
    const page = Math.max(0, Math.floor(n(b.page)));
    const f = [];
    const who = likeTerm(b.uid);
    if (who) f.push('user_id=ilike.' + q('*' + who + '*'));
    const from = s(b.from, 10), to = s(b.to, 10);
    if (from) { if (!ISO_DAY(from)) throw bad('Ngày bắt đầu không hợp lệ'); f.push('date=gte.' + from); }
    if (to) { if (!ISO_DAY(to)) throw bad('Ngày kết thúc không hợp lệ'); f.push('date=lte.' + to); }
    if (s(b.type, 40)) f.push('type=eq.' + q(s(b.type, 40)));
    if (s(b.bu, 40)) f.push('bu=eq.' + q(s(b.bu, 40)));
    if (b.status === 'trash') f.push('deleted_at=not.is.null');
    else if (b.status !== 'all') f.push('deleted_at=is.null');
    const term = likeTerm(b.q);
    if (term) f.push('or=' + q('(class_code.ilike.*' + term + '*,note.ilike.*' + term + '*,link.ilike.*' + term + '*)'));
    try {
      const rows = await db.sbq('GET', 'shifts?select=' + SH_COLS + (f.length ? '&' + f.join('&') : '') + '&order=date.desc,id.asc&limit=' + size + '&offset=' + page * size, { count: true });
      return { rows: [...rows], total: rows.total, size, page };
    } catch (e) { throw dbErr(e); }
  },

  // Sửa một ca của giáo viên (chỉ các cột trong danh sách, ghi nhật ký trước/sau).
  shiftSave: async (b, me, audit) => {
    const uid = uidOf(b.uid), id = s(b.id, 40);
    if (!SHIFT_ID.test(id)) throw bad('Ca không hợp lệ');
    const v = b.values && typeof b.values === 'object' ? b.values : {};
    const body = {};
    const txt = (k, max) => { if (k in v) body[k] = s(v[k], max); };
    ['type', 'bu', 'shift', 'class_code'].forEach(k => txt(k, 100));
    txt('link', 500); txt('note', 1000);
    if ('date' in v) {
      body.date = s(v.date, 10);
      if (!ISO_DAY(body.date)) throw bad('Ngày không hợp lệ');
    }
    if ('type' in body && !body.type) throw bad('Loại trực không được để trống');
    ['start_time', 'end_time'].forEach(k => {
      if (!(k in v)) return;
      body[k] = s(v[k], 5);
      if (body[k] && !HHMM.test(body[k])) throw bad('Giờ phải có dạng HH:MM (ví dụ 18:30)');
    });
    ['students', 'salary'].forEach(k => {
      if (!(k in v)) return;
      const x = s(v[k], 20);
      const num = x === '' ? 0 : Number(x);
      if (!Number.isFinite(num) || num < 0) throw bad('"' + k + '" phải là số không âm');
      if (k === 'students' && !Number.isInteger(num)) throw bad('Số học viên phải là số nguyên');
      body[k] = num;
    });
    ['cancel', 'checked'].forEach(k => { if (k in v) body[k] = v[k] === true || v[k] === 'true'; });
    if (!Object.keys(body).length) throw bad('Không có thay đổi');
    const before = (await db.sbq('GET', 'shifts?select=' + SH_COLS + '&user_id=eq.' + q(uid) + '&id=eq.' + q(id) + '&limit=1'))[0];
    if (!before) throw bad('Không tìm thấy ca');
    // cột đang null coi như rỗng / 0 / false để không báo đổi giả
    const cur = { ...before };
    Object.keys(body).forEach(k => { if (cur[k] == null) cur[k] = typeof body[k] === 'boolean' ? false : typeof body[k] === 'number' ? 0 : ''; });
    const changes = diffRow(cur, body);
    if (!Object.keys(changes).length) throw bad('Không có thay đổi');
    const patch = {};
    Object.keys(changes).forEach(k => { patch[k] = body[k]; });
    patch.updated_at = new Date().toISOString();   // để máy của giáo viên nhận ra ca đã bị sửa (xung đột) thay vì ghi đè
    try {
      const got = await db.sbq('PATCH', 'shifts?select=id&user_id=eq.' + q(uid) + '&id=eq.' + q(id), { body: patch, prefer: 'return=representation' });
      if (!got.length) throw bad('Không tìm thấy ca (có thể đã bị xóa)');
    } catch (e) {
      if (e.pg === '23505') throw bad('Trùng với một ca đang hoạt động khác (cùng ngày, giờ, lớp)');
      throw dbErr(e);
    }
    await audit('shiftSave', uid, { id, changes });
    return true;
  },

  shifts: async b => {
    const id = uidOf(b.uid);
    return db.sbq('GET', 'shifts?select=' + SH_COLS + '&user_id=eq.' + q(id) + '&order=date.desc,id&limit=300');
  },

  // op: trash (xóa mềm) | restore | purge (xóa vĩnh viễn)
  shiftOp: async b => {
    const id = uidOf(b.uid);
    const ids = idsOf(b.ids);
    const f = 'user_id=eq.' + q(id) + '&id=in.(' + ids.join(',') + ')';
    if (b.op === 'purge') {
      await db.sbq('DELETE', 'shifts?' + f, { prefer: 'return=minimal' });
      return { done: ids.length };
    }
    if (b.op === 'trash') {
      const got = await db.sbq('PATCH', 'shifts?select=id&deleted_at=is.null&' + f, { body: { deleted_at: new Date().toISOString() }, prefer: 'return=representation' });
      return { done: got.length };
    }
    if (b.op === 'restore') {
      let done = 0;
      for (const sid of ids) {
        try {
          const got = await db.sbq('PATCH', 'shifts?select=id&deleted_at=not.is.null&user_id=eq.' + q(id) + '&id=eq.' + q(sid), { body: { deleted_at: null }, prefer: 'return=representation' });
          done += got.length;
        } catch (e) {
          if (e.pg !== '23505') throw e; // trùng ca đang hoạt động: bỏ qua
        }
      }
      return { done };
    }
    throw bad('Thao tác không hợp lệ');
  },

  purgeTrash: async b => {
    // days rỗng / không phải số trước đây thành 0 và xóa sạch thùng rác của mọi người
    if (!/^\d{1,5}$/.test(String(b.days == null ? '' : b.days).trim())) throw bad('Số ngày phải là số nguyên từ 0 trở lên');
    const days = Number(String(b.days).trim());
    const cut = new Date(Date.now() - days * 864e5).toISOString();
    const got = await db.sbq('DELETE', 'shifts?select=id&deleted_at=lt.' + q(cut), { prefer: 'return=representation' });
    return { removed: got.length };
  },

  settingsSave: async b => {
    const v = b.values && typeof b.values === 'object' ? b.values : {};
    const rows = [];
    SET_KEYS.forEach(k => {
      if (!(k in v)) return;
      const x = s(v[k], 20);
      if (k === 'REGISTER_ENABLED') {
        if (!['TRUE', 'FALSE'].includes(x.toUpperCase())) throw bad('REGISTER_ENABLED phải là TRUE hoặc FALSE');
        rows.push({ key: k, value: x.toUpperCase() });
      } else {
        if (!(Math.floor(n(x)) > 0)) throw bad(k + ' phải là số nguyên dương');
        rows.push({ key: k, value: String(Math.floor(n(x))) });
      }
    });
    if (!rows.length) throw bad('Không có cài đặt hợp lệ');
    await db.sbq('POST', 'app_settings?on_conflict=key', { body: rows, prefer: 'resolution=merge-duplicates,return=minimal' });
    await loadSettings(true);
    return true;
  },

  catalog: () => db.catalog(true),

  dbTables: async () => ({
    // bảng chưa tạo (ví dụ chưa chạy migrate) thì bỏ qua thay vì làm hỏng cả trang
    tables: (await Promise.all(Object.entries(DB).map(async ([name, t]) => {
      try {
        const r = await db.sbq('GET', name + '?select=' + t.pk[0] + '&limit=1', { count: true });
        return { name, label: t.label, pk: t.pk, cols: t.cols, add: t.add, edit: t.edit, del: t.del, sort: t.sort, dir: t.dir, count: r.total };
      } catch { return null; }
    }))).filter(Boolean)
  }),

  dbRows: async (b, me) => {
    const t = tbl(b.table);
    const size = Math.min(200, Math.max(10, Math.floor(n(b.size)) || 50));
    const page = Math.max(0, Math.floor(n(b.page)));
    const names = t.cols.map(c => c.n);
    const ord = names.includes(b.order) ? b.order : t.sort;
    const dir = b.dir === 'asc' ? 'asc' : b.dir === 'desc' ? 'desc' : t.dir;
    const mk = b.table + '?select=' + names.join(',') + '&order=' + ord + '.' + dir + (t.pk.includes(ord) ? '' : ',' + t.pk[0] + '.asc');
    const term = s(b.q, 50).replace(/[,()*%\\"':]/g, ' ').trim();
    const sc = t.cols.filter(c => c.t === 't').map(c => c.n + '.ilike.*' + term + '*');
    const flt = [];
    if (names.includes('at') && /^\d{1,4}$/.test(String(b.days == null ? '' : b.days).trim()) && Number(b.days) > 0) {
      flt.push('at=gte.' + q(new Date(Date.now() - Number(b.days) * 864e5).toISOString()));
    }
    if (b.f && typeof b.f === 'object') {
      Object.keys(b.f).forEach(k => {
        const c = t.cols.find(x => x.n === k && x.t === 't'), v = s(b.f[k], 100);
        if (c && v) flt.push(k + '=eq.' + q(v));
      });
    }
    const tail = (flt.length ? '&' + flt.join('&') : '') + (term && sc.length ? '&or=' + q('(' + sc.join(',') + ')') : '') + '&limit=' + size + '&offset=' + page * size;
    try {
      const rows = await db.sbq('GET', mk + tail, { count: true });
      return { rows: [...rows], total: rows.total };
    } catch (e) { throw dbErr(e); }
  },

  // key có = sửa dòng đó (chỉ gửi cột đổi); không có key = thêm dòng mới
  dbSave: async (b, me, audit) => {
    const t = tbl(b.table);
    if (b.key && !t.edit) throw bad('Bảng này chỉ cho xem và xóa');
    if (!b.key && !t.add) throw bad('Bảng này không cho thêm dòng');
    const v = b.values && typeof b.values === 'object' ? b.values : {};
    const body = {};
    t.cols.forEach(c => {
      if (!(c.n in v) || c.t === 'd') return;
      if (b.key && t.pk.includes(c.n)) return;
      body[c.n] = coerce(c, v[c.n]);
    });
    if (!b.key) Object.keys(body).forEach(k => { if (body[k] === null || body[k] === '') delete body[k]; });
    if (!Object.keys(body).length) throw bad('Không có thay đổi');
    if (b.table === 'accounts' && b.key && String(b.key.user_id) === me && ((body.status && body.status !== 'ACTIVE') || (body.role && body.role !== 'admin'))) {
      throw bad('Không thể tự khóa hoặc tự hạ quyền chính mình');
    }
    const names = t.cols.map(c => c.n).join(',');   // luôn chọn cột cụ thể để không trả hash / secret về client
    try {
      if (!b.key) {
        const row = (await db.sbq('POST', b.table + '?select=' + names, { body, prefer: 'return=representation' }))[0] || true;
        await audit('dbSave', b.table, { op: 'insert', values: clipObj(body) });
        return row;
      }
      const before = (await db.sbq('GET', b.table + '?select=' + names + '&' + keyFilter(t, b.key) + '&limit=1'))[0];
      const got = await db.sbq('PATCH', b.table + '?select=' + names + '&' + keyFilter(t, b.key), { body, prefer: 'return=representation' });
      if (!got.length) throw bad('Không tìm thấy dòng (có thể đã bị xóa)');
      await audit('dbSave', b.table, { op: 'update', key: b.key, changes: diffRow(before, body) });
      return got[0];
    } catch (e) { throw dbErr(e); }
  },

  dbDelete: async (b, me, audit) => {
    const t = tbl(b.table);
    if (!t.del) throw bad('Bảng này không cho xóa dòng');
    const keys = Array.isArray(b.keys) ? b.keys.slice(0, 200) : [];
    if (!keys.length) throw bad('Chưa chọn dòng nào');
    if (b.table === 'accounts' && keys.some(k => k && String(k.user_id) === me)) throw bad('Không thể tự xóa chính mình');
    let done = 0;
    const gone = [], names = t.cols.map(c => c.n).join(',');
    try {
      for (const k of keys) {
        const got = await db.sbq('DELETE', b.table + '?select=' + names + '&' + keyFilter(t, k), { prefer: 'return=representation' });
        done += got.length;
        gone.push(...got);
      }
    } catch (e) { throw dbErr(e); }
    finally {
      // ghi cả khi lỗi giữa chừng: những dòng đã xóa vẫn có dấu vết (kèm bản chụp để khôi phục thủ công)
      if (gone.length) await audit('dbDelete', b.table, { count: gone.length, rows: clipObj(gone.slice(0, 20)), more: Math.max(0, gone.length - 20) });
    }
    return { done };
  },

  // Thay toàn bộ một bảng danh mục; nếu chèn lỗi thì khôi phục bản cũ.
  catalogSave: async (b, me, audit) => {
    const c = Object.hasOwn(CAT, b.table) ? CAT[b.table] : null;
    if (!c) throw bad('Bảng không hợp lệ');
    if (!Array.isArray(b.rows) || b.rows.length > 500) throw bad('Dữ liệu danh mục không hợp lệ');
    const rows = b.rows.map((r, i) => c.f(r || {}, i));
    if (rows.some(r => !c.ok(r))) throw bad('Có dòng thiếu trường bắt buộc');
    if (!rows.length && ['ranks', 'bus'].includes(b.table)) throw bad('Không lưu danh mục rỗng cho bảng này');
    if (new Set(rows.map(c.key)).size !== rows.length) throw bad('Danh mục có dòng trùng khóa');
    const old = await getAll(c.t + '?select=*&order=' + c.k);
    await db.sbq('DELETE', c.t + '?' + c.k + '=not.is.null', { prefer: 'return=minimal' });
    try {
      if (rows.length) await db.sbq('POST', c.t, { body: rows, prefer: 'return=minimal' });
    } catch (e) {
      let restored = true;
      if (old.length) await db.sbq('POST', c.t, { body: old, prefer: 'return=minimal' }).catch(x => { restored = false; console.error('[catalogSave] mất bản cũ', c.t, JSON.stringify(old), x.detail || x.message); });
      db.catalogBust();
      throw bad(restored ? 'Lưu danh mục thất bại, đã khôi phục bản cũ' : 'Lưu danh mục thất bại và KHÔNG khôi phục được bản cũ. Hãy khôi phục từ tệp sao lưu hoặc nhật ký máy chủ');
    }
    db.catalogBust();
    const d = catDiff(c, old, rows);
    if (d.n.added || d.n.removed || d.n.changed) await audit('catalogSave', b.table, { rows: rows.length, ...d });
    return true;
  }
};

module.exports = route(['POST'], async req => {
  const b = readBody(req);
  const me = req.session.uid;
  const a = await db.accInfo(me);
  if (!a.found || a.status !== 'ACTIVE' || String(a.role).toLowerCase() !== 'admin') {
    throw new HttpError(403, 'FORBIDDEN', 'Bạn không có quyền quản trị');
  }
  const fn = Object.hasOwn(ACTIONS, b.action) ? ACTIONS[b.action] : null;
  if (!fn) throw new HttpError(400, 'UNKNOWN_ACTION', 'Hành động không hợp lệ');
  const ip = String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim().slice(0, 64);
  const ua = String(req.headers['user-agent'] || '').slice(0, 160);
  const audit = (action, target, detail) => logAct(me, action, target, { ...detail, ip, ua });
  if (!QUIET.includes(b.action) && !SELF_LOG.includes(b.action)) await audit(b.action, b.uid || b.table || '', pick(b));
  return fn(b, me, audit, req.session);
});
