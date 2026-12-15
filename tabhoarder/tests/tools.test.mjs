// Run: node tests/tools.test.mjs
import assert from 'node:assert/strict';
import { textStats, caseVariants, findEmails, findPhones, findUrls, cleanUrl, dedupeLines, redact, toCSV, toMarkdownTable, b64, palette,
  TOOLS, toolsFor, toolById, aiArgs, aiStory } from '../extension/tools.js';
import { validate } from '../extension/llm.js';
import { fake } from './mock_gemini.mjs';

// text helpers
const st = textStats('One two three. Four five six!\n\nSeven.');
assert.equal(st.words, 7); assert.equal(st.sentences, 3); assert.equal(st.paragraphs, 2); assert.equal(st.reading, '2 sec');
assert.deepEqual(Object.fromEntries(caseVariants('hello wide World')), {
  UPPER: 'HELLO WIDE WORLD', lower: 'hello wide world', 'Title Case': 'Hello Wide World', 'Sentence case': 'Hello wide world',
  camelCase: 'helloWideWorld', snake_case: 'hello_wide_world', 'kebab-case': 'hello-wide-world' });
assert.deepEqual(findEmails('mail a@b.co or x.y+z@uni.ac.in, again a@b.co'), ['a@b.co', 'x.y+z@uni.ac.in']);
assert.deepEqual(findPhones('call +91 98450 12345 or 080-2345-6789, not 2026'), ['+91 98450 12345', '080-2345-6789']);
assert.deepEqual(findUrls('see https://a.com/x?y=1) and http://b.org.'), ['https://a.com/x?y=1', 'http://b.org.']);
assert.equal(cleanUrl('https://shop.com/p?id=7&utm_source=x&fbclid=abc'), 'https://shop.com/p?id=7');
assert.equal(cleanUrl('https://www.amazon.in/Some-Thing/dp/B0ABCDEFGH/ref=sr_1?keywords=x'), 'https://www.amazon.in/dp/B0ABCDEFGH');
assert.equal(dedupeLines('a\nb\na\n\nc\nb'), 'a\nb\nc');
assert.equal(redact('mail me@x.com or 98450 12345'), 'mail █████@█████ or █████ █████');
assert.equal(toCSV([['a', 'b,c'], ['say "hi"', '1']]), 'a,"b,c"\n"say ""hi""",1');
assert.equal(toMarkdownTable([['h1', 'h2'], ['x|y', 'z']]), '| h1 | h2 |\n| --- | --- |\n| x\\|y | z |');
assert.deepEqual(b64('héllo'), { enc: 'aMOpbGxv', dec: null });
assert.equal(b64('aMOpbGxv').dec, 'héllo');
const px = new Uint8ClampedArray(4 * 400); for (let i = 0; i < px.length; i += 4) { const red = i < px.length * 0.75; px.set(red ? [200, 30, 30, 255] : [20, 20, 200, 255], i); }
assert.deepEqual(palette(px, 2), ['#c81e1e', '#1414c8']);

// which tools fit which pick
const page = { kind: 'page', title: 'T', url: 'https://x.com/a', text: 'Some words here.', html: '<p>Some</p>', page: { headings: [{ level: 1, text: 'H' }], tables: [[['a', 'b'], ['1', '2']]], links: [] } };
const ids = s => toolsFor(s).map(t => t.id);
assert.ok(['summarize', 'outline', 'theme', 'table', 'facts', 'markdown'].every(id => ids(page).includes(id)), ids(page).join());
assert.ok(!ids(page).includes('rewrite') && !ids(page).includes('palette') && !ids(page).includes('dupes'));
const sel = { kind: 'selection', title: 'T', url: 'https://x.com', text: '{"a":1}', html: '' };
assert.ok(['json', 'case', 'base64', 'rewrite', 'reply', 'translate'].every(id => ids(sel).includes(id)));
const region = { kind: 'region', title: 'T', url: 'https://x.com', text: '', image: 'AAAA' };
assert.ok(['readimage', 'palette', 'saveimg', 'summarize'].every(id => ids(region).includes(id)) && !ids(region).includes('words'));
const tabs = { kind: 'tabs', tabs: [{ id: 1, title: 'A', url: 'https://a.com/?utm_source=x' }, { id: 2, title: 'A again', url: 'https://a.com/' }, { id: 3, title: 'B', url: 'https://b.com' }] };
assert.ok(['tabsmd', 'dupes', 'group', 'hoard', 'compare'].every(id => ids(tabs).includes(id)));
assert.ok(!ids({ kind: 'tabs', tabs: tabs.tabs.slice(0, 1) }).includes('compare'), 'compare needs 2+ tabs');
assert.equal(toolById('dupes').run(tabs).headline, '1 duplicate tab');
assert.equal(toolById('tabsmd').run(tabs).code, '- [A](https://a.com/)\n- [A again](https://a.com/)\n- [B](https://b.com/)');

// every Gemini tool: valid schema, a reply shaped by its schema validates and renders
for (const t of TOOLS.filter(x => x.ai)) {
  const subj = t.id === 'readimage' ? region : t.id === 'compare' ? { ...tabs, tabs: tabs.tabs.map(x => ({ ...x, text: 'words' })) } : { ...sel, text: 'Plain words to work on.' };
  const args = aiArgs(t, subj, 'x');
  assert.match(args.system, /desk editor/);
  assert.ok(args.parts[0].text.includes('MATERIAL'), t.id);
  const data = fake(args.schema);
  assert.deepEqual(validate(args.schema, data), [], `${t.id} fake reply validates`);
  assert.deepEqual(args.check?.(data) || [], [], `${t.id} task check`);
  const story = aiStory(t, data);
  assert.ok(story.copy, `${t.id} has copy text`);
}
// the extract check catches ragged rows (fed back to Gemini on retry)
assert.deepEqual(toolById('extract').check({ title: 't', columns: ['a', 'b'], rows: [['1', '2'], ['3']] }), ['rows[1] has 1 cells but there are 2 columns']);
assert.equal(aiArgs(toolById('readimage'), region).parts[1].inline_data.mime_type, 'image/jpeg');

console.log('tools tests: all passed');
