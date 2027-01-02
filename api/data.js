const { route, readBody, HttpError, parseYear, cleanRows, cleanIds, cleanConfig, touchSeen, db } = require('./_lib');
const Mail = require('./_mail');
const { str, bad, q, userLog } = require('./_lib');

const statBox = new Map();

// Thêm, sửa, xóa mềm, khôi phục ca đã có trigger ghi vào shift_log. Ở đây ghi phần còn lại.
const LOGGED = {
  classSave: b => b.cls.name || b.cls.id,
  classDelete: b => b.id,
  saveProfile: () => '',
  feedbackSend: b => b.kind,
  purge: b => (b.ids || []).length + ' ca',
  emptyTrash: () => 'thùng rác',
  linkClick: b => str(b.label, 60)
};
// Lớp tự lưu liên tục khi đang gõ: mỗi lớp chỉ ghi một dòng trong 10 phút
const classSeen = new Map();
const skipLog = (b, uid) => {
  if (b.action !== 'classSave') return false;
  const k = uid + '|' + b.cls.id, at = classSeen.get(k) || 0;
  if (Date.now() - at < 600000) return true;
  if (classSeen.size > 500) classSeen.clear();
  classSeen.set(k, Date.now());
  return false;
};

async function assertActive(uid) {
  const h = statBox.get(uid);
  if (h && Date.now() - h.at < 60000) {
    if (!h.ok) throw new HttpError(401, 'SESSION_EXPIRED', 'Tài khoản không còn hoạt động');
    return;
  }
  const a = await db.accInfo(uid);
  const ok = a.found && a.status === 'ACTIVE';
  if (statBox.size > 500) statBox.clear();
  statBox.set(uid, { at: Date.now(), ok });
  if (!ok) throw new HttpError(401, 'SESSION_EXPIRED', 'Tài khoản không còn hoạt động');
}

function assertSameUser(b, uid) {
  const sent = String(b.uid == null ? '' : b.uid).trim().toLowerCase();
  if (sent && sent !== uid) {
    throw new HttpError(401, 'SESSION_EXPIRED', 'Tài khoản đã thay đổi ở tab khác, hãy đăng nhập lại');
  }
}

