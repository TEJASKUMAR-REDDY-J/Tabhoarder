import {
  PX_TO_M, CATEGORIES, CAT, FOCUS, FEED, LANDMARKS, load, save, lastDays, dayKey, sum, hostTotals, catTotals, topCat,
  categorize, compare, fmtDist, fmtTime, fmtSpeed, speedCompare, pace, paceLabel, calories, calorieCompare, achievements, el,
} from './lib.js';

const $ = id => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const M = px => px * PX_TO_M;
const D = k => new Date(k + 'T12:00');
const dateLabel = (k, o = { weekday: 'short', day: 'numeric', month: 'short' }) => D(k).toLocaleDateString(undefined, o);
const dot = c => { const d = el('span', { className: 'dot' }); d.style.background = `var(--c-${c})`; return d; };
const unitNum = (node, text) => { const [n, ...u] = text.split(' '); node.replaceChildren(n, el('em', { textContent: u.join(' ') })); };

let data = await load();
let range = 7, metric = 'dist', selDay = dayKey();

// metric-aware helpers: distance comes from data.days (px), time from data.time (ms)
const src = () => (metric === 'dist' ? data.days : data.time);
const val = v => (metric === 'dist' ? M(v) : v);
const fmt = v => (metric === 'dist' ? fmtDist(v) : fmtTime(v));

