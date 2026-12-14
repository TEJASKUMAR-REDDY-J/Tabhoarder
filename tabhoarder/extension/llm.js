// Gemini client: streaming (SSE), JSON schema output, local validation, one retry that quotes the error.
// No chrome.* at import time, so Node unit tests can run it against a mock server.

export const API = 'https://generativelanguage.googleapis.com/v1beta';

// ponytail: guessed $ per 1M tokens [input, output]; Google changes these often. The benchmark page lets you edit them.
export const PRICES = [
  [/flash-lite/, [0.10, 0.40]],
  [/2\.5-flash/, [0.30, 2.50]],
  [/flash/, [0.50, 3.00]],
  [/pro/, [1.25, 10.00]],
];
export const priceFor = model => (PRICES.find(([re]) => re.test(model)) || [0, [0, 0]])[1];
export const cost = (usage, [pin, pout]) =>
  ((usage.prompt || 0) * pin + ((usage.output || 0) + (usage.thoughts || 0)) * pout) / 1e6;

// key/model live in chrome.storage.local under "ai": {key, model, base?}. base is only set by the offline e2e mock.
export async function getConfig() {
  const { ai } = await chrome.storage.local.get('ai');
  return ai?.key ? { base: API, model: 'gemini-2.5-flash', ...ai } : null;
}

const headers = key => ({ 'content-type': 'application/json', 'x-goog-api-key': key });

async function fail(res) {
  let msg = res.statusText;
  try { msg = (await res.json()).error?.message || msg; } catch {}
  const e = new Error(`Gemini ${res.status}: ${msg}`);
  e.status = res.status;
  e.retryAfter = Number(res.headers.get('retry-after')) || 0;
  throw e;
}

// Text models that can generateContent, flash first (cheap + fast is the point of this extension).
export async function listModels(key, base = API) {
  const res = await fetch(`${base}/models?pageSize=1000`, { headers: headers(key) });
  if (!res.ok) await fail(res);
  const { models = [] } = await res.json();
  const skip = /embedding|tts|image|audio|live|vision|aqa|imagen|veo|robotics|computer-use/;
  return models
    .filter(m => m.supportedGenerationMethods?.includes('generateContent') && /gemini/.test(m.name) && !skip.test(m.name))
    .map(m => m.name.replace(/^models\//, ''))
    .sort((a, b) => (/flash/.test(b) - /flash/.test(a)) || b.localeCompare(a, undefined, { numeric: true }));
}

// Thinking makes replies slower and is billed as output. These jobs are simple, so keep it low:
// 2.5 Flash/Flash-Lite -> off, Gemini 3.x -> "low". Unknown or rejected -> the model's default.
const noThink = new Set();
export function thinkingFor(model) {
  if (noThink.has(model)) return null;
  if (/2\.5-flash/.test(model)) return { thinkingBudget: 0 };
  if (/gemini-3/.test(model)) return { thinkingLevel: 'low' };
  return null;
}

// Main model first, then the backups, skipping any that just hit a rate limit.
// Moves on only for errors tied to that model (rate limit, unavailable, overloaded); a bad request stops at once.
// ponytail: cooldowns live in memory, so a restarted service worker forgets them (the next 429 re-learns).
const cooling = new Map(); // model -> time it may be tried again
const modelTrouble = s => s === 429 || s === 403 || s === 404 || s >= 500;
export async function withFallback(cfg, call) {
  const all = [cfg.model, ...(cfg.fallbacks || [])].filter((m, i, a) => m && a.indexOf(m) === i);
  const ready = all.filter(m => !(cooling.get(m) > Date.now()));
  let err;
  for (const model of ready.length ? ready : all) {
    try {
      return { ...(await call({ ...cfg, model })), model };
    } catch (e) {
      err = e;
      if (!modelTrouble(e.status)) throw e;
      cooling.set(model, Date.now() + (e.status === 429 ? Math.max(e.retryAfter * 1000, 60000) : 5 * 60000));
    }
  }
  throw err;
}

// One streamed call. onDelta(fullTextSoFar) fires per chunk. Returns text, token usage, latency and time-to-first-token.
export async function stream({ key, model, base = API, system, contents, schema, onDelta, signal }) {
  const generationConfig = { temperature: 0.2, responseMimeType: 'application/json', responseSchema: schema };
  const thinking = thinkingFor(model);
  if (thinking) generationConfig.thinkingConfig = thinking;
  const t0 = performance.now();
  const send = () => fetch(`${base}/models/${model}:streamGenerateContent?alt=sse`, {
    method: 'POST', headers: headers(key), signal,
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig }),
  });
  let res = await send();
  // a model that doesn't accept our thinking setting: remember that and resend without it
  if (res.status === 400 && thinking && /thinking/i.test(await res.clone().text())) {
    noThink.add(model);
    delete generationConfig.thinkingConfig;
    res = await send();
  }
  if (!res.ok) await fail(res);
  const reader = res.body.getReader(), dec = new TextDecoder();
  let text = '', carry = '', ttft = 0, meta = {}, finish = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = (carry + dec.decode(value, { stream: true })).split(/\r?\n/);
    carry = lines.pop(); // last piece may be half a line
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const chunk = JSON.parse(line.slice(5));
      const c = chunk.candidates?.[0];
      const piece = (c?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
      if (c?.finishReason) finish = c.finishReason;
      if (chunk.usageMetadata) meta = chunk.usageMetadata;
      if (piece) {
        if (!ttft) ttft = performance.now() - t0;
        text += piece;
        onDelta?.(text);
      }
    }
  }
  return {
    text, finish, ms: performance.now() - t0, ttft,
    usage: { prompt: meta.promptTokenCount || 0, output: meta.candidatesTokenCount || 0, thoughts: meta.thoughtsTokenCount || 0 },
  };
}

