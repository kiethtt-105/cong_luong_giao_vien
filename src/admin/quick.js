/* Trang quản trị: Chức năng nhanh (tách khỏi Cài đặt) */
(function () {
  function sync(s, txt) { $('sync').dataset.s = s; $('syncTxt').textContent = txt; }
  function ask(o) {
    return new Promise(resolve => {
      const d = $('askDlg'), inp = $('askIn');
      let done = false;
      const finish = v => { if (done) return; done = true; if (d.open) d.close(); resolve(v); };
      $('askT').textContent = o.title || 'Xác nhận';
      $('askM').textContent = o.msg || '';
      $('askM').style.whiteSpace = 'pre-line';
      const hasIn = 'input' in o;
      $('askInW').hidden = !hasIn;
      $('askInL').textContent = o.label || '';
      inp.value = hasIn ? String(o.input) : '';
      inp.readOnly = !!o.readonly;
      inp.type = o.password ? 'password' : 'text';
      inp.autocomplete = o.password ? 'current-password' : 'off';
      const ok = $('askOk');
      ok.textContent = o.ok || 'Đồng ý';
      ok.classList.toggle('danger', !!o.danger);
      ok.classList.toggle('primary', !o.danger);
      $('askNo').hidden = !!o.single;
      $('askNo').onclick = () => finish(null);
      ok.onclick = () => {
        const v = hasIn ? inp.value : true;
        if (o.copy && navigator.clipboard) navigator.clipboard.writeText(o.copyText != null ? o.copyText : inp.value).then(() => toast('Đã sao chép'), () => {});
        finish(v);
      };
      d.onclose = () => finish(null);
      d.showModal();
      if (hasIn) { inp.focus(); inp.select(); }
    });
  }

  async function api(action, body) {
    sync('busy', 'Đang xử lý');
    try {
      const r = await fetch('/api/admin', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({}, body, { action }))
      });
      const j = await r.json().catch(() => null);
      if (r.status === 401) { location.replace('/login.html?r=expired'); throw new Error('Phiên đã hết hạn'); }
      if (!j || !j.ok) throw new Error(r.status === 403 ? 'Tài khoản này chưa được cấp quyền admin' : (j && j.error) || 'Lỗi không xác định');
      sync('ok', 'Đã đồng bộ');
      return j.data;
    } catch (e) { sync('err', 'Lỗi'); throw e; }
  }
  const run = async fn => { try { await fn(); } catch (e) { toast('Lỗi: ' + e.message); } };
  // Buộc trang giáo viên trên cùng trình duyệt tải lại ngay
  const freshApp = () => { try { Object.keys(localStorage).filter(k => k.startsWith('gv_pulled:')).forEach(k => localStorage.removeItem(k)); } catch {} };

  async function quickLinks() {
    const box = $('qlBox');
    const inp = (k, label, v) => '<label class="f"><span>' + label + '</span><input data-q="' + k + '" value="' + esc(v) + '"' + (k === 'icon' ? ' readonly aria-label="Chọn emoji"' : '') + ' /></label>';
    const row = r => '<div class="ql-row" data-id="' + esc(r.id || '') + '">' + inp('icon', 'Emoji', r.icon || '') + inp('label', 'Tên nút', r.label || '') + inp('url', 'Đường dẫn', r.url || '') + inp('sort', 'Thứ tự', r.sort == null ? 0 : r.sort)
      + '<label class="switch"><input type="checkbox" data-q="active"' + (r.active !== false ? ' checked' : '') + ' /><i></i><span>Hiện</span></label>'
      + '<button type="button" class="btn sm primary" data-ql="save">' + (r.id ? 'Lưu' : 'Thêm') + '</button>'
      + (r.id ? '<button type="button" class="btn sm danger" data-ql="del">Xóa</button>' : '') + '</div>';
    try {
      const d = await api('dbRows', { table: 'quick_links', size: 100, order: 'sort', dir: 'asc' });
      box.innerHTML = d.rows.map(row).join('') + '<h4 class="db-grp">Thêm liên kết mới</h4>' + row({});
    } catch (e) { box.innerHTML = '<p class="hint">Không tải được: ' + esc(e.message) + '</p>'; return; }
    box.onclick = e => {
      const b = e.target.closest('[data-ql]'); if (!b) return;
      const el = b.closest('.ql-row'), id = el.dataset.id;
      run(async () => {
        if (b.dataset.ql === 'del') {
          if (!await ask({ title: 'Xóa liên kết', msg: 'Xóa "' + el.querySelector('[data-q="label"]').value + '"?', ok: 'Xóa', danger: true })) return;
          await api('dbDelete', { table: 'quick_links', keys: [{ id: Number(id) }] });
          el.remove(); freshApp(); return toast('Đã xóa');
        }
        const v = {};
        el.querySelectorAll('[data-q]').forEach(i => { v[i.dataset.q] = i.type === 'checkbox' ? i.checked : i.value.trim(); });
        v.sort = v.sort || '0';
        if (!v.label) return toast('Hãy nhập tên nút');
        if (!/^https?:\/\//i.test(v.url)) return toast('Đường dẫn phải bắt đầu bằng http:// hoặc https://');
        b.disabled = true;
        try {
          await api('dbSave', Object.assign({ table: 'quick_links', values: v }, id ? { key: { id: Number(id) } } : {}));
          freshApp();
          if (!id) { await quickLinks(); return toast('Đã thêm'); }
          toast('Đã lưu');
        } finally { b.disabled = false; }
      });
    };
    box.onchange = e => {
      const t = e.target, el = t.closest('.ql-row');
      if (t.dataset.q !== 'active' || !el.dataset.id) return;
      run(async () => {
        try { await api('dbSave', { table: 'quick_links', key: { id: Number(el.dataset.id) }, values: { active: t.checked } }); }
        catch (err) { t.checked = !t.checked; throw err; }
        freshApp();
        toast(t.checked ? 'Đã bật' : 'Đã tắt');
      });
    };
  }

  // ---- Bảng chọn emoji ----
  let target = null;
  const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
  const recent = () => { try { return JSON.parse(lsGet('gv_emo_recent') || '[]'); } catch { return []; } };
  const cell = ([e, n]) => '<button type="button" data-emo="' + e + '" title="' + esc(n) + '" aria-label="' + esc(n) + '">' + e + '</button>';
  function drawEmo() {
    const q = fold($('emoQ').value.trim()), all = EMOJI_GROUPS.flatMap(g => g[1]);
    const used = recent().map(e => all.find(x => x[0] === e)).filter(Boolean);
    const groups = (!q && used.length ? [['Vừa dùng', used]] : []).concat(EMOJI_GROUPS)
      .map(([g, l]) => [g, l.filter(x => !q || fold(x[1] + ' ' + g).includes(q) || x[0] === q)]).filter(g => g[1].length);
    $('emoList').innerHTML = groups.map(([g, l]) => '<h4>' + g + '</h4><div class="emo-grid">' + l.map(cell).join('') + '</div>').join('')
      || '<p class="hint">Không có emoji nào khớp. Thử từ khác như “lịch” hoặc “tiền”.</p>';
  }
  function openEmo(inp) { target = inp; $('emoQ').value = ''; drawEmo(); $('emoDlg').showModal(); }
  function setEmo(v) {
    if (target) target.value = v;
    if (v) lsSet('gv_emo_recent', JSON.stringify([v].concat(recent().filter(x => x !== v)).slice(0, 16)));
    $('emoDlg').close();
  }
  $('qlBox').addEventListener('click', e => { if (e.target.dataset.q === 'icon') openEmo(e.target); });
  $('qlBox').addEventListener('keydown', e => { if (e.target.dataset.q === 'icon' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openEmo(e.target); } });
  $('emoQ').oninput = drawEmo;
  $('emoList').onclick = e => { const b = e.target.closest('[data-emo]'); if (b) setEmo(b.dataset.emo); };
  $('emoNone').onclick = () => setEmo('');
  $('emoX').onclick = () => $('emoDlg').close();

  // ---- Điều hướng và phím tắt (giống trang quản trị) ----
  const ADM_KEYS = { '1': 'home', '2': 'users', '3': 'log', '4': 'db', '5': 'catalog', '6': 'settings', '7': 'quick' };
  const go = t => { if (t !== 'quick') location.href = '/admin/#' + t; };
  $('tabbar').onclick = e => { const b = e.target.closest('[data-t]'); if (b) go(b.dataset.t); };
  $('goApp').onclick = () => { location.href = '/index.html'; };
  Object.entries(ADM_KEYS).forEach(([k, t]) => { const b = document.querySelector('#tabbar [data-t="' + t + '"]'); if (b) b.title = b.textContent.trim() + ' (' + k + ')'; });
  $('goApp').title = 'Về ứng dụng (A)';
  const reload = () => run(quickLinks);
  $('sync').title = 'Tải lại từ máy chủ (R)';
  $('sync').style.cursor = 'pointer';
  $('sync').onclick = reload;
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (document.querySelector('dialog[open]')) return;
    const k = normKey(e);
    if (ADM_KEYS[k]) { e.preventDefault(); go(ADM_KEYS[k]); }
    else if (k === 'R') { e.preventDefault(); reload(); }
    else if (k === 'A') { e.preventDefault(); location.href = '/index.html'; }
  });
  document.querySelectorAll('[data-ic]').forEach(el => { el.innerHTML = ico(el.dataset.ic); });
  reload();
})();
