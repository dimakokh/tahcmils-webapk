// Локальный архив удалённых сообщений. Записи остаются только в этом браузере.
// Удалённые сообщения хранятся в отдельном store и НЕ очищаются автоматически.
import { auth, apiFetch } from './api.js?v=100';
import { settings } from './settings.js?v=100';
import { bus } from './utils.js?v=100';
import { state, chatTitle } from './state.js?v=100';

const DB = 'tahcmils-spy';
const DELETED_STORE = 'deleted';
const CACHE_STORE = 'messages';
const IGNORED_STORE = 'ignored';
const DB_VERSION = 3;
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const MAX_ARCHIVE_MEDIA_BYTES = 150 * 1024 * 1024;
let dbPromise;

function db() {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, DB_VERSION);
    let migrating = false;
    req.onupgradeneeded = () => {
      migrating = true;
      const d = req.result;
      if (!d.objectStoreNames.contains(DELETED_STORE)) {
        const store = d.createObjectStore(DELETED_STORE, { keyPath: 'key' });
        store.createIndex('account', 'account');
        store.createIndex('chatId', 'chatId');
        store.createIndex('deletedAt', 'deletedAt');
      }
      if (!d.objectStoreNames.contains(CACHE_STORE)) {
        const store = d.createObjectStore(CACHE_STORE, { keyPath: 'key' });
        store.createIndex('account', 'account');
        store.createIndex('chatId', 'chatId');
      }
      if (!d.objectStoreNames.contains(IGNORED_STORE)) {
        const store = d.createObjectStore(IGNORED_STORE, { keyPath: 'key' });
        store.createIndex('account', 'account');
        store.createIndex('chatId', 'chatId');
      }
    };
    req.onsuccess = () => {
      const d = req.result;
      // Миграция: переносим уже удалённые записи из старого store в новый.
      if (migrating && d.objectStoreNames.contains(CACHE_STORE)) {
        const tx = d.transaction([DELETED_STORE, CACHE_STORE], 'readwrite');
        const deleted = tx.objectStore(DELETED_STORE);
        tx.objectStore(CACHE_STORE).openCursor().onsuccess = ev => {
          const cursor = ev.target.result;
          if (!cursor) return;
          const row = cursor.value;
          if (row?.deletedAt) deleted.put(row);
          cursor.continue();
        };
        tx.oncomplete = () => resolve(d);
        tx.onerror = () => reject(tx.error || new Error('Не удалось обновить локальный архив'));
      } else resolve(d);
    };
    req.onerror = () => reject(req.error || new Error('Не удалось открыть локальный архив'));
  });
  return dbPromise;
}

const accountId = () => auth.data?.user?.id || 'unknown';
const wantsMedia = () => settings.spySaveMedia !== false;
const keyFor = (chatId, messageId) => `${accountId()}:${chatId}:${messageId}`;

function request(tx, req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || tx.error || new Error('Ошибка локального архива'));
  });
}

async function mutateRow(storeName, key, update) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    let next = null;
    const get = store.get(key);
    get.onsuccess = () => {
      try {
        next = update(get.result || null);
        if (next) store.put(next);
      } catch (e) { tx.abort(); reject(e); }
    };
    tx.oncomplete = () => resolve(next);
    tx.onerror = () => reject(tx.error || new Error('Ошибка локального архива'));
    tx.onabort = () => reject(tx.error || new Error('Транзакция локального архива отменена'));
  });
}

// Сообщения, которые пользователь удалил из архива/чата вручную.
// Синхронизация с сервером их больше не возвращает ни в архив, ни в ленту.
const ignoredMemo = new Map();            // `${ account }:${ chatId }` -> Set(messageId)
const memoKey = chatId => `${accountId()}:${chatId}`;
const rememberIgnored = (chatId, ids) => {
  const set = ignoredMemo.get(memoKey(chatId));
  if (set) (Array.isArray(ids) ? ids : [ids]).forEach(id => set.add(id));
};

