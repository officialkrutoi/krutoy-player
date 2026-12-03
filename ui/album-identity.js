import { artistKey } from './artist-credits.js';

const titleKey = title => artistKey(title || '').replace(/\s*&\s*/gu, '&');

function trackTitle(track, names) {
  const title = track.title || '';
  const parts = title.split(/\s+[–—-]\s+/u);
  if (parts.length > 1 && names.has(artistKey(parts[0]))) parts.shift();
  return titleKey(parts.join(' - '));
}

function sameRecording(a, b) {
  if (a.video !== b.video) return false;
  if (a.duration > 0 && b.duration > 0) return Math.abs(a.duration - b.duration) <= 2;
  return a.number > 0 && a.number === b.number && (a.disc || 1) === (b.disc || 1)
    && Boolean(a.primaryArtist) && artistKey(a.primaryArtist) === artistKey(b.primaryArtist || '');
}

function quality(track) {
  const ext = track.path.split('.').at(-1).toLowerCase();
  const lossless = /^(flac|wav|aif|aiff|alac|ape|wv|tak|tta)$/u.test(ext);
  return lossless
    ? [1, track.bitDepth || 0, track.sampleRate || 0, track.bitrate || 0]
    : [0, track.bitrate || 0, track.sampleRate || 0];
}

function betterThan(a, b) {
  const first = quality(a), second = quality(b);
  for (let i = 0; i < first.length; i++) if (first[i] !== second[i]) return first[i] > second[i];
  return false;
}

