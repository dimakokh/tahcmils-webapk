// Живое обновление.
//  Обычный режим: WebSocket — мгновенные события, «в сети», «печатает», прочтение.
//  Режим призрака: WebSocket НЕ открывается вообще (иначе вы «в сети»),
//  прочтение и «печатает» не отправляются, всё обновляется опросом раз в N секунд (по умолчанию 30 = 0.5 мин).
import { CONFIG } from './config.js?v=100';
import { api, auth, logout, ensureFreshToken } from './api.js?v=100';
import { settings } from './settings.js?v=100';
import { state, upsert, removeMsg, setTyping } from './state.js?v=100';
import { bus } from './utils.js?v=100';
import { archiveDeleted, archiveDeletedById, archiveClearedChat, archiveMissingFromSync, rememberMessage, ignoredIds } from './spy.js?v=100';
import { readChat, writeChat, clearChat, clearAll } from './chatcache.js?v=100';

let ws = null, pollTimer = null, retryTimer = null, stableTimer = null, retry = 0, running = false, lastTick = 0;
// generation обрывает старые async-onclose после stop()/переключения режима.
let generation = 0, lastChatsLoad = 0, lastCurrentSync = 0, chatsInFlight = null;
const spyPending = new Map();
let cacheTimer = null;
const accountId = () => auth.data?.user?.id || 'unknown';
const dialogsActive = () => location.pathname.startsWith('/web/dialogs');
const cacheInterval = () => Math.max(10, Number(settings.spySyncSec) || 30) * 1000;

export const isGhost = () => settings.ghost;
export const mode = () => (settings.ghost ? 'ghost' : 'live');

export function loadChats() {
  if (chatsInFlight) return chatsInFlight;   // не дергаем /chats параллельно
  lastChatsLoad = Date.now();
  chatsInFlight = (async () => {
    const r = await api('GET', '/chats');
    state.chats = r.chats;
    bus.emit('chats');
    // Готовый список из /chats: если сервер отдал сообщения чата, сразу в кэш.
    for (const c of r.chats) {
      const msgs = Array.isArray(c.messages) ? c.messages : Array.isArray(c.lastMessages) ? c.lastMessages : null;
      if (!msgs?.length) continue;
      const ignored = settings.spy ? await ignoredIds(c.id) : new Set();
      writeChat(accountId(), c.id, msgs.filter(m => !m.deletedAt && !ignored.has(m.id))).catch(() => {});
    }
  })().finally(() => { chatsInFlight = null; });
  return chatsInFlight;
}

export async function loadCachedChat(chatId) {
  const ignored = settings.spy ? await ignoredIds(chatId) : new Set();
  const messages = (await readChat(accountId(), chatId)).filter(m => !m.deletedAt && !ignored.has(m.id));
  messages.forEach(m => upsert(chatId, m));
  return messages;
}

async function cacheChat(chatId) {
  const arr = state.msgs.get(chatId) || [];
  if (arr.length) await writeChat(accountId(), chatId, arr);
}

export function warmChatCache() {
  clearInterval(cacheTimer);
  cacheTimer = null;
  // По умолчанию неоткрытые чаты не опрашиваются вообще. Это экстра-режим
  // для тех, кто сам включил фоновую синхронизацию.
  if (!settings.spy || !settings.spyBackgroundSync) return;
  const tick = async () => {
    for (const c of state.chats) {
      if (state.current === c.id) continue; // открытый чат обновляется сам
      try { await syncChat(c.id, { cacheOnly: true }); } catch {}
    }
  };
  cacheTimer = setInterval(() => { tick().catch(() => {}); }, cacheInterval());
}

export function forgetChatCache(chatId = null) {
  if (!auth.data) return;
  (chatId ? clearChat(accountId(), chatId) : clearAll(accountId())).catch(() => {});
}

// Последние сообщения чата (подхватывает и новые, и правки, и надгробия)
export async function syncChat(chatId, { cacheOnly = false } = {}) {
  const r = await api('GET', `/chats/${chatId}/messages?limit=50`);
  const ignored = settings.spy ? await ignoredIds(chatId) : new Set();
  if (settings.spy) {
    for (const m of r.messages) {
      if (ignored.has(m.id)) continue;
      if (m.deletedAt) await archiveDeleted(chatId, m, { deletedAt: m.deletedAt, source: 'sync' }).catch(e => console.warn('spy archive', e));
      else await rememberMessage(chatId, m, 'sync', { saveMedia: true }).catch(e => console.warn('spy cache', e));
    }
    await archiveMissingFromSync(chatId, r.messages).catch(e => console.warn('spy sync diff', e));
  }
  // Надгробия и игнорируемые сообщения не пишем ни в кэш переписки, ни в ленту.
  const cacheable = r.messages.filter(m => !m.deletedAt && !ignored.has(m.id));
  if (cacheOnly) {
    // Не затираем кэш открытого чата и не дёргаем его рендер.
    if (state.current !== chatId) state.msgs.set(chatId, [...cacheable].sort((a, b) => a.seq - b.seq));
    await writeChat(accountId(), chatId, cacheable);
    return;
  }
  for (const m of r.messages) {
    if (ignored.has(m.id)) removeMsg(chatId, m.id);
    else upsert(chatId, m);
  }
  await writeChat(accountId(), chatId, cacheable);
  bus.emit('messages', chatId);
}

