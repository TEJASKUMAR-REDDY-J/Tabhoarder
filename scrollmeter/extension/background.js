import {
  PX_TO_M, DEFAULTS, KEEP_DAYS, ZOMBIE_CATS, dayKey, lastDays, sum, fmtBadge, fmtDist, compare, crossed, cleanHost, categorize,
} from './lib.js';

chrome.action.setBadgeBackgroundColor({ color: '#1b1a17' });
chrome.action.setBadgeTextColor?.({ color: '#ece8df' });

// One write at a time: many tabs report at once, and get-then-set would otherwise lose updates.
let queue = Promise.resolve();
const enqueue = fn => (queue = queue.then(fn).catch(console.error));
const toast = (tabId, title, text) => tabId != null && chrome.tabs.sendMessage(tabId, { type: 'toast', title, text }, { frameId: 0 }).catch(() => {});
const cap = s => s[0].toUpperCase() + s.slice(1);

const lastReport = {}; // tabId -> last time its page reported (so the fallback timer never double counts)

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!sender.tab) return;
  let host;
  try { host = cleanHost(new URL(sender.tab.url).hostname); } catch { return; } // iframes count toward the page you're on
  lastReport[sender.tab.id] = Date.now();
  if (!host) return;
  // content scripts run on untrusted pages: accept only sane numbers
  if (msg?.type === 'scroll') {
    const px = Number(msg.px) || 0, peak = Number(msg.peak) || 0, ms = Number(msg.ms) || 0;
    if (px < 0 || px > 5e6 || peak < 0 || peak > 2e5 || ms < 0 || ms > 6e4 || px + ms === 0) return;
    enqueue(() => add(host, px, peak, ms, sender.tab.id));
  } else if (msg?.type === 'zombie') {
    const min = Math.round(Number(msg.min));
    if (min > 0 && min < 1000) enqueue(() => zombie(host, min, sender.tab.id));
  }
});

// Only today's record and the small lifetime counter are read and written: a few KB, however long the history.
let prunedOn = '';
async function add(host, px, peakPx, ms, tabId) {
  const k = dayKey(), key = `day:${k}`;
  const s = await chrome.storage.local.get([key, 'life', 'settings']);
  const day = s[key] || { px: {}, ms: {} };
  const life = s.life || { px: 0, ms: 0, sites: {} };
  const settings = { ...DEFAULTS, ...s.settings };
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
    else if (l) toast(tabId, 'LANDMARK UNLOCKED', [l[0], cap(l[1]), `${fmtDist(l[2])}. Your thumb just climbed it today.`]);
    if (m >= settings.limitM && !day.nudged) {
      day.nudged = true;
      toast(tabId, 'DAILY LIMIT REACHED', ['🛑', `${fmtDist(m)} today`, `That's ${compare(m)}. Maybe give those thumbs a break?`]);
    }
  }
  await chrome.storage.local.set({ [key]: day, life });
  chrome.action.setBadgeText({ text: fmtBadge(m) });
  if (prunedOn !== k) { prunedOn = k; prune(); }
}

async function prune() {
  const cutoff = `day:${lastDays(KEEP_DAYS)[0]}`;
  const old = (await chrome.storage.local.getKeys()).filter(x => x.startsWith('day:') && x < cutoff);
  if (old.length) await chrome.storage.local.remove(old);
}

async function zombie(host, min, tabId) {
  const k = dayKey(), key = `day:${k}`;
  const s = await chrome.storage.local.get([key, 'overrides', 'settings']);
  if (!ZOMBIE_CATS.includes(categorize(host, s.overrides || {}))) return; // only feeds (social/video) get nagged
  const day = s[key] || { px: {}, ms: {} };
  day.z = (day.z || 0) + 1;
  await chrome.storage.local.set({ [key]: day });
  if ({ ...DEFAULTS, ...s.settings }.nudges) {
    toast(tabId, 'ZOMBIE MODE DETECTED', ['🧟', `${min} minutes of nonstop scrolling`, `On ${host}, no clicks, just thumb. Blink twice if you're still in there.`]);
  }
}

// Fallback clock for tabs the page script can't see (PDF viewer, pages that block scripts): every 30 s,
// credit the focused tab if the person is at the keyboard and that tab hasn't reported on its own.
chrome.alarms.create('tick', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(a => a.name === 'tick' && enqueue(fallbackTime));
async function fallbackTime() {
  if ((await chrome.idle.queryState(60)) !== 'active') return;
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
  const s = await chrome.storage.local.get(key);
  chrome.action.setBadgeText({ text: fmtBadge(sum(s[key]?.px) * PX_TO_M) });
});
