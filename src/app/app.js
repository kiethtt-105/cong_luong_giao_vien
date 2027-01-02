Busy(1);
let bootBusy = true;
const bootRelease = () => { if (bootBusy) { bootBusy = false; Busy(-1); } };
setTimeout(bootRelease, 12000);
window.addEventListener('pageshow', e => { if (e.persisted) document.documentElement.classList.remove('is-busy'); });
const CONFIG = {
  HUE_POOL: [160, 330, 190, 48, 280, 8, 100, 255],
  MAIL: { labels: { bu: 'Địa điểm|Cơ sở|Location|Address', time: 'Thời gian|Thời điểm|Time|Lịch|Giờ', type: 'Loại|Hình thức|Type', link: 'Links?|Đường dẫn|URL|LMS' } },
  RECON: {
    aliases: {
      date: ['ngày', 'date'],
      start: ['giờ bắt đầu', 'bắt đầu', 'start'],
      end: ['giờ kết thúc', 'kết thúc', 'end'],
      time: ['time', 'giờ', 'thời gian', 'ca'],
      bu: ['cơ sở', 'bu', 'địa điểm'],
      type: ['loại trực', 'loại', 'type'],
      salary: ['salary', 'lương', 'thành tiền', 'số tiền']
    },
    timeToleranceMin: 0,
    salaryTolerance: 0
  }
};
const hue = t => Lop.hueOf(t) ?? CONFIG.HUE_POOL[[...String(t || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7) % CONFIG.HUE_POOL.length];

const SEED_FROM = '2000-01-01';
const MAX_REPEAT = 120;
const MAX_STUDENTS = 50;
let RULE_ROWS = [], RULES = {};
const setRules = a => {
  RULE_ROWS = Array.isArray(a) ? a : [];
  RULES = Object.fromEntries(RULE_ROWS.map(x => [typeKey(x.type), x]));
};
const typeKey = t => String(t || '').normalize('NFC').trim().toUpperCase();
const ruleOf = t => RULES[typeKey(t)] || {};

// Công thức lương đọc từ bảng catalog_pay_rules: { type, from, config }
let PAY_RULES = [];
// FIXED = trực cố định: giá cố định trong code (giống FIXED_PAY trong api/_lib.js)
const FIXED_PAY = { mode: 'students', label: 'Trực cố định', base: 80000, perStudent: 30000, cap: 300000, cancel: 50000 };
const setPayRules = a => { PAY_RULES = (Array.isArray(a) ? a : []).filter(x => x && x.config).sort((x, y) => String(x.from).localeCompare(String(y.from))); };
function payOf(type, date) {
  if (typeKey(type) === 'FIXED') return FIXED_PAY;
  const list = PAY_RULES.filter(x => typeKey(x.type) === typeKey(type));
  let hit = list[0];
  for (const x of list) if (!date || x.from <= date) hit = x;
  return hit ? hit.config : {};
}
// "trial" trong tên hàm = loại tính trọn ca theo số HV (FIXED và TRIAL), có checkout và Cancel
const isTrialCfg = c => (c.mode === 'students' && Number.isFinite(Number(c.base))) || (c.mode === 'tiers' && !!c.tiers);
const isTrial = t => isTrialCfg(payOf(t));
const trialTypes = () => [...new Set(['FIXED', ...PAY_RULES.filter(x => isTrialCfg(x.config)).map(x => typeKey(x.type))])];
function trialPay(c, students, cancel) {
  if (cancel) return Number(c.cancel) || 0;
  const n = Number(students) || 0;
  if (c.mode === 'tiers') return Object.keys(c.tiers).map(Number).sort((a, b) => a - b).reduce((v, k) => (n >= k ? Number(c.tiers[k]) || 0 : v), 0);
  const v = (Number(c.base) || 0) + n * (Number(c.perStudent) || 0);
  return Number(c.cap) > 0 ? Math.min(v, Number(c.cap)) : v;
}
const DOW_PILLS = [[1, 'T2'], [2, 'T3'], [3, 'T4'], [4, 'T5'], [5, 'T6'], [6, 'T7'], [0, 'CN']];
const FIELDS = [
  ['maLms', 'Mã giáo viên (LMS)'],
  ['hoTen', 'Họ và tên'],
  ['emailMindx', 'Email MindX'],
  ['chiNhanh', 'Chi nhánh'],
  ['khoi', 'Khối'],
  ['viTri', 'Vị trí'],
  ['ngayVao', 'Ngày vào', 'date'],
  ['maHr', 'Mã HR']
];
const LOCK_KEYS = ['maLms', 'emailMindx', 'maHr'];
let pfPin = '';
const DRAFT_KEY = 'gv_cfgdraft:' + UID;
let cfgDraft = {};
try { cfgDraft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || '{}') || {}; } catch {}
const saveDraft = () => { try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(cfgDraft)); } catch {} };
let pfUntil = 0, pfTimer = 0, pfShow = false;
let cfgReady = false;
const ACCT_KEYS = ['maLms', 'username', 'emailMindx'];
const pfFresh = () => cfgReady && !FIELDS.some(([k]) => !ACCT_KEYS.includes(k) && String(cfg[k] || '').trim());
const pfOpen = () => Date.now() < pfUntil || pfFresh();
let rkPick = '', rkFromPick = '';
function pfLock() { pfUntil = 0; pfPin = ''; clearTimeout(pfTimer); if (cur === 'profile') renderAll(); }
async function verifyPin(pin) {
  const res = await Api.verifyPassword(UID, pin);
  return !!res;
}
function askPin() {
  return new Promise(resolve => {
    let d = $('pinDlg');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'pinDlg';
      d.className = 'sheet small';
      d.setAttribute('aria-labelledby', 'pinTitle');
      d.innerHTML = '<form id="pinForm" novalidate><div class="sh-head"><h2 id="pinTitle">Nhập mật khẩu để sửa hồ sơ</h2></div><div class="sh-body"><label class="f"><span>Mật khẩu đăng nhập</span><input type="password" id="pinInp" autocomplete="current-password" /></label><p class="login-error" id="pinErr" hidden></p></div><div class="sh-foot end"><button type="button" class="btn" id="pinCancel">Hủy</button><button type="submit" class="btn primary" id="pinOk">Mở khóa</button></div></form>';
      document.body.appendChild(d);
    }
    const inp = $('pinInp'), err = $('pinErr'), ok = $('pinOk'), form = $('pinForm');
    inp.value = ''; err.hidden = true;
    let busy = false;
    const end = v => { d.close(); form.onsubmit = null; $('pinCancel').onclick = null; d.onclose = null; resolve(v); };
    d.onclose = () => { if (!busy) end(false); };
    $('pinCancel').onclick = () => end(false);
    form.onsubmit = async e => {
      e.preventDefault();
      if (busy) return;
      const pin = inp.value.trim();
      if (!pin) { err.textContent = 'Vui lòng nhập mật khẩu'; err.hidden = false; return; }
      busy = true; ok.disabled = true; ok.textContent = 'Đang kiểm tra...'; err.hidden = true;
      try { await verifyPin(pin); pfPin = pin; busy = false; ok.disabled = false; ok.textContent = 'Mở khóa'; end(true); }
      catch (x) { busy = false; ok.disabled = false; ok.textContent = 'Mở khóa'; err.textContent = x.message || 'Sai mật khẩu'; err.hidden = false; inp.select(); }
    };
    d.showModal();
    setTimeout(() => inp.focus(), 50);
  });
}
async function unlockProfile() {
  if (!cfgReady) { toast('Chưa tải được hồ sơ từ máy chủ, hãy thử lại sau', { kind: 'err' }); loadAll(true); return; }
  if (!(await askPin())) return;
  pfUntil = Date.now() + 120000;
  clearTimeout(pfTimer);
  pfTimer = setTimeout(pfLock, 120000);
  renderAll();
}
const needClass = t => !!ruleOf(t).needClass;
const hasClass = t => needClass(t);

let rows = [], ranks = [], BUS = [], shifts = [], TYPES = [];
let rankVers = [];
let LINKS = [];
const ranksAt = date => { let r = ranks; for (const v of rankVers) { if (v.from <= date) r = v.ranks; else break; } return r; };
const allRanks = () => ranks.concat(...rankVers.map(v => v.ranks));
let queue = [], flushing = false, lastSig = '';
const conf = new Set();
let rej = {}, qIds = new Set(), confBusy = false, confSnooze = false;
const loadFlags = () => { try { const f = JSON.parse(lsGet(FLAG_KEY) || '{}'); (f.conf || []).forEach(id => conf.add(id)); rej = f.rej && typeof f.rej === 'object' ? f.rej : {}; } catch {} };
const saveFlags = () => lsSet(FLAG_KEY, JSON.stringify({ conf: [...conf], rej }));
function pruneFlags() {
  let ch = false;
  Object.keys(rej).forEach(id => { if (!rows.some(r => r.id === id)) { delete rej[id]; ch = true; } });
  [...conf].forEach(id => { if (!rows.some(r => r.id === id)) { conf.delete(id); ch = true; } });
  if (ch) saveFlags();
}
const rebuildQ = () => { qIds = new Set(); queue.forEach(o => { if (o.k === 'save') o.rows.forEach(x => qIds.add(x.id)); }); };
let lastSyncAt = 0, lastPullAt = 0, syncTotal = 0, flushFails = 0, flushTimer = 0, lastPing = 0;
let showSal = false;
try { showSal = sessionStorage.getItem(SAL_KEY) === '1'; } catch {}
const saveSal = () => { try { sessionStorage.setItem(SAL_KEY, showSal ? '1' : '0'); } catch {} };
const hiding = new Set();
const findRow = id => rows.find(r => r.id === id);
const hhmm = t => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const MASK = '••••••';
const mny = n => (showSal ? money(n) : MASK);

let cacheT = 0, cacheWarn = false;
function saveCacheNow() {
  clearTimeout(cacheT);
  cacheT = 0;
  if (!lsGet('gv_uid')) return;
  const ok = writeCache({ uid: UID, rows, ranks, rankVers, cfg, BUS, LINKS, shifts, ruleRows: RULE_ROWS, payRules: PAY_RULES, sig: lastSig, keys: KEYS, savedAt: Date.now() });
  if (!ok && !cacheWarn) { cacheWarn = true; toast('Bộ nhớ trình duyệt đầy hoặc bị chặn: dữ liệu offline có thể không được lưu', { kind: 'err', ms: 7000 }); }
  else if (ok) cacheWarn = false;
}
function saveCache() { if (!cacheT) cacheT = setTimeout(saveCacheNow, 400); }
document.addEventListener('visibilitychange', () => { if (document.hidden && cacheT) saveCacheNow(); });
window.addEventListener('pagehide', () => { if (cacheT) saveCacheNow(); });

function loadCache() {
  try {
    const d = readCache();
    if (!d || (d.uid && d.uid !== UID)) return false;
    rows = d.rows || [];
    ranks = d.ranks || [];
    rankVers = d.rankVers || [];
    cfg = d.cfg || {};
    cfgReady = false;
    BUS = d.BUS || [];
    LINKS = d.LINKS || [];
    shifts = withLocalShifts(d.shifts);
    setRules(d.ruleRows);
    setPayRules(d.payRules);
    KEYS = d.keys || {};
    lastSig = '';
    lastPullAt = Number(lsGet(uk('gv_pulled'))) || 0;
    lastSyncAt = d.savedAt || 0;
    return true;
  } catch {
    return false;
  }
}

const clearCache = () => localStorage.removeItem(CACHE_KEY);

const PDEL_KEY = uk('gv_pdel');
const pdelDone = ids => { if (lsGet(PDEL_KEY) === JSON.stringify(ids)) lsDel(PDEL_KEY); };
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const readQ = () => readQueue().filter(o => o && (o.k === 'save' || o.k === 'remove')).map(o => (o.id ? o : { ...o, id: rid() }));
const syncQ = () => { if (!qWarn) queue = readQ(); };
function loadQueue() {
  queue = readQ();
  if (queue.length) { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); } catch {} }
  try {
    const p = JSON.parse(lsGet(PDEL_KEY) || 'null');
    if (Array.isArray(p) && p.length) { chunk(p.map(String), 100).forEach(c => queue.push({ id: rid(), k: 'remove', ids: c })); saveQueue(); }
  } catch {}
  lsDel(PDEL_KEY);
  rebuildQ();
}
let qWarn = false;
const saveQueue = () => {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    qWarn = false;
  } catch {
    if (!qWarn) { qWarn = true; toast('Trình duyệt không lưu được dữ liệu chờ gửi (bộ nhớ đầy hoặc bị chặn). Đừng đóng tab trước khi đồng bộ xong', { kind: 'err', ms: 8000 }); }
  }
  rebuildQ();
  paintRowStates();
  setSync($('sync').dataset.s);
};
const enqueue = op => {
  syncQ();
  queue.push({ id: rid(), ...op });
  saveQueue();
};

function setSync(st) {
  const e = $('sync');
  const n = queue.length;
  if (st === 'ok' && n) st = 'busy';
  e.dataset.s = st;
  const total = Math.max(syncTotal, n);
  let txt;
  if (st === 'busy') txt = n ? 'Đang gửi ' + Math.min(total, total - n + 1) + '/' + total : 'Đang cập nhật';
  else if (st === 'ok') txt = 'Đã đồng bộ' + (lastSyncAt ? ' · ' + hhmm(lastSyncAt) : '');
  else if (st === 'off') txt = 'Offline' + (n ? ' · ' + n + ' chờ gửi' : '');
  else txt = 'Lỗi · thử lại';
  $('syncTxt').textContent = txt;
  e.title = n ? txt + '\n' + pendingText() : txt;
}

let flushP = null;
function flush() {
  if (flushP) return flushP;
  syncQ();
  if (!queue.length || !navigator.onLine || $('app').hidden) return Promise.resolve(false);
  const run = () => (navigator.locks ? navigator.locks.request('gv_flush:' + UID, { ifAvailable: true }, l => (l ? runFlush() : (setTimeout(flush, 3000), false))) : runFlush());
  flushP = run().finally(() => { flushP = null; });
  return flushP;
}

async function runFlush() {
  flushing = true;
  syncTotal = queue.length;
  setSync('busy');
  let sent = false, op = null;
  try {
    for (;;) {
      syncQ();
      if (!queue.length) break;
      op = queue[0];
      const out = op.k === 'save' ? await Api.saveShifts(op.rows) : await Api.deleteShifts(op.ids);
      syncQ();
      queue = queue.filter(o => o.id !== op.id);
      if (op.k === 'save') applySaveResult(out);
      saveQueue();
      sent = true;
    }
  } catch (e) {
    if (e.code === 'NETWORK') setSync('off');
    else if (e.code !== 'SESSION_EXPIRED') {
      const permanent = e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);
      const part = op && (op.k === 'save' ? 'rows' : 'ids');
      if (op && [400, 413].includes(e.status) && op[part].length > 1) {
        syncQ();
        const i = queue.findIndex(o => o.id === op.id), half = Math.ceil(op[part].length / 2);
        if (i >= 0) queue.splice(i, 1, ...[op[part].slice(0, half), op[part].slice(half)].map(v => ({ id: rid(), k: op.k, [part]: v })));
        saveQueue();
        setTimeout(flush, 300);
      } else if (permanent) {
        syncQ();
        const bad = op;
        queue = queue.filter(o => !bad || o.id !== bad.id);
        saveQueue();
        flushFails = 0;
        if (bad && bad.k === 'save') {
          const why = String(e.message || 'Lỗi ' + e.status).slice(0, 200);
          bad.rows.forEach(x => { rej[x.id] = why; });
          saveFlags();
          paintRowStates();
          toast('Máy chủ từ chối ' + bad.rows.length + ' ca: ' + why + ' · xem nhãn đỏ trên ca', { ms: 6000 });
        } else toast('Máy chủ từ chối một thay đổi: ' + e.message, { ms: 6000 });
        if (queue.length) setTimeout(flush, 300);
      } else {
        flushFails++;
        if (flushFails === 1) toast('Chưa đồng bộ được, app sẽ tự thử lại', { ms: 4500 });
        clearTimeout(flushTimer);
        flushTimer = setTimeout(flush, Math.min(300000, 15000 * 2 ** Math.min(flushFails - 1, 5)));
      }
      setSync('err');
    }
    flushing = false;
    syncTotal = 0;
    return false;
  }
  flushFails = 0;
  flushing = false;
  syncTotal = 0;
  if (sent) { lastSyncAt = Date.now(); saveCache(); }
  setSync('ok');
  if (conf.size && !confSnooze) setTimeout(openConflicts, 300);
  if (needPull) {
    needPull = false;
    lastSig = '';
    lastPullAt = 0;
    setTimeout(() => loadAll(true), 300);
  }
  return true;
}

function ping() {
  if ($('app').hidden || Date.now() - lastPing < 60000) return;
  lastPing = Date.now();
  Api.session().catch(() => {});
}

function pctOf(r) {
  const c = payOf(r.type, r.date);
  if (c.mode !== 'pct') return r.pct === '' || r.pct == null ? '' : r.pct;
  return (Number(r.students) || 0) > c.moreThan ? c.fullPct : c.partialPct;
}

const isEvent = r => payOf(r.type, r.date).mode === 'manual';
function calcSalary(r) {
  const c = payOf(r.type, r.date);
  if (isTrialCfg(c)) return trialPay(c, r.students, r.cancel);
  if (c.mode === 'manual') return Number(r.salary) > 0 ? Number(r.salary) : Number(c.default) || 0;
  const hours = stOf(r.start, r.end);
  const k = ranksAt(r.date).find(x => x.rank === rankAt(r.date) && x.type === r.type);
  if (!k) return 0;
  if (k.flat) return k.rate;
  if (c.mode === 'pct') return Math.round(k.rate * hours * (pctOf(r) / 100));
  if (k.usePct) return Math.round(k.rate * hours * ((r.pct === '' || r.pct == null ? 100 : Number(r.pct)) / 100));
  return Math.round(k.rate * hours);
}

function salaryFor(r, old) {
  // Chưa tải được công thức (mất mạng, cache cũ): giữ nguyên lương đã lưu
  if (!PAY_RULES.length && old && typeKey(r.type) !== 'FIXED') return old.salary;
  if (isEvent(r)) return calcSalary(r);
  const same = old && old.salary > 0 && !isTrial(r.type) &&
    ['date', 'type', 'start', 'end'].every(k => String(old[k] ?? '') === String(r[k] ?? '')) &&
    (Number(old.students) || 0) === (Number(r.students) || 0) && !!old.cancel === !!r.cancel;
  return same ? old.salary : calcSalary(r);
}

function repairSalaries() {
  if (queue.length || !PAY_RULES.length) return 0;
  const stale = rows.filter(r => !rej[r.id] && !conf.has(r.id) &&
    (isTrial(r.type) ? r.salary !== calcSalary(r) : !(r.salary > 0) && calcSalary(r) > 0));
  stale.forEach(r => { r.salary = calcSalary(r); });
  chunk(stale, 100).forEach(c => enqueue({ k: 'save', rows: c.map(wire) }));
  if (stale.length) toast('Đã tính lại lương ' + stale.length + ' ca theo bảng đơn giá hiện hành', { ms: 5000 });
  return stale.length;
}

const wire = r => ({ id: r.id, updatedAt: r.updatedAt || '', date: r.date, type: r.type, bu: r.bu, shift: r.shift, start: r.start, end: r.end, salary: r.salary, link: r.link, pct: r.pct, note: r.note, students: r.students, classCode: r.classCode || '', checkouts: r.checkouts || [], cancel: !!r.cancel, check: !!r.check });

let needPull = false;
function applySaveResult(out) {
  if (!out || typeof out !== 'object') return;
  const st = out.stamps || {};
  Object.keys(st).forEach(id => {
    const r = findRow(id);
    if (r) r.updatedAt = st[id];
    if (id === editId) editBase = st[id];
    queue.forEach(o => { if (o.k === 'save') o.rows.forEach(x => { if (x.id === id) x.updatedAt = st[id]; }); });
  });
  const cl = out.conflicts || [], dup = (out.skipped || []).length;
  let lost = 0;
  cl.forEach(c => { const id = c && typeof c === 'object' ? c.id : c; if (id != null && id !== '') { conf.add(String(id)); lost++; } });
  if (lost) { confSnooze = false; saveFlags(); paintRowStates(); }
  const unk = cl.length - lost;
  if (unk || dup) needPull = true;
  const parts = [];
  if (lost) parts.push(lost + ' ca bị sửa ở nơi khác, cần bạn chọn bản giữ');
  if (unk) parts.push(unk + ' ca đã bị thay đổi ở nơi khác');
  if (dup) parts.push(dup + ' ca bị trùng với ca đã có');
  if (parts.length) toast('Chưa lưu: ' + parts.join(', ') + (needPull ? '. Đang tải lại dữ liệu' : ''), { kind: 'err', ms: 6000 });
}

async function pull() {
  setSync('busy');
  try {
    const d = await Api.bootstrap('');
    if (d.uid && d.uid !== UID) {
      gotoLogin('expired');
      throw new Api.ApiError('Phiên thuộc tài khoản khác', 'SESSION_EXPIRED', 401);
    }
    const sig = JSON.stringify([d.rows, d.ranks, d.cfg, d.bus, d.shifts, d.keys, d.types, d.rankVersions, d.links, d.payRules]);
    lastPullAt = lastSyncAt = Date.now();
    lsSet(uk('gv_pulled'), String(lastPullAt));
    flushShifts();
    if (sig === lastSig && !queue.length) { setSync('ok'); return true; }
    if (!queue.length) {
      lastSig = sig;
      const keep = rows.filter(r => conf.has(r.id) || rej[r.id]);
      rows = (d.rows || []).filter(r => !hiding.has(r.id));
      putLocal(keep);
      pruneFlags();
    }
    ranks = d.ranks || [];
    rankVers = d.rankVersions || [];
    cfg = d.cfg || {};
    cfgReady = true;
    BUS = d.bus || [];
    LINKS = d.links || [];
    shifts = withLocalShifts(d.shifts);
    setRules(d.types);
    setPayRules(d.payRules);
    KEYS = d.keys || {};
    const fixed = repairSalaries();
    saveCache();
    renderAll();
    setSync('ok');
    if (fixed) flush();
    return true;
  } catch (e) {
    if (e.code !== 'SESSION_EXPIRED') setSync(navigator.onLine ? 'err' : 'off');
    throw e;
  }
}

let loading = null;
let reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload';
function loadAll(force = false) {
  if (reloaded) { force = true; reloaded = false; }
  if (!rows.length && loadCache()) renderAll();
  if (!force && rows.length && !queue.length && (cfgReady || document.body.dataset.page !== 'profile') && Date.now() - lastPullAt < 30000) { setSync('ok'); return Promise.resolve(); }
  if (loading) return loading;
  loading = (async () => {
    try {
      await flush();
      if (!queue.length) {
        try { await pull(); }
        catch (e1) {
          if (rows.length && e1.status >= 500 && navigator.onLine) { await new Promise(r => setTimeout(r, 1500)); await pull(); }
          else throw e1;
        }
      }
    } catch (e) {
      if (e.code !== 'SESSION_EXPIRED') toast((rows.length ? 'Đang hiển thị dữ liệu đã lưu · ' : 'Lỗi tải dữ liệu: ') + e.message);
    } finally {
      loading = null;
    }
  })();
  return loading;
}

function putLocal(list) {
  list.forEach(r => {
    const i = rows.findIndex(x => x.id === r.id);
    if (i >= 0) rows[i] = r;
    else rows.push(r);
  });
}
function dropLocal(ids) {
  rows = rows.filter(r => !ids.includes(r.id));
  ids.forEach(id => { sel.delete(id); conf.delete(id); delete rej[id]; });
  saveFlags();
}

function commitRows(list, msg) {
  list.forEach(r => { delete rej[r.id]; });
  saveFlags();
  putLocal(list);
  chunk(list, 100).forEach(c => enqueue({ k: 'save', rows: c.map(wire) }));
  saveCache();
  rcRefresh();
  renderAll();
  if (msg) { Sfx.play('save'); toast(msg); }
  flush().catch(() => {});
}

function setChecked(ids, value) {
  const list = ids.map(findRow).filter(Boolean).map(r => ({ ...r, check: value }));
  if (list.length) { commitRows(list); Sfx.play(value ? 'check' : 'tap'); }
}

function deleteRows(list) {
  if (!list.length) return;
  const ids = list.map(r => r.id);
  ids.forEach(id => hiding.add(id));
  dropLocal(ids);
  saveCache();
  lsSet(PDEL_KEY, JSON.stringify(ids));
  rcRefresh();
  renderAll();
  Sfx.play('del');
  toast(list.length > 1 ? 'Đã xóa ' + list.length + ' ca' : 'Đã xóa ca', {
    label: 'Hoàn tác',
    ms: 6000,
    onAction: () => {
      pdelDone(ids);
      ids.forEach(id => hiding.delete(id));
      putLocal(list);
      saveCache();
      rcRefresh();
      renderAll();
    },
    onEnd: () => {
      ids.forEach(id => hiding.delete(id));
      chunk(ids, 100).forEach(c => enqueue({ k: 'remove', ids: c }));
      pdelDone(ids);
      flush();
    }
  });
}

async function saveHist(h, msg) {
  if (!navigator.onLine) return toast('Đang offline');
  const k = toast.load('Đang lưu...');
  const payload = { rankHistory: JSON.stringify(h), rank: rankIn(h, today()) };
  const prev = { rankHistory: cfg.rankHistory || '', rank: cfg.rank || '' };
  try {
    await Api.saveProfile(payload);
    const p = await Api.getProfile();
    if ((p.rankHistory || '') !== payload.rankHistory || (p.rank || '') !== payload.rank) {
      try { await Api.saveProfile(prev); } catch {}
      throw new Error('Máy chủ chưa lưu đủ thông tin rank, đã hoàn về bản cũ');
    }
    cfg = { ...cfg, ...payload };
    const fixed = repairSalaries();
    saveCache();
    renderAll();
    toast(msg);
    if (fixed) flush();
  } catch (e) {
    if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message);
    else toast.settle(k, '');
  }
}

async function applyRank() {
  const rank = $('rkSel').value, from = $('rkFrom').value;
  if (!rank || !from) return toast('Chọn rank và ngày hiệu lực');
  let h = parseHist();
  if (!h.length && cfg.rank && from > SEED_FROM) h = [{ from: SEED_FROM, rank: cfg.rank }];
  h = h.filter(x => x.from !== from).concat({ from, rank }).sort((a, b) => a.from.localeCompare(b.from));
  await saveHist(h, 'Rank ' + rank + ' có hiệu lực từ ' + fmtFull(from));
  rkPick = ''; rkFromPick = '';
  if (cur === 'profile') renderAll();
}

