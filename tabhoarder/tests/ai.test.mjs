// Run: node tests/ai.test.mjs   (no network: a local mock Gemini server)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { validate, partialField, askJSON, stream, listModels, cost, embed, cosine, pickEmbedModel } from '../extension/llm.js';
import { run, answerArgs, distillArgs, pickRelated, rank, scopeOf, inScope, diet, isPrivate, focusPattern } from '../extension/mind.js';
import { geminiRoute } from './mock_gemini.mjs';

// validator
const S = { type: 'OBJECT', required: ['a', 'b'], properties: { a: { type: 'STRING', enum: ['x', 'y'] }, b: { type: 'ARRAY', minItems: 1, items: { type: 'INTEGER' } } } };
assert.deepEqual(validate(S, { a: 'x', b: [1] }), []);
assert.deepEqual(validate(S, { a: 'z', b: [] }), ['$.a must be one of x|y, got "z"', '$.b needs at least 1 items']);
assert.deepEqual(validate(S, { b: [1.5] }), ['$.a is missing', '$.b[0] should be integer, got number']);
assert.deepEqual(validate(S, []), ['$ should be object, got array']);

// partial JSON streaming
assert.equal(partialField('{"answer":"Found it, the p9', 'answer'), 'Found it, the p9');
assert.equal(partialField('{"answer":"a \\"q\\" \\n b\\u00e9","x":1}', 'answer'), 'a "q" \n bé');
assert.equal(partialField('{"answer":"half \\', 'answer'), 'half ');
assert.equal(partialField('{"ans', 'answer'), '');

// cost: thinking tokens bill as output
assert.equal(cost({ prompt: 1e6, output: 5e5, thoughts: 5e5 }, [0.1, 0.4]), 0.5);

// raw captures, as the content script stores them
const now = new Date(2026, 11, 12, 15, 0); // a Saturday
const at = (daysAgo, h = 14) => { const d = new Date(now); d.setDate(d.getDate() - daysAgo); d.setHours(h, 0, 0, 0); return +d; };
const mems = [
  { id: 'aaaaaa1', ts: at(0), url: 'https://blog.dev/locks', host: 'blog.dev', pageTitle: 'Database locks deep dive', text: 'Row-level locks: SELECT FOR UPDATE blocks other writers on the same row until commit.' },
  { id: 'bbbbbb2', ts: at(0), url: 'https://shop.in/s', host: 'shop.in', pageTitle: 'Sneaker sale', text: 'Flat 60% off running sneakers this weekend.' },
  { id: 'cccccc3', ts: at(4), url: 'https://grafana.io/d', host: 'grafana.io', pageTitle: 'API dashboard', text: 'Figure 2 latency', visual: true },
];

