// Генерация аватара и баннера MilsAnon прямо в браузере (Canvas → PNG).
// Никаких серверных зависимостей: файл создаётся локально и загружается
// в SlimChat через multipart/form-data, поэтому аву видно со всех клиентов.
//
// Рисуем тот же SVG-призрак, что и на сайте (icons.js), и градиент
// строится прямо из акцентного цвета настроек.
import { api } from './api.js?v=100';
import { isMilsAnon } from './anon.js?v=100';

const AVATAR_SIZE = 256;
const BANNER_W = 800;
const BANNER_H = 200;
const DEFAULT_ACCENT = '#5b6cff';
const GHOST_PATH = 'M5 20V10a7 7 0 0 1 14 0v10l-3-2-2 2-2-2-2 2-2-2z';

// Быстрый детерминированный хэш (cyrb53). Одинаковый вход — одинаковый хэш.
function hash53(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  // Фиксированная длина: иначе slice() может вернуть пустую строку,
  // parseInt('') даёт NaN, и цвет превращается в #NaNNaNNaN.
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36).padStart(14, '0');
}

function effectiveTheme(theme) {
  if (theme === 'dark' || theme === 'light') return theme;
  try { return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; }
  catch { return 'light'; }
}

function normalizeAccent(value) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(value || '').trim());
  return m ? '#' + m[1].toLowerCase() : DEFAULT_ACCENT;
}

