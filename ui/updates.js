const releasePage = 'https://github.com/officialkrutoi/krutoy-player/releases/latest';
const releaseApi = 'https://api.github.com/repos/officialkrutoi/krutoy-player/releases/latest';

function stableVersion(tag) {
  if (typeof tag !== 'string' || !/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(tag)) return null;
  const label = tag.replace(/^v/u, '');
  const parts = label.split('.').map(Number);
  return parts.every(Number.isSafeInteger) ? { label, parts } : null;
}

export function displayPlayerVersion(version) {
  return version.replace(/-dev\.(\d+)$/u, '.$1').replace(/^(\d+\.\d+)\.0$/u, '$1');
}

export function setupUpdateCheck(appVersion, native) {
  const trigger = document.getElementById('check-updates');
  const label = trigger.querySelector('.update-button-label');
  const original = label.textContent;
  let busy = false;
  let openRelease = false;
  let resetTimer;

  function show(text, hint = text, reset = false) {
    label.textContent = text;
    trigger.title = hint;
    if (reset) resetTimer = setTimeout(() => show(original), 5000);
  }

  trigger.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    clearTimeout(resetTimer);
    const opening = openRelease;
    try {
      if (opening) {
        openRelease = false;
        trigger.removeAttribute('data-update-available');
        if (native) await native.core.invoke('open_player_releases');
        else window.open(releasePage, '_blank', 'noopener,noreferrer');
        show(original);
        return;
      }

      show('Проверяю…');
      trigger.setAttribute('aria-busy', 'true');
      const current = stableVersion((await appVersion)?.replace(/-dev\.\d+$/u, ''));
      const response = await fetch(releaseApi, {
        headers: { Accept: 'application/vnd.github+json' },
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('GitHub release unavailable');
      const release = await response.json();
      const latest = stableVersion(release.tag_name);
      if (!latest || release.prerelease || release.draft) throw new Error('Invalid release');
      const different = current ? latest.parts.findIndex((part, index) => part !== current.parts[index]) : -1;
      if (current && (different < 0 || latest.parts[different] < current.parts[different])) {
        show('Последняя версия', 'Последний релиз GitHub — ' + latest.label, true);
        return;
      }
      openRelease = true;
      trigger.toggleAttribute('data-update-available', true);
      show('Скачать ' + latest.label, 'Открыть релиз ' + latest.label + ' на GitHub');
    } catch {
      show(opening ? 'Ошибка открытия' : 'Ошибка проверки', 'Нажми, чтобы попробовать ещё раз', true);
    } finally {
      busy = false;
      trigger.removeAttribute('aria-busy');
    }
  });
}
