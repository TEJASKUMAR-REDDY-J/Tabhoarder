// End-to-end test in real Chrome over the DevTools protocol. Node 22, no dependencies.
// Launches its own throwaway Chrome profile (your normal Chrome is untouched), loads the extension with
// Extensions.loadUnpacked, serves a test feed page, runs the checks, saves screenshots, closes Chrome.
//   node tests/chrome_e2e.mjs [screenshotDir]        (HEADFUL=1 to watch it, CHROME=path to override)
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = process.argv[2] || path.join(ROOT, 'docs', 'screenshots');
const PROFILE = path.join(ROOT, '.chrome-test-profile');
const CHROME = process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(existsSync);
mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = new Date().toLocaleDateString('en-CA');

// test feed page on a random local port
const server = createServer((req, res) => {
  const f = path.join(ROOT, 'tests', 'fixtures', path.basename(req.url.split('?')[0]) || 'feed.html');
  if (!existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html' }); res.end(readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const FEED_URL = `http://127.0.0.1:${server.address().port}/feed.html`;

// Chrome with a DevTools pipe (fd 3 = to Chrome, fd 4 = from Chrome; messages end with \0)
rmSync(PROFILE, { recursive: true, force: true });
const chrome = spawn(CHROME, [`--user-data-dir=${PROFILE}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  '--no-first-run', '--no-default-browser-check', '--window-size=1300,900', ...(process.env.HEADFUL ? [] : ['--headless=new']), 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let seq = 0, buf = '';
const pending = new Map(), events = [];
chrome.stdio[4].on('data', chunk => {
  buf += chunk.toString('utf8');
  let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(`${p.method}: ${m.error.message}`)) : p.res(m.result); }
    else events.push(m);
  }
});
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, { res, rej, method });
  chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
});
const evaluate = async (sessionId, expression, contextId) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, ...(contextId ? { contextId } : {}) }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const attach = async targetId => (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
let finished = false;
const cleanup = async () => {
  try { await Promise.race([send('Browser.close'), sleep(3000)]); } catch {}
  chrome.kill(); server.close();
  await sleep(800);
  rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
};
process.on('unhandledRejection', async e => { console.error('FAILED:', e.message); await cleanup(); process.exit(1); });
process.on('uncaughtException', async e => { if (finished) return; console.error('FAILED:', e.message); await cleanup(); process.exit(1); });

async function worker(id) {
  for (let i = 0; i < 30; i++) {
    const { targetInfos } = await send('Target.getTargets');
    const t = targetInfos.find(t => t.type === 'service_worker' && t.url === `chrome-extension://${id}/background.js`);
    if (t) return attach(t.targetId);
    await sleep(300);
  }
  throw new Error('ScrollMeter service worker never started');
}

async function shot(sessionId, name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
}

async function openTab(url, w = 1300, h = 900) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const s = await attach(targetId);
  await send('Page.enable', {}, s);
  await send('Runtime.enable', {}, s);
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }, s); // page counts as focused, like a real foreground tab
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, s);
  await send('Page.navigate', { url }, s);
  await sleep(2500);
  return { s, targetId };
}

async function pageText(s) { // all text incl. closed shadow roots (our toasts)
  const { root } = await send('DOM.getDocument', { depth: -1, pierce: true }, s);
  const out = [];
  (function walk(n) { if (n.nodeType === 3) out.push(n.nodeValue); for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) walk(c); })(root);
  return out.join(' ');
}
const waitToast = async (s, title) => {
  for (let i = 0; i < 25; i++) { if ((await pageText(s)).includes(title)) return true; await sleep(200); }
  throw new Error(`toast "${title}" never appeared`);
};

const contentContext = s => events.filter(e => e.sessionId === s && e.method === 'Runtime.executionContextCreated')
  .map(e => e.params.context).find(c => c.auxData?.type === 'isolated' && c.name === 'ScrollMeter')?.id;

await sleep(1000);
const { id } = await send('Extensions.loadUnpacked', { path: path.join(ROOT, 'extension') });
const sw = await worker(id);
console.log(`${(await send('Browser.getVersion')).product}: extension loaded as ${id}`);

// 1) scrolling is measured: 30 000 px = 7.94 m (crosses the 5.5 m giraffe landmark)
const page = await openTab(FEED_URL);
assert.ok(contentContext(page.s), 'content script injected');
await evaluate(page.s, `(async () => { for (let i = 0; i < 30; i++) { scrollBy(0, 1000); await new Promise(r => setTimeout(r, 60)); } })()`);
await waitToast(page.s, 'LANDMARK UNLOCKED');
await sleep(600);
await shot(page.s, '1-landmark-toast');
console.log('landmark toast shown');
await sleep(1500);
let st = await evaluate(sw, 'chrome.storage.local.get(null)');
const day = st[`day:${today}`];
assert.ok(day, 'today record written');
const px = day.px['127.0.0.1'];
console.log(`measured ${px} px (${(px * 0.0254 / 96).toFixed(2)} m), active ${day.ms['127.0.0.1']} ms, peak ${(day.peak * 3.6).toFixed(1)} km/h`);
assert.ok(Math.abs(px - 30000) < 50, `expected ~30000 px, got ${px}`);
assert.ok(day.ms['127.0.0.1'] >= 1000, 'active time counted');
assert.ok(day.peak > 0, 'peak speed recorded');
assert.ok(st.life.px >= 30000 && st.life.sites['127.0.0.1'], 'lifetime counter');
assert.equal(await evaluate(sw, 'chrome.action.getBadgeText({})'), '8m');

