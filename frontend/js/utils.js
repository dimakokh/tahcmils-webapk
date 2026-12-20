import { isUrlAttr, safeStyle, safeUrl } from './sanitize.js?v=100';

export const $ = (s, r = document) => r.querySelector(s);

export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = String(v ?? '');
    else if (k === 'srcdoc') continue;
    else if (k.startsWith('on')) { if (typeof v === 'function') e.addEventListener(k.slice(2), v); }
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) {
      if (k === 'style') {
        const css = safeStyle(v);
        if (css) e.setAttribute(k, css);
      } else if (isUrlAttr(k)) {
        const url = safeUrl(v, { dataImage: k.toLowerCase() === 'src' && /^(img|video|audio|source)$/i.test(tag) });
        if (url) e.setAttribute(k, url);
      } else e.setAttribute(k, v);
    }
  }
  if (/^(input|textarea|select)$/i.test(tag) && !['checkbox', 'file', 'hidden', 'radio'].includes(e.type)) {
    e.addEventListener('focus', () => {
      e.classList.add('is-focused');
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#5b6cff';
      e.style.setProperty('border-color', accent, 'important');
      e.style.setProperty('box-shadow', `0 0 0 2px color-mix(in srgb, ${accent} 30%, transparent)`, 'important');
    });
    e.addEventListener('blur', () => {
      e.classList.remove('is-focused');
      e.style.removeProperty('border-color');
      e.style.removeProperty('box-shadow');
    });
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}

export const uid = () => 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);

export function fmtTime(iso) {
  const d = new Date(iso), n = new Date();
  const t = d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === n.toDateString()) return t;
  return d.toLocaleDateString('ru', { day: '2-digit', month: '2-digit' }) + ' ' + t;
}

const L = {};
export const bus = {
  on(ev, fn) { (L[ev] ||= new Set()).add(fn); return () => L[ev].delete(fn); },
  emit(ev, ...data) { (L[ev] || []).forEach(fn => { try { fn(...data); } catch (e) { console.error(e); } }); }
};

export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 3500);
}

export const fmtDay = iso => new Date(iso).toLocaleDateString('ru', { day: 'numeric', month: 'long' });
export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('Скопировано'); } catch { toast(t); }
}

// replaceChildren, который не превращает null/false в текст «null»
export const put = (el, ...kids) => el.replaceChildren(...kids.flat().filter(k => k != null && k !== false));

// Cookie helpers for anon settings
export function setAnonEditCookie(enabled) {
  const maxAge = enabled ? 315360000 : 0; // 10 лет или удаление
  document.cookie = `tm_anon_edit=${enabled ? '1' : '0'}; max-age=${maxAge}; path=/; SameSite=Lax`;
}

export function getAnonEditCookie() {
  const match = document.cookie.match(/(?:^|; )tm_anon_edit=([^;]*)/);
  return match ? match[1] === '1' : false;
}

// Чистим cookie старой настройки «Анонимные аватарки»: теперь режим
// привязан к блокировке редактирования, отдельного переключателя нет.
try { document.cookie = 'tm_anon_avatars=; max-age=0; path=/'; } catch {}

// Hard refresh: unregister service workers, clear browser cache for this origin, reload
export async function clearCacheAndReload() {
  // Unregister service workers
  if ('serviceWorker' in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const reg of regs) {
      try { await reg.unregister(); } catch {}
    }
  }
  // Clear Cache API caches for this origin
  if ('caches' in window) {
    const cacheNames = await caches.keys();
    for (const name of cacheNames) {
      try { await caches.delete(name); } catch {}
    }
  }
  // Force reload from network (bypass HTTP cache)
  location.reload(true);
}
