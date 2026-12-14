import { API, listModels } from './llm.js';

const $ = id => document.getElementById(id);
const say = (text, cls = '') => { $('status').textContent = text; $('status').className = `status ${cls}`; };
const { ai } = await chrome.storage.local.get('ai');
const base = ai?.base || API; // ponytail: base is only overridden by the offline e2e test

async function connect() {
  const key = $('key').value.trim() || ai?.key;
  if (!key) return say('Paste your key first.', 'err');
  say('Checking key…');
  try {
    const models = await listModels(key, base);
    if (!models.length) return say('Key works, but no Gemini text models are available on it.', 'err');
    const pick = ai?.model && models.includes(ai.model) ? ai.model : models.find(m => /flash-lite/.test(m) && !/preview|exp/.test(m)) || models.find(m => /flash/.test(m)) || models[0];
    $('model').replaceChildren(...models.map(m => new Option(m, m, false, m === pick)));
    const fill = backs => ['b1', 'b2', 'b3'].forEach((id, i) => $(id).replaceChildren(new Option('(none)', ''), ...models.map(m => new Option(m, m, false, m === backs[i]))));
    fill(ai?.fallbacks && ai.model === pick ? ai.fallbacks : backups(models, pick));
    $('model').onchange = () => fill(backups(models, $('model').value));
    $('modelRow').hidden = $('backRow').hidden = $('doneRow').hidden = false;
    $('key').dataset.ok = key;
    say(`Key works. ${models.length} models available.`, 'ok');
  } catch (e) {
    say(e.status === 400 || e.status === 403 ? 'That key was rejected. Check it and try again.' : e.message, 'err');
  }
}

// Default backups: stable models only, Flash-Lite first (biggest free quota), then other Flash versions.
function backups(models, main) {
  const stable = models.filter(m => m !== main && !/preview|exp/.test(m));
  const rank = m => (/flash-lite/.test(m) ? 0 : /flash/.test(m) ? 1 : 2);
  return stable.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, undefined, { numeric: true })).slice(0, 3);
}

$('connect').onclick = connect;
$('key').onkeydown = e => e.key === 'Enter' && connect();
$('save').onclick = async () => {
  const model = $('model').value, fallbacks = [...new Set(['b1', 'b2', 'b3'].map(id => $(id).value))].filter(m => m && m !== model);
  await chrome.storage.local.set({ ai: { ...ai, key: $('key').dataset.ok, model, fallbacks }, aiState: {} });
  chrome.runtime.sendMessage({ type: 'process' }).catch(() => {});
  say(`Saved. Using ${model}${fallbacks.length ? `, backups: ${fallbacks.join(', ')}` : ''}. You can close this tab and browse.`, 'ok');
};
$('remove').onclick = async () => {
  await chrome.storage.local.remove('ai');
  $('key').value = ''; $('modelRow').hidden = $('backRow').hidden = $('doneRow').hidden = true;
  say('Key removed. Distance stats keep working; memory pauses.');
};
if (ai?.key) { $('key').placeholder = '•••••••• saved (paste a new one to replace)'; connect(); }
