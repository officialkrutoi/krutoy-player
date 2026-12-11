import { preferences } from './profile-storage.js';
const ownerKey = 'telegram-remote-owner';
const panel = [
  [['⏮', 'previous'], ['⏯', 'play'], ['⏭', 'next']],
  [0, 10, 25, 50, 75, 100].map(level => [level + '%', 'volume:' + level]),
  [['−5%', 'quieter'], ['+5%', 'louder'], ['Mute', 'mute']],
  [['Shuffle', 'shuffle'], ['Очередь', 'queue'], ['Обновить', 'status']],
];
const keyboard = { inline_keyboard: panel.map(row => row.map(([text, callback_data]) => ({ text, callback_data }))) };
const volumeChoice = /^volume:(0|10|25|50|75|100)$/;

export function setupTelegram(native, player) {
  const token = document.getElementById('telegram-token');
  const status = document.getElementById('telegram-status');
  const connect = document.getElementById('telegram-connect');
  const disconnect = document.getElementById('telegram-disconnect');
  if (!native) {
    connect.disabled = disconnect.disabled = true;
    status.textContent = 'Доступно в приложении Windows.';
    return;
  }

  const api = (method, body = {}) => native.core.invoke('telegram_request', { method, body });
  const saveToken = token => native.core.invoke('telegram_token', { token });
  let owner = preferences.getItem(ownerKey);
  let pairing;
  let generation = 0;
  let polling = Promise.resolve();

  function showPairing(bot) {
    const random = crypto.getRandomValues(new Uint32Array(2));
    pairing = { code: Array.from(random, part => part.toString(16).padStart(8, '0')).join(''), until: Date.now() + 600000 };
    status.textContent = 'Открой @' + bot + ' и один раз отправь /start ' + pairing.code + ' (действует 10 минут).';
  }

  async function handle(update, current, bot) {
    const callback = update.callback_query;
    const message = callback?.message || update.message;
    const sender = String((callback?.from || message?.from)?.id);
    if (generation !== current || message?.chat?.type !== 'private' || String(message.chat.id) !== sender) return;
    const text = message.text?.trim() || '';
    const start = new RegExp('^/start(?:@' + bot + ')?(?:\\s+([a-f0-9]{16}))?$', 'i').exec(text);
    if (!owner && !callback && pairing?.until >= Date.now() && start?.[1] === pairing.code) {
      owner = sender;
      pairing = null;
      preferences.setItem(ownerKey, owner);
      status.textContent = 'Пульт @' + bot + ' подключён.';
    }
    if (sender !== owner || generation !== current) return;
    if (callback) {
      await api('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
      if (generation !== current) return;
      const choice = volumeChoice.exec(callback.data);
      if (choice || panel.some(row => row.some(([, action]) => action === callback.data))) {
        if (choice) player.setVolume(Number(choice[1]));
        else player.command(callback.data);
        await api('editMessageText', { chat_id: sender, message_id: message.message_id, text: player.status(callback.data === 'queue'), reply_markup: keyboard });
      }
    } else if (start) {
      await api('sendMessage', { chat_id: sender, text: player.status(), reply_markup: keyboard });
    }
  }

  async function run(current) {
    let bot;
    let offset;
    while (generation === current) {
      try {
        if (!bot) {
          const identity = await api('getMe');
          if (generation !== current) return;
          await api('setMyCommands', { commands: [{ command: 'start', description: 'Открыть пульт' }] });
          await api('setMyCommands', { scope: { type: 'all_private_chats' }, commands: [{ command: 'start', description: 'Открыть пульт' }] });
          const backlog = await api('getUpdates', { offset: -1, timeout: 0, allowed_updates: ['message', 'callback_query'] });
          if (generation !== current) return;
          offset = backlog.length ? backlog[0].update_id + 1 : undefined;
          bot = identity.username;
          if (owner) status.textContent = 'Пульт @' + bot + ' подключён.';
          else showPairing(bot);
        }
        const updates = await api('getUpdates', { offset, timeout: 20, allowed_updates: ['message', 'callback_query'] });
        for (const update of updates) {
          if (generation !== current) return;
          offset = update.update_id + 1;
          const date = update.message?.date;
          if (date && Date.now() / 1000 - date > 120) continue;
          await handle(update, current, bot);
        }
        if (generation === current && owner) status.textContent = 'Пульт @' + bot + ' подключён.';
      } catch (error) {
        if (generation !== current) return;
        console.warn('Telegram-пульт:', error);
        status.textContent = String(error);
        if (String(error).includes('отклонил токен')) return;
        await new Promise(resolve => setTimeout(resolve, 3000));
      }
    }
  }

  function start() {
    const current = ++generation;
    polling = polling.then(() => run(current));
  }

  connect.addEventListener('click', async () => {
    connect.disabled = disconnect.disabled = true;
    try {
      const value = token.value.trim();
      if (!await saveToken(value || null)) {
        status.textContent = 'Введи токен от BotFather.';
        return;
      }
      if (value) {
        owner = null;
        preferences.removeItem(ownerKey);
      }
      pairing = null;
      token.value = '';
      status.textContent = 'Подключение к Telegram…';
      start();
    } catch (error) {
      status.textContent = String(error);
    } finally {
      connect.disabled = disconnect.disabled = false;
    }
  });
  disconnect.addEventListener('click', async () => {
    connect.disabled = disconnect.disabled = true;
    generation++;
    owner = pairing = null;
    preferences.removeItem(ownerKey);
    try {
      await saveToken('');
      status.textContent = 'Пульт отключён.';
    } catch (error) {
      status.textContent = String(error);
    } finally {
      connect.disabled = disconnect.disabled = false;
    }
  });
  saveToken(null).then(saved => {
    if (generation !== 0) return;
    if (saved) start();
    else status.textContent = 'Создай бота «робот пульт» через @BotFather и вставь токен.';
  }).catch(error => { status.textContent = String(error); });
}

