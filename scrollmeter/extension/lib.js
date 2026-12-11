// Shared logic for background, popup and stats pages. No chrome.* calls at import time (unit-testable in Node).

// ponytail: CSS px = 1/96 inch by spec. Real screens differ a bit (zoom, DPI); good enough for "how far did I scroll".
export const PX_TO_M = 0.0254 / 96;

export const DEFAULTS = { limitM: 200, nudges: true };
export const KEEP_DAYS = 400; // one small record per day, so long history stays cheap

// Order = colour slot order (validated adjacent-pair CVD safe). "other" is the neutral fold bucket.
export const CATEGORIES = [
  { id: 'work',     label: 'Work & Mail',     persona: 'The Inbox Climber' },
  { id: 'social',   label: 'Social',          persona: 'The Feed Surfer' },
  { id: 'learning', label: 'Learning',        persona: 'The Knowledge Diver' },
  { id: 'shopping', label: 'Shopping & Food', persona: 'The Cart Cruiser' },
  { id: 'video',    label: 'Video & Music',   persona: 'The Binge Scroller' },
  { id: 'dev',      label: 'Dev & Tech',      persona: 'The Stack Spelunker' },
  { id: 'news',     label: 'News & Reading',  persona: 'The Headline Hunter' },
  { id: 'other',    label: 'Other',           persona: 'The Wanderer' },
];
export const CAT = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));
export const FOCUS = ['work', 'learning', 'dev'];
export const FEED = ['social', 'video', 'shopping'];
export const ZOMBIE_CATS = ['social', 'video']; // zombie alerts only here; work/learning sites never nag

const SITES = {
  work: 'mail.google.com docs.google.com drive.google.com sheets.google.com slides.google.com calendar.google.com meet.google.com outlook.live.com outlook.office.com office.com teams.microsoft.com notion.so slack.com atlassian.net trello.com asana.com figma.com canva.com zoom.us airtable.com',
  social: 'facebook.com instagram.com x.com twitter.com threads.net reddit.com linkedin.com snapchat.com pinterest.com tumblr.com quora.com discord.com bsky.app mastodon.social web.whatsapp.com web.telegram.org sharechat.com',
  learning: 'wikipedia.org coursera.org udemy.com edx.org khanacademy.org theschoolof.ai nptel.ac.in duolingo.com w3schools.com geeksforgeeks.org freecodecamp.org brilliant.org scholar.google.com arxiv.org',
  shopping: 'amazon.com amazon.in flipkart.com myntra.com ajio.com meesho.com nykaa.com ebay.com etsy.com aliexpress.com walmart.com bigbasket.com blinkit.com zeptonow.com swiggy.com zomato.com croma.com',
  video: 'youtube.com netflix.com primevideo.com hotstar.com jiocinema.com twitch.tv vimeo.com tiktok.com disneyplus.com hulu.com sonyliv.com zee5.com mxplayer.in spotify.com music.youtube.com',
  dev: 'github.com gitlab.com stackoverflow.com stackexchange.com developer.mozilla.org npmjs.com pypi.org huggingface.co kaggle.com vercel.com docs.python.org chatgpt.com claude.ai',
  news: 'news.google.com bbc.com bbc.co.uk cnn.com nytimes.com theguardian.com indiatimes.com ndtv.com thehindu.com hindustantimes.com indianexpress.com reuters.com bloomberg.com medium.com substack.com news.ycombinator.com theverge.com techcrunch.com moneycontrol.com',
};
const SITE_MAP = new Map(Object.entries(SITES).flatMap(([cat, list]) => list.split(' ').map(d => [d, cat])));

// ponytail: keyword guess for unknown sites; misses happen, user can re-categorise any site on the stats page.
const KEYWORDS = [
  ['learning', /learn|course|academy|tutorial|school|universit|\.edu$|\.ac\.[a-z]+$/],
  ['shopping', /shop|store|mart|cart|deals/],
  ['news',     /news|times|herald|daily|journal|blog/],
  ['video',    /video|movie|stream|watch|tv$/],
  ['dev',      /dev|code|git|docs\./],
  ['social',   /social|forum|community|chat/],
];

export const cleanHost = h => (h || '').toLowerCase().replace(/^www\./, '');

export function categorize(host, overrides = {}) {
  host = cleanHost(host);
  if (overrides[host] && CAT[overrides[host]]) return overrides[host];
  // Most specific match wins: a.news.google.com -> news.google.com before google.com
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const hit = SITE_MAP.get(parts.slice(i).join('.'));
    if (hit) return hit;
  }
  for (const [cat, re] of KEYWORDS) if (re.test(host)) return cat;
  return 'other';
}

