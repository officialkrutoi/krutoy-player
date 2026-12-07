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
      try { await saveBeforeExit(); } catch (error) { console.warn(error); }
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
