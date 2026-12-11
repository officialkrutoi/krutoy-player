import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { setupLocalVolume } from './discord-local-volume.mjs';

const [clientId, playerPid, cloudflared] = process.argv.slice(2);
const pid = Number(playerPid);
if (!/^\d{17,20}$/.test(clientId || '') || !Number.isInteger(pid) || pid <= 0) process.exit(1);

const playerIcon = 'https://raw.githubusercontent.com/officialkrutoi/krutoy-player/2c4e7b17308d0823d4ead90e95d8bffba2f65569/discord-presence-icon.png';

function frame(opcode, body) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  const header = Buffer.alloc(8);
  header.writeUInt32LE(opcode);
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data]);
}

let socket, retry, sendTimer, coverRetry;
let ready = false;
let closed = false;
let rejected = false;
let sequence = 0;
let lastUpdate = 0;
let lastActivity;
let lastActivityNonce;
let request;
let visible = false;
let hosting = false;
let artistStatus = false;
let room;
let refusedRoom;
let confirmedInvite;
const joinRequests = new Map();
const replies = new Set();
const voiceRequests = new Map();
const inviteCode = /^[a-z0-9-]{1,63}\.[A-Za-z0-9_-]{24}$/;
let artwork;
let publishedCover;
let publishedInvite;
let publishedInviteType;
let tunnel;
let waitForCover = 0;
let phase;

const localVolume = setupLocalVolume(clientId, (cmd, args, timeout = 4000) => {
  if (!ready || !socket?.writable) return Promise.reject(Error('Discord отключён.'));
  return new Promise((resolve, reject) => {
    const nonce = String(++sequence);
    const deadline = setTimeout(() => {
      voiceRequests.delete(nonce);
      reject(Error('Discord не ответил.'));
    }, timeout);
    voiceRequests.set(nonce, { resolve, reject, deadline });
    socket.write(frame(1, { cmd, args, nonce }));
  });
}, value => roomEvent('voice-volume', value), value => roomEvent('voice-credential', { value }));

function status(value) {
  if (closed || phase === value) return;
  phase = value;
  process.stdout.write(value + '\n');
}

function stopTunnel() {
  const current = tunnel;
  tunnel = undefined;
  if (!current) return;
  clearTimeout(current.timeout);
  current.process?.kill();
  current.server.close();
  current.server.closeAllConnections();
}

