// Identify a selected entity by library key, never by text or search ranking.
const limit = 100;
const text = value => typeof value === 'string' && value.trim().length > 0;
const valid = entry => ['track', 'artist', 'album'].includes(entry?.kind)
  && text(entry.id) && text(entry.title) && typeof entry.detail === 'string';

export function readSearchHistory(...sources) {
  const entries = [];
  const seen = new Set();
  for (const raw of sources) {
    let saved;
    try { saved = JSON.parse(raw); } catch { continue; }
    if (!Array.isArray(saved)) continue;
    for (const entry of saved) {
      if (!valid(entry)) continue;
      const key = entry.kind + ':' + entry.id;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(entry);
      if (entries.length === limit) return entries;
    }
  }
  return entries;
}

export function rememberResult(history, entry) {
  if (!valid(entry)) return history;
  return [entry, ...history.filter(other => other.kind !== entry.kind || other.id !== entry.id)].slice(0, limit);
}

export function resolveResult({ kind, id }, { tracks, albums, artists, artistKey }) {
  if (kind === 'track') return tracks.get(id);
  if (kind !== 'album' && kind !== 'artist') return;
  const groups = kind === 'album' ? albums : artists;
  const direct = groups.find(group => group.id === id);
  if (direct) return direct;
  const matches = groups.filter(group => group.aliases?.some(alias =>
    (kind === 'artist' ? artistKey(alias) : alias) === id));
  if (matches.length === 1) return matches[0];
}
