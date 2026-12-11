import { preferences } from './profile-storage.js';
const playerApplicationId = '1578518058916511756';

export function discordTrackTitle(title, artist) {
  if (!title) return 'Без названия';
  const fold = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
  const expected = fold(artist || '');
  if (!expected) return title;
  for (;;) {
    const separator = [...title.matchAll(/\s+[-–—]\s+/gu)].find(match => fold(title.slice(0, match.index)) === expected);
    if (!separator) return title;
    const suffix = title.slice(separator.index + separator[0].length).trim();
    if (!suffix) return title;
    title = suffix;
  }
}

export function coverThumbnail(url) {
  return new Promise(resolve => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    const timeout = setTimeout(() => resolve(null), 8000);
    const done = value => {
      clearTimeout(timeout);
      resolve(value);
    };
    image.onerror = () => done(null);
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 320;
        const size = Math.min(image.naturalWidth, image.naturalHeight);
        const left = (image.naturalWidth - size) / 2;
        const top = (image.naturalHeight - size) / 2;
        canvas.getContext('2d').drawImage(image, left, top, size, size, 0, 0, canvas.width, canvas.height);
        done(canvas.toDataURL('image/jpeg', .84).split(',')[1] || null);
      } catch {
        done(null);
      }
    };
    image.src = url;
  });
}

export function setupDiscordPresence(native, playback, { roomInvite, isRoomHost, onRoomEvent } = {}) {
  const enabled = document.getElementById('discord-presence-enabled');
  const appId = document.getElementById('discord-application-id');
  const shareArtwork = document.getElementById('discord-share-artwork');
  const statusText = document.getElementById('discord-status-text');
  const status = document.getElementById('discord-presence-status');
  const labels = {
    waiting: 'Ожидаю настольный Discord.',
    connected: 'Настольный Discord подключён.',
    rejected: 'Discord отклонил статус. Проверь Application ID и настройки активности.',
    'cover-unavailable': 'Discord подключён. Временная ссылка на обложку сейчас недоступна.',
  };
  enabled.checked = preferences.getItem('discord-presence-enabled') !== 'false';
  appId.value = preferences.getItem('discord-application-id') || playerApplicationId;
  shareArtwork.checked = preferences.getItem('discord-share-artwork') !== 'false';
  statusText.value = preferences.getItem(statusText.id) === 'artist' ? 'artist' : 'player';
  if (!native) {
    enabled.disabled = appId.disabled = shareArtwork.disabled = statusText.disabled = true;
    status.textContent = 'Доступно в приложении для Windows.';
    return () => {};
  }

  let clientId, pending, last, key, start, coverUrl, connectionPhase;
  let sending = false;
  let coverRevision = 0;
  let thumbnail = null;
  const listeners = Promise.all([
    native.event?.listen('discord-presence-status', ({ payload: [id, phase] }) => {
      if (id === playerApplicationId && phase === 'waiting') onRoomEvent?.({ type: 'invite-waiting' });
      if (clientId !== id && !(id === playerApplicationId && roomInvite?.()) || !labels[phase]) return;
      connectionPhase = phase;
      if (enabled.checked) status.textContent = labels[phase];
    }),
    native.event?.listen('discord-room-event', ({ payload: [id, event] }) => {
      if (id === playerApplicationId || clientId === id) onRoomEvent?.(event);
    }),
  ]).catch(console.warn);

  async function send(clientId, track, room = null) {
    const visible = Boolean(clientId && enabled.checked);
    const hosting = Boolean(room || (visible && isRoomHost?.()));
    const artistStatus = statusText.value === 'artist';
    const previous = last?.track;
    if (last?.clientId === clientId && last.visible === visible && last.hosting === hosting
        && last.artistStatus === artistStatus && last.room?.invite === room?.invite
        && last.room?.members === room?.members && last.room?.capacity === room?.capacity
        && previous?.title === track?.title && previous?.artist === track?.artist
        && previous?.start === track?.start && previous?.end === track?.end
        && previous?.paused === track?.paused && previous?.position === track?.position
        && previous?.thumbnail === track?.thumbnail) return;
    pending = last = { clientId, track, room, visible, hosting, artistStatus };
    if (sending) return;
    sending = true;
    try {
      await listeners;
      while (pending) {
        const value = pending;
        pending = undefined;
        try {
          await native.core.invoke('discord_presence_update', value);
        } catch (error) {
          if (last === value) status.textContent = String(error);
        }
      }
    } finally {
      sending = false;
    }
  }

  function setArtwork(url) {
    if (url === coverUrl) return;
    coverUrl = url;
    thumbnail = null;
    const revision = ++coverRevision;
    if (!url) return;
    void coverThumbnail(url).then(result => {
      if (revision !== coverRevision || !clientId) return;
      thumbnail = result;
      update();
    });
  }

  function update(reanchor = false) {
    if (!clientId) return;
    const room = roomInvite?.() || null;
    const track = enabled.checked ? playback() : null;
    if (track === undefined) {
      void send(clientId, last?.track || null, room);
      return;
    }
    if (!track) {
      key = undefined;
      setArtwork(null);
      void send(clientId, null, room);
      return;
    }
    const position = Number.isFinite(track.position) ? Math.max(0, track.position) : 0;
    const title = discordTrackTitle(track.title, track.artist);
    const measuredStart = Math.max(0, Date.now() / 1000 - position);
    setArtwork(shareArtwork.checked ? track.cover || null : null);
    if (track.paused) {
      key = undefined;
      void send(clientId, { title, artist: track.artist, start: 0, paused: true, position: Math.floor(position), thumbnail }, room);
      return;
    }
    if (reanchor || key !== track.key || Math.abs(start - measuredStart) > 1) {
      key = track.key;
      start = measuredStart;
    }
    const end = Number.isFinite(track.duration) && track.duration > 0 ? Math.floor(start + track.duration) : null;
    void send(clientId, { title, artist: track.artist, start: Math.floor(start), end, thumbnail }, room);
  }

  function configure() {
    const id = appId.value.trim();
    preferences.setItem('discord-application-id', id);
    preferences.setItem('discord-presence-enabled', String(enabled.checked));
    const next = /^\d{17,20}$/.test(id) ? id : playerApplicationId;
    const wasVisible = last?.visible;
    if (next !== clientId) connectionPhase = undefined;
    if (!enabled.checked) status.textContent = 'Статус выключен.';
    else if (next !== clientId || !wasVisible) status.textContent = labels[connectionPhase] || labels.waiting;
    clientId = next;
    update();
  }

  enabled.addEventListener('change', configure);
  appId.addEventListener('change', configure);
  statusText.addEventListener('change', () => {
    preferences.setItem(statusText.id, statusText.value);
    update();
  });
  shareArtwork.addEventListener('change', () => {
    preferences.setItem('discord-share-artwork', String(shareArtwork.checked));
    update();
  });
  configure();
  return update;
}
