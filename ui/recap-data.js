import { browserMigration, preferences, profileDatabase } from './profile-storage.js';
export const firstRecapYear = 2026;
const categories = ['tracks', 'online', 'friends', 'hosted', 'bot', 'playlists', 'clips'];
const fold = value => String(value || '').normalize('NFKC').trim().toLowerCase();
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

const releaseDate = year => new Date(year, 11, 30);
export function availableRecapYear(now = new Date()) {
  const year = now.getFullYear();
  const available = now >= releaseDate(year) ? year : year - 1;
  return available >= firstRecapYear ? available : null;
}

export function recapTrackKey(track) {
  return track.path ? fold(track.path) : JSON.stringify([fold(track.title), fold(track.artist), fold(track.album)]);
}

function emptyYear() {
  return { days: new Set(), ...Object.fromEntries(categories.map(kind => [kind, new Map()])) };
}

function add(target, key, details, seconds, plays) {
  const previous = target.get(key);
  const record = {
    ...previous, ...details,
    seconds: (previous?.seconds || 0) + seconds,
    plays: (previous?.plays || 0) + plays,
  };
  target.set(key, record);
  return record;
}

function addTrack(target, key, { firstAt, days, ...details }, seconds, plays) {
  const record = add(target, key, details, seconds, plays);
  if (Number.isFinite(firstAt)) record.firstAt = Math.min(firstAt, record.firstAt ?? Infinity);
  if (days?.size) {
    record.days ||= new Set();
    for (const day of days) record.days.add(day);
  }
  return record;
}

function merge(target, delta) {
  for (const day of delta.days) target.days.add(day);
  for (const kind of categories) {
    target[kind] ||= new Map();
    for (const [key, record] of delta[kind] || []) {
      const { tracks, seconds, plays, ...details } = record;
      const item = addTrack(target[kind], key, details, seconds, plays);
      if (tracks) {
        item.tracks ||= new Map();
        for (const [id, track] of tracks) addTrack(item.tracks, id, track, track.seconds, track.plays);
      }
    }
  }
  return target;
}

const recapDatabaseName = 'player-yearly-recaps';
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(recapDatabaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('listening');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function recapEntries(year, data) {
  const entries = [];
  function append(category, parent, key, record) {
    const { tracks, firstAt, days, seconds, plays, ...details } = record;
    entries.push({ category, parent, key, details, seconds, plays, firstAt, days: [...(days || [])] });
  }
  for (const category of categories) {
    for (const [key, record] of data[category] || []) {
      append(category, '', key, record);
      for (const [track, details] of record.tracks || []) append(category, key, track, details);
    }
  }
  return { year, days: [...data.days], entries };
}

function recapBucket({ days, entries }) {
  const data = emptyYear();
  data.days = new Set(days);
  for (const { category, parent, key, details, seconds, plays, firstAt, days } of entries) {
    const rows = data[category];
    if (!rows) continue;
    const record = { ...details, seconds, plays };
    if (firstAt != null) record.firstAt = firstAt;
    if (days.length) record.days = new Set(days);
    if (parent) {
      const owner = rows.get(parent);
      if (owner) (owner.tracks ||= new Map()).set(key, record);
    } else rows.set(key, record);
  }
  return data;
}

function readLegacyRecaps(db) {
  return new Promise((resolve, reject) => {
    const records = [];
    const request = db.transaction('listening').objectStore('listening').openCursor();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve(records);
      records.push([cursor.key, cursor.value]);
      cursor.continue();
    };
  });
}

function sqliteRecaps() {
  const ready = browserMigration('indexeddb-yearly-recaps', async () => {
    let records = [];
    if (!indexedDB.databases || (await indexedDB.databases()).some(db => db.name === recapDatabaseName)) {
      const db = await openDatabase();
      try { records = await readLegacyRecaps(db); }
      finally { db.close(); }
    }
    const years = records.filter(([key]) => Number.isInteger(key)).map(([year, data]) => recapEntries(year, data));
    const snapshot = records.find(([key]) => key === 'archive')?.[1];
    await profileDatabase.invoke('import_yearly_recaps', { years, snapshot });
  });
  async function invoke(command, args) {
    await ready();
    return profileDatabase.invoke(command, args);
  }
  return {
    async read(year) { return recapBucket(await invoke('read_recap_year', { year })); },
    archive: () => invoke('read_recap_archive'),
    seed: snapshot => invoke('seed_recap_archive', { snapshot }),
    save: changes => invoke('save_recap_years', { years: [...changes].map(([year, data]) => recapEntries(year, data)) }),
  };
}

