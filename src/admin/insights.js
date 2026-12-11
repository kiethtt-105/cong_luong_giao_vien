function AdminInsights(A) {
  const { pane, api, run, ask, intro, short } = A;
  const VIEWS = [['now', 'Hiện trạng'], ['fb', 'Góp ý'], ['trend', 'Theo thời gian'], ['report', 'Báo cáo'], ['anom', 'Bất thường'], ['health', 'Sức khỏe'], ['backup', 'Sao lưu']];
  let fbNew = 0;
  let view = 'now', seq = 0;
  const today = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
  const back = n => addDays(today(), -n);
  const P = {
    trend: { from: back(29), to: today(), by: 'day' },
    report: { from: today().slice(0, 8) + '01', to: today() },
    anom: { from: back(29), to: today(), kind: '' }
  };
  const FQ = { status: '', kind: '', stars: '', q: '', page: 0 };
  let fbData = null;
  let rep = null, repTab = 'byUser', anom = null, file = null, plan = null;
  const nf = n => Number(n || 0).toLocaleString('vi-VN', { maximumFractionDigits: 1 });
  const chips = () => '<div class="hv" role="tablist">' + VIEWS.map(([k, l]) => '<button type="button" class="chip' + (view === k ? ' on' : '') + '" data-hv="' + k + '">' + l + (k === 'fb' && fbNew ? ' <em class="tag wn">' + (fbNew > 99 ? '99+' : fbNew) + '</em>' : '') + '</button>').join('') + '</div>';
  const splitPage = r => {
    const m = /^\[Màn hình: ([^\]\n]{1,120})\]\n?/.exec(r.content || '');
    return m ? { page: r.page || m[1], text: r.content.slice(m[0].length) } : { page: r.page || '', text: r.content || '' };
  };
  const alive = (n, v) => n === seq && A.tab() === 'home' && view === v;
  const shell = (title, desc, body, right) => { pane.innerHTML = chips() + intro(title, desc, right) + body; };
  const wait = '<p class="hint adm-load">Đang tải…</p>';
  const kpi = (ic, n, l, cls) => '<div class="kpi ' + (cls || '') + '"><span class="ki">' + ico(ic) + '</span><div><b>' + n + '</b><span>' + l + '</span></div></div>';

  const dateIn = (id, label, v) => '<label class="f"><span>' + label + '</span><input type="text" data-pk="date" id="' + id + '" value="' + v + '" /></label>';
  const rangeBar = (k, extra) => '<div class="rg">' + dateIn('rgFrom', 'Từ ngày', P[k].from) + dateIn('rgTo', 'Đến ngày', P[k].to) + (extra || '') +
    '<button type="button" class="btn primary" data-iv="apply">Xem</button></div>';
  const readRange = k => {
    const f = $('rgFrom').value, t = $('rgTo').value;
    if (!f || !t || f > t) { toast('Khoảng ngày không hợp lệ'); return false; }
    P[k].from = f; P[k].to = t;
    return true;
  };

  function csv(name, head, rows) {
    const c = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    download(name, '﻿' + [head, ...rows].map(r => r.map(c).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
  }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  const keyLabel = (k, by) => by === 'month' ? k.slice(5) + '/' + k.slice(0, 4) : (by === 'week' ? 'Tuần ' : '') + k.slice(8) + '/' + k.slice(5, 7);
  function chart(title, pts, field, by, fmt, total) {
    if (!pts || !pts.length) return '<section class="card"><div class="head"><h3>' + title + '</h3></div><p class="hint">Không có dữ liệu trong khoảng này.</p></section>';
    const max = Math.max(1, ...pts.map(p => p[field])), W = 1000, H = 150, step = W / pts.length, bw = Math.max(1, step * 0.7);
    const bars = pts.map((p, i) => {
      const h = p[field] ? Math.max(2, p[field] / max * (H - 4)) : 0, tip = '<title>' + keyLabel(p.key, by) + ': ' + fmt(p[field]) + '</title>';
      return '<g><rect class="b" x="' + (i * step + (step - bw) / 2).toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '"></rect><rect class="h" x="' + (i * step).toFixed(1) + '" y="0" width="' + step.toFixed(1) + '" height="' + H + '">' + tip + '</rect></g>';
    }).join('');
    return '<section class="card"><div class="head"><h3>' + title + '</h3><span class="rk">' + total + '</span></div>' +
      '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(title) + '">' + bars + '</svg>' +
      '<div class="chart-x"><span>' + keyLabel(pts[0].key, by) + '</span><span>Cao nhất ' + fmt(max === 1 && !pts.some(p => p[field]) ? 0 : max) + '</span><span>' + keyLabel(pts[pts.length - 1].key, by) + '</span></div></section>';
  }
  async function vTrend(n) {
    const bar = rangeBar('trend', '<label class="f"><span>Gộp theo</span><select id="rgBy">' + [['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng']].map(([k, l]) => '<option value="' + k + '"' + (P.trend.by === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>') +
      '<div class="adm-chips">' + [[7, '7 ngày'], [30, '30 ngày'], [90, '90 ngày'], [365, '12 tháng']].map(([d, l]) => '<button type="button" class="chip" data-iv="quick" data-d="' + d + '">' + l + '</button>').join('') + '</div>';
    const head = body => { shell('Theo thời gian', 'Diễn biến ca trực và lượt đăng nhập. Rê chuột lên cột để xem số liệu.', bar + body); Pk.init(pane); };
    head(wait);
    const r = await api('trend', P.trend);
    if (!alive(n, 'trend')) return;
    r.points = r.points || [];
    const sum = f => r.points.reduce((a, p) => a + p[f], 0), c = (t, f, fmt) => chart(t, r.points, f, r.by, fmt || nf, 'Tổng ' + (fmt || nf)(sum(f)));
    head('<div class="adm-grid">' + c('Số ca trực', 'shifts') + c('Tổng lương', 'salary', money) +
      chart('Giáo viên có ca', r.points, 'teachers', r.by, nf, 'theo từng cột') + c('Lượt đăng nhập', 'logins') + c('Đăng nhập sai', 'fails') + c('Tài khoản mới', 'signups') +
      '</div><p class="hint">Số lượt đăng nhập lấy từ nhật ký truy cập, chỉ giữ ' + r.logDays + ' ngày. Người còn phiên đăng nhập cũ không tạo lượt mới.</p>');
  }

  const REP = [['byUser', 'Theo giáo viên'], ['byBu', 'Theo cơ sở'], ['byType', 'Theo loại trực'], ['byMonth', 'Theo tháng']];
  const repHead = () => [REP.find(x => x[0] === repTab)[1].replace('Theo ', '').replace(/^./, c => c.toUpperCase()), ...(repTab === 'byUser' ? ['Họ tên'] : []), 'Số ca', 'Cancel', 'Đã check', 'Học viên', 'Giờ', 'Lương'];
  const repRow = x => [x.key, ...(repTab === 'byUser' ? [x.name] : []), x.shifts, x.cancel, x.checked, x.students, x.hours, x.salary];
  function repPaint() {
    const head = body => { shell('Báo cáo tổng hợp', 'Cộng dồn mọi ca chưa xóa của tất cả giáo viên trong khoảng ngày chọn.', rangeBar('report') + body, rep ? '<button type="button" class="btn" data-iv="repCsv">Xuất CSV</button>' : ''); Pk.init(pane); };
    if (!rep) return head(wait);
    const t = rep.total, first = repTab === 'byUser' ? 2 : 1;
    head('<div class="kpis">' + kpi('cal', nf(t.shifts), 'Ca trực') + kpi('me', nf(t.teachers), 'Giáo viên có ca', 'info') + kpi('check', nf(t.checked), 'Đã check', 'ok') +
      kpi('up', nf(t.hours), 'Giờ trực', 'info') + kpi('list', money(t.salary), 'Tổng lương') + kpi('alert', nf(t.cancel), 'Ca cancel', 'wn') + '</div>' +
      '<div class="adm-chips">' + REP.map(([k, l]) => '<button type="button" class="chip' + (repTab === k ? ' on' : '') + '" data-iv="repTab" data-k="' + k + '">' + l + '</button>').join('') + '</div>' +
      '<div class="card"><div class="scroll-x"><table class="tbl"><thead><tr>' + repHead().map((h, i) => '<th' + (i >= first ? ' class="n"' : '') + '>' + h + '</th>').join('') + '</tr></thead><tbody>' +
      (rep[repTab].length ? rep[repTab].map(x => '<tr>' + repRow(x).map((v, i, a) => '<td' + (i >= first ? ' class="n"' : '') + '>' + (i === a.length - 1 ? money(v) : i >= first ? nf(v) : esc(v)) + '</td>').join('') + '</tr>').join('')
        : '<tr><td colspan="' + repHead().length + '" class="mu">Không có ca nào trong khoảng này.</td></tr>') + '</tbody></table></div></div>');
  }
  async function vReport(n) {
    rep = null; repPaint();
    const r = await api('report', P.report);
    if (!alive(n, 'report')) return;
    rep = r; repPaint();
  }

  function anomPaint() {
    const head = body => { shell('Phát hiện bất thường', 'Quét ca trực và nhật ký đăng nhập theo các quy tắc cố định. Đây là gợi ý để kiểm tra, không tự sửa dữ liệu.', rangeBar('anom') + body, anom && anom.total ? '<button type="button" class="btn" data-iv="anomCsv">Xuất CSV</button>' : ''); Pk.init(pane); };
    if (!anom) return head(wait);
    const k = P.anom.kind, list = anom.items.filter(x => !k || x.kind === k);
    head('<p class="hint">Đã quét ' + nf(anom.scanned.shifts) + ' ca và ' + nf(anom.scanned.visits) + ' lượt truy cập (gồm 60 ngày trước làm nền). Tìm thấy ' + nf(anom.total) + ' mục' + (anom.total > anom.items.length ? ', hiển thị ' + anom.items.length + ' mục đầu' : '') + '.</p>' +
      '<div class="adm-chips"><button type="button" class="chip' + (k ? '' : ' on') + '" data-iv="kind" data-k="">Tất cả · ' + anom.total + '</button>' +
      Object.keys(anom.counts).map(c => '<button type="button" class="chip' + (k === c ? ' on' : '') + '" data-iv="kind" data-k="' + c + '">' + esc(anom.kinds[c]) + ' · ' + anom.counts[c] + '</button>').join('') + '</div>' +
      '<div class="card"><div class="al-list">' + (list.length ? list.map(x => '<div class="al-it ' + x.level + '">' + ico('alert') + '<span class="fnd"><b>' + esc(x.user) + '</b> · ' + esc(fmtFull(x.date)) + ' · ' + esc(anom.kinds[x.kind]) + '<br />' + esc(x.msg) + '</span></div>').join('')
        : '<div class="al-it ok">' + ico('check') + '<span>Không phát hiện bất thường.</span></div>') + '</div></div>');
  }
  async function vAnom(n) {
    anom = null; anomPaint();
    const r = await api('anomalies', { from: P.anom.from, to: P.anom.to });
    if (!alive(n, 'anom')) return;
    anom = r; P.anom.kind = ''; anomPaint();
  }

  async function vHealth(n) {
    const head = body => shell('Sức khỏe hệ thống', 'Kiểm tra cấu hình, cơ sở dữ liệu, cron và bảo mật. Không hiển thị giá trị khóa bí mật.', body, '<button type="button" class="btn" data-iv="reload">Kiểm tra lại</button>');
    head(wait);
    const r = await api('health');
    if (!alive(n, 'health')) return;
    const cnt = lv => r.checks.filter(c => c.level === lv).length;
    head('<div class="kpis">' + kpi('alert', cnt('bad'), 'Lỗi', cnt('bad') ? 'bad' : 'ok') + kpi('info', cnt('wn'), 'Cảnh báo', 'wn') + kpi('check', cnt('ok'), 'Ổn', 'ok') + '</div>' +
      '<div class="adm-grid"><section class="card"><div class="head"><h3>Kiểm tra</h3><span class="rk">' + esc(short(r.at)) + '</span></div><div class="al-list">' +
      r.checks.map(c => '<div class="al-it ' + c.level + '">' + ico(c.level === 'ok' ? 'check' : 'alert') + '<span class="fnd"><b>' + esc(c.name) + '</b><br />' + esc(c.group + ' · ' + c.detail) + '</span></div>').join('') + '</div></section>' +
      '<section class="card"><div class="head"><h3>Số dòng mỗi bảng</h3></div><table class="tbl wrap"><tbody>' + r.tables.map(t => '<tr><td>' + esc(t.name) + '</td><td class="n">' + (t.count == null ? esc(t.error) : nf(t.count)) + '</td></tr>').join('') +
      '</tbody></table><p class="hint">Node ' + esc(r.node) + (r.region ? ' · vùng ' + esc(r.region) : '') + (r.commit ? ' · bản ' + esc(r.commit) : '') + '</p></section></div>');
  }

  const FKIND = { gop_y: 'Góp ý', de_xuat: 'Đề xuất', bao_loi: 'Báo lỗi' };
  const FSTAT = { new: ['Mới', 'wn'], read: ['Đã xem', 'mu'], done: ['Đã xử lý', 'ok'] };
  const starStr = n => n ? '<span style="color:var(--pri);letter-spacing:2px" title="' + n + ' sao">' + '★'.repeat(n) + '<span style="opacity:.25">' + '★'.repeat(5 - n) + '</span></span>' : '<span class="mu">Không đánh giá</span>';

  function pager(page, pages, act) {
    if (pages <= 1) return '';
    const set = new Set([0, pages - 1, page - 2, page - 1, page, page + 1, page + 2].filter(x => x >= 0 && x < pages));
    const list = [...set].sort((a, b) => a - b);
    let h = '<button type="button" class="btn sm" data-iv="' + act + '" data-p="' + (page - 1) + '"' + (page ? '' : ' disabled') + '>Trước</button>', last = -1;
    list.forEach(i => {
      if (last >= 0 && i - last > 1) h += '<span class="mu">…</span>';
      h += '<button type="button" class="btn sm' + (i === page ? ' primary' : '') + '" data-iv="' + act + '" data-p="' + i + '"' + (i === page ? ' aria-current="page"' : '') + '>' + (i + 1) + '</button>';
      last = i;
    });
    return h + '<button type="button" class="btn sm" data-iv="' + act + '" data-p="' + (page + 1) + '"' + (page + 1 < pages ? '' : ' disabled') + '>Sau</button>';
  }
  function fbPaint() {
    const d = fbData, c = d ? d.counts : { all: 0, new: 0, read: 0, done: 0 };
    const sel = (id, opts, v) => '<select id="' + id + '">' + opts.map(([k, l]) => '<option value="' + k + '"' + (String(v) === String(k) ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
    const bar = '<div class="adm-chips">' + [['', 'Tất cả', c.all], ['new', 'Mới', c.new], ['read', 'Đã xem', c.read], ['done', 'Đã xử lý', c.done]].map(([k, l, n]) => '<button type="button" class="chip' + (FQ.status === k ? ' on' : '') + '" data-iv="fbStat" data-k="' + k + '">' + l + ' · ' + n + '</button>').join('') + '</div>'
      + '<div class="rg"><label class="f"><span>Tìm</span><input type="text" id="fbQ" value="' + esc(FQ.q) + '" placeholder="Nội dung, tên, email, mã" /></label>'
      + '<label class="f"><span>Loại</span>' + sel('fbKind', [['', 'Tất cả'], ['gop_y', 'Góp ý'], ['de_xuat', 'Đề xuất'], ['bao_loi', 'Báo lỗi']], FQ.kind) + '</label>'
      + '<label class="f"><span>Số sao</span>' + sel('fbStars', [['', 'Tất cả'], ['5', '5 sao'], ['4', '4 sao'], ['3', '3 sao'], ['2', '2 sao'], ['1', '1 sao']], FQ.stars) + '</label>'
      + '<button type="button" class="btn primary" data-iv="fbGo">Lọc</button></div>';
    let body = wait;
    if (d) {
      const pages = Math.max(1, Math.ceil(d.total / d.size));
      body = '<div class="kpis">' + kpi('list', nf(c.all), 'Tổng phản hồi') + kpi('alert', nf(c.new), 'Chưa xem', 'wn') + kpi('check', nf(c.done), 'Đã xử lý', 'ok') + kpi('info', d.rated ? d.avg.toLocaleString('vi-VN') + ' / 5' : '—', 'Sao trung bình (' + nf(d.rated) + ' lượt)', 'info') + '</div>'
        + bar + '<p class="hint">' + nf(d.total) + ' phản hồi khớp · trang ' + (d.page + 1) + '/' + pages + '</p>'
        + (d.rows.length ? d.rows.map(r => {
          const sn = r.snap || {}, st = FSTAT[r.status] || FSTAT.new, pg = splitPage(r);
          return '<div class="card" data-fid="' + r.id + '"><div class="head"><h3>' + starStr(r.stars) + ' <span class="tag mu">' + esc(FKIND[r.kind] || r.kind) + '</span> <span class="tag ' + st[1] + '">' + st[0] + '</span></h3><span class="rk">' + esc(short(r.created_at)) + '</span></div>'
            + '<p style="white-space:pre-wrap;margin:8px 0 12px">' + esc(pg.text) + '</p>'
            + '<table class="tbl wrap"><tbody>'
            + (pg.page ? '<tr><td class="mu">Màn hình</td><td><b>' + esc(pg.page) + '</b></td></tr>' : '')
            + '<tr><td class="mu">Người gửi</td><td><b>' + esc(sn.name || '(chưa có họ tên)') + '</b> · @' + esc(r.user_id) + '</td></tr>'
            + '<tr><td class="mu">Email</td><td>' + (sn.email ? esc(sn.email) : '<span class="mu">Chưa xác thực email</span>') + '</td></tr>'
            + '<tr><td class="mu">Vai trò</td><td>' + (sn.role === 'admin' ? 'Quản trị viên' : 'Giáo viên') + (sn.maLms ? ' · LMS ' + esc(sn.maLms) : '') + (sn.chiNhanh ? ' · ' + esc(sn.chiNhanh) : '') + '</td></tr>'
            + (r.handled_at ? '<tr><td class="mu">Xử lý</td><td>' + esc(r.handled_by || '') + ' · ' + esc(short(r.handled_at)) + '</td></tr>' : '')
            + (r.admin_note ? '<tr><td class="mu">Ghi chú</td><td style="white-space:pre-wrap">' + esc(r.admin_note) + '</td></tr>' : '')
            + '</tbody></table>'
            + '<div class="u-act">' + (r.status !== 'read' ? '<button type="button" class="btn sm" data-iv="fbSet" data-s="read">Đã xem</button>' : '') + (r.status !== 'done' ? '<button type="button" class="btn sm primary" data-iv="fbSet" data-s="done">Đã xử lý</button>' : '')
            + (r.status !== 'new' ? '<button type="button" class="btn sm" data-iv="fbSet" data-s="new">Mở lại</button>' : '') + '<button type="button" class="btn sm" data-iv="fbNote">Ghi chú</button><span class="grow"></span><button type="button" class="btn sm danger" data-iv="fbDel">Xóa</button></div></div>';
        }).join('') : '<div class="empty"><b>Chưa có phản hồi nào khớp</b></div>')
        + '<div class="pager">' + '<span class="mu">Dòng ' + (d.total ? d.page * d.size + 1 : 0) + '–' + Math.min(d.total, (d.page + 1) * d.size) + ' / ' + nf(d.total) + '</span>' + pager(d.page, pages, 'fbPage') + '</div>';
    }
    shell('Góp ý và đánh giá', '', body, d ? '<button type="button" class="btn" data-iv="fbReload">Tải lại</button>' : '');
  }
  async function vFb(n) {
    if (!fbData) fbPaint();
    const r = await api('feedbackList', FQ);
    if (!alive(n, 'fb')) return;
    fbData = r; fbNew = r.counts.new || 0; fbPaint();
  }
  const fid = b => Number(b.closest('[data-fid]').dataset.fid);
  const fbReload = async () => { fbData = await api('feedbackList', FQ); fbNew = fbData.counts.new || 0; fbPaint(); };
  api('feedbackList', { status: 'new', kind: '', stars: '', q: '', page: 0 }).then(r => { fbNew = (r && r.counts && r.counts.new) || 0; const h = pane.querySelector('[data-hv="fb"]'); if (h && fbNew && !h.querySelector('em')) h.insertAdjacentHTML('beforeend', ' <em class="tag wn">' + (fbNew > 99 ? '99+' : fbNew) + '</em>'); }).catch(() => {});

  const pwIn = (id, label, ac) => '<label class="f"><span>' + label + '</span><input type="password" id="' + id + '" autocomplete="' + ac + '" /></label>';
  function vBackup() {
    file = null; plan = null;
    shell('Sao lưu và khôi phục', 'Tệp sao lưu được mã hóa bằng mật khẩu sao lưu. Mất mật khẩu này thì không mở lại được.',
      '<div class="adm-grid"><section class="card"><div class="head"><h3>Tạo bản sao lưu</h3></div><p class="hint">Gồm tài khoản, 2 lớp, hồ sơ, ca, danh mục, cài đặt. Không gồm nhật ký và phiên đăng nhập.</p>' +
      pwIn('bkPass', 'Mật khẩu sao lưu (từ 12 ký tự)', 'new-password') + pwIn('bkPass2', 'Nhập lại mật khẩu sao lưu', 'new-password') + pwIn('bkMe', 'Mật khẩu đăng nhập của bạn', 'current-password') +
      '<button type="button" class="btn primary block" data-iv="bkMake">Tạo và tải về</button></section>' +
      '<section class="card"><div class="head"><h3>Khôi phục</h3></div><p class="hint">Không xóa dòng nào. Tài khoản đang có và 2 lớp của họ không bao giờ bị ghi đè. Muốn dùng lại hash mật khẩu và 2 lớp, máy chủ phải giữ nguyên PASSWORD_PEPPER và TOTP_ENC_KEY.</p>' +
      '<label class="f"><span>Tệp sao lưu</span><input type="file" id="rsFile" accept=".json,application/json" /></label>' + pwIn('rsPass', 'Mật khẩu sao lưu', 'off') +
      '<button type="button" class="btn block" data-iv="rsLook">Xem trước nội dung</button><div id="rsPlan"></div></section></div>');
    $('rsFile').onchange = () => { file = null; plan = null; $('rsPlan').innerHTML = ''; };
    $('rsPass').oninput = () => { plan = null; $('rsPlan').innerHTML = ''; };
  }
  async function bkMake() {
    const p = $('bkPass').value, pw = $('bkMe').value;
    if (p.length < 12) return toast('Mật khẩu sao lưu phải từ 12 ký tự');
    if (p !== $('bkPass2').value) return toast('Mật khẩu sao lưu nhập lại không khớp');
    if (!pw) return toast('Nhập mật khẩu đăng nhập của bạn');
    const r = await api('backupCreate', { passphrase: p, pw });
    download(r.name, r.file, 'application/json');
    ['bkPass', 'bkPass2', 'bkMe'].forEach(id => { $(id).value = ''; });
    toast('Đã tạo bản sao lưu: ' + (r.counts.accounts || 0) + ' tài khoản, ' + (r.counts.shifts || 0) + ' ca');
  }
  async function rsLook() {
    const f = $('rsFile').files[0], p = $('rsPass').value;
    if (!f) return toast('Chọn tệp sao lưu');
    if (!p) return toast('Nhập mật khẩu sao lưu');
    if (f.size > 4200000) return toast('Tệp quá lớn (tối đa 4 MB)');
    file = await f.text();
    plan = await api('backupInspect', { file, passphrase: p });
    if (!$('rsPlan')) return;
    $('rsPlan').innerHTML = '<p class="hint">Sao lưu lúc ' + esc(short(plan.at)) + '</p><div class="scroll-x"><table class="tbl"><thead><tr><th>Bảng</th><th class="n">Trong tệp</th><th class="n">Đang thiếu</th><th class="n">Đã có</th></tr></thead><tbody>' +
      plan.tables.map(t => '<tr><td>' + esc(t.name) + (t.absent ? ' <span class="tag wn">chưa tạo bảng</span>' : '') + '</td><td class="n">' + t.inFile + '</td><td class="n">' + t.missing + '</td><td class="n">' + t.existing + '</td></tr>').join('') + '</tbody></table></div>' +
      '<label class="f"><span>Chế độ</span><select id="rsMode"><option value="missing">Chỉ thêm dòng đang thiếu (an toàn)</option><option value="overwrite">Thêm dòng thiếu và ghi đè ca, hồ sơ, danh mục, cài đặt</option></select></label>' +
      pwIn('rsMe', 'Mật khẩu đăng nhập của bạn', 'current-password') + '<label class="f"><span>Gõ KHOI PHUC để xác nhận</span><input type="text" id="rsOk" autocomplete="off" /></label>' +
      '<button type="button" class="btn danger block" data-iv="rsGo">Khôi phục</button>';
  }
  async function rsGo() {
    const mode = $('rsMode').value, pw = $('rsMe').value, confirm = $('rsOk').value.trim();
    if (!pw) return toast('Nhập mật khẩu đăng nhập của bạn');
    if (confirm.toUpperCase() !== 'KHOI PHUC') return toast('Gõ KHOI PHUC để xác nhận');
    if (!await ask({ title: 'Khôi phục dữ liệu', msg: mode === 'overwrite' ? 'Dữ liệu ca, hồ sơ, danh mục, cài đặt đang có sẽ bị thay bằng bản trong tệp. Tiếp tục?' : 'Thêm lại các dòng đang thiếu từ tệp sao lưu?', ok: 'Khôi phục', danger: true })) return;
    const r = await api('backupRestore', { file, passphrase: $('rsPass').value, mode, pw, confirm });
    const lines = Object.entries(r.tables).map(([k, v]) => k + ': ghi ' + v.written + ', bỏ qua ' + v.skipped + (v.failed ? ', lỗi ' + v.failed : ''));
    vBackup();
    await ask({ title: 'Đã khôi phục', msg: lines.join('\n'), single: true, ok: 'Đóng' });
  }

  let draft = null;
  const COL = [['rank', 'Bậc', 'text'], ['type', 'Loại trực', 'text'], ['rate', 'Mức lương', 'number'], ['usePct', '%', 'check'], ['flat', 'Cố định', 'check']];
  const vRow = r => '<tr>' + COL.map(([k, l, t]) => t === 'check' ? '<td class="c"><input type="checkbox" data-vc="' + k + '" aria-label="' + l + '"' + (r[k] ? ' checked' : '') + ' /></td>'
    : '<td><input type="' + (t === 'number' ? 'number" step="any" min="0' : 'text') + '" data-vc="' + k + '" aria-label="' + l + '" value="' + esc(r[k] == null ? '' : r[k]) + '" /></td>').join('') +
    '<td><button type="button" class="btn sm danger" data-iv="vDel">Xóa</button></td></tr>';
  function versions() {
    const host = $('verHost'), cat = A.getCat();
    if (!host || !cat) return;
    const list = [...(cat.rankVersions || [])].reverse(), t = today();
    const cur = list.find(v => v.from <= t);
    let h = '<div class="card"><div class="head"><h3>Đơn giá có hiệu lực theo ngày</h3><button type="button" class="btn sm primary" data-iv="vNew">Tạo phiên bản mới</button></div>' +
      '<p class="hint">Mỗi ca được tính theo phiên bản mới nhất có ngày hiệu lực không sau ngày của ca. Ca trước phiên bản đầu tiên dùng bảng "Bậc lương" gốc. Lương đã lưu không tự đổi: ca lệch sẽ được đánh dấu để giáo viên sửa.</p>';
    h += list.length ? list.map(v => '<div class="mfa-st"><div><b>Từ ' + esc(fmtFull(v.from)) + (v.note ? ' · ' + esc(v.note) : '') + '</b><span>' + v.ranks.length + ' dòng' + (v.by ? ' · ' + esc(v.by) : '') + '</span></div>' +
      '<span class="tag ' + (v === cur ? 'ok' : 'mu') + '">' + (v === cur ? 'Đang áp dụng' : v.from > t ? 'Sắp áp dụng' : 'Đã qua') + '</span><div class="u-act"><button type="button" class="btn sm" data-iv="vEdit" data-from="' + v.from + '">Sửa</button><button type="button" class="btn sm danger" data-iv="vRemove" data-from="' + v.from + '">Xóa</button></div></div>').join('')
      : '<p class="hint">Chưa có phiên bản nào, đang dùng bảng gốc cho mọi ngày.</p>';
    if (draft) {
      h += '<div class="rg">' + dateIn('vFrom', 'Hiệu lực từ', draft.from) + '<label class="f"><span>Ghi chú</span><input type="text" id="vNote" maxlength="200" value="' + esc(draft.note) + '" /></label></div>' +
        '<div class="scroll-x"><table class="tbl edit"><thead><tr>' + COL.map(c => '<th>' + c[1] + '</th>').join('') + '<th></th></tr></thead><tbody id="vBody">' + draft.rows.map(vRow).join('') + '</tbody></table></div>' +
        '<div class="u-act"><button type="button" class="btn sm" data-iv="vAdd">Thêm dòng</button><span class="grow"></span><button type="button" class="btn sm" data-iv="vCancel">Hủy</button><button type="button" class="btn sm primary" data-iv="vSave">Lưu phiên bản</button></div>';
    }
    host.innerHTML = h + '</div>';
    Pk.init(host);
    if (draft && draft.replace) $('vFrom').disabled = true;
  }
  const reloadCat = async () => { const c = await api('catalog'); Object.assign(A.getCat(), c); versions(); };
  async function vSave() {
    const from = $('vFrom').value || draft.from;
    if (!from) return toast('Chọn ngày hiệu lực');
    const rows = [...$('vBody').querySelectorAll('tr')].map(tr => {
      const o = {};
      COL.forEach(([k, , t]) => { const i = tr.querySelector('[data-vc="' + k + '"]'); o[k] = t === 'check' ? i.checked : t === 'number' ? (i.value.trim() === '' ? '' : Number(i.value)) : i.value.trim(); });
      return o;
    }).filter(o => o.rank || o.type || o.rate !== '');
    if (!rows.length) return toast('Phiên bản chưa có dòng nào');
    if (rows.some(o => !o.rank || !o.type || !(o.rate >= 0) || o.rate === '')) return toast('Mỗi dòng cần bậc, loại trực và mức lương');
    if (from <= today() && !await ask({ title: 'Ngày hiệu lực đã qua', msg: 'Các ca từ ' + fmtFull(from) + ' đến nay sẽ được so với đơn giá mới. Tiếp tục?', ok: 'Lưu' })) return;
    await api('versionSave', { from, note: $('vNote').value.trim(), rows, replace: !!draft.replace });
    draft = null; await reloadCat(); toast('Đã lưu phiên bản đơn giá');
  }

  const DRAW = { trend: vTrend, report: vReport, anom: vAnom, health: vHealth, backup: vBackup, fb: vFb };
  async function draw() {
    const n = ++seq;
    if (view === 'now') return A.show('home');
    await DRAW[view](n);
  }

  const ACT = {
    apply: () => {
      if (!readRange(view)) return;
      if (view === 'trend') P.trend.by = $('rgBy').value;
      return draw();
    },
    quick: b => {
      const d = Number(b.dataset.d);
      Object.assign(P.trend, { from: back(d - 1), to: today(), by: d > 90 ? 'month' : d > 30 ? 'week' : 'day' });
      return draw();
    },
    reload: draw,
    fbReload,
    fbGo: () => { FQ.q = $('fbQ').value.trim(); FQ.kind = $('fbKind').value; FQ.stars = $('fbStars').value; FQ.page = 0; return fbReload(); },
    fbStat: b => { FQ.status = b.dataset.k; FQ.page = 0; return fbReload(); },
    fbPage: b => { FQ.page = Math.max(0, Number(b.dataset.p)); return fbReload(); },
    fbSet: async b => { await api('feedbackSet', { id: fid(b), status: b.dataset.s }); await fbReload(); toast('Đã cập nhật trạng thái'); },
    fbNote: async b => {
      const row = fbData.rows.find(x => x.id === fid(b));
      const v = await ask({ title: 'Ghi chú nội bộ', msg: 'Chỉ quản trị viên nhìn thấy ghi chú này.', input: row.admin_note || '', label: 'Ghi chú', ok: 'Lưu' });
      if (v === null) return;
      await api('feedbackSet', { id: row.id, note: v }); await fbReload(); toast('Đã lưu ghi chú');
    },
    fbDel: async b => {
      if (!await ask({ title: 'Xóa phản hồi', msg: 'Xóa vĩnh viễn phản hồi này?', ok: 'Xóa', danger: true })) return;
      await api('feedbackDelete', { id: fid(b) }); await fbReload(); toast('Đã xóa phản hồi');
    },
    repTab: b => { repTab = b.dataset.k; repPaint(); },
    repCsv: () => csv('bao-cao-' + repTab.slice(2).toLowerCase() + '-' + rep.from + '_' + rep.to + '.csv', repHead(), rep[repTab].map(repRow)),
    kind: b => { P.anom.kind = b.dataset.k; anomPaint(); },
    anomCsv: () => csv('bat-thuong-' + anom.from + '_' + anom.to + '.csv', ['Mức', 'Loại', 'Mã', 'Ngày', 'Chi tiết', 'ID ca'], anom.items.map(x => [x.level === 'bad' ? 'Cao' : 'Vừa', anom.kinds[x.kind], x.user, x.date, x.msg, x.ids.join(' ')])),
    bkMake, rsLook, rsGo,
    vNew: () => {
      const cat = A.getCat(), t = addDays(today(), 1);
      let base = cat.ranks;
      (cat.rankVersions || []).forEach(v => { if (v.from <= t) base = v.ranks; });
      draft = { from: t, note: '', rows: base.map(r => ({ ...r })), replace: false }; versions();
    },
    vEdit: b => { const v = A.getCat().rankVersions.find(x => x.from === b.dataset.from); draft = { from: v.from, note: v.note, rows: v.ranks.map(r => ({ ...r })), replace: true }; versions(); },
    vCancel: () => { draft = null; versions(); },
    vAdd: () => $('vBody').insertAdjacentHTML('beforeend', vRow({})),
    vDel: b => b.closest('tr').remove(),
    vSave,
    vRemove: async b => {
      const from = b.dataset.from;
      if (!await ask({ title: 'Xóa phiên bản đơn giá', msg: 'Xóa phiên bản từ ' + fmtFull(from) + '? Các ca trong giai đoạn đó sẽ được so với phiên bản liền trước.', ok: 'Xóa', danger: true })) return;
      await api('versionDelete', { from });
      if (draft && draft.from === from) draft = null;
      await reloadCat(); toast('Đã xóa phiên bản');
    }
  };

  pane.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'fbQ' && !e.isComposing) { e.preventDefault(); run(ACT.fbGo); } });
  pane.addEventListener('click', e => {
    const h = e.target.closest('[data-hv]');
    if (h) { view = h.dataset.hv; return A.show('home', true); }
    const b = e.target.closest('[data-iv]');
    if (!b || b.disabled) return;
    const fn = ACT[b.dataset.iv];
    if (!fn) return;
    const slow = ['bkMake', 'rsLook', 'rsGo', 'vSave'].includes(b.dataset.iv);
    if (slow) b.disabled = true;
    run(async () => { try { await fn(b); } finally { if (slow) b.disabled = false; } });
  });

  return { chips, draw, versions, view: () => view };
}