// Несколько сохранённых сессий в одном браузере. Активная сессия лежит
// в tm_auth, список остальных — в tm_accounts. Переключение перезагружает
// страницу, чтобы ни один модуль не остался с данными прошлого аккаунта.
import { CONFIG } from './config.js?v=100';
import { go } from './router2.js?v=100';

export const AUTH_KEY = 'tm_auth';
const LIST_KEY = 'tm_accounts';
const ADD_KEY = 'tm_add_account';
const MAX_TOKEN = 8192;
const MAX_TEXT = 2048;

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max = MAX_TEXT) => typeof v === 'string' ? v.slice(0, max) : '';

function sid() {
  let tail;
  try {
    tail = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    tail = Math.random().toString(16).slice(2, 18).padEnd(16, '0');
  }
  return 's' + Date.now().toString(36) + tail;
}

export function normalizeSession(d) {
  if (!isObj(d)) return null;
  const accessToken = text(d.accessToken, MAX_TOKEN);
  const user = isObj(d.user) ? d.user : null;
  const id = user ? text(user.id, 200) : '';
  if (!accessToken.trim() || !user || !id.trim()) return null;
  return {
    sid: text(d.sid, 80) || sid(),
    accessToken,
    refreshToken: text(d.refreshToken, MAX_TOKEN),
    deviceId: text(d.deviceId, 200),
    api: text(d.api, MAX_TEXT),
    user: {
      ...user,
      id,
      displayName: text(user.displayName, 128),
      username: text(user.username, 64),
      avatarUrl: text(user.avatarUrl, MAX_TEXT)
    }
  };
}

function parse(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

const readActive = () => normalizeSession(parse(AUTH_KEY, null));

function readList() {
  const raw = parse(LIST_KEY, []);
  return Array.isArray(raw) ? raw.filter(isObj) : [];
}

function writeList(list) {
  try { localStorage.setItem(LIST_KEY, JSON.stringify(list)); } catch {}
}

export function activeSid() {
  return readActive()?.sid || '';
}

export function sessions() {
  const out = [], seen = new Set();
  for (const item of [parse(AUTH_KEY, null), ...readList()]) {
    const s = normalizeSession(item);
    if (!s || seen.has(s.sid)) continue;
    seen.add(s.sid);
    out.push(s);
  }
  return out;
}

export function rememberSession(d) {
  const s = normalizeSession(d);
  if (!s) return null;
  const list = readList().filter(x => typeof x.sid === 'string' && x.sid);
  const i = list.findIndex(x => x.sid === s.sid);
  if (i >= 0) list[i] = s;
  else list.unshift(s);
  writeList(list);
  return s;
}

export function forgetSession(id) {
  if (!id) return;
  writeList(readList().filter(x => x.sid !== id));
}

export function switchSession(id) {
  const target = sessions().find(s => s.sid === id);
  if (!target) return false;
  CONFIG.API = target.api || '';
  try { localStorage.setItem(AUTH_KEY, JSON.stringify(target)); } catch { return false; }
  location.reload();
  return true;
}

export function startAddAccount() {
  try { sessionStorage.setItem(ADD_KEY, '1'); } catch {}
  go('/web/login', true);
}

export const isAddMode = () => {
  try { return sessionStorage.getItem(ADD_KEY) === '1'; } catch { return false; }
};

export function endAddAccount() {
  try { sessionStorage.removeItem(ADD_KEY); } catch {}
}
