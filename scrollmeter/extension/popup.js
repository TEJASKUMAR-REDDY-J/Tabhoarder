import {
  PX_TO_M, CATEGORIES, CAT, load, dayKey, sum, catTotals, topCat, categorize, compare, fmtDist, fmtSpeed, fmtTime,
  speedCompare, pace, paceLabel, calories, calorieCompare, el,
} from './lib.js';

const $ = id => document.getElementById(id);
const M = px => px * PX_TO_M;

const { days, time, peaks, zombies, overrides, settings } = await load();
const k = dayKey();
const today = days[k] || {}, todayT = time[k] || {};
const m = M(sum(today)), ms = sum(todayT);

// serif figure + italic unit, rolled up like an odometer (fast, 400 ms)
function bigNum(node, value) {
  const t0 = performance.now();
  const step = t => {
    const p = Math.min(1, (t - t0) / 400);
    const [n, u] = fmtDist(value * (1 - (1 - p) ** 3)).split(' ');
    node.replaceChildren(n, el('em', { textContent: u }));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

$('date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
bigNum($('total'), m);
$('compare').textContent = m > 0 ? `≈ ${compare(m)}` : 'Your thumb is waiting.';
const cats = catTotals(today, overrides);
$('persona').textContent = m > 0 ? CAT[topCat(cats)].persona : 'No persona yet';
$('cal').textContent = m > 0 ? `🔥 Thumb burned ${calories(m).toFixed(2)} kcal · ${calorieCompare(calories(m))}` : '';

$('time').textContent = fmtTime(ms);
$('timeS').textContent = zombies[k] ? `🧟 ${zombies[k]} zombie alert${zombies[k] > 1 ? 's' : ''}` : 'actively scrolling';
const p = pace(m, ms), [pe, pl] = paceLabel(p);
const withUnit = (node, n, u) => node.replaceChildren(n, el('em', { textContent: u }));
if (p) withUnit($('pace'), p.toFixed(1), 'm/min');
$('paceS').textContent = p ? `${pe} ${pl}` : 'metres / minute';
const peak = peaks[k] || 0;
if (peak) withUnit($('speed'), fmtSpeed(peak).split(' ')[0], 'km/h');
$('speedS').textContent = peak ? speedCompare(peak).replace('faster than ', '> ') : 'fastest flick';

const pct = Math.round((m / settings.limitM) * 100);
requestAnimationFrame(() => ($('meter').firstElementChild.style.width = `${Math.min(pct, 100)}%`));
$('meter').classList.toggle('over', pct >= 100);
$('limitText').textContent = `Daily limit ${fmtDist(settings.limitM)}`;
$('limitPct').textContent = `${pct}%`;

const catT = catTotals(todayT, overrides);
const used = CATEGORIES.filter(c => cats[c.id] > 0);
$('strip').setAttribute('aria-label', used.map(c => `${c.label} ${fmtDist(M(cats[c.id]))}`).join(', ') || 'No data yet');
for (const c of used) {
  const seg = el('i', { title: `${c.label}: ${fmtDist(M(cats[c.id]))}` });
  seg.style.cssText = `flex:${cats[c.id]};background:var(--c-${c.id})`;
  $('strip').append(seg);
}
for (const c of [...used].sort((a, b) => cats[b.id] - cats[a.id])) {
  const dot = el('span', { className: 'dot' });
  dot.style.background = `var(--c-${c.id})`;
  $('legend').append(el('li', {}, dot, c.label,
    el('span', { className: 'v', textContent: fmtDist(M(cats[c.id])) }),
    el('span', { className: 't', textContent: fmtTime(catT[c.id]) })));
}

const sites = Object.entries(today).sort((a, b) => b[1] - a[1]).slice(0, 4);
for (const [host, px] of sites) {
  const cat = categorize(host, overrides);
  const av = el('span', { className: 'avatar', textContent: host[0] });
  av.style.background = `var(--c-${cat})`;
  $('sites').append(el('li', {}, av,
    el('div', { className: 'h' }, el('div', { textContent: host }), el('div', { textContent: CAT[cat].label })),
    el('span', { className: 'v' }, fmtDist(M(px)), el('small', { textContent: fmtTime(todayT[host]) }))));
}
if (!sites.length) $('sites').append(el('li', { className: 'empty', textContent: 'Nothing yet. Go scroll something.' }));

const open = hash => (globalThis.chrome?.tabs ? chrome.tabs.create({ url: `stats.html${hash}` }) : (location.href = `stats.html${hash}`));
$('open').onclick = () => open('');
$('wrapped').onclick = () => open('#wrapped');
