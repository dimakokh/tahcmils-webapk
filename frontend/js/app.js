import { route, go, resolve, url } from './router2.js?v=100';
import { icon, iconButton } from './icons.js?v=100';
import { auth, api } from './api.js?v=100';
import { bus, h, getAnonEditCookie } from './utils.js?v=100';
import { state } from './state.js?v=100';
import { settings, saveSettings, applyTheme } from './settings.js?v=100';
import { isAddMode, sessions } from './accounts.js?v=100';
import { openAccounts } from './accountpanel.js?v=100';
import { avatar } from './ui.js?v=100';
import { isMilsAnon } from './anon.js?v=100';
import { localUnread } from './localread.js?v=100';
import { applyAnonLock } from './anon-lock.js?v=100';
import * as live from './live.js?v=100';
import * as login from './pages/login.js?v=100';
import * as anon from './pages/anon.js?v=100';
import * as dialogs from './pages/dialogs.js?v=100';
import * as profile from './pages/profile.js?v=100';
import * as me from './pages/me.js?v=100';
import * as search from './pages/search.js?v=100';
import * as settingsPage from './pages/settings.js?v=100';

applyTheme();
const root = document.getElementById('app');
let cur = null, shell = null, view = null, coinEl = null, ghostBtn = null, spyBtn = null, accBtn = null, navBadge = null, coinTimer = null;

const NAV = [['/web/dialogs', 'chat', 'Диалоги'], ['/web/search', 'search', 'Поиск'], ['/web/me', 'user', 'Профиль'], ['/web/settings', 'settings', 'Настройки']];

async function loadCoins() {
  try { state.coins = (await api('GET', '/coins')).coins; if (coinEl) coinEl.lastChild.textContent = state.coins; bus.emit('coinsvalue', state.coins); } catch {}
}

// Если у MilsAnon включено анонимное редактирование, аватар и баннер
// должны соответствовать текущей теме и акценту. Хэш совпал — пропускаем.
let anonAssetsBusy = false;
async function syncAnonAssets() {
  if (anonAssetsBusy) return;
  const user = auth.data?.user;
  // Анонимный режим работает только пока редактирование заблокировано.
  if (!user || !isMilsAnon(user) || getAnonEditCookie()) return;
  anonAssetsBusy = true;
  try {
    const res = await applyAnonLock(user, settings.theme, settings.accent);
    if (res?.user) auth.set({ ...auth.data, user: { ...user, ...res.user } });
  } catch (e) {
    try { console.warn('[anon-assets]', e.message || e); } catch {}
  } finally { anonAssetsBusy = false; }
}

function markActive() {
  shell?.querySelectorAll('.rail [data-nav]').forEach(a => a.classList.toggle('on', location.pathname.startsWith(a.getAttribute('href'))));
  ghostBtn?.classList.toggle('on', settings.ghost);
  spyBtn?.classList.toggle('on', settings.spy);
}

// SVG-значок непрочитанных на нижнем секторе «Диалоги».
function updateNavBadge() {
  if (!navBadge) return;
  const me = auth.data?.user;
  let unread = 0;
  if (me) {
    for (const c of state.chats) {
      if (c.archived) continue;
      unread += localUnread(c.id, state.msgs.get(c.id), me.id, c.unread, c.lastReadSeq) || 0;
    }
  }
  navBadge.textContent = unread > 99 ? '99+' : String(unread);
  navBadge.classList.toggle('hidden', unread <= 0);
  const link = navBadge.parentElement;
  if (link) link.setAttribute('aria-label', unread > 0 ? `Диалоги, непрочитанных: ${unread}` : 'Диалоги');
}

