import { preferences } from './profile-storage.js';
import { pressFeedback } from './motion.js';

const storageKey = 'player-shortcuts';
const keyNames = {
  Space: 'Пробел', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backquote: '`',
  Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
};

function label(binding) {
  if (!binding) return 'Не назначено';
  return binding.split('+').map(key => keyNames[key] || key.replace(/^(Key|Digit)/, '')).join(' + ');
}

function fromEvent(event, code = event.code) {
  return [
    event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift',
    event.metaKey && 'Win', code,
  ].filter(Boolean).join('+');
}

function windowsKey(code) {
  const standard = { Space: 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35,
    PageUp: 33, PageDown: 34, Enter: 13, Backspace: 8, Insert: 45, Delete: 46, Escape: 27,
    Minus: 189, Equal: 187, Comma: 188, Period: 190, Slash: 191, Backquote: 192,
    BracketLeft: 219, Backslash: 220, BracketRight: 221, Semicolon: 186, Quote: 222,
    MediaTrackNext: 176, MediaTrackPrevious: 177, MediaPlayPause: 179, NumpadAdd: 107, NumpadSubtract: 109,
    NumpadMultiply: 106, NumpadDivide: 111, NumpadDecimal: 110 };
  if (/^Key[A-Z]$/.test(code)) return code.charCodeAt(3);
  if (/^Digit[0-9]$/.test(code)) return code.charCodeAt(5);
  if (/^Numpad[0-9]$/.test(code)) return 96 + Number(code.at(-1));
  if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(code)) return 111 + Number(code.slice(1));
  if (/^Mouse [345]$/.test(code)) return 255 + Number(code.at(-1));
  return standard[code];
}

