// Memory: captures are stored raw (text and/or a screenshot of what you paused on). Nothing is sent anywhere
// until you search. A search = pick the day -> rank that day's captures locally (embeddings + keywords)
// -> send only the best few to Gemini as context -> stream back a validated JSON answer.
import { askJSON, withFallback, embed, pickEmbedModel, cosine } from './llm.js';
import { categorize, FEED } from './lib.js';

const S = (type, extra = {}) => ({ type, ...extra });
const STR = S('STRING');

export const ANSWER_SCHEMA = S('OBJECT', {
  properties: {
    answer: S('STRING', { description: '1-3 sentences that directly answer or identify it; quote numbers/text you can see' }),
    matches: S('ARRAY', { maxItems: 6, items: S('OBJECT', { properties: { id: STR, why: STR }, required: ['id', 'why'] }) }),
  },
  required: ['answer', 'matches'],
  propertyOrdering: ['answer', 'matches'],
});

export const DISTILL_SCHEMA = S('OBJECT', {
  properties: {
    title: STR,
    brief: S('STRING', { description: 'markdown, 120-250 words' }),
    points: S('ARRAY', { items: STR, minItems: 3, maxItems: 7 }),
    sources: S('ARRAY', { items: STR, minItems: 1 }),
  },
  required: ['title', 'brief', 'points', 'sources'],
  propertyOrdering: ['title', 'brief', 'points', 'sources'],
});

const ANSWER_SYS = `You answer from the user's own browsing memory: CAPTURES are passages and screenshots they paused on while browsing. The QUERY is something they half-remember or a question about it.
- Use only the CAPTURES (read the text inside screenshots too).
- answer: 1-3 sentences that directly answer or identify what they mean. Quote the key number or line when there is one.
- matches: ids of the captures that really match, best first. If none match, matches = [] and say so plainly.
- Never invent ids or facts. Reply with JSON only.`;

const DISTILL_SYS = `You write a research brief from ONLY the passages and screenshots the user actually paused on during a browsing session (below). Merge them into one clean summary with the key points, note disagreements, and list the ids you used as sources. No outside facts. Reply with JSON only.`;

export const day = ts => new Date(ts).toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
export const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const idsIn = list => new Set(list.map(m => m.id));
const unknownIds = (ids, known) => ids.filter(id => !known.has(id)).map(id => `id "${id}" is not in the list; use only listed ids`);
export const capText = m => `${m.pageTitle || ''} · ${m.host || host(m.url)}\n${m.visual ? '[image] ' : ''}${m.text || ''}`;

// Captures go to Gemini as text, plus their screenshot when they have one (images capped to keep calls small).
function captureParts(caps, maxImages = 4) {
  const parts = [];
  let imgs = 0;
  for (const m of caps) {
    parts.push({ text: `[${m.id}] ${day(m.ts)} · ${capText(m).slice(0, 1600)}` });
    if (m.shot && imgs++ < maxImages) parts.push({ inline_data: { mime_type: 'image/jpeg', data: m.shot } });
  }
  return parts;
}

export function answerArgs(query, caps, label = 'today', now = Date.now()) {
  const known = idsIn(caps);
  return {
    system: ANSWER_SYS, schema: ANSWER_SCHEMA,
    parts: [{ text: `Now: ${day(now)} · searching ${label}\nQUERY: ${query}\n\nCAPTURES:` }, ...captureParts(caps)],
    check: d => unknownIds(d.matches.map(x => x.id), known),
  };
}

export function distillArgs(caps) {
  const known = idsIn(caps);
  return { system: DISTILL_SYS, schema: DISTILL_SCHEMA, parts: [{ text: 'PASSAGES:' }, ...captureParts(caps)], check: d => unknownIds(d.sources, known) };
}

// Result includes .model = the model that actually answered (main or a backup).
export const run = (cfg, args, extra = {}) => withFallback(cfg, c => askJSON({ cfg: c, ...args, ...extra }));

// ---- which day(s) is the person talking about? ----
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export function scopeOf(query, now = new Date()) {
  const s = query.toLowerCase(), d0 = new Date(now);
  d0.setHours(0, 0, 0, 0);
  const days = (back, n = 1, label) => {
    const from = new Date(d0); from.setDate(from.getDate() - back);
    const to = new Date(from); to.setDate(to.getDate() + n);
    return { from: +from, to: +to, label: label || (back === 0 ? 'today' : back === 1 ? 'yesterday' : from.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })) };
  };
  if (/\byesterday\b/.test(s)) return days(1);
  const ago = s.match(/\b(\d+) days? ago\b/);
  if (ago) return days(+ago[1]);
  if (/\b(last|this|past) week\b/.test(s)) return days(6, 7, 'the last 7 days');
  if (/\b(last|this|past) month\b/.test(s)) return days(29, 30, 'the last 30 days');
  const wd = WEEKDAYS.findIndex(w => s.includes(w));
  if (wd >= 0) return days((now.getDay() - wd + 7) % 7);
  return { ...days(0), widen: true }; // no date said: today first, the last 7 days if today is thin
}

