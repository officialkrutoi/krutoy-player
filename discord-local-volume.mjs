import { createHash, randomBytes } from 'node:crypto';

const scopes = ['rpc', 'rpc.voice.read', 'rpc.voice.write'];
const limitedAccess = 'Синхронизация громкости требует разрешения Discord на управление голосовыми настройками.';

async function exchange(clientId, args) {
  const response = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, ...args }),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });
  if (!response.ok) throw Error(limitedAccess);
  const result = await response.json();
  if (typeof result.access_token !== 'string' || !Number.isFinite(result.expires_in)) throw Error(limitedAccess);
  return {
    accessToken: result.access_token, refreshToken: result.refresh_token || '',
    expiresAt: Date.now() + result.expires_in * 1000,
  };
}

export function setupLocalVolume(clientId, rpc, emit, save) {
  let credentials, connection, target, resolved, lastState, pending, timer;
  let refreshing = false;
  const knownBots = new Set([clientId]);
  const status = text => emit({ status: text });

  function publish(state) {
    const next = JSON.stringify(state);
    if (lastState === next) return;
    lastState = next;
    emit({ state });
  }

  async function login(ask) {
    const session = connection;
    if (!session) return;
    if (session.loggingIn) return;
    if (!ask && credentials?.userId !== session.userId) return;
    session.loggingIn = true;
    if (ask) status('Подтверди доступ в Discord.');
    try {
      let tokens = credentials;
      if (ask) {
        const verifier = randomBytes(32).toString('base64url');
        const auth = await rpc('AUTHORIZE', {
          client_id: clientId, scopes,
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        }, 120000);
        if (typeof auth?.code !== 'string') throw Error(limitedAccess);
        tokens = await exchange(clientId, { grant_type: 'authorization_code', code: auth.code, code_verifier: verifier });
      } else if (tokens.expiresAt < Date.now() + 60000) {
        if (!tokens.refreshToken) throw Error(limitedAccess);
        tokens = await exchange(clientId, { grant_type: 'refresh_token', refresh_token: tokens.refreshToken });
      }
      if (connection !== session) return;
      const auth = await rpc('AUTHENTICATE', { access_token: tokens.accessToken });
      if (connection !== session) return;
      if (auth?.user?.id !== session.userId || !auth.scopes?.includes('rpc.voice.write')) throw Error(limitedAccess);
      session.authorized = true;
      credentials = { ...tokens, userId: session.userId };
      save(credentials);
      status('Громкость Discord подключена.');
      void refresh();
    } catch {
      if (connection === session) {
        session.authorized = false;
        if (!ask) { credentials = undefined; save(null); }
        publish(null);
        status(limitedAccess);
      }
    } finally { session.loggingIn = false; }
  }

  async function refresh() {
    const session = connection;
    if (!session?.authorized || refreshing) return;
    refreshing = true;
    try {
      if (credentials.expiresAt <= Date.now()) {
        session.authorized = false;
        return void login(false);
      }
      const chosen = target;
      const selected = await rpc('GET_SELECTED_VOICE_CHANNEL');
      if (connection !== session || target !== chosen) return;
      const botId = chosen?.botId || (selected?.voice_states?.some(item => item.user?.id === clientId) ? clientId : null);
      if (!botId) return publish(resolved = null);
      const channelId = chosen?.channelId || selected?.id;
      const sameChannel = selected?.id === channelId && Boolean(selected);
      const channel = sameChannel ? selected
        : await rpc('GET_CHANNEL', { channel_id: channelId }).catch(() => null);
      if (connection !== session || target !== chosen) return;
      const bot = channel?.voice_states?.find(item => item.user?.id === botId);
      if (bot?.user?.bot === true) knownBots.add(botId);
      if (!knownBots.has(botId)) return publish(resolved = null);
      const own = selected?.voice_states?.find(item => item.user?.id === session.userId);
      const change = pending?.botId === botId ? pending : undefined;
      if (change) {
        pending = undefined;
        const { botId: user_id, ...args } = change;
        const saved = await rpc('SET_USER_VOICE_SETTINGS', { user_id, ...args }).catch(() => {
          status('Discord не применил громкость бота.');
          return null;
        });
        if (connection !== session || target !== chosen) return;
        if (saved && bot) Object.assign(bot, saved);
        if (saved && !bot) {
          publish(resolved = { botId, channelId, volume: saved.volume, mute: saved.mute, listening: false });
          return;
        }
      }
      const listening = sameChannel && Boolean(bot) && !own?.voice_state?.deaf && !own?.voice_state?.self_deaf;
      publish(resolved = {
        botId, channelId, listening,
        volume: Number.isFinite(bot?.volume) ? bot.volume : (resolved?.botId === botId ? resolved.volume : null),
        mute: bot?.mute ?? (resolved?.botId === botId && Boolean(resolved.mute)),
      });
    } catch {
      publish(resolved = null);
    } finally {
      refreshing = false;
      clearTimeout(timer);
      if (connection?.authorized) timer = setTimeout(refresh, pending ? 80 : resolved ? 500 : 950);
    }
  }

  function disconnect() {
    clearTimeout(timer);
    connection = pending = resolved = undefined;
    publish(null);
  }

  return {
    ready(userId) {
      connection = { userId };
      void login(false);
    },
    disconnect,
    restore(tokens) {
      credentials = tokens;
      void login(false);
    },
    command(action) {
      if (action.kind === 'authorize') {
        if (connection) void login(true);
        else status('Открой настольный Discord и попробуй снова.');
      } else if (action.kind === 'target') {
        target = action.botId ? { botId: action.botId, channelId: action.channelId } : null;
        pending = undefined;
        clearTimeout(timer);
        void refresh();
      } else if (action.kind === 'set' && connection?.authorized && resolved?.botId === action.botId) {
        pending = {
          ...pending, botId: resolved.botId,
          ...(Number.isInteger(action.volume) && { volume: action.volume }),
          ...(typeof action.mute === 'boolean' && { mute: action.mute }),
        };
        clearTimeout(timer);
        timer = setTimeout(refresh, 90);
      }
    },
  };
}
