import { preferences } from './profile-storage.js';
import { coverThumbnail } from './discord-presence.js';

export function setupDiscordVoice(native, { isGuest, playback, roomInvite, inviteTrack, listening, openContext, onOutputChange, notify }) {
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
  const recentKey = 'discord-voice-recent-channels';
  const online = new Set(['ready', 'playing', 'paused', 'waiting', 'buffering', 'track-error']);
  const connected = () => online.has(run?.phase);
  let botId;
  let run;
  let busy = false;
  let starting = false;
  let broadcastMessage = '';
  let pendingInvite;
  let inviteTimer;
  let gatewayStatus = '';
  channel.value = preferences.getItem(channelKey) || '';
  mode.value = preferences.getItem(mode.id) === 'manual' ? 'manual' : 'auto';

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
  if (!native) return { render, update: () => {}, connected, output: () => null };

  const invoke = (command, args) => native.core.invoke(command, args);
  const message = error => error?.message || String(error);
  const channelDialog = byId('discord-channel-dialog');
  const channelLink = byId('discord-channel-link');
  const channelStatus = byId('discord-channel-status');
  const channelSave = byId('discord-channel-save');
  let recent = [];
  try {
    const stored = JSON.parse(preferences.getItem(recentKey) || '[]');
    if (Array.isArray(stored)) recent = stored.slice(0, 6);
  } catch {}

  function voiceUrl({ serverId, channelId }) {
    return 'https://discord.com/channels/' + serverId + '/' + channelId;
  }

  function rememberVoice(details) {
    if (!details || !/^\d{17,20}$/.test(details.serverId) || !/^\d{17,20}$/.test(details.channelId)) return;
    const previous = recent.find(item => item?.channelId === details.channelId);
    const entry = {
      serverId: details.serverId, channelId: details.channelId,
      name: details.name || previous?.name || '', serverName: details.serverName || previous?.serverName || '',
    };
    recent = [entry, ...recent.filter(item => item?.channelId !== entry.channelId)].slice(0, 6);
    preferences.setItem(recentKey, JSON.stringify(recent));
  }

  function selectMode(value) {
    mode.value = value;
    preferences.setItem(mode.id, value);
    setupControls();
  }

  function saveVoice(details) {
    channel.value = voiceUrl(details);
    preferences.setItem(channelKey, channel.value);
    rememberVoice(details);
  }

  async function applyVoice(value, details) {
    if (details) saveVoice(details);
    selectMode(value);
    if (!run || starting) return;
    if (details && (run.output?.channelId || run.channel?.channelId) === details.channelId) return;
    try {
      await stop('Переключаю войс…');
      await startBroadcast();
    } catch (error) {
      notify(message(error));
    }
  }

  function showChannelStatus(text = '') {
    channelStatus.textContent = text;
    channelStatus.hidden = !text;
  }

  function openChannelPicker() {
    channelLink.value = channel.value;
    showChannelStatus();
    const items = recent.filter(item => item && /^\d{17,20}$/.test(item.serverId) && /^\d{17,20}$/.test(item.channelId));
    byId('discord-channel-recent').hidden = !items.length;
    byId('discord-channel-list').replaceChildren(...items.map(item => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'discord-recent-channel';
      row.textContent = item.name || 'Войс · ' + item.channelId.slice(-6);
      if (item.serverName) {
        const server = document.createElement('small');
        server.textContent = item.serverName;
        row.append(server);
      }
      row.title = voiceUrl(item);
      row.onclick = () => {
        channelDialog.close();
        void applyVoice('manual', item);
      };
      return row;
    }));
    if (!channelDialog.open) channelDialog.showModal();
    channelLink.focus();
  }
  byId('discord-channel-close').onclick = () => channelDialog.close();
  byId('discord-channel-form').onsubmit = async event => {
    event.preventDefault();
    if (channelSave.disabled) return;
    channelSave.disabled = channelLink.disabled = true;
    showChannelStatus();
    try {
      const details = await target(channelLink.value.trim());
      if (!channelDialog.open) return;
      channelDialog.close();
      void applyVoice('manual', details);
    } catch (error) {
      showChannelStatus(message(error));
    } finally { channelSave.disabled = channelLink.disabled = false; }
  };
  toggle.addEventListener('contextmenu', event => {
    if (isGuest() || busy) return;
    const checked = value => mode.value === value ? '✓ ' : '';
    openContext(event, toggle, [
      [checked('auto') + 'Мой текущий войс', () => void applyVoice('auto')],
      [checked('manual') + 'Указанный войс', openChannelPicker],
    ]);
  });

  async function target(link) {
    const direct = /^(?:https:\/\/)?(?:canary\.|ptb\.)?discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/?(?:[?#].*)?$/i.exec(link);
    if (direct) return { serverId: direct[1], channelId: direct[2] };
    const inviteLink = /^(?:https:\/\/)?(?:discord\.gg\/|discord\.com\/invite\/)([a-z\d_-]{1,128})\/?(?:[?#].*)?$/i.exec(link);
    if (inviteLink) return invoke('discord_voice_resolve_invite', { code: inviteLink[1] });
    throw Error('Укажи ссылку на голосовой канал или приглашение в него.');
  }

  function forgetRun(text) {
    const prior = run;
    run = undefined;
    clearInterval(prior?.timer);
    onOutputChange();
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
  mode.onchange = () => selectMode(mode.value);
  save.onclick = () => setup(async () => {
    const entered = token.value.trim();
    if (entered) {
      setupStatus.textContent = 'Проверяю токен бота…';
      botId = await invoke('discord_bot_configure', { token: entered });
      token.value = '';
    } else botId = await invoke('discord_bot_configure');
    if (mode.value === 'manual') {
      saveVoice(await target(channel.value.trim()));
    }
    setupStatus.textContent = botId ? gatewayStatus || 'Подключаю бота к Discord…' : 'Добавь токен бота из Developer Portal.';
  });
  forget.onclick = () => setup(async () => {
    await stop();
    botId = await invoke('discord_bot_configure', { token: '' });
    gatewayStatus = '';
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
    native.event?.listen('discord-bot-status', ({ payload: [, text] }) => {
      gatewayStatus = text;
      setupStatus.textContent = text;
    }),
    native.event?.listen('discord-voice-status', ({ payload: [id, phase, text, voiceChannel] }) => {
      if (run?.id !== id) return;
      if (phase === 'error' || phase === 'closed') forgetRun(text);
      else {
        run.phase = phase;
        broadcastMessage = text;
        render();
      }
      if (phase === 'ready') rememberVoice(voiceChannel);
      if (phase === 'error' || phase === 'ready') notify(text);
    }),
    native.event?.listen('discord-voice-output', ({ payload: [id, output] }) => {
      if (run?.id !== id) return;
      run.output = output;
      onOutputChange();
    }),
    native.event?.listen('discord-voice-invite-result', ({ payload: [id, request, text] }) => {
      if (run?.id !== id || pendingInvite?.request !== request) return;
      clearTimeout(inviteTimer);
      pendingInvite = undefined;
      showInviteStatus(text);
      render();
    }),
  ]).catch(console.warn);
  void setup(async () => {
    await listeners;
    botId = await invoke('discord_bot_configure');
    if (botId) setupStatus.textContent = gatewayStatus || 'Подключаю бота к Discord…';
  });

  async function startBroadcast() {
    if (isGuest() || starting || busy || run) return;
    if (!botId) {
      byId('open-settings').click();
      document.querySelector('#settings-nav [aria-controls=discord-bot-settings]').click();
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
      active.channel = selected;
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
  }
  toggle.onclick = () => {
    if (run && !starting) void stop().catch(error => notify(message(error)));
    else void startBroadcast();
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
  return { render, update, connected, output: () => run?.output || null };
}
