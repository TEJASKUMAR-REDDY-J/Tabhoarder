// Measures, on this page: vertical scroll distance (CSS px, inner feeds included), the fastest one-second
// flick, active time, and nonstop "autopilot" streaks (scrolling with no clicks and no reading pauses).
// Memory: when you stop on a block (4 s) or scroll back up to re-read it (1.5 s), that block is sent to the
// background worker to be remembered. Blocks you fly past are never captured.
(() => {
  // Injected by the manifest on page load AND into already-open tabs when the extension is installed/reloaded.
  // Run once per page: skip if a live copy is already here (a copy orphaned by a reload has no runtime id).
  if (globalThis.__scrollmeter?.()) return;
  globalThis.__scrollmeter = () => !!chrome.runtime?.id;
  const IDLE_MS = 30000;       // no input for 30 s = not active (unless a video is playing)
  const STREAK_GAP_MS = 45000; // a 45 s break ends an autopilot streak
  const DWELL = 4000, REREAD = 1500, STILL = 1200, PAUSE = 2500; // ms
  const TOP = window === window.top; // iframes report distance only; time, streaks, capture and toasts live in the top frame
  const CAPTURE = TOP && !chrome.extension?.inIncognitoContext;
  let pending = 0, secPx = 0, wheelPx = 0, secWheel = 0, peak = 0, activeMs = 0, tick = 0;
  let lastInput = Date.now(), lastScroll = 0, lastMove = 0, streakStart = 0, zombieAt = 3, upRun = 0, rereadUntil = 0;
  const last = new WeakMap();
  const root = () => document.scrollingElement || document.documentElement;
  const nextZombie = z => (z < 6 ? 6 : z < 10 ? 10 : z + 10); // 3 min: grey out, 6: offer to stop, 10+: toast
  const resetStreak = () => { streakStart = Date.now(); zombieAt = 3; unbreak(); };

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
    upRun = y < prev ? upRun + d : 0; // scrolling back up 300+ px = re-reading something
    const now = Date.now();
    if (upRun > 300) rereadUntil = now + 15000;
    lastInput = lastMove = now;
    if (now - lastScroll > STREAK_GAP_MS) resetStreak();
    lastScroll = now;
  }, { capture: true, passive: true });

  const touch = () => { lastInput = Date.now(); };
  addEventListener('mousemove', touch, { passive: true });
  // ponytail: wheel distance is the fallback for pages that "scroll" with JS transforms (no scroll events);
  // used only when nothing scrolled natively in the same 3 s window. Touch/keys on such pages stay uncounted.
  addEventListener('wheel', e => {
    touch();
    lastMove = Date.now();
    const d = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
    wheelPx += d;
    secWheel += d;
  }, { capture: true, passive: true });
  // a click or key press is a deliberate action, so it breaks an autopilot streak
  const deliberate = () => { touch(); resetStreak(); };
  addEventListener('pointerdown', deliberate, { passive: true });
  addEventListener('keydown', e => { if (!e.key.startsWith('Arrow') && !['PageDown', 'PageUp', ' ', 'j', 'k'].includes(e.key)) deliberate(); else { touch(); lastMove = Date.now(); } }, { passive: true });

  if (root()) last.set(root(), root().scrollTop);
  // When the pointer enters an element, note the start position of the scroll containers under it,
  // so the very first scroll inside a new inner feed counts too.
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

  // ---- attention-gated capture ----
  const VISUAL = 'img,svg,canvas,video';
  const TEXT = 'p,li,pre,blockquote,h1,h2,h3,h4,td,dd,figcaption,article,[role=article]';
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const isVisual = el => el.matches(VISUAL);
  const privateField = el => el.closest('input,textarea,select,[contenteditable=""],[contenteditable=true],form:has(input[type=password])');
  let cur, curSince = 0, curId = null, reported = 0;
  const capturedId = new WeakMap();

  // What is the person looking at? A big picture/chart on screen wins; otherwise the text at the reading line.
  function focusBlock() {
    const vw = innerWidth, vh = innerHeight;
    let best = null, bestA = vw * vh * 0.12;
    for (const e of document.querySelectorAll(VISUAL)) {
      const r = e.getBoundingClientRect();
      if (r.width < 120 || r.height < 80) continue;
      const a = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      if (a > bestA) { best = e; bestA = a; }
    }
    if (best) return best;
    for (const fy of [0.4, 0.3, 0.5, 0.6]) for (const fx of [0.5, 0.35, 0.65]) {
      const e = document.elementFromPoint(vw * fx, vh * fy);
      if (!e || privateField(e)) continue;
      let b = e.closest(TEXT);
      // apps built from <div>s: climb to the first ancestor holding a readable amount of text
      if (!b) for (let n = e; n && n !== document.body; n = n.parentElement) { const l = norm(n.innerText).length; if (l >= 80 && l < 3000) { b = n; break; } }
      if (!b || norm(b.innerText).length < 40) continue;
      const post = b.closest('article,[role=article]'); // a tweet/post is one memory, not one line of it
      return post && norm(post.innerText).length < 2000 ? post : b;
    }
    return null;
  }

  function blockText(el) {
    if (isVisual(el)) {
      const fig = el.closest('figure');
      let h = el; for (let i = 0; i < 6 && h; i++) { const prev = h.previousElementSibling; if (prev?.matches('h1,h2,h3,h4')) break; h = prev || h.parentElement; }
      return norm([el.getAttribute('alt'), el.getAttribute('title'), el.getAttribute('aria-label'), fig?.querySelector('figcaption')?.innerText,
        h?.previousElementSibling?.matches('h1,h2,h3,h4') ? h.previousElementSibling.innerText : ''].filter(Boolean).join(' · ')).slice(0, 600);
    }
    let out = norm(el.innerText);
    for (let n = el.nextElementSibling; n && out.length < 1500; n = n.nextElementSibling) out += `\n${norm(n.innerText)}`;
    return out.slice(0, 1800);
  }

  function capture(el, now, held, spot = false) {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    capturedId.set(el, id);
    const r = el.getBoundingClientRect(), vis = isVisual(el) && !spot;
    const clip = { x: Math.max(0, r.left), y: Math.max(0, r.top), w: Math.min(r.right, innerWidth) - Math.max(0, r.left), h: Math.min(r.bottom, innerHeight) - Math.max(0, r.top), vw: innerWidth };
    send({
      type: 'capture', id, spot, url: location.href, title: document.title, y: Math.round(scrollY + r.top), dwellMs: held, reread: now < rereadUntil,
      text: blockText(el), anchor: { text: vis ? '' : norm(el.innerText).slice(0, 100), src: vis ? el.currentSrc || el.src || '' : '' },
      rect: vis && clip.w > 0 && clip.h > 0 ? clip : null,
    });
    return id;
  }

  function leave(now) {
    if (cur && curId && now - curSince - reported > 1000) send({ type: 'dwell', id: curId, ms: now - curSince - reported });
    cur = undefined; curId = null; reported = 0;
  }

  function watch(now) {
    if (now - lastMove < STILL) return leave(now);
    if (cur === undefined) { // picked once per still moment
      cur = focusBlock(); curSince = now - STILL;
      curId = cur ? capturedId.get(cur) || null : null; reported = 0;
    }
    const held = now - curSince;
    if (held >= PAUSE && held < PAUSE + 1000) resetStreak(); // a real reading pause: not autopilot
    if (cur && !curId && held >= (now < rereadUntil ? REREAD : DWELL)) { curId = capture(cur, now, held); reported = held; }
  }

  const timer = setInterval(() => {
    const now = Date.now();
    peak = Math.max(peak, secPx || secWheel); // px scrolled in the last second
    secPx = 0; secWheel = 0;
    const focused = !document.hidden && document.hasFocus();
    if (TOP && focused && (now - lastInput < IDLE_MS || videoPlaying())) activeMs += 1000;
    if (CAPTURE && focused) watch(now); else if (cur !== undefined) leave(now);
    if (TOP && lastScroll && now - lastScroll < STREAK_GAP_MS && (now - streakStart) / 60000 >= zombieAt) {
      send({ type: 'zombie', min: zombieAt }); // background decides if this site counts (social/video only)
      zombieAt = nextZombie(zombieAt);
    }
    if (++tick % 3 === 0) flush();
  }, 1000);
  addEventListener('pagehide', () => { flush(); leave(Date.now()); });
  document.addEventListener('visibilitychange', () => document.hidden && flush());

  // the desk (side panel) follows what you select, so tools always work on the current selection
  if (TOP) {
    let selTimer, lastSel = '';
    document.addEventListener('selectionchange', () => {
      clearTimeout(selTimer);
      selTimer = setTimeout(() => {
        const t = String(getSelection()).trim();
        if (t !== lastSel) { lastSel = t; send({ type: 'selection', text: t.slice(0, 40000) }); }
      }, 300);
    });
  }

  chrome.runtime.onMessage.addListener(msg => {
    if (!TOP) return;
    if (msg?.type === 'toast') toast(msg.title, msg.text);
    else if (msg?.type === 'teleport') teleport(msg);
    else if (msg?.type === 'dejavu') dejavu(msg.items);
    else if (msg?.type === 'breaker') breaker(msg.level);
  });

  // ---- teleport back: find the exact paragraph / picture again, scroll to it, flash it ----
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function findAnchor({ text, src }) {
    if (src) return [...document.querySelectorAll('img,video')].find(i => i.currentSrc === src || i.src === src);
    const key = norm(text).slice(0, 60);
    if (!key) return null;
    const hits = [...document.querySelectorAll(TEXT)].filter(e => norm(e.innerText).includes(key));
    if (hits.length) return hits.sort((a, b) => a.innerText.length - b.innerText.length)[0];
    // ponytail: window.find is old but native; it locates text inside any <div> soup
    getSelection().removeAllRanges();
    if (window.find(key.slice(0, 40), false, false, true)) {
      const n = getSelection().anchorNode; getSelection().removeAllRanges();
      return n?.nodeType === 3 ? n.parentElement : n;
    }
    return null;
  }
  async function teleport({ anchor = {}, y = 0, title = '' }) {
    lastMove = Date.now() + 5000; // don't capture whatever flashes by while we jump
    let el = null;
    for (let i = 0; i < 8 && !el; i++) { el = findAnchor(anchor); if (!el) await sleep(600); } // wait for lazy pages
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: document.hidden ? 'instant' : 'smooth' }); // hidden tabs don't animate
      const { outline, outlineOffset, transition } = el.style;
      Object.assign(el.style, { outline: '3px solid #e2725b', outlineOffset: '6px', transition: 'outline-color 1s' });
      setTimeout(() => { el.style.outlineColor = 'transparent'; }, 2200);
      setTimeout(() => Object.assign(el.style, { outline, outlineOffset, transition }), 3400);
    } else scrollTo({ top: Math.max(0, y - innerHeight * 0.3), behavior: document.hidden ? 'instant' : 'smooth' });
  }

  // @font-face is ignored inside shadow DOM; FontFace objects on the document are visible to it.
  let fontsAdded = false;
  function loadFonts() {
    if (fontsAdded) return;
    fontsAdded = true;
    const url = f => `url(${chrome.runtime.getURL(`fonts/${f}`)})`;
    for (const f of [new FontFace('SMSerif', url('Playfair.ttf'), { weight: '400 900' }), new FontFace('SMSans', url('SourceSerif.ttf'), { weight: '200 900' }), new FontFace('SMMono', url('PlexMono.ttf'))]) {
      document.fonts.add(f);
      f.load().catch(() => {});
    }
  }
  const CARD = `font:13.5px/1.45 SMSans,Georgia,serif;background:#f7f3ea;color:#161512;border:1px solid #161512;border-radius:0!important;box-shadow:4px 4px 0 #161512`;
  function shadowHost(css, html) {
    const host = document.createElement('div');
    host.dataset.scrollmeter = '';
    const shadow = host.attachShadow({ mode: 'closed' }); // page CSS can't touch it
    loadFonts();
    shadow.innerHTML = `<style>${css}
      b{display:block;font:500 10px SMMono,"Courier New",monospace;letter-spacing:.14em;color:#b3261e;margin-bottom:3px}
      i{display:block;font:800 19px/1.15 SMSerif,Georgia,serif;font-style:normal;margin-bottom:3px}
      span{color:#5d584e} button{font:500 10.5px SMMono,"Courier New",monospace;letter-spacing:.08em;text-transform:uppercase;border-radius:0;height:30px;padding:0 12px;cursor:pointer;border:1px solid #161512;background:transparent;color:#161512}
      button:hover,button.p{background:#161512;color:#f7f3ea}
      @keyframes in{from{transform:translateY(24px) scale(.94);opacity:0}}</style>${html}`;
    document.documentElement.append(host);
    return [host, shadow];
  }

  // One small note at a time, bottom-right, gone in a few seconds. The note itself ignores the mouse
  // (clicks fall through to the page), so a stray click can never take you anywhere. Only its labelled
  // buttons do something.
  let current = null;
  function toast(title, [emoji, head, body], actions = [], ms = 5000) {
    current?.remove();
    const [host, sh] = shadowHost(`:host{pointer-events:none}
      .t{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:290px;padding:12px 14px 12px 50px;${CARD};
        opacity:.97;animation:in .35s ease-out;transition:opacity .4s}
      .t.out{opacity:0}
      .e{position:absolute;left:12px;top:12px;width:28px;height:28px;border:1px solid #161512;display:grid;place-items:center;font-size:15px}
      i{font-size:17px} span{font-size:12.5px}
      .r{display:flex;gap:6px;margin-top:9px} .r:empty{display:none}
      button{pointer-events:auto;height:28px;padding:0 12px;font-size:12px}`,
      `<div class="t" role="status"><div class="e"></div><b></b><i></i><span></span><div class="r"></div></div>`);
    host.style.pointerEvents = 'none';
    current = host;
    sh.querySelector('.e').textContent = emoji;
    sh.querySelector('b').textContent = title;
    sh.querySelector('i').textContent = head;
    sh.querySelector('span').textContent = body;
    const close = () => { sh.querySelector('.t').classList.add('out'); setTimeout(() => host.remove(), 400); if (current === host) current = null; };
    for (const [label, fn, primary] of actions) {
      const btn = Object.assign(document.createElement('button'), { textContent: label, className: primary ? 'p' : '' });
      btn.onclick = e => { e.stopPropagation(); fn(sh); };
      sh.querySelector('.r').append(btn);
    }
    const timer = setTimeout(close, ms);
    return { close: () => { clearTimeout(timer); close(); }, sh };
  }

  // "You've read something like this before": shown once per page. "Open" loads the earlier spot in a
  // background tab, so the page you're on never changes under you.
  let dejaShown = false;
  function dejavu(items = []) {
    const it = items[0];
    if (!it || dejaShown) return;
    dejaShown = true;
    toast(it.relation === 'contradicts' ? 'CONTRADICTS EARLIER READ' : 'SEEN BEFORE', ['↺', it.title, `${it.when} · ${it.host}`],
      [['Open in background ↗', s2 => { send({ type: 'teleport', id: it.id, background: true }); s2.querySelector('span').textContent = 'Opened in a background tab, at that exact spot.'; }]], 9000);
  }

  // ---- circuit breaker for autopilot feeds: grey the page, then a gentle offer to bookmark your place ----
  let grey = null, prompt = null;
  function unbreak() { grey?.remove(); grey = null; prompt?.close(); prompt = null; }
  function breaker(level) {
    if (level >= 1 && !grey) {
      grey = document.createElement('style');
      grey.textContent = 'html{filter:saturate(.35)!important;transition:filter 2s}';
      document.documentElement.append(grey);
    }
    if (level >= 2 && !prompt) {
      prompt = toast('AUTOPILOT DETECTED', ['🧟', 'Six minutes, zero pauses.', 'Nothing has held your attention. Click anywhere to snap out of it.'],
        [['Save my place', s2 => { capture(focusBlock() || document.body, Date.now(), 0, true); s2.querySelector('span').textContent = 'Saved. It is in your vault under Spots.'; }]], 12000);
    }
  }
})();
