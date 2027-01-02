// Thẻ OH: danh sách học viên nằm ngay trong ca trực (rows[].checkouts), sửa ở đây là sửa luôn ca đó.
// FIXED (trực cố định) và TRIAL (trải nghiệm): checkout / CRM / TPS. MAKEUP: nhập tay tên, lớp, buổi bù và điểm danh.
const OH = (() => {
const ST_NAME = { WAITING: 'Chờ', PASSED: 'Passed', FAIL: 'Fail', CANCELED: 'Hủy' };
const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const style = document.createElement('style');
style.textContent = `
.oh .hv{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:14px;margin-bottom:10px}
.oh .hv-h{display:flex;gap:10px;align-items:center;margin-bottom:10px}
.oh .hv-n{flex:none;width:32px;height:32px;display:grid;place-items:center;border-radius:50%;background:var(--tint);color:var(--pri);font-weight:800}
.oh .hv-h input{flex:1;min-width:0;font-weight:700;font-size:calc(16px*var(--fs,1))}
.oh .del{flex:none;width:38px;height:38px;border-radius:10px;color:var(--mut);font-size:16px}
.oh .del:hover{background:var(--bad-bg);color:var(--bad)}
.oh .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:10px}
.oh .lnk{display:flex;gap:8px}
.oh .lnk input{flex:1;min-width:0}
.oh .status{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px}
.oh .status button{min-height:40px;border:1px solid var(--line);border-radius:11px;font-weight:700;color:var(--mut)}
.oh .status button.on{border-color:transparent;background:var(--seg);color:var(--ink)}
.oh .status button.on[data-v=PASSED]{background:var(--ok);color:#fff}
.oh .status button.on[data-v=FAIL]{background:var(--bad);color:#fff}
.oh .status button.on[data-v=WAITING]{background:var(--warn-bg);color:var(--warn)}
.oh .ticks{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.oh .tick{display:flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid var(--line);border-radius:11px;font-weight:700;cursor:pointer}
.oh input[type=checkbox]{width:20px;height:20px;min-height:0;flex:none;margin:0;padding:0;box-shadow:none;accent-color:var(--ok)}
.oh details{margin-top:10px}
.oh summary{cursor:pointer;color:var(--mut);font-size:calc(13px*var(--fs,1));font-weight:600;padding:4px 0}
.oh details>div{display:grid;gap:10px;margin-top:8px}
.oh .mk{display:grid;grid-template-columns:52px minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) 38px;gap:8px;align-items:center;background:var(--card);border:2px solid var(--line);border-radius:16px;padding:10px;margin-bottom:8px}
.oh .mk.here{border-color:var(--ok);background:var(--ok-bg)}
.oh .mk .att{display:grid;place-items:center;height:44px;cursor:pointer}
.oh .mk .att input{width:30px;height:30px}
.oh .mk-th{display:grid;grid-template-columns:52px minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) 38px;gap:8px;padding:0 12px 6px;font-size:12.5px;font-weight:700;color:var(--mut)}
@media(max-width:620px){.oh .mk-th{display:none}.oh .mk{grid-template-columns:48px minmax(0,1fr) minmax(0,1fr) 36px}.oh .mk .name{grid-column:2/4}.oh .mk .att{grid-row:1/3;height:100%}.oh .mk .cls{grid-column:2}.oh .mk .les{grid-column:3}.oh .mk .del{grid-column:4;grid-row:1}}`;
document.head.appendChild(style);

let box = null, curId = '', kind = 'ALL', query = '', timer = 0, poll = 0, picking = false;
const pending = new Map(), waiting = new Set(), opened = new Set();
const params = new URLSearchParams(location.search);
curId = params.get('id') || '';

const typeOf = r => String(r.type).trim().toUpperCase();
const isOh = r => isTrial(r.type) || typeOf(r) === 'MAKEUP';
// Bản đang hiển thị = ca trong sổ + phần vừa gõ chưa kịp gửi
const view = r => (pending.has(r.id) ? { ...r, ...pending.get(r.id) } : r);
const blank = () => ({ ...coBlank(), title: '', createdAt: '', crm: '', tps: '', present: false });
const people = r => Array.from({ length: Number(r.students) || 0 }, (_, i) => ({ ...blank(), ...((r.checkouts || [])[i] || {}) }));
const dm = d => d.slice(8, 10) + '/' + d.slice(5, 7);
const wd = d => WD[new Date(d + 'T00:00').getDay()];
const timeOf = r => [r.start, r.end].filter(Boolean).join('–');

function list() {
  return rows.filter(isOh).map(view).filter(r => kind === 'ALL' || typeOf(r) === kind)
    .sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')));
}
// Hôm nay, rồi sắp tới (gần trước), rồi đã qua (mới trước)
function sideItems(all) {
  const t = today();
  const ordered = [...all.filter(r => r.date === t), ...all.filter(r => r.date > t), ...all.filter(r => r.date < t).reverse()];
  return ordered.map(r => {
    const mk = typeOf(r) === 'MAKEUP', yr = r.date.slice(0, 4) === t.slice(0, 4) ? '' : '/' + r.date.slice(2, 4);
    return { attrs: `data-ohb="choose" data-v="${esc(r.id)}"`, title: `${wd(r.date)} ${dm(r.date)}${yr} · ${r.start || ''}`, sub: [roleOf(r), r.bu, r.classCode].filter(Boolean).join(' · '),
      tag: r.cancel ? 'Cancel' : (Number(r.students) || 0) + ' HV', color: mk ? 'var(--warn)' : 'var(--info)', group: r.date === t ? 'Hôm nay' : r.date > t ? 'Sắp tới' : 'Đã qua',
      q: [dm(r.date), fmtFull(r.date), r.bu, r.classCode, roleOf(r), ...(r.cancel ? [] : people(r).map(v => [v.candidate, v.course, v.stuClass].join(' ')))].join(' '), on: r.id === curId };
  });
}
function nearest(all) {
  const now = Date.now(), at = (r, t) => new Date(r.date + 'T' + (t || '00:00')).getTime();
  const gap = r => Math.max(at(r, r.start) - now, now - at(r, r.end || r.start), 0) + (r.cancel ? 1e12 : 0);
  return all.reduce((best, r) => (!best || gap(r) < gap(best) ? r : best), null);
}

function watch() {
  clearInterval(poll);
  poll = setInterval(() => {
    let problem = '';
    waiting.forEach(id => {
      if (rej[id]) problem = 'Lưu lỗi: ' + rej[id];
      else if (conf.has(id)) problem = 'Ca này bị sửa ở nơi khác, hãy chọn bản giữ';
      else if (!qIds.has(id)) waiting.delete(id);
    });
    if (problem) { waiting.clear(); clearInterval(poll); Stage.fail(problem); return; }
    if (!waiting.size) { clearInterval(poll); if (!pending.size) Stage.saved(); return; }
    if (!navigator.onLine) Stage.fail('Mất mạng · đã giữ trên máy, sẽ tự gửi', () => flush());
    else if (!flushing && flushFails) Stage.fail('Chưa gửi được · bấm để thử lại', () => flush());
    else Stage.busy();
  }, 300);
}
function commit() {
  clearTimeout(timer);
  [...pending].forEach(([id, patch]) => {
    pending.delete(id);
    const old = findRow(id);
    if (!old) return;
    const next = { ...old, ...patch };
    next.pct = pctOf(next);
    next.salary = salaryFor(next, old);
    waiting.add(id);
    commitRows([next]);
  });
  if (waiting.size) watch();
}
addEventListener('pagehide', commit);
document.addEventListener('visibilitychange', () => { if (document.hidden) commit(); });

// Sửa danh sách học viên của ca đang mở, rồi tự lưu sau khi ngừng gõ
function change(fn, delay = 700) {
  const row = findRow(curId);
  if (!row) return;
  const r = view(row), all = people(r);
  fn(all);
  pending.set(curId, { checkouts: all, students: all.length });
  Stage.busy();
  clearTimeout(timer);
  timer = setTimeout(commit, delay);
}

const fld = (label, i, k, value, extra = '') => `<label class="f"><span>${label}</span><input type="text" data-oh="${k}" data-i="${i}" value="${esc(value || '')}" autocomplete="off" ${extra}></label>`;
function fixedCard(v, i) {
  const id = coId(v.link), key = curId + ':' + i;
  return `<div class="hv"><div class="hv-h"><span class="hv-n">${i + 1}</span><input type="text" data-oh="candidate" data-i="${i}" value="${esc(v.candidate)}" placeholder="Tên học viên" aria-label="Tên học viên ${i + 1}" autocomplete="off" maxlength="100"><button type="button" class="del" data-ohb="del" data-i="${i}" data-hide-show aria-label="Xoá học viên ${i + 1}">✕</button></div>
    <div class="status" role="group" aria-label="Kết quả">${CO_ST.map(s => `<button type="button" data-ohb="status" data-i="${i}" data-v="${s}" class="${v.status === s ? 'on' : ''}" aria-pressed="${v.status === s}">${ST_NAME[s] || s}</button>`).join('')}</div>
    <div class="grid2">${fld('Khóa (course)', i, 'course', v.course, 'placeholder="ROB4B" maxlength="60"')}
      <label class="f"><span>ID checkout</span><div class="lnk"><input type="text" data-oh="link" data-i="${i}" value="${esc(id)}" autocomplete="off"><a class="btn" data-open="${i}" target="_blank" rel="noopener"${id ? ` href="${esc(coUrl(id))}"` : ' hidden'}>Mở ↗</a></div></label></div>
    <div class="ticks"><label class="tick"><input type="checkbox" data-oh="lms" data-i="${i}"${v.lms ? ' checked' : ''}>LMS</label><label class="tick"><input type="checkbox" data-oh="done" data-i="${i}"${v.done ? ' checked' : ''}>Done</label></div>
    <details data-hide-show data-key="${esc(key)}"${opened.has(key) ? ' open' : ''}><summary>Tư vấn &amp; ghi chú${v.consultant || v.note ? ' •' : ''}</summary><div>${fld('Tư vấn (sale)', i, 'consultant', v.consultant, 'maxlength="100"')}<label class="f"><span>Ghi chú học viên</span><textarea rows="2" data-oh="note" data-i="${i}" maxlength="1000">${esc(v.note)}</textarea></label></div></details></div>`;
}
function makeupRow(v, i) {
  const inp = (cls, k, ph, max) => `<input type="text" class="${cls}" data-oh="${k}" data-i="${i}" value="${esc(v[k] || '')}" placeholder="${ph}" aria-label="${ph} ${i + 1}" maxlength="${max}" autocomplete="off">`;
  return `<div class="mk${v.present ? ' here' : ''}"><label class="att" title="Có mặt"><input type="checkbox" data-oh="present" data-i="${i}" aria-label="Điểm danh học viên ${i + 1}"${v.present ? ' checked' : ''}></label>
    ${inp('name', 'candidate', 'Tên học viên', 100)}${inp('cls', 'stuClass', 'Lớp', 40)}${inp('les', 'lesson', 'Buổi bù', 60)}<button type="button" class="del" data-ohb="del" data-i="${i}" data-hide-show aria-label="Xoá học viên ${i + 1}">✕</button></div>`;
}
const tally = (r, all) => (typeOf(r) === 'MAKEUP'
  ? [all.filter(v => v.present).length + '/' + all.length, 'có mặt']
  : [all.filter(v => v.status === 'PASSED').length + '/' + all.length, 'passed']);

function draw() {
  if (!box || !box.isConnected) return;
  const all = list();
  let cur = all.find(r => r.id === curId);
  if (!cur) { cur = nearest(all); curId = cur ? cur.id : ''; }
  const top = `<div class="seg2">${[['ALL', 'Tất cả'], ...trialTypes().map(t => [t, roleOf({ type: t })]), ['MAKEUP', 'Makeup']].map(([k, n]) => `<button type="button" data-ohb="kind" data-v="${k}" class="${kind === k ? 'on' : ''}">${n}</button>`).join('')}</div>`;
  const side = Stage.side({ top, items: sideItems(all), query, placeholder: 'Tìm học viên, lớp, ngày…' });
  let x = '';
  if (!cur) {
    x += `<div class="box empty">${booting && !rows.length ? 'Đang tải…' : 'Chưa có ca OH nào.<br><button type="button" class="btn primary" data-ohb="new">+ Thêm ca</button>'}</div>`;
  } else {
    const at = all.indexOf(cur), mk = typeOf(cur) === 'MAKEUP', hv = cur.cancel ? [] : people(cur), [num, lb] = tally(cur, hv), url = safeUrl(cur.link);
    x += `<div class="row" data-hide-show><button type="button" class="btn sm swap" data-ohb="pick">☰ Đổi ca (${all.length})</button></div>
    <div class="box head" style="--c:var(${mk ? '--warn' : '--info'})"><div><h2>OH ${esc(roleOf(cur))} · ${wd(cur.date)} ${dm(cur.date)}</h2><p>${esc([timeOf(cur), cur.bu, cur.classCode].filter(Boolean).join(' · '))}</p></div>
      ${cur.cancel ? '' : `<div class="big"><b data-tally>${num}</b><span>${lb}</span></div>`}</div>
    <div class="row"><button type="button" class="btn sm" data-ohb="show">${Stage.on() ? 'Thoát chiếu' : '🖥 Chiếu cho học viên'}</button>${url ? `<a class="btn sm" href="${esc(url)}" target="_blank" rel="noopener">Mở LMS ↗</a>` : ''}<button type="button" class="btn sm end" data-ohb="edit" data-hide-show>Sửa ca</button></div>`;
    if (cur.cancel) x += '<div class="box empty">Ca này đã Cancel nên không có học viên.</div>';
    else {
      if (mk && hv.length) x += '<div class="mk-th"><span>Có mặt</span><span>Tên học viên</span><span>Lớp</span><span>Buổi bù</span><span></span></div>';
      x += hv.length ? hv.map(mk ? makeupRow : fixedCard).join('') : '<div class="box empty">Ca này chưa có học viên.</div>';
      x += `<button type="button" class="btn add" data-ohb="add">+ Thêm học viên</button>`;
    }
  }
  Stage.paintInto(box, `<div class="st oh"><div class="split${picking || !cur ? ' picking' : ''}">${side}<div class="main">${x}</div></div></div>`, query);
  if (curId) { try { history.replaceState(history.state, '', 'oh.html?id=' + encodeURIComponent(curId)); } catch {} }
}

async function onClick(e) {
  const b = e.target.closest('[data-ohb]');
  if (!b) return;
  const a = b.dataset.ohb, v = b.dataset.v, i = Number(b.dataset.i);
  if (a === 'kind') { commit(); kind = v; curId = ''; }
  else if (a === 'choose') { commit(); curId = v; picking = false; window.scrollTo(0, 0); }
  else if (a === 'pick') picking = true;
  else if (a === 'show') Stage.toggle();
  else if (a === 'new') return openForm();
  else if (a === 'edit') { commit(); return openForm(curId); }
  else if (a === 'status') change(all => { all[i].status = v; });
  else if (a === 'add') {
    const r = view(findRow(curId));
    if ((Number(r.students) || 0) >= MAX_STUDENTS) return toast('Tối đa ' + MAX_STUDENTS + ' học viên');
    change(all => all.push(blank()));
    draw();
    e.stopPropagation();
    [...box.querySelectorAll('[data-oh="candidate"]')].pop()?.focus();
    return;
  } else if (a === 'del') {
    const id = curId, p = people(view(findRow(id)))[i];
    if ((coFilled(p) || p.present) && !(await showConfirm('Xoá ' + (p.candidate || 'học viên ' + (i + 1)) + ' khỏi ca này?', 'Xoá học viên', 'Xoá'))) return;
    curId = id;
    opened.clear();
    change(all => all.splice(i, 1));
  }
  draw();
}

function onInput(e) {
  const t = e.target, k = t.dataset.oh;
  if ('find' in t.dataset) { query = t.value; Stage.filter(box, query); return; }
  if (!k) return;
  const i = Number(t.dataset.i);
  if (k === 'done' && t.checked && !people(view(findRow(curId)))[i].link) {
    t.checked = false;
    return toast('Nhập ID checkout trước khi đánh Done', { kind: 'err' });
  }
  change(all => {
    const p = all[i];
    if (k === 'link') {
      const link = coUrl(coId(t.value));
      if (!p.tps || p.tps === p.link) p.tps = link;
      p.link = link;
      if (!link) p.done = false;
      const a = box.querySelector(`[data-open="${i}"]`);
      a.hidden = !link;
      if (link) a.href = link;
    } else if (t.type === 'checkbox') {
      p[k] = t.checked;
      if (k === 'done' && t.checked) p.lms = false;
      if (k === 'lms' && t.checked) p.done = false;
    } else p[k] = t.value;
  });
  if (t.type === 'checkbox') draw();
}

return {
  focus(r) { curId = r.id; kind = 'ALL'; query = ''; picking = false; },
  render(v) {
    box = v;
    if (!v.dataset.ohBound) {
      v.dataset.ohBound = '1';
      v.addEventListener('click', e => { if (e.target.closest('.oh')) onClick(e); });
      v.addEventListener('input', e => { if (e.target.closest('.oh')) onInput(e); });
      v.addEventListener('toggle', e => { const k = e.target.dataset?.key; if (k) { if (e.target.open) opened.add(k); else opened.delete(k); } }, true);
    }
    draw();
  }
};
})();