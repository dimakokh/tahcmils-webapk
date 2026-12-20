import { CONFIG } from './config.js?v=100';

export const ANON_NAME = 'MilsAnon';
export const ANON_WARNING = 'Этот аккаунт анонимный. Смена ника или данных профиля уменьшит узнаваемость MilsAnon и может запутать людей. Главное: почта временная — если потеряете доступ к ней, восстановить вход будет нельзя.';

const norm = v => String(v || '').trim().toLowerCase();

export const anonLog = (...parts) => { try { console.log('%c[anon]', 'color:#0ea5e9;font-weight:600', ...parts); } catch {} };
const hostOf = target => { try { return new URL(target, location.origin).host; } catch { return target; } };
const brief = d => {
  if (!d || typeof d !== 'object') return d;
  const out = {};
  for (const k of ['id', 'address', 'code', 'time', 'count', 'fresh', 'retryAfter', 'error', 'message']) if (d[k] !== undefined) out[k] = d[k];
  if (Array.isArray(d.messages)) out.messages = d.messages.length;
  return Object.keys(out).length ? out : Object.keys(d).slice(0, 8);
};

function b64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin);
}

export function isMilsAnon(user) {
  return [user?.displayName, user?.username].some(v => {
    const value = norm(v);
    return value === 'milsanon' || value.startsWith('milsanon_');
  });
}

export function anonUsername() {
  const bytes = new Uint8Array(5);
  try { crypto.getRandomValues(bytes); }
  catch { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
  return 'MilsAnon_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function anonInk(color) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(color || '').trim());
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  // Относительная яркость: белый призрак на тёмном фоне, чёрный на светлом.
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 150 ? '#111318' : '#ffffff';
}

export async function anonFetch(path, body) {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname);
  const route = CONFIG.ANON || '/x';
  const mirrorTargets = CONFIG.API_LIST.map(base => base + route);
  const sameOrigin = '/api' + route;
  const candidates = local ? [sameOrigin, ...mirrorTargets] : mirrorTargets;
  const targets = [];
  for (const target of candidates) {
    if (!target) continue;
    let url;
    try { url = new URL(target, location.origin); } catch { continue; }
    if (!local && url.origin === location.origin) continue;
    const href = url.href;
    if (!targets.includes(href)) targets.push(href);
  }

  const payload = b64(JSON.stringify({ op: path, body: body || {} }));
  anonLog(path, 'серверы:', targets.map(hostOf).join(', '));
  const readJson = async r => {
    try { return await r.json(); } catch { return null; }
  };
  // 502/503/504 — прокси или mail.tm на этом сервере недоступны: пробуем зеркало.
  const retryable = r => r.status === 404 || r.status === 405 || r.status === 501 || r.status === 502 || r.status === 503 || r.status === 504;

  let lastError = new Error('Прокси mail.tm не найден. Нужен обновлённый server.js с обработкой GET /api/x?c=…');

  for (const target of targets) {
    const getUrl = target + (target.includes('?') ? '&' : '?') + 'c=' + encodeURIComponent(payload) + '&_=' + Math.random().toString(36).slice(2);
    const started = Date.now();
    anonLog(path, '→', hostOf(target), body || '');

    let res = null;
    try {
      const r = await fetch(getUrl, { method: 'GET', cache: 'no-store', headers: { Accept: 'application/json' } });
      res = { r, data: await readJson(r) };
      anonLog(path, '←', r.status, hostOf(target), (Date.now() - started) + 'ms', brief(res.data));
    } catch (e) {
      anonLog(path, '×', hostOf(target), e.message || e);
      lastError = new Error('Не удалось подключиться к прокси mail.tm: ' + (e.message || e));
    }

    if (!res || (retryable(res.r) && !res.data)) {
      try {
        anonLog(path, '↻ POST', hostOf(target));
        const r = await fetch(target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ c: payload })
        });
        const posted = { r, data: await readJson(r) };
        anonLog(path, '↻ POST ←', r.status, hostOf(target), brief(posted.data));
        if (!res || posted.r.ok || !retryable(res.r)) res = posted;
      } catch (e) {
        anonLog(path, '↻ POST ×', hostOf(target), e.message || e);
        lastError = new Error('Не удалось подключиться к прокси mail.tm: ' + (e.message || e));
      }
    }

    if (!res) continue;
    const { r, data } = res;

    if (retryable(r)) {
      anonLog(path, '…', 'резерв:', r.status, hostOf(target));
      lastError = r.status >= 502 && data?.error
        ? new Error(data.error)
        : new Error('Прокси mail.tm недоступен (' + r.status + ') на ' + target + '. Нужен обновлённый server.js.');
      continue;
    }
    if (!data && r.ok) {
      lastError = new Error('Прокси mail.tm вернул не JSON на ' + target + '.');
      continue;
    }
    if (r.status === 429) {
      const retryAfter = r.headers.get('Retry-After') || '60';
      anonLog(path, '429', hostOf(target), 'Retry-After', retryAfter);
      const e = new Error('Почтовый сервис ограничил частоту запросов. Подождите ' + retryAfter + ' с.');
      e.retryAfter = Number(retryAfter);
      throw e;
    }
    if (!r.ok || data?.error) {
      throw new Error(data?.error || data?.message || ('Прокси mail.tm ответил ' + r.status));
    }
    if (!data) {
      lastError = new Error('Прокси mail.tm вернул пустой ответ на ' + target + '.');
      continue;
    }
    return data;
  }
  throw lastError;
}
