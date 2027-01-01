const english = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const russian = 'ёйцукенгшщзхъфывапролджэячсмитьбю';

const aliases = [
  ['結束バンド', 'Kessoku Band', 'Kessoku Bando', 'Кэссоку Банд', 'Кессоку Бандо'],
].map(group => group.map(searchText));
const aliasesByName = new Map(aliases.flatMap(group => group.map(name => [name, group])));

function searchText(value) {
  return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

function switchLayout(value, from, to) {
  return Array.from(value, character => {
    const index = from.indexOf(character);
    return index < 0 ? character : to[index];
  }).join('');
}

// Bounded expansion: whole keyboard, mixed scripts, or one mistyped word.
// A lone letter or punctuation mark must not expand into unrelated results.
function corrections(query) {
  if (!/[a-zа-яё].*[a-zа-яё]/u.test(query)) return [];
  const variants = new Set();
  const swap = word => switchLayout(word, english + russian, russian + english);
  for (const [from, to] of [[english, russian], [russian, english]]) {
    if (from === english ? /[a-z]/u.test(query) : /[а-яё]/u.test(query)) {
      variants.add(switchLayout(query, from, to));
    }
  }
  const words = query.split(' ');
  if (words.length > 1 && words.length <= 8) {
    variants.add(swap(query));
    words.forEach((word, index) => {
      if (!/[a-zа-яё].*[a-zа-яё]/u.test(word)) return;
      const copy = [...words];
      copy[index] = swap(word);
      variants.add(copy.join(' '));
    });
  }
  variants.delete(query);
  return [...variants].filter(term => /[a-zа-яё]/u.test(term));
}

export function parseAliases(value) {
  const seen = new Map();
  for (const part of value.split(/\r?\n/u)) {
    const key = searchText(part);
    if (key && !seen.has(key)) seen.set(key, part.trim());
  }
  return [...seen.values()];
}

export function loadAliases(raw) {
  const result = new Map();
  try {
    const entries = JSON.parse(raw);
    if (!Array.isArray(entries)) return result;
    for (const pair of entries) {
      if (!Array.isArray(pair)) continue;
      const [key, names] = pair;
      if (typeof key === 'string' && /^(track|artist):./u.test(key)
          && Array.isArray(names) && names.every(name => typeof name === 'string')) {
        result.set(key, parseAliases(names.join('\n')));
      }
    }
  } catch {}
  return result;
}

// Build once per library object. Keep alternate names separate from original
// metadata so their presence cannot promote a result to a direct match.
export function searchDocument(fields, credits = [], local = [], translations) {
  const originals = fields.filter(Boolean);
  const normalized = originals.map(searchText);
  const title = fields[0] ? normalized[0] : '';
  const text = normalized.join(' ');
  const alternate = credits.length ? credits.map(searchText).join('\0') : '';
  let names = local.length ? local.map(searchText) : null;
  for (const field of normalized) {
    const group = aliasesByName.get(field);
    if (group) names = names ? names.concat(group) : group;
  }
  const translated = translations?.size ? originals.flatMap(field => translations.get(field) || []).map(searchText) : null;
  return { title, text, alternate, names, translated };
}

export function createLibrarySearch(query, translations) {
  const direct = searchText(query);
  const adjusted = corrections(direct);
  const variants = [direct, ...adjusted];

  function rank(doc) {
    if (!direct || doc.title === direct) return 0;
    if (doc.text.includes(direct)) return 1;
    for (const term of adjusted) if (doc.title === term) return 2;
    for (const term of adjusted) if (doc.text.includes(term)) return 3;
    for (const term of variants) {
      if (doc.names?.includes(term) || doc.alternate.includes(term)) return 4;
    }
    if (doc.translated?.some(value => variants.some(term =>
      value.includes(term) || value.replaceAll(' ', '').includes(term.replaceAll(' ', ''))))) return 5;
    return Infinity;
  }

  function matches(...fields) {
    return rank(searchDocument(fields, [], [], translations)) !== Infinity;
  }
  matches.rank = rank;
  matches.ranked = (items, documentFor, order = rows => rows) => {
    const scores = new Map();
    const found = items.filter(item => {
      const score = rank(documentFor(item));
      if (score === Infinity) return false;
      scores.set(item, score);
      return true;
    });
    // Stable sort preserves the player's selected order for equal scores.
    return order(found).sort((a, b) => scores.get(a) - scores.get(b));
  };
  return matches;
}
