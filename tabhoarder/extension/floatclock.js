// The floating desk clock: shown on every page while "clock.visible" is on, at the same spot on every tab.
// Drag it anywhere; pause/resume, reset, and a close cross that bulges out of the corner. State is the same
// "clock" record the desk card uses (timestamps), so it keeps time across tabs and when the panel is closed.
(() => {
  if (window !== window.top || window.__thClock) return;
  window.__thClock = true;
  const store = chrome.storage.local;
  let c = null, pos = { x: 0.82, y: 0.08 }, host = null, sh = null, timer = null;

  const elapsed = () => c.acc + (c.running ? Date.now() - c.since : 0);
  const fmt = ms => {
    const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
    return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m).padStart(2, '0')) + `:${String(x).padStart(2, '0')}`;
  };
  const save = () => store.set({ clock: c }); // the worker re-arms the timer alarm on every change

  function fonts() {
    const url = f => `url(${chrome.runtime.getURL(`fonts/${f}`)})`;
    for (const f of [new FontFace('THSerif', url('Playfair.ttf'), { weight: '400 900' }), new FontFace('THMono', url('PlexMono-Medium.ttf'))]) {
      document.fonts.add(f); f.load().catch(() => {});
    }
  }

  function build() {
    fonts();
    host = document.createElement('div');
    host.dataset.tabhoarder = 'clock';
    sh = host.attachShadow({ mode: 'closed' });
    sh.innerHTML = `<style>
      .w{position:fixed;z-index:2147483646;width:204px;padding:12px 14px 12px;background:#f7f3ea;color:#161512;border:2px solid #161512;
        box-shadow:5px 5px 0 #161512;font:13px Georgia,serif;cursor:grab;user-select:none;touch-action:none;animation:in .35s cubic-bezier(.2,1.4,.4,1)}
      .w.drag{cursor:grabbing;box-shadow:9px 9px 0 #161512;transform:translate(-2px,-2px)}
      .k{font:500 10px THMono,'Courier New',monospace;letter-spacing:.16em;text-transform:uppercase;color:#b3261e}
      .t{font:800 44px/1 THSerif,Georgia,serif;letter-spacing:.5px;margin:6px 0 10px;font-variant-numeric:tabular-nums}
      .t.done{color:#b3261e}
      .r{display:flex;gap:6px}
      .r button{flex:1;height:30px;font:500 10.5px THMono,'Courier New',monospace;letter-spacing:.08em;text-transform:uppercase;cursor:pointer;
        border:1.5px solid #161512;background:transparent;color:#161512;border-radius:0}
      .r button:hover{background:#161512;color:#f7f3ea}
      .x{position:absolute;top:-15px;right:-15px;width:30px;height:30px;border-radius:50%;border:2px solid #161512;background:#f7f3ea;color:#161512;
        font:700 15px/1 Arial,sans-serif;display:grid;place-items:center;cursor:pointer;box-shadow:2px 2px 0 #161512;transition:transform .15s,background .15s,color .15s}
      .x:hover{transform:scale(1.22);background:#b3261e;color:#fff;border-color:#b3261e}
      @keyframes in{from{transform:scale(.8);opacity:0}}
    </style><div class="w" role="timer"><button class="x" title="Close" aria-label="Close clock">✕</button>
      <div class="k"></div><div class="t">00:00</div>
      <div class="r"><button class="go"></button><button class="re">Reset</button></div></div>`;
    document.documentElement.append(host);
    const w = sh.querySelector('.w');
    sh.querySelector('.x').onclick = e => { e.stopPropagation(); c.visible = false; store.set({ clock: c }); };
    sh.querySelector('.go').onclick = e => {
      e.stopPropagation();
      if (c.mode === 'timer' && elapsed() >= c.dur) c.acc = 0;
      if (c.running) { c.acc = elapsed(); c.running = false; } else { c.since = Date.now(); c.running = true; }
      save(); paint();
    };
    sh.querySelector('.re').onclick = e => { e.stopPropagation(); c.running = false; c.acc = 0; save(); paint(); };
    // drag anywhere on the card except its buttons; position is kept as a fraction of the window, for every tab
    let start = null;
    w.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const r = w.getBoundingClientRect();
      start = [e.clientX - r.left, e.clientY - r.top];
      w.setPointerCapture(e.pointerId); w.classList.add('drag');
    });
    w.addEventListener('pointermove', e => {
      if (!start) return;
      const x = Math.min(Math.max(8, e.clientX - start[0]), innerWidth - w.offsetWidth - 8);
      const y = Math.min(Math.max(8, e.clientY - start[1]), innerHeight - w.offsetHeight - 8);
      w.style.left = `${x}px`; w.style.top = `${y}px`;
    });
    w.addEventListener('pointerup', () => {
      if (!start) return;
      start = null; w.classList.remove('drag');
      pos = { x: parseFloat(w.style.left) / innerWidth, y: parseFloat(w.style.top) / innerHeight };
      store.set({ clockPos: pos });
    });
    place();
    timer = setInterval(paint, 250);
  }

  function place() {
    const w = sh?.querySelector('.w');
    if (!w) return;
    w.style.left = `${Math.min(pos.x * innerWidth, innerWidth - 220)}px`;
    w.style.top = `${Math.min(pos.y * innerHeight, innerHeight - 120)}px`;
  }

  function paint() {
    if (!sh || !c) return;
    const left = c.dur - elapsed(), done = c.mode === 'timer' && left <= 0;
    sh.querySelector('.k').textContent = done ? "Time's up" : c.mode === 'timer' ? `Timer · ${Math.round(c.dur / 60000)} min` : 'Stopwatch';
    sh.querySelector('.t').textContent = c.mode === 'timer' ? fmt(left) : fmt(elapsed());
    sh.querySelector('.t').classList.toggle('done', done);
    sh.querySelector('.go').textContent = c.running && !done ? 'Pause' : done ? 'Again' : elapsed() ? 'Resume' : 'Start';
  }

  function sync() {
    const show = !!c?.visible;
    if (show && !host) build();
    if (!show && host) { clearInterval(timer); host.remove(); host = sh = null; }
    paint();
  }

  store.get(['clock', 'clockPos']).then(s => { c = s.clock || null; if (s.clockPos) pos = s.clockPos; sync(); });
  chrome.storage.onChanged.addListener(ch => {
    if (ch.clock) { c = ch.clock.newValue || null; sync(); }
    if (ch.clockPos) { pos = ch.clockPos.newValue; place(); }
  });
  addEventListener('resize', place);
})();
