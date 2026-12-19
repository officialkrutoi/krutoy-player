import { createLibrarySearch } from './search.js';
import { animatePage } from './motion.js';

const pages = {
  general: ['Основные', 'sliders'],
  keys: ['Клавиши', 'keyboard'],
  integrations: ['Интеграции', 'integrations'],
  library: ['Медиатека', 'library'],
};

const fieldIcons = {
  'room-profile-name': 'person', 'interface-motion': 'motion', 'hover-panels': 'expand',
  'queue-expand-hover': 'queue', 'floating-panels': 'panels', 'status-popup-enabled': 'popup', 'close-to-tray': 'tray',
  'theme-mode': 'palette', 'theme-background': 'image', 'theme-panel': 'panels',
  'theme-accent': 'palette', 'theme-presets': 'detailList', 'theme-preset-name': 'text',
  'normalize-volume': 'volume', 'random-after-queue': 'shuffle', 'sleep-timer-minutes': 'timer',
  'effects-preset': 'audio', 'telegram-token': 'key', 'discord-presence-enabled': 'broadcast',
  'discord-status-text': 'text', 'discord-application-id': 'idCard', 'discord-share-artwork': 'image',
  'discord-voice-mode': 'mic', 'discord-bot-channel': 'integrations', 'discord-bot-token': 'key',
};

export function setupSettings({ icon, refreshFolders, prepareStats }) {
  const byId = id => document.getElementById(id);
  const dialog = byId('settings-dialog');
  const input = byId('settings-search');
  const nav = byId('settings-nav');
  const scroll = byId('settings-scroll');
  const sections = [...scroll.querySelectorAll('.settings-section')];
  const stats = byId('stats-dialog');
  const shortcutSearch = byId('shortcut-search');
  const filterKeys = () => {
    const matches = createLibrarySearch(shortcutSearch.value.replace(/\s*\+\s*/g, '+'));
    let count = 0;
    for (const row of byId('shortcut-list').children) {
      const [action, key] = row.children;
      row.hidden = !matches(action.textContent, key.textContent.replace(/\s*\+\s*/g, '+'));
      if (!row.hidden) count++;
    }
    byId('shortcut-empty').hidden = count > 0;
  };
  shortcutSearch.addEventListener('input', filterKeys);
  shortcutSearch.addEventListener('keydown', event => {
    if (event.key === 'Escape' && shortcutSearch.value) {
      event.preventDefault();
      shortcutSearch.value = '';
      filterKeys();
    }
  });
  byId('shortcut-editor').addEventListener('close', () => { if (!input.value) filterKeys(); });
  const slot = byId('settings-stats');
  const links = new Map();
  let active = 'general';
  for (const [id, symbol] of Object.entries(fieldIcons)) {
    const field = byId(id);
    field.closest('label').insertAdjacentHTML('afterbegin', icon(symbol));
  }
  for (const [page, [name, symbol]] of Object.entries(pages)) {
    const group = document.createElement('div');
    group.className = 'settings-group';
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.settingsPage = page;
    button.innerHTML = icon(symbol);
    button.append(name);
    button.onclick = () => select(page);
    group.append(button);
    for (const section of sections.filter(item => item.dataset.page === page)) {
      const title = section.querySelector('h3');
      const link = document.createElement('button');
      link.type = 'button';
      link.innerHTML = icon(section.dataset.symbol);
      link.append(title.textContent);
      link.setAttribute('aria-controls', section.id);
      link.onclick = () => select(page, section);
      if (page !== 'keys') group.append(link);
      links.set(section, link);
      title.insertAdjacentHTML('afterbegin', icon(section.dataset.symbol));
    }
    nav.append(group);
  }

  // Reuse the live stats controls and listeners, including the standalone toolbar entry.
  function embedStats(show) {
    if (show === slot.contains(stats)) return;
    if (show) {
      slot.append(stats);
      stats.open = true;
      prepareStats();
    } else {
      stats.open = false;
      document.body.insertBefore(stats, dialog);
    }
  }

  function display(target) {
    const query = input.value.trim();
    const matches = createLibrarySearch(query.replace(/\s*\+\s*/g, '+'));
    const heading = byId('settings-heading');
    heading.textContent = query ? 'Результаты поиска' : pages[active][0];
    dialog.dataset.page = query ? 'search' : active;
    for (const link of nav.querySelectorAll('[data-settings-page]')) {
      link.setAttribute('aria-pressed', String(!query && link.dataset.settingsPage === active));
    }
    let count = 0;
    for (const section of sections) {
      const page = section.dataset.page;
      const title = section.querySelector('h3').textContent;
      const whole = !query || matches(pages[page][0], title, section.dataset.searchLabel);
      if (page === 'keys') {
        byId('shortcut-filter').hidden = Boolean(query);
        byId('shortcut-empty').hidden = true;
        shortcutSearch.value = '';
        for (const row of section.querySelectorAll('.shortcut-row')) row.hidden = !whole && !matches(row.textContent.replace(/\s*\+\s*/g, '+'));
      }
      const found = whole || (page === 'keys' ? section.querySelector('.shortcut-row:not([hidden])')
        : section === byId('listening-settings') ? matches(stats.querySelector('.stats-pages').textContent)
        : matches(section.textContent));
      section.hidden = query ? !found : page !== active;
      if (!section.hidden) count++;
      links.get(section).setAttribute('aria-current', section === target ? 'location' : 'false');
    }
    byId('settings-no-results').hidden = count > 0;
    embedStats(!byId('listening-settings').hidden);
    if (!byId('folder-settings').hidden && !byId('library-storage-summary').textContent) void refreshFolders();
    scroll.scrollTop = target ? target.offsetTop - scroll.clientTop : 0;
    if (!query) animatePage(scroll);
  }

  function select(page, section) {
    input.value = '';
    active = page;
    display(section);
  }
  function open(sectionId) {
    const section = sectionId && byId(sectionId);
    if (!dialog.open) dialog.showModal();
    select(section?.dataset.page || 'general', section);
    if (section) links.get(section)?.focus({ preventScroll: true });
  }
  dialog.addEventListener('keydown', event => {
    if (event.code !== 'KeyF' || !event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const search = active === 'keys' && !input.value ? shortcutSearch : input;
    search.focus();
    search.select();
  });
  input.addEventListener('input', () => display());
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      select(active);
    }
  });
  byId('settings-close').onclick = () => dialog.close();
  byId('open-settings').addEventListener('click', () => open());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    embedStats(false);
    input.value = '';
    byId('library-storage-summary').replaceChildren();
  });
  return open;
}