function render() {
  const { days, time, peaks, zombies, overrides, settings } = data;
  const keys = lastDays(range);
  const hosts = hostTotals(days, keys), hostT = hostTotals(time, keys);
  const cats = catTotals(hosts, overrides), catT = catTotals(hostT, overrides);
  const totalM = M(sum(hosts)), totalMs = sum(hostT);

  document.querySelectorAll('#range button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.n) === range)));
  document.querySelectorAll('#metric button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m === metric)));
  $('rangeLabel').textContent = range === 1 ? 'Scrolled today' : `Scrolled · last ${range} days`;
  unitNum($('total'), fmtDist(totalM));
  $('compare').textContent = totalM > 0 ? `≈ ${compare(totalM)}` : 'No scrolling recorded yet.';
  $('persona').textContent = totalM > 0 ? `You're ${CAT[topCat(cats)].persona}` : 'No persona yet';

  const activeDays = keys.filter(k => sum(time[k]) > 0).length || 1;
  $('time').textContent = fmtTime(totalMs);
  $('timeS').textContent = `${fmtTime(totalMs / activeDays)} a day on average`;
  const p = pace(totalM, totalMs), [pe, pl] = paceLabel(p);
  unitNum($('pace'), p ? `${p.toFixed(1)} m/min` : '–');
  const z = keys.reduce((a, k) => a + (zombies[k] || 0), 0);
  $('paceS').textContent = p ? `${pe} ${pl}${z ? ` · 🧟 ${z} zombie alert${z > 1 ? 's' : ''}` : ''}` : 'metres per active minute';
  const peak = Math.max(0, ...keys.map(k => peaks[k] || 0));
  unitNum($('speed'), peak ? fmtSpeed(peak) : '–');
  $('speedS').textContent = peak ? speedCompare(peak) : 'flick faster';
  const kc = calories(totalM);
  unitNum($('cal'), `${kc < 10 ? kc.toFixed(2) : Math.round(kc)} kcal`);
  $('calS').textContent = calorieCompare(kc);

  drawHeatmap();
  drawChart(keys);
  drawCategories(cats, catT);
  drawSplit(cats, keys, totalM);
  drawSites(hosts, hostT);
  drawTrophies();
  $('limit').value = settings.limitM;
  $('nudges').checked = settings.nudges;
}

/* ---------- calendar heatmap + day detail ---------- */
function drawHeatmap() {
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - 17 * 7 - ((today.getDay() + 6) % 7)); // Monday, 17 weeks back
  const keys = [];
  for (const d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) keys.push(dayKey(d));
  const v = k => val(sum(src()[k]));
  const max = Math.max(...keys.map(v)) || 1;

  $('cells').replaceChildren(...keys.map(k => {
    const x = v(k), lvl = x > 0 ? Math.min(5, Math.ceil((x / max) * 5)) : 0;
    const b = el('button', { ariaLabel: `${dateLabel(k)}: ${fmt(x)}` });
    b.style.background = `var(--h${lvl})`;
    b.setAttribute('aria-pressed', String(k === selDay));
    b.onmousemove = e => showTip(e, `${dateLabel(k)} · ${fmtDist(M(sum(data.days[k])))} · ${fmtTime(sum(data.time[k]))}`, catTotals(src()[k] || {}, data.overrides));
    b.onmouseleave = hideTip;
    b.onclick = () => { selDay = k; drawHeatmap(); };
    return b;
  }));

  // month labels over the first week-column of each month
  const cols = Math.ceil(keys.length / 7);
  const months = [];
  for (let c = 0; c < cols; c++) {
    const k = keys[c * 7], prev = keys[(c - 1) * 7];
    months.push(el('span', { textContent: !prev || D(k).getMonth() !== D(prev).getMonth() ? dateLabel(k, { month: 'short' }) : '' }));
  }
  $('months').replaceChildren(...months);
  drawDay(selDay);
}

function drawDay(k) {
  const d = data.days[k] || {}, t = data.time[k] || {};
  const m = M(sum(d)), ms = sum(t);
  const box = $('day');
  if (!m && !ms) return box.replaceChildren(el('span', { className: 'label', textContent: dateLabel(k, { weekday: 'long', day: 'numeric', month: 'long' }) }), el('div', { className: 'empty', textContent: 'A scroll-free day. Legendary.' }));
  const cats = catTotals(d, data.overrides), catT = catTotals(t, data.overrides);
  const [pe, pl] = paceLabel(pace(m, ms));
  const z = data.zombies[k];
  const num = (label, value) => el('div', {}, el('span', { className: 'label', textContent: label }), el('b', { textContent: value }));
  const maxC = Math.max(...Object.values(metric === 'dist' ? cats : catT)) || 1;
  const rows = CATEGORIES.filter(c => cats[c.id] > 0 || catT[c.id] > 0)
    .sort((a, b) => (metric === 'dist' ? cats[b.id] - cats[a.id] : catT[b.id] - catT[a.id]))
    .map(c => catRow(c.id, cats[c.id], catT[c.id], (metric === 'dist' ? cats[c.id] : catT[c.id]) / maxC));
  const sites = Object.entries(d).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([h, px]) => siteLine(h, px, t[h]));
  box.replaceChildren(
    el('div', {}, el('span', { className: 'label', textContent: k === dayKey() ? 'Today' : dateLabel(k, { weekday: 'long' }) }),
      el('h3', { textContent: dateLabel(k, { day: 'numeric', month: 'long', year: 'numeric' }) })),
    el('div', { className: 'nums' }, num('Distance', fmtDist(m)), num('Active', fmtTime(ms)), num('Pace', `${pe} ${pl}`),
      ...(z ? [num('Zombie alerts', `🧟 ${z}`)] : [])),
    el('div', { className: 'cols' }, el('div', { className: 'rows' }, ...rows), el('ul', { className: 'sites' }, ...sites)));
}

function catRow(id, px, ms, frac) {
  const bar = el('div', { className: 'bar' }, el('i'));
  bar.firstChild.style.cssText = `width:${frac * 100}%;background:var(--c-${id})`;
  return el('div', { className: 'crow' }, dot(id), el('span', { textContent: CAT[id].label }), bar,
    el('span', { className: 'v', textContent: fmtDist(M(px)) }), el('span', { className: 't', textContent: fmtTime(ms) }));
}

function siteLine(h, px, ms) {
  const cat = categorize(h, data.overrides);
  const av = el('span', { className: 'avatar', textContent: h[0] }); av.style.background = `var(--c-${cat})`;
  return el('li', {}, av, el('div', { className: 'h' }, el('div', { textContent: h }), el('div', { textContent: CAT[cat].label })),
    el('span', { className: 'v' }, fmtDist(M(px)), el('small', { textContent: fmtTime(ms) })));
}