// mock server: first reply is broken JSON, second is valid -> askJSON retries once and quotes the error
let n = 0;
const route = geminiRoute(() => (++n === 1 ? '{"answer": "oops"' : n === 2 ? '{"answer":"Found it","matches":[{"id":"aaaaaa1","why":"w"}]}' : '{"answer":"x","matches":[{"id":"zzz","why":"w"}]}'));
const server = createServer((req, res) => route.handle(req, res) || (res.writeHead(404), res.end()));
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/v1beta`;
const cfg = { key: 'test-key', model: 'gemini-mock-flash', base };

assert.deepEqual(await listModels('test-key', base), ['gemini-mock-flash-lite', 'gemini-mock-flash']);
await assert.rejects(listModels('bad', base), /Gemini 400: API key not valid/);
assert.equal(await pickEmbedModel('test-key', base), 'gemini-embedding-001');

const deltas = [];
let retried;
const r = await askJSON({ cfg, ...answerArgs('db locks', mems), onDelta: t => deltas.push(t), onRetry: e => (retried = e) });
assert.equal(r.ok, true); assert.equal(r.attempts, 2); assert.equal(r.validFirst, false);
assert.equal(r.data.answer, 'Found it');
assert.match(retried[0], /not valid JSON/);
assert.ok(deltas.length > 3, 'reply streamed in pieces');
const second = route.calls[1].body.contents;
assert.equal(second.length, 3, 'retry carries the bad reply and the error');
assert.match(second[2].parts[0].text, /failed validation:\n- reply is not valid JSON/);
assert.deepEqual(r.usage, { prompt: 2000, output: 400, thoughts: 0 });
assert.equal(route.calls[0].body.generationConfig.responseMimeType, 'application/json');
assert.equal(route.calls[0].body.generationConfig.responseSchema.required[0], 'answer');

// a reply that parses but names an unknown id fails the task check, twice -> ok:false (no third call)
const bad = await askJSON({ cfg, ...answerArgs('db locks', mems) });
assert.equal(bad.ok, false); assert.equal(bad.attempts, 2); assert.match(bad.errors[0], /id "zzz" is not in the list/);
assert.equal(route.calls.length, 4);

// 2.5 Flash gets thinking switched off, other models are left alone
await stream({ ...cfg, model: 'gemini-2.5-flash', system: 's', contents: [{ role: 'user', parts: [{ text: 'x' }] }], schema: {} });
assert.deepEqual(route.calls.at(-1).body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
assert.equal(route.calls[0].body.generationConfig.thinkingConfig, undefined);

// embeddings: one batched call, query uses the query task type, vectors come back normalised
const vs = await embed({ ...cfg, embedModel: 'gemini-embedding-001' }, [{ text: 'row locks', query: true }, { text: mems[0].text }, { text: mems[1].text }]);
const ec = route.calls.at(-1).body.requests;
assert.equal(ec.length, 3); assert.equal(ec[0].taskType, 'RETRIEVAL_QUERY'); assert.equal(ec[1].taskType, 'RETRIEVAL_DOCUMENT'); assert.equal(ec[0].outputDimensionality, 256);
assert.ok(Math.abs(cosine(vs[1], vs[1]) - 1) < 1e-3);
const ranked = rank('row locks', mems.slice(0, 2), vs[0], { aaaaaa1: vs[1], bbbbbb2: vs[2] });
assert.equal(ranked[0].m.id, 'aaaaaa1', 'semantic + keyword ranking');
server.close();

// backups: a rate-limited main model falls through to the next; the busy one is skipped next time
const ok = '{"answer":"from backup","matches":[]}';
const route2 = geminiRoute((body, k, url) => {
  if (url.includes('/busy:')) return { status: 429, message: 'Resource exhausted' };
  if (url.includes('/gemini-3-x:') && body.generationConfig.thinkingConfig) return { status: 400, message: 'thinkingLevel is not supported for this model' };
  return ok;
});
const server2 = createServer((req, res) => route2.handle(req, res) || (res.writeHead(404), res.end()));
await new Promise(r2 => server2.listen(0, '127.0.0.1', r2));
const base2 = `http://127.0.0.1:${server2.address().port}/v1beta`;
const fb = await run({ key: 'test-key', base: base2, model: 'busy', fallbacks: ['gemini-3-x', 'never'] }, answerArgs('q', mems));
assert.equal(fb.model, 'gemini-3-x'); assert.equal(fb.data.answer, 'from backup');
const modelOf = c => c.url.match(/models\/([^:]+)/)[1];
assert.deepEqual(route2.calls.map(modelOf), ['busy', 'gemini-3-x', 'gemini-3-x'], 'main 429 -> backup; backup rejected thinking -> resent without');
assert.deepEqual(route2.calls[1].body.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
assert.equal(route2.calls[2].body.generationConfig.thinkingConfig, undefined);
route2.calls.length = 0;
const fb2 = await run({ key: 'test-key', base: base2, model: 'busy', fallbacks: ['gemini-3-x'] }, answerArgs('q', mems));
assert.equal(fb2.model, 'gemini-3-x');
assert.deepEqual(route2.calls.map(modelOf), ['gemini-3-x'], 'cooling model skipped, thinking quirk remembered');
await assert.rejects(run({ key: 'test-key', base: base2, model: 'busy', fallbacks: [] }, answerArgs('q', mems)), /429/, 'all down -> error surfaces');
server2.close();

// captures go to Gemini as text, plus the screenshot for pictures
const a = answerArgs('chart', [{ ...mems[2], shot: 'AAAA' }, mems[0]]);
assert.equal(a.parts.filter(p => p.inline_data).length, 1);
assert.match(a.parts[1].text, /^\[cccccc3\] .*\[image\]/s);
assert.deepEqual(distillArgs(mems).check({ sources: ['aaaaaa1', 'b'] }), ['id "b" is not in the list; use only listed ids']);

// which day? (now = Saturday 12 Dec)
const label = q => scopeOf(q, now).label;
assert.equal(label('that chart'), 'today'); assert.ok(scopeOf('that chart', now).widen);
assert.equal(label('the thing from yesterday'), 'yesterday');
assert.equal(label('latency chart from Tuesday'), 'Tuesday 8 Dec');
assert.equal(label('3 days ago'), 'Wednesday 9 Dec');
assert.equal(label('something last week'), 'the last 7 days');
assert.deepEqual(inScope(mems, scopeOf('tuesday', now)).map(m => m.id), ['cccccc3']);
assert.deepEqual(inScope(mems, scopeOf('today', now)).map(m => m.id), ['aaaaaa1', 'bbbbbb2']);

// keyword ranking (no key / embeddings down) + picture nudge for "chart"
assert.equal(rank('sneakers sale', mems)[0].m.id, 'bbbbbb2');
assert.equal(rank('latency chart', mems)[0].m.id, 'cccccc3');

// déjà vu: lots of shared words with another capture, not just one or two
assert.equal(pickRelated('Why does my UPDATE hang? Row-level locks: another transaction blocks other writers on the same row until commit.', mems)[0]?.id, 'aaaaaa1');
assert.equal(pickRelated('cooking pasta with fresh tomatoes and basil', mems).length, 0);

// attention diet by kind of site: feeds = grazing
assert.deepEqual(diet([{ host: 'github.com', dwellMs: 6e4 }, { host: 'instagram.com', dwellMs: 3e4 }], 2e5), { signal: 6e4, grazing: 3e4, skim: 11e4 });
const day0 = h => new Date(2026, 0, 5, h).getTime();
const fp = focusPattern([...Array(10)].map(() => ({ ts: day0(10), host: 'github.com', dwellMs: 6e4 })).concat([...Array(10)].map((_, i) => ({ ts: day0(22), host: i < 3 ? 'github.com' : 'instagram.com', dwellMs: 6e4 }))));
assert.match(fp.text, /around 10 AM\. After 9 PM your deep-reading ratio drops 70%/);

// privacy
assert.ok(isPrivate('https://netbanking.hdfcbank.com/x'));
assert.ok(isPrivate('https://mail.google.com/mail/u/0'));
assert.ok(isPrivate('https://shop.com/checkout/pay'));
assert.ok(isPrivate('https://docs.google.com/d/1', ['docs.google.com']));
assert.ok(!isPrivate('https://en.wikipedia.org/wiki/Lock'));

console.log('ai tests: all passed');