function openArtworkTunnel() {
  if (!ready || rejected || !artwork || tunnel || closed) return;
  if (Date.now() < waitForCover) {
    coverRetry ??= setTimeout(() => {
      coverRetry = undefined;
      openArtworkTunnel();
    }, waitForCover - Date.now());
    return;
  }
  const server = createServer((incoming, response) => {
    const image = artwork;
    if (!image || incoming.url !== image.path || !['GET', 'HEAD'].includes(incoming.method)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': image.contentType,
      'Content-Length': image.bytes.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(incoming.method === 'HEAD' ? undefined : image.bytes);
  });
  const current = tunnel = { server };
  const failed = () => {
    if (tunnel !== current) return;
    stopTunnel();
    waitForCover = Date.now() + 30000;
    status('cover-unavailable');
    publish();
    openArtworkTunnel();
  };
  server.once('error', failed);
  server.listen(0, '127.0.0.1', () => {
    if (tunnel !== current) return;
    const child = current.process = spawn(cloudflared, [
      'tunnel', '--protocol', 'http2', '--url', 'http://127.0.0.1:' + server.address().port,
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    child.once('error', failed);
    child.once('exit', failed);
    current.timeout = setTimeout(failed, 30000);
    const lines = createInterface({ input: child.stderr });
    let publicUrl;
    let registered = false;
    lines.on('line', line => {
      if (tunnel !== current || current.url) return;
      publicUrl ??= /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/.exec(line)?.[0];
      registered ||= line.includes('Registered tunnel connection');
      if (!publicUrl || !registered) return;
      current.url = publicUrl;
      clearTimeout(current.timeout);
      status('connected');
      publish();
    });
  });
}

function changeArtwork(encoded) {
  if (artwork?.encoded === encoded) return;
  artwork = undefined;
  if (typeof encoded !== 'string' || encoded.length > 180000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 4 || bytes.readUInt16BE() !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return;
  artwork = {
    encoded, bytes,
    path: '/cover/' + randomBytes(18).toString('base64url') + '.jpg',
    contentType: 'image/jpeg',
  };
  openArtworkTunnel();
}

function activity() {
  const track = visible && request;
  const host = hosting || Boolean(room);
  if (!track && !host) return null;
  const type = track?.paused || (!track && !room) ? 2 : 0;
  const current = { type, status_display_type: 0, details: 'Веду комнату' };
  if (track) {
    const { title, artist, start, end, paused, position } = track;
    const seconds = position || 0;
    const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    current.status_display_type = artistStatus ? 1 : 0;
    current.details = paused ? (title.slice(0, 100) + ' · Пауза ' + time).slice(0, 128) : title;
    current.state = host ? ('Веду комнату · ' + artist).slice(0, 128) : artist;
    const cover = tunnel?.url && artwork ? tunnel.url + artwork.path : null;
    if (cover) current.assets = { large_image: cover };
    if (!paused) {
      current.timestamps = { start };
      if (Number.isSafeInteger(end) && end > start) current.timestamps.end = end;
      const label = host ? 'Крутой Player · Веду комнату' : 'Крутой Player';
      current.assets = cover
        ? { large_image: cover, small_image: playerIcon, small_text: label }
        : { large_image: playerIcon, large_text: label };
    }
  }
  if (room && room.members < room.capacity && refusedRoom !== room.invite + ':' + type) {
    current.party = { id: createHash('sha256').update(room.invite).digest('base64url'), size: [room.members, room.capacity], privacy: 0 };
    current.secrets = { join: room.invite };
    current.instance = true;
  }
  return current;
}

function activityFrame(value) {
  lastActivityNonce = String(++sequence);
  return frame(1, { cmd: 'SET_ACTIVITY', nonce: lastActivityNonce, args: { pid, activity: value } });
}

function roomEvent(type, value = {}) {
  process.stdout.write(JSON.stringify({ type, ...value }) + '\n');
}

function replyJoin({ userId, accept }) {
  const expires = joinRequests.get(userId);
  joinRequests.delete(userId);
  if (!ready || !room || !expires || expires < Date.now() || (accept && room.members >= room.capacity)) {
    roomEvent('reply-error');
    return;
  }
  const nonce = String(++sequence);
  replies.add(nonce);
  socket.write(frame(1, { nonce, cmd: accept ? 'SEND_ACTIVITY_JOIN_INVITE' : 'CLOSE_ACTIVITY_REQUEST', args: { user_id: userId } }));
}

function publish() {
  clearTimeout(sendTimer);
  if (!ready || rejected || closed) return;
  const value = activity();
  const key = JSON.stringify(value);
  if (key === lastActivity || (!value && lastActivity === undefined)) return;
  const withdrawingInvite = Boolean(publishedInvite && publishedInvite !== value?.secrets?.join);
  const remaining = withdrawingInvite ? 0 : lastUpdate + 4100 - Date.now();
  if (remaining > 0) {
    sendTimer = setTimeout(publish, remaining);
    return;
  }
  lastUpdate = Date.now();
  lastActivity = key;
  publishedCover = tunnel?.url && value?.assets?.large_image?.startsWith(tunnel.url + '/cover/');
  publishedInvite = value?.secrets?.join;
  publishedInviteType = value?.type;
  socket.write(activityFrame(value));
}

function connect(index = 0) {
  if (closed) return;
  const pipe = createConnection('\\\\?\\pipe\\discord-ipc-' + index);
  socket = pipe;
  let buffer = Buffer.alloc(0);
  pipe.setTimeout(3000, () => pipe.destroy());
  pipe.on('error', () => pipe.destroy());
  pipe.once('connect', () => pipe.write(frame(0, { v: 1, client_id: clientId })));
  pipe.on('data', data => {
    buffer = Buffer.concat([buffer, data]);
    while (buffer.length >= 8) {
      const opcode = buffer.readUInt32LE();
      const size = buffer.readUInt32LE(4);
      if (size > 262144 || opcode === 2) { pipe.destroy(); return; }
      if (buffer.length < size + 8) break;
      const body = buffer.subarray(8, size + 8);
      buffer = buffer.subarray(size + 8);
      if (opcode === 3) { pipe.write(frame(4, body)); continue; }
      if (opcode !== 1) continue;
      let payload;
      try { payload = JSON.parse(body); } catch { pipe.destroy(); return; }
      if (payload?.evt === 'READY' && !ready) {
        ready = true;
        pipe.setTimeout(0);
        const userId = payload.data?.user?.id;
        if (typeof userId === 'string' && /^\d{17,20}$/.test(userId)) {
          roomEvent('account', { userId });
          localVolume.ready(userId);
        }
        for (const evt of ['ACTIVITY_JOIN', 'ACTIVITY_JOIN_REQUEST']) {
          pipe.write(frame(1, { cmd: 'SUBSCRIBE', evt, nonce: String(++sequence) }));
        }
        status('connected');
        openArtworkTunnel();
        publish();
      } else if (ready && payload?.cmd === 'DISPATCH' && payload.evt === 'ACTIVITY_JOIN' && inviteCode.test(payload.data?.secret || '')) {
        roomEvent('join', { invite: payload.data.secret });
      } else if (ready && room && payload?.cmd === 'DISPATCH' && payload.evt === 'ACTIVITY_JOIN_REQUEST') {
        const user = payload.data?.user;
        if (!/^\d{17,20}$/.test(user?.id || '')) continue;
        for (const [id, expires] of joinRequests) if (expires < Date.now()) joinRequests.delete(id);
        if (joinRequests.has(user.id) || joinRequests.size >= 24) continue;
        joinRequests.set(user.id, Date.now() + 30000);
        roomEvent('request', { userId: user.id, name: String(user.global_name || user.username || 'Участник Discord').slice(0, 64) });
      } else if (voiceRequests.has(payload?.nonce)) {
        const request = voiceRequests.get(payload.nonce);
        voiceRequests.delete(payload.nonce);
        clearTimeout(request.deadline);
        if (payload.evt === 'ERROR') request.reject(Error('Discord отклонил запрос.'));
        else request.resolve(payload.data);
      } else if (replies.delete(payload?.nonce)) {
        if (payload.evt === 'ERROR') roomEvent('reply-error');
      } else if (ready && payload?.evt === 'ERROR' && payload.nonce === lastActivityNonce) {
        if (publishedCover && tunnel) {
          stopTunnel();
          artwork = undefined;
          status('cover-unavailable');
          publish();
        } else if (publishedInvite) {
          refusedRoom = publishedInvite + ':' + publishedInviteType;
          confirmedInvite = undefined;
          joinRequests.clear();
          roomEvent('unavailable');
          publish();
        } else {
          rejected = true;
          stopTunnel();
          status('rejected');
        }
      } else if (ready && payload?.cmd === 'SET_ACTIVITY' && payload.nonce === lastActivityNonce
          && publishedInvite && publishedInvite === room?.invite && confirmedInvite !== publishedInvite) {
        confirmedInvite = publishedInvite;
        roomEvent('invite-ready');
      }
    }
  });
  pipe.once('close', () => {
    const previouslyReady = ready;
    ready = rejected = false;
    localVolume.disconnect();
    for (const request of voiceRequests.values()) {
      clearTimeout(request.deadline);
      request.reject(Error('Discord отключён.'));
    }
    voiceRequests.clear();
    joinRequests.clear();
    replies.clear();
    refusedRoom = undefined;
    confirmedInvite = undefined;
    lastActivity = undefined;
    stopTunnel();
    clearTimeout(sendTimer);
    if (closed) return;
    status('waiting');
    const next = previouslyReady ? 0 : (index + 1) % 10;
    retry = setTimeout(() => connect(next), next === 0 ? 5000 : 25);
  });
}

const input = createInterface({ input: process.stdin });
input.on('line', line => {
  let value;
  try { value = JSON.parse(line); } catch { return; }
  if (value?.reply) { replyJoin(value.reply); return; }
  if (value?.voiceVolume) { localVolume.command(value.voiceVolume); return; }
  if (value?.voiceCredential) { localVolume.restore(value.voiceCredential); return; }
  visible = value?.visible === true;
  hosting = visible && value?.hosting === true;
  artistStatus = value?.artistStatus === true;
  request = visible ? value.track : null;
  if (room?.invite !== value?.room?.invite) {
    refusedRoom = undefined;
    confirmedInvite = undefined;
    joinRequests.clear();
  }
  room = value?.room && inviteCode.test(value.room.invite) ? value.room : null;
  if (room && room.members >= room.capacity) confirmedInvite = undefined;
  changeArtwork(request?.thumbnail);
  publish();
});
input.on('close', () => {
  closed = true;
  clearTimeout(retry);
  clearTimeout(sendTimer);
  clearTimeout(coverRetry);
  stopTunnel();
  if (ready && lastActivity && lastActivity !== 'null') socket.end(activityFrame(null));
  else socket?.destroy();
  setTimeout(() => socket?.destroy(), 250).unref();
});

status('waiting');
connect();