export async function ignoredIds(chatId) {
  const mk = memoKey(chatId);
  if (ignoredMemo.has(mk)) return ignoredMemo.get(mk);
  try {
    const d = await db();
    const tx = d.transaction(IGNORED_STORE, 'readonly');
    const rows = await request(tx, tx.objectStore(IGNORED_STORE).index('chatId').getAll(chatId));
    const set = new Set(rows.filter(row => row.account === accountId()).map(row => row.messageId));
    ignoredMemo.set(mk, set);
    return set;
  } catch (e) { console.warn('spy ignoredIds', e); return new Set(); }
}

async function isIgnored(chatId, messageId) {
  if (!chatId || !messageId) return false;
  return (await ignoredIds(chatId)).has(messageId);
}

async function addIgnored(chatId, messageIds) {
  const ids = (Array.isArray(messageIds) ? messageIds : [messageIds]).filter(Boolean);
  if (!chatId || !ids.length) return;
  const d = await db();
  await new Promise((resolve, reject) => {
    const tx = d.transaction(IGNORED_STORE, 'readwrite');
    const store = tx.objectStore(IGNORED_STORE);
    ids.forEach(messageId => store.put({
      key: keyFor(chatId, messageId), account: accountId(), chatId, messageId,
      ignoredAt: new Date().toISOString()
    }));
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error('Не удалось запомнить игнорируемые сообщения'));
  });
  rememberIgnored(chatId, ids);
}

async function preserveMedia(attachments) {
  let reservedBytes = 0;
  const saved = [];
  for (const attachment of attachments || []) {
    const copy = { ...attachment };
    if (attachment?.spyBlob || !attachment?.storageKey || !['image', 'video', 'circle'].includes(attachment.kind)) {
      saved.push(copy);
      continue;
    }
    try {
      const headers = {};
      if (auth.data?.accessToken) headers.Authorization = 'Bearer ' + auth.data.accessToken;
      const response = await apiFetch(attachment.storageKey, { headers });
      if (!response.ok) throw new Error(`media ${response.status}`);
      const blob = await response.blob();
      if (blob.size > MAX_MEDIA_BYTES) {
        saved.push({ ...copy, spyMediaError: 'Файл больше 20 МБ — не помещён в архив' });
        continue;
      }
      if (!await hasMediaBudget(blob.size + reservedBytes)) {
        saved.push({ ...copy, spyMediaError: 'Локальный архив достиг лимита 150 МБ' });
        continue;
      }
      reservedBytes += blob.size;
      saved.push({ ...copy, spyBlob: blob, spyMediaSavedAt: new Date().toISOString() });
    } catch (e) {
      saved.push({ ...copy, spyMediaError: e.message || 'Не удалось сохранить файл' });
    }
  }
  return saved;
}

async function hasMediaBudget(incomingBytes) {
  const d = await db();
  const tx = d.transaction(DELETED_STORE, 'readonly');
  const rows = await request(tx, tx.objectStore(DELETED_STORE).index('account').getAll(accountId()));
  const total = rows.reduce((sum, row) => sum + (row.message?.attachments || []).reduce((n, a) => n + (a.spyBlob?.size || 0), 0), 0);
  return total + incomingBytes <= MAX_ARCHIVE_MEDIA_BYTES;
}