/* ---------- stacked bars per day ---------- */
function drawChart(keys) {
  const box = $('chart');
  box.replaceChildren();
  const W = box.clientWidth || 1000, H = 250, L = 52, R = 8, T = 12, B = 26;
  box.setAttribute('viewBox', `0 0 ${W} ${H}`);
  $('chartTitle').replaceChildren(metric === 'dist' ? 'Distance per day, ' : 'Time per day, ', el('em', { textContent: 'by category' }));
  const stacks = keys.map(k => catTotals(src()[k] || {}, data.overrides));
  const totals = stacks.map(s => val(sum(s)));
  const limit = metric === 'dist' ? data.settings.limitM : 0;
  const max = Math.max(limit, ...totals, metric === 'dist' ? 10 : 6e5) * 1.12;
  const step = niceStep(max / 4, metric);
  const y = v => T + (H - T - B) * (1 - v / max);

  const g = svg('g', { class: 'grid' });
  for (let v = 0; v <= max; v += step) {
    g.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    const t = svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }); t.textContent = fmt(v); g.append(t);
  }
  box.append(g);

  const slot = (W - L - R) / keys.length;
  const bw = Math.max(3, Math.min(30, slot * 0.6));
  const every = Math.ceil(keys.length / 12);
  keys.forEach((k, i) => {
    const x = L + slot * i + (slot - bw) / 2;
    const segs = CATEGORIES.filter(c => stacks[i][c.id] > 0);
    let base = 0;
    segs.forEach((c, j) => {
      const v = val(stacks[i][c.id]);
      const gap = j ? 2 : 0; // 2px surface gap between stacked segments
      const top = y(base + v), h = y(base) - top - gap;
      if (h > 0.3) box.append(svg('path', { d: j === segs.length - 1 ? roundTop(x, top, bw, h, Math.min(4, h)) : `M${x},${top}h${bw}v${h}h${-bw}Z`, fill: `var(--c-${c.id})` }));
      base += v;
    });
    if (i % every === 0 || i === keys.length - 1) {
      const t = svg('text', { x: x + bw / 2, y: H - 8, 'text-anchor': 'middle' });
      t.textContent = keys.length === 1 ? 'Today' : dateLabel(k, { day: 'numeric', month: 'short' });
      box.append(t);
    }
    const hit = svg('rect', { x: L + slot * i, y: T, width: slot, height: H - T - B, fill: 'transparent' });
    hit.addEventListener('mousemove', e => showTip(e, `${dateLabel(k)} · ${fmt(totals[i])}`, stacks[i]));
    hit.addEventListener('mouseleave', hideTip);
    hit.addEventListener('click', () => { selDay = k; drawHeatmap(); $('day').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    box.append(hit);
  });
  if (limit) {
    box.append(svg('line', { x1: L, x2: W - R, y1: y(limit), y2: y(limit), stroke: 'var(--muted)', 'stroke-dasharray': '3 4' }));
    const lt = svg('text', { x: L + 6, y: y(limit) - 6 }); lt.textContent = `daily limit ${fmtDist(limit)}`; box.append(lt);
  }
  $('chartLegend').replaceChildren(...CATEGORIES.map(c => el('span', {}, dot(c.id), c.label)));
}

const roundTop = (x, y, w, h, r) => `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
function niceStep(raw, m) {
  if (m === 'time') return [6e4, 3e5, 6e5, 9e5, 18e5, 36e5, 72e5, 108e5, 216e5].find(s => s >= raw) || 432e5;
  const p = 10 ** Math.floor(Math.log10(raw || 1)), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

function showTip(e, title, stack) {
  const rows = CATEGORIES.filter(c => stack[c.id] > 0).reverse()
    .map(c => el('div', { className: 'row' }, dot(c.id), el('span', { textContent: c.label }), el('span', { textContent: fmt(val(stack[c.id])) })));
  $('tip').replaceChildren(el('b', { textContent: title }), ...(rows.length ? rows : [el('div', { textContent: 'No scrolling' })]));
  $('tip').style.display = 'block';
  const r = $('tip').getBoundingClientRect();
  $('tip').style.left = `${Math.min(e.clientX + 16, innerWidth - r.width - 8)}px`;
  $('tip').style.top = `${Math.max(8, e.clientY - r.height - 14)}px`;
}
const hideTip = () => ($('tip').style.display = 'none');

/* ---------- categories, focus vs feed, sites ---------- */
function drawCategories(cats, catT) {
  const by = metric === 'dist' ? cats : catT;
  const max = Math.max(...Object.values(by)) || 1;
  const rows = CATEGORIES.filter(c => cats[c.id] > 0 || catT[c.id] > 0).sort((a, b) => by[b.id] - by[a.id]).map(c => catRow(c.id, cats[c.id], catT[c.id], by[c.id] / max));
  $('catrows').replaceChildren(...(rows.length ? rows : [el('div', { className: 'empty', textContent: 'Scroll a bit and your categories show up here.' })]));
}

function drawSplit(cats, keys, totalM) {
  const f = FOCUS.reduce((a, c) => a + cats[c], 0), d = FEED.reduce((a, c) => a + cats[c], 0), n = sum(cats) - f - d;
  const all = f + d + n || 1;
  const part = (v, c, label) => { const i = el('i', { textContent: v / all > 0.1 ? `${label} ${Math.round((v / all) * 100)}%` : '' }); i.style.cssText = `flex:${v};background:var(--c-${c})`; return i; };
  $('split').replaceChildren(...[[f, 'learning', 'Focus'], [n, 'other', 'Other'], [d, 'social', 'Feed']].filter(x => x[0] > 0).map(x => part(...x)));
  $('verdict').textContent = !sum(cats) ? '' : d > f ? `Your thumb scrolled ${(d / Math.max(f, 1)).toFixed(1)}× more feed than focus.` : `More focus than feed. Look at you go.`;

  const facts = [];
  const perDay = keys.map(k => M(sum(data.days[k])));
  const active = perDay.filter(Boolean), avg = active.length ? sum(active) / active.length : 0;
  if (avg) facts.push(['🏔️', `At ${fmtDist(avg)} a day you'd scroll up Mount Everest in ${Math.ceil(LANDMARKS.find(l => l[1] === 'Mount Everest')[2] / avg)} days.`]);
  const we = [], wd = [];
  keys.forEach((k, i) => perDay[i] && ([0, 6].includes(D(k).getDay()) ? we : wd).push(perDay[i]));
  if (we.length && wd.length) {
    const r = sum(we) / we.length / (sum(wd) / wd.length);
    facts.push(['📅', r >= 1 ? `Weekend you scrolls ${Math.round((r - 1) * 100)}% more than weekday you.` : `Weekday you scrolls ${Math.round((1 / r - 1) * 100)}% more than weekend you.`]);
  }
  const [topHost, topPx] = Object.entries(hostTotals(data.days, keys)).sort((a, b) => b[1] - a[1])[0] || [];
  if (topHost) facts.push(['👑', `Your #1 site is ${topHost}: ${fmtDist(M(topPx))}, that's ${compare(M(topPx))}.`]);
  if (totalM) facts.push(['🔥', `Your thumb burned ${calories(totalM).toFixed(2)} kcal, ${calorieCompare(calories(totalM))}. Gym who?`]);
  $('facts').replaceChildren(...facts.map(([e, t]) => el('li', {}, el('span', { textContent: e }), el('span', { textContent: t }))));
}

