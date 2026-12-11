import { preferences } from './profile-storage.js';
const defaults = { background: '#101010', panel: '#181818', accent: '#f2f2f2' };
const light = { background: '#f2f2f2', panel: '#ffffff', accent: '#282828' };
const key = 'player-theme';
const player = { background: '#191919', panel: '#141414', accent: '#ffffff' };
const playerLight = { ...light, accent: '#282828' };
const trackAccentKey = 'player-current-track-accent';
const motionKey = 'player-interface-motion';
const accentCache = new Map();
let accentRevision = 0;

function readTheme() {
  const firstRun = () => ({ mode: 'player', colors: { ...player } });
  try {
    const saved = JSON.parse(preferences.getItem(key));
    if (!saved) return firstRun();
    const legacyDefault = !saved.paletteVersion && saved.mode === 'custom' && Object.keys(player).every(role => saved.colors?.[role] === player[role]);
    const mode = legacyDefault ? 'player' : ['light', 'custom', 'player', 'player-light'].includes(saved.mode) ? saved.mode : 'dark';
    const colors = Object.fromEntries(Object.entries(defaults).map(([role, fallback]) => [
      role, /^#[0-9a-f]{6}$/i.test(saved?.colors?.[role]) ? saved.colors[role] : fallback,
    ]));
    return { mode, colors };
  } catch {
    return firstRun();
  }
}

function foreground(hex) {
  const rgb = hex.slice(1).match(/../g).map(channel => parseInt(channel, 16) / 255);
  const linear = rgb.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722 > 0.179 ? '#0b0b0b' : '#ffffff';
}

function applyTheme(theme, trackChange = false) {
  const currentAccent = preferences.getItem(trackAccentKey);
  const dynamic = theme.mode === 'player' || theme.mode === 'player-light';
  const base = theme.mode === 'player-light' ? playerLight : player;
  const colors = dynamic ? { ...base, accent: dynamicAccent(currentAccent, theme.mode === 'player-light') }
    : theme.mode === 'light' ? light : theme.mode === 'custom' ? theme.colors : defaults;
  const root = document.documentElement;
  const animateAccent = dynamic && trackChange && root.dataset.theme === theme.mode
    && preferences.getItem(motionKey) !== 'false' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.toggleAttribute('data-track-accent-motion', animateAccent);
  root.dataset.theme = theme.mode;
  root.style.colorScheme = foreground(colors.panel) === '#ffffff' ? 'dark' : 'light';
  const variables = {
    '--background': colors.background,
    '--panel': colors.panel,
    '--theme-accent': colors.accent,
    '--on-background': foreground(colors.background),
    '--on-panel': foreground(colors.panel),
    '--on-accent': foreground(colors.accent),
  };
  for (const [role, value] of Object.entries(variables)) {
    if (root.style.getPropertyValue(role) !== value) root.style.setProperty(role, value);
  }
  window.dispatchEvent(new CustomEvent('player-theme-change', { detail: { animateAccent } }));
}

function dynamicAccent(hex, lightTheme) {
  const fallback = (lightTheme ? playerLight : player).accent;
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return fallback;
  const channels = hex.slice(1).match(/../g).map(channel => parseInt(channel, 16));
  const max = Math.max(...channels);
  if (max - Math.min(...channels) < 24) return fallback;
  if (!lightTheme) return hex;
  const luminance = channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  const scale = Math.min(1, 114 / luminance);
  return '#' + channels.map(channel => Math.round(channel * scale).toString(16).padStart(2, '0')).join('');
}

export function coverAccent(pixels, width, height) {
  function lightness(offset) {
    return (pixels[offset] * 54 + pixels[offset + 1] * 183 + pixels[offset + 2] * 19) / 256;
  }
  const bins = new Map();
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const offset = (y * width + x) * 4;
    if (pixels[offset + 3] < 190) continue;
    const r = pixels[offset], g = pixels[offset + 1], b = pixels[offset + 2];
    const high = Math.max(r, g, b);
    if (high < 95) continue;
    const chroma = high - Math.min(r, g, b);
    if (chroma < 30) continue;
    const value = lightness(offset);
    const edge = Math.max(
      Math.abs(value - lightness(offset - 4)), Math.abs(value - lightness(offset + 4)),
      Math.abs(value - lightness(offset - width * 4)), Math.abs(value - lightness(offset + width * 4)),
    );
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bin = bins.get(key) || { score: 0, count: 0, r: 0, g: 0, b: 0 };
    bin.score += (0.25 + chroma / 180) * (1 + edge / 15) ** 2;
    bin.count++;
    bin.r += r;
    bin.g += g;
    bin.b += b;
    bins.set(key, bin);
  }
  const pick = [...bins.values()].filter(bin => bin.count >= 3).sort((a, b) => b.score - a.score)[0];
  if (!pick) return '';
  const channels = [pick.r, pick.g, pick.b].map(value => value / pick.count);
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  const lift = luminance < 138 ? (138 - luminance) / (255 - luminance) : 0;
  return '#' + channels.map(channel => Math.round(channel + (255 - channel) * lift).toString(16).padStart(2, '0')).join('');
}

