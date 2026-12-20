// Локальный кэш переписки: последние сообщения чата для мгновенного открытия
// и работы при нестабильном интернете. Хранится отдельно от архива удалённых.
const DB = 'tahcmils-chatcache';
const STORE = 'chats';
const MAX_MESSAGES = 50;
let dbPromise;

function db() {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Не удалось открыть локальный кэш чата'));
  });
  return dbPromise;
}

const keyFor = (accountId, chatId) => `${accountId}:${chatId}`;

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Ошибка локального кэша чата'));
  });
}

export async function readChat(accountId, chatId) {
  try {
    const d = await db();
    const row = await request(d.transaction(STORE, 'readonly').objectStore(STORE).get(keyFor(accountId, chatId)));
    return Array.isArray(row?.messages) ? row.messages : [];
  } catch (e) { console.warn('chatcache read', e); return []; }
}

export async function writeChat(accountId, chatId, messages) {
  if (!messages.length) return;
  try {
    const d = await db();
    const row = {
      key: keyFor(accountId, chatId), account: accountId, chatId,
      messages: messages.slice(-MAX_MESSAGES).map(m => ({ ...m })),
      updatedAt: new Date().toISOString()
    };
    await request(d.transaction(STORE, 'readwrite').objectStore(STORE).put(row));
  } catch (e) { console.warn('chatcache write', e); }
}

export async function clearChat(accountId, chatId) {
  try {
    const d = await db();
    await request(d.transaction(STORE, 'readwrite').objectStore(STORE).delete(keyFor(accountId, chatId)));
  } catch (e) { console.warn('chatcache clear', e); }
}

export async function clearAll(accountId) {
  try {
    const d = await db();
    await new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const q = store.getAllKeys();
      q.onsuccess = () => {
        q.result.filter(k => typeof k === 'string' && k.startsWith(`${accountId}:`))
          .forEach(k => store.delete(k));
      };
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Не удалось очистить кэш чата'));
    });
  } catch (e) { console.warn('chatcache clearAll', e); }
}
