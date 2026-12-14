// Per-site page theme, only on sites where you picked one in the desk ("themes" = { hostname: 'dark'|'light'|'paper' }).
// Runs at document_start so the page doesn't flash. Dark/light flip the page only when it isn't that already.
(() => {
  if (window !== window.top) return;
  const host = location.hostname;
  let style = null;
  const bgLum = () => {
    for (const el of [document.body, document.documentElement]) {
      const m = el && getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
      if (m && (m[3] === undefined || +m[3] > 0.1)) return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
    }
    return 1; // transparent = the browser's white
  };
  const FLIP = `html{filter:invert(.9) hue-rotate(180deg)!important;background:#fff!important}
    img,video,picture,canvas,iframe,embed,object,svg image,[style*="background-image"]{filter:invert(1) hue-rotate(180deg)!important}`;
  const PAPER = `html{filter:sepia(.28) contrast(.97) brightness(.98)!important;background:#f2ede1!important}`;
  function apply(mode) {
    style?.remove(); style = null;
    if (!mode || mode === 'off') return;
    const css = mode === 'paper' ? PAPER : (mode === 'dark') === (bgLum() > 0.5) ? FLIP : ''; // flip only if needed
    if (!css) return;
    style = document.createElement('style');
    style.dataset.tabhoarder = 'theme';
    style.textContent = css;
    (document.head || document.documentElement).append(style);
  }
  const load = () => chrome.storage.local.get('themes').then(({ themes = {} }) => {
    const mode = themes[host];
    if (!mode) return;
    if (document.body) apply(mode); else document.addEventListener('DOMContentLoaded', () => apply(mode), { once: true });
  }).catch(() => {});
  load();
  chrome.storage.onChanged.addListener(c => { if (c.themes) { style?.remove(); style = null; apply((c.themes.newValue || {})[host]); } });
})();
