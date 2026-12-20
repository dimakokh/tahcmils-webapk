import { bus } from './utils.js?v=100';

export const state = {
  chats: [],
  msgs: new Map(),      // chatId -> Message[] (по возрастанию seq)
  current: null,        // открытый chatId
  typing: new Map(),    // chatId -> Map(userId -> timeoutId)
  previewChat: null,    // чат из поиска/ссылки, который ещё не в «Моих чатах»
  coins: 0
};

export const getMsgs = id => state.msgs.get(id) || [];

// Вставка/замена сообщения. Надгробия (deletedAt) удаляются из кэша.
export function upsert(chatId, m, { partial = false } = {}) {
  let arr = state.msgs.get(chatId);
  if (!arr) { arr = []; state.msgs.set(chatId, arr); }
  const i = arr.findIndex(x => x.id === m.id);
  if (m.deletedAt) { if (i >= 0) arr.splice(i, 1); return; }
  if (i >= 0) {
    // message-edited и ответ на PATCH приходят без вложений/реакций/цитаты — не затираем своё
    arr[i] = partial ? { ...m, attachments: arr[i].attachments, reactions: arr[i].reactions, replyTo: arr[i].replyTo } : { ...arr[i], ...m };
  } else {
    arr.push(m);
    arr.sort((a, b) => a.seq - b.seq);
  }
}

export function removeMsg(chatId, id) {
  const arr = state.msgs.get(chatId);
  if (!arr) return;
  const i = arr.findIndex(x => x.id === id);
  if (i >= 0) arr.splice(i, 1);
}

export const isSaved = c => c.type === 'dm' && c.title === 'saved';

export function chatTitle(c) {
  if (c.type === 'dm') return isSaved(c) ? 'Избранное' : (c.peer?.displayName || 'Чат');
  return c.title || 'Чат';
}

export function setTyping(chatId, userId, on = true) {
  let m = state.typing.get(chatId);
  if (!m) { m = new Map(); state.typing.set(chatId, m); }
  clearTimeout(m.get(userId));
  if (on) m.set(userId, setTimeout(() => { m.delete(userId); bus.emit('typing', chatId); }, 5000));
  else m.delete(userId);
  bus.emit('typing', chatId);
}