async function saveCfg() {
  if (!pfOpen()) return;
  const c = {};
  document.querySelectorAll('#view [data-k]').forEach(i => {
    const v = i.value.trim();
    if (v !== String(cfg[i.dataset.k] || '').trim()) c[i.dataset.k] = v;
  });
  if (!Object.keys(c).length) return;

  let newCode = '';
  if ('username' in c) {
    c.username = c.username.toLowerCase();
    if (c.username !== UID) {
      newCode = c.username;
      if (!/^[a-z0-9._-]{3,30}$/.test(newCode)) return toast('Username gồm 3 đến 30 ký tự: chữ thường, số, dấu chấm, gạch dưới hoặc gạch ngang', { kind: 'err' });
      if (!navigator.onLine) return toast('Đang offline');
      if (queue.length) return toast('Còn ca chưa đồng bộ, hãy đợi đồng bộ xong rồi đổi', { kind: 'err' });
      if (!pfPin && !(await askPin())) return;
      if (!(await showConfirm('Đổi username cũng là đổi mã đăng nhập. Từ lần sau hãy đăng nhập bằng "' + newCode + '". Tiếp tục?', 'Đổi mã đăng nhập'))) return;
    }
  }

  const k = toast.load('Đang lưu...');
  try {
    const oldName = cfg.username || '';
    await Api.saveProfile(c);
    if (newCode) {
      try { await Api.changeCode(pfPin, newCode); }
      catch (e) { try { await Api.saveProfile({ username: oldName }); } catch {} throw e; }
      Auth.login(newCode);
      markSeen();
      location.replace('profile.html');
      return;
    }
    cfg = { ...cfg, ...c };
    Object.keys(c).forEach(k => { delete cfgDraft[k]; });
    saveDraft();
    saveCache();
    toast('Đã lưu hồ sơ');
    renderAll();
  } catch (e) {
    if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message);
    else toast.settle(k, '');
  }
}

let cur = 'home', month = ymOf(new Date()), calSel = today(), rcYm = month;
let selMode = false;
const sel = new Set();
const flt = { q: '', type: '', st: '', bu: '', nolink: false, diff: false, all: false };
const fltCount = () => (flt.all ? 1 : 0) + (flt.bu ? 1 : 0) + (flt.nolink ? 1 : 0) + (flt.diff ? 1 : 0) + (flt.type ? 1 : 0) + (flt.st ? 1 : 0);
const resetFlt = () => Object.assign(flt, { q: '', type: '', st: '', bu: '', nolink: false, diff: false, all: false });
const saveNav = () => { try { sessionStorage.setItem(NAV_KEY, JSON.stringify({ cur, month, calSel, rcYm, flt })); } catch {} };
let editId = null, editBase = '', formType = '', repeatDows = new Set();
const RC_KEY = uk('gv_rctext');
const rcSave = () => { try { if (hrText) sessionStorage.setItem(RC_KEY, hrText); else sessionStorage.removeItem(RC_KEY); } catch {} };
let rcRestored = false;
let hrText = '', rcTps = [], rcFilter = '', rcResult = [], lastViewKey = '', lpT = 0, lpFired = false, booting = false;
const skBlock = (h, w = '100%') => `<div class="sk" style="height:${h}px;width:${w}"></div>`;
const skeleton = () => '<div class="col-a">' + skBlock(40) + skBlock(138) + skBlock(76) + '</div><div class="col-b">' + skBlock(38) + '<div class="sk-list">' + Array.from({ length: 6 }, () => skBlock(56)).join('') + '</div></div>';
const TITLES = { home: 'Tổng quan', cal: 'Lịch', recon: 'Đối soát', profile: 'Hồ sơ & Rank', lop: 'Lớp', oh: 'OH', quick: 'Chức năng nhanh' };
const SUB = {};
(function restoreNav() {
  try {
    const n = JSON.parse(sessionStorage.getItem(NAV_KEY) || 'null');
    if (!n || typeof n !== 'object') return;
    if (typeof n.cur === 'string' && n.cur in TITLES) cur = n.cur;
    if (/^\d{4}-\d{2}$/.test(n.month)) month = n.month;
    if (/^\d{4}-\d{2}-\d{2}$/.test(n.calSel)) calSel = n.calSel;
    if (/^\d{4}-\d{2}$/.test(n.rcYm)) rcYm = n.rcYm;
    if (n.flt && typeof n.flt === 'object') {
      ['q', 'type', 'st', 'bu'].forEach(k => { if (typeof n.flt[k] === 'string') flt[k] = n.flt[k]; });
      ['nolink', 'diff', 'all'].forEach(k => { flt[k] = n.flt[k] === true; });
      if (!['', 'da', 'chua'].includes(flt.st)) flt.st = '';
    }
  } catch {}
})();
let openAddOnBoot = false;
let findOnBoot = false;
const bootAdd = () => {
  if (openAddOnBoot) { openAddOnBoot = false; setTimeout(() => openForm(), 150); }
  if (findOnBoot) { findOnBoot = false; setTimeout(() => { const q = $('q'); if (q) { q.focus(); q.select(); } }, 150); }
};
(function hashNav() {
  const h = location.hash.slice(1) === 'up' ? 'cal' : location.hash.slice(1);
  if (Object.hasOwn(TITLES, h)) {
    cur = h;
    history.replaceState(null, '', location.pathname + location.search);
  } else if (h === 'add') {
    openAddOnBoot = true;
    history.replaceState(null, '', location.pathname + location.search);
  } else if (h === 'find') {
    findOnBoot = true;
    history.replaceState(null, '', location.pathname + location.search);
  }
})();
(function pageNav() {
  const pg = document.body.dataset.page;
  if (pg && Object.hasOwn(TITLES, pg)) cur = pg;
})();
const SPA_TABS = ['home', 'cal', 'profile', 'recon', 'lop', 'oh', 'quick'];
const PAGE_TITLE = { home: 'Bảng Công Giáo Viên', cal: 'Lịch · Bảng Công Giáo Viên', recon: 'Đối soát · Bảng Công Giáo Viên', profile: 'Hồ sơ · Bảng Công Giáo Viên', lop: 'Lớp · Bảng Công Giáo Viên', oh: 'Office Hour · Bảng Công Giáo Viên', quick: 'Chức năng nhanh · Bảng Công Giáo Viên' };
const goPage = tab => {
  if (SPA_TABS.includes(tab)) { if (tab !== cur) go(tab); return; }
  saveNav();
  document.documentElement.classList.add('is-busy');
  return leaveTo(PAGE[tab]);
};
try { history.replaceState({ tab: cur }, '', PAGE[cur] || location.pathname); } catch {}
const stKey = r => (r.check ? 'da' : 'chua');
const monthRows = () => rows.filter(r => r.date.startsWith(month));
const baseRows = () => monthRows().filter(r => r.date <= today());
const sumSal = l => l.reduce((s, r) => s + (r.salary || 0), 0);
const sumSt = l => l.reduce((s, r) => s + stOf(r.start, r.end), 0);

const foldS = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const qWords = () => foldS(flt.q).split(/\s+/).filter(Boolean);
const coHay = x => foldS([x.candidate, x.course, x.consultant, x.note, x.link, x.title, x.crm, x.status, x.stuClass, x.lesson].join(' '));
function coHits(r) {
  const words = qWords();
  if (!words.length || r.cancel) return '';
  return (r.checkouts || []).map((x, i) => (x && words.some(w => coHay(x).includes(w))
    ? 'HV ' + (i + 1) + ': ' + [x.candidate, x.course, x.consultant && 'TV ' + x.consultant, x.done && 'Done'].filter(Boolean).join(' · ') : '')).filter(Boolean).join(' | ');
}
function basicOk(r, skipSt) {
  if (flt.type && r.type !== flt.type) return false;
  if (!skipSt && flt.st && stKey(r) !== flt.st) return false;
  if (flt.bu && r.bu !== flt.bu) return false;
  if (flt.nolink && (r.link || r.cancel)) return false;
  if (flt.diff) { const e = calcSalary(r); if (!(e && e !== r.salary)) return false; }
  const words = qWords();
  if (words.length) {
    const hay = foldS([r.date, fmtFull(r.date), r.type, kindVi(r), ohOf(r), r.bu, r.shift, r.classCode, r.note, r.link, r.start, r.end].join(' '))
      + ' ' + (r.checkouts || []).filter(Boolean).map(coHay).join(' ');
    if (!words.every(w => hay.includes(w))) return false;
  }
  return true;
}

function syncTypes() {
  const seen = new Set();
  TYPES = [...allRanks().map(r => r.type), ...rows.map(r => r.type), 'FIXED', ...PAY_RULES.map(r => r.type).filter(t => isTrial(t) || payOf(t).mode === 'manual')]
    .filter(t => t && !seen.has(typeKey(t)) && seen.add(typeKey(t)));
}

let openedId = '';
try { openedId = sessionStorage.getItem('gv_open') || ''; } catch {}
const isOpened = r => openedId && openedId === r.id && !r.check;
function markOpened(id) {
  openedId = id || '';
  try { sessionStorage.setItem('gv_open', openedId); } catch {}
  document.querySelectorAll('#view .it.opened, #view .rw.opened').forEach(x => x.classList.remove('opened'));
  if (id) document.querySelectorAll('#view [data-id="' + CSS.escape(id) + '"]').forEach(x => x.classList.add('opened'));
}
const coStat = r => {
  const n = Number(r.students) || 0, co = n ? (r.checkouts || []).slice(0, n) : [];
  const l = co.filter(x => x && (x.link || x.tps)).length, p = co.filter(x => x && x.status === 'PASSED').length;
  return isTrial(r.type) && n && (l || p) ? [l ? 'Checkout ' + l + '/' + n : '', p ? 'Passed ' + p + '/' + n : ''].filter(Boolean).join(' · ') : '';
};

function item(r) {
  const url = safeUrl(r.link);
  const fut = r.date > today();
  const exp = calcSalary(r);
  const warn = '';
  const shiftTxt = r.shift && r.shift.replace(/\s/g, '') !== (r.start || '') + '-' + (r.end || '') ? r.shift : '';
  const sub = [shiftTxt, r.classCode, r.students ? r.students + ' HV' : '', coStat(r)].filter(Boolean).join(' · ');
  return `<div class="it${r.cancel ? ' is-cancel' : ''}${sel.has(r.id) ? ' picked' : ''}${isOpened(r) ? ' opened' : ''}" data-id="${esc(r.id)}" style="--th:${hue(r.type)}">
    <span class="pick-box" role="checkbox" aria-checked="${sel.has(r.id)}" aria-label="Chọn ca">${ico('check')}</span>
    <div class="it-time"><b>${esc(r.start) || '—'}</b><span>${esc(r.end)}</span></div>
    <div class="it-body">
      <div class="it-top"><span class="tag">${esc(r.type)}</span>${r.cancel ? '<span class="tag cancel">Cancel</span>' : ''}${fut ? '<span class="tag fut">Sắp tới</span>' : ''}${isOpened(r) ? '<span class="tag opened-tag">Vừa mở LMS</span>' : ''}<span class="it-bu">${esc(r.bu)}</span></div>
      ${sub ? `<div class="it-sub">${esc(sub)}</div>` : ''}
      ${lopA(r) ? `<div class="it-sub">${lopA(r)}</div>` : ''}
      ${r.note ? `<div class="it-note">${esc(r.note)}</div>` : ''}
      ${rsHtml(r.id)}
    </div>
    <div class="it-side"><b>${mny(r.salary)}${warn}</b>${selMode ? '' : `<button type="button" class="chk${r.check ? ' on' : ''}" data-act="chk" aria-label="Check">${ico('check')}</button>`}</div>
  </div>`;
}

function cvShift(r) {
  const url = safeUrl(r.link), fut = r.date > today();
  const exp = calcSalary(r);
  const warn = '';
  const shiftTxt = r.shift && r.shift.replace(/\s/g, '') !== (r.start || '') + '-' + (r.end || '') ? r.shift : '';
  const f = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '');
  const cls = [esc(r.classCode || ''), lopA(r)].filter(Boolean).join(' ');
  const grid = f('Lớp / OH', cls) + f('Học viên', r.students ? esc(r.students) + ' HV' : '') + f('Cơ sở', esc(r.bu)) + f('Ca', esc(shiftTxt)) + f('Checkout', esc(coStat(r) || ''));
  return `<div class="rw cv-sh${r.cancel ? ' is-cancel' : ''}${sel.has(r.id) ? ' picked' : ''}${isOpened(r) ? ' opened' : ''}" data-id="${esc(r.id)}" style="--th:${hue(r.type)}">
    <div class="cv-sh-h"><span class="pick-box" role="checkbox" aria-checked="${sel.has(r.id)}" aria-label="Chọn ca">${ico('check')}</span>
      <span class="cv-sh-t"><b>${esc(r.start) || '—'}</b>${r.end ? '<em>– ' + esc(r.end) + '</em>' : ''}</span>
      <span class="tag">${esc(r.type)}</span>${r.cancel ? '<span class="tag cancel">Cancel</span>' : ''}${fut ? '<span class="tag fut">Sắp tới</span>' : ''}${isOpened(r) ? '<span class="tag opened-tag">Vừa mở LMS</span>' : ''}
      <span class="cv-sh-s"><b>${mny(r.salary)}${warn}</b>${selMode ? '' : `<button type="button" class="chk${r.check ? ' on' : ''}" data-act="chk" aria-label="Check">${ico('check')}</button>`}</span></div>
    ${grid ? `<dl class="cv-sh-g">${grid}</dl>` : ''}
    ${r.note ? `<div class="cv-sh-n">${esc(r.note)}</div>` : ''}
    ${rsHtml(r.id)}
  </div>`;
}

function dayGroups(list, big = false) {
  const by = {};
  const t = today();
  list.forEach(r => (by[r.date] = by[r.date] || []).push(r));
  return Object.keys(by).map(d => `<div class="day"><div class="day-h"><b>${fmtDate(d)}</b>${d === t ? '<span class="today-tag">Hôm nay</span>' : ''}<span class="sum">${by[d].length} ca · ${mny(sumSal(by[d]))}</span></div><div class="day-items">${by[d].map(item).join('')}</div></div>`).join('');
}

function periodBar(label, opts = {}) {
  return `<div class="period"><button class="nav" data-act="prev" aria-label="Trước">${ico('back')}</button>`
    + (opts.pick === false ? `<div class="pm">${label}</div>` : `<button class="pm" data-act="pickMonth">${label}${ico('caret')}</button>`)
    + `<button class="nav" data-act="next" aria-label="Sau">${ico('chev')}</button><button class="today" data-act="goToday">${opts.today || 'Hôm nay'}</button></div>`;
}

const nthWeekdayIn = (iso, ym) => {
  const d = parseYmd(iso), [y, m] = ym.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const day = 1 + (d.getDay() - first.getDay() + 7) % 7 + Math.floor((d.getDate() - 1) / 7) * 7;
  return day <= new Date(y, m, 0).getDate() ? ym + '-' + pad(day) : '';
};
const prevMonthPlan = () => rows.filter(r => r.date.startsWith(stepMonth(month, -1))).map(r => ({ r, date: nthWeekdayIn(r.date, month) })).filter(x => x.date);

async function copyPrevMonth() {
  const plan = prevMonthPlan();
  if (!plan.length) return;
  if (!(await showConfirm('Sao chép ' + plan.length + ' ca từ ' + monthLabel(stepMonth(month, -1)).toLowerCase() + ' sang ' + monthLabel(month).toLowerCase() + '?', 'Sao chép tháng trước'))) return;
  const out = plan.map(({ r, date }) => {
    const n = { ...r, id: newId(), date, cancel: false, check: false };
    n.pct = pctOf(n);
    n.salary = calcSalary(n);
    return n;
  });
  const bad = out.filter(r => missingOf(r).length);
  if (bad.length) return toast(bad.length + ' ca thiếu thông tin bắt buộc, hãy bổ sung ca gốc trước', { ms: 5000 });
  commitRows(out, 'Đã sao chép ' + out.length + ' ca');
}

function emptyHtml() {
  if (flt.q.trim() || flt.type || flt.st || fltCount()) return '<div class="empty"><b>Không có ca khớp</b><button type="button" class="btn" data-act="fltClear">Xóa lọc</button></div>';
  const plan = prevMonthPlan();
  return `<div class="empty"><b>Chưa có ca</b><button type="button" class="btn primary" data-act="add">Thêm ca</button>${plan.length ? '<button type="button" class="btn" data-act="copyPrev">Sao chép tháng trước</button>' : ''}</div>`;
}

const leftTxt = (ms, date) => {
  const m = Math.round(ms / 60000);
  if (m < 60) return 'Còn ' + m + ' phút';
  if (m < 1440) return 'Còn ' + Math.floor(m / 60) + ' giờ' + (m % 60 ? ' ' + (m % 60) + ' phút' : '');
  const d = date ? daysBetween(today(), date) : Math.floor(m / 1440);
  return d <= 0 ? 'Hôm nay' : d === 1 ? 'Ngày mai' : 'Còn ' + d + ' ngày';
};

let nxIdx = 0;
function fillNext() {
  const el = $('nx');
  if (!el) return;
  const now = new Date();
  const st = r => new Date(r.date + 'T' + r.start + ':00');
  const en = r => new Date(r.date + 'T' + (r.end || r.start) + ':00');
  const list = rows.filter(r => !r.cancel && r.start && en(r) > now).sort((x, y) => st(x) - st(y));
  if (!list.length) { el.hidden = true; return; }
  nxIdx = Math.max(0, Math.min(nxIdx, list.length - 1));
  const nxt = list[nxIdx], when = st(nxt) - now;
  const live = when <= 0;
  el.hidden = false;
  const url = safeUrl(nxt.link);
  const tag = live ? 'Đang diễn ra' : (nxIdx === 0 ? 'Ca tiếp theo' : 'Ca sắp tới');
  const nav = list.length > 1
    ? `<div class="nx-nav"><button type="button" class="nx-arr" data-act="nxPrev" aria-label="Ca trước"${nxIdx === 0 ? ' disabled' : ''}>‹</button><span>${nxIdx + 1}/${list.length}</span><button type="button" class="nx-arr" data-act="nxNext" aria-label="Ca sau"${nxIdx === list.length - 1 ? ' disabled' : ''}>›</button></div>` : '';
  el.innerHTML = `<div class="nx-l"><span class="nx-tag">${tag}</span><span class="nx-t">${esc(nxt.start)} – ${esc(nxt.end)}</span><span class="nx-m">${fmtDate(nxt.date)}${nxt.bu ? ' · ' + esc(nxt.bu) : ''}${nxt.type ? ' · ' + esc(nxt.type) : ''}</span></div>`
    + `<div class="nx-r"><span class="nx-left">${live ? 'Đang trực' : leftTxt(when, nxt.date)}</span><b>${mny(nxt.salary)}</b>${url ? `<a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">Mở LMS</a>` : ''}${nav}</div>`;
}

const kindOf = r => (isEvent(r) ? 'EVENT' : ['TA', 'LEC', 'SUPPLY', 'JUDGE'].includes(String(r.type).toUpperCase()) ? 'CLASS' : 'OFFICE_HOURS');
const kindVi = r => ({ CLASS: 'Class', EVENT: 'Event' }[kindOf(r)] || 'Office hour');
const roleOf = r => (isTrial(r.type) || isMk(r.type) ? typeKey(r.type).charAt(0) + typeKey(r.type).slice(1).toLowerCase() : r.type);
const ohOf = r => r.classCode || (isTrial(r.type) ? payOf(r.type).label || r.type : '—');
const congOf = r => String(Math.round(stOf(r.start, r.end) * 10) / 10).replace('.', ',');
const byTps = (a, b) => b.date.localeCompare(a.date) || (b.start || '').localeCompare(a.start || '');

function lopA(r, cls = '') {
  if (isTrial(r.type) || isMk(r.type)) return `<a class="${cls}" href="oh.html?id=${encodeURIComponent(r.id)}" data-oh-go="${esc(r.id)}">OH →</a>`;
  const code = Lop.codeOf(r);
  if (code === null) return '';
  const label = 'Lớp →';
  return code
    ? `<a class="${cls}" href="lop.html?code=${encodeURIComponent(code)}" data-lop="${esc(r.id)}">${label}</a>`
    : `<a class="${cls}" href="#" data-nocode>${label}</a>`;
}
document.addEventListener('click', e => {
  if (!e.target.closest?.('[data-nocode]')) return;
  e.preventDefault();
  e.stopPropagation();
  toast('Ca này chưa có mã lớp. Mở ca và nhập mã lớp trước.', { kind: 'err' });
}, true);

document.addEventListener('click', e => {
  const a = e.target.closest?.('a[data-oh-go]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const r = findRow(a.dataset.ohGo);
  if (!r) return;
  e.preventDefault();
  e.stopPropagation();
  $('infoDlg')?.close();
  OH.focus(r);
  goPage('oh');
}, true);

function tRow(r) {
  const url = safeUrl(r.link);
  const exp = calcSalary(r);
  const warn = '';
  return `<tr class="rw${r.cancel ? ' is-cancel' : ''}${sel.has(r.id) ? ' picked' : ''}${isOpened(r) ? ' opened' : ''}" data-id="${esc(r.id)}">`
    + `<td class="c ic-c"><span class="pick-box" role="checkbox" aria-checked="${sel.has(r.id)}" aria-label="Chọn ca">${ico('check')}</span></td>`
    + `<td class="tm">${esc(r.start) || '—'} ${fmtFull(r.date)}${rsHtml(r.id)}</td>`
    + `<td>${kindVi(r)}</td><td>${esc(roleOf(r))}</td>`
    + `<td>${esc(ohOf(r))}${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener">LMS ↗</a>` : ''} ${lopA(r)}${coStat(r) ? `<small class="rw-note">${esc(coStat(r))}</small>` : ''}${r.note ? `<small class="rw-note">${esc(r.note)}</small>` : ''}${coHits(r) ? `<small class="rw-note"><b>${esc(coHits(r))}</b></small>` : ''}</td>`
    + `<td>${esc(r.bu) || '—'}</td><td class="c">${r.cancel ? 0 : Number(r.students) || 0}</td><td class="c">${congOf(r)}</td>`
    + `<td class="sal">${mny(r.salary)}${warn}</td>`
    + `<td class="c"><button type="button" class="st-pill ${r.check ? 'ok' : 'no'}" data-act="chk" aria-pressed="${r.check ? 'true' : 'false'}">${r.check ? 'Đã check' : 'Chưa check'}</button>${r.cancel ? ' <span class="tag cancel">Cancel</span>' : ''}</td></tr>`;
}

document.addEventListener('click', e => {
  const a = e.target.closest?.('a[data-lop]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const r = findRow(a.dataset.lop);
  if (!r) return;
  e.preventDefault();
  e.stopPropagation();
  $('infoDlg')?.close();
  Lop.focus(r);
  goPage('lop');
}, true);

function qvHtml(r) {
  const n = r.cancel ? 0 : Number(r.students) || 0, mk = isMk(r.type), url = safeUrl(r.link);
  const facts = [['Giờ', (r.start || '—') + (r.end ? ' – ' + r.end : '') + ' (' + congOf(r) + ' giờ)'], ['Cơ sở', r.bu || '—'], ['Mã lớp', r.classCode]].filter(x => x[1]);
  const list = mk || isTrial(r.type) ? Array.from({ length: n }, (_, i) => (r.checkouts || [])[i] || {}) : [];
  const people = list.map((x, i) => {
    const sub = mk ? [x.stuClass && 'Lớp ' + x.stuClass, x.lesson && 'Bù ' + x.lesson] : [x.course, x.consultant && 'TV ' + x.consultant];
    const pill = mk ? '' : `<em class="${x.status === 'PASSED' ? 'ok' : ''}">${esc(x.status || 'WAITING')}</em>`;
    return `<li><div><b>${esc(x.candidate || 'HV ' + (i + 1))}</b><span>${esc(sub.filter(Boolean).join(' · '))}</span></div>${pill}</li>`;
  }).join('');
  return `<div class="qv"><div class="qv-top"><span class="tag" style="--th:${hue(r.type)}">${esc(r.type)}</span><span>${esc(kindVi(r))}</span><span class="qv-st${r.cancel ? ' off' : r.check ? ' ok' : ''}">${r.cancel ? 'Cancel' : r.check ? 'Đã check' : 'Chưa check'}</span></div>
    <h3>${esc(fmtFull(r.date))}</h3>
    <div class="qv-facts">${facts.map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>
    ${list.length ? `<h4>${mk ? 'Học viên học bù' : 'Checkout'} <small>${mk ? '' : esc(coStat(r))}</small></h4><ul class="qv-hv">${people}</ul>` : `<p class="qv-n">${n} học viên</p>`}
    ${r.note ? `<p class="qv-note">${esc(r.note)}</p>` : ''}
    <div class="qv-act">${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Mở LMS ↗</a>` : ''}${lopA(r, 'btn')}<button type="button" class="btn" data-qv="chk">${r.check ? 'Bỏ check' : 'Check ca'}</button><button type="button" class="btn primary" data-qv="edit">Sửa ca</button></div></div>`;
}

function showRowInfo(id) {
  if (!findRow(id)) return;
  let d = $('infoDlg');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'infoDlg';
    d.className = 'sheet';
    d.setAttribute('aria-labelledby', 'infoTitle');
    d.innerHTML = '<div class="sh-head"><h2 id="infoTitle">Thông tin ca</h2><button type="button" class="icon-btn" id="infoClose" aria-label="Đóng"></button></div><div class="sh-body" id="infoBody"></div>';
    document.body.appendChild(d);
    $('infoClose').innerHTML = ico('close');
    $('infoClose').onclick = () => d.close();
  }
  const paint = () => { const r = findRow(id); if (r) $('infoBody').innerHTML = qvHtml(r); else d.close(); };
  $('infoBody').onclick = e => {
    const b = e.target.closest('[data-qv]'), r = findRow(id);
    if (!b || !r) return;
    if (b.dataset.qv === 'chk') setChecked([r.id], !r.check);
    else { d.close(); return openForm(id); }
    paint();
  };
  paint();
  d.showModal();
}

let upOpen = false;
const narrowMq = matchMedia('(max-width:700px)');
narrowMq.addEventListener('change', () => { if (cur === 'home') renderAll(); });
function listHtml(list) {
  if (!narrowMq.matches) return tableHtml(list);
  const LIM = 300, by = {};
  list.slice(0, LIM).forEach(r => (by[r.date] = by[r.date] || []).push(r));
  return '<div class="up-days">' + Object.keys(by).map(d => upDayCard(d, by[d])).join('') + '</div>'
    + (list.length > LIM ? `<p class="hint more">Hiển thị ${LIM}/${list.length} ca · thu hẹp bộ lọc để xem thêm.</p>` : '');
}
function tableHtml(list) {
  const LIM = 300;
  return '<table class="tps-tbl"><thead><tr><th class="ic-c"></th><th>Thời gian</th><th>Loại</th><th>Vai trò</th><th>Class/OH</th><th>Cơ sở</th><th class="c">Học viên</th><th class="c">Công</th><th>Lương</th><th class="c">Trạng thái</th></tr></thead><tbody>'
    + list.slice(0, LIM).map(tRow).join('') + '</tbody></table>'
    + (list.length > LIM ? `<p class="hint more">Hiển thị ${LIM}/${list.length} ca mới nhất · thu hẹp bộ lọc để xem thêm.</p>` : '');
}

function upHtml(up) {
  if (!up.length) return '';
  const f = up[0], live = up.filter(r => !r.cancel);
  return `<div class="up-card${upOpen ? ' open' : ''}"><button type="button" class="up-h" data-act="upMore" aria-expanded="${upOpen}">`
    + `<span class="up-t">Ca sắp tới</span><span class="up-n">${up.length} ca</span>`
    + `<span class="up-s">Gần nhất: ${esc(f.start || '')} ${esc(fmtDate(f.date))}</span><b class="up-m">${mny(sumSal(live))}</b><i class="up-chev" aria-hidden="true"></i></button>`
    + (upOpen ? `<div class="tps-scroll up-body">${listHtml(up)}</div>` : '') + '</div>';
}

function statsHtml(list) {
  const ck = list.filter(r => r.check), n = list.length;
  const cls = new Set(list.map(r => r.classCode).filter(Boolean)).size;
  const oh = list.filter(r => kindOf(r) === 'OFFICE_HOURS').length;
  return `<div class="stat-strip"><div class="stat-grid"><div class="stat"><span>Tổng số</span><b>${n}</b></div>`
    + `<div class="stat ok"><span>Đã check</span><b>${ck.length}</b></div>`
    + `<div class="stat"><span>Chưa check</span><b>${n - ck.length}</b></div>`
    + `<div class="stat dim"><span>Giờ đã check</span><b class="pri">${fmtSt(sumSt(ck))}</b></div>`
    + `<div class="stat sal"><span>Lương dự tính</span><button type="button" class="eye-b" data-act="sal" aria-label="${showSal ? 'Ẩn lương' : 'Xem lương'}">${ico(showSal ? 'eye' : 'eyeOff')}</button><b class="pri">${mny(sumSal(list))}</b></div></div>`
    + `<div class="stat-sub"><div>Class: <b>${cls}</b></div><div>Office hour: <b>${oh}</b></div><div>Tỷ lệ check: <b>${n ? (ck.length / n * 100).toFixed(1).replace('.', ',') : '0,0'}%</b></div></div></div>`;
}

function fillList() {
  const el = $('hList');
  if (!el) return;
  const scope = (flt.all || flt.q.trim() ? rows : monthRows()).filter(r => basicOk(r, true));
  const all = scope.filter(r => !flt.st || stKey(r) === flt.st);
  const t = today();
  const list = all.filter(r => r.date <= t).sort(byTps);
  const up = all.filter(r => r.date > t).sort((x, y) => x.date.localeCompare(y.date) || (x.start || '').localeCompare(y.start || ''));
  $('hStats').innerHTML = statsHtml(scope);
  if ($('hUp')) $('hUp').innerHTML = upHtml(up);
  el.innerHTML = list.length ? listHtml(list) : (up.length ? '<div class="empty"><b>Chưa có ca đã diễn ra</b></div>' : emptyHtml());
}

function openSmall() {
  const w = window.open('/countdown.html?mini', 'gv_timer', 'popup,width=580,height=420,left=' + Math.max(0, screen.availWidth - 610) + ',top=80');
  if (w) w.focus(); else location.href = 'countdown.html';
}
async function openTimer() {
  if (!window.documentPictureInPicture) return openSmall();
  try {
    const w = await documentPictureInPicture.requestWindow({ width: 580, height: 400, preferInitialWindowPlacement: true });
    w.document.body.style.cssText = 'margin:0;overflow:hidden';
    const f = w.document.createElement('iframe');
    f.src = location.origin + '/countdown.html?mini'; f.allow = 'autoplay'; f.style.cssText = 'display:block;border:0;width:100vw;height:100vh';
    w.document.body.append(f);
  } catch { openSmall(); }
}
document.addEventListener('click', e => {
  const t = e.target.closest('a.ql-tile b');
  const a = t ? t.parentElement : e.target.closest('a.ql-tile');
  if (!a) return;
  fetch('/api/data', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'linkClick', uid: UID, label: a.querySelector('b').textContent }) }).catch(() => {});
}, true);