// ---- local ranking ----
const STOP = new Set('the and for are but not you all any can had her was one our out has his how its may new now see two who did get let put say she too use this that with from have your what when where which about there their would could should into just than them they were been more most some such only also very like will find show read saw seen thing something earlier today yesterday week tweet post page'.split(' '));
const words = s => new Set((s || '').toLowerCase().match(/[a-z0-9][a-z0-9+#.-]{2,}/g)?.map(w => w.replace(/[.-]+$/, '')).filter(w => w.length > 2 && !STOP.has(w)) || []);
const VISUAL_Q = /\b(chart|graph|plot|diagram|image|picture|photo|screenshot|figure|slide|meme)\b/i;

export function lexical(query, m) {
  const q = words(query);
  if (!q.size) return 0;
  const hay = `${m.pageTitle} ${m.host} ${m.text}`.toLowerCase();
  let hit = 0; for (const w of q) if (hay.includes(w)) hit++;
  return hit / q.size;
}

// Hybrid score: meaning (embedding cosine) + exact words + a nudge for pictures when you ask about a chart/screenshot.
export function rank(query, mems, qvec = null, vecs = {}) {
  const vis = VISUAL_Q.test(query);
  return mems.map(m => {
    const lex = lexical(query, m), v = qvec && vecs[m.id];
    const score = (v ? 0.75 * cosine(qvec, v) + 0.25 * lex : lex) + (vis && m.visual ? 0.1 : 0);
    return { m, score };
  }).sort((a, b) => b.score - a.score || b.m.ts - a.m.ts);
}

export const inScope = (mems, sc) => mems.filter(m => m.ts >= sc.from && m.ts < sc.to);

// Embed whatever in `mems` has no vector yet (+ the query) in one call. Vectors are cached under "e:<id>".
export async function vectorsFor(cfg, mems, query) {
  const store = chrome.storage.local;
  if (!cfg.embedModel) {
    cfg.embedModel = await pickEmbedModel(cfg.key, cfg.base);
    if (!cfg.embedModel) return { qvec: null, vecs: {} };
    const { ai } = await store.get('ai');
    await store.set({ ai: { ...ai, embedModel: cfg.embedModel } });
  }
  const have = await store.get(mems.map(m => `e:${m.id}`));
  const missing = mems.filter(m => !have[`e:${m.id}`]);
  const items = [...(query ? [{ text: query, query: true }] : []), ...missing.map(m => ({ text: capText(m) }))];
  if (!items.length) return { qvec: null, vecs: Object.fromEntries(mems.map(m => [m.id, have[`e:${m.id}`]])) };
  const vs = await embed(cfg, items);
  await track({ attempts: Math.ceil(items.length / 100), usage: { prompt: 0, output: 0, thoughts: 0 } }, 0, true);
  const qvec = query ? vs.shift() : null;
  const patch = Object.fromEntries(missing.map((m, i) => [`e:${m.id}`, vs[i]]));
  if (missing.length) await store.set(patch);
  const vecs = {};
  for (const m of mems) vecs[m.id] = have[`e:${m.id}`] || patch[`e:${m.id}`];
  return { qvec, vecs };
}

// The whole search: day scope -> local ranking (instant) -> top 6 with screenshots -> Gemini streams the answer.
export async function searchMemory(cfg, query, { onRanked, onDelta, onRetry } = {}) {
  const all = await loadMems();
  let sc = scopeOf(query), pool = inScope(all, sc);
  if (sc.widen && pool.length < 5) { sc = scopeOf('last week'); pool = inScope(all, sc); }
  if (!pool.length) return { scope: sc, top: [], r: null };
  let ranked = rank(query, pool);
  try {
    const { qvec, vecs } = await vectorsFor(cfg, pool, query);
    if (qvec) ranked = rank(query, pool, qvec, vecs);
  } catch (e) { console.warn('embeddings unavailable, keyword ranking only:', e.message); }
  const top = ranked.slice(0, 6).map(x => x.m);
  onRanked?.(top, sc);
  const shots = await chrome.storage.local.get(top.filter(m => m.visual).map(m => `s:${m.id}`));
  const caps = top.map(m => ({ ...m, shot: shots[`s:${m.id}`] }));
  const r = await run(cfg, answerArgs(query, caps, sc.label), { onDelta, onRetry });
  return { scope: sc, top, r };
}

// ---- local helpers ----
// No AI needed: attention is judged from the kind of site (feeds = grazing, everything else = signal).
export const attentionOf = m => (FEED.includes(categorize(m.host || host(m.url))) ? 'grazing' : 'signal');

// Déjà vu without an API call: a capture that shares many words with one from another page.
export function pickRelated(text, mems, n = 1, min = 6) {
  const w = words(text);
  return mems.map(m => {
    const mw = words(`${m.pageTitle} ${m.text}`);
    let s = 0; for (const x of mw) if (w.has(x)) s++;
    return [s, s / Math.max(1, Math.min(w.size, mw.size)), m];
  }).filter(([s, r]) => s >= min && r >= 0.2).sort((a, b) => b[0] - a[0]).slice(0, n).map(([, , m]) => m);
}

// Attention diet: dwell on "signal" vs "grazing" captures; the rest of active time was skimming.
export function diet(mems, activeMs = 0) {
  let signal = 0, grazing = 0;
  for (const m of mems) if (attentionOf(m) === 'signal') signal += m.dwellMs || 0; else grazing += m.dwellMs || 0;
  return { signal, grazing, skim: Math.max(0, activeMs - signal - grazing) };
}

// When does deep attention peak, and when does it fade? Needs a few sessions of captures to say anything.
export function focusPattern(mems) {
  const sig = Array(24).fill(0), all = Array(24).fill(0);
  for (const m of mems) {
    const h = new Date(m.ts).getHours();
    all[h] += m.dwellMs || 0;
    if (attentionOf(m) === 'signal') sig[h] += m.dwellMs || 0;
  }
  const total = all.reduce((a, b) => a + b, 0);
  if (total < 10 * 60000) return { sig, all, text: 'Read for a few more sessions and your focus pattern shows up here.' };
  const ratio = h => (all[h] ? sig[h] / all[h] : null);
  const hours = [...Array(24).keys()].filter(h => all[h] >= 60000);
  const best = hours.reduce((a, h) => (ratio(h) > ratio(a) ? h : a), hours[0]);
  const late = hours.filter(h => h >= 21 || h < 4), early = hours.filter(h => h >= 8 && h < 21);
  const avg = hs => { const s = hs.reduce((a, h) => a + sig[h], 0), t = hs.reduce((a, h) => a + all[h], 0); return t ? s / t : null; };
  const lr = avg(late), er = avg(early), fmt = h => `${(h % 12) || 12} ${h < 12 ? 'AM' : 'PM'}`;
  let text = `Your deepest reading happens around ${fmt(best)}.`;
  if (lr != null && er && lr < er) text += ` After 9 PM your deep-reading ratio drops ${Math.round((1 - lr / er) * 100)}%.`;
  return { sig, all, text };
}

export function toMarkdown(mems, heading = 'ScrollMeter highlights') {
  const lines = [`# ${heading}`, ''];
  for (const m of mems) {
    lines.push(`## ${m.star ? '★ ' : ''}${m.pageTitle || m.host}`, `*${day(m.ts)} · [${m.host}](${m.url})*`, '');
    if (m.text) lines.push(`> ${m.text.slice(0, 600).replace(/\n/g, '\n> ')}`, '');
  }
  return lines.join('\n');
}

// Pages that must never be captured: money, health, mail and chat, sign-in. Users add their own on the vault page.
const PRIVATE = /bank|paypal|razorpay|stripe|paytm|phonepe|wallet|insur|health|medic|clinic|hospital|patient|pharma|mychart|incometax|irs\.gov|accounts\.google|login|signin|auth\.|mail\.|outlook\.|whatsapp|telegram|messenger|slack\.com|teams\.microsoft/;
export function isPrivate(url, extra = []) {
  try {
    const u = new URL(url), h = u.hostname.replace(/^www\./, '');
    if (PRIVATE.test(h) || /\/(login|signin|checkout|payment|account)/i.test(u.pathname)) return true;
    return extra.some(x => x && (h === x || h.endsWith(`.${x}`)));
  } catch { return true; }
}

// ---- API usage counter (shown in the vault) ----
const useKey = () => `use:${new Date().toLocaleDateString('en-CA')}`;
export async function todayUse() {
  const k = useKey();
  return { calls: 0, embeds: 0, prompt: 0, output: 0, cost: 0, ...(await chrome.storage.local.get(k))[k] };
}
export async function track(r, costUsd, isEmbed = false) {
  const k = useKey(), u = await todayUse();
  if (isEmbed) u.embeds += r.attempts; else u.calls += r.attempts;
  u.prompt += r.usage.prompt; u.output += r.usage.output + r.usage.thoughts; u.cost += costUsd;
  await chrome.storage.local.set({ [k]: u });
}

// Memory records live under "m:<id>", screenshots under "s:<id>", thumbnails "t:<id>", vectors "e:<id>".
export async function loadMems() {
  const keys = (await chrome.storage.local.getKeys()).filter(k => k.startsWith('m:'));
  return keys.length ? Object.values(await chrome.storage.local.get(keys)) : [];
}
export const dropMem = id => chrome.storage.local.remove([`m:${id}`, `s:${id}`, `t:${id}`, `e:${id}`]);