const ACTIONS = {
  bootstrap: async (b, uid) => {
    const [rows, cat, prof] = await Promise.all([
      db.sbList(uid, parseYear(b.year)),
      db.catalog(true),
      db.profileGet(uid)
    ]);
    return { ranks: cat.ranks, rankVersions: cat.rankVersions, bus: cat.bus, shifts: cat.shifts, types: cat.types, payRules: cat.payRules, links: cat.links, cfg: prof.config, rows, uid };
  },
  catalog: () => db.catalog(true),
  // Lớp của tôi: mọi truy vấn đều lọc theo user_id của phiên đăng nhập
  classList: async (b, uid) => (await db.sbq('GET', 'teacher_classes?select=data&user_id=eq.' + q(uid) + '&order=updated_at.desc')).map(x => x.data),
  classSave: async (b, uid) => {
    const c = b.cls;
    if (!c || !/^[a-z0-9]{1,40}$/.test(c.id) || !Array.isArray(c.students) || !Array.isArray(c.sessions)) throw bad('Dữ liệu lớp không hợp lệ');
    if (JSON.stringify(c).length > 500000) throw bad('Dữ liệu lớp quá lớn');
    await db.sbq('POST', 'teacher_classes?on_conflict=user_id,id', { body: { user_id: uid, id: c.id, data: c, updated_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=minimal' });
    return { saved: true };
  },
  classDelete: async (b, uid) => {
    await db.sbq('DELETE', 'teacher_classes?user_id=eq.' + q(uid) + '&id=eq.' + q(str(b.id, 40)), { prefer: 'return=minimal' });
    return { deleted: true };
  },
  // Ca nhập tay (chưa có trong bảng shift): thêm vào catalog_shifts rồi trả lại danh sách shift mới
  shiftAdd: async (b, uid) => {
    const r = await db.catalogShiftAdd(str(b.start, 5), str(b.end, 5));
    if (r.added) await db.sbq('POST', 'admin_log', { body: { actor: uid, action: 'shiftAdd', target: r.shift, detail: {} }, prefer: 'return=minimal' }).catch(() => {});
    return { shift: r.shift, added: r.added, shifts: (await db.catalog(true)).shifts };
  },
  linkClick: () => true,
  list: (b, uid) => db.sbList(uid, parseYear(b.year)),
  save: async (b, uid) => {
    const cat = await db.catalog();
    return db.sbSave(uid, cleanRows(b.rows, cat.payRules), db.catalogSets(cat));
  },
  remove: (b, uid) => db.sbRemove(uid, cleanIds(b.ids)),
  // Lịch sử thao tác ca của chính mình (bảng shift_log do trigger trong database ghi)
  history: (b, uid) => db.sbq('GET', 'shift_log?select=at,action,shift_id,info&user_id=eq.' + q(uid) + '&order=at.desc,id.desc&limit=200'),
  trash: (b, uid) => db.sbTrash(uid),
  restore: (b, uid) => db.sbRestore(uid, cleanIds(b.ids)),
  purge: (b, uid) => db.sbPurge(uid, cleanIds(b.ids)),
  emptyTrash: (b, uid) => db.sbPurge(uid, null),
  feedbackSend: async (b, uid) => {
    const kind = ['gop_y', 'de_xuat', 'bao_loi'].includes(b.kind) ? b.kind : '';
    if (!kind) throw bad('Chọn loại: góp ý, đề xuất hoặc báo lỗi');
    const content = str(b.content, 2000);
    if (content.length < 5) throw bad('Nội dung quá ngắn, hãy mô tả rõ hơn (ít nhất 5 ký tự)');
    const st = b.stars == null || b.stars === '' || b.stars === 0 ? null : Math.floor(Number(b.stars));
    if (st !== null && !(st >= 1 && st <= 5)) throw bad('Số sao phải từ 1 đến 5');
    // Chống gửi dồn và gửi trùng: tối đa 5 phản hồi mỗi giờ, cùng nội dung không gửi lại trong 10 phút
    const recent = await db.sbq('GET', 'feedback?select=content,created_at&user_id=eq.' + q(uid) + '&created_at=gte.' + q(new Date(Date.now() - 3600000).toISOString()) + '&order=created_at.desc&limit=10');
    if (recent.length >= 5) throw new HttpError(429, 'TOO_MANY', 'Bạn đã gửi quá nhiều phản hồi, hãy thử lại sau ít phút');
    if (recent.some(r => r.content === content && Date.now() - Date.parse(r.created_at) < 600000)) throw new HttpError(409, 'DUPLICATE', 'Bạn vừa gửi nội dung này rồi');
    const [p, a] = await Promise.all([Mail.profileOf(uid), Mail.accRow(uid)]);
    const info = await db.accInfo(uid);
    const snap = { name: p.hasName ? p.name : '', email: a && a.email_verified_at ? a.email : '', emailVerified: !!(a && a.email_verified_at), role: info.role || 'user', maLms: p.maLms, chiNhanh: p.chiNhanh };
    try {
      await db.sbq('POST', 'feedback', { body: { user_id: uid, kind, stars: st, content, snap }, prefer: 'return=minimal' });
    } catch (e) {
      if (['42P01', 'PGRST205'].includes(e.pg)) throw new HttpError(503, 'NEED_MIGRATION', 'Chức năng góp ý chưa được bật trên máy chủ, hãy báo quản trị viên');
      throw e;
    }
    return true;
  },
  getProfile: async (b, uid) => (await db.profileGet(uid)).config,
  saveProfile: async (b, uid, req) => {
    const config = cleanConfig(b.config);
    await db.profileSave(uid, config);
    // Hồ sơ vừa có họ tên: nếu email đã xác thực thì gửi mail chào mừng (đúng một lần)
    if (config.hoTen) await Mail.welcomeOnce(req, uid);
    return true;
  }
};

module.exports = route(['POST'], async req => {
  const b = readBody(req);
  const uid = req.session.uid;
  const fn = Object.hasOwn(ACTIONS, b.action) ? ACTIONS[b.action] : null;
  if (!fn) throw new HttpError(400, 'UNKNOWN_ACTION', 'Hành động không hợp lệ');
  assertSameUser(b, uid);
  await assertActive(uid);
  await touchSeen(uid);
  const out = await fn(b, uid, req);
  if (Object.hasOwn(LOGGED, b.action) && !skipLog(b, uid)) await userLog(req, uid, 'u_' + b.action, LOGGED[b.action](b));
  return out;
});