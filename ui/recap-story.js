export const numbers = new Intl.NumberFormat('ru-RU');
const month = new Intl.DateTimeFormat('ru-RU', { month: 'long' });
const timestamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeStyle: 'short' });
const minutesFormat = new Intl.NumberFormat('ru-RU', { style: 'unit', unit: 'minute', unitDisplay: 'long' });
const weekDays = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];

export const minutesOf = seconds => Math.max(0, Math.floor(seconds / 60));
export const minutesLabel = seconds => minutesFormat.format(minutesOf(seconds));
export const formatPlays = track => numbers.format(track.plays || 0);

const fold = value => String(value || '').normalize('NFKC').trim().toLowerCase();
export const songKey = track => JSON.stringify([fold(track.title), fold(track.artist)]);
const songsOf = items => items.flatMap(item => item.tracks || [item]);

function streak(days) {
  let longest = 0, current = 0, previous;
  for (const day of [...(days || [])].sort((a, b) => a - b)) {
    current = day === previous + 1 ? current + 1 : 1;
    longest = Math.max(longest, current);
    previous = day;
  }
  return longest;
}

function rankSlide(chapter, title, lead, items, note) {
  const top = items.slice(0, 5);
  return { kind: 'ranking', chapter, title, lead, entries: top, note, candidates: songsOf(top) };
}

function trackReveal(track, rank, visuals) {
  const lines = {
    3: ['К нему хотелось возвращаться', track.days?.size ? [['Дней в эфире', numbers.format(track.days.size)]] : [],
      'Вайла Crazy просто стырил этот текст из Спотифая. И как же ему похрен, чё писать?'],
    2: ['Ещё разок. И ещё.', track.days?.size ? [['Дней подряд', numbers.format(streak(track.days))]] : [],
      track.days?.size ? 'Вакле Каракле теперь умеет считать дни подряд. Сам в шоке.'
        : 'Да, статистики по дням за это время у нас нет. Ну и насрать. Серебро-то есть.'],
    1: ['Вот он. Твой трек года.', Number.isFinite(track.firstAt)
      ? [['Первое включение в записях', month.format(track.firstAt)]] : [], 'У этой кнопки «на повтор» явно был тяжёлый год.'],
  };
  const [lead, facts, quote] = lines[rank];
  const [variant, suspense] = { 3: ['mosaic', 'Ищем бронзу'], 2: ['repeat', 'Снова на повторе'], 1: ['spotlight', 'Остался один'] }[rank];
  return { kind: 'hunt', chapter: 'tracks', lead, rank, variant, label: rank === 1 ? 'Трек года' : `№ ${rank} среди треков`,
    title: track.title, item: track, fixed: track, suspense, quote, visuals,
    facts: [...facts, ['Прослушиваний', formatPlays(track)], ['Вместе с треком', minutesLabel(track.seconds)]] };
}

function videoStory(items, chapter, title, winner, connected) {
  const best = items[0];
  if (!best) return [{ kind: 'spoken', chapter, title: chapter === 'clips' ? 'Где же твои клипы?' : 'А где AMV и эдиты?',
    lead: 'Сейчас будет кое-что красивое…',
    note: connected ? 'Подключено всё как надо. Просто за этот год пока нечего ставить в топ.'
      : 'Бро, так у тебя ничего не подключено. Да ты лошпед же получается.' }];
  return [
    { kind: 'hunt', chapter, title: best.title, item: best, label: winner,
      variant: chapter === 'clips' ? 'film' : 'cut', suspense: chapter === 'clips' ? 'Стоп-кадр' : 'Последний монтаж',
      lead: chapter === 'clips' ? 'На это видео ты залип всерьёз.' : 'Держал до последнего кадра.',
      candidates: items.slice(0, 5), visuals: items.slice(0, 9), favoriteVideo: true,
      facts: [['Просмотров', formatPlays(best)], ['Вместе с видео', minutesLabel(best.seconds)]],
      quote: chapter === 'clips' ? 'Один раз посмотреть? Ага, конечно.' : 'Монтажёр закончил эдит. Ты закончил его пересматривать? Вряд ли.' },
    rankSlide(chapter, title, chapter === 'clips' ? 'Что ещё было на повторе.' : 'Топ после титров.', items),
  ];
}

function revealDeck(items, chapter, title, lead, empty) {
  const frames = items.slice(0, 5).map((item, index) => ({
    item, rank: index + 1, candidates: item.tracks,
  })).reverse();
  return { kind: 'deck', chapter, title, lead, entries: frames, note: empty, candidates: songsOf(items.slice(0, 5)) };
}

