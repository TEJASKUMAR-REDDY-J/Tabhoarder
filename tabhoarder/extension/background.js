import {
  PX_TO_M, DEFAULTS, KEEP_DAYS, ZOMBIE_CATS, dayKey, lastDays, sum, fmtBadge, fmtDist, compare, crossed, cleanHost, categorize,
} from './lib.js';
import { getConfig } from './llm.js';
import { vectorsFor, todayUse, pickRelated, isPrivate, loadMems, day as when, host as hostOf } from './mind.js';

chrome.action.setBadgeBackgroundColor({ color: '#1b1a17' });
chrome.action.setBadgeTextColor?.({ color: '#ece8df' });

// One write at a time: many tabs report at once, and get-then-set would otherwise lose updates.
let queue = Promise.resolve();
const enqueue = fn => (queue = queue.then(fn).catch(console.error));
// Quiet by default: at most one fun note every 15 minutes (the daily-limit note always gets through).
let lastNote = 0;
const toast = (tabId, title, text, important = false) => {
  if (tabId == null || (!important && Date.now() - lastNote < 15 * 60000)) return;
  lastNote = Date.now();
  chrome.tabs.sendMessage(tabId, { type: 'toast', title, text }, { frameId: 0 }).catch(() => {});
};
const cap = s => s[0].toUpperCase() + s.slice(1);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const store = chrome.storage.local;

let settings = { ...DEFAULTS };
store.get('settings').then(s => { settings = { ...DEFAULTS, ...s.settings }; });
chrome.storage.onChanged.addListener(c => { if (c.settings) settings = { ...DEFAULTS, ...c.settings.newValue }; });

// The toolbar icon (and Alt+K) opens the desk in Chrome's side panel: nothing is drawn over the page.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

// Right-click: run a desk tool on what you clicked. The desk opens and picks the job up from session storage.
const MENU = [
  ['summarize', 'Summarise this', ['selection', 'page']],
  ['explain', 'Explain this simply', ['selection']],
  ['translate', 'Translate this', ['selection']],
  ['ask', 'Ask about this page', ['page']],
  ['extract', 'Extract to a table', ['selection']],
  ['readimage', 'Read this picture', ['image']],
  ['desk', 'Open the desk', ['page', 'selection', 'link', 'image']],
];
chrome.contextMenus.onClicked.addListener((info, tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  chrome.storage.session.set({ pending: { tool: info.menuItemId === 'desk' ? null : info.menuItemId, srcUrl: info.mediaType === 'image' ? info.srcUrl : null, at: Date.now() } });
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'th', title: 'TabHoarder', contexts: ['page', 'selection', 'image', 'link'] });
    for (const [id, title, contexts] of MENU) chrome.contextMenus.create({ id, parentId: 'th', title, contexts });
  });
  if (reason === 'install') chrome.tabs.create({ url: 'setup.html' });
  // Chrome doesn't put content scripts into pages that were already open, so they'd measure nothing until
  // refreshed. Inject now (content.js runs once per page, so a page is never counted twice).
  for (const t of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] })) {
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content.js'] }).catch(() => {});
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['floatclock.js'] }).catch(() => {});
  }
});

