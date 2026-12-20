// Точные локальные отметки для конкретных сообщений, хранящиеся только в этом браузере.
import { settings } from './settings.js?v=100';

const KEY = 'tm_localread_v2';
let data = {};
try { data = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { data = {}; }
// Совместимость с предыдущим кэшем, где сохранялся только максимальный просмотренный seq.
try {
  const old = JSON.parse(localStorage.getItem('tm_localread') || '{}') || {};
  let changed = false;
  for (const [chatId, value] of Object.entries(old)) {
    if (data[chatId] != null) continue;
    const max = Math.max(0, Number(value) || 0);
    if (!max) continue;
    const start = Math.max(1, max - 999);
    data[chatId] = Array.from({ length: max - start + 1 }, (_, i) => start + i);
    changed = true;
  }
  if (changed) localStorage.setItem(KEY, JSON.stringify(data));
} catch {}

function seqsFor(chatId) {
  const value = data[chatId];
  return new Set(Array.isArray(value) ? value.map(Number).filter(Number.isFinite) : []);
}

function store() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {}
}

export function markLocal(chatId, seqOrList) {
  if (!settings.localRead || !chatId) return false;
  const seqs = seqsFor(chatId);
  const values = Array.isArray(seqOrList) ? seqOrList : [seqOrList];
  let changed = false;
  for (const value of values) {
    const seq = Number(value);
    if (seq > 0 && Number.isFinite(seq) && !seqs.has(seq)) {
      seqs.add(seq);
      changed = true;
    }
  }
  if (changed) {
    // Ограничиваем запись последними 1000 seq на чат.
    data[chatId] = [...seqs].sort((a, b) => a - b).slice(-1000);
    store();
  }
  return changed;
}

export const isLocalRead = (chatId, seq) =>
  !!settings.localRead && seqsFor(chatId).has(Number(seq));

// Вычитаем только конкретные входящие сообщения, которые реально попали в viewport.
export function localUnread(chatId, messages, meId, serverUnread, serverReadSeq = 0) {
  const count = Number(serverUnread) || 0;
  if (!settings.localRead || !count) return count;
  const seen = seqsFor(chatId);
  const readBaseline = Number(serverReadSeq) || 0;
  // Отмечаются только входящие сообщения, поэтому конкретные сохранённые seq
  // можно вычесть и после перезагрузки, даже пока сообщения не загружены в state.
  const localUnreadCount = [...seen].filter(seq => seq > readBaseline).length;
  return Math.max(0, count - Math.min(count, localUnreadCount));
}
