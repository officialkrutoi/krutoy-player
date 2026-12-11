function words(value) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replaceAll('&', ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function taxonomy(entries) {
  return entries.map(([id, label, aliases]) => ({
    id, label, terms: [label, ...aliases.split('|')].map(words),
  }));
}

export const genres = taxonomy([
  ['ambient', 'Эмбиент', 'ambient|ambience|ambiental|эмбиентный|アンビエント'],
  ['electronic', 'Электроника', 'electronic|electronica|electro|edm|house|techno|trance|dubstep|dnb|drum and bass|garage|synthwave|breakbeat|hardstyle|phonk|idm|электронная|хаус|техно|драм энд бэйс'],
  ['hip-hop', 'Хип-хоп', 'hip hop|rap|trap|grime|drill|boom bap|хип хоп|рэп|реп|трэп'],
  ['pop', 'Поп', 'pop|synthpop|electropop|hyperpop|jpop|kpop|поп музыка'],
  ['rock', 'Рок', 'rock|shoegaze|grunge|britpop|post rock|рок музыка'],
  ['metal', 'Метал', 'metal|metalcore|deathcore|металл|металкор'],
  ['punk', 'Панк', 'punk|hardcore punk|crust punk|панк рок'],
  ['jazz', 'Джаз', 'jazz|bebop|swing|джазовая'],
  ['blues', 'Блюз', 'blues|rhythm and blues'],
  ['soul', 'Соул и R&B', 'soul|r and b|rnb|rhythm and blues|funk|neo soul|соул|фанк'],
  ['classical', 'Классика', 'classical|baroque|orchestral|chamber music|классическая|барокко|неоклассика|neoclassical'],
  ['folk', 'Фолк и кантри', 'folk|country|americana|bluegrass|world music|фолк|кантри|народная'],
  ['reggae', 'Регги', 'reggae|ska|dancehall|dub'],
  ['latin', 'Латино', 'latin|salsa|reggaeton|bachata|bossa nova|reguetón|samba|танго'],
  ['score', 'Саундтреки', 'soundtrack|ost|score|video game music|саундтрек'],
  ['experimental', 'Экспериментальная', 'experimental|avant garde|noise|glitch|авангард|нойз'],
]);

export const moods = taxonomy([
  ['calm', 'Спокойное', 'calm|relaxed|peaceful|chill|ambient|soothing|расслабленное|релакс|спокойный'],
  ['focus', 'Для работы', 'focus|concentration|work|study|productive|рабочее|концентрация|для учёбы|работа'],
  ['sad', 'Грустное', 'sad|melancholic|melancholy|sorrow|грусть|меланхолия|печальное'],
  ['happy', 'Весёлое', 'happy|joyful|cheerful|uplifting|веселое|радостное|бодрое'],
  ['energetic', 'Энергичное', 'energetic|high energy|upbeat|danceable|заряженное|танцевальное'],
  ['tense', 'Напряжённое', 'tense|suspense|anxious|тревожное|напряженное'],
  ['dreamy', 'Мечтательное', 'dreamy|ethereal|dreamlike|воздушное|мечтательное'],
  ['nostalgic', 'Ностальгическое', 'nostalgic|nostalgia|ностальгия'],
  ['romantic', 'Романтическое', 'romantic|tender|нежное|романтичное'],
  ['dark', 'Мрачное', 'dark|brooding|gloomy|тёмное|темное'],
  ['epic', 'Эпичное', 'epic|heroic|cinematic|кинематографичное'],
  ['aggressive', 'Агрессивное', 'aggressive|angry|intense|злое|агрессия'],
]);

function tagsOf(value, groups) {
  const resolved = new Map();
  for (const part of String(value || '').split(/[;,/|\u0000]+/u)) {
    const tag = words(part);
    if (!tag) continue;
    const exact = groups.filter(group => group.terms.includes(tag));
    const variants = exact.length ? exact : groups.filter(group =>
      group.terms.some(term => (' ' + tag + ' ').includes(' ' + term + ' ')));
    if (variants.length) for (const { id, label } of variants) resolved.set(id, { id, label });
    else resolved.set('tag:' + tag, { id: 'tag:' + tag, label: part.trim() });
  }
  return [...resolved.values()];
}

export function trackStyles(track, overrides = {}, estimate) {
  const mood = tagsOf(overrides.mood || track.mood, moods);
  const guessed = !mood.length && moods.find(item => item.id === estimate);
  return {
    genres: tagsOf(overrides.genre || track.genre, genres),
    moods: guessed ? [{ id: guessed.id, label: guessed.label, estimated: true }] : mood,
  };
}

// Use the envelope already decoded for the player. Ambiguous audio keeps its empty mood.
export function estimateTrackMood({ peaks, integratedLufs } = {}, duration) {
  if (!Number.isFinite(integratedLufs) || !Array.isArray(peaks) || peaks.length < 60
      || !Number.isFinite(duration) || duration / peaks.length > 0.4) return '';
  let jumps = 0, pairs = 0, changes = 0;
  for (let index = 1; index < peaks.length; index++) {
    const high = Math.max(peaks[index - 1], peaks[index]);
    if (high < 42) continue;
    const change = Math.abs(peaks[index] - peaks[index - 1]) / 255;
    changes += change;
    jumps += Number(change >= .19);
    pairs++;
  }
  if (pairs < peaks.length * .55) return '';
  if (integratedLufs <= -22 && changes / pairs <= .075) return 'calm';
  if (integratedLufs >= -16 && jumps / pairs >= .15) return 'energetic';
  return '';
}

export const unclassifiedStyle = 'untagged';
const collator = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });

export function styleOptions(tracks, property, classify) {
  const options = new Map();
  let hasEmpty = false;
  for (const track of tracks) {
    const tags = classify(track)[property];
    if (!tags.length) hasEmpty = true;
    for (const { id, label, estimated } of tags) {
      const current = options.get(id);
      if (!current || (current.estimated && !estimated)) options.set(id, { label, estimated });
    }
  }
  return { options: [...options].sort((a, b) => collator.compare(a[1].label, b[1].label))
    .map(([id, { label, estimated }]) => [id, label + (estimated ? ' · по звуку' : '')]), hasEmpty };
}

export function hasStyle(tags, key) {
  return !key || (key === unclassifiedStyle ? !tags.length : tags.some(tag => tag.id === key));
}
