export function sumListeningStats(totals, paths = totals.keys()) {
  const sum = { plays: 0, seconds: 0 };
  for (const path of new Set(Array.from(paths, path => path.toLowerCase()))) {
    const item = totals.get(path);
    if (!item) continue;
    sum.plays += item.plays;
    sum.seconds += item.seconds;
  }
  return sum;
}

export function mergePeerListening(totals, peers, addTime = false) {
  let changed = false;
  const seen = new Set();
  for (const { id, name, listening } of peers) {
    if (!name) continue;
    const oldKey = 'name:' + name;
    const key = id ? 'id:' + id : oldKey;
    if (seen.has(key)) continue;
    seen.add(key);
    const seconds = addTime && listening ? 1 : 0;
    const legacy = id && totals.get(oldKey);
    const current = totals.get(key);
    if (!legacy && !current && !seconds) continue;
    const total = (current?.seconds || 0) + (legacy?.seconds || 0) + seconds;
    if (current?.name === name && current.seconds === total && !legacy) continue;
    if (legacy) totals.delete(oldKey);
    totals.set(key, { name, seconds: total });
    changed = true;
  }
  return changed;
}

export function setupListening(native, render) {
  const totals = new Map();
  let pending = new Map();
  let saving = false;
  let session;

  function add(target, track, seconds, plays) {
    const key = track.path.toLowerCase();
    const entry = target.get(key) || { title: track.title, artist: track.artist, seconds: 0, plays: 0 };
    entry.seconds += seconds;
    entry.plays += plays;
    target.set(key, entry);
  }

  const loaded = native?.core.invoke('read_track_stats').then(saved => {
    for (const [path, item] of Object.entries(saved)) add(totals, { path, ...item }, item.seconds, item.plays);
    render(true);
  }).catch(console.warn);

  async function flush() {
    if (!native || saving || !pending.size) return;
    saving = true;
    const changes = pending;
    pending = new Map();
    try {
      await loaded;
      await native.core.invoke('save_track_stats', { changes: Object.fromEntries(changes) });
    } catch (error) {
      for (const [path, item] of changes) add(pending, { path, ...item }, item.seconds, item.plays);
      console.warn('Статистика прослушивания:', error);
    } finally {
      saving = false;
    }
  }

  function sample(element) {
    if (!session || session.element !== element) return;
    const now = performance.now();
    const position = element.currentTime;
    const delta = position - session.position;
    const elapsed = (now - session.time) / 1000;
    session.position = position;
    session.time = now;
    if (element.seeking || delta <= 0 || delta > elapsed * element.playbackRate + 0.5) return;
    const seconds = delta / element.playbackRate;
    session.seconds += seconds;
    const threshold = Math.min(30, Number.isFinite(element.duration) ? element.duration / 2 : 30);
    const play = !session.counted && session.seconds >= threshold;
    if (play) session.counted = true;
    add(totals, session.track, seconds, Number(play));
    add(pending, session.track, seconds, Number(play));
    render();
  }

  function resetPosition(element) {
    if (session?.element !== element) return;
    session.position = element.currentTime;
    session.time = performance.now();
  }

  setInterval(flush, 5000);
  window.addEventListener('pagehide', flush);
  return {
    totals,
    flush,
    sample,
    resetPosition,
    start(track, element) {
      session = { track, element, position: 0, time: performance.now(), seconds: 0, counted: false };
    },
  };
}