export async function rememberMessage(chatId, message, source = 'sync', { saveMedia = false } = {}) {
  if (!settings.spy || !chatId || !message?.id || message.deletedAt) return false;
  if (await isIgnored(chatId, message.id)) return false;
  const key = keyFor(chatId, message.id);
  const d = await db();
  const tx = d.transaction(CACHE_STORE, 'readonly');
  const existing = await request(tx, tx.objectStore(CACHE_STORE).get(key));
  if (existing?.deletedAt) return false;
  if (existing?.message) {
    const stored = existing.message;
    let attachments = message.attachments?.length
      ? message.attachments.map((a, i) => ({ ...stored.attachments?.[i], ...a,
        ...(stored.attachments?.[i]?.spyBlob ? { spyBlob: stored.attachments[i].spyBlob, spyMediaSavedAt: stored.attachments[i].spyMediaSavedAt } : {}) }))
      : (stored.attachments || []);
    const merged = { ...mergeSnapshot(stored, message), attachments };
    if (merged.body === stored.body && merged.editedAt === stored.editedAt && !saveMedia && attachments === stored.attachments) return false;
    if (saveMedia) attachments = await preserveMissingMedia(attachments);
    await mutateRow(CACHE_STORE, existing.key, latest => latest && ({ ...latest,
      message: { ...(latest.message || {}), ...merged, attachments },
      chatTitle: chatTitle(state.chats.find(c => c.id === chatId) || { type: 'group', title: chatId }),
      ...(!latest.deletedAt ? { source } : {}),
      mediaSaved: attachments.filter(a => a.spyBlob).length }));
    return true;
  }
  const mergedAttachments = (message.attachments || existing?.message?.attachments || []).map((attachment, i) => ({
    ...(existing?.message?.attachments?.[i] || {}), ...attachment,
    ...(existing?.message?.attachments?.[i]?.spyBlob ? {
      spyBlob: existing.message.attachments[i].spyBlob,
      spyMediaSavedAt: existing.message.attachments[i].spyMediaSavedAt
    } : {})
  }));
  const merged = existing?.message ? { ...mergeSnapshot(existing.message, message), attachments: mergedAttachments } : message;
  const row = {
    key, account: accountId(), chatId, messageId: message.id,
    message: { ...merged, attachments: mergedAttachments },
    chatTitle: chatTitle(state.chats.find(c => c.id === chatId) || { type: 'group', title: chatId }),
    deletedAt: null, archivedAt: existing?.archivedAt || new Date().toISOString(), source
  };
  await mutateRow(CACHE_STORE, key, latest => ({ ...row, ...(latest?.deletedAt ? { deletedAt: latest.deletedAt, source: latest.source } : {}) }));
  const withMedia = saveMedia ? await preserveMissingMedia(mergedAttachments) : mergedAttachments;
  if (withMedia.some((a, i) => a.spyBlob !== mergedAttachments[i]?.spyBlob || a.spyMediaError)) {
    await mutateRow(CACHE_STORE, key, latest => latest?.message && ({ ...latest,
      message: { ...latest.message, attachments: withMedia },
      mediaSaved: withMedia.filter(a => a.spyBlob).length }));
  }
  return true;
}

async function preserveMissingMedia(attachments) {
  // Пользователь может запретить копирование новых файлов; уже сохранённые копии не трогаем.
  if (!wantsMedia()) return attachments;
  const missing = attachments.some(a => !a.spyBlob && !a.spyMediaError && a.storageKey && ['image', 'video', 'circle'].includes(a.kind));
  if (!missing) return attachments;
  const saved = await preserveMedia(attachments);
  return saved.map((item, i) => item.spyBlob || item.spyMediaError ? item : { ...item, ...attachments[i] });
}

// Серверное надгробие приходит без текста. Локальный снимок главнее:
// пустые поля сервера никогда не затирают сохранённый body/медиа/отправителя.
function mergeSnapshot(saved, incoming) {
  const out = { ...(incoming || {}) };
  for (const [k, v] of Object.entries(saved || {})) {
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  }
  if ((saved?.attachments || []).length) out.attachments = saved.attachments;
  return out;
}