export function planCoverAlbums(entries, knownArtists) {
  const groups = new Map();
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  for (const entry of entries) {
    const { track, coverArtist, artistId } = entry;
    const cover = track.artworkKey || track.cover;
    if (!cover || !coverArtist) continue;
    const key = JSON.stringify(['cover', artistId, cover]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const placements = new Map();
  for (const [id, group] of groups) {
    const titles = new Set(group.map(({ track }) => trackTitle(track, knownArtists)).filter(Boolean));
    if (titles.size < 2) continue;
    const tagged = new Map();
    for (const entry of group) {
      if (entry.collection) continue;
      const choice = tagged.get(entry.id) || { entry, count: 0 };
      choice.count++;
      tagged.set(entry.id, choice);
    }
    const named = [...tagged.values()].sort((a, b) => b.count - a.count || collator.compare(a.entry.title, b.entry.title))[0]?.entry;
    const first = [...group].sort((a, b) => (a.track.disc || 1) - (b.track.disc || 1)
      || (a.track.number || Infinity) - (b.track.number || Infinity)
      || collator.compare(a.track.title, b.track.title))[0];
    const album = named ? { id: named.id, title: named.title, artist: named.artist || first.coverArtist }
      : { id, title: first.coverArtist + ' · ' + first.track.title, artist: first.coverArtist };
    for (const { track } of group) placements.set(track.path, album);
  }
  return placements;
}

export function mergeReleases(albums, knownArtists) {
  const groups = new Map();
  for (const album of albums) {
    if (album.collection) continue;
    const key = titleKey(album.title);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(album);
  }
  const removed = new Set();
  for (const releases of groups.values()) {
    if (releases.length < 2) continue;
    releases.sort((a, b) => b.tracks.length - a.tracks.length);
    for (const album of releases) {
      if (removed.has(album)) continue;
      const titles = new Map();
      const covers = new Set();
      const addTracks = tracks => {
        for (const track of tracks) {
          const title = trackTitle(track, knownArtists);
          if (title) {
            if (!titles.has(title)) titles.set(title, []);
            titles.get(title).push(track);
          }
          if (track.cover) covers.add(track.cover);
        }
      };
      addTracks(album.tracks);
      let changed;
      do {
        changed = false;
        for (const other of releases) {
          if (other === album || removed.has(other)) continue;
          const sameArtist = album.artist && artistKey(album.artist) === artistKey(other.artist);
          const sameCover = other.tracks.some(track => track.cover && covers.has(track.cover));
          const sameSong = other.tracks.some(track => titles.get(trackTitle(track, knownArtists))?.some(candidate => sameRecording(track, candidate)));
          if (!sameArtist && !sameCover && !sameSong) continue;
          album.aliases.push(other.id, ...other.aliases);
          album.tracks.push(...other.tracks);
          album.cover ||= other.cover;
          album.year ||= other.year;
          addTracks(other.tracks);
          removed.add(other);
          changed = true;
        }
      } while (changed);
    }
  }
  return albums.filter(album => !removed.has(album));
}

export function albumDuplicateCandidates(album, knownArtists) {
  const title = titleKey(album.title);
  const entries = album.tracks.map(track => ({
    track, title: trackTitle(track, knownArtists),
    albumTitle: track.albumFromFolder ? '' : titleKey(track.album),
  }))
    .filter(({ track, title }) => title && track.duration > 0)
    .sort((a, b) => a.track.duration - b.track.duration);
  const pairs = [];
  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    for (let j = i + 1; j < entries.length; j++) {
      const b = entries[j];
      if (b.track.duration - a.track.duration > 2) break;
      if (Boolean(a.track.video) !== Boolean(b.track.video)) continue;
      const disguised = (title && (a.title === title || b.title === title)) || (album.compareFolderCopies
        && (a.title === a.albumTitle || b.title === b.albumTitle));
      if (a.title === b.title || disguised) pairs.push({ paths: [a.track.path, b.track.path], disguised: Boolean(disguised && a.title !== b.title) });
    }
  }
  return pairs;
}

export function sameWaveform(a, b) {
  if (!a || !b || Math.min(a.length, b.length) < 64) return false;
  const length = Math.min(a.length, b.length);
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const centerA = mean(a), centerB = mean(b);
  let energyA = 0, energyB = 0, covariance = 0, error = 0;
  for (let i = 0; i < length; i++) {
    const x = a[Math.floor(i * a.length / length)];
    const y = b[Math.floor(i * b.length / length)];
    energyA += (x - centerA) ** 2;
    energyB += (y - centerB) ** 2;
    covariance += (x - centerA) * (y - centerB);
    error += Math.abs(x - y);
  }
  return Math.min(energyA, energyB) / length >= 144
    && covariance >= 0.985 * Math.sqrt(energyA * energyB) && error / length <= 10;
}

export function sameAudio(a, b) {
  return Boolean(a?.pcmHash && a.pcmHash === b?.pcmHash) || sameWaveform(a?.peaks, b?.peaks);
}

export function markAlbumDuplicates(album, confirmedPairs, knownArtists, albumTitles = new Map(), folderReleases = new Map()) {
  const pairs = new Map(album.tracks.map(track => [track.path, new Set()]));
  for (const [a, b] of confirmedPairs) {
    pairs.get(a)?.add(b);
    pairs.get(b)?.add(a);
  }
  const albumTitle = titleKey(album.title);
  const seen = new Set();
  const byPath = new Map(album.tracks.map(track => [track.path, track]));
  for (const [path, related] of pairs) {
    if (!related.size || seen.has(path)) continue;
    const group = [byPath.get(path)];
    seen.add(path);
    for (const item of group) for (const match of pairs.get(item.path)) {
      if (seen.has(match) || !byPath.has(match)) continue;
      seen.add(match);
      group.push(byPath.get(match));
    }
    const named = group.filter(track => {
      const key = trackTitle(track, knownArtists);
      return !(albumTitles.get(track.path)?.has(key) || key === albumTitle);
    });
    const namedPaths = new Set(named.map(track => track.path));
    const best = (named.length ? named : group).reduce((a, b) => betterThan(b, a) ? b : a);
    const folderCopies = new Map();
    for (const track of group) {
      track.duplicateBestPath = best.path;
      const folder = folderReleases.get(track.path);
      track.albumTitleCopy = !namedPaths.has(track.path) && named.some(candidate =>
        pairs.get(track.path).has(candidate.path) && (!folder || folderReleases.get(candidate.path) === folder));
      if (folder) {
        const key = JSON.stringify([folder, trackTitle(track, knownArtists)]);
        if (!folderCopies.has(key)) folderCopies.set(key, []);
        folderCopies.get(key).push(track);
      }
      if (track.clip) best.clip ||= track.clip;
    }
    for (const copies of folderCopies.values()) {
      if (copies.length < 2) continue;
      const preferred = copies.reduce((a, b) => betterThan(b, a) ? b : a);
      for (const track of copies) track.folderDuplicateBestPath = preferred.path;
    }
  }
}

export const normalizedAlbumTitle = titleKey;