function drawSites(hosts, hostT) {
  const by = metric === 'dist' ? hosts : hostT;
  const list = [...new Set([...Object.keys(hosts), ...Object.keys(hostT)])].sort((a, b) => (by[b] || 0) - (by[a] || 0)).slice(0, 40);
  const rows = list.map(h => {
    const cat = categorize(h, data.overrides);
    const av = el('span', { className: 'avatar', textContent: h[0] }); av.style.background = `var(--c-${cat})`;
    const sel = el('select', { ariaLabel: `Category for ${h}` }, ...CATEGORIES.map(c => el('option', { value: c.id, textContent: c.label, selected: c.id === cat })));
    sel.onchange = async () => { data.overrides = { ...data.overrides, [h]: sel.value }; await save({ overrides: data.overrides }); render(); };
    const m = M(hosts[h] || 0), [pe, pl] = paceLabel(pace(m, hostT[h] || 0));
    return el('tr', { title: `≈ ${compare(m)}` },
      el('td', {}, el('span', { className: 'site' }, av, h)), el('td', {}, sel),
      el('td', { className: 'r', textContent: fmtDist(m) }), el('td', { className: 'r', textContent: fmtTime(hostT[h]) }),
      el('td', {}, el('span', { className: 'chip', textContent: `${pe} ${pl}` })));
  });
  $('siteRows').replaceChildren(...(rows.length ? rows : [el('tr', {}, el('td', { colSpan: 5, className: 'empty', textContent: 'No sites yet.' }))]));
}

