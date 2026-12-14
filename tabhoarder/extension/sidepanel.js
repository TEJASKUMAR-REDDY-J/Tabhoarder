// The desk: works on whatever you pick in the current tab. Selection follows you live; Pick block / Drag area
// inject a one-shot picker; Page and Tabs read the page or the window. Tools filter to what fits the pick.
import { el, load, dayKey, sum, PX_TO_M, fmtDist, fmtTime } from './lib.js';
import { getConfig, partialField, cost, priceFor } from './llm.js';
import { run, track, loadMems, diet } from './mind.js';
import { toolsFor, toolById, aiArgs, aiStory, textStats } from './tools.js';
import { wireSearch } from './ui.js';

const $ = id => document.getElementById(id);
const filterEl = $('filter'), rackEl = $('rack'); // swapped in and out of <main>, so keep the nodes
const store = chrome.storage.local;
const params = new URLSearchParams(location.search); // ?tab=<id> lets the e2e test open the desk as a normal tab
let tabId = null, windowId = null, subject = null, pinned = null, grabbed = null, view = 'rack';

$('date').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
$('connect').onclick = () => chrome.tabs.create({ url: 'setup.html' });
getConfig().then(c => { $('banner').hidden = !!c; });
wireSearch($('q'), $('results'));

// ---------------- reading the tab ----------------
function grabPage() { // runs inside the page
  const norm = s => (s || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const sel = getSelection(), selText = norm(String(sel));
  let selHtml = '';
  if (selText && sel.rangeCount) { const d = document.createElement('div'); for (let i = 0; i < sel.rangeCount; i++) d.append(sel.getRangeAt(i).cloneContents()); selHtml = d.innerHTML; }
  const main = document.querySelector('article, main, [role=main]') || document.body;
  return {
    url: location.href, title: document.title, lang: document.documentElement.lang || '',
    selText: selText.slice(0, 40000), selHtml: selHtml.slice(0, 400000),
    text: norm(main.innerText).slice(0, 60000), html: main.innerHTML.slice(0, 600000),
    tables: [...document.querySelectorAll('table')].filter(t => t.rows.length > 1).slice(0, 30).map(t => [...t.rows].slice(0, 1000).map(r => [...r.cells].map(c => norm(c.innerText)))),
    links: [...document.links].slice(0, 3000).map(a => ({ href: a.href, text: norm(a.innerText).slice(0, 120) })),
    headings: [...document.querySelectorAll('h1,h2,h3')].filter(h => norm(h.innerText)).slice(0, 300).map(h => ({ level: +h.tagName[1], text: norm(h.innerText).slice(0, 160) })),
    images: document.images.length,
  };
}

async function currentTab() {
  if (params.get('tab')) return chrome.tabs.get(+params.get('tab'));
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  return t;
}

async function grab() {
  const t = await currentTab();
  tabId = t?.id; windowId = t?.windowId;
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: grabPage });
    grabbed = result;
  } catch {
    grabbed = { url: t?.url || '', title: t?.title || 'This tab', text: '', html: '', selText: '', tables: [], links: [], headings: [], blocked: true };
  }
  return grabbed;
}

const pageSubject = g => ({ kind: 'page', title: g.title, url: g.url, text: g.text, html: g.html, page: { links: g.links, headings: g.headings, tables: g.tables, images: g.images, lang: g.lang } });
const selSubject = g => ({ kind: 'selection', title: g.title, url: g.url, text: g.selText, html: g.selHtml, anchor: g.selText.slice(0, 100) });

async function tabsSubject() {
  const tabs = (await chrome.tabs.query({ windowId })).filter(t => /^https?:/.test(t.url || ''));
  return { kind: 'tabs', title: `${tabs.length} tabs in this window`, tabs: tabs.map(t => ({ id: t.id, title: t.title, url: t.url, active: t.active })) };
}

// screenshot of the visible tab, cropped to a rect (CSS px); returns base64 JPEG (max 1024 px)
async function crop(rect) {
  const url = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 90 });
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const k = bmp.width / rect.vw, sx = rect.x * k, sy = rect.y * k, sw = Math.min(rect.w * k, bmp.width - sx), sh = Math.min(rect.h * k, bmp.height - sy);
  const f = Math.min(1, 1024 / Math.max(sw, sh));
  const c = new OffscreenCanvas(Math.max(1, Math.round(sw * f)), Math.max(1, Math.round(sh * f)));
  c.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  const u8 = new Uint8Array(await blob.arrayBuffer());
  let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