export async function markRead(chatId, seq) {
  if (isGhost() || !seq) return;                   // призрак: прочтение не отправляем
  try { await api('POST', `/chats/${chatId}/read`, { seq }); } catch {}
}

export function sendTyping(chatId, kind = 'text') {
  if (isGhost() || ws?.readyState !== 1) return;   // призрак: «печатает» не отправляем
  ws.send(JSON.stringify({ type: 'typing', chatId, kind }));
}

// ---------- опрос (призрак) ----------
async function tick() {
  lastTick = Date.now();
  bus.emit('poll', lastTick);
  try {
    await loadChats();
    if (state.current) await syncChat(state.current);
  } catch (e) { console.warn('poll', e); }
}

function startPoll() {
  clearInterval(pollTimer);
  const ms = Math.max(5, settings.pollSec) * 1000;
  tick();
  pollTimer = setInterval(tick, ms);
}

// ---------- WebSocket (обычный режим) ----------
function connect() {
  if (!running || isGhost()) return;
  const gen = generation;
  const url = `${CONFIG.WS}?token=${encodeURIComponent(auth.data.accessToken)}`;
  let socket;
  try { socket = new WebSocket(url); }
  catch (e) { console.warn('socket create', e); retryTimer = setTimeout(connect, Math.min(30000, 1000 * 2 ** retry++)); return; }
  ws = socket;
  let opened = false;

  socket.onopen = () => {
    // Устаревший сокет от предыдущего start()/призрака — сразу закрываем.
    if (gen !== generation || !running || isGhost() || ws !== socket) { socket.close(); return; }
    opened = true;
    // retry сбрасываем только после стабильного соединения, иначе получаем
    // open→close→open каждые 400 мс и бесконечные GET /chats.
    clearTimeout(stableTimer);
    stableTimer = setTimeout(() => {
      if (gen === generation && ws === socket && socket.readyState === WebSocket.OPEN) retry = 0;
    }, 5000);
    // Обычный режим означает постоянный online-presence, даже если вкладка в фоне.
    sendPresence(true);
    // Список чатов нужен один раз за сессию и после длинного разрыва.
    // При частом реконнекте повторно не дёргаем API.
    if (dialogsActive() && Date.now() - lastChatsLoad > 30_000) loadChats().catch(() => {});
    if (state.current && Date.now() - lastCurrentSync > 30_000) {
      lastCurrentSync = Date.now();
      syncChat(state.current).catch(() => {});
    }
  };
  socket.onmessage = ev => {
    if (gen !== generation || ws !== socket) return;
    try { onEvent(JSON.parse(ev.data)); } catch (e) { console.error(e); }
  };
  socket.onclose = async ev => {
    if (gen !== generation || ws !== socket) return;
    ws = null;
    clearTimeout(stableTimer);
    if (ev.code === 4001) return logout(false);
    if (!running || isGhost()) return;
    // Токен мог истечь до handshake — обновляем только в этом случае.
    if (!opened) await ensureFreshToken();
    if (gen !== generation || !running || isGhost()) return;
    retryTimer = setTimeout(connect, Math.min(30000, 1000 * 2 ** retry++));
  };
  socket.onerror = () => { /* onclose выполняет reconnect; suppress unhandled socket noise */ };
}

function sendPresence(active = true) {
  if (!ws || ws.readyState !== WebSocket.OPEN || isGhost()) return;
  try { ws.send(JSON.stringify({ type: 'presence', active: !!active })); }
  catch (e) { console.warn('presence update failed', e); }
}

let chatsDebounce = null;
const reloadChatsSoon = () => {
  clearTimeout(chatsDebounce);
  chatsDebounce = setTimeout(() => {
    // Событие уже легло в state через upsert — повторно дёргаем список только
    // если его давно не обновляли.
    if (Date.now() - lastChatsLoad > 1500) loadChats().catch(() => {});
  }, 600);
};

