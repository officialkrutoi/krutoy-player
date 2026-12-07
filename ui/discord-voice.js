import { coverThumbnail } from './discord-presence.js';

export function setupDiscordVoice(native, { isGuest, playback, roomInvite, inviteTrack, listening, notify }) {
  const byId = id => document.getElementById(id);
  const channel = byId('discord-bot-channel');
  const mode = byId('discord-voice-mode');
  const token = byId('discord-bot-token');
  const setupStatus = byId('discord-bot-status');
  const invite = byId('discord-bot-invite');
  const icon = byId('discord-bot-icon');
  const forget = byId('discord-bot-forget');
  const save = byId('discord-bot-save');
  const toggle = byId('discord-voice-toggle');
  const toggleLabel = byId('discord-voice-label');
  const sendInvite = byId('room-discord-send');
  const inviteStatus = byId('room-discord-send-status');
  const channelKey = 'discord-voice-channel';
  const online = new Set(['ready', 'playing', 'paused', 'waiting', 'buffering', 'track-error']);
  const connected = () => online.has(run?.phase);
  let botId;
  let run;
  let busy = false;
  let starting = false;
  let broadcastMessage = '';
  let pendingInvite;
  let inviteTimer;
  channel.value = localStorage.getItem(channelKey) || '';
  mode.value = localStorage.getItem(mode.id) === 'manual' ? 'manual' : 'auto';

  function showInviteStatus(message = '') {
    inviteStatus.textContent = message;
    inviteStatus.hidden = !message;
  }

  function render() {
    const guest = isGuest();
    const room = roomInvite();
    const pressed = String(Boolean(run));
    const label = run ? (connected() ? 'Остановить трансляцию' : 'Подключаю Discord…') : 'Транслировать в Discord';
    const hint = guest ? 'Трансляцией управляет ведущий комнаты' : broadcastMessage || label;
    toggle.disabled = !native || starting || busy || guest;
    if (toggleLabel.textContent !== label) {
      toggleLabel.textContent = label;
      toggle.setAttribute('aria-label', label);
    }
    if (toggle.getAttribute('aria-pressed') !== pressed) toggle.setAttribute('aria-pressed', pressed);
    if (toggle.title !== hint) toggle.title = hint;
    sendInvite.hidden = !room || !connected();
    sendInvite.disabled = Boolean(pendingInvite) || !(room?.members < room?.capacity);
    sendInvite.title = room?.members >= room?.capacity ? 'В комнате нет свободных мест' : '';
    if (pendingInvite && (!run || room?.invite !== pendingInvite.room)) {
      clearTimeout(inviteTimer);
      pendingInvite = undefined;
      showInviteStatus();
    }
    if (!room && !inviteStatus.hidden) showInviteStatus();
  }

  function setupControls() {
    invite.disabled = icon.disabled = forget.disabled = !native || !botId || busy;
    save.disabled = token.disabled = mode.disabled = channel.disabled = !native || busy;
    byId('discord-bot-channel-field').hidden = mode.value !== 'manual';
    token.placeholder = botId ? 'Токен уже сохранён' : 'Токен из Developer Portal';
    render();
  }

  setupControls();
  if (!native) return { render, update: () => {}, connected };

  const invoke = (command, args) => native.core.invoke(command, args);
  const message = error => error?.message || String(error);

  async function target(link) {
    const direct = /^https:\/\/(?:canary\.|ptb\.)?discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/?(?:[?#].*)?$/i.exec(link);
    if (direct) return { serverId: direct[1], channelId: direct[2] };
    const inviteLink = /^(?:https:\/\/)?(?:discord\.gg\/|discord\.com\/invite\/)([a-z\d_-]{1,128})\/?(?:[?#].*)?$/i.exec(link);
    if (inviteLink) return invoke('discord_voice_resolve_invite', { code: inviteLink[1] });
    throw Error('Укажи ссылку на голосовой канал или приглашение в него.');
  }

  function forgetRun(text) {
    const prior = run;
    run = undefined;
    clearInterval(prior?.timer);
    broadcastMessage = text;
    listening.flush();
    render();
    return prior;
  }

  async function stop(text = 'Трансляция в Discord остановлена.') {
    const prior = forgetRun(text);
    if (prior) await invoke('discord_voice_stop', { id: prior.id });
  }

  const setup = async fn => {
    busy = true;
    setupControls();
    try { await fn(); }
    catch (error) { setupStatus.textContent = message(error); }
    finally { busy = false; setupControls(); }
  };
  void setup(async () => {
    botId = await invoke('discord_bot_configure');
    if (botId) setupStatus.textContent = 'Токен бота сохранён в Windows.';
  });
  mode.onchange = () => {
    localStorage.setItem(mode.id, mode.value);
    setupControls();
  };
  save.onclick = () => setup(async () => {
    const entered = token.value.trim();
    if (entered) {
      setupStatus.textContent = 'Проверяю токен бота…';
      botId = await invoke('discord_bot_configure', { token: entered });
      token.value = '';
    } else botId = await invoke('discord_bot_configure');
    if (mode.value === 'manual') {
      const { serverId, channelId } = await target(channel.value.trim());
      channel.value = 'https://discord.com/channels/' + serverId + '/' + channelId;
      localStorage.setItem(channelKey, channel.value);
    }
    setupStatus.textContent = botId ? 'Настройки бота сохранены.' : 'Добавь токен бота из Developer Portal.';
  });
  forget.onclick = () => setup(async () => {
    await stop();
    botId = await invoke('discord_bot_configure', { token: '' });
    setupStatus.textContent = 'Токен бота удалён.';
  });
  invite.onclick = () => setup(async () => {
    const url = new URL('https://discord.com/oauth2/authorize');
    url.search = new URLSearchParams({ client_id: botId, scope: 'bot', permissions: '3181568', integration_type: '0' });
    await navigator.clipboard.writeText(url.href);
    setupStatus.textContent = 'Ссылка скопирована. Открой её в браузере и добавь бота на свой сервер.';
  });
  icon.onclick = () => setup(async () => {
    const applicationId = byId('discord-application-id').value.trim();
    setupStatus.textContent = await invoke('discord_bot_icon', { applicationId });
  });

  function update(force = false) {
    const active = run;
    if (!active?.started) return;
    if (isGuest()) {
      void stop('Трансляция закрыта при входе в комнату друга.').catch(error => notify(message(error)));
      return;
    }
    const source = playback();
    const signature = source ? JSON.stringify([source.current, source.path, source.playing, source.waiting]) : '';
    if (!force && signature === active.signature) return;
    active.signature = signature;
    active.pending = { source };
    if (active.sending) return;
    active.sending = true;
    void (async () => {
      try {
        while (run === active && active.pending) {
          const value = active.pending;
          active.pending = undefined;
          await invoke('discord_voice_update', { id: active.id, ...value });
        }
      } catch (error) {
        const text = message(error);
        if (run === active && active.updateError !== text) {
          active.updateError = text;
          notify(text);
        }
      } finally { active.sending = false; }
    })();
  }

  const listeners = Promise.all([
    native.event?.listen('discord-voice-listening', ({ payload }) => listening.add(payload)),
    native.event?.listen('discord-voice-status', ({ payload: [id, phase, text] }) => {
      if (run?.id !== id) return;
      if (phase === 'error' || phase === 'closed') forgetRun(text);
      else {
        run.phase = phase;
        broadcastMessage = text;
        render();
      }
      if (phase === 'error' || phase === 'ready') notify(text);
    }),
    native.event?.listen('discord-voice-invite-result', ({ payload: [id, request, text] }) => {
      if (run?.id !== id || pendingInvite?.request !== request) return;
      clearTimeout(inviteTimer);
      pendingInvite = undefined;
      showInviteStatus(text);
      render();
    }),
  ]).catch(console.warn);

  toggle.onclick = async () => {
    if (isGuest() || starting || busy) return;
    if (run) { await stop().catch(error => notify(message(error))); return; }
    if (!botId) {
      byId('discord-bot-settings').open = true;
      byId('open-settings').click();
      setupStatus.textContent = 'Сохрани токен бота для трансляции.';
      return;
    }
    const active = run = { id: crypto.randomUUID() };
    starting = true;
    broadcastMessage = 'Подключаю бота к Discord…';
    render();
    try {
      await listeners;
      const selected = mode.value === 'manual' ? await target(channel.value.trim()) : null;
      if (run !== active) return;
      await invoke('discord_voice_start', { target: { channel: selected, id: active.id, listening: listening.summary() } });
      if (run !== active) { await invoke('discord_voice_stop', { id: active.id }); return; }
      active.started = true;
      update(true);
      if (run === active) active.timer = setInterval(() => update(true), 850);
    } catch (error) {
      if (run === active) {
        forgetRun(message(error));
        notify(message(error));
      }
    } finally { starting = false; render(); }
  };
  sendInvite.onclick = async () => {
    const room = roomInvite();
    if (!connected() || !room || room.members >= room.capacity || pendingInvite) return;
    const active = run;
    const request = crypto.randomUUID();
    const sending = pendingInvite = { room: room.invite, request };
    showInviteStatus('Отправляю…');
    render();
    try {
      const snapshot = inviteTrack();
      const { cover, ...track } = snapshot || {};
      const thumbnail = cover ? await coverThumbnail(cover) : null;
      if (pendingInvite !== sending) return;
      const currentRoom = roomInvite();
      if (!currentRoom || currentRoom.invite !== room.invite || run !== active || !connected()) {
        throw new Error('Приглашение в комнату недоступно.');
      }
      if (currentRoom.members >= currentRoom.capacity) throw new Error('В комнате нет свободных мест.');
      inviteTimer = setTimeout(() => {
        pendingInvite = undefined;
        showInviteStatus('Discord не подтвердил отправку приглашения.');
        render();
      }, 16000);
      await invoke('discord_voice_invite', {
        id: active.id,
        request,
        invitation: { ...currentRoom, track: snapshot ? { ...track, thumbnail } : null },
      });
    } catch (error) {
      if (pendingInvite !== sending) return;
      clearTimeout(inviteTimer);
      pendingInvite = undefined;
      showInviteStatus(message(error));
      render();
    }
  };
  return { render, update, connected };
}