let pickWait = null;
async function pick(mode) {
  await chrome.scripting.executeScript({ target: { tabId }, func: m => { window.__thPickMode = m; }, args: [mode] });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['pick.js'] });
  chrome.tabs.update(tabId, { active: true }).catch(() => {});
  return new Promise(res => { pickWait = res; });
}

// ---------------- the subject ----------------
async function setKind(kind, fresh = true) {
  pinned = kind;
  for (const b of $('kinds').children) b.setAttribute('aria-pressed', b.dataset.k === kind);
  if (fresh || !grabbed) await grab();
  if (kind === 'selection') subject = grabbed.selText ? selSubject(grabbed) : pageSubject(grabbed);
  else if (kind === 'page') subject = pageSubject(grabbed);
  else if (kind === 'tabs') subject = await tabsSubject();
  else {
    $('sTitle').textContent = kind === 'block' ? 'Click a block on the page…' : 'Drag a box on the page…';
    $('sMeta').textContent = 'Esc on the page cancels'; $('sQuote').hidden = true;
    const p = await pick(kind);
    if (p.cancelled) return setKind(grabbed?.selText ? 'selection' : 'page', false);
    const image = (kind === 'region' || p.visual) && p.rect?.w > 4 ? await crop(p.rect).catch(() => null) : null;
    subject = { kind, title: grabbed.title, url: grabbed.url, text: p.text, html: kind === 'block' ? p.html : '', table: p.table && p.table.length > 1 ? p.table : null,
      links: p.links, image, anchor: p.anchor };
  }
  paintSubject();
}

function paintSubject() {
  const s = subject;
  if (s.kind === 'selection' && !grabbed.selText) s.kind = 'page';
  for (const b of $('kinds').children) {
    b.setAttribute('aria-pressed', b.dataset.k === s.kind);
    if (b.dataset.k === 'selection') b.disabled = !grabbed?.selText;
  }
  $('sTitle').textContent = s.kind === 'tabs' ? s.title : s.title || s.url || 'This tab';
  const meta = [], words = s.text ? textStats(s.text).words : 0;
  if (s.kind === 'tabs') meta.push('whole window');
  else meta.push(s.kind === 'page' ? 'whole page' : s.kind === 'selection' ? 'your selection' : s.kind === 'block' ? 'picked block' : 'dragged area');
  if (words) meta.push(`${words.toLocaleString()} words`);
  if (s.table) meta.push(`table ${s.table.length}×${s.table[0]?.length}`);
  if (grabbed?.blocked && s.kind === 'page') meta.push('browser page: only tab tools work here');
  $('sMeta').replaceChildren(...(s.image ? [el('img', { src: `data:image/jpeg;base64,${s.image}`, alt: '' })] : []), meta.join(' · '));
  const q = s.kind === 'selection' || s.kind === 'block' ? s.text : '';
  $('sQuote').hidden = !q; $('sQuote').textContent = q ? `“${q.slice(0, 300)}”` : '';
  if (view === 'rack') paintRack();
}

// ---------------- the tool rack ----------------
function paintRack() {
  view = 'rack';
  $('main').replaceChildren(filterEl, rackEl);
  const f = filterEl.value.trim().toLowerCase();
  const fits = toolsFor(subject).filter(t => !f || `${t.name} ${t.desc} ${t.glyph}`.toLowerCase().includes(f));
  const section = (title, list, note) => list.length ? [el('h3', {}, title, el('span', { textContent: note })), el('div', { className: 'grid' }, ...list.map(tile))] : [];
  rackEl.replaceChildren(
    ...section('Gemini desk', fits.filter(t => t.ai), '✦ streams'),
    ...section('Quick tools', fits.filter(t => !t.ai), 'instant · private'),
    ...(fits.length ? [] : [el('div', { className: 'empty', textContent: f ? 'No tool by that name for this pick.' : 'Pick something on the page to see tools.' })]));
}
const tile = t => {
  const b = el('button', { className: 'tool', title: t.desc },
    el('div', { className: 'g' }, t.glyph, t.ai ? el('i', { textContent: '✦ GEMINI' }) : ''), el('b', { textContent: t.name }), el('small', { textContent: t.desc }));
  b.onclick = () => openTool(t);
  return b;
};
filterEl.addEventListener('input', paintRack);
filterEl.addEventListener('keydown', e => { if (e.key === 'Enter') rackEl.querySelector('.tool')?.click(); });
addEventListener('keydown', e => {
  if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') { e.preventDefault(); if (view !== 'rack') paintRack(); filterEl.focus(); }
  if (e.key === 'Escape' && view !== 'rack') paintRack();
});

