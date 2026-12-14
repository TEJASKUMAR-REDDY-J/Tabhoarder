import { el, fmtTime, load, dayKey, lastDays, sum } from './lib.js';
import { getConfig, partialField, cost, priceFor } from './llm.js';
import { loadMems, diet, focusPattern, distillArgs, run, track, todayUse, toMarkdown } from './mind.js';
import { card, thumbsFor, wireSearch } from './ui.js';

const $ = id => document.getElementById(id);
const store = chrome.storage.local;
const pageOf = u => u.split('#')[0];
const seg = (id, fn) => $(id).addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  for (const x of $(id).children) x.setAttribute('aria-pressed', x === b);
  fn(b.dataset);
});
const download = (name, text) => Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), download: name }).click();

let { settings, time } = await load();
const { ai } = await store.get('ai');
$('banner').hidden = !!ai?.key;
$('connect').onclick = () => (location.href = 'setup.html');
wireSearch($('q'), $('results'));

let mems = [], range = 1, filter = 'today';
const since = d => new Date(lastDays(d)[0] + 'T00:00').getTime();

function renderDiet() {
  const list = mems.filter(m => m.ts >= since(range));
  const active = lastDays(range).reduce((a, k) => a + sum(time[k]), 0);
  const d = diet(list, active);
  $('diet').replaceChildren(...[[d.signal, 'var(--signal)'], [d.grazing, 'var(--grazing)'], [d.skim, 'var(--c-other)']].filter(([v]) => v > 0)
    .map(([v, c]) => { const i = el('i'); i.style.cssText = `flex:${v};background:${c}`; return i; }));
  $('diet').setAttribute('aria-label', `Signal ${fmtTime(d.signal)}, grazing ${fmtTime(d.grazing)}, skimmed ${fmtTime(d.skim)}`);
  $('dSig').textContent = fmtTime(d.signal); $('dGra').textContent = fmtTime(d.grazing); $('dSki').textContent = fmtTime(d.skim);
  const f = focusPattern(mems.filter(m => m.ts >= since(30)));
  const max = Math.max(1, ...f.all);
  $('hours').replaceChildren(...f.all.map((v, h) => {
    const s = el('span', { title: `${h}:00 · signal ${fmtTime(f.sig[h])} of ${fmtTime(v)}` }); s.style.cssText = `height:${(f.sig[h] / max) * 100}%;background:var(--signal)`;
    const o = el('span'); o.style.cssText = `height:${((v - f.sig[h]) / max) * 100}%;background:var(--track)`;
    return el('i', {}, s, o);
  }));
  $('insight').textContent = f.text;
}

async function renderFeed() {
  const cut = { today: since(1), week: since(7) }[filter] || 0;
  const list = mems.filter(m => m.ts >= cut && (filter !== 'star' || m.star) && (filter !== 'spot' || m.spot)).sort((a, b) => b.ts - a.ts).slice(0, 200);
  const th = await thumbsFor(list);
  $('feed').replaceChildren(...list.map(m => card(m, th, { onChange: refresh })));
  if (!list.length) $('feed').append(el('li', { className: 'empty', textContent: filter === 'today' ? 'Nothing captured yet today. Stop on something worth reading.' : 'Nothing here.' }));
  const use = await todayUse();
  $('ai').replaceChildren(
    el('span', { textContent: `${mems.length} captures stored locally · ${mems.filter(m => m.visual).length} images` }),
    ...(ai?.model ? [el('span', { textContent: `Model: ${[ai.model, ...(ai.fallbacks || [])].join(' → ')}` })] : []),
    el('span', { textContent: `Today: ${use.calls} Gemini answers · ${use.embeds} embedding calls · ${(use.prompt + use.output).toLocaleString()} tokens · $${use.cost.toFixed(4)}` }));
}

async function refresh() { mems = await loadMems(); renderDiet(); renderFeed(); renderHoards(); }

// windows hoarded from the desk: reopen all, or one link at a time
async function renderHoards() {
  const all = await store.get(null);
  const list = Object.entries(all).filter(([k]) => k.startsWith('hoard:')).map(([, v]) => v).sort((a, b) => b.ts - a.ts);
  $('hoardCard').hidden = !list.length;
  $('hoards').replaceChildren(...list.map(h => {
    const open = el('button', { textContent: 'Reopen all' }), del = el('button', { textContent: 'Delete' });
    open.onclick = async () => { const w = await chrome.windows.create({ url: h.tabs.map(t => t.url) }); return w; };
    del.onclick = async () => { await store.remove(`hoard:${h.id}`); renderHoards(); };
    return el('li', { style: 'display:grid;gap:6px;padding:10px 4px;border-bottom:1px dotted var(--hair)' },
      el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap' },
        el('b', { style: 'font:800 17px var(--serif)', textContent: `${h.tabs.length} tabs · ${new Date(h.ts).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` }),
        el('span', { style: 'display:flex;gap:6px' }, open, del)),
      el('details', {}, el('summary', { textContent: h.tabs.slice(0, 3).map(t => t.title).join(' · ') + (h.tabs.length > 3 ? ' …' : '') }),
        el('ul', {}, ...h.tabs.map(t => el('li', {}, el('a', { href: t.url, target: '_blank', textContent: t.title || t.url }))))));
  }));
}
seg('range', d => { range = +d.d; renderDiet(); });
seg('filter', d => { filter = d.f; renderFeed(); });
let t;
chrome.storage.onChanged.addListener(c => { if (Object.keys(c).some(k => /^(m:|use:|hoard:)/.test(k))) { clearTimeout(t); t = setTimeout(refresh, 300); } });
await refresh();

