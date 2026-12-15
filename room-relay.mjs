import { createServer } from 'node:http';
import { createReadStream, createWriteStream, readFileSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createHash, randomBytes } from 'node:crypto';

const rooms = new Map();
const token = () => randomBytes(18).toString('base64url');
const creationKey = token();
const maxManifest = 16 * 1024 * 1024;
// Keep each HTTP request small enough for the tunnel, regardless of the file size.
const pieceSize = 4 * 1024 * 1024;
function readFormatTable() {
  try {
    return readFileSync(new URL('./media-formats.json', import.meta.url), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return readFileSync(new URL('./ui/media-formats.json', import.meta.url), 'utf8');
  }
}
const formats = new Map(Object.entries(JSON.parse(readFormatTable())));
const imageFormats = new Map([['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'], ['.webp', 'image/webp'], ['.gif', 'image/gif'], ['.bmp', 'image/bmp']]);

async function readManifest(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxManifest) throw Error('Очередь слишком большая.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks));
}

const permissions = new Set(['review', 'auto', 'blocked']);
const minCapacity = 2;
const maxCapacity = 10;
const canSuggest = (room, key) => room.guests.get(key)?.permission || room.permission;
function addRoomEvent(room, kind, sender, title = '') {
  room.queueEvents.push({ id: token(), kind, sender, title });
  room.queueEvents = room.queueEvents.slice(-50);
}

const nickname = (value, fallback) => String(value || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 32) || fallback;
const participantId = secret => typeof secret === 'string' && /^[a-f0-9-]{36}$/i.test(secret)
  ? createHash('sha256').update(secret).digest('base64url') : null;
const discordId = id => typeof id === 'string' && /^\d{17,20}$/.test(id);
const discordVoiceProof = (code, id) => createHash('sha256').update(code + ':' + id).digest('hex');
const thumbnail = data => typeof data === 'string' && data.length <= 24000
  && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(data) ? data : null;

function transferState(proposal) {
  if (!proposal || proposal.state === 'ready') return undefined;
  const { media, cover } = proposal;
  return { state: proposal.state, percent: Math.min(99, Math.floor(100 * ((media.received + (media.inFlight || 0) + (cover?.received || 0) + (cover?.inFlight || 0))
    / (media.size + (cover?.size || 0))))) };
}

function failTransfer(proposal) {
  if (proposal.state !== 'loading') return;
  proposal.state = 'error';
  proposal.controller.abort();
  for (const file of [proposal.media, proposal.cover].filter(Boolean)) {
    const remove = () => rm(file.path, { force: true }).catch(() => {});
    if (file.writing) void file.writing.finally(remove).catch(() => {});
    else void remove();
  }
}

function stopUploads(room, key) {
  for (const proposal of room.proposals.values()) if (!key || proposal.owner === key) failTransfer(proposal);
}

function publicState(room, host = false, guestKey) {
  const { tracks, playback, guests, capacity, proposals, permission, readiness } = room;
  const now = Date.now();
  return {
    tracks: [...tracks.values()].map(track => {
      const { id, title, artist, album, albumArtist, duration, mime, cover, thumb, video, sender, extension, proposal } = track;
      const upload = proposals.get(proposal);
      const uploadedCover = upload?.cover && upload.cover.received === upload.cover.size;
      return { id, title, artist, album, albumArtist, duration, video, sender, extension, proposal, transfer: transferState(upload), coverOriginal: Boolean(uploadedCover),
        playable: Boolean(mime) && (!upload || upload.state === 'ready'), cover: Boolean(cover || uploadedCover || thumb) };
    }),
    queueEvents: room.queueEvents,
    ...(host && { queueActions: room.queueActions }),
    hostName: room.hostName,
    supportsFileTransfers: true,
    supportsSharedSeek: true,
    supportsSharedSkip: true,
    supportsSelectionLoop: true,
    supportsQueueLoop: true,
    supportsRepeatMode: true,
    supportsRemoveCurrent: true,
    repeatMode: playback.repeatMode || (playback.loopingSelection ? 'all' : 'off'),
    supportsLoopFiles: true,
    loopingSelection: Boolean(playback.loopingSelection),
    discordBroadcast: Boolean(room.discordBroadcast),
    ...(!host && room.discordOutput && {
      discordOutput: {
        botId: room.discordOutput.botId,
        channelId: room.discordOutput.channelId,
        listening: playback.playing && room.discordOutput.listeners.has(guests.get(guestKey)?.discordProof),
      },
    }),
    playbackPresence: [
      { name: room.hostName, self: host, state: !playback.current ? 'idle'
        : readiness && !readiness.host ? 'loading' : playback.playing ? 'playing' : 'ready' },
      ...[...guests].map(([key, guest]) => ({ name: guest.name, self: key === guestKey,
        state: !playback.current ? 'idle'
          : guest.failed === playback.current ? 'error'
          : guest.buffering === playback.current ? 'loading'
          : playback.playing && guest.listening === playback.current ? 'playing'
          : guest.loaded === playback.current ? 'ready' : 'pending' })),
    ],
    peers: [...(host ? [] : [room.hostName]), ...[...guests].filter(([key, guest]) => key !== guestKey && guest.listening === playback.current).map(([, guest]) => guest.name)],
    peerProfiles: [
      ...(host ? [] : [{ id: room.hostProfile, name: room.hostName, listening: playback.playing, recap: room.recap }]),
      ...[...guests].filter(([key]) => key !== guestKey).map(([, guest]) => ({
        id: guest.profile, name: guest.name, listening: Boolean(playback.current && guest.listening === playback.current),
        recap: guest.recap,
      })),
    ],
    ...playback, members: 1 + guests.size, capacity, now,
    approval: (host ? permission : canSuggest(room, guestKey)) !== 'auto',
    permission: host ? permission : canSuggest(room, guestKey),
    buffering: playback.current ? [...guests.values()].filter(guest => guest.buffering === playback.current).length : 0,
    ...(host && { participants: [...guests.values()].map(({id, number, permission, name}) => ({id, number, permission, name})) }),
    listeners: playback.playing ? 1 + [...guests.values()].filter(guest => guest.listening === playback.current).length : 0,
    waiting: Boolean(readiness), readyCycle: readiness?.cycle,
    ready: readiness ? Number(readiness.host) + [...readiness.guests].filter(key => guests.has(key)).length : 0,
    ...(host && { proposals: [...proposals.values()].filter(item => item.approved || item.state === 'ready')
      .map(item => ({ id: item.id, title: item.title, artist: item.artist, album: item.album, albumArtist: item.albumArtist,
        duration: item.duration, video: item.video, forLoop: item.forLoop,
        approved: item.approved, extension: item.extension, sender: item.sender, senderProfile: item.senderProfile, thumb: item.thumb,
        cover: Boolean(item.cover && item.cover.received === item.cover.size), before: item.before, previous: item.previous, transfer: transferState(item),
        localMedia: item.state === 'ready' ? item.media.path : undefined })) }),
  };
}

async function streamTrack(req, res, track, reply, room, guest) {
  if (!track?.mime) return reply(404, { error: 'Трек недоступен.' });
  const upload = track.media ? track : room.proposals.get(track.proposal);
  if (upload && upload.state !== 'ready') return reply(404, { error: 'Файл ещё загружается.' });
  const path = upload?.media.path ?? track.path;
  const file = await stat(path).catch(() => null);
  const length = file?.isFile() ? file.size : 0;
  if (!length || (guest !== room.host && !room.guests.has(guest)) ||
      (upload ? room.proposals.get(upload.id) !== upload || upload.state !== 'ready' : room.tracks.get(track.id)?.path !== path)) {
    return reply(404, { error: 'Файл недоступен.' });
  }
  const range = req.headers.range;
  let start = 0;
  let end = length - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) start = Math.max(0, length - Number(match[2]));
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start > end) {
      return res.writeHead(416, { 'Content-Range': 'bytes */' + length }).end();
    }
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + length);
  }
  res.writeHead(range ? 206 : 200, {
    'Content-Type': track.mime, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
  });
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(path, { start, end });
  room.streams.set(stream, { id: track.id, guest });
  res.on('close', () => stream.destroy());
  stream.on('close', () => room.streams.delete(stream));
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

