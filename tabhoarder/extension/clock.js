// The desk clock: a countdown timer or a stopwatch. State lives in storage ("clock") as timestamps, so it keeps
// running when the panel is closed; the background worker raises a quiet note when a timer ends.
const $ = id => document.getElementById(id);
const store = chrome.storage.local;
let c = { mode: 'timer', running: false, since: 0, acc: 0, dur: 25 * 60000 };

const elapsed = () => c.acc + (c.running ? Date.now() - c.since : 0);
const fmt = ms => {
  const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m).padStart(2, '0')) + `:${String(x).padStart(2, '0')}`;
};

const save = () => store.set({ clock: c }); // the worker re-arms the timer alarm on every change

function paint() {
  const left = c.dur - elapsed();
  const done = c.mode === 'timer' && left <= 0;
  if (done && c.running) { c.running = false; c.acc = c.dur; store.set({ clock: c }); }
  $('clockFace').textContent = c.mode === 'timer' ? fmt(left) : fmt(elapsed());
  $('clockFace').classList.toggle('done', done);
  $('clockGo').textContent = c.running ? 'Pause' : done ? 'Again' : elapsed() ? 'Resume' : 'Start';
  $('clockPresets').hidden = c.mode !== 'timer';
  $('clockPop').textContent = c.visible ? 'Hide float' : 'Pop out ↗';
  for (const b of $('clockMode').children) b.setAttribute('aria-pressed', b.dataset.m === c.mode);
}

$('clockMode').onclick = e => {
  const m = e.target.closest('button')?.dataset.m;
  if (!m || m === c.mode) return;
  c = { ...c, mode: m, running: false, acc: 0 };
  save(); paint();
};
$('clockGo').onclick = () => {
  if (c.mode === 'timer' && elapsed() >= c.dur) c.acc = 0; // "Again"
  if (c.running) { c.acc = elapsed(); c.running = false; } else { c.since = Date.now(); c.running = true; }
  save(); paint();
};
$('clockPop').onclick = () => { c.visible = !c.visible; save(); paint(); };
$('clockReset').onclick = () => { c.running = false; c.acc = 0; save(); paint(); };
$('clockPresets').onclick = e => {
  const b = e.target.closest('button[data-min]');
  if (b) { c = { ...c, dur: +b.dataset.min * 60000, running: false, acc: 0 }; save(); paint(); }
};
$('clockMin').onkeydown = e => {
  const v = parseFloat(e.target.value);
  if (e.key === 'Enter' && v > 0 && v <= 600) { c = { ...c, dur: v * 60000, running: false, acc: 0 }; e.target.value = ''; save(); paint(); }
};

store.get('clock').then(s => { if (s.clock) c = { ...c, ...s.clock }; paint(); });
chrome.storage.onChanged.addListener(ch => { if (ch.clock) { c = { ...c, ...ch.clock.newValue }; paint(); } });
setInterval(paint, 250);
