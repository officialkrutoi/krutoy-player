import { minutesLabel, minutesOf, numbers } from './recap-story.js';

export function element(tag, className = '', value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function textLine(tag, className, value) {
  const node = element(tag, className, value);
  if (value) node.title = value;
  return node;
}

function action(label, run, className = 'recap-action') {
  const button = element('button', className, label);
  button.type = 'button';
  button.onclick = run;
  return button;
}

function pending(node, value) { node.toggleAttribute('data-pending', value); }

function artOf(item, assets) {
  if (item?.art) return item.art;
  const track = item?.tracks?.find(track => assets(track).art) || item;
  return assets(track).art;
}

function cover(url, className = '') {
  const tile = element('span', 'recap-cover ' + className);
  if (url) addCoverImage(tile, url);
  return tile;
}

function addCoverImage(tile, url) {
  const picture = element('img');
  picture.alt = '';
  picture.draggable = false;
  picture.src = url;
  picture.addEventListener('error', () => picture.remove(), { once: true });
  tile.append(picture);
}

function facts(rows, className = '') {
  const list = element('dl', 'recap-facts ' + className);
  for (const [label, value] of rows || []) {
    const row = element('div');
    row.append(textLine('dt', '', label), textLine('dd', '', value));
    list.append(row);
  }
  return list;
}

function quote(value) { return textLine('blockquote', 'recap-quote', value); }

function heading(value) {
  const title = textLine('h2', '', value);
  title.id = 'recap-heading';
  return title;
}

function rankedList(items, assets) {
  const list = element('ol', 'recap-ranks');
  for (const [index, item] of items.entries()) {
    const row = element('li');
    const identity = element('span', 'recap-rank-name');
    identity.append(textLine('strong', '', item.title || item.name));
    if (item.artist) identity.append(textLine('small', '', item.artist));
    row.append(element('span', 'recap-rank-num', String(index + 1)), cover(artOf(item, assets)), identity,
      element('span', 'recap-rank-time', minutesLabel(item.seconds)));
    list.append(row);
  }
  return list;
}

function visualCovers(items, assets) {
  return items.map(item => artOf(item, assets)).filter(Boolean);
}

function coverField(items, assets, className, max) {
  const field = element('div', className);
  field.setAttribute('aria-hidden', 'true');
  for (const [index, art] of visualCovers(items, assets).slice(0, max).entries()) {
    const tile = cover(art);
    tile.style.setProperty('--tile', String(index));
    field.append(tile);
  }
  return field;
}

function counterScene(surface, page, context) {
  const digits = element('output', 'recap-number', '0');
  const unit = element('p', 'recap-unit', page.unit);
  const message = textLine('p', 'recap-note', page.note);
  const field = coverField(page.visuals, context.assets, 'recap-counter-field', 8);
  const total = page.count;
  const round = 10 ** Math.max(0, Math.floor(Math.log10(total || 1)) - 1);
  const first = Math.max(1, Math.min(total - 2, Math.floor(total * .2 / round) * round));
  const second = Math.max(first + 1, Math.min(total - 1, Math.floor(total * .55 / round) * round));
  const stops = total >= 3 ? [first, second, total] : total === 2 ? [1, total] : [total];
  digits.setAttribute('aria-live', 'off');
  pending(message, true);
  surface.prepend(field);
  surface.append(digits, unit, message);
  let shown = -1;
  return (_, phase) => {
    const index = phase >= 1 ? stops.length - 1 : phase >= .61 && stops.length >= 2 ? stops.length - 2
      : phase >= .29 && stops.length >= 3 ? 0 : -1;
    if (shown === index) return;
    shown = index;
    digits.value = numbers.format(stops[index] ?? 0);
    surface.dataset.count = phase >= 1 ? 'final' : phase >= .61 ? 'second' : 'first';
    pending(message, phase < 1);
  };
}

const cameras = {
  needle: { size: 9, target: 4, path: [[-18, 8, .83, -12], [0, -7, 1, -4], [4, -2, 1.65, 0]] },
  mosaic: { size: 24, target: 14, path: [[-22, 16, 1.13, -11], [17, -10, 1.05, 7], [5, -12, 1.62, -3]] },
  repeat: { size: 10, target: 7, path: [[30, 0, .84, 0], [1, -4, 1.03, -3], [-27, 7, 1.38, 4]] },
  spotlight: { size: 15, target: 7, path: [[14, -12, 1.6, 12], [-9, 8, .95, -8], [0, 0, 1.82, 0]] },
  film: { size: 12, target: 7, path: [[0, 34, 1.04, -8], [-11, -18, 1, 4], [6, -29, 1.55, -4]] },
  cut: { size: 9, target: 4, path: [[23, 18, 1.07, 15], [-14, 14, 1.2, -13], [0, -5, 1.78, 4]] },
  sleeves: { size: 9, target: 4, path: [[-11, 10, .86, -7], [6, 1, 1, 5], [0, -3, 1.48, 0]] },
};

function huntScene(surface, page, context) {
  const { assets, report, backdrop, cue, revealPicture, motion } = context;
  const camera = cameras[page.variant];
  const field = element('div', 'recap-hunt-space');
  const wall = element('div', 'recap-hunt-wall');
  const target = artOf(page.item, assets);
  const related = visualCovers(page.visuals, assets);
  const available = [...new Set(page.favoriteVideo ? related : [...related, ...report.covers])];
  for (let index = 0; index < camera.size; index++) {
    const art = index === camera.target ? target : available[index % Math.max(1, available.length)];
    const tile = cover(art);
    wall.append(tile);
    if (!art && page.favoriteVideo) {
      const video = index === camera.target ? page.item : page.visuals[index % Math.min(4, page.visuals.length)];
      void context.thumbnail(video).then(url => {
        if (url && tile.isConnected) addCoverImage(tile, url);
      });
    }
  }
  field.setAttribute('aria-hidden', 'true');
  field.append(wall);
  surface.dataset.camera = page.variant;
  const suspense = heading(page.suspense);
  suspense.className = 'recap-suspense';
  const reveal = element('div', 'recap-hunt-reveal');
  const headline = textLine('h2', '', page.title);
  const meta = [page.item.artist, page.lead].filter(Boolean).join(' · ');
  reveal.append(element('p', 'recap-kicker', page.label), headline, textLine('p', 'recap-caption', meta));
  if (page.facts?.length) reveal.append(facts(page.facts));
  if (page.quote) reveal.append(quote(page.quote));
  pending(reveal, true);
  surface.append(field, suspense, reveal);
  cue(page.song, true);
  let lastCell, lastFrame, revealed;
  return (_, phase) => {
    if (revealed) return;
    const frame = Math.floor(phase * 500);
    if (motion() && lastFrame !== frame) {
      lastFrame = frame;
      const scale = phase * phase * (3 - 2 * phase) * (camera.path.length - 1);
      const start = Math.min(camera.path.length - 2, Math.floor(scale));
      const progress = scale - start;
      // Keep camera velocity continuous across the middle pose.
      const [x, y, zoom, rotation] = camera.path[start].map((value, i) => {
        const next = camera.path[start + 1][i];
        const from = (next - (camera.path[start - 1]?.[i] ?? value)) / 2;
        const to = ((camera.path[start + 2]?.[i] ?? next) - value) / 2;
        const t = progress;
        return value + (next - value) * t * t * (3 - 2 * t)
          + from * t * (1 - t) ** 2 - to * t * t * (1 - t);
      });
      wall.style.transform = 'translate(' + x + '%, ' + y + '%) rotate(' + rotation + 'deg) scale(' + zoom + ')';
    }
    const nextCell = motion() && phase < .79 ? (Math.floor(phase * 9) * 7 + camera.target + 2) % camera.size : camera.target;
    if (nextCell !== lastCell) {
      wall.children[lastCell]?.classList.remove('scanning');
      wall.children[nextCell].classList.add('scanning');
      lastCell = nextCell;
    }
    if (phase < 1) return;
    revealed = true;
    pending(suspense, true);
    suspense.removeAttribute('id');
    headline.id = 'recap-heading';
    pending(reveal, false);
    surface.dataset.revealed = '';
    backdrop(page.item, true);
    revealPicture(page.favoriteVideo ? page.item : null);
  };
}

function deckScene(surface, page, context) {
  const stack = element('div', 'recap-deck-stack');
  const more = element('p', 'recap-note');
  const detail = element('div', 'recap-deck-details');
  const previous = action('Назад в топе', () => show(position - 1, -1), 'recap-deck-back');
  const card = action('', () => show(position + 1), 'recap-deck-card');
  stack.append(card);
  surface.append(stack, more, detail, previous);

  const frames = page.entries;
  const artist = page.chapter === 'artists';
  const prompt = artist ? 'Кто спрятался в топе?' : 'Кто попал в топ?';
  const title = surface.querySelector('h2');
  const intro = surface.querySelector('.recap-lead');
  let position = -1, face, waiting;
  function paint(frame, direction, suspense = false) {
    const item = !suspense && frame?.item;
    const champion = frame?.rank === 1 && !suspense;
    title.textContent = champion ? (artist ? 'Твой исполнитель года' : 'Твой кореш года') : page.title;
    if (intro) pending(intro, Boolean(frame));
    if (face && context.motion()) {
      const last = face;
      if (stack.querySelector('.recap-deck-leaving')) stack.querySelector('.recap-deck-leaving').remove();
      last.classList.add('recap-deck-leaving');
      last.setAttribute('aria-hidden', 'true');
      stack.append(last);
      void last.animate([
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateX(' + direction * -105 + '%) rotate(' + direction * -13 + 'deg)' },
      ], { duration: 340, easing: 'cubic-bezier(.4,.02,.72,.44)', fill: 'both' }).finished.catch(() => {}).then(() => last.remove());
    }
    face = element('span', 'recap-deck-face');
    face.append(cover(artOf(item, context.assets), 'recap-deck-art'));
    const rank = element('span', 'recap-deck-rank', frame ? '№ ' + frame.rank : ' ');
    const name = suspense ? 'Первое место…' : item ? item.title || item.name : prompt;
    face.append(rank, textLine('strong', '', name));
    card.replaceChildren(face);
    stack.dataset.champion = String(champion);
    card.setAttribute('aria-disabled', String(Boolean(frame?.rank === 1)));
    card.setAttribute('aria-label', frame?.rank === 1 ? name
      : position < 0 ? 'Открыть топ' : 'Показать место ' + frames[position + 1].rank);
    more.textContent = champion ? (artist ? 'Красавчик, братуха!' : 'Вот с кем ночь за ночью улетала очередь.')
      : suspense ? 'Слушай.' : frame ? 'Ещё один клик…' : 'Нажми, чтобы открыть первое имя.';
    pending(previous, position < 0);
    detail.replaceChildren(
      facts([[artist ? 'Вместе с исполнителем' : 'Слушали вместе', item ? minutesLabel(item.seconds) : ' '],
        ['Чаще всего звучал', item?.tracks?.[0]?.title || '—']]),
      quote(artist ? 'Вакли-каракли, хрен знает чего написать на этом слайде, похрен.'
        : 'Тому, кто ни разу не попросил переключить, отдельный респект.'),
    );
    pending(detail.firstElementChild, !item);
    pending(detail.lastElementChild, !champion);
    if (item) context.backdrop({ ...item, art: artOf(item, context.assets) });
  }
  function show(index, direction = 1) {
    if (index >= frames.length || index < -1) return false;
    position = index;
    const frame = frames[position];
    waiting = frame?.rank === 1 ? frame : null;
    paint(frame, direction, Boolean(waiting));
    context.cue(frame ? frame.song : page.song, !frame || Boolean(waiting));
    context.prepare(frames[position + 1]?.song);
    context.progress((index + 1) / frames.length);
    return true;
  }
  show(-1);
  return {
    next: () => show(position + 1),
    previous: () => position >= 0 && show(position - 1, -1),
    update(_, phase) {
      if (!waiting || phase < 1) return;
      paint(waiting, 1);
      waiting = null;
      context.revealPicture();
    },
  };
}

function comparisonScene(surface, context) {
  const list = element('ol', 'recap-compare-list');
  const status = element('p', 'recap-note');
  const myMinutes = minutesOf(context.report.seconds);
  let sharing = false;
  let shared;
  const share = action('Поделиться минутами в комнате', async () => {
    sharing = true;
    shared = undefined;
    update();
    try {
      await context.shareMinutes(context.report.year, myMinutes);
      shared = 'Минуты отправлены участникам комнаты.';
    } catch (error) {
      shared = error.status === 404 ? 'Для обмена минутами ведущему нужна свежая версия.' : String(error.message || error);
    } finally {
      sharing = false;
      update();
    }
  });
  function update() {
    const peers = context.comparison(context.report.year);
    const ahead = peers.filter(peer => peer.minutes > myMinutes);
    const tied = peers.some(peer => peer.minutes === myMinutes);
    const rows = [...peers, { name: context.report.nickname || 'Ты', minutes: myMinutes, self: true }]
      .sort((a, b) => b.minutes - a.minutes);
    const top = rows.slice(0, 4);
    if (!top.some(row => row.self)) top.push(rows.find(row => row.self));
    list.replaceChildren(...top.map(row => {
      const item = element('li', row.self ? 'recap-compare-own' : '');
      item.append(textLine('span', '', row.self && row.name !== 'Ты' ? row.name + ' · ты' : row.name),
        element('strong', '', minutesLabel(row.minutes * 60)));
      return item;
    }));
    status.textContent = peers.length ? ahead.length ? 'Бро, ' + ahead[0].name + ' тебя обогнал. Твоё место · № ' + (ahead.length + 1)
      : tied ? 'У вас ничья по минутам. Оба красавчики.' : 'Красавчик, ты топ-1 среди своих.'
      : 'Здесь появятся итоги друзей, которые поделились минутами в комнате.';
    status.title = status.textContent;
    share.disabled = sharing || !context.canShare();
    shareStatus.textContent = sharing ? 'Отправляю…' : shared || '';
  }
  const shareStatus = element('small', 'recap-share-status');
  surface.append(list, status, share, shareStatus);
  update();
  return update;
}

function summaryScene(surface, page, { assets }) {
  const totals = facts(page.facts, 'recap-summary-metrics');
  const field = coverField(page.visuals, assets, 'recap-summary-field', 4);
  const cards = element('ul', 'recap-summary-winners');
  for (const [label, item] of page.winners) {
    const card = element('li');
    const identity = element('div');
    identity.append(element('small', '', label), textLine('strong', '', item.title || item.name));
    card.append(cover(artOf(item, assets)), identity);
    cards.append(card);
  }
  surface.prepend(field);
  surface.append(element('p', 'recap-summary-total', page.total), totals);
  if (page.winners.length) surface.append(cards);
  if (page.online.length) surface.append(facts(page.online, 'recap-summary-online'));
  if (page.note) surface.append(textLine('p', 'recap-summary-note', page.note));
}

function rhythmScene(surface, page) {
  const chart = element('div', 'recap-rhythm-chart');
  chart.setAttribute('aria-hidden', 'true');
  const highest = Math.max(1, ...page.hours);
  for (const [hour, value] of page.hours.entries()) {
    const bar = element('span', hour === page.peakHour ? 'recap-rhythm-peak' : '');
    bar.style.setProperty('--recap-hour-fill', Math.max(.035, value / highest));
    chart.append(bar);
  }
  const clock = element('div', 'recap-rhythm-axis');
  clock.setAttribute('aria-hidden', 'true');
  for (const time of ['00:00', '06:00', '12:00', '18:00', '23:00']) clock.append(element('span', '', time));
  surface.append(chart, clock, facts(page.facts), element('p', 'recap-note', 'По дням, которые успел записать журнал.'));
  return (_, phase, afterAccent) => {
    for (const [hour, bar] of [...chart.children].entries()) pending(bar, phase < .7 || afterAccent < hour * 32);
  };
}

const timings = { hello: 6500, spoken: 6900, counter: 6900, hunt: 10800, ranking: 10000, portrait: 9500, rhythm: 9000, summary: 15500 };

export function renderRecapScene(page, context) {
  const surface = element('article', 'recap-slide');
  const scene = { surface, duration: timings[page.kind] };
  if (page.kind !== 'hunt') {
    if (page.label) surface.append(element('p', 'recap-kicker', page.label));
    if (page.lead) surface.append(textLine('p', 'recap-lead', page.lead));
    surface.append(heading(page.title));
    context.backdrop(page.item || page.song);
    if (page.kind !== 'deck') context.cue(page.song, page.kind === 'counter');
  }
  switch (page.kind) {
    case 'counter':
      scene.update = counterScene(surface, page, context);
      break;
    case 'hunt':
      scene.update = huntScene(surface, page, context);
      break;
    case 'ranking': {
      const list = rankedList(page.entries, context.assets);
      if (page.entries.length) {
        surface.append(list);
        scene.update = (_, phase, afterAccent) => {
          for (let i = 0; i < list.children.length; i++) {
            pending(list.children[i], phase < 1 || afterAccent < i * 165);
          }
        };
      } else surface.append(textLine('p', 'recap-note', page.note));
      break;
    }
    case 'portrait':
      surface.append(facts(page.facts));
      break;
    case 'rhythm':
      scene.update = rhythmScene(surface, page);
      break;
    case 'summary':
      summaryScene(surface, page, context);
      break;
    case 'deck':
      if (page.entries.length) Object.assign(scene, deckScene(surface, page, context));
      else {
        context.cue(page.song);
        scene.duration = timings.spoken;
        surface.append(textLine('p', 'recap-note', page.note));
      }
      break;
    case 'comparison':
      scene.refreshComparison = comparisonScene(surface, context);
      break;
    case 'playback': {
      const playlist = context.getPlaylist();
      if (!playlist) surface.append(element('p', 'recap-note', 'Playback появится, когда в медиатеке накопятся прослушивания.'));
      else {
        surface.prepend(cover(playlist.art, 'recap-finale-cover'));
        context.backdrop({ art: playlist.art });
        surface.append(textLine('p', 'recap-note', playlist.trackCount + ' твоего года уже в плейлистах. Беги смотреть.'),
          action('Открыть плейлист', () => context.openPlaylist(playlist.id)));
      }
      break;
    }
    default: {
      const text = textLine('p', 'recap-note', page.note);
      surface.append(text);
      if (page.quote) surface.append(quote(page.quote));
      scene.update = (_, phase) => { pending(text, phase < .8); };
    }
  }
  return scene;
}
