// Stored independently of library_files and the regenerable cover cache.
// Never use a display name as a key or a replacement image to infer releases.
export function personalEdits(raw, directory) {
  const originals = new WeakMap();
  const values = new Map();
  try {
    for (const [id, value] of JSON.parse(raw || '[]')) {
      if (typeof id !== 'string' || !value || typeof value !== 'object') continue;
      const clean = {};
      for (const k of ['title', 'album', 'artist']) {
        if (typeof value[k] === 'string' && value[k].trim()) clean[k] = value[k].trim().slice(0, 500);
      }
      if (/^[0-9a-f]{64}\.(jpg|png)$/.test(value.image)) clean.image = value.image;
      values.set(id, clean);
    }
  } catch { /* Leave the original preference untouched until an explicit edit. */ }
  const key = (kind, item) => kind + ':' + (kind === 'track' ? item.path : item.id);
  const get = (kind, item) => values.get(key(kind, item));
  const image = (kind, item) => {
    const file = get(kind, item)?.image;
    return directory && file ? directory + '\\' + file : null;
  };
  return {
    get, image,
    serialize: () => JSON.stringify([...values]),
    set(kind, item, patch) {
      if (patch && Object.keys(patch).length) values.set(key(kind, item), patch);
      else values.delete(key(kind, item));
    },
    metadata(track) {
      const row = get('track', track);
      if (!row) return;
      if (row.title) track.title = row.title;
      if (row.artist) {
        if (!track.albumArtist || track.albumArtist === track.artist) track.albumArtist = row.artist;
        track.artist = row.artist;
        track.artistCredits = [row.artist];
      }
      if (row.album) {
        track.album = row.album;
        track.albumFromFolder = false;
        track.personalAlbum = true;
      }
    },
    artwork(album) {
      const custom = image('album', album);
      if (custom) album.cover = custom;
    },
    original(track) {
      if (!originals.has(track)) return;
      track.cover = originals.get(track);
      delete track.personalCover;
      originals.delete(track);
    },
    trackArt(track) {
      const path = image('track', track);
      if (!path) return;
      originals.set(track, track.cover);
      track.cover = path;
      track.personalCover = true;
    },
  };
}