// [emoji, name, metres]
export const LANDMARKS = [
  ['🦒', 'giraffe', 5.5],
  ['🚌', 'city bus', 12],
  ['🐋', 'blue whale', 30],
  ['🏛️', 'Qutub Minar', 73],
  ['🗽', 'Statue of Liberty', 93],
  ['⚽', 'football pitch', 105],
  ['🔺', 'Great Pyramid', 139],
  ['🗼', 'Eiffel Tower', 330],
  ['🏙️', 'Empire State Building', 443],
  ['🏗️', 'Burj Khalifa', 828],
  ['🌉', 'Golden Gate Bridge', 2737],
  ['🏔️', 'Mount Everest', 8849],
  ['🏃', 'marathon', 42195],
  ['🚀', 'edge of space', 100000],
  ['🚆', 'Mumbai to Pune', 150000],
  ['🛰️', 'ISS orbit height', 408000],
  ['🛣️', 'Delhi to Mumbai', 1400000],
  ['🗺️', 'Kashmir to Kanyakumari', 3214000],
  ['🧱', 'Great Wall of China', 21196000],
  ['🌍', 'trip around the Earth', 40075000],
  ['🌕', 'trip to the Moon', 384400000],
];

export function compare(m) {
  let best = null;
  for (const l of LANDMARKS) if (l[2] <= m) best = l;
  if (!best) return `${Math.round((m / LANDMARKS[0][2]) * 100)}% of a ${LANDMARKS[0][1]} ${LANDMARKS[0][0]}`;
  const x = m / best[2];
  return `${x < 10 ? x.toFixed(1) : Math.round(x)}× ${best[1]} ${best[0]}`;
}

// [emoji, name, km/h] for "top thumb speed"
export const SPEEDS = [
  ['🐢', 'a tortoise', 0.3],
  ['🚶', 'walking', 5],
  ['🏃', 'jogging', 9],
  ['🚲', 'cycling', 18],
  ['🐎', 'a galloping horse', 45],
  ['🏎️', 'a race car leaving the pits', 80],
];
export const kmh = mps => mps * 3.6;
export function speedCompare(mps) {
  const v = kmh(mps);
  let best = null;
  for (const s of SPEEDS) if (s[2] <= v) best = s;
  return best ? `faster than ${best[1]} ${best[0]}` : 'a gentle stroll 🐌';
}
export const fmtSpeed = mps => `${kmh(mps).toFixed(1)} km/h`;

// The landmark crossed when a total goes from `before` to `after` metres (biggest one if several).
export function crossed(before, after) {
  let hit = null;
  for (const l of LANDMARKS) if (before < l[2] && after >= l[2]) hit = l;
  return hit;
}