function listeningRhythm(report) {
  const { hours, peakHour, peakDay, seconds, mood, candidates } = report.rhythm;
  const time = String(peakHour).padStart(2, '0') + ':00';
  return {
    kind: 'rhythm', chapter: 'rhythm', title: time, label: 'Твой музыкальный час',
    lead: 'Вот когда у тебя чаще всего играла музыка.',
    facts: [['В этот час', seconds < 60 ? 'Меньше минуты' : minutesLabel(seconds)], ['Самый музыкальный день недели', weekDays[peakDay]],
      ...(mood ? [[mood.estimated ? 'Настроение по звуку' : 'Настроение в этот час', mood.label]] : [])],
    candidates, hours, peakHour,
  };
}

function assignMusic(pages, tracks) {
  const owners = new Map();
  const available = tracks.filter(track => track.playPath);
  const cues = [];
  const assign = (cue, chapter, track) => {
    if (!track?.playPath) return;
    const key = songKey(track);
    const owner = owners.get(key);
    if (owner && owner !== chapter) return;
    owners.set(key, chapter);
    cue.song = track;
  };
  for (const page of pages) {
    if (page.fixed) assign(page, page.chapter, page.fixed);
    else {
      if (page.kind === 'deck') for (const frame of [...page.entries].reverse()) {
        cues.push({ cue: frame, chapter: page.chapter, tracks: frame.candidates || [], priority: 1 });
      }
      cues.push({ cue: page, chapter: page.chapter, tracks: page.candidates || available,
        priority: page.kind === 'hunt' || page.kind === 'portrait' ? 0 : page.candidates ? 2 : 3 });
    }
  }
  for (const entry of cues) entry.tracks = entry.tracks.filter(track => track.playPath);
  cues.sort((a, b) => a.priority - b.priority || a.tracks.length - b.tracks.length);
  for (const { cue, chapter, tracks: choices } of cues) {
    const track = choices.find(track => !owners.has(songKey(track)))
      || choices.find(track => owners.get(songKey(track)) === chapter);
    assign(cue, chapter, track);
  }
}