// Сравниваем URL, игнорируя query/hash и хост: сервер может вернуть
// относительный или абсолютный адрес одного и того же файла.
export function sameAnonAsset(a, b) {
  const key = value => {
    if (!value) return '';
    try { return new URL(value, location.origin).pathname.replace(/\/+$/, ''); }
    catch { return String(value).split(/[?#]/)[0].replace(/\/+$/, ''); }
  };
  const x = key(a), y = key(b);
  return !!x && x === y;
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return { r: 91, g: 108, b: 255 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHex({ r, g, b }) {
  const part = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

function mix(hex, target, amount) {
  const a = hexToRgb(hex), b = hexToRgb(target);
  return rgbToHex({
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount
  });
}

function inkFor(hex) {
  const { r, g, b } = hexToRgb(hex);
  return (r * 299 + g * 587 + b * 114) / 1000 >= 150 ? '#111318' : '#ffffff';
}

// Акцентный цвет из настроек идёт прямо в градиент. Тема лишь слегка
// меняет светлые и тёмные остановки, сам акцент остаётся точным.
export function anonPalette(theme, accent) {
  const th = effectiveTheme(theme);
  const base = normalizeAccent(accent);
  const top = mix(base, '#ffffff', th === 'dark' ? 0.16 : 0.34);
  const bottom = mix(base, '#000000', th === 'dark' ? 0.44 : 0.26);
  return {
    theme: th,
    accent: base,
    bg: base,
    top,
    mid: base,
    bottom,
    ink: inkFor(base),
    hash: hash53(`asset|${th}|${base}`)
  };
}

// Ожидаемый хэш ассетов: тема + акцент.
export function anonAssetHash(theme, accent) {
  return hash53(`asset|${effectiveTheme(theme)}|${normalizeAccent(accent)}`);
}

// Тот же призрак, что в icons.js: stroke 1.8, round cap/join.
// box — сторона квадрата 24×24 в пикселях канвы.
function drawGhost(ctx, cx, cy, box, color) {
  const scale = box / 24;
  ctx.save();
  ctx.translate(cx - box / 2, cy - box / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(new Path2D(GHOST_PATH));
  // Глаза на сайте — точки от round linecap; рисуем их кружками.
  ctx.beginPath();
  ctx.arc(9, 10, 0.95, 0, Math.PI * 2);
  ctx.arc(15, 10, 0.95, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function canvasBlob(canvas) {
  return new Promise((resolve, reject) => {
    try { canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG не создан')), 'image/png'); }
    catch (e) { reject(e); }
  });
}

function gradient(ctx, width, height, p) {
  const g = ctx.createLinearGradient(0, 0, width, height);
  g.addColorStop(0, p.top);
  g.addColorStop(0.55, p.mid);
  g.addColorStop(1, p.bottom);
  return g;
}

export async function makeAvatarBlob(theme, accent) {
  const p = anonPalette(theme, accent);
  const size = AVATAR_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = gradient(ctx, size, size, p);
  ctx.fillRect(0, 0, size, size);
  // Тот же блик, что у .anon-ghost::after на сайте.
  const glow = ctx.createRadialGradient(size * 0.28, size * 0.08, 0, size * 0.5, size * 0.3, size * 0.8);
  glow.addColorStop(0, 'rgba(255,255,255,0.28)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  drawGhost(ctx, size / 2, size / 2, size * 0.58, p.ink);
  return canvasBlob(canvas);
}

export async function makeBannerBlob(theme, accent) {
  const p = anonPalette(theme, accent);
  const canvas = document.createElement('canvas');
  canvas.width = BANNER_W;
  canvas.height = BANNER_H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = gradient(ctx, BANNER_W, BANNER_H, p);
  ctx.fillRect(0, 0, BANNER_W, BANNER_H);

  const glow = ctx.createRadialGradient(BANNER_W * 0.22, BANNER_H * 0.08, 0, BANNER_W * 0.28, BANNER_H * 0.2, BANNER_H);
  glow.addColorStop(0, 'rgba(255,255,255,0.24)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, BANNER_W, BANNER_H);

  const text = 'TahcMils';
  ctx.font = '800 52px system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif';
  const ghostBox = BANNER_H * 0.62;
  const gap = BANNER_H * 0.10;
  const groupW = ghostBox + gap + ctx.measureText(text).width;
  const startX = (BANNER_W - groupW) / 2;

  drawGhost(ctx, startX + ghostBox / 2, BANNER_H / 2, ghostBox, p.ink);

  ctx.fillStyle = p.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = p.ink === '#ffffff' ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.35)';
  ctx.shadowBlur = 8;
  ctx.fillText(text, startX + ghostBox + gap, BANNER_H / 2 + 2);
  return canvasBlob(canvas);
}

function storageKey(userId) {
  return 'tm_anon_assets_' + (userId || 'me');
}

export function storedAnonAssets(userId) {
  try { return JSON.parse(localStorage.getItem(storageKey(userId)) || 'null'); }
  catch { return null; }
}

function storeAnonAssets(userId, value) {
  try { localStorage.setItem(storageKey(userId), JSON.stringify(value)); } catch {}
}

function uploadAsset(field, blob, filename) {
  const fd = new FormData();
  fd.append('file', blob, filename);
  return api('POST', '/profile/' + field, fd);
}

const uploadedUser = res => res?.user || res || null;

// Убедиться, что у анона есть MilsAnon-аватар и баннер под текущую тему.
// Если хэш (тема+акцент) совпадает с сохранённым — ничего не делаем.
export async function ensureAnonAssets(user, theme, accent, { force = false } = {}) {
  // Жёсткая защита: обычным аккаунтам аватарки MilsAnon не генерируем.
  if (!user?.id || !isMilsAnon(user)) return null;
  const hash = anonAssetHash(theme, accent);
  const saved = storedAnonAssets(user.id);
  // Если аватар или баннер поменяли снаружи (или убрали), хэш уже не
  // гарантирует актуальность — тогда пересоздаём ассеты.
  const changedUrl =
    (saved?.avatarUrl && !sameAnonAsset(user.avatarUrl, saved.avatarUrl)) ||
    (saved?.bannerUrl && !sameAnonAsset(user.bannerUrl, saved.bannerUrl));
  if (!force && saved?.hash === hash && !changedUrl) return { unchanged: true, hash };

  const [avatarBlob, bannerBlob] = await Promise.all([
    makeAvatarBlob(theme, accent),
    makeBannerBlob(theme, accent)
  ]);

  kkLog('assets', 'uploading', hash);
  // Загружаем по очереди: ответ на второй файл уже содержит оба URL.
  const avatarUser = uploadedUser(await uploadAsset('avatar', avatarBlob, `avatar_${hash}.png`));
  const bannerUser = uploadedUser(await uploadAsset('banner', bannerBlob, `banner_${hash}.png`));

  const merged = { ...(avatarUser || {}), ...(bannerUser || {}) };
  storeAnonAssets(user.id, {
    hash,
    theme: effectiveTheme(theme),
    accent: normalizeAccent(accent),
    avatarUrl: merged.avatarUrl || null,
    bannerUrl: merged.bannerUrl || null,
    at: Date.now()
  });

  return { hash, user: merged };
}

function kkLog(...parts) {
  try { console.log('%c[anon-assets]', 'color:#0ea5e9;font-weight:600', ...parts); } catch {}
}
