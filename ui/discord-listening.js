import { preferences } from './profile-storage.js';
const preference = 'discord-listening-stats';
const fold = value => String(value || '').normalize('NFKC').trim().toLowerCase();
const trackKey = ({ title, artist, album }) => JSON.stringify([fold(title), fold(artist), fold(album)]);
const hostKey = ({ hostId, host }) => hostId ? 'id:' + hostId : 'name:' + fold(host);
const recordKey = track => JSON.stringify([trackKey(track), hostKey(track)]);

export function setupDiscordListening(refresh, observe) {
  const records = new Map();
  let saveTimer;
  let changed = false;
  try {
    const saved = JSON.parse(preferences.getItem(preference));
    for (const entry of Array.isArray(saved) ? saved : []) {
      if (entry?.track?.title && Number.isSafeInteger(entry.millis) && entry.millis > 0) {
        records.set(recordKey(entry.track), entry);
      }
    }
  } catch (error) {
    console.warn('Статистика Discord:', error);
  }

  function flush() {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!changed) return;
    try {
      preferences.setItem(preference, JSON.stringify([...records.values()]));
      changed = false;
    } catch (error) {
      console.warn('Статистика Discord:', error);
    }
  }
  window.addEventListener('pagehide', flush);

  function add({ track, millis, plays }) {
    if (!track?.title || !Number.isSafeInteger(millis) || millis <= 0 || ![0, 1].includes(plays)) return;
    const key = recordKey(track);
    const previous = records.get(key);
    records.set(key, {
      track, millis: (previous?.millis || 0) + millis, plays: (previous?.plays || 0) + plays, at: Date.now(),
    });
    changed = true;
    saveTimer ??= setTimeout(flush, 4000);
    observe?.(track, millis / 1000, plays);
    refresh();
  }

  function summary() {
    const total = { millis: 0, plays: 0 };
    for (const entry of records.values()) {
      total.millis += entry.millis;
      total.plays += entry.plays;
    }
    return total;
  }

  function rows(view) {
    const grouped = new Map();
    for (const { track, millis, plays, at } of records.values()) {
      const byAlbum = view === 'albums';
      const byHost = view === 'hosts';
      if (byAlbum && !track.album) continue;
      const key = byHost ? hostKey(track) : byAlbum ? JSON.stringify([fold(track.album), fold(track.albumArtist)]) : trackKey(track);
      const current = grouped.get(key);
      const title = byHost ? track.host : byAlbum ? track.album : track.title;
      if (!current) {
        const artist = byHost ? '' : byAlbum ? track.albumArtist : track.artist;
        grouped.set(key, { title, artist, album: view === 'tracks' ? track.album : '', seconds: millis / 1000, plays, at });
      } else {
        current.seconds += millis / 1000;
        current.plays += plays;
        if (at > current.at) {
          current.title = title;
          current.at = at;
        }
      }
    }
    return [...grouped.values()];
  }

  return { add, flush, summary, rows };
}
