import { CONFIG } from './config.js?v=100';
import { bus } from './utils.js?v=100';
import { AUTH_KEY, normalizeSession, rememberSession, forgetSession, sessions, switchSession } from './accounts.js?v=100';

const KEY = AUTH_KEY;
// Маршруты без входа: не отправляем им токен даже при добавлении второго аккаунта.
const PUBLIC_AUTH = new Set([
  '/auth/login/request-code', '/auth/login/confirm-code', '/auth/login',
  '/auth/email/request-code', '/auth/email/confirm-code', '/auth/register',
  '/auth/password/request-code', '/auth/password/check-code',
  '/auth/password/reset-with-code', '/auth/password/reset-with-code-email'
]);
const isPublicAuth = path => PUBLIC_AUTH.has(path.split('?')[0]) || path.startsWith('/auth/qr/');

function readActive() {
  try { return normalizeSession(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return null; }
}

const initial = readActive();
export const auth = {
  data: initial,
  set(d) {
    const s = normalizeSession(d);
    this.data = s;
    if (!s) { localStorage.removeItem(KEY); return; }
    s.api = CONFIG.API;
    localStorage.setItem(KEY, JSON.stringify(s));
    rememberSession(s);
  }
};

// Миграция старого tm_auth: закрепляем sid и сразу добавляем сессию в список.
if (initial) {
  initial.api = initial.api || CONFIG.API;
  try { localStorage.setItem(KEY, JSON.stringify(initial)); } catch {}
  rememberSession(initial);
}

let refreshing = null;
const RETRY_STATUS = new Set([405, 502, 503, 504]);
const canFailover = (method, status) => method === 'GET' || method === 'HEAD' || status === 405 || status === 502 || status === 503;
// Wispbyte отдаёт страницу «Web server isn't running» с кодом 200. Это не ответ API.
const isOfflinePage = r => r.status === 200 && /text\/html/i.test(r.headers.get('content-type') || '');
const isCodeRequest = path => /\/request-code$/.test(path.split('?')[0]);
const apiLog = (...parts) => { try { console.log('%c[api]', 'color:#5b6cff;font-weight:600', ...parts); } catch {} };
const apiWarn = (...parts) => { try { console.warn('%c[api]', 'color:#f59e0b;font-weight:600', ...parts); } catch {} };
const peekJson = async r => { try { return await r.clone().json(); } catch { return null; } };
const hostOf = base => { try { return new URL(base, location.origin).host; } catch { return base; } };
const offlineError = () => Object.assign(new Error('Сервер временно недоступен'), { status: 502 });

export async function apiFetch(path, init = {}) {
  const bases = CONFIG.API_LIST;
  let lastError = null;
  for (let i = 0; i < bases.length; i++) {
    try {
      const r = await fetch(bases[i] + path, init);
      if (isOfflinePage(r)) {
        if (i < bases.length - 1) continue;
        throw offlineError();
      }
      if (i < bases.length - 1 && RETRY_STATUS.has(r.status) && canFailover(init.method || 'GET', r.status)) continue;
      return r;
    } catch (e) {
      lastError = e;
      if (e.status === 502 && i === bases.length - 1) throw e;
    }
  }
  throw lastError || new Error('API недоступен');
}

async function send(method, path, body) {
  const bases = CONFIG.API_LIST;
  let lastError = null;
  for (let i = 0; i < bases.length; i++) {
    const headers = { 'X-Slim-Client': CONFIG.CLIENT };
    if (auth.data && !isPublicAuth(path)) headers.Authorization = 'Bearer ' + auth.data.accessToken;
    let b;
    if (body instanceof FormData) b = body;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
    apiLog(method, path, '→', hostOf(bases[i]), isCodeRequest(path) && body && !(body instanceof FormData) ? body : '');
    try {
      const r = await fetch(bases[i] + path, { method, headers, body: b });
      if (isOfflinePage(r)) {
        if (i < bases.length - 1) continue;
        throw offlineError();
      }
      if (isCodeRequest(path)) {
        const view = await peekJson(r);
        const host = hostOf(bases[i]);
        apiLog(method, path, '←', r.status, host, view);
        if (i < bases.length - 1 && Number(view?.retryAfter) > 0) {
          apiWarn('retryAfter', Number(view.retryAfter), 'с на', host, '— пробуем следующее зеркало');
          continue;
        }
      } else {
        apiLog(method, path, '←', r.status, hostOf(bases[i]));
      }
      if (i < bases.length - 1 && RETRY_STATUS.has(r.status) && canFailover(method, r.status)) continue;
      return r;
    } catch (e) {
      apiLog(method, path, '×', hostOf(bases[i]), e.message || e);
      lastError = e;
      if (i === bases.length - 1) throw e;
    }
  }
  throw lastError || new Error('API недоступен');
}

function refresh() {
  if (!refreshing) {
    refreshing = (async () => {
      if (!auth.data?.refreshToken) return false;
      for (const base of CONFIG.API_LIST) {
        let r;
        try {
          r = await fetch(base + '/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Slim-Client': CONFIG.CLIENT },
            body: JSON.stringify({ refreshToken: auth.data.refreshToken })
          });
        } catch { continue; }
        if (isOfflinePage(r)) continue;
        if (r.ok) {
          const j = await r.json();
          auth.set({ ...auth.data, accessToken: j.accessToken, refreshToken: j.refreshToken });
          return true;
        }
        let j = {}; try { j = await r.json(); } catch {}
        if (j.error === 'INVALID_REFRESH') logout(false);   // только в этом случае разлогиниваем
        if (!RETRY_STATUS.has(r.status)) return false;
      }
      return false;
    })().finally(() => { refreshing = null; });
  }
  return refreshing;
}

