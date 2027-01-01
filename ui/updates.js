export function displayPlayerVersion(version) {
  return version.replace(/-dev\.(\d+)$/u, '.$1').replace(/^(\d+\.\d+)\.0$/u, '$1');
}

export function setupUpdateCheck(native, saveBeforeExit) {
  const trigger = document.getElementById('check-updates');
  const label = trigger.querySelector('.update-button-label');
  const original = label.textContent;
  let availableVersion;
  let busy = false;
  let resetTimer;

  if (!native) {
    trigger.disabled = true;
    return;
  }
  const invoke = native.core.invoke;

  function show(text, hint = text, reset = false) {
    label.textContent = text;
    trigger.title = hint;
    if (reset) resetTimer = setTimeout(() => show(original), 5000);
  }

  function setBusy(value) {
    busy = trigger.disabled = value;
    if (value) trigger.setAttribute('aria-busy', 'true');
    else trigger.removeAttribute('aria-busy');
  }

  async function check() {
    clearTimeout(resetTimer);
    setBusy(true);
    show('Проверяю…');
    try {
      availableVersion = await invoke('check_player_update');
      trigger.toggleAttribute('data-update-available', Boolean(availableVersion));
      if (availableVersion) {
        show('Обновить до ' + availableVersion, 'Доступна версия ' + availableVersion + '. Нажми, чтобы обновить и перезапустить плеер.');
      } else {
        show('Последняя версия', 'Установлена последняя стабильная версия', true);
      }
    } catch (error) {
      show('Повторить проверку', String(error), true);
    } finally {
      setBusy(false);
    }
  }

  async function update() {
    setBusy(true);
    show('Скачиваю…');
    let restarting = false;
    try {
      const onProgress = new native.core.Channel();
      onProgress.onmessage = event => {
        if (event.phase === 'downloading') show('Скачиваю ' + event.percent + '%');
        else if (event.phase === 'verifying') show('Проверяю файл…');
        else if (event.phase === 'preparing') show('Готовлю обновление…');
      };
      await invoke('prepare_player_update', { onProgress });
      onProgress.onmessage = () => {};
      show('Перезапускаю…');
      if (await saveBeforeExit() === false) {
        throw Error('Не удалось сохранить настройки. Проверь хранилище и повтори обновление.');
      }
      await invoke('apply_player_update');
      restarting = true;
    } catch (error) {
      show('Повторить обновление', String(error));
    } finally {
      if (!restarting) setBusy(false);
    }
  }

  trigger.addEventListener('click', () => {
    if (!busy) void (availableVersion ? update() : check());
  });
  void check();
}

// Key by the exact public version so a development build never shows or consumes a notice.
const releaseNotes = new Map([
  ['0.10.11', { title: "Что нового в 0.10.11", bullets: ["3дшка диска (пока всратая)", "сейв профилей (закрепы настройки и прочие пердушки).", "Свои обложки, аватары и названия треков (вроде уже было же хз).", "cool история поиска.", "выделение играющего трека.", "кста я сделал айфон версию \"https://github.com/officialkrutoi?tab=repositories\""] }],
  ['0.10.10', [
    ['queue', 'Очередь и циклы', [
      ['Альбом или плейлист следующим', 'Зажми Alt и нажми на трек в альбоме или плейлисте. Вся подборка встанет в начало очереди, а текущий трек доиграет.'],
      ['Быстрый цикл', 'Зажми Ctrl и дважды нажми на трек, альбом или плейлист, чтобы добавить его в цикл. Если выделено несколько треков, дважды нажми на один из них.'],
      ['Повтор по выбору', 'Выдели треки и выбери «Добавить в цикл». Можно повторять и всю очередь, в том числе в комнате с друзьями.'],
      ['Новый порядок на каждом круге', 'При перемешивании треки каждый раз звучат в другой последовательности. После перезапуска плеер восстанавливает очередь и режим повтора.'],
    ]],
    ['undo', 'Undo и Redo', [
      ['Ctrl+Z и Ctrl+Shift+Z', 'Отменяй и повторяй изменения в своей очереди, плейлистах, закреплениях и тегах. Плеер помнит до 50 действий за сеанс.'],
      ['Корзина Windows', 'Файл можно отправить в корзину прямо из меню трека. Если удалил его по ошибке, нажми Ctrl+Z в том же сеансе.'],
    ]],
    ['text', 'Треки и плейлисты', [
      ['Редактор трека', 'Исправь название и исполнителя, замени обложку и проверь результат перед сохранением.'],
      ['Меньше неизвестных исполнителей', 'Если теги пустые, плеер ищет подсказки в имени файла и других записях медиатеки. Сами файлы при этом не меняются.'],
      ['Быстрый доступ к плейлистам', 'Добавляй треки из нижней панели, очереди, истории и блока «Сейчас играет». В истории можно нажать на название трека или имя исполнителя.'],
    ]],
    ['coverGrid', 'Обложки и управление', [
      ['Два вида «Сейчас играет»', 'Разверни обложку прямо в очереди или оставь компактную строку. В настройках внешнего вида можно включить разворачивание при наведении.'],
    ]],
    ['sliders', 'Настройки и поиск', [
      ['Возвращайся к последней настройке', 'Окно запоминает раздел и прокрутку.'],
      ['Поиск горячих клавиш', 'В разделе «Клавиши» ищи по действию или сочетанию.'],
      ['Ctrl и Alt', 'В разделе «Клавиши → Очередь и циклы» можно поменять действия Ctrl и Alt местами или отключить любое из них.'],
    ]],
  ]],
]);

