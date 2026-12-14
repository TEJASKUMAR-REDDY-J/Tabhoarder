// Memory cards + the search box (instant local match, Gemini on Enter, answer streams in). Used by popup and vault.
import { el, fmtTime } from './lib.js';
import { getConfig, partialField, cost, priceFor } from './llm.js';
import { searchMemory, rank, scopeOf, inScope, track, loadMems, dropMem, day, attentionOf } from './mind.js';

export const teleport = id => chrome.runtime.sendMessage({ type: 'teleport', id }).catch(() => {});
const GLYPH = { chart: '📊', diagram: '🧩', code: '⌨️', screenshot: '🖼️', image: '🖼️', table: '▦', social_post: '💬', video: '▶️', text: '¶' };

export async function thumbsFor(mems) {
  return mems.length ? chrome.storage.local.get(mems.map(m => `t:${m.id}`)) : {};
}

export function card(m, thumbs = {}, { why = '', actions = true, onChange } = {}) {
  const t = thumbs[`t:${m.id}`];
  const pic = t ? el('img', { className: 'thumb', src: t, alt: '' }) : el('div', { className: 'thumb glyph', textContent: m.spot ? '🔖' : m.visual ? '🖼️' : '¶' });
  const meta = [m.host, day(m.ts), m.visual ? 'image' : '', m.dwellMs ? `read ${fmtTime(m.dwellMs)}` : ''].filter(Boolean).join(' · ');
  const att = attentionOf(m);
  const tag = el('span', { className: `tag ${att}`, textContent: att === 'signal' ? 'Signal' : 'Grazing' });
  const body = el('div', { className: 'mbody' },
    el('div', { className: 'mtitle' }, m.pageTitle || m.host, tag),
    el('div', { className: 'mtext', textContent: why || (m.spot ? 'Saved spot' : m.text?.slice(0, 180)) }),
    el('div', { className: 'mmeta', textContent: meta }));
  const li = el('li', { className: 'mem', title: 'Teleport back to this exact spot' }, pic, body);
  li.onclick = () => teleport(m.id);
  if (actions) {
    const star = el('button', { className: 'ico', title: 'Star', textContent: m.star ? '★' : '☆', ariaLabel: 'Star' });
    const del = el('button', { className: 'ico', title: 'Delete', textContent: '🗑', ariaLabel: 'Delete' });
    star.onclick = async e => { e.stopPropagation(); m.star = !m.star; star.textContent = m.star ? '★' : '☆'; await chrome.storage.local.set({ [`m:${m.id}`]: m }); onChange?.(); };
    del.onclick = async e => { e.stopPropagation(); await dropMem(m.id); li.remove(); onChange?.(); };
    li.append(el('div', { className: 'acts' }, el('button', { className: 'ico', title: 'Teleport back', textContent: '↩', ariaLabel: 'Teleport back' }), star, del));
  }
  return li;
}

// Typing: instant keyword matches within the day you mention (free). Enter: day-scoped semantic ranking,
// then only the top 6 captures (with their screenshots) go to Gemini, and its answer streams in.
export function wireSearch(input, out) {
  let mems = [];
  loadMems().then(x => { mems = x; });
  const show = async (list, whys = {}) => {
    const th = await thumbsFor(list);
    out.querySelector('ul')?.remove();
    out.append(el('ul', { className: 'mems' }, ...list.map(m => card(m, th, { why: whys[m.id], actions: false }))));
  };
  const hint = text => { let h = out.querySelector('.hint'); if (!h) { h = el('div', { className: 'hint' }); out.prepend(h); } h.textContent = text; };
  let t;
  input.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const q = input.value.trim();
      out.replaceChildren();
      if (!q) return;
      let sc = scopeOf(q), pool = inScope(mems, sc);
      if (sc.widen && pool.length < 5) { sc = scopeOf('last week'); pool = inScope(mems, sc); }
      const hits = rank(q, pool).filter(x => x.score > 0).slice(0, 5).map(x => x.m);
      hint(`${pool.length} captures from ${sc.label}${hits.length ? ' · quick matches' : ''} · Enter asks Gemini`);
      if (hits.length) show(hits);
    }, 100);
  });
  input.addEventListener('keydown', async e => {
    if (e.key !== 'Enter' || !input.value.trim()) return;
    clearTimeout(t);
    const q = input.value.trim(), cfg = await getConfig();
    if (!cfg) return out.replaceChildren(el('div', { className: 'hint', textContent: 'Connect Gemini (Settings) to ask questions about your captures.' }));
    const ans = el('div', { className: 'answer streaming' });
    out.replaceChildren(el('div', { className: 'hint', textContent: 'Finding the closest moments…' }), ans);
    try {
      const { scope, top, r } = await searchMemory(cfg, q, {
        onRanked: (list, sc) => { hint(`Closest ${list.length} of ${sc.label} → Gemini`); show(list); },
        onDelta: txt => { ans.textContent = partialField(txt, 'answer'); },
        onRetry: () => { ans.textContent = 'Fixing a malformed reply…'; },
      });
      ans.classList.remove('streaming');
      if (!r) { ans.textContent = `Nothing captured ${scope.label} yet.`; return; }
      track(r, cost(r.usage, priceFor(r.model)));
      if (!r.ok) { ans.textContent = `Gemini's reply didn't validate twice: ${r.errors[0]}`; return; }
      ans.textContent = r.data.answer;
      hint(`Searched ${scope.label} · answered by ${r.model} in ${(r.ms / 1000).toFixed(1)} s`);
      const byId = Object.fromEntries(top.map(m => [m.id, m]));
      const matched = r.data.matches.map(x => byId[x.id]).filter(Boolean);
      if (matched.length) show(matched, Object.fromEntries(r.data.matches.map(x => [x.id, x.why])));
      else out.querySelector('ul')?.remove();
    } catch (err) {
      ans.classList.remove('streaming');
      ans.textContent = err.status === 429 ? 'Gemini rate limit hit on every model. Try again in a minute.' : err.message;
    }
  });
}