document.addEventListener('click', e => {
  const a = e.target.closest('a.ql-tile[href="countdown.html"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || matchMedia('(pointer: coarse)').matches) return;
  e.preventDefault();
  openTimer();
});

function vQuick() {
  const tile = (icon, label, url, ext) => `<a class="ql-tile" href="${esc(url)}"${ext ? ' target="_blank" rel="noopener"' : ''}><span class="ql-ic" aria-hidden="true">${esc(icon || label.trim().charAt(0).toUpperCase())}</span><b>${esc(label)}</b></a>`;
  const items = LINKS.map(x => ({ ...x, url: safeUrl(x.url) })).filter(x => x.url && x.label);
  return `<div class="ql-tiles">${tile('📚', 'Lớp của tôi', 'lop.html')}${tile('🧑‍🏫', 'Office Hour', 'oh.html')}${tile('⏳', 'Hẹn giờ', 'countdown.html')}${items.map(x => tile(x.icon, x.label, x.url, true)).join('')}</div>`;
}

function typeCard(list) {
  const by = {};
  list.filter(r => !r.cancel).forEach(r => { (by[r.type] = by[r.type] || []).push(r); });
  const ks = Object.keys(by).sort((p, q) => sumSal(by[q]) - sumSal(by[p]));
  if (!ks.length) return '';
  return `<section class="card"><div class="head"><h3>Theo loại trực</h3></div>${ks.map(k => `<div class="brk-row" style="--th:${hue(k)}"><span class="tag">${esc(k)}</span><span class="muted">${by[k].length} ca · ${fmtSt(sumSt(by[k]))} giờ</span><b>${mny(sumSal(by[k]))}</b></div>`).join('')}</section>`;
}

function fltHtml() {
  const chip = (act, v, label, on) => `<button type="button" class="chip${on ? ' on' : ''}" data-act="${act}" data-v="${esc(v)}">${esc(label)}</button>`;
  const scope = flt.all ? rows : monthRows();
  const bus = [...new Set(scope.map(r => r.bu).concat(flt.bu).filter(Boolean))];
  const types = [...new Set(scope.map(r => r.type).concat(flt.type).filter(Boolean))].sort((a, b) => TYPES.indexOf(a) - TYPES.indexOf(b));
  const nNoLink = scope.filter(r => !r.link && !r.cancel).length;
  const nDiff = scope.filter(r => { const e = calcSalary(r); return e && e !== r.salary; }).length;
  const flags = (nNoLink || flt.nolink ? chip('fflag', 'nolink', 'Thiếu link LMS · ' + nNoLink, flt.nolink) : '') + (nDiff || flt.diff ? chip('fflag', 'diff', 'Lương lệch đơn giá · ' + nDiff, flt.diff) : '');
  return `<div class="f"><span>Phạm vi</span><div class="chips">${chip('fscope', 'm', 'Tháng đang xem', !flt.all)}${chip('fscope', 'a', 'Tất cả các tháng', flt.all)}</div></div>`
    + (types.length ? `<div class="f"><span>Loại trực</span><div class="chips">${chip('fftype', '', 'Tất cả', !flt.type)}${types.map(t => chip('fftype', t, t, flt.type === t)).join('')}</div></div>` : '')
    + `<div class="f"><span>Trạng thái</span><div class="chips">${chip('ffst', '', 'Tất cả', !flt.st)}${chip('ffst', 'da', 'Đã check', flt.st === 'da')}${chip('ffst', 'chua', 'Chưa check', flt.st === 'chua')}</div></div>`
    + (bus.length ? `<div class="f"><span>Cơ sở</span><div class="chips">${chip('fbu', '', 'Tất cả', !flt.bu)}${bus.map(b => chip('fbu', b, b, flt.bu === b)).join('')}</div></div>` : '')
    + (flags ? `<div class="f"><span>Cần xử lý</span><div class="chips">${flags}</div></div>` : '')
    + fixBtn();
}
function openFlt() {
  $('fltBody').innerHTML = fltHtml();
  if (!$('fltDlg').open) $('fltDlg').showModal();
}
function refreshFlt() {
  $('fltBody').innerHTML = fltHtml();
  renderAll();
}

const noRankHtml = () => (booting || !ranks.length || rankAt(today()) ? '' : '<section class="card"><div class="head"><h3>Chưa chọn rank</h3></div><p class="hint">Chưa chọn rank: lương TA / LEC / MAKEUP đang là 0 đ.</p><button type="button" class="btn primary block" data-act="goProfile">Mở Hồ sơ</button></section>');

function monthIssues() {
  const t = today(), list = monthRows().filter(r => !r.cancel);
  const nolink = list.filter(r => !r.link).length;
  const diff = list.filter(r => { const e = calcSalary(r); return e && e !== r.salary; }).length;
  const late = list.filter(r => r.date < t && !r.check).length;
  const by = {};
  list.forEach(r => { if (r.start && r.end) (by[r.date] = by[r.date] || []).push(r); });
  const dup = [];
  Object.keys(by).sort().forEach(d => {
    const a = by[d].slice().sort((x, y) => (x.start < y.start ? -1 : 1));
    for (let i = 1; i < a.length; i++) if (a[i].start < a[i - 1].end) { dup.push(d); break; }
  });
  return { nolink, diff, late, dup };
}
function alertsHtml() {
  const s = monthIssues();
  const chips = [];
  if (s.late) chips.push(['late', 'up', s.late + ' ca đã qua chưa check']);
  if (s.diff) chips.push(['diff', 'alert', s.diff + ' ca lương lệch đơn giá']);
  if (s.nolink) chips.push(['nolink', 'info', s.nolink + ' ca thiếu link LMS']);
  if (s.dup.length) chips.push(['dup', 'alert', 'Trùng giờ ngày ' + s.dup.map(d => d.slice(8) + '/' + d.slice(5, 7)).slice(0, 3).join(', ')]);
  if (!chips.length) return '';
  return '<section class="alerts" aria-label="Cần xử lý"><b>Cần xử lý</b>'
    + chips.map(([k, ic, tx]) => `<button type="button" class="al-chip al-${k}" data-act="alr" data-v="${k}">${ico(ic)}<span>${esc(tx)}</span></button>`).join('')
    + '</section>';
}

function tsData(onlyChk, withSal) {
  const list = monthRows().filter(r => !onlyChk || r.check).sort(byDateAsc);
  const hours = r => (r.cancel ? 0 : stOf(r.start, r.end));
  const head = ['Ngày', 'Bắt đầu', 'Kết thúc', 'Giờ', 'Loại', 'Mã lớp', 'Cơ sở', 'Số HV', 'Trạng thái', 'Ghi chú'];
  const body = list.map(r => [fmtFull(r.date), r.start || '', r.end || '', fmtSt(hours(r)), r.type || '', r.classCode || '', r.bu || '', r.cancel ? 0 : Number(r.students) || 0,
    (r.check ? 'Đã check' : 'Chưa check') + (r.cancel ? ' · Cancel' : ''), r.note || '', ...(withSal ? [r.salary || 0] : [])]);
  if (withSal) head.push('Lương (đ)');
  const by = {};
  list.forEach(r => { const g = by[r.type] || (by[r.type] = { n: 0, h: 0, s: 0 }); g.n++; g.h += hours(r); g.s += r.salary || 0; });
  const sumHead = ['Loại', 'Số ca', 'Giờ', ...(withSal ? ['Lương (đ)'] : [])];
  const line = (name, g) => [name, g.n, fmtSt(g.h), ...(withSal ? [g.s] : [])];
  const sum = Object.keys(by).sort().map(k => line(k, by[k]));
  sum.push(line('Tổng cộng', { n: list.length, h: list.reduce((a, r) => a + hours(r), 0), s: sumSal(list) }));
  const info = [['Giáo viên', cfg.hoTen || UID], ['Mã', cfg.maLms || UID], ['Kỳ', monthLabel(month)], ['Phạm vi', onlyChk ? 'Chỉ ca đã check' : 'Tất cả ca'], ['Ngày xuất', fmtFull(today())]];
  return { list, head, body, sumHead, sum, info };
}
function tsCsv(d) {
  const csv = '﻿' + [...d.info, [], d.head, ...d.body, [], d.sumHead, ...d.sum].map(r => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'bang-cong-' + month + '.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast('Đã xuất ' + d.list.length + ' ca ra CSV', { kind: 'ok' });
}
function tsPrint(d, withSal) {
  const old = $('printArea');
  if (old) old.remove();
  const num = new Set([d.head.indexOf('Giờ'), d.head.indexOf('Số HV'), d.head.indexOf('Lương (đ)')]);
  const cell = (tag, v, right) => `<${tag}${right ? ' class="r"' : ''}>${esc(typeof v === 'number' ? v.toLocaleString('vi-VN') : v)}</${tag}>`;
  const table = (head, body, right) => `<table><thead><tr>${head.map((v, i) => cell('th', v, right(i))).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map((v, i) => cell('td', v, right(i))).join('')}</tr>`).join('')}</tbody></table>`;
  const a = document.createElement('div');
  a.id = 'printArea';
  a.innerHTML = `<h1>Bảng công ${esc(monthLabel(month).toLowerCase())}</h1><p>${d.info.filter(x => x[0] !== 'Kỳ').map(x => `<span><b>${esc(x[0])}:</b> ${esc(x[1])}</span>`).join('')}</p>`
    + table(d.head, d.body, i => num.has(i)) + '<h2>Tổng hợp theo loại</h2>' + table(d.sumHead, d.sum, i => i > 0)

    + '<div class="sign"><div>Giáo viên</div><div>Người xác nhận</div></div>';
  document.body.appendChild(a);
  const title = document.title;
  document.title = 'bang-cong-' + month;
  const done = () => { document.title = title; a.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}
function tsOpen() {
  let dl = $('tsDlg');
  if (!dl) {
    dl = document.createElement('dialog');
    dl.id = 'tsDlg';
    dl.className = 'sheet small';
    dl.setAttribute('aria-labelledby', 'tsTitle');
    dl.innerHTML = '<div class="sh-head"><h2 id="tsTitle"></h2></div><div class="sh-body"><p id="tsInfo"></p><label class="switch"><input type="checkbox" id="tsChk" /><i></i><span>Chỉ lấy ca đã check</span></label><label class="switch"><input type="checkbox" id="tsSal" checked /><i></i><span>Kèm cột lương</span></label></div><div class="sh-foot end"><button type="button" class="btn" id="tsNo">Đóng</button><button type="button" class="btn" id="tsCsvBtn">Tải CSV</button><button type="button" class="btn primary" id="tsPdf">In / lưu PDF</button></div>';
    document.body.appendChild(dl);
    const paint = () => { const n = tsData($('tsChk').checked, false).list.length; $('tsInfo').textContent = n ? n + ' ca sẽ được xuất.' : 'Không có ca nào để xuất.'; $('tsCsvBtn').disabled = $('tsPdf').disabled = !n; };
    const run = fn => { const sal = $('tsSal').checked, d = tsData($('tsChk').checked, sal); dl.close(); fn(d, sal); };
    $('tsChk').onchange = paint;
    $('tsNo').onclick = () => dl.close();
    $('tsCsvBtn').onclick = () => run(tsCsv);
    $('tsPdf').onclick = () => run(tsPrint);
    dl.paint = paint;
  }
  $('tsTitle').textContent = 'Bảng công ' + monthLabel(month).toLowerCase();
  dl.paint();
  dl.showModal();
}

const closeKey = () => uk('gv_close');
const closeMarks = () => { try { return JSON.parse(lsGet(closeKey()) || '{}') || {}; } catch { return {}; } };
const closeSig = () => monthRows().map(r => [r.id, r.date, r.start, r.end, r.type, r.students, r.cancel ? 1 : 0, r.salary].join(':')).sort().join('|');
function closeSteps() {
  const t = today(), all = monthRows().slice().sort(byDateAsc), live = all.filter(r => !r.cancel), s = monthIssues();
  return [
    ['Check ca đã dạy', 'ca đã qua chưa check', live.filter(r => r.date < t && !r.check)],
    ['Bổ sung link LMS', 'ca thiếu link', live.filter(r => !r.link)],
    ['Lương khớp đơn giá', 'ca lương lệch', live.filter(r => { const e = calcSalary(r); return e && e !== r.salary; })],
    ['Không trùng giờ', 'ca nằm trong ngày trùng giờ', live.filter(r => s.dup.includes(r.date))],
    ['Dạy xong cả tháng', 'ca từ hôm nay chưa check', all.filter(r => r.date >= t && !r.check && !r.cancel)]
  ];
}
function closePaint() {
  const steps = closeSteps(), n = monthRows().length, rec = n > 0 && closeMarks()[month] === closeSig();
  const left = steps.filter(x => x[2].length).length + (rec ? 0 : 1);
  const row = (ok, title, sub, extra = '') => `<div class="cl-st${ok ? ' ok' : ''}"><i>${ico(ok ? 'check' : 'alert')}</i><div><b>${title}</b><span>${sub}</span>${extra}</div></div>`;
  const item = r => `<button type="button" class="cl-it" data-cl="${esc(r.id)}"><b>${esc(fmtDate(r.date))}</b><span>${esc([r.start, r.type, r.classCode, r.bu].filter(Boolean).join(' · '))}</span>${ico('chev')}</button>`;
  $('clTitle').textContent = 'Chốt công ' + monthLabel(month).toLowerCase();
  $('clBody').innerHTML = !n ? '<p class="hint">Tháng này chưa có ca nào.</p>'
    : `<p class="cl-sum${left ? '' : ' ok'}">${left ? 'Còn ' + left + ' bước cần xử lý' : 'Đã sẵn sàng chốt công'}</p>`
      + steps.map(([title, what, list], i) => row(!list.length, title, list.length ? list.length + ' ' + what : 'Xong',
        list.length ? `<details data-i="${i}"><summary>Xem ca</summary>${list.map(item).join('')}</details>` : '')).join('')
      + row(rec, 'Đối soát với TPS', rec ? 'Bạn đã đánh dấu xong' : 'Dán bảng TPS ở trang Đối soát, xong thì đánh dấu',
        `<div class="cl-act"><button type="button" class="btn sm" id="clGo">Mở Đối soát</button><label class="switch"><input type="checkbox" id="clRec"${rec ? ' checked' : ''} /><i></i><span>Đã đối soát</span></label></div>`);
  $('clExport').disabled = !n;
}
function closeOpen() {
  let dl = $('clDlg');
  if (!dl) {
    dl = document.createElement('dialog');
    dl.id = 'clDlg';
    dl.className = 'sheet';
    dl.setAttribute('aria-labelledby', 'clTitle');
    dl.innerHTML = '<div class="sh-head"><h2 id="clTitle"></h2></div><div class="sh-body" id="clBody"></div><div class="sh-foot end"><button type="button" class="btn" id="clNo">Đóng</button><button type="button" class="btn primary" id="clExport">Xuất bảng công</button></div>';
    document.body.appendChild(dl);
    dl.addEventListener('click', e => {
      const it = e.target.closest('[data-cl]');
      if (it) { dl.close(); openForm(it.dataset.cl); }
      else if (e.target.closest('#clNo')) dl.close();
      else if (e.target.closest('#clExport')) { dl.close(); tsOpen(); }
      else if (e.target.closest('#clGo')) { dl.close(); goPage('recon'); }
    });
    dl.addEventListener('change', e => {
      if (e.target.id !== 'clRec') return;
      const m = closeMarks();
      if (e.target.checked) m[month] = closeSig(); else delete m[month];
      lsSet(closeKey(), JSON.stringify(m));
      const open = [...dl.querySelectorAll('details[open]')].map(x => x.dataset.i);
      closePaint();
      open.forEach(i => { const d = dl.querySelector(`details[data-i="${i}"]`); if (d) d.open = true; });
    });
  }
  closePaint();
  dl.showModal();
}

function vHome() {
  const nm = cfg.hoTen || 'Giáo viên';
  const seg = [['', 'Tất cả'], ['da', 'Đã check'], ['chua', 'Chưa check']]
    .map(([v, l]) => `<button type="button" class="${flt.st === v ? 'on' : ''}" data-act="fst" data-v="${v}">${l}</button>`).join('');
  const typeOpts = '<option value="">Tất cả dữ liệu</option>' + TYPES.map(t => `<option value="${esc(t)}"${flt.type === t ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const tab = (act, v, ic, label, on) => `<button type="button" class="ptab${on ? ' on' : ''}" data-act="${act}"${v ? ` data-v="${v}"` : ''}>${ico(ic)}${label}</button>`;
  return '<div class="tps">'
    + `<section class="pf-card"><div class="pf-ban"><span class="pf-av">${esc(String(nm).trim().charAt(0).toUpperCase() || 'G')}</span><div class="pf-nm"><b>${esc(nm.toUpperCase())}</b><span>${esc(cfg.maLms || UID)}</span></div><button type="button" class="btn sm pf-up" data-act="rkReload">Cập nhật</button></div>`
    + `<div class="pf-bar"><div class="pf-tabs">${tab('', '', 'recon', 'Kiểm tra công &amp; lương', true)}${tab('closeOpen', '', 'check', 'Chốt công', false)}${tab('tsOpen', '', 'list', 'Xuất bảng công', false)}</div>`
    + periodBar(monthLabel(month), { today: 'Tháng này' }).replace('class="period"', 'class="period pf-period"') + '</div></section>'
    + '<section class="next" id="nx" hidden></section>'
    + noRankHtml()
    + alertsHtml()
   
    + `<section class="tps-card"><div class="tps-head"><div><h2>Công của bạn</h2><p>${flt.all ? 'Tất cả các tháng' : esc(monthLabel(month))}</p></div>`
    + `<div class="tps-ctl"><div class="seg">${seg}</div><select id="typeSel" aria-label="Loại dữ liệu">${typeOpts}</select></div></div>`
    + '<div id="hStats"></div>'
    + `<div class="tools"><label class="search">${ico('search')}<input type="search" id="q" placeholder="Tìm ca, học viên, tư vấn" value="${esc(flt.q)}" autocomplete="off" /></label><button type="button" class="btn sm${fltCount() ? ' primary' : ''}" data-act="openFlt">${ico('filter')}Lọc${fltCount() ? ' · ' + fltCount() : ''}</button><button type="button" class="btn sm${selMode ? ' primary' : ''}" data-act="selMode">Chọn</button></div>`
    + (flt.diff ? fixBtn() : '')
    + '<div id="hUp"></div><div class="tps-scroll" id="hList"></div></section>'
    + typeCard(monthRows()) + '</div>';
}

let calView = 'week';
const calHide = new Set();
const CV_WD = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const wkStartOf = iso => addDays(iso, -((parseYmd(iso).getDay() + 6) % 7));
const shortDm = iso => iso.slice(8) + '/' + iso.slice(5, 7);

function calEvTip(r) {
  return [[r.start, r.end].filter(Boolean).join('–'), r.type, r.classCode, r.students ? r.students + ' HV' : '', r.bu, r.cancel ? 'Cancel' : '', r.check ? 'Đã check' : '', coStat(r)].filter(Boolean).join(' · ') + (r.note ? '\nGhi chú: ' + r.note : '');
}
const clashIds = list => {
  const L = list.filter(r => !r.cancel && r.start && r.end), out = new Set();
  L.forEach((x, i) => L.forEach((y, j) => { if (i !== j && x.start < y.end && y.start < x.end) out.add(x.id); }));
  return out;
};
function calCell(iso, a, t, wk, wi, mx) {
  const live = a.filter(r => !r.cancel);
  const done = live.length && iso <= t && live.every(r => r.check);
  const late = iso < t && live.some(r => !r.check);
  const cf = clashIds(a);
  const hrs = sumSt(live);
  const hv = mx ? Math.min(1, hrs / mx) : 0;
  const evs = a.map(r => {
    const l2 = [r.classCode, r.students ? r.students + ' HV' : '', r.bu].filter(Boolean).join(' · ');
    const isLate = iso < t && !r.check && !r.cancel;
    const mark = (r.check ? '<i class="cv-ck" title="Đã check">✓</i>' : '') + (isLate ? '<i class="cv-lt" title="Đã qua, chưa check">!</i>' : '') + (cf.has(r.id) ? '<i class="cv-cf" title="Trùng giờ với ca khác">⚠</i>' : '');
    const cls = 'cv-ev' + (wk ? '' : ' cv-chip') + (r.cancel ? ' x' : '') + (r.check ? ' is-ck' : '') + (isLate ? ' is-late' : '') + (cf.has(r.id) ? ' is-cf' : '');
    const l1 = `<em class="l1"><b>${esc(r.start)}<s>${r.end ? '–' + esc(r.end) : ''}</s></b><u>${esc(r.type)}</u>${mark}</em>`;
    const l2h = wk ? `<em class="l2"><strong>${esc(r.type)}</strong>${l2 ? ' · ' + esc(l2) : ''}</em>` : (l2 ? `<em class="l2">${esc(l2)}</em>` : '');
    return `<span class="${cls}" style="--th:${hue(r.type)}" title="${esc(calEvTip(r))}">${l1}${l2h}</span>`;
  }).join('') + '<span class="cv-more" hidden></span>';
  const dots = a.slice(0, 3).map(r => `<i style="--th:${hue(r.type)}"></i>`).join('');
  const cls = ['cv-cell', a.length ? 'has' : '', iso === t ? 'today' : '', iso === calSel ? 'sel' : '', done ? 'done' : '', late ? 'late' : '', wi >= 5 ? 'wkend' : '', iso < t ? 'past' : ''].filter(Boolean).join(' ');
  return `<button type="button" class="${cls}" style="--hv:${hv.toFixed(2)}" data-act="calDay" data-d="${iso}"><span class="cv-d"><span class="cv-wl">${CV_WD[wi]}</span><span class="cv-num">${Number(iso.slice(8))}</span>${live.length ? `<span class="cv-h">${fmtSt(hrs)}h</span>` : ''}<span class="cv-n">${a.length ? a.length + ' ca' : ''}</span></span><span class="cv-dots">${dots}</span><span class="cv-evs">${evs}</span></button>`;
}

function fitCal() {
  if (cur !== 'cal') return;
  document.querySelectorAll('#view .cv-board:not(.wk) .cv-cell.has .cv-evs').forEach(box => {
    if (!box.clientHeight) return;
    const chips = [...box.querySelectorAll('.cv-ev')], more = box.querySelector('.cv-more');
    let n = chips.length;
    const apply = () => { chips.forEach((x, i) => { x.hidden = i >= n; }); more.hidden = n >= chips.length; more.textContent = '+' + (chips.length - n) + ' ca'; };
    const fits = () => box.scrollHeight <= box.clientHeight + 1;
    box.classList.remove('cmp');
    apply();
    if (!fits()) box.classList.add('cmp');
    while (n > 1 && !fits()) { n--; apply(); }
  });
}
let fitT = 0;
window.addEventListener('resize', () => { clearTimeout(fitT); fitT = setTimeout(fitCal, 120); });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitCal);