function stopStreams(room, predicate = () => true) {
  for (const [stream, info] of room.streams) if (predicate(info)) stream.destroy();
}

async function sendCover(room, id, guest, cover, thumb, res, reply) {
  const file = cover && await stat(cover.path).catch(() => null);
  if (guest !== room.host && !room.guests.has(guest)) return reply(403, {});
  if (file?.isFile() && (cover.received === undefined || cover.received === cover.size)) {
    res.writeHead(200, { 'Content-Type': cover.mime, 'Content-Length': file.size, 'X-Content-Type-Options': 'nosniff' });
    const stream = createReadStream(cover.path);
    room.streams.set(stream, { id, guest });
    res.on('close', () => stream.destroy());
    stream.on('close', () => room.streams.delete(stream));
    stream.on('error', () => res.destroy());
    return stream.pipe(res);
  }
  if (!thumb) return reply(404, {});
  const bytes = Buffer.from(thumb.slice('data:image/jpeg;base64,'.length), 'base64');
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length, 'X-Content-Type-Options': 'nosniff' });
  return res.end(bytes);
}

function expireGuests(room) {
  const now = Date.now();
  for (const [key, guest] of room.guests) {
    if (now - guest.seen < 45000) continue;
    room.guests.delete(key);
    addRoomEvent(room, 'leave', guest.name);
    stopStreams(room, info => info.guest === key);
    stopUploads(room, key);
  }
}

