(() => {
  const el = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const iso = d => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const vnd = n => Math.round(n).toLocaleString('vi-VN') + ' đ';
  const num = n => n.toLocaleString('vi-VN');
  const st = { months: 6, view: 'me', hide: false, admin: false };
  const cache = {};

  const start = () => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth() - st.months + 1, 1)); };
  const sum = (l, f) => l.reduce((s, r) => s + f(r), 0);
  const pay = r => Number(r.salary) || 0;
  const group = (l, key) => l.reduce((m, r) => ((m[key(r) || 'Khác'] ||= []).push(r), m), {});
  const money = n => (st.hide ? '••••••' : vnd(n));

  async function load() {
    if (cache[st.view]) return cache[st.view];
    if (st.view === 'me') return (cache.me = { rows: (await Api.bootstrap('')).rows || [] });
    return (cache.all = await Api.adminStats());
  }

  function ranking(title, rows, key, byPay) {
    const list = Object.entries(group(rows, key))
      .map(([name, l]) => ({ name, n: l.length, v: byPay ? sum(l, pay) : l.length }))
      .sort((a, b) => b.v - a.v).slice(0, 10);
    const max = Math.max(1, ...list.map(x => x.v));
    return `<section><h2>${title}</h2>${list.map(x => `<div class="row"><span>${esc(x.name)}</span><span><i style="width:${x.v / max * 100}%"></i></span><span>${byPay ? money(x.v) : x.n + ' ca'}</span></div>`).join('') || '<p class="mut">Chưa có ca nào trong khoảng này.</p>'}</section>`;
  }

  function heat(rows) {
    const byDay = group(rows, r => r.date.slice(0, 10));
    const max = Math.max(1, ...Object.values(byDay).map(l => l.length));
    const d = new Date(start() + 'T00:00'), end = iso(new Date());
    let cells = '<span></span>'.repeat((d.getDay() + 6) % 7);
    for (; iso(d) <= end; d.setDate(d.getDate() + 1)) {
      const k = iso(d), n = (byDay[k] || []).length;
      cells += `<i title="${k.split('-').reverse().join('/')}: ${n} ca"${n ? ` style="background:rgba(var(--pri-rgb),${.25 + .75 * n / max})"` : ''}></i>`;
    }
    return `<section><h2>Mật độ ca dạy theo ngày</h2><div class="heat">${cells}</div><span class="mut">Ô càng đậm, ngày đó càng nhiều ca. Hàng đầu là thứ Hai.</span></section>`;
  }

  function render(data) {
    const today = iso(new Date()), from = start();
    const live = data.rows.filter(r => !(r.cancel || r.cancelled));
    const done = live.filter(r => r.date >= from && r.date.slice(0, 10) <= today);
    const next = live.filter(r => r.date.slice(0, 10) > today);
    const all = data.rows.filter(r => r.date >= from && r.date.slice(0, 10) <= today);
    // Ca hủy vẫn có phí hủy nên tiền tính trên mọi ca đến hôm nay
    const total = sum(all, pay), n = done.length;
    const kpi = [
      ['Lương tạm tính', money(total), 'gồm cả phí ca hủy'],
      ['Ca đã dạy', num(n), next.length + ' ca sắp tới'],
      ['Lượt học viên', num(sum(done, r => Number(r.students) || 0)), ''],
      ['Tỉ lệ hủy', (all.length ? Math.round((all.length - n) / all.length * 100) : 0) + '%', (all.length - n) + ' ca hủy'],
      ['Chưa check', num(done.filter(r => !r.checked).length), 'ca cần rà lại']
    ];
    if (st.view === 'all') kpi.push(['Giáo viên có ca', num(new Set(done.map(r => r.uid)).size), 'trên ' + num(data.accounts || 0) + ' tài khoản']);

    const months = [];
    const d = new Date(from + 'T00:00');
    for (let i = 0; i < st.months; i++, d.setMonth(d.getMonth() + 1)) {
      const k = iso(d).slice(0, 7), l = done.filter(r => r.date.startsWith(k)), paid = all.filter(r => r.date.startsWith(k));
      months.push({ label: (d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2), n: l.length, v: sum(paid, pay) });
    }
    const max = Math.max(1, ...months.map(m => m.v));

    el('out').innerHTML =
      `<section class="kpi">${kpi.map(k => `<div><span>${k[0]}</span><b>${k[1]}</b><small>${k[2]}</small></div>`).join('')}</section>` +
      heat(done) +
      `<section><h2>Lương theo tháng</h2><div class="bars">${months.map(m => `<div title="${money(m.v)}"><span>${m.n} ca</span><i style="height:${m.v / max * 75}%"></i><span>${m.label}</span></div>`).join('')}</div></section>` +
      `<div class="two">${ranking('Theo cơ sở', done, r => r.bu)}${ranking('Theo loại trực', done, r => r.type)}</div>` +
      (st.view === 'all' ? ranking('10 giáo viên có lương cao nhất', all, r => r.uid, true) : '');
  }

  async function paint() {
    const btn = (act, val, text, on) => `<button type="button" data-a="${act}" data-v="${val}" aria-pressed="${on}"${on && act !== 'hide' ? ' class="on"' : ''}>${text}</button>`;
    const seg = html => `<div class="seg" role="group">${html}</div>`;
    el('nav').innerHTML =
      (st.admin ? seg(btn('view', 'me', 'Của tôi', st.view === 'me') + btn('view', 'all', 'Toàn hệ thống', st.view === 'all')) : '') +
      seg([3, 6, 12].map(m => btn('months', m, m + ' tháng', st.months === m)).join('')) +
      btn('hide', '', 'Ẩn lương', st.hide);
    const view = st.view;
    try {
      const data = await load();
      if (view === st.view) render(data);
    } catch (e) {
      el('out').innerHTML = `<section><p>Không tải được thống kê: ${esc(e.message)}. Tải lại trang để thử lại.</p></section>`;
    }
  }

  el('nav').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    const { a, v } = b.dataset;
    if (a === 'hide') st.hide = !st.hide;
    else st[a] = a === 'months' ? +v : v;
    paint();
  };

  Api.onExpired(() => location.replace('login.html?r=expired'));
  Api.session(true).then(s => { st.admin = s?.role === 'admin'; paint(); }).catch(() => paint());
  paint();
})();