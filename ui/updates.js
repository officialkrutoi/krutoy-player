const releasePage = 'https://github.com/officialkrutoi/krutoy-player/releases/latest';
const releaseApi = 'https://api.github.com/repos/officialkrutoi/krutoy-player/releases/latest';

function stableVersion(tag) {
  if (typeof tag !== 'string' || !/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(tag)) return null;
  const label = tag.replace(/^v/u, '');
  const parts = label.split('.').map(Number);
  return parts.every(Number.isSafeInteger) ? { label, parts } : null;
}

export function setupUpdateCheck(appVersion, native) {
  const trigger = document.getElementById('check-updates');
  const dialog = document.getElementById('update-dialog');
  const status = document.getElementById('update-status');
  const openRelease = document.getElementById('open-update-release');
  let request;

  trigger.addEventListener('click', async () => {
    request?.abort();
    const check = new AbortController();
    request = check;
    status.textContent = 'Проверяю обновления…';
    openRelease.hidden = true;
    dialog.showModal();
    try {
      const current = stableVersion(await appVersion);
      const response = await fetch(releaseApi, {
        headers: { Accept: 'application/vnd.github+json' },
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.any([check.signal, AbortSignal.timeout(10000)]),
      });
      if (!response.ok) throw new Error('GitHub release unavailable');
      const release = await response.json();
      const latest = stableVersion(release.tag_name);
      if (!latest || release.prerelease || release.draft) throw new Error('Invalid release');
      if (check.signal.aborted) return;

      const different = current ? latest.parts.findIndex((part, index) => part !== current.parts[index]) : -1;
      const update = different >= 0 && latest.parts[different] > current.parts[different];
      status.textContent = update
        ? `Доступна версия ${latest.label}. Сейчас установлена ${current.label}.`
        : current?.label === latest.label
          ? `Установлена последняя версия ${current.label}.`
          : `Последний релиз GitHub — ${latest.label}.${current ? ' Сейчас установлена ' + current.label + '.' : ''}`;
      openRelease.textContent = update ? 'Скачать на GitHub' : 'Открыть GitHub';
      openRelease.hidden = current?.label === latest.label;
    } catch {
      if (check.signal.aborted) return;
      status.textContent = 'Не удалось проверить обновления. Попробуй ещё раз или открой GitHub.';
      openRelease.textContent = 'Открыть GitHub';
      openRelease.hidden = false;
    }
  });

  dialog.addEventListener('close', () => request?.abort());
  openRelease.addEventListener('click', async () => {
    try {
      if (native) await native.core.invoke('open_player_releases');
      else window.open(releasePage, '_blank', 'noopener,noreferrer');
    } catch {
      status.textContent = 'Не удалось открыть GitHub в браузере.';
    }
  });
}