function onEvent({ type, payload: p }) {
  switch (type) {
    case 'message':
      if (settings.spy) {
        const key = `${p.chatId}:${p.id}`;
        const pending = rememberMessage(p.chatId, p, 'event', { saveMedia: true }).catch(e => console.warn('spy cache', e));
        spyPending.set(key, pending);
        pending.finally(() => { if (spyPending.get(key) === pending) spyPending.delete(key); });
      }
      upsert(p.chatId, p); setTyping(p.chatId, p.senderId, false);
      cacheChat(p.chatId).catch(() => {});
      bus.emit('messages', p.chatId); reloadChatsSoon(); break;
    case 'message-edited':
      if (settings.spy) rememberMessage(p.chatId, p, 'edit-event', { saveMedia: true }).catch(e => console.warn('spy cache', e));
      upsert(p.chatId, p, { partial: true }); cacheChat(p.chatId).catch(() => {}); bus.emit('messages', p.chatId); break;
    case 'message-deleted':
      if (settings.spy) {
        const key = `${p.chatId}:${p.messageId}`;
        (async () => {
          await spyPending.get(key)?.catch(() => {});
          // Базовый режим: берём то, что пришло в событии, или локальную копию.
          // Это работает всегда, без фонового опроса неоткрытых чатов.
          const cached = (state.msgs.get(p.chatId) || []).find(m => m.id === p.messageId) || null;
          const snapshot = p.message || p.deletedMessage || cached || (p.body || p.attachments ? { ...p, id: p.messageId } : null);
          const options = { deletedAt: p.deletedAt, source: 'event' };
          if (snapshot) await archiveDeleted(p.chatId, snapshot, options);
          else await archiveDeletedById(p.chatId, p.messageId, null, options);
        })().catch(e => console.warn('spy archive', e));
      }
      removeMsg(p.chatId, p.messageId); cacheChat(p.chatId).catch(() => {}); bus.emit('messages', p.chatId); reloadChatsSoon(); break;
    case 'reaction': {
      const m = (state.msgs.get(p.chatId) || []).find(x => x.id === p.messageId);
      if (m) { m.reactions = p.reactions; bus.emit('messages', p.chatId); } break;
    }
    case 'read': case 'chat-pin-changed': reloadChatsSoon(); break;
    case 'typing': if (p.userId !== auth.data.user.id) setTyping(p.chatId, p.userId); break;
    case 'presence': {
      state.chats.forEach(c => { if (c.peer?.id === p.userId) { c.peer.online = p.online; if (p.lastSeenAt) c.peer.lastSeenAt = p.lastSeenAt; } });
      bus.emit('chats'); break;
    }
    case 'chat-cleared':
      if (settings.spy) archiveClearedChat(p.chatId).catch(e => console.warn('spy clear archive', e));
      state.msgs.delete(p.chatId); forgetChatCache(p.chatId); bus.emit('messages', p.chatId); reloadChatsSoon(); break;
    case 'chat-deleted': state.msgs.delete(p.chatId); forgetChatCache(p.chatId); reloadChatsSoon(); break;
    case 'poll-changed': {
      const m = (state.msgs.get(p.chatId) || []).find(x => x.id === p.messageId);
      if (m) { p.poll.myVotes = m.poll?.myVotes ?? null; m.poll = p.poll; bus.emit('messages', p.chatId); } break;
    }
  }
}

document.addEventListener('visibilitychange', () => {
  // Скрытие вкладки не должно переводить обычный аккаунт в offline/away.
  if (!document.hidden) sendPresence(true);
});

// ---------- управление ----------
export function stop() {
  generation++;
  running = false;
  clearInterval(pollTimer); clearInterval(cacheTimer);
  clearTimeout(retryTimer); clearTimeout(stableTimer); clearTimeout(chatsDebounce);
  const old = ws;
  ws = null;
  if (old) {
    old.onopen = null; old.onmessage = null; old.onclose = null; old.onerror = null;
    try { old.close(); } catch {}
  }
}

export function start() {
  stop();
  if (!auth.data) return;
  running = true;
  // В живом режиме список подтянет сокет (или страница диалогов при открытии).
  // До открытия чаты/сообщения фоново не запрашиваем.
  if (isGhost()) startPoll();
  else connect();
  warmChatCache();     // внутри — проверка spy + spyBackgroundSync
}

let refreshing = null;
// Ручное обновление из таймера опроса: не запускаем параллельные тики.
export function refreshNow() {
  if (!refreshing) refreshing = tick().finally(() => { refreshing = null; });
  return refreshing;
}

export const nextPollIn = () => Math.max(0, Math.round((lastTick + Math.max(5, settings.pollSec) * 1000 - Date.now()) / 1000));

bus.on('settings', (next, previous) => {
  if (!auth.data) return;
  if (previous?.spy !== next?.spy || previous?.spyBackgroundSync !== next?.spyBackgroundSync) {
    warmChatCache();               // обычный режим — без фонового опроса
  }
  if (previous?.ghost !== next?.ghost || previous?.pollSec !== next?.pollSec) start();
  if (previous?.spySyncSec !== next?.spySyncSec) warmChatCache();
});
