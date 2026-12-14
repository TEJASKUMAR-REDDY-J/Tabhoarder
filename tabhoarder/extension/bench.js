// Baseline task set: the exact prompts ScrollMeter uses, run on two models.
// Records success, valid-JSON rate (first try and after the one retry), latency and cost.
import { el } from './lib.js';
import { getConfig, listModels, priceFor, cost } from './llm.js';
import { answerArgs, distillArgs, run, track } from './mind.js';
import { toolById, aiArgs } from './tools.js';

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DAY = 864e5;

// ---- synthetic inputs (drawn on a canvas so the task set needs no files and is identical every run) ----
function jpeg(w, h, draw) {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); draw(g);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}
const chartImg = () => jpeg(640, 400, g => {
  g.fillStyle = '#111'; g.font = 'bold 22px sans-serif'; g.fillText('p99 latency by service (ms)', 24, 36);
  [['auth', 120], ['search', 340], ['checkout', 610], ['feed', 220]].forEach(([n, v], i) => {
    g.fillStyle = ['#4b6fb5', '#e2725b', '#d9a53f', '#5e8f3e'][i]; g.fillRect(70 + i * 140, 360 - v / 2, 90, v / 2);
    g.fillStyle = '#111'; g.font = '16px sans-serif'; g.fillText(n, 80 + i * 140, 385); g.fillText(String(v), 95 + i * 140, 350 - v / 2);
  });
});
const tweetImg = () => jpeg(600, 260, g => {
  g.fillStyle = '#111'; g.font = 'bold 18px sans-serif'; g.fillText('Ana Torres  @anadb · 2h', 24, 40);
  g.font = '19px sans-serif';
  ['Database locks explained in one tweet:', 'a row lock (SELECT ... FOR UPDATE) blocks writers', 'on that row only. A table lock blocks everyone.', 'Deadlock = two txns waiting on each other.']
    .forEach((l, i) => g.fillText(l, 24, 90 + i * 34));
});

// Captures look exactly like the stored ones: page title, site, the text you paused on, a screenshot if it was a picture.
const lastTue = (() => { const d = new Date(); return ((d.getDay() - 2 + 7) % 7) || 7; })();
const cap = (id, daysAgo, pageTitle, host, text, extra = {}) => {
  const d = new Date(Date.now() - daysAgo * DAY); d.setHours(14, 5, 0, 0);
  return { id, ts: d.getTime(), url: `https://${host}/${id}`, host, pageTitle, text, dwellMs: 9000, ...extra };
};
const CAPS = [
  cap('c1chart', lastTue, 'API performance review', 'grafana.example.com', 'Figure 2 · service latency', { visual: true, shot: chartImg() }),
  cap('c2lock', 3, 'Ana Torres on X', 'x.com', '', { visual: true, shot: tweetImg() }),
  cap('c3shoe', 1, 'Sale | ShoeStore', 'shoestore.example.com', 'Flat 60% off running sneakers this weekend only. Free delivery over ₹999. Sizes 6-11.'),
  cap('c4okr', 2, 'Team OKRs - Google Docs', 'docs.google.com', 'Q1 objectives: 1) reduce onboarding drop-off from 40% to 25%, 2) ship SSO for enterprise, 3) hire two backend engineers.'),
  cap('c5code', 5, 'Coroutines and Tasks - Python docs', 'docs.python.org', 'results = await asyncio.gather(fetch(a), fetch(b), return_exceptions=True)  # runs both fetches concurrently'),
  cap('c6news', 4, 'Monsoon arrives early in Kerala', 'news.example.com', 'IMD declared the monsoon onset over Kerala six days early; heavy rain is expected along the coast.'),
  cap('c7cat', 0, 'Cat knocks cup off table', 'youtube.com', 'A cat pushes a cup off the table in slow motion. 2.1M views.'),
  cap('c8rust', 6, 'References and Borrowing - The Rust Book', 'doc.rust-lang.org', 'You can have either one mutable reference or any number of immutable references to a value at a time, never both.'),
];
const VEC = [
  ['v1', 'Understanding HNSW', 'HNSW builds a multi-layer proximity graph. Search starts at the sparse top layer and greedily descends; recall is tuned with efSearch at query time.'],
  ['v2', 'IVF-PQ explained', 'IVF-PQ clusters vectors into lists and compresses them with product quantization. Memory drops 10-30x but recall falls unless you re-rank with full vectors.'],
  ['v3', 'pgvector benchmark', 'pgvector with HNSW hit 0.98 recall at 1,200 QPS on 1M 768-d embeddings; IVFFlat reached 0.95 at 2,000 QPS after tuning lists=1000.'],
  ['v4', 'Filtered vector search', 'Post-filtering an ANN result can return too few rows, so engines now push filters into graph traversal.'],
].map(([id, t, x], i) => cap(id, 0, t, 'blog.example.com', x, { ts: Date.now() - (4 - i) * 3600e3 }));

