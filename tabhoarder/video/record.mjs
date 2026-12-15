// Records real TabHoarder demo footage for the product film.
// Launches a dedicated Chrome (its own profile, kept in video/.rec-profile so your Gemini key stays), loads the
// extension, opens two windows (the page, and the desk as a panel), drives real Wikipedia pages and records
// both viewports with the DevTools screencast. Every scripted mouse move/click/type is logged so the film can
// draw a smooth cursor in post.
//   node video/record.mjs [scene ...]       (no args = all scenes)   frames -> video/rec/<scene>/
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, rmSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, 'video', 'rec');
const PROFILE = path.join(ROOT, 'video', '.rec-profile');
const LOG = path.join(ROOT, 'video', 'record.log');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(existsSync);
const PAGE = { w: 1280, h: 800 }, DESK = { w: 400, h: 800 }, DSF = 1.5; // CSS px; frames are DSF× larger
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => { const s = a.join(' '); console.log(s); appendFileSync(LOG, `${new Date().toISOString().slice(11, 19)} ${s}\n`); };
writeFileSync(LOG, '');

const chrome = spawn(CHROME, [`--user-data-dir=${PROFILE}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  '--no-first-run', '--no-default-browser-check', '--disable-features=CalculateNativeWinOcclusion,Translate', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding', '--hide-crash-restore-bubble', '--window-position=0,0', '--window-size=1300,900', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let seq = 0, buf = '';
const pending = new Map(), listeners = [];
chrome.stdio[4].on('data', chunk => {
  buf += chunk.toString('utf8');
  let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(`${p.method}: ${m.error.message}`)) : p.res(m.result); }
    else for (const l of listeners) l(m);
  }
});
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, { res, rej, method });
  chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
});
const evaluate = async (s, expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const attach = async targetId => (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
const waitFor = async (fn, what, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) { try { if (await fn()) return; } catch {} } throw new Error(`timed out: ${what}`); };
process.on('unhandledRejection', e => { log('FAILED:', e.message); chrome.kill(); process.exit(1); });

async function setup(s, { w, h }) {
  await send('Page.enable', {}, s); await send('Runtime.enable', {}, s);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }, s);
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: DSF, mobile: false }, s);
}
async function newWindow(url, size, left) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true });
  const s = await attach(targetId);
  const { windowId } = await send('Browser.getWindowForTarget', { targetId });
  await send('Browser.setWindowBounds', { windowId, bounds: { left, top: 0, width: size.w + 16, height: size.h + 90 } }).catch(() => {});
  await setup(s, size);
  if (url) await send('Page.navigate', { url }, s);
  return { s, targetId };
}

// ---------- recording ----------
let rec = null; // { dir, t0, frames: {page:[], desk:[]}, events: [] }
const now = () => (rec ? Date.now() - rec.t0 : 0);
const ev = (e) => rec && rec.events.push({ t: now(), ...e });
listeners.push(m => {
  if (m.method !== 'Page.screencastFrame' || !rec) return;
  const who = m.sessionId === win.page.s ? 'page' : m.sessionId === win.desk.s ? 'desk' : null;
  send('Page.screencastFrameAck', { sessionId: m.params.sessionId }, m.sessionId).catch(() => {});
  if (!who) return;
  const n = rec.frames[who].length, f = `${who}_${String(n).padStart(5, '0')}.jpg`;
  writeFileSync(path.join(rec.dir, f), Buffer.from(m.params.data, 'base64'));
  rec.frames[who].push({ t: now(), f, sx: m.params.metadata.scrollOffsetY || 0 });
});
async function startRec(name) {
  const dir = path.join(OUT, name);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  rec = { name, dir, t0: Date.now(), frames: { page: [], desk: [] }, events: [] };
  for (const [who, size] of [['page', PAGE], ['desk', DESK]])
    await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: size.w * DSF, maxHeight: size.h * DSF, everyNthFrame: 1 }, win[who].s);
  await sleep(600);
  log(`● rec ${name}`);
}
async function stopRec(extra = {}) {
  await sleep(700);
  for (const who of ['page', 'desk']) await send('Page.stopScreencast', {}, win[who].s).catch(() => {});
  writeFileSync(path.join(rec.dir, 'timeline.json'), JSON.stringify({ name: rec.name, duration: now(), page: PAGE, desk: DESK, dsf: DSF, ...rec.frames, events: rec.events, ...extra }, null, 1));
  log(`■ ${rec.name}: ${(now() / 1000).toFixed(1)} s, ${rec.frames.page.length}+${rec.frames.desk.length} frames, ${rec.events.length} events`);
  rec = null;
}

// ---------- human-ish input (logged) ----------
const cursor = { page: [PAGE.w / 2, PAGE.h / 2], desk: [DESK.w / 2, DESK.h / 2] };
async function move(who, x, y, ms = 650) {
  const [x0, y0] = cursor[who], steps = Math.max(8, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps, e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2; // ease in-out
    const px = x0 + (x - x0) * e, py = y0 + (y - y0) * e;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, buttons: cursor.down ? 1 : 0, button: cursor.down ? 'left' : 'none' }, win[who].s);
    ev({ k: 'move', who, x: px, y: py });
    await sleep(16);
  }
  cursor[who] = [x, y];
}
async function click(who, x, y) {
  await move(who, x, y);
  await sleep(120);
  ev({ k: 'click', who, x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, win[who].s);
  await sleep(70);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }, win[who].s);
  await sleep(250);
}
async function drag(who, [x1, y1], [x2, y2], ms = 1100) {
  await move(who, x1, y1); await sleep(150);
  ev({ k: 'down', who, x: x1, y: y1 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 }, win[who].s);
  cursor.down = true; await move(who, x2, y2, ms); cursor.down = false;
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 }, win[who].s);
  ev({ k: 'up', who, x: x2, y: y2 });
  await sleep(300);
}
async function wheel(who, total, step = 90) {
  const [x, y] = cursor[who];
  for (let d = 0; d < Math.abs(total); d += step) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: Math.sign(total) * step }, win[who].s);
    ev({ k: 'wheel', who, x, y });
    await sleep(45);
  }
  await sleep(400);
}
async function type(who, text, cps = 14) {
  ev({ k: 'type', who, text });
  for (const ch of text) { await send('Input.insertText', { text: ch }, win[who].s); await sleep(1000 / cps + Math.random() * 40); }
}
async function key(who, k) {
  ev({ k: 'key', who, key: k });
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: k === 'Enter' ? 13 : k === 'Escape' ? 27 : 0 }, win[who].s);
}
// centre of an element in the desk/page, found by a JS expression returning an Element
const centre = async (who, js) => evaluate(win[who].s, `(() => { const e = ${js}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
const deskTool = name => `[...document.querySelectorAll('.tool')].find(b => b.querySelector('b').textContent === ${JSON.stringify(name)})`;
const deskBtn = label => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)} && b.offsetParent)`;
async function clickDesk(js, what) {
  await waitFor(async () => !!(await centre('desk', js)), what, 30000);
  const [x, y] = await centre('desk', js);
  await click('desk', x, y);
}
const storyDone = () => waitFor(async () => evaluate(win.desk.s, `!!document.querySelector('.story .bar') && !document.querySelector('.streaming')`), 'story', 90000);
const deskBack = () => clickDesk(`document.querySelector('.back')`, 'back');
async function deskScroll(px) { // smooth scroll the desk to show the whole story
  const [x, y] = [DESK.w / 2, DESK.h * 0.6];
  await move('desk', x, y, 500);
  await wheel('desk', px, 60);
}

// ---------- page helpers ----------
async function go(url) {
  await send('Page.navigate', { url }, win.page.s);
  await waitFor(() => evaluate(win.page.s, `document.readyState === 'complete'`), 'load ' + url, 45000);
  await evaluate(win.page.s, `document.querySelectorAll('.mw-cookiewarning-container,.cdx-dialog-backdrop,#siteNotice').forEach(e => e.remove())`).catch(() => {});
  await sleep(900);
}
const tabIdOf = async urlPart => evaluate(sw, `chrome.tabs.query({}).then(ts => ts.find(t => t.url.includes(${JSON.stringify(urlPart)}))?.id)`);
async function pointDesk(urlPart) {
  const id = await tabIdOf(urlPart);
  await send('Page.navigate', { url: `chrome-extension://${EXT}/sidepanel.html?tab=${id}` }, win.desk.s);
  await waitFor(() => evaluate(win.desk.s, `document.getElementById('sTitle')?.textContent.length > 3 && !document.getElementById('sTitle').textContent.startsWith('Reading')`), 'desk ready');
  await sleep(500);
}
// a paragraph containing `phrase`: bring it to y≈0.38 of the viewport by wheel scrolling, return its rect
async function bringIntoView(phrase, frac = 0.38) {
  const top = await evaluate(win.page.s, `(() => { const p = [...document.querySelectorAll('#mw-content-text p')].find(p => p.textContent.includes(${JSON.stringify(phrase)})); return p ? p.getBoundingClientRect().top : null; })()`);
  if (top == null) throw new Error('phrase not found: ' + phrase);
  await move('page', PAGE.w * 0.55, PAGE.h * 0.5, 500);
  await wheel('page', top - PAGE.h * frac, 100);
}
// select from the start of the paragraph containing `phrase` to the end of its Nth sentence, with a real mouse drag
async function selectSentences(phrase, n = 2) {
  const pts = await evaluate(win.page.s, `(() => {
    const p = [...document.querySelectorAll('#mw-content-text p')].find(p => p.textContent.includes(${JSON.stringify(phrase)}));
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let nodes = [], n; while ((n = walker.nextNode())) nodes.push(n);
    const text = nodes.map(x => x.nodeValue).join(''); let end = 0, count = 0;
    for (let i = 0; i < text.length; i++) if (/[.!?]/.test(text[i]) && /\\s/.test(text[i + 1] || ' ') && !/\\d/.test(text[i - 1] || '')) { if (++count === ${n}) { end = i + 1; break; } }
    if (!end) end = text.length;
    const at = off => { for (const x of nodes) { if (off <= x.nodeValue.length) return [x, off]; off -= x.nodeValue.length; } return [nodes.at(-1), nodes.at(-1).nodeValue.length]; };
    const r = document.createRange(); const [a, ao] = at(0); r.setStart(a, ao); r.setEnd(a, Math.min(ao + 1, a.nodeValue.length));
    const s = r.getBoundingClientRect(); const [b, bo] = at(end); r.setStart(b, Math.max(0, bo - 1)); r.setEnd(b, bo);
    const e = r.getBoundingClientRect(); return [[s.left + 1, s.top + s.height / 2], [e.right, e.top + e.height / 2]];
  })()`);
  await drag('page', pts[0], pts[1], 1500);
}

