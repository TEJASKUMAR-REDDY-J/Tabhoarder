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
import { geminiRoute, smartReply } from './mock_gemini.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = process.argv[2] || path.join(ROOT, 'docs', 'screenshots');
const PROFILE = path.join(ROOT, '.chrome-test-profile');
const CHROME = process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(existsSync);
mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = new Date().toLocaleDateString('en-CA');

// test feed page on a random local port
const gem = geminiRoute(body => smartReply(body)); // offline stand-in for the Gemini API
const server = createServer((req, res) => {
  if (gem.handle(req, res)) return;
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
  throw new Error('TabHoarder service worker never started');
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

const waitFor = async (fn, what, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (await fn()) return;
  throw new Error(`timed out waiting for: ${what}`);
};
const contentContext = s => events.filter(e => e.sessionId === s && e.method === 'Runtime.executionContextCreated')
  .map(e => e.params.context).find(c => c.auxData?.type === 'isolated' && c.name === 'TabHoarder')?.id;

await sleep(1000);
const early = await openTab(FEED_URL.replace('feed.html', 'article2.html?early')); // open BEFORE install
const { id } = await send('Extensions.loadUnpacked', { path: path.join(ROOT, 'extension') });
const sw = await worker(id);
console.log(`${(await send('Browser.getVersion')).product}: extension loaded as ${id}`);

// 1) scrolling is measured: 30 000 px = 7.94 m (crosses the 5.5 m giraffe landmark)
const page = await openTab(FEED_URL);
assert.ok(contentContext(page.s), 'content script injected');
await evaluate(page.s, `(async () => { for (let i = 0; i < 30; i++) { scrollBy(0, 1000); await new Promise(r => setTimeout(r, 60)); } })()`);
await sleep(4000);
assert.ok(!(await pageText(page.s)).includes('LANDMARK'), 'quiet: no note for small landmarks (giraffe, bus)');
console.log('small landmarks stay quiet');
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
await waitFor(async () => (await pageText(page.s)).includes('DAILY LIMIT REACHED') || (await pageText(early.s)).includes('DAILY LIMIT REACHED'), 'limit toast'); // whichever tab crossed the limit
await shot(page.s, '3-limit-toast');
await evaluate(sw, `chrome.storage.local.set({ settings: { limitM: 200, nudges: true }, overrides: {} })`);
console.log('limit nudge: ok');

// notes never catch clicks: the spot under the limit note is the page itself
const under = await evaluate(page.s, `(() => { const e = document.elementFromPoint(innerWidth - 120, innerHeight - 50); return e && !e.closest('[data-scrollmeter]'); })()`);
assert.ok(under, 'note is click-through');
console.log('notes are click-through');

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
for (const [name, page, w, h] of [['5-stats', 'stats.html', 1300, 1000]]) {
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

// ================= memory + Gemini (against the local mock API) =================
const ORIGIN = FEED_URL.replace('/feed.html', '');
const mems = async () => Object.values(await evaluate(sw, `chrome.storage.local.getKeys().then(k => chrome.storage.local.get(k.filter(x => x.startsWith('m:'))))`));
const pageErrors = s => events.filter(e => e.sessionId === s && (e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')));
const noErrors = (s, name) => assert.equal(pageErrors(s).length, 0, `${name} errors: ${JSON.stringify(pageErrors(s).map(e => e.params?.exceptionDetails?.exception?.description || e.params?.args))}`);
await evaluate(sw, `chrome.storage.local.getKeys().then(k => chrome.storage.local.remove(k.filter(x => /^[mst]:/.test(x))))`);
await evaluate(sw, `chrome.storage.local.set({ ai: { base: '${ORIGIN}/v1beta' }, overrides: {} })`);

// 8) one-time key setup: a bad key is rejected, a good one lists models and is saved
const setup = await openTab(`chrome-extension://${id}/setup.html`, 900, 1000);
await evaluate(setup.s, `document.getElementById('key').value = 'wrong'; document.getElementById('connect').click()`);
await waitFor(() => evaluate(setup.s, `document.getElementById('status').textContent.includes('rejected')`), 'bad key rejected');
await evaluate(setup.s, `document.getElementById('key').value = 'test-key'; document.getElementById('connect').click()`);
await waitFor(() => evaluate(setup.s, `!document.getElementById('modelRow').hidden`), 'models listed');
assert.equal(await evaluate(setup.s, `document.getElementById('model').value`), 'gemini-mock-flash-lite', 'flash-lite picked by default');
await evaluate(setup.s, `document.getElementById('save').click()`);
await waitFor(async () => (await evaluate(sw, 'chrome.storage.local.get("ai")')).ai?.key === 'test-key', 'key saved');
assert.deepEqual((await evaluate(sw, 'chrome.storage.local.get("ai")')).ai.fallbacks, ['gemini-mock-flash'], 'backup model saved');
await shot(setup.s, '7-setup');
noErrors(setup.s, 'setup.html');
await send('Target.closeTarget', { targetId: setup.targetId });
console.log('key setup: ok');

// 9) attention-gated capture: flying past captures nothing; stopping on a paragraph and on a chart does
const art = await openTab(`${ORIGIN}/article.html`);
await evaluate(art.s, `(async () => { const t = document.getElementById('p5').offsetTop - innerHeight * 0.4 + 20; while (scrollY + 150 < t) { scrollBy(0, 150); await new Promise(r => setTimeout(r, 100)); } scrollTo(0, t); })()`);
await waitFor(async () => (await mems()).length >= 1, 'paragraph captured');
await sleep(2000);
let ms = await mems();
assert.equal(ms.length, 1, `only the paragraph you stopped on (got ${ms.map(m => m.anchor.text.slice(0, 30))})`);
assert.match(ms[0].anchor.text, /^Row-level locks/);
assert.ok(ms[0].dwellMs >= 4000 && !ms[0].reread, `dwell ${ms[0].dwellMs}, reread ${ms[0].reread}`);
await evaluate(art.s, `document.getElementById('chart').scrollIntoView({ block: 'center' })`);
await waitFor(async () => (await mems()).some(m => m.visual), 'chart captured');
ms = await mems();
const chart = ms.find(m => m.visual), para = ms.find(m => !m.visual);
const thumb = (await evaluate(sw, `chrome.storage.local.get('t:${chart.id}')`))[`t:${chart.id}`];
assert.ok(thumb?.startsWith('data:image/jpeg') && thumb.length > 2000, 'chart screenshot thumbnail saved');
assert.ok(para.dwellMs > ms[0].dwellMs - 1 && para.dwellMs >= 5000, 'dwell time kept growing until you scrolled away');
assert.ok((await evaluate(sw, `chrome.storage.local.get('s:${chart.id}')`))[`s:${chart.id}`]?.length > 2000, 'screenshot kept for later questions');
assert.equal(gem.calls.length, 0, 'capturing never calls the API');
console.log(`captured paragraph (${para.dwellMs} ms) + chart (thumb ${thumb.length} B), 0 API calls so far`);

// 10) the vault lists raw captures; still no API calls
const vault = await openTab(`chrome-extension://${id}/vault.html`, 1300, 1500);
await sleep(1000);
assert.ok((await evaluate(vault.s, 'document.body.innerText')).includes('Database locks deep dive'), 'vault shows the capture');
assert.equal(gem.calls.length, 0, 'opening the vault calls nothing');
noErrors(vault.s, 'vault.html');
await shot(vault.s, '8-vault');
console.log('vault: ok');

// 11) déjà vu: a related paragraph on another page shows a margin pill, no API call needed
const callsBefore = gem.calls.length;
const art2 = await openTab(`${ORIGIN}/article2.html`);
await evaluate(art2.s, `scrollTo(0, document.getElementById('q1').offsetTop - innerHeight * 0.4 + 20)`);
await waitFor(async () => (await pageText(art2.s)).includes('SEEN BEFORE'), 'déjà vu pill');
assert.equal(gem.calls.length, callsBefore, 'déjà vu came from local matching');
await shot(art2.s, '9-dejavu');
console.log('déjà vu pill: ok');

// 12) teleport: close the article, click the memory -> page reopens scrolled to the exact paragraph, highlighted
await send('Target.closeTarget', { targetId: art.targetId });
await sleep(500);
await evaluate(vault.s, `chrome.runtime.sendMessage({ type: 'teleport', id: '${para.id}' })`);
let tp;
await waitFor(async () => (tp = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && t.url.endsWith('/article.html'))), 'teleport tab opened');
const ts = await attach(tp.targetId);
await send('Page.enable', {}, ts);
await waitFor(() => evaluate(ts, `(() => { const p = document.getElementById('p5'), r = p.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && p.style.outline.includes('solid'); })()`), 'scrolled to paragraph and highlighted');
await sleep(400);
await shot(ts, '10-teleport');
console.log('teleport back: ok');

// 13) popup search: instant local matches; Enter = one embedding call + one answer call (+1 retry after a broken reply)
const pop = await openTab(`chrome-extension://${id}/sidepanel.html`, 420, 1000);
await evaluate(pop.s, `(() => { const q = document.getElementById('q'); q.value = 'row locks'; q.dispatchEvent(new Event('input')); })()`);
await waitFor(() => evaluate(pop.s, `document.getElementById('results').textContent.includes('quick matches')`), 'local matches');
const c0 = gem.calls.length;
await evaluate(pop.s, `document.getElementById('q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))`);
await waitFor(() => evaluate(pop.s, `document.querySelector('#results .answer')?.textContent.startsWith('Found it:') && !!document.querySelector('#results .mem')`), 'gemini search answer');
const sc = gem.calls.slice(c0);
const embedCalls = sc.filter(c => c.url.includes(':batchEmbedContents')), gen = sc.filter(c => c.url.includes(':streamGenerateContent'));
assert.equal(embedCalls.length, 1, 'one embedding call (query + today\'s captures)');
assert.equal(embedCalls[0].body.requests[0].taskType, 'RETRIEVAL_QUERY');
assert.equal(gen.length, 2, 'one answer call + one retry');
assert.match(gen[1].body.contents[2].parts[0].text, /failed validation:\n- reply is not valid JSON/, 'retry quotes the validation error');
assert.ok(gen[0].body.contents[0].parts.length <= 1 + 6 * 2, 'only the top captures go to Gemini');
assert.equal(gen[0].body.contents[0].parts.filter(p => p.inline_data).length, 1, 'the chart screenshot went along');
const firstCap = gen[0].body.contents[0].parts[1].text;
assert.match(firstCap, /row-level locks/i, `a row-locks capture ranked first (got ${firstCap.slice(0, 80)})`);
assert.ok((await evaluate(sw, 'chrome.storage.local.getKeys()')).filter(k => k.startsWith('e:')).length >= 3, 'vectors cached');
noErrors(pop.s, 'sidepanel.html (search)');
await shot(pop.s, '11-popup-search');
// second search: vectors cached -> the embedding call carries only the query
const c1 = gem.calls.length;
await evaluate(pop.s, `(() => { const q = document.getElementById('q'); q.value = 'lock wait chart'; q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()`);
await waitFor(() => gem.calls.slice(c1).some(c => c.url.includes(':streamGenerateContent')), 'second search');
assert.equal(gem.calls.slice(c1).find(c => c.url.includes(':batchEmbedContents')).body.requests.length, 1, 'cached vectors reused');
console.log('popup search (day-scoped retrieval -> Gemini): ok');

// 14) close & distill: a brief streamed from only the tabs you actually read
await evaluate(vault.s, `document.getElementById('distill').click()`);
await waitFor(() => evaluate(vault.s, `document.querySelectorAll('#brief li').length === 3`), 'brief');
assert.ok((await evaluate(vault.s, `document.getElementById('brief').innerText`)).includes('Locks, briefly'));
assert.equal(await evaluate(vault.s, `document.getElementById('closeTabs').hidden`), false);
await evaluate(vault.s, `document.getElementById('brief').scrollIntoView()`);
await shot(vault.s, '12-distill');
noErrors(vault.s, 'vault.html');
console.log('distill: ok');

// 15) circuit breaker on a feed: grey at 3 min of autopilot, offer to stop at 6, a click clears it
const ctx2 = contentContext(art2.s);
await evaluate(sw, `chrome.storage.local.set({ overrides: { '127.0.0.1': 'social' } })`);
await evaluate(art2.s, `chrome.runtime.sendMessage({ type: 'zombie', min: 3 })`, ctx2);
await waitFor(() => evaluate(art2.s, `getComputedStyle(document.documentElement).filter.includes('saturate')`), 'page greyed');
await evaluate(art2.s, `chrome.runtime.sendMessage({ type: 'zombie', min: 6 })`, ctx2);
await waitFor(async () => (await pageText(art2.s)).includes('AUTOPILOT DETECTED'), 'stop prompt');
await shot(art2.s, '13-breaker');
await evaluate(art2.s, `document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
await waitFor(() => evaluate(art2.s, `getComputedStyle(document.documentElement).filter === 'none'`), 'breaker cleared');
await evaluate(sw, `chrome.storage.local.set({ overrides: {} })`);
console.log('circuit breaker: ok');

// 16) privacy: nothing is captured while paused or on an excluded site
const fake = idx => `chrome.runtime.sendMessage({ type: 'capture', id: 'zzfake0${idx}', url: location.href, title: 't', y: 0, dwellMs: 5000, text: 'x', anchor: { text: 'x${idx}', src: '' }, rect: null })`;
const n0 = (await mems()).length;
for (const [i, st] of [[1, { paused: true }], [2, { exclude: ['127.0.0.1'] }], [3, {}]]) {
  await evaluate(sw, `chrome.storage.local.set({ settings: ${JSON.stringify({ limitM: 200, nudges: true, ...st })} })`);
  await sleep(300);
  await evaluate(art2.s, fake(i), ctx2);
  await sleep(700);
}
const ids = (await mems()).map(m => m.id);
assert.ok(!ids.includes('zzfake01') && !ids.includes('zzfake02') && ids.includes('zzfake03') && ids.length === n0 + 1, 'paused/excluded dropped, normal kept');
console.log('privacy pause + exclusions: ok');

// 17) benchmark page: baseline task set on two models -> results table
const b = await openTab(`chrome-extension://${id}/bench.html`, 1300, 1600);
await waitFor(() => evaluate(b.s, `!document.getElementById('run').disabled`), 'bench ready');
await evaluate(b.s, `document.getElementById('gap').value = 0; document.getElementById('run').click()`);
await waitFor(() => evaluate(b.s, `document.getElementById('status').textContent.startsWith('Done')`), 'bench done', 90000);
const sum = await evaluate(b.s, `[...document.querySelectorAll('#sum tr')].map(r => [...r.cells].map(c => c.textContent))`);
assert.equal(sum.length, 2, 'two models');
assert.ok(sum.every(r => r[4] === '100%'), `every reply valid after retry (mock): ${JSON.stringify(sum)}`);
assert.equal(await evaluate(b.s, `document.querySelectorAll('#log tr').length`), 30);
noErrors(b.s, 'bench.html');
await shot(b.s, '14-bench');
console.log(`benchmark table: ${sum.map(r => `${r[0]} success ${r[2]}, valid ${r[3]}/${r[4]}, p50 ${r[7]}`).join(' | ')}`);

// 19) THE DESK (side panel), opened as a tab and pointed at a page
const dp = await openTab(`${ORIGIN}/article.html?desk`);
const pageTabId = await evaluate(sw, `chrome.tabs.query({}).then(ts => ts.find(t => t.url.includes('article.html?desk')).id)`);
const desk = await openTab(`chrome-extension://${id}/sidepanel.html?tab=${pageTabId}`, 440, 1150);
const deskText = () => evaluate(desk.s, 'document.body.textContent');
const tiles = () => evaluate(desk.s, `[...document.querySelectorAll('.tool b')].map(b => b.textContent)`);
const clickTool = n => evaluate(desk.s, `[...document.querySelectorAll('.tool')].find(b => b.querySelector('b').textContent === ${JSON.stringify('X')}.replace('X', '') + ${JSON.stringify(n)}).click()`);
const headline = () => evaluate(desk.s, `document.querySelector('.story h2')?.textContent || ''`);
const meta = () => evaluate(desk.s, `document.getElementById('sMeta').textContent`);
const back = () => evaluate(desk.s, `document.querySelector('.back')?.click()`);
const mouse = async (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, dp.s);
await waitFor(async () => (await deskText()).includes('Database locks deep dive'), 'desk reads the page');
let names = await tiles();
assert.ok(['Summarise', 'Word Count', 'Page Outline', 'Page Theme', 'Copy as Markdown', 'Ask About It'].every(n => names.includes(n)), names.join());
await shot(desk.s, '15-desk');

// a local tool: instant, nothing sent
await clickTool('Word Count');
await waitFor(async () => /\d+ words/.test(await headline()), 'word count');
assert.match(await deskText(), /nothing sent/);
await back();

// select text on the page -> the desk follows; text tools appear
await evaluate(dp.s, `(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('p5')); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
await waitFor(async () => (await meta()).includes('your selection'), 'desk follows the selection');
names = await tiles();
assert.ok(names.includes('Rewrite') && names.includes('Draft a Reply') && names.includes('Change Case'), names.join());

// a Gemini tool on the selection: schema sent, reply streamed, validated, rendered
const g0 = gem.calls.length;
await clickTool('Summarise');
await waitFor(async () => (await headline()) === 'Row locks make writers wait their turn', 'summary');
const call = gem.calls.slice(g0).find(c => c.url.includes('streamGenerateContent'));
assert.match(call.body.systemInstruction.parts[0].text, /desk editor/);
assert.match(call.body.contents[0].parts[0].text, /Row-level locks are the reason/);
assert.ok(call.body.generationConfig.responseSchema.properties.bullets, 'summary schema sent');
assert.match(await deskText(), /valid JSON/);
await shot(desk.s, '16-desk-summary');
await evaluate(desk.s, `[...document.querySelectorAll('.bar button')].find(b => b.textContent === 'File it').click()`);
await waitFor(async () => (await mems()).some(m => m.clip && m.tool === 'Summarise'), 'clipping filed in the morgue');
await back();

// pick a block with the mouse
await evaluate(dp.s, `getSelection().removeAllRanges(); document.getElementById('p3').scrollIntoView({ block: 'center' })`);
await sleep(400);
await evaluate(desk.s, `document.querySelector('[data-k=block]').click()`);
await sleep(700);
const [bx, by] = await evaluate(dp.s, `(() => { const r = document.getElementById('p3').getBoundingClientRect(); return [r.left + 40, r.top + 12]; })()`);
await mouse('mouseMoved', bx, by); await sleep(150);
await mouse('mousePressed', bx, by); await mouse('mouseReleased', bx, by);
await waitFor(async () => (await meta()).includes('picked block'), 'block picked');
assert.match(await evaluate(desk.s, `document.getElementById('sQuote').textContent`), /Section 3/);

// drag an area over the chart -> screenshot crop -> picture tools
await evaluate(dp.s, `document.getElementById('chart').scrollIntoView({ block: 'center' })`);
await sleep(400);
await evaluate(desk.s, `document.querySelector('[data-k=region]').click()`);
await sleep(700);
const cr = await evaluate(dp.s, `(() => { const r = document.getElementById('chart').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })()`);
await mouse('mousePressed', cr[0] + 4, cr[1] + 4);
await mouse('mouseMoved', (cr[0] + cr[2]) / 2, (cr[1] + cr[3]) / 2);
await mouse('mouseMoved', cr[2] - 4, cr[3] - 4);
await mouse('mouseReleased', cr[2] - 4, cr[3] - 4);
await waitFor(async () => (await meta()).includes('dragged area') && await evaluate(desk.s, `!!document.querySelector('#sMeta img')`), 'area captured');
names = await tiles();
assert.ok(names.includes('Read the Picture') && names.includes('Colour Palette'), names.join());
await clickTool('Colour Palette');
await waitFor(() => evaluate(desk.s, `document.querySelectorAll('.swatches button').length >= 3`), 'palette');
await shot(desk.s, '17-desk-area');
await back();

// per-site theme: dark on this site only
await evaluate(desk.s, `document.querySelector('[data-k=page]').click()`);
await waitFor(async () => (await tiles()).includes('Page Theme'), 'page tools');
await clickTool('Page Theme');
await sleep(300);
await evaluate(desk.s, `[...document.querySelectorAll('.bar button')].find(b => b.textContent === 'Dark').click()`);
await waitFor(() => evaluate(dp.s, `getComputedStyle(document.documentElement).filter.includes('invert')`), 'page went dark');
const other = await openTab(FEED_URL.replace('127.0.0.1', 'localhost'));
assert.equal(await evaluate(other.s, `getComputedStyle(document.documentElement).filter`), 'none', 'other sites untouched');
await send('Target.closeTarget', { targetId: other.targetId });
await evaluate(desk.s, `[...document.querySelectorAll('.bar button')].find(b => b.textContent === 'Original').click()`);
await waitFor(() => evaluate(dp.s, `getComputedStyle(document.documentElement).filter === 'none'`), 'theme removed');
await back();

// tabs tools
await evaluate(desk.s, `document.querySelector('[data-k=tabs]').click()`);
await waitFor(async () => (await tiles()).includes('Hoard This Window'), 'tab tools');
await clickTool('Copy Tab List');
await waitFor(async () => (await evaluate(desk.s, `document.querySelector('.story pre')?.textContent || ''`)).includes('article.html?desk'), 'tab list');
await back();

// right-click menu path: the background leaves a job, the desk runs it
await evaluate(sw, `chrome.storage.session.set({ pending: { tool: 'explain', at: Date.now() } })`);
await waitFor(async () => (await headline()) === 'Mock headline', 'right-click job ran');
// the desk clock: stopwatch ticks; a (shortened) timer counts down and finishes
await evaluate(desk.s, `document.querySelector('#clockMode [data-m=watch]').click(); document.getElementById('clockGo').click()`);
await sleep(2300);
assert.match(await evaluate(desk.s, `document.getElementById('clockFace').textContent`), /^00:0[2-3]$/, 'stopwatch runs');
await evaluate(desk.s, `document.getElementById('clockReset').click(); document.querySelector('#clockMode [data-m=timer]').click()`);
await evaluate(desk.s, `chrome.storage.local.set({ clock: { mode: 'timer', running: true, since: Date.now(), acc: 0, dur: 2000 } })`);
await sleep(2800);
assert.equal(await evaluate(desk.s, `document.getElementById('clockFace').textContent`), '00:00');
assert.ok(await evaluate(desk.s, `document.getElementById('clockFace').classList.contains('done')`), 'timer finished');
// pop the clock out: it floats on the page, drags, keeps its spot on another tab, and closes from its cross
await evaluate(desk.s, `document.getElementById('clockPop').click()`);
const floated = s2 => evaluate(s2, `!!document.querySelector('[data-tabhoarder=clock]')`);
await waitFor(() => floated(dp.s), 'floating clock on the page');
await sleep(500);
let pos = (await evaluate(sw, `chrome.storage.local.get('clockPos')`)).clockPos || { x: 0.82, y: 0.08 };
const vw = await evaluate(dp.s, 'innerWidth'), vh = await evaluate(dp.s, 'innerHeight');
const cx0 = pos.x * vw + 60, cy0 = pos.y * vh + 20;
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx0, y: cy0, button: 'left', buttons: 1, clickCount: 1 }, dp.s);
for (let k = 1; k <= 10; k++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx0 - k * 60, y: cy0 + k * 35, button: 'left', buttons: 1 }, dp.s);
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx0 - 600, y: cy0 + 350, button: 'left', buttons: 0, clickCount: 1 }, dp.s);
await sleep(500);
const dropped = (await evaluate(sw, `chrome.storage.local.get('clockPos')`)).clockPos;
assert.ok(dropped && Math.abs(dropped.x * vw - (pos.x * vw - 600)) < 30, `clock dragged (${JSON.stringify(dropped)})`);
await shot(dp.s, '18-floating-clock');
const other2 = await openTab(FEED_URL.replace('feed.html', 'article2.html?clock'));
await waitFor(() => floated(other2.s), 'clock on another tab');
await send('Target.closeTarget', { targetId: other2.targetId });
// the close cross bulges out of the card's top-right corner
const left = dropped.x * vw, top = dropped.y * vh;
const card = await evaluate(dp.s, `(() => { const e = document.elementFromPoint(${left} + 100, ${top} + 40); return !!e?.closest('[data-tabhoarder=clock]'); })()`);
assert.ok(card, 'clock is where it was dropped');
let closed = false;
for (const dx of [232, 236, 228, 240]) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: left + dx, y: top + 2 }, dp.s);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: left + dx, y: top + 2, button: 'left', buttons: 1, clickCount: 1 }, dp.s);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: left + dx, y: top + 2, button: 'left', buttons: 0, clickCount: 1 }, dp.s);
  await sleep(400);
  if (!(await floated(dp.s))) { closed = true; break; }
}
assert.ok(closed, 'close cross hides the clock');
noErrors(desk.s, 'sidepanel.html');
console.log('desk: page, selection, Gemini tool, file it, block pick, area drag, palette, per-site theme, tabs, right-click: ok');

// 18) a tab that was already open when the extension was installed still counts
await evaluate(sw, `chrome.storage.local.set({ settings: { limitM: 200, nudges: true } })`);
const pxBefore = (await evaluate(sw, 'chrome.storage.local.get(null)'))[`day:${today}`].px['127.0.0.1'];
await send('Target.activateTarget', { targetId: early.targetId });
await evaluate(early.s, `(async () => { for (let i = 0; i < 10; i++) { scrollBy(0, 100); await new Promise(r => setTimeout(r, 50)); } })()`);
await sleep(4000);
const pxAfter = (await evaluate(sw, 'chrome.storage.local.get(null)'))[`day:${today}`].px['127.0.0.1'];
assert.ok(Math.abs(pxAfter - pxBefore - 1000) <= 5, `pre-install tab counted once: ${pxAfter - pxBefore} px for 1000`);
console.log('tab open before install: counted once');

console.log(`\nALL CHROME E2E CHECKS PASSED. Screenshots in ${OUT}`);
finished = true;
await cleanup();
process.exit(0);