const find = (q, want) => () => ({ args: answerArgs(q, CAPS, 'the last 7 days'), test: d => (want ? d.matches[0]?.id === want : d.matches.length === 0) || `top ${d.matches[0]?.id ?? 'none'}` });
const ask = (q, re) => () => ({ args: answerArgs(q, CAPS, 'the last 7 days'), test: d => re.test(d.answer) || `answer: "${d.answer.slice(0, 60)}"` });
// desk tools run on a picked subject, exactly as in the side panel
const desk = (id, subject, input, test) => () => ({ args: aiArgs(toolById(id), { title: 'Bench page', url: 'https://example.com/bench', ...subject }, input), test });
const NOTES = 'Standup notes, Monday. Priya will send the revised budget to finance by Wednesday. Arjun needs to fix the login timeout bug before Friday\'s release. We agreed to move the design review to next Tuesday; Meera books the room.';
const TASKS = [
  ['desk: summarise a session', desk('summarize', { kind: 'page', text: VEC.map(v => `${v.pageTitle}. ${v.text}`).join('\n\n') }, '', d => d.bullets.length >= 2 && d.headline.split(' ').length <= 14 || `bullets ${d.bullets.length}, headline "${d.headline}"`)],
  ['desk: extract table from prose', desk('extract', { kind: 'selection', text: 'The Pixel 9 costs ₹79,999 and is rated 4.5 stars. The iPhone 16 is ₹79,900 with a 4.6 rating, while the Galaxy S24 sells for ₹74,999 and holds 4.4.' }, 'phone, price, rating',
    d => d.rows.length === 3 && d.columns.length === 3 && d.rows.some(r => r.join(' ').includes('74,999')) || `${d.rows.length} rows × ${d.columns.length} cols`)],
  ['desk: read a chart picture', desk('readimage', { kind: 'region', text: '', image: chartImg() }, '', d => /610/.test(`${d.what} ${d.text_in_image} ${d.key_points.join(' ')}`) || `no 610 in "${d.text_in_image.slice(0, 50)}"`)],
  ['desk: translate to Hindi', desk('translate', { kind: 'selection', text: 'Please send the revised budget by Wednesday.' }, 'Hindi', d => /[\u0900-\u097F]/.test(d.translation) && /english/i.test(d.detected) || `detected ${d.detected}`)],
  ['desk: action items from notes', desk('actions', { kind: 'selection', text: NOTES }, '', d => d.items.length >= 3 || `${d.items.length} items`)],
  ['find: latency chart from Tuesday', find('that latency bar chart from Tuesday', 'c1chart')],
  ['find: tweet on database locks (image only)', find('tweet explaining database locks', 'c2lock')],
  ['find: the shoe deal', find('the shoe deal I saw', 'c3shoe')],
  ['find: rust ownership rule', find('that rust thing about borrowing', 'c8rust')],
  ['find: nothing matches', find('quantum gardening recipe', null)],
  ['ask: number inside a chart image', ask("what was checkout's p99 in that latency chart?", /610/)],
  ['ask: text inside a tweet screenshot', ask('according to that tweet, what does SELECT ... FOR UPDATE lock?', /row/i)],
  ['ask: fact from a work doc', ask('what onboarding drop-off target did the OKR doc set?', /25/)],
  ['ask: code detail', ask('which asyncio function ran the fetches together?', /gather/)],
  ['distill: vector-db session', () => ({ args: distillArgs(VEC), test: d => d.sources.length >= 3 && d.points.length >= 3 || `sources ${d.sources.length}, points ${d.points.length}` })],
];

// ---- UI ----
const cfg = await getConfig();
const results = [];
if (!cfg) $('status').textContent = 'Connect a Gemini key on the setup page first.';
else {
  const models = await listModels(cfg.key, cfg.base).catch(e => { $('status').textContent = e.message; return []; });
  const lite = models.find(m => /flash-lite/.test(m) && !/preview|exp/.test(m)), flash = models.find(m => /flash/.test(m) && !/lite|preview|exp/.test(m));
  const pickA = lite || models[0], pickB = flash && flash !== pickA ? flash : models.find(m => m !== pickA) || pickA;
  for (const [sel, pick] of [['mA', pickA], ['mB', pickB]]) {
    $(sel).replaceChildren(...models.map(m => new Option(m, m, false, m === pick)));
    const sync = () => { const [i, o] = priceFor($(sel).value); $(`${sel}in`).value = i; $(`${sel}out`).value = o; };
    $(sel).onchange = sync; sync();
  }
  $('count').textContent = `${TASKS.length} tasks × 2 models = ${TASKS.length * 2}+ API calls`;
  $('run').disabled = false;
}

