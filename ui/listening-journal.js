import { browserMigration, profileDatabase } from './profile-storage.js';

const hourMillis = 3_600_000;
const sessionGap = 30 * 60_000;
const pad = value => String(value).padStart(2, '0');

export const activityLabels = new Map([
  ['', 'Без отметки'], ['work', 'Работа'], ['study', 'Учёба'], ['relax', 'Отдых'],
  ['training', 'Тренировка'], ['travel', 'Дорога'], ['party', 'Вечеринка'], ['sleep', 'Сон'],
]);

export function journalDay(date) {
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

export function journalClock(epoch, offset) {
  const date = new Date(epoch - offset * 60_000);
  return pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes());
}

export function* splitListeningSpan(startAt, endAt) {
  while (startAt < endAt) {
    const time = new Date(startAt);
    const offset = time.getTimezoneOffset();
    const intoHour = (time.getMinutes() * 60 + time.getSeconds()) * 1000 + time.getMilliseconds();
    let until = Math.min(endAt, startAt + hourMillis - intoHour);
    if (new Date(until - 1).getTimezoneOffset() !== offset) {
      // Some clocks change by half an hour, including within a local hour.
      let earlier = startAt, later = until;
      while (later - earlier > 1) {
        const middle = Math.floor((earlier + later) / 2);
        if (new Date(middle).getTimezoneOffset() === offset) earlier = middle;
        else later = middle;
      }
      until = later;
    }
    yield { day: journalDay(time), weekday: time.getDay(), hour: time.getHours(), offset,
      startAt, endAt: until, millis: until - startAt };
    startAt = until;
  }
}

