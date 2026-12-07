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
  return { serverId: guild.id, channelId: channel.id };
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

async function sendRoomInvite(channel, client, { invitation, inviter, inviteRequest }) {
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
  send({ inviteRequest, message });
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

async function broadcast(config, signal, inputState) {
  let lastPhase;
  function report(phase, message) {
    if (signal.aborted || phase === lastPhase) return;
    lastPhase = phase;
    send({ phase, message });
  }
  report('connecting', 'Подключаю бота к Discord…');
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    rest: { timeout: 8000, retries: 1 },
  });
  client.on(Events.Error, () => {});
  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Stop } });
  let connection, decoder, previous, attempt;
  const total = { millis: config.listening?.millis || 0, plays: config.listening?.plays || 0 };
  let stream, playCount, audience = false;
  let lastPresence = '', nextPresence = 0;
  let failed = false;
  let disconnectedAt;
  let disconnected;

  function flushListening() {
    if (!stream?.pending) return;
    send({ listening: { track: stream.view.track, millis: stream.pending, plays: stream.plays } });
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
    if (text === lastPresence) return;
    nextPresence = Date.now() + 4200;
    try {
      client.user.setPresence({ activities: [{ name: 'Custom Status', type: ActivityType.Custom, state: text }] });
      lastPresence = text;
    } catch {
      // A reconnect or a rejected status update must not interrupt voice playback.
    }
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
    const ready = AbortSignal.any([signal, AbortSignal.timeout(18000)]);
    await Promise.all([once(client, Events.ClientReady, { signal: ready }), client.login(config.token)]);
    signal.throwIfAborted();
    void client.application.fetch().catch(() => {});
    const channel = await findVoiceChannel(client, config);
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
      audience = !channel.guild.members.me?.voice?.mute
        && Boolean(channel.members?.some(member => !member.user.bot && !member.voice.deaf));
    }
    updateAudience();
    client.on(Events.VoiceStateUpdate, (before, after) => {
      if (before.channelId === channel.id || after.channelId === channel.id) updateAudience();
      if (before.channelId !== channel.id || after.channelId === channel.id) return;
      if (after.id === client.user.id) disconnected = 'Бот отключён от голосового канала.';
      else if (after.id === config.userId) disconnected = 'Ты вышел из войса. Трансляция остановлена.';
      if (disconnected) stop();
    });
    await entersState(connection, VoiceConnectionStatus.Ready, AbortSignal.any([signal, AbortSignal.timeout(20000)]));
    connection.subscribe(player);
    inputState.invite = data => {
      if (disconnected || connection.state.status !== VoiceConnectionStatus.Ready) {
        return send({ inviteRequest: data.inviteRequest, message: 'Бот ещё подключается к войсу.' });
      }
      void sendRoomInvite(channel, client, data);
    };
    report('ready', 'Бот в войсе «' + channel.name + '».');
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
      await delay(160, undefined, { signal });
    }
  } finally {
    inputState.invite = undefined;
    stop();
    if (connection?.state.status !== VoiceConnectionStatus.Destroyed) connection?.destroy();
    client.destroy();
  }
}

const mode = process.argv[2];
const controller = new AbortController();
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const inputState = {};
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
    } else if (mode === 'broadcast') {
      if (Object.hasOwn(data, 'playback')) inputState.playback = data.playback && { ...data.playback, at: Date.now() };
      if (typeof data.inviteRequest === 'string') {
        if (inputState.invite) inputState.invite(data);
        else send({ inviteRequest: data.inviteRequest, message: 'Бот ещё подключается к войсу.' });
      }
    }
  });
  input.once('close', () => {
    if (mode === 'broadcast') controller.abort();
    resolve(null);
  });
}).catch(() => null);
try {
  if (config) {
    if (mode === 'broadcast') await broadcast(config, controller.signal, inputState);
    if (mode === 'inspect') send({ appId: (await discordRequest(config.token, '/applications/@me')).id });
    if (mode === 'icon') send(await setIcon(config));
    if (mode === 'resolve-invite') send(await resolveInvite(config));
  }
} catch (error) {
  if (!controller.signal.aborted) {
    const message = error instanceof BotError ? error.message : error.code === 'TokenInvalid'
      ? 'Discord отклонил токен бота.' : 'Не удалось подключиться к Discord. Проверь интернет и доступ бота к каналу.';
    send({ phase: 'error', message });
    process.exitCode = 1;
  }
} finally {
  input.close();
  process.stdin.pause();
}