/* ---------- trophy room ---------- */
function drawTrophies() {
  const badges = achievements(data);
  $('trophyCount').textContent = `${badges.filter(b => b.got).length} / ${badges.length} unlocked`;
  const num = v => (v >= 100 ? Math.floor(v).toLocaleString() : v >= 10 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, ''));
  $('badges').replaceChildren(...badges.map(b => {
    const t = el('div', { className: `trophy ${b.got ? '' : 'locked'} ${b.tier.toLowerCase()}` },
      el('div', { className: 'tier', textContent: b.tier }),
      el('div', { className: 'e', textContent: b.e }), el('div', { className: 't', textContent: b.name }), el('div', { className: 's', textContent: b.how }));
    if (!b.got && b.progress) {
      const [cur, goal, unit] = b.progress;
      const m = el('div', { className: 'meter' }, el('i')); m.firstChild.style.width = `${Math.min(100, (cur / goal) * 100)}%`;
      t.classList.add('progress');
      t.append(m, el('div', { className: 's num', textContent: `${num(cur)} / ${num(goal)} ${unit}` }));
    }
    return t;
  }));
  const allM = M(data.life.px);
  $('allTime').textContent = `${fmtDist(allM)} all time`;
  const nextI = LANDMARKS.findIndex(l => l[2] > allM);
  $('landmarks').replaceChildren(...LANDMARKS.map(([e, name, h], i) => {
    const got = allM >= h, next = i === nextI;
    const t = el('div', { className: `trophy ${got ? '' : 'locked'} ${next ? 'next' : ''}` },
      el('div', { className: 'e', textContent: e }), el('div', { className: 't', textContent: name[0].toUpperCase() + name.slice(1) }),
      el('div', { className: 's', textContent: got ? `${fmtDist(h)} · climbed ${Math.floor(allM / h)}×` : fmtDist(h) }));
    if (next) {
      const m = el('div', { className: 'meter' }, el('i')); m.firstChild.style.width = `${(allM / h) * 100}%`;
      t.append(m, el('div', { className: 's', textContent: `${fmtDist(h - allM)} to go` }));
    }
    return t;
  }));
}