const lastReport = {}; // tabId -> last time its page reported (so the fallback timer never double counts)
const num = (x, lo, hi) => typeof x === 'number' && isFinite(x) && x >= lo && x <= hi;
const str = (x, max) => typeof x === 'string' && x.length <= max;

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'teleport' && str(msg.id, 40)) return void teleport(msg.id, msg.background === true);
  if (!sender.tab || settings.paused) return;
  let host;
  try { host = cleanHost(new URL(sender.tab.url).hostname); } catch { return; } // iframes count toward the page you're on
  lastReport[sender.tab.id] = Date.now();
  if (!host) return;
  // content scripts run on untrusted pages: accept only sane values
  if (msg?.type === 'scroll') {
    const px = Number(msg.px) || 0, peak = Number(msg.peak) || 0, ms = Number(msg.ms) || 0;
    if (px < 0 || px > 5e6 || peak < 0 || peak > 2e5 || ms < 0 || ms > 6e4 || px + ms === 0) return;
    enqueue(() => add(host, px, peak, ms, sender.tab.id));
  } else if (msg?.type === 'zombie') {
    const min = Math.round(Number(msg.min));
    if (min > 0 && min < 1000) enqueue(() => zombie(host, min, sender.tab.id));
  } else if (msg?.type === 'capture') {
    if (!validCapture(msg) || sender.tab.incognito || isPrivate(sender.tab.url, settings.exclude || [])) return;
    const shot = msg.rect ? grab(sender.tab.windowId, msg.rect).catch(() => null) : null; // now, while it's on screen
    enqueue(() => saveCapture(msg, sender.tab, shot));
  } else if (msg?.type === 'dwell' && str(msg.id, 40) && num(msg.ms, 0, 36e5)) {
    enqueue(async () => {
      const k = `m:${msg.id}`, m = (await store.get(k))[k];
      if (m && m.tabId === sender.tab.id) { m.dwellMs += msg.ms; await store.set({ [k]: m }); }
    });
  }
});

// Only today's record and the small lifetime counter are read and written: a few KB, however long the history.
let prunedOn = '';
async function add(host, px, peakPx, ms, tabId) {
  const k = dayKey(), key = `day:${k}`;
  const s = await store.get([key, 'life']);
  const day = s[key] || { px: {}, ms: {} };
  const life = s.life || { px: 0, ms: 0, sites: {} };
  const before = sum(day.px) * PX_TO_M, lifeBefore = life.px * PX_TO_M;

  if (px) day.px[host] = (day.px[host] || 0) + px;
  if (ms) day.ms[host] = (day.ms[host] || 0) + ms;
  if (peakPx) day.peak = Math.max(day.peak || 0, peakPx * PX_TO_M); // m/s
  life.px += px; life.ms += ms; life.sites[host] = 1;

  const m = sum(day.px) * PX_TO_M;
  if (settings.nudges) {
    const big = crossed(lifeBefore, life.px * PX_TO_M);
    const l = crossed(before, m);
    if (big && big[2] >= 42195) toast(tabId, 'LIFETIME MILESTONE', [big[0], cap(big[1]), `${fmtDist(big[2])} of scrolling, all time. Legendary thumb.`]);
    else if (l && l[2] >= 100) toast(tabId, 'LANDMARK UNLOCKED', [l[0], cap(l[1]), `${fmtDist(l[2])}. Your thumb just climbed it today.`]);
    if (m >= settings.limitM && !day.nudged) {
      day.nudged = true;
      toast(tabId, 'DAILY LIMIT REACHED', ['🛑', `${fmtDist(m)} today`, `That's ${compare(m)}. Maybe give those thumbs a break?`], true);
    }
  }
  await store.set({ [key]: day, life });
  chrome.action.setBadgeText({ text: fmtBadge(m) });
  if (prunedOn !== k) { prunedOn = k; prune(); }
}

async function prune() {
  const cutoff = `day:${lastDays(KEEP_DAYS)[0]}`;
  const old = (await store.getKeys()).filter(x => x.startsWith('day:') && x < cutoff);
  if (old.length) await store.remove(old);
  const month = Date.now() - 30 * 864e5; // full-size screenshots are only kept for a month (thumbnails stay)
  const stale = (await loadMems()).filter(m => m.visual && m.ts < month).map(m => `s:${m.id}`);
  if (stale.length) await store.remove(stale);
}