const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '–');
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
function summary() {
  const rows = [];
  for (const model of [...new Set(results.map(r => r.model))]) {
    const rs = results.filter(r => r.model === model), ok = rs.filter(r => !r.error);
    const ms = ok.map(r => r.ms), total = rs.reduce((a, r) => a + r.cost, 0);
    rows.push({ model, n: rs.length, success: pct(rs.filter(r => r.success).length, rs.length), valid1: pct(rs.filter(r => r.validFirst).length, rs.length),
      valid2: pct(rs.filter(r => r.validFinal).length, rs.length), retries: rs.filter(r => r.attempts > 1).length,
      avg: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : 0, p50: Math.round(median(ms)),
      ttft: Math.round(median(ok.map(r => r.ttft))), tokens: rs.reduce((a, r) => a + r.tokens, 0), cost: total, per1k: (total / rs.length) * 1000 });
  }
  return rows;
}
function markdown() {
  const rows = summary();
  return [`| Model | Tasks | Success | Valid JSON (1st try) | Valid JSON (after retry) | Retries | Avg latency | p50 latency | p50 first token | Tokens | Cost | Cost / 1k tasks |`,
    `|---|---|---|---|---|---|---|---|---|---|---|---|`,
    ...rows.map(r => `| ${r.model} | ${r.n} | ${r.success} | ${r.valid1} | ${r.valid2} | ${r.retries} | ${r.avg} ms | ${r.p50} ms | ${r.ttft} ms | ${r.tokens.toLocaleString()} | $${r.cost.toFixed(5)} | $${r.per1k.toFixed(3)} |`),
    '', `Task set: ${TASKS.length} tasks (${TASKS.map(t => t[0]).join('; ')}). Run ${new Date().toISOString().slice(0, 16).replace('T', ' ')}, streaming, JSON schema enforced, every reply validated, one retry with the error quoted back. Prices used ($/1M in/out): ${[...new Set(results.map(r => r.model))].map(m => `${m} ${results.find(r => r.model === m).price.join('/')}`).join(', ')}.`,
    '', '| Model | Task | Success | Valid 1st | Attempts | Latency | Note |', '|---|---|---|---|---|---|---|',
    ...results.map(r => `| ${r.model} | ${r.task} | ${r.success ? '✅' : '❌'} | ${r.validFirst ? 'yes' : 'no'} | ${r.attempts} | ${Math.round(r.ms)} ms | ${(r.note || '').replace(/\|/g, '/').slice(0, 80)} |`)].join('\n');
}
function paint() {
  const rows = summary();
  $('sum').replaceChildren(...rows.map(r => el('tr', {}, ...[r.model, r.n, r.success, r.valid1, r.valid2, r.retries, `${r.avg} ms`, `${r.p50} ms`, `${r.ttft} ms`, r.tokens.toLocaleString(), `$${r.cost.toFixed(5)}`, `$${r.per1k.toFixed(3)}`].map(v => el('td', { textContent: v })))));
  $('log').replaceChildren(...results.map(r => el('tr', {}, ...[r.model, r.task, r.success ? '✅' : '❌', r.validFirst ? 'yes' : 'no', r.attempts, `${Math.round(r.ms)} ms`, r.note || ''].map(v => el('td', { textContent: v })))));
}

$('run').onclick = async () => {
  $('run').disabled = true; results.length = 0;
  const gap = Math.max(0, +$('gap').value || 0) * 1000;
  for (const [sel] of [['mA'], ['mB']]) {
    const model = $(sel).value, price = [+$(`${sel}in`).value || 0, +$(`${sel}out`).value || 0];
    if (sel === 'mB' && model === $('mA').value) break;
    for (const [name, make] of TASKS) {
      $('status').textContent = `${model}: ${name}…`;
      const { args, test } = make();
      const row = { model, task: name, price, success: false, validFirst: false, validFinal: false, attempts: 0, ms: 0, ttft: 0, tokens: 0, cost: 0, note: '' };
      for (let tryNo = 0; tryNo < 2; tryNo++) {
        try {
          const r = await run({ ...cfg, model, fallbacks: [] }, args); // measure exactly this model, no backups
          track(r, cost(r.usage, price));
          const verdict = r.ok ? test(r.data) : `invalid: ${r.errors[0]}`;
          Object.assign(row, { validFirst: r.validFirst, validFinal: r.ok, attempts: r.attempts, ms: r.ms, ttft: r.ttft,
            tokens: r.usage.prompt + r.usage.output + r.usage.thoughts, cost: cost(r.usage, price), success: verdict === true, note: verdict === true ? '' : String(verdict), error: false });
          break;
        } catch (e) {
          Object.assign(row, { note: e.message.slice(0, 120), error: true });
          if (e.status !== 429 || tryNo) break;
          $('status').textContent = 'Rate limited, waiting 30 s…'; await sleep(30000);
        }
      }
      results.push(row); paint();
      await sleep(gap);
    }
  }
  await chrome.storage.local.set({ bench: { at: Date.now(), results } });
  $('status').textContent = 'Done. Copy the table into your repo.';
  $('copy').disabled = $('dl').disabled = false; $('run').disabled = false;
};
$('copy').onclick = async () => { await navigator.clipboard.writeText(markdown()); $('status').textContent = 'Markdown copied.'; };
$('dl').onclick = () => Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([`# ScrollMeter model benchmark\n\n${markdown()}\n`], { type: 'text/markdown' })), download: 'results.md' }).click();

// show the last run, if any
const { bench } = await chrome.storage.local.get('bench');
if (bench?.results?.length) { results.push(...bench.results); paint(); $('copy').disabled = $('dl').disabled = false; $('status').textContent = `Last run ${new Date(bench.at).toLocaleString()}.`; }
export { TASKS, markdown };