export function recapStory(report) {
  const { year, seconds, tracks, first, artists, albums, playlists, friends, clips, edits, online, bot, hosted } = report;
  const songs = tracks.filter(track => !track.video);
  const favorites = songs.length ? songs : tracks.filter(track => !track.videoType);
  const nickname = report.nickname?.trim();
  const topAlbum = albums[0];
  const intro = nickname ? `Йо, ${nickname}!` : 'Йо, братуха!';
  const onlineFacts = [
    ['Онлайн-очередь', minutesLabel(report.onlineTime)], ['Транслировал в Discord', minutesLabel(report.hostedTime)],
    ['Слушал через бота', minutesLabel(report.botTime)],
  ];
  const summary = [
    ['Прослушиваний', numbers.format(report.plays)], ['Разных треков', numbers.format(tracks.length)],
    ['Плейлистов', numbers.format(playlists.length)], ['Альбомов', numbers.format(albums.length)],
    ['Исполнителей', numbers.format(artists.length)], ['Клипов', numbers.format(clips.length)],
    ['AMV и эдитов', numbers.format(edits.length)], ...(report.days ? [[report.archive ? 'Дней с начала учёта' : 'Активных дней', numbers.format(report.days)]] : []),
  ];
  const winners = [
    ['Трек', favorites[0]], ['Альбом', topAlbum], ['Исполнитель', artists[0]], ['Клип', clips[0]],
    ['AMV и эдиты', edits[0]], ['Плейлист', playlists[0]], ['Друг', friends[0]],
  ].filter(([, item]) => item);
  const trackVisuals = [...favorites.slice(0, 12)];
  const pages = [
    { kind: 'hello', chapter: 'hello', title: intro, lead: String(year), note: 'Год был крутой. А ты был круче.' },
    first ? { kind: 'hunt', chapter: 'tracks', title: first.title, label: 'Первая запись', item: first, fixed: first,
      variant: 'needle', suspense: 'С чего началось?', lead: timestamp.format(first.firstAt), visuals: trackVisuals,
      quote: 'Вакле Каракле забыл немножечко это добавить. Ну поэтому похрен.' }
      : { kind: 'spoken', chapter: 'hello', title: 'Первый трек ещё впереди', lead: 'С чего всё началось?',
        note: 'Как только плеер услышит первый трек, здесь будут его обложка, дата и время.',
        quote: 'Вакле Каракле забыл немножечко это добавить. Ну поэтому похрен.' },
    { kind: 'spoken', chapter: 'setup', title: 'Мы всё посчитали.', lead: 'В этом году у тебя играло всякое…',
      note: 'Даже те дни, когда планировал поставить всего одну песню.' },
    { kind: 'counter', chapter: 'minutes', title: 'Сколько минут набежало?', count: minutesOf(seconds), unit: 'минут прослушивания',
      note: seconds ? 'Хорошо послушал, братуха.' : 'Первые минуты ещё впереди.', visuals: albums.slice(0, 8) },
    ...(friends.length || report.canCompare ? [{ kind: 'comparison', chapter: 'friends', title: 'А что у корешей?',
      lead: 'У кого на этот раз больше минут?', candidates: songsOf(friends.slice(0, 5)) }] : []),
    { kind: 'counter', chapter: 'tracks', title: 'Вот кто составил компанию', count: tracks.length, unit: 'разных треков',
      note: favorites.length >= 3 ? 'А теперь тройка с повтора.' : favorites.length ? 'Кто был на повторе?' : 'Твоё первое прослушивание ещё впереди.',
      candidates: favorites, visuals: trackVisuals },
    ...favorites.slice(0, 3).map((track, i) => trackReveal(track, i + 1, trackVisuals)).reverse(),
    ...(favorites.length ? [rankSlide('tracks', 'Твой топ треков', 'Пятёрка, которой досталось больше всего времени.', favorites)] : []),
    ...videoStory(clips, 'clips', 'Твои любимые клипы', 'Клип года', report.hasClips),
    ...videoStory(edits, 'edits', 'Твой топ AMV и эдитов', 'AMV или эдит года', report.hasEdits),
    { kind: 'counter', chapter: 'playlists', title: 'Что было в очереди?', count: playlists.length, unit: 'плейлистов',
      note: playlists.length ? 'Ты явно знал, что поставить следом.' : 'Учёт плейлистов начался совсем недавно.',
      candidates: songsOf(playlists.slice(0, 5)), visuals: playlists.slice(0, 8) },
    rankSlide('playlists', 'Твой топ плейлистов', 'Здесь те, к которым возвращался чаще всего.', playlists,
      'Первый запуск плейлиста попадёт сюда после прослушивания.'),
    { kind: 'counter', chapter: 'albums', title: 'Вот это моё любимое.', count: albums.length, unit: 'альбомов прозвучало',
      note: 'Какой бы ты поставил сейчас?', candidates: songsOf(albums.slice(0, 5)), visuals: albums.slice(0, 10) },
    ...(topAlbum ? [{ kind: 'hunt', chapter: 'albums', title: topAlbum.title, item: topAlbum, label: 'Альбом года',
      variant: 'sleeves', suspense: 'Первая обложка', lead: 'Этому альбому досталось больше всего времени.',
      candidates: topAlbum.tracks, visuals: albums.slice(0, 7),
      facts: [['Минут с альбомом', numbers.format(minutesOf(topAlbum.seconds))], ['Прослушиваний', formatPlays(topAlbum)]] }] : []),
    rankSlide('albums', 'Твой топ альбомов', 'В этих обложках поместился весь твой год.', albums, 'Пока без альбомов в топе.'),
    { kind: 'counter', chapter: 'artists', title: 'Кто был в наушниках?', count: artists.length, unit: 'исполнителей',
      note: artists.length ? 'Любимая пятёрка уже за дверью.' : 'Твой топ ещё впереди.',
      candidates: songsOf(artists.slice(0, 5)), visuals: artists.slice(0, 10) },
    revealDeck(artists, 'artists', 'Любимые исполнители', 'Угадаешь, кто на первом месте?', 'Список пока ждёт твою музыку.'),
    revealDeck(friends, 'friends', 'С кем звучал этот год', 'Кто задержался с тобой в комнате дольше всех?', 'В этот раз год звучал соло.'),
    { kind: 'portrait', chapter: 'online', title: 'Когда было слышно всем', label: 'Онлайн и Discord',
      facts: onlineFacts, lead: 'Время в комнате и через бота.', candidates: [...online, ...bot, ...hosted] },
    ...(report.rhythm ? [listeningRhythm(report)] : []),
    { kind: 'summary', chapter: 'summary', title: `Твой ${year}`, total: minutesLabel(seconds),
      facts: summary, winners, online: onlineFacts.filter(([, value]) => value !== '0 минут'),
      visuals: winners.map(([, item]) => item),
      note: report.archive ? 'Включён архив до начала годового учёта.' : undefined },
    { kind: 'playback', chapter: 'playback', title: `Your ${year} Playback`, candidates: report.playbackTracks },
  ];
  assignMusic(pages, tracks);
  return pages;
}