export async function archiveDeleted(chatId, message, { deletedAt = new Date().toISOString(), source = 'event', skipCache = false } = {}) {
  if (!settings.spy || !chatId || !message?.id) return false;
  if (await isIgnored(chatId, message.id)) return false;
  const key = keyFor(chatId, message.id);
  const d = await db();
  const rx = d.transaction(CACHE_STORE, 'readonly');
  const cached = skipCache ? null : await request(rx, rx.objectStore(CACHE_STORE).get(key));
  const dx = d.transaction(DELETED_STORE, 'readonly');
  const existing = await request(dx, dx.objectStore(DELETED_STORE).get(key));
  const oldAttachments = existing?.message?.attachments || cached?.message?.attachments || [];
  const incomingAttachments = message.attachments || [];
  const baseAttachments = incomingAttachments.length ? incomingAttachments : oldAttachments;
  const attachments = baseAttachments.map((item, i) => ({ ...oldAttachments[i], ...item,
    ...(oldAttachments[i]?.spyBlob ? { spyBlob: oldAttachments[i].spyBlob, spyMediaSavedAt: oldAttachments[i].spyMediaSavedAt } : {}) }));
  // Объединяем оба снимка: непустой текст из кэша не должен теряться
  // из-за того, что в архиве уже есть пустая запись (и наоборот).
  const saved = mergeSnapshot(cached?.message || {}, existing?.message || {});
  const snapshot = { ...mergeSnapshot(saved, message), attachments };
  const title = chatTitle(state.chats.find(c => c.id === chatId) || { type: 'group', title: chatId });
  await mutateRow(DELETED_STORE, key, latest => ({
    ...(latest || {}), key, account: accountId(), chatId, messageId: message.id,
    message: mergeSnapshot(latest?.message || {}, snapshot), chatTitle: latest?.chatTitle || cached?.chatTitle || title,
    deletedAt: latest?.deletedAt || deletedAt,
    archivedAt: latest?.archivedAt || new Date().toISOString(),
    source: latest?.source || source,
    mediaSaved: attachments.filter(a => a.spyBlob).length
  }));
  if (cached) await mutateRow(CACHE_STORE, key, latest => latest && ({ ...latest, deletedAt, source }));
  bus.emit('spy');
  const savedAttachments = await preserveMissingMedia(attachments);
  if (savedAttachments.some((a, i) => a.spyBlob !== attachments[i]?.spyBlob || a.spyMediaError)) {
    await mutateRow(DELETED_STORE, key, latest => latest?.deletedAt && ({
      ...latest,
      message: mergeSnapshot(latest.message || {}, { ...snapshot, attachments: savedAttachments }),
      mediaSaved: savedAttachments.filter(a => a.spyBlob).length
    }));
    bus.emit('spy');
  }
  return true;
}

export async function archiveDeletedById(chatId, messageId, message = null, options = {}) {
  if (!settings.spy || !chatId || !messageId) return false;
  if (await isIgnored(chatId, messageId)) return false;
  if (message?.id) return archiveDeleted(chatId, message, options);
  const key = keyFor(chatId, messageId);
  const title = chatTitle(state.chats.find(c => c.id === chatId) || { type: 'group', title: chatId });
  const d = await db();
  const tx = d.transaction([CACHE_STORE, DELETED_STORE], 'readonly');
  const cached = options.skipCache ? null : await request(tx, tx.objectStore(CACHE_STORE).get(key));
  await mutateRow(DELETED_STORE, key, existing => ({
    ...(existing || {}), key, account: accountId(), chatId, messageId,
    message: existing?.message || cached?.message || null, chatTitle: existing?.chatTitle || cached?.chatTitle || title,
    deletedAt: existing?.deletedAt || options.deletedAt || new Date().toISOString(),
    archivedAt: existing?.archivedAt || new Date().toISOString(),
    source: existing?.source || options.source || 'event', mediaSaved: existing?.mediaSaved || cached?.mediaSaved || 0
  }));
  bus.emit('spy');
  return true;
}

export async function archiveClearedChat(chatId) {
  if (!settings.spy || !chatId) return 0;
  const ignored = await ignoredIds(chatId);
  const d = await db();
  const readTx = d.transaction(CACHE_STORE, 'readonly');
  const rows = await request(readTx, readTx.objectStore(CACHE_STORE).index('account').getAll(accountId()));
  const targets = rows.filter(row => row.account === accountId() && row.chatId === chatId && !row.deletedAt && row.message && !ignored.has(row.messageId));
  if (!targets.length) return 0;
  const deletedAt = new Date().toISOString();
  for (const row of targets) await archiveDeleted(chatId, row.message, { deletedAt, source: 'chat-cleared' });
  return targets.length;
}