$('export').onclick = () => {
  const cut = { today: since(1), week: since(7) }[filter] || 0;
  const list = mems.filter(m => m.ts >= cut && (filter !== 'star' || m.star)).sort((a, b) => a.ts - b.ts);
  download(`scrollmeter-${dayKey()}.md`, toMarkdown(list, `ScrollMeter highlights · ${dayKey()}`));
};

// ---- close & distill ----
let briefTabs = [], briefMd = '';
async function tabsInfo() {
  const tabs = (await chrome.tabs.query({ currentWindow: true })).filter(t => /^https?:/.test(t.url || ''));
  const recent = mems.filter(m => m.ts > Date.now() - 3 * 864e5);
  const used = tabs.filter(t => recent.some(m => pageOf(m.url) === pageOf(t.url)));
  $('tabsInfo').textContent = `${tabs.length} tabs open · ${used.length} you actually read`;
  return { used, src: recent.filter(m => used.some(t => pageOf(t.url) === pageOf(m.url))) };
}
await tabsInfo();
$('distill').onclick = async () => {
  const cfg = await getConfig();
  const { used, src } = await tabsInfo();
  const out = $('brief');
  if (!cfg) return (out.textContent = 'Connect a Gemini key first.');
  if (!src.length) return (out.textContent = 'None of your open tabs has a captured passage yet. Read (pause on) a few things first.');
  $('distill').disabled = true;
  const h = el('h3'), body = el('div');
  out.replaceChildren(h, body); out.classList.add('streaming');
  try {
    const pick = src.sort((a, b) => b.dwellMs - a.dwellMs).slice(0, 30); // the 30 things you dwelt on longest
    const shots = await store.get(pick.filter(m => m.visual).map(m => `s:${m.id}`));
    const r = await run(cfg, distillArgs(pick.map(m => ({ ...m, shot: shots[`s:${m.id}`] }))), {
      onDelta: txt => { h.textContent = partialField(txt, 'title'); body.textContent = partialField(txt, 'brief'); },
      onRetry: () => { body.textContent = 'Fixing a malformed reply…'; },
    });
    track(r, cost(r.usage, priceFor(r.model)));
    out.classList.remove('streaming');
    if (!r.ok) return (body.textContent = `Reply failed validation twice: ${r.errors[0]}`);
    const { title, brief, points, sources } = r.data;
    h.textContent = title; body.textContent = brief.replace(/\*\*/g, '');
    out.append(el('ul', {}, ...points.map(p => el('li', { textContent: p }))));
    const byId = Object.fromEntries(src.map(m => [m.id, m]));
    briefMd = `# ${title}\n\n${brief}\n\n## Key points\n${points.map(p => `- ${p}`).join('\n')}\n\n## Sources\n${sources.map(id => byId[id]).filter(Boolean).map(m => `- [${m.pageTitle}](${m.url})`).join('\n')}\n`;
    briefTabs = used.map(t => t.id);
    $('closeTabs').hidden = $('saveBrief').hidden = false;
    $('closeTabs').textContent = `Close ${briefTabs.length} tab${briefTabs.length > 1 ? 's' : ''} you read`;
  } catch (e) {
    out.classList.remove('streaming');
    body.textContent = e.status === 429 ? 'Gemini rate limit hit. Try again in a minute.' : e.message;
  } finally { $('distill').disabled = false; }
};
$('saveBrief').onclick = () => download(`brief-${dayKey()}.md`, briefMd);
$('closeTabs').onclick = async () => { await chrome.tabs.remove(briefTabs); $('closeTabs').hidden = true; tabsInfo(); };

// ---- privacy & budget ----
$('paused').checked = !!settings.paused;
$('exclude').value = (settings.exclude || []).join('\n');
const saveSettings = async patch => { settings = { ...settings, ...patch }; await store.set({ settings }); };
$('paused').onchange = e => saveSettings({ paused: e.target.checked });
$('exclude').onchange = e => saveSettings({ exclude: e.target.value.split(/\s+/).map(s => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]).filter(Boolean) });
