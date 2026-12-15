// The TabHoarder tool rack. A tool works on a "subject": the thing you picked on the page.
//   subject = { kind: 'selection'|'block'|'region'|'page'|'tabs'|'image', title, url, text, html, table, image, tabs, page }
// Local tools run here instantly. Gemini tools (ai: true) send the subject with a JSON schema; the reply streams in,
// is validated, and is retried once with the errors quoted back (llm.js). Every tool returns a small "story":
//   { headline, dek, paras[], list[], pairs[[k,v]], table{columns,rows}, quotes[], swatches[], image, cards[{q,a}],
//     checklist[], actions[{label, run}], copy, download{name, mime, text|dataUrl} }
// Nothing here touches chrome.* at import time, so Node unit tests can load it.

// ---------------- pure helpers ----------------
export const words = t => (t.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
export function textStats(t) {
  const w = words(t), sentences = (t.match(/[^.!?…]+[.!?…]+/g) || []).length || (t.trim() ? 1 : 0);
  const paras = t.split(/\n\s*\n/).filter(p => p.trim()).length;
  const mins = m => (m < 1 ? `${Math.max(1, Math.round(m * 60))} sec` : `${Math.round(m)} min`);
  return { words: w, characters: t.length, sentences, paragraphs: paras, reading: mins(w / 230), speaking: mins(w / 140) };
}
export function caseVariants(t) {
  const parts = t.trim().replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const cap = w => w[0].toUpperCase() + w.slice(1).toLowerCase();
  return [
    ['UPPER', t.toUpperCase()], ['lower', t.toLowerCase()],
    ['Title Case', t.toLowerCase().replace(/(^|[\s(“"'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())],
    ['Sentence case', t.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_, a, b) => a + b.toUpperCase())],
    ['camelCase', parts.map((w, i) => (i ? cap(w) : w.toLowerCase())).join('')],
    ['snake_case', parts.map(w => w.toLowerCase()).join('_')],
    ['kebab-case', parts.map(w => w.toLowerCase()).join('-')],
  ];
}
const uniq = a => [...new Set(a)];
export const findEmails = t => uniq(t.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []);
export const findPhones = t => uniq((t.match(/(?:\+\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)\d{3,5}[\s-]?\d{3,5}/g) || []).map(s => s.trim()).filter(s => s.replace(/\D/g, '').length >= 8));
export const findUrls = t => uniq(t.match(/https?:\/\/[^\s<>"')\]]+/g) || []);
const TRACKERS = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_[ce]id|igshid|si|ref|ref_src|ref_url|spm|_hsenc|_hsmi|yclid|oly_\w+|vero_\w+|wickedid|s_cid|cmpid)$/i;
export function cleanUrl(u) {
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) if (TRACKERS.test(k)) x.searchParams.delete(k);
    if (/(^|\.)amazon\./.test(x.hostname)) { const m = x.pathname.match(/\/dp\/[A-Z0-9]{10}/); if (m) { x.pathname = m[0]; x.search = ''; } }
    return x.toString().replace(/\?$/, '');
  } catch { return u; }
}
export const dedupeLines = t => { const seen = new Set(); return t.split(/\r?\n/).filter(l => { const k = l.trim(); if (!k || seen.has(k)) return !k && false; seen.add(k); return true; }).join('\n'); };
export const redact = t => t
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '█████@█████')
  .replace(/(?:\+\d{1,3}[\s-]?)?\d[\d\s-]{7,}\d/g, m => m.replace(/\d/g, '█'));
const csvCell = c => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
export const toCSV = rows => rows.map(r => r.map(c => csvCell(String(c ?? ''))).join(',')).join('\n');
export const toMarkdownTable = rows => {
  if (!rows.length) return '';
  const w = Math.max(...rows.map(r => r.length)), pad = r => [...r, ...Array(w - r.length).fill('')].map(c => String(c).replace(/\|/g, '\\|').replace(/\n/g, ' '));
  return [`| ${pad(rows[0]).join(' | ')} |`, `|${' --- |'.repeat(w)}`, ...rows.slice(1).map(r => `| ${pad(r).join(' | ')} |`)].join('\n');
};
export function b64(t) {
  const enc = btoa(String.fromCharCode(...new TextEncoder().encode(t)));
  let dec = null;
  try { const s = t.trim(); if (/^[A-Za-z0-9+/=\s]+$/.test(s) && s.length % 4 === 0) dec = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(s), c => c.charCodeAt(0))); } catch {}
  return { enc, dec };
}
// Dominant colours: bucket pixels into a 4-bit-per-channel grid and take the biggest buckets.
export function palette(rgba, n = 6) {
  const buckets = new Map();
  for (let i = 0; i < rgba.length; i += 16) { // every 4th pixel is plenty
    if (rgba[i + 3] < 128) continue;
    const k = (rgba[i] >> 4) << 8 | (rgba[i + 1] >> 4) << 4 | (rgba[i + 2] >> 4);
    const b = buckets.get(k) || [0, 0, 0, 0];
    b[0] += rgba[i]; b[1] += rgba[i + 1]; b[2] += rgba[i + 2]; b[3]++;
    buckets.set(k, b);
  }
  const hex = v => Math.round(v).toString(16).padStart(2, '0');
  return [...buckets.values()].sort((a, b) => b[3] - a[3]).slice(0, n).map(([r, g, b, c]) => `#${hex(r / c)}${hex(g / c)}${hex(b / c)}`);
}
// Minimal HTML -> Markdown (headings, paragraphs, lists, links, emphasis, code, images, tables). Needs a DOM.
export function htmlToMd(html, doc = globalThis.document) {
  const root = doc.createElement('div');
  root.innerHTML = html;
  const walk = (n, ctx = {}) => {
    if (n.nodeType === 3) return n.nodeValue.replace(/\s+/g, ' ');
    if (n.nodeType !== 1) return '';
    const tag = n.tagName.toLowerCase(), kids = () => [...n.childNodes].map(c => walk(c, ctx)).join('');
    if (/^(script|style|noscript|svg|button|nav|footer|form)$/.test(tag)) return '';
    if (/^h[1-6]$/.test(tag)) return `\n\n${'#'.repeat(+tag[1])} ${kids().trim()}\n\n`;
    if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article') return `\n\n${kids().trim()}\n\n`;
    if (tag === 'br') return '  \n';
    if (tag === 'strong' || tag === 'b') { const k = kids().trim(); return k ? `**${k}**` : ''; }
    if (tag === 'em' || tag === 'i') { const k = kids().trim(); return k ? `*${k}*` : ''; }
    if (tag === 'code' && n.parentElement?.tagName !== 'PRE') return `\`${n.textContent}\``;
    if (tag === 'pre') return `\n\n\`\`\`\n${n.textContent.replace(/\n$/, '')}\n\`\`\`\n\n`;
    if (tag === 'a') { const k = kids().trim(), h = n.getAttribute('href'); return h && k && !h.startsWith('javascript:') ? `[${k}](${new URL(h, doc.baseURI).href})` : k; }
    if (tag === 'img') { const s = n.getAttribute('src'); return s ? `![${n.getAttribute('alt') || ''}](${new URL(s, doc.baseURI).href})` : ''; }
    if (tag === 'blockquote') return `\n\n${kids().trim().split('\n').map(l => `> ${l}`).join('\n')}\n\n`;
    if (tag === 'ul' || tag === 'ol') return `\n\n${[...n.children].filter(c => c.tagName === 'LI').map((li, i) => `${tag === 'ol' ? `${i + 1}.` : '-'} ${walk(li, ctx).trim()}`).join('\n')}\n\n`;
    if (tag === 'table') return `\n\n${toMarkdownTable([...n.rows].map(r => [...r.cells].map(c => c.textContent.trim())))}\n\n`;
    return kids();
  };
  return walk(root).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const storyToText = s => [s.headline, s.dek, ...(s.paras || []), ...(s.list || []).map(x => `- ${x}`), ...(s.checklist || []).map(x => `- [ ] ${x}`),
  ...(s.pairs || []).map(([k, v]) => `${k}: ${v}`), ...(s.quotes || []).map(q => `> ${q}`), ...(s.cards || []).map(c => `Q: ${c.q}\nA: ${c.a}`),
  s.table ? toMarkdownTable([s.table.columns, ...s.table.rows]) : ''].filter(Boolean).join('\n\n');

// ---------------- what a subject offers ----------------
const hasText = s => !!(s.text && s.text.trim());
const hasImage = s => !!s.image;
const isTabs = s => s.kind === 'tabs';
const isPage = s => s.kind === 'page';
const tableOf = s => s.table || (s.page?.tables || []).slice().sort((a, b) => b.length * (b[0]?.length || 0) - a.length * (a[0]?.length || 0))[0];
export const textOf = (s, max = 14000) => (isTabs(s) ? s.tabs.map((t, i) => `[${i + 1}] ${t.title} (${t.url})\n${(t.text || '').slice(0, Math.floor(max / Math.max(1, s.tabs.length)))}`).join('\n\n') : (s.text || '')).slice(0, max);

// ---------------- local tools ----------------
const local = [
  { id: 'words', name: 'Word Count', glyph: '248w', desc: 'Words, sentences, reading and speaking time.', on: hasText,
    run: s => { const x = textStats(s.text); return { headline: `${x.words.toLocaleString()} words`, dek: `${x.reading} to read · ${x.speaking} aloud`,
      pairs: [['Words', x.words], ['Characters', x.characters], ['Sentences', x.sentences], ['Paragraphs', x.paragraphs], ['Reading time', x.reading], ['Speaking time', x.speaking]],
      copy: `${x.words} words · ${x.characters} characters · ${x.reading} read` }; } },
  { id: 'markdown', name: 'Copy as Markdown', glyph: 'M↓', desc: 'Clean Markdown with links, lists and tables.', on: s => !!s.html,
    run: s => { const md = htmlToMd(s.html); return { headline: 'Set in Markdown', paras: [], code: md, copy: md, download: { name: 'clipping.md', mime: 'text/markdown', text: md } }; } },
  { id: 'table', name: 'Table to CSV', glyph: '▦→,', desc: 'Grab the table as CSV or Markdown.', on: s => !!tableOf(s),
    run: s => { const t = tableOf(s), n = s.page?.tables?.length || 1;
      return { headline: `${t.length - 1} rows × ${t[0]?.length || 0} columns`, dek: n > 1 && !s.table ? `Largest of ${n} tables on this page. Use “Pick block” to choose another.` : '',
        table: { columns: t[0] || [], rows: t.slice(1, 200) }, copy: toMarkdownTable(t), download: { name: 'table.csv', mime: 'text/csv', text: toCSV(t) } }; } },
  { id: 'links', name: 'Extract Links', glyph: '://', desc: 'Every link, with tracking tags stripped.', on: s => hasText(s) || !!s.page?.links?.length,
    run: s => { const raw = s.links?.length ? s.links : (s.kind === 'page' && s.page?.links?.length ? s.page.links.map(l => l.href) : findUrls(s.text));
      const list = uniq(raw.filter(u => /^https?:/.test(u)).map(cleanUrl));
      return { headline: `${list.length} links`, list: list.slice(0, 300), copy: list.join('\n'), download: { name: 'links.txt', mime: 'text/plain', text: list.join('\n') } }; } },
  { id: 'contacts', name: 'Emails & Phones', glyph: '@ ☏', desc: 'Pull out email addresses and phone numbers.', on: hasText,
    run: s => { const e = findEmails(s.text), p = findPhones(s.text);
      return { headline: `${e.length} emails · ${p.length} phone numbers`, list: [...e, ...p], copy: [...e, ...p].join('\n') }; } },
  { id: 'cleanurl', name: 'Clean Link', glyph: 'URL✓', desc: 'This page’s link without trackers, plus a Markdown citation.', on: s => !!s.url && !isTabs(s),
    run: s => { const u = cleanUrl(s.url), md = `[${s.title}](${u})`;
      return { headline: 'Link, scrubbed', pairs: [['Clean link', u], ['Markdown', md], ['Removed', s.url.length - u.length ? `${s.url.length - u.length} characters of tracking` : 'nothing to remove']], copy: u }; } },
  { id: 'case', name: 'Change Case', glyph: 'Aa', desc: 'UPPER, Title, camelCase, snake_case…', on: s => hasText(s) && s.kind === 'selection',
    run: s => ({ headline: 'Seven ways to set it', pairs: caseVariants(s.text.slice(0, 5000)), copy: s.text.toUpperCase() }) },
  { id: 'dedupe', name: 'Remove Duplicate Lines', glyph: '≠≠', desc: 'Keep the first copy of every line.', on: s => hasText(s) && s.text.includes('\n'),
    run: s => { const out = dedupeLines(s.text); return { headline: `${s.text.split('\n').filter(l => l.trim()).length - out.split('\n').length} duplicates removed`, code: out, copy: out }; } },
  { id: 'json', name: 'Format JSON', glyph: '{ }', desc: 'Tidy and validate JSON you selected.', on: s => s.kind === 'selection' && /^\s*[[{]/.test(s.text || ''),
    run: s => { try { const out = JSON.stringify(JSON.parse(s.text), null, 2); return { headline: 'Valid JSON', code: out, copy: out }; }
      catch (e) { return { headline: 'Not valid JSON', dek: e.message }; } } },
  { id: 'base64', name: 'Base64', glyph: 'B64', desc: 'Encode the selection, or decode it if it is Base64.', on: s => s.kind === 'selection' && hasText(s),
    run: s => { const { enc, dec } = b64(s.text.slice(0, 20000)); return { headline: dec != null ? 'Decoded' : 'Encoded', code: dec ?? enc, copy: dec ?? enc }; } },
  { id: 'redact', name: 'Redact', glyph: '█▌', desc: 'Black out emails and numbers before you share.', on: hasText,
    run: s => { const out = redact(s.text.slice(0, 20000)); return { headline: 'Redacted copy', code: out, copy: out }; } },
  { id: 'outline', name: 'Page Outline', glyph: 'H1›H2', desc: 'The page’s headings. Click one to jump there.', on: s => isPage(s) && !!s.page?.headings?.length,
    run: s => ({ headline: `${s.page.headings.length} headings`, outline: s.page.headings, copy: s.page.headings.map(h => `${'  '.repeat(h.level - 1)}- ${h.text}`).join('\n') }) },
  { id: 'palette', name: 'Colour Palette', glyph: '▤', desc: 'The main colours in the picture.', on: hasImage,
    run: async s => { const sw = await imagePalette(s.image); return { headline: `${sw.length} colours`, swatches: sw, copy: sw.join(' ') }; } },
  { id: 'saveimg', name: 'Save Picture', glyph: 'PNG', desc: 'Download what you picked as an image.', on: hasImage,
    run: s => ({ headline: 'Clipping ready', image: `data:image/jpeg;base64,${s.image}`, download: { name: 'clipping.jpg', mime: 'image/jpeg', dataUrl: `data:image/jpeg;base64,${s.image}` } }) },
  { id: 'eyedropper', name: 'Pick a Colour', glyph: '◉', desc: 'Click any pixel on screen to get its colour.', on: () => 'EyeDropper' in globalThis,
    run: async () => { const { sRGBHex } = await new EyeDropper().open(); return { headline: sRGBHex, swatches: [sRGBHex], copy: sRGBHex }; } },
  { id: 'tabsmd', name: 'Copy Tab List', glyph: '≡↗', desc: 'All tabs in this window as a Markdown list.', on: isTabs,
    run: s => { const md = s.tabs.map(t => `- [${t.title}](${cleanUrl(t.url)})`).join('\n'); return { headline: `${s.tabs.length} tabs`, code: md, copy: md }; } },
  { id: 'dupes', name: 'Duplicate Tabs', glyph: '⧉', desc: 'Find tabs open twice and close the extras.', on: isTabs,
    run: s => { const seen = new Map(), extra = [];
      for (const t of s.tabs) { const k = cleanUrl(t.url).split('#')[0]; seen.has(k) ? extra.push(t) : seen.set(k, t); }
      return { headline: extra.length ? `${extra.length} duplicate tab${extra.length > 1 ? 's' : ''}` : 'No duplicates', list: extra.map(t => t.title),
        actions: extra.length ? [{ label: `Close ${extra.length}`, run: ctx => ctx.closeTabs(extra.map(t => t.id)) }] : [] }; } },
  { id: 'group', name: 'Group by Site', glyph: '⊞', desc: 'Put tabs from the same site into named groups.', on: isTabs,
    run: s => { const by = {}; for (const t of s.tabs) { const h = (() => { try { return new URL(t.url).hostname.replace(/^www\./, ''); } catch { return ''; } })(); (by[h] ||= []).push(t.id); }
      const groups = Object.entries(by).filter(([h, ids]) => h && ids.length > 1);
      return { headline: groups.length ? `${groups.length} sites with 2+ tabs` : 'Nothing to group', pairs: groups.map(([h, ids]) => [h, `${ids.length} tabs`]),
        actions: groups.length ? [{ label: 'Group them', run: ctx => ctx.groupTabs(groups) }] : [] }; } },
  { id: 'hoard', name: 'Hoard This Window', glyph: 'HOARD', desc: 'Save every tab to the archive and close them. Restore any time.', on: isTabs,
    run: s => ({ headline: `${s.tabs.length} tabs ready to hoard`, list: s.tabs.map(t => t.title), dek: 'They go to the archive (Hoarded sessions) and can all be reopened with one click.',
      actions: [{ label: 'Hoard & close', run: ctx => ctx.hoard(s.tabs) }] }) },
  { id: 'theme', name: 'Page Theme', glyph: '◐', desc: 'Dark, light or newsprint for this site only. Remembered per site.', on: s => isPage(s) && /^https?:/.test(s.url || ''),
    run: s => { const host = new URL(s.url).hostname;
      return { headline: `Theme for ${host}`, dek: 'Applies to this site only, now and next time. Other sites stay as they are.',
        actions: [['Dark', 'dark'], ['Light', 'light'], ['Paper', 'paper'], ['Original', 'off']].map(([label, mode]) => ({ label, run: ctx => ctx.setTheme(host, mode) })) }; } },
  { id: 'facts', name: 'Page Facts', glyph: 'ⓘ', desc: 'Length, links, images, headings, language.', on: isPage,
    run: s => { const x = textStats(s.text || ''); return { headline: s.title || 'This page', dek: `${x.reading} read`,
      pairs: [['Words', x.words], ['Links', s.page?.links?.length || 0], ['Images', s.page?.images || 0], ['Tables', s.page?.tables?.length || 0], ['Headings', s.page?.headings?.length || 0], ['Language', s.page?.lang || '—']],
      copy: `${s.title}\n${s.url}\n${x.words} words` }; } },
];

async function imagePalette(b64img) {
  const bmp = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64img}`)).blob());
  const k = Math.min(1, 160 / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.max(1, bmp.width * k | 0), Math.max(1, bmp.height * k | 0)), g = c.getContext('2d');
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return palette(g.getImageData(0, 0, c.width, c.height).data);
}

// ---------------- Gemini tools ----------------
const S = (type, extra = {}) => ({ type, ...extra });
const STR = S('STRING'), LIST = (min, max, items = STR) => S('ARRAY', { items, minItems: min, maxItems: max });
const obj = (properties, order = Object.keys(properties)) => S('OBJECT', { properties, required: order, propertyOrdering: order });
const DESK = 'You are the desk editor inside a browser extension. You work ONLY from the material the reader picked on a web page (text and/or an image). Be accurate, plain and brief, like a good newspaper. Never invent facts that are not in the material. Reply with JSON only.';
const material = (s, extra = '') => {
  const parts = [{ text: `SOURCE: ${s.kind === 'tabs' ? `${s.tabs.length} open tabs` : `${s.title || ''} (${s.url || ''})`} · PICKED: ${s.kind}${extra ? `\n${extra}` : ''}\n\nMATERIAL:\n${textOf(s) || '(see image)'}` }];
  if (s.image) parts.push({ inline_data: { mime_type: 'image/jpeg', data: s.image } });
  return parts;
};
const anyMaterial = s => hasText(s) || hasImage(s) || (isTabs(s) && s.tabs.some(t => t.text));

const ai = [
  { id: 'summarize', name: 'Summarise', glyph: '¶→•', desc: 'Headline, one-line gist and the key points.', on: anyMaterial, stream: 'dek',
    schema: obj({ headline: S('STRING', { description: 'max 10 words' }), dek: S('STRING', { description: 'one sentence: the gist' }), bullets: LIST(2, 6), takeaway: S('STRING', { description: 'the one thing to remember' }) }),
    prompt: s => material(s, 'Summarise it.'),
    view: d => ({ headline: d.headline, dek: d.dek, list: d.bullets, quotes: [d.takeaway] }) },
  { id: 'explain', name: 'Explain Simply', glyph: '?→!', desc: 'What it means, in plain words, with the jargon decoded.', on: anyMaterial, stream: 'explanation',
    schema: obj({ headline: STR, explanation: S('STRING', { description: '2-5 short plain sentences, like explaining to a smart friend' }), terms: LIST(0, 6, obj({ term: STR, meaning: STR })) }),
    prompt: s => material(s, 'Explain what this means in plain words. Decode any jargon in terms.'),
    view: d => ({ headline: d.headline, paras: [d.explanation], pairs: d.terms.map(t => [t.term, t.meaning]) }) },
  { id: 'ask', name: 'Ask About It', glyph: 'Q&A', desc: 'Ask anything; the answer quotes its evidence.', on: anyMaterial, stream: 'answer',
    input: { placeholder: 'Your question…' },
    schema: obj({ answer: S('STRING', { description: 'direct answer, 1-4 sentences; say plainly if the material does not say' }), evidence: LIST(0, 3, S('STRING', { description: 'short exact quote from the material' })) }),
    prompt: (s, q) => material(s, `QUESTION: ${q}`),
    view: d => ({ paras: [d.answer], quotes: d.evidence }) },
  { id: 'translate', name: 'Translate', glyph: 'A→文', desc: 'Into any language; keeps the meaning, not word for word.', on: hasText, stream: 'translation',
    input: { placeholder: 'Language', value: 'English', options: ['English', 'Hindi', 'Kannada', 'Tamil', 'Telugu', 'Spanish', 'French', 'German', 'Japanese', 'Chinese'] },
    schema: obj({ detected: S('STRING', { description: 'language of the material' }), translation: STR }),
    prompt: (s, lang) => material(s, `Translate the material into ${lang || 'English'}. Keep formatting and names.`),
    view: d => ({ dek: `From ${d.detected}`, paras: [d.translation] }), copyField: 'translation' },
  { id: 'rewrite', name: 'Rewrite', glyph: '✎', desc: 'Clearer, shorter, more formal or friendlier.', on: s => hasText(s) && s.kind !== 'tabs' && s.kind !== 'page', stream: 'rewrite',
    input: { placeholder: 'Tone', value: 'clearer', options: ['clearer', 'shorter', 'more formal', 'friendlier', 'more persuasive', 'bullet points'] },
    schema: obj({ rewrite: STR, note: S('STRING', { description: 'one line: what you changed' }) }),
    prompt: (s, tone) => material(s, `Rewrite the material to be ${tone || 'clearer'}. Keep the meaning and the language.`),
    view: d => ({ paras: [d.rewrite], dek: d.note }), copyField: 'rewrite' },
  { id: 'extract', name: 'Extract to Table', glyph: '▦✦', desc: 'Turn messy text or a screenshot into a clean table.', on: anyMaterial,
    input: { placeholder: 'Columns you want (optional), e.g. name, price, rating' },
    schema: obj({ title: STR, columns: LIST(1, 12), rows: LIST(0, 200, LIST(1, 12)) }),
    check: d => d.rows.map((r, i) => (r.length !== d.columns.length ? `rows[${i}] has ${r.length} cells but there are ${d.columns.length} columns` : null)).filter(Boolean).slice(0, 5),
    prompt: (s, cols) => material(s, `Extract the data into a table${cols ? ` with these columns: ${cols}` : ''}. One row per item. Use "" for unknown cells.`),
    view: d => ({ headline: d.title, table: { columns: d.columns, rows: d.rows } }),
    download: d => ({ name: 'extracted.csv', mime: 'text/csv', text: toCSV([d.columns, ...d.rows]) }) },
  { id: 'actions', name: 'Action Items', glyph: '☐✓', desc: 'Tasks, owners and dates hidden in the text.', on: anyMaterial,
    schema: obj({ items: LIST(0, 15, obj({ task: STR, owner: S('STRING', { description: 'who, or ""' }), due: S('STRING', { description: 'when, or ""' }) })) }),
    prompt: s => material(s, 'List the concrete action items. Start each task with a verb.'),
    view: d => ({ headline: d.items.length ? `${d.items.length} things to do` : 'No action items found', checklist: d.items.map(i => [i.task, i.owner && `@${i.owner}`, i.due && `by ${i.due}`].filter(Boolean).join(' · ')) }) },
  { id: 'flashcards', name: 'Flashcards', glyph: 'Q|A', desc: 'Quiz yourself on what you just read.', on: s => hasText(s) || hasImage(s),
    schema: obj({ cards: LIST(3, 10, obj({ q: STR, a: STR })) }),
    prompt: s => material(s, 'Make flashcards that test the important ideas (not trivia).'),
    view: d => ({ headline: `${d.cards.length} cards`, cards: d.cards }) },
  { id: 'readimage', name: 'Read the Picture', glyph: '◱→T', desc: 'What a chart, slide or screenshot says, numbers included.', on: hasImage, stream: 'what',
    schema: obj({ what: S('STRING', { description: '1-2 sentences: what the picture shows' }), text_in_image: STR, key_points: LIST(0, 6) }),
    prompt: s => material(s, 'Read the picture. Transcribe its important text and list the key numbers or points.'),
    view: d => ({ paras: [d.what], list: d.key_points, code: d.text_in_image }) },
  { id: 'compare', name: 'Compare Tabs', glyph: 'A|B', desc: 'Side-by-side table and a verdict across your open tabs.', on: s => isTabs(s) && s.tabs.length >= 2, // tab text is read when the tool runs
    schema: obj({ headline: STR, verdict: S('STRING', { description: '1-3 sentences; which is best for what' }), columns: LIST(2, 8), rows: LIST(1, 10, LIST(2, 8)) }),
    check: d => d.rows.map((r, i) => (r.length !== d.columns.length ? `rows[${i}] has ${r.length} cells but there are ${d.columns.length} columns` : null)).filter(Boolean).slice(0, 5),
    prompt: s => material(s, 'Compare these tabs. First column = the tab (short name). Pick the columns that matter for this comparison.'),
    view: d => ({ headline: d.headline, dek: d.verdict, table: { columns: d.columns, rows: d.rows } }) },
  { id: 'reply', name: 'Draft a Reply', glyph: '↩✉', desc: 'A reply to the message or comment you picked.', on: s => hasText(s) && s.kind !== 'page' && s.kind !== 'tabs', stream: 'reply',
    input: { placeholder: 'What should the reply say? (optional)' },
    schema: obj({ reply: STR }),
    prompt: (s, aim) => material(s, `Draft a reply to this, in the same language.${aim ? ` It should: ${aim}` : ''} Natural, short, no greeting cliches.`),
    view: d => ({ paras: [d.reply] }), copyField: 'reply' },
];

export const TOOLS = [...ai.map(t => ({ ...t, ai: true })), ...local];
export const toolsFor = s => TOOLS.filter(t => { try { return t.on(s); } catch { return false; } });
export const toolById = id => TOOLS.find(t => t.id === id);

// Gemini call arguments for a tool (the benchmark and the desk both use exactly this).
export function aiArgs(tool, subject, input = '') {
  return { system: DESK, schema: tool.schema, parts: tool.prompt(subject, input), check: tool.check };
}
export function aiStory(tool, data) {
  const s = tool.view(data);
  s.copy = tool.copyField ? data[tool.copyField] : storyToText(s);
  if (tool.download) s.download = tool.download(data);
  return s;
}
export { storyToText };