const journalName = 'player-listening-journal';
function openJournal() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(journalName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('spans', { keyPath: 'id' }).createIndex('day', 'day');
      request.result.createObjectStore('moods', { keyPath: 'path' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

function getAll(store, range = null) {
  return new Promise((resolve, reject) => {
    const request = store.getAll(range);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function browserJournal() {
  const database = openJournal();
  return {
    async save(spans, moods) {
      const db = await database;
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(['spans', 'moods'], 'readwrite');
        transaction.oncomplete = resolve;
        transaction.onabort = transaction.onerror = () => reject(transaction.error);
        const spanStore = transaction.objectStore('spans');
        const moodStore = transaction.objectStore('moods');
        for (const row of spans) spanStore.put(row);
        for (const row of moods) moodStore.put(row);
      });
    },
    async read(first, last) {
      const db = await database;
      const range = first && last ? IDBKeyRange.bound(first, last)
        : first ? IDBKeyRange.lowerBound(first) : last ? IDBKeyRange.upperBound(last) : null;
      return getAll(db.transaction('spans').objectStore('spans').index('day'), range);
    },
    async moods() {
      const db = await database;
      return getAll(db.transaction('moods').objectStore('moods'));
    },
  };
}

function sqliteJournal() {
  const ready = browserMigration('indexeddb-listening-journal', async () => {
    let spans = [], moods = [];
    if (!indexedDB.databases || (await indexedDB.databases()).some(db => db.name === journalName)) {
      const legacy = await openJournal();
      try {
        const transaction = legacy.transaction(['spans', 'moods']);
        [spans, moods] = await Promise.all([getAll(transaction.objectStore('spans')), getAll(transaction.objectStore('moods'))]);
      } finally {
        legacy.close();
      }
    }
    await profileDatabase.invoke('import_listening_journal', { spans, moods });
  });
  async function invoke(command, args) {
    await ready();
    return profileDatabase.invoke(command, args);
  }
  return {
    save: (spans, moods) => invoke('save_listening_journal', { spans, moods }),
    read: (first, last) => invoke('read_listening_spans', { first, last }),
    moods: () => invoke('read_listening_moods'),
  };
}

export function createListeningJournal() {
  let persistent = true;
  const storage = profileDatabase ? sqliteJournal() : browserJournal();
  const run = crypto.randomUUID();
  let counter = 0, revision = 0;
  let pending = new Map(), pendingMoods = new Map(), saving, inFlight;
  let current, lastSpan, session, activity = '';

  function record(details, { startAt, endAt, span }, plays = 0) {
    startAt = Math.round(startAt);
    endAt = Math.round(endAt);
    if (!details?.trackKey || !Number.isFinite(endAt - startAt) || endAt <= startAt) return;
    if (!session || startAt - session.lastAt >= sessionGap || startAt - session.lastAt <= -sessionGap) {
      if (session) activity = '';
      session = { id: run + ':' + ++counter, lastAt: endAt };
    }
    session.lastAt = endAt;

    for (const part of splitListeningSpan(startAt, endAt)) {
      const merged = lastSpan === span && current?.sessionId === session.id && current.day === part.day
        && current.hour === part.hour && current.offset === part.offset && current.source === details.source
        && current.playlist === details.playlist && current.activity === activity && current.trackKey === details.trackKey
        && Math.abs(part.startAt - current.endAt) <= 1000;
      const counted = part.endAt === endAt ? plays : 0;
      current = merged ? {
        ...current, ...details, endAt: part.endAt, millis: current.millis + part.millis, plays: current.plays + counted,
      } : {
        ...details, ...part, id: run + ':' + ++counter, sessionId: session.id, activity, plays: counted,
      };
      lastSpan = span;
      pending.set(current.id, current);
    }
    revision++;
  }

  function setActivity(next) {
    if (!activityLabels.has(next)) return;
    if (session && Date.now() - session.lastAt >= sessionGap) session = undefined;
    activity = next;
  }

  function flush() {
    if (saving) return saving.then(success => success && flush());
    if (!pending.size && !pendingMoods.size) return Promise.resolve(true);
    const spans = inFlight = pending;
    const moods = pendingMoods;
    pending = new Map();
    pendingMoods = new Map();
    saving = storage.save([...spans.values()], [...moods.values()]).then(() => true).catch(error => {
      console.warn('Сохранение журнала прослушивания', error);
      return false;
    }).then(success => {
      persistent = success;
      if (!success) {
        for (const [id, row] of spans) if (!pending.has(id)) pending.set(id, row);
        for (const [path, row] of moods) if (!pendingMoods.has(path)) pendingMoods.set(path, row);
      }
      return success;
    }).finally(() => { saving = inFlight = undefined; });
    return saving;
  }

  async function read(first, last) {
    const included = row => (!first || row.day >= first) && (!last || row.day <= last);
    const memory = new Map([...(inFlight || []), ...pending].filter(([, row]) => included(row)));
    const rows = await storage.read(first, last).catch(error => {
      if (profileDatabase) throw error;
      return [];
    });
    const byId = new Map(rows.map(row => [row.id, row]));
    for (const [id, row] of memory) if (!byId.has(id) || byId.get(id).millis <= row.millis) byId.set(id, row);
    return [...byId.values()];
  }

  const savedMoods = storage.moods().catch(error => {
    persistent = false;
    console.warn('Настроения треков', error);
    return [];
  });
  setInterval(flush, 8000);
  window.addEventListener('pagehide', flush);
  return {
    record, read, flush, setActivity, savedMoods,
    setMood(row) { pendingMoods.set(row.path, row); },
    get activity() { return session && Date.now() - session.lastAt >= sessionGap ? '' : activity; },
    get revision() { return revision; },
    get persistent() { return persistent; },
  };
}

function tally(target, id, fields, row) {
  if (!target.has(id)) target.set(id, { ...fields, millis: 0, plays: 0, firstAt: row.startAt, lastAt: row.endAt });
  const bin = target.get(id);
  bin.millis += row.millis;
  bin.plays += row.plays;
  bin.firstAt = Math.min(bin.firstAt, row.startAt);
  if (row.endAt >= bin.lastAt) {
    bin.lastAt = row.endAt;
    bin.lastDay = row.day;
    bin.lastOffset = row.offset;
  }
  return bin;
}

export function summarizeListening(rows) {
  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  const albums = new Map(), tracks = new Map(), sessions = new Map(), genres = new Map(), moods = new Map();
  let millis = 0;
  for (const row of rows) {
    millis += row.millis;
    hours[row.hour] += row.millis;
    weekdays[row.weekday] += row.millis;
    tally(tracks, row.trackKey, row, row);
    if (row.album) tally(albums, row.album.key, row.album, row);
    tally(sessions, row.sessionId, { id: row.sessionId, rows: [] }, row).rows.push(row);
    for (const genre of row.styles.genres) tally(genres, genre.id, genre, row);
    for (const mood of row.styles.moods) {
      const group = tally(moods, mood.id, mood, row);
      group.estimated = Boolean(group.estimated && mood.estimated);
    }
  }
  const rank = groups => [...groups.values()].sort((a, b) => b.millis - a.millis || b.lastAt - a.lastAt);
  return { millis, hours, weekdays, tracks: rank(tracks), albums: rank(albums), genres: rank(genres), moods: rank(moods),
    sessions: [...sessions.values()].sort((a, b) => b.lastAt - a.lastAt) };
}