// ---------- scenes ----------
const W = 'https://en.wikipedia.org/wiki/';
const SCENES = {
  async summary() { // open the desk on a long article; Summarise streams in
    await go(W + 'James_Webb_Space_Telescope'); await pointDesk('James_Webb_Space_Telescope');
    await startRec('summary');
    await move('page', 700, 420, 800); await wheel('page', 500); await sleep(800); await wheel('page', -500); await sleep(500);
    await clickDesk(`document.querySelector('[data-k=page]')`, 'page');
    await sleep(600);
    await clickDesk(deskTool('Summarise'), 'summarise'); await storyDone(); await sleep(1200);
    await deskScroll(350); await sleep(1500);
    await stopRec();
    await deskBack();
  },
  async explain() { // select a passage on the page -> desk follows -> Explain Simply
    await startRec('explain');
    await bringIntoView('sunshield'); await sleep(700);
    await selectSentences('sunshield', 2); await sleep(1400);
    await clickDesk(deskTool('Explain Simply'), 'explain'); await storyDone(); await sleep(1500);
    await deskScroll(300); await sleep(1500);
    await stopRec(); await deskBack();
  },
  async translate() {
    await startRec('translate');
    await clickDesk(deskTool('Translate'), 'translate');
    await sleep(500);
    await evaluate(win.desk.s, `(() => { const s = document.querySelector('.story select'); s.value = 'Hindi'; })()`);
    await clickDesk(deskBtn('Run'), 'run'); await storyDone(); await sleep(2200);
    await stopRec(); await deskBack();
  },
  async ask() {
    await startRec('ask');
    await evaluate(win.page.s, `getSelection().removeAllRanges()`); await sleep(800);
    await clickDesk(`document.querySelector('[data-k=page]')`, 'page'); await sleep(400);
    await clickDesk(deskTool('Ask About It'), 'ask'); await sleep(400);
    await type('desk', 'How far from Earth does it orbit, and why there?');
    await sleep(300); await key('desk', 'Enter'); await storyDone(); await sleep(2500);
    await stopRec(); await deskBack();
  },
  async block() { // pick the infobox -> Table to CSV (instant), then Extract to Table on it
    await startRec('block');
    await move('page', 700, 300, 500); await wheel('page', -6000, 300); await sleep(600);
    await clickDesk(`document.querySelector('[data-k=block]')`, 'block'); await sleep(900);
    const c = await centre('page', `document.querySelector('.infobox')`);
    await move('page', c[0] - 40, 260, 900); await sleep(500);
    await key('page', 'ArrowUp'); await sleep(250);
    const box = await evaluate(win.page.s, `(() => { const r = document.querySelector('.infobox').getBoundingClientRect(); return [r.left + 30, Math.max(r.top + 20, 120)]; })()`);
    await move('page', box[0], box[1], 600); await sleep(600);
    await click('page', box[0], box[1]); await sleep(1500);
    await clickDesk(deskTool('Table to CSV'), 'csv'); await sleep(2400);
    await deskScroll(400); await sleep(1500);
    await stopRec(); await deskBack();
  },
  async picture() { // drag an area over a diagram -> Read the Picture
    await go(W + 'James_Webb_Space_Telescope'); await pointDesk('James_Webb_Space_Telescope');
    await startRec('picture');
    const img = await evaluate(win.page.s, `(() => { const ok = i => !i.closest('.infobox') && i.getBoundingClientRect().width > 220 && i.getBoundingClientRect().height > 160;
      const im = [...document.querySelectorAll('#mw-content-text figure img, #mw-content-text .thumb img')].filter(ok);
      return (im.find(i => /mirror|orbit|L2|lagrang|sunshield|diagram/i.test(i.src + i.alt)) || im[0])?.src || null; })()`);
    log('picture img', img);
    await evaluate(win.page.s, `(() => { const im = [...document.querySelectorAll('#mw-content-text img')].find(i => i.src === ${JSON.stringify(img)}); window.__pic = im; })()`);
    const top = await evaluate(win.page.s, `window.__pic.getBoundingClientRect().top`);
    await move('page', 640, 400, 500); await wheel('page', top - 180, 120); await sleep(800);
    await clickDesk(`document.querySelector('[data-k=region]')`, 'region'); await sleep(900);
    const r = await evaluate(win.page.s, `(() => { const r = window.__pic.closest('figure, .thumb, .mw-default-size, .thumbinner')?.getBoundingClientRect() || window.__pic.getBoundingClientRect(); return [r.left - 6, r.top - 6, r.right + 6, r.bottom + 6]; })()`);
    await drag('page', [r[0], r[1]], [r[2], r[3]], 1300); await sleep(1800);
    await clickDesk(deskTool('Read the Picture'), 'read picture'); await storyDone(); await sleep(1500);
    await deskScroll(400); await sleep(1500);
    await stopRec(); await deskBack();
  },
  async compare() { // three more telescopes in tabs -> Compare Tabs
    await evaluate(sw, `chrome.tabs.query({ windowId: ${pageWindowId} }).then(ts => chrome.tabs.remove(ts.filter(t => !t.active).map(t => t.id)))`);
    await go(W + 'James_Webb_Space_Telescope'); await pointDesk('James_Webb_Space_Telescope');
    for (const t of ['Hubble_Space_Telescope', 'Spitzer_Space_Telescope', 'Nancy_Grace_Roman_Space_Telescope'])
      await evaluate(sw, `chrome.tabs.create({ url: ${JSON.stringify(W + t)}, active: false, windowId: ${pageWindowId} })`);
    await sleep(6000);
    await startRec('compare');
    await clickDesk(`document.querySelector('[data-k=tabs]')`, 'tabs'); await sleep(900);
    await clickDesk(deskTool('Compare Tabs'), 'compare'); await storyDone(); await sleep(1500);
    await deskScroll(450); await sleep(2000);
    await stopRec(); await deskBack();
  },
  async theme() {
    await startRec('theme');
    await clickDesk(`document.querySelector('[data-k=page]')`, 'page'); await sleep(500);
    await clickDesk(deskTool('Page Theme'), 'theme'); await sleep(700);
    await clickDesk(deskBtn('Dark'), 'dark'); await sleep(2200);
    await move('page', 640, 420, 700); await wheel('page', 600); await sleep(1500);
    await clickDesk(deskBtn('Paper'), 'paper'); await sleep(2000);
    await clickDesk(deskBtn('Original'), 'original'); await sleep(1500);
    await stopRec(); await deskBack();
  },
  async morgue() { // the archive: vague search across what was read today, then teleport back
    await go(`chrome-extension://${EXT}/vault.html`);
    await startRec('morgue');
    await move('page', 640, 300, 600); await sleep(1500);
    const q = await centre('page', `document.getElementById('q')`);
    await click('page', q[0], q[1]);
    await type('page', 'that bit about the sunshield');
    await sleep(300); await key('page', 'Enter');
    await waitFor(() => evaluate(win.page.s, `!!document.querySelector('#results .answer') && !document.querySelector('#results .answer.streaming') && !!document.querySelector('#results .mem')`), 'archive answer', 90000);
    await sleep(2500);
    await stopRec();
  },
  async hoard() {
    await pointDesk('Hubble_Space_Telescope');
    await startRec('hoard');
    await clickDesk(`document.querySelector('[data-k=tabs]')`, 'tabs'); await sleep(700);
    await clickDesk(deskTool('Hoard This Window'), 'hoard'); await sleep(1200);
    await clickDesk(deskBtn('Hoard & close'), 'hoard close'); await sleep(2500);
    await stopRec();
  },
};

