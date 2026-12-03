const english = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const russian = 'ёйцукенгшщзхъфывапролджэячсмитьбю';

const aliases = [
  ['結束バンド', 'Kessoku Band', 'Kessoku Bando', 'Кэссоку Банд', 'Кессоку Бандо'],
].map(group => group.map(searchText));

function searchText(value) {
  return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

function switchLayout(value, from, to) {
  return Array.from(value, character => {
    const index = from.indexOf(character);
    return index < 0 ? character : to[index];
  }).join('');
}

export function createLibrarySearch(query, translations = new Map()) {
  const direct = searchText(query);
  const terms = new Set([
    direct,
    switchLayout(direct, russian, english),
    switchLayout(direct, english, russian),
  ]);
  for (const group of aliases) {
    if (group.some(alias => terms.has(alias))) {
      for (const alias of group) terms.add(alias);
    }
  }
  const variants = [...terms];
  return (...fields) => {
    const originals = fields.filter(Boolean);
    const text = searchText(originals.join(' '));
    if (variants.some(term => text.includes(term))) return true;
    return originals.some(field => translations.get(field)?.some(value => variants.some(term =>
      value.includes(term) || value.replaceAll(' ', '').includes(term.replaceAll(' ', '')))));
  };
}
