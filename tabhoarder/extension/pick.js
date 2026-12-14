// In-page picker, injected only when you choose "Pick block" or "Drag region" in the desk.
// Block: hover to outline, ↑/↓ to grow/shrink, click to take it. Region: drag a box. Esc cancels.
// Sends { type: 'picked', ... } back to the desk; nothing is clicked on the page itself.
(mode => {
  window.__thPick?.cancel();
  const norm = s => (s || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const ui = document.createElement('div');
  const sh = ui.attachShadow({ mode: 'closed' });
  sh.innerHTML = `<style>
    .bar{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#f7f3ea;color:#161512;border:1px solid #161512;box-shadow:4px 4px 0 #161512;
      font:500 11px/1 "Courier New",monospace;letter-spacing:.08em;text-transform:uppercase;padding:9px 14px;pointer-events:none}
    .box{position:fixed;z-index:2147483646;pointer-events:none;outline:2px solid #b3261e;background:rgba(179,38,30,.08);transition:all .06s}
    .veil{position:fixed;inset:0;z-index:2147483645;cursor:crosshair;background:rgba(22,21,18,.08)}
  </style><div class="bar"></div><div class="box" hidden></div>${mode === 'region' ? '<div class="veil"></div>' : ''}`;
  const bar = sh.querySelector('.bar'), box = sh.querySelector('.box'), veil = sh.querySelector('.veil');
  bar.textContent = mode === 'region' ? 'Drag a box over anything · Esc cancels' : 'Click a block · ↑ bigger · ↓ smaller · Esc cancels';
  document.documentElement.append(ui);
  const show = r => { box.hidden = false; Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }); };
  const send = data => chrome.runtime.sendMessage({ type: 'picked', ...data }).catch(() => {});
  const clip = r => { const x = Math.max(0, r.left), y = Math.max(0, r.top); return { x, y, w: Math.min(innerWidth, r.right) - x, h: Math.min(innerHeight, r.bottom) - y, vw: innerWidth }; };
  const finish = async data => { cleanup(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); send(data); };

  let cur = null, chain = [];
  const meaningful = el => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n.matches('img,svg,canvas,video,table,pre,figure,picture')) return n;
      const r = n.getBoundingClientRect();
      if (norm(n.innerText).length >= 20 && r.width > 40 && r.height > 14) return n;
    }
    return el;
  };
  const onMove = e => {
    if (mode !== 'block') return;
    const el = meaningful(document.elementFromPoint(e.clientX, e.clientY));
    if (el && el !== cur && !ui.contains(el)) { cur = el; chain = []; show(el.getBoundingClientRect()); }
  };
  const take = el => {
    const r = el.getBoundingClientRect(), table = el.closest('table') || el.querySelector?.('table');
    const visual = el.matches('img,svg,canvas,video,picture') || (el.matches('figure') && !norm(el.innerText));
    return {
      kind: 'block', visual, rect: clip(r), text: norm(el.innerText).slice(0, 40000), html: el.outerHTML.slice(0, 400000),
      table: table ? [...table.rows].slice(0, 1000).map(row => [...row.cells].map(c => norm(c.innerText))) : null,
      links: [...(el.matches('a') ? [el] : el.querySelectorAll('a[href]'))].slice(0, 1000).map(a => a.href),
      anchor: norm(el.innerText).slice(0, 100), src: el.currentSrc || el.src || '',
    };
  };
  const onClick = e => {
    if (mode !== 'block' || !cur) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    finish(take(cur));
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); cleanup(); send({ cancelled: true }); }
    if (mode !== 'block' || !cur) return;
    if (e.key === 'ArrowUp' && cur.parentElement && cur.parentElement !== document.documentElement) { e.preventDefault(); chain.push(cur); cur = cur.parentElement; show(cur.getBoundingClientRect()); }
    if (e.key === 'ArrowDown' && chain.length) { e.preventDefault(); cur = chain.pop(); show(cur.getBoundingClientRect()); }
    if (e.key === 'Enter') { e.preventDefault(); finish(take(cur)); }
  };
  // region: drag on the veil
  let start = null;
  const down = e => { start = [e.clientX, e.clientY]; e.preventDefault(); };
  const drag = e => { if (!start) return; const [x, y] = start; show({ left: Math.min(x, e.clientX), top: Math.min(y, e.clientY), width: Math.abs(e.clientX - x), height: Math.abs(e.clientY - y) }); };
  const up = e => {
    if (!start) return;
    const [x, y] = start; start = null;
    const r = { left: Math.min(x, e.clientX), top: Math.min(y, e.clientY), right: Math.max(x, e.clientX), bottom: Math.max(y, e.clientY) };
    if (r.right - r.left < 8 || r.bottom - r.top < 8) return; // a click, not a drag
    // text of the blocks fully inside the box, so Gemini has words as well as pixels
    const inside = [...document.querySelectorAll('p,li,h1,h2,h3,h4,td,th,pre,blockquote,figcaption,span')].filter(n => {
      const b = n.getBoundingClientRect(); return b.width && b.left >= r.left - 2 && b.right <= r.right + 2 && b.top >= r.top - 2 && b.bottom <= r.bottom + 2;
    }).filter((n, i, a) => !a.some(o => o !== n && o.contains(n)));
    finish({ kind: 'region', rect: clip(r), text: norm(inside.map(n => n.innerText).join('\n')).slice(0, 20000), anchor: norm(inside[0]?.innerText).slice(0, 100) });
  };
  function cleanup() {
    removeEventListener('mousemove', onMove, true); removeEventListener('click', onClick, true); removeEventListener('keydown', onKey, true);
    ui.remove(); window.__thPick = null;
  }
  addEventListener('mousemove', onMove, true);
  addEventListener('click', onClick, true);
  addEventListener('keydown', onKey, true);
  if (veil) { veil.addEventListener('mousedown', down); veil.addEventListener('mousemove', drag); veil.addEventListener('mouseup', up); }
  window.__thPick = { cancel: () => { cleanup(); } };
})(window.__thPickMode || 'block');
