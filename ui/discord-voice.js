export function setupDiscordVoice(native, getRoom) {
  const channel = document.getElementById('discord-bot-channel');
  const token = document.getElementById('discord-bot-token');
  const setupStatus = document.getElementById('discord-bot-status');
  const invite = document.getElementById('discord-bot-invite');
  const icon = document.getElementById('discord-bot-icon');
  const forget = document.getElementById('discord-bot-forget');
  const save = document.getElementById('discord-bot-save');
  const panel = document.getElementById('room-discord');
  const toggle = document.getElementById('room-discord-toggle');
  const status = document.getElementById('room-discord-status');
  const channelKey = 'discord-voice-channel';
  const online = new Set(['ready', 'playing', 'paused', 'waiting', 'buffering', 'track-error']);
  let botId;
  let run;
  let busy = false;
  let starting = false;
  channel.value = localStorage.getItem(channelKey) || '';

  async function target(link) {
    const direct = /^https:\/\/(?:canary\.|ptb\.)?discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/?(?:[?#].*)?$/i.exec(link);
    if (direct) return { serverId: direct[1], channelId: direct[2] };
    const inviteLink = /^(?:https:\/\/)?(?:discord\.gg\/|discord\.com\/invite\/)([a-z\d_-]{1,128})\/?(?:[?#].*)?$/i.exec(link);
    if (inviteLink) return invoke('discord_voice_resolve_invite', { code: inviteLink[1] });
    throw Error('Укажи ссылку на голосовой канал или приглашение в него.');
  }

  function rememberTarget({ serverId, channelId }) {
    const link = `https://discord.com/channels/${serverId}/${channelId}`;
    localStorage.setItem(channelKey, link);
    channel.value = link;
  }

  function setupControls() {
    invite.disabled = icon.disabled = forget.disabled = !native || !botId || busy;
    save.disabled = !native || busy;
    token.disabled = channel.disabled = !native || busy;
    toggle.disabled = starting || busy;
    token.placeholder = botId ? 'Токен уже сохранён' : 'Токен из Developer Portal';
  }

  function render(snapshot) {
    const host = Boolean(getRoom()?.host);
    panel.hidden = !host && !snapshot?.discordBroadcast;
    toggle.hidden = !host;
    toggle.disabled = starting || busy;
    toggle.textContent = run ? 'Остановить трансляцию' : 'Транслировать в Discord';
    toggle.setAttribute('aria-pressed', String(Boolean(run)));
    if (!host) status.textContent = snapshot?.discordBroadcast ? 'Музыка транслируется в Discord.' : '';
    status.hidden = !status.textContent;
  }

  function reset() {
    const prior = run;
    run = undefined;
    status.textContent = '';
    render();
    if (prior) void native.core.invoke('discord_voice_stop', { id: prior.id }).catch(() => {});
  }

  setupControls();
  render();
  if (!native) return { render, reset, connected: () => false };

  const invoke = (command, args) => native.core.invoke(command, args);
  const message = error => error?.message || String(error);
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
  save.onclick = () => setup(async () => {
    const link = channel.value.trim();
    const entered = token.value.trim();
    if (entered) {
      setupStatus.textContent = 'Проверяю токен бота…';
      botId = await invoke('discord_bot_configure', { token: entered });
      token.value = '';
    } else {
      botId = await invoke('discord_bot_configure');
    }
    if (link) {
      setupStatus.textContent = 'Проверяю ссылку на голосовой канал…';
      try { rememberTarget(await target(link)); }
      catch (error) {
        setupStatus.textContent = (botId ? 'Токен сохранён. ' : '') + message(error);
        return;
      }
    } else {
      localStorage.removeItem(channelKey);
    }
    if (botId) {
      setupStatus.textContent = link ? 'Токен и голосовой канал сохранены.' : 'Токен сохранён. Укажи голосовой канал.';
    } else {
      setupStatus.textContent = link ? 'Канал сохранён. Добавь токен бота для трансляции.' : 'Добавь токен бота из Developer Portal.';
    }
  });
  forget.onclick = () => setup(async () => {
    reset();
    botId = await invoke('discord_bot_configure', { token: '' });
    setupStatus.textContent = 'Токен бота удалён.';
  });
  invite.onclick = () => setup(async () => {
    const url = new URL('https://discord.com/oauth2/authorize');
    url.search = new URLSearchParams({ client_id: botId, scope: 'bot', permissions: '3146752', integration_type: '0' });
    await navigator.clipboard.writeText(url.href);
    setupStatus.textContent = 'Ссылка скопирована. Открой её в браузере и добавь бота на свой сервер.';
  });
  icon.onclick = () => setup(async () => {
    const applicationId = document.getElementById('discord-application-id').value.trim();
    setupStatus.textContent = await invoke('discord_bot_icon', { applicationId });
  });

  native.event?.listen('discord-voice-status', ({ payload: [id, phase, text] }) => {
    if (run?.id !== id) return;
    run.connected = online.has(phase);
    if (phase === 'error' || phase === 'closed') run = undefined;
    status.textContent = text;
    render();
  }).catch(console.warn);

  toggle.onclick = async () => {
    const room = getRoom();
    if (!room?.host || starting || busy) return;
    if (run) { reset(); return; }
    const active = run = { id: crypto.randomUUID(), connected: false };
    starting = true;
    status.textContent = 'Подключаю бота к Discord…';
    render();
    try {
      const selected = await target(channel.value.trim());
      if (run !== active) return;
      rememberTarget(selected);
      await invoke('discord_voice_start', { target: { ...selected, id: active.id, roomCode: room.code, roomKey: room.key } });
      if (run !== active) await invoke('discord_voice_stop', { id: active.id });
    } catch (error) {
      if (run === active) {
        run = undefined;
        status.textContent = message(error);
      }
    } finally {
      starting = false;
      render();
    }
  };
  return { render, reset, connected: () => Boolean(run?.connected) };
}