// ---------- go ----------
let EXT, sw, win = {}, pageWindowId;
await sleep(1200);
EXT = (await send('Extensions.loadUnpacked', { path: path.join(ROOT, 'extension') })).id;
log('extension', EXT);
win.page = await newWindow(null, PAGE, 0);
win.desk = await newWindow(`chrome-extension://${EXT}/setup.html`, DESK, PAGE.w + 20); // an extension page wakes the worker
for (let i = 0; i < 60 && !sw; i++) {
  const t = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${EXT}/`));
  if (t) sw = await attach(t.targetId); else await sleep(300);
}
if (!sw) throw new Error('service worker not found');
const hasKey = () => evaluate(sw, `chrome.storage.local.get('ai').then(s => !!s.ai?.key)`);
pageWindowId = (await send('Browser.getWindowForTarget', { targetId: win.page.targetId })).windowId;
if (!(await hasKey())) {
  await send('Page.navigate', { url: `chrome-extension://${EXT}/setup.html` }, win.page.s);
  log('WAITING FOR KEY: paste your Gemini key in the TabHoarder setup page in the recording window, Connect, pick models, Save & start.');
  await waitFor(hasKey, 'key', 30 * 60000);
  log('key saved');
  await sleep(1500);
}
await evaluate(sw, `chrome.storage.local.set({ settings: { limitM: 200, nudges: false } })`); // no notes in the film
const want = process.argv.slice(2);
for (const [name, fn] of Object.entries(SCENES)) {
  if (want.length && !want.includes(name)) continue;
  try { await fn(); } catch (e) { log(`scene ${name} failed: ${e.message}`); if (rec) await stopRec({ failed: e.message }); }
}
log('ALL DONE');
await send('Browser.close').catch(() => {});
chrome.kill();
process.exit(0);
