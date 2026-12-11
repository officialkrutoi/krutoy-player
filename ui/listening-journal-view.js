import { activityLabels, journalClock, journalDay, summarizeListening } from './listening-journal.js';
import { hasStyle, styleOptions, unclassifiedStyle } from './music-style.js';

const weekDays = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const count = new Intl.NumberFormat('ru-RU');
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const displayDay = day => shortDate.format(new Date(day + 'T12:00'));
const displayHour = hour => String(hour % 24).padStart(2, '0') + ':00';
const pageSize = 20;

function node(tag, name = '', text) {
  const element = document.createElement(tag);
  if (name) element.className = name;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(name, text, action) {
  const element = node('button', name, text);
  element.type = 'button';
  element.onclick = action;
  return element;
}

function timeSpent(millis) {
  const minutes = Math.floor(millis / 60_000);
  if (millis && !minutes) return '< 1 мин';
  const hours = Math.floor(minutes / 60);
  return hours ? count.format(hours) + ' ч ' + (minutes % 60) + ' мин' : minutes + ' мин';
}

function selectOptions(element, options, value = element.value) {
  if (element.options.length !== options.length || options.some(([id, label], index) =>
    element.options[index]?.value !== id || element.options[index]?.textContent !== label)) {
    element.replaceChildren(...options.map(([id, label]) => {
      const option = node('option', '', label);
      option.value = id;
      return option;
    }));
  }
  element.value = options.some(([id]) => id === value) ? value : '';
}

export function setupJournalStats(root, { journal, describe, openEntry, report }) {
  const find = id => root.querySelector('#journal-' + id);
  const period = find('period'), day = find('day'), weekday = find('weekday');
  const genre = find('genre'), mood = find('mood'), activity = find('activity'), mark = find('mark');
  const chart = find('hours'), note = find('note'), results = find('results'), more = find('more');
  const modes = [...find('views').children];
  const openSessions = new Set();
  let mode = 'tracks', selectedHour = null, limit = pageSize, requestId = 0, refreshAt = 0, lastRevision = -1;
  let browsedRows = [], lastSummary, loaded = false;
  selectOptions(weekday, [['', 'Все дни недели'], ...[1, 2, 3, 4, 5, 6, 0].map(index => [String(index), weekDays[index]])]);
  selectOptions(activity, [['', 'Все занятия'], ...[...activityLabels].filter(([key]) => key), ['unmarked', 'Без отметки']]);
  selectOptions(mark, [...activityLabels], journal.activity);
  mark.onchange = () => journal.setActivity(mark.value);

  function drawHours(hours) {
    const top = Math.max(1, ...hours);
    for (const [hour, control] of [...chart.children].entries()) {
      const active = selectedHour === hour;
      const label = displayHour(hour) + '–' + displayHour(hour + 1) + ' · ' + timeSpent(hours[hour]);
      control.style.setProperty('--hour-fill', Math.max(hours[hour] ? .08 : .025, hours[hour] / top));
      control.setAttribute('aria-pressed', String(active));
      control.setAttribute('aria-label', label);
      control.title = label;
    }
    find('clear-hour').textContent = selectedHour == null ? 'Все часы' : displayHour(selectedHour) + '–' + displayHour(selectedHour + 1) + ' ×';
    find('clear-hour').disabled = selectedHour == null;
  }

  for (let hour = 0; hour < 24; hour++) {
    chart.append(button('', '', () => {
      selectedHour = hour === selectedHour ? null : hour;
      resetResults();
    }));
  }
  find('clear-hour').onclick = () => { selectedHour = null; resetResults(); };

  function entryTitle(entry, kind) {
    const control = entry.link ? button('text-link copy-name', entry.title, () => openEntry(entry, kind))
      : node('span', 'copy-name', entry.title);
    control.title = entry.title;
    return control;
  }

  function rankTable(items) {
    const table = node('table', 'journal-table');
    const head = table.createTHead().insertRow();
    for (const [label, name] of [[mode === 'albums' ? 'Альбом' : 'Трек', ''], ['Исполнитель', 'stats-artist-cell'],
      ['В последний раз', 'journal-last'], ['Время', 'stats-time-cell']]) {
      const cell = node('th', name, label);
      cell.scope = 'col';
      head.append(cell);
    }
    const body = table.createTBody();
    for (const item of items) {
      const row = body.insertRow();
      row.insertCell().append(entryTitle(item, mode));
      const artist = node('td', 'stats-artist-cell copy-name', item.artist || '—');
      artist.title = item.artist || '';
      row.append(artist, node('td', 'journal-last', displayDay(item.lastDay) + ' · ' + journalClock(item.lastAt - 1, item.lastOffset)),
        node('td', 'stats-time-cell', timeSpent(item.millis)));
    }
    return table;
  }

  function sessionCard(session) {
    const rows = [...session.rows].sort((a, b) => a.startAt - b.startAt);
    const first = rows[0], last = rows.at(-1);
    const date = displayDay(first.day);
    const from = journalClock(first.startAt, first.offset);
    const to = journalClock(last.endAt, last.offset);
    const details = node('details', 'journal-session');
    details.open = openSessions.has(session.id);
    const summary = node('summary');
    const label = date + ' · ' + from + '–' + (last.day === first.day ? '' : displayDay(last.day) + ' ') + to;
    summary.append(node('span', '', label), node('strong', '', timeSpent(session.millis)));
    details.append(summary);
    const list = node('ul');
    details.append(list);
    let rendered = 0;
    const loadMore = button('more-button', 'Ещё треки', append);
    function append() {
      for (const row of rows.slice(rendered, rendered + pageSize)) {
        const item = node('li');
        const meta = [row.artist, row.album?.title, row.playlist,
          row.activity && activityLabels.get(row.activity), row.source === 'room' && 'Комната', row.source === 'discord' && 'Discord',
          ...row.styles.moods.map(tag => tag.label + (tag.estimated ? ' · по звуку' : ''))].filter(Boolean).join(' · ');
        const info = node('span', 'journal-entry');
        info.append(entryTitle(row, 'tracks'), node('small', '', meta));
        item.append(node('time', '', journalClock(row.startAt, row.offset)), info, node('span', 'journal-duration', timeSpent(row.millis)));
        list.append(item);
        rendered++;
      }
      if (rendered < rows.length) details.append(loadMore);
      else loadMore.remove();
    }
    if (details.open) append();
    details.addEventListener('toggle', () => {
      if (!details.isConnected) return;
      if (details.open) {
        openSessions.add(session.id);
        if (!rendered) append();
      } else openSessions.delete(session.id);
    });
    return details;
  }

  function drawResults() {
    const items = lastSummary[mode];
    if (mode === 'sessions') results.replaceChildren(...items.slice(0, limit).map(sessionCard));
    else results.replaceChildren(...(items.length ? [rankTable(items.slice(0, limit))] : []));
    more.hidden = limit >= items.length;
  }

  function draw() {
    if (!loaded || root.hidden) return;
    const filtered = browsedRows.filter(row => (!weekday.value || period.value === 'date' || Number(weekday.value) === row.weekday)
      && (!activity.value || (row.activity || 'unmarked') === activity.value)
      && hasStyle(row.styles.genres, genre.value) && hasStyle(row.styles.moods, mood.value));
    const acrossHours = summarizeListening(filtered);
    drawHours(acrossHours.hours);
    const visible = selectedHour == null ? acrossHours : summarizeListening(filtered.filter(row => row.hour === selectedHour));
    lastSummary = visible;
    find('time').textContent = timeSpent(visible.millis);
    for (const kind of ['tracks', 'albums', 'sessions']) find('total-' + kind).textContent = count.format(visible[kind].length);
    const topGenre = visible.genres[0], topMood = visible.moods[0];
    const insights = [topGenre && 'Чаще по жанру · ' + topGenre.label, topMood && 'По настроению · ' + topMood.label
      + (topMood.estimated ? ' (по звуку)' : '')].filter(Boolean);
    find('insight').textContent = insights.join('  /  ');
    find('insight').hidden = !insights.length;
    note.textContent = !journal.persistent ? 'Журнал пока не удалось сохранить.'
      : !browsedRows.length ? 'За этот период записей пока нет.'
      : !visible.millis ? 'Здесь нет прослушиваний с такими фильтрами.' : '';
    note.hidden = !note.textContent;
    drawResults();
  }

  function resetResults() {
    limit = pageSize;
    draw();
  }

  function syncOptions() {
    for (const [control, property, placeholder, missing] of [
      [genre, 'genres', 'Все жанры', 'Без жанра'], [mood, 'moods', 'Все настроения', 'Без настроения'],
    ]) {
      const { options, hasEmpty } = styleOptions(browsedRows, property, row => row.styles);
      if (hasEmpty) options.push([unclassifiedStyle, missing]);
      const previous = control.selectedOptions[0];
      if (previous?.value && !options.some(([id]) => id === previous.value)) options.push([previous.value, previous.textContent]);
      selectOptions(control, [['', placeholder], ...options]);
    }
  }

  async function refresh(force = false) {
    if (root.hidden || (!force && (refreshAt > Date.now() - 8000 || lastRevision === journal.revision
        || results.contains(document.activeElement)))) return;
    refreshAt = Date.now();
    const revision = journal.revision;
    const id = ++requestId;
    const dateMode = period.value === 'date';
    const today = new Date();
    day.max = journalDay(today);
    let first, last;
    if (dateMode) first = last = day.value || day.max;
    else if (period.value !== 'all') {
      today.setDate(today.getDate() - (Number(period.value) - 1));
      first = journalDay(today);
    }
    try {
      const rows = await journal.read(first, last);
      if (id !== requestId || root.hidden) return;
      browsedRows = rows.map(describe);
      lastRevision = revision;
      loaded = true;
      if (document.activeElement !== mark) mark.value = journal.activity;
      syncOptions();
      draw();
    } catch (error) {
      if (id !== requestId) return;
      note.textContent = 'Не удалось прочитать журнал прослушивания.';
      note.hidden = false;
      report('Журнал прослушивания', error);
    }
  }

  function changePeriod() {
    const dateMode = period.value === 'date';
    day.parentElement.hidden = !dateMode;
    weekday.parentElement.hidden = dateMode;
    if (dateMode && !day.value) day.value = journalDay(new Date());
    selectedHour = null;
    limit = pageSize;
    void refresh(true);
  }
  period.onchange = day.onchange = changePeriod;
  genre.onchange = mood.onchange = weekday.onchange = activity.onchange = resetResults;
  for (const control of modes) control.onclick = () => {
    mode = control.dataset.journalView;
    for (const other of modes) other.setAttribute('aria-pressed', String(other === control));
    resetResults();
  };
  more.onclick = () => {
    limit += pageSize;
    drawResults();
  };
  return { refresh };
}