export function setupShortcuts(actions, navigateRecap, icon) {
  const byId = id => document.getElementById(id);
  const editor = byId('shortcut-editor');
  const record = byId('shortcut-record');
  const status = byId('shortcut-status');
  const key = action => typeof bindings[action.id] === 'string' ? bindings[action.id] : action.default ?? '';
  let bindings;
  try {
    const saved = JSON.parse(preferences.getItem(storageKey));
    bindings = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    bindings = {};
  }
  let selected;
  let recording = false;
  let anchor;
  const rows = new Map();
  const blocksShortcuts = () => document.querySelector('dialog[open]:not(#cover-viewer)');
  const recapDirection = action => ({
    previous: -1, next: 1, 'page-back': -1, 'page-forward': 1,
  })[action?.id];

  function syncPopupBindings() {
    const modifiers = ['Ctrl', 'Alt', 'Shift', 'Win'];
    const bindings = actions.filter(action => ['play', 'previous', 'next', 'status-popup'].includes(action.id)).flatMap(action => {
      const parts = key(action).split('+');
      const vk = windowsKey(parts.pop());
      const mask = modifiers.reduce((value, name, index) => value | (parts.includes(name) ? 1 << index : 0), 0);
      return vk ? [{ vk, mask, action: action.id }] : [];
    });
    if (!bindings.some(binding => binding.vk === 32 && binding.mask === 0)) bindings.push({ vk: 32, mask: 0, action: 'play' });
    window.__TAURI__?.core.invoke('set_popup_shortcuts', { bindings }).catch(console.warn);
  }

  function positionEditor() {
    if (!anchor) return;
    const { width, height } = editor.getBoundingClientRect();
    editor.style.left = Math.max(4, Math.min(anchor.x, innerWidth - width - 4)) + 'px';
    editor.style.top = Math.max(4, Math.min(anchor.y, innerHeight - height - 4)) + 'px';
  }

  function refresh() {
    syncPopupBindings();
    for (const action of actions) {
      const value = key(action);
      rows.get(action).textContent = label(value);
      for (const control of document.querySelectorAll(action.selector || ':not(*)')) {
        if (value && !value.includes('Mouse')) control.setAttribute('aria-keyshortcuts', value.replace(/Key([A-Z])/g, '$1').replace(/Win\+/g, 'Meta+'));
        else control.removeAttribute('aria-keyshortcuts');
      }
    }
    if (selected) record.textContent = recording ? 'Нажми клавишу или сочетание…' : label(key(selected));
    if (editor.open) positionEditor();
  }

  function edit(action, point = null) {
    anchor = point;
    editor.classList.toggle('shortcut-context', Boolean(anchor));
    editor.style.removeProperty('left');
    editor.style.removeProperty('top');
    selected = action;
    recording = false;
    byId('shortcut-title').textContent = action.title;
    status.textContent = action.id === 'status-popup'
      ? 'Для вызова в Windows можно назначить сочетание клавиш.' : '';
    refresh();
    if (anchor) {
      editor.show();
      positionEditor();
    } else editor.showModal();
  }

  window.addEventListener('edit-status-popup-shortcut', () => {
    const action = actions.find(item => item.id === 'status-popup');
    if (action && !editor.open) edit(action);
  });

  function save(value) {
    if (value && selected.id === 'status-popup' && !windowsKey(value.split('+').at(-1))) {
      recording = false;
      status.textContent = 'Эта клавиша недоступна для глобального бинда.';
      refresh();
      return;
    }
    const conflict = value && actions.find(action => action !== selected && key(action) === value);
    recording = false;
    if (conflict) {
      status.textContent = 'Уже назначено: ' + conflict.title;
    } else {
      bindings[selected.id] = value;
      preferences.setItem(storageKey, JSON.stringify(bindings));
      status.textContent = value && selected.id === 'status-popup'
        ? 'Сохранено. Бинд работает и в других окнах Windows.' : 'Сохранено';
    }
    refresh();
  }

  const symbols = {
    'status-popup': 'popup', backward: 'rewind', forward: 'fast', mute: 'muted', enqueue: 'plus',
    'previous-frame': 'previous', 'next-frame': 'next', 'previous-keyframe': 'rewind', 'next-keyframe': 'fast',
    'page-back': 'back', 'page-forward': 'forward', 'fullscreen-library': 'expand',
    'fullscreen-browse': 'panels', albums: 'disc', playlists: 'detailList',
  };
  for (const action of actions) {
    const row = document.createElement('div');
    row.className = 'shortcut-row';
    const title = document.createElement('span');
    title.innerHTML = icon(symbols[action.id] || action.id);
    title.append(action.title);
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'shortcut-key';
    control.setAttribute('aria-label', 'Изменить бинд: ' + action.title);
    control.addEventListener('click', () => edit(action));
    row.append(title, control);
    byId('shortcut-list').append(row);
    rows.set(action, control);
  }
  refresh();
  editor.addEventListener('click', event => {
    if (event.button !== 0 || event.target !== editor) return;
    const box = editor.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom) editor.close();
  });
  record.addEventListener('click', () => {
    recording = true;
    status.textContent = 'Можно нажать клавишу или дополнительную кнопку мыши. Esc отменяет ввод.';
    refresh();
  });
  byId('shortcut-clear').addEventListener('click', () => save(''));
  byId('shortcut-reset').addEventListener('click', () => save(selected.default || ''));
  window.addEventListener('resize', () => {
    if (editor.open) positionEditor();
  });
  document.addEventListener('pointerdown', event => {
    if (editor.open && anchor && !editor.contains(event.target) && event.button === 0) editor.close();
  });
  document.addEventListener('contextmenu', event => {
    const action = actions.find(item => item.selector && event.target.closest(item.selector));
    const dialog = event.target.closest('dialog');
    if (dialog && !(dialog.id === 'settings-dialog' && action?.id === 'status-popup')) return;
    if (editor.open && anchor) editor.close();
    if (!action || editor.open) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.target.closest(action.selector).getBoundingClientRect();
    edit(action, dialog ? null : { x: event.clientX || bounds.left, y: event.clientY || bounds.bottom });
  }, true);

  function runShortcut(action) {
    if (action.selector) for (const control of document.querySelectorAll(action.selector)) {
      if (control.getClientRects().length) pressFeedback(control);
    }
    action.run();
  }

  window.addEventListener('player-panel-mounted', ({ detail: doc }) => {
    doc.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || blocksShortcuts()
          || event.target.closest('textarea, select, input, [contenteditable]')) return;
      const binding = fromEvent(event);
      const action = actions.find(item => ['undo', 'redo'].includes(item.id) && key(item) === binding);
      if (!action) return;
      event.preventDefault();
      if (!event.repeat) runShortcut(action);
    }, true);
  });

  document.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (editor.open) {
      if (!recording && anchor && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        editor.close();
        return;
      }
      if (!recording) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat || !event.code || /^(Control|Alt|Shift|Meta)/.test(event.code)) return;
      if (event.code === 'Escape' || event.code === 'Tab') {
        recording = false;
        status.textContent = 'Ввод отменён.';
        refresh();
      } else {
        save(fromEvent(event));
      }
      return;
    }
    if (event.defaultPrevented || event.target.closest('.album-context')) return;
    const binding = fromEvent(event);
    const action = actions.find(item => key(item) && key(item) === binding);
    const dialog = blocksShortcuts();
    if (dialog) {
      const direction = recapDirection(action);
      if (dialog.id !== 'recap-dialog' || !direction) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) navigateRecap(direction);
      return;
    }
    if (!action || (event.target.closest('textarea, select, input, [contenteditable]') && !(action.id === 'search' && (event.ctrlKey || event.altKey)))) return;
    event.preventDefault();
    if (!event.repeat || action.repeat) runShortcut(action);
  }, true);

  // Physical input from the native sibling uses the same live bindings as
  // the main panel. Scene content cannot choose an action or supply a command.
  const sceneCodes = [null, null, 'Space', 'Mouse 3', 'Mouse 4', 'Mouse 5',
    'ArrowLeft', 'ArrowRight', 'KeyR', 'KeyS', 'KeyF', 'KeyE', 'KeyH', 'KeyM'];
  const sceneActions = new Set(['play', 'previous', 'next', 'backward', 'forward', 'repeat',
    'shuffle', 'queue', 'history', 'mute', 'page-back', 'page-forward', 'fullscreen-library']);
  window.__TAURI__?.event?.listen('scene-input', ({ payload }) => {
    if (!document.body.classList.contains('scene-active') || document.hidden || blocksShortcuts()) return;
    if (!Number.isInteger(payload) || payload < 0 || payload > 255) return;
    const code = sceneCodes[payload & 15];
    if (!code) return;
    const binding = fromEvent({
      ctrlKey: payload & 16, altKey: payload & 32, shiftKey: payload & 64, metaKey: payload & 128,
    }, code);
    const action = actions.find(item => key(item) === binding);
    if (action && sceneActions.has(action.id)) runShortcut(action);
  }).catch(console.warn);

  function mouseAction(event) {
    const binding = fromEvent(event, 'Mouse ' + (event.button === 1 ? 3 : event.button + 1));
    if (editor.open && recording) return () => save(binding);
    const action = actions.find(action => key(action) === binding);
    const dialog = blocksShortcuts();
    if (dialog) {
      const direction = recapDirection(action);
      return dialog.id === 'recap-dialog' && direction ? () => navigateRecap(direction) : undefined;
    }
    return action && (() => runShortcut(action));
  }

  let mousePress;
  document.addEventListener('mousedown', event => {
    if (event.button === 0 || event.button === 2) return;
    mousePress = mouseAction(event);
    if (!mousePress) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    mousePress();
  }, true);
  document.addEventListener('auxclick', event => {
    if (event.button === 0 || event.button === 2 || !mousePress) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    mousePress = null;
  }, true);
}