// Minimal validator for the Gemini schema subset we use: type, properties, required, items, enum, min/maxItems.
export function validate(schema, v, path = '$') {
  const t = schema.type?.toLowerCase();
  const errs = [];
  const is = {
    object: x => x && typeof x === 'object' && !Array.isArray(x), array: Array.isArray, string: x => typeof x === 'string',
    number: x => typeof x === 'number' && isFinite(x), integer: Number.isInteger, boolean: x => typeof x === 'boolean',
  };
  if (t && !is[t](v)) return [`${path} should be ${t}, got ${Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v}`];
  if (schema.enum && !schema.enum.includes(v)) errs.push(`${path} must be one of ${schema.enum.join('|')}, got "${v}"`);
  if (t === 'object') {
    for (const k of schema.required || []) if (!(k in v)) errs.push(`${path}.${k} is missing`);
    for (const [k, s] of Object.entries(schema.properties || {})) if (k in v) errs.push(...validate(s, v[k], `${path}.${k}`));
  }
  if (t === 'array') {
    if (schema.minItems != null && v.length < schema.minItems) errs.push(`${path} needs at least ${schema.minItems} items`);
    if (schema.maxItems != null && v.length > schema.maxItems) errs.push(`${path} allows at most ${schema.maxItems} items`);
    if (schema.items) v.forEach((x, i) => errs.push(...validate(schema.items, x, `${path}[${i}]`)));
  }
  return errs;
}

const unfence = s => s.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();

// Ask for JSON, validate every reply (schema + task-specific check), retry once with the errors quoted back.
// Returns { ok, data, errors, attempts, validFirst, ms, ttft, usage }. Network/HTTP errors throw.
export async function askJSON({ cfg, system, parts, schema, check, onDelta, onRetry, signal }) {
  const contents = [{ role: 'user', parts }];
  const usage = { prompt: 0, output: 0, thoughts: 0 };
  let ms = 0, ttft = 0, errors = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await stream({ ...cfg, system, contents, schema, onDelta, signal });
    for (const k in usage) usage[k] += r.usage[k];
    ms += r.ms; ttft ||= r.ttft;
    let data;
    try {
      data = JSON.parse(unfence(r.text));
      errors = validate(schema, data);
      if (!errors.length && check) errors = check(data) || [];
    } catch (e) {
      errors = [`reply is not valid JSON (${e.message})${r.finish && r.finish !== 'STOP' ? `, finishReason ${r.finish}` : ''}`];
    }
    if (!errors.length) return { ok: true, data, errors, attempts: attempt, validFirst: attempt === 1, ms, ttft, usage };
    if (attempt === 2) break;
    onRetry?.(errors);
    contents.push({ role: 'model', parts: [{ text: r.text || '(empty)' }] },
      { role: 'user', parts: [{ text: `Your reply failed validation:\n- ${errors.join('\n- ')}\nReply again with ONLY the corrected JSON object that matches the schema.` }] });
  }
  return { ok: false, data: null, errors, attempts: 2, validFirst: false, ms, ttft, usage };
}

// Live-render one string field out of half-arrived JSON, e.g. partialField('{"answer":"Found it, the p9', 'answer').
export function partialField(text, field) {
  const m = new RegExp(`"${field}"\\s*:\\s*"`).exec(text);
  if (!m) return '';
  let out = '';
  for (let i = m.index + m[0].length; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') break;
    if (ch !== '\\') { out += ch; continue; }
    const n = text[++i];
    if (n === undefined) break;
    if (n === 'u') {
      const hex = text.slice(i + 1, i + 5);
      if (hex.length < 4) break;
      out += String.fromCharCode(parseInt(hex, 16)); i += 4;
    } else out += { n: '\n', t: '\t', r: '', b: '', f: '' }[n] ?? n;
  }
  return out;
}

// ---- embeddings: one batched call turns many texts into vectors (separate, cheaper quota than generation) ----
export async function pickEmbedModel(key, base = API) {
  const res = await fetch(`${base}/models?pageSize=1000`, { headers: headers(key) });
  if (!res.ok) await fail(res);
  const names = ((await res.json()).models || []).filter(m => m.supportedGenerationMethods?.includes('embedContent')).map(m => m.name.replace(/^models\//, ''));
  const stable = names.filter(n => !/preview|exp/.test(n));
  return stable.find(n => /gemini-embedding/.test(n)) || stable.find(n => /text-embedding/.test(n)) || names[0] || null;
}

// items: [{ text, query?: true }] -> unit vectors (Float arrays). Query texts get the query task type.
export async function embed({ key, base = API, embedModel }, items, dims = 256) {
  const out = [];
  for (let i = 0; i < items.length; i += 100) { // API limit: 100 per batch
    const chunk = items.slice(i, i + 100);
    const res = await fetch(`${base}/models/${embedModel}:batchEmbedContents`, {
      method: 'POST', headers: headers(key),
      body: JSON.stringify({ requests: chunk.map(it => ({ model: `models/${embedModel}`, content: { parts: [{ text: it.text.slice(0, 6000) }] },
        taskType: it.query ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT', outputDimensionality: dims })) }),
    });
    if (!res.ok) await fail(res);
    for (const e of (await res.json()).embeddings || []) {
      const v = e.values, n = Math.hypot(...v) || 1;
      out.push(v.map(x => Math.round((x / n) * 1e4) / 1e4)); // normalised, 4 decimals: ~1.5 KB each in storage
    }
  }
  return out;
}

export const cosine = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