function joinPage(req, res, code, room) {
  if (room) expireGuests(room);
  const invite = room?.inviteHost && room.inviteHost + '.' + code;
  const full = room && room.guests.size >= room.capacity - 1;
  const title = !invite ? 'Комната закрыта' : full ? 'В комнате нет свободных мест' : 'Слушать вместе';
  const action = invite && !full
    ? `<a href="krutoy-player://join/${invite}">Открыть Крутой Player</a>
       <p>Если плеер не открылся, вставь этот код в «Слушать вместе».</p><code>${invite}</code>`
    : '';
  res.writeHead(!invite ? 404 : full ? 409 : 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  res.end(req.method === 'HEAD' ? undefined : `<!doctype html>
    <html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} · Крутой Player</title>
    <style>
      * { box-sizing: border-box }
      body { background: #171717; color: #f5f5f5; font: 16px/1.5 system-ui,sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px }
      main { width: min(100%, 480px); background: #222; border: 1px solid #3a3a3a; border-radius: 12px; padding: 26px }
      h1 { margin: 0 0 18px; font-size: 24px }
      a { display: inline-block; padding: 8px 14px; border-radius: 8px; background: #f1f1f1; color: #171717; font-weight: 650; text-decoration: none }
      a:hover { background: #dcdcdc }
      p, code { color: #bdbdbd }
      code { overflow-wrap: anywhere }
    </style>
    <main><h1>${title}</h1>${action}</main></html>`);
}

const server = createServer(async (req, res) => {
  if (['http://tauri.localhost', 'https://tauri.localhost', 'http://127.0.0.1:1420'].includes(req.headers.origin)) {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const reply = (code, value) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  try {
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    const url = new URL(req.url, 'http://localhost');
    const [, prefix, code, action, id] = url.pathname.split('/');
    const post = req.method === 'POST';
    const key = /^Bearer ([\w-]+)$/.exec(req.headers.authorization || '')?.[1];
    if (prefix === 'join' && /^[A-Za-z0-9_-]{24}$/.test(code || '') && !action && ['GET', 'HEAD'].includes(req.method)) {
      return joinPage(req, res, code, rooms.get(code));
    }
    if (prefix !== 'rooms') return reply(404, {});
    if (!code && post) {
      if (key !== creationKey) return reply(403, {});
      if (rooms.size) return reply(409, { error: 'Комната уже открыта.' });
      const code = token();
      const host = token();
      const rawCapacity = Number(url.searchParams.get('capacity') || minCapacity);
      const capacity = Number.isInteger(rawCapacity)
        ? Math.min(maxCapacity, Math.max(minCapacity, rawCapacity)) : minCapacity;
      const permission = permissions.has(url.searchParams.get('approval')) ? url.searchParams.get('approval') : 'review';
      const inviteHost = url.searchParams.get('inviteHost');
      const storage = await mkdtemp(join(process.env.PLAYER_ROOM_STORAGE || tmpdir(), 'room-'));
      if (rooms.size) {
        await rm(storage, { recursive: true, force: true });
        return reply(409, { error: 'Комната уже открыта.' });
      }
      rooms.set(code, { host, inviteHost: /^[a-z0-9-]{1,63}$/.test(inviteHost || '') ? inviteHost : null,
        hostProfile: participantId(url.searchParams.get('profile')), hostName: nickname(url.searchParams.get('nick'), 'Ведущий'), queueActions: [], queueEvents: [], capacity, permission, nextGuest: 1, guests: new Map(), tracks: new Map(), streams: new Map(), proposals: new Map(), storage, playback: { current: null, playing: false, position: 0, at: Date.now() } });
      return reply(201, { code, key: host, host: true });
    }
    const room = rooms.get(code);
    if (!room) return reply(404, { error: 'Комната закрыта или код неверный.' });
    expireGuests(room);
    if (action === 'join' && post) {
      const attempt = url.searchParams.get('attempt');
      if (!/^[a-f0-9-]{36}$/.test(attempt || '')) return reply(400, {});
      let entry = [...room.guests].find(([, guest]) => guest.attempt === attempt);
      if (!entry) {
        if (room.guests.size >= room.capacity - 1) return reply(409, { error: 'В комнате нет свободных мест.' });
        const number = room.nextGuest++;
        entry = [token(), { attempt, id: token(), profile: participantId(url.searchParams.get('profile')), number, name: nickname(url.searchParams.get('nick'), 'Участник ' + number) }];
        addRoomEvent(room, 'join', entry[1].name);
      }
      entry[1].seen = Date.now();
      room.guests.set(...entry);
      return reply(200, { code, key: entry[0], host: false });
    }
    if (action === 'audio' && ['GET', 'HEAD'].includes(req.method)) {
      const guest = url.searchParams.get('access');
      if (!room.guests.has(guest)) return reply(403, {});
      return await streamTrack(req, res, room.tracks.get(id), reply, room, guest);
    }
    if (action === 'proposal-media' && ['GET', 'HEAD'].includes(req.method)) {
      if (url.searchParams.get('access') !== room.host) return reply(403, {});
      return await streamTrack(req, res, room.proposals.get(id), reply, room, room.host);
    }
    if (action === 'proposal-cover' && req.method === 'GET') {
      if (url.searchParams.get('access') !== room.host) return reply(403, {});
      const proposal = room.proposals.get(id);
      if (!proposal) return reply(404, {});
      return await sendCover(room, id, room.host, proposal.cover, proposal.thumb, res, reply);
    }
    if (action === 'cover' && req.method === 'GET') {
      const guest = url.searchParams.get('access');
      if (!room.guests.has(guest)) return reply(403, {});
      const track = room.tracks.get(id);
      if (!track) return reply(404, {});
      const proposal = room.proposals.get(track.proposal);
      return await sendCover(room, id, guest, proposal?.cover || track.cover, proposal?.thumb || track.thumb, res, reply);
    }
    const isHost = key === room.host;
    if (!isHost && !room.guests.has(key)) return reply(403, {});
    if (!isHost) {
      const guest = room.guests.get(key);
      guest.seen = Date.now();
      if (!action && req.method === 'GET') {
        if (url.searchParams.has('nick')) guest.name = nickname(url.searchParams.get('nick'), 'Участник ' + guest.number);
        guest.listening = url.searchParams.get('listening');
        guest.buffering = url.searchParams.get('buffering');
        guest.loaded = url.searchParams.get('loaded');
        guest.failed = url.searchParams.get('failed');
        const proof = url.searchParams.get('discord');
        guest.discordProof = /^[\da-f]{64}$/.test(proof || '') ? proof : null;
      }
    }
    if (!action && req.method === 'GET') return reply(200, publicState(room, isHost, key));
    if (action === 'recap' && post) {
      const { year, minutes } = await readManifest(req);
      const participant = isHost ? room : room.guests.get(key);
      if (rooms.get(code) !== room || !participant) return reply(404, {});
      if (!Number.isInteger(year) || year < 2026 || year > 9999
        || !Number.isSafeInteger(minutes) || minutes < 0 || minutes > 10000000) return reply(400, {});
      participant.recap = { year, minutes };
      return reply(200, {});
    }
    if (action === 'ready' && post && !isHost) {
      if (!room.readiness || room.playback.current !== id || room.readiness.cycle !== url.searchParams.get('cycle')) return reply(409, {});
      room.readiness.guests.add(key);
      return reply(200, {});
    }
    if (action === 'capacity' && post && isHost) {
      const { capacity } = await readManifest(req);
      if (rooms.get(code) !== room) return reply(404, { error: 'Комната закрыта.' });
      if (!Number.isInteger(capacity) || capacity < minCapacity || capacity > maxCapacity) {
        return reply(400, { error: 'Введи целое число от 2 до 10.' });
      }
      if (capacity <= room.guests.size) {
        return reply(409, { error: 'В комнате уже ' + (1 + room.guests.size) + ' чел.' });
      }
      room.capacity = capacity;
      return reply(200, publicState(room, true));
    }
    if (action === 'queue-added' && post && isHost) {
      const { title } = await readManifest(req);
      addRoomEvent(room, 'add', room.hostName, String(title || '').slice(0, 200));
      return reply(200, {});
    }
    if (action === 'edit-queue' && post) {
      if (!isHost && canSuggest(room, key) !== 'auto') return reply(403, { error: 'У тебя нет прав на это действие.' });
      const edit = await readManifest(req);
      if (rooms.get(code) !== room || (!isHost && !room.guests.has(key))) return reply(403, {});
      if (!isHost && canSuggest(room, key) !== 'auto') return reply(403, { error: 'У тебя нет прав на это действие.' });
      if (room.queueActions.length >= 100) return reply(429, {});
      if (edit?.kind === 'loopFiles') {
        const files = Array.isArray(edit.files) ? [...new Set(edit.files)] : [];
        if (!files.length || !files.every(id => {
          const item = room.proposals.get(id);
          return item?.owner === key && item.forLoop && item.approved && item.state === 'ready';
        })) return reply(409, { error: 'Не все треки цикла загружены.' });
        room.queueActions.push({ id: token(), kind: 'loopFiles', files, sender: room.guests.get(key).name, title: 'Треков: ' + files.length });
        return reply(200, {});
      }
      const ids = new Set(room.tracks.keys());
      if (edit?.kind !== 'loop') ids.delete(room.playback.current);
      const seek = edit?.kind === 'seek';
      const removeCurrent = edit?.kind === 'removeCurrent';
      const step = ['previous', 'next'].includes(edit?.kind);
      const playback = seek || removeCurrent || ['pause', 'resume', 'unloop'].includes(edit?.kind)
        || (['loopQueue', 'cycleRepeat'].includes(edit?.kind) && Boolean(room.playback.current));
      const needsTracks = ['remove', 'move', 'loop'].includes(edit?.kind);
      const tracks = new Set(Array.isArray(edit?.tracks) ? edit.tracks : [edit?.track]);
      if ((!step && !playback && !needsTracks && !['clear', 'loopQueue', 'cycleRepeat'].includes(edit?.kind))
        || (!step && (playback ? !room.playback.current : !ids.size))
        || (step && !(edit.kind === 'next' ? room.playback.canNext : room.playback.canPrevious))
        || (needsTracks && (!tracks.size || tracks.size > ids.size || [...tracks].some(id => !ids.has(id))))
        || (edit.kind === 'move' && (!ids.has(edit.anchor) || tracks.has(edit.anchor)))
        || (removeCurrent && edit.track !== room.playback.current)
        || (seek && (edit.track !== room.playback.current || !Number.isFinite(edit.position) || edit.position < 0))) {
        return reply(409, { error: 'Очередь уже изменилась.' });
      }
      const sender = isHost ? room.hostName : room.guests.get(key).name;
      const track = seek || step ? room.playback.current : tracks.values().next().value;
      const duration = room.tracks.get(track)?.duration;
      room.queueActions.push({ id: token(), kind: edit.kind, track, ...(needsTracks && { tracks: [...tracks] }), anchor: edit.anchor, after: edit.after === true,
        ...(seek && { position: Math.min(edit.position, duration > 0 ? duration : edit.position) }),
        sender, title: tracks.size > 1 ? 'Треков: ' + tracks.size : room.tracks.get(track)?.title || '' });
      return reply(200, {});
    }
    if (['room-permission', 'member-permission', 'kick'].includes(action) && post && isHost) {
      if (action === 'room-permission') {
        const { permission } = await readManifest(req);
        if (!permissions.has(permission)) return reply(400, {});
        room.permission = permission;
        for (const guestKey of room.guests.keys()) if (canSuggest(room, guestKey) === 'blocked') stopUploads(room, guestKey);
      } else {
        const member = [...room.guests].find(([, guest]) => guest.id === id);
        if (!member) return reply(404, { error: 'Участник уже вышел.' });
        if (action === 'kick') {
          room.guests.delete(member[0]);
          addRoomEvent(room, 'leave', member[1].name);
          stopStreams(room, info => info.guest === member[0]);
          stopUploads(room, member[0]);
        } else {
          const { permission } = await readManifest(req);
          if (permission !== 'default' && !permissions.has(permission)) return reply(400, {});
          member[1].permission = permission === 'default' ? undefined : permission;
          if (canSuggest(room, member[0]) === 'blocked') stopUploads(room, member[0]);
        }
      }
      return reply(200, publicState(room, true));
    }
    if (action === 'offer' && post && !isHost) {
      const entry = await readManifest(req);
      const permission = canSuggest(room, key);
      if (rooms.get(code) !== room || !room.guests.has(key) || permission === 'blocked') {
        return reply(403, { error: 'Ведущий отключил добавление треков.' });
      }
      const previous = entry.previous && { current: entry.previous.current };
      if (previous && (permission !== 'auto' || room.playback.canPrevious || previous.current !== room.playback.current)) {
        return reply(409, { error: 'История комнаты изменилась. Нажми «Предыдущий трек» ещё раз.' });
      }
      const extension = entry?.ext;
      const mime = formats.get(extension);
      const validSize = size => Number.isSafeInteger(size) && size > 0;
      if (!mime || !validSize(entry.size)
        || (entry.cover && (!validSize(entry.cover.size) || ![...imageFormats.values()].includes(entry.cover.mime)))) {
        return reply(400, { error: 'Не удалось открыть файл трека или обложку.' });
      }
      const id = token();
      const media = { path: join(room.storage, id + extension), mime, size: entry.size, received: 0 };
      const cover = entry.cover && { path: join(room.storage, id + '.cover'), mime: entry.cover.mime, size: entry.cover.size, received: 0 };
      const before = permission === 'auto' && entry.before !== room.playback.current && room.tracks.has(entry.before) ? entry.before : undefined;
      const guest = room.guests.get(key);
      const proposal = { id, mime, extension, media, cover, approved: permission === 'auto', before, previous, owner: key,
        forLoop: permission === 'auto' && entry.forLoop === true,
        state: 'loading', controller: new AbortController(), thumb: thumbnail(entry.thumb), sender: guest.name, senderProfile: guest.profile,
        title: String(entry.title || 'Трек').slice(0, 200), artist: String(entry.artist || '').slice(0, 150),
        album: typeof entry.album === 'string' ? entry.album.slice(0, 150) : '',
        albumArtist: typeof entry.albumArtist === 'string' ? entry.albumArtist.slice(0, 150) : '',
        duration: Number.isFinite(entry.duration) ? Math.max(0, entry.duration) : 0, video: mime.startsWith('video/') || ['.rm', '.rmvb'].includes(extension) };
      room.proposals.set(id, proposal);
      if (proposal.approved && !proposal.forLoop) addRoomEvent(room, previous ? 'previous' : 'add', proposal.sender, proposal.title);
      return reply(201, { id, approved: proposal.approved });
    }
    if (['piece', 'cancel-transfer', 'preview'].includes(action) && post && !isHost) {
      const proposal = room.proposals.get(id);
      if (!proposal || proposal.owner !== key) return reply(404, { error: 'Передача недоступна.' });
      if (action === 'cancel-transfer') {
        failTransfer(proposal);
        return reply(200, {});
      }
      if (action === 'preview') {
        const value = await readManifest(req);
        if (room.proposals.get(id) !== proposal || !room.guests.has(key)) return reply(404, {});
        const thumb = thumbnail(value?.thumb);
        if (!thumb) return reply(400, {});
        proposal.thumb = thumb;
        const track = [...room.tracks.values()].find(item => item.proposal === id);
        if (track) track.thumb = thumb;
        return reply(200, {});
      }
      if (canSuggest(room, key) === 'blocked') {
        failTransfer(proposal);
        return reply(403, { error: 'Ведущий отключил добавление треков.' });
      }
      const part = url.searchParams.get('part');
      const target = part === 'cover' ? proposal.cover : part === 'media' ? proposal.media : null;
      const offset = Number(url.searchParams.get('offset'));
      const declaredLength = req.headers['content-length'];
      const length = Number(url.searchParams.get('length') ?? declaredLength);
      if (!target || !Number.isSafeInteger(offset) || offset < 0
          || (declaredLength !== undefined && Number(declaredLength) !== length)
          || !Number.isSafeInteger(length) || length < 1 || length > pieceSize || length > target.size - offset) {
        req.resume();
        return reply(400, { error: 'Неверная часть файла.' });
      }
      if (proposal.state === 'error' || target.writing || offset > target.received) {
        req.resume();
        return reply(409, { error: 'Передача остановлена или часть файла уже записывается.' });
      }
      if (offset < target.received) {
        req.resume();
        return reply(offset + length <= target.received ? 200 : 409, { received: target.received });
      }
      const stream = createWriteStream(target.path, { flags: offset ? 'r+' : 'w', start: offset });
      target.inFlight = 0;
      target.writing = pipeline(req, async function* (source) {
        for await (const chunk of source) {
          target.inFlight += chunk.length;
          if (target.inFlight > length) throw Error('Часть файла больше указанного размера.');
          yield chunk;
        }
      }, stream, { signal: proposal.controller.signal });
      try {
        await target.writing;
        if (proposal.state === 'error' || target.inFlight !== length) return reply(409, { error: 'Часть файла получена не полностью.' });
        target.received += length;
        if (proposal.media.received === proposal.media.size && (!proposal.cover || proposal.cover.received === proposal.cover.size)) {
          proposal.state = 'ready';
        }
        return reply(200, { received: target.received });
      } finally {
        target.inFlight = 0;
        target.writing = null;
      }
    }
    if (['approve', 'reject'].includes(action) && post && isHost) {
      const item = room.proposals.get(id);
      if (!item || item.approved || item.state !== 'ready') return reply(409, {});
      if (action === 'approve') item.approved = true;
      else {
        room.proposals.delete(id);
        await Promise.all([item.media, item.cover].filter(Boolean).map(file => rm(file.path, { force: true })));
      }
      return reply(200, {});
    }
    if (action === 'leave' && post) {
      stopStreams(room, info => isHost || info.guest === key);
      if (isHost) {
        rooms.delete(code);
        stopUploads(room);
        await Promise.allSettled([...room.proposals.values()].flatMap(item => [item.media.writing, item.cover?.writing].filter(Boolean)));
        await rm(room.storage, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
      }
      else {
        const guest = room.guests.get(key);
        room.guests.delete(key);
        if (guest) addRoomEvent(room, 'leave', guest.name);
        stopUploads(room, key);
      }
      return reply(200, {});
    }
    if (action !== 'sync' || !post || !isHost) return reply(403, {});
    const value = await readManifest(req);
    if (rooms.get(code) !== room) return reply(404, {});
    if (typeof value.nick === 'string') room.hostName = nickname(value.nick, 'Ведущий');
    if (value.tracks !== undefined) {
      if (!Array.isArray(value.tracks)) return reply(400, {});
      const tracks = new Map();
      const included = new Set();
      for (const track of value.tracks) {
        if (!track || !/^\d+$/.test(track.id)) continue;
        const proposal = room.proposals.get(track.proposal);
        if (proposal?.approved) {
          const { title, artist, album, albumArtist, sender, extension, mime, video, duration, thumb } = proposal;
          tracks.set(track.id, { id: track.id, proposal: proposal.id, title, artist, album, albumArtist, sender, extension, mime, video, duration, thumb });
          included.add(proposal.id);
          proposal.synced = true;
          continue;
        }
        if (typeof track.path !== 'string' || !isAbsolute(track.path)) continue;
        const { id, path } = track;
        const coverMime = typeof track.cover === 'string' && isAbsolute(track.cover) && imageFormats.get(extname(track.cover).toLowerCase());
        tracks.set(id, { id, path, sender: room.hostName, extension: extname(path).toLowerCase(), thumb: thumbnail(track.thumb), title: String(track.title || 'Трек').slice(0, 200), artist: String(track.artist || '').slice(0, 150),
          album: typeof track.album === 'string' ? track.album.slice(0, 150) : '',
          albumArtist: typeof track.albumArtist === 'string' ? track.albumArtist.slice(0, 150) : '',
          duration: Number.isFinite(track.duration) ? Math.max(0, track.duration) : 0, mime: formats.get(extname(path).toLowerCase()), video: track.video === true,
          cover: coverMime ? { path: track.cover, mime: coverMime } : null });
      }
      for (const proposal of room.proposals.values()) {
        if (!included.has(proposal.id) && proposal.synced && proposal.state !== 'ready') {
          failTransfer(proposal);
          room.proposals.delete(proposal.id);
        }
      }
      stopStreams(room, ({ id }) => {
        if (!room.tracks.has(id)) return false;
        const previous = room.tracks.get(id);
        const next = tracks.get(id);
        return !next || next.path !== previous.path || next.proposal !== previous.proposal || next.cover?.path !== previous.cover?.path;
      });
      room.tracks = tracks;
    }
    if (Array.isArray(value.queueAck)) {
      const acknowledged = new Set(value.queueAck.slice(0, 100).filter(id => typeof id === 'string'));
      room.queueEvents.push(...room.queueActions.filter(edit => acknowledged.has(edit.id) && (edit.kind !== 'seek' || edit.track === value.current))
        .map(({ id, kind, sender, title }) => ({ id, kind, sender, title })));
      room.queueEvents = room.queueEvents.slice(-50);
      room.queueActions = room.queueActions.filter(edit => !acknowledged.has(edit.id));
    }
    const current = room.tracks.has(value.current) ? value.current : null;
    if (current && value.waiting === true) {
      if (room.playback.current !== current || !room.readiness || room.readiness.cycle !== value.waitCycle) {
        room.readiness = { guests: new Set(), cycle: value.waitCycle };
      }
      room.readiness.host = value.hostReady === true;
    } else room.readiness = null;
    room.playback = {
      current, playing: Boolean(current && value.playing === true && !room.readiness),
      canPrevious: value.canPrevious === true,
      canNext: value.canNext === true,
      loopingSelection: value.loopingSelection === true,
      repeatMode: value.loopingSelection ? (value.repeatMode === 'one' ? 'one' : 'all') : 'off',
      position: current && Number.isFinite(value.position) ? Math.max(0, value.position) : 0,
      seekRevision: current && Number.isSafeInteger(value.seekRevision) ? value.seekRevision : 0,
      peaks: Array.isArray(value.peaks) ? value.peaks.slice(0, 512).map(v => Math.max(0, Math.min(255, Number(v) || 0))) : [],
      at: Date.now(),
    };
    room.discordBroadcast = value.discordBroadcast === true;
    const output = value.discordOutput;
    room.discordOutput = room.discordBroadcast && discordId(output?.botId) && discordId(output.channelId) ? {
      botId: output.botId, channelId: output.channelId,
      listeners: new Set(room.playback.playing && output.track === current && Array.isArray(output.listeners)
        ? output.listeners.filter(discordId).map(id => discordVoiceProof(code, id)) : []),
    } : null;
    return reply(200, publicState(room, true));
  } catch {
    if (!res.headersSent && !res.destroyed) reply(400, { error: 'Не удалось обработать запрос комнаты.' });
    else res.destroy();
  }
});
server.requestTimeout = 0;
server.listen(Number(process.env.PORT || 8787), '127.0.0.1', () => {
  console.log('PLAYER_RELAY ' + server.address().port + ' ' + creationKey);
});
