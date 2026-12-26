// Thẻ “Lớp”: chỉ cho ca CLASS (TA, LEC, SUPPLY, JUDGE), không nhận ca Office hour (FIXED, MAKEUP). Vẽ vào #view của app.js nên chuyển thẻ không phải tải lại trang
const Lop = (() => {
const h = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const THU = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const norm = s => String(s || '').trim().toLowerCase();
const isClass = r => ['TA', 'LEC', 'SUPPLY', 'JUDGE'].includes(String(r.type).toUpperCase());
// Mã lớp của ca. Ca FIXED chưa nhập mã thì tự đặt {cơ sở}-FIXED-{ddmmyy}, ví dụ TK-FIXED-121226
const fixedCode = (cs, dd, mm, yy) => [cs, 'FIXED', dd + mm + yy].filter(Boolean).join('-');
const codeOf = r => {
  const typed = String(r.classCode || '').trim();
  if (typed || String(r.type).trim().toUpperCase() !== 'FIXED') return typed;
  const [y, m, d] = r.date.split('-');
  return fixedCode((String(r.bu || '').normalize('NFC').match(/\p{L}+/gu) || []).pop(), d, m, y.slice(2));
};
// Mã tự đặt kiểu cũ FIXED-{cơ sở}-{dd-mm-yy} → kiểu mới. Không phải kiểu cũ thì trả về rỗng
const fromOld = code => {
  const m = String(code || '').trim().match(/^FIXED-(?:(.+)-)?(\d\d)-(\d\d)-(\d\d)$/i);
  return m ? fixedCode(m[1] && m[1].toUpperCase(), m[2], m[3], m[4]) : '';
};
// Nhãn loại ca của một lớp (TA, LEC, Judge, FIXED…), có date thì chỉ tính buổi đó
const typesOf = (code, date) => [...new Set(rows.filter(r => isClass(r) && norm(code) && norm(codeOf(r)) === norm(code) && (!date || r.date === date)).map(r => String(r.type).trim()))].sort().join(', ');
// Màu thẻ: lấy từ Admin (catalog_types.color), chưa đặt thì dùng màu mặc định
const DEF_COLOR = { TA: '#2563eb', LEC: '#7c3aed', SUPPLY: '#ea580c', MAKEUP: '#0d9488', JUDGE: '#db2777', FIXED: '#16a34a' };
const colorOf = t => {
  const c = String(ruleOf(t).color || '');
  return /^#[0-9a-f]{6}$/i.test(c) ? c : DEF_COLOR[String(t).trim().toUpperCase()] || '#64748b';
};
const list_ = s => s.split(', ').filter(Boolean);
const tags = code => list_(typesOf(code)).map(t => `<span class="tg" style="background:${colorOf(t)}">${h(t)}</span>`).join('');
const idOf = code => 'c' + [...norm(code)].reduce((a, ch) => (a * BigInt(131) + BigInt(ch.codePointAt(0))) % (BigInt(2) ** BigInt(160)), BigInt(7)).toString(36).slice(0, 39);

let box = null, list = null, cur = null, tab = 'hv', date = '', timer = 0, chain = Promise.resolve(), pending = 0, loading = false, error = '', state = '', board = null;
const params = new URLSearchParams(location.search);
// Lớp và thẻ đang mở nằm trên URL nên F5 không mất
let want = norm(params.get('code')), wantId = params.get('id') || '', kind = '';
if (params.get('tab') === 'buoi') tab = 'buoi';
const lf = { month: '', bu: '' };
const filtering = () => !!(lf.month || lf.bu);
const passes = r => (!lf.month || r.date.startsWith(lf.month)) && (!lf.bu || r.bu === lf.bu);
let focusId = '';
let chosen = false; // false: chưa tự chọn lớp nào, app chọn theo ca gần nhất
// Khoảng cách từ bây giờ tới ca, ca đang diễn ra tính là 0
const gap = r => {
  const at = t => new Date(r.date + 'T' + (t || '00:00')).getTime(), now = Date.now();
  return Math.max(at(r.start) - now, now - at(r.end || r.start), 0);
};
const nearest = () => rows.filter(r => !r.cancel && isClass(r) && codeOf(r)).sort((a, b) => gap(a) - gap(b))[0];
const dirty = new Set(), gone = new Set();

const style = document.createElement('style');
style.textContent = `
.view:has(>.lp){display:block!important;max-width:1280px!important;width:100%;margin-inline:auto}
.lp{color:var(--ink)}
.lp .bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
.lp h1{display:none;margin:0 auto 0 0;font-size:26px}
.lp .state{margin-left:auto;color:var(--mut);font-size:13px}
.lp section,.lp-board .st-card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:12px}
.lp input,.lp select{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);min-width:0;flex:1}
.lp input[data-f]{flex:1 1 140px}
.lp select.kind{flex:0 0 160px}
.lp .cb{position:relative;display:flex;flex:1 1 220px;min-width:0}
.lp .cb .dd{position:absolute;top:calc(100% + 6px);left:0;right:0;max-height:320px;z-index:20}
.lp .cb .dd[hidden],.lp .cb .dd-o[hidden]{display:none}
.lp .cb-none{padding:10px 12px;color:var(--mut);font-size:14px}
.lp .co-row input,.lp .co-row select,.lp .co-row textarea{width:100%}
.lp .co-row textarea{font:inherit;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink)}
.lp .co-list{margin-bottom:10px}
.lp .lms{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:8px;margin-bottom:12px}
.lp .lms .lnk-row .btn{flex:none}
.lp .cks{display:flex;gap:20px;padding:4px 0}
.lp .ck{display:flex;align-items:center;gap:6px;cursor:pointer}
.lp .co-row .ck input{width:18px;height:18px;min-height:0;flex:none;margin:0;padding:0;box-shadow:none;accent-color:var(--pri)}
.lp .on{background:var(--pri);color:var(--on-pri)}
.lp h1{min-width:0;overflow-wrap:anywhere}
.lp .tg{font-size:12px;font-weight:700;color:#fff;border-radius:6px;padding:2px 8px;white-space:nowrap}
.lp .code{font-size:18px;font-weight:700;user-select:all;overflow-wrap:anywhere;min-width:0}
.lp>main,.lp>aside{min-width:0}
.lp .sh-list{max-height:min(60vh,520px);overflow:auto}
.lp .sh-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 10px;border-radius:12px;border:1px solid transparent}
.lp .sh-row+.sh-row{margin-top:4px}
.lp .sh-row.on{border-color:var(--pri);background:var(--off);color:var(--ink)}
.lp .sh-row>div{flex:1 1 200px}
.lp .sh-row span{display:block;color:var(--mut);font-size:13px}
.lp .sh-row em{font-style:normal;font-weight:700;font-size:13px;color:var(--mut)}
.lp .sh-row em.ok{color:#15803d}
@media(min-width:1024px){
.view>.lp{display:grid;grid-template-columns:280px minmax(0,1fr);gap:16px;align-items:start}
.lp>aside{position:sticky;top:88px}
.lp>aside .bar>*,.lp>aside select.kind{flex:1 1 100%}
.lp>aside .cb{flex-direction:column}
.lp>aside .cb .dd,.lp>aside .cb .dd[hidden]{display:block!important;position:static;max-height:52vh;margin-top:6px;overflow:auto}
}
.lp-board{position:fixed;inset:0;z-index:2000;display:flex;flex-direction:column;gap:14px;overflow:auto;padding:20px;background:var(--card);color:var(--ink)}
.lp-board header{display:flex;align-items:baseline;gap:14px;font-size:22px}
.lp-board header span{color:var(--mut);font-size:16px;margin-right:auto}
.lp-board .grid{flex:1;display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));grid-template-rows:repeat(var(--rows),minmax(170px,1fr));gap:14px}
.lp-board .st-card{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:4px;margin:0;padding:10px;text-align:center}
.lp-board .st-card b{font-size:clamp(17px,1.8vw,30px);line-height:1.2;overflow-wrap:anywhere}
.lp-board .st-card strong{font-size:clamp(30px,6vh,72px);line-height:1.1}
.lp-board .st-card em{font-style:normal;color:var(--mut);font-size:14px}
.lp-board .st-card div{display:flex;gap:10px}
.lp-board .st-card button{font:inherit;font-weight:700;min-width:48px;min-height:44px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);cursor:pointer}
.lp-board .st-card button[data-star="1"]{min-width:96px;background:var(--pri);border-color:var(--pri);color:var(--on-pri)}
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

// Lớp lấy sẵn từ ca dạy có mã lớp; chỉ lưu vào database khi bạn sửa gì đó
function fromShifts() {
  // Lớp đã lưu theo mã cũ thì đổi sang mã mới, giữ nguyên sao và ghi chú. Mã bạn tự gõ trong ca thì để yên
  list.forEach(c => {
    const next = fromOld(c.code);
    if (!next || rows.some(r => norm(r.classCode) === norm(c.code)) || !rows.some(r => isClass(r) && norm(codeOf(r)) === norm(next)) || list.some(o => o !== c && norm(o.code) === norm(next))) return;
    if (want === norm(c.code)) want = norm(next);
    c.code = next;
    save(c);
  });
  if (want && !list.some(c => norm(c.code) === want) && fromOld(want)) want = norm(fromOld(want)); // link cũ
  const by = {};
  rows.filter(r => isClass(r) && codeOf(r)).sort((a, b) => b.date.localeCompare(a.date))
    .forEach(r => { (by[norm(codeOf(r))] = by[norm(codeOf(r))] || []).push(r); });
  Object.entries(by).forEach(([key, rs]) => {
    if (gone.has(key) || list.some(c => norm(c.code) === key)) return;
    const last = rs[0];
    list.push({ id: idOf(key), code: codeOf(last), course: '', bu: last.bu || '', schedule: THU[new Date(last.date + 'T00:00').getDay()] + ' ' + [last.start, last.end].filter(Boolean).join('–'), students: [], sessions: [] });
  });
}
// Chỉ các buổi của chính lớp này: ngày có ca CLASS, cộng ngày cũ đã lỡ cho sao
function daysOf(c) {
  const code = norm(c.code);
  const d = [...new Set([
    ...rows.filter(r => isClass(r) && code && norm(codeOf(r)) === code).map(r => r.date),
    ...c.sessions.filter(s => Object.values(s.stars || {}).some(Boolean)).map(s => s.date)
  ])].sort().reverse();
  return d.length ? d : [today()]; // lớp tự tạo chưa có ca nào
}

// Lớp FIXED: học viên là các case trải nghiệm đã nhập trong ca (cùng dữ liệu với form ca ở Tổng quan)
const isFixed = c => { const t = list_(typesOf(c.code)); return !!t.length && t.every(x => x.toUpperCase() === 'FIXED'); };
const fixedShifts = c => rows.filter(r => isClass(r) && norm(codeOf(r)) === norm(c.code))
  .sort((a, b) => a.date.localeCompare(b.date) || String(a.start).localeCompare(String(b.start)));
const countOf = r => Math.min(MAX_STUDENTS, Math.max(0, Number(r.students) || 0));
const sidOf = (r, i) => r.id + ':' + i;
const fromShiftList = list => list.flatMap(r =>
  Array.from({ length: countOf(r) }, (_, i) => ({ id: sidOf(r, i), name: ((r.checkouts || [])[i] || {}).candidate || 'HV ' + (i + 1) })));
const isMkClass = c => { const t = list_(typesOf(c.code)); return !!t.length && t.every(isMk); };
const mkShifts = c => fixedShifts(c).filter(r => isMk(r.type));
// Lớp chỉ có ca Makeup: học viên lấy từ ca; học viên đã nhập tay trước đó vẫn giữ
const studentsOf = (c, day) => isFixed(c) ? fromShiftList(fixedShifts(c))
  : isMkClass(c) ? [...fromShiftList(mkShifts(c).filter(r => !day || r.date === day)), ...c.students.filter(s => s.name)]
  : c.students;

// Gõ xong một lúc mới đẩy ca lên máy chủ; không vẽ lại cả trang để khỏi mất con trỏ
const waiting = new Map(); // id → ca đang sửa dở
let shiftTimer = 0;
function commitShifts() {
  clearTimeout(shiftTimer);
  const changed = [...waiting.values()].filter(r => findRow(r.id)); // ca đã xoá thì bỏ qua
  waiting.clear();
  if (!changed.length) return;
  putLocal(changed);
  changed.forEach(r => { delete rej[r.id]; });
  saveFlags();
  enqueue({ k: 'save', rows: changed.map(wire) });
  saveCache();
  window.flush().catch(() => {}); // flush của app.js (đẩy ca), không phải flush lưu lớp ở trên
}
function touchShift(r) {
  waiting.set(r.id, r);
  clearTimeout(shiftTimer);
  shiftTimer = setTimeout(commitShifts, 700);
}
addEventListener('pagehide', commitShifts);
addEventListener('beforeunload', commitShifts);

const coList = r => Array.from({ length: Math.max(countOf(r), (r.checkouts || []).length) }, (_, i) => ({ ...coBlank(), ...((r.checkouts || [])[i] || {}) }));
// Lớp thường: ô Link LMS + ID của buổi đang chọn (tab Buổi học) hoặc buổi gần bây giờ nhất (tab Học viên)
const lmsSection = (c, day) => {
  const all = fixedShifts(c).sort((a, b) => gap(a) - gap(b));
  const list = day ? all.filter(r => r.date === day) : all.filter(r => !isMk(r.type)).slice(0, 1);
  return list.map(r => `<section><div class="bar"><b>${h([THU[new Date(r.date + 'T00:00').getDay()] + ' ' + r.date.split('-').reverse().join('/'), [r.start, r.end].filter(Boolean).join('–'), r.type].filter(Boolean).join(' · '))}</b></div>${lmsHtml(r)}</section>`).join('');
};
function onCo(e) {
  const el = e.target, row = el.closest('.co-row'), r = row && (waiting.get(row.dataset.row) || findRow(row.dataset.row)), k = el.dataset.co;
  if (!r || !k) return;
  const i = Number(row.dataset.i), all = coList(r), v = all[i];
  if (el.type === 'checkbox') {
    if (k === 'done' && el.checked && !coId(v.link)) { el.checked = false; toast('Nhập ID checkout trước khi tick Done'); return; }
    v[k] = el.checked;
    if (el.checked) { const other = k === 'done' ? 'lms' : 'done'; v[other] = false; row.querySelector('[data-co="' + other + '"]').checked = false; }
  } else if (k === 'link') {
    const id = coId(el.value), url = coUrl(id), open = row.querySelector('.co-open');
    if (el.value !== id) el.value = id;
    if (!v.tps || v.tps === v.link) v.tps = url;
    v.link = url;
    if (!id) { v.done = false; row.querySelector('[data-co="done"]').checked = false; }
    open.hidden = !id;
    if (id) open.href = url;
  } else {
    v[k] = el.value;
    if (k === 'status') el.className = 'co-st st-' + el.value.toLowerCase();
  }
  r.checkouts = all;
  touchShift(r);
}

// Thêm hoặc xoá HV làm đổi số học viên nên lương ca được tính lại
function setCount(r, all, n) {
  const next = { ...r, students: n, checkouts: all };
  r.salary = salaryFor(next, r);
  r.students = n;
  r.checkouts = all;
  r.pct = pctOf(r);
  waiting.set(r.id, r);
  commitShifts();
}
function addCo(r) {
  const n = countOf(r);
  if (n >= MAX_STUDENTS) return toast('Tối đa ' + MAX_STUDENTS + ' học viên mỗi ca');
  const all = coList(r);
  all[n] = all[n] || coBlank();
  setCount(r, all, n + 1);
}
function delCo(r, i) {
  const all = coList(r), v = all[i], n = countOf(r);
  if (n <= 1 && ruleOf(r.type).needStudents) return toast('Ca ' + r.type + ' cần ít nhất 1 học viên');
  if (!confirm('Xoá HV ' + (i + 1) + (v.candidate ? ' (' + v.candidate + ')' : '') + ' khỏi ca ' + r.date.split('-').reverse().join('/') + '?')) return;
  all.splice(i, 1);
  // Sao đi theo vị trí HV nên dồn lên cùng danh sách
  cur.sessions.forEach(s => {
    const st = s.stars || {};
    for (let j = i; j < n; j++) {
      const next = st[sidOf(r, j + 1)];
      if (next) st[sidOf(r, j)] = next; else delete st[sidOf(r, j)];
    }
  });
  save(cur);
  setCount(r, all, n - 1);
}

// Link LMS và ID: ID nằm trong link nên sửa ô này thì ô kia đổi theo
function onLms(e) {
  const el = e.target, row = el.closest('[data-row]'), r = row && (waiting.get(row.dataset.row) || findRow(row.dataset.row));
  if (!r) return;
  const link = row.querySelector('[data-lk="link"]'), idBox = row.querySelector('[data-lk="id"]'), open = row.querySelector('.lms-open');
  const raw = el.value.trim();
  let next = raw;
  if (el === idBox) {
    const id = lmsId(raw);
    if (id) {
      if (r.link && !lmsId(r.link) && !confirm('Thay link LMS đang có bằng link tạo từ ID này?')) return;
      next = lmsUrl(id);
    } else if (!raw && lmsId(r.link)) next = '';
    else return; // chưa gõ đủ ID
    link.value = next;
  } else {
    if (next && !safeUrl(next)) return; // chưa phải link thì chưa lưu
    idBox.value = lmsId(next);
  }
  open.hidden = !next;
  if (next) open.href = next;
  r.link = next;
  touchShift(r);
}
const lmsHtml = r => {
  const u = safeUrl(r.link);
  return `<div class="lms" data-row="${h(r.id)}">
    <label class="co-fl"><span>Link LMS</span><div class="lnk-row"><input type="url" data-lk="link" autocomplete="off" value="${h(r.link)}"><a class="btn sm lms-open" target="_blank" rel="noopener"${u ? ` href="${h(u)}"` : ' hidden'}>Mở LMS ↗</a></div></label>
    <label class="co-fl"><span>ID</span><div class="lnk-row"><input type="text" data-lk="id" autocomplete="off" spellcheck="false" placeholder="Tự lấy từ link, hoặc nhập tay" value="${h(lmsId(u))}">${btn('copyId', 'Chép')}</div></label></div>`;
};

const noHit = '<section>Không có buổi khớp bộ lọc.</section>';
function mkHtml() {
  const rs = mkShifts(cur), shown = rs.filter(passes);
  if (rs.length && !shown.length) return noHit;
  mkSuggest();
  return shown.map(r => {
    const cards = coList(r).slice(0, countOf(r)).map((v, i) => `<div class="co-row" data-row="${h(r.id)}" data-i="${i}"><b class="co-n">HV ${i + 1}</b><div class="co-f">${mkFields(v)}${btn('delCo', '✕ Xoá HV này', `data-row="${h(r.id)}" data-i="${i}" style="justify-self:end"`)}</div></div>`).join('');
    const when = THU[new Date(r.date + 'T00:00').getDay()] + ' ' + r.date.split('-').reverse().join('/');
    return `<section><div class="bar"><b style="margin-right:auto">${h([when, [r.start, r.end].filter(Boolean).join('–'), r.bu, 'Makeup'].filter(Boolean).join(' · '))}</b><span>${r.cancel ? 'Cancel' : countOf(r) + ' HV'}</span></div>
      ${lmsHtml(r)}
      <div class="co-list">${cards}</div>${r.cancel ? '' : `<div class="bar">${btn('addCo', '+ Thêm học viên', `data-row="${h(r.id)}"`)}</div>`}</section>`;
  }).join('');
}

function fixedHtml() {
  const txt = (k, label, val, ph = '') => `<label class="co-fl"><span>${label}</span><input type="text" data-co="${k}" autocomplete="off" placeholder="${ph}" value="${h(val)}"></label>`;
  const box = (k, label, on) => `<label class="ck"><input type="checkbox" data-co="${k}"${on ? ' checked' : ''}>${label}</label>`;
  const shown = fixedShifts(cur).filter(passes);
  if (filtering() && !shown.length) return noHit;
  return shown.map(r => {
    const all = coList(r);
    const cards = all.slice(0, countOf(r)).map((v, i) => {
      const id = coId(v.link);
      return `<div class="co-row" data-row="${h(r.id)}" data-i="${i}"><b class="co-n">HV ${i + 1}</b><div class="co-f">
        <div class="row3">${txt('candidate', 'Candidate', v.candidate)}${txt('course', 'Course', v.course, 'ROB4B')}
        <label class="co-fl"><span>Status</span><select class="co-st st-${h(v.status.toLowerCase())}" data-co="status">${CO_ST.map(x => `<option value="${x}"${x === v.status ? ' selected' : ''}>${x}</option>`).join('')}</select></label></div>
        ${txt('consultant', 'Tư vấn (sale)', v.consultant)}
        <label class="co-fl"><span>ID checkout</span><div class="lnk-row"><input type="text" data-co="link" inputmode="numeric" autocomplete="off" value="${h(id)}"><a class="btn sm co-open" target="_blank" rel="noopener"${id ? ` href="${h(coUrl(id))}"` : ' hidden'}>Mở ↗</a></div></label>
        <div class="cks">${box('lms', 'LMS', v.lms)}${box('done', 'Done', v.done)}</div>
        <label class="co-fl"><span>Ghi chú học viên</span><textarea class="co-note" data-co="note" rows="2" placeholder="Chỉ cho học viên này">${h(v.note)}</textarea></label>
        ${btn('delCo', '✕ Xoá HV này', `data-row="${h(r.id)}" data-i="${i}" style="justify-self:end"`)}</div></div>`;
    }).join('');
    const when = THU[new Date(r.date + 'T00:00').getDay()] + ' ' + r.date.split('-').reverse().join('/');
    return `<section><div class="bar"><b style="margin-right:auto">${h([when, [r.start, r.end].filter(Boolean).join('–'), r.bu].filter(Boolean).join(' · '))}</b><span>${r.cancel ? 'Cancel' : countOf(r) + ' HV'}</span></div>
      ${lmsHtml(r)}
      <div class="co-list">${cards}</div>${r.cancel ? '' : `<div class="bar">${btn('addCo', '+ Thêm học viên', `data-row="${h(r.id)}"`)}</div>`}</section>`;
  }).join('');
}

const session = d => cur.sessions.find(s => s.date === d);
function sessionFor(d) {
  let s = session(d);
  if (!s) { s = { date: d, note: '', notes: {}, stars: {} }; cur.sessions.push(s); }
  return s;
}
const total = id => cur.sessions.reduce((n, s) => n + (s.stars[id] || 0), 0);
const btn = (act, label, extra = '', on = false) => `<button type="button" class="btn sm${on ? ' on' : ''}" data-lp="${act}" ${extra}>${label}</button>`;
const field = (k, ph) => `<input data-f="${k}" placeholder="${ph}" value="${h(cur[k])}">`;

// Ô chọn lớp: gõ thẳng vào ô để lọc danh sách bên dưới
const fold = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9 ]/g, '');
const nameOf = c => c ? c.code || 'Lớp mới' : '';
const words = c => [...c.students.map(s => s.name), ...fixedShifts(c).flatMap(r => coList(r).flatMap(v => [v.candidate, v.stuClass]))].filter(Boolean).join(' ');
// Máy tính: danh sách lớp luôn mở nên ô tìm để trống, không lặp lại mã lớp
const findText = () => matchMedia('(min-width:1024px)').matches ? '' : nameOf(cur);
const picker = shown => `<div class="cb"><input type="text" data-find role="combobox" aria-expanded="false" aria-label="Chọn lớp" placeholder="Tìm mã lớp, tên học viên…" autocomplete="off" spellcheck="false" value="${h(findText())}">
  <div class="dd" role="listbox" hidden>${shown.map(c => {
    const t = list_(typesOf(c.code))[0];
    return `<button type="button" role="option" class="dd-o${c === cur ? ' on' : ''}" data-lp="choose" data-id="${h(c.id)}" data-q="${h(words(c))}"${t ? ` style="border-left:6px solid ${colorOf(t)}"` : ''}>${h(nameOf(c))}</button>`;
  }).join('')}<p class="cb-none" hidden>Không tìm thấy</p></div></div>`;
const options = cb => [...cb.querySelectorAll('.dd-o:not([hidden])')];
function filter(cb, query) {
  const words = fold(query).split(' ').filter(Boolean);
  cb.querySelectorAll('.dd-o').forEach(b => { const t = fold(b.textContent + ' ' + b.dataset.q); b.hidden = !words.every(w => t.includes(w)); });
  cb.querySelector('.cb-none').hidden = !!options(cb).length;
}
function openList(cb, open) {
  cb.querySelector('.dd').hidden = !open;
  cb.querySelector('input').setAttribute('aria-expanded', String(open));
}
function onFocus(e) {
  if (!('find' in e.target.dataset)) return;
  const cb = e.target.closest('.cb');
  filter(cb, '');
  openList(cb, true);
  e.target.select(); // gõ là thay luôn mã đang chọn
  cb.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
}
function onBlur(e) {
  const cb = e.target.closest('.cb');
  if (!cb || cb.contains(e.relatedTarget)) return;
  openList(cb, false);
  cb.querySelector('input').value = findText(); // chưa chọn gì thì trả lại như cũ
  filter(cb, '');
}
function onKey(e) {
  const cb = e.target.closest('.cb');
  if (!cb || e.isComposing) return;
  const input = cb.querySelector('input'), all = options(cb), i = all.indexOf(e.target);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.value = findText(); openList(cb, false); input.blur(); }
  else if (e.key === 'Enter' && e.target === input) { e.preventDefault(); if (all[0]) all[0].click(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    openList(cb, true);
    const next = e.key === 'ArrowDown' ? all[i + 1] : all[i - 1];
    if (next) next.focus(); else if (e.key === 'ArrowUp' && i === 0) input.focus();
  }
}

function title() {
  const t = cur ? cur.code || 'Lớp mới' : 'Lớp';
  document.getElementById('abTitle').textContent = t;
  document.title = t + ' · Bảng Công Giáo Viên';
  const e = box.querySelector('h1');
  if (e) e.textContent = t;
}

async function load() {
  loading = true;
  try { list = await Api.classList(); error = ''; }
  catch (e) { error = e.message; }
  loading = false;
  if (box && box.isConnected && document.body.dataset.page === 'lop') draw();
}

const matches = c => (!kind || typesOf(c.code).split(', ').includes(kind)) && (!filtering() || fixedShifts(c).some(passes));
// Đổi bộ lọc: lớp đang mở không khớp thì chuyển sang lớp khớp đầu tiên
function refilter() {
  date = want = wantId = '';
  if (!(cur && matches(cur))) cur = mine().find(matches) || cur;
  draw();
}

// Mọi ca của lớp: check, sửa (ngày giờ, loại, cancel, xoá, nhân đôi) đều làm tại đây
function shiftsHtml() {
  // Hôm nay và sắp tới theo thứ tự gần trước, sau đó ca đã qua từ mới đến cũ
  const list_ = fixedShifts(cur).filter(passes), t = today();
  const all = [...list_.filter(r => r.date >= t), ...list_.filter(r => r.date < t).reverse()];
  return `<section><div class="bar"><b style="margin-right:auto">Ca dạy (${all.length})</b>${btn('addShift', '+ Thêm ca')}</div><div class="sh-list">${all.map(r => {
    const d = `data-row="${h(r.id)}"`;
    return `<div class="sh-row${r.id === focusId ? ' on' : ''}"><div><b>${h(THU[new Date(r.date + 'T00:00').getDay()] + ' ' + r.date.split('-').reverse().join('/'))}</b><span>${h([[r.start, r.end].filter(Boolean).join('–'), r.type, r.bu, countOf(r) + ' HV'].filter(Boolean).join(' · '))}</span></div>
      <em class="${r.check && !r.cancel ? 'ok' : ''}">${r.cancel ? 'Cancel' : r.check ? 'Đã check' : 'Chưa check'}</em>${btn('chk', r.check ? 'Bỏ check' : 'Check', d)}${btn('edit', 'Sửa ca', d)}</div>`;
  }).join('')}</div></section>`;
}

// Lớp đã lưu từ ca Office hour trước đây: chỉ ẩn đi, không xoá dữ liệu
const ohOnly = code => {
  const k = norm(code);
  if (!k || rows.some(r => isClass(r) && norm(codeOf(r)) === k)) return false;
  return /(^|-)fixed-/.test(k) || rows.some(r => norm(codeOf(r)) === k);
};
const mine = () => list.filter(c => !ohOnly(c.code));

function draw() {
  if (!list) {
    box.innerHTML = `<div class="lp">${error ? `<section>Không tải được: ${h(error)}</section><div class="bar">${btn('retry', 'Thử lại')}</div>` : '<section>Đang tải…</section>'}</div>`;
    return;
  }
  fromShifts();
  if (want && ohOnly(want)) want = ''; // link cũ tới lớp Office hour
  const classes = mine();
  if (want || wantId) {
    const hit = classes.find(c => (want ? norm(c.code) === want : c.id === wantId));
    if (hit) { cur = hit; chosen = true; want = wantId = ''; }
  }
  if (!classes.includes(cur)) { cur = null; chosen = false; }
  if (!chosen) {
    const n = nearest();
    const hit = n && classes.find(c => norm(c.code) === norm(codeOf(n)));
    if (hit) { cur = hit; date = n.date; }
    else cur = cur || classes[0] || null;
  }
  // Lớp FIXED xếp ngày mới lên đầu, lớp khác xếp theo mã
  const key = c => String(c.code || '');
  const day = c => { const m = key(c).match(/(?:^|-)FIXED-(\d\d)(\d\d)(\d\d)$/i); return m ? m[3] + m[2] + m[1] : ''; };
  const sorted = [...classes].sort((a, b) => !!day(b) - !!day(a) || day(b).localeCompare(day(a)) || key(a).localeCompare(key(b), 'vi', { numeric: true }));
  const kinds = [...new Set(classes.flatMap(c => typesOf(c.code).split(', ')).filter(Boolean))].sort();
  if (!kinds.includes(kind)) kind = '';
  const shown = sorted.filter(c => c === cur || matches(c));
  const all = classes.flatMap(fixedShifts);
  const sel = (k, label, values, show = v => v) => `<select data-flt="${k}" aria-label="${label}">${opt('', label, !lf[k])}${values.map(v => opt(v, show(v), lf[k] === v)).join('')}</select>`;
  const opt = (v, label, on, type) => `<option value="${h(v)}"${on ? ' selected' : ''}${type ? ` data-color="${colorOf(type)}"` : ''}>${h(label)}</option>`;
  let x = `<aside><div class="bar"><h1></h1><span class="state">${h(state)}</span></div><div class="bar">
    <select class="kind" data-kind aria-label="Lọc theo loại ca">${opt('', 'Tất cả loại', !kind)}${kinds.map(k => opt(k, k, k === kind, k)).join('')}</select>
    ${picker(shown)}${btn('new', '+ Thêm lớp')}</div><div class="bar">
    ${sel('month', 'Mọi tháng', [...new Set(all.map(r => r.date.slice(0, 7)))].sort().reverse(), v => 'Tháng ' + v.slice(5) + '/' + v.slice(0, 4))}
    ${sel('bu', 'Mọi cơ sở', [...new Set(all.map(r => r.bu).filter(Boolean))].sort())}
    ${filtering() || kind ? btn('noflt', 'Xoá lọc') : ''}</div>`;
  x += '</aside><main>';
  if (!cur) x += '<section>Chưa có lớp nào.</section>';
  else {
    if (cur.code) x += `<div class="bar"><span class="code">${h(cur.code)}</span>${btn('copy', 'Chép mã')}${tags(cur.code)}</div>`;
    x += `<section><div class="bar">${field('code', 'Mã lớp')}${field('course', 'Khoá')}${field('bu', 'Cơ sở')}${field('schedule', 'Lịch học')}</div>
      <div class="bar">${btn('tab', 'Học viên', 'data-id="hv"', tab === 'hv')}${btn('tab', 'Buổi học', 'data-id="buoi"', tab === 'buoi')}${btn('board', '⭐ Chiếu bảng sao')}</div></section>`;
    if (tab === 'hv') x += shiftsHtml(); // tab Buổi học đã có dãy ngày, không lặp danh sách ca
    if (tab === 'hv' && !isFixed(cur)) x += isMkClass(cur) ? mkHtml() : lmsSection(cur);
    if (tab === 'hv' && isFixed(cur)) x += fixedHtml();
    else if (tab === 'hv') {
      if (!isMkClass(cur) || cur.students.length) x += `<section>${cur.students.map((s, i) => `<div class="bar"><span>${i + 1}.</span><input data-s="${h(s.id)}" placeholder="Tên học viên" value="${h(s.name)}"><span>⭐ ${total(s.id)}</span>${btn('delSt', '✕', `data-id="${h(s.id)}"`)}</div>`).join('')}${isMkClass(cur) ? '' : btn('addSt', '+ Thêm học viên')}</section>`;
      if (!isMkClass(cur)) x += mkHtml();
    } else {
      const days = daysOf(cur);
      if (!days.includes(date)) date = [...days].sort((a, b) => Math.abs(new Date(a) - new Date(today())) - Math.abs(new Date(b) - new Date(today())))[0];
      const s = session(date) || { stars: {} };
      x += `<section><div class="bar">${days.map(d => btn('day', d.split('-').reverse().join('/'), `data-id="${d}" title="${h(typesOf(cur.code, d))}" style="border-bottom:4px solid ${list_(typesOf(cur.code, d))[0] ? colorOf(list_(typesOf(cur.code, d))[0]) : 'transparent'}"`, d === date)).join('')}</div></section>`;
      x += lmsSection(cur, date);
      x += studentsOf(cur, date).map(v => `<section><div class="bar"><b style="margin-right:auto">${h(v.name || 'Chưa đặt tên')}</b>${btn('minus', '−', `data-id="${h(v.id)}"`)}<span>⭐ ${s.stars[v.id] || 0}</span>${btn('plus', '+', `data-id="${h(v.id)}"`)}</div></section>`).join('') || '<section>Chưa có học viên.</section>';
    }
  }
  if (cur) x += `<div class="bar" style="justify-content:flex-end;margin-top:24px">${btn('delClass', 'Xoá lớp')}</div>`;
  const at = document.activeElement, typing = at && box.contains(at) && 'find' in at.dataset ? at.value : null;
  box.innerHTML = `<div class="lp">${x}</main></div>`;
  box.querySelector('.sh-row.on')?.scrollIntoView({ block: 'nearest' });
  if (typing !== null) {
    const input = box.querySelector('[data-find]');
    input.focus();
    input.value = typing;
    filter(input.closest('.cb'), typing);
  }
  title();
  syncUrl();
}
function syncUrl() {
  if (!cur || !chosen || want || wantId) return; // chưa tìm thấy lớp trên URL thì giữ nguyên, chờ dữ liệu về
  const q = new URLSearchParams(cur.code ? { code: cur.code } : { id: cur.id });
  if (tab !== 'hv') q.set('tab', tab);
  try { history.replaceState(history.state, '', 'lop.html?' + q); } catch {}
}

// Bảng sao: màn hình chiếu cho học viên. Chỉ có tên và sao, cộng trừ ngay tại đây.
// Thẻ giữ nguyên thứ tự để không nhảy chỗ khi bấm và không xếp bạn ít sao xuống cuối
function hide() {
  if (!board) return;
  board.remove(); board = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
function paintBoard() {
  const kids = studentsOf(cur), top = [...new Set(kids.map(v => total(v.id)).filter(n => n > 0))].sort((a, b) => b - a);
  const today_ = (session(date) || { stars: {} }).stars;
  const cols = Math.max(1, Math.ceil(Math.sqrt(kids.length * 1.4)));
  board.querySelector('.grid').style.cssText = `--cols:${cols};--rows:${Math.ceil(kids.length / cols) || 1}`;
  board.querySelector('.grid').innerHTML = kids.map((v, i) => {
    const n = total(v.id), add = today_[v.id] || 0;
    return `<div class="st-card"><b>${['🥇 ', '🥈 ', '🥉 '][top.indexOf(n)] || ''}${h(v.name || 'HV ' + (i + 1))}</b><strong>⭐ ${n}</strong><em>${add ? (add > 0 ? '+' : '') + add + ' buổi này' : '&nbsp;'}</em>
      <div><button type="button" data-star="-1" data-id="${h(v.id)}" aria-label="Bớt sao">−</button><button type="button" data-star="1" data-id="${h(v.id)}" aria-label="Thêm sao">+ ⭐</button></div></div>`;
  }).join('') || '<p>Chưa có học viên. Thêm ở tab “Học viên”.</p>';
}
function showBoard() {
  hide();
  const days = daysOf(cur), far = d => Math.abs(new Date(d) - new Date(today()));
  if (!days.includes(date)) date = [...days].sort((a, b) => far(a) - far(b))[0];
  board = document.createElement('div');
  board.className = 'lp-board';
  board.innerHTML = `<header><b>${h(cur.code || 'Lớp')}</b><span>Buổi ${date.split('-').reverse().join('/')}</span><button type="button" class="btn sm" data-close>Đóng</button></header><div class="grid"></div>`;
  board.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) { hide(); draw(); return; }
    const b = e.target.closest('[data-star]');
    if (!b) return;
    const id = b.dataset.id, step = Number(b.dataset.star);
    if (total(id) + step < 0) return;
    const s = sessionFor(date);
    s.stars[id] = (s.stars[id] || 0) + step;
    save(cur);
    paintBoard();
  });
  document.body.appendChild(board);
  paintBoard();
  board.requestFullscreen?.().catch(() => {});
}

function onClick(e) {
  const b = e.target.closest('[data-lp]');
  if (!b) return;
  const a = b.dataset.lp, id = b.dataset.id;
  chosen = true;
  if (a === 'noflt') { Object.assign(lf, { month: '', bu: '' }); kind = ''; return refilter(); }
  if (a === 'new') { want = wantId = kind = ''; Object.assign(lf, { month: '', bu: '' }); }
  if (a === 'retry') { error = ''; load(); }
  else if (a === 'new') { cur = { id: uid(), code: '', course: '', bu: '', schedule: '', students: [], sessions: [] }; list.push(cur); tab = 'hv'; save(cur); }
  else if (a === 'tab') tab = id;
  else if (a === 'copy') {
    navigator.clipboard.writeText(cur.code).then(() => setState('Đã chép mã'), () => setState('Không chép được, hãy bôi đen mã'));
    return;
  }
  else if (a === 'addCo' || a === 'delCo') {
    const r = waiting.get(b.dataset.row) || findRow(b.dataset.row);
    if (r) a === 'addCo' ? addCo(r) : delCo(r, Number(b.dataset.i));
  }
  else if (a === 'chk' || a === 'edit') {
    commitShifts();
    const r = findRow(b.dataset.row);
    if (!r) return;
    focusId = r.id;
    if (a === 'edit') return openForm(r.id);
    setChecked([r.id], !r.check);
  }
  else if (a === 'addShift') {
    const last = fixedShifts(cur).filter(r => !r.cancel).sort((a, b) => gap(a) - gap(b))[0];
    return openForm(null, { classCode: cur.code, date: today(), ...(last && { type: last.type, bu: last.bu }) });
  }
  else if (a === 'copyId') {
    const v = b.parentElement.querySelector('input').value.trim();
    if (!v) return toast('Chưa có ID');
    navigator.clipboard.writeText(v).then(() => toast('Đã chép ID'), () => toast('Không chép được, hãy bôi đen ID'));
    return;
  }
  else if (a === 'choose') { cur = list.find(c => c.id === id) || cur; date = want = wantId = ''; document.activeElement?.blur(); }
  else if (a === 'day') date = id;
  else if (a === 'board') return showBoard();
  else if (a === 'addSt') { cur.students.push({ id: uid(), name: '' }); save(cur); }
  else if (a === 'delSt') {
    const s = cur.students.find(v => v.id === id);
    if (!confirm('Xoá học viên ' + (s.name || '') + '?')) return;
    cur.students = cur.students.filter(v => v !== s); save(cur);
  } else if (a === 'plus' || a === 'minus') {
    const step = a === 'plus' ? 1 : -1;
    if (total(id) + step < 0) return;
    const s = sessionFor(date);
    s.stars[id] = (s.stars[id] || 0) + step; save(cur);
  } else if (a === 'delClass') {
    if (!confirm('Xoá lớp ' + (cur.code || '') + ' cùng toàn bộ học viên và sao?')) return;
    const old = cur;
    dirty.delete(old);
    chain = chain.then(() => Api.classDelete(old.id))
      .then(() => { gone.add(norm(old.code)); list = list.filter(c => c !== old); cur = null; draw(); })
      .catch(err => setState('Xoá lỗi: ' + err.message));
    return;
  }
  draw();
}
function onInput(e) {
  const d = e.target.dataset;
  if ('find' in d) { const cb = e.target.closest('.cb'); openList(cb, true); filter(cb, e.target.value); return; }
  chosen = true;
  if (d.co) return onCo(e);
  if (d.lk) return onLms(e);
  if (d.flt) { lf[d.flt] = e.target.value; return refilter(); }
  if ('kind' in d) {
    kind = e.target.value; date = want = wantId = '';
    const has = c => typesOf(c.code).split(', ').includes(kind);
    if (kind && !(cur && has(cur))) cur = mine().find(has) || cur;
    draw(); return;
  }
  if (!cur) return;
  if (d.f) cur[d.f] = e.target.value;
  else if (d.s) cur.students.find(v => v.id === d.s).name = e.target.value;
  else return;
  if (d.f === 'code') { title(); syncUrl(); }
  save(cur);
}

return {
  // Ca được tạo lớp tự động thì trả về mã lớp ('' nếu chưa có), loại khác trả về null
  codeOf: r => (isClass(r) ? codeOf(r) : null),
  // Tổng quan và Lịch bấm vào ca thì mở lớp của ca đó
  focus(r) {
    want = norm(codeOf(r)); wantId = kind = ''; tab = 'hv'; focusId = r.id; chosen = false;
    Object.assign(lf, { month: '', bu: '' });
  },
  hide,
  // Màu loại ca đổi ra sắc độ để Tổng quan, Lịch dùng chung bảng màu với trang Lớp
  hueOf(t) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(colorOf(t).slice(i, i + 2), 16)), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    if (d < 60) return null; // xám (loại chưa đặt màu): để app.js tự chọn
    const x = max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return Math.round(x * 60) % 360;
  },
  render(v) {
    if (box !== v) { box = v; }
    // app.js dùng chung #view cho mọi thẻ nên chỉ xử lý sự kiện của phần tử nằm trong .lp
    if (!v.dataset.lpBound) {
      v.dataset.lpBound = '1';
      v.addEventListener('click', e => { if (e.target.closest('.lp')) onClick(e); });
      v.addEventListener('input', e => { if (e.target.closest('.lp')) onInput(e); });
      v.addEventListener('focusin', e => { if (e.target.closest('.lp')) onFocus(e); });
      v.addEventListener('focusout', e => { if (e.target.closest('.lp')) onBlur(e); });
      v.addEventListener('keydown', e => { if (e.target.closest('.lp')) onKey(e); });
      // Bấm vào danh sách không làm ô nhập mất con trỏ
      v.addEventListener('mousedown', e => { if (e.target.closest('.lp .cb .dd')) e.preventDefault(); });
    }
    draw();
    if (!list && !loading && !error) load();
  }
};
})();