let calType = '';
let calKey = '';
const CV_EMPTY = '<svg viewBox="0 0 64 64" width="52" height="52" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="12" width="48" height="44" rx="10"/><path d="M8 26h48M20 6v10M44 6v10"/><path d="M32 34v14M25 41h14" stroke="var(--pri)"/></svg>';
function cvTimeline(day) {
  const L = day.filter(r => r.start && r.end);
  if (!L.length) return '';
  let from = 7, to = 22;
  L.forEach(r => { from = Math.min(from, Math.floor(toMin(r.start) / 60)); to = Math.max(to, Math.ceil(toMin(r.end) / 60)); });
  const span = (to - from) * 60, step = to - from > 12 ? 3 : 2;
  let ticks = '';
  for (let h = from; h <= to; h += step) ticks += `<span style="left:${((h - from) * 60 / span * 100).toFixed(1)}%">${h}h</span>`;
  const blocks = L.map(r => `<i style="left:${((toMin(r.start) - from * 60) / span * 100).toFixed(1)}%;width:${Math.max(3, (toMin(r.end) - toMin(r.start)) / span * 100).toFixed(1)}%;--th:${hue(r.type)}" title="${esc(r.start + '–' + r.end + ' · ' + r.type)}"></i>`).join('');
  const n = new Date(), nm = n.getHours() * 60 + n.getMinutes();
  const now = calSel === today() && nm >= from * 60 && nm <= to * 60 ? `<em class="now" style="left:${((nm - from * 60) / span * 100).toFixed(1)}%"></em>` : '';
  return `<div class="cv-tl" aria-hidden="true">${blocks}${now}${ticks}</div>`;
}
function cvNext() {
  const now = new Date();
  const st = r => new Date(r.date + 'T' + r.start + ':00'), en = r => new Date(r.date + 'T' + (r.end || r.start) + ':00');
  const r = rows.filter(x => !x.cancel && x.start && en(x) > now).sort((x, y) => st(x) - st(y))[0];
  if (!r) return '';
  const live = st(r) <= now, t = today();
  const day = r.date === t ? 'Hôm nay' : r.date === addDays(t, 1) ? 'Ngày mai' : fmtDate(r.date);
  const sub = [day, r.classCode, r.bu].filter(Boolean).join(' · ');
  return `<button type="button" class="cv-next" data-act="calDay" data-d="${r.date}" style="--th:${hue(r.type)}"><span class="cv-nx-k">${live ? 'Đang diễn ra' : 'Ca tiếp theo'}</span><b>${esc(r.start)}–${esc(r.end || '')} · ${esc(r.type)}</b><span>${esc(sub)}</span><em>${live ? 'Đang trực' : leftTxt(st(r) - now, r.date)}</em></button>`;
}
function calBreak(list) {
  if (!list.length) return '';
  const table = (title, key) => {
    const by = {};
    list.forEach(r => (by[r[key] || 'Chưa ghi'] = by[r[key] || 'Chưa ghi'] || []).push(r));
    const body = Object.keys(by).sort((a, b) => by[b].length - by[a].length).map(k =>
      `<tr><th>${esc(k)}</th><td>${by[k].length} ca</td><td>${fmtSt(sumSt(by[k]))}h</td><td>${mny(sumSal(by[k]))}</td></tr>`).join('');
    return `<div class="cv-br"><h3>${title}</h3><table>${body}</table></div>`;
  };
  return `<section class="cv-brs">${table('Theo cơ sở', 'bu')}${table('Theo loại trực', 'type')}</section>`;
}

function cvTimeGrid(days, list, t) {
  const HH = 52;
  const ok = r => r.start && r.end && r.end > r.start;
  let from = 8, to = 21;
  list.filter(ok).forEach(r => { from = Math.min(from, Math.floor(toMin(r.start) / 60)); to = Math.max(to, Math.ceil(toMin(r.end) / 60)); });
  const y = m => (m - from * 60) / 60 * HH;
  const head = days.map((d, i) => `<button type="button" class="tg-d${d === t ? ' today' : ''}${d === calSel ? ' sel' : ''}" data-act="calDay" data-d="${d}"><small>${CV_WD[(parseYmd(d).getDay() + 6) % 7]}</small><b>${Number(d.slice(8))}</b></button>`).join('');
  const hours = Array.from({ length: to - from }, (_, i) => `<span style="top:${i * HH}px">${from + i}:00</span>`).join('');
  const now = new Date(), nm = now.getHours() * 60 + now.getMinutes();
  const cols = days.map(d => {
    const day = list.filter(r => r.date === d && ok(r)).sort(byDateAsc), cf = clashIds(day);
    const lanes = [], lane = new Map();
    let group = [], end = '';
    const width = new Map();
    const close = () => { group.forEach(r => width.set(r, lanes.length)); group = []; lanes.length = 0; };
    day.forEach(r => {
      if (group.length && r.start >= end) close();
      let k = lanes.findIndex(e => e <= r.start);
      if (k < 0) k = lanes.length;
      lanes[k] = r.end; lane.set(r, k); group.push(r);
      if (group.length === 1 || r.end > end) end = r.end;
    });
    close();
    const evs = day.map(r => {
      const w = 100 / width.get(r);
      const cls = 'tg-ev' + (r.cancel ? ' x' : '') + (r.check ? ' ck' : '') + (cf.has(r.id) ? ' cf' : '');
      return `<button type="button" class="${cls}" data-act="calEv" data-id="${esc(r.id)}" title="${esc(calEvTip(r))}" style="--th:${hue(r.type)};top:${y(toMin(r.start))}px;height:${Math.max(24, y(toMin(r.end)) - y(toMin(r.start)) - 2)}px;left:${lane.get(r) * w}%;width:${w}%">`
        + `<b>${esc(r.classCode || r.type)}${r.check ? ' ✓' : ''}</b><span>${esc(r.start)}–${esc(r.end)}</span><span>${esc([r.type, r.bu].filter(Boolean).join(' · '))}</span></button>`;
    }).join('');
    const line = d === t && nm >= from * 60 && nm <= to * 60 ? `<i class="tg-now" style="top:${y(nm)}px"></i>` : '';
    return `<div class="tg-col${d === t ? ' today' : ''}">${evs}${line}</div>`;
  }).join('');
  return `<div class="tg-scroll"><div class="tg-in${days.length === 1 ? ' one' : ''}" style="--n:${days.length}"><div class="tg-head"><span></span>${head}</div><div class="tg-body" style="height:${(to - from) * HH}px;--hh:${HH}px"><div class="tg-hours">${hours}</div>${cols}</div></div></div>`;
}

