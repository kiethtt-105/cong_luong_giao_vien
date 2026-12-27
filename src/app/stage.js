// Dùng chung cho thẻ Lớp và thẻ OH: khung giao diện, báo trạng thái lưu ở đầu màn hình, chế độ chiếu cho học viên
const Stage = (() => {
  const style = document.createElement('style');
  style.textContent = `
.view:has(>.st),.view>.st{display:block!important;width:100%;max-width:1180px!important;margin-inline:auto!important}
.st .split{display:grid;grid-template-columns:300px minmax(0,1fr);gap:16px;align-items:start}
.st .main{min-width:0}
.st .side{position:sticky;top:76px;display:flex;flex-direction:column;max-height:calc(100dvh - 100px);background:var(--card);border:1px solid var(--line);border-radius:20px;box-shadow:var(--sh);overflow:hidden}
.st .side-h{display:grid;gap:8px;padding:12px;border-bottom:1px solid var(--line)}
.st .side-h .seg2{margin:0}
.st .side-h .seg2 button{min-height:34px;font-size:calc(13px*var(--fs,1))}
.st .side-l{overflow-y:auto;overscroll-behavior:contain;padding:6px 8px 10px}
.st .grp-n{padding:10px 8px 4px;font-size:11.5px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--mut)}
.st .li{display:flex;align-items:center;gap:10px;width:100%;padding:9px 10px;margin-bottom:2px;border-radius:13px;text-align:left}
.st .li:hover{background:var(--seg)}
.st .li.on{background:var(--tint);box-shadow:inset 0 0 0 1.5px var(--pri)}
.st .li>i{flex:none;width:5px;align-self:stretch;border-radius:9px;background:var(--c,var(--line))}
.st .li>span{flex:1;min-width:0;display:grid}
.st .li b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.35}
.st .li small{color:var(--mut);font-size:calc(12px*var(--fs,1));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st .li em{flex:none;font-style:normal;font-weight:700;font-size:12px;padding:2px 9px;border-radius:99px;background:var(--seg);color:var(--mut)}
.st .none{padding:20px 8px;text-align:center;color:var(--mut)}
.st .swap{display:none}
.st .head{border-top:4px solid var(--c,var(--pri))}
@media(max-width:899px){
.st .split{display:block}
.st .side{display:none;position:static;max-height:none}
.st .picking .side{display:flex}
.st .picking .main{display:none}
.st .swap{display:inline-flex}}
body[data-page=lop] #sync,body[data-page=oh] #sync{display:none}
#saveTag{position:fixed;left:50%;top:calc(10px + var(--st));transform:translateX(-50%);z-index:3000;display:flex;align-items:center;gap:8px;height:36px;padding:0 16px;border-radius:99px;border:1px solid var(--ok-line);background:var(--ok-bg);color:var(--ok-ink);font:700 14px/1 var(--ff,'Lexend',system-ui,sans-serif);white-space:nowrap;max-width:calc(100vw - 24px);overflow:hidden;box-shadow:var(--sh)}
#saveTag span{overflow:hidden;text-overflow:ellipsis}
#saveTag[data-s=busy]{background:var(--warn-bg);border-color:var(--warn);color:var(--warn)}
#saveTag[data-s=err]{background:var(--bad-bg);border-color:var(--bad-line);color:var(--bad);cursor:pointer}
#saveTag i{flex:none;width:14px;height:14px;font-style:normal;display:grid;place-items:center}
#saveTag[data-s=busy] i{border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:stSpin .7s linear infinite}
@keyframes stSpin{to{rotate:360deg}}
.st{color:var(--ink);display:block}
.st .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
.st .end{margin-left:auto}
.st .box{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px;margin-bottom:12px}
.st .empty{text-align:center;color:var(--mut);padding:36px 16px}
.st .empty .btn{margin-top:14px}
.st .seg2{display:flex;gap:4px;padding:4px;background:var(--seg);border-radius:14px;margin-bottom:12px}
.st .seg2 button{flex:1;min-height:40px;border-radius:11px;font-weight:700;color:var(--mut);white-space:nowrap}
.st .seg2 button.on{background:var(--card);color:var(--pri);box-shadow:var(--sh)}
.st .pick{display:flex;gap:8px;margin-bottom:12px}
.st .pick select{flex:1;min-width:0;font-weight:700;height:46px;text-overflow:ellipsis}
.st .pick .btn{min-width:46px;min-height:46px;padding:0;font-size:22px}
.st .head{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.st .head h2{font-size:calc(21px*var(--fs,1));line-height:1.25;overflow-wrap:anywhere}
.st .head p{color:var(--mut);font-size:calc(13.5px*var(--fs,1))}
.st .big{margin-left:auto;text-align:right}
.st .big b{display:block;font-size:30px;line-height:1.1;color:var(--pri)}
.st .big span{font-size:12.5px;color:var(--mut)}
.st .add{display:flex;width:100%;min-height:50px;justify-content:center;border-style:dashed}
@media(min-width:1024px){#saveTag{top:70px}}
body.showing #saveTag{top:calc(10px + var(--st))}
body.showing .tabbar,body.showing .by,body.showing .adm-btn,body.showing .fb-fab,body.showing [data-hide-show]{display:none!important}
body.showing .view{padding-bottom:32px!important}
body.showing .st .split{display:block;max-width:960px;margin-inline:auto}`;
  document.head.appendChild(style);

  const tag = document.createElement('div');
  tag.id = 'saveTag';
  tag.hidden = true;
  tag.setAttribute('role', 'status');
  tag.setAttribute('aria-live', 'polite');
  tag.innerHTML = '<i></i><span></span>';
  document.body.appendChild(tag);
  let retry = null, visible = false, state = 'ok', text = 'Đã lưu';
  tag.addEventListener('click', () => { if (state === 'err' && retry) retry(); });
  const paint = () => {
    // Đang lưu / đã lưu thì im lặng; chỉ hiện khi lỗi để không mất dữ liệu mà không biết
    tag.hidden = !visible || state !== 'err';
    tag.dataset.s = state;
    tag.firstChild.textContent = state === 'ok' ? '✓' : state === 'err' ? '!' : '';
    tag.lastChild.textContent = text;
  };
  const set = (s, t, fn = null) => { if (s === state && t === text) { retry = fn; return; } state = s; text = t; retry = fn; paint(); };
  const hhmm = () => new Date().toTimeString().slice(0, 5);

  const showing = on => {
    document.body.classList.toggle('showing', on);
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
  addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('showing')) { showing(false); renderAll(); } });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('showing')) { showing(false); renderAll(); } });

  const fold = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  // Lọc danh sách ngay trên màn hình, không vẽ lại nên không mất con trỏ
  const filter = (root, query) => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    let any = false;
    root.querySelectorAll('.side-l .li').forEach(el => { const t = fold(el.dataset.q); el.hidden = !words.every(w => t.includes(w)); any = any || !el.hidden; });
    root.querySelectorAll('.side-l .grp-l').forEach(g => { g.hidden = !g.querySelector('.li:not([hidden])'); });
    const none = root.querySelector('.side-l .none');
    if (none) none.hidden = any;
  };
  // items đã xếp theo nhóm: { attrs, title, sub, tag, color, group, q, on }
  const side = ({ top, items, query, placeholder }) => {
    const groups = new Map();
    items.forEach(it => { if (!groups.has(it.group)) groups.set(it.group, []); groups.get(it.group).push(it); });
    return `<aside class="side" data-hide-show><div class="side-h">${top}<input type="search" data-find value="${esc(query)}" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="off"></div>
      <div class="side-l">${[...groups].map(([name, list]) => `<div class="grp-l"><div class="grp-n">${name}</div>${list.map(it => `<button type="button" class="li${it.on ? ' on' : ''}" ${it.attrs} data-q="${esc(it.q)}"${it.color ? ` style="--c:${it.color}"` : ''}><i></i><span><b>${esc(it.title)}</b><small>${esc(it.sub)}</small></span>${it.tag ? `<em>${esc(it.tag)}</em>` : ''}</button>`).join('')}</div>`).join('')}<p class="none"${items.length ? ' hidden' : ''}>Không có mục nào.</p></div></aside>`;
  };
  // Vẽ lại mà giữ vị trí cuộn của danh sách và ô tìm kiếm
  const paintInto = (box, html, query) => {
    const at = box.querySelector('.side-l')?.scrollTop;
    const finding = box.contains(document.activeElement) && document.activeElement.matches('[data-find]');
    box.innerHTML = html;
    if (query) filter(box, query);
    const l = box.querySelector('.side-l');
    if (l) {
      if (at != null) l.scrollTop = at;
      const on = l.querySelector('.li.on');
      if (on && l.clientHeight) {
        const a = on.getBoundingClientRect(), b = l.getBoundingClientRect();
        if (a.top < b.top || a.bottom > b.bottom) l.scrollTop += a.top - b.top - l.clientHeight / 3;
      }
    }
    if (finding) box.querySelector('[data-find]')?.focus();
  };

  return {
    side, filter, paintInto,
    busy: () => set('busy', 'Đang lưu…'),
    saved: () => set('ok', 'Đã lưu ' + hhmm()),
    fail: (msg, fn) => set('err', msg, fn),
    visible(v) {
      visible = v;
      paint();
      if (!v && document.body.classList.contains('showing')) showing(false);
    },
    toggle: () => showing(!document.body.classList.contains('showing')),
    on: () => document.body.classList.contains('showing')
  };
})();
