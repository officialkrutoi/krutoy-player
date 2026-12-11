const native = globalThis.window?.__TAURI__;
const main = !/\/(?:now-playing|panel-window)\.html$/u.test(globalThis.location?.pathname || '/');
const shared = new Set(['player-theme', 'player-current-track-accent', 'player-interface-motion', 'volume']);
const live = new Set(['popup-playing', 'popup-room-guest', 'popup-room-navigation', 'popup-room-status', 'popup-volume-state']);

function legacyEntries() {
  const browser = window.localStorage;
  return Object.fromEntries(Array.from({ length: browser.length }, (_, index) => {
    const key = browser.key(index);
    return [key, browser.getItem(key)];
  }));
}

async function loadProfile() {
  if (!native) return null;
  try {
    const profile = await native.core.invoke('read_player_profile');
    if (!profile?.settings) return null;
    if (!main || profile.migrations.includes('webview-preferences')) return profile;
    return await native.core.invoke('import_player_preferences', { settings: legacyEntries() });
  } catch (error) {
    if (main) {
      const dialog = document.createElement('dialog');
      const title = document.createElement('h2');
      title.textContent = 'Хранилище плеера недоступно';
      const reason = document.createElement('p');
      reason.textContent = String(error);
      const retry = document.createElement('button');
      retry.className = 'accent-button';
      retry.type = 'button';
      retry.textContent = 'Повторить';
      retry.onclick = () => location.reload();
      dialog.append(title, reason, retry);
      dialog.addEventListener('cancel', event => event.preventDefault());
      document.body.append(dialog);
      dialog.showModal();
    }
    throw error;
  }
}

const profile = await loadProfile();
export const profileDatabase = profile && {
  migrations: new Set(profile.migrations),
  invoke: (command, args) => native.core.invoke(command, args),
};

export function browserMigration(source, copy) {
  let running;
  return () => {
    if (profileDatabase.migrations.has(source)) return Promise.resolve();
    return running ??= copy().then(() => { profileDatabase.migrations.add(source); })
      .finally(() => { running = undefined; });
  };
}

const values = new Map(Object.entries(profile?.settings || {}));
const channel = profile && new BroadcastChannel('krutoy-player-window-state');
let pending = new Map(), saving, timer;

if (channel) {
  channel.onmessage = ({ data }) => {
    if (main) {
      if (data?.request === true) channel.postMessage({
        changes: [...shared, ...live].map(key => [key, values.get(key) ?? null]),
      });
      return;
    }
    for (const [key, value] of data?.changes || []) {
      if (!shared.has(key) && !live.has(key)) continue;
      const oldValue = values.get(key) ?? null;
      if (oldValue === value) continue;
      if (value === null) values.delete(key);
      else values.set(key, value);
      window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: value }));
    }
  };
  if (!main) channel.postMessage({ request: true });
}

function schedule(delay = 120) {
  timer ??= setTimeout(() => {
    timer = undefined;
    void flushPreferences();
  }, delay);
}

export function flushPreferences() {
  clearTimeout(timer);
  timer = undefined;
  if (saving) return saving.then(success => success && flushPreferences());
  if (!pending.size) return Promise.resolve(true);
  const changes = pending;
  pending = new Map();
  saving = profileDatabase.invoke('save_player_preferences', { changes: Object.fromEntries(changes) }).then(() => true)
    .catch(error => {
      for (const [key, value] of changes) if (!pending.has(key)) pending.set(key, value);
      schedule(2000);
      console.warn('Сохранение настроек SQLite', error);
      return false;
    }).finally(() => { saving = undefined; });
  return saving;
}

function change(key, value) {
  if ((values.get(key) ?? null) === value) return;
  if (value === null) values.delete(key);
  else values.set(key, value);
  if (!main) return;
  if (shared.has(key) || live.has(key)) channel.postMessage({ changes: [[key, value]] });
  if (live.has(key)) return;
  pending.set(key, value);
  schedule();
}

export const preferences = profile ? {
  getItem: key => values.get(String(key)) ?? null,
  setItem: (key, value) => change(String(key), String(value)),
  removeItem: key => change(String(key), null),
} : globalThis.window?.localStorage;

globalThis.window?.addEventListener('pagehide', flushPreferences);