// Autopilot on a feed (social/video only): 3 min = grey the page, 6 min = offer "save spot & close", 10+ = toast.
async function zombie(host, min, tabId) {
  const k = dayKey(), key = `day:${k}`;
  const s = await store.get([key, 'overrides']);
  if (!ZOMBIE_CATS.includes(categorize(host, s.overrides || {})) || !settings.nudges) return; // work/learning never nag
  if (min < 6) return void chrome.tabs.sendMessage(tabId, { type: 'breaker', level: 1 }, { frameId: 0 }).catch(() => {});
  const day = s[key] || { px: {}, ms: {} };
  day.z = (day.z || 0) + 1;
  await store.set({ [key]: day });
  if (min < 10) return void chrome.tabs.sendMessage(tabId, { type: 'breaker', level: 2 }, { frameId: 0 }).catch(() => {});
  toast(tabId, 'ZOMBIE MODE DETECTED', ['🧟', `${min} minutes of nonstop scrolling`, `On ${host}, no clicks, no pauses, just thumb. Blink twice if you're still in there.`]);
}

// ---------------- memory ----------------

function validCapture(m) {
  return /^[a-z0-9]{6,24}$/.test(m.id) && str(m.url, 4000) && /^https?:/.test(m.url) && str(m.title, 2000) && str(m.text, 4000)
    && num(m.y, -1e7, 1e8) && num(m.dwellMs, 0, 36e5) && m.anchor && str(m.anchor.text, 300) && str(m.anchor.src, 4000)
    && (!m.rect || ['x', 'y', 'w', 'h', 'vw'].every(k => num(m.rect[k], 0, 1e5)) && m.rect.w > 0 && m.rect.h > 0 && m.rect.vw > 0);
}

const b64 = async blob => {
  const u8 = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};

// Screenshot the visible tab and cut out the picture. 768 px max keeps an image at ~258 Gemini tokens.
async function grab(windowId, r) {
  const url = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 85 });
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const k = bmp.width / r.vw, sx = r.x * k, sy = r.y * k, sw = Math.min(r.w * k, bmp.width - sx), sh = Math.min(r.h * k, bmp.height - sy);
  const cut = async (max, q) => {
    const f = Math.min(1, max / Math.max(sw, sh));
    const c = new OffscreenCanvas(Math.max(1, Math.round(sw * f)), Math.max(1, Math.round(sh * f)));
    c.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return b64(await c.convertToBlob({ type: 'image/jpeg', quality: q }));
  };
  return { shot: await cut(768, 0.8), thumb: `data:image/jpeg;base64,${await cut(320, 0.7)}` };
}

const pageOf = u => u.split('#')[0];
const anchorKey = m => m.anchor.src || m.anchor.text || m.text.slice(0, 100);

async function saveCapture(c, tab, shotP) {
  const mems = await loadMems();
  // same block on the same page again: add the time, don't spend another API call on it
  const dup = !c.spot && mems.find(m => pageOf(m.url) === pageOf(c.url) && anchorKey(m) === anchorKey(c));
  if (dup) { dup.dwellMs += c.dwellMs; dup.tabId = tab.id; await store.set({ [`m:${dup.id}`]: dup }); return; }
  const m = {
    id: c.id, ts: Date.now(), url: c.url, host: hostOf(c.url), pageTitle: c.title.slice(0, 200), y: c.y, anchor: c.anchor,
    text: c.text, dwellMs: c.dwellMs, reread: !!c.reread, spot: !!c.spot, visual: !!c.rect, star: false, tabId: tab.id,
  };
  const shots = await shotP;
  await store.set({ [`m:${m.id}`]: m, ...(shots ? { [`s:${m.id}`]: shots.shot, [`t:${m.id}`]: shots.thumb } : {}) });
  // instant, free déjà vu: strong word overlap with something you read on another page
  const earlier = mems.filter(x => pageOf(x.url) !== pageOf(m.url));
  const [hit] = pickRelated(`${m.text} ${m.pageTitle}`, earlier);
  if (hit && !c.spot) dejavu(tab.id, [{ id: hit.id, relation: 'same_topic' }], mems);
}

function dejavu(tabId, related, mems) {
  const items = related.map(r => {
    const e = mems.find(x => x.id === r.id);
    return e && { id: e.id, relation: r.relation, title: e.ai?.title || e.pageTitle, when: when(e.ts), host: e.host };
  }).filter(Boolean);
  if (items.length) chrome.tabs.sendMessage(tabId, { type: 'dejavu', items }, { frameId: 0 }).catch(() => {});
}