// ---------------- running a tool ----------------
const ctx = {
  closeTabs: async ids => { await chrome.tabs.remove(ids); return `Closed ${ids.length} tab${ids.length > 1 ? 's' : ''}.`; },
  groupTabs: async groups => {
    for (const [host, ids] of groups) { const g = await chrome.tabs.group({ tabIds: ids }); await chrome.tabGroups.update(g, { title: host, collapsed: false }); }
    return `Grouped ${groups.length} site${groups.length > 1 ? 's' : ''}.`;
  },
  hoard: async tabs => {
    const keep = tabs.find(t => t.active) || tabs[0], go = tabs.filter(t => t !== keep);
    const id = Date.now().toString(36);
    await store.set({ [`hoard:${id}`]: { id, ts: Date.now(), tabs: tabs.map(t => ({ title: t.title, url: t.url })) } });
    await chrome.tabs.remove(go.map(t => t.id));
    return `Hoarded ${tabs.length} tabs (kept this one open). Restore them from The Morgue.`;
  },
  setTheme: async (host, mode) => {
    const { themes = {} } = await store.get('themes');
    if (mode === 'off') delete themes[host]; else themes[host] = mode;
    await store.set({ themes });
    return mode === 'off' ? `${host} is back to its own look.` : `${host} is now ${mode}. Only this site.`;
  },
  scrollToHeading: i => chrome.scripting.executeScript({ target: { tabId }, args: [i],
    func: n => [...document.querySelectorAll('h1,h2,h3')].filter(h => h.innerText.trim())[n]?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }),
};

function openTool(t) {
  view = t.id;
  const story = el('div', { className: 'story' });
  const back = el('button', { className: 'back', textContent: '← All tools' });
  back.onclick = paintRack;
  $('main').replaceChildren(back, story);
  if (t.input) {
    const field = t.input.options ? el('select', {}, ...t.input.options.map(o => new Option(o, o, false, o === t.input.value))) : el('input', { placeholder: t.input.placeholder, value: t.input.value || '' });
    const go = el('button', { className: 'primary', textContent: 'Run' });
    const out = el('div');
    const fire = () => runTool(t, out, field.value.trim());
    go.onclick = fire;
    field.onkeydown = e => { if (e.key === 'Enter') fire(); };
    story.append(el('div', { className: 'kicker', textContent: `${t.ai ? '✦ ' : ''}${t.name}` }), el('div', { className: 'form' }, field, go), out);
    field.focus();
    if (t.input.options) fire(); // a sensible default runs straight away; change it and run again
  } else runTool(t, story);
}

async function tabTexts(s) { // AI tools on "Tabs" need each tab's words (up to 10 tabs)
  for (const t of s.tabs.slice(0, 10)) {
    if (t.text != null) continue;
    try { const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => (document.querySelector('article,main') || document.body).innerText.slice(0, 4000) }); t.text = result; }
    catch { t.text = ''; }
  }
}

