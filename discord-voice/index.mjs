import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { ActivityType, ButtonStyle, ChannelType, Client, ComponentType, escapeMarkdown, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  AudioPlayerStatus, createAudioPlayer, createAudioResource, entersState,
  joinVoiceChannel, NoSubscriberBehavior, StreamType, VoiceConnectionStatus,
} from '@discordjs/voice';

class BotError extends Error {}

const send = value => process.stdout.write(JSON.stringify(value) + '\n');

async function discordRequest(token, path, body) {
  const response = await fetch('https://discord.com/api/v10' + path, {
    method: body ? 'PATCH' : 'GET',
    headers: { ...(token && { Authorization: 'Bot ' + token }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  }).catch(() => {
    throw new BotError('Не удалось связаться с Discord. Проверь подключение.');
  });
  if (response.status === 401 && token) throw new BotError('Discord отклонил токен бота. Проверь токен в Developer Portal.');
  if (response.status === 404 && path.startsWith('/invites/')) throw new BotError('Приглашение Discord истекло или удалено. Скопируй свежую ссылку на голосовой канал.');
  if (response.status === 429) throw new BotError('Discord ограничил частоту запросов. Попробуй немного позже.');
  if (!response.ok) throw new BotError('Discord вернул ошибку ' + response.status + '.');
  return response.json();
}

async function resolveInvite({ code }) {
  const { guild, channel } = await discordRequest(undefined, '/invites/' + encodeURIComponent(code));
  if (channel?.type !== ChannelType.GuildVoice || !guild?.id || !channel.id) {
    throw new BotError('Приглашение должно вести в обычный голосовой канал. Нажми ПКМ на нужном канале в Discord и скопируй ссылку.');
  }
  return { serverId: guild.id, channelId: channel.id, name: channel.name, serverName: guild.name };
}

async function setIcon({ token, applicationId }) {
  const app = await discordRequest(token, '/applications/@me');
  if (applicationId && app.id !== applicationId) {
    throw new BotError('Токен принадлежит другому приложению Discord. Используй бота из приложения, указанного в статусе.');
  }
  const file = await readFile(new URL('../discord-presence-icon.png', import.meta.url));
  const icon = 'data:image/png;base64,' + file.toString('base64');
  await discordRequest(token, '/applications/@me', { icon });
  try {
    await discordRequest(token, '/users/@me', { avatar: icon });
    return { appId: app.id, message: 'Иконка приложения и аватар бота обновлены.' };
  } catch {
    return { appId: app.id, message: 'Иконка приложения обновлена. Аватар бота Discord не принял.' };
  }
}

async function findVoiceChannel(client, { channel, userId }) {
  if (channel) {
    if (!client.guilds.cache.has(channel.serverId)) throw new BotError('Сначала добавь бота на выбранный сервер Discord.');
    const target = await client.channels.fetch(channel.channelId).catch(() => null);
    if (target?.type !== ChannelType.GuildVoice || target.guildId !== channel.serverId) {
      throw new BotError('Укажи обычный голосовой канал, который виден боту.');
    }
    return target;
  }
  const states = [...client.guilds.cache.values()].flatMap(guild => {
    const state = guild.available && guild.voiceStates.cache.get(userId);
    return state?.channelId ? [state] : [];
  });
  if (!states.length) throw new BotError('Зайди в голосовой канал на сервере, куда добавлен бот.');
  if (states.length > 1) throw new BotError('Discord показывает несколько войсов. Выйди из лишних и нажми ещё раз.');
  const target = states[0].channel;
  if (target?.type !== ChannelType.GuildVoice) throw new BotError('Бот может передавать звук в обычном голосовом канале.');
  return target;
}

function inviteText(value) {
  return escapeMarkdown(value.replace(/\s+/gu, ' ').trim().slice(0, 128));
}

function clockTime(seconds) {
  seconds = Math.max(0, Math.floor(seconds));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

async function sendRoomInvite(channel, client, { invitation, inviter, inviteRequest }, emit) {
  let message;
  try {
    const match = /^([a-z0-9-]{1,63})\.([A-Za-z0-9_-]{24})$/.exec(invitation?.invite || '');
    if (!match) throw new BotError('Приглашение в комнату недоступно.');
    const permissions = channel.permissionsFor(channel.guild.members.me);
    if (!permissions?.has(PermissionFlagsBits.SendMessages)) {
      throw new BotError('Разреши боту «Отправлять сообщения» в чате этого войса.');
    }
    const { capacity, members, hostName, track } = invitation;
    const canAttach = permissions.has(PermissionFlagsBits.AttachFiles);
    const frame = canAttach && track?.thumbnail?.startsWith('/9j/') && track.thumbnail.length <= 180000
      ? Buffer.from(track.thumbnail, 'base64') : null;
    const trackImage = frame ? 'attachment://track.jpg' : null;
    const appCover = client.application.coverURL({ size: 1024 });
    const appIcon = client.application.iconURL({ size: 256 }) || client.user.displayAvatarURL({ size: 256 });
    const banner = appCover || trackImage;
    const thumbnail = appCover && trackImage ? trackImage : appIcon;
    const sender = /^\d{17,20}$/.test(inviter || '') ? '<@' + inviter + '>' : inviteText(hostName) || 'Ведущий';
    const lines = [
      '### Крутой Player',
      'Слушать вместе · **' + members + '/' + capacity + ' в комнате**',
      'Пригласил ' + sender,
    ];
    if (track) {
      const time = clockTime(track.position) + (track.duration > 0 ? ' / ' + clockTime(track.duration) : '');
      lines.push('', '**' + (inviteText(track.title) || 'Без названия') + '**',
        inviteText(track.artist) || 'Неизвестный исполнитель', track.paused ? 'На паузе · ' + time : time);
    }
    const components = [];
    if (banner) {
      components.push({ type: ComponentType.MediaGallery, items: [{ media: { url: banner } }] });
    }
    components.push({
      type: ComponentType.Section,
      components: [{ type: ComponentType.TextDisplay, content: lines.join('\n') }],
      accessory: { type: ComponentType.Thumbnail, media: { url: thumbnail } },
    }, {
      type: ComponentType.ActionRow,
      components: [{
        type: ComponentType.Button, style: ButtonStyle.Link, label: 'Войти в комнату',
        url: 'https://' + match[1] + '.trycloudflare.com/join/' + match[2],
      }],
    });
    await channel.send({
      flags: MessageFlags.IsComponentsV2,
      components: [{ type: ComponentType.Container, accent_color: 0xc3ee7a, components }],
      ...(frame && { files: [{ attachment: frame, name: 'track.jpg' }] }),
      allowedMentions: { parse: [] },
    });
    message = 'Приглашение отправлено в чат войса.';
  } catch (error) {
    message = error instanceof BotError ? error.message : 'Не удалось отправить приглашение в чат войса.';
  }
  emit({ inviteRequest, message });
}

function audioDecoder(ffmpeg, path, position) {
  return spawn(ffmpeg, [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe',
    '-ss', position.toFixed(3), '-i', path, '-map', '0:a:0', '-vn', '-sn', '-dn',
    '-af', 'volume=0.5',
    '-ac', '2', '-ar', '48000', '-c:a', 'libopus', '-b:a', '128k', '-application', 'audio',
    '-frame_duration', '20', '-page_duration', '20000', '-f', 'opus', 'pipe:1',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
}

async function broadcast(client, config, signal, inputState, emit, setActivity) {
  let lastPhase;
  function report(phase, message, channel) {
    if (signal.aborted || phase === lastPhase) return;
    lastPhase = phase;
    emit({ phase, message, channel });
  }
  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Stop } });
  let channel, connection, decoder, previous, attempt, voiceChanged;
  const total = { millis: config.listening?.millis || 0, plays: config.listening?.plays || 0 };
  let stream, playCount, audience = false;
  let listeners = [], outputSignature;
  let nextPresence = 0;
  let failed = false;
  let disconnectedAt;
  let disconnected;

  function flushListening() {
    if (!stream?.pending) return;
    emit({ listening: { track: stream.view.track, millis: stream.pending, plays: stream.plays } });
    stream.pending = stream.plays = 0;
  }

  function sampleListening() {
    if (!stream?.view.track) return;
    const position = stream.resource.playbackDuration;
    const delta = position - stream.sampled;
    stream.sampled = position;
    if (!(delta > 0) || !audience) return;
    stream.pending += delta;
    total.millis += delta;
    playCount.millis += delta;
    const threshold = Math.min(30000, stream.view.duration > 0 ? stream.view.duration * 500 : 30000);
    if (!playCount.counted && playCount.millis >= threshold) {
      playCount.counted = true;
      stream.plays = 1;
      total.plays++;
    }
    if (stream.pending >= 1000) flushListening();
  }

  function publishPresence(view) {
    if (Date.now() < nextPresence || !client.isReady()) return;
    nextPresence = Date.now() + 1000;
    const minutes = Math.floor(total.millis / 60000);
    const listened = (minutes >= 60 ? Math.floor(minutes / 60) + ' ч ' : '') + (minutes % 60) + ' мин';
    const summary = total.plays + ' просл. · ' + listened;
    let text = summary;
    if (view?.track) {
      const playing = stream?.view.current === view.current && player.state.status === AudioPlayerStatus.Playing;
      const prefix = playing ? '▶ ' : (view.waiting || view.playing) && !failed ? '… ' : '⏸ ';
      let position = playing ? stream.position + stream.resource.playbackDuration / 1000 : view.position;
      if (view.duration > 0) position = Math.min(position, view.duration);
      const time = clockTime(position) + (view.duration > 0 ? '/' + clockTime(view.duration) : '');
      const suffix = ' · ' + time + ' · ' + summary;
      const budget = 128 - prefix.length - suffix.length;
      const name = [view.track.artist, view.track.title].filter(Boolean).join(' — ');
      const title = name.length <= budget ? name : name.slice(0, budget - 1).replace(/[\uD800-\uDBFF]$/u, '') + '…';
      text = prefix + title + suffix;
    }
    setActivity(text);
  }

  function stop() {
    sampleListening();
    flushListening();
    stream = undefined;
    const process = decoder;
    decoder = undefined;
    player.stop(true);
    process?.kill();
  }

  function fail(current) {
    if (decoder !== current) return;
    failed = true;
    stop();
    report('track-error', 'Бот не смог открыть звук текущего трека.');
  }

  function play(view, position) {
    stop();
    failed = false;
    const current = decoder = audioDecoder(config.ffmpeg, view.path, position);
    current.once('error', () => fail(current));
    current.once('exit', code => { if (code !== 0) fail(current); });
    const resource = createAudioResource(current.stdout, { inputType: StreamType.OggOpus, metadata: current });
    if (playCount?.current !== view.current) playCount = { current: view.current, millis: 0, counted: false };
    stream = { resource, view, position, sampled: 0, pending: 0, plays: 0 };
    player.play(resource);
  }

  player.on('error', error => fail(error.resource.metadata));
  player.on(AudioPlayerStatus.Playing, () => report('playing', 'Звук идёт в Discord.'));
  try {
    channel = await findVoiceChannel(client, config);
    signal.throwIfAborted();
    if (!channel.joinable || !channel.speakable) throw new BotError('Боту нужны права «Подключаться» и «Говорить» в этом канале.');
    if (channel.guild.members.me?.voice.channelId) throw new BotError('Этот бот уже подключён к голосовому каналу сервера.');
    connection = joinVoiceChannel({
      channelId: channel.id, guildId: channel.guild.id, adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: true, selfMute: false, daveEncryption: true,
    });
    connection.on('error', () => {});
    function updateAudience() {
      sampleListening();
      const audible = [...(channel.members?.values() || [])].filter(member => !member.user.bot && !member.voice.deaf);
      audience = !channel.guild.members.me?.voice?.mute && audible.length > 0;
      listeners = audible.map(member => member.id).filter(Boolean).sort();
    }
    updateAudience();
    voiceChanged = (before, after) => {
      if (before.channelId === channel.id || after.channelId === channel.id) updateAudience();
      if (before.channelId !== channel.id || after.channelId === channel.id) return;
      if (after.id === client.user.id) disconnected = 'Бот отключён от голосового канала.';
      if (disconnected) stop();
    };
    client.on(Events.VoiceStateUpdate, voiceChanged);
    await entersState(connection, VoiceConnectionStatus.Ready, AbortSignal.any([signal, AbortSignal.timeout(20000)]));
    connection.subscribe(player);
    inputState.invite = data => {
      if (disconnected || connection.state.status !== VoiceConnectionStatus.Ready) {
        return emit({ inviteRequest: data.inviteRequest, message: 'Бот ещё подключается к войсу.' });
      }
      void sendRoomInvite(channel, client, data, emit);
    };
    report('ready', 'Бот в войсе «' + channel.name + '».', {
      serverId: channel.guild.id, channelId: channel.id, name: channel.name, serverName: channel.guild.name,
    });
    while (!signal.aborted) {
      if (disconnected) throw new BotError(disconnected);
      const view = inputState.playback;
      const fresh = view && Date.now() - view.at < 8000;
      sampleListening();
      if (connection.state.status !== VoiceConnectionStatus.Ready) {
        stop();
        attempt = previous = undefined;
        disconnectedAt ??= Date.now();
        if (Date.now() - disconnectedAt > 15000) throw new BotError('Связь бота с голосовым каналом прервалась.');
        report('reconnecting', 'Бот переподключается к голосовому каналу…');
      } else {
        disconnectedAt = undefined;
        if (!fresh || !view.playing || view.waiting || !isAbsolute(view.path)) {
          stop();
          attempt = previous = undefined;
          if (fresh && view.waiting) report('waiting', 'Бот ждёт готовности трека.');
          else if (fresh) report('paused', 'Трансляция на паузе.');
          else report('ready', 'Бот в голосовом канале. Включи трек.');
        } else {
          const elapsed = Math.max(0, Date.now() - view.at) / 1000;
          const position = view.position + elapsed;
          const sameTrack = attempt?.current === view.current && attempt.path === view.path;
          const seeked = sameTrack && previous && Math.abs(view.position - previous.position - (view.at - previous.at) / 1000) > 1;
          if (!sameTrack || seeked) {
            attempt = view;
            if (view.duration && position >= view.duration) stop();
            else {
              report('buffering', 'Бот готовит звук трека…');
              play(view, position);
            }
          } else if (sameTrack && failed) report('track-error', 'Бот не смог открыть звук текущего трека.');
          previous = view;
        }
      }
      publishPresence(fresh ? view : null);
      const output = {
        botId: client.user.id, channelId: channel.id,
        current: fresh && audience && stream?.view.current === view.current
          && player.state.status === AudioPlayerStatus.Playing && connection.state.status === VoiceConnectionStatus.Ready
          ? view.current : null,
        listeners,
      };
      const signature = JSON.stringify(output);
      if (signature !== outputSignature) {
        outputSignature = signature;
        emit({ output });
      }
      await delay(160, undefined, { signal });
    }
  } finally {
    inputState.invite = undefined;
    if (voiceChanged) client.off(Events.VoiceStateUpdate, voiceChanged);
    stop();
    if (connection?.state.status !== VoiceConnectionStatus.Destroyed) connection?.destroy();
    // Let Discord confirm the leave before the next broadcast checks the bot's channel.
    for (let tries = 0; connection && channel.guild.members.me?.voice.channelId === channel.id && tries < 10; tries++) {
      await delay(120);
    }
  }
}

function connectionMessage(error) {
  return error instanceof BotError ? error.message : error.code === 'TokenInvalid'
    ? 'Discord отклонил токен бота.' : 'Не удалось подключиться к Discord. Проверь интернет и доступ бота к каналу.';
}

async function connectBot(token, signal) {
  for (let retry = 1000; ; retry = Math.min(retry * 2, 30000)) {
    signal.throwIfAborted();
    const client = new Client({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
      rest: { timeout: 8000, retries: 1 },
    });
    client.on(Events.Error, () => {});
    try {
      const ready = AbortSignal.any([signal, AbortSignal.timeout(18000)]);
      await Promise.all([once(client, Events.ClientReady, { signal: ready }), client.login(token)]);
      signal.throwIfAborted();
      return client;
    } catch (error) {
      await client.destroy();
      if (signal.aborted || error.code === 'TokenInvalid') throw error;
      send({ bot: 'connecting', message: 'Бот переподключается к Discord…' });
      await delay(retry, undefined, { signal });
    }
  }
}

async function serveBot(token, signal, inputState) {
  let client, current, activityTimer;
  let wantedActivity = '', publishedActivity = '', nextActivity = 0;
  function publishActivity() {
    activityTimer = undefined;
    if (signal.aborted || !client?.isReady() || wantedActivity === publishedActivity) return;
    const wait = nextActivity - Date.now();
    if (wait > 0) {
      activityTimer = setTimeout(publishActivity, wait);
      return;
    }
    nextActivity = Date.now() + 4200;
    try {
      client.user.setPresence({ activities: wantedActivity
        ? [{ name: 'Custom Status', type: ActivityType.Custom, state: wantedActivity }] : [] });
      publishedActivity = wantedActivity;
    } catch {
      // The visual status is independent of audio delivery.
    }
  }
  function setActivity(text) {
    wantedActivity = text;
    if (!activityTimer) publishActivity();
  }

  function receive(data) {
    if (data.start) {
      const prior = current;
      prior?.controller.abort();
      const { id } = data.start;
      const controller = new AbortController();
      const run = current = { id, controller, view: {} };
      const active = AbortSignal.any([signal, controller.signal]);
      const emit = value => send({ ...value, id });
      run.done = (async () => {
        await prior?.done;
        const ready = AbortSignal.any([active, AbortSignal.timeout(22000)]);
        emit({ phase: 'connecting', message: 'Подключаю к голосовому каналу…' });
        while (!client?.isReady()) await delay(200, undefined, { signal: ready });
        active.throwIfAborted();
        await broadcast(client, data.start, active, run.view, emit, setActivity);
      })().catch(error => {
        if (!active.aborted) emit({ phase: 'error', message: connectionMessage(error) });
      }).finally(() => {
        setActivity('');
        if (current === run) current = undefined;
        emit({ phase: 'closed', message: 'Трансляция в Discord остановлена.' });
      });
      return;
    }
    if (!current || data.id !== current.id) return;
    if (data.stop) current.controller.abort();
    else if (Object.hasOwn(data, 'playback')) {
      current.view.playback = data.playback && { ...data.playback, at: Date.now() };
    } else if (typeof data.inviteRequest === 'string') {
      if (current.view.invite) current.view.invite(data);
      else send({ id: current.id, inviteRequest: data.inviteRequest, message: 'Бот ещё подключается к войсу.' });
    }
  }
  inputState.receive = receive;
  for (const data of inputState.pending.splice(0)) receive(data);
  send({ bot: 'connecting', message: 'Подключаю бота к Discord…' });
  try {
    client = await connectBot(token, signal);
    send({ bot: 'online', message: 'Бот онлайн.' });
    void client.application.fetch().catch(() => {});
    if (!signal.aborted) await once(signal, 'abort');
  } finally {
    current?.controller.abort();
    await current?.done;
    clearTimeout(activityTimer);
    await client?.destroy();
  }
}

const mode = process.argv[2];
const controller = new AbortController();
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const inputState = { pending: [] };
const config = await new Promise((resolve, reject) => {
  let configured = false;
  input.on('line', line => {
    let data;
    try { data = JSON.parse(line); } catch (error) {
      if (!configured) reject(error);
      return;
    }
    if (!data || typeof data !== 'object') return;
    if (!configured) {
      configured = true;
      resolve(data);
    } else if (mode === 'gateway') {
      if (inputState.receive) inputState.receive(data);
      else inputState.pending.push(data);
    }
  });
  input.once('close', () => {
    if (mode === 'gateway') controller.abort();
    resolve(null);
  });
}).catch(() => null);
try {
  if (config) {
    if (mode === 'gateway') await serveBot(config.token, controller.signal, inputState);
    if (mode === 'inspect') send({ appId: (await discordRequest(config.token, '/applications/@me')).id });
    if (mode === 'icon') send(await setIcon(config));
    if (mode === 'resolve-invite') send(await resolveInvite(config));
  }
} catch (error) {
  if (!controller.signal.aborted) {
    send({ ...(mode === 'gateway' ? { bot: 'error' } : { phase: 'error' }), message: connectionMessage(error) });
    process.exitCode = 1;
  }
} finally {
  input.close();
  process.stdin.pause();
}