function browserRecaps() {
  const database = openDatabase();
  async function read(key) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const request = db.transaction('listening').objectStore('listening').get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  function change(operation) {
    return database.then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction('listening', 'readwrite');
      transaction.oncomplete = resolve;
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
      operation(transaction.objectStore('listening'));
    }));
  }
  return {
    read,
    archive: () => read('archive'),
    async seed(snapshot) {
      await change(store => {
        const request = store.get('archive');
        request.onsuccess = () => { if (!request.result) store.put(snapshot, 'archive'); };
      });
      return read('archive');
    },
    save: changes => change(store => {
      for (const [year, delta] of changes) {
        const request = store.get(year);
        request.onsuccess = () => store.put(merge(request.result || emptyYear(), delta), year);
      }
    }),
  };
}

export function createRecapJournal(readArchive) {
  const storage = profileDatabase ? sqliteRecaps() : browserRecaps();
  let pending = new Map(), saving, archive;

  async function seedArchive() {
    const existing = await storage.archive();
    if (existing || new Date().getFullYear() !== firstRecapYear) return existing;
    return storage.seed(await readArchive());
  }

  function record(track, seconds, plays = 0, { online = false, friends = [], hosted = false, bot = false, playlist, clip, now = Date.now() } = {}) {
    if (!track?.title || !Number.isFinite(seconds) || seconds <= 0) return;
    const date = new Date(now);
    const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const earlier = Math.max(0, seconds - (now - midnight) / 1000);
    if (earlier > 0.0001) {
      record(track, earlier, earlier === seconds ? plays : 0, { online, friends, hosted, bot, playlist, clip, now: midnight - 1 });
      seconds -= earlier;
    }
    const year = date.getFullYear();
    if (year < firstRecapYear || date >= releaseDate(year) || seconds <= 0) return;
    if (!pending.has(year)) pending.set(year, emptyYear());
    const bucket = pending.get(year);
    const key = recapTrackKey(track);
    if (hosted) return void add(bucket.hosted, key, track, seconds, plays);
    const sample = add(bucket.tracks, key, track, seconds, plays);
    const firstAt = Math.max(midnight, now - seconds * 1000);
    sample.firstAt = Math.min(firstAt, sample.firstAt ?? Infinity);
    sample.days ||= new Set();
    sample.days.add(Date.UTC(year, date.getMonth(), date.getDate()) / 86400000);
    bucket.days.add(date.getMonth() * 32 + date.getDate());
    if (clip) add(bucket.clips, recapTrackKey(clip), clip, seconds, plays);
    if (playlist?.id) {
      const collection = add(bucket.playlists, playlist.id, { id: playlist.id, title: playlist.name }, seconds, plays);
      collection.tracks ||= new Map();
      add(collection.tracks, key, track, seconds, plays);
    }
    if (online) add(bucket.online, key, track, seconds, plays);
    if (bot) add(bucket.bot, key, track, seconds, plays);
    const seen = new Set();
    for (const peer of friends) {
      if (!peer.name || !peer.listening) continue;
      const id = peer.id ? 'id:' + peer.id : 'name:' + fold(peer.name);
      if (seen.has(id)) continue;
      seen.add(id);
      const friend = add(bucket.friends, id, { name: peer.name }, seconds, 0);
      friend.tracks ||= new Map();
      add(friend.tracks, key, track, seconds, plays);
    }
  }

  function flush() {
    if (saving) return saving.then(flush);
    if (!pending.size) return Promise.resolve();
    const changes = pending;
    pending = new Map();
    saving = storage.save(changes).catch(error => {
      for (const [year, delta] of changes) pending.set(year, merge(delta, pending.get(year) || emptyYear()));
      console.warn('Годовой рекап', error);
    }).finally(() => { saving = undefined; });
    return saving;
  }

  setInterval(flush, 8000);
  window.addEventListener('pagehide', flush);
  return {
    record, flush,
    archive() {
      archive ??= seedArchive().catch(error => {
        archive = undefined;
        console.warn('Архив годового рекапа', error);
        return readArchive();
      });
      return archive;
    },
    async read(year) {
      await flush();
      const saved = await storage.read(year).catch(() => undefined) || emptyYear();
      if (pending.has(year)) merge(saved, pending.get(year));
      return saved;
    },
  };
}

const ranked = (a, b) => b.seconds - a.seconds || b.plays - a.plays
  || collator.compare(a.title || a.name, b.title || b.name);
const emptyGroup = (title, artist = '') => ({ title, artist, seconds: 0, plays: 0, tracks: [] });

function rankedTracks(entries, describe) {
  const totals = new Map();
  for (const entry of entries) {
    if (!entry?.title || !(entry.seconds > 0 || entry.plays > 0)) continue;
    const track = { ...entry, ...describe(entry) };
    addTrack(totals, recapTrackKey(track), track, entry.seconds || 0, entry.plays || 0);
  }
  return [...totals.values()].sort(ranked);
}