// 2) inner scrolling feeds (overflow containers) count too
await evaluate(page.s, `(() => { const b = document.createElement('div'); b.id = 'feed'; b.style.cssText = 'position:fixed;inset:0;overflow:auto;background:#fff;z-index:9'; b.innerHTML = '<div style="height:20000px"></div>'; document.body.append(b); })()`);
const before = (await evaluate(sw, 'chrome.storage.local.get(null)'))[`day:${today}`].px['127.0.0.1'];
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 400 }, page.s); // pointer enters the feed
await sleep(100);
for (let i = 0; i < 10; i++) { // real mouse-wheel input over the inner feed
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: 500 }, page.s);
  await sleep(120);
}
await sleep(4000);
const moved = await evaluate(page.s, `document.getElementById('feed').scrollTop`);
st = await evaluate(sw, 'chrome.storage.local.get(null)');
const counted = st[`day:${today}`].px['127.0.0.1'] - before;
console.log(`inner feed: moved ${moved} px, counted ${counted} px`);
assert.ok(moved > 1000 && Math.abs(counted - moved) <= 2, 'inner feed scroll counted exactly');

// 3) zombie mode: nags on social/video only
const ctx = contentContext(page.s);
await evaluate(sw, `chrome.storage.local.set({ overrides: { '127.0.0.1': 'learning' } })`);
await evaluate(page.s, `chrome.runtime.sendMessage({ type: 'zombie', min: 10 })`, ctx);
await sleep(800);
st = await evaluate(sw, 'chrome.storage.local.get(null)');
assert.ok(!st[`day:${today}`].z, 'no zombie alert on a learning site');
await evaluate(sw, `chrome.storage.local.set({ overrides: { '127.0.0.1': 'social' } })`);
await evaluate(page.s, `chrome.runtime.sendMessage({ type: 'zombie', min: 10 })`, ctx);
await sleep(800);
st = await evaluate(sw, 'chrome.storage.local.get(null)');
assert.equal(st[`day:${today}`].z, 1, 'zombie alert counted on a social site');
await waitToast(page.s, 'ZOMBIE MODE DETECTED');
await evaluate(page.s, `document.getElementById('feed').remove()`);
await shot(page.s, '2-zombie-toast');
console.log('zombie mode only on feeds: ok');

// 4) junk messages from a page are rejected
await evaluate(page.s, `chrome.runtime.sendMessage({ type: 'scroll', px: 1e12, peak: 0, ms: 0 })`, ctx);
await evaluate(page.s, `chrome.runtime.sendMessage({ type: 'scroll', px: 'lots', peak: -5, ms: 1e9 })`, ctx);
await sleep(600);
st = await evaluate(sw, 'chrome.storage.local.get(null)');
assert.ok(st[`day:${today}`].px['127.0.0.1'] < 50000, 'junk rejected');
console.log('junk messages rejected');

// 5) daily limit nudge: drop the limit to 5 m, scroll once more
await evaluate(sw, `chrome.storage.local.set({ settings: { limitM: 5, nudges: true } })`);
await evaluate(page.s, `(async () => { for (let i = 0; i < 4; i++) { scrollBy(0, -1000); await new Promise(r => setTimeout(r, 60)); } })()`);
await sleep(3800);
st = await evaluate(sw, 'chrome.storage.local.get(null)');
assert.equal(st[`day:${today}`].nudged, true, 'limit nudge fired once');
await waitToast(page.s, 'DAILY LIMIT REACHED');
await shot(page.s, '3-limit-toast');
await evaluate(sw, `chrome.storage.local.set({ settings: { limitM: 200, nudges: true }, overrides: {} })`);
console.log('limit nudge: ok');

// 6) pages that scroll with JS transforms (wheel fallback) and scrolling inside iframes
const pxNow = async () => (await evaluate(sw, 'chrome.storage.local.get(null)'))[`day:${today}`].px['127.0.0.1'];
for (const [file, label] of [['transform.html', 'JS-transform page'], ['iframe.html', 'iframe page']]) {
  const t = await openTab(FEED_URL.replace('feed.html', file));
  const before = await pxNow();
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 400 }, t.s);
  for (let i = 0; i < 8; i++) { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: 500 }, t.s); await sleep(120); }
  await sleep(4000);
  const counted = (await pxNow()) - before;
  console.log(`${label}: counted ${counted} px for 4000 px of wheel`);
  assert.ok(Math.abs(counted - 4000) <= 50, `${label} scroll counted`);
}

// 7) popup + stats pages render real data without errors
for (const [name, page, w, h] of [['4-popup', 'popup.html', 400, 820], ['5-stats', 'stats.html', 1300, 1000]]) {
  const t = await openTab(`chrome-extension://${id}/${page}`, w, h);
  const errs = events.filter(e => e.sessionId === t.s && (e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')));
  assert.equal(errs.length, 0, `${page} errors: ${JSON.stringify(errs.map(e => e.params?.exceptionDetails?.exception?.description || e.params?.args))}`);
  await sleep(500); // let the odometer roll-up finish
  const text = await evaluate(t.s, 'document.body.innerText');
  const todayM = Math.round(((await evaluate(sw, 'chrome.storage.local.get(null)'))[`day:${today}`].px['127.0.0.1'] * 0.0254) / 96);
  assert.ok(text.includes(String(todayM)), `${page} shows today's distance (${todayM} m)`);
  await shot(t.s, name);
  if (page === 'stats.html') {
    await evaluate(t.s, `document.getElementById('openWrapped').click()`);
    await sleep(1200);
    await shot(t.s, '6-wrapped');
    const png = await evaluate(t.s, `document.getElementById('wrapCanvas').toDataURL().length`);
    assert.ok(png > 50000, 'wrapped card drawn');
  }
  console.log(`${page} renders: ok`);
}

console.log(`\nALL CHROME E2E CHECKS PASSED. Screenshots in ${OUT}`);
finished = true;
await cleanup();
process.exit(0);