/* ---------- Scroll Wrapped (1080×1350 shareable card) ---------- */
async function drawWrapped() {
  await Promise.all(['400 100px "Instrument Serif"', 'italic 400 100px "Instrument Serif"', '500 30px Geist', '600 30px Geist'].map(f => document.fonts.load(f)));
  const keys = lastDays(range);
  const hosts = hostTotals(data.days, keys), hostT = hostTotals(data.time, keys);
  const cats = catTotals(hosts, data.overrides);
  const m = M(sum(hosts)), ms = sum(hostT);
  const peak = Math.max(0, ...keys.map(k => data.peaks[k] || 0));
  const [topHost] = Object.entries(hosts).sort((a, b) => b[1] - a[1])[0] || ['–'];
  // card is always Obsidian; use the dark-mode category hues
  const hue = { work: '#6e8fd6', social: '#d9705c', learning: '#2a9fb0', shopping: '#bf9236', video: '#d36ba1', dev: '#74a652', news: '#9a8bea', other: '#6f6b63' };
  const rangeTxt = range === 1 ? 'TODAY' : `LAST ${range} DAYS`;
  $('wrapRange').textContent = rangeTxt.toLowerCase();

  const c = $('wrapCanvas'), x = c.getContext('2d');
  const W = 1080, H = 1350, P = 84;
  x.reset?.();
  x.fillStyle = '#0d0d0c'; x.fillRect(0, 0, W, H);
  let g = x.createRadialGradient(W - 120, 140, 0, W - 120, 140, 720);
  g.addColorStop(0, 'rgba(217,112,92,.38)'); g.addColorStop(1, 'rgba(217,112,92,0)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  g = x.createRadialGradient(80, H - 80, 0, 80, H - 80, 620);
  g.addColorStop(0, 'rgba(42,159,176,.20)'); g.addColorStop(1, 'rgba(42,159,176,0)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);

  const text = (t, px, y, { font = 'serif', color = '#ece8df', align = 'left', italic = false, weight = 400, spacing = 0, xx = P } = {}) => {
    x.font = `${italic ? 'italic ' : ''}${weight} ${px}px ${font === 'serif' ? '"Instrument Serif"' : 'Geist'}, "Segoe UI Emoji", sans-serif`;
    x.fillStyle = color; x.textAlign = align; x.letterSpacing = `${spacing}px`;
    x.fillText(t, xx, y);
    const w = x.measureText(t).width;
    x.letterSpacing = '0px';
    return w;
  };

  const icon = new Image(); icon.src = 'icons/128.png'; await icon.decode();
  x.save(); x.beginPath(); x.roundRect(P, 78, 58, 58, 16); x.clip(); x.drawImage(icon, P, 78, 58, 58); x.restore();
  text('ScrollMeter', 32, 118, { font: 'sans', weight: 600, xx: P + 76 });
  text(`WRAPPED · ${rangeTxt}`, 22, 116, { font: 'sans', weight: 500, color: '#a9a49a', align: 'right', spacing: 4, xx: W - P });

  text('I SCROLLED', 24, 300, { font: 'sans', weight: 500, color: '#a9a49a', spacing: 5 });
  const [n, u] = fmtDist(m).split(' ');
  const nw = text(n, 290, 540, { spacing: -6 });
  text(u, 130, 540, { italic: true, color: '#a9a49a', xx: P + nw + 22 });
  text(m ? `≈ ${compare(m)}` : 'Nothing yet. Suspiciously disciplined.', 56, 640, { italic: true, color: '#d8d3c8' });

  // persona pill
  const persona = m ? CAT[topCat(cats)].persona : 'The Untouched';
  x.font = '400 44px "Instrument Serif"';
  const pw = x.measureText(persona).width + 64;
  x.fillStyle = '#1f1e1b'; x.beginPath(); x.roundRect(P, 700, pw, 76, 38); x.fill();
  x.strokeStyle = '#33312c'; x.lineWidth = 2; x.stroke();
  text(persona, 44, 751, { xx: P + 32 });

  // category strip + top-3 legend
  const tot = sum(cats) || 1, used = CATEGORIES.filter(cc => cats[cc.id] > 0);
  let cx = P; const bw = W - 2 * P, gap = 6, avail = bw - gap * Math.max(0, used.length - 1);
  x.save(); x.beginPath(); x.roundRect(P, 850, bw, 22, 11); x.clip();
  x.fillStyle = '#23221f'; x.fillRect(P, 850, bw, 22);
  for (const cc of used) { const w = Math.max(4, (cats[cc.id] / tot) * avail); x.fillStyle = hue[cc.id]; x.fillRect(cx, 850, w, 22); cx += w + gap; }
  x.restore();
  let lx = P;
  [...used].sort((a, b) => cats[b.id] - cats[a.id]).slice(0, 3).forEach(cc => {
    x.fillStyle = hue[cc.id]; x.beginPath(); x.arc(lx + 8, 916, 8, 0, 7); x.fill();
    lx += 26 + text(`${cc.label} ${Math.round((cats[cc.id] / tot) * 100)}%`, 24, 925, { font: 'sans', weight: 500, color: '#d8d3c8', xx: lx + 24 }) + 34;
  });

  // 2×2 stats
  const cells = [['ACTIVE TIME', fmtTime(ms)], ['TOP SITE', topHost], ['TOP THUMB FLICK', peak ? fmtSpeed(peak) : '–'], ['THUMB CALORIES', `${calories(m).toFixed(2)} kcal`]];
  cells.forEach(([lab, v], i) => {
    const cxx = P + (i % 2) * (bw / 2 + 12), cy = 990 + Math.floor(i / 2) * 140;
    x.strokeStyle = '#2a2925'; x.lineWidth = 2; x.beginPath(); x.moveTo(cxx, cy); x.lineTo(cxx + bw / 2 - 12, cy); x.stroke();
    text(lab, 20, cy + 40, { font: 'sans', weight: 500, color: '#8e897f', spacing: 4, xx: cxx });
    let fs = 58; x.font = `400 ${fs}px "Instrument Serif"`;
    while (x.measureText(v).width > bw / 2 - 30 && fs > 30) { fs -= 2; x.font = `400 ${fs}px "Instrument Serif"`; }
    text(v, fs, cy + 104, { xx: cxx });
  });
  text('see how far you really scroll', 22, H - 60, { font: 'sans', color: '#6f6b63', spacing: 1 });
  text('scrollmeter', 22, H - 60, { font: 'sans', weight: 600, color: '#6f6b63', align: 'right', spacing: 3, xx: W - P });
}

async function openWrapped() {
  await drawWrapped();
  if (!$('wrapDlg').open) $('wrapDlg').showModal();
}

/* ---------- controls ---------- */
$('range').onclick = e => { const n = Number(e.target.dataset?.n); if (n) { range = n; render(); } };
$('metric').onclick = e => { const m = e.target.dataset?.m; if (m) { metric = m; render(); } };
$('openWrapped').onclick = openWrapped;
$('wrapClose').onclick = () => $('wrapDlg').close();
$('wrapDownload').onclick = () => el('a', { href: $('wrapCanvas').toDataURL('image/png'), download: `scroll-wrapped-${dayKey()}.png` }).click();
$('wrapCopy').onclick = () => $('wrapCanvas').toBlob(async b => {
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); $('wrapCopy').textContent = 'Copied ✓'; }
  catch { $('wrapCopy').textContent = 'Copy blocked, use Download'; }
  setTimeout(() => ($('wrapCopy').textContent = 'Copy image'), 2000);
});
$('limit').onchange = async () => {
  data.settings = { ...data.settings, limitM: Math.max(10, Number($('limit').value) || data.settings.limitM) };
  await save({ settings: data.settings });
  render();
};
$('nudges').onchange = async () => { data.settings = { ...data.settings, nudges: $('nudges').checked }; await save({ settings: data.settings }); };
$('export').onclick = () => {
  const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: `scrollmeter-${dayKey()}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('reset').onclick = async () => {
  if (!confirm('Delete all ScrollMeter history? This cannot be undone.')) return;
  if (globalThis.chrome?.storage) await chrome.storage.local.clear();
  data = await load();
  render();
};
addEventListener('resize', () => drawChart(lastDays(range)));
// live refresh while open; skip while the user is mid-edit on a select
globalThis.chrome?.storage?.onChanged.addListener(async () => {
  if (document.activeElement?.tagName === 'SELECT') return;
  data = await load();
  render();
});

render();
if (location.hash === '#wrapped') openWrapped();