async function runTool(t, out, input = '') {
  const kicker = el('div', { className: 'kicker', textContent: `${t.ai ? '✦ ' : ''}${t.name}` });
  if (!out.querySelector('.kicker') && !out.parentElement?.querySelector('.kicker')) out.append(kicker);
  const body = el('div', { className: 'story' });
  out.querySelector(':scope > .story')?.remove();
  out.append(body);
  try {
    if (!t.ai) return paintStory(body, await t.run(subject, ctx), t);
    const cfg = await getConfig();
    if (!cfg) { body.append(el('p', { textContent: 'This tool needs your Gemini key. Open “Gemini key” above; it takes a minute.' })); return; }
    if (subject.kind === 'tabs') { body.append(el('div', { className: 'meta', textContent: 'Reading your tabs…' })); await tabTexts(subject); body.replaceChildren(); }
    const live = el(t.stream ? 'p' : 'div', { className: 'streaming', textContent: t.stream ? '' : 'Setting type…' });
    body.append(live);
    const r = await run(cfg, aiArgs(t, subject, input), {
      onDelta: txt => { if (t.stream) live.textContent = partialField(txt, t.stream); },
      onRetry: errs => { live.textContent = `Reply didn't match the form (${errs[0]}). Asking again…`; },
    });
    track(r, cost(r.usage, priceFor(r.model)));
    body.replaceChildren();
    if (!r.ok) { body.append(el('p', { textContent: `Gemini's reply failed validation twice: ${r.errors.join('; ')}` })); return; }
    paintStory(body, aiStory(t, r.data), t, `Gemini · ${r.model} · ${(r.ms / 1000).toFixed(1)} s · ${r.validFirst ? 'valid JSON' : 'valid after 1 retry'}`);
  } catch (e) {
    body.replaceChildren(el('p', { textContent: e.status === 429 ? 'Gemini is busy on every model you set. Try again in a minute.' : `Couldn't finish: ${e.message}` }));
  }
}

function paintStory(body, s, t, meta = 'Done here in your browser · nothing sent') {
  const add = (...n) => body.append(...n.filter(Boolean));
  if (s.headline) add(el('h2', { textContent: s.headline }));
  if (s.dek) add(el('div', { className: 'dek', textContent: s.dek }));
  if (s.image) add(el('img', { className: 'shot', src: s.image, alt: '' }));
  for (const p of s.paras || []) if (p) add(el('p', { textContent: p }));
  if (s.list?.length) add(el('ul', {}, ...s.list.map(x => el('li', { textContent: x }))));
  if (s.checklist?.length) add(el('div', { className: 'check' }, ...s.checklist.map(x => el('label', {}, el('input', { type: 'checkbox' }), x))));
  if (s.pairs?.length) add(el('dl', {}, ...s.pairs.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: String(v) })])));
  if (s.table) add(el('div', { className: 'tablewrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...s.table.columns.map(c => el('th', { textContent: c })))),
    el('tbody', {}, ...s.table.rows.slice(0, 200).map(r => el('tr', {}, ...r.map(c => el('td', { textContent: c }))))))));
  for (const q of s.quotes || []) if (q) add(el('blockquote', { textContent: q }));
  if (s.cards?.length) add(...s.cards.map(c => el('details', {}, el('summary', { textContent: c.q }), el('p', { textContent: c.a }))));
  if (s.swatches?.length) add(el('div', { className: 'swatches' }, ...s.swatches.map(h => {
    const b = el('button', { textContent: h, title: 'Copy' }); b.style.background = h; b.style.color = lum(h) > 0.55 ? '#161512' : '#f7f3ea';
    b.onclick = () => copy(h, `Copied ${h}`); return b;
  })));
  if (s.outline?.length) add(el('div', { className: 'outline' }, ...s.outline.map((h, i) => {
    const b = el('button', { textContent: `${'  '.repeat(h.level - 1)}${h.text}` }); b.style.paddingLeft = `${(h.level - 1) * 14}px`;
    b.onclick = () => ctx.scrollToHeading(i); return b;
  })));
  if (s.code) add(el('pre', { textContent: s.code }));
  const flash = el('div', { className: 'flash' });
  const bar = el('div', { className: 'bar' });
  if (s.copy) bar.append(button('Copy', () => copy(s.copy, 'Copied to clipboard')));
  if (s.download) bar.append(button('Download', () => download(s.download)));
  if (subject.kind !== 'tabs' && (s.copy || s.image)) bar.append(button('File it', () => fileIt(t, s).then(() => say('Filed in The Morgue'))));
  for (const a of s.actions || []) bar.append(button(a.label, async () => say(await a.run(ctx) || 'Done'), true));
  add(bar, el('div', { className: 'meta', textContent: meta }), flash);
  function say(m) { flash.textContent = m; }
  async function copy(text, m) { await navigator.clipboard.writeText(text); say(m); }
}
const button = (label, fn, primary) => { const b = el('button', { textContent: label, className: primary ? 'primary' : '' }); b.onclick = fn; return b; };
const lum = h => { const n = parseInt(h.slice(1), 16); return (0.2126 * (n >> 16) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255)) / 255; };
function download({ name, mime, text, dataUrl }) {
  const a = el('a', { href: dataUrl || URL.createObjectURL(new Blob([text], { type: mime })), download: name });
  a.click();
}

