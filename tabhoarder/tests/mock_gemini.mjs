// Tiny stand-in for the Gemini REST API (models list + streamGenerateContent over SSE).
// reply(body, n) returns the model's text for the n-th request; it is streamed back in small, line-splitting chunks.
export function geminiRoute(reply, { models = ['gemini-mock-flash-lite', 'gemini-mock-flash'], key = 'test-key' } = {}) {
  const calls = [];
  const handle = (req, res) => {
    if (!req.url.startsWith('/v1beta/models')) return false;
    if (req.headers['x-goog-api-key'] !== key) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'API key not valid' } }));
      return true;
    }
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [...models.map(m => ({ name: `models/${m}`, supportedGenerationMethods: ['generateContent'] })), { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent', 'batchEmbedContents'] }] }));
      return true;
    }
    let raw = '';
    req.on('data', d => (raw += d));
    req.on('end', async () => {
      const body = JSON.parse(raw);
      calls.push({ url: req.url, body });
      if (req.url.includes(':batchEmbedContents')) { // bag-of-words hashed into 64 dims: similar words -> similar vectors
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ embeddings: body.requests.map(r => ({ values: hashVec(r.content.parts[0].text) })) }));
      }
      const text = await reply(body, calls.length, req.url);
      if (typeof text === 'object') { // simulate an API error: { status, message }
        res.writeHead(text.status, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: text.message } }));
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const pieces = text.match(/[\s\S]{1,23}/g) || [''];
      let sse = pieces.map((p, i) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: p }] }, ...(i === pieces.length - 1 ? { finishReason: 'STOP' } : {}) }],
        ...(i === pieces.length - 1 ? { usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } } : {}) })}\r\n\r\n`).join('');
      for (let i = 0; i < sse.length; i += 37) { res.write(sse.slice(i, i + 37)); await new Promise(r => setTimeout(r, 2)); } // splits lines on purpose
      res.end();
    });
    return true;
  };
  return { handle, calls };
}

export function hashVec(text) {
  const v = Array(64).fill(0);
  for (const w of text.toLowerCase().match(/[a-z0-9]{3,}/g) || []) { let h = 0; for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0; v[h % 64] += 1; }
  return v;
}

// A reply shaped exactly by the response schema (used for the desk tools in tests).
export function fake(schema, name = 'text') {
  const t = (schema.type || '').toUpperCase();
  if (schema.enum) return schema.enum[0];
  if (t === 'OBJECT') return Object.fromEntries(Object.entries(schema.properties || {}).map(([k, v]) => [k, fake(v, k)]));
  if (t === 'ARRAY') return Array.from({ length: Math.max(1, schema.minItems || 0) }, () => fake(schema.items || { type: 'STRING' }, name));
  if (t === 'NUMBER' || t === 'INTEGER') return 1;
  if (t === 'BOOLEAN') return true;
  return `Mock ${name}`;
}

// What a sensible model would answer for each ScrollMeter job (used by the Chrome e2e test).
export function smartReply(body) {
  const sys = body.systemInstruction.parts[0].text;
  const text = body.contents[0].parts.map(p => p.text || '').join('\n');
  const ids = [...text.matchAll(/^\[([a-z0-9]+)\] /gm)].map(m => m[1]).filter(id => id !== 'image');
  if (sys.includes('desk editor')) {
    const props = body.generationConfig.responseSchema.properties || {};
    if (props.bullets) return JSON.stringify({ // a realistic summary, so screenshots read like the real thing
      headline: 'Row locks make writers wait their turn',
      dek: 'In PostgreSQL, SELECT … FOR UPDATE holds a row until commit, so a second writer on that row blocks.',
      bullets: ['Readers are not blocked; only other updates or locks on the same row wait.', 'The wait ends when the first transaction commits or rolls back.', 'Long transactions holding row locks are the usual cause of hanging UPDATEs.'],
      takeaway: 'Keep transactions that lock rows short.' });
    return JSON.stringify(fake(body.generationConfig.responseSchema));
  }
  if (sys.includes('browsing memory')) {
    if (!smartReply.used) { smartReply.used = true; return '{"answer":"Found it'; } // first reply broken -> exercises the retry
    return JSON.stringify({ answer: 'Found it: the paragraph on row locks you read earlier.', matches: ids.slice(0, 1).map(id => ({ id, why: 'about database locks' })) });
  }
  return JSON.stringify({ title: 'Locks, briefly', brief: 'Row locks block writers on one row; table locks block everyone.', points: ['Row locks are narrow', 'Table locks are broad', 'Deadlocks need two waiters'], sources: ids });
}
