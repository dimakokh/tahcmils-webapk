// Экранирование и проверка строк, которые приходят от пользователя,
// из localStorage/IndexedDB или из API, перед выводом в DOM, CSS и URL.

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"'`]/g, ch => HTML_ESCAPES[ch]);
}

export const escapeAttr = escapeHtml;

const URL_ATTRS = new Set(['href', 'src', 'poster', 'action', 'formaction', 'xlink:href', 'data', 'cite', 'background']);
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/i;

export const isUrlAttr = name => URL_ATTRS.has(String(name).toLowerCase());

export function safeUrl(value, { dataImage = false } = {}) {
  const raw = String(value ?? '');
  if (!raw) return '';
  // Браузер игнорирует управляющие символы внутри схемы, поэтому проверяем
  // строку без пробелов и управляющих символов: java\nscript: не должен пройти.
  const compact = raw.replace(/[\u0000-\u0020\u007f]+/g, '');
  if (!compact) return '';
  if (dataImage && SAFE_DATA_IMAGE.test(compact)) return raw;
  if (/^(?:javascript|vbscript|data|file):/i.test(compact)) return '';
  if (/^(?:https?|mailto|tel|blob):/i.test(compact)) return raw;
  if (/^[a-z][a-z0-9+.-]*:/i.test(compact)) return '';
  return raw;
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function safeColor(value, fallback = '') {
  const s = String(value ?? '').trim();
  return HEX_COLOR.test(s) ? s : fallback;
}

const UNSAFE_CSS = /[<>]|expression\s*\(|url\s*\(|@import|behavior\s*:|-moz-binding|javascript:|vbscript:|data:/i;

export function safeStyle(value) {
  const s = String(value ?? '');
  return UNSAFE_CSS.test(s) ? '' : s;
}

export function cssUrl(value) {
  const s = String(value ?? '');
  if (!s) return 'none';
  return 'url("' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '') + '")';
}
