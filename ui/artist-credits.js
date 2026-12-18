const feature = /(?:^|[\s(\[{])(?:feat(?:uring)?|ft)(?:[.:]\s*|\s+)|\s+при\s+участии\s+/iu;
const separators = /[&,，;、+＋/／\u0000\n]|\s+[x×х]\s+|\s+and\s+/iu;
const protectedNames = ['AC/DC', 'Earth, Wind & Fire', 'Florence + the Machine', 'Simon & Garfunkel', 'Hall & Oates'];
// These names are also used in the library as a single whitespace-separated credit.
const knownNames = ['athysue', 'w0rsty', 'akinoasa', 'snowflake'];

export function artistKey(name) {
  return name.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

const establishedNames = [
  ['Levect', ['левект', 'левит']],
  ['結束バンド', ['Kessoku Band', 'Kessoku Bando']],
];
const establishedByKey = new Map(establishedNames.flatMap(([title, aliases]) => {
  const entry = { id: artistKey(title), title, aliases: [title, ...aliases] };
  return entry.aliases.map(name => [artistKey(name), entry]);
}));

const cyrillic = Object.fromEntries(Array.from('абвгдеёжзийклмнопрстуфхцчшщъыьэюя')
  .map((letter, i) => [letter, 'a b v g d e yo zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya'.split(' ')[i]]));
const kana = new Map([
  ['あいうえお', 'a i u e o'], ['かきくけこ', 'ka ki ku ke ko'], ['がぎぐげご', 'ga gi gu ge go'],
  ['さしすせそ', 'sa shi su se so'], ['ざじずぜぞ', 'za ji zu ze zo'],
  ['たちつてと', 'ta chi tsu te to'], ['だぢづでど', 'da ji zu de do'],
  ['なにぬねの', 'na ni nu ne no'], ['はひふへほ', 'ha hi fu he ho'], ['ばびぶべぼ', 'ba bi bu be bo'],
  ['ぱぴぷぺぽ', 'pa pi pu pe po'], ['まみむめも', 'ma mi mu me mo'], ['やゆよ', 'ya yu yo'],
  ['らりるれろ', 'ra ri ru re ro'], ['わをんゔぁぃぅぇぉ', 'wa wo n vu a i u e o'],
].flatMap(([letters, values]) => Array.from(letters, (letter, i) => [letter, values.split(' ')[i]])));

function hiragana(text) {
  return text.replace(/[ァ-ヶ]/gu, letter => String.fromCodePoint(letter.codePointAt(0) - 0x60));
}

function romanizeKana(text) {
  const letters = Array.from(text.replace(/[ ・]+/gu, ''));
  let result = '';
  let double = false;
  for (let i = 0; i < letters.length; i++) {
    const letter = letters[i];
    if (letter === 'っ') {
      double = true;
      continue;
    }
    if (letter === 'ー') {
      result += result.match(/[aiueo]$/u)?.[0] || '';
      continue;
    }
    let syllable = kana.get(letter);
    if (!syllable) return '';
    const small = letters[i + 1];
    if (syllable.endsWith('i') && 'ゃゅょ'.includes(small || ' ')) {
      const ending = { 'ゃ': 'a', 'ゅ': 'u', 'ょ': 'o' }[small];
      syllable = syllable.slice(0, -1) + (/^(shi|chi|ji)$/u.test(syllable) ? '' : 'y') + ending;
      i++;
    } else if ('ぁぃぅぇぉ'.includes(small || ' ')) {
      syllable = syllable.replace(/[aiueo]$/u, '') + kana.get(small);
      i++;
    }
    if (double) result += syllable.startsWith('ch') ? 't' : syllable[0];
    result += syllable;
    double = false;
  }
  return double ? '' : result;
}

function spellingKey(id) {
  if (/^[\p{Script=Latin}\p{M}\p{N} ._'-]+$/u.test(id)) {
    return { script: 'latin', local: id.normalize('NFD').replace(/\p{M}/gu, '') };
  }
  if (/^[а-яё .'-]+$/u.test(id)) {
    const latin = id.replace(/[а-яё]/gu, letter => cyrillic[letter]).replace(/[_ .'-]/gu, '');
    return { script: 'cyrillic', local: id, latin };
  }
  if (/^[\p{Script=Hiragana}\p{Script=Katakana}ー・ ]+$/u.test(id)) {
    const local = hiragana(id);
    return { script: 'kana', local, latin: romanizeKana(local) };
  }
  return { script: 'other', local: id };
}

function canonicalArtists(names) {
  const buckets = new Map();
  const latinBuckets = new Map();
  const result = new Map();
  const groupKey = (script, local) => script + ':' + local;
  for (const [id, name] of names) {
    if (establishedByKey.has(id)) {
      result.set(id, establishedByKey.get(id));
      continue;
    }
    const spelling = spellingKey(id);
    const key = groupKey(spelling.script, spelling.local);
    const bucket = buckets.get(key) || { ...spelling, entries: [] };
    bucket.entries.push({ ...name, id, script: spelling.script });
    buckets.set(key, bucket);
    if (spelling.script === 'latin') {
      const compact = spelling.local.replace(/[ ._'-]/gu, '');
      const candidates = latinBuckets.get(compact) || new Set();
      candidates.add(bucket);
      latinBuckets.set(compact, candidates);
    }
  }
  // Only unite unique exact transliterations. Similar-sounding names can be unrelated.
  const matches = new Map();
  for (const bucket of buckets.values()) {
    if (!bucket.latin || bucket.latin.length < 4) continue;
    const candidates = latinBuckets.get(bucket.latin);
    if (candidates?.size !== 1) continue;
    const [latin] = candidates;
    const sources = matches.get(latin) || [];
    sources.push(bucket);
    matches.set(latin, sources);
  }
  for (const [latin, sources] of matches) {
    if (sources.length !== 1) continue;
    const [source] = sources;
    latin.entries.push(...source.entries);
    buckets.delete(groupKey(source.script, source.local));
  }
  for (const bucket of buckets.values()) {
    bucket.entries.sort((a, b) => b.primary - a.primary || b.mentions - a.mentions
      || Number(b.script !== 'latin') - Number(a.script !== 'latin')
      || Number(b.id !== bucket.local) - Number(a.id !== bucket.local)
      || b.rank - a.rank || a.id.localeCompare(b.id));
    const [preferred] = bucket.entries;
    const aliases = bucket.entries.slice(1).map(entry => entry.title);
    const artist = { id: preferred.id, title: preferred.title, aliases };
    for (const entry of bucket.entries) result.set(entry.id, artist);
  }
  return result;
}

const annotation = /[([{]\s*(?:official(?:\s+(?:music|lyric))?\s+(?:video|audio|visuali[sz]er)|(?:music|lyric)\s+video|visuali[sz]er|mv\b|(?:prod(?:uced)?\b\.?\s*(?:by\s+|(?=\S)))|(?:directed|mixed|mastered|edited)\s+by\s+)[^()\[\]{}]*(?:[)\]}]|$)/giu;
const production = /\s+(?:prod\.?\s+by|produced\s+by|directed\s+by|mixed\s+by|mastered\s+by)\s+.*$/iu;

export function stripArtistAnnotations(text) {
  return text.normalize('NFKC').replace(annotation, '').replace(production, '')
    .replace(/\s+\[[A-Za-z0-9_-]{11}\]?\s*$/u, '').trim();
}

function clean(name) {
  let text = name.trim();
  for (const [open, close] of [['(', ')'], ['[', ']']]) {
    const balance = text.split(open).length - text.split(close).length;
    if (balance < 0 && text.endsWith(close)) text = text.slice(0, -1).trimEnd();
    if (balance > 0 && text.startsWith(open)) text = text.slice(1).trimStart();
  }
  return text;
}

export function splitCredit(credit) {
  if (!credit) return [];
  const protectedParts = [];
  let text = stripArtistAnnotations(credit);
  for (const name of protectedNames) {
    const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp('(?<![\\p{L}\\p{N}])' + literal + '(?![\\p{L}\\p{N}])', 'giu'),
      match => '\uE000' + (protectedParts.push(match) - 1) + '\uE001');
  }
  const fragments = [];
  while (text) {
    const marker = feature.exec(text);
    if (!marker) { fragments.push(text); break; }
    fragments.push(text.slice(0, marker.index));
    text = text.slice(marker.index + marker[0].length);
  }
  return fragments.flatMap(part => part.split(separators))
    .map(part => clean(part).replace(/\uE000(\d+)\uE001/g, (_, index) => protectedParts[index]))
    .filter(Boolean);
}

function featuredInTitle(title) {
  const credits = [];
  let text = stripArtistAnnotations(title || '');
  while (text) {
    const match = feature.exec(text);
    if (!match) break;
    const tail = text.slice(match.index + match[0].length);
    const boundary = tail.search(/[)\]}]|\s+[-–—]\s+/u);
    if (boundary < 0) {
      credits.push(...splitCredit(tail));
      break;
    }
    credits.push(...splitCredit(tail.slice(0, boundary)));
    text = tail.slice(boundary + 1);
  }
  return credits;
}

function segment(name, vocabulary) {
  if (!name.includes(' ')) return [name];
  const words = name.trim().split(/\s+/u);
  const paths = new Array(words.length + 1);
  paths[words.length] = [];
  for (let start = words.length - 1; start >= 0; start--) {
    for (let end = words.length; end > start; end--) {
      if (!paths[end] || (start === 0 && end === words.length)) continue;
      const part = words.slice(start, end).join(' ');
      if (vocabulary.has(artistKey(part))) {
        paths[start] = [part, ...paths[end]];
        break;
      }
    }
  }
  return paths[0] || [name];
}

function usableArtist(track, value) {
  const name = value?.trim();
  return name && !/^(?:unknown(?: artist)?|неизвестный исполнитель|неизвестен|various artists|разные исполнители)$/iu.test(name)
    && (!track.video || artistKey(name) !== artistKey(track.title || ''));
}

function parseCreditLine(value, known) {
  const text = value.trim().replace(/^\d{1,4}(?:\s+[-–—]\s+|[.)]\s+)/u, '')
    .replace(/\s*\[[\w-]{11}\]$/u, '').trim();
  const quoted = /^(.{1,65}?)\s*[『「]([^』」]+)[』」]/u.exec(text);
  if (quoted && !/\s[-–—]\s|[⧸／]/u.test(quoted[1])) return [quoted[1], quoted[2]];
  const by = /^(.+?)\s+(?:covered\s+)?by\s+([^()[\]]+)$/iu.exec(text);
  if (by) return [by[2], by[1]];
  if (/\b(?:AMV|tourney edit|read desc|in desc)\b/iu.test(text)) return [];
  const slash = text.split(/\s*[⧸／]\s*|\s+\/\s+/u);
  if (slash.length > 2) return [];
  const parts = slash.length === 2 ? slash : text.split(/\s+[-–—]\s+/u);
  if (parts.length !== 2) return [];
  const [left, right] = parts;
  const leftKnown = known.has(artistKey(left));
  const rightKnown = known.has(artistKey(right));
  if (!leftKnown && (rightKnown || slash.length === 2)) {
    if (/\b(?:demo ver|official music video|tour(nament|ney)|edit)\b/iu.test(right)) return [];
    return [right.replace(/^covered by\s+|\s*【.*$|\s*-\s*band cover\s*-?$|\s*\]$/giu, ''), left];
  }
  if (/^(?:single|extended|original) mix$/iu.test(right)) return [];
  if (!leftKnown && /\b(?:opening|ending|ost|soundtrack|sound files|compilation|moments|amv|edit)\b|[「『]/iu.test(text)) return [];
  return [left, right];
}

// Work on the scan result only. The cached tags and the files stay independent of these guesses.
export function inferMissingArtists(tracks) {
  const known = new Set(knownNames.map(artistKey));
  const recordings = new Map();
  const missing = [];
  for (const track of tracks) {
    const credits = (track.artistCredits || []).filter(value => usableArtist(track, value));
    const artist = [track.artist, ...credits, track.albumArtist].find(value => usableArtist(track, value));
    if (!artist) {
      missing.push(track);
      continue;
    }
    if (!usableArtist(track, track.artist)) track.artist = artist;
    track.artistCredits = credits;
    known.add(artistKey(artist));
    const key = artistKey(track.title || '');
    if (!recordings.has(key)) recordings.set(key, []);
    recordings.get(key).push(track);
  }
  for (const track of missing) {
    const stem = track.path.split(/[\\/]/u).at(-1).replace(/\.[^.]+$/u, '');
    const title = track.title?.trim() || stem;
    const plain = title.replace(/^\d+\s+[-–—]\s+/u, '').replace(/\s*\[[\w-]{11}\]$/u, '').trim();
    const matches = (recordings.get(artistKey(plain)) || []).filter(item =>
      item.duration > 0 && track.duration > 0 && Math.abs(item.duration - track.duration) <= 2);
    if (new Set(matches.map(item => artistKey(item.artist))).size === 1) {
      track.artist = matches[0].artist;
      track.artistCredits = matches[0].artistCredits;
      track.title = matches[0].title;
      continue;
    }
    for (const source of new Set([title, stem])) {
      const [artist, song] = parseCreditLine(source, known);
      if (!usableArtist(track, artist) || !song?.trim() || artist.length > 70) continue;
      if (!known.has(artistKey(artist)) && (/\s[-–—]\s|[\[\]｜]/u.test(artist)
          || /^\d{1,4}$/u.test(artist) && !source.includes('⧸'))) continue;
      if (source !== title && artistKey(song) !== artistKey(title)) continue;
      track.artist = artist.trim().replace(/^\(\d{4}\)\s+/u, '');
      track.artistCredits = [track.artist];
      track.title = song.trim();
      break;
    }
  }
}

export function resolveArtistCredits(tracks) {
  const vocabulary = new Set([...knownNames, ...protectedNames].map(artistKey));
  const parsed = tracks.map(track => {
    const titleKey = artistKey(track.title || '');
    const asCredit = value => value && (!track.video || artistKey(value) !== titleKey);
    const tagged = track.artistCredits?.filter(asCredit);
    const main = tagged?.length ? tagged.flatMap(splitCredit) : asCredit(track.artist) ? splitCredit(track.artist) : [];
    const album = asCredit(track.albumArtist) ? splitCredit(track.albumArtist) : [];
    const featured = featuredInTitle(track.title);
    for (const name of [...main, ...album, ...featured]) vocabulary.add(artistKey(name));
    return { track, main, album, featured };
  });
  const names = new Map();
  const credits = new Map();
  for (const { track, main, album, featured } of parsed) {
    const title = stripArtistAnnotations(track.title || '');
    const prefix = title.replace(/^\d+\s+[–—-]\s+/u, '').split(/\s+[–—-]\s+/u)[0];
    const titleCredits = prefix !== title ? splitCredit(prefix).flatMap(name => segment(name, vocabulary)) : [];
    const leads = (main.length ? main : album).flatMap(name => segment(name, vocabulary));
    const candidates = [...leads, ...featured.flatMap(name => segment(name, vocabulary))];
    if (titleCredits.length && titleCredits.every(name => vocabulary.has(artistKey(name)))) candidates.push(...titleCredits);
    const ids = new Set();
    for (const name of candidates) {
      const id = artistKey(name);
      if (!id) continue;
      const previous = names.get(id);
      const primary = artistKey(leads[0] || '') === id;
      const rank = Number(leads.length === 1 && primary) * 2 + Number(name !== name.toUpperCase());
      if (!ids.has(id)) {
        names.set(id, {
          title: previous && previous.rank >= rank ? previous.title : name,
          rank: Math.max(rank, previous?.rank || 0),
          primary: (previous?.primary || 0) + Number(primary),
          mentions: (previous?.mentions || 0) + 1,
        });
      }
      ids.add(id);
    }
    credits.set(track.path, [...ids]);
  }
  const canonical = canonicalArtists(names);
  return new Map([...credits].map(([path, ids]) => [path,
    [...new Map(ids.map(id => {
      const artist = canonical.get(id);
      return [artist.id, artist];
    })).values()],
  ]));
}