export function setTrackAccent(cover) {
  const revision = ++accentRevision;
  const set = accent => {
    if (revision !== accentRevision || preferences.getItem(trackAccentKey) === accent) return;
    preferences.setItem(trackAccentKey, accent);
    if (theme.mode === 'player' || theme.mode === 'player-light') applyTheme(theme, true);
  };
  if (!cover) return set('');
  if (accentCache.has(cover)) return set(accentCache.get(cover));
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.onload = () => {
    if (revision !== accentRevision) return;
    try {
      const canvas = document.createElement('canvas');
      const size = 36;
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0, size, size);
      const accent = coverAccent(ctx.getImageData(0, 0, size, size).data, size, size);
      if (accentCache.size >= 120) accentCache.delete(accentCache.keys().next().value);
      accentCache.set(cover, accent);
      set(accent);
    } catch {
      set('');
    }
  };
  image.onerror = () => set('');
  image.src = cover;
}

const theme = readTheme();
applyTheme(theme);
window.addEventListener('storage', event => {
  if (event.key === key || event.key === trackAccentKey) applyTheme(readTheme(), event.key === trackAccentKey);
  if (event.key === motionKey && event.newValue === 'false') document.documentElement.removeAttribute('data-track-accent-motion');
});

const mode = document.getElementById('theme-mode');
if (mode) {
  const custom = document.getElementById('theme-custom');
  const save = () => preferences.setItem(key, JSON.stringify({ ...theme, paletteVersion: 2 }));
  const presetKey = 'player-theme-presets';
  const picker = document.getElementById('theme-presets');
  const nameInput = document.getElementById('theme-preset-name');
  let presets = new Map();
  try {
    const saved = JSON.parse(preferences.getItem(presetKey));
    if (Array.isArray(saved)) presets = new Map(saved.filter(([name]) => name !== 'Крутой Player'));
  } catch {}
  function renderPresets(selected = '') {
    picker.replaceChildren(new Option('Выбрать пресет', ''),
      ...[...presets.keys()].map(name => new Option(name, name)));
    picker.value = selected;
  }
  function refreshColors() {
    for (const role of Object.keys(defaults)) document.getElementById('theme-' + role).value = theme.colors[role];
  }
  picker.onchange = () => {
    const colors = presets.get(picker.value);
    if (!colors) return;
    for (const [role, fallback] of Object.entries(defaults)) {
      theme.colors[role] = /^#[0-9a-f]{6}$/i.test(colors[role]) ? colors[role] : fallback;
    }
    nameInput.value = picker.value;
    refreshColors();
    applyTheme(theme);
    save();
  };
  document.getElementById('theme-save-preset').onclick = () => {
    const name = nameInput.value.trim();
    if (!name) { nameInput.focus(); return; }
    presets.set(name, { ...theme.colors });
    preferences.setItem(presetKey, JSON.stringify([...presets]));
    renderPresets(name);
  };
  const selectedPreset = theme.mode === 'custom' && [...presets].find(([, colors]) =>
    Object.keys(defaults).every(role => colors?.[role] === theme.colors[role]))?.[0];
  renderPresets(selectedPreset || '');
  mode.value = theme.mode;
  custom.hidden = mode.value !== 'custom';
  mode.addEventListener('change', () => {
    theme.mode = mode.value;
    custom.hidden = mode.value !== 'custom';
    applyTheme(theme);
    save();
  });
  for (const role of Object.keys(defaults)) {
    const picker = document.getElementById('theme-' + role);
    picker.value = theme.colors[role];
    picker.addEventListener('input', () => {
      theme.colors[role] = picker.value;
      document.getElementById('theme-presets').value = '';
      applyTheme(theme);
      save();
    });
  }
}
