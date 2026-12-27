const Lop = (() => {
const h = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const THU = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const norm = s => String(s || '').trim().toLowerCase();
const isClass = r => ['TA', 'LEC', 'SUPPLY', 'JUDGE'].includes(String(r.type).toUpperCase());
// Thẻ Lớp: chỉ ca TA/LEC/SUPPLY/JUDGE. Các ca Office Hour nằm ở thẻ OH (oh.js).
const isEv = r => /^EN?VENT$/i.test(String(r.type).trim());
const codeOf = r => String(r.classCode || '').trim();
const DEF_COLOR = { TA: '#2563eb', LEC: '#7c3aed', SUPPLY: '#ea580c', MAKEUP: '#0d9488', JUDGE: '#db2777', FIXED: '#16a34a' };
const colorOf = t => {
  const c = String(ruleOf(t).color || '');
  return /^#[0-9a-f]{6}$/i.test(c) ? c : DEF_COLOR[String(t).trim().toUpperCase()] || '#64748b';
};
const idOf = code => 'c' + [...norm(code)].reduce((a, ch) => (a * BigInt(131) + BigInt(ch.codePointAt(0))) % (BigInt(2) ** BigInt(160)), BigInt(7)).toString(36).slice(0, 39);


let box = null, list = null, cur = null, date = '', mode = 'stars', query = '', timer = 0, chain = Promise.resolve(), pending = 0, loading = false, error = '', board = null, picking = false;
const params = new URLSearchParams(location.search);
let want = norm(params.get('code')), wantId = params.get('id') || '';
let chosen = false;
const gap = r => {
  const at = t => new Date(r.date + 'T' + (t || '00:00')).getTime(), now = Date.now();
  return Math.max(at(r.start) - now, now - at(r.end || r.start), 0);
};
const shiftsOf = code => rows.filter(r => isClass(r) && norm(code) && norm(codeOf(r)) === norm(code));
const dirty = new Set(), gone = new Set();

const style = document.createElement('style');
style.textContent = `
.lp .gen{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;align-items:end;margin-bottom:14px}
.lp .stu{display:flex;gap:8px;align-items:center;margin-bottom:8px}
.lp .stu b{flex:none;width:28px;color:var(--mut)}
.lp .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px;margin-bottom:12px}
.st-card{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:4px;padding:14px 10px;text-align:center;background:var(--card);border:1px solid var(--line);border-radius:18px}
.st-card b{font-size:18px;line-height:1.25;overflow-wrap:anywhere}
.st-card strong{font-size:34px;line-height:1.1}
.st-card em{font-style:normal;color:var(--mut);font-size:13px}
.st-card div{display:flex;gap:8px;width:100%;margin-top:4px}
.st-card button{font-weight:800;min-width:46px;min-height:48px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink)}
.st-card button[data-star="1"]{flex:1;background:var(--pri);border-color:var(--pri);color:var(--on-pri)}
@media(max-width:600px){.lp .grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.lp-board{position:fixed;inset:0;z-index:2000;display:flex;flex-direction:column;gap:14px;overflow:auto;padding:64px 20px 20px;background:var(--card);color:var(--ink)}
.lp-board header{display:flex;align-items:baseline;gap:14px;font-size:22px}
.lp-board header span{color:var(--mut);font-size:16px;margin-right:auto}
.lp-board .grid{flex:1;display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));grid-template-rows:repeat(var(--rows),minmax(170px,1fr));gap:14px}
.lp-board .st-card b{font-size:clamp(17px,1.8vw,30px)}
.lp-board .st-card strong{font-size:clamp(30px,6vh,72px)}
@media(max-width:700px){.lp-board .grid{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:none;grid-auto-rows:minmax(170px,auto)}}`;
document.head.appendChild(style);

function save(c) {
  dirty.add(c); Stage.busy();
  clearTimeout(timer); timer = setTimeout(flushClass, 700);
}
function flushClass() {
  clearTimeout(timer);
  const items = [...dirty]; dirty.clear();
  items.forEach(c => {
    pending++;
    chain = chain.then(() => Api.classSave(c))
      .then(() => { pending--; if (!pending && !dirty.size) Stage.saved(); })
      .catch(e => { pending--; dirty.add(c); Stage.fail('Lưu lỗi · bấm để thử lại (' + e.message + ')', flushClass); });
  });
}
addEventListener('online', () => { if (dirty.size) flushClass(); });
addEventListener('pagehide', () => { if (dirty.size) flushClass(); });
addEventListener('beforeunload', e => { if (dirty.size || pending) { flushClass(); e.preventDefault(); e.returnValue = ''; } });

function fromShifts() {
  const by = {};
  rows.filter(r => isClass(r) && codeOf(r)).sort((a, b) => b.date.localeCompare(a.date))
    .forEach(r => { (by[norm(codeOf(r))] = by[norm(codeOf(r))] || []).push(r); });
  Object.entries(by).forEach(([key, rs]) => {
    if (gone.has(key) || list.some(c => norm(c.code) === key)) return;
    const last = rs[0];
    list.push({ id: idOf(key), code: codeOf(last), course: '', bu: last.bu || '', schedule: THU[new Date(last.date + 'T00:00').getDay()] + ' ' + [last.start, last.end].filter(Boolean).join('–'), students: [], sessions: [] });
  });
}
function daysOf(c) {
  const d = [...new Set([
    ...shiftsOf(c.code).filter(r => !r.cancel).map(r => r.date),
    ...c.sessions.filter(s => Object.values(s.stars || {}).some(Boolean)).map(s => s.date)
  ])].sort();
  return d.length ? d : [today()];
}
const nearestDay = days => { const far = d => Math.abs(new Date(d) - new Date(today())); return [...days].sort((a, b) => far(a) - far(b))[0]; };

const session = d => cur.sessions.find(s => s.date === d);
function sessionFor(d) {
  let s = session(d);
  if (!s) { s = { date: d, note: '', notes: {}, stars: {} }; cur.sessions.push(s); }
  return s;
}
const total = id => cur.sessions.reduce((n, s) => n + (s.stars[id] || 0), 0);
const btn = (act, label, extra = '', cls = '') => `<button type="button" class="btn ${cls}" data-lp="${act}" ${extra}>${label}</button>`;
const field = (k, label) => `<label class="f"><span>${label}</span><input data-f="${k}" value="${h(cur[k])}" autocomplete="off"></label>`;
const fold = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

function title() {
  document.getElementById('abTitle').textContent = 'Lớp';
  document.title = (cur?.code || 'Lớp') + ' · Bảng Công Giáo Viên';
}
// Lớp của thẻ này: có ca chính khóa, hoặc thêm tay (không phải lớp OH cũ)
const inClass = c => shiftsOf(c.code).length > 0 || (c.kind !== 'oh' && !/(^|-)fixed-/.test(norm(c.code)) && !rows.some(r => !isClass(r) && norm(c.code) && norm(r.classCode) === norm(c.code)));

function listHtml() {
  return `<div class="box"><div class="gen">${field('code', 'Mã lớp')}${field('course', 'Khóa')}${field('bu', 'Cơ sở')}${field('schedule', 'Lịch học')}</div>
    ${cur.students.map((v, i) => `<div class="stu"><b>${i + 1}</b><input data-s="${h(v.id)}" placeholder="Tên học viên" aria-label="Tên học viên ${i + 1}" value="${h(v.name)}" autocomplete="off">${btn('delSt', '✕', `data-id="${h(v.id)}" aria-label="Xoá học viên ${i + 1}"`, 'sm')}</div>`).join('')}
    ${btn('addSt', '+ Thêm học viên', '', 'add')}</div>
    <div class="row" data-hide-show>${btn('delClass', 'Xoá lớp', '', 'sm danger end')}</div>`;
}
function draw() {
  if (!box) return;
  if (!list) {
    box.innerHTML = `<div class="st lp"><div class="box empty">${error ? `Không tải được: ${h(error)}<br>${btn('retry', 'Thử lại')}` : 'Đang tải…'}</div></div>`;
    return;
  }
  fromShifts();
  const near = c => Math.min(...shiftsOf(c.code).filter(r => !r.cancel).map(gap), 9e15);
  const classes = list.filter(inClass).sort((a, b) => near(a) - near(b) || String(a.code).localeCompare(String(b.code), 'vi', { numeric: true }));
  if (want || wantId) {
    const hit = classes.find(c => (want ? norm(c.code) === want : c.id === wantId));
    if (hit) { cur = hit; chosen = true; want = wantId = ''; }
  }
  if (!classes.includes(cur)) { cur = null; chosen = false; }
  if (!chosen) cur = classes[0] || null;

  const day = 86400000, start = new Date(today() + 'T00:00').getTime();
  // Khoảng cách tới buổi kế tiếp, dùng để chia nhóm
  const nextOf = c => shiftsOf(c.code).filter(r => !r.cancel && r.date >= today()).map(r => r.date).sort()[0] || '';
  const groupOf = c => { const n = nextOf(c); if (!n) return [2, 'Khác']; return n === today() ? [0, 'Hôm nay'] : new Date(n + 'T00:00').getTime() - start <= 7 * day ? [1, '7 ngày tới'] : [2, 'Khác']; };
  const items = classes.map(c => ({ c, g: groupOf(c) })).sort((a, b) => a.g[0] - b.g[0]).map(({ c, g }) => {
    const type = shiftsOf(c.code)[0]?.type, n = nextOf(c);
    return { attrs: `data-lp="choose" data-id="${h(c.id)}"`, title: c.code || 'Lớp mới', sub: [n && n.split('-').reverse().slice(0, 2).join('/'), c.schedule].filter(Boolean).join(' · ') || 'Chưa có lịch',
      tag: c.students.length + ' HV', color: type ? colorOf(type) : '', group: g[1], q: [c.code, c.course, c.bu, c.schedule, ...c.students.map(v => v.name)].join(' '), on: c === cur };
  });
  const side = Stage.side({ top: btn('new', '+ Thêm lớp', '', 'primary block'), items, query, placeholder: 'Tìm lớp, học viên…' });
  let x = '';
  if (!cur) x += '<div class="box empty">Chưa có lớp nào.<br>' + btn('new', '+ Thêm lớp', '', 'primary') + '</div>';
  else {
    const days = daysOf(cur);
    if (!days.includes(date)) date = nearestDay(days);
    const at = days.indexOf(date);
    const type = shiftsOf(cur.code)[0]?.type;
    x += `<div class="row" data-hide-show>${btn('pick', '☰ Đổi lớp (' + classes.length + ')', '', 'sm swap')}</div>`;
    x += `<div class="box head"${type ? ` style="--c:${colorOf(type)}"` : ''}><div><h2>${h(cur.code || 'Lớp mới')}</h2><p>${h([...new Set([cur.course, cur.bu, cur.schedule].filter(Boolean))].join(' · '))}</p></div><div class="big"><b>${cur.students.length}</b><span>học viên</span></div></div>`;
    x += `<div class="seg2" data-hide-show>${[['stars', '⭐ Điểm sao'], ['list', 'Học viên']].map(([k, n]) => `<button type="button" class="${mode === k ? 'on' : ''}" data-lp="mode" data-id="${k}">${n}</button>`).join('')}</div>`;
    if (mode === 'list') x += listHtml();
    else {
      x += `<div class="pick" data-hide-show>${btn('step', '‹', `data-id="-1" aria-label="Buổi trước"${at > 0 ? '' : ' disabled'}`)}
        <select data-day-pick aria-label="Chọn buổi">${days.map((d, i) => `<option value="${d}"${d === date ? ' selected' : ''}>Buổi ${i + 1} · ${d.split('-').reverse().join('/')}</option>`).join('')}</select>${btn('step', '›', `data-id="1" aria-label="Buổi sau"${at < days.length - 1 ? '' : ' disabled'}`)}</div>`;
      x += `<div class="row">${btn('show', Stage.on() ? 'Thoát chiếu' : '🖥 Chiếu cho học viên', '', 'sm')}${cur.students.length ? btn('board', '⭐ Bảng sao lớn', '', 'sm') : ''}</div>`;
      x += cur.students.length ? `<div class="grid">${cards()}</div>` : `<div class="box empty">Lớp này chưa có học viên.<br>${btn('addSt', '+ Thêm học viên', '', 'primary')}</div>`;
    }
  }
  Stage.paintInto(box, `<div class="st lp"><div class="split${picking || !cur ? ' picking' : ''}">${side}<div class="main">${x}</div></div></div>`, query);
  title();
  syncUrl();
}
function syncUrl() {
  if (!cur || !chosen || want || wantId) return;
  const q = new URLSearchParams(cur.code ? { code: cur.code } : { id: cur.id });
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
  if (document.fullscreenElement && !Stage.on()) document.exitFullscreen().catch(() => {});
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
  document.documentElement.requestFullscreen?.().catch(() => {});
}

async function onClick(e) {
  const star = e.target.closest('[data-star]');
  if (star) { chosen = true; addStar(star.dataset.id, Number(star.dataset.star)); draw(); return; }
  const b = e.target.closest('[data-lp]');
  if (!b) return;
  const a = b.dataset.lp, id = b.dataset.id;
  chosen = true;
  if (a === 'retry') { error = ''; load(); }
  else if (a === 'choose') { cur = list.find(c => c.id === id) || cur; date = want = wantId = ''; picking = false; window.scrollTo(0, 0); }
  else if (a === 'pick') picking = true;
  else if (a === 'mode') mode = id;
  else if (a === 'step') { const days = daysOf(cur); date = days[days.indexOf(date) + Number(id)] || date; }
  else if (a === 'show') Stage.toggle();
  else if (a === 'board') return showBoard();
  else if (a === 'new') { want = wantId = query = ''; cur = { id: uid(), code: '', course: '', bu: '', schedule: '', students: [], sessions: [], kind: 'class' }; list.push(cur); chosen = true; mode = 'list'; picking = false; save(cur); }
  else if (a === 'addSt') { cur.students.push({ id: uid(), name: '' }); mode = 'list'; save(cur); draw(); e.stopPropagation(); [...box.querySelectorAll('[data-s]')].pop()?.focus(); return; }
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
      .then(() => { gone.add(norm(old.code)); list = list.filter(c => c !== old); cur = null; mode = 'stars'; Stage.saved(); draw(); })
      .catch(err => Stage.fail('Xoá lỗi: ' + err.message));
    return;
  }
  draw();
}
function onInput(e) {
  const d = e.target.dataset;
  if ('find' in d) { query = e.target.value; Stage.filter(box, query); return; }
  if ('dayPick' in d) { date = e.target.value; draw(); return; }
  if (!cur) return;
  chosen = true;
  if (d.f) cur[d.f] = e.target.value;
  else if (d.s) cur.students.find(v => v.id === d.s).name = e.target.value;
  else return;
  if (d.f === 'code') { title(); syncUrl(); }
  save(cur);
}

return {
  codeOf: r => (isClass(r) ? codeOf(r) : null),
  focus(r) { want = norm(codeOf(r)); wantId = query = ''; date = r.date; mode = 'stars'; chosen = false; },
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