export async function api(method, path, body) {
  let r = await send(method, path, body);
  if (r.status === 401 && auth.data?.refreshToken && !path.startsWith('/auth/')) {
    if (await refresh()) r = await send(method, path, body);
  }
  if (r.status === 204) return null;
  let j = null; try { j = await r.json(); } catch {}
  if (!r.ok) {
    const e = new Error(j?.message || 'Ошибка ' + r.status);
    e.status = r.status; e.code = j?.error; e.retryAfter = j?.retryAfter;
    throw e;
  }
  return j;
}

export async function ensureFreshToken() {
  try { await api('GET', '/auth/me'); } catch {}
}

export async function logout(callServer = true) {
  const data = auth.data;
  const rt = data?.refreshToken, id = data?.sid;
  if (callServer && rt) {
    for (const base of CONFIG.API_LIST) {
      try {
        const r = await fetch(base + '/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Slim-Client': CONFIG.CLIENT }, body: JSON.stringify({ refreshToken: rt }) });
        if (isOfflinePage(r)) continue;
        if (!RETRY_STATUS.has(r.status)) break;
      } catch {}
    }
  }
  auth.set(null);
  if (id) forgetSession(id);
  blobs.clear();
  // Если остались другие сессии — переключаемся на первую без выхода на экран входа.
  const next = sessions()[0];
  if (next && switchSession(next.sid)) return;
  bus.emit('logout');
}

// Файлы /uploads/... требуют Bearer, поэтому качаем как blob и кэшируем
const blobs = new Map();
export function mediaUrl(p) {
  if (!p) return Promise.resolve(null);
  if (!auth.data) return Promise.reject(new Error('no session'));
  if (!blobs.has(p)) {
    blobs.set(p, apiFetch(p, { headers: { Authorization: 'Bearer ' + auth.data.accessToken } })
      .then(r => r.ok ? r.blob() : Promise.reject(new Error('media ' + r.status)))
      .then(b => URL.createObjectURL(b))
      .catch(e => { blobs.delete(p); throw e; }));
  }
  return blobs.get(p);
}
