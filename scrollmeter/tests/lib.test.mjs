// Run: node tests/lib.test.mjs
import assert from 'node:assert/strict';
import { categorize, compare, fmtDist, fmtBadge, catTotals, hostTotals, lastDays, PX_TO_M } from '../extension/lib.js';

// categories: exact, subdomain, most-specific, keyword, override, fallback
assert.equal(categorize('www.instagram.com'), 'social');
assert.equal(categorize('m.youtube.com'), 'video');
assert.equal(categorize('news.google.com'), 'news');
assert.equal(categorize('mail.google.com'), 'work');
assert.equal(categorize('google.com'), 'other');
assert.equal(categorize('en.wikipedia.org'), 'learning');
assert.equal(categorize('mit.edu'), 'learning');
assert.equal(categorize('iisc.ac.in'), 'learning');
assert.equal(categorize('bestshoponline.in'), 'shopping');
assert.equal(categorize('instagram.com', { 'instagram.com': 'work' }), 'work');
assert.equal(categorize('instagram.com', { 'instagram.com': 'bogus' }), 'social');
assert.equal(categorize('example.org'), 'other');

// distance formatting + landmarks
assert.equal(fmtDist(5.25), '5.3 m');
assert.equal(fmtDist(0), '0 m');
assert.equal(fmtDist(312.4), '312 m');
assert.equal(fmtDist(1234), '1.23 km');
assert.equal(fmtDist(12345), '12.3 km');
assert.equal(fmtBadge(0.4), '');
assert.equal(fmtBadge(312), '312m');
assert.equal(fmtBadge(1500), '1.5k');
assert.equal(fmtBadge(15000), '15k');
assert.equal(compare(2.75), '50% of a giraffe 🦒');
assert.equal(compare(400), '1.2× Eiffel Tower 🗼');
assert.equal(compare(93), '1.0× Statue of Liberty 🗽');

// 1 inch of scrolling = 96 CSS px
assert.ok(Math.abs(96 * PX_TO_M - 0.0254) < 1e-12);

// aggregation
const [d1, d2] = lastDays(2);
const days = { [d1]: { 'reddit.com': 100, 'github.com': 50 }, [d2]: { 'reddit.com': 25 }, '2000-01-01': { 'x.com': 999 } };
assert.deepEqual(hostTotals(days, [d1, d2]), { 'reddit.com': 125, 'github.com': 50 });
const cats = catTotals(hostTotals(days, [d1, d2]), {});
assert.equal(cats.social, 125);
assert.equal(cats.dev, 50);
assert.equal(lastDays(30).length, 30);
assert.ok(lastDays(3)[0] < lastDays(3)[2]);

console.log('all lib tests passed');

// fun bits: landmark crossing + thumb speed
import { crossed, speedCompare, fmtSpeed } from '../extension/lib.js';
assert.equal(crossed(80, 100)[1], 'Statue of Liberty');
assert.equal(crossed(80, 140)[1], 'Great Pyramid'); // several crossed -> biggest
assert.equal(crossed(100, 104), null);
assert.equal(fmtSpeed(1.5), '5.4 km/h');
assert.equal(speedCompare(1.5), 'faster than walking 🚶');
assert.equal(speedCompare(0.01), 'a gentle stroll 🐌');
console.log('fun tests passed');

// time, pace, calories, badges
import { fmtTime, pace, paceLabel, calories, calorieCompare, achievements, ZOMBIE_CATS, categorize as cat2 } from '../extension/lib.js';
assert.equal(fmtTime(0), '0m');
assert.equal(fmtTime(9000), '9s');
assert.equal(fmtTime(45 * 60000), '45m');
assert.equal(fmtTime(72 * 60000), '1h 12m');
assert.equal(pace(30, 10 * 60000), 3);
assert.equal(pace(30, 0), 0);
assert.equal(paceLabel(4)[1], 'Doomscrolling');
assert.equal(paceLabel(0.5)[1], 'Reading');
assert.equal(calorieCompare(calories(300)), '≈ 20 grains of rice 🍚'); // 0.6 kcal
assert.equal(calorieCompare(0.01), 'less than one grain of rice 🍚');
assert.equal(calorieCompare(6), '≈ 2 grapes 🍇');
// zombie only nags on feeds
assert.ok(ZOMBIE_CATS.includes(cat2('youtube.com')) && ZOMBIE_CATS.includes(cat2('x.com')) && ZOMBIE_CATS.includes(cat2('instagram.com')));
assert.ok(!ZOMBIE_CATS.includes(cat2('coursera.org')) && !ZOMBIE_CATS.includes(cat2('mail.google.com')) && !ZOMBIE_CATS.includes(cat2('github.com')));

const px = m => m / PX_TO_M;
const keys7 = lastDays(7);
const focusDays = Object.fromEntries(keys7.map(k => [k, { 'github.com': px(50), 'instagram.com': px(10) }]));
const got = n => achievements({ days: focusDays, peaks: { [keys7[0]]: 3 }, zombies: {} }).find(b => b.name === n).got;
const big = achievements({ days: focusDays, life: { px: px(150000), sites: {} } });
assert.ok(big.find(b => b.name === 'Edge of Space').got && !big.find(b => b.name === 'Thumb Odyssey').got);
assert.deepEqual(big.find(b => b.name === 'Thumb Odyssey').progress, [150, 1000, 'km']);
assert.equal(big.filter(b => b.tier === 'Legendary').length, 5);
assert.ok(got('First Scroll'));
assert.ok(got('Focus Day'));
assert.ok(got('Focus Week'));
assert.ok(got('Limit Keeper'));
assert.ok(got('Speed Demon')); // 3 m/s = 10.8 km/h
assert.ok(!got('Zombie Survivor'));
assert.ok(!got('Iron Thumb'));
// a gap breaks the focus streak
const gappy = { ...focusDays }; delete gappy[keys7[3]];
assert.ok(!achievements({ days: gappy }).find(b => b.name === 'Focus Week').got);
console.log('time/pace/badge tests passed');
