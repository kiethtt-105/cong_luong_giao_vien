const { route, readBody, HttpError, parseYear, cleanRows, cleanIds, cleanConfig, touchSeen, db } = require('./_lib');
const Mail = require('./_mail');

const statBox = new Map();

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
    return { ranks: cat.ranks, rankVersions: cat.rankVersions, bus: cat.bus, shifts: cat.shifts, types: cat.types, cfg: prof.config, rows, uid };
  },
  catalog: () => db.catalog(true),
  list: (b, uid) => db.sbList(uid, parseYear(b.year)),
  save: async (b, uid) => {
    const rows = cleanRows(b.rows);
    return db.sbSave(uid, rows, db.catalogSets(await db.catalog()));
  },
  remove: (b, uid) => db.sbRemove(uid, cleanIds(b.ids)),
  trash: (b, uid) => db.sbTrash(uid),
  restore: (b, uid) => db.sbRestore(uid, cleanIds(b.ids)),
  purge: (b, uid) => db.sbPurge(uid, cleanIds(b.ids)),
  emptyTrash: (b, uid) => db.sbPurge(uid, null),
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
  return fn(b, uid, req);
});