function ensureShell() {
  if (shell) return;
  coinEl = h('a', { href: url('/web/me'), 'data-link': true, class: 'coin', title: 'Баланс' }, icon('coin', 22), h('small', {}, state.coins));
  ghostBtn = iconButton('ghost', 'Режим призрака', () => saveSettings({ ghost: !settings.ghost }), 'ghost');
  spyBtn = iconButton('spyTrash', 'ЛКМ: включить или выключить Шпиона · ПКМ: архив удалённых сообщений', () => saveSettings({ spy: !settings.spy }));
  spyBtn.classList.add('spy-trash');
  spyBtn.addEventListener('contextmenu', e => {
    e.preventDefault();
    bus.emit('spy:open-archive');
  });
  const count = sessions().length;
  const activeName = auth.data?.user?.displayName || auth.data?.user?.username;
  accBtn = h('button', {
    class: 'ibtn acc-btn', type: 'button',
    title: 'Аккаунты' + (activeName ? ': ' + activeName : '') + (count > 1 ? ` · ${count}` : ''),
    'aria-label': 'Аккаунты',
    onclick: openAccounts
  }, avatar(auth.data?.user?.avatarUrl, activeName, 26));
  if (count > 1) accBtn.append(h('span', { class: 'acc-badge' }, String(count)));
  view = h('main', { class: 'view' });
  shell = h('div', { class: 'shell' },
    h('nav', { class: 'rail' }, ...NAV.map(([href, ic, t]) => {
      const a = h('a', { href: url(href), 'data-link': true, 'data-nav': true, class: 'ibtn' + (href === '/web/dialogs' ? ' nav-dialogs' : ''), title: t, 'aria-label': t });
      a.append(icon(ic, 24), h('span', { class: 'nav-label' }, t));
      if (href === '/web/dialogs') {
        navBadge = h('span', { class: 'nav-badge hidden' }, '0');
        a.append(navBadge);
      }
      return a;
    }), h('span', { class: 'grow' }), ghostBtn, spyBtn, accBtn, coinEl),
    view);
  root.replaceChildren(shell);
  updateNavBadge();
  loadCoins(); clearInterval(coinTimer); coinTimer = setInterval(loadCoins, 60000);
}

function show(name, page, ctx) {
  document.title = name === 'anon' ? 'MilsAnon — beta' : 'TahcMils';
  if (name !== 'login' && name !== 'anon' && !auth.data) return go('/web/login', true);
  if (name === 'login' && auth.data && !isAddMode()) return go('/web/dialogs', true);
  if (cur && cur.name === name && cur.api?.update) { cur.api.update(ctx); return markActive(); }
  cur?.api?.destroy?.();
  document.body.classList.remove('dlg-open');
  let target;
  if (name === 'login' || name === 'anon') { shell = null; root.replaceChildren(); target = root; }
  else { ensureShell(); view.replaceChildren(); target = view; }
  cur = { name, api: page.mount(target, ctx) };
  markActive();
}

route('/', () => go('/web/dialogs', true));
route('/web', () => go('/web/dialogs', true));
route('/web/chats', () => go('/web/dialogs', true));
route('/web/chats/:id', c => go('/web/dialogs/' + c.params.id, true));
route('/web/login', c => show('login', login, c));
route('/anon', c => show('anon', anon, c));
route('/web/anon', c => show('anon', anon, c));
route('/web/dialogs', c => show('dialogs', dialogs, c));
route('/web/dialogs/:id', c => show('dialogs', dialogs, c));
route('/web/search', c => show('search', search, c));
route('/web/profile/:id', c => show('profile', profile, c));
route('/web/me', c => show('me', me, c));
route('/web/settings', c => show('settings', settingsPage, c));

bus.on('coins', loadCoins);
bus.on('chats', updateNavBadge);
bus.on('settings', markActive);
bus.on('settings', syncAnonAssets);
// Другая вкладка переключила аккаунт — перезагружаемся, чтобы не смешать данные.
window.addEventListener('storage', e => {
  if (e.key !== 'tm_auth') return;
  let next = null;
  try { next = JSON.parse(e.newValue || 'null')?.sid || null; } catch {}
  if (next !== (auth.data?.sid || null)) location.reload();
});
bus.on('logout', () => { live.stop(); cur?.api?.destroy?.(); cur = null; shell = null; clearInterval(coinTimer); state.chats = []; state.msgs.clear(); go('/web/login', true); });
bus.on('login', () => {
  live.stop();
  cur?.api?.destroy?.();
  cur = null; shell = null;
  state.chats = []; state.msgs.clear(); state.typing.clear(); state.current = null; state.coins = 0;
  live.start();
  go('/web/dialogs', true);
  loadCoins();
});

if (auth.data) live.start();
if (auth.data) syncAnonAssets();
resolve();
