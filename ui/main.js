import { setupSettings } from './settings.js';
import { EditHistory } from './edit-history.js';
import { personalEdits } from './personal-edits.js';
import { setupVisualizer } from './visualizer.js';
import { flushPreferences, preferences } from './profile-storage.js';
import { albumDuplicateCandidates, markAlbumDuplicates, mergeReleases, normalizedAlbumTitle, planCoverAlbums, sameAudio } from './album-identity.js';
import { artistKey, inferMissingArtists, resolveArtistCredits, splitCredit, stripArtistAnnotations } from './artist-credits.js';
import { setTrackAccent } from './theme.js';
import { discordTrackTitle, setupDiscordPresence } from './discord-presence.js';
import { setupDiscordVoice } from './discord-voice.js';
import { setupDiscordListening } from './discord-listening.js';
import { animateLayout, animatePage, animateScale, animateTrackChange, motionEnabled, pressFeedback, settle } from './motion.js';
import { setupTelegram } from './telegram.js';
import { report } from './diagnostics.js';
import { animateQueueChange, queueInsertPreview, queueRowId, queueRowSelector, queueTrackKey, reorderQueueRow, scrollQueue } from './pointer-reorder.js';
import { setupListeningRoom } from './listening-room.js';
import { PlaybackQueue } from './playback.js';
import { createListeningSampler, mergePeerListening, setupListening, sumListeningStats } from './listening.js';
import { createListeningJournal, summarizeListening } from './listening-journal.js';
import { setupJournalStats } from './listening-journal-view.js';
import { estimateTrackMood, trackStyles } from './music-style.js';
import { buildRecap, createRecapComparisons, createRecapJournal, firstRecapYear, recapTrackKey, selectPlaybackTracks } from './recap-data.js';
import { playbackCover, recapPlaylistYear } from './recap-cover.js';
import { setupYearlyRecap } from './recap.js';
import { readSearchHistory, rememberResult, resolveResult } from './search-history.js';
import { createLibrarySearch, searchDocument, loadAliases, parseAliases } from './search.js';
import { waveformControl } from './waveform.js';
import { setupPanels } from './panels.js';
import { setupNormalization } from './normalization.js';
import { setupShortcuts } from './shortcuts.js';
import { displayPlayerVersion, setupReleaseNotes, setupUpdateCheck } from './updates.js';

const paths = {
  stats: '<path d="M4 20h16M7 17v-5m5 5V5m5 12V9"/>',
  compactList: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  detailList: '<path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1"/>',
  coverGrid: '<path d="M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z"/>',
  mosaic: '<path d="M4 4h16v16H4zM12 4v16M4 12h16"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  undo: '<path d="M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2"/>',
  redo: '<path d="m15 5 6 6-6 6m6-6H10a6 6 0 0 0-6 6v2"/>',
  rewind: '<path d="m12 6-9 6 9 6zm9 0-9 6 9 6Z"/>',
  fast: '<path d="m12 6 9 6-9 6zM3 6l9 6-9 6Z"/>',
  unpin: '<path d="M3 3l18 18M12 21v-6m-5 0v-2l2-2V9m0 6h6M9 3h7v2l-1 1v5l2 2"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0"/>',
  palette: '<path d="M12 3a9 9 0 0 0 0 18c4 0 0-5 4-5h1a5 5 0 0 0 4-5c0-5-4-8-9-8Z"/><path stroke-width="2.8" d="M7 12h.01M10 8h.01M15 8h.01M17 12h.01"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M9 15h6"/>',
  integrations: '<path d="m9 15 6-6m-5-2 2-2a5 5 0 1 1 7 7l-2 2m-3 3-2 2a5 5 0 1 1-7-7l2-2"/>',
  send: '<path d="m3 11 18-8-4 18-6-5-3 2v-5l9-7-7 8Z"/>',
  robot: '<rect x="3" y="7" width="18" height="13" rx="4"/><path d="M12 7V3H9m-1 9v2m8-2v2m-6 3h4"/>',
  journal: '<rect x="5" y="3" width="15" height="18" rx="2"/><path d="M3 8h4m-4 4h4m-4 4h4m4-8h5m-5 4h5"/>',
  library: '<path d="M4 4v16M9 4v16m5-15 4-1 3 15-4 1Z"/>',
  motion: '<path d="M3 8h5m-6 4h7m-6 4h4"/><circle cx="15" cy="12" r="6"/>',
  panels: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-16v16"/>',
  popup: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="11" y="11" width="7" height="6" rx="1"/>',
  tray: '<path d="M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M10 2h4m-2 3V2m6 5 2-2m-8 8V9"/>',
  key: '<circle cx="8" cy="9" r="5"/><path d="m12 13 8 8m-4-4 3-3m-1 5 3-3"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m5 19 5-5 2 2 4-5 5 6"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3"/>',
  text: '<path d="M4 7V4h16v3m-8-3v16m-4 0h8"/>',
  sliders: '<path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>',
  idCard: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16q3-4 6 0m2-6h4m-4 4h3"/>',
  pin: '<path d="M12 21v-6m-5 0v-2l2-2V6L8 5V3h8v2l-1 1v5l2 2v2z"/>',
  settings: '<path d="m10 3-.6 2.4-2 .9-2.2-.8-2 3.4 1.7 1.6v3l-1.7 1.6 2 3.4 2.2-.8 2 .9.6 2.4h4l.6-2.4 2-.9 2.2.8 2-3.4-1.7-1.6v-3l1.7-1.6-2-3.4-2.2.8-2-.9L14 3z"/><circle cx="12" cy="12" r="3"/>',
  audio: '<path d="M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4"/>',
  broadcast: '<circle cx="12" cy="12" r="2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4m8.4-8.4a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 8a7 7 0 0 1 12-1l2 5M4 12l2 5a7 7 0 0 0 12-1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M7 12a5 5 0 0 1 5-5m5 5a5 5 0 0 1-5 5"/>',
  note: '<path d="M9 18V5l11-2v13"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/>',
  previous: '<path d="M5 5v14m14-13L8 12l11 6Z" fill="currentColor"/>',
  next: '<path d="M19 5v14M5 6l11 6-11 6Z" fill="currentColor"/>',
  play: '<path d="m9 5 11 7-11 7Z" fill="currentColor"/>',
  pause: '<path d="M9 5v14M15 5v14" stroke-width="3"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zm12 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  muted: '<path d="M3 9h4l5-4v14l-5-4H3zm13 1 5 5m0-5-5 5"/>',
  playNext: '<path d="M3 6h18M3 12h10m-10 6h10m4-8 4 3-4 3Z"/>',
  foldAll: '<path d="M5 12h14M8 3l4 4 4-4M8 21l4-4 4 4"/>',
  unfoldAll: '<path d="M5 12h14M8 7l4-4 4 4M8 17l4 4 4-4"/>',
  expand: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  collapse: '<path d="M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3Z"/>',
  shuffle: '<path d="M3 6h2c6 0 8 12 14 12h2m-4-4 4 4-4 4M3 18h2c2 0 4-2 5-4m4-4c1-2 3-4 5-4h2m-4-4 4 4-4 4"/>',
  repeat: '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3"/>',
  repeatOne: '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3M10 10.5 12.5 9v6m-2 0h4"/>',
  history: '<path d="M3 4v6h6m-6 0a9 9 0 1 1 1 7"/><path d="M12 7v5l4 2"/>',
  queue: '<path d="M3 5h17M3 11h17M3 17h9m5-2 4 3-4 3Z"/>',
  recycle: '<path d="M3 6h18M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7"/>',
  tag: '<path d="M3 4h8l10 10-7 7L3 10Z"/><circle cx="7" cy="8" r="1"/>',
  grid: '<path d="M5 5h2v2H5zm6 0h2v2h-2zm6 0h2v2h-2zM5 11h2v2H5zm6 0h2v2h-2zm6 0h2v2h-2zM5 17h2v2H5zm6 0h2v2h-2zm6 0h2v2h-2z" fill="currentColor"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  forward: '<path d="m9 5 7 7-7 7"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
};

function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';
}

const panelDocuments = new Set();
const byId = id => document.getElementById(id)
  || [...panelDocuments].find(doc => doc.getElementById(id))?.getElementById(id);
const native = window.__TAURI__;
const appVersion = native ? native.app.getVersion().catch(error => {
  console.warn(error);
  return null;
}) : Promise.resolve(null);
appVersion.then(version => {
  if (!version) return;
  const name = 'Крутой Player ' + displayPlayerVersion(version);
  document.title = name;
  byId('player-name').textContent = name;
});
const panel = byId('main-panel');
const search = byId('search');
const audio = byId('audio');
const video = byId('video');
const seek = byId('seek');
const volume = byId('volume');
const volumeReadouts = ['volume-percent', 'full-volume-percent'].map(byId);
let localVolume = 0.8;
let volumeSaveTimer;
function saveVolume() {
  clearTimeout(volumeSaveTimer);
  volumeSaveTimer = undefined;
  preferences.setItem('volume', String(localVolume));
}
window.addEventListener('beforeunload', () => { if (volumeSaveTimer) saveVolume(); });
const fullSeek = byId('full-seek');
const trackSeek = byId('track-seek');
const roomFullSeek = byId('room-full-seek');
const fullVolume = byId('full-volume');
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const viewNames = { albums: 'Мои альбомы', tracks: 'Медиатека', clips: 'Клипы', artists: 'Исполнители' };
const manualAlbums = new Map(JSON.parse(preferences.getItem('manual-albums') || '[]'));
const annotations = new Map(Object.entries(JSON.parse(preferences.getItem('trackAnnotations') || '{}')));
const listeningJournal = createListeningJournal();
const moodEstimates = new Map();
let styleCache = new WeakMap();
const repeatModes = ['off', 'all', 'one'];
const savedRepeat = preferences.getItem('repeat');
const queue = new PlaybackQueue(preferences.getItem('shuffle') === 'true', repeatModes.includes(savedRepeat) ? savedRepeat : 'off');

// A broken optional preference must not prevent the rest of the profile loading.
// Leave its stored value untouched until the user explicitly edits the folders.
const savedRoots = readJsonPreference('folders');
const validRoots = Array.isArray(savedRoots) && savedRoots.every(path => typeof path === 'string' && path.trim());
let roots = validRoots ? savedRoots : [];
const savedKinds = readJsonPreference('folder-kinds');
const folderKinds = savedKinds && typeof savedKinds === 'object' && !Array.isArray(savedKinds) ? savedKinds : {};
const videoCategories = { amv: 'AMV', edit: 'Эдиты' };
let categoryTracks = { amv: [], edit: [] };
const combineVideoTabs = byId('browse-combine-videos');
combineVideoTabs.checked = preferences.getItem(combineVideoTabs.id) === 'true';
const mergedVideoView = category => combineVideoTabs.checked && (category === 'amv' || category === 'edit');
const browseView = category => mergedVideoView(category) ? 'amv' : category;
const browseTitle = category => mergedVideoView(category) ? 'AMV и эдиты' : videoCategories[category] || viewNames[category];
const browseVideos = category => mergedVideoView(category) ? [...categoryTracks.amv, ...categoryTracks.edit] : categoryTracks[category];
let folderDraft = [];
let albums = [];
let selected = null;
let albumOverviewScroll = 0;
let view = 'tracks';
let selectedGroup = null;
let artistDiscography = false;
let albumBackArtist = null;
const trackOrder = savedSort('trackOrder') || 'title';
let allTracks = [];
let translations = new Map();
const aliasKey = 'search-aliases-v1';
const searchAliases = loadAliases(preferences.getItem(aliasKey));
let searchDocuments = new WeakMap();
let searchTimer;
let composingSearch = false;
let compositionCommit;
let translationJob = Promise.resolve();
let order = savedSort('albumOrder') || 'title';
const pinnedArtists = new Set(JSON.parse(preferences.getItem('pinned-artists') || '[]'));
const artistVisits = new Map(Object.entries(JSON.parse(preferences.getItem('artist-visits') || '{}')));
function savedSort(key) {
  const value = preferences.getItem(key);
  return value === 'random' ? null : value;
}

const defaultPinsFirst = preferences.getItem('library-show-pins') !== 'false';
const browsePinKey = (category = view) => 'browse-' + browseView(category) + '-pins-first';

function pinOrderEnabled(key) {
  const saved = preferences.getItem(key);
  return saved === null ? defaultPinsFirst : saved === 'true';
}

function syncPinOrderButton(id, enabled) {
  const control = byId(id);
  control.setAttribute('aria-pressed', String(enabled));
  control.title = enabled ? 'Выключить закрепы в начале списка' : 'Включить закрепы в начале списка';
}
const combineLibraryReleases = byId('library-combine-releases');
combineLibraryReleases.checked = preferences.getItem('library-combine-releases') === 'true';
const albumOrders = [['recent', 'Недавние'], ['added', 'Недавно добавленные'], ['title', 'По алфавиту'], ['artist', 'По автору'], ['year', 'По дате выпуска']];
const albumPlays = new Map(Object.entries(JSON.parse(preferences.getItem('album-plays') || '{}')));
let albumsByTrack = new Map();
let scanning = false;
let initialLibraryReady;
let active = null;
let discordPlaybackRevision = 0;
let media = audio;
let queueOpen = false;
let historyOpen = false;
let queueHome = 0;
let queueScrollTarget = null;
const trackColumns = new WeakMap();
let queueLimit = 100;
let albumClick;
let notice;
let revision = 0;
let fullscreenPending = false;
let clipFullscreenTarget = null;
let taskbarPlaying;
let libraryFullscreenGrid;
let albumFullscreenOrigin = null;
let muted = preferences.getItem('muted') === 'true';
let waveformPeaks = [];
let waveformRevision = 0;
let roomSeekRevision = 0;
let pendingPlayback;
let listeningRoom;
let updateDiscordPresence;
let discordVoice;
let discordDesktopUser, roomDiscordOutput, discordVolume, discordTarget;
let discordTargetKey = '';
let routedThroughDiscord = false;
let recapShowing = false;
let nextDiscordVolume, discordVolumeTimer;
let trackOpen = false;
let trackReturn;
const timelines = [seek, fullSeek, trackSeek, roomFullSeek];
const waveforms = timelines.map(input => waveformControl(input, seekTo));
const refreshPanels = setupPanels(document.querySelector('.workspace'), byId('left-splitter'), byId('right-splitter'), panelDocuments);
window.addEventListener('player-theme-change', () => refreshPanels());
window.addEventListener('player-motion-change', () => refreshPanels());
const normalization = setupNormalization(
  [audio, video, byId('room-audio')], byId('normalize-volume'), byId('normalization-status'), byId('effects-preset'), byId('effects-status'),
);

const soundPresetPicker = byId('effects-preset');
const waveformPresetLabels = timelines.map(input => {
  const frame = input.closest('.waveform-control');
  const badge = node('span', 'waveform-preset-label');
  frame.append(badge);
  badge.hidden = true;
  let hideTimer;
  let hovered = false;
  const show = () => {
    clearTimeout(hideTimer);
    badge.hidden = false;
    if (!hovered) hideTimer = setTimeout(() => { badge.hidden = true; }, 2000);
  };
  frame.addEventListener('pointerenter', () => { hovered = true; show(); });
  frame.addEventListener('pointerleave', () => { hovered = false; show(); });
  frame.addEventListener('contextmenu', event => {
    openContext(event, frame, [...soundPresetPicker.options].map(option => [
      (option.selected ? '\u2713 ' : '') + option.textContent.trim(),
      () => chooseSoundPreset(option.index),
    ]));
  });
  frame.addEventListener('wheel', event => {
    if (!event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    event.stopPropagation();
    const count = soundPresetPicker.options.length;
    chooseSoundPreset((soundPresetPicker.selectedIndex + Math.sign(event.deltaY) + count) % count);
  }, { passive: false });
  return { badge, show };
});

function chooseSoundPreset(index) {
  if (soundPresetPicker.selectedIndex === index) return;
  soundPresetPicker.selectedIndex = index;
  soundPresetPicker.dispatchEvent(new Event('change', { bubbles: true }));
}

let measuredEnvelope;
let measuredSource;
let waveformMeterTimer;
function paintMeasuredEnvelope() {
  for (const waveform of waveforms) waveform.setProcessed(measuredEnvelope);
}
function resetPresetEnvelope(flash = false) {
  measuredSource = undefined;
  measuredEnvelope = undefined;
  paintMeasuredEnvelope();
  const label = soundPresetPicker.selectedOptions[0].textContent.trim();
  for (const { badge, show } of waveformPresetLabels) {
    badge.textContent = label;
    badge.title = soundPresetPicker.value === 'off' ? label : 'Яркий акцент — прогресс · Приглушённый акцент — звук после пресета';
    if (flash) show();
  }
  if (waveformMeterTimer) clearInterval(waveformMeterTimer);
  waveformMeterTimer = soundPresetPicker.value === 'off' ? undefined : setInterval(samplePresetEnvelope, 65);
}
function samplePresetEnvelope() {
  if (document.hidden) return;
  const playingMedia = listeningRoom?.isGuest() ? byId('room-audio') : media;
  const { duration, currentTime, currentSrc, paused, seeking } = playingMedia;
  if (measuredSource !== currentSrc) {
    measuredSource = currentSrc;
    measuredEnvelope = undefined;
    paintMeasuredEnvelope();
  }
  if (paused || seeking || !Number.isFinite(duration) || duration <= 0) return;
  const ratio = normalization.measurePreset();
  if (ratio === null) return;
  measuredEnvelope ??= new Float32Array(512).fill(NaN);
  const index = Math.max(0, Math.min(511, Math.floor(512 * currentTime / duration)));
  const previous = measuredEnvelope[index];
  measuredEnvelope[index] = Number.isFinite(previous) ? previous * .65 + ratio * .35 : ratio;
  paintMeasuredEnvelope();
}
soundPresetPicker.addEventListener('change', () => resetPresetEnvelope(true));
byId('room-audio').addEventListener('play', normalization.activate);
resetPresetEnvelope();

for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon);
setVolume(Number(preferences.getItem('volume') ?? 0.8));
setMuted(muted);

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(className, text, onClick) {
  const element = node('button', className, text);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

function iconButton(name, label, onClick) {
  const control = button('icon-button', '', onClick);
  control.innerHTML = icon(name);
  control.title = label;
  control.setAttribute('aria-label', label);
  return control;
}

function normalize(text) {
  return text.trim().toLocaleLowerCase();
}

function mediaUrl(path) {
  return native.core.convertFileSrc(path);
}

function artwork(cover, name, extra = '', tag = 'div', sampleColor = false, imageUrl = null) {
  const tone = Array.from(name).reduce((sum, letter) => sum + letter.codePointAt(0), 0) % 4;
  const wrapper = node(tag, 'art tone-' + tone + ' ' + extra);
  const fallback = () => { wrapper.innerHTML = icon('disc'); };
  if (imageUrl || (cover && native)) {
    const image = node('img');
    image.alt = '';
    image.loading = 'lazy';
    image.draggable = false;
    image.addEventListener('error', fallback, { once: true });
    if (sampleColor) image.crossOrigin = 'anonymous';
    image.src = imageUrl || mediaUrl(cover);
    wrapper.append(image);
  } else {
    fallback();
  }
  return wrapper;
}

function playlistArtwork(playlist, cover) {
  const year = recapPlaylistYear(playlist);
  return artwork(cover, playlist.name, '', 'div', false, year ? playbackCover(year) : null);
}

function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds);
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

function notify(message) {
  if (/^(?:Не удалось|Ошибка|Файл недоступен|Связь прервалась)/i.test(String(message))) report('Ошибка', message);
  const status = byId('status');
  clearTimeout(notice);
  status.textContent = message;
  status.hidden = false;
  animatePage(status);
  notice = setTimeout(() => { status.hidden = true; }, 4800);
}

function withoutFeatures(credit) {
  return credit.split(/(?:\s+|[([])\s*(?:feat(?:uring)?|ft)\.?\s+|\s+при участии\s+/iu)[0].replace(/[\s,]+$/u, '').trim();
}

function firstCredit(credit) {
  return withoutFeatures(credit).split(/[，\u0000]|[,;]\s+|\s+\/\s+/u)[0].trim();
}

function primaryArtist(track) {
  const credit = withoutFeatures(track.artist);
  const albumCredit = withoutFeatures(track.albumArtist);
  const suffix = credit.slice(albumCredit.length);
  if (albumCredit && normalize(credit).startsWith(normalize(albumCredit))
      && (!suffix || /^(?:[,;，]|\s+\/\s)/u.test(suffix))) return albumCredit;
  return firstCredit(credit || albumCredit);
}

function releaseFolders(tracks) {
  const folders = new Map();
  const connectedRoots = new Set(roots.map(folderKey));
  for (const track of tracks) {
    const lastSlash = Math.max(track.path.lastIndexOf('/'), track.path.lastIndexOf('\\'));
    if (lastSlash < 0) continue;
    let path = track.path.slice(0, lastSlash);
    const disc = /^(?:cd|disc|disk|диск)[ ._-]*(\d{1,2})$/iu.exec(path.split(/[\\/]/u).at(-1));
    if (disc && !connectedRoots.has(folderKey(path))) path = path.replace(/[\\/][^\\/]+$/u, '');
    const key = folderKey(path);
    const folder = folders.get(key) || { path, tracks: [] };
    folder.tracks.push({ track, disc: Number(disc?.[1]) || track.disc || 1 });
    folders.set(key, folder);
  }
  const releases = new Map();
  for (const [key, { path, tracks: items }] of folders) {
    if (items.length < 2) continue;
    const name = normalizedAlbumTitle(path.split(/[\\/]/u).at(-1).replace(/\s*[[(](?:flac|mp3|opus|wav|lossless)[)\]]$/iu, ''));
    const tags = new Map();
    for (const { track } of items) {
      if (track.albumFromFolder || !track.album) continue;
      const title = normalizedAlbumTitle(track.album);
      const match = tags.get(title) || { track, count: 0 };
      match.count++;
      tags.set(title, match);
    }
    const [title, dominant] = [...tags].sort((a, b) => b[1].count - a[1].count)[0] || [];
    if (!dominant || dominant.count < 2) continue;
    const named = name === title || name.endsWith(' - ' + title) || name.endsWith(' — ' + title);
    const consistent = !connectedRoots.has(key) && dominant.count >= 3
      && dominant.count / items.length >= 0.8 && tags.size <= 2;
    if ((named && dominant.count / items.length >= 0.5) || consistent) {
      const release = { id: JSON.stringify(['release-folder', key]), title: dominant.track.album,
        artist: primaryArtist(dominant.track) };
      for (const { track, disc } of items) releases.set(track.path, { ...release, disc });
    }
  }
  return releases;
}

function organize(tracks, resolved) {
  const groups = new Map();
  const names = new Set([...resolved.values()].flatMap(artists => artists.map(artist => artist.id)));
  const aliases = new Map();
  for (const artists of resolved.values()) {
    for (const artist of artists) {
      for (const alias of artist.aliases || []) aliases.set(artistKey(alias), artist);
    }
  }
  const ownerId = name => aliases.get(artistKey(name))?.id || artistKey(name);
  const directoryReleases = releaseFolders(tracks);
  const entries = tracks.map(track => {
    delete track.clip;
    track.primaryArtist = primaryArtist(track);
    const albumCredit = withoutFeatures(track.albumArtist);
    const legacyArtist = normalize(albumCredit) === normalize(track.primaryArtist) ? track.primaryArtist
      : firstCredit(albumCredit) || track.primaryArtist;
    const folder = track.path.replace(/[\\/][^\\/]+$/, '');
    const manual = track.personalAlbum || manualAlbums.get(track.path) === track.album;
    const collection = !manual && (track.albumFromFolder
      || (normalize(track.album) === 'waila (likes)' && normalize(folder.split(/[\\/]/).at(-1)) === 'waila (likes)'));
    const directory = manual ? undefined : directoryReleases.get(track.path);
    const lead = resolved.get(track.path)?.[0];
    const artist = collection ? lead?.title || legacyArtist : aliases.get(artistKey(legacyArtist))?.title || legacyArtist;
    const id = JSON.stringify([normalize(track.album), normalize(artist || folder)]);
    const legacyId = JSON.stringify([normalize(track.album), normalize(legacyArtist || folder)]);
    const title = collection ? 'Все треки ' + (artist || '· неизвестный исполнитель') : track.album;
    const coverArtist = lead?.title || legacyArtist;
    return { track, manual, title, artist, collection, id, legacyId, coverArtist, directory, artistId: lead?.id || artistKey(coverArtist) };
  });
  const planned = planCoverAlbums(entries.filter(entry => !entry.directory && !entry.manual), names);
  const redirects = new Map();
  for (const entry of entries) {
    const { track } = entry;
    const inferred = entry.manual ? entries.find(other => other.directory && normalize(other.directory.title) === normalize(track.album)
      && normalize(other.directory.artist) === normalize(entry.artist))?.directory : entry.directory || planned.get(track.path);
    const { id, title, artist } = inferred || entry;
    if (!groups.has(id)) {
      groups.set(id, { id, title, artist, collection: !inferred && entry.collection, directoryRelease: Boolean(entry.directory || entry.manual && inferred), aliases: [], cover: null, year: null, tracks: [], clips: new Map() });
    }
    for (const previous of [entry.id, entry.legacyId]) {
      if (!redirects.has(previous)) redirects.set(previous, new Set());
      redirects.get(previous).add(id);
    }
    const album = groups.get(id);
    album.cover ||= track.cover;
    album.year ||= track.year;
    album.tracks.push(track);
  }
  for (const [previous, targets] of redirects) {
    if (!groups.has(previous) && targets.size === 1) groups.get([...targets][0]).aliases.push(previous);
  }
  const initial = [...groups.values()];
  const releases = [...initial.filter(album => album.directoryRelease),
    ...mergeReleases(initial.filter(album => !album.directoryRelease), names)];
  for (const album of releases) {
    const covers = new Map();
    for (const { cover, artworkKey } of album.tracks) {
      if (!cover) continue;
      const key = artworkKey || cover;
      if (!covers.has(key)) covers.set(key, { cover, count: 0 });
      covers.get(key).count++;
    }
    let highestCount = 0;
    for (const { cover, count } of covers.values()) {
      if (count <= highestCount) continue;
      album.cover = cover;
      highestCount = count;
    }
    for (const track of album.tracks) {
      if (!track.video) continue;
      const key = normalize(track.title);
      const clips = album.clips.get(key) || [];
      clips.push(track);
      album.clips.set(key, clips);
    }
    const albumCredits = !album.collection
      ? [...new Set(album.tracks.flatMap(track => splitCredit(track.albumArtist).map(ownerId)))] : [];
    album.owners = albumCredits.length ? albumCredits : [...new Set(splitCredit(album.artist).map(ownerId))];
    if (!album.directoryRelease && !album.collection && album.aliases.length) {
      const credits = new Map();
      for (const track of album.tracks) {
        for (const artist of resolved.get(track.path) || []) credits.set(artist.id, artist.title);
      }
      if (credits.size) album.artist = [...credits.values()].join(', ');
    }
    const linked = new Set();
    for (const track of album.tracks) {
      const clips = album.clips.get(normalize(track.title));
      if (!track.video && clips?.length === 1 && !linked.has(clips[0].path)) {
        track.clip = clips[0];
        linked.add(track.clip.path);
      }
    }
    if (!album.directoryRelease) album.tracks = album.tracks.filter(track => !linked.has(track.path));
    album.added = album.tracks.reduce((date, track) => Math.max(date, track.fileDate || 0, track.clip?.fileDate || 0), 0);
    if (album.directoryRelease) {
      const fileName = track => track.path.split(/[\\/]/u).at(-1);
      const position = track => Number(/^\d{1,3}(?=[ ._-])/u.exec(fileName(track))?.[0]) || track.number || Infinity;
      const disc = track => directoryReleases.get(track.path)?.disc || track.disc || 1;
      album.tracks.sort((a, b) => disc(a) - disc(b)
        || position(a) - position(b) || collator.compare(fileName(a), fileName(b)));
    } else {
      album.tracks.sort((a, b) => a.disc - b.disc || (a.number || Infinity) - (b.number || Infinity) || collator.compare(a.title, b.title));
    }
  }
  return releases;
}

function albumIsPinned(album) {
  return pinnedAlbums.has(album.id) || album.aliases?.some(id => pinnedAlbums.has(id)) || false;
}

function sortedAlbums(sort = order, pinsFirst = pinOrderEnabled(browsePinKey())) {
  return [...albums].sort((a, b) => {
    const pinned = pinsFirst ? Number(albumIsPinned(b)) - Number(albumIsPinned(a)) : 0;
    if (pinned) return pinned;
    if (pinsFirst && albumIsPinned(a)) {
      const rank = (pinnedAlbumOrder.get(a.id) ?? Infinity) - (pinnedAlbumOrder.get(b.id) ?? Infinity);
      if (rank) return rank;
    }
    if (sort === 'recent') {
      const difference = (albumPlays.get(b.id) || 0) - (albumPlays.get(a.id) || 0);
      if (difference) return difference;
    }
    if (sort === 'added' && a.added !== b.added) return b.added - a.added;
    if (sort === 'artist') return collator.compare(a.artist, b.artist) || collator.compare(a.title, b.title);
    if (sort === 'year') return (b.year || 0) - (a.year || 0) || collator.compare(a.title, b.title);
    return collator.compare(a.title, b.title) || collator.compare(a.artist, b.artist);
  });
}

function artistsFor(track) {
  return track.resolvedArtists || (track.primaryArtist ? [{ id: normalize(track.primaryArtist), title: track.primaryArtist }] : []);
}

function artistAliases(artist) {
  return searchAliases.get('artist:' + artist.id) || [];
}

function artistDocument(artist) {
  if (!searchDocuments.has(artist)) {
    searchDocuments.set(artist, searchDocument([artist.title], artist.aliases, artistAliases(artist), translations));
  }
  return searchDocuments.get(artist);
}

function albumDocument(album) {
  if (!searchDocuments.has(album)) {
    const id = artistKey(album.artist || '');
    const names = searchAliases.get('artist:' + (artistGroupAliases.get(id) || id));
    searchDocuments.set(album, searchDocument([album.title, album.artist], [], names, translations));
  }
  return searchDocuments.get(album);
}

function trackDocument(track, full = true) {
  if (full && searchDocuments.has(track)) return searchDocuments.get(track);
  const artists = artistsFor(track);
  const fields = [track.title, ...artists.map(artist => artist.title), track.album];
  // Avoid materialising an empty style object for every untagged track on
  // the first search. Local overrides and waveform estimates still count.
  if (full && (track.genre || track.mood || (annotations.size && annotations.has(normalize(track.path)))
      || (moodEstimates.size && moodEstimates.has(folderKey(track.path))))) {
    fields.push(...trackTags(track), trackMood(track));
  }
  const local = searchAliases.size
    ? [...(searchAliases.get('track:' + track.path) || []), ...artists.flatMap(artistAliases)] : [];
  const doc = searchDocument(fields, artists.flatMap(artist => artist.aliases || []), local, translations);
  if (full) searchDocuments.set(track, doc);
  return doc;
}

const personalKey = 'personal-edits-v1';
const artDirectory = native ? await native.core.invoke('personal_art_dir').catch(() => null) : null;
const personal = personalEdits(preferences.getItem(personalKey), artDirectory);

function personalAction(kind, item) {
  const label = { track: 'Обложка и подписи трека', artist: 'Аватар исполнителя', album: 'Обложка альбома' }[kind];
  return [label, () => {
    const old = personal.get(kind, item);
    const text = {};
    let replacement, cleared = false;
    const fields = fileDialog(label, 'Только для этого профиля. Файлы музыки останутся без изменений.', 'Сохранить', async () => {
      const next = cleared ? {} : { ...old };
      for (const [name, field] of Object.entries(text)) {
        if (field.value === field.defaultValue) continue;
        if (field.value.trim()) next[name] = field.value.trim();
        else delete next[name];
      }
      if (replacement) {
        if (!artDirectory) throw Error('Хранилище обложек недоступно.');
        if (replacement.size > 12 * 1024 * 1024) throw Error('Выбери изображение до 12 МБ.');
        const bitmap = await createImageBitmap(replacement).catch(() => null);
        if (!bitmap) throw Error('Не удалось открыть изображение.');
        bitmap.close();
        const bytes = new Uint8Array(await replacement.arrayBuffer());
        next.image = await native.core.invoke('store_personal_art', bytes);
      }
      personal.set(kind, item, next);
      preferences.setItem(personalKey, personal.serialize());
      if (!await flushPreferences()) {
        personal.set(kind, item, old);
        preferences.setItem(personalKey, personal.serialize());
        throw Error('Не удалось записать профиль. Попробуй ещё раз.');
      }
      if (kind === 'track') await refreshEditedTrack(item.path);
      else if (kind === 'album') await scan();
      else { renderLibrary(); renderMain(); }
      notify(Object.keys(next).length ? 'Сохранено в профиле' : 'Возвращены исходные данные');
    });
    fields.classList.add('personal-fields');
    const picker = node('input');
    picker.type = 'file';
    picker.accept = 'image/jpeg,image/png';
    picker.hidden = true;
    const preview = button('personal-picker', '', () => picker.click());
    const render = path => {
      const art = artwork(path, item.title, kind === 'artist' ? 'artist-avatar' : '');
      preview.replaceChildren(art, node('span', '', 'Выбрать JPG или PNG'));
      return art;
    };
    render(personal.image(kind, item) || item.cover);
    let url;
    fields.closest('dialog').addEventListener('close', () => { if (url) URL.revokeObjectURL(url); }, { once: true });
    picker.onchange = () => {
      if (!picker.files[0]) return;
      replacement = picker.files[0];
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(replacement);
      preview.firstElementChild.replaceWith(artwork(null, item.title, kind === 'artist' ? 'artist-avatar' : '', 'div', false, url));
    };
    fields.append(preview, picker);
    if (kind === 'track') {
      for (const [name, caption] of [['title', 'Название'], ['artist', 'Исполнитель'], ['album', 'Альбом']]) {
        const field = text[name] = node('input');
        field.maxLength = 500;
        field.defaultValue = old?.[name] || item[name] || '';
        field.name = name;
        const line = node('label', '', caption);
        line.append(field);
        fields.append(line);
      }
    }
    const reset = button('shortcut-key', 'Сбросить ручные правки', () => {
      cleared = true;
      replacement = null;
      picker.value = '';
      render(null);
      for (const field of Object.values(text)) { field.value = ''; field.placeholder = 'Из файла'; }
    });
    fields.append(reset);
  }];
}

function aliasAction(kind, item) {
  const key = kind + ':' + (kind === 'track' ? item.path : item.id);
  return ['Имена для поиска', () => {
    const input = node('textarea', 'search-aliases');
    input.rows = 4;
    input.maxLength = 2048;
    input.setAttribute('aria-label', 'Варианты написания');
    input.value = (searchAliases.get(key) || []).join('\n');
    const fields = fileDialog('Имена для поиска · ' + item.title,
      'По одному варианту на строку. Хранятся только в плеере. Очисти поле, чтобы удалить варианты.',
      'Сохранить', () => {
        const names = parseAliases(input.value);
        if (names.length) searchAliases.set(key, names);
        else searchAliases.delete(key);
        preferences.setItem(aliasKey, JSON.stringify([...searchAliases]));
        searchDocuments = new WeakMap();
        renderMain();
      });
    fields.append(input);
    input.focus();
  }];
}

function labelFor(track) {
  return artistsFor(track)[0]?.title || 'Неизвестный исполнитель';
}

function openAlbum(id, fromArtist = null) {
  if (id) {
    const album = albums.find(item => item.id === id || item.aliases?.includes(id));
    const artist = collectionArtist(album);
    if (artist) return openArtist(artist.id);
  }
  rememberPagePosition();
  closeTrackPage();
  clearTimeout(albumClick);
  if (id !== null && selected === null && view === 'albums' && !search.value) {
    albumOverviewScroll = panel.scrollTop;
  }
  const returningToAlbums = id === null && selected !== null;
  selected = id;
  albumBackArtist = fromArtist;
  view = 'albums';
  if (albumFullscreenOrigin === 'library') showAlbumFullscreen(id === null ? 'library' : 'album');
  selectedGroup = null;
  search.value = '';
  for (const item of byId('library-list').querySelectorAll('[data-album]')) {
    item.classList.toggle('active', item.dataset.album === id);
  }
  renderMain();
  panel.scrollTop = returningToAlbums ? albumOverviewScroll : 0;
  recordPage();
}

function albumPinAction(group) {
  const unpin = group.every(albumIsPinned);
  return [unpin ? 'Открепить альбом' : 'Закрепить альбом', () => {
    for (const album of group) {
      if (unpin) {
        pinnedAlbums.delete(album.id);
        for (const alias of album.aliases || []) pinnedAlbums.delete(alias);
      } else pinnedAlbums.add(album.id);
    }
    saveLibraryEdit('pinned-albums', [...pinnedAlbums], 'Закрепление альбомов');
    renderLibrary();
    renderMain();
  }];
}

function albumButton(className, album, staysMounted = false, fromArtist = null) {
  const fromSearch = !staysMounted && Boolean(search.value.trim());
  const openResult = () => {
    if (fromSearch) rememberEntity('album', album);
    openAlbum(album.id, fromArtist);
  };
  const control = button(className, '', event => {
    clearTimeout(albumClick);
    if (staysMounted && (event.ctrlKey || event.shiftKey)) {
      selectItem(event, control.parentElement, control.dataset.selectionKey, [...control.parentElement.querySelectorAll('[data-selection-key]')].map(item => item.dataset.selectionKey));
      return;
    }
    if (staysMounted && selection.size && selectionScope === control.parentElement) {
      selection.clear();
      selectionAnchor = selectionScope = null;
      refreshSelection();
    } else if (!staysMounted) clearCentralSelection();
    if (event.detail === 2) {
      openResult();
      playSelection(albumVisibleTracks(album));
      return;
    }
    if (event.detail > 2) return;
    if ((staysMounted && document.body.dataset.albumFullscreen !== 'library' && !trackOpen) || event.detail === 0) openResult();
    else albumClick = setTimeout(openResult, 500);
  });
  control.dataset.album = album.id;
  control.dataset.selectionKey = 'album:' + album.id;
  control.dataset.selected = String(selection.has(control.dataset.selectionKey));
  const pinKey = staysMounted ? libraryLayoutKey('pins-first') : browsePinKey();
  const pinned = albumIsPinned(album);
  const displayPin = pinOrderEnabled(pinKey) && pinned;
  control.dataset.pinned = String(displayPin);
  function pickedAlbums() {
    if (!selection.has(control.dataset.selectionKey) || !selectionScope?.contains(control)) return [album];
    const byId = new Map(albums.map(item => [item.id, item]));
    return [...selectionScope.querySelectorAll('[data-album][data-selected=true]')]
      .map(card => byId.get(card.dataset.album)).filter(Boolean);
  }
  queueDragSource(control, () => pickedAlbums().flatMap(albumVisibleTracks),
    () => pickedAlbums().flatMap(item => orderedCollection(albumVisibleTracks(item), 'albums')));
  if (displayPin || (staysMounted && pinned)) {
    const badge = node('span', 'album-pin-badge');
    badge.title = 'Закреплённый альбом';
    badge.innerHTML = icon('pin');
    control.append(badge);
  }
  control.addEventListener('contextmenu', event => {
    const group = pickedAlbums();
    const actions = [albumPinAction(group), ...queueActions(group.flatMap(albumVisibleTracks), { resolved: true }), ...playlistActions(group.flatMap(item => item.tracks.map(track => track.path)))];
    if (group.length === 1) actions.push(personalAction('album', album));
    actions.push(...fileActions(group.flatMap(albumVisibleTracks)));
    if (staysMounted) actions.push(['Выделить', () => selectItem({}, control.parentElement, control.dataset.selectionKey, [])]);
    openContext(event, control, actions);
  });
  return control;
}


const pinnedAlbums = new Set(JSON.parse(preferences.getItem('pinned-albums') || '[]'));
const pinnedTracks = new Set(JSON.parse(preferences.getItem('pinned-tracks') || '[]'));

function trackPinAction(paths) {
  const keys = paths.map(folderKey);
  const unpin = keys.every(key => pinnedTracks.has(key));
  return [unpin ? 'Открепить' : 'Закрепить', () => {
    for (const key of keys) {
      if (unpin) pinnedTracks.delete(key);
      else pinnedTracks.add(key);
    }
    saveLibraryEdit('pinned-tracks', [...pinnedTracks], 'Закрепление треков');
    renderMain();
  }];
}
let pinnedAlbumOrder = new Map();
try {
  pinnedAlbumOrder = new Map(JSON.parse(preferences.getItem('pinned-album-order') || '[]').map((id, index) => [id, index]));
} catch {}
const playlists = JSON.parse(preferences.getItem('user-playlists') || '[]');
let playlistOrder = savedSort('playlistOrder') || 'recent';
let libraryMode = 'albums';
let playlistId = null;
let playingPlaylistId = null;
let recapPlaylist = null;
let playingCollection = null;
let playingBrowseScope;
let playlistDraft;
let pinTarget;
const selection = new Set();
let selectionAnchor;
let selectionScope;

function clearCentralSelection() {
  if (!selectionScope || !panel.contains(selectionScope)) return;
  selection.clear();
  selectionAnchor = selectionScope = null;
  refreshSelection();
}

function selectItem(event, scope, key, order) {
  if (selectionScope !== scope) {
    selection.clear();
    selectionAnchor = null;
    selectionScope = scope;
  }
  if (event.shiftKey && order.includes(selectionAnchor)) {
    if (!event.ctrlKey) selection.clear();
    const ends = [order.indexOf(selectionAnchor), order.indexOf(key)].sort((a, b) => a - b);
    for (const id of order.slice(ends[0], ends[1] + 1)) selection.add(id);
  } else {
    if (!event.ctrlKey) selection.clear();
    if (!event.ctrlKey || !selection.delete(key)) selection.add(key);
    selectionAnchor = key;
  }
  refreshSelection();
}

function refreshSelection() {
  for (const doc of [document, ...panelDocuments]) for (const item of doc.querySelectorAll('[data-selection-key]')) {
    const selected = String(selection.has(item.dataset.selectionKey));
    if (item.dataset.selected !== selected) item.dataset.selected = selected;
  }
}

window.addEventListener('blur', () => {
  selection.clear();
  selectionAnchor = selectionScope = null;
  refreshSelection();
  window.getSelection()?.removeAllRanges();
  document.activeElement?.blur?.();
});

const albumSelectionBox = node('div', 'album-selection-box');
albumSelectionBox.hidden = true;
albumSelectionBox.setAttribute('aria-hidden', 'true');
document.body.append(albumSelectionBox);
let albumDrag;
let suppressAlbumClick = false;

document.addEventListener('pointerdown', event => {
  if (!event.isPrimary) return;
  suppressAlbumClick = false;
  if (albumDrag) { albumDrag = null; albumSelectionBox.hidden = true; }
  if (event.button !== 0 || event.pointerType !== 'mouse') return;
  const target = event.target;
  if (target.closest('button, input, select, textarea, a, .track-item, .queue-row, .queue-current, .queue-heading, .hero')) return;
  let scope = target.closest('.search-artist-grid, .track-list, .album-grid, .library-list, #queue-content');
  if (!scope && target.matches('#main-panel, #browse-content, #browse-content .content, .artist-clips')) {
    const sources = [...target.querySelectorAll('.track-list')].filter(list => list.getClientRects().length);
    scope = sources.find(list => list.getBoundingClientRect().bottom >= event.clientY) || sources.at(-1);
  }
  const source = event.target.closest('[data-queue-drag-source]');
  if (source && canStartQueueDrag(source, event)) return;
  if (scope?.id === 'library-list' && event.target.closest('[data-album]')) return;
  if (!scope || ['compact', 'list'].includes(scope.dataset.view) || event.altKey || event.target.closest('[data-album][data-selected="true"]')) return;
  const inQueue = scope.classList.contains('queue-content');
  if (inQueue && event.target.closest('.art, .icon-button, .queue-current, .queue-heading, .more-button')) return;
  const central = panel.contains(scope);
  if (central && event.target.closest('.copy-name, .group-card > strong, .group-card .list-text > strong, .album-card > :is(strong, small), .track-row .text-link > :is(strong, small)')) return;
  const scroll = inQueue ? scope.closest('.now-panel') : scope.classList.contains('library-list') ? scope : panel;
  const bounds = scroll.getBoundingClientRect();
  if (event.clientX >= bounds.left + scroll.clientLeft + scroll.clientWidth) return;
  if (central) event.preventDefault();
  albumDrag = {
    scope, scroll, central, id: event.pointerId, x: event.clientX, y: event.clientY,
    initialScroll: scroll.scrollTop, additive: !central && (event.ctrlKey || event.shiftKey),
  };
});

document.addEventListener('pointermove', event => {
  if (albumDrag?.id !== event.pointerId) return;
  if (!(event.buttons & 1)) {
    endAlbumDrag(event);
    return;
  }
  const { scope, scroll, x, y, initialScroll, additive } = albumDrag;
  if (!scope.isConnected) {
    endAlbumDrag(event);
    return;
  }
  if (albumSelectionBox.hidden) {
    if (Math.hypot(event.clientX - x, event.clientY - y) < 5) return;
    clearTimeout(albumClick);
    event.preventDefault();
    albumDrag.base = additive && selectionScope === scope ? new Set(selection) : new Set();
    albumDrag.items = [...scope.querySelectorAll(':scope > [data-selection-key]')];
    selectionScope = scope;
    selectionAnchor = null;
    suppressAlbumClick = true;
    if (!albumDrag.central) scroll.setPointerCapture(event.pointerId);
    albumSelectionBox.hidden = false;
  }
  const bounds = scroll.getBoundingClientRect();
  const originY = y + initialScroll - scroll.scrollTop;
  const left = Math.max(bounds.left, Math.min(x, event.clientX));
  const top = Math.max(bounds.top, Math.min(originY, event.clientY));
  const right = Math.min(bounds.left + scroll.clientLeft + scroll.clientWidth, Math.max(x, event.clientX));
  const bottom = Math.min(bounds.top + scroll.clientTop + scroll.clientHeight, Math.max(originY, event.clientY));
  selection.clear();
  for (const key of albumDrag.base) selection.add(key);
  for (const item of albumDrag.items) {
    const rect = item.getBoundingClientRect();
    if (rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top) {
      selection.add(item.dataset.selectionKey);
      selectionAnchor = item.dataset.selectionKey;
    }
  }
  refreshSelection();
  Object.assign(albumSelectionBox.style, {
    left: left + 'px', top: top + 'px',
    width: Math.max(0, right - left) + 'px', height: Math.max(0, bottom - top) + 'px',
  });
});

function endAlbumDrag(event) {
  if (albumDrag?.id !== event.pointerId) return;
  albumDrag = null;
  albumSelectionBox.hidden = true;
}

for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, endAlbumDrag);
document.addEventListener('lostpointercapture', event => {
  if (event.target === albumDrag?.scroll) endAlbumDrag(event);
});
panel.addEventListener('dragstart', event => {
  if (albumDrag) event.preventDefault();
});
document.addEventListener('click', event => {
  if (!suppressAlbumClick || !event.detail) return;
  suppressAlbumClick = false;
  event.preventDefault();
  event.stopPropagation();
}, true);

document.addEventListener('click', event => {
  if (!event.detail || !selection.size || event.ctrlKey || event.shiftKey) return;
  if (event.target.closest('[data-selection-key], button, a, input, select, textarea, label, dialog, [role="separator"], [contenteditable], video')) return;
  selection.clear();
  selectionAnchor = null;
  selectionScope = null;
  refreshSelection();
});

function closeAlbumContext(restoreFocus = false) {
  if (!pinTarget) return;
  if (restoreFocus) pinTarget.focus({ preventScroll: true });
  byId('album-context').hidden = true;
  pinTarget = null;
}

const contextIcons = new Map([
  ['Добавить в очередь', 'queue'], ['Добавить в цикл', 'repeat'],
  ['Создать плейлист', 'plus'], ['Добавить в плейлист', 'detailList'],
  ['Показать в проводнике', 'folder'],
  ['Изменить сведения', 'tag'], ['Переместить в корзину…', 'recycle'],
  ['Удалить из очереди', 'close'], ['Удалить из плейлиста', 'close'],
  ['Обложка и подписи трека', 'tag'], ['Аватар исполнителя', 'person'], ['Обложка альбома', 'disc'],
  ['Имена для поиска', 'search'], ['Удалить плейлист', 'close'], ['Переименовать', 'tag'],
]);

function openContext(event, control, actions) {
  event.preventDefault();
  clearTimeout(albumClick);
  pinTarget = control;
  const menu = byId('album-context');
  menu.replaceChildren(...actions.map(([label, action]) => {
    const symbol = /^Открепить(?: |$)/u.test(label) ? 'unpin' : /^Закрепить(?: |$)/u.test(label) ? 'pin' : contextIcons.get(label);
    const item = button(symbol === 'recycle' ? 'recycle-action' : '', label, () => {
      closeAlbumContext();
      if (label === 'Удалить из очереди') {
        fileDialog('Удалить из очереди?', 'Файлы останутся на диске.', 'Удалить', action);
      } else action();
    });
    if (symbol) item.insertAdjacentHTML('afterbegin', icon(symbol));
    return item;
  }));
  menu.hidden = false;
  const rect = control.getBoundingClientRect();
  menu.style.left = Math.max(0, Math.min(event.clientX || rect.left, innerWidth - menu.offsetWidth - 4)) + 'px';
  menu.style.top = Math.max(0, Math.min(event.clientY || rect.bottom, innerHeight - menu.offsetHeight - 4)) + 'px';
  menu.firstElementChild.focus({ preventScroll: true });
}

function previewCover(path, title) {
  previewCoverUrl(mediaUrl(path), title);
}

let cancelCoverFrame;
let fullCoverObjectUrl;
function clearCoverFrame() {
  cancelCoverFrame?.();
  cancelCoverFrame = undefined;
  if (fullCoverObjectUrl) URL.revokeObjectURL(fullCoverObjectUrl);
  fullCoverObjectUrl = undefined;
}

function clipCoverSource(track) {
  const source = track && (track.clip || track);
  return source?.video ? source.roomUrl || mediaUrl(source.path) : undefined;
}

function previewCoverUrl(url, title, videoUrl) {
  if (!url && !videoUrl) return;
  clearCoverFrame();
  const image = byId('cover-preview');
  const viewer = byId('cover-viewer');
  image.alt = title;
  if (url) image.src = url;
  else image.removeAttribute('src');
  if (!viewer.open) viewer.showModal();
  if (!videoUrl) return;

  const video = node('video');
  video.muted = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  const timeout = setTimeout(release, 12000);
  function release() {
    clearTimeout(timeout);
    video.removeAttribute('src');
    video.load();
    if (cancelCoverFrame === release) cancelCoverFrame = undefined;
  }
  function capture() {
    if (cancelCoverFrame !== release || video.seeking || video.readyState < 2 || !video.videoWidth) return;
    try {
      const frame = node('canvas');
      const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
      frame.width = Math.max(1, Math.round(video.videoWidth * scale));
      frame.height = Math.max(1, Math.round(video.videoHeight * scale));
      frame.getContext('2d').drawImage(video, 0, 0, frame.width, frame.height);
      frame.toBlob(blob => {
        if (cancelCoverFrame !== release || !viewer.open) return;
        release();
        if (blob) image.src = fullCoverObjectUrl = URL.createObjectURL(blob);
      }, 'image/jpeg', .94);
    } catch { release(); }
  }
  cancelCoverFrame = release;
  video.addEventListener('error', release, { once: true });
  video.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(video.duration) && video.duration > 0) video.currentTime = Math.min(8, video.duration * .15);
  }, { once: true });
  video.addEventListener('seeked', capture, { once: true });
  video.addEventListener('loadeddata', capture, { once: true });
  video.src = videoUrl;
}

const editHistory = new EditHistory();

async function stepHistory(redo) {
  // While a file is being restored a second edit must not race the rescan.
  if (document.body.inert) return;
  const docs = [document, ...panelDocuments];
  for (const doc of docs) doc.body.inert = true;
  try {
    const label = await editHistory.step(redo);
    notify(label ? (redo ? 'Повторено · ' : 'Отменено · ') + label
      : redo ? 'Нечего повторять' : 'Нечего отменять');
  } catch (reason) { notify(reason.message || String(reason)); }
  finally { for (const doc of docs) if (doc.body) doc.body.inert = false; }
}

function saveLibraryEdit(key, values, label) {
  const before = preferences.getItem(key) || '[]';
  const after = JSON.stringify(values);
  if (before === after) return;
  preferences.setItem(key, after);
  editHistory.record(label, redo => {
    const restored = JSON.parse(redo ? after : before);
    if (key === 'user-playlists') {
      restorePlaylists(restored, JSON.parse(redo ? before : after));
    } else {
      if (key === 'pinned-album-order') pinnedAlbumOrder = new Map(restored.map((id, i) => [id, i]));
      else {
        const set = { 'pinned-artists': pinnedArtists, 'pinned-tracks': pinnedTracks, 'pinned-albums': pinnedAlbums }[key];
        set.clear();
        for (const value of restored) set.add(value);
      }
      preferences.setItem(key, JSON.stringify(restored));
    }
    renderLibrary();
    renderMain();
  });
}

function restorePlaylists(target, other) {
  // Keep unrelated lists (for example a recap created since the edit) and recent visits.
  const affected = new Set([...target, ...other].map(item => item.id));
  const existing = new Map(playlists.map(item => [item.id, item]));
  const restored = target.map(item => {
    const current = existing.get(item.id);
    return current ? { ...item, opened: current.opened } : item;
  });
  const extra = playlists.filter(item => !affected.has(item.id));
  playlists.splice(0, playlists.length, ...restored, ...extra);
  preferences.setItem('user-playlists', JSON.stringify(playlists));
  recapPlaylist = playlists.find(item => item.id === playingPlaylistId) || null;
}

function localQueue() {
  return !listeningRoom?.isGuest() && !listeningRoom?.isHost();
}

function queueSnapshot() {
  return { state: queue.snapshot(), time: media.currentTime || 0, resume: pendingPlayback?.resume ?? !media.paused,
    playingPlaylistId, playingCollection, playingBrowseScope };
}

function restoreQueue(snapshot) {
  if (!localQueue()) throw Error('Для отмены изменений локальной очереди выйди из комнаты');
  const current = queue.current;
  queue.restoreSnapshot(snapshot.state);
  ({ playingPlaylistId, playingCollection, playingBrowseScope } = snapshot);
  for (const entry of queue.entries) {
    entry.track = entry.id === current?.id && active ? active : libraryTrackIndex.get(entry.track.path) || entry.track;
  }
  if (selectionScope === byId('queue-content')) selection.clear();
  preferences.setItem('shuffle', queue.shuffle);
  syncLocalRepeat();
  if (queue.current?.id !== current?.id) {
    if (queue.current) playEntry(queue.current, { resume: snapshot.resume, position: snapshot.time });
    else clearCurrentPlayback();
  }
  renderQueue();
  updateTransport();
  saveQueueState();
}

function editQueue(label, change) {
  if (!localQueue()) return change();
  const before = queueSnapshot();
  const result = change();
  const after = queueSnapshot();
  const a = before.state, b = after.state;
  if (a.repeat !== b.repeat || a.shuffle !== b.shuffle || a.position !== b.position
      || a.entries.length !== b.entries.length || a.entries.some((e, i) => e.id !== b.entries[i].id)) {
    editHistory.record(label, redo => restoreQueue(redo ? after : before));
    saveQueueState();
  }
  return result;
}

function recordFileEdit(id, label, refresh, requiresLocal = false) {
  editHistory.record(label, async redo => {
    if (requiresLocal && !localQueue()) throw Error('Для восстановления локальной очереди выйди из комнаты');
    notify(redo ? 'Повторяю изменение файлов…' : 'Восстанавливаю файлы…');
    await native.core.invoke('apply_file_change', { id, redo });
    await refresh(redo);
  }, () => void native.core.invoke('forget_change', { id }).catch(console.warn));
}

function editPlaylist(paths = [], add = false, rename = null) {
  playlistDraft = { paths, add, rename };
  const dialog = byId('playlist-dialog');
  dialog.returnValue = '';
  byId('playlist-dialog-title').textContent = rename ? 'Переименовать плейлист' : add ? 'Добавить в плейлист' : 'Создать плейлист';
  byId('playlist-name-field').hidden = add;
  byId('playlist-target-field').hidden = !add;
  byId('playlist-name').required = !add;
  byId('playlist-name').value = rename?.name || '';
  byId('playlist-target').replaceChildren(...playlists.map(playlist => {
    const option = node('option', '', playlist.name);
    option.value = playlist.id;
    return option;
  }));
  dialog.showModal();
}

function playlistActions(paths) {
  const actions = [['Создать плейлист', () => editPlaylist(paths)]];
  if (playlists.length && paths.length) actions.push(['Добавить в плейлист', () => editPlaylist(paths, true)]);
  return actions;
}

function trackPlaylistActions(tracks) {
  const paths = [...new Set(tracks.map(track => track.roomUrl || track.roomTransfer
    ? localRoomTrack(track)?.path : track.path))];
  if (!paths.length || paths.some(path => !libraryTrackIndex.has(path))) return [];
  return playlistActions(paths);
}

function deletePlaylists(items) {
  fileDialog('Удалить плейлисты?', 'Файлы останутся на диске.', 'Удалить', () => {
    const ids = new Set(items.map(item => item.id));
    for (let i = playlists.length - 1; i >= 0; i--) if (ids.has(playlists[i].id)) playlists.splice(i, 1);
    saveLibraryEdit('user-playlists', playlists, 'Удаление плейлистов');
    if (ids.has(playlistId)) openPlaylist(null);
    else { renderLibrary(); renderMain(); }
  }).append(node('pre', '', items.map(item => item.name).join('\n')));
}

function managePlaylist(playlist) {
  return [
    ...queueActions(playlistTracks(playlist)),
    [playlist.pinned ? 'Открепить плейлист' : 'Закрепить плейлист', () => {
      playlist.pinned = !playlist.pinned;
      saveLibraryEdit('user-playlists', playlists, 'Закрепление плейлиста');
      renderLibrary();
    }],
    ['Переименовать', () => editPlaylist([], false, playlist)],
    ['Создать копию', () => {
      const copy = { ...playlist, id: crypto.randomUUID(), name: (playlist.name + ' (копия)').slice(0, 100),
        paths: [...playlist.paths], created: Date.now(), pinned: false };
      playlists.push(copy);
      saveLibraryEdit('user-playlists', playlists, 'Копирование плейлиста');
      openPlaylist(copy.id);
    }],
    ['Удалить плейлист', () => deletePlaylists([playlist])],
  ];
}

function fileDialog(title, description, submitText, apply) {
  const dialog = node('dialog', 'file-dialog');
  const form = node('form', '');
  const fields = node('div', 'file-fields');
  const error = node('p', 'file-error');
  error.role = 'alert';
  const actions = node('div', 'dialog-actions');
  const cancel = button('shortcut-key', 'Отмена', () => dialog.close());
  const submit = node('button', 'accent-button', submitText);
  submit.type = 'submit';
  actions.append(cancel, submit);
  form.append(node('h2', '', title), node('p', '', description), fields, error, actions);
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => {
    const exit = dialog.getAnimations().filter(effect => effect.transitionProperty === 'opacity');
    void Promise.allSettled(exit.map(effect => effect.finished)).then(() => dialog.remove());
  }, { once: true });
  dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    cancel.disabled = submit.disabled = true;
    try { await apply(); dialog.close(); }
    catch (reason) { error.textContent = reason.message || String(reason); }
    finally { cancel.disabled = submit.disabled = false; }
  };
  dialog.showModal();
  cancel.focus();
  return fields;
}

async function refreshEditedTrack(path) {
  await scan();
  const updated = libraryTrackIndex.get(path);
  if (!updated) return;
  const playing = active?.path === path;
  if (playing) {
    if (!updated.personalCover) delete active.personalCover;
    if (!updated.personalAlbum) delete active.personalAlbum;
    Object.assign(active, updated);
    if (!updated.clip) delete active.clip;
  }
  for (const entry of queue.entries) if (entry.track.path === path) entry.track = playing ? active : updated;
  for (const item of trackHistory) if (item.path === path) Object.assign(item, { title: updated.title, artist: labelFor(updated) });
  preferences.setItem(trackHistoryKey, JSON.stringify(trackHistory));
  if (playing) {
    byId('now-title').title = byId('now-title').textContent = byId('mini-title').textContent = updated.title;
    byId('mini-artist').textContent = labelFor(active);
    byId('mini-artist').disabled = !artistsFor(active).length;
    if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({
      title: updated.title, artist: labelFor(active), album: updated.album || '',
    });
    updatePlayingArtwork(active, active.clip || active);
    updateNowLinks();
    updateTrackPage();
    updateTransport();
  }
  renderQueue();
}

function editMetadata(track) {
  const changes = {};
  const fields = fileDialog('Сведения о треке', track.path.split(/[\\/]/).at(-1), 'Сохранить в файл', async () => {
    const patch = {};
    for (const [key, input] of Object.entries(changes)) {
      if (input.value === input.defaultValue) continue;
      if (!input.value.trim()) throw Error('Заполни изменённое поле');
      patch[key] = input.value.trim();
    }
    const image = cover.files[0];
    if (image) {
      if (image.size > 12 * 1024 * 1024) throw Error('Выбери обложку до 12 МБ');
      patch.cover = Array.from(new Uint8Array(await image.arrayBuffer()));
    }
    if (!Object.keys(patch).length) return;
    const id = crypto.randomUUID();
    const path = track.path;
    const previousAlbum = manualAlbums.get(path);
    await native.core.invoke('write_metadata', { path, changes: patch, id });
    const refresh = async redo => {
      if (patch.album) {
        const value = redo ? patch.album : previousAlbum;
        if (value === undefined) manualAlbums.delete(path);
        else manualAlbums.set(path, value);
        preferences.setItem('manual-albums', JSON.stringify([...manualAlbums]));
      }
      await refreshEditedTrack(path);
    };
    recordFileEdit(id, 'Сведения о треке', refresh);
    await refresh(true);
    notify('Изменения сохранены в файле');
  });
  const dialog = fields.closest('dialog');
  dialog.classList.add('metadata-dialog');
  dialog.setAttribute('aria-label', 'Сведения о треке');
  const filename = dialog.querySelector('form > p');
  filename.title = track.path;
  const inputs = node('div', 'metadata-inputs');
  for (const [key, name] of [['title','Название'], ['artist','Исполнитель'], ['album','Альбом']]) {
    const label = node('label', '', name);
    const input = node('input', '');
    input.defaultValue = track[key] || '';
    input.maxLength = 500;
    changes[key] = input;
    label.append(input);
    inputs.append(label);
  }
  const cover = node('input', '');
  cover.type = 'file';
  cover.accept = 'image/jpeg,image/png';
  cover.hidden = true;
  const picker = button('metadata-cover', '', () => cover.click());
  const preview = artwork(track.cover, track.title);
  const caption = node('span', 'metadata-caption', track.cover ? 'Сменить обложку' : 'Выбрать обложку');
  picker.append(preview, caption);
  const hint = node('small', '', 'JPG или PNG до 12 МБ');
  const reset = button('shortcut-key', 'Вернуть исходную', () => {
    cover.value = '';
    cover.dispatchEvent(new Event('change'));
  });
  reset.hidden = true;
  const side = node('div', 'metadata-side');
  side.append(picker, hint, reset);
  fields.append(side, inputs, cover);
  let previewUrl;
  dialog.addEventListener('close', () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, { once: true });
  cover.onchange = () => {
    const image = cover.files[0];
    const error = dialog.querySelector('.file-error');
    error.textContent = '';
    if (image && (!['image/jpeg', 'image/png'].includes(image.type) || image.size > 12 * 1024 * 1024)) {
      error.textContent = 'Выбери JPG или PNG до 12 МБ';
      cover.value = '';
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = cover.files.length ? URL.createObjectURL(image) : null;
    picker.firstElementChild.replaceWith(artwork(track.cover, track.title, '', 'div', false, previewUrl));
    reset.hidden = !previewUrl;
    hint.hidden = Boolean(previewUrl);
  };
  changes.title.focus();
}

function fileActions(items) {
  const tracks = [...new Map(items.map(t => [t.path,t])).values()];
  if (!native || !tracks.length || tracks.some(t => t.roomUrl || !libraryTrackIndex.has(t.path))) return [];
  const actions = [];
  if (tracks.length === 1) actions.push(['Изменить сведения', () => editMetadata(tracks[0])]);
  actions.push(['Переместить в корзину…', () => {
    const paths = tracks.map(t => t.path);
    const fields = fileDialog('Переместить в корзину?', 'Файлов в корзину Windows — ' + paths.length + '. Треки исчезнут из медиатеки и плейлистов.', 'В корзину', async () => {
      const id = crypto.randomUUID();
      const removed = new Set(await native.core.invoke('recycle_tracks', { paths, id }));
      if (!removed.size) throw Error('Файлы остались на диске');
      const affectsQueue = localQueue() && queue.entries.some(entry => removed.has(entry.track.path));
      function snapshot() {
        return {
          lists: structuredClone(playlists),
          albums: [...manualAlbums].filter(([path]) => removed.has(path)),
          queue: affectsQueue ? queueSnapshot() : null,
        };
      }
      const before = snapshot();
      const visits = trackHistory.flatMap((item, index) => removed.has(item.path) ? [[index, item]] : []);
      for (const playlist of playlists) playlist.paths = playlist.paths.filter(path => !removed.has(path));
      preferences.setItem('user-playlists', JSON.stringify(playlists));
      for (const path of removed) manualAlbums.delete(path);
      preferences.setItem('manual-albums', JSON.stringify([...manualAlbums]));
      queue.removeOtherEntries(new Set(queue.entries.filter(e => removed.has(e.track.path)).map(e => e.id)));
      if (removed.has(queue.current?.track.path)) applyPlayingRemoval(queue.current.id);
      function updateVisits(redo) {
        for (let i = trackHistory.length - 1; i >= 0; i--) if (removed.has(trackHistory[i].path)) trackHistory.splice(i, 1);
        if (!redo) for (const [index, item] of visits) trackHistory.splice(index, 0, item);
        if (trackHistory.length > 51) trackHistory.length = 51;
        preferences.setItem(trackHistoryKey, JSON.stringify(trackHistory));
      }
      updateVisits(true);
      const after = snapshot();
      recordFileEdit(id, 'Перемещение в корзину', async redo => {
        const state = redo ? after : before;
        restorePlaylists(state.lists, redo ? before.lists : after.lists);
        for (const path of removed) manualAlbums.delete(path);
        for (const [path, album] of state.albums) manualAlbums.set(path, album);
        preferences.setItem('manual-albums', JSON.stringify([...manualAlbums]));
        updateVisits(redo);
        await scan();
        if (state.queue) restoreQueue(state.queue);
        else if (redo) {
          queue.removeOtherEntries(new Set(queue.entries.filter(e => removed.has(e.track.path)).map(e => e.id)));
          if (removed.has(queue.current?.track.path)) applyPlayingRemoval(queue.current.id);
        }
        renderQueue();
      }, affectsQueue);
      selection.clear();
      saveQueueState();
      await scan();
      renderQueue();
      notify('В корзину перемещено файлов — ' + removed.size + ' из ' + paths.length);
    });
    fields.append(node('pre', '', paths.join('\n')));
  }]);
  return actions;
}

const gestureDefaults = { ctrl: 'loop', alt: 'prepend' };
const gestures = { ...gestureDefaults, ...JSON.parse(preferences.getItem('queue-click-actions') || '{}') };
const gestureFields = { ctrl: byId('gesture-ctrl'), alt: byId('gesture-alt') };
function updateGestureIcon(field) {
  const symbol = { loop: 'repeat', prepend: 'queue', none: 'keyboard' }[field.value];
  field.parentElement.querySelector('svg')?.remove();
  field.parentElement.insertAdjacentHTML('afterbegin', icon(symbol));
}
function saveGestures(next) {
  Object.assign(gestures, next);
  for (const [key, field] of Object.entries(gestureFields)) {
    field.value = gestures[key];
    updateGestureIcon(field);
  }
  preferences.setItem('queue-click-actions', JSON.stringify(gestures));
}
for (const [key, field] of Object.entries(gestureFields)) {
  field.add(new Option('Добавить в цикл · двойной клик', 'loop'));
  field.add(new Option('В начало очереди · один клик', 'prepend'));
  field.add(new Option('Без действия с очередью', 'none'));
  field.value = gestures[key];
  updateGestureIcon(field);
  field.onchange = () => {
    const other = key === 'ctrl' ? 'alt' : 'ctrl';
    const swap = field.value !== 'none' && field.value === gestures[other];
    saveGestures({ [key]: field.value, [other]: swap ? gestures[key] : gestures[other] });
  };
}
byId('gesture-reset').onclick = () => saveGestures(gestureDefaults);

function queueGesture(event) {
  if (event.ctrlKey === event.altKey || event.shiftKey || event.metaKey || event.button !== 0) return;
  return gestures[event.ctrlKey ? 'ctrl' : 'alt'];
}

// Snapshot before the first Ctrl click toggles individual selection.
function bindLoopGesture(control, snapshot) {
  let run;
  control.addEventListener('click', event => {
    if (queueGesture(event) !== 'loop' || !event.detail
      || event.target.closest('.track-actions, .queue-row-actions, .icon-button')) return;
    if (event.detail === 1) {
      run = snapshot();
      if (event.ctrlKey && control.matches('.library-album, .queue-row[data-selection-key], [data-room-queue-id]')) return;
      if (event.ctrlKey && control.dataset.selectionKey) {
        const scope = control.parentElement;
        selectItem(event, scope, control.dataset.selectionKey, [...scope.querySelectorAll('[data-selection-key]')].map(item => item.dataset.selectionKey));
      }
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.detail === 2) (run || snapshot())?.();
  }, true);
  control.addEventListener('dblclick', event => {
    if (queueGesture(event) === 'loop') { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
}

async function prependCollection(tracks) {
  if (!tracks.length) return notify('Нет треков для очереди');
  if (listeningRoom?.isGuest()) {
    // All files go before the same anchor, preserving their collection order.
    const [before] = listeningRoom.upcomingIds();
    try {
      for (const track of tracks) await suggestRoomTrack(track, before);
      notify('Отправлено в комнату: ' + tracks.length);
    } catch (error) { notify(error.message || String(error)); }
    return;
  }
  editQueue('Добавление в начало очереди', () => queue.prependUpcoming(tracks));
  listeningRoom?.noteAdded(tracks.length === 1 ? tracks[0].title : 'Треков: ' + tracks.length);
  updateTransport();
  renderQueue();
  saveQueueState();
  notify('В начало очереди: ' + tracks.length);
}

function bindPrependGesture(control, getCollection) {
  function handle(event) {
    if (queueGesture(event) !== 'prepend'
      || event.target.closest('.track-actions, .queue-row-actions')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'click' && event.detail <= 1) {
      clearTimeout(albumClick);
      void prependCollection(getCollection());
    }
  }
  control.addEventListener('click', handle, true);
  control.addEventListener('dblclick', handle, true);
}

function bindTrackLoop(control, getTracks, getCollection = getTracks) {
  bindPrependGesture(control, getCollection);
  bindLoopGesture(control, () => {
    const tracks = getTracks();
    return () => {
      const action = queueActions(tracks, { resolved: true }).find(([label]) => label === 'Добавить в цикл');
      if (action) void action[1]();
      else notify(tracks.length ? 'Нет прав на управление очередью' : 'Нет треков для повтора');
    };
  });
}

function explorerAction(track) {
  return ['Показать в проводнике', () => {
    if (native && !track.roomUrl) void native.core.invoke('reveal_track', { path: track.path }).catch(error => {
      report('Проводник', error);
      notify(String(error));
    });
  }];
}

function openPlaylist(id) {
  rememberPagePosition();
  closeTrackPage();
  libraryMode = 'playlists';
  playlistId = id;
  const playlist = playlists.find(item => item.id === id);
  if (playlist) {
    playlist.opened = Date.now();
    preferences.setItem('user-playlists', JSON.stringify(playlists));
  }
  view = 'playlists';
  if (albumFullscreenOrigin === 'library') showAlbumFullscreen('album');
  selected = selectedGroup = null;
  search.value = '';
  renderLibrary();
  renderMain();
  panel.scrollTop = 0;
  recordPage();
}

function openTrackLocation(track, preferPlayingPlaylist = false) {
  if (!track) return;
  const playlist = playlists.find(item => item.id === (preferPlayingPlaylist ? playingPlaylistId : playlistId) && item.paths.includes(track.path));
  if (playlist && (preferPlayingPlaylist || view === 'playlists')) return openPlaylist(playlist.id);
  const album = albumsByTrack.get(track.path);
  if (album) return openAlbum(album.id);
  const category = Object.keys(videoCategories).find(kind => categoryTracks[kind]?.some(item => item.path === track.path));
  document.querySelector('[data-view="' + browseView(category || 'tracks') + '"]')?.click();
}

function openQueueTrack(track, key) {
  const local = libraryTrackIndex.get(track.path) || localRoomTrack(track);
  const albumTitle = track.album === 'Комната' ? '' : track.album;
  if (key === 'title') {
    const byPath = albumsByTrack.get(local?.path);
    const album = byPath || (albumTitle && albums.find(item => normalize(item.title) === normalize(albumTitle)
      && normalize(item.artist) === normalize(track.albumArtist || track.artist)));
    if (album) return openAlbum(album.id);
    if (local) return openTrackLocation(local);
  } else {
    const id = artistsFor(local || track)[0]?.id || artistKey(track.artist || '');
    const canonical = artistGroupAliases.get(id) || id;
    if (groupTracks().some(group => group.id === canonical)) return openArtist(canonical);
  }
  search.value = key === 'title' ? albumTitle || track.title : track.artist || '';
  search.dispatchEvent(new Event('input', { bubbles: true }));
}

function queueTrackLinks(track, artist, replay) {
  return [['title', track.title], ['artist', artist || 'Неизвестный исполнитель']].map(([key, text]) => {
    const link = button('text-link copy-name queue-link', '', event => {
      if (event.ctrlKey || event.shiftKey) return;
      if (replay && event.detail === 2) {
        clearTimeout(timer);
        return replay(event);
      }
      const selectedText = link.ownerDocument.getSelection();
      if (selectedText && !selectedText.isCollapsed && selectedText.containsNode(link, true)) return;
      if (replay && event.detail === 1) {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (link.isConnected) openQueueTrack(track, key);
        }, 300);
      } else openQueueTrack(track, key);
    });
    let timer;
    link.dataset.queueLink = key;
    link.append(node(key === 'title' ? 'strong' : 'small', '', text));
    return link;
  });
}

byId('playlist-dialog').addEventListener('close', event => {
  if (event.target.returnValue !== 'save' || !playlistDraft) return;
  const { paths, add, rename } = playlistDraft;
  const name = byId('playlist-name').value.trim();
  if (!add && !name) return;
  const playlist = rename || (add ? playlists.find(item => item.id === byId('playlist-target').value)
    : { id: crypto.randomUUID(), name, paths: [], created: Date.now() });
  if (!playlist) return;
  playlist.paths = [...new Set([...playlist.paths, ...paths])];
  if (rename) playlist.name = name;
  else if (!add) playlists.push(playlist);
  saveLibraryEdit('user-playlists', playlists, rename ? 'Переименование плейлиста' : add ? 'Добавление в плейлист' : 'Создание плейлиста');
  openPlaylist(playlist.id);
});

byId('library-playlists').addEventListener('click', () => {
  const changed = libraryMode !== 'playlists';
  openPlaylist(playlistId);
  if (changed) animateScale(byId('library-list'));
});
function setupLibraryCoverHover(list) {
  let frame;
  let previous = new Set();
  function clear() {
    cancelAnimationFrame(frame);
    frame = null;
    for (const card of previous) card.style.removeProperty('--cover-motion');
    previous.clear();
  }

  function update(x, y) {
    frame = null;
    const doc = list.ownerDocument;
    const win = doc.defaultView;
    const grid = win.getComputedStyle(list);
    const gapX = parseFloat(grid.columnGap) || 0;
    const gapY = parseFloat(grid.rowGap) || 0;
    const cardAt = (px, py) => doc.elementFromPoint(px, py)?.closest('[data-album]');
    const sample = cardAt(x, y) || cardAt(x - gapX - 1, y - gapY - 1)
      || cardAt(x + gapX + 1, y + gapY + 1);
    if (!sample || sample.parentElement !== list) return clear();
    const bounds = sample.getBoundingClientRect();
    const stepX = bounds.width + gapX;
    const stepY = bounds.height + gapY;
    const area = list.getBoundingClientRect();
    const next = new Map();
    // Hit-test fixed buttons, including when the sidebar adds columns on hover.
    for (let row = -2; row <= 2; row++) {
      for (let col = -2; col <= 2; col++) {
        const px = bounds.left + bounds.width / 2 + col * stepX;
        const py = bounds.top + bounds.height / 2 + row * stepY;
        if (px < area.left || px >= area.right || py < area.top || py >= area.bottom) continue;
        const card = cardAt(px, py);
        if (!card || card.parentElement !== list || next.has(card)) continue;
        const rect = card.getBoundingClientRect();
        const dx = (rect.left + rect.width / 2 - x) / stepX;
        const dy = (rect.top + rect.height / 2 - y) / stepY;
        const distance = Math.hypot(dx, dy);
        if (distance >= 1.85) continue;
        const focus = Math.exp(-3.6 * distance ** 2);
        const ring = Math.sin(Math.PI * distance / 1.85) ** 2;
        const scale = 1 + .095 * focus - .062 * ring;
        const shift = 2.8 * ring;
        next.set(card, 'translate(' + dx * shift + '%, ' + dy * shift + '%) scale(' + scale + ')');
      }
    }
    for (const card of previous) if (!next.has(card)) card.style.removeProperty('--cover-motion');
    for (const [card, transform] of next) card.style.setProperty('--cover-motion', transform);
    previous = new Set(next.keys());
  }

  list.addEventListener('pointermove', event => {
    if (event.buttons || event.pointerType !== 'mouse' || !motionEnabled()
        || list.matches('.playlist-list, [data-view="compact"], [data-view="list"]')) return clear();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => update(event.clientX, event.clientY));
  });
  for (const event of ['pointerleave', 'pointerdown', 'scroll']) list.addEventListener(event, clear, { passive: true });
  window.addEventListener('player-motion-change', clear);
}

function showScrollbarOnHover(area, surface = area) {
  let timer;
  surface.addEventListener('pointerenter', () => {
    clearTimeout(timer);
    area.dataset.scrollbarVisible = '';
  });
  surface.addEventListener('pointerleave', () => {
    timer = setTimeout(() => { delete area.dataset.scrollbarVisible; }, 1500);
  });
}
const libraryList = byId('library-list');
setupLibraryCoverHover(libraryList);
showScrollbarOnHover(libraryList, libraryList.closest('.library'));
showScrollbarOnHover(panel, panel.closest('.main-shell'));
showScrollbarOnHover(byId('queue-content').closest('.now-panel'));

const libraryReleaseModes = ['albums', 'eps', 'singles'];
function collectionArtist(album) {
  if (!album?.collection || !album.artist) return null;
  const key = artistKey(album.artist);
  return groupTracks().find(group => group.id === (artistGroupAliases.get(key) || key));
}
function releaseMode(album) {
  const size = albumVisibleTracks(album).length;
  return size === 1 ? 'singles' : size <= 3 ? 'eps' : 'albums';
}
function libraryReleases(mode = libraryMode, combine = combineLibraryReleases.checked) {
  return sortedAlbums(libraryReleaseOrder(mode), pinOrderEnabled(libraryLayoutKey('pins-first', mode))).filter(album => {
    const release = releaseMode(album);
    return !collectionArtist(album) && (release === mode || (mode === 'albums' && combine && release === 'eps'));
  });
}
function chooseCollection(items) {
  return items[queue.shuffle ? Math.floor(Math.random() * items.length) : 0];
}
for (const mode of libraryReleaseModes) {
  const tab = byId('library-' + mode);
  tab.addEventListener('click', () => {
    if (libraryMode === mode) return;
    libraryMode = mode;
    openAlbum(null);
    renderLibrary();
    byId('library-list').scrollTop = 0;
    byId('library-list').scrollLeft = 0;
    animateScale(byId('library-list'));
  });
  tab.addEventListener('dblclick', () => {
    const album = chooseCollection(libraryReleases(mode));
    if (!album) return;
    openAlbum(album.id);
    playSelection(currentCollectionTracks());
  });
  bindQueueMenu(tab, () => libraryReleases(mode).flatMap(albumVisibleTracks),
    mode === 'singles' ? undefined : () => [
      groupingAction(combineLibraryReleases, 'Объединить альбомы и EP', 'Разделить альбомы и EP'),
    ]);
}
bindQueueMenu(byId('library-playlists'), () => visibleLibraryTracks(playlists.flatMap(playlistTracks)));
byId('library-playlists').addEventListener('dblclick', () => {
  const library = byId('library-list');
  const playable = new Set(playlists.filter(playlist => playlistTracks(playlist).length).map(playlist => playlist.id));
  const visible = [...library.querySelectorAll('[data-playlist]')].map(entry => entry.dataset.playlist).filter(id => playable.has(id));
  const id = chooseCollection(visible);
  if (!id) return;
  openPlaylist(id);
  playSelection(currentCollectionTracks());
});
byId('library-list').addEventListener('contextmenu', event => {
  if (!event.defaultPrevented) openContext(event, byId('library-list'), playlistActions([]));
});
for (const id of ['cover-viewer', 'settings-dialog', 'stats-dialog', 'room-dialog', 'discord-channel-dialog', 'recap-dialog']) {
  const dialog = byId(id);
  let pressedBackdrop = false;
  const hitsBackdrop = event => {
    if (event.target !== dialog) return false;
    if (id === 'cover-viewer') return true;
    const bounds = dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX >= bounds.right
      || event.clientY < bounds.top || event.clientY >= bounds.bottom;
  };
  dialog.addEventListener('pointerdown', event => {
    if (event.isPrimary) pressedBackdrop = event.button === 0 && hitsBackdrop(event);
  });
  dialog.addEventListener('pointerup', event => {
    if (event.isPrimary) pressedBackdrop &&= event.button === 0 && hitsBackdrop(event);
  });
  dialog.addEventListener('pointercancel', () => { pressedBackdrop = false; });
  dialog.addEventListener('click', event => {
    const dismiss = pressedBackdrop && event.button === 0 && event.detail > 0 && hitsBackdrop(event);
    pressedBackdrop = false;
    if (dismiss) dialog.close();
  });
}
function setArtistMenuOpen(menu, open) {
  menu.hidden = !open;
  menu.parentElement.querySelector('button').setAttribute('aria-expanded', String(open));
}
document.addEventListener('pointerdown', event => {
  for (const menu of document.querySelectorAll('.artist-catalog-controls > .library-layout-menu:not([hidden])')) {
    if (!menu.parentElement.contains(event.target)) setArtistMenuOpen(menu, false);
  }
});
const coverViewer = byId('cover-viewer');
const coverPreview = byId('cover-preview');
const coverSurface = byId('cover-surface');
coverSurface.addEventListener('pointermove', event => {
  if (!motionEnabled() || event.pointerType === 'touch') return;
  const bounds = coverSurface.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const offset = (position, start, size) => Math.max(-0.5, Math.min(0.5, (position - start) / size - 0.5));
  const x = offset(event.clientX, bounds.left, bounds.width);
  const y = offset(event.clientY, bounds.top, bounds.height);
  coverPreview.style.transform = 'perspective(1000px) rotateX(' + (-y * 14) + 'deg) rotateY(' + (x * 14) + 'deg)';
});
const resetCoverTilt = () => { coverPreview.style.transform = ''; };
coverSurface.addEventListener('pointerleave', resetCoverTilt);
window.addEventListener('player-motion-change', resetCoverTilt);
coverSurface.addEventListener('pointercancel', resetCoverTilt);
coverViewer.addEventListener('close', () => { resetCoverTilt(); if (!coverViewer.open) clearCoverFrame(); });
document.addEventListener('pointerdown', event => {
  if (!byId('album-context').contains(event.target)) closeAlbumContext();
});

let folderStorage;
let folderStorageRequest = 0;
function formatFileSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = 0;
  while (bytes >= 1000 && size < units.length - 1) { bytes /= 1000; size++; }
  return new Intl.NumberFormat('ru', { maximumFractionDigits: size < 2 ? 0 : 1 }).format(bytes) + ' ' + units[size];
}
function storageTrackSummary(info, showFolderSize = false) {
  const mediaSize = formatFileSize(info.mediaBytes);
  const folderSize = showFolderSize ? formatFileSize(info.bytes) : mediaSize;
  const size = folderSize === mediaSize ? mediaSize : `${mediaSize} медиа · ${folderSize} папка`;
  return `${trackCountLabel(info.tracks)} · ${statsDuration(info.seconds)} · ${size}`;
}
async function refreshFolderStorage() {
  if (!native) return;
  const request = ++folderStorageRequest;
  const paths = [...roots];
  const summary = byId('library-storage-summary');
  summary.textContent = 'Считаю размер и длительность…';
  try {
    const result = await native.core.invoke('library_storage', { roots: paths, downloads: roomDownloadRoot || null });
    if (request !== folderStorageRequest) return;
    folderStorage = new Map(paths.map((path, index) => [folderKey(path), result.folders[index]]));
    summary.replaceChildren(node('p', '', 'Всего · ' + storageTrackSummary(result.total)));
    if (result.downloads.available) summary.append(node('p', '', 'Скачано из комнат · ' + storageTrackSummary(result.downloads)));
    renderFolders();
  } catch {
    if (request === folderStorageRequest) summary.textContent = 'Не удалось подсчитать размер медиатеки.';
  }
}

function renderFolders() {
  const folders = byId('folder-list');
  folders.hidden = roots.length === 0;
  folders.replaceChildren(...roots.map(path => {
    const row = node('li', 'folder-entry');
    const key = folderKey(path);
    const kind = videoCategories[folderKinds[key]] || 'Музыка';
    const name = path.split(/[\\/]/).filter(Boolean).at(-1) || path;
    const symbol = iconButton('folder', 'Открыть в Проводнике: ' + name, () => {
      native?.core.invoke('open_library_folder', { path })
        .catch(error => notify('Не удалось открыть папку: ' + error));
    });
    const label = node('div', 'folder-info');
    const heading = node('div', 'folder-heading');
    heading.title = path;
    heading.append(node('strong', 'folder-name', name), node('small', '', kind));
    label.append(heading);
    const info = folderStorage?.get(key);
    if (info?.available) {
      const details = node('small', 'folder-storage', storageTrackSummary(info, true));
      details.title = `Медиафайлы ${ruNumber.format(info.mediaBytes)} Б · Папка ${ruNumber.format(info.bytes)} Б`;
      label.append(details);
    }
    const remove = button('icon-button', '', () => updateFolders(roots.filter(root => root !== path)));
    remove.innerHTML = icon('close');
    remove.setAttribute('aria-label', 'Отключить папку ' + name);
    row.append(symbol, label, remove);
    return row;
  }));
}

function renderLibrary() {
  const list = byId('library-list');
  for (const cover of list.querySelectorAll('.art')) clipFrameObserver.unobserve(cover);
  if (combineLibraryReleases.checked && libraryMode === 'eps') libraryMode = 'albums';
  const pinsFirst = pinOrderEnabled(libraryLayoutKey('pins-first'));
  syncPinOrderButton('library-show-pins', pinsFirst);
  byId('library-eps').hidden = combineLibraryReleases.checked;
  byId('library-albums').textContent = combineLibraryReleases.checked ? 'Альбомы и EP' : 'Альбомы';
  byId('library-layout-menu').querySelector('.library-release-options').hidden = libraryMode === 'playlists';
  const showingPlaylists = libraryMode === 'playlists';
  syncLibraryOrder();
  syncLibraryLayout();
  list.classList.toggle('playlist-list', showingPlaylists);
  byId('library-playlists').setAttribute('aria-pressed', String(showingPlaylists));
  for (const mode of libraryReleaseModes) byId('library-' + mode).setAttribute('aria-pressed', String(libraryMode === mode));
  byId('library-count').textContent = showingPlaylists ? playlists.length : albums.length;
  if (showingPlaylists) {
    const items = playlists.map((playlist, index) => {
      const tracks = playlistTracks(playlist);
      const artists = new Map();
      for (const track of tracks) {
        if (track.primaryArtist) artists.set(track.primaryArtist, (artists.get(track.primaryArtist) || 0) + 1);
      }
      const artist = [...artists].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]))[0]?.[0] || '';
      return {
        playlist, index, artist, tracks, cover: tracks.find(track => track.cover)?.cover,
        year: tracks.reduce((year, track) => Math.max(year, Number(track.year) || 0), 0),
      };
    });
    items.sort((a, b) => {
      if (pinsFirst && Boolean(a.playlist.pinned) !== Boolean(b.playlist.pinned)) return a.playlist.pinned ? -1 : 1;
      const name = () => collator.compare(a.playlist.name, b.playlist.name);
      if (playlistOrder === 'recent') return (b.playlist.opened || 0) - (a.playlist.opened || 0) || name();
      if (playlistOrder === 'added') return (b.playlist.created || 0) - (a.playlist.created || 0) || b.index - a.index;
      if (playlistOrder === 'artist') return collator.compare(a.artist, b.artist) || name();
      if (playlistOrder === 'year') return b.year - a.year || name();
      return name();
    });
    const entries = items.map(({ playlist, artist, cover, tracks }) => {
      const key = 'playlist:' + playlist.id;
      const entry = button('library-album' + (playlist.id === playlistId ? ' active' : ''), '', event => {
        clearTimeout(albumClick);
        if (event.ctrlKey || event.shiftKey) {
          selectItem(event, list, key, items.map(item => 'playlist:' + item.playlist.id));
          return;
        }
        if (selectionScope === list) {
          selection.clear();
          selectionAnchor = selectionScope = null;
          refreshSelection();
        }
        if (event.detail === 2) {
          openPlaylist(playlist.id);
          playSelection(currentCollectionTracks());
        } else if (event.detail === 1) {
          albumClick = setTimeout(() => openPlaylist(playlist.id), 500);
        } else if (!event.detail) openPlaylist(playlist.id);
      });
      entry.dataset.playlist = playlist.id;
      entry.dataset.pinned = String(Boolean(playlist.pinned && pinsFirst));
      entry.dataset.selectionKey = key;
      entry.dataset.selected = String(selection.has(key));
      entry.setAttribute('aria-current', String(playlist.id === playlistId));
      entry.setAttribute('aria-label', playlist.name);
      entry.title = playlist.name;
      const picked = () => items.filter(item => selection.has('playlist:' + item.playlist.id));
      queueDragSource(entry, () => selection.has(key) ? picked().flatMap(item => item.tracks) : tracks,
        () => (selection.has(key) ? picked() : [{ tracks }]).flatMap(item => orderedCollection(item.tracks, 'playlists')));
      entry.addEventListener('contextmenu', event => {
        const group = selection.has(key) ? picked() : [];
        const actions = group.length > 1 ? [...queueActions(group.flatMap(item => item.tracks)), ['Удалить плейлисты', () => deletePlaylists(group.map(item => item.playlist))]] : managePlaylist(playlist);
        openContext(event, entry, actions);
      });
      const labels = node('span', 'list-text');
      labels.append(node('strong', '', playlist.name), node('small', '', artist));
      entry.append(playlistArtwork(playlist, cover), labels);
      if (playlist.pinned) {
        const badge = node('span', 'album-pin-badge');
        badge.innerHTML = icon('pin');
        badge.title = 'Закреплённый плейлист';
        entry.append(badge);
      }
      return entry;
    });
    entries.push(button('playlist-entry', '+ Создать плейлист', () => editPlaylist()));
    list.replaceChildren(...entries);
    flowFullscreenLibrary();
    return;
  }
  const releases = libraryReleases();
  byId('library-count').textContent = releases.length;
  if (!releases.length) {
    list.replaceChildren(node('p', 'library-empty', scanning ? 'Читаю папки…' : 'В этом разделе пока ничего нет.'));
    return;
  }
  const entries = document.createDocumentFragment();
  for (const album of releases) {
    const entry = albumButton('library-album' + (selected === album.id ? ' active' : ''), album, true);
    entry.title = [album.title, album.artist].filter(Boolean).join(' — ');
    entry.setAttribute('aria-label', entry.title);
    const labels = node('span', 'list-text');
    labels.append(node('strong', '', album.title), node('small', '', album.artist || 'Неизвестный исполнитель'));
    entry.append(albumArtwork(album), labels);
    entries.append(entry);
  }
  list.replaceChildren(entries);
  flowFullscreenLibrary();
}

const clipFrames = new Map();
const pendingClipFrames = new WeakMap();
const clipFrameQueue = new Set();
let clipFrameScrollAt = -Infinity;
let clipFrameResume;
document.addEventListener('scroll', event => {
  if (event.target instanceof Element && event.target.closest('.workspace')) clipFrameScrollAt = performance.now();
}, { capture: true, passive: true });
let activeClipFrames = 0;
const clipFrameObserver = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting) clipFrameQueue.add(target);
    else clipFrameQueue.delete(target);
  }
  loadClipFrames();
});

function showClipFrame(cover, src) {
  const image = node('img');
  image.alt = '';
  image.draggable = false;
  image.src = src;
  cover.replaceChildren(image);
}

function clipArtwork(track, name, extra = '', coverPath = track.cover) {
  const cover = artwork(coverPath, name || track.title || '', extra);
  if (track.roomCover) showClipFrame(cover, track.roomCover);
  const clip = track.clip || track;
  if (clip.video && native && !track.roomCover && !track.roomUrl && !track.personalCover) {
    const cached = clipFrames.get(clip.path);
    if (cached) showClipFrame(cover, cached);
    else {
      pendingClipFrames.set(cover, clip.path);
      clipFrameObserver.observe(cover);
    }
  }
  return cover;
}

function cacheClipFrame(path, video) {
  if (clipFrames.has(path)) return clipFrames.get(path);
  if (!video.videoWidth || video.readyState < 2) return null;
  try {
    const frame = node('canvas');
    frame.width = 96;
    frame.height = Math.max(1, Math.round(96 * video.videoHeight / video.videoWidth));
    frame.getContext('2d').drawImage(video, 0, 0, frame.width, frame.height);
    const src = frame.toDataURL('image/jpeg', 0.8);
    if (clipFrames.size >= 300) clipFrames.delete(clipFrames.keys().next().value);
    clipFrames.set(path, src);
    return src;
  } catch {
    return null;
  }
}

function loadClipFrames() {
  if (!clipFrameQueue.size || activeClipFrames >= 2) return;
  const delay = 110 - (performance.now() - clipFrameScrollAt);
  if (delay > 0) {
    clearTimeout(clipFrameResume);
    clipFrameResume = setTimeout(loadClipFrames, delay + 1);
    return;
  }
  for (const cover of clipFrameQueue) {
    if (activeClipFrames >= 2) break;
    clipFrameQueue.delete(cover);
    clipFrameObserver.unobserve(cover);
    if (!cover.isConnected) continue;
    const path = pendingClipFrames.get(cover);
    const cached = clipFrames.get(path);
    if (cached) {
      showClipFrame(cover, cached);
      continue;
    }
    activeClipFrames++;
    const preview = node('video');
    preview.muted = true;
    preview.preload = 'auto';
    preview.crossOrigin = 'anonymous';
    let done = false;
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      preview.removeAttribute('src');
      preview.load();
      activeClipFrames--;
      loadClipFrames();
    }
    function capture() {
      if (done || !preview.videoWidth) return;
      const src = cacheClipFrame(path, preview);
      if (src && cover.isConnected) showClipFrame(cover, src);
      finish();
    }
    const timeout = setTimeout(finish, 7000);
    preview.addEventListener('error', async () => {
      if (done) return;
      clearTimeout(timeout);
      try {
        const url = mediaUrl(await native.core.invoke('video_thumbnail', { path }));
        if (clipFrames.size >= 300) clipFrames.delete(clipFrames.keys().next().value);
        clipFrames.set(path, url);
        if (cover.isConnected) showClipFrame(cover, url);
      } catch {} finally { finish(); }
    }, { once: true });
    preview.addEventListener('loadedmetadata', () => {
      preview.currentTime = Number.isFinite(preview.duration) ? Math.min(8, preview.duration * 0.15) : 0;
    }, { once: true });
    preview.addEventListener('loadeddata', () => { if (!preview.seeking) capture(); }, { once: true });
    preview.addEventListener('seeked', capture, { once: true });
    preview.src = mediaUrl(path);
  }
}

const trackLoadObserver = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) if (isIntersecting && target.isConnected) target.click();
}, { rootMargin: '200px' });

function isTrackPlayClick(event) {
  return !event.ctrlKey && !event.shiftKey && !event.altKey && (event.detail === 0 || event.detail === 2);
}

function orderedCollection(tracks, category) {
  const key = category === 'albums' ? 'albumTrackOrder' : 'playlistTrackOrder';
  return sortTracks(tracks, savedSort(key) || 'original', pinOrderEnabled(browsePinKey(category)));
}

function trackList(tracks, { fromSearch = false, getCollection, pageSize = 150, moreLabel = 'Показать ещё', autoLoad = false } = {}) {
  const list = node('div', 'track-list');
  const pinsFirst = pinOrderEnabled(browsePinKey());
  const columns = trackColumns.get(tracks);
  if (columns) {
    list.dataset.sortKey = columns.key;
    const wrapper = node('div', 'track-item track-columns-item');
    const header = node('div', 'track-row track-columns with-cover');
    for (const [key, label, style] of [['number', '№', 'index'], ['title', 'Название', 'column-title'], ['duration', 'Время', 'length']]) {
      const descending = columns.order === key + '-desc';
      const ascending = columns.order === key + '-asc';
      const control = button(style, label + (ascending ? ' ↑' : descending ? ' ↓' : ''), () => {
        preferences.setItem(columns.key, key + (ascending ? '-desc' : '-asc'));
        renderTrackSort();
        const updated = [...byId('browse-content').querySelectorAll('.track-list')].find(item => item.dataset.sortKey === columns.key)?.querySelector('.track-columns .' + style);
        if (updated) animatePage(updated);
      });
      control.setAttribute('aria-label', label + (ascending ? ', по возрастанию' : descending ? ', по убыванию' : ', сортировать'));
      header.append(control);
    }
    wrapper.append(header, node('div', 'track-columns-spacer'));
    list.append(wrapper);
  }
  function rowFor(track, i) {
    const item = node('div', 'track-item');
    const key = 'track:' + track.path;
    item.dataset.selectionKey = key;
    item.dataset.selected = String(selection.has(key));
    item.addEventListener('click', event => { if (!event.ctrlKey) clearCentralSelection(); }, true);
    item.addEventListener('contextmenu', event => {
      const picked = selection.has(key) ? tracks.filter(item => selection.has('track:' + item.path)) : [track];
      const paths = picked.map(item => item.path);
      const actions = [...queueActions(picked, { resolved: true }), ...playlistActions(paths)];
      if (!track.roomUrl) {
        if (picked.length === 1) actions.push(aliasAction('track', track), personalAction('track', track));
        actions.push(trackPinAction(paths), explorerAction(track), ...fileActions(picked));
        const list = view === 'playlists' && !search.value && playlists.find(p => p.id === playlistId);
        if (list) actions.push(['Убрать из плейлиста', () => fileDialog('Убрать из «' + list.name + '»?', 'Выбрано треков — ' + paths.length + '. Файлы останутся на диске.', 'Убрать', () => {
          list.paths = list.paths.filter(path => !paths.includes(libraryTrackIndex.get(path)?.duplicateBestPath || path));
          saveLibraryEdit('user-playlists', playlists, 'Удаление из плейлиста');
          renderLibrary();
          renderMain();
        })]);
      }
      openContext(event, item, actions);
    });
    const openLocation = () => {
      if (!fromSearch) return openTrackLocation(track);
      rememberEntity('track', track);
      revealSearchTrack(track);
    };
    const playRow = () => {
      if (fromSearch && native && !listeningRoom?.isGuest()) rememberEntity('track', track);
      if (active?.path !== track.path) startQueue(track, tracks);
      else if (media.paused) togglePlayback();
    };
    const row = node('div', 'track-row');
    row.addEventListener('dblclick', event => {
      if (!event.target.closest('button') && isTrackPlayClick(event)) playRow();
    });
    row.dataset.track = track.path;
    const title = node('span', 'list-text');
    const detail = labelFor(track);
    let openLocationTimer;
    const trackLink = button('text-link', '', event => {
      clearTimeout(openLocationTimer);
      if (event.ctrlKey || event.shiftKey || event.altKey) return;
      if (event.detail === 2) playRow();
      else if (event.detail === 0) openLocation();
      else if (event.detail === 1) openLocationTimer = setTimeout(() => {
        if (trackLink.isConnected) openLocation();
      }, 500);
    });
    trackLink.append(node('strong', '', track.title));
    const credits = node('span', 'track-artist-links');
    for (const { id, title: name } of artistsFor(track)) {
      const artistLink = button('text-link copy-name', '', () => {
        if (fromSearch) rememberEntity('artist', { id, title: name });
        openArtist(id);
      });
      artistLink.append(node('small', '', name));
      credits.append(artistLink);
    }
    if (!credits.childElementCount) credits.append(node('small', '', detail));
    const trackName = node('span', 'track-name');
    trackName.append(trackLink);
    if (pinsFirst && pinnedTracks.has(folderKey(track.path))) {
      const badge = node('span', 'track-pin-badge');
      badge.innerHTML = icon('pin');
      badge.title = 'Закреплённый трек';
      trackName.append(badge);
    }
    const secondary = node('span', 'track-secondary');
    secondary.append(credits);
    if (/\.flac$/iu.test(track.roomUrl ? track.extension || '' : track.path)) {
      const format = node('span', 'track-format-badge', 'FLAC');
      format.title = 'Формат файла · FLAC';
      secondary.append(format);
    }
    title.append(trackName, secondary);
    const mark = node('span');
    if (track.video || track.clip) {
      mark.innerHTML = icon('video');
      mark.title = 'Есть клип';
    }
    const play = button('index', String(columns?.numbers.get(track) ?? (i + 1)), event => {
      if (isTrackPlayClick(event)) playRow();
    });
    play.title = 'Воспроизвести: ' + track.title;
    play.setAttribute('aria-label', play.title);
    row.append(play);
    row.classList.add('with-cover');
    row.append(clipArtwork(track, track.album || track.title, 'track-cover'));
    row.append(title, mark, node('span', 'length', track.duration ? clock(track.duration) : '—'));
    const actions = node('div', 'track-actions');
    actions.append(
      iconButton('playNext', 'Играть следующим: ' + track.title, () => enqueue(track, true)),
      iconButton('plus', 'Добавить в очередь: ' + track.title, () => enqueue(track)),
    );
    item.append(row, actions);
    queueDragSource(item, () => selection.has(item.dataset.selectionKey)
      ? tracks.filter(track => selection.has('track:' + track.path)) : [track], () => {
        if (getCollection) return getCollection();
        const album = albumsByTrack.get(track.path);
        return album ? orderedCollection(albumVisibleTracks(album), 'albums') : [track];
      });
    return item;
  }
  let first = 0, rendered = 0;
  const more = button('more-button', moreLabel, appendBatch);
  const earlier = button('more-button', 'Показать предыдущие', () => prependBatch());
  if (autoLoad) more.dataset.moreTracks = '';
  function rowsBetween(start, end) {
    const rows = document.createDocumentFragment();
    for (let i = start; i < end; i++) rows.append(rowFor(tracks[i], i));
    return rows;
  }
  function prependBatch() {
    const start = Math.max(0, first - pageSize);
    const anchor = earlier.nextElementSibling;
    const top = anchor?.getBoundingClientRect().top;
    earlier.after(rowsBetween(start, first));
    first = start;
    if (!first) earlier.remove();
    if (top !== undefined && list.isConnected) panel.scrollTop += anchor.getBoundingClientRect().top - top;
    if (list.isConnected) markCurrentRow();
  }
  function appendBatch() {
    more.remove();
    const end = Math.min(rendered + pageSize, tracks.length);
    list.append(rowsBetween(rendered, end));
    rendered = end;
    if (rendered < tracks.length) {
      list.append(more);
      if (autoLoad) trackLoadObserver.observe(more);
    } else if (autoLoad) trackLoadObserver.unobserve(more);
    if (list.isConnected) markCurrentRow();
  }
  list.addEventListener('reveal-track', event => {
    const index = tracks.findIndex(track => track.path === event.detail);
    if (index < 0 || (index >= first && index < rendered)) return;
    if (index < first - pageSize || index >= rendered + pageSize) {
      // Jump directly to the target batch. Never build thousands of rows during navigation.
      for (const child of [...list.children]) if (!child.classList.contains('track-columns-item')) child.remove();
      first = rendered = Math.floor(index / pageSize) * pageSize;
      if (first) list.append(earlier);
    }
    while (index < first) prependBatch();
    while (index >= rendered) appendBatch();
  });
  appendBatch();
  return list;
}

async function roomThumbnail(track) {
  const source = track.clip || track;
  const cached = clipFrames.get(source.path);
  const cover = cached || (track.cover || source.cover ? mediaUrl(track.cover || source.cover) : null);
  if (!cover && !source.video) return null;
  const image = node(cover ? 'img' : 'video');
  image.crossOrigin = 'anonymous';
  if (!cover) { image.preload = 'auto'; image.muted = true; }
  try {
    const ready = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 3000);
      const done = value => { clearTimeout(timer); resolve(value); };
      image.addEventListener(cover ? 'load' : 'loadeddata', () => done(true), { once: true });
      image.addEventListener('error', () => done(false), { once: true });
      image.src = cover || mediaUrl(source.path);
    });
    if (!ready) return null;
    const canvas = node('canvas');
    canvas.width = 48;
    canvas.height = 48;
    canvas.getContext('2d').drawImage(image, 0, 0, 48, 48);
    const thumb = canvas.toDataURL('image/jpeg', .56);
    return thumb.length <= 2800 ? thumb : null;
  } catch { return null; }
  finally { image.removeAttribute('src'); if (!cover) image.load(); }
}
const roomThumbnails = new Map();
let pendingRoomThumbs = 0;
function hostedThumbnail(track, index) {
  const source = track.clip || track;
  if (index >= 96 || !source.video || track.roomUrl) return undefined;
  const cached = clipFrames.get(source.path) || roomThumbnails.get(source.path);
  if (cached !== undefined) return cached || undefined;
  if (pendingRoomThumbs < 2) {
    pendingRoomThumbs++;
    roomThumbnails.set(source.path, null);
    void roomThumbnail(track).then(thumb => {
      roomThumbnails.set(source.path, thumb);
      if (roomThumbnails.size > 256) roomThumbnails.delete(roomThumbnails.keys().next().value);
    }).finally(() => pendingRoomThumbs--);
  }
}
async function suggestRoomTrack(track, before, previous, batch) {
  const source = track.clip || track;
  const album = albumsByTrack.get(track.path);
  const artist = labelFor(track);
  const coverPath = track.cover || source.cover;
  const coverMime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' }[coverPath?.split('.').at(-1).toLowerCase()];
  return listeningRoom.suggest({ title: track.title, artist, album: album?.title || track.album,
    albumArtist: album?.artist || track.albumArtist || artist, path: source.path, duration: source.duration, video: source.video,
    coverPath: coverMime ? coverPath : null, coverUrl: coverMime ? mediaUrl(coverPath) : null, coverMime, before, previous, batch,
    thumb: clipFrames.get(source.path) || roomThumbnails.get(source.path), makeThumbnail: () => roomThumbnail(track) });
}

function queueActions(tracks, { resolved = false } = {}) {
  if (!tracks.length) return [];
  const actions = [['Добавить в очередь', async () => {
    const items = resolved ? tracks : visibleLibraryTracks(tracks);
    if (listeningRoom?.isGuest()) {
      try { for (const track of items) notify(await suggestRoomTrack(track)); }
      catch (error) { notify(error.message || String(error)); }
      return;
    }
    editQueue('Добавление в очередь', () => queue.insert(items));
    listeningRoom?.noteAdded(items.length === 1 ? items[0].title : 'Треков: ' + items.length);
    updateTransport();
    renderQueue();
    notify('Добавлено в очередь: ' + items.length);
  }]];
  if (!listeningRoom?.isGuest() || listeningRoom.canLoopFiles()) {
    actions.push(['Добавить в цикл', async () => {
      const items = resolved ? tracks : visibleLibraryTracks(tracks);
      if (!listeningRoom?.isGuest()) return loopTracks(items);
      try { await listeningRoom.loopFiles(items, suggestRoomTrack); }
      catch (error) { notify(error.message || String(error)); }
    }]);
  }
  return actions;
}

function groupingAction(input, together, apart) {
  return [input.checked ? apart : together, () => input.click()];
}

function bindQueueMenu(control, getTracks, extraActions) {
  control.addEventListener('contextmenu', event => {
    if (event.defaultPrevented || event.target.closest('.library-layout-menu')) return;
    const actions = [...queueActions(getTracks(), { resolved: true }), ...(extraActions?.() || [])];
    if (actions.length) openContext(event, control, actions);
  });
}

function enqueue(track, next = false) {
  if (listeningRoom?.isGuest()) {
    void suggestRoomTrack(track).then(notify).catch(error => notify(error.message));
    return;
  }
  editQueue('Добавление трека', () => queue.add(track, next));
  if (!track.proposal) listeningRoom?.noteAdded(track.title);
  updateTransport();
  renderQueue();
  notify((next ? 'Следующим: ' : 'В очереди: ') + track.title);
}

function canStartQueueDrag(control, event) {
  if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.target.closest('.track-actions')) return false;
  if (event.altKey) return true;
  if (control.matches('#library-list > [data-album][data-pinned=true][data-selected=true]')) return false;
  return true;
}

let activeQueuePreview;

function beginQueueDrag(control, tracks) {
  if (!tracks.length) return null;
  clearTimeout(albumClick);
  const track = tracks[0];
  const title = control.dataset.queueTitle || (control.dataset.album ? control.querySelector('strong')?.textContent || control.title : track.title);
  const preview = node('div', 'queue-drag-preview');
  const sourceFrame = control.querySelector('.track-cover img[src^="data:image/"]');
  const cover = sourceFrame ? artwork(null, title) : clipArtwork(track, title);
  if (sourceFrame) showClipFrame(cover, sourceFrame.src);
  preview.append(cover, node('strong', '', title));
  if (tracks.length > 1) preview.append(node('small', '', String(tracks.length)));
  control.ownerDocument.body.append(preview);

  const content = byId('queue-content');
  const queuePreview = queueInsertPreview(content, tracks, item => {
    const row = node('div', 'queue-row queue-preview-row');
    const label = node('div', 'list-text');
    const artist = labelFor(item);
    row.dataset.queueTrack = queueTrackKey(item.title, artist);
    label.append(node('strong', '', item.title), node('small', '', artist));
    row.append(clipArtwork(item, item.album || item.title), label);
    return row;
  });
  activeQueuePreview = queuePreview;
  let opened = false;
  let target;
  let lastPlaylistTarget;
  let playlistHoverTimer;
  let previousLibraryMode;
  let lastEvent;
  let scrollFrame;
  const canDropInPlaylist = tracks.some(track => !track.roomUrl);
  function restoreLibraryMode() {
    if (!previousLibraryMode) return;
    libraryMode = previousLibraryMode;
    renderLibrary();
  }
  function markTarget() {
    const playlistTarget = target?.playlistCard;
    if (lastPlaylistTarget !== playlistTarget) {
      lastPlaylistTarget?.removeAttribute('data-playlist-drop');
      playlistTarget?.setAttribute('data-playlist-drop', '');
      lastPlaylistTarget = playlistTarget;
    }
    if (target?.showRows) queuePreview.show(target.before);
    else if (queuePreview.visible) queuePreview.hide();
  }
  let lastScroll = 0;
  function scroll(now) {
    if (!queuePreview.visible) { scrollFrame = undefined; return; }
    const elapsed = now - lastScroll;
    lastScroll = now;
    if (scrollQueue(content, lastEvent, elapsed)) drag.move(lastEvent);
    scrollFrame = requestAnimationFrame(scroll);
  }
  const drag = {
    move(event) {
      lastEvent = event;
      preview.style.transform = 'translate(' + (event.clientX + 12) + 'px,' + (event.clientY + 12) + 'px)';
      const hit = control.ownerDocument.elementFromPoint(event.clientX, event.clientY);
      target = undefined;
      if (canDropInPlaylist && libraryMode !== 'playlists' && hit?.closest('#library-playlists')) {
        playlistHoverTimer ??= setTimeout(() => {
          previousLibraryMode = libraryMode;
          libraryMode = 'playlists';
          renderLibrary();
        }, 350);
      } else {
        clearTimeout(playlistHoverTimer);
        playlistHoverTimer = undefined;
      }
      const playlistCard = hit?.closest('[data-playlist]');
      if (playlistCard && canDropInPlaylist) {
        const playlist = playlists.find(item => item.id === playlistCard.dataset.playlist);
        if (playlist) target = { playlistCard, playlist };
      }
      const pane = content.closest('.now-panel');
      const overQueue = hit?.closest('.now-panel') === pane;
      const overButton = hit?.closest('#queue-toggle');
      if (!target && document.body.dataset.albumFullscreen !== 'library'
          && (!listeningRoom?.isGuest() || listeningRoom.canControl())) {
        if (overButton || overQueue) {
          if (!queueOpen) {
            queueOpen = true;
            opened = true;
            renderQueue();
          }
          target = { showRows: overQueue };
          if (overQueue) {
            const y = event.clientY - content.getBoundingClientRect().top - content.clientTop;
            const previewTop = queuePreview.group.offsetTop;
            const insidePreview = queuePreview.visible && y >= previewTop && y < previewTop + queuePreview.group.offsetHeight;
            const before = [...content.querySelectorAll(queueRowSelector)].find(row => y < row.offsetTop + row.offsetHeight / 2);
            target.before = insidePreview ? queuePreview.group.dataset.before || undefined : before && queueRowId(before);
            queuePreview.group.dataset.before = target.before || '';
          }
        }
      }
      markTarget();
      if (target?.showRows && scrollFrame === undefined) scrollFrame = requestAnimationFrame(scroll);
    },
    finish(commit) {
      clearTimeout(playlistHoverTimer);
      cancelAnimationFrame(scrollFrame);
      const drop = commit && target;
      target = undefined;
      markTarget();
      activeQueuePreview = undefined;
      for (const art of queuePreview.group.querySelectorAll('.art')) clipFrameObserver.unobserve(art);
      clipFrameObserver.unobserve(cover);
      if (motionEnabled()) {
        const exit = preview.animate([
          { opacity: 1, scale: 1 },
          { opacity: 0, scale: drop ? .84 : .96, translate: drop ? '-8px -6px' : '0 6px' },
        ], { duration: 155, easing: settle, fill: 'forwards' });
        exit.finished.then(() => preview.remove(), () => preview.remove());
      } else preview.remove();
      if (!drop) {
        restoreLibraryMode();
        if (opened) {
          queueOpen = false;
          renderQueue();
        }
        return;
      }
      if (drop.playlist) {
        const playlist = drop.playlist;
        const previous = playlist.paths.length;
        playlist.paths = [...new Set([...playlist.paths, ...tracks.filter(track => !track.roomUrl).map(track => track.path)])];
        saveLibraryEdit('user-playlists', playlists, 'Добавление в плейлист');
        if (opened) { queueOpen = false; renderQueue(); }
        renderLibrary();
        if (view === 'playlists' && playlistId === playlist.id) renderMain();
        notify('Добавлено в плейлист «' + playlist.name + '»: ' + (playlist.paths.length - previous));
        return;
      }
      restoreLibraryMode();
      if (listeningRoom?.isGuest()) {
        void (async () => {
          let failed = 0;
          let lastError;
          for (const track of tracks) {
            try { await suggestRoomTrack(track, drop.before); }
            catch (error) {
              if (!listeningRoom.canControl()) throw error;
              failed++;
              lastError = error;
            }
          }
          const added = tracks.length - failed;
          if (!added) throw lastError;
          notify('Добавлено в очередь: ' + added + (failed ? ' · Не удалось: ' + failed : ''));
        })().catch(error => notify(error.message));
        return;
      }
      const position = queue.entries.findIndex((entry, index) => index > queue.position && String(entry.id) === drop.before);
      editQueue('Перетаскивание в очередь', () => queue.insert(tracks, position < 0 ? undefined : position));
      listeningRoom?.noteAdded(tracks.length === 1 ? tracks[0].title : 'Треков: ' + tracks.length);
      historyOpen = false;
      renderQueue();
      updateTransport();
      notify('Добавлено в очередь: ' + tracks.length);
    },
  };
  return drag;
}

function queueDragSource(control, getTracks, getCollection = getTracks) {
  // Register before the Alt shortcut so a completed drag never adds a second copy.
  let dragging = false;
  control.addEventListener('click', event => {
    if (dragging) suppressDropClick(event);
  }, true);
  bindTrackLoop(control, getTracks, getCollection);
  control.dataset.queueDragSource = '';
  control.addEventListener('pointerdown', event => {
    if (!canStartQueueDrag(control, event)) return;
    const { pointerId, clientX, clientY } = event;
    const doc = control.ownerDocument;
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let drag;
    const finish = (up, commit) => {
      if (up && up.pointerId !== pointerId) return;
      listeners.abort();
      if (!drag) return;
      if (commit) drag.move(up);
      drag.finish(commit);
      setTimeout(() => { dragging = false; }, 0);
    };
    doc.addEventListener('pointermove', move => {
      if (move.pointerId !== pointerId) return;
      if (!(move.buttons & 1)) return finish(move, false);
      if (!drag) {
        if (Math.hypot(move.clientX - clientX, move.clientY - clientY) < 5) return;
        drag = beginQueueDrag(control, getTracks());
        if (!drag) return finish(move, false);
        dragging = true;
      }
      move.preventDefault();
      drag.move(move);
    }, options);
    doc.addEventListener('pointerup', up => finish(up, true), options);
    doc.addEventListener('pointercancel', cancel => finish(cancel, false), options);
    doc.defaultView.addEventListener('blur', () => finish(null, false), options);
  });
  function suppressDropClick(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}

function annotationsFor(track) {
  return annotations.get(normalize(track.path)) || { tags: [], mood: '' };
}

function splitTags(value) {
  return value.split(/[;,]/).map(tag => tag.trim()).filter(Boolean);
}

function trackTags(track) {
  return [...splitTags(track.genre || ''), ...stylesFor(track).genres.map(tag => tag.label), ...annotationsFor(track).tags];
}

function trackMood(track) {
  return stylesFor(track).moods.map(tag => tag.label).join(', ');
}

function stylesFor(track) {
  if (!styleCache.has(track)) {
    const saved = track.path && moodEstimates.get(folderKey(track.path));
    const estimate = saved?.fileDate === track.fileDate ? saved?.mood : '';
    styleCache.set(track, trackStyles(track, track.path ? annotationsFor(track) : {}, estimate));
  }
  return styleCache.get(track);
}

void listeningJournal.savedMoods.then(saved => {
  if (!saved.length) return;
  for (const entry of saved) if (!moodEstimates.has(entry.path)) moodEstimates.set(entry.path, entry);
  styleCache = new WeakMap();
  searchDocuments = new WeakMap();
});

function sortTracks(tracks, sort = trackOrder, pinsFirst = pinOrderEnabled(browsePinKey())) {
  const sorted = [...tracks];
  if (sort === 'number-desc') sorted.reverse();
  else if (sort !== 'original' && sort !== 'number-asc') sorted.sort((a, b) => {
    if (sort.startsWith('duration-')) {
      const left = Number(a.duration) || 0;
      const right = Number(b.duration) || 0;
      if (!left !== !right) return left ? -1 : 1;
      const diff = (left - right) * (sort.endsWith('-desc') ? -1 : 1);
      if (diff) return diff;
    }
    if (sort === 'plays') {
      const difference = (listening.totals.get(b.path.toLowerCase())?.plays || 0)
        - (listening.totals.get(a.path.toLowerCase())?.plays || 0);
      if (difference) return difference;
    }
    if (sort === 'date' && a.fileDate !== b.fileDate) return (b.fileDate || 0) - (a.fileDate || 0);
    if (sort === 'artist') return collator.compare(labelFor(a), labelFor(b)) || collator.compare(a.title, b.title);
    if (sort === 'album') return collator.compare(a.album, b.album) || a.disc - b.disc || (a.number || Infinity) - (b.number || Infinity) || collator.compare(a.title, b.title);
    return (collator.compare(a.title, b.title) || collator.compare(labelFor(a), labelFor(b))) * (sort === 'title-desc' ? -1 : 1);
  });
  if (pinsFirst && pinnedTracks.size) {
    const pinned = [], rest = [];
    for (const track of sorted) (pinnedTracks.has(folderKey(track.path)) ? pinned : rest).push(track);
    return [...pinned, ...rest];
  }
  return sorted;
}

function trackSorting(heading, tracks, key, fallback) {
  const saved = savedSort(key) || fallback;
  const order = saved === 'title' ? 'title-asc' : saved;
  const options = [['', 'По умолчанию'], ['artist', 'По исполнителю'], ['album', 'По альбому'], ['date', 'Сначала новые'], ['plays', 'Часто прослушиваемые']];
  const activeOption = options.some(([value]) => value === order) ? order : '';
  const columnActive = !activeOption && Boolean(savedSort(key)) && order !== fallback;
  if (columnActive) options.push(['column', 'По столбцу']);
  const picker = sortPicker('Порядок треков', options, columnActive ? 'column' : activeOption, value => {
    if (value) preferences.setItem(key, value);
    else preferences.removeItem(key);
    renderTrackSort();
    const updated = [...byId('browse-content').querySelectorAll('.track-sort-picker')].find(item => item.dataset.sortKey === key);
    if (updated) animatePage(updated);
  });
  const columnOption = picker.querySelector('[value="column"]');
  if (columnOption) columnOption.hidden = columnOption.disabled = true;
  picker.classList.add('track-sort-picker');
  picker.dataset.sortKey = key;
  heading.append(picker);
  const sorted = sortTracks(tracks, order);
  bindQueueMenu(picker, () => sorted);
  trackColumns.set(sorted, { key, order, numbers: new Map(tracks.map((track, index) => [track, index + 1])) });
  return sorted;
}

function sortPicker(label, options, current, onChange) {
  const sort = node('select');
  sort.setAttribute('aria-label', label);
  for (const [value, name] of options) {
    const option = node('option', '', name);
    option.value = value;
    sort.append(option);
  }
  sort.value = current;
  sort.addEventListener('change', () => onChange(sort.value));
  return sort;
}

let collectionControls = [];
let collectionPlayState;
function collectionPlaybackScope() {
  return currentCollectionKey() || JSON.stringify([view, search.value.trim()]);
}

function currentCollectionTrack() {
  return active?.roomUrl ? localRoomTrack(active) : active;
}

function isActiveCollection(scope, getTracks) {
  if (listeningRoom?.isGuest() || playingBrowseScope !== scope || !active || queue.current?.manual) return false;
  const path = currentCollectionTrack()?.path;
  return path && getTracks().some(track => track.path === path);
}

function createCollectionPlay(className, label, getTracks, iconOnly, hasTracks) {
  const scope = collectionPlaybackScope();
  const control = button(className, '', () => {
    if (isActiveCollection(scope, getTracks)) togglePlayback();
    else playSelection(getTracks());
  });
  bindPrependGesture(control, getTracks);
  control.disabled = !hasTracks;
  collectionControls.push({ control, label, getTracks, iconOnly, scope });
  return control;
}

function refreshCollectionPlay(force = false) {
  const isGuest = Boolean(listeningRoom?.isGuest());
  const track = !isGuest && active && !queue.current?.manual ? active.path : '';
  const playing = Boolean(track && (pendingPlayback?.resume ?? (!media.paused && !media.ended)));
  const state = JSON.stringify([track, playingBrowseScope, playing]);
  if (!force && state === collectionPlayState) return;
  collectionPlayState = state;
  for (const { control, label, getTracks, iconOnly, scope } of collectionControls) {
    const pause = playing && isActiveCollection(scope, getTracks);
    const name = pause ? 'pause' : 'play';
    if (control.dataset.icon === name) continue;
    control.dataset.icon = name;
    if (iconOnly) control.innerHTML = icon(name);
    else control.textContent = pause ? 'Пауза' : 'Играть';
    control.title = pause ? 'Пауза' : label;
    control.setAttribute('aria-label', control.title);
  }
}

function collectionPlay(tracks, label, getTracks = () => tracks) {
  return createCollectionPlay('collection-play', label, getTracks, false, tracks.length);
}

function addBannerPlay(hero, tracks, label, orderKey, defaultOrder) {
  const getTracks = () => sortTracks(tracks, savedSort(orderKey) || defaultOrder);
  const control = createCollectionPlay('icon-button banner-play', label, getTracks, true, tracks.length);
  hero.classList.add('has-banner-play');
  hero.append(control);
}

function albumArtwork(album, sampleColor = false) {
  if (album.cover) return artwork(album.cover, album.title, '', 'div', sampleColor);
  const track = album.tracks.find(track => (track.clip || track).video);
  return track ? clipArtwork(track, album.title) : artwork(null, album.title);
}

let sourceMusicTracks = [];
let artistGroups = [];
let libraryArtistNames = new Set();
let libraryTrackIndex = new Map();
let artistGroupAliases = new Map();

function visibleLibraryTracks(tracks) {
  const unique = new Map();
  for (const track of tracks) {
    const visible = libraryTrackIndex.get(track.duplicateBestPath) || track;
    unique.set(visible.path, visible);
  }
  return [...unique.values()];
}
function albumVisibleTracks(album) {
  if (album?.directoryRelease) return album.tracks.filter(track =>
    !track.albumTitleCopy && (!track.folderDuplicateBestPath || track.path === track.folderDuplicateBestPath));
  return visibleLibraryTracks(album?.tracks || []);
}
function playlistTracks(playlist) {
  return visibleLibraryTracks((playlist?.paths || []).map(path => libraryTrackIndex.get(path)).filter(Boolean));
}

async function verifyLibraryDuplicates(snapshot) {
  if (!native) return;
  const tracks = [...libraryTrackIndex.values()];
  const folders = new Map();
  const titles = new Map();
  const folderReleases = new Map();
  for (const track of tracks) {
    const folder = folderKey(track.path.replace(/[\\/][^\\/]+$/u, ''));
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder).push(track);
    if (!track.albumFromFolder && track.album) titles.set(track.path, new Set([normalizedAlbumTitle(track.album)]));
  }
  for (const album of snapshot) {
    for (const track of album.tracks) {
      if (album.directoryRelease) {
        folderReleases.set(track.path, album.id);
        titles.set(track.path, new Set([normalizedAlbumTitle(album.title)]));
      } else if (!album.collection) {
        const names = titles.get(track.path) || new Set();
        names.add(normalizedAlbumTitle(album.title));
        titles.set(track.path, names);
      }
    }
  }
  const candidates = [
    ...snapshot.flatMap(album => albumDuplicateCandidates(album, libraryArtistNames)),
    ...[...folders.values()].flatMap(tracks => albumDuplicateCandidates({ tracks, compareFolderCopies: true }, libraryArtistNames)),
    ...albumDuplicateCandidates({ tracks }, libraryArtistNames),
  ];
  const uniquePairs = new Map();
  for (const pair of candidates) {
    const key = JSON.stringify([...pair.paths].sort());
    if (pair.disguised || !uniquePairs.has(key)) uniquePairs.set(key, pair);
  }
  const pairs = [...uniquePairs.values()].sort((a, b) => Number(b.disguised) - Number(a.disguised));
  const confirmed = [];
  let applied = 0;
  function applyMatches() {
    if (albums !== snapshot || confirmed.length === applied) return;
    markAlbumDuplicates({ tracks, title: '' }, confirmed, libraryArtistNames, titles, folderReleases);
    applied = confirmed.length;
    renderLibrary();
    renderMain();
  }
  for (let i = 0; i < pairs.length && albums === snapshot;) {
    const batch = pairs.slice(i, i + 16);
    try {
      const paths = [...new Set(batch.flatMap(pair => pair.paths))];
      const samples = await native.core.invoke('album_waveforms', { paths });
      if (albums !== snapshot) return;
      const matches = batch.filter(({ paths: [a, b] }) => sameAudio(samples[a], samples[b]));
      confirmed.push(...matches.map(pair => pair.paths));
      if (matches.some(pair => pair.disguised)) applyMatches();
      i += batch.length;
      if (scanProgress.hidden === false) setScanProgress(3, 'Сравниваю формы волны', i + ' из ' + pairs.length + ' пар');
    } catch (error) {
      if (!String(error).includes('Сравнение прервано')) {
        report('Сравнение форм волны', error);
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
  applyMatches();
}

function rebuildMusicLibrary() {
  searchDocuments = new WeakMap();
  const tracks = [...sourceMusicTracks, ...Object.values(categoryTracks).flat()];
  for (const track of tracks) {
    personal.original(track);
    delete track.duplicateBestPath;
    delete track.albumTitleCopy;
    delete track.folderDuplicateBestPath;
  }
  const resolved = resolveArtistCredits(tracks);
  libraryArtistNames = new Set([...resolved.values()].flatMap(artists => artists.map(artist => artist.id)));
  albums = organize(sourceMusicTracks, resolved);
  for (const album of albums) personal.artwork(album);
  for (const track of tracks) personal.trackArt(track);
  albumsByTrack = new Map(albums.flatMap(album => album.tracks.map(track => [track.path, album])));
  allTracks = albums.flatMap(album => album.tracks);
  libraryTrackIndex = new Map([...allTracks, ...Object.values(categoryTracks).flat()].map(track => [track.path, track]));
  rebuildArtistGroups(resolved);
}

function rebuildArtistGroups(precomputed) {
  const extras = Object.values(categoryTracks).flat();
  const library = [...allTracks, ...extras];
  const resolved = precomputed || resolveArtistCredits([...library, ...library.flatMap(track => track.clip ? [track.clip] : [])]);
  for (const track of library) {
    const credits = [...(resolved.get(track.path) || []), ...(resolved.get(track.clip?.path) || [])];
    track.resolvedArtists = [...new Map(credits.map(artist => [artist.id, artist])).values()];
  }
  const groups = new Map();
  for (const track of library) {
    const artists = artistsFor(track);
    const unknown = 'Неизвестный исполнитель';
    for (const { id, title, aliases } of artists.length ? artists : [{ id: artistKey(unknown), title: unknown }]) {
      if (!groups.has(id)) groups.set(id, { id, title, aliases, tracks: [] });
      groups.get(id).tracks.push(track);
    }
  }
  artistGroups = [...groups.values()].sort((a, b) => collator.compare(a.title, b.title));
  artistGroupAliases = new Map();
  for (const group of artistGroups) {
    for (const alias of group.aliases || []) artistGroupAliases.set(artistKey(alias), group.id);
  }
  if (artistGroupAliases.has(selectedGroup)) selectedGroup = artistGroupAliases.get(selectedGroup);
  let changed = false;
  for (const id of [...pinnedArtists]) {
    const cleaned = artistKey(stripArtistAnnotations(id));
    const canonical = artistGroupAliases.get(cleaned) || cleaned;
    if (canonical !== id && groups.has(canonical)) {
      pinnedArtists.delete(id);
      pinnedArtists.add(canonical);
      changed = true;
    }
  }
  if (changed) preferences.setItem('pinned-artists', JSON.stringify([...pinnedArtists]));
}
function groupTracks() { return artistGroups; }

function artistImageIndex(id, count) {
  const hash = Array.from(id).reduce((value, char) => Math.imul(value, 31) + char.codePointAt(0) | 0, 5381);
  return count ? (hash >>> 0) % count : 0;
}

function artistAvatar(artist) {
  const image = personal.image('artist', artist);
  if (image) return artwork(image, artist.title, 'artist-avatar');
  const tracks = artist.tracks.filter(track => track.cover || track.video || track.clip);
  const track = tracks[artistImageIndex(artist.id, tracks.length)];
  return track ? clipArtwork(track, artist.title, 'artist-avatar') : artwork(null, artist.title, 'artist-avatar');
}

function updateArtistBanner() {
  const banner = artistBanner;
  if (!banner) return;
  const scroll = Math.max(0, panel.scrollTop);
  const distance = Math.max(112, banner.offsetHeight * 0.6);
  banner.style.opacity = String(Math.max(0, 1 - scroll / distance));
  banner.style.transform = 'translateY(' + Math.min(scroll * 0.22, 64) + 'px)';
}

let artistBanner;
let bannerFrame;
panel.addEventListener('scroll', () => {
  if ((!artistBanner && !compactCollection) || bannerFrame) return;
  bannerFrame = requestAnimationFrame(() => {
    bannerFrame = null;
    updateArtistBanner();
    updateCompactCollection();
  });
}, { passive: true });

function setArtistBanner(hero, artist, artistAlbums) {
  if (!native) return;
  const albumCovers = artistAlbums.map(album => album.cover).filter(Boolean);
  const rotate = covers => {
    const start = artistImageIndex(artist.id + ':banner', covers.length);
    return [...covers.slice(start), ...covers.slice(0, start)];
  };
  const covers = [...new Set([
    ...rotate(albumCovers),
    ...rotate(artist.tracks.map(track => track.cover).filter(Boolean)),
    ...rotate([...new Set(albums.map(album => album.cover).filter(Boolean))]).slice(0, 5),
  ])];
  if (!covers.length) return;
  const image = node('img', 'artist-banner');
  image.alt = '';
  image.draggable = false;
  hero.classList.add('artist-hero');
  let next = 1;
  image.addEventListener('error', () => {
    if (!hero.isConnected) return;
    if (next < covers.length) {
      image.src = mediaUrl(covers[next++]);
      return;
    }
    image.remove();
    hero.classList.remove('artist-hero');
  });
  hero.prepend(image);
  image.src = mediaUrl(covers[0]);
}

let categoryArtwork;
function setCategoryBanner(hero, tracks) {
  if (categoryArtwork?.view !== view) {
    const candidates = tracks.filter(track => track.cover || track.clip?.cover || (track.clip || track).video);
    const track = candidates[Math.floor(Math.random() * candidates.length)];
    categoryArtwork = { view, track };
  }
  const track = categoryArtwork.track;
  if (!track) {
    categoryArtwork = null;
    return;
  }
  const image = clipArtwork(track, track.album || track.title, 'category-banner', track.cover || track.clip?.cover);
  image.setAttribute('aria-hidden', 'true');
  hero.classList.add('category-hero');
  hero.prepend(image);
}

const sectionQueries = new Map();
function localSearchKey() {
  return view === 'albums' && selected ? 'album:' + selected
    : view === 'artists' && selectedGroup ? 'artist:' + selectedGroup : mergedVideoView(view) ? 'amv-edit' : view;
}

function buildSectionSearch(heading, placeholder, key = localSearchKey(), refresh = renderMain) {
  const input = node('input', 'section-search');
  input.type = 'search';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', placeholder);
  input.value = sectionQueries.get(key) || '';
  input.dataset.sectionSearch = key;
  const update = event => {
    if (event.isComposing) return;
    sectionQueries.set(key, input.value);
    refresh();
  };
  input.addEventListener('input', update);
  input.addEventListener('compositionend', update);
  heading.append(input);
}

function sectionMatcher() {
  return createLibrarySearch(normalize(sectionQueries.get(localSearchKey()) || ''), translations);
}

function filterSectionTracks(tracks) {
  if (!sectionQueries.get(localSearchKey())?.trim()) return tracks;
  const matches = sectionMatcher();
  return tracks.filter(track => matches.rank(trackDocument(track, false)) !== Infinity);
}

function renderBrowse(hero, content, heading) {
  const flat = view === 'tracks' || view === 'clips' || Object.hasOwn(videoCategories, view);
  const groups = flat ? [] : groupTracks();
  const group = groups.find(item => item.id === (artistGroupAliases.get(selectedGroup) || selectedGroup));
  if (group && artistDiscography) {
    hero.append(button('back', '← Профиль исполнителя', () => openArtist(group.id)));
  }
  const title = node('h1', '', group?.title || browseTitle(view));
  if (group && view === 'artists') {
    title.classList.add('copy-name', 'artist-profile-title');
    title.addEventListener('contextmenu', event => {
      openContext(event, title, [artistPinAction([group.id], () => {
        if (!pinnedArtists.has(group.id)) return;
        const query = sectionQueries.get('artists') || '';
        if (createLibrarySearch(query, translations).rank(artistDocument(group)) === Infinity) sectionQueries.delete('artists');
        notify('Закреплено: ' + group.title);
      }), aliasAction('artist', group), personalAction('artist', group), ...queueActions(group.tracks), ...fileActions(group.tracks)]);
    });
  }
  hero.append(title);
  if (group && view === 'artists') {
    const duration = node('p', 'artist-listening-time');
    duration.id = 'artist-listening-time';
    duration.textContent = artistListeningLabel(group);
    hero.append(duration);
  }

  if (flat || group) {
    const artistPage = view === 'artists' && group;
    const source = visibleLibraryTracks(group?.tracks || browseVideos(view) || (view === 'clips' ? allTracks.filter(track => track.video || track.clip) : allTracks));
    if (artistPage) addBannerPlay(hero, source, 'Воспроизвести всё у исполнителя', browseTrackSortKey(), trackOrder);
    else if (!group) setCategoryBanner(hero, source);
    const filtered = filterSectionTracks(artistPage ? source.filter(track => !track.video) : source);
    const countLabel = artistPage ? 'Треков' : mergedVideoView(view) ? 'Видео' : ({ tracks: 'Записей', clips: 'Клипов', amv: 'AMV', edit: 'Эдитов' })[view];
    heading.append(node('h2', '', countLabel + ': ' + filtered.length));
    buildSectionSearch(heading, group ? 'Поиск по трекам исполнителя' : mergedVideoView(view) ? 'Поиск по AMV и эдитам' : ({
      tracks: 'Поиск в медиатеке', clips: 'Поиск по клипам', amv: 'Поиск по AMV', edit: 'Поиск по эдитам',
    })[view]);
    const tracks = trackSorting(heading, filtered, browseTrackSortKey(), view === 'tracks' ? 'number-asc' : trackOrder);
    if (!group) bindQueueMenu(hero, () => tracks);
    heading.insertBefore(collectionPlay(tracks, artistPage ? 'Воспроизвести треки исполнителя' : 'Воспроизвести треки раздела'),
      heading.querySelector('.track-sort-picker'));
    let featuredAlbums = [];
    if (artistPage) {
      const paths = new Set(group.tracks.map(track => track.path));
      const creditedAlbums = sortedAlbums().filter(album => !album.collection && album.tracks.some(track => paths.has(track.path)));
      const ownAlbums = [];
      for (const album of creditedAlbums) {
        const owners = album.owners?.filter(Boolean) || [];
        if (owners.length && (owners.length > 1 || !owners.includes(group.id))) featuredAlbums.push(album);
        else ownAlbums.push(album);
      }
      if (artistDiscography) {
        hero.classList.add('discography-heading');
        content.append(artistDiscographySection(group, ownAlbums));
        return;
      }
      setArtistBanner(hero, group, ownAlbums.length ? ownAlbums : creditedAlbums);
      if (ownAlbums.length) {
        const releases = artistAlbumSection('Релизов: ' + ownAlbums.length, ownAlbums, group.id);
        releases.querySelector('.content-head').append(button('discography-open', 'Показать все', () => openArtist(group.id, true)));
        content.append(releases);
      }
    }
    content.append(heading);
    content.append(tracks.length ? trackList(tracks, artistPage ? { pageSize: 50, moreLabel: 'Ещё' } : { autoLoad: view === 'tracks' })
      : node('p', 'library-empty', 'Треки не найдены.'));
    if (artistPage) {
      const clipsByPath = new Map();
      for (const track of filterSectionTracks(source)) {
        const clip = track.clip || track;
        if (clip.video) clipsByPath.set(clip.path, track);
      }
      if (clipsByPath.size) {
        const clipSection = node('section', 'artist-clips');
        const clipHeading = node('div', 'content-head');
        clipSection.append(clipHeading);
        clipHeading.append(node('h2', '', 'Клипов: ' + clipsByPath.size));
        const clips = trackSorting(clipHeading, [...clipsByPath.values()], 'artistClipOrder', trackOrder);
        clipHeading.insertBefore(collectionPlay(clips, 'Воспроизвести клипы исполнителя'), clipHeading.querySelector('.track-sort-picker'));
        clipSection.append(trackList(clips, { pageSize: 100, moreLabel: 'Ещё' }));
        content.append(clipSection);
      }
      if (featuredAlbums.length) {
        content.append(artistAlbumSection('Фитов: ' + featuredAlbums.length, featuredAlbums, group.id, 'artist-features', 2));
      }
    }
    return;
  }

  if (!groups.length) {
    content.append(node('p', 'library-empty', 'Исполнители не найдены.'));
    return;
  }
  setCategoryBanner(hero, allTracks);
  renderArtistCatalog(content, groups, title);

}

function toggleArtistPins(ids) {
  const unpin = ids.every(id => pinnedArtists.has(id));
  for (const id of ids) {
    if (unpin) pinnedArtists.delete(id);
    else pinnedArtists.add(id);
  }
  saveLibraryEdit('pinned-artists', [...pinnedArtists], 'Закрепление исполнителей');
}

function artistPinBadge() {
  const badge = node('span', 'album-pin-badge');
  badge.title = 'Закреплённый исполнитель';
  badge.innerHTML = icon('pin');
  return badge;
}

function artistPinAction(ids, refresh) {
  const unpin = ids.every(id => pinnedArtists.has(id));
  const target = ids.length === 1 ? ' исполнителя' : ' исполнителей';
  return [(unpin ? 'Открепить' : 'Закрепить') + target, () => {
    toggleArtistPins(ids);
    refresh?.();
  }];
}

function searchArtistResults(artists) {
  const results = node('div', 'search-artists');
  const grid = node('div', 'group-grid search-artist-grid');
  const keys = artists.map(artist => 'artist:' + artist.id);
  const pinsFirst = pinOrderEnabled(browsePinKey());
  const updatePins = () => {
    for (const card of grid.children) card.dataset.pinned = String(pinsFirst && pinnedArtists.has(card.dataset.artist));
  };
  artists.forEach((artist, index) => {
    const key = keys[index];
    const card = button('group-card', '', () => {
      clearCentralSelection();
      rememberEntity('artist', artist);
      openArtist(artist.id);
    });
    bindTrackLoop(card, () => selectionScope === grid && selection.has(key)
      ? artistQueue(artists.filter((_, i) => selection.has(keys[i]))) : artist.tracks);
    card.dataset.artist = artist.id;
    card.dataset.selectionKey = key;
    card.dataset.selected = String(selection.has(key));
    card.setAttribute('aria-label', artist.title);
    card.title = artist.title;
    card.append(artistAvatar(artist), node('strong', '', artist.title), artistPinBadge());
    card.addEventListener('contextmenu', event => {
      const ids = selectionScope === grid && selection.has(key)
        ? artists.filter((_, i) => selection.has(keys[i])).map(item => item.id) : [artist.id];
      const tracks = artistQueue(artists.filter(item => ids.includes(item.id)));
      openContext(event, card, [
        artistPinAction(ids, updatePins), ...(ids.length === 1 ? [aliasAction('artist', artist), personalAction('artist', artist)] : []),
        ...queueActions(tracks), ...fileActions(tracks),
      ]);
    });
    grid.append(card);
  });
  updatePins();
  results.append(node('h2', '', 'Исполнители'), grid);
  return results;
}

function artistMenu(iconName, label, menu, trigger = null) {
  const toolbar = node('div', 'artist-catalog-controls');
  const control = trigger || iconButton(iconName, label);
  function openMenu() {
    if (trigger) {
      const bounds = control.getBoundingClientRect();
      const viewport = control.ownerDocument.defaultView;
      menu.style.left = Math.max(8, Math.min(bounds.left, viewport.innerWidth - 242)) + 'px';
      menu.style.top = Math.min(bounds.bottom + 5, viewport.innerHeight - 68) + 'px';
    }
    for (const other of menu.ownerDocument.querySelectorAll('.artist-catalog-controls > .library-layout-menu:not([hidden])')) {
      if (other !== menu) setArtistMenuOpen(other, false);
    }
    setArtistMenuOpen(menu, true);
    menu.querySelector('input:checked, input[type=checkbox]')?.focus({ preventScroll: true });
  }
  if (trigger) {
    control.addEventListener('contextmenu', event => {
      event.preventDefault();
      openMenu();
    });
  } else {
    control.addEventListener('click', () => {
      if (menu.hidden) openMenu();
      else setArtistMenuOpen(menu, false);
    });
  }
  control.setAttribute('aria-controls', menu.id);
  menu.classList.add('library-layout-menu');
  toolbar.append(control, menu);
  setArtistMenuOpen(menu, false);
  toolbar.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || menu.hidden) return;
    event.stopPropagation();
    setArtistMenuOpen(menu, false);
    control.focus();
  });
  return toolbar;
}

function artistLayoutControls(prefix, label, area, grid, onSort) {
  const orderKey = prefix + '-catalog-order';
  const sizeKey = prefix + '-catalog-size';
  const viewKey = prefix + '-catalog-format';
  const menu = byId('library-layout-menu').cloneNode(true);
  menu.id = prefix + '-layout-menu';
  menu.querySelector('.library-release-options').remove();
  const orderMenu = menu.querySelector('#library-order');
  orderMenu.removeAttribute('id');
  orderMenu.classList.add('catalog-order');
  const countOrder = orderMenu.querySelector('[value=artist]');
  countOrder.value = 'count';
  countOrder.nextElementSibling.textContent = 'По количеству треков';
  const listeningOrder = countOrder.parentElement.cloneNode(true);
  listeningOrder.querySelector('input').value = 'listening';
  listeningOrder.querySelector('span').textContent = 'По времени прослушивания';
  countOrder.parentElement.after(listeningOrder);
  const size = menu.querySelector('#library-size');
  size.id = prefix + '-size';
  size.parentElement.htmlFor = size.id;
  size.parentElement.firstChild.textContent = 'Размер карточек ';
  size.max = '210';
  size.value = preferences.getItem(sizeKey) || '120';
  const storedOrder = savedSort(orderKey);
  const selectedOrder = storedOrder === 'artist' ? 'title' : storedOrder || 'recent';
  const selectedView = preferences.getItem(viewKey) || 'tiles';
  const orderName = prefix + '-order';
  const formatName = prefix + '-format';
  for (const input of menu.querySelectorAll('input[type=radio]')) {
    const isOrder = input.name === 'album-order';
    input.name = isOrder ? orderName : formatName;
    input.checked = input.value === (isOrder ? selectedOrder : selectedView);
  }
  const toolbar = artistMenu('grid', label, menu);
  const caption = node('span', 'artist-order-caption');
  toolbar.firstChild.prepend(caption);
  const getOrder = () => orderMenu.querySelector('input:checked')?.value || 'recent';
  const applyOrderCaption = () => {
    caption.textContent = orderMenu.querySelector('input:checked')?.nextElementSibling.textContent || '';
  };
  const applyFormat = () => {
    const format = menu.querySelector('[name=' + formatName + ']:checked')?.value || 'tiles';
    size.disabled = format === 'compact';
    grid.dataset.view = format;
    grid.style.setProperty('--artist-size', size.value + 'px');
  };
  applyOrderCaption();
  applyFormat();
  menu.addEventListener('change', event => {
    const input = event.target;
    if (input.name === orderName) {
      preferences.setItem(orderKey, input.value);
      applyOrderCaption();
      onSort(grid);
    } else if (input.name === formatName) {
      preferences.setItem(viewKey, input.value);
      applyFormat();
      animateScale(grid);
    }
  });
  size.addEventListener('input', () => {
    preferences.setItem(sizeKey, size.value);
    applyFormat();
  });
  area.addEventListener('wheel', event => {
    if (!event.ctrlKey || event.deltaY === 0 || event.target.closest('.library-layout-menu')) return;
    event.preventDefault();
    event.stopPropagation();
    if (size.disabled) return;
    size.valueAsNumber -= Math.sign(event.deltaY) * 8;
    size.dispatchEvent(new Event('input'));
  }, { passive: false });
  return { toolbar, getOrder };
}

function renderArtistCatalog(content, groups, heading) {
  const separatePinsKey = 'artist-catalog-separate-pins';
  const separatePins = node('input');
  separatePins.type = 'checkbox';
  separatePins.checked = preferences.getItem(separatePinsKey) !== 'false';
  const separateControl = node('label', 'artist-separate-pins');
  separateControl.append(separatePins, 'Отдельный блок для закрепов');
  const settingsMenu = node('div');
  settingsMenu.id = 'artist-catalog-settings';
  const enqueueArtists = button('shortcut-key', 'Добавить в очередь', () => {
    setArtistMenuOpen(settingsMenu, false);
    const groups = [...(ordered.get(pinnedGrid) || []), ...(ordered.get(list) || [])];
    queueActions(artistQueue(groups), { resolved: true })[0]?.[1]();
  });
  settingsMenu.append(separateControl, enqueueArtists);
  if (!listeningRoom?.isGuest() || listeningRoom.canLoopFiles()) {
    settingsMenu.append(button('shortcut-key', 'Добавить в цикл', () => {
      setArtistMenuOpen(settingsMenu, false);
      const tracks = artistQueue([...(ordered.get(pinnedGrid) || []), ...(ordered.get(list) || [])]);
      queueActions(tracks, { resolved: true })[1]?.[1]();
    }));
  }
  const settingsTrigger = button('artist-heading-trigger', heading.textContent);
  settingsTrigger.title = 'Настройки каталога исполнителей';
  heading.replaceChildren(artistMenu(null, settingsTrigger.title, settingsMenu, settingsTrigger));

  const cards = new Map();
  const ranking = new Map();
  const regularSection = node('section', 'artist-catalog-section');
  const regularHead = node('div', 'artist-section-head');
  const list = node('div', 'group-grid artist-catalog');
  regularSection.append(regularHead, list);
  const pinnedSection = node('section', 'artist-catalog-section pinned-artists-section');
  const pinnedHead = node('div', 'artist-section-head');
  pinnedHead.append(node('h3', '', 'Закреплённые'));
  const pinnedGrid = node('div', 'group-grid artist-catalog');
  pinnedGrid.id = 'pinned-artist-cards';
  pinnedSection.setAttribute('aria-label', 'Закреплённые исполнители');
  pinnedSection.append(pinnedHead, pinnedGrid);
  const catalogLayout = artistLayoutControls('artist', 'Вид и сортировка исполнителей', regularSection, list, grid => sortGrid(grid, true));
  const pinnedLayout = artistLayoutControls('pinned-artist', 'Вид и сортировка закреплённых исполнителей', pinnedSection, pinnedGrid, grid => sortGrid(grid, true));

  for (const group of groups) {
    const card = button('group-card', '', () => openArtist(group.id));
    bindTrackLoop(card, () => group.tracks);
    card.dataset.artist = group.id;
    card.setAttribute('aria-label', group.title);
    card.title = group.title;
    const copy = node('span', 'list-text');
    copy.append(node('strong', '', group.title), node('small', '', 'Треков: ' + group.tracks.length));
    card.append(artistAvatar(group), copy, artistPinBadge());
    card.addEventListener('contextmenu', event => {
      openContext(event, card, [artistPinAction([group.id], refreshSections), aliasAction('artist', group), personalAction('artist', group), ...queueActions(group.tracks), ...fileActions(group.tracks)]);
    });
    cards.set(group.id, card);
    ranking.set(group.id, group.tracks.reduce((rank, track) => {
      rank.added = Math.max(rank.added, track.fileDate || 0, track.clip?.fileDate || 0);
      rank.year = Math.max(rank.year, Number(track.year) || 0);
      return rank;
    }, { added: 0, year: 0 }));
  }

  let pinned = [];
  let regular = [];
  const ordered = new Map();
  function sortGroups(items, order) {
    const online = order === 'listening' ? roomListeningForLocalArtists() : null;
    const listeningTimes = online ? new Map(items.map(group => [group.id, artistListeningSeconds(group, online)])) : null;
    const rank = group => order === 'recent' ? artistVisits.get(group.id) || 0
      : order === 'count' ? group.tracks.length
      : listeningTimes ? listeningTimes.get(group.id)
      : ranking.get(group.id)[order] || 0;
    return [...items].sort((a, b) => rank(b) - rank(a) || collator.compare(a.title, b.title));
  }

  function sortGrid(grid, animated = false) {
    const isPinned = grid === pinnedGrid;
    const order = isPinned ? pinnedLayout.getOrder() : catalogLayout.getOrder();
    const split = !pinnedSection.hidden;
    const key = isPinned ? 'artists-pinned' : split ? 'artists-regular' : 'artists';
    const matches = createLibrarySearch(sectionQueries.get(key) || '', translations);
    const filtered = items => items.filter(group => matches.rank(artistDocument(group)) !== Infinity);
    const sorted = isPinned
      ? (split ? sortGroups(filtered(pinned), order) : [])
      : sortGroups(filtered(split ? regular : groups), order);
    ordered.set(grid, sorted);
    const play = isPinned ? pinnedPlay : split ? regularPlay : commonPlay;
    play.disabled = !sorted.length;
    const update = () => grid.replaceChildren(...sorted.map(group => cards.get(group.id)));
    if (animated) animateLayout(grid, '.group-card', update);
    else update();
  }

  function refreshSections() {
    pinned = [];
    regular = [];
    const pinsFirst = pinOrderEnabled(browsePinKey('artists'));
    for (const group of groups) {
      const isPinned = pinnedArtists.has(group.id);
      cards.get(group.id).dataset.pinned = String(pinsFirst && separatePins.checked && isPinned);
      (isPinned ? pinned : regular).push(group);
    }
    const split = pinsFirst && separatePins.checked && pinned.length > 0;
    pinnedSection.hidden = !split;
    regularHead.hidden = !split;
    commonActions.hidden = split;
    if (split) regularActions.append(catalogLayout.toolbar);
    else {
      setArtistMenuOpen(pinnedLayout.toolbar.lastChild, false);
      commonActions.append(catalogLayout.toolbar);
    }
    sortGrid(pinnedGrid);
    sortGrid(list);
  }

  const actions = node('div', 'content-head artist-catalog-head');
  const commonActions = node('div', 'artist-section-actions');
  const pinnedActions = node('div', 'artist-section-actions');
  const regularActions = node('div', 'artist-section-actions');
  const commonPlay = collectionPlay([], 'Воспроизвести треки исполнителей', () => artistQueue(ordered.get(list)));
  const regularPlay = collectionPlay([], 'Воспроизвести треки остальных исполнителей', () => artistQueue(ordered.get(list)));
  const pinnedPlay = collectionPlay([], 'Воспроизвести треки закреплённых исполнителей', () => artistQueue(ordered.get(pinnedGrid)));
  buildSectionSearch(commonActions, 'Поиск по исполнителям', 'artists', () => sortGrid(list));
  buildSectionSearch(regularActions, 'Поиск по остальным', 'artists-regular', () => sortGrid(list));
  buildSectionSearch(pinnedActions, 'Поиск по закреплённым', 'artists-pinned', () => sortGrid(pinnedGrid));
  commonActions.append(commonPlay);
  regularActions.append(regularPlay);
  pinnedActions.append(pinnedPlay, pinnedLayout.toolbar);
  pinnedHead.append(pinnedActions);
  regularHead.append(node('h3', '', 'Остальные исполнители'), regularActions);
  actions.append(node('h2', '', 'Исполнителей: ' + groups.length), commonActions);
  content.append(actions, pinnedSection, groups.length ? regularSection : node('p', 'library-empty', 'Исполнители не найдены.'));
  refreshSections();
  separatePins.addEventListener('change', () => {
    preferences.setItem(separatePinsKey, String(separatePins.checked));
    refreshSections();
    animateScale(pinnedSection.hidden ? list : pinnedGrid);
  });
}

const artistAlbumObservers = new Set();
function artistAlbumSection(label, items, artist, extra = '', maxRows = 3) {
  const collection = node('section', 'artist-albums ' + extra);
  const heading = node('div', 'content-head');
  heading.append(node('h2', '', label));
  collection.append(heading, artistAlbumGallery(items, artist, maxRows));
  return collection;
}
function artistAlbumGallery(items, artist, maxRows) {
  const wrapper = node('div');
  const grid = albumGrid([], artist);
  const more = button('more-button artist-albums-more', 'Ещё', () => {
    const rest = albumGrid(items.slice(displayed), artist);
    grid.append(...rest.children);
    more.hidden = true;
    observer.disconnect();
    artistAlbumObservers.delete(observer);
  });
  more.hidden = true;
  let displayed = -1;
  const observer = new ResizeObserver(() => {
    if (!grid.isConnected || !grid.clientWidth) return;
    const columns = getComputedStyle(grid).gridTemplateColumns.split(/\s+/u).filter(value => value.endsWith('px')).length || 1;
    const count = Math.min(items.length, columns * maxRows);
    if (count === displayed) return;
    displayed = count;
    for (const cover of grid.querySelectorAll('.art')) clipFrameObserver.unobserve(cover);
    const visible = albumGrid(items.slice(0, displayed), artist);
    grid.replaceChildren(...visible.children);
    more.hidden = displayed >= items.length;
  });
  observer.observe(grid);
  artistAlbumObservers.add(observer);
  wrapper.append(grid, more);
  return wrapper;
}

const releaseLabels = { albums: 'Альбом', eps: 'Мини-альбом', singles: 'Сингл' };
function artistDiscographySection(group, albums) {
  const section = node('section', 'discography');
  const actions = node('div', 'content-head');
  const filters = node('div', 'library-switch');
  filters.setAttribute('aria-label', 'Тип релиза');
  const grid = node('div');
  let filter = '';
  let order = 'year';
  function render() {
    const releases = albums.filter(album => !filter || releaseMode(album) === filter)
      .sort((a,b) => (order === 'year' ? (Number(b.year) || 0) - (Number(a.year) || 0) : 0) || collator.compare(a.title,b.title));
    for (const item of filters.children) item.setAttribute('aria-pressed', String(item.dataset.release === filter));
    for (const art of grid.querySelectorAll('.art')) clipFrameObserver.unobserve(art);
    grid.replaceChildren(releases.length ? albumGrid(releases, group.id, true) : node('p', 'library-empty', 'Релизы не найдены.'));
  }
  for (const [type, label] of [['', 'Все'], ['albums', 'Альбомы'], ['eps', 'Мини-альбомы'], ['singles', 'Синглы']]) {
    const control = button('', label, () => { filter = type; render(); });
    control.dataset.release = type;
    bindQueueMenu(control, () => albums.filter(album => !type || releaseMode(album) === type).flatMap(albumVisibleTracks));
    filters.append(control);
  }
  actions.append(filters, sortPicker('Сортировка дискографии', [['year', 'По дате выпуска'], ['title', 'По алфавиту']], order,
    value => { order = value; render(); }));
  section.append(actions, grid);
  render();
  return section;
}

function albumGrid(items, fromArtist = null, showReleaseType = false) {
  const grid = node('div', 'album-grid');
  for (const item of items) {
    const card = albumButton('album-card', item, false, fromArtist);
    const caption = showReleaseType ? [item.year, releaseLabels[releaseMode(item)]].filter(Boolean).join(' · ')
      : item.artist || 'Неизвестный исполнитель';
    if (search.value.trim()) card.title = item.title + ' · ' + caption;
    card.append(albumArtwork(item), node('strong', '', item.title), node('small', '', caption));
    grid.append(card);
  }
  return grid;
}

const albumColors = new Map();
function applyAlbumColor(image, hero, content) {
  if (!image) return;
  const apply = () => {
    const key = image.src;
    if (!albumColors.has(key)) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, 32, 32);
      let pixels;
      try { pixels = ctx.getImageData(0, 0, 32, 32).data; } catch { return; }
      const colors = new Map();
      for (let i = 0; i < pixels.length; i += 4) {
        const [r, g, b, alpha] = pixels.subarray(i, i + 4);
        const spread = Math.max(r, g, b) - Math.min(r, g, b);
        if (alpha < 128 || Math.max(r, g, b) < 22) continue;
        const bin = [r >> 5, g >> 5, b >> 5].join(',');
        const group = colors.get(bin) || { sum: [0, 0, 0], count: 0, weight: 0 };
        group.sum[0] += r;
        group.sum[1] += g;
        group.sum[2] += b;
        group.count++;
        group.weight += 0.15 + spread / 32;
        colors.set(bin, group);
      }
      const dominant = [...colors.values()].sort((a, b) => b.weight - a.weight)[0];
      if (!dominant) return;
      albumColors.set(key, 'rgb(' + dominant.sum.map(value => Math.round(value / dominant.count)).join(' ') + ')');
    }
    for (const element of [hero, content]) element.style.setProperty('--album-color', albumColors.get(key));
    content.classList.add('album-tinted');
  };
  if (image.complete && image.naturalWidth) apply();
  else image.addEventListener('load', apply, { once: true });
}

const ruNumber = new Intl.NumberFormat('ru');
const ruPlural = new Intl.PluralRules('ru');
const ruMinutes = new Intl.NumberFormat('ru', { style: 'unit', unit: 'minute', unitDisplay: 'long' });
function trackCountLabel(count) {
  const trackWord = { one: 'трек', few: 'трека', many: 'треков', other: 'треков' }[ruPlural.select(count)];
  return ruNumber.format(count) + ' ' + trackWord;
}
function releaseTrackSummary(tracks) {
  const duration = tracks.reduce((sum, track) => sum + (Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0), 0);
  const minutes = Math.floor(duration / 60);
  const time = duration <= 0 ? '' : minutes === 0 ? 'меньше минуты'
    : minutes < 60 ? ruMinutes.format(minutes) : Math.floor(minutes / 60) + ' ч ' + (minutes % 60) + ' мин';
  return trackCountLabel(tracks.length) + (time ? ', ' + time : '');
}

let compactCollection;
function collectionToolbar(hero, heading) {
  const bannerButton = hero.querySelector('.banner-play');
  const action = collectionControls.find(item => item.control === bannerButton);
  if (!action) return null;
  const anchor = node('div', 'compact-collection-anchor');
  const bar = node('div', 'compact-collection');
  bar.hidden = true;
  const title = node('strong', '', hero.querySelector('h1').textContent);
  bar.append(createCollectionPlay('icon-button compact-collection-play', action.label, action.getTracks, true, !bannerButton.disabled), title);
  const picker = heading.querySelector('.track-sort-picker');
  if (picker && heading.parentElement) {
    const compactSort = picker.cloneNode(true);
    compactSort.value = picker.value;
    compactSort.addEventListener('change', () => {
      picker.value = compactSort.value;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    bar.append(compactSort);
  }
  anchor.append(bar);
  compactCollection = { hero, bar };
  return anchor;
}

function updateCompactCollection() {
  if (!compactCollection) return;
  const { hero, bar } = compactCollection;
  const visible = !trackOpen && hero.getBoundingClientRect().bottom <= panel.getBoundingClientRect().top + 1;
  if (bar.hidden === visible) bar.hidden = !visible;
}

let browseVisualKey;
// Highlight what is already mounted. Browsing and window focus must never seek the list.
function markCurrentRow() {
  const list = byId('browse-content');
  const selector = active ? '.track-row[data-track="' + CSS.escape(active.path) + '"]' : null;
  const matches = selector ? list.querySelectorAll(selector) : [];
  const occurrence = matches.length > 1 && queue.current?.track.path === active?.path
    ? queue.entries.slice(0, queue.position).filter(e => e.track.path === active.path).length : 0;
  const row = matches[occurrence] || matches[0];
  for (const old of list.querySelectorAll('.track-row.active')) {
    if (old === row) continue;
    old.classList.remove('active');
    old.removeAttribute('aria-current');
  }
  if (!row) return;
  row.classList.add('active');
  row.setAttribute('aria-current', 'true');
}

let refreshCollectionBanner;
function cancelSearchRender() {
  if (searchTimer === undefined) return;
  clearTimeout(searchTimer);
  searchTimer = undefined;
  byId('browse-content').inert = false;
}

function renderMain() {
  cancelSearchRender();
  syncPinOrderButton('browse-show-pins', pinOrderEnabled(browsePinKey()));
  refreshCollectionBanner = undefined;
  collectionControls = [];
  compactCollection = null;
  for (const observer of artistAlbumObservers) observer.disconnect();
  artistAlbumObservers.clear();
  for (const marker of byId('browse-content').querySelectorAll('[data-more-tracks]')) trackLoadObserver.unobserve(marker);
  const focusedSearch = panel.ownerDocument.activeElement;
  const editingLocal = focusedSearch?.dataset.sectionSearch;
  const caret = editingLocal ? [focusedSearch.selectionStart, focusedSearch.selectionEnd] : null;
  for (const cover of byId('browse-content').querySelectorAll('.art')) clipFrameObserver.unobserve(cover);
  for (const control of document.querySelectorAll('[data-view]')) {
    control.setAttribute('aria-pressed', String(control.dataset.view === view));
  }
  const query = normalize(search.value);
  const matchesQuery = createLibrarySearch(query, translations);
  const album = albums.find(item => item.id === selected || item.aliases?.includes(selected));
  const hero = node('section', album && !query ? 'hero album-hero' : 'hero');
  const content = node('section', query ? 'content search-results' : 'content');
  const heading = node('div', 'content-head');

  if (view === 'playlists' && !query) {
    const playlist = playlists.find(item => item.id === playlistId);
    const source = playlistTracks(playlist);
    const title = node('h1', playlist ? 'copy-name' : '', playlist?.name || 'Плейлисты');
    hero.append(title);
    if (playlist) {
      title.addEventListener('contextmenu', event => openContext(event, title, managePlaylist(playlist)));
      bindQueueMenu(hero, () => source);
      const menu = button('shortcut-key', 'Действия с плейлистом', event => openContext(event, menu, managePlaylist(playlist)));
      const details = node('p', 'release-meta', releaseTrackSummary(source));
      hero.append(details, collectionListeningBanner(playlist.paths, source), menu);
      if (recapPlaylistYear(playlist)) {
        hero.classList.add('album-hero', 'recap-playlist-hero');
        const info = node('div', 'release-identity');
        info.append(node('small', 'release-type', 'Плейлист года'), ...hero.children);
        const cover = playlistArtwork(playlist);
        cover.classList.add('cover-zoom');
        cover.addEventListener('click', () => previewCoverUrl(playbackCover(recapPlaylistYear(playlist)), playlist.name));
        queueDragSource(cover, () => source, () => orderedCollection(source, 'playlists'));
        hero.append(cover, info);
      }
      addBannerPlay(hero, source, 'Воспроизвести весь плейлист', 'playlistTrackOrder', 'original');
    }
    if (source.length) {
      heading.append(node('h2', '', 'Треков: ' + source.length));
      const tracks = trackSorting(heading, source, 'playlistTrackOrder', 'original');
      heading.insertBefore(collectionPlay(tracks, 'Воспроизвести плейлист'), heading.querySelector('.track-sort-picker'));
      content.append(heading, trackList(tracks, { getCollection: () => tracks }));
    } else {
      content.append(node('p', 'library-empty', 'Добавь треки через меню правого клика.'));
      if (!playlist) content.append(button('accent-button', 'Создать плейлист', () => editPlaylist()));
    }
  } else if (album && !query) {
    const info = node('div', 'release-identity');
    const details = node('p', 'release-meta');
    const artist = album.artist || 'Неизвестный исполнитель';
    const artistId = artistKey(artist);
    const artistGroup = groupTracks().find(group => group.id === (artistGroupAliases.get(artistId) || artistId))
      || groupTracks().find(group => album.owners?.includes(group.id));
    if (artistGroup) {
      const credit = button('text-link copy-name release-artist', '', () => openArtist(artistGroup.id));
      credit.append(artistAvatar(artistGroup), node('span', '', artist));
      details.append(credit);
    } else details.append(node('span', album.artist ? 'copy-name' : '', artist));
    const source = albumVisibleTracks(album);
    const release = releaseMode(album);
    details.append(' · ' + [album.year, releaseTrackSummary(source)].filter(Boolean).join(' · '));
    const title = node('h1', 'copy-name', album.title);
    info.append(node('small', 'release-type', releaseLabels[release]), title, details);
    if (release !== 'singles') info.append(collectionListeningBanner(album.tracks.map(track => track.path), source));
    const cover = albumArtwork(album, true);
    cover.dataset.queueTitle = album.title;
    queueDragSource(cover, () => source, () => orderedCollection(source, 'albums'));
    const image = cover.querySelector('img');
    const coverUrl = () => cover.querySelector('img')?.src || (album.cover ? mediaUrl(album.cover) : null);
    const showCover = () => {
      const url = coverUrl();
      const clip = album.tracks.find(track => (track.clip || track).video);
      previewCoverUrl(url, album.title, !album.cover && clipCoverSource(clip));
    };
    if (image) cover.classList.add('cover-zoom');
    cover.addEventListener('click', showCover);
    for (const control of [cover, title]) {
      control.addEventListener('contextmenu', event => {
        const actions = [albumPinAction([album]), ...queueActions(source, { resolved: true }), ...fileActions(source)];
        openContext(event, control, actions);
      });
    }
    hero.append(cover, info);
    bindQueueMenu(hero, () => source);
    addBannerPlay(hero, source, 'Воспроизвести весь релиз', 'albumTrackOrder', 'original');
    applyAlbumColor(image, hero, content);
    heading.append(node('h2', '', 'Треки'));
    buildSectionSearch(heading, 'Поиск по трекам альбома');
    const tracks = trackSorting(heading, filterSectionTracks(source), 'albumTrackOrder', 'original');
    heading.insertBefore(collectionPlay(tracks, 'Воспроизвести альбом'), heading.querySelector('.track-sort-picker'));
    content.append(heading, trackList(tracks, { getCollection: () => orderedCollection(source, 'albums') }));
  } else if (!query && (Object.hasOwn(videoCategories, view) || ((albums.length || (view === 'artists' && artistGroups.length)) && view !== 'albums'))) {
    renderBrowse(hero, content, heading);
  } else {
    hero.append(node('h1', '', query ? 'Поиск' : browseTitle(view)), node('p', '', albums.length
      ? 'Альбомов: ' + albums.length + '  ·  Папок: ' + roots.length
      : 'Твоя музыка и клипы из локальных папок'));
    if (query) {
      const artists = matchesQuery.ranked(groupTracks(), artistDocument);
      if (artists.length) content.append(searchArtistResults(artists));
    }
    const available = sortedAlbums().filter(item => !collectionArtist(item));
    let shown = available;
    if (query) shown = matchesQuery.ranked(available, albumDocument);
    else if (sectionQueries.get(localSearchKey())) {
      const albumMatcher = sectionMatcher();
      shown = available.filter(item => albumMatcher.rank(albumDocument(item)) !== Infinity);
    }
    if (!query && view === 'albums') setCategoryBanner(hero, allTracks);
    if (albums.length) {
      const sort = sortPicker('Сортировка альбомов', albumOrders, order, setAlbumOrder);
      heading.append(node('h2', '', 'Альбомы'));
      if (!query) {
        buildSectionSearch(heading, 'Поиск по альбомам');
        heading.append(collectionPlay(shown[0]?.tracks || [], 'Воспроизвести альбомы', () => shown.flatMap(albumVisibleTracks)));
      }
      heading.append(sort);
      content.append(heading);
      content.append(shown.length ? albumGrid(shown) : node('p', 'library-empty', 'Альбомы не найдены.'));
      if (query) {
        const trackHeading = node('div', 'content-head search-tracks');
        trackHeading.append(node('h2', '', 'Треки'));
        const matches = matchesQuery.ranked(visibleLibraryTracks(allTracks), trackDocument,
          found => trackSorting(trackHeading, found, 'searchTrackOrder', trackOrder));
        trackHeading.querySelector('h2').textContent = 'Треки · ' + matches.length;
        trackHeading.insertBefore(collectionPlay(matches, 'Воспроизвести найденные треки'), trackHeading.querySelector('.track-sort-picker'));
        content.append(trackHeading, matches.length ? trackList(matches, { fromSearch: true }) : node('p', 'library-empty', 'Треки не найдены.'));
      }
    } else {
      const empty = node('div', 'empty-library');
      empty.append(node('p', '', scanning ? 'Сканирую папки…' : roots.length ? 'В подключённых папках пока нет поддерживаемых файлов.' : 'Подключи папку или перетащи её в окно.'));
      if (!scanning) empty.append(button('accent-button', 'Настроить папки', () => openSettings('folder-settings')));
      content.append(empty);
    }
  }
  const browse = byId('browse-content');
  const heroTitle = hero.querySelector('h1');
  heroTitle.title = heroTitle.textContent;
  const toolbar = collectionToolbar(hero, heading);
  browse.replaceChildren(...[toolbar, hero, content].filter(Boolean));
  updateCompactCollection();
  refreshCollectionPlay(true);
  if (editingLocal) {
    const input = browse.querySelector('.section-search');
    if (input?.dataset.sectionSearch === editingLocal) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(...caret);
    }
  }
  artistBanner = hero.querySelector('.artist-banner');
  if (!hero.classList.contains('category-hero')) categoryArtwork = null;
  const visualKey = JSON.stringify([view, selected, selectedGroup, artistDiscography, playlistId, Boolean(query)]);
  if (browseVisualKey !== undefined && browseVisualKey !== visualKey) animatePage(browse);
  markCurrentRow();
  browseVisualKey = visualKey;
  updateArtistBanner();
}

function renderTrackSort() {
  const browse = byId('browse-content');
  animateLayout(browse, '[data-track].track-row', renderMain, row => row.dataset.track);
  animatePage(browse.querySelector('.track-list') || browse);
}

function syncTrackLayout() {
  const wide = trackOpen && !queueOpen && !historyOpen && video.hidden;
  if (wide !== document.body.classList.contains('track-page-wide')) {
    document.body.classList.toggle('track-page-wide', wide);
    refreshPanels();
  }
}

function currentAlbum() {
  return albumsByTrack.get(active?.path);
}

function openArtist(id = active ? artistsFor(active)[0]?.id : null, discography = false) {
  if (!id) return;
  id = artistGroupAliases.get(id) || id;
  artistVisits.set(id, Date.now());
  preferences.setItem('artist-visits', JSON.stringify(Object.fromEntries(artistVisits)));
  rememberPagePosition();
  clearTimeout(albumClick);
  closeTrackPage();
  view = 'artists';
  selected = null;
  albumBackArtist = null;
  selectedGroup = id;
  artistDiscography = discography;
  search.value = '';
  byId('library-list').querySelector('.active')?.classList.remove('active');
  renderMain();
  panel.scrollTop = 0;
  recordPage();
}

function updateNowLinks() {
  if (!active) return;
  byId('now-artist').textContent = labelFor(active);
  byId('now-artist').disabled = !artistsFor(active).length;

}

function updateTrackPage() {
  if (!trackOpen || !active) return;
  const title = byId('track-title');
  title.title = title.textContent = active.title;
  renderListeningStats();
  byId('track-artist').textContent = labelFor(active);
  byId('track-artist').disabled = !artistsFor(active).length;
  byId('track-year').textContent = active.year ? ' · ' + active.year : '';
  const feature = artwork(active.cover, active.album);
  const track = active;
  if (track.cover) feature.addEventListener('click', () => previewCover(track.cover, track.title));
  byId('track-feature-art').replaceChildren(feature);
  const album = byId('track-album');
  const associated = currentAlbum();
  album.textContent = associated ? 'Альбом: ' + associated.title : '';
  album.hidden = !associated;
  syncTrackLayout();
}

function closeTrackPage(restoreFocus = false) {
  if (!trackOpen) return;
  trackOpen = false;
  byId('track-details').hidden = true;
  byId('browse-content').hidden = false;
  syncTrackLayout();
  panel.scrollTop = trackReturn.scroll;
  markCurrentRow();
  updateCompactCollection();
  if (restoreFocus && trackReturn.trigger?.isConnected) trackReturn.trigger.focus({ preventScroll: true });
  trackReturn = undefined;
}

const scanProgress = byId('library-scan-progress');
function setScanProgress(step, stage, counts = '') {
  scanProgress.querySelector('progress').value = step;
  const title = scanProgress.querySelector('.library-scan-stage');
  if (title.textContent !== stage) title.textContent = stage;
  scanProgress.querySelector('.library-scan-counts').textContent = counts;
}

async function scan(force = false) {
  if (!native) return;
  const request = ++revision;
  scanning = true;
  scanProgress.hidden = false;
  setScanProgress(0, 'Читаю индекс медиатеки');
  let unlisten;
  byId('refresh').disabled = true;
  panel.setAttribute('aria-busy', 'true');
  renderLibrary();
  if (!albums.length) renderMain();
  try {
    unlisten = await native.event?.listen('library-scan-progress', ({ payload }) => {
      if (request !== revision || payload.request !== request) return;
      const folder = payload.root.split(/[/\\]/u).filter(Boolean).at(-1);
      setScanProgress(payload.stage === 'index' ? 2 : 1,
        payload.stage === 'index' ? 'Сохраняю индекс' : 'Читаю «' + (folder || payload.root) + '»',
        'Папки ' + payload.index + '/' + payload.total + ' · Проверено ' + payload.checked
          + ' · Треков ' + payload.found + ' · Ошибок ' + payload.skipped);
    });
    const result = await native.core.invoke('scan_library', { roots, force, request });
    if (request !== revision) return;
    for (const track of result.tracks) personal.metadata(track);
    inferMissingArtists(result.tracks);
    const grouped = { music: [], amv: [], edit: [] };
    const prefixes = roots.map(folderKey).sort((a, b) => b.length - a.length);
    for (const track of result.tracks) {
      const path = folderKey(track.path);
      const root = prefixes.find(prefix => path.startsWith(prefix + '\\'));
      const kind = folderKinds[root];
      grouped[Object.hasOwn(videoCategories, kind) ? kind : 'music'].push(track);
    }
    sourceMusicTracks = grouped.music;
    for (const kind of Object.keys(videoCategories)) {
      categoryTracks[kind] = grouped[kind];
      for (const track of categoryTracks[kind]) track.primaryArtist = primaryArtist(track);
    }
    setScanProgress(3, 'Собираю медиатеку', 'Треков ' + result.tracks.length);
    rebuildMusicLibrary();
    restoreLastTrack(result.unavailable.length > 0);
    const snapshot = albums;
    void verifyLibraryDuplicates(snapshot).finally(() => {
      if (request !== revision) return;
      setScanProgress(4, 'Медиатека готова', 'Треков ' + result.tracks.length);
      setTimeout(() => { if (request === revision) scanProgress.hidden = true; }, 700);
    });
    indexTranslations(request);
    updateTransport();
    updateNowLinks();
    updateTrackPage();
    if (result.unavailable.length || result.skipped) {
      notify('Недоступных папок: ' + result.unavailable.length + ' · Ошибок чтения: ' + result.skipped);
    }
  } catch (error) {
    if (request === revision) { scanProgress.hidden = true; notify('Не удалось прочитать папки: ' + error); }
  } finally {
    unlisten?.();
    if (request === revision) {
      scanning = false;
      byId('refresh').disabled = false;
      panel.setAttribute('aria-busy', 'false');
      renderLibrary();
      renderMain();
      if (!searchHistory.hidden) showSearchHistory();
      if (pendingPageScroll !== null) {
        panel.scrollTop = pendingPageScroll;
        pendingPageScroll = null;
      }
    }
  }
}

function indexTranslations(request) {
  const titles = new Set();
  for (const track of allTracks) {
    for (const value of [track.title, track.album, track.artist, track.primaryArtist, track.albumArtist, ...artistsFor(track).map(artist => artist.title)]) {
      if (value && /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(value)) titles.add(value);
    }
  }
  translationJob = translationJob.then(async () => {
    if (request !== revision || !titles.size) return;
    const result = await native.core.invoke('index_translations', { titles: [...titles] });
    if (request !== revision) return;
    searchDocuments = new WeakMap();
    translations = new Map(Object.entries(result).map(([title, values]) => [
      title, values.map(value => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ')),
    ]));
    if (search.value.trim()) renderMain();
  }).catch(error => console.warn('Локальный перевод:', error));
}

async function updateFolders(paths) {
  roots = [...new Map(paths.map(path => [folderKey(path), path])).values()];
  preferences.setItem('folders', JSON.stringify(roots));
  renderFolders();
  await scan();
  if (byId('settings-dialog').open) void refreshFolderStorage();
}

function folderKey(path) {
  return path.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase();
}

function chooseFolderKind(paths) {
  folderDraft = paths;
  byId('folder-kind-paths').replaceChildren(...paths.map(path => node('li', '', path)));
  const dialog = byId('folder-kind-dialog');
  dialog.returnValue = '';
  byId('folder-kind').value = 'music';
  if (!dialog.open) dialog.showModal();
}

byId('folder-kind-dialog').addEventListener('close', event => {
  const paths = folderDraft;
  folderDraft = [];
  if (event.target.returnValue !== 'save') return;
  for (const path of paths) folderKinds[folderKey(path)] = byId('folder-kind').value;
  preferences.setItem('folder-kinds', JSON.stringify(folderKinds));
  updateFolders([...roots, ...paths]);
});

async function addFolders() {
  if (!native) return notify('Выбор папок доступен в приложении Windows.');
  try {
    const folders = await native.core.invoke('select_folders');
    if (folders.length) chooseFolderKind(folders);
  } catch (error) {
    notify('Не удалось открыть выбор папок: ' + error);
  }
}

const importDialog = byId('import-dialog');
const importDestination = byId('import-destination');
let importDirectory = preferences.getItem('import-directory') || '';
let importDraft = [];
let importNextFolders = [];
let importMovesFiles = false;

function renderImportFolders(selected) {
  const choices = [...new Set([selected, importDirectory, ...roots].filter(Boolean))];
  importDestination.replaceChildren(new Option('Выбрать папку', ''), ...choices.map(path => new Option(path, path)));
  importDestination.value = selected || '';
  byId('import-submit').disabled = !importDestination.value;
  byId('open-import-folder').disabled = !roots.some(root => folderKey(importDestination.value) === folderKey(root)
    || folderKey(importDestination.value).startsWith(folderKey(root) + '\\'));
}

function showImport(paths = [], folders = [], moveFiles = false) {
  importDraft = paths;
  importNextFolders = folders;
  importMovesFiles = moveFiles;
  byId('import-description').textContent = paths.length ? (moveFiles ? 'Файлов для перемещения: ' : 'Файлов для копирования: ') + paths.length
    : 'Папка для отдельных треков и видео, которые ты перетаскиваешь в плеер.';
  byId('import-submit').textContent = paths.length ? (moveFiles ? 'Переместить' : 'Скопировать') : 'Сохранить';
  renderImportFolders(importDirectory);
  importDialog.returnValue = '';
  if (!importDialog.open) importDialog.showModal();
}

async function importFiles(paths, moveFiles = false, destination = importDirectory) {
  try {
    notify(moveFiles ? 'Перемещаю файлы в медиатеку…' : 'Копирую файлы в медиатеку…');
    const result = await native.core.invoke('import_media_files', { paths, destination, moveFiles });
    if (result.imported || result.existing) await connectImportFolder(destination);
    notify((moveFiles ? 'Перемещено: ' : 'Скопировано: ') + result.imported + (result.existing ? ' · Уже в папке: ' + result.existing : '')
      + (result.failed ? ' · Пропущено: ' + result.failed : ''));
  } catch (error) { notify('Не удалось импортировать файлы: ' + error); }
}

async function connectImportFolder(destination = importDirectory) {
  const key = folderKey(destination);
  const covered = roots.some(root => key === folderKey(root) || key.startsWith(folderKey(root) + '\\'));
  if (covered) {
    await scan();
    if (byId('settings-dialog').open) void refreshFolderStorage();
  } else await updateFolders([...roots, destination]);
}

byId('import-folder-settings').onclick = () => showImport();
importDestination.onchange = () => renderImportFolders(importDestination.value);
byId('open-import-folder').onclick = () => native?.core.invoke('open_library_folder', { path: importDestination.value })
  .catch(error => notify(String(error)));
byId('choose-import-folder').onclick = async () => {
  try {
    const [path] = await native?.core.invoke('select_folders') || [];
    if (path) renderImportFolders(path);
  } catch (error) { notify(String(error)); }
};
importDialog.addEventListener('close', async () => {
  const paths = importDraft;
  const folders = importNextFolders;
  const moveFiles = importMovesFiles;
  importDraft = [];
  importNextFolders = [];
  importMovesFiles = false;
  if (importDialog.returnValue === 'save' && importDestination.value) {
    importDirectory = importDestination.value;
    preferences.setItem('import-directory', importDirectory);
    if (paths.length) await importFiles(paths, moveFiles);
    else await connectImportFolder();
  }
  if (folders.length) chooseFolderKind(folders);
});

function replaceArt(id, track, previewUrl) {
  const previous = byId(id);
  const next = artwork(null, track.album || track.title || '', id, previous.localName);
  next.id = id;
  next.hidden = previous.hidden;
  const localDisc = Boolean(native && track && !(track.clip || track).video && !listeningRoom?.isGuest());
  if (id === 'mini-art') {
    next.type = 'button';
    next.setAttribute('aria-label', 'Открыть обложку');
    next.disabled = !previewUrl && !localDisc;
  }
  if (previewUrl) {
    showClipFrame(next, previewUrl);
    next.classList.add('cover-zoom');
    next.title = 'Открыть обложку';
    next.addEventListener('click', event => {
      if (localDisc && active === track) { event.stopPropagation(); window.openPlayingCover?.(); }
      else previewCoverUrl(previewUrl, track.title, clipCoverSource(track));
    });
    next.querySelector('img').addEventListener('error', () => {
      next.innerHTML = icon('disc');
      next.classList.remove('cover-zoom');
      next.removeAttribute('title');
      if (id === 'mini-art') next.disabled = !localDisc;
    }, { once: true });
  } else if (localDisc) {
    next.classList.add('cover-zoom');next.title='Открыть обложку';
    next.addEventListener('click',event=>{if(active===track){event.stopPropagation();window.openPlayingCover?.();}});
  }
  previous.replaceWith(next);
  if (track.path && !next.hidden) animateScale(next);
}

let playingArtwork;
let playingFrameRequest;
function trackArtworkUrl(track) {
  const source = track.clip || track;
  const cover = track.cover || source.cover;
  return track.roomCover || (!track.personalCover && source.video && clipFrames.get(source.path)) || (cover ? mediaUrl(cover) : null);
}

function updatePlayingArtwork(track, source) {
  playingFrameRequest?.abort();
  playingArtwork = trackArtworkUrl(track);
  replaceArt('now-art', track, playingArtwork);
  replaceArt('mini-art', track, playingArtwork);
  setTrackAccent(playingArtwork);
  if (track.personalCover || !source.video || clipFrames.has(source.path)) return;

  const request = playingFrameRequest = new AbortController();
  video.addEventListener('loadeddata', () => {
    if (active !== track || media !== video || listeningRoom?.isGuest()) return;
    const frame = cacheClipFrame(source.path, video);
    if (!frame) return;
    playingArtwork = frame;
    replaceArt('mini-art', track, frame);
    replaceArt('now-art', track, frame);
    setTrackAccent(frame);
    updateDiscordPresence?.();
  }, { once: true, signal: request.signal });
}

function loopTracks(tracks, ids) {
  return editQueue('Цикл', () => applyLoop(tracks, ids));
}

function applyLoop(tracks, ids) {
  if (!native || listeningRoom?.isGuest()) return;
  const entry = queue.loopSelection(tracks, ids);
  if (!entry) return;
  selection.clear();
  selectionAnchor = selectionScope = null;
  refreshSelection();
  playingPlaylistId = !ids && view === 'playlists' ? playlistId : null;
  playingCollection = playingBrowseScope = null;
  historyOpen = false;
  queueLimit = 100;
  syncLocalRepeat();
  playEntry(entry);
  if (queueOpen) showQueueSection(false);
  else notify('В цикле · ' + queue.entries.length);
}

function startQueue(track, list) {
  if (!list.length || !native || listeningRoom?.isGuest()) return;
  editQueue('Замена очереди', () => {
    playingPlaylistId = view === 'playlists' ? playlistId : null;
    playingCollection = currentCollectionKey();
    playingBrowseScope = collectionPlaybackScope();
    playEntry(queue.start(list, track));
    renderPlaybackModes();
  });
}

function playSelection(tracks) {
  const scope = currentCollectionKey();
  const current = currentCollectionTrack();
  const release = albumsByTrack.get(current?.path);
  const sameRelease = view !== 'albums' || !selected || release?.id === selected || release?.aliases?.includes(selected);
  const sameArtist = view !== 'artists' || !selectedGroup || (current && artistsFor(current)[0]?.id === selectedGroup);
  if (!queue.loopingSelection && !listeningRoom?.isGuest() && current && queue.current?.track === active && !media.paused && !media.ended
      && sameRelease && sameArtist && tracks.some(track => track.path === current.path)) {
    playingPlaylistId = view === 'playlists' ? playlistId : null;
    playingCollection = scope;
    playingBrowseScope = collectionPlaybackScope();
    listening.sample(media);
    recapPlaylist = playlists.find(playlist => playlist.id === playingPlaylistId) || null;
    queue.current.manual = false;
    const added = editQueue('Добавление подборки', () => queue.appendCollection(current === active ? tracks : tracks.filter(track => track.path !== current.path)));
    if (added) listeningRoom?.noteAdded('Треков: ' + added);
    renderQueue();
    updateTransport();
    return;
  }
  startQueue(undefined, tracks);
}

function browseTrackSortKey(category = view) {
  if (category === 'tracks') return 'tracks-numbered-order';
  if (mergedVideoView(category)) return 'amv-edit-track-order';
  return category === 'artists' ? 'artistTrackOrder' : category + '-track-order';
}

function currentCollectionKey() {
  if (search.value.trim()) return null;
  if (view === 'albums' && selected) return 'album:' + selected;
  if (view === 'artists' && selectedGroup) return 'artist:' + selectedGroup;
  if (view === 'playlists' && playlistId) return 'playlist:' + playlistId;
  return null;
}

function currentCollectionTracks() {
  if (view === 'albums') {
    const album = albums.find(item => item.id === selected || item.aliases?.includes(selected));
    return sortTracks(filterSectionTracks(albumVisibleTracks(album)), savedSort('albumTrackOrder') || 'original');
  }
  if (view === 'artists') {
    const artist = groupTracks().find(item => item.id === selectedGroup);
    const tracks = filterSectionTracks(visibleLibraryTracks(artist?.tracks || []));
    const audio = tracks.filter(track => !track.video);
    return sortTracks(audio.length ? audio : tracks, savedSort(browseTrackSortKey()) || trackOrder);
  }
  const playlist = playlists.find(item => item.id === playlistId);
  const tracks = playlistTracks(playlist);
  return sortTracks(tracks, savedSort('playlistTrackOrder') || 'original');
}

function artistQueue(groups) {
  const tracks = new Map();
  for (const group of groups) {
    for (const track of group.tracks) tracks.set(track.path, track);
  }
  return visibleLibraryTracks([...tracks.values()]);
}

function sectionTracks(category = view) {
  const pinsFirst = pinOrderEnabled(browsePinKey(category));
  if (category === 'albums') {
    const matches = sectionMatcher();
    return sortedAlbums(order, pinsFirst).filter(album => matches.rank(albumDocument(album)) !== Infinity).flatMap(albumVisibleTracks);
  }
  const order = savedSort(browseTrackSortKey(category)) || (category === 'tracks' ? 'number-asc' : trackOrder);
  const filter = tracks => {
    return category === view ? filterSectionTracks(tracks) : tracks;
  };
  if (Object.hasOwn(videoCategories, category)) return sortTracks(filter(visibleLibraryTracks(browseVideos(category))), order, pinsFirst);
  if (category === 'tracks') return sortTracks(filter(visibleLibraryTracks(allTracks)), order, pinsFirst);
  if (category === 'clips') return sortTracks(filter(visibleLibraryTracks(allTracks.filter(track => track.video || track.clip))), order, pinsFirst);
  const matches = sectionMatcher();
  const artists = groupTracks().filter(group => matches.rank(artistDocument(group)) !== Infinity);
  return sortTracks(artistQueue(artists), order, pinsFirst);
}

const statusPopupEnabled = byId('status-popup-enabled');
const statusPopupPreference = 'status-popup-automatic';
statusPopupEnabled.checked = preferences.getItem(statusPopupPreference) !== 'false';
statusPopupEnabled.addEventListener('change', () => {
  preferences.setItem(statusPopupPreference, String(statusPopupEnabled.checked));
  if (!statusPopupEnabled.checked) native?.core.invoke('dismiss_status_popup').catch(console.warn);
});
const closeToTray = byId('close-to-tray');
const closeToTrayKey = 'close-to-tray';
closeToTray.checked = preferences.getItem(closeToTrayKey) !== 'false';
function syncCloseToTray() {
  native?.core.invoke('set_close_to_tray', { enabled: closeToTray.checked }).catch(console.warn);
}
closeToTray.addEventListener('change', () => {
  preferences.setItem(closeToTrayKey, String(closeToTray.checked));
  syncCloseToTray();
});
syncCloseToTray();
const profileName = byId('room-profile-name');
let profileKey = preferences.getItem('room-profile-key');
if (!profileKey) {
  profileKey = crypto.randomUUID();
  preferences.setItem('room-profile-key', profileKey);
}
profileName.value = preferences.getItem('room-profile-name') || '';
profileName.addEventListener('input', () => preferences.setItem('room-profile-name', profileName.value.trim()));
const downloadFolder = byId('room-download-directory');
let roomDownloadRoot = preferences.getItem('room-download-directory') || '';
function updateDownloadFolder() {
  downloadFolder.textContent = roomDownloadRoot || 'Загрузки / Крутой Player';
  downloadFolder.title = downloadFolder.textContent;
}
updateDownloadFolder();
byId('choose-room-download-directory').addEventListener('click', async () => {
  try {
    const [folder] = await native?.core.invoke('select_folders') || [];
    if (!folder) return;
    roomDownloadRoot = folder;
    preferences.setItem('room-download-directory', folder);
    updateDownloadFolder();
    if (byId('settings-dialog').open) void refreshFolderStorage();
  } catch (error) { notify(String(error)); }
});
function localRoomTrack(track) {
  return allTracks.find(item => normalize(item.title) === normalize(track.title)
    && normalize(labelFor(item)) === normalize(track.artist || ''));
}
function hasRoomTrack(track) { return Boolean(localRoomTrack(track)); }
function roomDownloadDetails(track) {
  return {
    root: roomDownloadRoot || null, title: track.title, sender: track.sender || 'Участник',
    extension: track.extension || (track.video ? '.mp4' : '.mp3'),
  };
}
async function savedRoomTrackPath(track) {
  if (!native) return null;
  const downloaded = await native.core.invoke('find_room_download', roomDownloadDetails(track)).catch(() => null);
  if (downloaded) return { path: downloaded, downloaded: true };
  const local = localRoomTrack(track);
  return local ? { path: local.path, downloaded: false } : null;
}
const pendingRoomDownloads = new Set();
async function downloadRoomTrack(track, url) {
  if (!url || !native || pendingRoomDownloads.has(url)) return;
  pendingRoomDownloads.add(url);
  try {
    const existing = await savedRoomTrackPath(track);
    if (existing) return notify('Уже есть на диске · ' + existing.path);
    const result = await native.core.invoke('download_room_track', { ...roomDownloadDetails(track), url });
    if (result.existing) return notify('Уже есть на диске · ' + result.path);
    notify('Скачано: ' + result.path);
    if (byId('settings-dialog').open) void refreshFolderStorage();
  } catch (error) { notify('Не удалось скачать: ' + error); }
  finally { pendingRoomDownloads.delete(url); }
}

let savedTrackMenuRequest = 0;
async function openSavedTrackContext(event, control, track, actions) {
  if (event.defaultPrevented) return;
  const local = localRoomTrack(track);
  if (local) actions = [...actions, ...playlistActions([local.path])];
  const request = ++savedTrackMenuRequest;
  if (actions.length) openContext(event, control, actions);
  else event.preventDefault();
  const file = await savedRoomTrackPath(track);
  if (!file || request !== savedTrackMenuRequest || !control.isConnected || (actions.length && pinTarget !== control)) return;
  const reveal = file.downloaded ? ['Показать в проводнике', () => {
    void native.core.invoke('reveal_room_download', roomDownloadDetails(track)).catch(error => notify(String(error)));
  }] : explorerAction(file);
  openContext(event, control, [...actions, reveal]);
}
function downloadActions(track) {
  return track.roomUrl && !track.roomTransfer ? [['Скачать трек', () => downloadRoomTrack(track, track.roomUrl)]] : [];
}
byId('room-mini-download').addEventListener('click', () => {
  if (listeningRoom?.isGuest()) listeningRoom.downloadCurrent();
  else if (active?.roomUrl) void downloadRoomTrack(active, active.roomUrl);
});
const roomNotices = [];
let roomNoticeTimer;
function showRoomNotice(message, category) {
  if (!category) return notify(message);
  roomNotices.push(message);
  if (roomNoticeTimer) return;
  function advance() {
    const next = roomNotices.shift();
    if (!next) { roomNoticeTimer = undefined; return; }
    notify(next);
    roomNoticeTimer = setTimeout(advance, 2200);
  }
  advance();
}
let roomListeningState;
let roomNavigation;
let sharedListening = new Map();
let roomArtistListening = {};
let roomTrackListening = new Map();
try { roomArtistListening = JSON.parse(preferences.getItem('room-listening-by-artist')) || {}; } catch {}
try { roomTrackListening = new Map(Object.entries(JSON.parse(preferences.getItem('room-listening-by-track')) || {})); } catch {}
try {
  const saved = preferences.getItem('room-listening-by-profile');
  if (saved) sharedListening = new Map(Object.entries(JSON.parse(saved)));
  else for (const [name, seconds] of Object.entries(JSON.parse(preferences.getItem('room-listening-by-name')) || {})) {
    sharedListening.set('name:' + name, { name, seconds });
  }
} catch {}

function roomPeers(status) {
  return status?.peerProfiles || (status?.peers || []).map(name => ({ name, listening: true }));
}

function addRoomTrackTime(totals, title, artist, seconds) {
  const key = queueTrackKey(normalize(title), normalize(artist));
  totals.set(key, { title, artist, seconds: (totals.get(key)?.seconds || 0) + seconds });
}

setInterval(() => {
  const guest = listeningRoom?.isGuest();
  if (!roomListeningState?.playing
    || (guest ? !listeningRoom.transport()?.playing || byId('room-audio').paused : media.paused)) return;
  const changed = mergePeerListening(sharedListening, roomPeers(roomListeningState), true);
  const track = guest ? roomStatusTrack?.track : active;
  const artist = guest ? track?.artist : track?.roomUrl && labelFor(track);
  if (artist) Object.defineProperty(roomArtistListening, artist, {
    value: (Object.hasOwn(roomArtistListening, artist) ? Number(roomArtistListening[artist]) : 0) + 1,
    enumerable: true, configurable: true, writable: true,
  });
  // The host's remote tracks are already recorded by the normal playback statistics.
  const recordTrackTime = track?.title && (guest || !track.roomUrl);
  if (recordTrackTime) {
    addRoomTrackTime(roomTrackListening, track.title, guest ? track.artist || '' : labelFor(track), 1);
  }
  if (changed || artist || recordTrackTime) renderListeningStats();
}, 1000);
function saveRoomStats() {
  preferences.setItem('room-listening-by-profile', JSON.stringify(Object.fromEntries(sharedListening)));
  preferences.setItem('room-listening-by-artist', JSON.stringify(roomArtistListening));
  preferences.setItem('room-listening-by-track', JSON.stringify(Object.fromEntries(roomTrackListening)));
}
setInterval(saveRoomStats, 10000);
window.addEventListener('pagehide', saveRoomStats);
let roomStatusTrack;
let queuedRoomPlayback;
const roomQueueTracks = new Map();
let compatibilityPlayback;
let frameRequest;
let clipFrameIndex;

async function stepClip(direction, keyframes = false) {
  const guest = listeningRoom?.isGuest();
  const element = guest ? byId('room-audio') : video;
  const source = active?.clip || active;
  if (!native || (!guest && (media !== video || !source?.video)) || element.readyState < 1 || !element.videoWidth) return;
  const initialUrl = element.src;
  let path;
  try { path = guest ? await listeningRoom.framePath() : compatibilityPlayback?.path || source?.roomFile || source?.path; }
  catch { return notify('Не удалось загрузить клип для покадрового просмотра.'); }
  if (!path || element.src !== initialUrl) return;
  if (clipFrameIndex?.src !== initialUrl || clipFrameIndex.path !== path) {
    clipFrameIndex = { path, src: initialUrl, frames: [] };
  }
  const indexCache = clipFrameIndex;
  if (frameRequest?.element !== element || frameRequest.path !== path || frameRequest.src !== element.src || frameRequest.keyframes !== keyframes) {
    frameRequest = { path, element, src: element.src, keyframes, shift: 0, frames: keyframes ? indexCache.frames : [] };
  }
  const request = frameRequest;
  request.shift += direction;
  if (request.running) return;
  request.running = true;
  try {
    while (request.shift && request === frameRequest && element.src === request.src) {
      const step = Math.sign(request.shift);
      request.shift -= step;
      const time = element.seeking && request.target != null ? request.target : element.currentTime;
      const current = frames => frames.findLastIndex(position => position <= time + .0005);
      let index = current(request.frames);
      if (!request.frames.length || (!keyframes && (index < 0 || index + step < 0
          || index + step >= request.frames.length || time - request.frames[index] > 2))) {
        request.frames = await native.core.invoke('video_frames', { path, position: time, keyframes });
        if (keyframes) indexCache.frames = request.frames;
        if (request !== frameRequest || element.src !== request.src) return;
        index = current(request.frames);
      }
      const offset = keyframes && step < 0 && time - request.frames[index] > .001 ? 0 : step;
      const next = request.frames[index + offset];
      if (next == null) continue;
      request.target = next;
      if (guest) listeningRoom.noteFrameSeek();
      element.currentTime = Math.min(element.duration, Math.max(0, next + .00025));
    }
  } catch (error) { if (request === frameRequest && element.src === request.src) notify(String(error)); }
  finally { request.running = false; }
}

function notifyStatus(track, cover, manual = false) {
  if (!native || (!manual && !statusPopupEnabled.checked)) return;
  return native.core.invoke('notify_track', {
    title: track.title, artist: track.artist, cover: cover || null, manual, sender: track.sender || (roomListeningState?.host ? roomListeningState.hostName : null),
  }).catch(console.warn);
}

const trackHistoryKey = 'player-track-history';
const lastTrackKey = 'player-last-track';
let historyPending = false;
let restoredPlayback = false;
let lastTrackSave = 0;
function readJsonPreference(key) {
  try { return JSON.parse(preferences.getItem(key)); } catch { return null; }
}
const savedHistory = readJsonPreference(trackHistoryKey);
const trackHistory = Array.isArray(savedHistory)
  ? savedHistory.filter(entry => typeof entry?.title === 'string').slice(0, 51).map(entry => ({
    path: typeof entry.path === 'string' && !entry.path.startsWith('room:') ? entry.path : null,
    title: entry.title, artist: typeof entry.artist === 'string' ? entry.artist : '',
  })) : [];
let lastTrackToRestore = readJsonPreference(lastTrackKey);

function saveLastTrack(position) {
  lastTrackSave = performance.now();
  const guest = listeningRoom?.isGuest();
  const track = guest ? roomStatusTrack && localRoomTrack(roomStatusTrack.track) : active;
  if (!track?.path || track.roomUrl) return;
  const time = position ?? (guest ? byId('room-audio').currentTime : media.currentTime);
  const value = JSON.stringify({ path: track.path, position: Number.isFinite(time) ? Math.max(0, Math.floor(time * 10) / 10) : 0 });
  if (preferences.getItem(lastTrackKey) !== value) preferences.setItem(lastTrackKey, value);
}

let partialQueue;
function saveQueueState() {
  if (listeningRoom?.isGuest() || !queue.current || active !== queue.current.track || active.roomUrl) return;
  const upcoming = queue.upcoming.filter(entry => !entry.track.roomUrl && !entry.track.roomTransfer)
    .map(entry => [entry.track.path, entry.manual]);
  const value = JSON.stringify({ current: active.path, upcoming });
  // During an outage, closing the player must not commit a truncated queue.
  // An actual queue edit or advancing to a different track supersedes it.
  if (value === partialQueue) return;
  partialQueue = undefined;
  preferences.setItem('player-queue', value);
}

function restoreLastTrack(unavailable) {
  const saved = lastTrackToRestore;
  if (active || listeningRoom?.isGuest() || typeof saved?.path !== 'string') return;
  const track = libraryTrackIndex.get(saved.path)
    || [...libraryTrackIndex.values()].find(item => folderKey(item.path) === folderKey(saved.path));
  if (!track) return;
  lastTrackToRestore = null;
  const state = readJsonPreference('player-queue');
  const upcoming = state?.current === saved.path && Array.isArray(state.upcoming)
    ? state.upcoming.filter(Array.isArray).map(([path, manual]) => [libraryTrackIndex.get(path), manual === true])
      .filter(([item]) => item) : [];
  if (unavailable && state?.current === saved.path && upcoming.length < state.upcoming?.length) {
    partialQueue = JSON.stringify({ current: track.path, upcoming: upcoming.map(([item, manual]) => [item.path, manual]) });
  }
  playEntry(queue.restore(track, upcoming), { resume: false, position: Number.isFinite(saved.position) ? saved.position : 0 });
}

function historyTrack(entry) {
  return entry.path ? libraryTrackIndex.get(entry.path) : localRoomTrack(entry);
}

function recordTrackHistory(track, path, artist) {
  for (let index = trackHistory.length - 1; index >= 0; index--) {
    const entry = trackHistory[index];
    const same = path && entry.path ? folderKey(entry.path) === folderKey(path)
      : normalize(entry.title) === normalize(track.title) && normalize(entry.artist || '') === normalize(artist || '');
    if (same) trackHistory.splice(index, 1);
  }
  trackHistory.unshift({ path, title: track.title, artist });
  if (trackHistory.length > 51) trackHistory.pop();
  preferences.setItem(trackHistoryKey, JSON.stringify(trackHistory));
  saveLastTrack();
  if (!queueOpen) return;
  if (!byId('queue-content').classList.contains('repeat-current') || historyOpen) return renderQueue();
  // Keep the moving queue rows mounted while refreshing the separate history.
  const atHome = Math.abs(queuePane.scrollTop - queueHome) < 3;
  renderTrackHistory();
  positionQueue(atHome && queueScrollTarget == null);
}

function renderTrackHistory() {
  const current = listeningRoom?.isGuest() ? roomStatusTrack?.track : active;
  const currentPath = listeningRoom?.isGuest() && current ? localRoomTrack(current)?.path : current?.path;
  const entries = trackHistory.filter(entry => !current || (entry.path && currentPath
    ? folderKey(entry.path) !== folderKey(currentPath)
    : normalize(entry.title) !== normalize(current.title) || normalize(entry.artist || '') !== normalize(current.artist || '')));
  const rows = entries.slice(0, 50).reverse().map(entry => {
    const track = historyTrack(entry);
    const row = node('li', 'queue-row track-history-row');
    row.dataset.queueTrack = queueTrackKey(entry.title, entry.artist);
    const cover = track ? clipArtwork(track, track.title) : artwork(null, entry.title);
    const play = event => {
      if (track && !listeningRoom?.isGuest() && isTrackPlayClick(event)) startQueue(track, [track]);
    };
    const links = node('div', 'queue-track list-text');
    row.addEventListener('dblclick', event => {
      if (!event.target.closest('button')) play(event);
    });
    if (track) {
      bindTrackLoop(row, () => [track]);
      row.addEventListener('contextmenu', event => openContext(event, row, [
        ...queueActions([track]), ...trackPlaylistActions([track]), explorerAction(track), ...fileActions([track]),
      ]));
    }
    links.append(...queueTrackLinks(track || entry, track ? labelFor(track) : entry.artist,
      track && !listeningRoom?.isGuest() ? play : null));
    row.append(cover, links);
    return row;
  });
  const list = byId('track-history-items');
  for (const art of list.querySelectorAll('.art')) clipFrameObserver.unobserve(art);
  list.replaceChildren(...rows);
  byId('track-history-empty').hidden = rows.length > 0;
  byId('track-history-content').hidden = rows.length === 0 && !historyOpen;
}
for (const element of [audio, video]) {
  element.addEventListener('playing', () => {
    if (element !== media || !active) return;
    if (listeningRoom?.isHost() && roomNavigation) {
      roomNavigation.played = active;
      forgetRoomPrevious(active);
    }
    if (!historyPending) return;
    historyPending = false;
    restoredPlayback = false;
    recordTrackHistory(active, active.roomUrl ? null : active.path, labelFor(active));
  });
}
byId('room-audio').addEventListener('playing', () => {
  if (!listeningRoom?.isGuest() || !roomStatusTrack || roomStatusTrack.recorded) return;
  roomStatusTrack.recorded = true;
  const track = roomStatusTrack.track;
  const local = localRoomTrack(track);
  if (local) forgetRoomPrevious(local);
  recordTrackHistory(track, local?.path || null, track.artist);
});
for (const element of [audio, video, byId('room-audio')]) {
  const current = () => element === (listeningRoom?.isGuest() ? byId('room-audio') : media);
  element.addEventListener('timeupdate', () => {
    if (current() && !element.paused && performance.now() - lastTrackSave >= 4000) saveLastTrack();
  });
  element.addEventListener('seeked', () => { if (current()) saveLastTrack(); });
}

window.showStatusPopup = () => {
  if (listeningRoom?.isGuest() && roomStatusTrack) {
    return notifyStatus(roomStatusTrack.track, roomStatusTrack.cover, true);
  }
  return notifyStatus(active ? { title: active.title, artist: labelFor(active) }
    : { title: 'Ничего не играет', artist: '' }, active ? playingArtwork : null, true);
};

async function saveBeforeExit() {
  saveQueueState();
  saveLastTrack();
  listening.sample(media);
  if (listeningRoom?.isGuest()) recapGuest.sample(recapRoomMedia);
  saveRoomStats();
  discordListening.flush();
  if (volumeSaveTimer) saveVolume();
  rememberPagePosition();
  persistPages();
  const saved = await Promise.all([flushPreferences(), listening.flush(), recapJournal.flush(), listeningJournal.flush()]);
  return saved.every(Boolean) && flushPreferences();
}

// Managed profile backups never replace live browser state. Restoration occurs on the next launch.
const backupSection = byId('backup-settings');
const backupSelect = byId('backup-select');
const backupStatus = byId('backup-status');
const backupKinds = { manual: 'Ручной', 'before-upgrade': 'Перед обновлением', 'before-restore': 'Перед восстановлением' };
let backupInventory, backupBusy = false;
function backupLabel(item) {
  return new Date(item.createdMs).toLocaleString('ru-RU') + ' · ' + (backupKinds[item.kind] || item.kind)
    + ' · ' + item.tracks + ' тр. · ' + Math.max(.1, Math.round(item.bytes / 104857.6) / 10) + ' МБ';
}
function backupControls() {
  byId('backup-create').disabled = backupBusy || !native;
  byId('backup-refresh').disabled = backupBusy || !native;
  byId('backup-restore').disabled = backupBusy || !backupSelect.value || !!backupInventory?.pending;
  byId('backup-cancel').hidden = !backupInventory?.pending;
  byId('backup-cancel').disabled = backupBusy;
  backupSelect.disabled = backupBusy;
}
async function refreshBackups() {
  if (!native) return;
  const previous = backupSelect.value;
  backupInventory = await native.core.invoke('list_profile_backups');
  backupSelect.replaceChildren(...backupInventory.backups.map(item => {
    const option = node('option', '', backupLabel(item)); option.value = item.id; return option;
  }));
  if (backupInventory.backups.some(item => item.id === previous)) backupSelect.value = previous;
  const status = [];
  if (backupInventory.pending) {
    const item = backupInventory.backups.find(item => item.id === backupInventory.pending);
    status.push('Запланировано восстановление при следующем запуске: ' + (item ? backupLabel(item) : backupInventory.pending));
  }
  if (backupInventory.status) status.push(backupInventory.status);
  if (backupInventory.unreadable) status.push('Недоступных или повреждённых снимков: ' + backupInventory.unreadable);
  if (!status.length) status.push(backupInventory.backups.length ? 'Снимки хранятся на этом компьютере.' : 'Снимков пока нет.');
  backupStatus.textContent = status.join(' · ');
  backupControls();
}
async function backupOperation(action) {
  if (backupBusy || !native) return;
  backupBusy = true; backupControls();
  try { await action(); await refreshBackups(); }
  catch (error) { backupStatus.textContent = String(error); }
  finally { backupBusy = false; backupControls(); }
}
if (backupSection && native) {
  byId('backup-select').onchange = backupControls;
  byId('backup-refresh').onclick = () => backupOperation(async () => {});
  byId('backup-create').onclick = () => backupOperation(async () => {
    if (!await saveBeforeExit()) throw Error('Не удалось записать текущие настройки. Снимок не создан.');
    const saved = await native.core.invoke('create_profile_backup');
    notify('Снимок профиля сохранён.');
    await refreshBackups(); backupSelect.value = saved.id;
  });
  byId('backup-restore').onclick = () => {
    const selected = backupInventory?.backups.find(item => item.id === backupSelect.value);
    if (!selected || backupInventory.pending) return;
    fileDialog('Восстановить этот снимок?', backupLabel(selected)
      + '. Текущие настройки, история, обложки и 3D-сцена будут заменены при следующем запуске. Перед заменой плеер сохранит отдельный аварийный снимок. Файлы музыки не изменятся.',
    'Запланировать восстановление', async () => {
      await native.core.invoke('schedule_profile_restore', { id: selected.id });
      await refreshBackups();
      notify('Восстановление запланировано. Закрой и открой плеер, когда будет удобно.');
    });
  };
  byId('backup-cancel').onclick = () => backupOperation(() => native.core.invoke('cancel_profile_restore'));
  byId('settings-dialog').addEventListener('beforetoggle', event => {
    if (event.newState === 'open') void backupOperation(async () => {});
  });
  // Surface startup restore/backup errors even when the Settings page isn't open.
  setTimeout(() => {
    void native.core.invoke('list_profile_backups').then(info => {
      if (info.status?.startsWith('Не удалось')) notify(info.status);
    }).catch(() => {});
  }, 1400);
  backupControls();
} else if (backupSection) backupSection.hidden = true;

let quittingPlayer = false;
window.quitFromTray = async () => {
  if (quittingPlayer) return false;
  quittingPlayer = true;
  try {
    if (await saveBeforeExit() === false) {
      notify('Не удалось сохранить настройки. Плеер не закрыт; проверь хранилище и повтори выход.');
      return false;
    }
    await native.core.invoke('quit_player');
    return true;
  } catch (error) {
    notify('Не удалось закрыть плеер: ' + String(error) + '. Повтори выход.');
    return false;
  } finally {
    quittingPlayer = false;
  }
};

function playEntry(entry, { resume = true, position = 0, previousInRoom = false } = {}) {
  if (!entry || !native) return;
  const { track } = entry;
  if (listeningRoom?.isGuest()) return;
  if (track.roomTransfer) {
    if (track.roomTransfer.state === 'error') return notify('Не удалось загрузить «' + track.title + '».');
    queuedRoomPlayback = entry.id;
    return notify('Ожидаю загрузку «' + track.title + '».');
  }
  queuedRoomPlayback = undefined;
  restoredPlayback = !resume;
  lastTrackToRestore = null;
  compatibilityPlayback = undefined;
  frameRequest = undefined;
  if (queue.current !== entry) {
    queue.select(entry.id);
    renderPlaybackModes();
  }
  if (roomNavigation && listeningRoom?.isHost() && roomNavigation.played !== track) {
    if (roomNavigation.played && !previousInRoom && !queue.loopingSelection) {
      roomNavigation.previous.push(roomNavigation.played);
      if (roomNavigation.previous.length > 50) roomNavigation.previous.shift();
    }
    roomNavigation.played = null;
  }
  listening.sample(media);
  listening.flush();
  recapPlaylist = !entry.manual && playlists.find(playlist => playlist.id === playingPlaylistId && playlist.paths.includes(track.path)) || null;
  const album = albumsByTrack.get(track.path);
  if (album && resume) {
    albumPlays.set(album.id, Date.now());
    preferences.setItem('album-plays', JSON.stringify(Object.fromEntries(albumPlays)));
  }
  active = track;
  discordPlaybackRevision++;
  byId('room-mini-download').hidden = !track.roomUrl || hasRoomTrack(track);
  byId('room-local-sender').textContent = track.sender ? 'Транслирует ' + track.sender : '';
  historyPending = true;
  const source = track.clip || track;
  const clipFullscreen = document.body.classList.contains('clip-fullscreen');
  if (coverViewer.open || clipFullscreenTarget === true || (clipFullscreen && clipFullscreenTarget !== false)) {
    syncPlaybackView();
  }
  if (clipFullscreen && source.video) {
    clipClick = null;
    revealClipControls();
  }
  for (const element of [audio, video]) {
    element.pause();
    element.removeAttribute('src');
    element.load();
  }
  media = source.video ? video : audio;
  media.loop = queue.repeat === 'one';
  updatePlayingArtwork(track, source);
  byId('now-art').hidden = source.video;
  video.hidden = !source.video;
  visual.refresh();
  if (navigator.mediaSession) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: labelFor(track),
      album: track.album || '',
    });
  }
  byId('playback-error').textContent = '';
  const title = byId('now-title');
  title.title = title.textContent = byId('mini-title').textContent = track.title;
  title.disabled = false;
  byId('open-current-track').disabled = false;
  byId('mini-artist').textContent = labelFor(track);
  animateTrackChange(title, byId('now-artist'));
  animateTrackChange(byId('mini-title'), byId('mini-artist'));
  byId('mini-artist').disabled = !artistsFor(track).length;
  updateNowLinks();
  media.volume = localVolume;
  const localPath = source.roomFile || source.path;
  media.src = mediaUrl(localPath);
  if (position > 0) {
    media.currentTime = Math.min(position, source.duration > 0 ? Math.max(0, source.duration - .1) : position);
  }
  listening.start(track, media);
  const preparation = { resume };
  const waiting = listeningRoom?.prepareTrack(String(entry.id), media);
  pendingPlayback = waiting ? preparation : undefined;
  waveformPeaks = [];
  normalization.setAnalysis(null, true);
  normalization.activate();
  const started = media;
  const start = () => {
    if (started !== media || active !== track || queue.current?.id !== entry.id) return;
    if (!preparation.resume) {
      updateTransport();
      return;
    }
    return started.play();
  };
  const playback = waiting
    ? waiting.then(() => {
      if (pendingPlayback !== preparation) return;
      pendingPlayback = undefined;
      return start();
    })
    : start();
  Promise.resolve(playback).then(() => {
    if (started !== media || active !== track || queue.current?.id !== entry.id || started.paused) return;
    return notifyStatus({ title: track.title, artist: labelFor(track) }, playingArtwork);
  }).catch(error => {
    if (started === media && active === track && error.name !== 'AbortError') void showMediaError();
  });
  void loadWaveform(localPath);
  markCurrentRow();
  updateTransport();
  updateTrackPage();
  renderQueue();
  if (album) {
    if (libraryMode !== 'playlists' && libraryReleaseOrder() === 'recent') renderLibrary();
    if (order === 'recent' && view === 'albums' && !selected && !search.value) renderMain();
  }
}

function normalizationAlbumPaths() {
  if (!active) return [];
  const album = albumsByTrack.get(active.path);
  if (!album || playingCollection !== 'album:' + album.id) return [];
  return [...new Set(album.tracks.filter(track => !track.roomUrl && !track.clip?.roomUrl).map(track => (track.clip || track).path))];
}

async function loadWaveform(path) {
  const request = ++waveformRevision;
  for (const timeline of timelines) timeline.title = '';
  try {
    const analysis = await native.core.invoke('track_waveform', { path, albumPaths: [] });
    if (request !== waveformRevision) return;
    waveformPeaks = analysis.peaks;
    normalization.setAnalysis(analysis);
    rememberTrackMood(active, analysis);
    updateTransport();
    const albumPaths = normalization.enabled ? normalizationAlbumPaths() : [];
    if (albumPaths.length) {
      try {
        const albumAnalysis = await native.core.invoke('track_waveform', { path, albumPaths });
        if (request === waveformRevision) normalization.setAnalysis(albumAnalysis);
      } catch (error) {
        if (request === waveformRevision) report('Анализ громкости альбома', error);
      }
    }
  } catch (error) {
    if (request === waveformRevision) {
      for (const timeline of timelines) timeline.title = String(error);
    }
  }
}

function refreshCurrentLoudness() {
  if (!active || !normalization.enabled || listeningRoom?.isGuest()) return;
  const source = active.clip || active;
  void loadWaveform(source.roomFile || source.path);
}

function rememberTrackMood(track, analysis) {
  if (!analysis.peaks?.length || !track?.path || track.roomUrl || track.mood || annotationsFor(track).mood) return;
  const key = folderKey(track.path);
  const saved = moodEstimates.get(key);
  if (saved && saved.fileDate === track.fileDate && saved.pcmHash === analysis.pcmHash) return;
  const mood = estimateTrackMood(analysis, (track.clip || track).duration || track.duration);
  if (!mood && !saved) return;
  const estimate = { path: key, fileDate: track.fileDate, pcmHash: analysis.pcmHash, mood };
  moodEstimates.set(key, estimate);
  styleCache.delete(track);
  searchDocuments.delete(track);
  listeningJournal.setMood(estimate);
  if (byId('stats-dialog').open) void journalStats.refresh(true);
}

byId('normalize-volume').addEventListener('change', refreshCurrentLoudness);

async function showMediaError() {
  const status = byId('playback-error');
  const track = active;
  if (!native || !track) return;
  const source = track.clip || track;
  const target = media;
  if (compatibilityPlayback?.track === track) {
    if (compatibilityPlayback.loading) return;
    status.textContent = 'Не удалось воспроизвести файл.';
    return;
  }
  const attempt = { track, resume: pendingPlayback?.resume ?? true, loading: true };
  compatibilityPlayback = pendingPlayback = attempt;
  status.textContent = 'Готовлю файл для воспроизведения…';
  try {
    attempt.path = await native.core.invoke('prepare_compatible_media', { path: source.roomFile || source.path, video: target === video });
    if (compatibilityPlayback !== attempt || active !== track || target !== media) return;
    attempt.loading = false;
    target.src = mediaUrl(attempt.path);
    status.textContent = '';
    await listeningRoom?.prepareTrack(String(queue.current.id), target);
    if (pendingPlayback !== attempt) return;
    pendingPlayback = undefined;
    if (attempt.resume) await target.play();
  } catch (error) {
    if (compatibilityPlayback !== attempt || active !== track) return;
    attempt.loading = false;
    if (pendingPlayback === attempt) pendingPlayback = undefined;
    status.textContent = 'Не удалось воспроизвести файл. ' + String(error);
    report('Воспроизведение', status.textContent, track.title);
  }
}

for (const control of document.querySelectorAll('.transport-track, .now-content, #track-feature-art, #track-title, #track-artist, #track-album')) {
  control.addEventListener('contextmenu', event => {
    if (event.defaultPrevented) return;
    if (listeningRoom?.isGuest()) {
      if (roomStatusTrack?.track) {
        const track = roomStatusTrack.track;
        const actions = track.playable ? [['Скачать трек', () => listeningRoom.downloadCurrent()]] : [];
        void openSavedTrackContext(event, control, track, actions);
      }
      return;
    }
    if (!active) return;
    const actions = [...queueActions([active]), ...downloadActions(active)];
    if (active.roomUrl) void openSavedTrackContext(event, control, active, actions);
    else openContext(event, control, [...actions, ...trackPlaylistActions([active]), trackPinAction([active.path]), explorerAction(active), ...fileActions([active])]);
  });
}

function move(step) {
  if (!native || listeningRoom?.isGuest()) return;
  let entry = step === 1 ? queue.next() : queue.target(step);
  if (entry?.track.roomTransfer?.state === 'error') {
    for (let i = queue.entries.indexOf(entry) + step; i >= 0 && i < queue.entries.length; i += step) {
      if (queue.entries[i].track.roomTransfer?.state !== 'error') { entry = queue.entries[i]; break; }
    }
  }
  if (entry) playEntry(entry);
}

function nextTrack(manual = false) {
  if (listeningRoom?.isGuest()) {
    if (manual) void listeningRoom.stepShared(1);
    return;
  }
  const hasUpcoming = queue.position + 1 < queue.entries.length;
  const random = manual || (randomAfterQueue.checked && queue.repeat === 'off');
  if (!queue.loopingSelection && !hasUpcoming && random && allTracks.length) {
    const visible = visibleLibraryTracks(allTracks);
    const candidates = visible.filter(track => track.path !== active?.path);
    const pool = candidates.length ? candidates : visible;
    if (!pool.length) return;
    queue.add(pool[Math.floor(Math.random() * pool.length)]);
  }
  move(1);
}

function roomNextEntry() {
  if (queue.loopingSelection) return queue.target(1);
  const available = entry => entry !== queue.current && entry.track.roomTransfer?.state !== 'error';
  return queue.upcoming.find(available);
}

function localPreviousTrack(current) {
  const title = normalize(current?.title || '');
  const artist = normalize(current?.path ? labelFor(current) : current?.artist || '');
  return roomNavigation?.local.find(track => track !== current
    && (normalize(track.title) !== title || normalize(labelFor(track)) !== artist));
}

function forgetRoomPrevious(track) {
  const index = roomNavigation?.local.indexOf(track) ?? -1;
  if (index >= 0) roomNavigation.local.splice(index, 1);
}

function playRoomPrevious(track) {
  if (!track) return;
  forgetRoomPrevious(track);
  playEntry(queue.beforeCurrent(track), { previousInRoom: true });
}

function seekTo(seconds) {
  if (listeningRoom?.isGuest()) return listeningRoom.seekShared(seconds);
  if (!Number.isFinite(seconds) || !Number.isFinite(media.duration) || media.duration <= 0) return;
  media.currentTime = Math.max(0, Math.min(seconds, media.duration));
  if (listeningRoom?.isHost()) roomSeekRevision++;
}

function seekBy(seconds) {
  if (listeningRoom?.isGuest()) seekTo(listeningRoom.transport().position + seconds);
  else if (active) seekTo(media.currentTime + seconds);
}

function previousTrack() {
  if (listeningRoom?.isGuest()) return void listeningRoom.stepShared(-1);
  if (queue.loopingSelection) return move(-1);
  if (listeningRoom?.isHost()) {
    const track = roomNavigation?.previous.pop() || localPreviousTrack(active);
    if (track) playRoomPrevious(track);
    else if (media.currentTime > 0) seekTo(0);
    return;
  }
  if (media.currentTime > 3 && !media.ended && queue.upcoming.length) return seekTo(0);
  if (queue.position === 0) {
    const inQueue = new Set(queue.entries.map(entry => folderKey(entry.track.path)));
    const older = [];
    for (const entry of trackHistory) {
      const track = historyTrack(entry);
      if (!track || inQueue.has(folderKey(track.path))) continue;
      inQueue.add(folderKey(track.path));
      older.push(track);
    }
    queue.prependHistory(older.reverse());
  }
  if (queue.target(-1)) move(-1);
  else if (media.currentTime > 0) seekTo(0);
}

function queueSelectionKey(entry) { return 'queue:' + entry.id; }

function removeQueueSelection(content, fallback) {
  const ids = selectionScope === content && (fallback === undefined || selection.has('queue:' + fallback))
    ? new Set([...selection].map(key => Number(key.slice(6)))) : new Set([fallback]);
  if (listeningRoom?.isHost()) {
    listeningRoom.editSharedQueue({ kind: 'remove', tracks: [...ids].map(String) });
    return;
  }
  editQueue('Удаление из очереди', () => queue.removeUpcoming(ids));
  if (selectionScope === content) {
    selection.clear();
    selectionAnchor = null;
  }
  renderQueue();
  updateTransport();
}

function removePlayingEntry(id) {
  if (listeningRoom?.isHost()) return listeningRoom.editSharedQueue({ kind: 'removeCurrent', track: String(id) });
  editQueue('Удаление текущего трека', () => applyPlayingRemoval(id));
}

function applyPlayingRemoval(id) {
  if (!active || queue.current?.id !== id) return;
  const next = queue.removeCurrent(id);
  if (next && !next.track.roomTransfer) return playEntry(next);

  clearCurrentPlayback(next);
}

function clearCurrentPlayback(next) {
  pausePlayback();
  pendingPlayback = undefined;
  active = null;
  markCurrentRow();
  historyPending = false;
  if (roomNavigation) roomNavigation.played = null;
  lastTrackToRestore = null;
  preferences.removeItem(lastTrackKey);
  preferences.removeItem('player-queue');
  media.removeAttribute('src');
  media.load();
  closeTrackPage();
  if (document.body.classList.contains('clip-fullscreen')) void setFullscreen(false);
  video.hidden = true;
  byId('now-art').hidden = false;
  playingFrameRequest?.abort();
  playingArtwork = null;
  replaceArt('now-art', {}, null);
  replaceArt('mini-art', {}, null);
  setTrackAccent(null);
  byId('mini-title').textContent = 'Трек не выбран';
  byId('now-title').textContent = 'Ничего не играет';
  byId('now-title').disabled = true;
  byId('now-title').removeAttribute('title');
  byId('mini-artist').textContent = '';
  byId('mini-artist').disabled = true;
  byId('now-artist').textContent = 'Выбери трек в медиатеке';
  byId('now-artist').disabled = true;
  byId('open-current-track').disabled = true;
  byId('playback-error').textContent = '';
  byId('room-local-sender').textContent = '';
  byId('room-mini-download').hidden = true;
  if (navigator.mediaSession) navigator.mediaSession.metadata = null;
  waveformRevision++;
  waveformPeaks = [];
  normalization.setAnalysis(null, true);
  for (const row of panel.querySelectorAll('[data-track].active')) row.classList.remove('active');
  renderQueue();
  updateTransport();
  if (next) playEntry(next);
}

const expandOnHover = byId('queue-expand-hover');
expandOnHover.checked = preferences.getItem('queue-expand-hover') === 'true';
let largeCurrent = preferences.getItem('queue-large-current') === 'true';
expandOnHover.addEventListener('change', () => {
  preferences.setItem('queue-expand-hover', String(expandOnHover.checked));
  renderQueue();
});

function setupCurrentCard(card) {
  if (!card) return;
  const art = card.querySelector('.art');
  const label = card.querySelector('.list-text');
  const toggle = iconButton('expand', 'Развернуть обложку', () => {
    clearTimeout(timer);
    largeCurrent = card.dataset.large !== 'true';
    preferences.setItem('queue-large-current', String(largeCurrent));
    resize(largeCurrent);
  });
  toggle.classList.add('current-size');
  card.append(toggle);
  let timer;
  function resize(large, animate = true) {
    if (!card.isConnected || card.dataset.large === String(large)) return;
    const motion = animate && motionEnabled();
    const before = motion && art.getBoundingClientRect();
    const height = card.getBoundingClientRect().height;
    for (const item of [card, art, label]) {
      for (const effect of item.getAnimations()) if (effect.id === 'current-size') effect.cancel();
    }
    card.dataset.large = String(large);
    toggle.innerHTML = icon(large ? 'collapse' : 'expand');
    toggle.title = large ? 'Свернуть обложку' : 'Развернуть обложку';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(large));
    if (!motion) return;
    const timing = { id: 'current-size', duration: large ? 290 : 235, easing: settle };
    const after = art.getBoundingClientRect();
    if (!after.width || !before.width) return;
    const delta = 'translate(' + (before.left - after.left) + 'px,' + (before.top - after.top) + 'px) scale(' + before.width / after.width + ')';
    art.animate([{ transformOrigin: 'top left', transform: delta }, { transformOrigin: 'top left', transform: 'none' }], timing);
    const end = card.getBoundingClientRect().height;
    card.animate([{ height: height + 'px' }, { height: end + 'px' }], timing);
    label.animate([{ opacity: .18, translate: '0 4px' }, { opacity: 1, translate: 'none' }], timing);
  }
  resize(largeCurrent, false);
  card.addEventListener('pointerenter', event => {
    clearTimeout(timer);
    if (!expandOnHover.checked || largeCurrent || event.pointerType !== 'mouse' || event.buttons) return;
    timer = setTimeout(() => {
      if (card.matches(':hover') && !card.ownerDocument.body.hasAttribute('data-queue-reordering')) resize(true);
    }, 140);
  });
  card.addEventListener('pointerleave', () => {
    clearTimeout(timer);
    if (!largeCurrent) timer = setTimeout(() => resize(false), 120);
  });
}

function currentBroadcastCaption() {
  const sender = active?.sender || (roomListeningState?.host ? roomListeningState.hostName : '');
  if (!sender) return 'Сейчас играет';
  return (media.paused ? 'На паузе · ' : 'Транслирует ') + sender;
}
function renderQueue() {
  const content = byId('queue-content');
  const pane = content.closest('.now-panel');
  const atHome = Math.abs(pane.scrollTop - queueHome) < 3;
  const update = () => {
    paintQueue(content);
    if (queueOpen) setupCurrentCard(content.querySelector('.queue-current'));
    activeQueuePreview?.restore();
    if (queueOpen) positionQueue(atHome && !historyOpen && queueScrollTarget == null);
  };
  if (queueOpen) animateQueueChange(content, update);
  else update();
}

function positionQueue(reset = false) {
  const content = byId('queue-content');
  const pane = content.closest('.now-panel');
  const header = pane.querySelector('.panel-head');
  // The full history lives above the queue, including its last row and bottom gap.
  const history = byId('track-history-content');
  queueHome = history.hidden ? 0 : history.offsetTop + history.offsetHeight;
  content.style.minHeight = Math.max(0, pane.clientHeight - header.offsetHeight + queueHome) + 'px';
  if (reset) pane.scrollTop = queueHome;
}

function updateQueueButton() {
  byId('side-title').textContent = queueOpen ? (historyOpen ? 'История' : 'Очередь') : 'Сейчас играет';
  const toggle = byId('queue-toggle');
  toggle.innerHTML = icon(queueOpen && !historyOpen ? 'history' : 'queue');
  toggle.title = !queueOpen || historyOpen ? 'Показать очередь' : 'Показать историю';
  toggle.setAttribute('aria-label', toggle.title);
  toggle.setAttribute('aria-pressed', String(queueOpen));
  byId('close-queue').hidden = !queueOpen;
}

function syncLocalRepeat() {
  preferences.setItem('repeat', queue.repeat);
  media.loop = queue.repeat === 'one';
  renderPlaybackModes();
}

function setRepeatMode(mode) {
  editQueue('Режим повтора', () => {
    const first = queue.setRepeat(mode);
    syncLocalRepeat();
    if (first && !queue.current) playEntry(first);
    else {
      renderQueue();
      updateTransport();
    }
  });
}

function cycleRepeat() {
  if (listeningRoom?.isGuest()) return listeningRoom.cycleRepeat();
  setRepeatMode(repeatModes[(repeatModes.indexOf(queue.repeat) + 1) % repeatModes.length]);
}

function displayRepeat(control, mode) {
  if (control.dataset.mode === mode) return;
  control.dataset.mode = mode;
  control.innerHTML = icon(mode === 'one' ? 'repeatOne' : 'repeat');
  control.title = { off: 'Повтор выключен', all: 'Повтор очереди', one: 'Повтор одного трека' }[mode];
  control.setAttribute('aria-label', control.title);
  control.setAttribute('aria-pressed', String(mode !== 'off'));
}

function queueLoopButton(mode) {
  const control = iconButton('repeat', '', cycleRepeat);
  control.classList.add('queue-loop');
  displayRepeat(control, mode);
  return control;
}

function paintQueue(content) {
  updateQueueButton();
  const layoutChanged = document.body.classList.contains('side-panel-open') !== queueOpen;
  document.body.classList.toggle('side-panel-open', queueOpen);
  if (layoutChanged && document.body.dataset.albumFullscreen) refreshPanels();
  visual.refresh();
  byId('now-content').hidden = listeningRoom?.isGuest() || (queueOpen && !document.body.classList.contains('clip-fullscreen'));
  byId('track-queue').setAttribute('aria-pressed', String(queueOpen));
  syncTrackLayout();
  content.hidden = !queueOpen;
  listeningRoom?.updatePreview();
  if (!queueOpen) return;
  const repeat = listeningRoom?.isGuest() ? listeningRoom.repeatMode() : queue.repeat;
  content.classList.toggle('in-cycle', repeat === 'all');
  content.classList.toggle('repeat-current', repeat !== 'off');
  content.classList.toggle('repeat-one', repeat === 'one');
  for (const cover of content.querySelectorAll('.art')) {
    if (!cover.closest('.queue-insert-preview')) clipFrameObserver.unobserve(cover);
  }
  const history = byId('track-history-content');
  content.replaceChildren(history);
  history.hidden = !trackHistory.length;
  renderTrackHistory();
  if (listeningRoom?.renderQueue(content, queueLoopButton)) return;
  if (active) {
    const current = node('div', 'queue-current');
    const description = node('div', 'list-text');
    const artist = labelFor(active);
    current.dataset.queueTrack = queueTrackKey(active.title, artist);
    const entryId = queue.current?.id;
    current.dataset.queueCurrentEntry = String(entryId ?? '');
    description.append(node('small', 'queue-current-broadcast', currentBroadcastCaption()), ...queueTrackLinks(active, artist));
    const art = playingArtwork
      ? artwork(null, active.album || active.title, 'cover-zoom', 'button', false, playingArtwork)
      : clipArtwork(active, active.album || active.title);
    if (playingArtwork) {
      art.type = 'button';
      art.setAttribute('aria-label', 'Открыть обложку');
      art.onclick = () => window.openPlayingCover();
    }
    current.append(art, description);
    const track = active;
    bindLoopGesture(current, () => () => loopTracks([], new Set([entryId])));
    const remove = () => removePlayingEntry(entryId);
    if (entryId !== undefined) current.append(iconButton('close', 'Удалить из очереди', remove));
    current.addEventListener('contextmenu', event => {
      const actions = [...queueActions([track]), ...downloadActions(track), ...(!track.roomUrl ? [...trackPlaylistActions([track]), explorerAction(track), ...fileActions([track])] : [])];
      if (entryId !== undefined) actions.push(['Удалить из очереди', remove]);
      if (track.roomUrl) void openSavedTrackContext(event, current, track, actions);
      else if (actions.length) openContext(event, current, actions);
    });
    current.dataset.roomCurrent = '';
    content.append(current);
    listeningRoom?.updateBuffering();
  }
  const upcoming = queue.upcoming;
  const heading = node('div', 'queue-heading');
  const headingText = repeat === 'all' ? 'В цикле · ' + queue.entries.length
    : (repeat === 'one' ? 'В ожидании · ' : 'Далее · ') + upcoming.length;
  heading.append(node('h3', '', headingText));
  if (queue.entries.length) heading.append(queueLoopButton(queue.repeat));
  if (upcoming.length || queue.entries.length > 1) heading.append(button('queue-clear', 'Очистить очередь', () => {
    if (listeningRoom?.isHost()) return listeningRoom.editSharedQueue({ kind: 'clear' });
    editQueue('Очистка очереди', () => queue.clearUpcoming());
    syncLocalRepeat();
    renderQueue();
    updateTransport();
  }));
  content.append(heading);
  if (!upcoming.length) {
    if (!queue.loopingSelection) content.append(node('p', 'library-empty', 'Добавь трек кнопкой «+» рядом с ним.'));
    return;
  }
  const order = upcoming.map(queueSelectionKey);
  if (selectionScope === content) {
    const activeKeys = new Set(order);
    for (const key of selection) if (!activeKeys.has(key)) selection.delete(key);
  }
  function appendRow(entry, before = null) {
    const row = node('div', 'queue-row');
    const key = queueSelectionKey(entry);
    bindLoopGesture(row, () => {
      const ids = selectionScope === content && selection.has(key)
        ? queue.upcoming.filter(e => selection.has(queueSelectionKey(e))).map(e => e.id) : [entry.id];
      return () => loopTracks([], new Set(ids));
    });
    row.dataset.selectionKey = key;
    row.dataset.selected = String(selection.has(key));
    row.addEventListener('click', event => {
      if (!event.detail || event.target.closest('.icon-button')
          || (event.target.closest('[data-queue-link]') && !event.ctrlKey && !event.shiftKey)) return;
      selectItem(event, content, key, queue.upcoming.map(queueSelectionKey));
    }, true);
    row.addEventListener('contextmenu', event => {
      if (!selection.has(key)) selectItem(event, content, key, queue.upcoming.map(queueSelectionKey));
      const picked = queue.upcoming.filter(item => selection.has(queueSelectionKey(item)));
      const actions = [['Удалить из очереди', () => removeQueueSelection(content, entry.id)], ...downloadActions(entry.track)];
      if (picked.length && picked.every(item => !item.track.roomTransfer)) {
        actions.unshift(['Добавить в цикл',
          () => loopTracks([], new Set(picked.map(item => item.id)))]);
      }
      if (entry.track.roomUrl && !entry.track.roomTransfer) void openSavedTrackContext(event, row, entry.track, actions);
      else if (entry.track.roomUrl) openContext(event, row, actions);
      else {
        const tracks = picked.map(item => item.track);
        openContext(event, row, [...actions, ...trackPlaylistActions(tracks), explorerAction(entry.track), ...fileActions(tracks)]);
      }
    });
    const cover = clipArtwork(entry.track, entry.track.album);
    row.dataset.queueEntry = String(entry.id);
    const artist = labelFor(entry.track);
    row.dataset.queueTrack = queueTrackKey(entry.track.title, artist);
    listeningRoom?.markDownload(cover, entry.track.roomUrl, entry.track.proposal, Boolean(entry.track.roomFile));
    const playQueued = event => {
      if (isTrackPlayClick(event)) playEntry(entry);
    };
    const description = node('div', 'queue-track list-text');
    reorderQueueRow(row, content, {
      picked: () => selectionScope === content && selection.has(key)
        ? queue.upcoming.filter(item => selection.has(queueSelectionKey(item))).map(item => String(item.id))
        : [String(entry.id)],
      loadMore(event) {
        const pane = content.closest('.now-panel');
        const bounds = pane.getBoundingClientRect();
        if (event.clientY > bounds.bottom - 38 && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 45 && more.isConnected) appendMore();
      },
      drop(ids, anchor, after) {
        if (listeningRoom?.isHost()) {
          return listeningRoom.editSharedQueue({ kind: 'move', tracks: [...ids], anchor, after });
        }
        if (editQueue('Порядок очереди', () => queue.moveGroupBeside(new Set([...ids].map(Number)), Number(anchor), after)).length) renderQueue();
      },
    });
    row.addEventListener('dblclick', event => {
      if (!event.target.closest('button, .art')) playQueued(event);
    });
    description.append(...queueTrackLinks(entry.track, artist));
    cover.addEventListener('dblclick', event => {
      if (event.ctrlKey || event.shiftKey) return;
      const image = cover.querySelector('img');
      previewCoverUrl(image?.src, entry.track.title, clipCoverSource(entry.track));
    });
    const actions = node('div', 'queue-row-actions');
    if (entry.track.roomUrl && !entry.track.roomTransfer) actions.append(iconButton('plus', 'Скачать трек', () => downloadRoomTrack(entry.track, entry.track.roomUrl)));
    actions.append(iconButton('close', 'Удалить из очереди', () => removeQueueSelection(content, entry.id)));
    row.append(cover, description, actions);
    content.insertBefore(row, before);
  }
  for (const entry of upcoming.slice(0, queueLimit)) appendRow(entry);
  const more = button('more-button', 'Показать ещё', appendMore);
  function appendMore() {
    const entries = queue.upcoming;
    for (const entry of entries.slice(queueLimit, queueLimit + 100)) appendRow(entry, more);
    queueLimit += 100;
    listeningRoom?.updateDownloadBadges();
    if (entries.length <= queueLimit) more.remove();
  }
  if (upcoming.length > queueLimit) content.append(more);
  listeningRoom?.updateDownloadBadges();
}

function renderPlaybackModes() {
  byId('shuffle').setAttribute('aria-pressed', String(queue.shuffle));
  const repeat = byId('repeat');
  const guest = listeningRoom?.isGuest();
  repeat.disabled = Boolean(guest && !listeningRoom.canControl());
  displayRepeat(repeat, guest ? listeningRoom.repeatMode() : queue.repeat);
}

function updateTransport() {
  refreshCollectionPlay();
  updateDiscordPresence?.();
  discordVoice?.update();
  syncDiscordOutput();
  const shared = listeningRoom?.transport();
  const guestValue = String(Boolean(shared));
  if (preferences.getItem('popup-room-guest') !== guestValue) preferences.setItem('popup-room-guest', guestValue);
  if (shared) {
    const { position, duration, playing, peaks, canSeek, canPrevious, canNext } = shared;
    const value = String(playing);
    if (preferences.getItem('popup-playing') !== value) preferences.setItem('popup-playing', value);
    for (const id of ['previous', 'full-previous', 'room-full-previous']) byId(id).disabled = !canPrevious;
    for (const id of ['next', 'full-next', 'room-full-next']) byId(id).disabled = !canNext;
    const navigation = JSON.stringify({ previous: canPrevious, next: canNext });
    if (preferences.getItem('popup-room-navigation') !== navigation) preferences.setItem('popup-room-navigation', navigation);
    for (const id of ['play', 'full-play', 'track-play']) byId(id).disabled = !listeningRoom.canControl();
    for (const play of [byId('play'), byId('full-play'), byId('track-play')]) {
      const name = playing ? 'pause' : 'play';
      if (play.dataset.icon === name) continue;
      play.dataset.icon = name;
      play.innerHTML = icon(name);
      play.setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизвести');
    }
    for (const timeline of timelines) {
      timeline.max = duration;
      timeline.value = position;
      timeline.disabled = !canSeek || !duration;
    }
    byId('elapsed').textContent = clock(position);
    byId('duration').textContent = clock(duration);
    byId('room-full-elapsed').textContent = clock(position);
    byId('room-full-duration').textContent = clock(duration);
    for (const waveform of waveforms) waveform.update(position, duration, peaks);
    return;
  }
  const playing = active && (pendingPlayback?.resume ?? !media.paused);
  const playingValue = String(Boolean(playing));
  if (preferences.getItem('popup-playing') !== playingValue) preferences.setItem('popup-playing', playingValue);
  if (native && taskbarPlaying !== playingValue) {
    taskbarPlaying = playingValue;
    native.core.invoke('update_taskbar', { playing: Boolean(playing) }).catch(console.warn);
  }
  if (navigator.mediaSession) navigator.mediaSession.playbackState = active ? (playing ? 'playing' : 'paused') : 'none';
  const seekable = Number.isFinite(media.duration) && media.duration > 0;
  const duration = seekable ? media.duration : (active?.clip || active)?.duration || 0;
  for (const play of [byId('play'), byId('full-play'), byId('track-play')]) {
    const name = playing ? 'pause' : 'play';
    if (play.dataset.icon !== name) {
      play.dataset.icon = name;
      play.innerHTML = icon(name);
      play.setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизвести');
    }
    play.disabled = !active && !queue.target(1);
  }
  const hasPrevious = Boolean((duration > 0 && media.currentTime > 0) || (listeningRoom?.isHost()
    ? roomNavigation?.previous.length || localPreviousTrack(active)
    : queue.target(-1) || (active && trackHistory.some(entry => entry.path && entry.path !== active.path && libraryTrackIndex.has(entry.path)))));
  byId('previous').disabled = byId('full-previous').disabled = !hasPrevious;
  byId('next').disabled = byId('full-next').disabled = !queue.target(1) && !allTracks.length;
  for (const timeline of timelines) {
    timeline.max = duration;
    timeline.value = media.currentTime;
    timeline.disabled = !seekable;
  }
  const elapsed = clock(media.currentTime);
  const total = clock(duration);
  byId('elapsed').textContent = byId('full-elapsed').textContent = byId('track-elapsed').textContent = elapsed;
  byId('duration').textContent = byId('full-duration').textContent = byId('track-duration').textContent = total;
  for (const waveform of waveforms) waveform.update(media.currentTime, duration, waveformPeaks);
}

function setAlbumOrder(value) {
  clearTimeout(albumClick);
  albumOverviewScroll = 0;
  order = value;
  preferences.setItem('albumOrder', order);
  renderLibrary();
  animateScale(byId('library-list'));
  animateLayout(byId('browse-content'), '.album-card', renderMain, item => item.dataset.album);
}

function syncLibraryOrder() {
  const value = libraryMode === 'playlists' ? playlistOrder : libraryReleaseOrder();
  byId('album-order-caption').textContent = albumOrders.find(([key]) => key === value)?.[1] || '';
  for (const choice of byId('library-order').querySelectorAll('input')) choice.checked = choice.value === value;
}

function libraryLayoutKey(setting, mode = libraryMode) {
  if (mode === 'playlists') return 'playlist-library-' + setting;
  return 'library-' + (mode === 'albums' ? '' : mode + '-') + setting;
}

function libraryReleaseOrder(mode = libraryMode) {
  return mode === 'albums' ? order : savedSort(libraryLayoutKey('order', mode)) || 'title';
}

function applyLibraryLayout() {
  const list = byId('library-list');
  const size = byId('library-size');
  const view = byId('library-layout-menu').querySelector('input[name="library-view"]:checked').value;
  const tile = size.value + 'px';
  if (list.dataset.view !== view) list.dataset.view = view;
  if (list.style.getPropertyValue('--library-size') !== tile) list.style.setProperty('--library-size', tile);
  size.disabled = view === 'compact';
}

function syncLibraryLayout() {
  const choices = [...byId('library-layout-menu').querySelectorAll('input[name="library-view"]')];
  const savedView = preferences.getItem(libraryLayoutKey('view'));
  const choice = choices.find(input => input.value === savedView) || choices.find(input => input.defaultChecked);
  choice.checked = true;
  const size = byId('library-size');
  const savedSize = preferences.getItem(libraryLayoutKey('size'));
  size.value = savedSize !== null && Number.isFinite(Number(savedSize)) ? savedSize : size.defaultValue;
  applyLibraryLayout();
}

function setupLibraryLayout() {
  const size = byId('library-size');
  const menu = byId('library-layout-menu');
  const choices = [...menu.querySelectorAll('input[name="library-view"]')];
  const inherited = {
    order,
    view: preferences.getItem('library-view') ?? choices.find(input => input.defaultChecked).value,
    size: preferences.getItem('library-size') ?? size.defaultValue,
  };
  for (const mode of ['eps', 'singles']) {
    for (const [setting, value] of Object.entries(inherited)) {
      const key = libraryLayoutKey(setting, mode);
      if (preferences.getItem(key) === null) preferences.setItem(key, value);
    }
  }
  let pinFlashTimer;
  byId('library-show-pins').addEventListener('click', () => {
    const key = libraryLayoutKey('pins-first');
    preferences.setItem(key, String(!pinOrderEnabled(key)));
    renderLibrary();
    const list = byId('library-list');
    clearTimeout(pinFlashTimer);
    list.setAttribute('data-flash-pins', '');
    pinFlashTimer = setTimeout(() => list.removeAttribute('data-flash-pins'), 1250);
  });
  byId('browse-show-pins').addEventListener('click', () => {
    const key = browsePinKey();
    preferences.setItem(key, String(!pinOrderEnabled(key)));
    renderMain();
  });
  combineLibraryReleases.addEventListener('change', () => {
    const input = combineLibraryReleases;
    preferences.setItem(input.id, String(input.checked));
    renderLibrary();
    renderMain();
    if (byId('stats-dialog').open) renderStatsTable();
  });
  const list = byId('library-list');
  const toggle = byId('library-layout-toggle');
  bindQueueMenu(toggle, () => libraryMode === 'playlists' ? visibleLibraryTracks(playlists.flatMap(playlistTracks))
    : libraryReleases().flatMap(albumVisibleTracks));
  byId('album-order-caption').textContent = albumOrders.find(([key]) => key === order)?.[1] || '';
  for (const [value, title] of albumOrders) {
    const label = node('label');
    const choice = node('input');
    choice.type = 'radio';
    choice.name = 'album-order';
    choice.value = value;
    choice.checked = order === value;
    choice.addEventListener('change', () => {
      if (libraryMode === 'albums') return setAlbumOrder(value);
      if (libraryMode === 'playlists') {
        playlistOrder = value;
        preferences.setItem('playlistOrder', value);
      } else preferences.setItem(libraryLayoutKey('order'), value);
      renderLibrary();
      animateScale(list);
    });
    const mark = node('span', 'library-order-check');
    mark.innerHTML = icon('check');
    label.append(choice, node('span', '', title), mark);
    byId('library-order').append(label);
  }
  menu.addEventListener('change', event => {
    if (!choices.includes(event.target)) return;
    const first = [...list.querySelectorAll('.library-album')].find(item => item.offsetTop + item.offsetHeight > list.scrollTop);
    preferences.setItem(libraryLayoutKey('view'), event.target.value);
    applyLibraryLayout();
    animateScale(list);
    if (document.body.dataset.albumFullscreen === 'library') flowFullscreenLibrary();
    else if (first) first.scrollIntoView({ block: 'start' });
  });
  function setMenu(open) {
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click', () => setMenu(menu.hidden));
  document.addEventListener('pointerdown', event => {
    if (!menu.hidden && !menu.contains(event.target) && !toggle.contains(event.target)) setMenu(false);
  });
  size.addEventListener('input', () => {
    preferences.setItem(libraryLayoutKey('size'), size.value);
    applyLibraryLayout();
    flowFullscreenLibrary();
  });
}

const randomAfterQueue = byId('random-after-queue');
randomAfterQueue.checked = preferences.getItem('random-after-queue') === 'true';
randomAfterQueue.addEventListener('change', () => {
  preferences.setItem('random-after-queue', String(randomAfterQueue.checked));
  updateTransport();
});

let statsRefresh;
function renderListeningStats(initialLoad = false) {
  if (initialLoad && document.querySelector('.artist-catalog-controls [value=listening]:checked')) renderMain();
  if (initialLoad) refreshCollectionBanner?.();
  if ((refreshCollectionBanner || byId('stats-dialog').open) && !statsRefresh) {
    statsRefresh = setTimeout(() => {
      statsRefresh = null;
      refreshCollectionBanner?.();
      if (byId('stats-dialog').open) renderStatsTable();
    }, 1000);
  }
  const profile = byId('artist-listening-time');
  if (profile) {
    const group = groupTracks().find(item => item.id === selectedGroup);
    if (group) {
      const label = artistListeningLabel(group);
      if (profile.textContent !== label) profile.textContent = label;
    }
  }
  if (!trackOpen || !active) return;
  const stats = listening.totals.get(active.path.toLowerCase());
  byId('track-stats').textContent = 'Прослушиваний: ' + (stats?.plays || 0) + ' · Прослушано: ' + statsDuration(stats?.seconds || 0);
}
const listening = setupListening(native, renderListeningStats, recordRecapListening);

function statsDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? hours + ' ч ' + (minutes % 60) + ' мин' : minutes + ' мин';
}

function collectionListeningBanner(paths, tracks) {
  const caption = node('p', 'collection-listening-stats');
  const sourcePaths = [...paths, ...tracks.map(track => track.path)];
  refreshCollectionBanner = () => {
    const { plays, seconds } = sumListeningStats(listening.totals, sourcePaths);
    const label = 'Прослушиваний треков: ' + plays.toLocaleString('ru-RU') + ' · Время: ' + statsDuration(seconds);
    if (caption.textContent !== label) caption.textContent = label;
  };
  refreshCollectionBanner();
  return caption;
}

function roomListeningForLocalArtists() {
  const artists = new Map();
  for (const group of groupTracks()) {
    artists.set(artistKey(group.title), group.id);
    for (const alias of group.aliases || []) if (!artists.has(artistKey(alias))) artists.set(artistKey(alias), group.id);
  }
  const known = new Map();
  for (const [name, seconds] of Object.entries(roomArtistListening)) {
    const artist = artists.get(artistKey(name));
    if (artist) known.set(artist, (known.get(artist) || 0) + seconds);
  }
  return known;
}

function artistListeningSeconds(group, online = roomListeningForLocalArtists()) {
  const paths = group.tracks.map(track => track.path);
  return sumListeningStats(listening.totals, paths).seconds + (online.get(group.id) || 0);
}

function artistListeningLabel(group) {
  return 'Время прослушивания · ' + statsDuration(artistListeningSeconds(group));
}

let statsPage = 'local';
let statsView = 'tracks';
let discordStatsView = 'tracks';
const discordListening = setupDiscordListening(() => {
  if (statsPage === 'discord' && byId('stats-dialog').open) renderStatsTable();
}, (track, seconds, plays) => recapJournal.record(track, seconds, plays, { hosted: true }));

const recapJournal = createRecapJournal(async () => {
  const saved = await listening.loaded || {};
  const tracks = Object.entries(saved).map(([path, stats]) => ({ path, ...stats }));
  return {
    tracks, online: [...roomTrackListening.values(), ...tracks.filter(track => track.path.startsWith('room:'))],
    friends: [...sharedListening], hosted: discordListening.rows('tracks'),
  };
});
void recapJournal.archive();
const recapComparisons = createRecapComparisons();

const journalSources = new WeakMap();

function journalSource(track) {
  if (journalSources.has(track)) return journalSources.get(track);
  const local = track.path && !track.roomUrl ? track : localRoomTrack(track);
  const artist = local ? labelFor(local) : track.artist || 'Неизвестный исполнитель';
  const source = {
    local, title: track.title, artist,
    trackKey: recapTrackKey({ path: local?.path, title: track.title, artist, album: track.album }),
  };
  journalSources.set(track, source);
  return source;
}

function journalAlbum(track, local) {
  const release = albumsByTrack.get(local?.path);
  if (release) return release.collection ? null : {
    key: release.id, title: release.title, artist: release.artist, link: release.id,
  };
  const title = track.album;
  if (!title || title === 'Комната' || track.albumFromFolder) return null;
  const artist = track.albumArtist || (local ? labelFor(local) : track.artist) || '';
  return { key: JSON.stringify([normalizedAlbumTitle(title), artistKey(artist)]), title, artist };
}

function describeJournalRow(row) {
  const local = libraryTrackIndex.get(row.path);
  const album = row.album && { ...row.album, link: null };
  if (!local) return { ...row, album };
  return { ...row, album: journalAlbum(local, local) || album,
    styles: stylesFor(local), link: local.path };
}

function recordRecapListening(track, seconds, plays, interval) {
  if (recapShowing) return;
  const guest = listeningRoom?.isGuest();
  const online = Boolean(roomListeningState?.playing);
  const videoSource = guest ? (track.video ? track : null) : media === video ? (track.clip || track) : null;
  const details = {
    title: track.title, artist: guest ? track.artist : labelFor(track),
    path: !guest && !track.roomUrl ? track.path : null, album: track.album, albumArtist: track.albumArtist,
    video: Boolean(track.video),
  };
  const { local, title, artist, trackKey } = journalSource(track);
  listeningJournal.record({
    trackKey, title, artist, path: local?.path, video: details.video,
    styles: stylesFor(local || track), album: journalAlbum(local || track, local),
    playlist: guest ? '' : recapPlaylist?.name,
    source: routedThroughDiscord ? 'discord' : guest || online ? 'room' : 'library',
  }, interval, plays);
  recapJournal.record(details, seconds, plays, {
    now: interval.endAt,
    online,
    friends: online ? roomPeers(roomListeningState) : [],
    bot: routedThroughDiscord && !volumeMuted() && Number(volume.value) > 0,
    playlist: guest ? null : recapPlaylist,
    clip: videoSource ? { ...details, path: details.path ? videoSource.path : null, video: true } : null,
  });
}

function describeRecapTracks() {
  const videoTypes = new Map(Object.entries(categoryTracks).flatMap(([kind, tracks]) => tracks.map(track => [track.path, kind])));
  const paths = new Map([...libraryTrackIndex.values()].flatMap(track =>
    [[track.path.toLowerCase(), track], ...(track.clip ? [[track.clip.path.toLowerCase(), track.clip]] : [])]));
  const names = new Map();
  const videoNames = new Map();
  for (const track of paths.values()) {
    const key = queueTrackKey(normalize(track.title), normalize(labelFor(track)));
    if (!names.has(key)) names.set(key, track);
    if (track.video && !videoNames.has(key)) videoNames.set(key, track);
  }
  return entry => {
    const found = paths.get(entry.path?.toLowerCase())
      || (entry.video ? videoNames : names).get(queueTrackKey(normalize(entry.title), normalize(entry.artist || '')));
    const track = found?.video ? found : libraryTrackIndex.get(found?.duplicateBestPath) || found;
    const album = albumsByTrack.get(track?.path);
    const artists = track ? artistsFor(track) : splitCredit(entry.artist || '').map(title => ({ id: artistKey(title), title }));
    const release = album
      ? !album.collection && releaseMode(album) !== 'singles' && { id: album.id, title: album.title, artist: album.artist,
        art: album.cover && native ? mediaUrl(album.cover) : null }
      : entry.album && entry.album !== 'Комната' && { id: JSON.stringify([normalizedAlbumTitle(entry.album), artistKey(entry.albumArtist || entry.artist || '')]),
        title: entry.album, artist: entry.albumArtist || entry.artist };
    const video = Boolean(track?.video || entry.video);
    return {
      path: track?.path || (entry.path && !entry.path.startsWith('room:') ? entry.path : null),
      playPath: track?.path || null, mediaTrack: track, video,
      videoType: video ? videoTypes.get(track?.path) || 'clip' : null,
      title: track?.title || entry.title, artist: track ? labelFor(track) : entry.artist,
      album: album && !album.collection ? album.title : entry.album,
      artists, release: release || null,
    };
  };
}

async function loadRecapReport(year) {
  await initialLibraryReady;
  const [data, archive, journalRows] = await Promise.all([
    recapJournal.read(year), year === firstRecapYear ? recapJournal.archive() : null,
    listeningJournal.read(year + '-01-01', year + '-12-29').catch(error => {
      report('Часы прослушивания для рекапа', error);
      return [];
    }),
  ]);
  const playlistNames = new Map(playlists.map(item => [item.id, item.name]));
  const describe = describeRecapTracks();
  const result = buildRecap(year, data, archive, describe, playlistNames);
  const rhythm = journalRows.length ? recapListeningRhythm(journalRows, describe) : undefined;
  const covers = new Set(allTracks.map(trackArtworkUrl).filter(Boolean));
  const stride = Math.max(1, Math.ceil(covers.size / 36));
  return {
    ...result, nickname: profileName.value, rhythm,
    covers: [...covers].filter((_, index) => index % stride === 0),
    hasClips: allTracks.some(track => track.video || track.clip),
    hasEdits: roots.some(root => Object.hasOwn(videoCategories, folderKinds[folderKey(root)])),
    canCompare: Boolean(roomListeningState) || recapComparisons.forYear(year).length > 0,
    playbackTracks: selectPlaybackTracks(result.tracks.filter(track => libraryTrackIndex.has(track.playPath))),
  };
}

function recapListeningRhythm(entries, describe) {
  const rows = entries.map(describeJournalRow);
  const buckets = summarizeListening(rows);
  const peakHour = buckets.hours.indexOf(Math.max(...buckets.hours));
  const peakDay = buckets.weekdays.indexOf(Math.max(...buckets.weekdays));
  const peak = summarizeListening(rows.filter(row => row.hour === peakHour));
  return { hours: buckets.hours, peakHour, peakDay, seconds: peak.millis / 1000, mood: peak.moods[0],
    candidates: peak.tracks.slice(0, 12).map(row => describe({ ...row, album: row.album?.title })) };
}

function saveRecapPlaylist(year, ranked, preview) {
  const id = (preview ? 'recap-preview-' : 'recap-playback-') + year;
  let playlist = playlists.find(item => item.id === id);
  if (playlist?.recapRevision !== 2) {
    const paths = ranked.map(track => track.playPath);
    if (!paths.length) return null;
    const name = 'Your ' + year + ' Playback' + (preview ? ' · предпросмотр' : '');
    const updated = { id, name, created: Date.now(), ...playlist, paths, recapYear: year, recapRevision: 2 };
    const next = playlist ? playlists.map(item => item === playlist ? updated : item) : [...playlists, updated];
    try { preferences.setItem('user-playlists', JSON.stringify(next)); }
    catch (error) {
      console.warn('Плейлист рекапа', error);
      return null;
    }
    if (playlist) Object.assign(playlist, updated);
    else playlists.push(playlist = updated);
    if (libraryMode === 'playlists') renderLibrary();
    if (view === 'playlists' && playlistId === playlist.id) renderMain();
  }
  return { id, trackCount: trackCountLabel(playlist.paths.length), art: playbackCover(year) };
}

async function diversifySavedRecapPlaylists() {
  const reports = new Map();
  for (const playlist of playlists.filter(item => item.recapRevision !== 2 && /^recap-(?:playback|preview)-\d{4}$/.test(item.id))) {
    const year = recapPlaylistYear(playlist);
    if (!reports.has(year)) reports.set(year, loadRecapReport(year));
    const result = await reports.get(year);
    if (playlists.includes(playlist)) saveRecapPlaylist(year, result.playbackTracks, playlist.id.startsWith('recap-preview-'));
  }
}

const annualRecap = setupYearlyRecap({
  developer: appVersion.then(version => /-dev(?:\.|$)/.test(version || '')),
  getReport: loadRecapReport,
  comparison: year => recapComparisons.forYear(year),
  canShare: () => Boolean(roomListeningState),
  shareMinutes: (year, minutes) => listeningRoom.shareRecap(year, minutes),
  savePlaylist: saveRecapPlaylist,
  openPlaylist,
  assets(entry) {
    const track = entry?.mediaTrack || libraryTrackIndex.get(entry?.playPath);
    if (!track || !native) return {};
    return {
      art: trackArtworkUrl(track), source: mediaUrl(track.path),
      accents: () => native.core.invoke('recap_accents', { path: track.path }),
      still: track.video ? () => native.core.invoke('video_thumbnail', { path: track.path }).then(mediaUrl) : undefined,
      convert: () => native.core.invoke('prepare_compatible_media', { path: track.path, video: Boolean(track.video) }).then(mediaUrl),
    };
  },
  getVolume: () => muted ? 0 : localVolume,
  silencePlayer() {
    const track = active;
    const element = media;
    const shared = () => listeningRoom?.isHost() || listeningRoom?.isGuest() || discordVoice?.connected();
    const resume = track && !shared() && (pendingPlayback?.resume ?? (!element.paused && !element.ended));
    if (resume) pausePlayback();
    recapShowing = true;
    renderVolume();
    return () => {
      recapShowing = false;
      renderVolume();
      if (resume && active === track && media === element && !shared() && (pendingPlayback ? !pendingPlayback.resume : element.paused)) {
        togglePlayback();
      }
    };
  },
});

const recapGuest = createListeningSampler(recordRecapListening);
let recapGuestId;
const recapRoomMedia = byId('room-audio');
for (const event of ['playing', 'timeupdate', 'pause']) {
  recapRoomMedia.addEventListener(event, () => {
    const track = roomStatusTrack?.track;
    if (!listeningRoom?.isGuest() || !track) return;
    if (recapGuestId !== track.id) {
      recapGuestId = track.id;
      recapGuest.start(track, recapRoomMedia, recapRoomMedia.currentTime);
    } else {
      recapGuest.sample(recapRoomMedia);
      if (event !== 'timeupdate') recapGuest.resetPosition(recapRoomMedia);
    }
  });
}
for (const event of ['seeked', 'seeking']) recapRoomMedia.addEventListener(event, () => recapGuest.resetPosition(recapRoomMedia));
recapRoomMedia.addEventListener('emptied', () => {
  recapGuestId = undefined;
  recapGuest.clear();
});
const statsSort = {
  local: { key: 'seconds', ascending: false },
  online: { key: 'seconds', ascending: false },
  discord: { key: 'seconds', ascending: false },
};
const statsPageSize = () => Math.max(8, Math.floor((Math.min(680, innerHeight * .83) - 190) / 38));
const statsTables = ['stats', 'stats-rare', 'stats-unplayed', 'stats-artists', 'stats-collections',
  'stats-peers', 'stats-room-artists', 'stats-room-tracks', 'stats-discord'];
const statsLimits = Object.fromEntries(statsTables.map(id => [id, statsPageSize()]));

function setStatsMore(id, remaining) {
  const more = byId(id + '-more');
  more.hidden = remaining <= 0;
  if (!more.hidden) more.textContent = 'Ещё · ' + remaining.toLocaleString('ru-RU');
}

function statsRow(...cells) {
  const row = node('tr');
  row.append(...cells);
  return row;
}

function renderArtistStats() {
  const online = roomListeningForLocalArtists();
  const artists = groupTracks().map(group => ({ group, seconds: artistListeningSeconds(group, online) }))
    .sort((a, b) => b.seconds - a.seconds || collator.compare(a.group.title, b.group.title));
  const rows = byId('stats-artist-rows');
  const limit = statsLimits['stats-artists'];
  rows.replaceChildren(...artists.slice(0, limit).map(({ group, seconds }) => {
    const name = node('td');
    name.append(button('text-link copy-name', group.title, () => {
      closeStatsView();
      openArtist(group.id);
    }));
    return statsRow(name, node('td', 'stats-time-cell', statsDuration(seconds)));
  }));
  byId('stats-artists-empty').hidden = Boolean(artists.length);
  byId('stats-artists-table').hidden = !artists.length;
  setStatsMore('stats-artists', artists.length - limit);
}

function renderCollectionStats(view) {
  const isPlaylist = view === 'playlists';
  const items = isPlaylist ? playlists : libraryReleases(view);
  const rows = items.map(item => {
    const tracks = isPlaylist ? playlistTracks(item) : albumVisibleTracks(item);
    const storedPaths = isPlaylist ? item.paths : item.tracks.map(track => track.path);
    return {
      item,
      title: isPlaylist ? item.name : item.title,
      artist: isPlaylist ? '' : item.artist || '',
      ...sumListeningStats(listening.totals, [...storedPaths, ...tracks.map(track => track.path)]),
    };
  }).sort(compareStats);
  const table = byId('stats-collections-table');
  table.querySelector('.stats-artist-cell').hidden = isPlaylist;
  const limit = statsLimits['stats-collections'];
  byId('stats-collection-rows').replaceChildren(...rows.slice(0, limit).map(({ item, title, artist, plays, seconds }) => {
    const name = node('td');
    name.append(button('text-link copy-name', title, () => {
      closeStatsView();
      if (isPlaylist) openPlaylist(item.id);
      else openAlbum(item.id);
    }));
    const artistCell = node('td', 'stats-artist-cell', artist || '—');
    artistCell.hidden = isPlaylist;
    return statsRow(name, artistCell, node('td', 'stats-plays-cell', plays.toLocaleString('ru-RU')),
      node('td', 'stats-time-cell', statsDuration(seconds)));
  }));
  byId('stats-collections-empty').hidden = rows.length > 0;
  table.hidden = rows.length === 0;
  setStatsMore('stats-collections', rows.length - limit);
}

function renderOnlineStats() {
  const friends = [...sharedListening.values()].filter(item => item.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds || collator.compare(a.name, b.name));
  const artists = Object.entries(roomArtistListening).filter(([, seconds]) => seconds > 0)
    .sort(([a, first], [b, second]) => second - first || collator.compare(a, b));
  const totals = new Map(roomTrackListening);
  for (const [path, { title, artist, seconds }] of listening.totals) {
    if (path.startsWith('room:') && seconds > 0) addRoomTrackTime(totals, title, artist || '', seconds);
  }
  const tracks = [...totals.values()].sort(compareStats);
  function render(id, items, row) {
    const limit = statsLimits[id];
    byId(id + '-rows').replaceChildren(...items.slice(0, limit).map(row));
    byId(id + '-table').hidden = !items.length;
    byId(id + '-empty').hidden = Boolean(items.length);
    setStatsMore(id, items.length - limit);
  }
  render('stats-peers', friends, ({ name, seconds }) => statsRow(node('td', '', name), node('td', 'stats-time-cell', statsDuration(seconds))));
  render('stats-room-artists', artists, ([artist, seconds]) => statsRow(node('td', '', artist), node('td', 'stats-time-cell', statsDuration(seconds))));
  render('stats-room-tracks', tracks, ({ title, artist, seconds }) => statsRow(node('td', '', title),
    node('td', 'stats-artist-cell', artist || '—'), node('td', 'stats-time-cell', statsDuration(seconds))));
}

function renderDiscordStats() {
  const { millis, plays } = discordListening.summary();
  const tracks = discordListening.rows('tracks');
  const rows = (discordStatsView === 'tracks' ? tracks : discordListening.rows(discordStatsView)).sort(compareStats);
  const byHost = discordStatsView === 'hosts';
  byId('stats-discord-time').textContent = statsDuration(millis / 1000);
  byId('stats-discord-plays').textContent = plays.toLocaleString('ru-RU');
  byId('stats-discord-tracks').textContent = tracks.length.toLocaleString('ru-RU');
  byId('stats-discord-empty').textContent = millis ? 'В этом разделе пока нет записей.' : 'Статистика появится после прослушивания через бота.';
  byId('stats-discord-empty').hidden = Boolean(rows.length);
  byId('stats-discord-table').hidden = !rows.length;
  const limit = statsLimits['stats-discord'];
  byId('stats-discord-rows').replaceChildren(...rows.slice(0, limit).map(item => {
    const title = node('td', '', item.title);
    if (item.album) title.append(node('small', 'discord-stats-album', item.album));
    const artist = node('td', 'stats-artist-cell', item.artist || '—');
    artist.hidden = byHost;
    return statsRow(title, artist, node('td', 'stats-plays-cell', item.plays.toLocaleString('ru-RU')),
      node('td', 'stats-time-cell', statsDuration(item.seconds)));
  }));
  setStatsMore('stats-discord', rows.length - limit);
}

const statsViewButtons = [...byId('stats-view-switch').children];
const discordStatsViewButtons = [...byId('stats-discord-switch').children];
const statsPageButtons = [...document.querySelectorAll('[data-stats-page]')];
const journalStats = setupJournalStats(byId('stats-developer-page'), {
  journal: listeningJournal,
  describe: describeJournalRow,
  report,
  openEntry(entry, kind) {
    closeStatsView();
    if (kind === 'albums') openAlbum(entry.link);
    else openTrackLocation(libraryTrackIndex.get(entry.link));
  },
});
const statsSortButtons = [...document.querySelectorAll('[data-stats-sort]')];
for (const control of statsSortButtons) control.dataset.label = control.textContent;

function compareStats(a, b) {
  const { key, ascending } = statsSort[statsPage];
  const title = collator.compare(a.title, b.title);
  const rank = key === 'title' ? title : key === 'artist' ? collator.compare(a.artist || '', b.artist || '') : a[key] - b[key];
  return (ascending ? rank : -rank) || title;
}

function renderStatsTable(force = false) {
  for (const control of statsPageButtons) {
    const active = control.dataset.statsPage === statsPage;
    byId(control.getAttribute('aria-controls')).hidden = !active;
    control.setAttribute('aria-pressed', String(active));
  }
  if (statsPage === 'developer') return void journalStats.refresh(force === true);
  if (statsPage === 'discord') {
    byId('stats-discord-title-sort').dataset.label = { tracks: 'Трек', albums: 'Альбом', hosts: 'Ведущий' }[discordStatsView];
    byId('stats-discord-artist-sort').parentElement.hidden = discordStatsView === 'hosts';
    for (const control of discordStatsViewButtons) control.setAttribute('aria-pressed', String(control.dataset.discordStatsView === discordStatsView));
  }
  const { key, ascending } = statsSort[statsPage];
  for (const control of statsSortButtons) {
    if (control.closest('#stats-' + statsPage + '-page') === null) continue;
    const active = key === control.dataset.statsSort;
    const text = control.dataset.label + (active ? (ascending ? ' ↑' : ' ↓') : '');
    if (control.textContent !== text) control.textContent = text;
    if (active) control.parentElement.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
    else control.parentElement.removeAttribute('aria-sort');
  }
  if (statsPage === 'online') return renderOnlineStats();
  if (statsPage === 'discord') return renderDiscordStats();
  const combined = combineLibraryReleases.checked;
  if (combined && statsView === 'eps') statsView = 'albums';
  for (const control of statsViewButtons) {
    const view = control.dataset.statsView;
    control.hidden = combined && view === 'eps';
    if (view === 'albums') control.textContent = combined ? 'Альбомы и EP' : 'Альбомы';
    control.setAttribute('aria-pressed', String(view === statsView));
  }
  byId('stats-track-panel').hidden = statsView !== 'tracks';
  byId('stats-artist-panel').hidden = statsView !== 'artists';
  byId('stats-collection-panel').hidden = statsView === 'tracks' || statsView === 'artists';
  const localPaths = [...listening.totals.keys()].filter(path => !path.startsWith('room:'));
  const totals = sumListeningStats(listening.totals, localPaths);
  byId('stats-total-plays').textContent = totals.plays.toLocaleString('ru-RU');
  byId('stats-total-time').textContent = statsDuration(totals.seconds);
  if (statsView === 'artists') {
    renderArtistStats();
    return;
  }
  if (statsView !== 'tracks') {
    renderCollectionStats(statsView);
    return;
  }
  const data = new Map(allTracks.map(track => [track.path.toLowerCase(), {
    title: track.title, artist: artistsFor(track).map(artist => artist.title).join(', ') || labelFor(track), seconds: 0, plays: 0,
  }]));
  for (const path of localPaths) {
    const item = listening.totals.get(path);
    const track = data.get(path);
    data.set(path, track ? { ...item, title: track.title, artist: track.artist } : item);
  }
  const items = [...data.values()].sort(compareStats);
  const sections = { regular: [], rare: [], unplayed: [] };
  for (const item of items) sections[item.plays >= 3 ? 'regular' : item.plays > 0 ? 'rare' : 'unplayed'].push(item);
  byId('stats-tracks-empty').hidden = Boolean(items.length);
  byId('stats-track-table').hidden = !sections.regular.length;
  for (const [key, tracks] of Object.entries(sections)) {
    const prefix = key === 'regular' ? 'stats' : 'stats-' + key;
    const group = key === 'regular' ? null : byId(prefix);
    if (group) {
      group.hidden = !tracks.length;
      byId(prefix + '-summary').textContent = (key === 'rare' ? 'Мало прослушиваний (1–2)' : 'Без прослушиваний') + ' · ' + tracks.length;
    }
    const shown = group && !group.open ? 0 : Math.min(tracks.length, statsLimits[prefix]);
    byId(prefix + '-rows').replaceChildren(...tracks.slice(0, shown).map(({ title, artist, plays, seconds }) =>
      statsRow(node('td', '', title), node('td', 'stats-artist-cell', artist || '—'),
        node('td', 'stats-plays-cell', plays.toLocaleString('ru-RU')), node('td', 'stats-time-cell', statsDuration(seconds)))));
    setStatsMore(prefix, shown ? tracks.length - shown : 0);
  }
}
for (const id of statsTables) {
  byId(id + '-more').onclick = () => {
    statsLimits[id] += statsPageSize();
    renderStatsTable();
  };
}
for (const id of ['stats-rare', 'stats-unplayed']) byId(id).addEventListener('toggle', renderStatsTable);
for (const control of statsSortButtons) {
  control.onclick = () => {
    const sort = statsSort[statsPage];
    const key = control.dataset.statsSort;
    sort.ascending = sort.key === key ? !sort.ascending : key === 'title' || key === 'artist';
    sort.key = key;
    renderStatsTable();
    animatePage(control);
    for (const table of byId('stats-' + statsPage + '-page').querySelectorAll('table')) {
      if (table.offsetHeight) animatePage(table.tBodies[0]);
    }
  };
}
for (const control of statsViewButtons) {
  control.onclick = () => {
    if (statsView === control.dataset.statsView) return;
    statsView = control.dataset.statsView;
    if (statsView === 'playlists' && statsSort.local.key === 'artist') {
      Object.assign(statsSort.local, { key: 'title', ascending: true });
    }
    statsLimits['stats-collections'] = statsPageSize();
    renderStatsTable();
  };
}
for (const control of discordStatsViewButtons) {
  control.onclick = () => {
    if (discordStatsView === control.dataset.discordStatsView) return;
    discordStatsView = control.dataset.discordStatsView;
    if (discordStatsView === 'hosts' && statsSort.discord.key === 'artist') {
      Object.assign(statsSort.discord, { key: 'title', ascending: true });
    }
    statsLimits['stats-discord'] = statsPageSize();
    renderStatsTable();
  };
}
for (const control of statsPageButtons) {
  control.onclick = () => {
    if (statsPage === control.dataset.statsPage) return;
    statsPage = control.dataset.statsPage;
    byId('stats-page-scroll').scrollTop = 0;
    renderStatsTable(true);
    animatePage(byId('stats-' + statsPage + '-page'));
  };
}
function closeStatsView() {
  byId('stats-dialog').close();
}
function prepareStats() {
  byId('stats-rare').open = byId('stats-unplayed').open = false;
  for (const id of statsTables) statsLimits[id] = statsPageSize();
  byId('stats-page-scroll').scrollTop = 0;
  renderStatsTable(true);
}
byId('open-stats').addEventListener('click', () => {
  prepareStats();
  byId('stats-dialog').showModal();
});

if (native) {
  const repairMixer = () => native.core.invoke('label_audio_session').catch(console.warn);
  for (const source of [audio, video, byId('room-audio')]) {
    source.addEventListener('playing', repairMixer);
  }
}

for (const element of [audio, video]) {
  element.addEventListener('timeupdate', () => listening.sample(element));
  element.addEventListener('playing', () => listening.resetPosition(element));
  element.addEventListener('seeking', () => listening.resetPosition(element));
  element.addEventListener('seeked', () => listening.resetPosition(element));
  element.addEventListener('pause', () => {
    listening.sample(element);
    listening.resetPosition(element);
    listening.flush();
  });
  for (const event of ['play', 'pause', 'timeupdate', 'loadedmetadata', 'durationchange']) {
    element.addEventListener(event, () => { if (media === element) updateTransport(); });
  }
  element.addEventListener('ended', () => {
    if (media === element && queue.repeat !== 'one') nextTrack();
  });
  element.addEventListener('error', () => { if (media === element && element.hasAttribute('src')) showMediaError(); });
}
for (const element of [audio, video, byId('room-audio')]) {
}

function pausePlayback() {
  queuedRoomPlayback = undefined;
  if (pendingPlayback) {
    pendingPlayback.resume = false;
    updateTransport();
  } else media.pause();
}

const sleepMinutes = byId('sleep-timer-minutes');
const sleepStatus = byId('sleep-timer-status');
const sleepCancel = byId('sleep-timer-cancel');
let sleepDeadline = 0;
let sleepTick;

function stopSleepTimer(message) {
  clearTimeout(sleepTick);
  sleepDeadline = 0;
  sleepCancel.disabled = true;
  sleepStatus.textContent = message;
}

function updateSleepTimer() {
  if (!sleepDeadline) return;
  clearTimeout(sleepTick);
  const remaining = sleepDeadline - Date.now();
  if (remaining <= 0) {
    stopSleepTimer('Таймер завершён. Воспроизведение приостановлено.');
    pausePlayback();
    return;
  }
  const seconds = Math.ceil(remaining / 1000);
  sleepStatus.textContent = 'Осталось ' + clock(seconds);
  sleepTick = setTimeout(updateSleepTimer, Math.min(1000, remaining));
}

byId('sleep-timer-start').addEventListener('click', () => {
  if (!sleepMinutes.reportValidity() || !Number.isFinite(sleepMinutes.valueAsNumber)) return;
  sleepDeadline = Date.now() + sleepMinutes.valueAsNumber * 60_000;
  sleepCancel.disabled = false;
  updateSleepTimer();
});
sleepCancel.addEventListener('click', () => stopSleepTimer('Таймер отменён.'));
document.addEventListener('visibilitychange', updateSleepTimer);
window.addEventListener('focus', updateSleepTimer);
for (const element of [audio, video]) {
  element.addEventListener('timeupdate', () => {
    if (element === media && sleepDeadline && Date.now() >= sleepDeadline) updateSleepTimer();
  });
}

let applyingRoomPlayback = false;
function togglePlayback() {
  if (listeningRoom?.isGuest()) return listeningRoom.toggleSharedPlayback();
  if (listeningRoom?.isHost() && !applyingRoomPlayback && active) return listeningRoom.editSharedQueue({
    kind: (pendingPlayback?.resume ?? !media.paused) ? 'pause' : 'resume',
  });
  if (pendingPlayback) {
    pendingPlayback.resume = !pendingPlayback.resume;
    updateTransport();
    return;
  }
  if (!active) move(1);
  else if (media.paused) {
    normalization.activate();
    media.play().catch(showMediaError);
  }
  else media.pause();
}
byId('play').addEventListener('click', togglePlayback);
byId('full-play').addEventListener('click', togglePlayback);
byId('track-play').addEventListener('click', togglePlayback);
function revealPlayingTrack() {
  if (!active) return;
  if (active.roomUrl) return openQueueTrack(active, 'title');
  openTrackLocation(active, true);
  const path = active.path;
  requestAnimationFrame(() => revealTrackRow(path));
}

function revealSearchTrack(track) {
  const album = albumsByTrack.get(track.path);
  if (!album) return notify('Трек больше не найден в медиатеке.');
  const artist = collectionArtist(album);
  const key = artist ? 'artist:' + artist.id : 'album:' + album.id;
  const filter = sectionQueries.get(key);
  if (filter && createLibrarySearch(filter, translations).rank(trackDocument(track, false)) === Infinity) {
    sectionQueries.delete(key);
  }
  openAlbum(album.id);
  const row = revealTrackRow(track.path);
  if (!row) return notify('Трек скрыт в этом списке.');
  row.querySelector('.track-name button')?.focus({ preventScroll: true });
  row.classList.add('search-target');
  row.addEventListener('focusout', () => row.classList.remove('search-target'), { once: true });
}

function revealTrackRow(path) {
  for (const list of panel.querySelectorAll('.track-list')) {
    list.dispatchEvent(new CustomEvent('reveal-track', { detail: path }));
  }
  const row = panel.querySelector('[data-track="' + CSS.escape(path) + '"]');
  row?.scrollIntoView({ block: 'center', behavior: motionEnabled() ? 'smooth' : 'instant' });
  return row;
}
byId('open-current-track').addEventListener('click', revealPlayingTrack);
byId('now-title').addEventListener('click', revealPlayingTrack);
byId('track-back').addEventListener('click', () => {
  rememberPagePosition();
  closeTrackPage(true);
  if (pageIndex > 0 && !pageHistory[pageIndex - 1].track) {
    pageIndex--;
    persistPages();
  } else recordPage();
});
byId('track-enqueue').addEventListener('click', () => { if (active) enqueue(active); });
function openCurrentAlbum() {
  const album = currentAlbum();
  if (album) openAlbum(album.id);
}
byId('track-album').addEventListener('click', openCurrentAlbum);
byId('track-artist').addEventListener('click', () => openArtist());
byId('now-artist').addEventListener('click', () => openArtist());
byId('mini-artist').addEventListener('click', () => openArtist());
byId('previous').addEventListener('click', previousTrack);
byId('next').addEventListener('click', () => nextTrack(true));
byId('full-previous').addEventListener('click', previousTrack);
byId('full-next').addEventListener('click', () => nextTrack(true));
byId('room-full-previous').addEventListener('click', previousTrack);
byId('room-full-next').addEventListener('click', () => nextTrack(true));
function toggleShuffle() {
  editQueue('Перемешивание', () => queue.toggleShuffle());
  preferences.setItem('shuffle', queue.shuffle);
  renderPlaybackModes();
  renderQueue();
}
byId('shuffle').addEventListener('click', toggleShuffle);
byId('repeat').addEventListener('click', cycleRepeat);
function animateSidePanel() {
  const visible = queueOpen ? 'queue-content' : listeningRoom?.isGuest() ? 'room-preview' : 'now-content';
  const pane = byId(visible);
  if (!pane.hidden) animatePage(pane);
}
function showQueueSection(history) {
  if (document.body.dataset.albumFullscreen === 'library') return;
  pauseQueueReturn(true);
  const wasOpen = queueOpen;
  historyOpen = history;
  if (!wasOpen) {
    queueOpen = true;
    queueLimit = 100;
    renderQueue();
    animateSidePanel();
  }
  byId('track-history-content').hidden = !history && !byId('track-history-items').childElementCount;
  positionQueue();
  const target = history ? 0 : queueHome;
  const pane = byId('queue-content').closest('.now-panel');
  queueScrollTarget = Math.abs(pane.scrollTop - target) > 3 ? target : null;
  pane.scrollTo({ top: target,
    behavior: wasOpen && motionEnabled() && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
  updateQueueButton();
  if (history && !pane.matches(':hover')) scheduleQueueReturn();
}

function toggleQueue() {
  if (document.body.dataset.albumFullscreen === 'library') return;
  if (!queueOpen || historyOpen) return showQueueSection(false);
  queueOpen = false;
  historyOpen = false;
  pauseQueueReturn(true);
  queueScrollTarget = null;
  byId('queue-content').closest('.now-panel').scrollTop = 0;
  renderQueue();
  animateSidePanel();
}

byId('queue-toggle').addEventListener('click', () => showQueueSection(queueOpen && !historyOpen));
byId('close-queue').addEventListener('click', () => {
  historyOpen = false;
  toggleQueue();
});
const queuePane = byId('queue-content').closest('.now-panel');
queuePane.addEventListener('scroll', () => {
  if (!queueOpen) return;
  if (queueScrollTarget != null) {
    if (Math.abs(queuePane.scrollTop - queueScrollTarget) <= 3) queueScrollTarget = null;
    return;
  }
  const showingHistory = queuePane.scrollTop < queueHome - 8;
  if (historyOpen !== showingHistory && queueHome > 0) {
    historyOpen = showingHistory;
    updateQueueButton();
    pauseQueueReturn(true);
    if (historyOpen && !queuePane.matches(':hover')) scheduleQueueReturn();
  }
}, { passive: true });
queuePane.addEventListener('scrollend', () => { queueScrollTarget = null; });
queuePane.addEventListener('wheel', () => { queueScrollTarget = null; }, { passive: true });
const queueReturnDelay = 2500;
let queueReturnTimer;
let queueReturnStarted = 0;
let queueReturnRemaining = queueReturnDelay;
function pauseQueueReturn(reset = false) {
  if (queueReturnTimer != null) {
    clearTimeout(queueReturnTimer);
    queueReturnTimer = undefined;
    queueReturnRemaining = Math.max(0, queueReturnRemaining - (performance.now() - queueReturnStarted));
  }
  if (reset) queueReturnRemaining = queueReturnDelay;
}
function scheduleQueueReturn() {
  if (!queueOpen || !historyOpen || queueReturnTimer != null) return;
  queueReturnStarted = performance.now();
  queueReturnTimer = setTimeout(() => {
    queueReturnTimer = undefined;
    if (queueOpen && historyOpen && !queuePane.matches(':hover')) showQueueSection(false);
  }, queueReturnRemaining);
}
queuePane.addEventListener('pointerenter', () => pauseQueueReturn());
queuePane.addEventListener('pointerleave', scheduleQueueReturn);
new ResizeObserver(() => {
  if (queueOpen) positionQueue(queueScrollTarget == null && !historyOpen && Math.abs(queuePane.scrollTop - queueHome) < 3);
}).observe(queuePane);
byId('track-queue').addEventListener('click', toggleQueue);
for (const timeline of timelines) {
  timeline.addEventListener('input', () => seekTo(Number(timeline.value)));
}
window.setPopupVolume = percent => {
  setVolume(percent / 100);
  if (volumeMuted()) setMuted(false);
};

function mirroredVolume() {
  if (!discordVolume) return null;
  if (!discordTarget) return discordVolume.listening ? discordVolume : null;
  return discordVolume.botId === discordTarget.botId && discordVolume.channelId === discordTarget.channelId
    ? discordVolume : null;
}

function volumeMuted() {
  return routedThroughDiscord && mirroredVolume() ? Boolean(discordVolume.mute) : muted;
}

function renderVolume() {
  const remote = mirroredVolume();
  const level = remote && Number.isFinite(remote.volume) ? remote.volume / 100 : localVolume;
  const percent = Math.round(level * 100) + '%';
  const max = remote ? '2' : '1';
  const caption = remote ? 'Громкость бота в Discord' : routedThroughDiscord
    ? 'Звук из Discord · свяжи громкость по ПКМ' : 'Громкость';
  for (const slider of [volume, fullVolume]) {
    if (slider.max !== max) slider.max = max;
    if (Number(slider.value) !== level) slider.value = level;
    if (slider.title !== caption) slider.title = caption;
  }
  const popup = JSON.stringify({ value: Math.round(level * 100), max: Number(max) * 100, caption });
  if (preferences.getItem('popup-volume-state') !== popup) preferences.setItem('popup-volume-state', popup);
  for (const output of volumeReadouts) if (output.textContent !== percent) output.textContent = percent;
  if (audio.volume !== localVolume) audio.volume = localVolume;
  if (video.volume !== localVolume) video.volume = localVolume;
  const outputMuted = muted || routedThroughDiscord || recapShowing;
  if (audio.muted !== outputMuted) audio.muted = outputMuted;
  if (video.muted !== outputMuted) video.muted = outputMuted;
  listeningRoom?.syncVolume();
  const silent = volumeMuted();
  for (const control of [byId('mute'), byId('full-mute')]) {
    if (control.getAttribute('aria-pressed') === String(silent)) continue;
    control.innerHTML = icon(silent ? 'muted' : 'volume');
    control.title = silent ? 'Включить звук' : 'Выключить звук';
    control.setAttribute('aria-label', control.title);
    control.setAttribute('aria-pressed', String(silent));
  }
}

function syncDiscordOutput(force = false) {
  const wasRouted = routedThroughDiscord;
  const local = discordVoice?.output();
  discordTarget = listeningRoom?.isGuest() ? roomDiscordOutput : local && {
    botId: local.botId, channelId: local.channelId,
    listening: local.current === String(discordPlaybackRevision)
      && local.listeners?.includes(discordDesktopUser) && !media.paused && !media.ended && !media.seeking,
  };
  const key = discordTarget ? discordTarget.botId + ':' + discordTarget.channelId : '';
  const targetChanged = key !== discordTargetKey;
  if (targetChanged) {
    discordTargetKey = key;
    clearTimeout(discordVolumeTimer);
    nextDiscordVolume = undefined;
    const { botId, channelId } = discordTarget || {};
    void native?.core.invoke('discord_voice_volume', { action: { kind: 'target', botId, channelId } }).catch(console.warn);
  }
  const remote = mirroredVolume();
  routedThroughDiscord = Boolean(discordTarget?.listening && (!remote || remote.listening));
  if (force || targetChanged || wasRouted !== routedThroughDiscord) renderVolume();
}

function sendDiscordVolume(change) {
  const botId = mirroredVolume()?.botId;
  if (!botId) return;
  nextDiscordVolume = { ...(nextDiscordVolume?.botId === botId && nextDiscordVolume), ...change, botId };
  clearTimeout(discordVolumeTimer);
  discordVolumeTimer = setTimeout(() => {
    const action = { kind: 'set', ...nextDiscordVolume };
    nextDiscordVolume = undefined;
    void native?.core.invoke('discord_voice_volume', { action }).catch(console.warn);
  }, 65);
}

function setVolume(value) {
  const remote = mirroredVolume();
  const level = Number.isFinite(value) ? Math.min(remote ? 2 : 1, Math.max(0, value)) : 0.8;
  if (remote) {
    remote.volume = Math.round(level * 100);
    sendDiscordVolume({ volume: remote.volume });
  }
  if (!routedThroughDiscord || !remote) {
    localVolume = Math.min(1, level);
    clearTimeout(volumeSaveTimer);
    volumeSaveTimer = setTimeout(saveVolume, 110);
  }
  renderVolume();
}

for (const slider of [volume, fullVolume]) {
  slider.addEventListener('input', () => {
    setVolume(Number(slider.value));
    if (volumeMuted()) setMuted(false);
  });
  slider.addEventListener('contextmenu', event => {
    if (!native) return;
    openContext(event, slider, [['Связать громкость с Discord', () => {
      void native.core.invoke('discord_voice_volume', { action: { kind: 'authorize' } }).catch(error => notify(String(error)));
    }]]);
  });
}
function setMuted(value) {
  const remote = mirroredVolume();
  if (remote) {
    remote.mute = value;
    sendDiscordVolume({ mute: value });
  }
  if (!routedThroughDiscord || !remote) {
    muted = value;
    preferences.setItem('muted', String(muted));
  }
  renderVolume();
}
for (const control of [byId('mute'), byId('full-mute')]) {
  control.addEventListener('click', () => setMuted(!volumeMuted()));
}
function scrollContainer(target) {
  for (let element = target; element && element !== document.body; element = element.parentElement) {
    const { overflowY } = getComputedStyle(element);
    if (overflowY === 'scroll' || (overflowY === 'auto' && element.scrollHeight > element.clientHeight)) {
      return element;
    }
  }
  return null;
}
function wheelVolume(event) {
  event.preventDefault();
  const percent = Math.round(Number(volume.value) * 100);
  setVolume((percent - Math.sign(event.deltaY) * (event.ctrlKey ? 1 : 5)) / 100);
  if (volumeMuted()) setMuted(false);
}

function wheelDropdown(event) {
  if (!event.ctrlKey || !event.deltaY || event.target.nodeType !== 1) return;
  const target = event.target;
  const select = target.closest('select:not(:disabled)');
  const order = target.closest('#library-order, .catalog-order')
    || (target.closest('#library-layout-toggle') && byId('library-order'))
    || target.closest('.artist-catalog-controls > button')?.parentElement.querySelector('.catalog-order');
  if (!select && !order) return;
  const choices = select ? [...select.options].filter(item => !item.disabled && !item.hidden && !item.closest('optgroup:disabled'))
    : [...order.querySelectorAll('input:not(:disabled)')];
  if (!choices.length) return;
  event.preventDefault();
  event.stopPropagation();
  const current = choices.findIndex(item => item.selected || item.checked);
  const next = current < 0 ? (event.deltaY > 0 ? 0 : choices.length - 1)
    : (current + Math.sign(event.deltaY) + choices.length) % choices.length;
  if (next === current) return;
  if (select) {
    select.selectedIndex = choices[next].index;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  } else choices[next].click();
}
window.addEventListener('wheel', wheelDropdown, { capture: true, passive: false });

function isBelowPanelContent(target, { clientX, clientY }) {
  const queueContent = target.closest('.now-panel')?.querySelector('#queue-content:not([hidden])');
  const browseContent = target.closest('#main-panel')?.querySelector('#browse-content:not([hidden])');
  const area = queueContent || browseContent;
  if (!area) return false;
  const scroller = queueContent ? queueContent.closest('.now-panel') : panel;
  const bounds = scroller.getBoundingClientRect();
  if (clientX < bounds.left + scroller.clientLeft || clientX >= bounds.left + scroller.clientLeft + scroller.clientWidth) return false;
  const last = [...area.children].findLast(element => !element.hidden);
  return clientY >= (last || area).getBoundingClientRect().bottom;
}

document.addEventListener('wheel', event => {
  if (!document.hasFocus() || event.deltaY === 0) return;
  const target = event.target instanceof Element ? event.target : document.body;
  if (target.closest('#scene-toolbar, #scene-import, #scene-options')) return;
  if (target.closest('.transport-volume')) {
    if (target.matches('input[type=range]') || !target.closest('dialog')) wheelVolume(event);
    return;
  }
  if ((coverViewer.open || document.body.classList.contains('clip-fullscreen') || document.fullscreenElement?.id === 'room-preview')
      && !target.closest('dialog:not(#cover-viewer)')) {
    wheelVolume(event);
    return;
  }
  if (target.closest('dialog, .library-layout-menu')) return;
  if (event.ctrlKey) {
    const size = byId('library-size');
    const sidebar = target.closest('#library-list');
    const central = target.closest('.album-grid');
    if ((!sidebar || size.disabled) && !central) {
      wheelVolume(event);
      return;
    }
    event.preventDefault();
    const delta = -Math.sign(event.deltaY) * 8;
    if (sidebar && !size.disabled) {
      size.value = Number(size.value) + delta;
      size.dispatchEvent(new Event('input'));
    } else if (central) {
      const width = Math.max(96, Math.min(300, (Number(preferences.getItem('album-grid-size')) || 135) + delta));
      preferences.setItem('album-grid-size', width);
      panel.style.setProperty('--album-grid-size', width + 'px');
    }
    return;
  }
  const flow = target.closest('#library-list[data-fullscreen-flow]');
  if (flow && !event.altKey) {
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    event.preventDefault();
    flow.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? flow.clientWidth : 1);
    return;
  }
  if (!event.shiftKey && !event.altKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)
      && isBelowPanelContent(target, event)) {
    wheelVolume(event);
    return;
  }
  const albumView = target.closest('.library') || (view === 'albums' && target.closest('.main-shell'));
  if (albumView && !event.shiftKey && !event.altKey) return;
  if (!event.altKey) {
    const list = scrollContainer(target);
    if (event.shiftKey) {
      const destination = list || panel;
      event.preventDefault();
      const pixels = event.deltaMode === 0 ? Math.min(Math.abs(event.deltaY), 96) : 72;
      destination.scrollTop += Math.sign(event.deltaY) * pixels;
      return;
    }
    if (list || target.closest('.main-shell, .queue-content')) return;
  }
  wheelVolume(event);
}, { passive: false });

function captureLibraryGrid() {
  const list = byId('library-list');
  const cards = [...list.querySelectorAll('.library-album, .playlist-entry')];
  const first = cards[0];
  if (!first) return null;
  const style = getComputedStyle(list);
  const columns = style.gridTemplateColumns.split(/\s+/).filter(value => value.endsWith('px')).length || 1;
  const rowStarts = cards.filter((_, index) => index % columns === 0);
  const firstRow = Math.max(0, rowStarts.findIndex(card => card.offsetTop + card.offsetHeight > list.scrollTop));
  const lastEdge = list.scrollTop + list.clientHeight;
  const visibleRows = rowStarts.slice(firstRow).filter(card => card.offsetTop < lastEdge).length;
  return {
    width: first.offsetWidth, size: Number(byId('library-size').value), view: list.dataset.view,
    scrollTop: list.scrollTop, mode: libraryMode, columns, visibleRows,
    firstPath: libraryCardKey(rowStarts[firstRow]),
  };
}

function libraryCardKey(card) {
  return card?.dataset.selectionKey || card?.dataset.playlist;
}

function flowFullscreenLibrary(restorePosition = false) {
  const list = byId('library-list');
  if (document.body.dataset.albumFullscreen !== 'library') return;
  const cards = [...list.querySelectorAll('.library-album, .playlist-entry')];
  if (!cards.length) {
    leaveLibraryFlow();
    if (libraryFullscreenGrid) libraryFullscreenGrid.flow = undefined;
    return;
  }
  const layout = libraryFullscreenGrid ||= {};
  const previous = layout.flow;
  const currentView = list.dataset.view;
  const size = Number(byId('library-size').value);
  const sameMode = layout.mode === libraryMode;
  const baseWidth = sameMode && layout.view === currentView && layout.width
    ? layout.width + size - layout.size
    : ['list', 'compact'].includes(currentView) || libraryMode === 'playlists' ? Math.max(180, size + 92) : size + 26;
  list.dataset.fullscreenFlow = '';
  const style = getComputedStyle(list);
  const gap = currentView === 'covers' ? 0 : 3;
  const width = Math.max(1, list.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd));
  const tile = Math.min(width, Math.max(42, baseWidth));
  const columns = Math.max(1, Math.floor((width + gap) / (tile + gap)));
  const scrollLeft = list.scrollLeft;
  list.style.setProperty('--flow-width', tile + 'px');
  list.style.setProperty('--flow-gap', gap + 'px');
  if (!previous) {
    list.style.setProperty('--flow-total-columns', String(columns));
    list.style.setProperty('--flow-rows', '1');
  }
  const height = list.clientHeight - parseFloat(style.paddingBlockStart) - parseFloat(style.paddingBlockEnd);
  const cardHeight = Math.max(1, cards[0].offsetHeight);
  const rows = Math.max(1, Math.floor((height + gap) / (cardHeight + gap)));
  const pitch = tile + gap;
  const geometryChanged = previous?.mode !== libraryMode || previous?.view !== currentView
    || previous.rows !== rows || previous.pitch !== pitch || previous.columns !== columns;
  if (!restorePosition && !geometryChanged && cards.length === previous.cards.length
      && cards.every((card, index) => card === previous.cards[index])) return;
  const sameView = layout.mode === libraryMode && layout.view === currentView;
  const firstIndex = Math.max(0, cards.findIndex(card => sameView && libraryCardKey(card) === layout.firstPath));
  const scrollAnchor = !restorePosition && previous?.mode === libraryMode
    ? previous.topRows[Math.round(scrollLeft / previous.pitch)] : undefined;
  list.style.setProperty('--flow-height', cardHeight + 'px');
  list.style.setProperty('--flow-rows', String(rows));
  const topRows = [];
  let scrollColumn;
  let column = 0;
  function place(card, x, y) {
    card.style.setProperty('--flow-column', String(x + 1));
    card.style.setProperty('--flow-row', String(y + 1));
    const key = libraryCardKey(card);
    if (y === 0) topRows[x] = key;
    if (scrollAnchor && key === scrollAnchor) scrollColumn = x;
  }
  function placeCards(from, to) {
    while (from < to) {
      const batchColumns = Math.min(columns, Math.ceil((to - from) / rows));
      const count = Math.min(to - from, batchColumns * rows);
      for (let index = 0; index < count; index++) {
        place(cards[from + index], column + index % batchColumns, Math.floor(index / batchColumns));
      }
      column += batchColumns;
      from += count;
    }
  }
  placeCards(0, firstIndex);
  const anchorColumn = column;
  const keptColumns = sameView ? Math.min(columns, layout.columns) : 0;
  const keptRows = sameView ? Math.min(rows, layout.visibleRows) : 0;
  const kept = Math.min(cards.length - firstIndex, keptColumns * keptRows);
  let usedColumns = 0;
  for (let index = 0; index < kept; index++) {
    const x = index % keptColumns;
    place(cards[firstIndex + index], anchorColumn + x, Math.floor(index / keptColumns));
    usedColumns = Math.max(usedColumns, x + 1);
  }
  let next = firstIndex + kept;
  for (let y = 0; y < rows && next < cards.length; y++) {
    for (let x = 0; x < columns && next < cards.length; x++) {
      if (x < keptColumns && y * keptColumns + x < kept) continue;
      place(cards[next++], anchorColumn + x, y);
      usedColumns = Math.max(usedColumns, x + 1);
    }
  }
  column += usedColumns;
  placeCards(next, cards.length);
  list.style.setProperty('--flow-total-columns', String(Math.max(1, column, anchorColumn + (firstIndex ? columns : 0))));
  if (restorePosition || geometryChanged || scrollColumn !== undefined) {
    list.scrollTop = 0;
    list.scrollLeft = (scrollColumn ?? anchorColumn) * pitch;
  }
  layout.flow = { mode: libraryMode, view: currentView, columns, rows, pitch, topRows, cards };
}

new ResizeObserver(() => flowFullscreenLibrary()).observe(byId('library-list'));

function leaveLibraryFlow() {
  const list = byId('library-list');
  delete list.dataset.fullscreenFlow;
  list.scrollLeft = 0;
}

function showAlbumFullscreen(mode, animate = true) {
  const previous = document.body.dataset.albumFullscreen;
  if (mode === 'library' && !libraryFullscreenGrid) libraryFullscreenGrid = captureLibraryGrid();
  if (previous === 'library' && mode !== 'library') leaveLibraryFlow();
  if (mode) document.body.dataset.albumFullscreen = mode;
  else delete document.body.dataset.albumFullscreen;
  if ((previous === 'library') !== (mode === 'library')) {
    native?.core.invoke('set_dock_panels_hidden', { hidden: mode === 'library' }).catch(console.warn);
  }
  for (const [id, openLabel] of [['fullscreen-library', 'Развернуть медиатеку'], ['fullscreen-albums', 'Развернуть центральную панель']]) {
    const control = byId(id);
    const label = mode ? 'Выйти из полноэкранного режима' : openLabel;
    control.title = label;
    control.setAttribute('aria-label', label);
    control.setAttribute('aria-pressed', String(Boolean(mode)));
    control.innerHTML = icon(mode ? 'collapse' : 'expand');
  }
  refreshPanels();
  if (mode === 'library') flowFullscreenLibrary(previous !== mode);
  if (!mode && libraryFullscreenGrid) {
    if (libraryFullscreenGrid.mode === libraryMode) byId('library-list').scrollTop = libraryFullscreenGrid.scrollTop;
    libraryFullscreenGrid = null;
  }
  if (animate && previous !== mode) {
    const target = mode ?? previous;
    const visiblePanel = document.querySelector(target === 'album' ? '[data-dock-panel=browse]' : '[data-dock-panel=library]');
    if (visiblePanel && !visiblePanel.hidden) animatePage(visiblePanel);
  }
}

async function toggleAlbumFullscreen(origin) {
  if (!native || fullscreenPending || document.body.classList.contains('clip-fullscreen')) return;
  fullscreenPending = true;
  const next = document.body.dataset.albumFullscreen === origin ? null : origin;
  const motion = motionEnabled() && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const surfaces = motion ? [...document.querySelectorAll('body > :is(.topbar, .workspace, .transport)')] : [];
  const outgoing = [];
  try {
    if (next === 'library' && !libraryFullscreenGrid) libraryFullscreenGrid = captureLibraryGrid();
    for (const surface of surfaces) {
      for (const animation of surface.getAnimations()) if (animation.id === 'panel-fullscreen') animation.cancel();
      outgoing.push(surface.animate({ opacity: [1, 0] },
        { id: 'panel-fullscreen', duration: 110, easing: 'ease-in-out', fill: 'forwards' }));
    }
    if (motion) await Promise.allSettled(outgoing.map(animation => animation.finished));
    await native.core.invoke('set_fullscreen', { fullscreen: Boolean(next) });
    albumFullscreenOrigin = next;
    showAlbumFullscreen(next, false);
    if (motion) {
      await new Promise(resolve => {
        const fallback = setTimeout(resolve, 75);
        requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(fallback); resolve(); }));
      });
      if (next === 'library') flowFullscreenLibrary(true);
      for (const surface of surfaces) {
        if (motionEnabled()) surface.animate({ opacity: [0, 1], translate: ['0 5px', 'none'] },
          { id: 'panel-fullscreen', duration: 240, easing: settle });
      }
    }
  } catch (error) {
    if (!albumFullscreenOrigin) libraryFullscreenGrid = null;
    notify('Не удалось изменить полноэкранный режим: ' + error);
  } finally {
    for (const animation of outgoing) animation.cancel();
    fullscreenPending = false;
  }
}
byId('fullscreen-library').addEventListener('click', () => toggleAlbumFullscreen('library'));
byId('fullscreen-albums').addEventListener('click', () => toggleAlbumFullscreen('album'));

let clipControlsTimer;
let clipPointerOrigin;
let clipPointerPosition;
const visual = setupVisualizer({
  byId, native, preferences, notify,
  open: () => setFullscreen(true, true),
  back: () => setFullscreen(false),
  available: () => !listeningRoom?.isGuest() && video.hidden,
  metadata: () => ({ title: active?.title, artist: active && labelFor(active), image: playingArtwork }),
  signal() {
    const position = audio.currentTime || 0;
    const playing = Boolean(active && !audio.paused && !audio.seeking && !audio.ended);
    const i = audio.duration > 0 ? Math.floor(position / audio.duration * waveformPeaks.length) : -1;
    const level = playing ? (normalization.level() ?? (waveformPeaks[i] || 0) / 255) : 0;
    return { position, playing, level };
  },
});
const clipStage = byId('media-stage');
const fullControls = byId('full-controls');
function revealClipControls() {
  if (!document.body.classList.contains('clip-fullscreen')) return;
  document.body.classList.remove('clip-controls-idle');
  clearTimeout(clipControlsTimer);
  clipControlsTimer = setTimeout(() => {
    if (!fullControls.matches(':hover, :focus-within')) {
      clipPointerOrigin = clipPointerPosition;
      document.body.classList.add('clip-controls-idle');
    }
  }, 2300);
}
clipStage.addEventListener('pointermove', event => {
  if (!document.body.classList.contains('clip-fullscreen')) return;
  const position = { x: event.clientX, y: event.clientY };
  clipPointerPosition = position;
  clipPointerOrigin ??= position;
  if (Math.hypot(position.x - clipPointerOrigin.x, position.y - clipPointerOrigin.y) < 14) return;
  clipPointerOrigin = position;
  revealClipControls();
});
fullControls.addEventListener('pointerleave', revealClipControls);
fullControls.addEventListener('focusout', revealClipControls);
let clipClick;
clipStage.addEventListener('click', event => {
  // The cover handler may synchronously enter the 3D stage before this event
  // bubbles. A scene open must never toggle transport or start audio.
  if (visual.active) return;
  const fullscreen = document.body.classList.contains('clip-fullscreen');
  if (event.target !== video && !(fullscreen && event.target.closest('#now-art'))) return;
  revealClipControls();
  const now = performance.now();
  if (clipClick && clipClick.track === active && now - clipClick.time <= 300) {
    togglePlayback();
    clipClick = null;
    setFullscreen(!fullscreen);
    return;
  }
  clipClick = { time: now, track: active };
  togglePlayback();
});

async function setFullscreen(fullscreen, scene = false) {
  if (!native || fullscreenPending) return;
  fullscreenPending = true;
  clipFullscreenTarget = fullscreen;
  try {
    if (fullscreen) {
      closeAlbumContext();
      byId('library-layout-menu').hidden = true;
      byId('library-layout-toggle').setAttribute('aria-expanded', 'false');
      refreshPanels.returnPanel('now');
    }
    // The visualizer expands within the current Player client area. Never force
    // an OS fullscreen transition when the user clicks 3D/cover, including snapped
    // or half-screen windows. Existing video/album fullscreen retains its behavior.
    const enteringVisual = fullscreen && scene;
    const exitingVisual = !fullscreen && visual.active;
    // Keep fullscreenPending set throughout scene teardown and native video entry.
    // A second queue change must not exit fullscreen ahead of this transition.
    if (visual.active && !enteringVisual) await visual.stop();
    if (!enteringVisual && !exitingVisual) await native.core.invoke('set_fullscreen', { fullscreen: fullscreen || Boolean(albumFullscreenOrigin) });
    document.body.classList.toggle('clip-fullscreen', fullscreen);
    refreshPanels();
    byId('now-content').hidden = Boolean(listeningRoom?.isGuest()) || ((queueOpen || historyOpen) && !fullscreen);
    byId('full-controls').hidden = !fullscreen;
    clearTimeout(clipControlsTimer);
    clipClick = null;
    clipPointerOrigin = null;
    clipPointerPosition = null;
    document.body.classList.remove('clip-controls-idle');
    if (fullscreen) {
      if (scene) visual.start();
      else revealClipControls();
      updateTransport();
    }
  } catch (error) {
    notify('Не удалось изменить полноэкранный режим: ' + error);
  } finally {
    fullscreenPending = false;
    clipFullscreenTarget = null;
  }
}

function toggleClipFullscreen() {
  if (listeningRoom?.isGuest()) {
    if (byId('room-audio').hidden) return false;
    if (coverViewer.open) coverViewer.close();
    void listeningRoom.toggleClipFullscreen();
    return true;
  }
  const fullscreen = document.body.classList.contains('clip-fullscreen');
  if (!fullscreen && video.hidden) return false;
  if (coverViewer.open) coverViewer.close();
  void setFullscreen(!fullscreen);
  return true;
}

function toggleContextFullscreen() {
  if (fullscreenPending) return;
  if (document.body.classList.contains('clip-fullscreen') || document.fullscreenElement === byId('room-preview')) {
    toggleClipFullscreen();
    return;
  }
  const library = byId('library-list').closest('.library');
  if (library?.matches(':hover')) void toggleAlbumFullscreen('library');
  else if (!toggleClipFullscreen() && document.body.dataset.albumFullscreen === 'library') void toggleAlbumFullscreen('library');
}

let playbackViewRevision = 0;
async function syncPlaybackView() {
  const revision = ++playbackViewRevision;
  const track = active;
  if (!track) return;
  while (fullscreenPending) {
    await new Promise(resolve => setTimeout(resolve, 20));
    if (revision !== playbackViewRevision) return;
  }
  if (visual.active) {
    if (!(track.clip || track).video) { queueMicrotask(visual.refresh); return; }
    if (coverViewer.open) coverViewer.close();
    await setFullscreen(true);
    return;
  }
  if ((track.clip || track).video) {
    if (coverViewer.open) coverViewer.close();
    if (!document.body.classList.contains('clip-fullscreen')) await setFullscreen(true);
  } else {
    if (document.body.classList.contains('clip-fullscreen')) await setFullscreen(false);
    if (revision !== playbackViewRevision) return;
    if (track.cover) {
      coverPreview.src = mediaUrl(track.cover);
    } else {
      coverPreview.removeAttribute('src');
    }
    coverPreview.alt = track.title;
    resetCoverTilt();
    if (!coverViewer.open) coverViewer.showModal();
  }
}
if (navigator.mediaSession) {
  for (const [action, handler] of Object.entries({
    play: () => {
      if (pendingPlayback) {
        pendingPlayback.resume = true;
        updateTransport();
      } else if (!active) nextTrack(true);
      else if (media.paused) togglePlayback();
    },
    pause: pausePlayback,
    previoustrack: () => { if (!annualRecap.navigate(-1)) previousTrack(); },
    nexttrack: () => { if (!annualRecap.navigate(1)) nextTrack(true); },
    seekbackward: ({ seekOffset = 5 }) => seekBy(-seekOffset),
    seekforward: ({ seekOffset = 5 }) => seekBy(seekOffset),
    seekto: ({ seekTime }) => seekTo(seekTime),
  })) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* Unsupported action. */ }
  }
}
byId('add').addEventListener('click', addFolders);
const openSettings = setupSettings({ icon, refreshFolders: refreshFolderStorage });
byId('refresh').addEventListener('click', event => scan(event.shiftKey));
byId('home').addEventListener('click', () => openAlbum(null));
function setupTabReorder(browseTabs, browseTabOrder, pinnedGrid = false) {
  const selector = pinnedGrid ? 'button[data-album][data-pinned=true]' : 'button';
  if (!pinnedGrid) try {
    const saved = JSON.parse(preferences.getItem(browseTabOrder));
    if (Array.isArray(saved)) {
      const tabs = new Map([...browseTabs.children].map(tab => [tab.dataset.view || tab.id, tab]));
      for (const name of saved) if (tabs.has(name)) browseTabs.append(tabs.get(name));
      for (const [name, tab] of tabs) if (!saved.includes(name)) browseTabs.append(tab);
    }
  } catch {}
  let tabDrag;
  let suppressTabClick = false;
  let tabDropEffect;
  browseTabs.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || event.altKey || event.ctrlKey || event.shiftKey) return;
    const tab = event.target.closest(selector);
    if (!tab || tab.parentElement !== browseTabs || (pinnedGrid && tab.dataset.selected !== 'true')) return;
    tabDropEffect?.cancel();
    suppressTabClick = false;
    tabDrag = { tab, pointer: event.pointerId, x: event.clientX, y: event.clientY, originalNext: tab.nextElementSibling };
    if (pinnedGrid) {
      const listeners = tabDrag.listeners = new AbortController();
      const options = { signal: listeners.signal };
      const doc = browseTabs.ownerDocument;
      doc.addEventListener('pointermove', moveTab, options);
      doc.addEventListener('pointerup', releaseTab, options);
      doc.addEventListener('pointercancel', cancelTab, options);
      doc.defaultView.addEventListener('blur', () => finishBrowseTab(event, false), options);
    }
  });

  function moveBrowseTab() {
    if (!tabDrag?.active) return;
    const { tab, clientX, clientY, grab, grabY } = tabDrag;
    if (tab.parentElement !== browseTabs) return;
    const bounds = browseTabs.getBoundingClientRect();
    if (pinnedGrid) {
      const outside = clientX < bounds.left || clientX >= bounds.right
        || clientY < bounds.top || clientY >= bounds.bottom;
      if (outside) {
        if (!tabDrag.queueDrag) {
          const album = albums.find(item => item.id === tab.dataset.album);
          const tracks = selectionScope === browseTabs && selection.has(tab.dataset.selectionKey)
            ? albums.filter(item => selection.has('album:' + item.id)).flatMap(albumVisibleTracks)
            : albumVisibleTracks(album);
          tabDrag.queueDrag = beginQueueDrag(tab, tracks);
        }
        if (tabDrag.queueDrag) tabDrag.queueDrag.move({ clientX, clientY });
        tabDrag.frame = 0;
        return;
      }
      tabDrag.queueDrag?.finish(false);
      tabDrag.queueDrag = null;
    }
    const left = bounds.left + browseTabs.clientLeft;
    const width = browseTabs.clientWidth;
    const position = Math.max(0, Math.min(width, clientX - left)) + browseTabs.scrollLeft;
    const height = Math.max(browseTabs.clientHeight, tabDrag.height || 0);
    const y = Math.max(0, Math.min(height, clientY - bounds.top - browseTabs.clientTop)) + browseTabs.scrollTop;
    const candidates = [...browseTabs.querySelectorAll(':scope > ' + selector)].filter(item => !item.hidden);
    let anchor;
    if (pinnedGrid) {
      anchor = candidates.find(item => {
        if (item === tab) return false;
        if (y < item.offsetTop) return true;
        if (y > item.offsetTop + item.offsetHeight) return false;
        return position < item.offsetLeft + item.offsetWidth / 2;
      }) || candidates.at(-1)?.nextElementSibling;
    } else {
      const rows = tabDrag.rows;
      const rowIndex = rows.findIndex((row, index) => index === rows.length - 1 || y < (row.y + rows[index + 1].y) / 2);
      const row = rows[rowIndex];
      anchor = row?.items.find(item => position < item.x)?.tab || rows[rowIndex + 1]?.items[0]?.tab || null;
    }
    if (anchor !== tab && (anchor || null) !== tab.nextElementSibling) {
      animateLayout(browseTabs, selector + ':not([data-dragging])',
        () => {
          browseTabs.insertBefore(tab, anchor || null);
          if (pinnedGrid) flowFullscreenLibrary();
        });
    }
    const clampWithin = (point, scroll, extent, size) => Math.max(scroll, Math.min(scroll + extent - size, point));
    const translateX = clampWithin(position - grab, browseTabs.scrollLeft, width, tab.offsetWidth) - tab.offsetLeft;
    const translateY = clampWithin(y - grabY, browseTabs.scrollTop, height, tab.offsetHeight) - tab.offsetTop;
    tab.style.setProperty('--tab-drag-offset', translateX + 'px ' + translateY + 'px');
    tabDrag.frame = 0;
  }

  function moveTab(event) {
    if (tabDrag?.pointer !== event.pointerId) return;
    if (!(event.buttons & 1)) return finishBrowseTab(event, false);
    const { tab } = tabDrag;
    if (!tabDrag.active) {
      const dx = event.clientX - tabDrag.x;
      const dy = event.clientY - tabDrag.y;
      if (Math.hypot(dx, dy) < 5) return;
      const rect = tab.getBoundingClientRect();
      tabDrag.grab = tabDrag.x - rect.left;
      tabDrag.grabY = tabDrag.y - rect.top;
      if (!pinnedGrid) {
        const rows = new Map();
        for (const item of browseTabs.children) {
          if (item === tab || item.hidden || !item.matches(selector)) continue;
          const top = item.offsetTop;
          if (!rows.has(top)) rows.set(top, { y: top + item.offsetHeight / 2, items: [] });
          rows.get(top).items.push({ tab: item, x: item.offsetLeft + item.offsetWidth / 2 });
        }
        tabDrag.rows = [...rows.values()];
        tabDrag.height = browseTabs.clientHeight;
      }
      clearTimeout(albumClick);
      tabDrag.active = true;
      if (!pinnedGrid) browseTabs.setPointerCapture(event.pointerId);
      tab.dataset.dragging = '';
    }
    event.preventDefault();
    tabDrag.clientX = event.clientX;
    tabDrag.clientY = event.clientY;
    if (!tabDrag.frame) tabDrag.frame = requestAnimationFrame(moveBrowseTab);
  }

  function finishBrowseTab(event, commit) {
    if (tabDrag?.pointer !== event.pointerId) return;
    const { tab, active, frame, originalNext, queueDrag, listeners } = tabDrag;
    listeners?.abort();
    tabDrag = null;
    if (frame) cancelAnimationFrame(frame);
    if (!active) return;
    if (queueDrag) {
      queueDrag.finish(commit);
      commit = false;
    }
    const offset = tab.style.getPropertyValue('--tab-drag-offset') || '0px';
    delete tab.dataset.dragging;
    tab.style.removeProperty('--tab-drag-offset');
    if (commit) {
      const ids = [...browseTabs.querySelectorAll(':scope > ' + selector)].map(item => item.dataset.album || item.dataset.view || item.id);
      if (pinnedGrid) ids.push(...[...pinnedAlbumOrder.keys()].filter(id => !ids.includes(id)));
      if (pinnedGrid) saveLibraryEdit(browseTabOrder, ids, 'Порядок закреплённых альбомов');
      else preferences.setItem(browseTabOrder, JSON.stringify(ids));
      if (pinnedGrid) {
        pinnedAlbumOrder = new Map(ids.map((id, index) => [id, index]));
        if (view === 'albums' && !selected) renderMain();
      }
      if (motionEnabled()) {
        tabDropEffect = tab.animate([{ translate: offset }, { translate: '0px' }], { duration: 245, easing: settle });
      }
    } else if (tab.parentElement === browseTabs) {
      browseTabs.insertBefore(tab, originalNext?.parentElement === browseTabs ? originalNext : null);
      if (pinnedGrid) flowFullscreenLibrary();
    }
    suppressTabClick = true;
  }
  function releaseTab(event) {
    if (tabDrag?.active && tabDrag.pointer === event.pointerId) {
      cancelAnimationFrame(tabDrag.frame);
      tabDrag.clientX = event.clientX;
      tabDrag.clientY = event.clientY;
      moveBrowseTab();
    }
    const bounds = browseTabs.getBoundingClientRect();
    finishBrowseTab(event, pinnedGrid || (event.clientX >= bounds.left && event.clientX <= bounds.right
      && event.clientY >= bounds.top && event.clientY <= Math.max(bounds.bottom, bounds.top + (tabDrag?.height || 0))));
  }
  const cancelTab = event => finishBrowseTab(event, false);
  if (!pinnedGrid) {
    browseTabs.addEventListener('pointermove', moveTab);
    browseTabs.addEventListener('pointerup', releaseTab);
    browseTabs.addEventListener('pointercancel', cancelTab);
    browseTabs.addEventListener('lostpointercapture', cancelTab);
  }
  browseTabs.addEventListener('click', event => {
    if (!suppressTabClick || !event.detail) return;
    suppressTabClick = false;
    event.stopImmediatePropagation();
    event.preventDefault();
  }, true);
}
setupTabReorder(document.querySelector('.browse-tabs'), 'browse-tab-order-v1');
setupTabReorder(document.querySelector('.library-switch'), 'library-tab-order-v1');
setupTabReorder(byId('library-list'), 'pinned-album-order', true);
const browseLayout = byId('browse-layout-menu');
const browseLayoutToggle = byId('browse-layout-toggle');
function showBrowseLayout(open) {
  browseLayout.hidden = !open;
  browseLayoutToggle.setAttribute('aria-expanded', String(open));
}
function syncVideoTabs() {
  document.querySelector('.browse-tabs > [data-view=amv]').textContent = browseTitle('amv');
  document.querySelector('.browse-tabs > [data-view=edit]').hidden = combineVideoTabs.checked;
}
syncVideoTabs();
browseLayoutToggle.addEventListener('click', () => showBrowseLayout(browseLayout.hidden));
document.addEventListener('pointerdown', event => {
  if (!browseLayout.hidden && !browseLayout.contains(event.target) && !browseLayoutToggle.contains(event.target)) showBrowseLayout(false);
});
browseLayout.closest('nav').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || browseLayout.hidden) return;
  event.stopPropagation();
  showBrowseLayout(false);
  browseLayoutToggle.focus();
});
combineVideoTabs.addEventListener('change', () => {
  preferences.setItem(combineVideoTabs.id, String(combineVideoTabs.checked));
  syncVideoTabs();
  if (!Object.hasOwn(videoCategories, view)) return;
  view = browseView(view);
  renderMain();
});
for (const control of document.querySelectorAll('.browse-tabs > [data-view]')) {
  bindQueueMenu(control, () => sectionTracks(control.dataset.view),
    Object.hasOwn(videoCategories, control.dataset.view) ? () => [
      groupingAction(combineVideoTabs, 'Объединить AMV и эдиты', 'Разделить AMV и эдиты'),
    ] : undefined);
  control.addEventListener('dblclick', () => playSelection(sectionTracks()));
  control.addEventListener('click', () => {
    rememberPagePosition();
    closeTrackPage();
    clearTimeout(albumClick);
    view = browseView(control.dataset.view);
    selected = null;
    albumBackArtist = null;
    selectedGroup = null;
    search.value = '';
    byId('library-list').querySelector('.active')?.classList.remove('active');
    renderMain();
    panel.scrollTop = 0;
    recordPage();
  });
}
const searchBox = search.closest('.search-box');
const searchHistory = byId('search-history');
const searchHistoryKey = 'recent-searches';
const visibleSearchHistory = 12;
// Legacy builds may keep only text in recent-searches. Recover selected IDs from the companion key.
const savedResultsKey = 'recent-search-entities-v1';
let recentSearches = readSearchHistory(preferences.getItem(searchHistoryKey), preferences.getItem(savedResultsKey));
const resultLabels = { track: 'Трек', album: 'Альбом', artist: 'Исполнитель' };

function saveSearchHistory(next) {
  recentSearches = next;
  preferences.setItem(searchHistoryKey, JSON.stringify(next));
  if (next.length) preferences.setItem(savedResultsKey, JSON.stringify(next));
  else preferences.removeItem(savedResultsKey);
}

function searchEntry(kind, item) {
  const detail = kind === 'track' ? [labelFor(item), item.album].filter(Boolean).join(' · ')
    : kind === 'album' ? item.artist || '' : '';
  return { kind, id: kind === 'track' ? item.path : item.id, title: item.title, detail };
}

function rememberEntity(kind, item) {
  saveSearchHistory(rememberResult(recentSearches, searchEntry(kind, item)));
}

function findSearchResult(entry) {
  // The global search lists music, not files reclassified as AMV or edits.
  if (entry.kind === 'track' && !albumsByTrack.has(entry.id)) return;
  return resolveResult(entry, { tracks: libraryTrackIndex, albums, artists: artistGroups, artistKey });
}

function repeatSearch(entry) {
  searchHistory.hidden = true;
  clearTimeout(albumClick);
  const item = findSearchResult(entry);
  if (!item) {
    notify(scanning ? 'Дождись окончания сканирования.' : 'Результат больше не найден в медиатеке.');
    return;
  }
  clearCentralSelection();
  saveSearchHistory(rememberResult(recentSearches.filter(other => other !== entry), searchEntry(entry.kind, item)));
  if (entry.kind === 'track') revealSearchTrack(item);
  else if (entry.kind === 'artist') openArtist(item.id);
  else openAlbum(item.id);
}

function historyArtwork(kind, item, title) {
  // Resolve the current library object on open. History stores no image paths.
  if (!item) return artwork(null, title, kind === 'artist' ? 'artist-avatar' : '');
  if (kind === 'artist') return artistAvatar(item);
  if (kind === 'album') return albumArtwork(item);
  return clipArtwork(item, item.album || item.title);
}

function showSearchHistory() {
  for (const art of searchHistory.querySelectorAll('.art')) {
    clipFrameObserver.unobserve(art);
    clipFrameQueue.delete(art);
  }
  searchHistory.replaceChildren(...recentSearches.slice(0, visibleSearchHistory).map((entry, index) => {
    const row = node('div', 'search-history-row');
    const item = findSearchResult(entry);
    const current = item ? searchEntry(entry.kind, item) : entry;
    const title = current.title;
    const repeat = button('search-entity', '', () => repeatSearch(entry));
    const state = item ? '' : scanning ? 'Сканирование…' : 'Недоступно';
    const art = historyArtwork(entry.kind, item, title);
    art.setAttribute('aria-hidden', 'true');
    const labels = node('span', 'list-text');
    const detail = [resultLabels[entry.kind], state, current.detail].filter(Boolean).join(' · ');
    labels.append(node('strong', '', title), node('small', '', detail));
    repeat.append(art, labels);
    repeat.title = entry.kind === 'track' ? entry.id : title;
    const remove = iconButton('close', 'Удалить из истории «' + title + '»', () => {
      saveSearchHistory(recentSearches.filter(value => value !== entry));
      search.focus();
      showSearchHistory();
      const remaining = searchHistory.querySelectorAll('.search-history-remove');
      remaining[Math.min(index, remaining.length - 1)]?.focus();
    });
    remove.classList.add('search-history-remove');
    row.append(repeat, remove);
    return row;
  }));
  searchHistory.hidden = recentSearches.length === 0;
}

search.addEventListener('focus', showSearchHistory);
search.addEventListener('click', showSearchHistory);
searchBox.addEventListener('focusout', event => {
  if (searchBox.contains(event.relatedTarget)) return;
  searchHistory.hidden = true;
});
searchBox.addEventListener('keydown', event => {
  if (event.isComposing || composingSearch) return;
  if (event.key === 'Escape' && !searchHistory.hidden) {
    event.preventDefault();
    event.stopPropagation();
    search.focus();
    searchHistory.hidden = true;
  } else if (event.target === search && event.key === 'Enter') {
    event.preventDefault();
    if (searchTimer !== undefined) renderMain();
    searchHistory.hidden = true;
  }
});

search.addEventListener('compositionstart', () => {
  composingSearch = true;
  compositionCommit = undefined;
  cancelSearchRender();
});
search.addEventListener('compositionend', () => {
  composingSearch = false;
  compositionCommit = search.value;
  updateSearch();
});
search.addEventListener('input', event => {
  if (composingSearch || event.isComposing) return;
  const justCommitted = event.inputType === 'insertCompositionText' && compositionCommit === search.value;
  compositionCommit = undefined;
  if (!justCommitted) updateSearch(event);
});

function updateSearch(event) {
  if (search.value) searchHistory.hidden = true;
  else if (document.activeElement === search) showSearchHistory();
  rememberPagePosition();
  closeTrackPage();
  clearTimeout(albumClick);
  panel.scrollTop = 0;
  recordPage(true);
  const typing = event?.inputType?.startsWith('delete') || (event?.inputType === 'insertText' && event.data?.length === 1);
  if (!typing || allTracks.length < 1000 || !search.value.trim()) return renderMain();
  // Record the route immediately for Back, but never let a stale row be opened.
  if (searchTimer === undefined) byId('browse-content').inert = true;
  else clearTimeout(searchTimer);
  searchTimer = setTimeout(renderMain, 16);
}
const clickControl = id => () => byId(id).click();
function playPauseShortcut() {
  if (listeningRoom?.isGuest()) return listeningRoom.toggleSharedPlayback();
  if (active && (restoredPlayback || pendingPlayback || (!media.paused && !media.ended))) return togglePlayback();
  const collection = currentCollectionKey();
  if (collection && (!active || playingCollection !== collection)) {
    playSelection(currentCollectionTracks());
    return;
  }
  if (active) togglePlayback();
  else if (allTracks.length) {
    if (!queue.shuffle) toggleShuffle();
    playSelection(visibleLibraryTracks(allTracks));
  }
}

window.addEventListener('hover-space', () => {
  if (!document.querySelector('dialog[open]:not(#cover-viewer)')) {
    pressFeedback(byId(document.body.classList.contains('clip-fullscreen') ? 'full-play' : 'play'));
    playPauseShortcut();
  }
});
window.addEventListener('taskbar-toggle', () => active ? togglePlayback() : playPauseShortcut());
window.addEventListener('popup-toggle', () => {
  if (listeningRoom?.isGuest()) listeningRoom.toggleGuestListening();
  else if (active) togglePlayback();
  else playPauseShortcut();
});

setupShortcuts([
  { id: 'undo', title: 'Отменить действие', default: 'Ctrl+KeyZ', run: () => stepHistory(false) },
  { id: 'redo', title: 'Повторить действие', default: 'Ctrl+Shift+KeyZ', run: () => stepHistory(true) },
  { id: 'status-popup', title: 'Показать статус-бар', selector: '#status-popup-setting', run: () => window.showStatusPopup() },
  { id: 'play', title: 'Воспроизведение / пауза', selector: '#play, #full-play, #track-play', default: 'Space', run: playPauseShortcut },
  { id: 'previous', title: 'Предыдущий трек', selector: '#previous, #full-previous, #room-full-previous', default: 'Mouse 5', run: previousTrack },
  { id: 'next', title: 'Следующий трек', selector: '#next, #full-next, #room-full-next', default: 'Mouse 4', run: () => nextTrack(true) },
  { id: 'shuffle', title: 'Перемешивание', selector: '#shuffle', default: 'KeyS', run: toggleShuffle },
  { id: 'repeat', title: 'Режим повтора', selector: '#repeat', default: 'KeyR', run: clickControl('repeat') },
  { id: 'backward', title: 'На 5 секунд назад', default: 'ArrowLeft', repeat: true, run: () => seekBy(-5) },
  { id: 'forward', title: 'На 5 секунд вперёд', default: 'ArrowRight', repeat: true, run: () => seekBy(5) },
  { id: 'previous-frame', title: 'Предыдущий кадр', default: 'Alt+ArrowLeft', repeat: true, run: () => stepClip(-1) },
  { id: 'next-frame', title: 'Следующий кадр', default: 'Alt+ArrowRight', repeat: true, run: () => stepClip(1) },
  { id: 'previous-keyframe', title: 'Предыдущий ключевой кадр', default: 'Shift+ArrowLeft', repeat: true, run: () => stepClip(-1, true) },
  { id: 'next-keyframe', title: 'Следующий ключевой кадр', default: 'Shift+ArrowRight', repeat: true, run: () => stepClip(1, true) },
  { id: 'mute', title: 'Включить / выключить звук', selector: '#mute, #full-mute', default: 'KeyM', run: () => setMuted(!volumeMuted()) },
  { id: 'queue', title: 'Показать / скрыть очередь', selector: '#track-queue', default: 'KeyE', run: toggleQueue },
  { id: 'history', title: 'История прослушивания', default: 'KeyH', run: () => showQueueSection(true) },
  { id: 'enqueue', title: 'Добавить текущий трек в очередь', selector: '#track-enqueue', run: clickControl('track-enqueue') },
  { id: 'page-back', title: 'Предыдущая страница', selector: '#history-back', default: 'Ctrl+Mouse 5', run: clickControl('history-back') },
  { id: 'page-forward', title: 'Следующая страница', selector: '#history-forward', default: 'Ctrl+Mouse 4', run: clickControl('history-forward') },
  { id: 'fullscreen-library', title: 'Полноэкранный режим · медиатека или клип', selector: '#fullscreen-library', default: 'KeyF', run: toggleContextFullscreen },
  { id: 'fullscreen-browse', title: 'Полноэкранная центральная панель', selector: '#fullscreen-albums', run: clickControl('fullscreen-albums') },
  { id: 'search', title: 'Поиск в медиатеке', selector: '.search', default: 'Ctrl+KeyF', run: () => search.focus() },
  { id: 'stats', title: 'Статистика', selector: '#open-stats', run: clickControl('open-stats') },
  { id: 'settings', title: 'Настройки', selector: '#open-settings', run: clickControl('open-settings') },
  { id: 'albums', title: 'Медиатека · Альбомы', run: clickControl('library-albums') },
  { id: 'playlists', title: 'Медиатека · Плейлисты', run: clickControl('library-playlists') },
], annualRecap.navigate, icon);

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
  const content = byId('queue-content');
  if (queueOpen && !event.target.closest('input, textarea, select, [contenteditable]') &&
      (selectionScope === content || content.contains(event.target) || content.matches(':hover'))) {
    if (event.ctrlKey && !event.altKey && event.code === 'KeyA') {
      event.preventDefault();
      selection.clear();
      selectionScope = content;
      const keys = listeningRoom?.isGuest() ? listeningRoom.upcomingIds().map(id => 'room-queue:' + id)
        : queue.upcoming.map(queueSelectionKey);
      for (const key of keys) selection.add(key);
      selectionAnchor = keys[0];
      refreshSelection();
      return;
    }
    if (event.key === 'Delete' && selectionScope === content && selection.size) {
      event.preventDefault();
      if (listeningRoom?.isGuest()) listeningRoom.removeSelected(content);
      else removeQueueSelection(content);
      return;
    }
  }
  if (event.key === 'Escape' && pinTarget) {
    event.preventDefault();
    closeAlbumContext(true);
    return;
  }
  if (event.key === 'Escape' && !byId('library-layout-menu').hidden) {
    event.preventDefault();
    byId('library-layout-toggle').click();
    byId('library-layout-toggle').focus();
    return;
  }
  if (event.key === 'Escape' && document.querySelector('#scene-import[open], #scene-options[open]')) return;
  if (event.key === 'Escape' && document.body.classList.contains('clip-fullscreen')) {
    event.preventDefault();
    setFullscreen(false);
    return;
  }
  if (event.key === 'Escape' && albumFullscreenOrigin) {
    event.preventDefault();
    toggleAlbumFullscreen(albumFullscreenOrigin);
    return;
  }
});

function pageRoute() {
  return { view, libraryMode, artistDiscography: view === 'artists' && Boolean(selectedGroup) && artistDiscography, album: selected, artistBack: albumBackArtist, group: selectedGroup, playlist: playlistId,
    search: search.value, track: trackOpen ? active?.path : null };
}

const savedPages = JSON.parse(preferences.getItem('page-history') || 'null');
let pageHistory = savedPages?.entries?.length ? savedPages.entries : [{ route: pageRoute(), scroll: 0 }];
let pageIndex = Math.max(0, Math.min(savedPages?.index || 0, pageHistory.length - 1));
let pendingPageScroll = null;

function persistPages() {
  preferences.setItem('page-history', JSON.stringify({ entries: pageHistory, index: pageIndex }));
  byId('history-back').disabled = pageIndex === 0;
  byId('history-forward').disabled = pageIndex === pageHistory.length - 1;
}

function rememberPagePosition() {
  pageHistory[pageIndex].scroll = pendingPageScroll ?? panel.scrollTop;
}

function recordPage(typing = false) {
  pendingPageScroll = null;
  const current = pageHistory[pageIndex].route;
  const route = pageRoute();
  if (JSON.stringify(current) === JSON.stringify(route)) return;
  pageHistory.length = pageIndex + 1;
  const entry = { route, scroll: panel.scrollTop };
  if (typing && current.search && route.search && !current.track) pageHistory[pageIndex] = entry;
  else {
    pageHistory.push(entry);
    if (pageHistory.length > 100) pageHistory.shift();
    pageIndex = pageHistory.length - 1;
  }
  persistPages();
}

function restorePage(entry) {
  clearTimeout(albumClick);
  closeTrackPage();
  const route = entry.route;
  view = route.view === 'playlists' || Object.hasOwn(viewNames, route.view) || Object.hasOwn(videoCategories, route.view) ? browseView(route.view) : 'albums';
  libraryMode = route.libraryMode || (view === 'playlists' ? 'playlists' : 'albums');
  playlistId = route.playlist || null;
  selected = route.album;
  albumBackArtist = route.artistBack;
  selectedGroup = route.group;
  artistDiscography = Boolean(route.artistDiscography);
  search.value = route.search || '';
  renderLibrary();
  renderMain();
  panel.scrollTop = entry.scroll || 0;
  pendingPageScroll = !albums.length && roots.length ? entry.scroll || 0 : null;
}

function movePage(step) {
  const next = pageIndex + step;
  if (!pageHistory[next]) return;
  rememberPagePosition();
  pageIndex = next;
  restorePage(pageHistory[pageIndex]);
  persistPages();
}
byId('history-back').addEventListener('click', () => movePage(-1));
byId('history-forward').addEventListener('click', () => movePage(1));
window.addEventListener('beforeunload', () => {
  saveLastTrack();
  saveQueueState();
  rememberPagePosition();
  persistPages();
});
setupUpdateCheck(native, saveBeforeExit);
appVersion.then(version => setupReleaseNotes(version, preferences, icon));

renderFolders();
if (!validRoots && preferences.getItem('folders') !== null) {
  notify('Список папок повреждён. Плеер запущен без сканирования, сохранённый список не изменён.');
}
setupLibraryLayout();
panel.style.setProperty('--album-grid-size', (Number(preferences.getItem('album-grid-size')) || 135) + 'px');
restorePage(pageHistory[pageIndex]);
listeningRoom = setupListeningRoom({
  pauseLocal: pausePlayback,
  getVolume: () => muted || routedThroughDiscord || recapShowing ? 0 : localVolume,
  onQueueChange() { renderPlaybackModes(); renderQueue(); },
  onTransportChange() {
    discordVoice?.render();
    updateTransport();
  },
  discordBroadcast: () => Boolean(discordVoice?.connected()),
  getDiscordUser: () => discordDesktopUser,
  getDiscordOutput: () => {
    const output = discordVoice?.output();
    return output && { ...output, track: output.current === String(discordPlaybackRevision) ? String(queue.current?.id) : null };
  },
  onDiscordOutput(output) {
    roomDiscordOutput = output;
    syncDiscordOutput();
  },
  localPreviousTrack,
  async playGuestHistory(track, previous) {
    if (await suggestRoomTrack(track, undefined, previous)) forgetRoomPrevious(track);
  },
  getNickname: () => profileName.value.trim(),
  getProfileKey: () => profileKey,
  downloadTrack: downloadRoomTrack,
  contextMenu: openSavedTrackContext,
  queueSelection: {
    bindLoopGesture,
    has: (content, id) => selectionScope === content && selection.has('room-queue:' + id),
    select: (event, content, id, order) => selectItem(event, content, 'room-queue:' + id, order.map(id => 'room-queue:' + id)),
    picked(content, fallback) {
      const order = listeningRoom.upcomingIds();
      if (selectionScope === content && (fallback === undefined || selection.has('room-queue:' + fallback))) {
        return order.filter(id => selection.has('room-queue:' + id));
      }
      return fallback === undefined ? [] : [fallback];
    },
  },
  queueNotice: showRoomNotice,
  applyQueueEdit(edit) {
    if (edit.kind === 'loopFiles') {
      const tracks = edit.files.map(id => roomQueueTracks.get(id));
      if (tracks.length && tracks.every(track => track && !track.roomTransfer)) loopTracks(tracks);
      return;
    }
    if (edit.kind === 'cycleRepeat') return cycleRepeat();
    if (edit.kind === 'removeCurrent') return applyPlayingRemoval(Number(edit.track));
    if (edit.kind === 'unloop') return setRepeatMode('off');
    if (edit.kind === 'loopQueue') return setRepeatMode('all');
    if (edit.kind === 'loop') return loopTracks([], new Set(edit.tracks.map(Number)));
    if (edit.kind === 'previous' && queue.loopingSelection) return move(-1);
    if (edit.kind === 'next') return playEntry(queue.loopingSelection ? queue.next() : roomNextEntry());
    if (edit.kind === 'previous') return playRoomPrevious(roomNavigation?.previous.pop());
    if (edit.kind === 'seek') {
      if (String(queue.current?.id) === edit.track) seekTo(edit.position);
      return;
    }
    if (edit.kind === 'pause' || edit.kind === 'resume') {
      const playing = pendingPlayback?.resume ?? !media.paused;
      if (Boolean(playing) !== (edit.kind === 'resume')) {
        applyingRoomPlayback = true;
        try { togglePlayback(); } finally { applyingRoomPlayback = false; }
      }
    } else if (edit.kind === 'clear') { queue.clearUpcoming(); syncLocalRepeat(); }
    else if (edit.kind === 'move') queue.moveGroupBeside(new Set((edit.tracks || [edit.track]).map(Number)), Number(edit.anchor), edit.after);
    else if (edit.kind === 'remove') queue.removeUpcoming(new Set((edit.tracks || [edit.track]).map(Number)));
    renderQueue();
    updateTransport();
  },
  openTrack: openQueueTrack,
  queueTrackLinks,
  onRoomStatus(status) {
    if (status && !roomListeningState) {
      const local = trackHistory.filter(entry => entry.path).map(historyTrack).filter(Boolean);
      roomNavigation = { previous: [], local, played: status.host && !media.paused && !media.ended ? active : null };
    } else if (!status) roomNavigation = undefined;
    roomListeningState = status;
    if (recapComparisons.receive(roomPeers(status))) annualRecap.refreshComparison();
    if (mergePeerListening(sharedListening, roomPeers(status))) {
      saveRoomStats();
      renderListeningStats();
    }
    const caption = byId('queue-content').querySelector('.queue-current-broadcast');
    if (caption) caption.textContent = currentBroadcastCaption();
    if (status && !listeningRoom?.isGuest()) {
      const sender = active?.sender || (status.host ? status.hostName : '');
      byId('room-local-sender').textContent = sender ? 'Транслирует ' + sender : '';
    }
    const value = JSON.stringify(status);
    if (preferences.getItem('popup-room-status') !== value) preferences.setItem('popup-room-status', value);
    if (!status) {
      roomStatusTrack = undefined;
      byId('room-local-sender').textContent = '';
      byId('room-mini-download').hidden = true;
      setTrackAccent(playingArtwork || null);
    }
    updateDiscordPresence?.();
    discordVoice?.render();
  },
  previewCover: previewCoverUrl,
  onRoomTrack(track, cover, announce = true) {
    setTrackAccent(cover);
    if (!track) {
      roomStatusTrack = undefined;
      if (navigator.mediaSession) navigator.mediaSession.metadata = null;
      byId('room-mini-download').hidden = true;
      byId('room-sender').textContent = '';
      return;
    }
    if (navigator.mediaSession) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: track.artist || '' });
    }
    byId('room-mini-download').hidden = !track.playable || hasRoomTrack(track);
    byId('room-sender').textContent = track.sender ? 'Транслирует ' + track.sender : '';
    const recorded = !announce && roomStatusTrack?.recorded;
    roomStatusTrack = { track: { ...track, artist: track.artist || 'Комната' }, cover, recorded };
    if (announce) notifyStatus(roomStatusTrack.track, cover);
  },
  onProposals(proposals) {
    let changed = false;
    let historyTrack;
    for (const { proposal, roomUrl, roomCover } of proposals) {
      let track = roomQueueTracks.get(proposal.id);
      if (track) {
        changed ||= track.roomTransfer?.state !== proposal.transfer?.state || track.roomCover !== roomCover;
        track.roomTransfer = proposal.transfer;
        track.roomCover = roomCover;
        track.roomFile = proposal.localMedia;
      } else {
        const anchor = proposal.previous ? queue.position + 1
          : queue.entries.findIndex((entry, index) => index > queue.position && String(entry.id) === proposal.before);
        track = { title: proposal.title, artist: proposal.artist, primaryArtist: proposal.artist, album: proposal.album || 'Комната',
          albumArtist: proposal.albumArtist, path: 'room:' + proposal.id, proposal: proposal.id, roomUrl, roomCover,
          sender: proposal.sender, senderProfile: proposal.senderProfile, extension: proposal.extension, video: proposal.video,
          duration: proposal.duration, roomTransfer: proposal.transfer, roomFile: proposal.localMedia };
        roomQueueTracks.set(proposal.id, track);
        if (!proposal.forLoop) {
          queue.insert([track], anchor < 0 ? undefined : anchor);
          changed = true;
        }
      }
      if (proposal.previous && !track.roomHistoryHandled && !proposal.transfer) {
        track.roomHistoryHandled = true;
        const current = active && queue.current ? String(queue.current.id) : null;
        if (!historyTrack && !roomNavigation?.previous.length && current === proposal.previous.current) {
          const entry = queue.upcoming.find(entry => entry.track === track);
          if (entry) {
            queue.remove(entry.id);
            historyTrack = track;
          }
        }
      }
    }
    if (historyTrack) return playRoomPrevious(historyTrack);
    if (queuedRoomPlayback !== undefined) {
      const entry = queue.upcoming.find(item => item.id === queuedRoomPlayback);
      if (!entry || entry.track.roomTransfer?.state === 'error') queuedRoomPlayback = undefined;
      else if (!entry.track.roomTransfer) return playEntry(entry);
    }
    if (changed) {
      updateTransport();
      renderQueue();
    }
  },
  onHostEnd() {
    roomQueueTracks.clear();
    queuedRoomPlayback = undefined;
    for (const entry of queue.upcoming) if (entry.track.proposal) queue.remove(entry.id);
    if (active?.proposal) pausePlayback();
    renderQueue();
    updateTransport();
  },
  openQueue() {
    historyOpen = false;
    queueOpen = true;
    renderQueue();
  },
  getPlayback: () => ({
    tracks: [...(active && queue.current ? [queue.current] : []), ...queue.upcoming].map(({ id, track }, index) => {
      const album = albumsByTrack.get(track.path);
      return {
        id: String(id), title: track.title, artist: labelFor(track), cover: track.cover || track.clip?.cover, thumb: hostedThumbnail(track, index),
        album: album?.title || track.album, albumArtist: album?.artist || track.albumArtist,
        duration: (track.clip || track).duration, path: (track.clip || track).path, video: (track.clip || track).video,
        proposal: track.proposal,
      };
    }),
    current: active && queue.current ? String(queue.current.id) : null,
    canPrevious: queue.loopingSelection || Boolean(roomNavigation?.previous.length),
    canNext: Boolean(roomNextEntry()),
    loopingSelection: queue.loopingSelection,
    repeatMode: queue.repeat,
    playing: Boolean(active && !media.paused && !media.ended),
    position: Number.isFinite(media.currentTime) ? media.currentTime : 0,
    seekRevision: roomSeekRevision,
    peaks: waveformPeaks.length > 512 ? Array.from({ length: 512 }, (_, i) => waveformPeaks[Math.floor(i * waveformPeaks.length / 512)]) : waveformPeaks,
  }),
});
const roomMedia = byId('room-audio');
discordVoice = setupDiscordVoice(native, {
  isGuest: listeningRoom.isGuest,
  roomInvite: listeningRoom.discordInvite,
  listening: discordListening,
  openContext,
  onOutputChange: syncDiscordOutput,
  notify,
  inviteTrack() {
    if (!active) return null;
    return {
      title: discordTrackTitle(active.title, labelFor(active)),
      artist: labelFor(active),
      position: Number.isFinite(media.currentTime) ? Math.max(0, media.currentTime) : 0,
      duration: Number.isFinite(media.duration) ? media.duration : Number(active.duration) || 0,
      paused: media.paused || media.ended,
      cover: playingArtwork,
    };
  },
  playback() {
    const source = active?.clip || active;
    if (!source || !queue.current) return null;
    const path = compatibilityPlayback?.path || source.roomFile || source.path;
    if (!path || (source.roomUrl && !source.roomFile && !compatibilityPlayback?.path)) return null;
    const artist = labelFor(active);
    const album = currentAlbum();
    const sender = active.senderProfile && roomListeningState?.peerProfiles?.find(peer => peer.id === active.senderProfile)?.name;
    return {
      current: String(discordPlaybackRevision),
      path,
      track: {
        title: discordTrackTitle(active.title, artist),
        artist,
        album: album?.title || (active.proposal && !active.albumArtist && active.album === 'Комната' ? '' : active.album) || '',
        albumArtist: album?.artist || active.albumArtist || artist,
        host: sender || active.sender || profileName.value.trim() || roomListeningState?.hostName || 'Ты',
        hostId: active.sender ? active.senderProfile || '' : profileKey,
      },
      position: Number.isFinite(media.currentTime) ? Math.max(0, media.currentTime) : 0,
      duration: Number.isFinite(media.duration) ? media.duration : Number(source.duration) || 0,
      playing: !media.paused && !media.ended,
      waiting: Boolean(pendingPlayback?.resume || !media.paused && (media.seeking || media.readyState < 3)),
    };
  },
});
if (native) {
  void native.event?.listen('discord-desktop-account', ({ payload }) => {
    discordDesktopUser = payload;
    if (!payload) { discordVolume = null; discordTargetKey = ''; }
    else if (discordTarget) discordTargetKey = '';
    syncDiscordOutput(true);
  }).catch(console.warn);
  void native.event?.listen('discord-voice-volume', ({ payload }) => {
    if (Object.hasOwn(payload, 'state')) {
      discordVolume = payload.state;
      syncDiscordOutput(true);
    }
    if (payload.status) notify(payload.status);
  }).catch(console.warn);
  {
    const checkRoomLink = async () => {
      const invite = await native.core.invoke('take_room_link').catch(() => null);
      if (invite) listeningRoom.handleDiscordEvent({ type: 'join', invite });
    };
    void checkRoomLink();
    setInterval(checkRoomLink, 1000);
  }
}
updateDiscordPresence = setupDiscordPresence(native, () => {
  const guest = listeningRoom.isGuest();
  const track = guest ? roomStatusTrack?.track : active;
  const element = guest ? roomMedia : media;
  if (!track) return null;
  if (!element.paused && element.seeking) return undefined;
  return {
    key: guest ? 'room:' + track.id : 'local:' + queue.current?.id,
    title: track.title,
    artist: guest ? track.artist : labelFor(track),
    position: element.currentTime,
    paused: element.paused || element.ended || element.readyState < 3 || Boolean(!guest && pendingPlayback),
    duration: Number.isFinite(element.duration) && element.duration > 0 ? element.duration : track.duration,
    cover: guest ? roomStatusTrack.cover : playingArtwork,
  };
}, { roomInvite: listeningRoom.discordInvite, isRoomHost: listeningRoom.isHost, onRoomEvent: listeningRoom.handleDiscordEvent });
for (const element of [audio, video, roomMedia]) {
  for (const event of ['playing', 'pause', 'seeking', 'seeked', 'durationchange', 'waiting', 'canplay', 'ended', 'emptied']) {
    element.addEventListener(event, () => {
      if (element === (listeningRoom.isGuest() ? roomMedia : media)) updateDiscordPresence(event === 'seeked');
      if (element === media) discordVoice.update(event === 'seeked');
    });
  }
}
window.openPlayingCover = () => {
  if (listeningRoom.isGuest()) listeningRoom.openCurrentCover();
  else if (active) {
    if (native && !(active.clip || active).video) {
      if (coverViewer.open) coverViewer.close();
      const wasActive=visual.active;visual.chooseDisc();
      if (!wasActive) void setFullscreen(true,true);
    } else previewCoverUrl(playingArtwork, active.title, clipCoverSource(active));
  }
};
preferences.removeItem('popup-room-status');
setTrackAccent(null);
setupTelegram(native, {
  setVolume: percent => setVolume(percent / 100),
  command(action) {
    switch (action) {
      case 'previous': previousTrack(); break;
      case 'next': nextTrack(true); break;
      case 'play': if (active) togglePlayback(); else nextTrack(true); break;
      case 'shuffle': toggleShuffle(); break;
      case 'mute': setMuted(!volumeMuted()); break;
      case 'quieter': setVolume(Number(volume.value) - 0.05); break;
      case 'louder': setVolume(Number(volume.value) + 0.05); break;
    }
  },
  status(showQueue = false) {
    const playing = active
      ? (media.paused ? 'На паузе' : 'Сейчас играет') + '\n' + active.title + ' · ' + labelFor(active)
      : 'Трек не выбран';
    const settings = 'Громкость ' + Math.round(Number(volume.value) * 100) + '%'
      + (volumeMuted() ? ' · звук выключен' : '') + (queue.shuffle ? ' · Shuffle вкл.' : ' · Shuffle выкл.');
    const upcoming = showQueue
      ? '\n\nОчередь · ' + queue.upcoming.length + queue.upcoming.slice(0, 8).map(({ track }, index) => '\n' + (index + 1) + '. ' + track.title.slice(0, 200)).join('')
      : '';
    return playing.slice(0, 1000) + '\n' + settings + upcoming;
  },
});
persistPages();
renderPlaybackModes();
updateTransport();
if (native && roots.length) {
  initialLibraryReady = updateFolders(roots).catch(error => notify('Не удалось прочитать папки медиатеки: ' + error));
  void diversifySavedRecapPlaylists().catch(error => report('Плейлист рекапа', error));
}
async function handleExternalDrop({ payload }) {
  const overlay = byId('drop-zone');
  if (payload.type === 'preview' && (payload.files || payload.folders)) {
    byId('drop-zone-label').textContent = payload.files
      ? (payload.moveFiles ? 'Отпусти, чтобы переместить файлы' : 'Отпусти, чтобы скопировать файлы')
      : 'Отпусти, чтобы подключить папки';
    if (payload.files && payload.folders) byId('drop-zone-label').textContent += ' и подключить папки';
    overlay.showPopover();
    return;
  }
  overlay.hidePopover();
  if (payload.type === 'drop') {
    const { files, folders, moveFiles } = payload;
    if (files.length && !importDirectory) return showImport(files, folders, moveFiles);
    if (files.length) await importFiles(files, moveFiles);
    if (folders.length) chooseFolderKind(folders);
    if (!files.length && !folders.length) notify('Поддерживаемые медиафайлы не найдены.');
  }
}
native?.event?.listen('library-external-drop', handleExternalDrop).catch(console.warn);
