import { CONFIG } from './config.js?v=100';
import { bus } from './utils.js?v=100';
import { safeColor } from './sanitize.js?v=100';

const KEY = 'tm_settings';
const THEMES = ['auto', 'light', 'dark'];
const SCALES = ['compact', 'normal', 'large'];
const def = {
  ghost: false, spy: false, localRead: true, pollSec: CONFIG.GHOST_DEFAULT_POLL_SEC,
  spyDeletedBadge: false, spyGhostBadge: false, spySaveMedia: true, spyAutoSnapshot: false,
  spyBackgroundSync: false, spySyncSec: 30,
  theme: 'auto', accent: '#5b6cff', scale: 'large'
};
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch {}
export const settings = { ...def, ...(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}) };

export function applyTheme() {
  const r = document.documentElement;
  settings.theme = THEMES.includes(settings.theme) ? settings.theme : 'auto';
  settings.scale = SCALES.includes(settings.scale) ? settings.scale : 'large';
  settings.accent = safeColor(settings.accent, def.accent);
  settings.theme === 'auto' ? r.removeAttribute('data-theme') : (r.dataset.theme = settings.theme);
  r.dataset.scale = settings.scale;
  r.style.setProperty('--accent', settings.accent);
}

export function saveSettings(patch) {
  if (!patch || typeof patch !== 'object') return;
  const previous = { ...settings };
  Object.assign(settings, patch);
  localStorage.setItem(KEY, JSON.stringify(settings));
  applyTheme();
  bus.emit('settings', settings, previous);
}
