import { preferences } from './profile-storage.js';
import { createLibrarySearch } from './search.js';

const key = 'player-diagnostics-v1';
let items;
try { items = JSON.parse(preferences.getItem(key)); } catch {}
if (!Array.isArray(items)) items = [];
const log = document.getElementById('settings-log');

function render() {
  const text = items.length
    ? items.map(({ at, level, message }) => at + ' · ' + level + ' · ' + message).join('\n')
    : 'Ошибок пока нет.';
  if (log.value === text) return;
  const { selectionStart, selectionEnd, selectionDirection, scrollTop } = log;
  log.value = text;
  if (document.activeElement === log) log.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
  log.scrollTop = scrollTop;
}

export function report(level, ...values) {
  const message = values.map(value => value instanceof Error ? value.message : String(value))
    .join(' ').replace(/https?:\/\/[^\s]+/gi, '[URL]').replace(/\b\d{6,}:[\w-]{15,}\b/g, '[токен]').slice(0, 750);
  if (items.at(-1)?.message === message) return;
  items.push({ at: new Date().toLocaleString(), level, message });
  items = items.slice(-150);
  try { preferences.setItem(key, JSON.stringify(items)); } catch {}
  render();
}

for (const level of ['warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    original(...args);
    report(level === 'error' ? 'Ошибка' : 'Предупреждение', ...args);
  };
}
window.addEventListener('error', event => { if (event.message) report('Ошибка', event.message); });
window.addEventListener('unhandledrejection', event => report('Ошибка', event.reason));

const dialog = document.getElementById('settings-dialog');
const input = document.getElementById('settings-search');
const sections = [...dialog.querySelectorAll('.settings-section')];
const noResults = document.getElementById('settings-no-results');
const collapsible = sections.filter(section => section.localName === 'details');
let opened;
input.addEventListener('input', () => {
  const query = input.value.trim();
  if (!query) {
    for (const section of sections) section.hidden = false;
    if (opened) collapsible.forEach((section, index) => { section.open = opened[index]; });
    opened = undefined;
    noResults.hidden = true;
    return;
  }
  opened ||= collapsible.map(section => section.open);
  const matches = createLibrarySearch(query);
  let visible = 0;
  for (const section of sections) {
    section.hidden = !matches(section.textContent, section.dataset.searchLabel);
    if (section.localName === 'details') section.open = !section.hidden;
    if (!section.hidden) visible++;
  }
  noResults.hidden = Boolean(visible);
});
dialog.addEventListener('close', () => {
  input.value = '';
  input.dispatchEvent(new Event('input'));
  for (const section of collapsible) section.open = section.hasAttribute('data-open-by-default');
});
document.getElementById('settings-log-copy').onclick = () => {
  const selection = log.value.slice(log.selectionStart, log.selectionEnd);
  void navigator.clipboard.writeText(selection || log.value).catch(error => report('Ошибка копирования', error));
};
document.getElementById('settings-log-clear').onclick = () => {
  items = [];
  preferences.removeItem(key);
  render();
};
render();
