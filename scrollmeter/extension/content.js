// Measures, on this page: vertical scroll distance (CSS px, inner feeds included), the fastest one-second
// flick, active time, and nonstop "autopilot" scrolling streaks. Reports numbers to the background worker
// every 3 s. No page content ever leaves the page.
(() => {
  const IDLE_MS = 30000;       // no input for 30 s = not active (unless a video is playing)
  const STREAK_GAP_MS = 45000; // a 45 s pause ends an autopilot streak
  const TOP = window === window.top; // iframes report distance only; time, streaks and toasts live in the top frame
  let pending = 0, secPx = 0, wheelPx = 0, secWheel = 0, peak = 0, activeMs = 0, tick = 0;
  let lastInput = Date.now(), lastScroll = 0, streakStart = 0, zombieAt = 10;
  const last = new WeakMap();
  const root = () => document.scrollingElement || document.documentElement;

  // passive listeners never block scrolling, so the page stays exactly as fast as before
  addEventListener('scroll', e => {
    const el = e.target === document ? root() : e.target;
    if (!(el instanceof Element)) return;
    const y = el.scrollTop, prev = last.get(el);
    last.set(el, y);
    if (prev === undefined) return;
    const d = Math.abs(y - prev);
    if (!d) return;
    pending += d;
    secPx += d;
    const now = Date.now();
    lastInput = now;
    if (now - lastScroll > STREAK_GAP_MS) { streakStart = now; zombieAt = 10; }
    lastScroll = now;
  }, { capture: true, passive: true });

  const touch = () => { lastInput = Date.now(); };
  addEventListener('mousemove', touch, { passive: true });
  // ponytail: wheel distance is the fallback for pages that "scroll" with JS transforms (no scroll events);
  // used only when nothing scrolled natively in the same 3 s window. Touch/keys on such pages stay uncounted.
  addEventListener('wheel', e => {
    touch();
    const d = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
    wheelPx += d;
    secWheel += d;
  }, { capture: true, passive: true });
  // a click or key press is a deliberate action, so it breaks an autopilot streak
  const deliberate = () => { touch(); streakStart = Date.now(); zombieAt = 10; };
  addEventListener('pointerdown', deliberate, { passive: true });
  addEventListener('keydown', e => { if (!e.key.startsWith('Arrow') && !['PageDown', 'PageUp', ' ', 'j', 'k'].includes(e.key)) deliberate(); else touch(); }, { passive: true });

  if (root()) last.set(root(), root().scrollTop);
  // When the pointer (mouse or finger) enters an element, note the start position of the scroll containers
  // under it, so the very first scroll inside a new inner feed counts too. (Passive wheel events arrive
  // after the compositor already scrolled, so they are too late for this.)
  addEventListener('pointerover', e => {
    for (let n = e.target; n instanceof Element; n = n.parentElement) if (!last.has(n) && n.scrollHeight > n.clientHeight) last.set(n, n.scrollTop);
  }, { capture: true, passive: true });

  const videoPlaying = () => [...document.querySelectorAll('video')].some(v => !v.paused && !v.ended && v.readyState > 2);

  function send(msg) {
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      clearInterval(timer); // extension was reloaded; this old script is orphaned
    }
  }

  function flush() {
    const px = pending >= 1 ? pending : wheelPx;
    if (px < 1 && activeMs < 1000) return;
    send({ type: 'scroll', px, peak: Math.max(peak, secPx || secWheel), ms: activeMs });
    pending = 0; wheelPx = 0; peak = 0; activeMs = 0;
  }

  const timer = setInterval(() => {
    const now = Date.now();
    peak = Math.max(peak, secPx || secWheel); // px scrolled in the last second
    secPx = 0; secWheel = 0;
    if (TOP && !document.hidden && document.hasFocus() && (now - lastInput < IDLE_MS || videoPlaying())) activeMs += 1000;
    if (TOP && lastScroll && now - lastScroll < STREAK_GAP_MS && (now - streakStart) / 60000 >= zombieAt) {
      send({ type: 'zombie', min: zombieAt }); // background decides if this site counts (social/video only)
      zombieAt += 10;
    }
    if (++tick % 3 === 0) flush();
  }, 1000);
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => document.hidden && flush());

  chrome.runtime.onMessage.addListener(msg => { if (msg?.type === 'toast') toast(msg.title, msg.text); });

  // @font-face is ignored inside shadow DOM; FontFace objects on the document are visible to it.
  let fontsAdded = false;
  function loadFonts() {
    if (fontsAdded) return;
    fontsAdded = true;
    const url = f => `url(${chrome.runtime.getURL(`fonts/${f}`)})`;
    for (const f of [new FontFace('SMSerif', url('InstrumentSerif-Regular.ttf')), new FontFace('SMSans', url('Geist.ttf'), { weight: '100 900' })]) {
      document.fonts.add(f);
      f.load().catch(() => {});
    }
  }

  function toast(title, text) {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' }); // page CSS can't touch it
    loadFonts();
    shadow.innerHTML = `<style>
      .t{position:fixed;right:24px;bottom:24px;z-index:2147483647;width:330px;padding:16px 18px 16px 62px;
        background:#151513;color:#ece8df;border:1px solid #2c2b27;border-radius:20px;font:13.5px/1.45 SMSans,system-ui,sans-serif;
        box-shadow:0 18px 50px rgba(0,0,0,.45);animation:in .5s cubic-bezier(.2,1.3,.4,1)}
      .e{position:absolute;left:16px;top:16px;width:34px;height:34px;border-radius:12px;background:#24221e;display:grid;place-items:center;font-size:19px}
      b{display:block;font:500 10.5px SMSans,system-ui;letter-spacing:.14em;color:#d9705c;margin-bottom:2px}
      i{display:block;font:22px/1.15 SMSerif,Georgia,serif;font-style:normal;margin-bottom:3px}
      span{color:#a9a49a}
      @keyframes in{from{transform:translateY(24px) scale(.94);opacity:0}}
    </style><div class="t" role="status"><div class="e"></div><b></b><i></i><span></span></div>`;
    const [emoji, head, body] = text;
    shadow.querySelector('.e').textContent = emoji;
    shadow.querySelector('b').textContent = title;
    shadow.querySelector('i').textContent = head;
    shadow.querySelector('span').textContent = body;
    document.documentElement.append(host);
    setTimeout(() => host.remove(), 8000);
  }
})();
