// Анонимный режим MilsAnon.
// Пока редактирование профиля заблокировано, держим фирменные аватар и
// баннер, анонимную приватность и чистую историю аватарок (только текущая).
// Для обычных аккаунтов модуль не делает ничего.
import { api } from './api.js?v=100';
import { isMilsAnon } from './anon.js?v=100';
import { ensureAnonAssets, sameAnonAsset } from './anon-assets.js?v=100';

// Всё скрыто, кроме фото профиля и «О себе»: там фирменное оформление
// TahcMils, которое должно оставаться видимым.
const ANON_PRIVACY = {
  lastSeen: 'nobody',
  photo: 'everybody',
  bio: 'everybody',
  messages: 'nobody',
  groupInvites: 'nobody',
  phone: 'nobody'
};

const anonLog = (...parts) => { try { console.log('%c[anon-lock]', 'color:#0ea5e9;font-weight:600', ...parts); } catch {} };

async function applyAnonPrivacy() {
  const privacy = (await api('GET', '/privacy')).privacy || {};
  const patch = {};
  for (const [key, value] of Object.entries(ANON_PRIVACY)) {
    if (privacy[key] !== value) patch[key] = value;
  }
  const keys = Object.keys(patch);
  if (!keys.length) return;
  // Патчим по одному полю: так безопаснее, если сервер ждёт один ключ.
  for (const key of keys) {
    try { await api('PATCH', '/privacy', { [key]: patch[key] }); }
    catch (e) { anonLog('privacy skip', key, e.message || e); }
  }
}

async function pruneAvatarHistory(user, keepUrl) {
  if (!keepUrl) return;
  const items = (await api('GET', `/users/${user.id}/avatars`)).items || [];
  for (const item of items) {
    if (!item?.url || sameAnonAsset(item.url, keepUrl)) continue;
    try { await api('POST', '/profile/avatars/remove', { url: item.url }); }
    catch (e) { anonLog('avatar history skip', e.message || e); }
  }
}

async function run(user, theme, accent, force) {
  const res = await ensureAnonAssets(user, theme, accent, { force });
  const merged = res?.user ? { ...user, ...res.user } : user;
  try { await applyAnonPrivacy(); }
  catch (e) { anonLog('privacy failed', e.message || e); }
  try { await pruneAvatarHistory(merged, merged.avatarUrl); }
  catch (e) { anonLog('avatar history failed', e.message || e); }
  return res;
}

// Один общий запрос на всех: app.js и страница профиля могут вызвать
// синхронизацию одновременно. force=true (повторная блокировка) всегда
// пересоздаёт ассеты, даже если хэш темы и акцента не менялся.
let inflight = null;
export function applyAnonLock(user, theme, accent, { force = false } = {}) {
  if (!user?.id || !isMilsAnon(user)) return Promise.resolve(null);
  if (inflight) {
    return force ? inflight.catch(() => {}).then(() => applyAnonLock(user, theme, accent, { force: true })) : inflight;
  }
  inflight = run(user, theme, accent, force).finally(() => { inflight = null; });
  return inflight;
}
