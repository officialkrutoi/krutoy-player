import { preferences } from './profile-storage.js';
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

export function setupSettings({ icon, refreshFolders }) {
  const byId = id => document.getElementById(id);
  const dialog = byId('settings-dialog');
  const input = byId('settings-search');
  const nav = byId('settings-nav');
  const scroll = byId('settings-scroll');
  const sections = [...scroll.querySelectorAll('.settings-section')];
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
  const links = new Map();
  let active = 'general';
  const fold = byId('settings-fold');
  const groups = new Map();
  const expanded = new Set(['playback-settings', 'key-settings', 'gesture-settings', 'telegram-settings', 'folder-settings']);
  function reveal(button, body, open, animate = true) {
    if (button.getAttribute('aria-expanded') === String(open)) return;
    const start = body.getBoundingClientRect().height;
    body.getAnimations().forEach(animation => animation.cancel());
    button.setAttribute('aria-expanded', String(open));
    body.inert = !open;
    body.hidden = false;
    const end = open ? body.scrollHeight : 0;
    if (animate && dialog.open && document.documentElement.dataset.motion === 'on' && start !== end) {
      const motion = body.animate([{ height: start + 'px' }, { height: end + 'px' }],
        { duration: 235, easing: 'cubic-bezier(.2,.78,.22,1)' });
      motion.onfinish = () => { body.hidden = body.inert; };
    } else body.hidden = !open;
  }
  function expandSection(section, open, animate = true) {
    if (!open) links.get(section)?.setAttribute('aria-current', 'false');
    if (!input.value.trim()) {
      if (open) expanded.add(section.id);
      else expanded.delete(section.id);
    }
    reveal(section.querySelector('h3 button'), section.querySelector('.settings-fold-body'), open, animate);
  }
  function updateFold() {
    const visible = sections.filter(section => !section.hidden);
    fold.hidden = !visible.length;
    const all = visible.every(section => !section.querySelector('.settings-fold-body').inert);
    fold.innerHTML = icon(all ? 'foldAll' : 'unfoldAll');
    fold.title = all ? 'Свернуть всё' : 'Развернуть всё';
    fold.setAttribute('aria-label', fold.title);
    fold.onclick = () => {
      for (const section of visible) expandSection(section, !all);
      updateFold();
    };
  }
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
    const submenu = document.createElement('div');
    submenu.className = 'settings-submenu';
    submenu.id = 'settings-links-' + page;
    button.setAttribute('aria-controls', submenu.id);
    button.insertAdjacentHTML('beforeend', icon('down'));
    button.onclick = () => {
      if (active === page && !input.value) reveal(button, submenu, submenu.inert);
      else select(page);
    };
    group.append(button, submenu);
    groups.set(page, { button, submenu });
    reveal(button, submenu, false, false);
    for (const section of sections.filter(item => item.dataset.page === page)) {
      const title = section.querySelector('h3');
      const link = document.createElement('button');
      link.type = 'button';
      link.innerHTML = icon(section.dataset.symbol);
      link.append(title.textContent);
      link.setAttribute('aria-controls', section.id);
      link.onclick = () => select(page, section);
      submenu.append(link);
      links.set(section, link);
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.innerHTML = icon(section.dataset.symbol);
      trigger.append(title.textContent);
      trigger.insertAdjacentHTML('beforeend', icon('down'));
      title.replaceChildren(trigger);
      const body = document.createElement('div');
      body.className = 'settings-fold-body';
      body.id = section.id + '-body';
      trigger.setAttribute('aria-controls', body.id);
      body.append(section.querySelector('.settings-section-content'));
      section.append(body);
      trigger.onclick = () => {
        expandSection(section, body.inert);
        updateFold();
      };
      reveal(trigger, body, false, false);
    }
    nav.append(group);
  }

  function display(target, viewRestoring = false) {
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
      if (section.id === 'key-settings') {
        byId('shortcut-filter').hidden = Boolean(query);
        byId('shortcut-empty').hidden = true;
        shortcutSearch.value = '';
        for (const row of section.querySelectorAll('.shortcut-row')) row.hidden = !whole && !matches(row.textContent.replace(/\s*\+\s*/g, '+'));
      }
      const found = whole || (section.id === 'key-settings' ? section.querySelector('.shortcut-row:not([hidden])')
        : matches(section.textContent));
      section.hidden = query ? !found : page !== active;
      if (!section.hidden) {
        count++;
        expandSection(section, Boolean(query) || section === target || expanded.has(section.id), section === target && !viewRestoring);
      }
      links.get(section).setAttribute('aria-current', section === target ? 'location' : 'false');
    }
    updateFold();
    byId('settings-no-results').hidden = count > 0;
    if (!byId('folder-settings').hidden && !byId('library-storage-summary').textContent) void refreshFolders();
    scroll.scrollTop = target ? target.offsetTop - scroll.clientTop : 0;
    if (!query) animatePage(scroll);
  }

  function select(page, section) {
    input.value = '';
    active = page;
    const group = groups.get(page);
    reveal(group.button, group.submenu, true);
    if (section) expanded.add(section.id);
    display(section);
  }
  const viewKey = 'player.settingsView';
  let view;
  try { view = JSON.parse(preferences.getItem(viewKey) ?? localStorage.getItem(viewKey)); } catch {}
  if (view && preferences.getItem(viewKey) == null) preferences.setItem(viewKey, JSON.stringify(view));
  function remember() {
    const section = nav.querySelector('[aria-current="location"]')?.getAttribute('aria-controls');
    const position = { page: active, section, expanded: [...expanded], openGroups: [...groups.keys()].filter(id => !groups.get(id).submenu.inert), top: scroll.scrollTop, navTop: nav.scrollTop };
    // Keep search text in memory only.
    view = { ...position, query: input.value, keys: shortcutSearch.value };
    if (input.value || shortcutSearch.value) position.top = 0;
    try { preferences.setItem(viewKey, JSON.stringify(position)); } catch {}
  }
  dialog.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') remember();
  });
  window.addEventListener('pagehide', () => { if (dialog.open) remember(); });
  byId('settings-home').onclick = () => {
    select('general');
    nav.scrollTop = 0;
  };
  function open(sectionId) {
    const section = sectionId && byId(sectionId);
    if (!dialog.open) dialog.showModal();
    if (section) {
      select(section.dataset.page, section);
      links.get(section)?.focus({ preventScroll: true });
      return;
    }
    if (!view || !Object.hasOwn(pages, view.page)) {
      const group = groups.get(active);
      reveal(group.button, group.submenu, true, false);
      return display();
    }
    active = view.page;
    input.value = view.query || '';
    if (Array.isArray(view.openGroups)) expanded.clear();
    for (const id of view.expanded || []) expanded.add(id);
    for (const [id, group] of groups) {
      reveal(group.button, group.submenu, (view.openGroups || [active]).includes(id), false);
    }
    display(sections.find(item => item.id === view.section && expanded.has(item.id) && item.dataset.page === active), true);
    if (active === 'keys' && view.keys && !input.value) {
      shortcutSearch.value = view.keys;
      filterKeys();
    }
    scroll.scrollTop = view.top || 0;
    nav.scrollTop = view.navTop || 0;
  }
  dialog.addEventListener('keydown', event => {
    if (event.code !== 'KeyF' || !event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const search = active === 'keys' && !input.value ? shortcutSearch : input;
    if (search === shortcutSearch) expandSection(byId('key-settings'), true, false);
    updateFold();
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
    input.value = '';
    byId('library-storage-summary').replaceChildren();
  });
  return open;
}
