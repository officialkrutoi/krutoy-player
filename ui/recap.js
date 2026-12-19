import { availableRecapYear, firstRecapYear } from './recap-data.js';
import { recapStory } from './recap-story.js';
import { element, renderRecapScene } from './recap-scenes.js';

const leadSeconds = 2;
const analysisWait = 700;
const revealDeadline = 4150;

export function setupYearlyRecap({ developer, getReport, savePlaylist, openPlaylist, assets, silencePlayer, getVolume, comparison, canShare, shareMinutes }) {
  const byId = id => document.getElementById(id);
  const launch = byId('open-recap');
  const dialog = byId('recap-dialog');
  const content = byId('recap-content');
  const progress = byId('recap-progress');
  const previous = byId('recap-previous');
  const next = byId('recap-next');
  const pause = byId('recap-pause');
  const sound = byId('recap-sound');
  const media = byId('recap-audio');
  const picture = byId('recap-picture');
  const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
  const motion = () => document.documentElement.dataset.motion === 'on' && !motionPreference.matches;
  let dev = false;
  let story, scene, restore, index, frame, lastTime, elapsed, paused, renderedPlaylist, report;
  let current, pictureEntry, touch, soundOn, recapVolume;
  let beatElapsed, beatProgress, beatAt, analysisTimer, clock;
  const converted = new Map(), stills = new Map(), accents = new Map(), cueCounts = new Map();
  let activeAnalyses = 0, artRevision = 0, request = 0;

  function previewYear() {
    const year = new Date().getFullYear();
    return dev && year >= firstRecapYear ? year : null;
  }

  function refreshLaunch() {
    const publicYear = availableRecapYear();
    const preview = previewYear();
    const year = preview || publicYear;
    launch.hidden = !year;
    if (year) {
      launch.textContent = 'Просмотр рекапа';
      launch.title = 'Годовой рекап ' + year;
    }
    clearTimeout(clock);
    const date = new Date();
    const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
    clock = setTimeout(refreshLaunch, Math.min(60000, tomorrow - date + 5));
  }

  void developer.then(value => { dev = value; refreshLaunch(); });
  refreshLaunch();
  window.addEventListener('focus', refreshLaunch);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshLaunch();
    lastTime = undefined;
    syncMedia();
    schedule();
  });

  function image(id, url) {
    const target = byId(id);
    if (url) target.src = url;
    else target.removeAttribute('src');
    target.hidden = !url;
  }
  for (const id of ['recap-background', 'recap-song-cover']) {
    byId(id).addEventListener('error', event => { event.target.hidden = true; });
  }

  function stillFor(entry) {
    if (!entry.still || !entry.source) return Promise.resolve(null);
    if (!stills.has(entry.source)) stills.set(entry.source, entry.still().catch(() => null));
    return stills.get(entry.source);
  }

  function backdrop(item, full = false) {
    const revision = ++artRevision;
    const entry = assets(item);
    dialog.dataset.backdrop = full ? 'full' : 'soft';
    image('recap-background', item?.art || entry.art);
    if (full && entry.still) {
      void stillFor(entry).then(url => {
        if (url && dialog.open && revision === artRevision) image('recap-background', url);
      });
    }
  }

  function accentsFor(entry) {
    if (!entry.source || !entry.accents) return Promise.resolve([]);
    if (accents.has(entry.source)) return accents.get(entry.source);
    if (activeAnalyses >= 2) return Promise.resolve([]);
    activeAnalyses++;
    const pending = entry.accents().then(value => Array.isArray(value) ? value.filter(time => Number.isFinite(time) && time >= leadSeconds) : [])
      .catch(() => [])
      .finally(() => { activeAnalyses--; });
    accents.set(entry.source, pending);
    return pending;
  }

  function renderSound() {
    const enabled = soundOn && recapVolume > 0;
    sound.setAttribute('aria-pressed', String(enabled));
    const label = 'Громкость рекапа · ' + Math.round(recapVolume * 100) + '%';
    sound.setAttribute('aria-label', label);
    sound.title = label;
    media.muted = !enabled;
    media.volume = recapVolume;
  }

  function syncMedia() {
    if (!dialog.open || document.hidden || paused) {
      media.pause();
      picture.pause();
      return;
    }
    if (current?.offset != null && media.paused && !media.ended && media.getAttribute('src')) {
      const expected = current;
      void media.play().catch(error => {
        if (error.name !== 'NotAllowedError' || !dialog.open || expected !== current || media.muted) return;
        soundOn = false;
        renderSound();
        void media.play().catch(() => {});
      });
    }
    if (pictureEntry && picture.paused && !picture.ended) void picture.play().catch(() => {});
  }

  function positionSoundtrack() {
    const state = current;
    if (!state?.positions || state.positioned || media.readyState < 1) return;
    const duration = media.duration;
    if (!(duration > 0)) return;
    const available = state.positions.filter(time => time < duration - .2);
    const count = cueCounts.get(state.entry.source) || 0;
    const accent = available[count % available.length];
    const fallback = duration > 18 ? Math.min(duration * .28, 55, duration - 13) : 0;
    state.offset = accent == null ? fallback : accent - leadSeconds;
    state.accent = accent ?? Math.min(duration - .04, state.offset + leadSeconds);
    state.positioned = true;
    if (available.length) cueCounts.set(state.entry.source, count + 1);
    if (Math.abs(media.currentTime - state.offset) > .015) media.currentTime = state.offset;
    syncMedia();
  }

  function renderSoundtrack() {
    const track = current?.track;
    const hidden = current?.conceal;
    byId('recap-soundtrack').dataset.available = String(Boolean(current?.entry.source));
    image('recap-song-cover', hidden ? null : current?.entry.art);
    const title = byId('recap-song-title');
    const artist = byId('recap-song-artist');
    title.title = title.textContent = hidden ? 'Фрагмент рекапа' : track?.title || '';
    artist.title = artist.textContent = hidden ? '' : track?.artist || '';
    sound.disabled = !current?.entry.source;
  }

  function clearPicture() {
    pictureEntry = undefined;
    picture.pause();
    picture.hidden = true;
    if (picture.hasAttribute('src')) {
      picture.removeAttribute('src');
      picture.load();
    }
  }

  function cue(track, conceal = false) {
    clearTimeout(analysisTimer);
    clearPicture();
    media.pause();
    media.hidden = true;
    const entry = assets(track);
    const state = current = { track, entry, conceal };
    beatElapsed = beatProgress = 0;
    lastTime = undefined;
    beatAt = undefined;
    delete dialog.dataset.beat;
    renderSoundtrack();
    if (!entry.source) {
      if (media.hasAttribute('src')) {
        media.removeAttribute('src');
        media.load();
      }
      schedule();
      return;
    }
    const source = converted.get(entry.source) || entry.source;
    if (media.getAttribute('src') !== source) {
      media.src = source;
      media.load();
    }
    function ready(positions) {
      if (current !== state || state.positions) return;
      clearTimeout(analysisTimer);
      state.positions = positions;
      positionSoundtrack();
    }
    analysisTimer = setTimeout(() => ready([]), analysisWait);
    void accentsFor(entry).then(ready);
    schedule();
  }

  function revealPicture(track) {
    if (current) current.conceal = false;
    renderSoundtrack();
    if (!track?.video) return;
    const entry = assets(track);
    if (!entry.source) return;
    if (current?.entry.source === entry.source) {
      current.showVideo = true;
      syncPicture();
    } else {
      pictureEntry = entry;
      picture.src = converted.get(entry.source) || entry.source;
      syncMedia();
    }
  }

  function syncPicture() {
    media.hidden = !(current?.showVideo && media.videoWidth && media.readyState >= 2 && !media.error);
    picture.hidden = !(pictureEntry && picture.videoWidth && picture.readyState >= 2 && !picture.error);
  }

  async function restoreMedia(element, entry, stillCurrent) {
    if (!dialog.open || !entry?.convert || element.getAttribute('src') === converted.get(entry.source)) return;
    const source = await entry.convert().catch(() => null);
    if (source) converted.set(entry.source, source);
    if (!source || !dialog.open || !stillCurrent()) return;
    element.src = source;
    element.load();
    syncMedia();
  }
  media.addEventListener('loadedmetadata', positionSoundtrack);
  for (const view of [media, picture]) {
    view.addEventListener('loadeddata', syncPicture);
    view.addEventListener('emptied', syncPicture);
  }
  media.addEventListener('error', () => {
    syncPicture();
    const state = current;
    if (!state || state.retried) return;
    state.retried = true;
    state.positioned = false;
    state.offset = null;
    void restoreMedia(media, state.entry, () => state === current);
  });
  picture.addEventListener('error', () => {
    syncPicture();
    const entry = pictureEntry;
    void restoreMedia(picture, entry, () => entry === pictureEntry);
  });

  function beat() {
    if (beatElapsed >= revealDeadline) return 1;
    if (!current?.entry.source || media.error) return Math.min(1, beatElapsed / 2000);
    if (current.offset == null || media.seeking || media.readyState < 2) return Math.min(.78, beatElapsed / 2500);
    const run = current.accent - current.offset;
    if (media.ended || run <= 0) return 1;
    return Math.max(0, Math.min(1, (media.currentTime - current.offset) / run));
  }

  function setProgress(value) {
    progress.children[index]?.style.setProperty('--recap-progress', String(value));
  }

  function show() {
    const page = story[index];
    scene = undefined;
    elapsed = 0;
    lastTime = undefined;
    dialog.dataset.story = page.chapter;
    dialog.dataset.scene = page.kind;
    for (const [i, segment] of [...progress.children].entries()) {
      segment.dataset.progress = i < index ? 'done' : i === index ? 'active' : 'upcoming';
    }
    setProgress(index === story.length - 1 ? 1 : 0);
    backdrop(null);
    scene = renderRecapScene(page, {
      report, assets, backdrop, cue, revealPicture, motion, comparison, canShare, shareMinutes, progress: setProgress,
      thumbnail: track => stillFor(assets(track)),
      prepare(track) { void accentsFor(assets(track)); },
      getPlaylist() {
        if (renderedPlaylist === undefined) renderedPlaylist = savePlaylist(report.year, report.playbackTracks, report.preview);
        return renderedPlaylist;
      },
      openPlaylist(id) { dialog.close(); openPlaylist(id); },
    });
    content.replaceChildren(scene.surface);
    scene.update?.(0, 0, null);
    previous.disabled = !index;
    next.disabled = index === story.length - 1;
    pause.disabled = false;
    progress.setAttribute('aria-label', 'Слайд ' + (index + 1) + ' из ' + story.length);
    void accentsFor(assets(story[index + 1]?.song));
    schedule();
  }

  function move(delta, wholePage = false) {
    if (!story) return;
    if (!wholePage && (delta > 0 ? scene.next?.() : scene.previous?.())) return;
    const position = index + delta;
    if (position < 0 || position >= story.length) return;
    index = position;
    show();
  }

  function schedule() {
    if (!frame && dialog.open && scene && (scene.duration || beatAt == null) && !paused && !document.hidden) {
      frame = requestAnimationFrame(tick);
    }
  }

  function tick(time) {
    frame = undefined;
    if (!dialog.open || document.hidden || paused || !scene) return;
    const delta = lastTime == null ? 0 : time - lastTime;
    lastTime = time;
    elapsed += delta;
    beatElapsed += delta;
    beatProgress = Math.max(beatProgress, beat());
    if (beatAt == null && beatProgress >= 1) {
      beatAt = elapsed;
      dialog.dataset.beat = '';
    }
    scene.update?.(elapsed, beatProgress, beatAt == null ? null : elapsed - beatAt);
    if (scene.duration) {
      if (elapsed >= scene.duration) move(1, true);
      else setProgress(elapsed / scene.duration);
    }
    schedule();
  }

  function togglePause() {
    if (!story) return;
    paused = !paused;
    lastTime = undefined;
    dialog.dataset.paused = String(paused);
    pause.setAttribute('aria-pressed', String(paused));
    pause.setAttribute('aria-label', paused ? 'Продолжить историю' : 'Приостановить историю');
    pause.children[0].hidden = paused;
    pause.children[1].hidden = !paused;
    syncMedia();
    schedule();
  }

  launch.addEventListener('click', async () => {
    const publicYear = availableRecapYear();
    const year = previewYear() || publicYear;
    const preview = year !== publicYear;
    if (!year || dialog.open) return;
    byId('stats-dialog').close();
    byId('settings-dialog').close();
    const token = ++request;
    index = 0;
    story = scene = renderedPlaylist = undefined;
    paused = false;
    cueCounts.clear();
    recapVolume = Math.max(0, Math.min(1, Number(getVolume()) || 0));
    soundOn = recapVolume > 0;
    renderSound();
    dialog.dataset.paused = 'false';
    delete dialog.dataset.story;
    delete dialog.dataset.scene;
    pause.setAttribute('aria-pressed', 'false');
    pause.setAttribute('aria-label', 'Приостановить историю');
    pause.children[0].hidden = false;
    pause.children[1].hidden = true;
    byId('recap-year').textContent = 'Рекап ' + year + (preview ? ' · предпросмотр' : '');
    const heading = element('h2', '', 'Собираю рекап…');
    heading.id = 'recap-heading';
    content.replaceChildren(heading);
    progress.replaceChildren();
    previous.disabled = next.disabled = pause.disabled = sound.disabled = true;
    dialog.showModal();
    try {
      report = { ...await getReport(year), preview };
      if (token !== request || !dialog.open) return;
      restore = silencePlayer();
      story = recapStory(report);
      progress.replaceChildren(...story.map(() => element('span')));
      show();
    } catch (error) {
      if (token !== request || !dialog.open) return;
      content.querySelector('#recap-heading').textContent = 'Не удалось открыть рекап';
      console.warn('Годовой рекап', error);
    }
  });

  previous.onclick = () => move(-1);
  next.onclick = () => move(1);
  pause.onclick = togglePause;
  sound.onclick = () => {
    soundOn = !soundOn;
    if (soundOn && recapVolume === 0) recapVolume = .35;
    renderSound();
    syncMedia();
  };
  dialog.addEventListener('wheel', event => {
    if (!event.deltaY) return;
    event.preventDefault();
    event.stopPropagation();
    const percent = Math.round(recapVolume * 100);
    recapVolume = Math.max(0, Math.min(100, percent - Math.sign(event.deltaY) * (event.ctrlKey ? 1 : 5))) / 100;
    soundOn = recapVolume > 0;
    renderSound();
    syncMedia();
  }, { passive: false });
  byId('recap-close').onclick = () => dialog.close();
  content.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') touch = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  content.addEventListener('pointerup', event => {
    if (touch?.id !== event.pointerId) return;
    const x = event.clientX - touch.x;
    const y = event.clientY - touch.y;
    if (Math.abs(x) > 52 && Math.abs(x) > Math.abs(y)) move(x < 0 ? 1 : -1);
    touch = undefined;
  });
  content.addEventListener('pointercancel', () => { touch = undefined; });
  dialog.addEventListener('keydown', event => {
    const plain = !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
    if (plain && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      move(event.key === 'ArrowRight' ? 1 : -1);
    } else if (event.key === ' ' && !event.target.closest('button')) {
      event.preventDefault();
      togglePause();
    }
  });
  dialog.addEventListener('close', () => {
    ++request;
    cancelAnimationFrame(frame);
    frame = undefined;
    backdrop(null);
    cue();
    restore?.();
    restore = story = scene = undefined;
    launch.focus({ preventScroll: true });
  });
  return {
    navigate(direction) {
      if (!dialog.open) return false;
      move(direction, true);
      return true;
    },
    refreshComparison() { scene?.refreshComparison?.(); },
  };
}