function vCal() {
  if (!calSel.startsWith(month)) calSel = today().startsWith(month) ? today() : month + '-01';
  const t = today(), ws0 = wkStartOf(calSel);
  const shown = l => l.filter(r => !calHide.has(r.type));
  const [y, m] = month.split('-').map(Number);
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7, dim = new Date(y, m, 0).getDate();
  const cellsN = Math.ceil((lead + dim) / 7) * 7;
  const gridStart = addDays(month + '-01', -lead);
  const has = new Set(rows.map(r => r.date));
  const mini = Array.from({ length: cellsN }, (_, i) => {
    const d = addDays(gridStart, i);
    const cls = [d.startsWith(month) ? '' : 'off', d === t ? 'today' : '', d === calSel ? 'sel' : '', has.has(d) ? 'has' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="${cls}" data-act="calDay" data-d="${d}">${Number(d.slice(8))}</button>`;
  }).join('');
  const scope = calView === 'month' ? rows.filter(r => r.date.startsWith(month))
    : calView === 'week' ? rows.filter(r => r.date >= ws0 && r.date <= addDays(ws0, 6)) : rows.filter(r => r.date === calSel);
  const types = [...new Set(rows.filter(r => r.date.startsWith(month)).map(r => r.type))].sort();
  const filters = types.map(k => `<button type="button" class="gc-f${calHide.has(k) ? '' : ' on'}" data-act="calType" data-v="${esc(k)}" style="--th:${hue(k)}" aria-pressed="${!calHide.has(k)}"><i></i>${esc(k)}</button>`).join('');
  const live = shown(scope).filter(r => !r.cancel);
  const side = `<aside class="gc-side"><button type="button" class="btn primary block" data-act="addDate">+ Thêm ca</button>`
    + `<div class="gc-mh"><b>${monthLabel(month)}</b><button type="button" data-act="calMini" data-v="-1" aria-label="Tháng trước">${ico('back')}</button><button type="button" data-act="calMini" data-v="1" aria-label="Tháng sau">${ico('chev')}</button></div>`
    + `<div class="gc-mini">${CV_WD.map(x => `<small>${x}</small>`).join('')}${mini}</div>`
    + (filters ? `<div class="gc-t">Loại trực</div><div class="gc-fs">${filters}</div>` : '')
    + `<div class="gc-sum"><span>${live.length} ca · ${fmtSt(sumSt(live))} giờ</span><b>${mny(sumSal(live))}</b></div></aside>`;
  let title, body;
  if (calView === 'month') {
    title = monthLabel(month);
    const by = {};
    scope.forEach(r => (by[r.date] = by[r.date] || []).push(r));
    const mx = Math.max(0, ...Object.values(by).map(a => sumSt(shown(a).filter(r => !r.cancel))));
    let cells = '';
    for (let i = 0; i < cellsN; i++) {
      const d = addDays(gridStart, i);
      cells += d.startsWith(month) ? calCell(d, shown(by[d] || []).sort(byDateAsc), t, false, i % 7, mx) : '<div class="cv-cell off"></div>';
    }
    body = `<section class="cv-board gc-month" style="--cv-rows:${cellsN / 7}"><div class="cv-wd">${CV_WD.map(x => `<span>${x}</span>`).join('')}</div><div class="cv-grid">${cells}</div></section>`;
  } else {
    const days = calView === 'day' ? [calSel] : CV_WD.map((_, i) => addDays(ws0, i));
    title = calView === 'day' ? fmtDate(calSel) + '/' + calSel.slice(0, 4) : shortDm(ws0) + ' – ' + shortDm(addDays(ws0, 6)) + '/' + addDays(ws0, 6).slice(0, 4);
    body = cvTimeGrid(days, shown(scope), t);
  }
  const seg = [['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng']].map(([v, l]) => `<button type="button" class="${calView === v ? 'on' : ''}" data-act="calView" data-v="${v}">${l}</button>`).join('');
  return `<div class="tps gc">${side}<div class="gc-main"><div class="gc-bar"><h2>${title}</h2>`
    + `<button type="button" class="btn sm" data-act="goToday">Hôm nay</button><button type="button" class="icon-btn" data-act="prev" aria-label="Trước">${ico('back')}</button><button type="button" class="icon-btn" data-act="next" aria-label="Sau">${ico('chev')}</button>`
    + `<div class="seg">${seg}</div></div>${body}</div></div>`;
}

function upDayCard(d, list) {
  const dt = parseYmd(d), n = daysBetween(today(), d);
  const rel = n === 0 ? 'Hôm nay' : n === 1 ? 'Ngày mai' : n === -1 ? 'Hôm qua' : n < 0 ? -n + ' ngày trước' : 'Còn ' + n + ' ngày';
  return `<section class="up-day"><div class="up-date"><small>${CV_WD[(dt.getDay() + 6) % 7]}</small><b>${pad(dt.getDate())}</b><em>Th ${dt.getMonth() + 1}</em><span>${rel}</span></div>`
    + `<div class="up-rows"><div class="up-sum"><b>${list.length} ca</b><span>${fmtSt(sumSt(list))} giờ</span><em>${mny(sumSal(list))}</em></div>${list.map(item).join('')}</div></section>`;
}

function vProfile() { return vProfileBody(); }
function vProfileBody() {
  const t = today(), now = rankAt(t), h = parseHist();
  const fields = FIELDS.map(([k, l, ty]) => {
    const saved = cfg[k] || (k === 'maLms' ? UID : k === 'emailMindx' ? (mailSt && (mailSt.email || mailSt.pending)) || lsGet(uk('gv_regmail')) || '' : '');
    const open = pfOpen();
    const lock = LOCK_KEYS.includes(k) && saved;
    const v = !lock && open && Object.hasOwn(cfgDraft, k) ? cfgDraft[k] : saved;
    const ro = lock || !open;
    const lb = k === 'emailMindx' ? `<span class="lb">${l}${mailBadge()}</span>` : `<span>${l}</span>`;
    return `<label class="f">${lb}<input data-k="${k}" type="text"${ty === 'date' && open ? ' data-pk="date"' : ''} value="${esc(v)}"${ro ? ' readonly' : ''}${lock ? ' class="ro"' : ''} autocomplete="off" tabindex="${open ? 0 : -1}" /></label>`;
  }).join('');
  const shown = rkPick || now;
  const rankOpts = [...new Set(allRanks().map(r => r.rank))].map(n => `<option value="${esc(n)}"${n === shown ? ' selected' : ''}>${esc(n)}</option>`).join('');
  const curFrom = (h.filter(y => y.from <= t).pop() || h[0] || {}).from;
  const hist = h.length ? `<table class="tbl"><thead><tr><th>Từ ngày</th><th>Rank</th><th></th></tr></thead><tbody>${[...h].reverse().map(x => `<tr><td>${x.from <= SEED_FROM ? 'Trước đó' : fmtFull(x.from)}</td><td><b>${esc(x.rank)}</b>${x.from === curFrom ? ' <span class="tag" style="--th:150">Hiện tại</span>' : ''}</td><td class="n"><button type="button" class="btn sm danger" data-act="delRank" data-from="${esc(x.from)}">Xóa</button></td></tr>`).join('')}</tbody></table>` : '';
  const mine = shown ? ranksAt(t).filter(r => r.rank === shown) : [];
  const priceList = shown ? mine : ranksAt(t);
  const price = priceList.length ? `<table class="tbl"><thead><tr>${shown ? '' : '<th>Rank</th>'}<th>Phân loại</th><th class="n">Đơn giá</th><th class="c">%</th></tr></thead><tbody>${priceList.map(r => `<tr>${shown ? '' : '<td><b>' + esc(r.rank) + '</b></td>'}<td>${esc(r.type)}</td><td class="n">${money(r.rate)}${r.flat ? ' / ca' : '/giờ'}</td><td class="c">${r.usePct ? 'Có' : 'Không'}</td></tr>`).join('')}</tbody></table>` : '';
  const trialRows = trialTypes().map(type => {
    const c = payOf(type, t);
    const how = c.mode === 'tiers'
      ? Object.keys(c.tiers).map(Number).sort((a, b) => a - b).map(n => n + ' HV: ' + money(c.tiers[n])).join(' · ')
      : money(c.base) + ' / ca + ' + money(c.perStudent) + ' / HV' + (c.cap > 0 ? ' · tối đa ' + money(c.cap) : '');
    return `<tr><td>${esc(c.label || type)}</td><td>${how}</td><td class="n">${money(Number(c.cancel) || 0)}</td></tr>`;
  }).join('');
  const trial = trialRows ? `<div class="card"><div class="head"><h3>Đơn giá trực cố định &amp; trải nghiệm</h3></div><div class="scroll-x"><table class="tbl"><thead><tr><th>Phân loại</th><th>Cách tính (không nhân giờ)</th><th class="n">Cancel</th></tr></thead><tbody>${trialRows}</tbody></table></div></div>` : '';
  const open = pfOpen(), hidden = false;
  const eye = `<button type="button" class="icon-btn" data-act="pfEye" aria-pressed="${!hidden}" aria-label="${hidden ? 'Xem thông tin' : 'Ẩn thông tin'}">${ico(hidden ? 'eyeOff' : 'eye')}</button>`;
  const edit = open ? (pfFresh() && !pfUntil ? '' : '<button type="button" class="btn sm" data-act="lockCfg">Khóa lại</button>') : '<button type="button" class="btn sm primary" data-act="unlockCfg">Sửa (cần mật khẩu)</button>';
  return `<div class="card pf-lockable${hidden ? ' is-locked' : ''}"><div class="head"><h3>Thông tin cá nhân</h3><span class="pf-hd">${edit}</span></div><div class="pf-fields">${fields}</div>${open ? '<button type="button" class="btn primary block" id="cfgSave" data-act="saveCfg" disabled>Lưu thông tin</button>' : ''}</div>`
    + `<div class="card"><div class="head"><h3>Rank</h3><span class="tag" style="--th:0">${esc(now || 'Chưa chọn')}</span></div>`
    + `<div class="row2"><label class="f"><span>Rank mới</span><select id="rkSel"><option value="">Chọn</option>${rankOpts}</select></label><label class="f"><span>Hiệu lực từ</span><input type="text" data-pk="date" id="rkFrom" value="${rkFromPick || t}" /></label></div>`
    + `<button type="button" class="btn primary block" data-act="applyRank">Áp dụng</button>${hist ? `<div class="scroll-x" style="margin-top:14px">${hist}</div>` : ''}</div>`
    + `<div class="card"><div class="head"><h3>${shown ? 'Đơn giá · Rank ' + esc(shown) + (rkPick && rkPick !== now ? ' (xem trước)' : '') : 'Bảng đơn giá các rank'}</h3><button type="button" class="btn sm" data-act="rkReload">Tải lại</button></div>${price ? `<div class="scroll-x">${price}</div>` : '<p class="hint">Chưa có bảng đơn giá.</p>'}</div>`
    + trial;
}

const RC = CONFIG.RECON;
const normS = s => String(s ?? '').normalize('NFC').trim().toLowerCase();
const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const hmS = (h, m) => pad(h) + ':' + pad(m || 0);
const parseTime = s => { const m = String(s).match(/(\d{1,2})\s*[:h]\s*(\d{0,2})\s*(?:-|–|đến|to)\s*(\d{1,2})\s*[:h]?\s*(\d{0,2})/i); return m ? { start: hmS(m[1], m[2]), end: hmS(m[3], m[4]) } : null; };
const parseOne = s => { const m = String(s).match(/(\d{1,2})\s*[:h]\s*(\d{0,2})/); return m ? hmS(m[1], m[2]) : ''; };
const parseDateAny = (s, y) => {
  s = String(s);
  let m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return m[3] + '-' + pad(m[2]) + '-' + pad(m[1]);
  m = s.match(/(\d{4})-(\d{2})-(\d{2})/); if (m) return m[0];
  m = s.match(/(\d{1,2})\/(\d{1,2})(?![\d/])/); return m ? y + '-' + pad(m[2]) + '-' + pad(m[1]) : '';
};
const numOf = v => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;

const TPS_HEAD = /^\s*(\d{1,2}):(\d{2})\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/;
const tpsState = s => { const v = String(s).trim().toLowerCase(); return /^(checked|đã xác nhận)$/.test(v) ? 'checked' : /^(unchecked|chưa xác nhận)$/.test(v) ? 'unchecked' : ''; };
function parseTps(text) {
  const recs = [];
  let cur = null;
  text.split(/\r?\n/).forEach(l => {
    const m = l.match(TPS_HEAD);
    if (m) { cur = { m, parts: [l.slice(m[0].length)] }; recs.push(cur); }
    else if (cur) cur.parts.push(l);
  });
  return recs.map(({ m, parts }) => {
    const t = parts.join('\t').split('\t').map(x => x.trim()).filter(Boolean);
    if (!/^(OFFICE_HOURS|CLASS)$/i.test(t[0] || '')) return null;
    const rest = t.slice(6);
    const sal = rest.find(x => /^\d[\d.,\s]*(₫|đ|d)?$/i.test(x) && /\d{3}/.test(x));
    return {
      date: m[5] + '-' + pad(m[4]) + '-' + pad(m[3]),
      start: hmS(m[1], m[2]), end: '',
      kind: t[0].toUpperCase(), role: t[1] || '', lop: t[2] || '', bu: t[3] || '',
      students: Number(t[4]) || 0, cong: Number(String(t[5] || '').replace(',', '.')) || 0,
      tps: tpsState(t.find(x => /^(checked|unchecked|đã xác nhận|chưa xác nhận)$/i.test(x)) || ''),
      salary: sal ? numOf(sal) : 0, salTxt: sal ? '' : (rest.find(x => /rate/i.test(x)) || '')
    };
  }).filter(Boolean);
}

const HR_MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const HR_SLOT = /([A-Za-z]{3})\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?/;
const hrMoney = v => { const n = numOf(v); return n > 0 && n < 10000 ? n * 1000 : n; };
// Timesheet xuất từ LMS: Slot time chỉ có ngày (26-12-2026), vai trò ghi theo tên đầy đủ
const LMS_DATE = /^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})(?:\s+(\d{1,2}):(\d{2}))?/;
const lmsRole = role => {
  const n = normS(role);
  return /assis|^ta$/.test(n) ? 'TA' : /^lec/.test(n) ? 'LEC' : /supply/.test(n) ? 'SUPPLY' : /judge/.test(n) ? 'JUDGE' : String(role || '').trim();
};
function parseHrMail(text) {
  const lines = text.split(/\r?\n/);
  const hi = lines.findIndex(l => /slot\s*time|centre\s*shortname/i.test(l));
  const split = l => (l.includes('\t') ? l.split('\t') : l.split(/\s{2,}/)).map(x => x.trim());
  const head = hi >= 0 ? split(lines[hi]).map(x => x.toLowerCase()) : [];
  const at = (def, ...names) => { const i = head.findIndex(h => names.some(n => h === n || (n.length > 5 && h.includes(n)))); return i >= 0 ? i : def; };
  const ix = {
    bu: at(1, 'centre shortname', 'centre'), kind: at(2, 'type'), lop: at(3, 'class name'),
    role: at(7, 'class role/office hour type', 'class role'), status: at(8, 'status'), slot: at(9, 'slot time'),
    dur: at(10, 'slot duration'), stu: at(11, 'student count'), total: at(14, 'total')
  };
  return lines.slice(hi + 1).map(l => {
    const c = split(l), m = (c[ix.slot] || '').match(HR_SLOT) || l.match(HR_SLOT);
    const d = m ? null : (c[ix.slot] || '').match(LMS_DATE);
    const mo = m ? HR_MON[m[2].toLowerCase()] : d && Number(d[2]);
    if (!mo) return null;
    const noTime = !!d && !d[4];
    const role = lmsRole(c[ix.role]), st = String(c[ix.status] || '').trim().toLowerCase();
    const kind = String(c[ix.kind] || '').toUpperCase().replace('ATTENDANCE_', '').replace(/^OFFICE_HOUR$/, 'OFFICE_HOURS');
    return {
      date: m ? m[4] + '-' + pad(mo) + '-' + pad(m[3]) : d[3] + '-' + pad(mo) + '-' + pad(d[1]), start: m ? hmS(m[5], m[6]) : noTime ? '' : hmS(d[4], d[5]), end: '', noTime,
      kind: kind === 'CLASS' || kind === 'OFFICE_HOURS' ? kind : (['ta', 'lec', 'supply', 'judge'].includes(normS(role)) ? 'CLASS' : 'OFFICE_HOURS'),
      role, lop: c[ix.lop] || (normS(role) === 'fixed' && !noTime ? 'Trực cố định' : ''), bu: c[ix.bu] || '',
      students: Number(c[ix.stu]) || 0, cong: Number(String(c[ix.dur] || '').replace(',', '.')) || 0,
      tps: st === 'checked' ? 'checked' : st ? 'unchecked' : '', cancelled: st === 'abandoned', salary: hrMoney(c[ix.total]), salTxt: ''
    };
  }).filter(Boolean);
}

// Copy cả trang timesheet trên LMS (Ctrl+A): chỉ bảng Office hour có dữ liệu dạng chữ.
// Lịch Class trên trang là ô màu, không copy ra ngày được.
const PAGE_ROW = /^\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s+([A-Za-z]+)\s(.*)$/;
function parseLmsPage(text) {
  const lines = text.split(/\r?\n/), out = [];
  lines.forEach((line, i) => {
    const m = line.match(PAGE_ROW);
    if (!m) return;
    const tail = m[9].match(/(?:^|\s)(\d+)\s*([A-Za-z]*)\s*$/);
    // Trạng thái thường nằm ở dòng kế tiếp
    const status = (tail && tail[2]) || (lines.slice(i + 1).find(x => x.trim()) || '').trim();
    const start = hmS(m[4], m[5]), end = hmS(m[6], m[7]);
    out.push({
      date: m[3] + '-' + pad(m[2]) + '-' + pad(m[1]), start, end, ohOnly: true, kind: 'OFFICE_HOURS',
      role: m[8], lop: '', bu: '', students: tail ? Number(tail[1]) : 0, cong: Math.round(stOf(start, end) * 10) / 10,
      tps: /^confirmed$/i.test(status) ? 'checked' : 'unchecked', state: status, cancelled: /^abandoned$/i.test(status), salary: 0, salTxt: ''
    });
  });
  return out;
}

let rcSrc = '';
const rcNm = () => (rcSrc === 'lms' ? 'LMS' : rcSrc === 'hr' ? 'Mail HR' : 'TPS');
function rcDetect(t) {
  if (t.split(/\r?\n/).some(l => PAGE_ROW.test(l))) return 'page';
  if (/slot\s*time|centre\s*shortname|teacher\s*email/i.test(t) || (/GMT[+-]\d{4}/.test(t) && HR_SLOT.test(t))) return 'hr';
  return t.split(/\r?\n/).some(l => TPS_HEAD.test(l)) ? 'tps' : '';
}
function rcRead() {
  const src = rcDetect(hrText);
  rcTps = src === 'page' ? parseLmsPage(hrText) : src === 'hr' ? parseHrMail(hrText) : src === 'tps' ? parseTps(hrText) : [];
  rcSrc = rcTps.length ? (src === 'page' || rcTps.some(h => h.noTime) ? 'lms' : src) : '';
  return rcTps;
}
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return ym + '-' + pad(new Date(y, m, 0).getDate()); };
const rcMonths = () => [...new Set(rcResult.map(x => x.h.date.slice(0, 7)))].sort();

// LMS ghi "HCM - Phan Văn Trị", sổ lưu mã cơ sở (tên trong catalog_bus: "672A28 Phan Văn Trị")
function sameBu(text, code) {
  const a = nBu(text).replace(/^[a-z]{2,4}\s*-\s*/, '');
  if (!a || !code) return false;
  const name = (BUS.find(b => b.bu === code) || {}).name;
  return [code, name].map(nBu).some(n => n && (a === n || n.endsWith(' ' + a) || a.endsWith(' ' + n)));
}

// Dòng LMS không có giờ: ghép theo ngày, ưu tiên đúng vai trò, cơ sở, mã lớp, số HV, số giờ
function pairByDay(list, pool) {
  const pairs = [];
  list.forEach((h, i) => {
    if (!h.noTime) return;
    pool.filter(r => r.date === h.date).forEach(r => {
      const role = normS(r.type) === normS(h.role), bu = sameBu(h.bu, r.bu);
      const stu = h.students === (r.cancel ? 0 : Number(r.students) || 0), dur = Math.abs(stOf(r.start, r.end) - h.cong) < 0.05;
      // khác vai trò thì chỉ ghép khi mọi thứ còn lại đều trùng (nhập nhầm loại)
      if (!role && !(bu && stu && dur)) return;
      const cls = !!h.lop && normS(h.lop) === normS(r.classCode);
      pairs.push({ i, r, score: role * 16 + bu * 8 + cls * 4 + stu * 2 + dur });
    });
  });
  const out = new Map(), taken = new Set();
  pairs.sort((a, b) => b.score - a.score).forEach(p => { if (!out.has(p.i) && !taken.has(p.r.id)) { out.set(p.i, p.r); taken.add(p.r.id); } });
  return out;
}

// Dòng có giờ: ghép đúng giờ bắt đầu trước; còn lại ghép ca cùng ngày, cùng loại bị lệch giờ
function pairByTime(list, pool) {
  const out = new Map(), taken = new Set();
  const take = (i, r) => { if (r) { out.set(i, r); taken.add(r.id); } };
  const free = h => pool.filter(r => !taken.has(r.id) && r.date === h.date);
  list.forEach((h, i) => {
    if (h.noTime) return;
    const same = free(h).filter(r => r.start === h.start);
    const noClass = h.ohOnly ? !h.lop : ['fixed', 'trial'].includes(normS(h.role));
    take(i, same.find(r => normS(r.type) === normS(h.role) && (noClass || normS(r.classCode) === normS(h.lop))) || same[0]);
  });
  list.forEach((h, i) => {
    if (h.noTime || out.has(i) || !h.start) return;
    const near = r => Math.abs(toMin(r.start || '00:00') - toMin(h.start));
    const same = free(h).filter(r => normS(r.type) === normS(h.role) && (h.lop && r.classCode ? normS(r.classCode) === normS(h.lop) : true)).sort((a, b) => near(a) - near(b));
    // chỉ ghép khi trùng số HV hoặc giờ bắt đầu lệch không quá 2 tiếng
    take(i, same.find(r => near(r) <= 120 || h.students === (Number(r.students) || 0)));
  });
  return out;
}

function compareTps(list) {
  if (!list.length) return [];
  const dates = list.map(h => h.date).sort(), lo = dates[0].slice(0, 7) + '-01', hi = monthEnd(dates[dates.length - 1].slice(0, 7));
  const pool = rows.filter(r => r.date >= lo && r.date <= hi), used = new Set(), out = [];
  // Ca Abandoned đã hủy: không lương, không ghi sổ, không check
  const live = list.filter(h => !h.cancelled);
  const byDay = pairByDay(live, pool), byTime = pairByTime(live, pool);
  live.forEach((h, i) => {
    if (h.noTime) h.start = h.end = '';
    // Ca trực cố định / trải nghiệm không có mã lớp; LMS để trống mã lớp thì không so
    const noClass = h.noTime || h.ohOnly ? !h.lop : ['fixed', 'trial'].includes(normS(h.role));
    const roleOk = r => normS(r.type) === normS(h.role);
    const m = h.noTime ? byDay.get(i) : byTime.get(i);
    if (!m) return out.push({ s: 'hr', h, bad: {}, alt: {}, why: [rcNm() + ' có, sổ chưa có ca này'] });
    used.add(m.id);
    if (h.noTime) h.start = m.start;
    h.end = (h.ohOnly && h.end) || m.end;
    const why = [], bad = {}, alt = {};
    const flag = (k, msg, a) => { bad[k] = 1; alt[k] = a; why.push(msg); };
    const stu = Number(m.cancel ? 0 : m.students) || 0;
    const c = Math.round(stOf(m.start, m.end) * 10) / 10;
    const nm = rcNm(), vs = (l, a, b) => l + ': ' + nm + ' ' + a + ', sổ ' + b;
    if (!h.noTime && h.start && m.start !== h.start) flag('start', vs('Giờ bắt đầu', h.start, m.start || 'trống'), m.start || 'trống');
    if (!roleOk(m)) flag('role', vs('Vai trò', h.role || 'trống', m.type), m.type);
    if (h.bu && !sameBu(h.bu, m.bu)) flag('bu', vs('Cơ sở', h.bu, m.bu || 'trống'), m.bu || 'trống');
    if (!noClass && normS(h.lop) !== normS(m.classCode)) flag('lop', vs('Mã lớp', h.lop || 'trống', m.classCode || 'trống'), m.classCode || 'trống');
    if (h.students !== stu) flag('students', vs('Số học viên', h.students, stu + (m.cancel ? ' (Cancel)' : '')), stu);
    if (h.cong && Math.abs(c - h.cong) > 0.05 || h.ohOnly && h.end && m.end !== h.end && m.start === h.start) flag('cong', vs('Công', String(h.cong).replace('.', ','), String(c).replace('.', ',')), String(c).replace('.', ','));
    if (h.salary && h.salary !== m.salary) flag('salary', () => vs('Lương', mny(h.salary), mny(m.salary)), m.salary);
    if (h.tps === 'unchecked') { bad.tps = 1; why.push(nm + ' đang ' + (h.state || 'Unchecked') + ' (HR chưa duyệt, sổ không cần sửa)'); }
    out.push({ s: why.length ? 'diff' : 'ok', h, m, bad, alt, why });
  });
  // Ca đã hủy mà sổ vẫn còn thì nhắc xóa; sổ không có thì bỏ qua
  list.filter(h => h.cancelled).forEach(h => {
    if (h.noTime) h.start = h.end = '';
    const m = pool.find(r => !used.has(r.id) && r.date === h.date && normS(r.type) === normS(h.role)
      && (h.noTime ? sameBu(h.bu, r.bu) && Math.abs(stOf(r.start, r.end) - h.cong) < 0.05 : r.start === h.start));
    if (!m) return;
    used.add(m.id);
    if (h.noTime) h.start = m.start;
    out.push({ s: 'mine', h, m, bad: {}, alt: {}, why: ['Ca đã hủy (Abandoned): không có lương, hãy xóa khỏi sổ'] });
  });
  // Trang LMS chỉ đọc được Office hour: không báo "thừa" các ca Class / Event
  const ohOnly = list.some(h => h.ohOnly);
  pool.filter(r => !used.has(r.id) && r.date <= today() && (!ohOnly || kindOf(r) === 'OFFICE_HOURS')).forEach(m => out.push({
    s: 'mine', m, bad: {}, alt: {}, why: ['Ca có trong sổ nhưng ' + rcNm() + ' không có dòng nào ' + (rcSrc === 'lms' ? 'khớp trong ngày này' : 'cùng ngày, cùng giờ bắt đầu') + '. Hỏi lại HR, hoặc sửa/xóa ca nếu nhập nhầm'],
    h: { date: m.date, start: m.start, end: m.end, kind: kindOf(m), role: roleOf(m), lop: m.classCode || String(m.note || '').trim().split(/\r?\n/)[0] || ohOf(m), bu: m.bu, students: m.cancel ? 0 : Number(m.students) || 0, cong: Math.round(stOf(m.start, m.end) * 10) / 10, tps: '', book: m.check ? 'checked' : 'unchecked', salary: m.salary, salTxt: '' }
  }));
  return out.sort((a, b) => b.h.date.localeCompare(a.h.date) || (b.h.start || '').localeCompare(a.h.start || ''));
}

let rcEdit = false;
// Trả đúng tên loại đang có trong app ("Supply", "Judge"...)
const rcTypeOf = role => TYPES.find(t => typeKey(t) === typeKey(role)) || typeKey(role);
const addMinS = (t, mins) => { const v = toMin(t) + mins; return v >= 1440 ? '' : hmS(Math.floor(v / 60), v % 60); };
const rcBuOf = s => { const t = nBu(s); const hit = [...BUS.map(b => b.bu), ...rows.map(r => r.bu)].find(b => b && nBu(b) === t); return hit || (BUS.find(b => sameBu(s, b.bu)) || {}).bu || matchBu(s) || (rcSrc === 'lms' ? '' : String(s).trim()); };

function rcPatch(x, cols) {
  const m = x.m && findRow(x.m.id);
  if (!m) return null;
  const h = x.h, r = { ...m };
  if (cols.includes('role')) {
    const t = rcTypeOf(h.role);
    if (isTrial(t) || allRanks().some(z => z.type === t)) { r.type = t; if (!isTrial(t)) r.cancel = false; }
  }
  if (cols.includes('bu') && h.bu) r.bu = rcBuOf(h.bu) || r.bu;
  if (cols.includes('lop') && !isTrial(r.type) && h.lop) r.classCode = h.lop;
  if (cols.includes('students')) { r.students = Math.min(MAX_STUDENTS, Math.max(0, h.students)); if (r.cancel && r.students > 0) r.cancel = false; }
  // Đổi giờ bắt đầu thì giữ nguyên thời lượng của ca
  if (cols.includes('start') && h.start) {
    const len = m.start && m.end ? toMin(m.end) - toMin(m.start) : Math.round((h.cong || 0) * 60);
    r.start = h.start;
    r.end = h.ohOnly && h.end ? h.end : addMinS(h.start, len) || r.end;
  }
  if (cols.includes('cong') && h.cong > 0 && r.start) {
    const e = h.ohOnly && h.end && r.start === h.start ? h.end : addMinS(r.start, Math.round(h.cong * 60));
    if (e) r.end = e;
  }
  // Ô Ca dạng "15:00-16:00" phải đổi theo giờ mới
  if ((r.start !== m.start || r.end !== m.end) && /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(r.shift || '')) r.shift = r.start + '-' + r.end;
  r.pct = pctOf(r);
  r.salary = salaryFor(r, m);
  if (cols.includes('salary') && h.salary && !isTrial(r.type)) r.salary = h.salary;
  const keys = ['type', 'bu', 'classCode', 'students', 'cancel', 'start', 'end', 'shift', 'salary'];
  return keys.some(k => String(r[k] ?? '') !== String(m[k] ?? '')) ? r : null;
}

function rcApply(items) {
  const list = items.map(it => rcPatch(it.x, it.cols)).filter(Boolean);
  if (!list.length) { toast('Không tự sửa được (cơ sở không có trong danh mục, hoặc lương Fixed / Trial tính theo công thức). Bấm "Sửa ca" để sửa tay', { kind: 'info', ms: 5000 }); return; }
  commitRows(list, 'Đã sửa ' + list.length + ' ca theo ' + rcNm());
  rcResult = compareTps(rcTps);
  const okIds = new Set(rcOkIds());
  const ids = list.map(r => r.id).filter(id => okIds.has(id));
  if (ids.length) setChecked(ids, true);
  renderAll();
}

function rcRefresh() { if (rcTps.length && rcResult.length) rcResult = compareTps(rcTps); }
const rcVoidIds = () => new Set(rcResult.filter(x => x.h.cancelled && x.m).map(x => x.m.id));
const rcOkIds = () => rcResult.filter(x => x.s === 'ok' && x.m && findRow(x.m.id) && !findRow(x.m.id).check).map(x => x.m.id);

function rcMoney() {
  let tps = 0, mine = 0;
  rcResult.forEach(x => {
    if (x.s === 'hr') tps += x.h.salary || 0;
    else if (x.s === 'mine') mine += (x.m && x.m.salary) || 0;
    else if (x.h.salary) { tps += x.h.salary; mine += (x.m && x.m.salary) || 0; }
  });
  return { tps, mine, d: tps - mine };
}
const RC_LABEL = { start: 'Giờ bắt đầu', role: 'Vai trò', bu: 'Cơ sở', lop: 'Mã lớp', students: 'Số học viên', cong: 'Công', salary: 'Lương' };
const csvCell = v => {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
function rcCsv() {
  const bad = rcResult.filter(x => x.s && x.s !== 'ok');
  if (!bad.length) return toast('Không có dòng lệch nào để xuất', { kind: 'info' });
  const head = ['Ngày', 'Bắt đầu', 'Kết thúc', 'Loại', 'Vai trò', 'Class/OH', 'Cơ sở', 'Số học viên', 'Công', 'Lương ' + rcNm(), 'Lương sổ', 'Chênh lệch (' + rcNm() + ' - sổ)', 'Kết quả', 'Giá trị trong sổ', 'Chi tiết'];
  const lines = bad.map(x => {
    const h = x.h, m = x.m;
    const ts = x.s === 'mine' ? 0 : h.salary || 0, ms = m ? m.salary || 0 : 0;
    const comparable = x.s === 'hr' || x.s === 'mine' || h.salary;
    return [fmtFull(h.date), h.start, h.end || '', h.kind, h.role, h.lop, h.bu, h.students, String(h.cong == null ? '' : h.cong).replace('.', ','),
      x.s === 'mine' ? '' : h.salary || '', m ? ms : '', comparable ? ts - ms : '', RC_BADGE[x.s][1],
      fixKeys(x).map(k => RC_LABEL[k] + ': ' + altOf(x, k, true)).join('; '), whyOf(x).join('; ').replace(/••••••/g, '')];
  });
  const t = rcMoney();
  if (rcSrc !== 'lms') lines.push([],
    ['Tổng ' + rcNm(), '', '', '', '', '', '', '', '', t.tps, '', '', '', '', ''],
    ['Tổng sổ', '', '', '', '', '', '', '', '', '', t.mine, '', '', '', ''],
    ['Chênh lệch (' + rcNm() + ' - sổ)', '', '', '', '', '', '', '', '', '', '', t.d, '', '', '']);
  const csv = '\ufeff' + [head, ...lines].map(r => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'doi-soat-' + (rcMonths().join('_') || ymOf(new Date())) + '.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast('Đã xuất ' + bad.length + ' dòng lệch');
}

const fixKeys = x => Object.keys(x.bad || {}).filter(k => k !== 'tps');
const whyOf = x => (x.why || []).map(w => (typeof w === 'function' ? w() : w));
const altOf = (x, k, raw) => (k === 'salary' ? (raw ? money(x.alt[k]) : mny(x.alt[k])) : x.alt[k]);
const RC_BADGE = { ok: ['s-ok', 'Khớp'], diff: ['s-diff', 'Chưa khớp'], hr: ['s-hr', 'Thiếu ở sổ'], mine: ['s-mine', 'Thừa ở sổ'] };

function rcRowHtml(x) {
  const h = x.h, b = x.bad || {};
  const cur = x.m && findRow(x.m.id);
  const hit = !!(x.s && x.s !== 'mine' && x.m);
  const fix = k => (x.m ? `<button type="button" class="rc-fix" data-act="rcFix" data-id="${esc(x.m.id)}" data-col="${k}">Sửa theo ${rcNm()}</button>` : '');
  const cell = (k, label, v, cls = '') => {
    const bd = b[k], ok = hit && !bd;
    return `<div class="rc-c${bd ? ' x' : ok ? ' ok' : ''} ${cls}"><span class="l">${label}${ok ? '<i class="ck" aria-label="Khớp">✓</i>' : ''}</span><b>${v}</b>${bd ? `<small>sổ: ${esc(altOf(x, k))}</small>${fix(k)}` : ''}</div>`;
  };
  const pill = st => `<span class="st-pill ${st === 'checked' ? 'ok' : 'no'}">${st === 'checked' ? 'Đã check' : 'Chưa check'}</span>`;
  const st = h.tps || h.book;
  const stCell = `<div class="rc-c${b.tps ? ' x' : ''}"><span class="l">Trạng thái${h.tps ? '' : ' (sổ)'}</span><b>${st ? pill(st) : '—'}</b>${b.tps ? `<small>${rcNm()} chưa duyệt</small>` : ''}</div>`;
  const ops = [];
  if (cur && (!h.cancelled || cur.check)) ops.push(`<button type="button" class="btn sm${cur.check ? '' : ' primary'}" data-act="rcChk" data-id="${esc(cur.id)}">${cur.check ? 'Bỏ check' : 'Check ca'}</button>`);
  if (x.m && fixKeys(x).length > 1) ops.push(`<button type="button" class="btn sm rc-fixrow" data-act="rcFixRow" data-id="${esc(x.m.id)}">Sửa ${fixKeys(x).length} cột</button>`);
  if (x.s && x.s !== 'ok') {
    if (cur) ops.push(`<button type="button" class="btn sm rc-edit" data-act="rcOpen" data-id="${esc(cur.id)}">Sửa ca</button>`);
    else if (x.s === 'hr') ops.push(`<button type="button" class="btn sm rc-edit" data-act="rcAdd" data-i="${rcTps.indexOf(h)}">Thêm ca vào sổ</button>`);
  }
  const why = whyOf(x);
  return `<article class="rc-it${x.s ? ' r-' + x.s : ''}"${cur ? ` data-id="${esc(cur.id)}"` : ''}>`
    + `<header class="rc-h"><div class="rc-when"><b>${esc(h.start)}</b><span>${fmtFull(h.date)}</span></div><span class="tag" style="--th:0">${esc(h.kind)}</span>`
    + (x.s ? `<span class="badge ${RC_BADGE[x.s][0]}">${RC_BADGE[x.s][1]}</span>` : '')
    + (cur && cur.check ? '<span class="tag" style="--th:150">Đã check</span>' : '')
    + `<div class="rc-ops">${ops.join('')}</div></header>`
    + `<div class="rc-cells">${b.start ? cell('start', 'Giờ bắt đầu', esc(h.start)) : ''}${cell('role', 'Vai trò', esc(h.role) || '—')}${cell('lop', 'Lớp / OH', esc(h.lop) || '—')}${cell('bu', 'Cơ sở', esc(h.bu) || '—')}`
    + `${cell('students', 'Học viên', h.students, 'c')}${cell('cong', 'Công', String(h.cong).replace('.', ','), 'c')}${cell('salary', 'Lương', h.salary ? mny(h.salary) : esc(h.salTxt || '—'), 'sal')}${stCell}</div>`
    + (why.length ? `<div class="rc-why">${why.map(esc).join(' · ')}</div>` : '')
    + `</article>`;
}

function fillRc() {
  const el = $('rcOut');
  if (!el) return;
  if (!rcTps.length) { el.innerHTML = ''; return; }
  const cmp = rcResult.length > 0;
  const cnt = k => rcResult.filter(x => x.s === k).length;
  const list = cmp ? rcResult.filter(x => !rcFilter || x.s === rcFilter) : rcTps.map(h => ({ s: '', h, bad: {}, alt: {}, why: [] }));
  let done = '';
  if (cmp) {
    const ms = rcMonths(), set = new Set(ms);
    const skip = rcVoidIds(), all = rows.filter(r => set.has(r.date.slice(0, 7)) && !skip.has(r.id)), chk = all.filter(r => r.check).length, left = all.length - chk;
    const off = rcResult.filter(x => x.s !== 'ok').length;
    done = `<div class="rc-done${left || off ? '' : ' ok'}"><div><b>${off ? 'Chưa hoàn tất · còn ' + off + ' dòng lệch' : left ? 'Chưa hoàn tất' : 'Hoàn tất đối soát'}</b><span>${chk}/${all.length} ca trong sổ đã check · ${ms.map(monthLabel).join(', ')}</span></div>${left ? `<button type="button" class="btn sm primary" data-act="rcAll">Check tất cả ${left} ca còn lại</button>` : ''}</div>`;
  }
  let money$ = '';
  if (cmp && rcTps.length) {
    const t = rcMoney(), sg = t.d > 0 ? '+' : t.d < 0 ? '−' : '';
    money$ = '<div class="rc-money">' + (rcSrc === 'lms' ? '' : `<div><span>Tổng ${rcNm()}</span><b>${mny(t.tps)}</b></div><div><span>Tổng sổ</span><b>${mny(t.mine)}</b></div><div class="${t.d ? 'bad' : 'ok'}"><span>Chênh lệch (${rcNm()} − sổ)</span><b>${t.d ? sg : ''}${mny(Math.abs(t.d))}</b></div>`)
      + (rcResult.some(x => x.m && fixKeys(x).length) ? '<button type="button" class="btn sm primary" data-act="rcFixAll">Sửa ' + rcResult.filter(x => x.m && fixKeys(x).length).length + ' ca lệch theo ' + rcNm() + '</button>' : '')
      + (rcResult.some(x => x.s && x.s !== 'ok') ? '<button type="button" class="btn sm" data-act="rcCsv">Xuất CSV dòng lệch</button>' : '') + '</div>';
  }
  const chips = cmp ? '<div class="chips">' + [['', 'Tất cả', rcResult.length], ['ok', 'Khớp', cnt('ok')], ['diff', 'Chưa khớp', cnt('diff')], ['hr', 'Thiếu ở sổ', cnt('hr')], ['mine', 'Thừa ở sổ', cnt('mine')]]
    .map(([v, l, n]) => `<button type="button" class="chip${rcFilter === v ? ' on' : ''}" data-act="rcF" data-v="${v}">${l} · ${n}</button>`).join('') + '</div>' : '';
  el.innerHTML = `<section class="tps-card"><div class="tps-head"><div><h2>${cmp ? 'Kết quả đối soát' : 'Dữ liệu đã dán từ ' + rcNm()}</h2><p>${rcTps.length} dòng</p></div><button type="button" class="eye-b rc-eye" data-act="sal" aria-pressed="${showSal}" aria-label="${showSal ? 'Ẩn lương' : 'Xem lương'}">${ico(showSal ? 'eye' : 'eyeOff')}<span>${showSal ? 'Ẩn lương' : 'Xem lương (S)'}</span></button></div>${done}${money$}${chips}`
    + `<div class="rc-list">${list.map(rcRowHtml).join('') || '<p class="rc-empty">Không có dòng nào</p>'}</div></section>`;
}

const rcGuide = () => '';

function vRecon() {
  if (!rcRestored) { rcRestored = true; if (!hrText) { try { hrText = sessionStorage.getItem(RC_KEY) || ''; } catch {} if (hrText) rcRead(); } }
  const folded = rcTps.length && !rcEdit;
  return '<div class="tps"><div class="rc-grid">'
    + `<section class="card">`
    + '<div class="head"><h3>Đối soát lương</h3></div>'
    + (folded ? '' : rcGuide())
    + `<label class="f" ${folded ? 'hidden' : ''}><textarea id="rcText" class="rc-text" aria-label="Dán dữ liệu" placeholder="Dán bảng TPS, mail HR hoặc timesheet LMS vào đây (Ctrl+V)">${esc(hrText)}</textarea></label>`
    + (folded ? `<div class="rc-fold"><span>Đã đọc <b>${rcTps.length}</b> dòng từ ${rcNm()}</span><button type="button" class="btn sm" data-act="rcEdit">Xem/sửa văn bản</button><button type="button" class="btn sm" data-act="rcClear">Dán lại</button></div>` : '')
    + `<div class="rc-actions"><button type="button" class="btn lg" data-act="rcPaste">Dán từ clipboard</button><button type="button" class="btn primary lg" data-act="rcRun">So sánh &amp; check</button>${rcOkIds().length ? `<button type="button" class="btn lg" data-act="rcCheck">Check ${rcOkIds().length} ca khớp</button>` : ''}</div></section>`
    + '</div><div id="rcOut"></div></div>';
}

const tabPill = document.createElement('b');
tabPill.className = 'tab-pill';
tabPill.setAttribute('aria-hidden', 'true');
function movePill() {
  const bar = $('tabbar');
  if (!bar) return;
  if (tabPill.parentNode !== bar) {
    bar.prepend(tabPill);
    new ResizeObserver(movePill).observe(bar);
  }
  const b = bar.querySelector('[data-tab].on');
  if (!b || !b.offsetWidth) { tabPill.classList.remove('ready'); tabPill.style.opacity = '0'; return; }
  Object.assign(tabPill.style, {
    opacity: '1', width: b.offsetWidth + 'px', height: b.offsetHeight + 'px',
    translate: b.offsetLeft + 'px ' + b.offsetTop + 'px', borderRadius: getComputedStyle(b).borderRadius
  });
  if (!tabPill.classList.contains('ready')) requestAnimationFrame(() => tabPill.classList.add('ready'));
}

function renderChrome() {
  if (cur !== 'lop') Lop.hide();
  Stage.visible(cur === 'lop' || cur === 'oh');
  $('abTitle').textContent = TITLES[cur];
  $('back').hidden = !SUB[cur];
  const hl = SUB[cur] || cur;
  document.querySelectorAll('#tabbar [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === hl));
  movePill();
  const canSel = ['home', 'cal'].includes(cur);
  const selOn = selMode && canSel;
  $('selBar').hidden = !selOn;
  if (selOn) {
    const picked = [...sel].map(findRow).filter(Boolean);
    const allChecked = picked.length > 0 && picked.every(r => r.check);
    const sb = (act, ic, label, cls = '') => `<button type="button" class="sb-b${cls}" data-act="${act}">${ico(ic)}<span>${label}</span></button>`;
    $('selBar').innerHTML = `<div class="sb-n"><b>${sel.size}</b><span>ca đã chọn</span></div>`
      + '<div class="sb-act">' + sb('selAll', 'list', 'Chọn hết') + sb('selChk', 'check', allChecked ? 'Bỏ check' : 'Check') + sb('selDup', 'plus', 'Nhân đôi') + sb('selDel', 'trash', 'Xóa', ' danger') + '</div>'
      + `<button type="button" class="sb-x" data-act="selDone" aria-label="Thoát chế độ chọn">${ico('close')}</button>`;
  }
  const v = $('view');
}

function showSelDay() {
  const box = document.querySelector('#view .tg-scroll'), day = box?.querySelector('.tg-d.sel');
  if (!day) return;
  const a = day.getBoundingClientRect(), b = box.getBoundingClientRect();
  box.scrollLeft += a.left - b.left - (box.clientWidth - a.width) / 2;
}

function renderView() {
  const v = $('view');
  const ae = document.activeElement;
  if (ae && v.contains(ae) && !ae.dataset.pk && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName)) {
    if (ae.id === 'q') fillList();
    if (ae.id === 'rcText') fillRc();
    return;
  }
  const y = window.scrollY;
  const lt = $('hList') ? $('hList').scrollTop : 0;
  if (booting && !rows.length && ['home', 'cal'].includes(cur)) { v.innerHTML = skeleton(); return; }
  if (!$('dlg').open) { Dd.close(); Pk.close(); }
  if (cur !== 'profile') { pfUntil = 0; pfShow = false; }
  if (cur === 'lop') { Lop.render(v); return; }
  if (cur === 'oh') { OH.render(v); return; }
  v.innerHTML = ({ home: vHome, cal: vCal, recon: vRecon, profile: vProfile, quick: vQuick })[cur]();
  Pk.init(v);
  if (cur === 'profile') syncCfgBtn();
  if (cur === 'home') {
    fillList();
    fillNext();
    if ($('hList')) $('hList').scrollTop = lt;
  }
  if (cur === 'recon') fillRc();
  if (cur === 'cal') { fitCal(); showSelDay(); }
  window.scrollTo(0, y);
}

function renderAll() {
  [...sel].forEach(id => { if (!findRow(id)) sel.delete(id); });
  syncTypes();
  renderChrome();
  renderView();
  saveNav();
}

const LOW_END = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4 || !!(navigator.connection && navigator.connection.saveData);
function slideIn(dir) {
  $('view').animate(
    [{ opacity: 0, translate: (dir * 8) + 'px 0' }, { opacity: 1, translate: '0 0' }],
    { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' });
}
function go(v, opts = {}) {
  const was = cur;
  cur = v;
  if (SUB[v] && !opts.pop && was !== v) history.pushState({ v }, '');
  if (!['home', 'cal'].includes(v)) { selMode = false; sel.clear(); }
  const ae = document.activeElement;
  if (ae && ae.blur) ae.blur();
  if (was !== v && SPA_TABS.includes(v)) {
    if (!opts.pop) { try { history.pushState({ tab: v }, '', PAGE[v]); } catch {} }
    document.body.dataset.page = v;
    document.title = PAGE_TITLE[v] || document.title;
  }
  const swap = () => { renderAll(); window.scrollTo(0, 0); };
  swap();
  if (was !== v && !matchMedia('(prefers-reduced-motion:reduce)').matches) slideIn(SPA_TABS.indexOf(v) < SPA_TABS.indexOf(was) ? -1 : 1);
}

const monthKey = () => (cur === 'recon' ? rcYm : month);
function setMonthKey(ym) {
  if (cur === 'recon') rcYm = ym;
  else month = ym;
  renderAll();
}
function navPeriod(n) {
  if (cur === 'cal' && calView !== 'month') { calSel = addDays(calSel, (calView === 'week' ? 7 : 1) * n); month = calSel.slice(0, 7); renderAll(); return; }
  setMonthKey(stepMonth(monthKey(), n));
}

let mdYear = 0, mdKey = '', mdCb = null;
function renderMd() {
  $('mdYear').textContent = mdYear;
  $('mdGrid').innerHTML = Array.from({ length: 12 }, (_, i) => {
    const k = mdYear + '-' + pad(i + 1);
    return `<button type="button" data-m="${k}" class="${k === mdKey ? 'on' : ''}${k === ymOf(new Date()) ? ' cur' : ''}">Th ${i + 1}</button>`;
  }).join('');
}
function openMonthPick(key, cb) {
  mdKey = key;
  mdYear = Number(key.slice(0, 4));
  mdCb = cb;
  renderMd();
  $('monthDlg').showModal();
}

function missingOf(r) {
  const m = [];
  if (!r.type) m.push(['Loại trực', 'type']);
  if (!r.date) m.push(['Ngày', 'date']);
  if (!r.bu) m.push(['Cơ sở', 'bu']);
  if (!r.shift && !(r.start && r.end)) m.push(['Shift', 'shift']);
  else if (!r.start || !r.end) m.push(['Giờ bắt đầu và kết thúc', 'shift']);
  const ru = ruleOf(r.type);
  if (ru.needClass && !String(r.classCode || '').trim()) m.push(['Mã lớp', 'class']);
  if (ru.needLink && !String(r.link || '').trim()) m.push(['Link LMS', 'link']);
  return m;
}
const clearInvalid = () => document.querySelectorAll('#dlg .f.invalid').forEach(x => x.classList.remove('invalid'));
function markInvalid(m) {
  clearInvalid();
  m.forEach(([, k]) => { const f = document.querySelector('#dlg [data-f="' + k + '"]'); if (f) f.classList.add('invalid'); });
}

const lastType = () => { let v = ''; try { v = localStorage.getItem(uk('gv_type')) || ''; } catch {} return TYPES.includes(v) ? v : (TYPES[0] || ''); };
const lastBu = () => { let v = ''; try { v = localStorage.getItem(uk('gv_bu')) || ''; } catch {} return BUS.some(b => b.bu === v) ? v : (BUS[0]?.bu || ''); };

function setSelectVal(el, v) {
  if (v && ![...el.options].some(o => o.value === v)) el.add(new Option(v, v));
  el.value = v || '';
}

function syncBus() {
  const known = new Set(BUS.map(b => b.bu));
  const extra = [...new Set(rows.map(r => r.bu).filter(Boolean))].filter(b => !known.has(b));
  $('fBu').innerHTML = '<option value="">Chọn cơ sở</option>'
    + BUS.map(b => `<option value="${esc(b.bu)}">${esc(b.bu)}${b.name ? ' · ' + esc(b.name) : ''}</option>`).join('')
    + extra.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
}

function syncShifts(extra = '') {
  const list = (shifts || []).map(s => ({ value: s.shift, label: s.shift + (s.time && s.time !== s.shift ? ' · ' + s.time : '') }));
  if (extra && !list.some(o => o.value === extra)) list.push({ value: extra, label: extra });
  $('fShift').innerHTML = '<option value="">Chọn ca</option>' + list.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
}

function SHIFT_KEY() { return uk('gv_shifts'); }
function normTime(x) { return String(x || '').replace(/\s/g, '').replace(/–/g, '-'); }
function readLocalShifts() {
  try {
    const a = JSON.parse(lsGet(SHIFT_KEY()) || '[]');
    return Array.isArray(a) ? a.filter(s => s && /^\d{2}:\d{2}-\d{2}:\d{2}$/.test(s.shift || '')) : [];
  } catch { return []; }
}
function withLocalShifts(list) {
  const out = (list || []).slice();
  readLocalShifts().forEach(l => { if (!out.some(s => normTime(s.time || s.shift) === l.shift || s.shift === l.shift)) insertShift(out, { shift: l.shift, time: l.shift, custom: true }); });
  return out;
}
function insertShift(list, item) {
  const at = list.findIndex(s => /^\d{1,2}:\d{2}/.test(normTime(s.time || s.shift)) && pad2(normTime(s.time || s.shift)) > item.shift);
  if (at < 0) list.push(item); else list.splice(at, 0, item);
}
function pad2(t) { return t.replace(/^(\d):/, '0$1:'); }
function ensureShift(start, end) {
  const key = normTime(start + '-' + end);
  const hit = (shifts || []).find(s => normTime(s.time || s.shift) === key || s.shift === key);
  if (hit) return hit.shift;
  insertShift(shifts, { shift: key, time: key, custom: true });
  const mine = readLocalShifts();
  if (!mine.some(s => s.shift === key)) { mine.push({ shift: key }); lsSet(SHIFT_KEY(), JSON.stringify(mine)); }
  saveCache();
  flushShifts();
  return key;
}
let shiftSyncOff = false, shiftFlushing = false;
async function flushShifts() {
  if (shiftSyncOff || shiftFlushing || !navigator.onLine) return;
  const mine = readLocalShifts();
  if (!mine.length) return;
  shiftFlushing = true;
  try {
    let list = null;
    for (const m of mine) {
      const [start, end] = m.shift.split('-');
      try {
        const r = await Api.addShift(start, end);
        if (r && Array.isArray(r.shifts)) list = r.shifts;
        lsSet(SHIFT_KEY(), JSON.stringify(readLocalShifts().filter(x => x.shift !== m.shift)));
      } catch (e) {
        if (!['NETWORK', 'TIMEOUT', 'SESSION_EXPIRED'].includes(e && e.code)) shiftSyncOff = true;
        break;
      }
    }
    if (list) {
      shifts = withLocalShifts(list);
      saveCache();
      if ($('dlg').open) { const v = $('fShift').value; syncShifts(v); $('fShift').value = v; }
    }
  } finally { shiftFlushing = false; }
}
function renderPills() {
  const list = formType && !TYPES.includes(formType) ? [...TYPES, formType] : TYPES;
  $('fType').innerHTML = list.map(t => `<button type="button" class="pill${t === formType ? ' on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('');
}
function setType(t) {
  formType = t;
  renderPills();
  toggleTypeFields();
}
function toggleTypeFields() {
  $('classWrap').hidden = !hasClass(formType);
  $('cancelWrap').style.display = isTrial(formType) ? 'inline-flex' : 'none';
  if (PAY_RULES.length && !isTrial(formType)) $('fCancelled').checked = false;
  syncStepper();
  renderCo();
  updateSalaryPreview();
}
function syncStepper() {
  const off = $('fCancelled').checked && isTrial(formType);
  ['fStudents', 'fMinus', 'fPlus'].forEach(id => { $(id).disabled = off; });
}
function stepStudents(d) {
  $('fStudents').value = Math.min(MAX_STUDENTS, Math.max(0, (Number($('fStudents').value) || 0) + d));
  renderCo();
  updateSalaryPreview();
}
function onShiftChange() {
  const v = $('fShift').value;
  const found = (shifts || []).find(s => s.shift === v);
  const m = String((found && found.time) || v || '').match(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
  $('fStart').value = m ? pad(m[1]) + ':' + m[2] : '';
  $('fEnd').value = m ? pad(m[3]) + ':' + m[4] : '';
}
const CO_ST = ['WAITING', 'PASSED', 'FAIL', 'CANCELED'];
const CO_BASE = 'https://www.tpsmindx.com/public/checkout/';
const coId = v => {
  const t = String(v || '').trim(), std = t.match(/^https?:\/\/(?:www\.)?tpsmindx\.com\/public\/checkout\/([\w-]+)\/?$/i);
  if (std) return std[1];
  if (/^https?:\/\//i.test(t)) return t;
  const m = t.match(/checkout\/([^/?#\s]+)/i);
  return (m ? m[1] : t).replace(/[^\w-]/g, '');
};
const coUrl = id => (!id ? '' : /^https?:\/\//i.test(id) ? id : CO_BASE + id);
const coBlank = () => ({ candidate: '', course: '', status: 'WAITING', link: '', note: '', consultant: '', lms: false, done: false, stuClass: '', lesson: '', present: false });
function isMk(t) { return String(t || '').trim().toUpperCase() === 'MAKEUP'; }
const mkPast = () => rows.filter(r => isMk(r.type)).sort((a, b) => b.date.localeCompare(a.date)).flatMap(r => r.checkouts || []).filter(Boolean);
function mkSuggest() {
  const past = mkPast();
  [['mkNames', 'candidate'], ['mkClasses', 'stuClass']].forEach(([id, k]) => {
    let el = $(id);
    if (!el) { el = document.createElement('datalist'); el.id = id; document.body.appendChild(el); }
    el.innerHTML = [...new Set(past.map(x => x[k]).filter(Boolean))].map(v => `<option value="${esc(v)}"></option>`).join('');
  });
}
document.addEventListener('change', e => {
  if (e.target.dataset?.co !== 'candidate') return;
  const cls = e.target.closest('.co-row')?.querySelector('[data-co="stuClass"]');
  const hit = mkPast().find(x => x.stuClass && x.candidate === e.target.value.trim());
  if (cls && !cls.value && hit) { cls.value = hit.stuClass; cls.dispatchEvent(new Event('input', { bubbles: true })); }
});
function mkFields(v) {
  const txt = (k, lb, max, ph, list = '') => `<label class="co-fl"><span>${lb}</span><input type="text" data-co="${k}" list="${list}" maxlength="${max}" autocomplete="off" placeholder="${ph}" value="${esc(v[k] || '')}" /></label>`;
  return txt('candidate', 'Họ tên học viên', 100, '', 'mkNames') + `<div class="row2">${txt('stuClass', 'Lớp (mã lớp học viên)', 40, '', 'mkClasses')}${txt('lesson', 'Buổi bù', 60, 'Ví dụ: Buổi 5')}</div>`;
}
let coVals = [];
const coShown = () => isMk(formType) || (isTrial(formType) && !$('fCancelled').checked);
const coCount = () => (coShown() ? Math.min(MAX_STUDENTS, Math.max(0, Number($('fStudents').value) || 0)) : 0);
function coRead() {
  document.querySelectorAll('#coList .co-row').forEach((row, i) => {
    const k = n => row.querySelector('[data-co="' + n + '"]');
    if (k('stuClass')) { coVals[i] = { ...coVals[i], candidate: k('candidate').value.trim(), stuClass: k('stuClass').value.trim(), lesson: k('lesson').value.trim() }; return; }
    const g = c => row.querySelector('.' + c).value.trim();
    coVals[i] = { ...coVals[i], candidate: g('co-cand'), course: g('co-course'), status: g('co-st') || 'WAITING', link: coUrl(coId(g('co-id'))), note: g('co-note'), consultant: g('co-tv'), lms: row.querySelector('.co-lms').checked, done: row.querySelector('.co-done').checked };
  });
}
function renderCo() {
  coRead();
  const box = $('coBox');
  const n = coCount();
  const fixed = isTrial(formType);
  const mk = isMk(formType);
  box.hidden = !fixed && !mk;
  box.querySelector('h3').textContent = mk ? 'Học viên học bù' : 'Checkout, CRM & TPS';
  if (!n) {
    $('coList').innerHTML = '';
    box.hidden = true;
    return;
  }
  const txt = (cls, lb, val, ph = '') => `<label class="co-fl"><span>${lb}</span><input type="text" class="${cls}" autocomplete="off" placeholder="${ph}" value="${esc(val || '')}" /></label>`;
  if (mk) mkSuggest();
  let h = '';
  for (let i = 0; i < n; i++) {
    const v = { ...coBlank(), ...(coVals[i] || {}) };
    if (mk) {
      h += `<div class="co-row"><b class="co-n">HV ${i + 1}</b><div class="co-f">${mkFields(v)}<button type="button" class="btn sm danger co-del" style="justify-self:end" data-i="${i}">✕ Xoá HV này</button></div></div>`;
      continue;
    }
    const id = coId(v.link);
    const opts = CO_ST.map(x => `<option value="${x}"${x === v.status ? ' selected' : ''}>${x}</option>`).join('');
    h += `<div class="co-row"><b class="co-n">HV ${i + 1}</b><div class="co-f">`
      + `<div class="row3">${txt('co-cand', 'Candidate', v.candidate)}${txt('co-course', 'Course', v.course, 'ROB4B')}`
      + `<label class="co-fl"><span>Status</span><select class="co-st st-${v.status.toLowerCase()}">${opts}</select></label></div>`
      + `<label class="co-fl"><span>Tư vấn (sale)</span><input type="text" class="co-tv" autocomplete="off" value="${esc(v.consultant)}" /></label>`
      + `<label class="co-fl"><span>ID checkout</span><div class="lnk-row"><input type="text" class="co-id" inputmode="numeric" autocomplete="off" value="${esc(id)}" /><a class="btn sm co-open" target="_blank" rel="noopener"${id ? ` href="${esc(coUrl(id))}"` : ' hidden'}>Mở ↗</a></div></label>`
      + `<div style="display:flex;gap:20px;padding:4px 0"><label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" class="co-lms" style="width:18px;height:18px;min-height:0;flex:none;margin:0;padding:0;box-shadow:none;accent-color:var(--pri)"${v.lms ? ' checked' : ''} />LMS</label><label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" class="co-done" style="width:18px;height:18px;min-height:0;flex:none;margin:0;padding:0;box-shadow:none;accent-color:var(--pri)"${v.done ? ' checked' : ''} />Done</label></div>`
      + `<label class="co-fl"><span>Ghi chú học viên</span><textarea class="co-note" rows="2" placeholder="Chỉ cho học viên này">${esc(v.note)}</textarea></label><button type="button" class="btn sm danger co-del" style="justify-self:end" data-i="${i}" aria-label="Xoá học viên ${i + 1}">✕ Xoá HV này</button>`
      + `</div></div>`;
  }
  const lost = coVals.slice(n).filter(coFilled).length;
  if (lost) h += `<p class="co-warn">${lost} HV đã nhập thông tin sẽ bị bỏ khi lưu. Tăng lại số HV, rồi dùng ✕ để xoá đúng người.</p>`;
  $('coList').innerHTML = h;
}
const coFilled = v => !!v && (['candidate', 'course', 'link', 'note', 'title', 'crm', 'consultant', 'lms', 'done', 'stuClass', 'lesson', 'present'].some(k => v[k]) || (v.status && v.status !== 'WAITING'));
async function coDel(i) {
  coRead();
  if (coFilled(coVals[i]) && !(await showConfirm('Xoá thông tin HV ' + (i + 1) + (coVals[i].candidate ? ' (' + coVals[i].candidate + ')' : '') + '?', 'Xoá học viên', 'Xoá'))) return;
  const n = coCount();
  coVals.splice(i, 1);
  $('coList').innerHTML = '';
  $('fStudents').value = n - 1;
  renderCo();
  updateSalaryPreview();
}
function coOut() {
  coRead();
  const hidden = !coShown();
  const n = hidden ? coVals.length : coCount();
  if (!n) return [];
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = { ...coBlank(), ...(coVals[i] || {}) };
    out.push({ title: v.title || '', createdAt: v.createdAt || '', candidate: v.candidate, course: v.course, status: CO_ST.includes(v.status) ? v.status : 'WAITING', link: v.link, note: v.note, crm: v.crm || '', tps: v.tpsOwn || v.link, consultant: v.consultant || '', lms: !v.done && !!v.lms, done: !!(v.done && v.link), stuClass: v.stuClass || '', lesson: v.lesson || '', present: !!v.present });
  }
  while (out.length && !['title', 'createdAt', 'candidate', 'course', 'link', 'note', 'crm', 'tps', 'consultant', 'lms', 'done', 'stuClass', 'lesson', 'present'].some(k => out[out.length - 1][k]) && out[out.length - 1].status === 'WAITING') out.pop();
  return out;
}
function syncOpen() {
  const u = safeUrl($('fLink').value.trim());
  $('fOpen').hidden = !u;
  if (u) $('fOpen').href = u;
  if (document.activeElement !== $('fShiftId')) $('fShiftId').value = lmsId(u);
}
$('fLink').closest('.f').insertAdjacentHTML('afterend', '<label class="f"><span>ID</span><input type="text" id="fShiftId" maxlength="300" autocomplete="off" spellcheck="false" placeholder="Tự lấy từ link LMS, hoặc nhập tay" /></label>');
$('fShiftId').addEventListener('input', async () => {
  const raw = $('fShiftId').value.trim(), id = lmsId(raw), link = $('fLink').value.trim();
  if (id) {
    if (link && !lmsId(link) && !(await showConfirm('Thay link LMS đang có bằng link tạo từ ID này?', 'Thay link LMS', 'Thay link'))) return;
    $('fLink').value = lmsUrl(id);
  } else if (!raw && lmsId(link)) $('fLink').value = '';
  else return;
  const u = safeUrl($('fLink').value);
  $('fOpen').hidden = !u;
  if (u) $('fOpen').href = u;
});
$('fShiftId').addEventListener('change', () => {
  const raw = $('fShiftId').value.trim();
  if (raw && !lmsId(raw)) toast('ID gồm 24 ký tự 0-9, a-f', { kind: 'err' });
  syncOpen();
});
function readForm() {
  const type = formType;
  const cancel = (!PAY_RULES.length || isTrial(type)) && $('fCancelled').checked;
  const old = editId ? findRow(editId) : null;
  const r = {
    id: editId || '',
    updatedAt: editId ? editBase : '',
    date: $('fDate').value,
    type,
    bu: $('fBu').value,
    shift: $('fShift').value,
    start: $('fStart').value,
    end: $('fEnd').value,
    cancel,
    students: cancel ? 0 : Number($('fStudents').value) || 0,
    classCode: hasClass(type) ? $('fClass').value.trim() : '',
    link: $('fLink').value.trim(),
    note: $('fNote').value.trim(),
    checkouts: coOut(),
    check: old ? $('fCheck').checked : false,
    pct: old ? old.pct : '',
    salary: 0
  };
  if (isEvent(r)) r.salary = Number($('fEvent').value) || 0;
  r.pct = pctOf(r);
  return r;
}
function updateSalaryPreview() {
  const r = readForm();
  const v = salaryFor(r, editId ? findRow(editId) : null);
  $('fSal').textContent = v ? mny(v) : '—';
  $('fEvent').hidden = !isEvent(r);
  $('fEvent').placeholder = payOf(r.type, r.date).default || '';
  $('fSt').textContent = 'ST: ' + fmtSt(stOf(r.start, r.end)) + ' giờ';
  const badTime = r.start && r.end && r.end <= r.start;
  const clash = r.date && r.start && r.end ? rows.find(x => x.id !== editId && x.date === r.date && !x.cancel && x.start && x.end && x.start < r.end && r.start < x.end) : null;
  $('fClash').textContent = badTime ? 'Giờ kết thúc phải sau giờ bắt đầu' : clash ? 'Trùng giờ ' + clash.start + '-' + clash.end + (clash.bu ? ' (' + clash.bu + ')' : '') : '';
  updateRepeatUI();
}
const nBu = x => String(x || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function matchBu(text) {
  const t = nBu(text);
  if (!t) return '';
  const all = [...BUS.map(b => ({ code: b.bu, name: b.name })), ...rows.filter(r => r.bu).map(r => ({ code: r.bu, name: '' }))];
  const exact = all.find(b => nBu(b.code) === t || (b.name && nBu(b.name) === t));
  if (exact) return exact.code;
  const hits = all.filter(b => b.code && (new RegExp('(^|[^\\p{L}\\d])' + reEsc(nBu(b.code)) + '($|[^\\p{L}\\d])', 'u').test(t) || (b.name && t.includes(nBu(b.name)))));
  hits.sort((x, y) => y.code.length - x.code.length);
  return hits[0] ? hits[0].code : '';
}
function mailClean(raw) {
  return String(raw || '').normalize('NFC')
    .replace(/[\u00a0\u2000-\u200d\u202f\ufeff]/g, ' ')
    .replace(/\r/g, '')
    .split('\n')
    .map(l => l.replace(/^[\s>•·▪●○◦■□✓✔►▶*\-–—]+/, '').replace(/\*+/g, '').trim())
    .join('\n');
}
function parseMail(raw) {
  const t = mailClean(raw);
  const L = CONFIG.MAIL.labels;
  const field = names => {
    const same = t.match(new RegExp('(?:^|\\n)[ \\t]*(?:' + names + ')[ \\t]*(?:[:：]|\\t)[ \\t]*([^\\n]*)', 'i'));
    if (same && same[1].trim()) return same[1].trim();
    const next = t.match(new RegExp('(?:^|\\n)[ \\t]*(?:' + names + ')[ \\t]*[:：]?[ \\t]*\\n[ \\t]*([^\\n]+)', 'i'));
    return next ? next[1].trim() : '';
  };
  const hm = (a, b) => pad(a) + ':' + pad(b || 0);
  const okT = (h, m) => Number(h) <= 23 && Number(m || 0) <= 59;
  const readDate = s => {
    let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return { v: m[1] + '-' + pad(m[2]) + '-' + pad(m[3]), s: s.replace(m[0], ' ') };
    m = s.match(/(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{4})/);
    if (m) return { v: m[3] + '-' + pad(m[2]) + '-' + pad(m[1]), s: s.replace(m[0], ' ') };
    m = s.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})/i);
    if (m) return { v: m[3] + '-' + pad(m[2]) + '-' + pad(m[1]), s: s.replace(m[0], ' ') };
    return { v: '', s };
  };
  const readTime = s => {
    const m = s.match(/(\d{1,2})\s*(?:[:h]\s*(\d{1,2})?)\s*(?:giờ)?\s*(?:đến|tới|->|[-–—~]|to)\s*(\d{1,2})\s*(?:[:h]\s*(\d{1,2})?)?/i);
    if (!m || !okT(m[1], m[2]) || !okT(m[3], m[4])) return { start: '', end: '' };
    const start = hm(m[1], m[2]), end = hm(m[3], m[4]);
    return end > start ? { start, end } : { start: '', end: '' };
  };
  const when = field(L.time);
  let dd = readDate(when), tm = readTime(dd.s);
  if (!dd.v) dd = readDate(t);
  if (!tm.start) tm = readTime(readDate(t).s);
  const linkRaw = field(L.link);
  const pick = s => ((String(s).match(/https?:\/\/[^\s<>"')]+/) || [''])[0]).replace(/[.,;:]+$/, '');
  const link = pick(linkRaw) || pick((t.match(/https?:\/\/lms\.mindx\.edu\.vn[^\s<>"')]*/i) || [''])[0]) || pick(t);
  return { bu: field(L.bu), date: dd.v, start: tm.start, end: tm.end, type: field(L.type), link };
}
function applyMail() {
  const box = $('mailMsg');
  const text = $('fMail').value;
  box.className = 'mail-msg';
  if (!text.trim()) { box.textContent = ''; return; }
  const p = parseMail(text), got = [], miss = [];
  if (p.date) { $('fDate').value = p.date; got.push(fmtFull(p.date)); } else miss.push('ngày');
  if (p.start && p.end) {
    const hit = (shifts || []).find(s => normTime(s.time || s.shift) === p.start + '-' + p.end);
    syncShifts(hit ? hit.shift : '');
    $('fShift').value = hit ? hit.shift : '';
    $('fStart').value = p.start;
    $('fEnd').value = p.end;
    got.push(hit ? hit.shift : p.start + '–' + p.end);
  } else miss.push('giờ');
  if (p.bu) {
    const known = matchBu(p.bu);
    if (known) { setSelectVal($('fBu'), known); got.push(known); } else miss.push('cơ sở "' + p.bu + '"');
  } else miss.push('cơ sở');
  if (p.type) {
    const n = x => nBu(x);
    const t = [...TYPES].sort((a, b) => b.length - a.length).find(x => new RegExp('(^|[^\\p{L}\\d])' + reEsc(n(x)) + '($|[^\\p{L}\\d])', 'u').test(n(p.type)));
    if (t) { setType(t); got.push(t); } else miss.push('loại "' + p.type.slice(0, 30) + '"');
  }
  if (p.link) { $('fLink').value = p.link; syncOpen(); got.push('link LMS'); }
  updateSalaryPreview();
  if (!got.length) { box.classList.add('bad'); box.textContent = 'Không nhận ra nội dung mail'; return; }
  const need = missingOf(readForm()).map(x => x[0]);
  box.textContent = 'Đã điền: ' + got.join(' · ')
    + (miss.length ? ' · Không đọc được: ' + miss.join(', ') : '')
    + (need.length ? ' · Còn thiếu: ' + need.join(', ') : ' · Sẵn sàng, bấm Lưu ca');
  if (miss.length || need.length) box.classList.add('bad');
}
function renderQuick() {
  const seen = new Set(), out = [];
  [...rows].sort((a, b) => String(b.date).localeCompare(String(a.date))).forEach(r => {
    const k = [r.type, r.bu, r.shift].join('|');
    if (r.type && !seen.has(k) && out.length < 5) { seen.add(k); out.push(r); }
  });
  $('quickChips').innerHTML = out.map((r, i) => `<button type="button" class="chip" data-qi="${i}">${esc([r.type, r.bu, r.shift].filter(Boolean).join(' · '))}</button>`).join('');
  $('quickChips')._q = out;
  $('quickBox').hidden = !out.length || !!editId;
}
const startDow = () => { const v = $('fDate').value; return v ? parseYmd(v).getDay() : -1; };
const effDows = () => { const s = new Set(repeatDows); const d = startDow(); if (d >= 0) s.add(d); return s; };
function renderDows() {
  const lock = startDow();
  $('fDows').innerHTML = DOW_PILLS.map(([d, l]) => d === lock
    ? `<button type="button" class="pill on locked" data-d="${d}" disabled title="Thứ của ngày bắt đầu, luôn được lặp">${l}</button>`
    : `<button type="button" class="pill${repeatDows.has(d) ? ' on' : ''}" data-d="${d}">${l}</button>`).join('');
}
function repeatDates() {
  const from = $('fDate').value, to = $('fUntil').value;
  if (!from || !to || to < from) return [];
  const dows = effDows(), out = [];
  for (let d = from; d <= to && out.length <= MAX_REPEAT; d = addDays(d, 1)) {
    if (dows.has(parseYmd(d).getDay())) out.push(d);
  }
  return out;
}
const sameShift = (a, b) => ['date', 'type', 'bu', 'shift', 'start', 'end'].every(k => String(a[k] ?? '') === String(b[k] ?? ''));
function repeatPlan() {
  const base = readForm();
  const cls = base.classCode, first = Number($('fSess').value) || 1;
  const dates = repeatDates(), fresh = [], skipped = [];
  dates.forEach((date, i) => {
    const r = { ...base, date, note: [cls ? cls + ' Buổi ' + pad(first + i) : '', base.note].filter(Boolean).join(' · ') };
    (rows.some(x => sameShift(x, r)) ? skipped : fresh).push(r);
  });
  return { dates, fresh, skipped };
}
function updateRepeatUI() {
  const isOn = $('fRepeat').checked && !editId;
  $('repeatFields').hidden = !isOn;
  $('noteField').hidden = isOn;
  if (!isOn) { $('fSave').textContent = 'Lưu ca'; return; }
  const { dates, fresh } = repeatPlan();
  $('fSave').textContent = fresh.length && dates.length <= MAX_REPEAT ? 'Tạo ' + fresh.length + ' ca' : 'Tạo lịch';
}
function onRepeatToggle() {
  if ($('fRepeat').checked) {
    const from = $('fDate').value;
    if (from && (!$('fUntil').value || $('fUntil').value < from)) $('fUntil').value = addDays(from, 84);
    renderDows();
  }
  updateRepeatUI();
}
function openForm(id = null, preset = null, isDup = false) {
  if (!id && !preset) preset = readDraft();
  syncTypes();
  syncBus();
  editId = id || null;
  editBase = '';
  const t = today();
  const base = { date: cur === 'cal' ? calSel : (t.startsWith(month) ? t : month + '-01'), type: lastType(), bu: lastBu(), shift: '', start: '', end: '', cancel: false, students: 0, link: '', note: '' };
  const r = id ? findRow(id) : preset ? { ...base, ...preset } : base;
  if (!r) return;
  editBase = id ? r.updatedAt || '' : '';
  let shiftVal = r.shift || '';
  if (!shiftVal && r.start && r.end) {
    const hit = (shifts || []).find(s => String(s.time || s.shift || '').replace(/\s/g, '').replace(/–/g, '-') === r.start + '-' + r.end);
    if (hit) shiftVal = hit.shift;
  }
  syncShifts(shiftVal);
  $('dTitle').textContent = id ? 'Sửa ca' : isDup ? 'Nhân đôi ca' : 'Thêm ca';
  $('fDate').value = r.date;
  setSelectVal($('fBu'), r.bu);
  $('fShift').value = shiftVal;
  $('fStart').value = r.start || '';
  $('fEnd').value = r.end || '';
  $('fCancelled').checked = !!r.cancel;
  $('fStudents').value = r.students || 0;
  $('fClass').value = r.classCode || '';
  $('fLink').value = r.link || '';
  syncOpen();
  $('fNote').value = r.note || '';
  $('fCheck').checked = !!(id && r.check);
  $('chkWrap').hidden = !id;
  coVals = (r.checkouts || []).map((x, i) => ({ ...coBlank(), title: x.title || '', createdAt: x.createdAt || '', crm: x.crm || '', tpsOwn: x.tps && x.link && x.tps !== x.link ? x.tps : '', candidate: x.candidate || '', course: x.course || '', status: CO_ST.includes(x.status) ? x.status : 'WAITING', link: coUrl(coId(x.link || (i === 0 ? x.tps : '') || '')), note: x.note || '', consultant: x.consultant || '', lms: !!x.lms, done: !!x.done, stuClass: x.stuClass || '', lesson: x.lesson || '', present: !!x.present }));
  $('fEvent').value = isEvent(r) && r.salary > 0 ? r.salary : '';
  $('coList').innerHTML = '';
  $('fDel').hidden = !id;
  $('fDup').hidden = !id;
  $('fNext').hidden = !!id;
  $('mailBox').hidden = !!id;
  $('fMail').value = '';
  $('mailMsg').textContent = '';
  $('mailMsg').className = 'mail-msg';
  $('repeatBox').hidden = !!id;
  $('fRepeat').checked = false;
  $('fSess').value = 1;
  $('fUntil').value = '';
  repeatDows = new Set();
  renderDows();
  clearInvalid();
  renderQuick();
  setType(r.type);
  renderCo();
  formClean($('dlg'));
  clearTimeout(autoTimer);
  autoSig = sigOf(readForm());
  if (!$('dlg').open) $('dlg').showModal();
  $('dlg').querySelector('.sh-body').scrollTop = 0;
  if (!id && !isDup) $('fMail').focus({ preventScroll: true });
}
function dupForm() {
  if (!editId) return;
  const r = readForm();
  $('dlg').close();
  openForm(null, { ...r, date: today(), cancel: false, check: false, checkouts: [] }, true);
}
async function saveForm(next = false) {
  clearTimeout(autoTimer);
  const miss = missingOf(readForm());
  markInvalid(miss);
  if (miss.length) return toast('Còn thiếu: ' + miss.map(x => x[0]).join(', '), { ms: 4500 });
  if ($('fEnd').value <= $('fStart').value) return toast('Giờ kết thúc phải sau giờ bắt đầu');
  const link = $('fLink').value.trim();
  if (link && !safeUrl(link)) return toast('Link LMS không hợp lệ');
  if (!$('fShift').value && $('fStart').value && $('fEnd').value) {
    const sv = ensureShift($('fStart').value, $('fEnd').value);
    syncShifts(sv);
    $('fShift').value = sv;
  }
  const old = editId ? findRow(editId) : null;
  let list;
  if ($('fRepeat').checked && !editId) {
    const from = $('fDate').value, to = $('fUntil').value;
    if (!to || to < from) return toast('Chọn ngày kết thúc sau ngày bắt đầu');
    const plan = repeatPlan();
    if (plan.dates.length > MAX_REPEAT) return toast('Tối đa ' + MAX_REPEAT + ' ca mỗi lần');
    if (!plan.fresh.length) return toast('Các ca này đã có');
    list = plan.fresh;
  } else {
    list = [readForm()];
  }
  list.forEach(r => {
    r.id = r.id || newId();
    r.salary = salaryFor(r, old);
  });
  const zero = list.filter(r => !r.salary).length;
  if (zero && !(await showConfirm('Chưa có đơn giá cho ' + zero + ' ca. Vẫn lưu với lương 0 đ?', 'Lương = 0'))) return;
  try {
    localStorage.setItem(uk('gv_bu'), list[0].bu);
    if (list[0].type) localStorage.setItem(uk('gv_type'), list[0].type);
  } catch {}
  const again = next === true && !editId && !$('fRepeat').checked;
  const keep = { date: list[0].date, type: list[0].type, bu: list[0].bu, shift: list[0].shift, start: list[0].start, end: list[0].end };
  $('dlg').close();
  if ((cur === 'home' || cur === 'cal') && !$('fRepeat').checked) {
    month = list[0].date.slice(0, 7);
    if (cur === 'cal') calSel = list[0].date;
  }
  if (!old) lsDel(draftKey());
  commitRows(list, list.length > 1 ? 'Đã tạo ' + list.length + ' ca' : 'Đã lưu ca');
  if (again) openForm(null, keep);
}
let autoTimer = 0, autoSig = '';
const draftKey = () => uk('gv_newdraft');
const sigOf = r => JSON.stringify({ ...wire(r), updatedAt: '' });
const readDraft = () => { try { return JSON.parse(lsGet(draftKey()) || 'null'); } catch { return null; } };
function autoSave() {
  clearTimeout(autoTimer);
  if (!$('dlg').open || saving) return;
  const r = readForm(), sig = sigOf(r);
  if (sig === autoSig) return;
  if (!editId) {
    autoSig = sig;
    lsSet(draftKey(), JSON.stringify(r));
    return;
  }
  const old = findRow(editId);
  if (!old || conf.has(editId) || missingOf(r).length || r.end <= r.start) return;
  if (r.link && !safeUrl(r.link)) return;
  if (coShown() && coVals.slice(coCount()).some(coFilled)) return;
  if (!r.shift) {
    r.shift = ensureShift(r.start, r.end);
    syncShifts(r.shift);
    $('fShift').value = r.shift;
  }
  r.salary = salaryFor(r, old);
  syncQ();
  const before = queue.length;
  queue = queue.filter((o, i) => !(o.k === 'save' && o.rows.length === 1 && o.rows[0].id === r.id && !(i === 0 && (flushing || flushP))));
  if (queue.length !== before) saveQueue();
  autoSig = sigOf(readForm());
  commitRows([r]);
  formClean($('dlg'));
}
const autoLater = () => { clearTimeout(autoTimer); autoTimer = setTimeout(autoSave, 700); };
['input', 'change', 'click'].forEach(t => $('f').addEventListener(t, autoLater));
window.autoSaveNow = d => { if (d.id === 'dlg' && editId) autoSave(); };
$('dlg').addEventListener('close', () => { if (autoTimer && !$('dlg').open) { clearTimeout(autoTimer); autoTimer = 0; } });
$('dlg').addEventListener('discard', () => { clearTimeout(autoTimer); if (!editId) lsDel(draftKey()); });
addEventListener('pagehide', autoSave);
document.addEventListener('visibilitychange', () => { if (document.hidden) autoSave(); });
function openDup() {
  const list = [...sel].map(findRow).filter(Boolean).sort(byDateAsc);
  if (!list.length) return;
  $('dupTitle').textContent = 'Nhân đôi ' + list.length + ' ca';
  $('dupFrom').value = today();
  $('dupDlg').showModal();
}
function endSel() {
  selMode = false;
  sel.clear();
}
async function bulkDelete() {
  const list = [...sel].map(findRow).filter(Boolean);
  if (!list.length) return;
  if (list.length > 10 && !(await showConfirm('Xóa ' + list.length + ' ca đã chọn?', 'Xóa ca'))) return;
  endSel();
  deleteRows(list);
}
function bulkCheck() {
  const list = [...sel].map(findRow).filter(Boolean);
  if (!list.length) return;
  const v = !list.every(r => r.check);
  endSel();
  const prev = list.map(r => ({ id: r.id, check: !!r.check }));
  setChecked(list.map(r => r.id), v);
  toast(v ? 'Đã check ' + list.length + ' ca' : 'Đã bỏ check ' + list.length + ' ca', {
    label: 'Hoàn tác',
    ms: 5000,
    onAction: () => {
      setChecked(prev.filter(p => p.check).map(p => p.id), true);
      setChecked(prev.filter(p => !p.check).map(p => p.id), false);
    }
  });
}
function toggleSel(id) {
  if (sel.has(id)) sel.delete(id);
  else sel.add(id);
  selMode = sel.size > 0;
  renderAll();
}
function toggleSal() {
  showSal = !showSal;
  saveSal();
  renderAll();
  if ($('dlg').open) updateSalaryPreview();
}
function syncCfgBtn() {
  const b = $('cfgSave');
  if (!b) return;
  b.disabled = ![...document.querySelectorAll('#view [data-k]')].some(i => i.value.trim() !== String(cfg[i.dataset.k] || '').trim());
}
function rsHtml(id) {
  if (rej[id]) return `<div class="rs-line bad"><i></i><b>Bị từ chối</b><span>${esc(rej[id])}</span><button type="button" class="rs-btn" data-act="rsRetry">Gửi lại</button></div>`;
  if (conf.has(id)) return `<div class="rs-line warn"><i></i><b>Xung đột</b><span>Ca đã bị sửa ở nơi khác</span><button type="button" class="rs-btn" data-act="rsConf">Xử lý</button></div>`;
  if (qIds.has(id)) return '<div class="rs-line pend"><i></i><b>Chờ gửi</b></div>';
  return '';
}
function paintRowStates() {
  document.querySelectorAll('#view .it[data-id], #view .rw[data-id]').forEach(el => {
    const host = el.classList.contains('it') ? el.querySelector('.it-body') : el.querySelector('td.tm');
    if (!host) return;
    const old = host.querySelector('.rs-line');
    if (old) old.remove();
    const h = rsHtml(el.dataset.id);
    if (h) host.insertAdjacentHTML('beforeend', h);
  });
}
const coText = r => {
  const keys = ['title', 'createdAt', 'candidate', 'course', 'link', 'note', 'crm', 'tps', 'consultant', 'stuClass', 'lesson'];
  const a = (r.checkouts || []).map(x => x || {});
  const empty = x => (x.status || 'WAITING') === 'WAITING' && !keys.some(k => x[k]);
  while (a.length && empty(a[a.length - 1])) a.pop();
  return a.map((x, i) => 'HV ' + (i + 1) + ': ' + [x.status || 'WAITING', ...keys.map(k => x[k]), x.lms && 'LMS', x.done && 'Done'].filter(Boolean).join(' · ')).join(' | ') || '—';
};
const CF = [
  ['Giờ', r => [r.start, r.end].filter(Boolean).join(' – ') || '—', 1],
  ['Lương', r => money(r.salary), 1],
  ['Cơ sở', r => r.bu || '—', 1],
  ['Ngày', r => fmtFull(r.date) || '—'],
  ['Loại', r => r.type || '—'],
  ['Ca / Shift', r => r.shift || '—'],
  ['Học viên', r => String(Number(r.students) || 0)],
  ['Mã lớp', r => r.classCode || '—'],
  ['Cancel', r => (r.cancel ? 'Có' : 'Không')],
  ['Đã check', r => (r.check ? 'Có' : 'Không')],
  ['Link LMS', r => r.link || '—'],
  ['Ghi chú', r => r.note || '—'],
  ['Checkout', coText],
  ['%', r => (r.pct === '' || r.pct == null ? '—' : String(r.pct))]
];
function askConflict(mine, srv, i, n) {
  return new Promise(resolve => {
    let dlg = $('confDlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'confDlg';
      dlg.className = 'sheet';
      dlg.innerHTML = '<div class="sh-head"><h2 id="cfTitle"></h2></div><div class="sh-body" id="cfBody"></div><div class="sh-foot"><button type="button" class="btn" id="cfTheirs"></button><button type="button" class="btn primary" id="cfMine">Giữ bản của tôi</button></div>';
      document.body.appendChild(dlg);
    }
    const body = CF.map(([label, fn, always]) => {
      const a = fn(mine), b = srv ? fn(srv) : '—', diff = a !== b;
      if (!always && !diff) return '';
      const sh = v => (label === 'Lương' && !showSal ? MASK : v);
      return `<tr><td>${label}</td><td${diff ? ' class="diff"' : ''}>${esc(sh(a))}</td><td${diff ? ' class="diff"' : ''}>${esc(sh(b))}</td></tr>`;
    }).join('');
    $('cfTitle').textContent = 'Ca bị sửa ở nơi khác' + (n > 1 ? ` (${i}/${n})` : '');
    $('cfBody').innerHTML = `<p class="hint">${esc(fmtFull(mine.date))} · ${esc(mine.type)}${mine.bu ? ' · ' + esc(mine.bu) : ''}. ${srv ? 'Chọn bản muốn giữ, ô tô vàng là chỗ khác nhau.' : 'Ca này đã bị xóa ở nơi khác.'}</p>`
      + `<table class="cf-t"><thead><tr><th></th><th>Của tôi</th><th>${srv ? 'Bản mới' : 'Đã xóa'}</th></tr></thead><tbody>${body}</tbody></table>`;
    $('cfTheirs').textContent = srv ? 'Lấy bản mới' : 'Bỏ ca này';
    const done = v => { dlg.onclose = null; if (dlg.open) dlg.close(); resolve(v); };
    $('cfMine').onclick = () => done('mine');
    $('cfTheirs').onclick = () => done('theirs');
    dlg.onclose = () => resolve(null);
    if (!dlg.open) dlg.showModal();
  });
}
async function openConflicts() {
  if (confBusy || !conf.size || !navigator.onLine) return;
  confBusy = true;
  let handled = 0;
  try {
    const d = await Api.bootstrap('');
    const srv = new Map((d.rows || []).map(r => [r.id, r]));
    const ids = [...conf].filter(id => findRow(id));
    [...conf].forEach(id => { if (!findRow(id)) conf.delete(id); });
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k], mine = findRow(id), s = srv.get(id);
      if (s && CF.every(([, fn]) => fn(mine) === fn(s))) { mine.updatedAt = s.updatedAt; conf.delete(id); continue; }
      const pick = await askConflict(mine, s, k + 1, ids.length);
      if (!pick) { confSnooze = true; break; }
      conf.delete(id);
      handled++;
      if (pick === 'mine' && !s) { dropLocal([id]); commitRows([{ ...mine, id: newId(), updatedAt: '' }]); }
      else if (pick === 'mine') { mine.updatedAt = s.updatedAt; commitRows([mine]); }
      else if (s) putLocal([s]);
      else dropLocal([id]);
    }
  } catch (e) {
    if (e.code !== 'SESSION_EXPIRED') toast('Chưa tải được bản mới: ' + e.message);
  } finally {
    confBusy = false;
    saveFlags();
    saveCache();
    renderAll();
    if (handled) toast('Đã xử lý ' + handled + ' ca xung đột');
  }
}
const diffRows = () => (flt.all ? rows : monthRows()).filter(r => { const e = calcSalary(r); return e && e !== r.salary; });
function fixBtn() {
  const n = diffRows().length;
  return n ? `<button type="button" class="btn block fix-all" data-act="fixDiff">Sửa ${n} ca lương lệch đơn giá${flt.all ? '' : ' (tháng đang xem)'}</button>` : '';
}
async function fixDiff() {
  const list = diffRows();
  if (!list.length) return toast('Không có ca nào lệch đơn giá', { kind: 'info' });
  const fixed = list.map(r => ({ ...r, salary: calcSalary(r) }));
  const ok = await showConfirm(`Tính lại lương ${list.length} ca theo đơn giá hiệu lực tại ngày của từng ca? Tổng lương ${mny(sumSal(list))} → ${mny(sumSal(fixed))}.`, 'Sửa lương hàng loạt');
  if (!ok) return;
  commitRows(fixed, 'Đã sửa lương ' + fixed.length + ' ca');
  if ($('fltDlg').open) $('fltBody').innerHTML = fltHtml();
}
const ACT = {
  prev: () => navPeriod(-1),
  next: () => navPeriod(1),
  goToday: () => {
    if (cur === 'recon') rcYm = ymOf(new Date());
    else { month = ymOf(new Date()); calSel = today(); }
    renderAll();
  },
  pickMonth: () => openMonthPick(monthKey(), setMonthKey),
  chk: b => {
    const it = b.closest('.it, .rw');
    const r = it && findRow(it.dataset.id);
    if (r) setChecked([r.id], !r.check);
  },
  fixDiff,
  rsRetry: b => {
    const it = b.closest('[data-id]'), r = it && findRow(it.dataset.id);
    if (r) commitRows([r], 'Đã gửi lại ca');
  },
  rsConf: () => { confSnooze = false; openConflicts(); },
  add: () => openForm(),
  addDate: () => openForm(null, { date: calSel }),
  copyPrev: copyPrevMonth,
  nxPrev: () => { nxIdx--; fillNext(); },
  nxNext: () => { nxIdx++; fillNext(); },
  upMore: () => { upOpen = !upOpen; fillList(); },
  fst: b => { flt.st = b.dataset.v; renderAll(); },
  alr: b => {
    const k = b.dataset.v;
    if (k === 'late') { flt.st = 'chua'; renderAll(); }
    else if (k === 'dup') { calSel = monthIssues().dup[0] || calSel; goPage('cal'); }
    else { flt[k] = true; renderAll(); }
    const l = $('hList'); if (l && k !== 'dup') l.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  ftype: b => { flt.type = flt.type === b.dataset.v ? '' : b.dataset.v; renderAll(); },
  openFlt,
  fscope: b => { flt.all = b.dataset.v === 'a'; refreshFlt(); },
  fbu: b => { flt.bu = flt.bu === b.dataset.v ? '' : b.dataset.v; refreshFlt(); },
  fftype: b => { flt.type = flt.type === b.dataset.v ? '' : b.dataset.v; refreshFlt(); },
  ffst: b => { flt.st = flt.st === b.dataset.v ? '' : b.dataset.v; refreshFlt(); },
  fltClear: () => { resetFlt(); const q = $('q'); if (q) q.value = ''; refreshFlt(); },
  fflag: b => { flt[b.dataset.v] = !flt[b.dataset.v]; refreshFlt(); },
  selMode: () => { selMode = !selMode; if (!selMode) sel.clear(); renderAll(); },
  selChk: bulkCheck,
  selDup: openDup,
  selDel: bulkDelete,
  selDone: () => { endSel(); renderAll(); },
  selAll: () => KEY_ACT.all(),
  calEv: b => showRowInfo(b.dataset.id),
  calDay: b => { if (calView === 'month' && b.classList.contains('cv-cell')) calView = 'day'; calSel = b.dataset.d; month = calSel.slice(0, 7); renderAll(); },
  calType: b => { const v = b.dataset.v; if (calHide.has(v)) calHide.delete(v); else calHide.add(v); renderAll(); },
  calMini: b => { month = stepMonth(month, Number(b.dataset.v)); calSel = month + '-01'; renderAll(); },
  calView: b => { calView = ['day', 'week'].includes(b.dataset.v) ? b.dataset.v : 'month'; renderAll(); },
  saveCfg,
  unlockCfg: unlockProfile,
  rowInfo: b => { const row = b.closest('[data-id]'); if (row) showRowInfo(row.dataset.id); },
  pfEye: () => { pfShow = !pfShow; renderAll(); },
  lockCfg: pfLock,
  applyRank,
  delRank: b => saveHist(parseHist().filter(x => x.from !== b.dataset.from), 'Đã xóa mốc rank'),
  rkReload: async () => {
    if (!navigator.onLine) return toast('Đang offline');
    { const s = $('rkSel'), f = $('rkFrom'); if (s) rkPick = s.value; if (f) rkFromPick = f.value; }
    try {
      const d = await Api.catalog();
      ranks = d.ranks || [];
      rankVers = d.rankVersions || [];
      BUS = d.bus || [];
      LINKS = d.links || [];
      shifts = withLocalShifts(d.shifts);
      setRules(d.types);
      setPayRules(d.payRules);
      syncTypes();
      const fixed = repairSalaries();
      saveCache();
      renderAll();
      toast('Đã tải lại đơn giá');
      if (fixed) flush();
    } catch (e) {
      if (e.code !== 'SESSION_EXPIRED') toast('Lỗi: ' + e.message);
    }
  },
  rcRun: () => {
    hrText = $('rcText').value;
    rcSave();
    rcEdit = false;
    rcFilter = '';
    rcRead();
    rcResult = rcTps.length ? compareTps(rcTps) : [];
    if (!rcTps.length) toast('Không nhận dạng được dữ liệu. Hãy dán bảng từ TPS, mail HR hoặc timesheet LMS, gồm cả dòng tiêu đề', { ms: 4500 });
    else {
      const ids = rcOkIds();
      if (ids.length) setChecked(ids, true);
      const n = k => rcResult.filter(x => x.s === k).length;
      toast(rcNm() + ': đã check ' + ids.length + ' ca · Chưa khớp ' + n('diff') + ' · Thiếu ở sổ ' + n('hr') + ' · Thừa ở sổ ' + n('mine')
        + (rcTps.some(h => h.cancelled) ? ' · ' + rcTps.filter(h => h.cancelled).length + ' ca hủy (không lương, không ghi sổ)' : '')
        + (rcTps.some(h => h.ohOnly) ? ' · Chưa đối soát ca Class (dán timesheet xuất từ LMS)' : ''), { ms: 6000 });
    }
    $('rcText').blur();
    renderAll();
  },
  rcPaste: async () => {
    let t = '';
    try { t = await navigator.clipboard.readText(); } catch {}
    if (!t || !t.trim()) return toast('Không đọc được clipboard, hãy dán thủ công vào ô bên trên');
    $('rcText').value = t;
    ACT.rcRun();
  },
  rcCsv,
  rcOpen: b => { if (findRow(b.dataset.id)) openForm(b.dataset.id); else toast('Ca này không còn trong sổ'); },
  rcAdd: b => {
    const h = rcTps[Number(b.dataset.i)];
    if (!h) return;
    const t = rcTypeOf(h.role), p = { date: h.date, start: h.start };
    if (h.end) p.end = h.end;
    else if (h.cong > 0 && h.start) { const e = addMinS(h.start, Math.round(h.cong * 60)); if (e) p.end = e; }
    if (isTrial(t) || allRanks().some(z => z.type === t)) p.type = t;
    if (h.bu) p.bu = rcBuOf(h.bu);
    if (!isTrial(t) && h.lop) p.classCode = h.lop;
    if (h.students) p.students = Math.min(MAX_STUDENTS, Math.max(0, h.students));
    openForm(null, p);
  },
  rcFix: b => { const x = rcResult.find(z => z.m && z.m.id === b.dataset.id); if (x) rcApply([{ x, cols: [b.dataset.col] }]); },
  closeOpen: () => closeOpen(),
  tsOpen: () => tsOpen(),
  rcFixRow: b => { const x = rcResult.find(z => z.m && z.m.id === b.dataset.id); if (x) rcApply([{ x, cols: fixKeys(x) }]); },
  rcFixAll: async () => {
    const items = rcResult.filter(x => x.m && fixKeys(x).length).map(x => ({ x, cols: fixKeys(x) }));
    if (!items.length) return;
    if (!(await showConfirm('Sửa ' + items.length + ' ca trong sổ theo dữ liệu ' + rcNm() + '? Giá trị ở các cột đang lệch sẽ bị thay bằng giá trị của ' + rcNm() + '.', 'Sửa tất cả'))) return;
    rcApply(items);
  },
  rcEdit: () => { rcEdit = true; renderAll(); const t = $('rcText'); if (t) t.focus(); },
  rcClear: () => { hrText = ''; rcSave(); rcTps = []; rcSrc = ''; rcResult = []; rcFilter = ''; rcEdit = true; renderAll(); const t = $('rcText'); if (t) t.focus(); },
  rcCheck: () => {
    const ids = rcOkIds();
    if (ids.length) { setChecked(ids, true); toast('Đã check ' + ids.length + ' ca khớp'); }
  },
  rcChk: b => { const r = findRow(b.dataset.id); if (r) setChecked([r.id], !r.check); },
  rcF: b => { rcFilter = b.dataset.v; fillRc(); },
  rcAll: async () => {
    const set = new Set(rcMonths()), skip = rcVoidIds();
    const ids = rows.filter(r => set.has(r.date.slice(0, 7)) && !r.check && !skip.has(r.id)).map(r => r.id);
    if (!ids.length) return;
    const bad = rcResult.filter(x => x.s !== 'ok').length;
    if (!(await showConfirm('Check ' + ids.length + ' ca còn lại trong sổ của ' + [...set].map(monthLabel).join(', ') + (bad ? ' (còn ' + bad + ' dòng chưa khớp với ' + rcNm() + ')' : '') + '?', 'Check tất cả'))) return;
    setChecked(ids, true);
    toast('Đã check ' + ids.length + ' ca');
  },
  goProfile: () => goPage('profile'),
  sal: toggleSal
};
const inList = () => ['home', 'cal'].includes(cur);
const needSel = fn => () => { if (inList() && sel.size) fn(); else toast('Chọn ca trước (phím ' + keyOf('all') + ' để chọn tất cả)'); };
const KEY_ACT = {
  home: () => goPage('home'),
  cal: () => goPage('cal'),

  profile: () => goPage('profile'),
  recon: () => goPage('recon'),
  lop: () => goPage('lop'),
  oh: () => goPage('oh'),
  quick: () => goPage('quick'),
  set: () => goPage('set'),
  add: () => openForm(),
  prev: () => { if (['home', 'cal', 'recon'].includes(cur)) navPeriod(-1); },
  next: () => { if (['home', 'cal', 'recon'].includes(cur)) navPeriod(1); },
  sal: toggleSal,
  find: () => {
    if (cur !== 'home') go('home');
    setTimeout(() => { const q = $('q'); if (q) { q.focus(); q.select(); } }, cur === 'home' ? 0 : 320);
  },
  all: () => {
    if (!inList()) return;
    const ids = [...document.querySelectorAll('#view .it, #view .rw')].map(x => x.dataset.id);
    if (!ids.length) return;
    const full = ids.every(id => sel.has(id));
    ids.forEach(id => (full ? sel.delete(id) : sel.add(id)));
    selMode = sel.size > 0;
    renderAll();
  },
  check: needSel(bulkCheck),
  dup: needSel(openDup),
  del: needSel(bulkDelete)
};
document.addEventListener('keydown', e => {
  const t = e.target;
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || $('app').hidden) return;
  if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
  if (document.querySelector('dialog[open]')) return;
  const k = normKey(e);
  if (!k) return;
  const hit = DEFAULT_KEYS.find(([id]) => keyOf(id) === k);
  if (!hit || !KEY_ACT[hit[0]]) return;
  e.preventDefault();
  KEY_ACT[hit[0]]();
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'typeSel') { flt.type = t.value; t.blur(); renderAll(); }
  else if (t.id === 'rkSel') { rkPick = t.value; setTimeout(renderAll, 0); }
  else if (t.id === 'rkFrom') rkFromPick = t.value;
});
document.addEventListener('click', e => {
  if (lpFired) { lpFired = false; e.preventDefault(); return; }
  const ae = document.activeElement;
  if (ae && ae !== e.target && $('view').contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && !e.target.closest('input,textarea,select,label')) ae.blur();
  const pk = e.target.closest('#view .pick-box');
  if (pk) {
    const row = pk.closest('[data-id]');
    if (row) { toggleSel(row.dataset.id); return; }
  }
  const b = e.target.closest('[data-act]');
  if (b && ACT[b.dataset.act]) { trackBtn(b, ACT[b.dataset.act](b, e)); return; }
  const lk = e.target.closest('a');
  if (lk) {
    const row = lk.closest('#view [data-id]');
    if (row) markOpened(row.dataset.id);
    return;
  }
  const it = e.target.closest('#view .it, #view .rw');
  if (it) {
    if (selMode) toggleSel(it.dataset.id);
    else showRowInfo(it.dataset.id);
  }
});
const view = $('view');
view.addEventListener('pointerdown', e => {
  const it = e.target.closest('.it, .rw');
  if (!it || selMode || e.target.closest('button,a')) return;
  clearTimeout(lpT);
  lpFired = false;
  lpT = setTimeout(() => {
    lpFired = true;
    selMode = true;
    sel.add(it.dataset.id);
    Sfx.play('tap');
    if (Sfx.get().haptic && navigator.vibrate) navigator.vibrate(12);
    renderAll();
  }, 480);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => view.addEventListener(ev, () => {
  clearTimeout(lpT);
  if (lpFired) setTimeout(() => { lpFired = false; }, 400);
}));
window.addEventListener('scroll', () => clearTimeout(lpT), { passive: true });
document.addEventListener('paste', e => {
  const t = e.target;
  if (!t || t.id !== 'rcText') return;
  setTimeout(() => {
    hrText = t.value;
    rcSave();
    rcRead();
    rcResult = [];
    rcFilter = '';
    rcEdit = false;
    if (rcTps.length) { t.blur(); renderAll(); toast('Đã đọc ' + rcTps.length + ' dòng từ ' + rcNm()); }
    else fillRc();
  }, 0);
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { flt.q = t.value; fillList(); }
  else if (t.id === 'rcText') { hrText = t.value; rcSave(); rcRead(); rcResult = []; rcFilter = ''; fillRc(); }
  else if (t.dataset && t.dataset.k && pfOpen()) {
    const k = t.dataset.k;
    if (t.value.trim() !== String(cfg[k] || '').trim()) cfgDraft[k] = t.value; else delete cfgDraft[k];
    saveDraft();
    syncCfgBtn();
  }
});
$('tabbar').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  if (b.dataset.tab === cur) window.scrollTo({ top: 0, behavior: 'smooth' });
  else {
    toast.hide(true);
    goPage(b.dataset.tab);
  }
});
$('tabAdd').onclick = () => openForm();
$('back').onclick = () => {
  if (history.state && history.state.v) history.back();
  else go(SUB[cur] || 'home', { pop: true });
};
window.addEventListener('popstate', e => {
  const t = e.state && e.state.tab;
  if (t && SPA_TABS.includes(t) && t !== cur) go(t, { pop: true });
  else if (SUB[cur]) go(SUB[cur], { pop: true });
});
$('sync').onclick = () => { if (queue.length) { const t = pendingText(); if (t) toast(t, { ms: 7000 }); } loadAll(true); };
$('mdPrev').onclick = () => { mdYear--; renderMd(); };
$('mdNext').onclick = () => { mdYear++; renderMd(); };
$('mdGrid').onclick = e => {
  const b = e.target.closest('[data-m]');
  if (!b) return;
  $('monthDlg').close();
  if (mdCb) mdCb(b.dataset.m);
};

$('fClose').parentNode.insertBefore($('chkWrap'), $('fClose'));
$('fClose').onclick = () => $('dlg').close();
$('dupClose').onclick = () => $('dupDlg').close();
$('fltClose').onclick = $('fltOk').onclick = () => $('fltDlg').close();
$('fltReset').onclick = () => ACT.fltClear();
$('fType').onclick = e => { const b = e.target.closest('[data-t]'); if (b) setType(b.dataset.t); };
$('fDows').onclick = e => {
  const b = e.target.closest('[data-d]');
  if (!b) return;
  const d = Number(b.dataset.d);
  if (b.disabled) return;
  if (repeatDows.has(d)) repeatDows.delete(d);
  else repeatDows.add(d);
  renderDows();
  updateRepeatUI();
};
$('quickChips').onclick = e => {
  const b = e.target.closest('[data-qi]');
  if (!b) return;
  const r = $('quickChips')._q[Number(b.dataset.qi)];
  if (!r) return;
  setType(r.type);
  setSelectVal($('fBu'), r.bu);
  $('fShift').value = r.shift || '';
  if (r.shift) onShiftChange();
  updateSalaryPreview();
};
$('fShift').addEventListener('change', onShiftChange);
$('fMail').addEventListener('input', applyMail);
$('fLink').addEventListener('input', syncOpen);
$('fOpen').addEventListener('click', () => { if (editId) markOpened(editId); });
$('fStudents').addEventListener('input', renderCo);
$('fEvent').addEventListener('input', updateSalaryPreview);
function coTick(e) {
  const t = e.target, row = t.closest('.co-row');
  if (!row || !row.querySelector('.co-done')) return;
  const lms = row.querySelector('.co-lms'), done = row.querySelector('.co-done'), hasId = !!coId(row.querySelector('.co-id').value.trim());
  if (t === done && done.checked) {
    if (hasId) lms.checked = false;
    else { done.checked = false; toast('Nhập ID checkout trước khi tick Done'); }
  } else if (t === lms && lms.checked) done.checked = false;
  else if (t.classList.contains('co-id') && !hasId) done.checked = false;
}
$('coList').addEventListener('input', coTick);
$('coList').addEventListener('change', coTick);
$('coList').addEventListener('click', e => { const b = e.target.closest('.co-del'); if (b) coDel(Number(b.dataset.i)); });
$('fCancelled').addEventListener('change', renderCo);
$('coList').addEventListener('input', e => {
  if (!e.target.classList.contains('co-id')) return;
  const id = coId(e.target.value), a = e.target.parentElement.querySelector('.co-open');
  if (e.target.value !== id) e.target.value = id;
  a.hidden = !id;
  if (id) a.href = coUrl(id);
});
$('coList').addEventListener('change', e => { if (e.target.classList.contains('co-st')) e.target.className = 'co-st st-' + e.target.value.toLowerCase(); });
$('fMinus').onclick = () => stepStudents(-1);
$('fPlus').onclick = () => stepStudents(1);
$('fCancelled').addEventListener('change', () => { syncStepper(); updateSalaryPreview(); });
$('fRepeat').addEventListener('change', onRepeatToggle);
$('fDate').addEventListener('change', () => {
  const from = $('fDate').value;
  if (!$('fRepeat').checked || !from) return;
  repeatDows.delete(parseYmd(from).getDay());
  if (!$('fUntil').value || $('fUntil').value < from) $('fUntil').value = addDays(from, 84);
  renderDows();
  updateRepeatUI();
});
const onFormEdit = e => { const f = e.target.closest('.f'); if (f) f.classList.remove('invalid'); updateSalaryPreview(); };
$('f').addEventListener('input', onFormEdit);
$('f').addEventListener('change', onFormEdit);
let saving = false;
const guardSave = async next => {
  if (saving) return;
  saving = true;
  try { await saveForm(next); } finally { saving = false; }
};
$('f').addEventListener('submit', e => { e.preventDefault(); guardSave(false); });
$('f').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (e.isComposing || e.keyCode === 229) return;
  const t = e.target;
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); if (!editId && e.shiftKey) guardSave(true); else guardSave(false); return; }
  if (t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON' || t.tagName === 'A' || t.tagName === 'SELECT') return;
  e.preventDefault();
  if (t.matches('input[data-pk]')) return;
  const list = [...$('f').querySelectorAll('input:not([type=checkbox]):not([disabled]), textarea, select')].filter(x => x.offsetParent && !x.closest('[hidden]'));
  const nx = list[list.indexOf(t) + 1];
  if (nx) nx.focus(); else guardSave(false);
});
$('fNext').onclick = () => guardSave(true);
$('fDup').onclick = dupForm;
$('fDel').onclick = () => {
  const r = editId && findRow(editId);
  if (!r) return;
  morphConfirm($('fDel'), { prompt: 'Xóa ca này?', onConfirm: () => { $('dlg').close(); deleteRows([r]); } });
};
$('dlg').addEventListener('close', () => { const c = $('dlg').querySelector('.cm'); if (c) { c.previousElementSibling.hidden = false; c.remove(); } });
$('dupForm').addEventListener('submit', e => {
  e.preventDefault();
  const list = [...sel].map(findRow).filter(Boolean).sort(byDateAsc);
  const from = $('dupFrom').value;
  if (!list.length || !from) return toast('Chọn ngày bắt đầu');
  const delta = daysBetween(list[0].date, from);
  const out = list.map(r => {
    const n = { ...r, id: newId(), date: addDays(r.date, delta), cancel: false, check: false };
    n.pct = pctOf(n);
    n.salary = calcSalary(n);
    return n;
  });
  const bad = out.filter(r => missingOf(r).length);
  if (bad.length) return toast(bad.length + ' ca gốc thiếu thông tin bắt buộc, hãy bổ sung trước', { ms: 5000 });
  $('dupDlg').close();
  endSel();
  commitRows(out, 'Đã nhân đôi ' + out.length + ' ca');
});
document.querySelectorAll('dialog.sheet').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
function showApp() {
  navDone();
  $('app').hidden = false;
  lastPing = Date.now();
}
function bootDone() {
  bootRelease();
  const b = $('boot');
  if (b.hidden) return;
  b.classList.add('out');
  setTimeout(() => { b.hidden = true; }, 320);
}
Api.onExpired(() => gotoLogin('expired'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    markSeen();
    return;
  }
  if (openedId) {
    const el = document.querySelector('#view [data-id="' + CSS.escape(openedId) + '"]');
    if (el && !$('dlg').open) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  if (!$('app').hidden && lockDue()) { gotoLogin('lock'); return; }
  markSeen();
  ping();
  if (!$('app').hidden && Date.now() - lastPullAt > 300000) loadAll();
});
setInterval(() => { if (!document.hidden) ping(); }, 5 * 60 * 1000);
setInterval(() => { if (!document.hidden && !$('app').hidden) markSeen(); }, 20000);
setInterval(() => { if (!document.hidden && cur === 'home') fillNext(); }, 60000);
let leaving = false;
async function leaveTo(url) {
  if (leaving) return;
  if ((queue.length || flushing) && navigator.onLine) {
    Busy(1);
    toast.load('Đang lưu...');
    try {
      const t0 = Date.now();
      if (!flushing) flush().catch(() => {});
      while ((flushing || queue.length) && navigator.onLine && Date.now() - t0 < 4000) await new Promise(r => setTimeout(r, 100));
    } finally { Busy(-1); toast.hide(); }
  }
  leaving = true;
  navTo(url);
}
function pendingText() {
  const saves = new Map(), dels = new Set();
  queue.forEach(o => { if (o.k === 'save') o.rows.forEach(r => saves.set(r.id, r)); else (o.ids || []).forEach(id => dels.add(id)); });
  const lines = [];
  if (saves.size) {
    const ds = [...saves.values()].map(r => fmtDate(r.date) + (r.start ? ' ' + r.start : '')).slice(0, 4);
    lines.push('lưu ' + saves.size + ' ca (' + ds.join(', ') + (saves.size > 4 ? '…' : '') + ')');
  }
  if (dels.size) lines.push('xóa ' + dels.size + ' ca');
  const dk = pfOpen() ? Object.keys(cfgDraft) : [];
  if (dk.length) lines.push('hồ sơ chưa bấm Lưu: ' + dk.map(k => (FIELDS.find(f => f[0] === k) || [k, k])[1]).slice(0, 4).join(', '));
  return lines.length ? 'Chưa lưu: ' + lines.join(' · ') : '';
}
window.addEventListener('beforeunload', e => {
  if (!leaving && (queue.length || flushing || (pfOpen() && Object.keys(cfgDraft).length))) {
    e.preventDefault();
    e.returnValue = '';
    setTimeout(() => { const t = pendingText(); if (t) toast(t, { ms: 9000 }); }, 400);
  }
});
window.addEventListener('pagehide', () => {
  markSeen();
  if (tPend) {
    const p = tPend;
    tPend = null;
    p();
  }
});
window.addEventListener('storage', e => {
  if ($('app').hidden) return;
  if (e.key === 'gv_uid') { if (e.newValue !== UID) gotoLogin('expired'); return; }
  if (e.key === QUEUE_KEY) {
    if (!flushing) { syncQ(); rebuildQ(); paintRowStates(); setSync($('sync').dataset.s); if (queue.length) flush(); }
  } else if (e.key === FLAG_KEY) {
    loadFlags(); paintRowStates();
  } else if (e.key === CACHE_KEY && document.hidden && !queue.length && !flushing && loadCache()) {
    renderAll();
  }
});
window.addEventListener('offline', () => setSync('off'));
window.addEventListener('online', () => { ping(); if (!$('app').hidden) loadAll(); });
document.addEventListener('DOMContentLoaded', async () => {
  if (!UID) { gotoLogin(); return; }
  loadFlags();
  loadQueue();
  setSync('busy');
  if (lockDue()) {
    bootDone();
    gotoLogin('lock');
    return;
  }
  markSeen();
  if (loadCache()) {
    pruneFlags();
    showApp();
    renderAll();
    bootDone();
    setTimeout(loadAll, 0);
    bootAdd();
    return;
  }
  try {
    await Api.session(true);
    showApp();
    booting = true;
    renderAll();
    bootDone();
    try { await loadAll(); } finally { booting = false; renderAll(); bootAdd(); }
  } catch (e) {
    bootDone();
    if (e.code === 'SESSION_EXPIRED') gotoLogin('expired');
    else gotoLogin('err', e.message);
  }
});
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => {
    if (!UID || !navigator.onLine || document.hidden || lsGet('gv_mfa_' + UID)) return;
    Api.mfa('status').then(v => { if (v && Array.isArray(v.passkeys)) lsSet('gv_mfa_' + UID, JSON.stringify(v)); }).catch(() => {});
  }, 3000);
});
(function () {
  let t = 0;
  const label = () => {
    t = 0;
    document.querySelectorAll('table.tps-tbl:not([data-lbd])').forEach(tb => {
      const hs = [...tb.querySelectorAll('thead th')].map(h => h.textContent.trim());
      if (!hs.length) return;
      tb.dataset.lbd = '1';
      tb.querySelectorAll('tbody tr').forEach(tr => {
        if (tr.dataset.lb) return;
        tr.dataset.lb = '1';
        [...tr.children].forEach((td, i) => { if (hs[i] && !td.hasAttribute('colspan')) td.dataset.l = hs[i]; });
      });
    });
  };
  const v = document.getElementById('view');
  if (v) new MutationObserver(() => { if (!t) t = requestAnimationFrame(label); }).observe(v, { childList: true, subtree: true });
})();
var mailSt, mailBusy;
function mailBadge() {
  if (mailSt === undefined && !mailBusy) {
    mailBusy = true;
    Api.emailStatus().then(s => { mailSt = s; }, () => { mailSt = null; }).then(() => { mailBusy = false; renderAll(); });
  }
  const s = mailSt;
  if (s === undefined) return '';
  if (!s) return '<button type="button" class="btn sm" data-mail="reload">Thử lại</button>';
  return s.verified ? '<span class="rk ok">Đã xác thực</span>'
    : '<span class="rk warn">Chưa xác thực</span><button type="button" class="btn sm primary" data-mail="open">Xác thực</button>';
}
function mailDialog() {
  const d = document.createElement('dialog');
  d.className = 'sheet small';
  d.innerHTML = '<form novalidate><div class="sh-head"><h2>Xác thực email</h2></div><div class="sh-body">'
    + '<label class="f"><span>Email</span><input type="email" name="email" autocomplete="email" maxlength="254"></label>'
    + '<label class="f" hidden><span></span><input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label></div>'
    + '<div class="sh-foot end"><button type="button" class="btn">Đóng</button><button type="button" class="btn" hidden>Gửi lại mã</button><button type="submit" class="btn primary">Gửi mã</button></div></form>';
  const f = d.firstChild, [eBox, cBox] = f.querySelectorAll('label'), [no, again, ok] = f.querySelectorAll('.sh-foot button');
  let coding = false, wait = 0, tm = 0;
  const cool = sec => {
    clearInterval(tm);
    wait = sec;
    const tick = () => {
      again.disabled = wait > 0;
      again.textContent = wait > 0 ? 'Gửi lại mã (' + wait + 's)' : 'Gửi lại mã';
      if (wait-- <= 0) clearInterval(tm);
    };
    tick();
    if (wait >= 0) tm = setInterval(tick, 1000);
  };
  const step = to => {
    coding = !!to;
    eBox.hidden = coding;
    cBox.hidden = again.hidden = !coding;
    if (coding) cBox.firstChild.textContent = 'Mã 6 số gửi tới ' + to;
    ok.textContent = coding ? 'Xác thực' : 'Gửi mã';
  };
  no.onclick = () => d.close();
  again.onclick = async () => {
    if (again.disabled) return;
    if (!navigator.onLine) return toast('Đang offline');
    again.disabled = true;
    again.textContent = 'Đang gửi…';
    try {
      await Api.sendEmailCode();
      f.elements.code.value = '';
      f.elements.code.focus();
      toast('Đã gửi lại mã');
      cool(60);
    } catch (err) {
      toast(err.message);
      cool(0);
    }
  };
  d.onclose = () => { clearInterval(tm); d.remove(); };
  f.onsubmit = async e => {
    e.preventDefault();
    const email = f.elements.email.value.trim().toLowerCase(), code = f.elements.code.value.replace(/\D/g, '');
    if (!coding && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return toast('Email không hợp lệ');
    if (coding && code.length !== 6) return toast('Mã gồm 6 số');
    const label = ok.textContent;
    ok.disabled = true;
    ok.textContent = coding ? 'Đang kiểm tra…' : 'Đang gửi…';
    try {
      if (coding) {
        await Api.verifyEmail(code);
        mailSt = undefined; d.close(); renderAll(); toast('Đã xác thực email');
      } else { await Api.sendEmailCode(email); step(email); cool(60); f.elements.code.focus(); }
    } catch (err) { toast(err.message); ok.textContent = label; }
    ok.disabled = false;
  };
  document.body.appendChild(d);
  if (mailSt && mailSt.pending) step(mailSt.pending);
  d.showModal();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-mail]');
  if (!b) return;
  if (b.dataset.mail === 'open') mailDialog();
  else { mailSt = undefined; renderAll(); }
});
(() => {
  const wide = matchMedia('(min-width:1024px)'), original = showRowInfo;
  const pn = document.createElement('aside');
  pn.className = 'pn';
  pn.setAttribute('aria-label', 'Chi tiết ca');
  pn.inert = true;
  document.body.appendChild(pn);
  let id = null, html = '';

  const rowsOf = x => document.querySelectorAll('#view [data-id="' + CSS.escape(x) + '"]');
  const mark = () => {
    document.querySelectorAll('#view .pn-cur').forEach(el => el.classList.remove('pn-cur'));
    if (id) rowsOf(id).forEach(el => el.classList.add('pn-cur'));
  };
  const close = () => {
    id = null; html = ''; mark();
    pn.classList.remove('on');
    document.body.classList.remove('pn-on');
    pn.inert = true;
  };
  function paint() {
    const r = findRow(id);
    if (!r) return close();
    const next = `<header><h2>Thông tin ca</h2><button type="button" class="icon-btn" data-pn="close" aria-label="Đóng">${ico('close')}</button></header>${qvHtml(r)}`;
    if (next !== html) {
      const swap = pn.classList.contains('on') && !matchMedia('(prefers-reduced-motion:reduce)').matches;
      pn.innerHTML = html = next;
      if (swap) pn.querySelector('.qv')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    }
    mark();
  }

  showRowInfo = rowId => {
    if (!wide.matches) return original(rowId);
    id = rowId;
    paint();
    if (!id) return;
    pn.inert = false;
    pn.classList.add('on');
    document.body.classList.add('pn-on');
  };
  pn.addEventListener('click', e => {
    const b = e.target.closest('[data-pn],[data-qv]'), r = id && findRow(id);
    if (!b) return;
    const a = b.dataset.pn || b.dataset.qv;
    if (a === 'close') close();
    else if (r && a === 'chk') setChecked([r.id], !r.check);
    else if (r) openForm(r.id);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && id && !document.querySelector('dialog[open]')) close(); });
  wide.addEventListener('change', close);
  let queued = false;
  new MutationObserver(() => {
    if (!id || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (id) rowsOf(id).length ? paint() : close();
    });
  }).observe($('view'), { childList: true, subtree: true });
})();

(() => {
  const bar = $('tabbar'), pill = document.createElement('span');
  pill.className = 'tab-pill';
  bar.prepend(pill);
  const move = () => {
    const b = bar.querySelector('button.on:not(.tab-add)');
    pill.style.opacity = b && b.offsetWidth ? 1 : 0;
    if (!b) return;
    pill.style.width = b.offsetWidth + 'px';
    pill.style.height = b.offsetHeight + 'px';
    pill.style.translate = b.offsetLeft + 'px ' + b.offsetTop + 'px';
  };
  new MutationObserver(move).observe(bar, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  new ResizeObserver(move).observe(bar);
  if (document.fonts) document.fonts.ready.then(move);
})();