// Pre-compute search vectors in the background, 100 captures per (cheap) embedding call, so a search
// only has to embed your query. Runs only once 10+ recent captures are waiting; never more than 100 calls a day.
let embedding = false;
async function embedBacklog() {
  if (embedding || settings.paused) return;
  embedding = true;
  try {
    const cfg = await getConfig();
    if (!cfg || (await todayUse()).embeds >= 100) return;
    const recent = (await loadMems()).filter(m => m.ts > Date.now() - 7 * 864e5);
    const have = await store.get(recent.map(m => `e:${m.id}`));
    const todo = recent.filter(m => !have[`e:${m.id}`]).slice(0, 100);
    if (todo.length >= 10) await vectorsFor(cfg, todo, null);
  } catch (e) { console.warn('embedding backlog:', e.message); } finally { embedding = false; }
}

// Teleport: reuse an open tab of that page or open it, then scroll to the exact block.
// background = from an in-page note: never switch away from the tab you're reading.
async function teleport(id, background = false) {
  const k = `m:${id}`, m = (await store.get(k))[k];
  if (!m) return;
  let tab = (await chrome.tabs.query({})).find(t => t.url && pageOf(t.url) === pageOf(m.url));
  if (tab && !background) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else if (!tab) {
    tab = await chrome.tabs.create({ url: m.url, active: !background });
    await new Promise(res => {
      const done = (tid, info) => { if (tid === tab.id && info.status === 'complete') { chrome.tabs.onUpdated.removeListener(done); res(); } };
      chrome.tabs.onUpdated.addListener(done);
      chrome.tabs.get(tab.id).then(t => t.status === 'complete' && done(tab.id, t)); // may have finished already
      setTimeout(res, 15000);
    });
  }
  const msg = { type: 'teleport', anchor: m.anchor, y: m.y, title: m.ai?.title || m.pageTitle };
  for (let i = 0; i < 12; i++) { // the content script may still be starting
    try { await chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 }); return; } catch { await sleep(500); }
  }
}

// Fallback clock for tabs the page script can't see (PDF viewer, pages that block scripts): every 30 s,
// credit the focused tab if the person is at the keyboard and that tab hasn't reported on its own.
// The same tick pre-computes search vectors for new captures.
chrome.alarms.create('tick', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'tick') { enqueue(fallbackTime); embedBacklog(); } });
// the desk clock's timer ran out: one quiet note on the page you're on
// one alarm for the timer, re-armed whenever the clock changes (desk card or floating clock)
chrome.storage.onChanged.addListener(async ch => {
  if (!ch.clock) return;
  const c = ch.clock.newValue;
  await chrome.alarms.clear('clock');
  if (c?.mode === 'timer' && c.running) chrome.alarms.create('clock', { when: Math.max(Date.now() + 500, c.since + c.dur - c.acc) });
});
chrome.alarms.onAlarm.addListener(async a => {
  if (a.name !== 'clock') return;
  if ((await store.get('clock')).clock?.visible) return; // the floating clock shows it itself
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  toast(tab?.id, "TIME'S UP", ['⏱', 'Timer finished', 'Take a breath. Start another from the desk when ready.'], true);
});
async function fallbackTime() {
  if (settings.paused || (await chrome.idle.queryState(60)) !== 'active') return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.url || Date.now() - (lastReport[tab.id] || 0) < 35000) return;
  if (!(await chrome.windows.get(tab.windowId)).focused) return;
  let u;
  try { u = new URL(tab.url); } catch { return; }
  if (u.protocol === 'http:' || u.protocol === 'https:') await add(cleanHost(u.hostname), 0, 0, 30000, null);
}

// Refresh badge when the worker wakes (also resets it on a new day).
enqueue(async () => {
  const key = `day:${dayKey()}`;
  const s = await store.get(key);
  chrome.action.setBadgeText({ text: settings.paused ? '❚❚' : fmtBadge(sum(s[key]?.px) * PX_TO_M) });
});