export function setupReleaseNotes(version, preferences, icon) {
  const notes = releaseNotes.get(version);
  if (!notes) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'release-notes';
  dialog.setAttribute('aria-labelledby', 'release-notes-title');
  dialog.innerHTML = `
    <form method="dialog">
      <header class="settings-head">
        <h2 id="release-notes-title">${Array.isArray(notes) ? 'Что нового' : notes.title}</h2>
        ${Array.isArray(notes) ? `<span>Крутой Player ${version}</span>` : ''}
        <button class="icon-button" aria-label="Закрыть">${icon('close')}</button>
      </header>
      <div class="release-body" tabindex="0" role="region" aria-label="Изменения в этой версии">
        ${Array.isArray(notes) ? notes.map(([symbol, title, entries]) => `
          <section>
            <h3>${icon(symbol)}${title}</h3>
            ${entries.map(([label, detail]) => `<p><strong>${label}.</strong> ${detail}</p>`).join('')}
          </section>
        `).join('') : `<ul class="release-bullets">${notes.bullets.map(text => `<li>${text.replace('https://github.com/officialkrutoi?tab=repositories', '<a class="release-repositories-link" href="https://github.com/officialkrutoi?tab=repositories" target="_blank" rel="noopener noreferrer">https://github.com/officialkrutoi?tab=repositories</a>')}</li>`).join('')}</ul>`}
      </div>
      <footer><button class="shortcut-key" type="button" id="more-release-notes">Читать дальше ${icon('down')}</button><button class="accent-button" autofocus>Понятно</button></footer>
    </form>`;
  document.body.append(dialog);
  dialog.querySelector('.release-repositories-link')?.addEventListener('click', event => {
    if (!window.__TAURI__) return;
    event.preventDefault();
    void window.__TAURI__.core.invoke('open_project_repositories').catch(error => console.warn(error));
  });
  const body = dialog.querySelector('.release-body');
  const more = dialog.querySelector('#more-release-notes');
  const updateMore = () => { more.hidden = body.scrollHeight - body.scrollTop <= body.clientHeight + 1; };
  more.onclick = () => body.scrollBy({ top: Math.max(1, body.clientHeight - 36) });
  body.addEventListener('scroll', updateMore);
  new ResizeObserver(updateMore).observe(body);
  const review = document.createElement('button');
  review.type = 'button';
  review.id = 'show-release-notes';
  review.className = 'profile-folder';
  review.innerHTML = icon('journal') + '<strong>Что нового в версии ' + version + '</strong>';
  review.onclick = () => {
    dialog.showModal();
    body.scrollTop = 0;
  };
  document.querySelector('#profile-settings .settings-section-content').append(review);

  const key = 'release-notes-seen-' + version + '-2';
  if (preferences.getItem(key)) return;
  function showWhenFree() {
    const other = document.querySelector('dialog:modal');
    if (other) {
      other.addEventListener('close', showWhenFree, { once: true });
      return;
    }
    dialog.showModal();
    preferences.setItem(key, '1');
  }
  showWhenFree();
}