export async function listArchived(chatId = null) {
  const ignored = chatId ? await ignoredIds(chatId) : new Set();
  const d = await db();
  const tx = d.transaction(DELETED_STORE, 'readonly');
  const rows = await request(tx, tx.objectStore(DELETED_STORE).index('account').getAll(accountId()));
  return rows.filter(row => row.deletedAt && (!chatId || row.chatId === chatId) && !ignored.has(row.messageId))
    .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export async function archiveMissingFromSync(chatId, messages) {
  if (!settings.spy || !chatId || !Array.isArray(messages)) return 0;
  const seqs = messages.map(m => Number(m.seq) || 0).filter(Boolean);
  if (!seqs.length) return 0;
  const firstSeq = Math.min(...seqs), lastSeq = Math.max(...seqs);
  const present = new Set(messages.map(m => m.id));
  const ignored = await ignoredIds(chatId);
  const d = await db();
  const tx = d.transaction(CACHE_STORE, 'readonly');
  const rows = await request(tx, tx.objectStore(CACHE_STORE).index('account').getAll(accountId()));
  const missing = rows.filter(row => row.account === accountId() && row.chatId === chatId && !row.deletedAt && row.message &&
    Number(row.message.seq) >= firstSeq && Number(row.message.seq) <= lastSeq && !present.has(row.messageId) && !ignored.has(row.messageId));
  for (const row of missing) {
    await archiveDeleted(chatId, row.message, { source: 'sync-missing' });
  }
  return missing.length;
}

export async function deleteArchived(key) {
  const d = await db();
  let row;
  await new Promise((resolve, reject) => {
    const tx = d.transaction([DELETED_STORE, IGNORED_STORE], 'readwrite');
    const store = tx.objectStore(DELETED_STORE);
    const q = store.get(key);
    q.onsuccess = () => {
      row = q.result;
      if (row?.chatId && row?.messageId) tx.objectStore(IGNORED_STORE).put({
        key: keyFor(row.chatId, row.messageId), account: accountId(),
        chatId: row.chatId, messageId: row.messageId, ignoredAt: new Date().toISOString()
      });
      store.delete(key);
    };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error('Не удалось удалить запись архива'));
  });
  if (row?.chatId && row?.messageId) rememberIgnored(row.chatId, row.messageId);
  bus.emit('spy');
}

export async function clearArchived(chatId = null) {
  const d = await db();
  await new Promise((resolve, reject) => {
    const tx = d.transaction([DELETED_STORE, IGNORED_STORE], 'readwrite');
    const store = tx.objectStore(DELETED_STORE);
    const ignored = tx.objectStore(IGNORED_STORE);
    const q = store.index('account').getAll(accountId());
    q.onsuccess = () => {
      const rows = q.result.filter(row => row.account === accountId() && (!chatId || row.chatId === chatId));
      rows.forEach(row => {
        if (row.chatId && row.messageId) {
          ignored.put({
            key: keyFor(row.chatId, row.messageId), account: accountId(),
            chatId: row.chatId, messageId: row.messageId, ignoredAt: new Date().toISOString()
          });
          rememberIgnored(row.chatId, row.messageId);
        }
        store.delete(row.key);
      });
    };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error('Не удалось очистить архив'));
    tx.onabort = () => reject(tx.error || new Error('Очистка архива отменена'));
  });
  bus.emit('spy');
}

export async function clearSpyCache(chatId = null) {
  const d = await db();
  await new Promise((resolve, reject) => {
    const tx = d.transaction(CACHE_STORE, 'readwrite');
    const store = tx.objectStore(CACHE_STORE);
    const q = store.index('account').getAll(accountId());
    q.onsuccess = () => {
      const rows = q.result.filter(row => row.account === accountId() && !row.deletedAt && (!chatId || row.chatId === chatId));
      rows.forEach(row => store.delete(row.key));
    };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error('Не удалось очистить кэш'));
    tx.onabort = () => reject(tx.error || new Error('Очистка кэша отменена'));
  });
  bus.emit('spy');
}

export async function spyMediaUrl(attachment) {
  if (attachment?.spyBlob) return URL.createObjectURL(attachment.spyBlob);
  throw new Error(attachment?.spyMediaError || 'Локальной копии нет');
}
