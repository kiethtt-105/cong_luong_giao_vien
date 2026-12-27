const Lop = (() => {
const h = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const THU = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const norm = s => String(s || '').trim().toLowerCase();
const isClass = r => ['TA', 'LEC', 'SUPPLY', 'JUDGE'].includes(String(r.type).toUpperCase());
// Thẻ Class: ca TA/LEC/SUPPLY/JUDGE. Thẻ OH: các ca còn lại (Fixed, Makeup…). Event không thuộc thẻ nào.
const isEv = r => /^EN?VENT$/i.test(String(r.type).trim());
const kindTab = r => (isClass(r) ? 'class' : 'oh');
const codeOf = r => String(r.classCode || '').trim() || (String(r.type).toUpperCase() === 'FIXED' ? 'Trực trải nghiệm' : '');
const TABS = { class: ['📚', 'Class', 'Lớp chính khóa'], oh: ['🧑‍🏫', 'OH', 'Office Hour'] };
const DEF_COLOR = { TA: '#2563eb', LEC: '#7c3aed', SUPPLY: '#ea580c', MAKEUP: '#0d9488', JUDGE: '#db2777', FIXED: '#16a34a' };
const colorOf = t => {
  const c = String(ruleOf(t).color || '');
  return /^#[0-9a-f]{6}$/i.test(c) ? c : DEF_COLOR[String(t).trim().toUpperCase()] || '#64748b';
};
const idOf = code => 'c' + [...norm(code)].reduce((a, ch) => (a * BigInt(131) + BigInt(ch.codePointAt(0))) % (BigInt(2) ** BigInt(160)), BigInt(7)).toString(36).slice(0, 39);


let box = null, list = null, cur = null, date = '', editing = false, planning = false, query = '', timer = 0, chain = Promise.resolve(), pending = 0, loading = false, error = '', state = '', board = null;
const params = new URLSearchParams(location.search);
let want = norm(params.get('code')), wantId = params.get('id') || '';
let chosen = false;
const gap = r => {
  const at = t => new Date(r.date + 'T' + (t || '00:00')).getTime(), now = Date.now();
  return Math.max(at(r.start) - now, now - at(r.end || r.start), 0);
};
let tab = params.get('tab') === 'oh' ? 'oh' : 'class';
const shiftsOf = (code, t = tab) => rows.filter(r => !isEv(r) && kindTab(r) === t && norm(code) && norm(codeOf(r)) === norm(code));
const dirty = new Set(), gone = new Set();

const style = document.createElement('style');
style.textContent = `
.view:has(>.lp),.view>.lp{display:block!important;max-width:1180px!important;width:100%;margin-inline:auto}
.lp{color:var(--ink)}
.lp .bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
.lp .kinds{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-bottom:12px}
.lp .kind{display:flex;align-items:center;gap:12px;padding:14px 16px;text-align:left;font:inherit;color:var(--ink);background:var(--card);border:2px solid var(--line);border-radius:18px;cursor:pointer}
.lp .kind.on{background:var(--tint);border-color:var(--pri);color:var(--ink)}
.lp .kind i{font-style:normal;font-size:26px}
.lp .kind span{display:grid;min-width:0;margin-right:auto}
.lp .kind b{font-size:18px}
.lp .kind em{font-style:normal;font-size:13px;color:var(--mut)}
.lp .kind strong{font-size:24px}
@media(max-width:420px){.lp .kind{gap:8px;padding:10px}.lp .kind i{display:none}}
.lp .strip{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 6px;margin-bottom:10px}
.lp .strip>button{flex:none}
.lp .cls{font:inherit;font-weight:700;font-size:16px;padding:10px 16px;border:1px solid var(--line);border-left:6px solid var(--c);border-radius:12px;background:var(--card);color:var(--ink);cursor:pointer}
.lp .on{background:var(--pri);color:var(--on-pri)}
.lp input{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);min-width:0;flex:1 1 140px}
.lp section{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:12px}
.lp .state{color:var(--mut);font-size:13px;margin-right:auto}
.lp .plan{max-width:680px;margin-inline:auto}
.lp .plan .gen{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin-bottom:14px}
.lp .plan .gen label{flex:1 1 110px;display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mut)}
.lp .plan .gen input{flex:none;width:100%;box-sizing:border-box}
.lp .plan .row{display:grid;grid-template-columns:36px 1.4fr 1fr 1fr 44px;gap:8px;align-items:center;margin-bottom:8px}
.lp .plan .row input{width:100%;box-sizing:border-box}
.lp .plan input:disabled{background:var(--off);opacity:.75}
@media(max-width:560px){.lp .plan .row{grid-template-columns:30px 1fr 1fr 36px}.lp .plan .row input[type=date]{grid-column:2/-1}.lp .plan .row b{grid-row:span 2}}
.lp .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px;margin-bottom:12px}
.st-card{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:4px;padding:12px 10px;text-align:center;background:var(--card);border:1px solid var(--line);border-radius:16px}
.st-card b{font-size:18px;line-height:1.2;overflow-wrap:anywhere}
.st-card strong{font-size:34px;line-height:1.1}
.st-card em{font-style:normal;color:var(--mut);font-size:13px}
.st-card div{display:flex;gap:10px}
.st-card button{font:inherit;font-weight:700;min-width:48px;min-height:44px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);cursor:pointer}
.st-card button[data-star="1"]{min-width:88px;background:var(--pri);border-color:var(--pri);color:var(--on-pri)}
@media(max-width:700px){.lp .grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.lp-board{position:fixed;inset:0;z-index:2000;display:flex;flex-direction:column;gap:14px;overflow:auto;padding:20px;background:var(--card);color:var(--ink)}
.lp-board header{display:flex;align-items:baseline;gap:14px;font-size:22px}
.lp-board header span{color:var(--mut);font-size:16px;margin-right:auto}
.lp-board .grid{flex:1;display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));grid-template-rows:repeat(var(--rows),minmax(170px,1fr));gap:14px}
.lp-board .st-card b{font-size:clamp(17px,1.8vw,30px)}
.lp-board .st-card strong{font-size:clamp(30px,6vh,72px)}
@media(max-width:700px){.lp-board .grid{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:none;grid-auto-rows:minmax(170px,auto)}}`;
document.head.appendChild(style);

const setState = t => { state = t; const e = box && box.querySelector('.state'); if (e) e.textContent = t; };
function save(c) {
  dirty.add(c); setState('Chưa lưu…');
  clearTimeout(timer); timer = setTimeout(flush, 800);
}
function flush() {
  const items = [...dirty]; dirty.clear();
  items.forEach(c => {
    pending++;
    chain = chain.then(() => Api.classSave(c))
      .then(() => setState('Đã lưu'))
      .catch(e => { dirty.add(c); setState('Lưu lỗi: ' + e.message); })
      .finally(() => pending--);
  });
}
addEventListener('beforeunload', e => { if (dirty.size || pending) { flush(); e.preventDefault(); e.returnValue = ''; } });

function fromShifts() {
  const by = {};
  rows.filter(r => !isEv(r) && codeOf(r)).sort((a, b) => b.date.localeCompare(a.date))
    .forEach(r => { (by[norm(codeOf(r))] = by[norm(codeOf(r))] || []).push(r); });
  Object.entries(by).forEach(([key, rs]) => {
    if (gone.has(key) || list.some(c => norm(c.code) === key)) return;
    const last = rs[0];
    list.push({ id: idOf(key), code: codeOf(last), course: '', bu: last.bu || '', schedule: THU[new Date(last.date + 'T00:00').getDay()] + ' ' + [last.start, last.end].filter(Boolean).join('–'), students: [], sessions: [] });
  });
}
function daysOf(c) {
  const d = [...new Set([
    ...(c.plan || []).map(p => p.date),
    ...shiftsOf(c.code).filter(r => !r.cancel).map(r => r.date),
    ...c.sessions.filter(s => Object.values(s.stars || {}).some(Boolean)).map(s => s.date)
  ])].sort();
  return d.length ? d : [today()];
}
const nearestDay = days => { const far = d => Math.abs(new Date(d) - new Date(today())); return [...days].sort((a, b) => far(a) - far(b))[0]; };

const addDays = (d, n) => {
  const x = new Date(d + 'T00:00Z');
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
function planRows() {
  const shifts = shiftsOf(cur.code).filter(r => !r.cancel), plan = cur.plan || [];
  const starred = cur.sessions.filter(v => v.note || Object.values(v.stars || {}).some(Boolean) || Object.values(v.notes || {}).some(Boolean));
  return [...new Set([...shifts, ...plan, ...starred].map(v => v.date))].sort().map(d => {
    const r = shifts.find(v => v.date === d), p = plan.find(v => v.date === d);
    return { date: d, id: p?.id || '', start: r?.start || p?.start || '', end: r?.end || p?.end || '', lock: !!r, del: !r && !starred.some(v => v.date === d) };
  });
}
function planHtml() {
  const all = planRows(), head = all[0] || {};
  const inp = (type, attr, label, value) => `<input type="${type}" ${attr} aria-label="${label}" value="${h(value || '')}">`;
  const gen = (label, type, attr, value) => `<label>${label}${inp(type, attr, label, value)}</label>`;
  return `<section class="plan"><div class="gen">${gen('Số buổi', 'number', 'data-gen="n" min="1" max="100"', Math.max(all.length, 14))}${gen('Ngày bắt đầu', 'date', 'data-gen="date"', head.date || date)}${gen('Bắt đầu', 'time', 'data-gen="start"', head.start)}${gen('Kết thúc', 'time', 'data-gen="end"', head.end)}${btn('gen', 'Tạo lịch')}</div>
    ${all.map((p, i) => {
      const at = k => `data-day="${p.date}" data-k="${k}"${p.lock ? ' disabled' : ''}`;
      return `<div class="row"><b>#${i + 1}</b>${inp('date', at('date'), 'Ngày buổi ' + (i + 1), p.date)}${inp('time', at('start'), 'Giờ bắt đầu buổi ' + (i + 1), p.start)}${inp('time', at('end'), 'Giờ kết thúc buổi ' + (i + 1), p.end)}${p.del ? btn('delDay', '✕', `data-id="${p.date}" aria-label="Xoá buổi ${i + 1}"`) : '<span></span>'}</div>`;
    }).join('')}
    <div class="bar">${btn('addDay', '+ Thêm buổi')}</div></section>`;
}
const session = d => cur.sessions.find(s => s.date === d);
function sessionFor(d) {
  let s = session(d);
  if (!s) { s = { date: d, note: '', notes: {}, stars: {} }; cur.sessions.push(s); }
  return s;
}
const total = id => cur.sessions.reduce((n, s) => n + (s.stars[id] || 0), 0);
const btn = (act, label, extra = '', on = false) => `<button type="button" class="btn sm${on ? ' on' : ''}" data-lp="${act}" ${extra}>${label}</button>`;
const field = (k, ph) => `<input data-f="${k}" placeholder="${ph}" aria-label="${ph}" value="${h(cur[k])}">`;
const fold = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

function title() {
  document.getElementById('abTitle').textContent = 'Lớp';
  document.title = (cur?.code || 'Lớp') + ' · Bảng Công Giáo Viên';
}
function filter() {
  const words = fold(query).split(' ').filter(Boolean);
  box.querySelectorAll('.cls').forEach(b => { const t = fold(b.dataset.q); b.hidden = !words.every(w => t.includes(w)); });
}

// Lớp chưa có ca nào (thêm tay) nằm ở thẻ đã tạo ra nó
function inTab(c, t) {
  if (shiftsOf(c.code, t).length) return true;
  if (shiftsOf(c.code, t === 'class' ? 'oh' : 'class').length) return false;
  const oh = c.kind === 'oh' || /(^|-)fixed-/.test(norm(c.code));
  return t === 'oh' ? oh : !oh;
}
const inCur = t => list.filter(c => inTab(c, t));

function draw() {
  if (!list) {
    box.innerHTML = `<div class="lp">${error ? `<section>Không tải được: ${h(error)}</section><div class="bar">${btn('retry', 'Thử lại')}</div>` : '<section>Đang tải…</section>'}</div>`;
    return;
  }
  fromShifts();
  const hitBy = c => (want ? norm(c.code) === want : c.id === wantId);
  if ((want || wantId) && !inCur(tab).some(hitBy)) {
    const other = tab === 'class' ? 'oh' : 'class';
    if (inCur(other).some(hitBy)) tab = other;
  }
  const near = c => Math.min(...shiftsOf(c.code).filter(r => !r.cancel).map(gap), 9e15);
  const classes = inCur(tab).sort((a, b) => near(a) - near(b) || String(a.code).localeCompare(String(b.code), 'vi', { numeric: true }));
  if (want || wantId) {
    const hit = classes.find(c => (want ? norm(c.code) === want : c.id === wantId));
    if (hit) { cur = hit; chosen = true; want = wantId = ''; }
  }
  if (!classes.includes(cur)) { cur = null; chosen = false; }
  if (!chosen) cur = classes[0] || null;

  const chips = classes.map(c => {
    const type = shiftsOf(c.code)[0]?.type;
    return `<button type="button" class="cls${c === cur ? ' on' : ''}" style="--c:${type ? colorOf(type) : 'var(--line)'}" data-lp="choose" data-id="${h(c.id)}" data-q="${h([c.code, ...c.students.map(v => v.name)].join(' '))}">${h(c.code || 'Lớp mới')}</button>`;
  }).join('');
  let x = `<div class="kinds">${Object.entries(TABS).map(([k, [icon, name, sub]]) => `<button type="button" class="kind${tab === k ? ' on' : ''}" data-lp="tab" data-id="${k}" aria-pressed="${tab === k}"><i>${icon}</i><span><b>${name}</b><em>${sub}</em></span><strong>${inCur(k).length}</strong></button>`).join('')}</div>`;
  x += classes.length > 6 ? `<div class="bar"><input type="search" data-find placeholder="Tìm mã lớp, tên học viên…" aria-label="Tìm lớp" autocomplete="off" value="${h(query)}"></div>` : '';
  x += `<div class="strip">${chips}</div>`;
  if (!cur) x += `<section>${tab === 'oh' ? 'Chưa có lớp Office Hour nào.' : 'Chưa có lớp nào.'}</section>${btn('new', '+ Thêm lớp')}`;
  else {
    const days = daysOf(cur);
    if (!days.includes(date)) date = nearestDay(days);
    x += `<div class="strip days">${days.map(d => btn('day', d.split('-').reverse().slice(0, 2).join('/'), `data-id="${d}" title="${d.split('-').reverse().join('/')}"`, d === date)).join('')}</div>`;
    x += `<div class="bar"><span class="state">${h(state)}</span>${cur.students.length ? btn('board', '⭐ Chiếu bảng sao') : ''}${btn('new', '+ Thêm lớp')}${btn('plan', 'Lịch học', '', planning)}${btn('edit', editing ? 'Xong' : 'Sửa danh sách')}</div>`;
    if (planning) x += planHtml();
    else if (editing) {
      x += `<section><div class="bar">${field('code', 'Mã lớp')}${field('course', 'Khoá')}${field('bu', 'Cơ sở')}${field('schedule', 'Lịch học')}</div>
        ${cur.students.map((v, i) => `<div class="bar"><span>${i + 1}.</span><input data-s="${h(v.id)}" placeholder="Tên học viên" value="${h(v.name)}">${btn('delSt', '✕', `data-id="${h(v.id)}" aria-label="Xoá học viên"`)}</div>`).join('')}
        <div class="bar">${btn('addSt', '+ Thêm học viên')}</div></section>
        <div class="bar"><span style="margin-right:auto"></span>${btn('delClass', 'Xoá lớp')}</div>`;
    } else {
      x += cur.students.length ? `<div class="grid">${cards()}</div>` : `<section>Lớp này chưa có học viên.</section>${btn('addSt', '+ Thêm học viên')}`;
    }
  }
  const finding = box.contains(document.activeElement) && 'find' in (document.activeElement.dataset || {});
  box.innerHTML = `<div class="lp">${x}</div>`;
  box.querySelectorAll('.strip').forEach(el => {
    const on = el.querySelector('.on');
    if (on) el.scrollLeft += on.getBoundingClientRect().left - el.getBoundingClientRect().left - (el.clientWidth - on.offsetWidth) / 2;
  });
  if (query) filter();
  if (finding) box.querySelector('[data-find]')?.focus();
  title();
  syncUrl();
}
function syncUrl() {
  if (!cur || !chosen || want || wantId) return;
  const q = new URLSearchParams({ tab, ...(cur.code ? { code: cur.code } : { id: cur.id }) });
  try { history.replaceState(history.state, '', 'lop.html?' + q); } catch {}
}

async function load() {
  loading = true;
  try { list = await Api.classList(); error = ''; }
  catch (e) { error = e.message; }
  loading = false;
  if (box && box.isConnected && document.body.dataset.page === 'lop') draw();
}

function hide() {
  if (!board) return;
  board.remove(); board = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
function cards() {
  const kids = cur.students, top = [...new Set(kids.map(v => total(v.id)).filter(n => n > 0))].sort((a, b) => b - a);
  const now = (session(date) || { stars: {} }).stars;
  return kids.map((v, i) => {
    const n = total(v.id), add = now[v.id] || 0;
    return `<div class="st-card"><b>${['🥇 ', '🥈 ', '🥉 '][top.indexOf(n)] || ''}${h(v.name || 'HV ' + (i + 1))}</b><strong>⭐ ${n}</strong><em>${add ? (add > 0 ? '+' : '') + add + ' buổi này' : '&nbsp;'}</em>
      <div><button type="button" data-star="-1" data-id="${h(v.id)}" aria-label="Bớt sao">−</button><button type="button" data-star="1" data-id="${h(v.id)}" aria-label="Thêm sao">+ ⭐</button></div></div>`;
  }).join('');
}
function addStar(id, step) {
  if (total(id) + step < 0) return;
  const s = sessionFor(date);
  s.stars[id] = (s.stars[id] || 0) + step;
  save(cur);
}
function paintBoard() {
  const n = cur.students.length, cols = Math.max(1, Math.ceil(Math.sqrt(n * 1.4)));
  const grid = board.querySelector('.grid');
  grid.style.cssText = `--cols:${cols};--rows:${Math.ceil(n / cols) || 1}`;
  grid.innerHTML = cards() || '<p>Chưa có học viên.</p>';
}
function showBoard() {
  hide();
  board = document.createElement('div');
  board.className = 'lp-board';
  board.innerHTML = `<header><b>${h(cur.code || 'Lớp')}</b><span>Buổi ${date.split('-').reverse().join('/')}</span><button type="button" class="btn sm" data-close>Đóng</button></header><div class="grid"></div>`;
  board.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) { hide(); draw(); return; }
    const b = e.target.closest('[data-star]');
    if (b) { addStar(b.dataset.id, Number(b.dataset.star)); paintBoard(); }
  });
  document.body.appendChild(board);
  paintBoard();
  board.requestFullscreen?.().catch(() => {});
}

async function onClick(e) {
  const star = e.target.closest('[data-star]');
  if (star) { chosen = true; addStar(star.dataset.id, Number(star.dataset.star)); draw(); return; }
  const b = e.target.closest('[data-lp]');
  if (!b) return;
  const a = b.dataset.lp, id = b.dataset.id;
  chosen = true;
  if (a === 'retry') { error = ''; load(); }
  else if (a === 'choose') { cur = list.find(c => c.id === id) || cur; date = want = wantId = ''; editing = false; }
  else if (a === 'tab') { if (tab === id) return; tab = id; cur = null; chosen = false; date = query = want = wantId = ''; editing = planning = false; try { history.replaceState(history.state, '', 'lop.html?tab=' + tab); } catch {} }
  else if (a === 'day') date = id;
  else if (a === 'edit') { editing = planning || !editing; planning = false; }
  else if (a === 'plan') { planning = !planning; editing = false; }
  else if (a === 'gen') {
    const c = cur, v = k => box.querySelector(`[data-gen="${k}"]`).value;
    const n = Math.min(100, Math.floor(Number(v('n')))), from = v('date'), start = v('start'), end = v('end');
    if (!(n > 0) || !from) return;
    if (c.plan?.length && !(await showConfirm('Lịch hiện tại của lớp sẽ được thay bằng lịch mới.', 'Tạo lại lịch', 'Tạo lại'))) return;
    const taken = new Set(shiftsOf(c.code).filter(r => !r.cancel).map(r => r.date));
    const left = Math.max(0, n - [...taken].filter(d => d >= from).length);
    const next = [];
    for (let i = 0; next.length < left && i < 200; i++) {
      const d = addDays(from, i * 7);
      if (!taken.has(d)) next.push({ id: uid(), date: d, start, end });
    }
    c.plan = next;
    save(c);
  }
  else if (a === 'addDay') {
    const plan = cur.plan || (cur.plan = []), all = planRows(), p = all[all.length - 1];
    plan.push({ id: uid(), date: p ? addDays(p.date, 7) : date, start: p?.start || '', end: p?.end || '' });
    save(cur);
  }
  else if (a === 'delDay') { cur.plan = (cur.plan || []).filter(p => p.date !== id); save(cur); }
  else if (a === 'board') return showBoard();
  else if (a === 'new') { want = wantId = query = ''; planning = false; cur = { id: uid(), code: '', course: '', bu: '', schedule: '', students: [], sessions: [], kind: tab }; list.push(cur); chosen = true; editing = true; save(cur); }
  else if (a === 'addSt') { cur.students.push({ id: uid(), name: '' }); editing = true; save(cur); draw(); [...box.querySelectorAll('[data-s]')].pop()?.focus(); return; }
  else if (a === 'delSt') {
    const s = cur.students.find(v => v.id === id);
    const c = cur;
    if (!(await showConfirm('Xoá ' + (s.name || 'học viên này') + ' khỏi lớp ' + (c.code || '') + '?', 'Xoá học viên', 'Xoá'))) return;
    c.students = c.students.filter(v => v !== s); save(c);
  } else if (a === 'delClass') {
    const old = cur;
    if (!(await showConfirm('Lớp ' + (old.code || 'mới') + ' cùng toàn bộ học viên và sao sẽ bị xoá.', 'Xoá lớp', 'Xoá lớp'))) return;
    dirty.delete(old);
    chain = chain.then(() => Api.classDelete(old.id))
      .then(() => { gone.add(norm(old.code)); list = list.filter(c => c !== old); cur = null; editing = false; draw(); })
      .catch(err => setState('Xoá lỗi: ' + err.message));
    return;
  }
  draw();
}
function onInput(e) {
  const d = e.target.dataset;
  if ('find' in d) { query = e.target.value; filter(); return; }
  if (!cur) return;
  chosen = true;
  if (d.day) {
    const v = e.target.value, row = planRows().find(x => x.date === d.day);
    if (!row || row.lock || (d.k === 'date' && (!v || planRows().some(x => x.date === v)))) return;
    const plan = cur.plan || (cur.plan = []);
    let p = plan.find(x => x.date === d.day);
    if (!p) plan.push(p = { id: uid(), date: d.day, start: row.start, end: row.end });
    if (d.k === 'date') {
      const old = session(d.day);
      if (old && !session(v)) old.date = v;
      e.target.closest('.row').querySelectorAll('[data-day]').forEach(x => { x.dataset.day = v; });
    }
    p[d.k] = v;
    save(cur);
    return;
  }
  if (d.f) cur[d.f] = e.target.value;
  else if (d.s) cur.students.find(v => v.id === d.s).name = e.target.value;
  else return;
  if (d.f === 'code') { title(); syncUrl(); }
  save(cur);
}

return {
  codeOf: r => (isEv(r) ? null : codeOf(r)),
  focus(r) { tab = kindTab(r); want = norm(codeOf(r)); wantId = query = ''; date = r.date; editing = planning = false; chosen = false; },
  hide,
  hueOf(t) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(colorOf(t).slice(i, i + 2), 16)), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    if (d < 60) return null;
    const x = max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return Math.round(x * 60) % 360;
  },
  render(v) {
    if (box !== v) { box = v; }
    if (!v.dataset.lpBound) {
      v.dataset.lpBound = '1';
      v.addEventListener('click', e => { if (e.target.closest('.lp')) onClick(e); });
      v.addEventListener('input', e => { if (e.target.closest('.lp')) onInput(e); });
    }
    draw();
    if (!list && !loading && !error) load();
  }
};
})();