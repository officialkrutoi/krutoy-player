import { animateTrackChange, animateScale } from './motion.js';
import { queueTrackKey, reorderQueueRow } from './pointer-reorder.js';
export function setupListeningRoom({ pauseLocal, getPlayback, getVolume, openQueue, onQueueChange, onTransportChange, onProposals, onHostEnd, previewCover, onRoomTrack, onRoomStatus, getNickname, getProfileKey, downloadTrack, contextMenu, queueSelection, openTrack, queueTrackLinks, applyQueueEdit, queueNotice, discordBroadcast, getDiscordOutput, getDiscordUser, onDiscordOutput, localPreviousTrack, playGuestHistory }) {
  const byId = id => document.getElementById('room-' + id);
  const dialog = byId('dialog');
  const audio = byId('audio');
  const preview = byId('preview');
  const controls = byId('controls');
  const capacityInput = byId('capacity');
  const liveCapacity = byId('live-capacity');
  const capacityRow = byId('live-capacity-row');
  const applyCapacity = byId('apply-capacity');
  const capacityStatus = byId('capacity-status');
  const copyInvite = byId('copy');
  let capacityDraft = false;
  let session;
  const discordRequests = byId('discord-requests');
  const inviteStatus = byId('discord-invite-status');
  const pendingDiscord = new Map();
  let timer;
  let copyTimer;
  let gate;
  const show = message => { byId('status').textContent = message; };
  const syncVolume = () => { audio.volume = getVolume(); };
  const relayCommand = command => window.__TAURI__.core.invoke(command);

  async function request(base, path, options = {}) {
    const response = await fetch(base + '/rooms' + path, { signal: AbortSignal.timeout(12000), ...options });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      const error = Error(failure.error || 'Ошибка подключения: ' + response.status);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  function call(who, path = '', body) {
    return request(who.base, '/' + who.code + path, {
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + who.key, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    });
  }
  function asset(who, kind, id) {
    return who.base + '/rooms/' + who.code + '/' + kind + '/' + id + '?access=' + who.key;
  }

  const downloads = new Map();
  let retainedDownload;
  let queueContent;

  function updateDownloadBadges() {
    if (!queueContent || queueContent.hidden) return;
    for (const art of queueContent.querySelectorAll('[data-room-download], [data-room-transfer]')) {
      const proposal = art.dataset.roomTransfer;
      const transfer = session?.transfers?.get(proposal)?.transfer;
      const own = session?.ownSources?.has(proposal);
      const entry = transfer || (own || art.hasAttribute('data-room-local-file') ? { state: 'ready' } : downloads.get(art.dataset.roomDownload));
      let badge = art.querySelector('.room-download-badge');
      if (!badge) { badge = el('span', 'room-download-badge'); art.append(badge); }
      const state = entry?.state || 'pending';
      art.closest('.queue-row')?.classList.toggle('room-download-loading', state === 'loading' || state === 'pending');
      if (badge.dataset.state === state && badge.dataset.percent === String(entry?.percent ?? '')) continue;
      badge.dataset.state = state;
      badge.dataset.percent = String(entry?.percent ?? '');
      badge.style.setProperty('--transfer-progress', (entry?.percent || 0) + '%');
      badge.textContent = state === 'ready' ? '✓' : state === 'error' || state === 'stream' ? '!' : '';
      badge.title = {
        pending: 'Ожидает загрузки',
        loading: (own ? 'Отправляется' : 'Загружается') + (entry?.percent == null ? '' : ' · ' + entry.percent + '%'),
        ready: 'Загружен', error: 'Передача не удалась', stream: 'Будет загружаться при воспроизведении',
      }[state];
      badge.setAttribute('aria-label', badge.title);
      badge.setAttribute('role', 'img');
    }
  }

  function startDownload() {
    if ([...downloads.values()].some(entry => entry.state === 'loading')) return;
    const next = [...downloads].find(([, entry]) => entry.state === 'pending');
    if (!next) return;
    const [url, entry] = next;
    const native = window.__TAURI__;
    if (!native) {
      entry.state = 'stream';
      updateDownloadBadges();
      return;
    }
    entry.state = 'loading';
    updateDownloadBadges();
    void fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10000) }).then(response => {
      if (response.ok) entry.total = Number(response.headers.get('Content-Length'));
    }).catch(() => {});
    void native.core.invoke('buffer_room_track', { url, id: entry.id, extension: entry.extension }).then(path => {
      if (downloads.get(url) !== entry) {
        void native.core.invoke('discard_room_buffer', { id: entry.id }).catch(() => {});
        return;
      }
      entry.path = path;
      entry.state = 'ready';
    }, () => { entry.state = 'stream'; }).finally(() => {
      if (downloads.get(url) !== entry) return;
      updateDownloadBadges();
      startDownload();
    });
  }

  window.__TAURI__?.event?.listen('room-buffer-progress', ({ payload }) => {
    const entry = [...downloads.values()].find(item => item.id === payload.id);
    if (!entry || !entry.total) return;
    const percent = Math.min(99, Math.floor(100 * payload.bytes / entry.total));
    if (entry.percent !== percent) { entry.percent = percent; updateDownloadBadges(); }
  }).catch(() => {});

  function prepareDownloads(items) {
    const wanted = new Map(items.filter(item => item.url && item.extension).slice(0, 2).map(item => [item.url, item]));
    for (const [url, entry] of downloads) {
      if (wanted.has(url) || (url === retainedDownload && entry.state === 'ready')) continue;
      downloads.delete(url);
      void window.__TAURI__?.core.invoke('discard_room_buffer', { id: entry.id }).catch(() => {});
    }
    for (const { url, extension } of wanted.values()) {
      if (!downloads.has(url)) downloads.set(url, { state: 'pending', id: crypto.randomUUID(), extension });
    }
    startDownload();
    updateDownloadBadges();
  }

  function playbackSource(url) {
    const path = downloads.get(url)?.path;
    retainedDownload = path ? url : undefined;
    return path ? window.__TAURI__.core.convertFileSrc(path) : url;
  }
  function discardCurrentFile(who) {
    if (who?.currentFile) void window.__TAURI__?.core.invoke('discard_room_buffer', { id: who.currentFile.id }).catch(() => {});
    if (who) who.currentFile = undefined;
  }
  async function localPlaybackFile(who, track) {
    const url = asset(who, 'audio', track.id);
    const local = who.ownSources.get(track.proposal) || downloads.get(url)?.path;
    if (local) return local;
    if (!who.currentFile) {
      const id = crypto.randomUUID();
      const file = { id };
      who.currentFile = file;
      file.promise = window.__TAURI__.core.invoke('buffer_room_track', { id, url, extension: track.extension }).then(path => {
        if (who.currentFile !== file || who.current !== track.id) {
          void window.__TAURI__.core.invoke('discard_room_buffer', { id }).catch(() => {});
          return undefined;
        }
        return path;
      });
    }
    return who.currentFile.promise;
  }
  async function repairPlayback(who = session, track = who?.snapshot?.tracks.find(item => item.id === who.current)) {
    if (!track?.playable || who.host || who.compatibleAttempt === track.id || !window.__TAURI__) return;
    who.compatibleAttempt = track.id;
    who.compatiblePending = true;
    try {
      const source = await localPlaybackFile(who, track);
      if (!source || session !== who || who.current !== track.id) return;
      const path = await window.__TAURI__.core.invoke('prepare_compatible_media', { path: source, video: track.video });
      if (session !== who || who.current !== track.id) return;
      who.compatiblePath = path;
      audio.src = window.__TAURI__.core.convertFileSrc(path);
      audio.load();
    } catch {
      if (session === who && who.current === track.id) show('Не удалось воспроизвести файл.');
    } finally {
      if (session === who && who.current === track.id) who.compatiblePending = false;
    }
  }

  function markDownload(art, url, proposal, localFile = false) {
    if (url) art.dataset.roomDownload = url;
    if (proposal) art.dataset.roomTransfer = proposal;
    if (localFile) art.dataset.roomLocalFile = '';
  }

  function guestTracks(who) {
    const tracks = [...(who.snapshot?.tracks || [])];
    for (const track of who.offered?.values() || []) {
      if (tracks.some(item => item.proposal === track.proposal)) continue;
      const position = tracks.findIndex(item => item.id === track.before);
      tracks.splice(position < 0 ? tracks.length : position, 0, track);
    }
    return tracks;
  }

  async function suggest(track) {
    const who = session;
    if (!who || who.host) throw Error('Сначала подключись к комнате.');
    if (who.snapshot && !who.snapshot.supportsFileTransfers) throw Error('Ведущему нужно обновить плеер.');
    if (!canControl()) throw Error('Ведущий отключил добавление треков.');
    const native = window.__TAURI__;
    const ext = /\.[^./\\\\]+$/.exec(track.path)?.[0].toLowerCase() || '';
    const initialId = crypto.randomUUID();
    const optimistic = { ...track, id: initialId, proposal: initialId, extension: ext, playable: false,
      optimistic: true, cover: Boolean(track.coverUrl || track.thumb), transfer: { state: 'loading', percent: 0 } };
    who.ownSources.set(initialId, track.path);
    if (!track.batch) who.offered.set(initialId, optimistic);
    who.transfers.set(initialId, optimistic);
    onQueueChange();
    const sizeOf = path => native.core.invoke('room_file_size', { path });
    let size, cover, offer;
    try {
      const [mediaSize, coverSize] = await Promise.all([
        sizeOf(track.path),
        track.coverPath ? sizeOf(track.coverPath).catch(() => 0) : 0,
      ]);
      if (session !== who) throw Error('Комната закрыта.');
      size = mediaSize;
      cover = coverSize ? { size: coverSize, mime: track.coverMime } : undefined;
      offer = await call(who, '/offer', {
        title: track.title, artist: track.artist, album: track.album, albumArtist: track.albumArtist,
        duration: track.duration, before: track.before, previous: track.previous, forLoop: Boolean(track.batch),
        ext, size, cover, thumb: track.thumb,
      });
      if (session !== who) throw Error('Комната закрыта.');
      who.ownSources.set(offer.id, track.path);
      if (offer.approved && !track.batch && !who.snapshot?.tracks.some(item => item.proposal === offer.id)) {
        const pending = { ...optimistic, id: offer.id, proposal: offer.id };
        who.offered.set(offer.id, pending);
        who.transfers.set(offer.id, pending);
      }
    } finally {
      who.ownSources.delete(initialId);
      who.offered.delete(initialId);
      who.transfers.delete(initialId);
      if (session === who) onQueueChange();
    }
    const { id } = offer;
    async function upload(part, path, total) {
      const pieceSize = 4 * 1024 * 1024;
      let offset = 0;
      while (offset < total && session === who) {
        const length = Math.min(pieceSize, total - offset);
        const body = await native.core.invoke('read_room_piece', { path, offset, length });
        if (session !== who) return;
        const params = new URLSearchParams({ part, offset, length });
        const endpoint = '/' + who.code + '/piece/' + id + '?' + params;
        const options = {
          method: 'POST', headers: { Authorization: 'Bearer ' + who.key, 'Content-Type': 'application/octet-stream' },
          body, signal: who.transferController.signal,
        };
        let receipt;
        for (let attempt = 0; ; attempt++) {
          try { receipt = await request(who.base, endpoint, options); break; }
          catch (error) {
            if (session !== who || attempt >= 2 || (error.status && error.status < 500 && error.status !== 429)) throw error;
            await new Promise(resolve => setTimeout(resolve, 900 * (attempt + 1)));
          }
        }
        const { received } = receipt;
        if (received !== offset + length) throw Error('Не удалось подтвердить передачу файла.');
        offset = received;
      }
    }
    const transfer = who.transferTail = who.transferTail.then(async () => {
      if (session !== who) return;
      if (!cover && !track.thumb && track.makeThumbnail) {
        void track.makeThumbnail().then(thumb => {
          if (thumb && session === who) return call(who, '/preview/' + id, { thumb });
        }).catch(() => {});
      }
      try {
        if (cover) await upload('cover', track.coverPath, cover.size);
        await upload('media', track.path, size);
        return session === who;
      } catch (error) {
        if (session !== who) return;
        void call(who, '/cancel-transfer/' + id, {}).catch(() => {});
        const optimistic = who.offered.get(id);
        if (optimistic) optimistic.transfer = { state: 'error' };
        updateDownloadBadges();
        queueNotice('Не удалось передать «' + track.title + '». ' + (error.message || error));
        return false;
      }
    });
    if (track.batch) {
      if (!offer.approved || !await transfer) throw Error('Не удалось передать треки для цикла.');
      return id;
    }
    if (track.previous) return transfer;
    return offer.approved ? 'Добавлено в очередь комнаты.' : 'Предложение отправлено ведущему.';
  }

  function editSharedQueue(edit) {
    if (!canControl()) return Promise.resolve(false);
    return call(session, '/edit-queue', edit).then(() => true, error => {
      queueNotice(error.message || String(error));
      return false;
    });
  }

  const canLoopFiles = () => Boolean(session?.snapshot?.supportsLoopFiles && canControl());
  async function loopFiles(items, send) {
    const who = session;
    if (!canLoopFiles() || !items.length) return;
    const batch = who.loopBatch = {};
    queueNotice('Загружаю треки для цикла · ' + items.length);
    const files = [];
    for (const track of items) {
      if (session !== who || who.loopBatch !== batch || !canLoopFiles()) return;
      files.push(await send(track, undefined, undefined, batch));
    }
    if (session === who && who.loopBatch === batch) await editSharedQueue({ kind: 'loopFiles', files });
  }

  function showProposals(who, proposals) {
    const list = byId('proposals');
    const accepted = proposals.filter(proposal => proposal.approved).map(proposal => ({
      proposal, roomUrl: asset(who, 'proposal-media', proposal.id),
      roomCover: proposal.cover ? asset(who, 'proposal-cover', proposal.id) : proposal.thumb,
    }));
    if (accepted.length) onProposals(accepted);
    const pending = proposals.filter(item => !item.approved);
    list.hidden = !pending.length;
    if (JSON.stringify(pending) === who.pending) return;
    who.pending = JSON.stringify(pending);
    list.replaceChildren();
    for (const item of pending) {
      const row = el('div', 'room-proposal');
      row.append(el('span', '', item.title));
      for (const [action, label] of [['approve', 'Принять'], ['reject', 'Отклонить']]) {
        const button = el('button', 'shortcut-key', label);
        button.type = 'button';
        button.onclick = async () => {
          for (const control of row.querySelectorAll('button')) control.disabled = true;
          try { await call(who, '/' + action + '/' + item.id, {}); }
          catch (error) {
            if (session === who) show(error.message);
            for (const control of row.querySelectorAll('button')) control.disabled = false;
          }
        };
        row.append(button);
      }
      list.append(row);
    }
  }

  const permissionOptions = { auto: 'Полные права', blocked: 'Без прав' };
  const repeatMode = () => session?.snapshot?.repeatMode || (session?.snapshot?.loopingSelection ? 'all' : 'off');
  const canControl = () => Boolean(session?.host || session?.snapshot?.permission === 'auto');
  function fillPermissions(select, inherited = false) {
    if (inherited) select.add(new Option('Как в комнате', 'default'));
    for (const [value, label] of Object.entries(permissionOptions)) select.add(new Option(label, value));
  }
  fillPermissions(byId('permission'));

  async function editRoom(who, path, body, control, onError = show) {
    control.disabled = true;
    try {
      const snapshot = await call(who, path, body);
      if (session === who) render(who, snapshot);
    } catch (error) {
      if (session === who) {
        who.permissionsSignature = null;
        renderRoomSettings(who, who.snapshot || {});
        onError(error.message);
      }
    } finally {
      if (session === who) control.disabled = false;
    }
  }

  const validCapacity = input => input.validity.valid && Number.isInteger(input.valueAsNumber);
  function showCapacityStatus(message) {
    capacityStatus.textContent = message;
    capacityStatus.hidden = !message;
  }

  function syncCapacity(capacity) {
    if (!capacityDraft) liveCapacity.value = capacity;
    applyCapacity.disabled = liveCapacity.disabled || liveCapacity.valueAsNumber === capacity;
  }

  async function changeCapacity() {
    const who = session;
    if (!who?.host || !who.snapshot || liveCapacity.disabled) return;
    const value = liveCapacity.valueAsNumber;
    showCapacityStatus('');
    if (!validCapacity(liveCapacity)) {
      showCapacityStatus('Введи целое число от 2 до 10.');
      return;
    }
    if (value === who.snapshot.capacity) return;
    applyCapacity.disabled = liveCapacity.disabled = true;
    try {
      const snapshot = await call(who, '/capacity', { capacity: value });
      if (session !== who) return;
      who.capacityRevision++;
      capacityDraft = false;
      render(who, snapshot);
    } catch (error) {
      if (session === who) showCapacityStatus(error.message);
    } finally {
      if (session === who) {
        liveCapacity.disabled = false;
        syncCapacity(who.snapshot.capacity);
      }
    }
  }
  applyCapacity.onclick = changeCapacity;
  liveCapacity.addEventListener('input', () => {
    if (!session?.host) return;
    capacityDraft = true;
    showCapacityStatus('');
    syncCapacity(session.snapshot?.capacity ?? session.capacity);
  });
  liveCapacity.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void changeCapacity();
  });

  function renderRoomSettings(who, snapshot) {
    syncCapacity(snapshot.capacity);
    const participants = snapshot.participants || [];
    const signature = JSON.stringify([snapshot.permission, participants]);
    if (who.permissionsSignature === signature) return;
    who.permissionsSignature = signature;
    const select = byId('permission');
    select.value = snapshot.permission === 'auto' ? 'auto' : 'blocked';
    select.onchange = () => editRoom(who, '/room-permission', { permission: select.value }, select);
    const rows = participants.map(member => {
      const row = el('div', 'room-member');
      const name = member.name || 'Участник ' + member.number;
      const role = el('select', '');
      role.setAttribute('aria-label', 'Права · ' + name);
      fillPermissions(role, true);
      role.value = member.permission === 'review' ? 'blocked' : member.permission || 'default';
      role.onchange = () => editRoom(who, '/member-permission/' + member.id, { permission: role.value }, role);
      const kick = el('button', 'shortcut-key', 'Отключить');
      kick.type = 'button';
      kick.setAttribute('aria-label', 'Отключить · ' + name);
      kick.onclick = () => editRoom(who, '/kick/' + member.id, {}, kick);
      row.append(el('span', '', name), role, kick);
      return row;
    });
    byId('participants').replaceChildren(...(rows.length ? rows : [el('p', '', 'Пока только ты в комнате.')]));
  }

  function updateBuffering() {
    const who = session;
    const snapshot = who?.snapshot;
    const row = document.querySelector('[data-room-current]');
    if (!row) return;
    const loading = who?.host ? Number(snapshot?.buffering) || Math.max(0, snapshot?.waiting ? snapshot.members - snapshot.ready : 0)
      : Number(Boolean(snapshot?.current && snapshot.tracks.some(item => item.id === snapshot.current && item.playable)
        && !audio.error && (who.stalled || audio.readyState < 3)));
    row.classList.toggle('room-buffering', Boolean(loading));
    row.setAttribute('aria-busy', String(Boolean(loading)));
    let status = row.querySelector('.room-buffer-status');
    if (!status) {
      status = el('span', 'room-buffer-status');
      status.setAttribute('role', 'status');
      const spinner = el('span', 'room-spinner');
      spinner.setAttribute('aria-hidden', 'true');
      status.append(spinner, el('span', 'room-buffer-text'));
      row.append(status);
    }
    status.hidden = !loading;
    const label = who?.host ? 'Загрузка у участников: ' + loading : 'Загрузка трека…';
    const text = status.querySelector('.room-buffer-text');
    if (text.textContent !== label) text.textContent = label;
  }

  function render(who, snapshot) {
    const count = snapshot.members + '/' + (snapshot.capacity || 2);
    byId('members').textContent = 'Участники · ' + count;
    byId('open').textContent = snapshot.waiting ? 'Готовы · ' + snapshot.ready + '/' + snapshot.members : 'Комната · ' + count;
    who.snapshot = snapshot;
    if (!who.host) onDiscordOutput(snapshot.discordOutput || null);
    byId('discord-status').hidden = who.host || !snapshot.discordBroadcast;
    byId('discord-status').textContent = snapshot.discordBroadcast && !who.host ? 'Музыка транслируется в Discord.' : '';
    if (who.host) {
      who.transfers = new Map((snapshot.proposals || []).map(proposal => [proposal.id, proposal]));
    } else {
      for (const track of snapshot.tracks) if (track.proposal) who.offered?.delete(track.proposal);
      who.transfers = new Map(guestTracks(who).filter(track => track.proposal).map(track => [track.proposal, track]));
    }
    renderPlaybackPresence(snapshot.playbackPresence || []);
    onRoomStatus({ host: who.host, hostName: snapshot.hostName, peers: snapshot.peers, peerProfiles: snapshot.peerProfiles, playing: snapshot.playing, members: snapshot.members, listeners: snapshot.listeners ?? 0 });
    if (who.host) {
      renderRoomSettings(who, snapshot);
      updateBuffering();
      showProposals(who, snapshot.proposals || []);
      updateDownloadBadges();
      return;
    }
    if (!who.host) {
      const signature = JSON.stringify([count, snapshot.current, snapshot.playing, snapshot.permission, snapshot.loopingSelection, snapshot.repeatMode,
        guestTracks(who).map(({ transfer, ...track }) => [track.id, track.cover, track.coverOriginal, track.title, track.artist,
          track.album, track.albumArtist, track.duration, track.playable, transfer?.state])]);
      if (who.queueSignature !== signature) {
        who.queueSignature = signature;
        onQueueChange();
      }
      const track = snapshot.tracks.find(track => track.id === snapshot.current);
      const identity = JSON.stringify([track?.id, track?.title, track?.artist, track?.sender, track?.cover, track?.video]);
      if (who.identity !== identity) {
        who.identity = identity;
        byId('mini-title').textContent = byId('preview-title').textContent = track?.title || 'Трек не выбран';
        byId('preview-title').disabled = byId('mini-title').disabled = !track;
        byId('mini-artist').textContent = track?.artist || 'Ведущий';
        animateTrackChange(byId('mini-title'), byId('mini-artist'));
        animateScale(byId('preview-title'));
        for (const image of [byId('mini-cover'), byId('preview-cover')]) {
          image.hidden = !track?.cover;
          if (track?.cover) {
            animateScale(image);
            image.src = asset(who, 'cover', track.id);
            image.alt = track.title;
            image.onclick = () => previewCover(image.src, track.title, track.video && asset(who, 'audio', track.id));
          }
          else image.removeAttribute('src');
        }
        if (track) {
          const announce = who.announced !== track.id;
          who.announced = track.id;
          onRoomTrack(track, track.cover ? asset(who, 'cover', track.id) : null, announce);
        } else {
          onRoomTrack(null, null);
        }
      }
      updatePreview();
      updateTime();
      updateBuffering();
      updateDownloadBadges();
    }
  }

  function el(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function clock(seconds) {
    const value = Math.floor(Number.isFinite(seconds) ? seconds : 0);
    return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
  }

  function updateTime() {
    onTransportChange();
    const time = document.getElementById('room-live-time');
    if (!time || !session?.snapshot) return;
    const track = session.snapshot.tracks.find(track => track.id === session.snapshot.current);
    const duration = Number.isFinite(audio.duration) ? audio.duration : track?.duration;
    const position = audio.readyState ? audio.currentTime : session.snapshot.position;
    time.textContent = clock(position) + ' / ' + clock(duration);
  }

  function transport() {
    if (!session || session.host) return null;
    const view = session.snapshot;
    const track = view?.tracks.find(track => track.id === view.current);
    const control = Boolean(view?.supportsSharedSkip && canControl());
    return {
      position: whoSeekPosition() ?? (audio.readyState ? audio.currentTime : view?.position || 0),
      duration: Number.isFinite(audio.duration) ? audio.duration : track?.duration || 0,
      playing: Boolean(view?.playing && !session.locallyPaused), peaks: view?.peaks || [],
      canSeek: Boolean(track && view.supportsSharedSeek && canControl()),
      canPrevious: control && (Boolean(view.canPrevious) || (!session.sendingHistory && Boolean(localPreviousTrack(track)))),
      canNext: control && Boolean(view.canNext),
    };
  }

  async function stepShared(step) {
    const who = session;
    const controls = transport();
    if (!controls) return;
    if (step > 0) {
      if (controls.canNext) await editSharedQueue({ kind: 'next' });
      return;
    }
    if (!controls.canPrevious) return;
    if (who.snapshot.canPrevious) {
      await editSharedQueue({ kind: 'previous' });
      return;
    }
    const current = who.snapshot.tracks.find(track => track.id === who.snapshot.current);
    const fallback = localPreviousTrack(current);
    if (!fallback) return;
    who.sendingHistory = true;
    onTransportChange();
    try { await playGuestHistory(fallback, { current: who.snapshot.current }); }
    catch (error) { queueNotice(error.message || String(error)); }
    finally {
      if (session === who) {
        who.sendingHistory = false;
        onTransportChange();
      }
    }
  }

  function whoSeekPosition() {
    return session?.queuedSeek?.track === session?.snapshot?.current ? session?.queuedSeek?.position : undefined;
  }

  function seekShared(position) {
    const who = session;
    const timeline = transport();
    if (!timeline?.canSeek || !Number.isFinite(position) || !timeline.duration) return;
    who.queuedSeek = { kind: 'seek', track: who.snapshot.current, position: Math.max(0, Math.min(position, timeline.duration)) };
    if (who.sendingSeek) return;
    who.sendingSeek = true;
    void (async () => {
      while (session === who && who.queuedSeek && canControl()) {
        await new Promise(resolve => setTimeout(resolve, 75));
        const seek = who.queuedSeek;
        who.queuedSeek = undefined;
        if (session === who && canControl() && seek?.track === who.snapshot.current) await editSharedQueue(seek);
      }
    })().finally(() => { who.sendingSeek = false; who.queuedSeek = undefined; });
  }

  function updatePreview() {
    const view = session?.snapshot;
    const track = view?.tracks.find(track => track.id === view.current);
    const video = Boolean(track?.video);
    audio.hidden = !video;
    preview.querySelector('#room-preview-cover').hidden = video || !track?.cover;
    const queue = preview.ownerDocument.getElementById('queue-content');
    preview.hidden = document.fullscreenElement !== preview
      && (!session || session.host || !queue?.hidden);
  }

  function renderQueue(content, queueLoopButton) {
    queueContent = content;
    const who = session;
    if (!who || who.host) return false;
    const snapshot = who.snapshot;
    const bar = el('div', 'room-queue-bar');
    const exit = el('button', 'shortcut-key', 'Выйти');
    exit.type = 'button';
    exit.onclick = leave;
    bar.append(el('span', '', (snapshot?.hostName || 'Ведущий') + ' · ' + (snapshot ? snapshot.members + '/' + (snapshot.capacity || 2) : 'Подключение…')), exit);
    content.append(bar);
    if (!snapshot) return true;

    const upcoming = guestTracks(who).filter(track => track.id !== snapshot.current);
    const order = upcoming.map(track => track.id);
    const controllable = canControl();
    function row(track, current) {
      const remove = () => current ? editSharedQueue({ kind: 'removeCurrent', track: track.id })
        : removeSelected(content, track.id);
      const removable = controllable && !track.optimistic && (!current || snapshot.supportsRemoveCurrent);
      const element = el('div', 'queue-row room-queue-row');
      if (controllable && !track.optimistic && snapshot.supportsSelectionLoop && (!current || snapshot.supportsLoopFiles)) {
        queueSelection.bindLoopGesture(element, () => {
          const tracks = current ? [track.id] : queueSelection.picked(content, track.id);
          const ready = new Set(snapshot.tracks.filter(item => item.playable).map(item => item.id));
          return () => { if (tracks.length && tracks.every(id => ready.has(id))) void editSharedQueue({ kind: 'loop', tracks }); };
        });
      }
      if (!current) element.dataset.queueTrack = queueTrackKey(track.title, track.artist);
      if (!current && track.optimistic) element.dataset.roomPendingEntry = track.id;
      if (!current && !track.optimistic) {
        element.dataset.roomQueueId = track.id;
        element.dataset.selectionKey = 'room-queue:' + track.id;
        element.dataset.selected = String(queueSelection.has(content, track.id));
        element.addEventListener('click', event => {
          if (!event.detail || event.target.closest('.queue-row-actions')
              || (event.target.closest('[data-queue-link]') && !event.ctrlKey && !event.shiftKey)) return;
          queueSelection.select(event, content, track.id, order);
        }, true);
      }
      let art = el('span', 'art');
      if (track.cover || track.video) {
        art = el('button', 'room-cover-button art');
        art.type = 'button';
        art.setAttribute('aria-label', 'Открыть обложку: ' + track.title);
        const image = el('img', '');
        image.alt = track.title;
        image.draggable = false;
        image.loading = current ? 'eager' : 'lazy';
        image.referrerPolicy = 'no-referrer';
        image.onerror = () => image.remove();
        if (track.cover) {
          image.src = track.optimistic ? track.coverUrl || track.thumb : asset(who, 'cover', track.id);
          art.append(image);
        }
        art.onclick = () => previewCover(image.isConnected ? image.src : null, track.title, track.video && track.playable && asset(who, 'audio', track.id));
      }
      const label = el('div', 'list-text');
      label.append(...queueTrackLinks(track, track.artist));
      element.addEventListener('contextmenu', event => {
        const actions = [];
        if (controllable && snapshot.loopingSelection) {
          actions.push(['Отключить цикл очереди', () => editSharedQueue({ kind: 'unloop' })]);
        }
        if (controllable && !track.optimistic && snapshot.supportsSelectionLoop && (!current || snapshot.supportsLoopFiles)) {
          const tracks = current ? [track.id] : queueSelection.picked(content, track.id);
          const ready = new Set(snapshot.tracks.filter(item => item.playable).map(item => item.id));
          if (tracks.length && tracks.every(id => ready.has(id))) {
            actions.push(['Добавить в цикл',
              () => editSharedQueue({ kind: 'loop', tracks })]);
          }
        }
        if (track.playable) actions.push(['Скачать трек', () => downloadTrack(track, asset(who, 'audio', track.id))]);
        if (removable) actions.push(['Удалить из очереди', remove]);
        void contextMenu(event, element, track, actions);
      });
      if (!current && controllable && !track.optimistic) {
        reorderQueueRow(element, content, {
          picked: () => queueSelection.picked(content, track.id),
          drop: (ids, anchor, after) => editSharedQueue({ kind: 'move', tracks: [...ids], anchor, after }),
        });
      }
      const time = el('small', current ? 'room-live-time' : '', track.duration ? clock(track.duration) : '');
      if (current) { time.id = 'room-live-time'; element.dataset.roomCurrent = ''; }
      if (!current) markDownload(art, track.playable && asset(who, 'audio', track.id), track.proposal);
      element.append(art, label, time);
      const actions = el('div', 'queue-row-actions');
      const actionButton = (symbol, title, run) => {
        const control = el('button', 'icon-button', symbol);
        control.type = 'button';
        control.title = title;
        control.setAttribute('aria-label', title);
        control.onclick = run;
        return control;
      };
      if (track.playable) actions.append(actionButton('+', 'Скачать трек', () => downloadTrack(track, asset(who, 'audio', track.id))));
      if (removable) actions.append(actionButton('×', 'Удалить из очереди', remove));
      if (actions.childElementCount) element.append(actions);
      return element;
    }

    const current = snapshot.tracks.find(track => track.id === snapshot.current);
    if (current) {
      const card = el('div', 'queue-current');
      card.dataset.queueTrack = queueTrackKey(current.title, current.artist);
      card.dataset.queueCurrentEntry = current.id;
      card.append(el('small', '', (snapshot.playing ? 'Транслирует ' : 'На паузе · ') + (current.sender || snapshot.hostName || 'Ведущий')), row(current, true));
      content.append(card);
    }
    const mode = repeatMode();
    const heading = el('div', 'queue-heading');
    const headingText = mode === 'all' ? 'В цикле · ' + snapshot.tracks.length
      : (mode === 'one' ? 'В ожидании · ' : 'Далее · ') + upcoming.length;
    heading.append(el('h3', '', headingText));
    if (controllable && snapshot.supportsQueueLoop && (current || snapshot.tracks.length)) {
      heading.append(queueLoopButton(mode));
    }
    if (upcoming.length && canControl()) {
      const clear = el('button', 'queue-clear', 'Очистить очередь');
      clear.type = 'button';
      clear.onclick = () => editSharedQueue({ kind: 'clear' });
      heading.append(clear);
    }
    content.append(heading);
    for (const track of upcoming.slice(0, who.queueLimit)) content.append(row(track, false));
    if (upcoming.length > who.queueLimit) {
      const more = el('button', 'more-button', 'Показать ещё');
      more.type = 'button';
      more.onclick = () => { who.queueLimit += 100; onQueueChange(); };
      content.append(more);
    }
    updateTime();
    updateBuffering();
    updateDownloadBadges();
    return true;
  }

  function applyPlayback(who, snapshot, roundTrip) {
    audio.loop = snapshot.repeatMode === 'one';
    const track = snapshot.tracks.find(track => track.id === snapshot.current);
    if (who.current !== snapshot.current) {
      discardCurrentFile(who);
      who.compatibleAttempt = who.compatiblePath = undefined;
      who.compatiblePending = false;
      who.frameSeek = undefined;
      who.current = snapshot.current;
      who.stalled = false;
      audio.pause();
      audio.removeAttribute('src');
      retainedDownload = undefined;
      if (track?.playable) {
        const url = asset(who, 'audio', track.id);
        const ownPath = who.ownSources?.get(track.proposal);
        const source = ownPath ? window.__TAURI__.core.convertFileSrc(ownPath) : playbackSource(url);
        audio.src = source;
        audio.load();
      }
      if (!track?.video && document.fullscreenElement === audio) void document.exitFullscreen().catch(() => {});
    }
    if (!track) return show('Ведущий ещё не запустил трек.');
    if (audio.error) {
      void repairPlayback(who, track);
      if (who.compatiblePending) return show('Готовлю файл для воспроизведения…');
    }
    if (!track.playable || audio.error) return show('Этот трек не воспроизводится на устройстве гостя.');
    if (!snapshot.playing || who.locallyPaused) audio.pause();
    if (audio.readyState < 1) return show('Подключаю звук…');
    const frameSeek = who.frameSeek;
    const reviewing = frameSeek && snapshot.playing === frameSeek.playing
      && (snapshot.playing ? performance.now() < frameSeek.expires : snapshot.position === frameSeek.position);
    if (!reviewing) who.frameSeek = undefined;
    const elapsed = snapshot.playing ? Math.max(0, snapshot.now - snapshot.at + roundTrip / 2) / 1000 : 0;
    const expected = audio.loop && Number.isFinite(audio.duration) && audio.duration > 0
      ? (snapshot.position + elapsed) % audio.duration : Math.min(audio.duration || Infinity, snapshot.position + elapsed);
    const ended = Number.isFinite(audio.duration) && expected >= audio.duration;
    const newSeek = Boolean(snapshot.seekRevision && snapshot.seekRevision !== who.seekRevision);
    if ((newSeek || !reviewing) && !audio.seeking
        && (newSeek || Math.abs(audio.currentTime - expected) > (snapshot.playing && !audio.paused ? 0.8 : 0.2))) {
      audio.currentTime = expected;
      who.seekRevision = snapshot.seekRevision;
    }
    if (snapshot.playing && !who.locallyPaused && !ended && audio.paused) {
      syncVolume();
      audio.play().then(() => { who.needsPlaybackGesture = false; }).catch(error => {
        if (session !== who || error.name !== 'NotAllowedError' || who.needsPlaybackGesture) return;
        who.needsPlaybackGesture = true;
        queueNotice('Нажми в плеере, чтобы включить звук комнаты.');
      });
    }
    show(snapshot.playing ? 'Сейчас играет' : 'На паузе у ведущего');
  }

  async function poll(who) {
    if (session !== who) return;
    try {
      const before = performance.now();
      let snapshot;
      if (who.host) {
        const capacityRevision = who.capacityRevision;
        const { tracks, ...playback } = getPlayback();
        const signature = JSON.stringify(tracks);
        const updateTracks = signature !== who.signature;
        const waiting = gate && gate.id === playback.current ? gate : null;
        snapshot = await call(who, '/sync', {
          ...playback, nick: getNickname(), queueAck: [...who.queueAck], waiting: Boolean(waiting), waitCycle: waiting?.cycle,
          discordBroadcast: discordBroadcast(),
          discordOutput: getDiscordOutput(),
          hostReady: Boolean(waiting && (waiting.media.readyState >= 3 || waiting.media.error)),
          ...(updateTracks && { tracks }),
        });
        if (session !== who) return;
        if (who.capacityRevision !== capacityRevision) snapshot.capacity = who.snapshot.capacity;
        who.signature = signature;
        who.queueAck.clear();
        if (snapshot.queueActions?.some(edit => edit.kind === 'loopFiles')) showProposals(who, snapshot.proposals || []);
        for (const edit of snapshot.queueActions || []) {
          applyQueueEdit(edit);
          who.queueAck.add(edit.id);
        }
        if (waiting && gate === waiting && snapshot.waiting && snapshot.ready >= snapshot.members) releaseGate();
      } else {
        const discordUser = getDiscordUser();
        if (who.discordUser !== discordUser) {
          who.discordUser = discordUser;
          who.discordProof = discordUser ? crypto.subtle.digest('SHA-256', new TextEncoder().encode(who.code + ':' + discordUser))
            .then(buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join(''))
            .catch(() => '') : null;
        }
        const listening = !audio.paused && !audio.ended && audio.readyState >= 2 && !audio.seeking ? who.current : '';
        const loading = who.compatiblePending || (audio.currentSrc && !audio.error && (audio.readyState < 3 || who.stalled)) ? who.current : '';
        const loaded = !loading && !audio.error && audio.readyState >= 3 ? who.current : '';
        const failed = audio.error && !who.compatiblePending ? who.current : '';
        snapshot = await call(who, '?' + new URLSearchParams({
          nick: getNickname(), listening: listening || '', buffering: loading || '', loaded: loaded || '', failed: failed || '',
          discord: await who.discordProof || '',
        }));
      }
      if (session !== who) return;
      for (const edit of snapshot.queueEvents || []) {
        if (who.seenQueueEvents.has(edit.id)) continue;
        who.seenQueueEvents.add(edit.id);
        const messages = { cycleRepeat:'сменил режим повтора', loopFiles:'заменил цикл', loopQueue:'зациклил очередь', loop:'заменил цикл', unloop:'отключил цикл', clear:'очистил очередь', move:'переместил трек', remove:'удалил трек', add:'добавил трек',
          removeCurrent:'удалил текущий трек', pause:'поставил на паузу', resume:'запустил воспроизведение', seek:'перемотал трек', previous:'включил предыдущий трек',
          next:'включил следующий трек', join:'вошёл в комнату', leave:'вышел из комнаты' };
        if (who.queueEventsReady) queueNotice(edit.sender + ' · ' + messages[edit.kind]
          + (edit.title ? ' · ' + edit.title : ''));
      }
      who.queueEventsReady = true;
      if (!who.host) applyPlayback(who, snapshot, performance.now() - before);
      if (!who.host) prepareDownloads(snapshot.tracks.filter(track => track.id !== snapshot.current && track.playable && !who.ownSources?.has(track.proposal))
        .map(track => ({ url: asset(who, 'audio', track.id), extension: track.extension })));
      render(who, snapshot);
      if (!who.host && snapshot.waiting && audio.readyState >= 3 && !audio.seeking) {
        if (snapshot.readyCycle && who.ready !== snapshot.readyCycle) {
          await call(who, '/ready/' + snapshot.current + '?cycle=' + snapshot.readyCycle, {}).then(() => { who.ready = snapshot.readyCycle; }).catch(() => {});
        }
      } else if (!snapshot.waiting) who.ready = null;
      if (snapshot.waiting) show('Готовы ' + snapshot.ready + ' из ' + snapshot.members);
      else if (who.host) show(snapshot.current ? (snapshot.playing ? 'Сейчас играет' : 'На паузе') : 'Включи музыку в плеере.');
    } catch (error) {
      if (session !== who) return;
      if (!who.host) audio.pause();
      if (!who.host) onDiscordOutput(null);
      if (error.status === 403 || error.status === 404) {
        reset();
        if (who.host) void relayCommand('stop_room_relay').catch(() => {});
        return show('Комната закрыта.');
      }
      show('Связь с комнатой прервалась. Переподключаюсь…');
    }
    if (session === who) timer = setTimeout(() => poll(who), who.host ? 260 : 450);
  }

  function primeAudio() {
    // Exercise the room audio element within the Join click, even if the host is paused.
    const wave = new Uint8Array(844);
    const view = new DataView(wave.buffer);
    for (const [offset, value] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
      wave.set([...value].map(char => char.charCodeAt(0)), offset);
    }
    for (const [offset, value] of [[4, 836], [16, 16], [24, 8000], [28, 8000], [40, 800]]) view.setUint32(offset, value, true);
    for (const [offset, value] of [[20, 1], [22, 1], [32, 1], [34, 8]]) view.setUint16(offset, value, true);
    wave.fill(128, 44);
    const url = URL.createObjectURL(new Blob([wave], { type: 'audio/wav' }));
    audio.src = url;
    void audio.play().catch(() => {}).finally(() => URL.revokeObjectURL(url));
  }

  const presence = byId('presence');
  const presenceSummary = byId('presence-summary');
  let presenceTimer;
  function closePresence() {
    clearTimeout(presenceTimer);
    presence.open = false;
  }
  presence.addEventListener('pointerenter', () => clearTimeout(presenceTimer));
  presence.addEventListener('pointerleave', () => {
    clearTimeout(presenceTimer);
    if (presence.open) presenceTimer = setTimeout(closePresence, 2000);
  });
  document.addEventListener('pointerdown', event => {
    if (event.button === 0 && presence.open && !presence.contains(event.target)) closePresence();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !presence.open) return;
    event.preventDefault();
    event.stopPropagation();
    closePresence();
    presenceSummary.focus();
  }, true);

  function renderPlaybackPresence(participants) {
    presence.hidden = participants.length === 0;
    if (presence.hidden) closePresence();
    const playing = participants.filter(item => item.state === 'playing').length;
    const summary = 'Играет · ' + playing + '/' + participants.length;
    if (presenceSummary.textContent !== summary) presenceSummary.textContent = summary;
    const labels = { idle: 'Нет трека', pending: 'Ожидает загрузки', loading: 'Загружается',
      ready: 'Готово', playing: 'Играет', error: 'Ошибка загрузки' };
    const list = byId('presence-list');
    const signature = JSON.stringify(participants);
    if (list.dataset.presence === signature) return;
    list.dataset.presence = signature;
    list.replaceChildren(...participants.map(({name, self, state}) => {
      const row = el('li', '');
      const label = el('span', 'room-presence-name', name + (self ? ' · Ты' : ''));
      label.title = name;
      row.append(label,
        el('span', 'room-presence-state', labels[state] || labels.pending));
      row.dataset.state = state;
      return row;
    }));
  }

  function reset() {
    const wasGuest = session && !session.host;
    const wasHost = session?.host;
    session?.transferController?.abort();
    discardCurrentFile(session);
    session = undefined;
    if (wasGuest) onDiscordOutput(null);
    liveCapacity.disabled = false;
    capacityDraft = false;
    capacityRow.hidden = true;
    showCapacityStatus('');
    byId('invite').value = '';
    byId('invite').hidden = true;
    clearTimeout(copyTimer);
    copyInvite.textContent = 'Скопировать код';
    byId('discord-status').hidden = true;
    clearDiscordRequests();
    showDiscordInviteStatus('');
    retainedDownload = undefined;
    prepareDownloads([]);
    onRoomStatus(null);
    renderPlaybackPresence([]);
    releaseGate();
    clearTimeout(timer);
    audio.loop = false;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (document.fullscreenElement === preview) void document.exitFullscreen().catch(() => {});
    controls.hidden = true;
    byId('connect').hidden = false;
    byId('open').textContent = 'Слушать вместе';
    byId('proposals').hidden = true;
    byId('preview').hidden = true;
    byId('mini-track').hidden = true;
    document.body.classList.remove('room-guest');
    if (wasGuest) { onQueueChange(); onTransportChange(); }
    if (wasHost) onHostEnd();
  }

  async function connect(join) {
    if (session || byId('join').disabled) return;
    if (!join && !validCapacity(capacityInput)) {
      show('Введи целое число от 2 до 10.');
      capacityInput.focus();
      return;
    }
    byId('create').disabled = byId('join').disabled = true;
    try {
      if (!window.__TAURI__) throw Error('Комнаты доступны в приложении Windows.');
      show(join ? 'Подключаюсь к другу…' : 'Создаю комнату…');
      let base, publicAddress, data;
      if (join) {
        const invite = /^([a-z0-9-]{1,63})\.([A-Za-z0-9_-]{24})$/.exec(byId('code').value.trim());
        if (!invite) throw Error('Вставь полный код приглашения.');
        if (navigator.userActivation?.hasBeenActive) primeAudio();
        base = 'https://' + invite[1] + '.trycloudflare.com';
        const path = '/' + invite[2] + '/join?' + new URLSearchParams({ attempt: crypto.randomUUID(), nick: getNickname(), profile: getProfileKey() });
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            data = await request(base, path, { method: 'POST' });
            break;
          } catch (error) {
            if ((error.status >= 400 && error.status < 500) || attempt === 2) throw error;
          }
        }
        pauseLocal();
      } else {
        const relay = await relayCommand('start_room_relay');
        base = relay.local;
        publicAddress = relay.public;
        const inviteHost = new URL(publicAddress).hostname.split('.')[0];
        const params = new URLSearchParams({ capacity: capacityInput.valueAsNumber, approval: byId('approval').value, nick: getNickname(), profile: getProfileKey(), inviteHost });
        data = await request(base, '?' + params, { method: 'POST', headers: { Authorization: 'Bearer ' + relay.key } });
      }
      session = { ...data, base, capacity: capacityInput.valueAsNumber, capacityRevision: 0, queueLimit: 100, queueAck: new Set(), seenQueueEvents: new Set(), waitForReady: !join && byId('wait-ready').checked,
        offered: new Map(), ownSources: new Map(), transfers: new Map(), transferController: new AbortController(), transferTail: Promise.resolve() };
      byId('invitation').hidden = join;
      byId('open-settings').hidden = join;
      byId('settings').hidden = true;
      if (!join) session.invite = byId('invite').value = new URL(publicAddress).hostname.split('.')[0] + '.' + session.code;
      capacityRow.hidden = join;
      syncCapacity(session.capacity);
      controls.hidden = false;
      byId('connect').hidden = true;
      if (join) {
        dialog.close();
        document.body.classList.add('room-guest');
        byId('mini-track').hidden = false;
        openQueue();
      }
      onTransportChange();
      void poll(session);
    } catch (error) {
      reset();
      if (!join) await relayCommand('stop_room_relay').catch(() => {});
      show(error.message || String(error));
    } finally {
      byId('create').disabled = byId('join').disabled = false;
    }
  }

  byId('open').onclick = () => dialog.showModal();
  for (const mode of ['create', 'join']) byId('show-' + mode).onclick = () => {
    for (const section of ['create', 'join']) {
      byId(section + '-fields').hidden = section !== mode;
      byId('show-' + section).setAttribute('aria-pressed', String(section === mode));
    }
    if (mode === 'join') byId('code').focus();
  };
  async function fullscreen() {
    try {
      if (document.fullscreenElement === preview) await document.exitFullscreen();
      else if (!audio.hidden) {
        preview.hidden = false;
        await preview.requestFullscreen();
      }
    } catch { show('Не удалось открыть клип на весь экран.'); }
    finally { updatePreview(); }
  }
  document.addEventListener('pointerdown', () => {
    const who = session;
    if (who?.needsPlaybackGesture && who.snapshot?.playing && !who.locallyPaused) applyPlayback(who, who.snapshot, 0);
  });
  document.addEventListener('fullscreenchange', updatePreview);
  audio.addEventListener('dblclick', fullscreen);
  byId('create').onclick = () => connect(false);
  capacityInput.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void connect(false);
  });
  byId('join').onclick = () => connect(true);
  copyInvite.onclick = async () => {
    const invite = byId('invite');
    const code = invite.value;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      if (invite.value !== code) return;
      invite.hidden = true;
      copyInvite.textContent = 'Скопировано';
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { copyInvite.textContent = 'Скопировать код'; }, 1800);
    } catch {
      if (invite.value !== code) return;
      invite.hidden = false;
      invite.focus();
      invite.select();
    }
  };
  function showDiscordInviteStatus(text) {
    inviteStatus.textContent = text;
    inviteStatus.hidden = !text;
  }
  function removeDiscordRequest(id) {
    const entry = pendingDiscord.get(id);
    if (!entry) return;
    clearTimeout(entry.expiry);
    entry.row.remove();
    pendingDiscord.delete(id);
    discordRequests.hidden = !pendingDiscord.size;
  }
  function clearDiscordRequests() {
    for (const id of pendingDiscord.keys()) removeDiscordRequest(id);
  }
  function discordInvite() {
    const who = session;
    if (!who?.host || !who.invite) return null;
    return {
      invite: who.invite,
      members: who.snapshot?.members ?? 1,
      capacity: who.snapshot?.capacity ?? who.capacity,
      hostName: getNickname().trim() || who.snapshot?.hostName || 'Ведущий',
    };
  }
  function handleDiscordEvent(event) {
    if (event.type === 'join') {
      if (!/^[a-z0-9-]{1,63}\.[A-Za-z0-9_-]{24}$/.test(event.invite)) return;
      if (!dialog.open) dialog.showModal();
      if (session) {
        show('Выйди из текущей комнаты, чтобы принять приглашение Discord.');
        return;
      }
      byId('show-join').click();
      byId('code').value = event.invite;
      void connect(true);
      return;
    }
    if (!session?.host) return;
    if (event.type === 'invite-ready') {
      showDiscordInviteStatus('');
      return;
    }
    if (event.type === 'registration-error') {
      showDiscordInviteStatus('Windows не зарегистрировала открытие приглашений Discord.');
      return;
    }
    if (event.type === 'reply-error') {
      showDiscordInviteStatus('Discord не принял ответ. Возможно, запрос уже истёк.');
      return;
    }
    if (event.type === 'unavailable') {
      showDiscordInviteStatus('Приглашение Discord недоступно. Можно скопировать код.');
      return;
    }
    const room = discordInvite();
    if (event.type !== 'request' || !room || !/^\d{17,20}$/.test(event.userId) || pendingDiscord.has(event.userId)) return;
    const row = el('div', 'room-member');
    const actions = el('div', 'settings-actions');
    for (const [label, accept] of [['Впустить', true], ['Отклонить', false]]) {
      const button = el('button', 'shortcut-key', label);
      button.type = 'button';
      button.onclick = async () => {
        removeDiscordRequest(event.userId);
        try { await window.__TAURI__.core.invoke('discord_room_reply', { userId: event.userId, accept }); }
        catch (error) { showDiscordInviteStatus(String(error)); }
      };
      actions.append(button);
    }
    row.append(el('span', '', event.name), actions);
    discordRequests.append(row);
    discordRequests.hidden = false;
    pendingDiscord.set(event.userId, { row, expiry: setTimeout(() => removeDiscordRequest(event.userId), 30000) });
    queueNotice('Discord · ' + event.name + ' просит войти в комнату', 'members');
  }
  async function leave() {
    const who = session;
    if (!who) return;
    reset();
    show('Комната закрыта для этого плеера.');
    byId('create').disabled = byId('join').disabled = true;
    try {
      await call(who, '/leave', {}).catch(() => {});
      if (who.host) await relayCommand('stop_room_relay');
    } finally {
      byId('create').disabled = byId('join').disabled = false;
    }
  }
  byId('leave').onclick = leave;
  byId('open-settings').onclick = () => {
    byId('settings').hidden = !byId('settings').hidden;
    byId('open-settings').setAttribute('aria-expanded', String(!byId('settings').hidden));
  };
  for (const event of ['waiting', 'canplay', 'playing', 'error', 'loadstart']) {
    audio.addEventListener(event, () => {
      if (session && !session.host) session.stalled = event === 'waiting' || event === 'loadstart';
      updateBuffering();
    });
  }
  audio.addEventListener('timeupdate', updateTime);
  audio.addEventListener('error', () => void repairPlayback());
  audio.addEventListener('loadedmetadata', updateTime);
  function releaseGate() {
    const previous = gate;
    gate = null;
    if (previous) {
      previous.media.preload = 'metadata';
      previous.resolve();
    }
  }
  function prepareTrack(id, media) {
    releaseGate();
    if (!session?.host || !session.waitForReady) return null;
    media.preload = 'auto';
    return new Promise(resolve => { gate = { id, media, resolve, cycle: crypto.randomUUID() }; });
  }
  function openCurrentCover() {
    const track = session?.snapshot?.tracks.find(track => track.id === session.snapshot.current);
    if (track) previewCover(track.cover && asset(session, 'cover', track.id), track.title, track.video && asset(session, 'audio', track.id));
  }
  function toggleGuestListening() {
    if (!session || session.host) return;
    session.frameSeek = undefined;
    session.locallyPaused = !session.locallyPaused;
    if (session.locallyPaused) audio.pause();
    else if (session.snapshot) applyPlayback(session, session.snapshot, 0);
    onTransportChange();
  }
  for (const id of ['mini-title', 'mini-artist', 'preview-title']) byId(id).onclick = () => {
    const track = session?.snapshot?.tracks.find(item => item.id === session.snapshot.current);
    if (track) openTrack(track, id === 'mini-artist' ? 'artist' : 'title');
  };

  function removeSelected(content, fallback) {
    const tracks = queueSelection.picked(content, fallback);
    if (tracks.length) editSharedQueue({ kind: 'remove', tracks });
  }

  return {
    discordInvite, handleDiscordEvent,
    async shareRecap(year, minutes) {
      if (!session) throw new Error('Войди в комнату, чтобы сравнить минуты.');
      await call(session, '/recap', { year, minutes });
    },
    async framePath() {
      const track = session?.snapshot?.tracks.find(item => item.id === session.snapshot.current);
      if (!track?.video || !session || session.host) return undefined;
      return session.compatiblePath || localPlaybackFile(session, track);
    },
    noteFrameSeek() {
      if (!session?.snapshot || session.host) return;
      const { position, playing } = session.snapshot;
      session.frameSeek = { position, playing, expires: performance.now() + 1500 };
    },
    editSharedQueue, seekShared, stepShared, canLoopFiles, loopFiles,
    repeatMode,
    cycleRepeat: () => editSharedQueue({ kind: session?.snapshot?.supportsRepeatMode ? 'cycleRepeat'
      : session?.snapshot?.loopingSelection ? 'unloop' : 'loopQueue' }),
    removeSelected,
    upcomingIds() {
      const snapshot = session?.snapshot;
      return snapshot ? snapshot.tracks.filter(track => track.id !== snapshot.current).map(track => track.id) : [];
    },
    toggleClipFullscreen: fullscreen,
    markDownload, updateDownloadBadges, playbackSource,
    noteAdded(title) {
      if (!session?.host) return;
      void call(session, '/queue-added', { title }).catch(() => {});
    },
    canControl,
    toggleSharedPlayback() {
      if (session?.snapshot?.current) editSharedQueue({ kind: session.snapshot.playing ? 'pause' : 'resume' });
    },
    isHost: () => Boolean(session?.host),
    downloadCurrent() {
      const track = session?.snapshot?.tracks.find(item => item.id === session.snapshot.current);
      if (track?.playable) return downloadTrack(track, asset(session, 'audio', track.id));
    }, isGuest: () => Boolean(session && !session.host), renderQueue, updateBuffering, syncVolume, suggest, transport, updatePreview, prepareTrack, openCurrentCover, toggleGuestListening };
}