function groups(tracks, keys) {
  const found = new Map();
  for (const track of tracks) {
    const seen = new Set();
    for (const key of keys(track)) {
      const id = key.id || fold(key.title);
      if (seen.has(id)) continue;
      seen.add(id);
      const group = found.get(id) || { ...emptyGroup(key.title, key.artist), art: key.art };
      group.seconds += track.seconds;
      group.plays += track.plays;
      group.tracks.push(track);
      found.set(id, group);
    }
  }
  return [...found.values()].sort(ranked);
}

function total(entries) {
  return entries.reduce((sum, record) => ({
    seconds: sum.seconds + record.seconds, plays: sum.plays + record.plays,
  }), { seconds: 0, plays: 0 });
}

export function buildRecap(year, data, archive, describe, playlistNames = new Map()) {
  const tracks = rankedTracks([...(archive?.tracks || []), ...data.tracks.values()], describe);
  const online = rankedTracks([...(archive?.online || []), ...data.online.values()], describe);
  const hosted = rankedTracks([...(archive?.hosted || []), ...data.hosted.values()], describe);
  const bot = rankedTracks(data.bot.values(), describe);
  const artists = groups(tracks, track => track.artists || []);
  const albums = groups(tracks, track => track.release ? [track.release] : []);
  const undatedClips = rankedTracks([...(archive?.tracks || []), ...[...data.tracks.values()].filter(track => !track.firstAt)], describe)
    .filter(track => track.video);
  const videos = rankedTracks([...undatedClips, ...(data.clips?.values() || [])], describe);
  const edits = videos.filter(track => track.videoType === 'amv' || track.videoType === 'edit');
  const clips = videos.filter(track => track.videoType !== 'amv' && track.videoType !== 'edit');
  const playlists = [...(data.playlists?.values() || [])].map(item => ({
    ...item, title: playlistNames.get(item.id) || item.title, tracks: rankedTracks(item.tracks.values(), describe),
  })).sort(ranked);
  const first = tracks.reduce((earliest, track) => Number.isFinite(track.firstAt)
    && track.firstAt < (earliest?.firstAt ?? Infinity) ? track : earliest, null);
  const peerEntries = [...(archive?.friends || []), ...data.friends];
  const peerIdsByName = new Map();
  for (const [key, person] of peerEntries) {
    if (!key.startsWith('id:')) continue;
    const name = fold(person.name);
    const known = peerIdsByName.get(name);
    peerIdsByName.set(name, known === undefined || known === key ? key : null);
  }
  const peers = new Map();
  for (const [key, person] of peerEntries) {
    const name = fold(person.name);
    const id = key.startsWith('id:') ? key : peerIdsByName.get(name) || 'name:' + name;
    const existing = peers.get(id);
    const record = add(peers, id, { name: person.name }, person.seconds, 0);
    record.tracks = [...(existing?.tracks || []), ...(person.tracks?.values() || [])];
  }
  const friends = [...peers.values()].sort(ranked).map(friend => ({
    ...friend, tracks: rankedTracks(friend.tracks, describe),
  }));
  return {
    year, tracks, clips, edits, artists, albums, playlists, first, friends, hosted, bot, online,
    archive: Boolean(archive?.tracks.length || archive?.online.length || archive?.friends.length || archive?.hosted.length),
    days: data.days.size, ...total(tracks), onlineTime: total(online).seconds,
    hostedTime: total(hosted).seconds, botTime: total(bot).seconds,
  };
}

export function createRecapComparisons() {
  const storageKey = 'recap-shared-minutes';
  let entries = new Map();
  try { entries = new Map(JSON.parse(preferences.getItem(storageKey)) || []); }
  catch { /* Older installs have no shared minutes. */ }
  return {
    receive(peers) {
      let changed = false;
      for (const { id, name, recap } of peers) {
        if (!id || !name || !recap || !Number.isInteger(recap.year) || recap.year < firstRecapYear
          || !Number.isSafeInteger(recap.minutes) || recap.minutes < 0) continue;
        const key = `${recap.year}:${id}`;
        const previous = entries.get(key);
        if (previous?.name === name && previous.minutes === recap.minutes) continue;
        entries.set(key, { name, year: recap.year, minutes: recap.minutes });
        changed = true;
      }
      if (changed) {
        try { preferences.setItem(storageKey, JSON.stringify([...entries])); }
        catch (error) { console.warn('Сравнение рекапов', error); }
      }
      return changed;
    },
    forYear(year) {
      return [...entries.values()].filter(entry => entry.year === year)
        .sort((a, b) => b.minutes - a.minutes || collator.compare(a.name, b.name));
    },
  };
}

export function selectPlaybackTracks(ranked) {
  const tracks = [];
  const paths = new Set();
  const releases = new Map();
  for (const track of ranked) {
    if (!track.playPath || paths.has(fold(track.playPath))) continue;
    const release = track.release?.id;
    const count = releases.get(release) || 0;
    if (release && count >= 3) continue;
    if (release) releases.set(release, count + 1);
    paths.add(fold(track.playPath));
    tracks.push(track);
    if (tracks.length === 50) break;
  }
  return tracks;
}