export function fmtDist(m) {
  if (m < 1000) return `${m > 0 && m < 10 ? m.toFixed(1) : Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
}

export function fmtBadge(m) {
  if (m < 1) return '';
  if (m < 1000) return `${Math.round(m)}m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)}k`;
}

export const dayKey = (d = new Date()) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD, local time

export function lastDays(n, end = new Date()) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) { const d = new Date(end); d.setDate(d.getDate() - i); out.push(dayKey(d)); }
  return out;
}

export const sum = obj => Object.values(obj || {}).reduce((a, b) => a + b, 0);

// days: {day: {host: px}} -> {host: px} over given keys
export function hostTotals(days, keys) {
  const t = {};
  for (const k of keys) for (const [h, px] of Object.entries(days[k] || {})) t[h] = (t[h] || 0) + px;
  return t;
}

export function catTotals(hosts, overrides) {
  const t = Object.fromEntries(CATEGORIES.map(c => [c.id, 0]));
  for (const [h, px] of Object.entries(hosts)) t[categorize(h, overrides)] += px;
  return t;
}

export function topCat(cats) {
  let best = 'other', v = 0;
  for (const [c, px] of Object.entries(cats)) if (px > v) { best = c; v = px; }
  return best;
}

export const fmtTime = ms => {
  if (ms > 0 && ms < 60000) return `${Math.round(ms / 1000)}s`;
  const min = Math.round((ms || 0) / 60000);
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
};

// Doomscroll index = metres per active minute.
// ponytail: thresholds eyeballed (article reading ~0.5 m/min, feed flicking 3+ m/min); tune here if they feel off.
export const pace = (m, ms) => (ms > 0 ? m / (ms / 60000) : 0);
export function paceLabel(p) {
  if (p >= 3) return ['🧟', 'Doomscrolling'];
  if (p >= 1) return ['👀', 'Browsing'];
  if (p > 0) return ['📖', 'Reading'];
  return ['·', 'No data'];
}

// ponytail: joke physics. ~2 cal per metre of thumb travel; it's meant to be tiny.
export const calories = m => m * 0.002;
const FOODS = [['🍚', 'grain of rice', 'grains of rice', 0.03], ['🫐', 'blueberry', 'blueberries', 0.8], ['🍇', 'grape', 'grapes', 3], ['🍪', 'cookie', 'cookies', 50]];
export function calorieCompare(kcal) {
  let f = null;
  for (const x of FOODS) if (kcal >= x[3]) f = x;
  if (!f) return 'less than one grain of rice 🍚';
  const n = Math.floor(kcal / f[3]);
  return `≈ ${n} ${n === 1 ? f[1] : f[2]} ${f[0]}`;
}

const dayDiff = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 864e5);
// Longest run of consecutive calendar days where test(day) holds.
function longestRun(keys, test) {
  let best = 0, run = 0, prev = null;
  for (const k of keys) {
    run = test(k) ? (prev && dayDiff(prev, k) === 1 && run ? run + 1 : 1) : 0;
    prev = k;
    best = Math.max(best, run);
  }
  return best;
}

// Badges, Common -> Legendary. `progress` = [current, goal, unit] for the long-haul ones.
export function achievements({ days = {}, time = {}, peaks = {}, zombies = {}, overrides = {}, settings = DEFAULTS, life }) {
  const keys = Object.keys(days).sort();
  const info = Object.fromEntries(keys.map(k => {
    const cats = catTotals(days[k], overrides);
    const m = sum(days[k]) * PX_TO_M;
    const f = FOCUS.reduce((a, c) => a + cats[c], 0), d = FEED.reduce((a, c) => a + cats[c], 0);
    return [k, { cats, m, focus: f > d && m >= 20, used: CATEGORIES.filter(c => c.id !== 'other' && cats[c.id] > 0).length, sites: Object.keys(days[k]).length }];
  }));
  const any = fn => keys.some(k => fn(info[k]));
  const lifeM = (life ? life.px : keys.reduce((a, k) => sum(days[k]) + a, 0)) * PX_TO_M;
  const lifeSites = life ? Object.keys(life.sites || {}).length : new Set(keys.flatMap(k => Object.keys(days[k]))).size;
  const topKmh = Math.max(0, ...Object.values(peaks)) * 3.6;
  const bestDay = Math.max(0, ...keys.map(k => info[k].m));
  const focusRun = longestRun(keys, k => info[k].focus);
  const underRun = longestRun(keys, k => info[k].m > 0 && info[k].m < settings.limitM);
  const learnH = Object.values(time).reduce((a, d) => a + Object.entries(d).reduce((b, [h, ms]) => b + (categorize(h, overrides) === 'learning' ? ms : 0), 0), 0) / 36e5;
  const km = m => m / 1000;
  return [
    ['Common', '🌱', 'First Scroll', 'Scroll anything at all', lifeM > 0],
    ['Common', '🧘', 'Focus Day', 'More focus than feed in a day', focusRun >= 1],
    ['Common', '🧭', 'Explorer', '25 different sites in a day', any(x => x.sites >= 25)],
    ['Common', '⏳', 'Hour of Scroll', '60 active minutes in a day', Object.values(time).some(d => sum(d) >= 36e5)],
    ['Common', '🧟', 'Zombie Survivor', 'Get a zombie-mode alert', sum(zombies) > 0],
    ['Rare', '⚡', 'Speed Demon', 'Flick at 10 km/h', topKmh >= 10, [topKmh, 10, 'km/h']],
    ['Rare', '🛡️', 'Limit Keeper', '3 days in a row under your limit', underRun >= 3, [underRun, 3, 'days']],
    ['Rare', '🌈', 'Full Spectrum', 'All 7 categories in one day', any(x => x.used >= 7)],
    ['Rare', '📚', 'Bookworm', 'Learning is 40% of a day', any(x => x.m >= 20 && x.cats.learning * PX_TO_M >= 0.4 * x.m)],
    ['Rare', '🦾', 'Iron Thumb', '1 km in a single day', bestDay >= 1000, [km(bestDay), 1, 'km']],
    ['Epic', '🎯', 'Focus Week', '7 focus days in a row', focusRun >= 7, [focusRun, 7, 'days']],
    ['Epic', '🏃', 'Marathon Thumb', '42.2 km lifetime', lifeM >= 42195, [km(lifeM), 42.2, 'km']],
    ['Epic', '🗺️', 'Cartographer', '250 different sites lifetime', lifeSites >= 250, [lifeSites, 250, 'sites']],
    ['Epic', '🎓', 'Scholar', '50 hours on learning sites', learnH >= 50, [learnH, 50, 'h']],
    ['Epic', '🌋', 'Volcanic Thumb', '5 km in a single day', bestDay >= 5000, [km(bestDay), 5, 'km']],
    ['Legendary', '🏯', 'Limit Legend', '30 days in a row under your limit', underRun >= 30, [underRun, 30, 'days']],
    ['Legendary', '🕉️', 'Monk Mode', '30 focus days in a row', focusRun >= 30, [focusRun, 30, 'days']],
    ['Legendary', '🌀', 'Sonic Thumb', 'Flick at 30 km/h', topKmh >= 30, [topKmh, 30, 'km/h']],
    ['Legendary', '🚀', 'Edge of Space', '100 km lifetime', lifeM >= 1e5, [km(lifeM), 100, 'km']],
    ['Legendary', '🌏', 'Thumb Odyssey', '1,000 km lifetime', lifeM >= 1e6, [km(lifeM), 1000, 'km']],
  ].map(([tier, e, name, how, got, progress]) => ({ tier, e, name, how, got, progress }));
}

// Tiny DOM helper for the pages: el('li', {className: 'x'}, child, 'text')
export function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

// Storage layout: "day:YYYY-MM-DD" -> {px:{host}, ms:{host}, peak, z, nudged}; "life" -> {px, ms, sites:{host:1}}.
// Pages get it reshaped into per-metric maps.
export async function load() {
  // ponytail: outside the extension (file preview, video screenshots) fall back to demo data.
  if (!globalThis.chrome?.storage) return demoData();
  const s = await chrome.storage.local.get(null);
  const days = {}, time = {}, peaks = {}, zombies = {};
  for (const [key, d] of Object.entries(s)) {
    if (!key.startsWith('day:')) continue;
    const k = key.slice(4);
    days[k] = d.px || {}; time[k] = d.ms || {};
    if (d.peak) peaks[k] = d.peak;
    if (d.z) zombies[k] = d.z;
  }
  return { days, time, peaks, zombies, life: s.life || lifeFrom(days, time), overrides: s.overrides || {}, settings: { ...DEFAULTS, ...s.settings } };
}

export const lifeFrom = (days, time) => ({
  px: Object.values(days).reduce((a, d) => a + sum(d), 0),
  ms: Object.values(time).reduce((a, d) => a + sum(d), 0),
  sites: Object.fromEntries(Object.values(days).flatMap(d => Object.keys(d)).map(h => [h, 1])),
});

export async function save(patch) {
  if (globalThis.chrome?.storage) await chrome.storage.local.set(patch);
}

function demoData() {
  // [host, metres/day, metres per active minute]
  const mix = [['instagram.com', 70, 4.2], ['youtube.com', 55, 2.2], ['reddit.com', 40, 3.6], ['x.com', 25, 3.9], ['amazon.in', 22, 1.6],
    ['mail.google.com', 18, 0.9], ['github.com', 16, 0.7], ['theschoolof.ai', 14, 0.5], ['wikipedia.org', 10, 0.6], ['ndtv.com', 9, 1.2],
    ['docs.google.com', 8, 0.4], ['flipkart.com', 7, 1.8], ['stackoverflow.com', 6, 0.8], ['medium.com', 5, 0.7], ['swiggy.com', 4, 1.5], ['randomrecipes.net', 3, 1]];
  const days = {}, time = {}, peaks = {}, zombies = {};
  lastDays(120).forEach((k, i) => {
    if (i < 100 && Math.sin(i * 12.9898) > 0.82) return; // a few days off
    peaks[k] = 1.1 + 1.9 * Math.abs(Math.sin(i * 2.3)); // m/s
    if (i % 9 === 0) zombies[k] = 1;
    const w = 0.35 + 0.65 * Math.abs(Math.sin(i * 1.7)) + (new Date(k + 'T12:00').getDay() % 6 === 0 ? 0.45 : 0);
    days[k] = {}; time[k] = {};
    mix.forEach(([h, m, p], j) => {
      const mm = m * w * (0.6 + 0.4 * Math.abs(Math.cos(i + j)));
      days[k][h] = mm / PX_TO_M;
      time[k][h] = (mm / p) * 60000;
    });
  });
  return { days, time, peaks, zombies, life: lifeFrom(days, time), overrides: {}, settings: { ...DEFAULTS } };
}