// "File it": the clipping joins your reading memory (searchable, teleport-able) in The Morgue.
async function fileIt(t, s) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const host = (() => { try { return new URL(subject.url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
  const m = { id, ts: Date.now(), url: subject.url, host, pageTitle: subject.title, y: 0, dwellMs: 0, clip: true, tool: t.name, visual: !!subject.image, star: false,
    anchor: { text: (subject.anchor || '').slice(0, 100), src: '' }, text: [`[${t.name}] ${s.headline || ''}`, (s.copy || '').slice(0, 1500), (subject.text || '').slice(0, 1200)].join('\n').trim() };
  await store.set({ [`m:${id}`]: m, ...(subject.image ? { [`s:${id}`]: subject.image, [`t:${id}`]: `data:image/jpeg;base64,${subject.image}` } : {}) });
}

// ---------------- live updates ----------------
for (const b of $('kinds').children) b.onclick = () => setKind(b.dataset.k);
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.tab?.id !== tabId) return;
  if (msg?.type === 'picked' && pickWait) { const w = pickWait; pickWait = null; w(msg); }
  if (msg?.type === 'selection' && (pinned === null || pinned === 'selection' || pinned === 'page') && !pickWait) {
    clearTimeout(selT); selT = setTimeout(async () => { await grab(); subject = grabbed.selText ? selSubject(grabbed) : pageSubject(grabbed); pinned = null; paintSubject(); }, 150);
  }
});
let selT;
const follow = async () => { if (params.get('tab')) return; pinned = null; view = 'rack'; await grab(); subject = grabbed.selText ? selSubject(grabbed) : pageSubject(grabbed); paintRack(); paintSubject(); };
chrome.tabs.onActivated.addListener(({ windowId: w }) => { if (w === windowId) follow(); });
chrome.tabs.onUpdated.addListener((id, info) => { if (id === tabId && info.status === 'complete') follow(); });

// right-click menu (background stores what you chose; we pick it up here)
async function pending() {
  const { pending: p } = await chrome.storage.session.get('pending');
  if (!p || Date.now() - p.at > 30000) return;
  await chrome.storage.session.remove('pending');
  await grab();
  if (p.srcUrl) {
    try {
      const bmp = await createImageBitmap(await (await fetch(p.srcUrl)).blob());
      const f = Math.min(1, 1024 / Math.max(bmp.width, bmp.height)), c = new OffscreenCanvas(Math.round(bmp.width * f), Math.round(bmp.height * f));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const u8 = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer());
      let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
      subject = { kind: 'block', title: grabbed.title, url: grabbed.url, text: p.alt || '', image: btoa(s), anchor: '' };
    } catch { subject = pageSubject(grabbed); }
  } else subject = grabbed.selText ? selSubject(grabbed) : pageSubject(grabbed);
  paintSubject();
  if (p.tool && toolById(p.tool)) openTool(toolById(p.tool));
}
chrome.storage.session.onChanged.addListener(c => { if (c.pending?.newValue) pending(); });

// ---------------- today's report ----------------
async function report() {
  const { days, time } = await load(), k = dayKey();
  $('rDist').textContent = fmtDist(sum(days[k]) * PX_TO_M);
  $('rTime').textContent = fmtTime(sum(time[k]));
  const start = new Date().setHours(0, 0, 0, 0);
  $('rSig').textContent = fmtTime(diet((await loadMems()).filter(m => m.ts >= start)).signal);
}

await follow();
if (params.get('tab')) { await grab(); subject = grabbed.selText ? selSubject(grabbed) : pageSubject(grabbed); paintSubject(); }
pending();
report();
