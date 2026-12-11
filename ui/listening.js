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

export function setupListening(native, render, observe) {
  const totals = new Map();
  let pending = new Map();
  let saving;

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
    return saved;
  }).catch(console.warn);

  function flush() {
    if (saving) return saving.then(success => success && flush());
    if (!native || !pending.size) return Promise.resolve(true);
    const changes = pending;
    pending = new Map();
    saving = loaded.then(() => native.core.invoke('save_track_stats', { changes: Object.fromEntries(changes) }))
      .then(() => true).catch(error => {
      for (const [path, item] of changes) add(pending, { path, ...item }, item.seconds, item.plays);
      console.warn('Статистика прослушивания:', error);
      return false;
    }).finally(() => { saving = undefined; });
    return saving;
  }

  const sampler = createListeningSampler((track, seconds, plays, interval) => {
    add(totals, track, seconds, plays);
    add(pending, track, seconds, plays);
    observe?.(track, seconds, plays, interval);
    render();
  });
  setInterval(flush, 5000);
  window.addEventListener('pagehide', flush);
  return { ...sampler, totals, flush, loaded };
}

export function createListeningSampler(record) {
  let session;
  function sample(element) {
    if (!session || session.element !== element) return;
    const now = performance.now();
    const position = element.currentTime;
    const delta = position - session.position;
    const elapsed = (now - session.time) / 1000;
    session.position = position;
    session.time = now;
    const rate = element.playbackRate;
    if (element.seeking || !Number.isFinite(rate) || rate <= 0 || delta <= 0 || delta > elapsed * rate + 0.5) return;
    const seconds = delta / rate;
    session.seconds += seconds;
    const threshold = Math.min(30, Number.isFinite(element.duration) ? element.duration / 2 : 30);
    const play = !session.counted && session.seconds >= threshold;
    if (play) session.counted = true;
    const endAt = Date.now();
    record(session.track, seconds, Number(play), {
      startAt: endAt - Math.min(elapsed, seconds) * 1000, endAt, span: session.span,
    });
  }

  function resetPosition(element) {
    if (session?.element !== element) return;
    session.position = element.currentTime;
    session.time = performance.now();
    session.span = Symbol();
  }

  return {
    sample,
    resetPosition,
    start(track, element, position = 0) {
      session = { track, element, position, time: performance.now(), seconds: 0, counted: false, span: Symbol() };
    },
    clear() { session = undefined; },
  };
}
