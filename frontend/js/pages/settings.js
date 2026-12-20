import { api, auth, logout } from '../api.js?v=100';
import { settings, saveSettings } from '../settings.js?v=100';
import { h, fmtTime, toast, clearCacheAndReload } from '../utils.js?v=100';
import { avatar, modal, betaBadge } from '../ui.js?v=100';
import { icon } from '../icons.js?v=100';
import { sessions, startAddAccount } from '../accounts.js?v=100';
import { openAccounts } from '../accountpanel.js?v=100';
import { go } from '../router2.js?v=100';
import { CONFIG } from '../config.js?v=100';

const WHO = [['everybody', 'Все'], ['contacts', 'Контакты'], ['nobody', 'Никто']];
const PRIV = [['lastSeen', 'Время визита'], ['photo', 'Фото профиля'], ['bio', 'О себе'], ['messages', 'Кто может писать'], ['groupInvites', 'Приглашения в группы'], ['phone', 'Телефон']];

function seg(items, current, onpick) {
  const box = h('div', { class: 'seg' });
  const btns = items.map(([v, label]) => {
    const b = h('button', { class: v === current ? 'on' : '', onclick: () => { btns.forEach(x => x.classList.remove('on')); b.classList.add('on'); onpick(v); } }, label);
    return b;
  });
  box.append(...btns);
  return box;
}

function row(label, hint, control) {
  return h('div', { class: 'set-row' },
    h('div', { class: 'lbl' }, h('div', {}, h('span', {}, label), hint ? h('small', {}, hint) : null)),
    control);
}

function section(ico, title, help, ...kids) {
  return h('section', { class: 'set-section' },
    h('h3', {}, icon(ico, 20), title),
    help ? h('p', { class: 'set-help' }, help) : null,
    ...kids);
}

export function mount(root) {
  const devices = h('div', {}, 'Загрузка…'), privBox = h('div', {}, 'Загрузка…'), blocked = h('div', { class: 'list' });

  const ghost = h('input', { type: 'checkbox', checked: settings.ghost, onchange: e => saveSettings({ ghost: e.target.checked }) });
  const spy = h('input', { type: 'checkbox', checked: settings.spy, onchange: e => saveSettings({ spy: e.target.checked }) });
  const spyDeletedBadge = h('input', { type: 'checkbox', checked: settings.spyDeletedBadge, onchange: e => saveSettings({ spyDeletedBadge: e.target.checked }) });
  const spyGhostBadge = h('input', { type: 'checkbox', checked: settings.spyGhostBadge, onchange: e => saveSettings({ spyGhostBadge: e.target.checked }) });
  const spySaveMedia = h('input', { type: 'checkbox', checked: settings.spySaveMedia, onchange: e => saveSettings({ spySaveMedia: e.target.checked }) });
  const spyAutoSnapshot = h('input', { type: 'checkbox', checked: settings.spyAutoSnapshot, onchange: e => saveSettings({ spyAutoSnapshot: e.target.checked }) });
  const spySync = h('input', { type: 'number', min: 10, max: 300, value: settings.spySyncSec || 30, style: 'width:90px', onchange: e => saveSettings({ spySyncSec: Math.min(300, Math.max(10, +e.target.value || 30)) }) });
  const spyBackgroundSync = h('input', { type: 'checkbox', checked: settings.spyBackgroundSync, onchange: e => {
    spySync.disabled = !e.target.checked;
    saveSettings({ spyBackgroundSync: e.target.checked });
  } });
  spySync.disabled = !settings.spyBackgroundSync;
  const localRead = h('input', { type: 'checkbox', checked: settings.localRead, onchange: e => saveSettings({ localRead: e.target.checked }) });
  const poll = h('input', { type: 'number', min: 10, max: 300, value: settings.pollSec, style: 'width:90px', onchange: e => saveSettings({ pollSec: Math.min(300, Math.max(10, +e.target.value || 30)) }) });
  const ACCENTS = ['#5b6cff', '#e5484d', '#2fa56a', '#f5a623', '#8b5cf6', '#06b6d4'];
  const swatches = h('div', { class: 'swatches' });
  const accent = h('input', { type: 'color', class: 'accent-color-input', value: settings.accent, title: 'Свой цвет акцента', 'aria-label': 'Свой цвет акцента' });
  function drawSwatches() {
    swatches.replaceChildren(...ACCENTS.map(c => h('button', {
      class: 'swatch' + (settings.accent.toLowerCase() === c ? ' on' : ''),
      style: `background:${c}`, title: c, 'aria-label': c,
      onclick: () => { accent.value = c; saveSettings({ accent: c }); drawSwatches(); }
    })));
  }
  accent.addEventListener('change', e => { saveSettings({ accent: e.target.value }); drawSwatches(); });
  drawSwatches();
  function passwordModal() {
    const hasPw = auth.data.user.hasPassword;
    const cur = h('input', { type: 'password', inputmode: 'numeric', maxlength: 6, placeholder: 'Текущий пароль' });
    const nw = h('input', { type: 'password', inputmode: 'numeric', maxlength: 6, placeholder: 'Новый пароль (6 цифр)' });
    const ok = h('button', { class: 'btn primary', onclick: async () => {
      try {
        await api('POST', '/auth/password/change', hasPw ? { currentPassword: cur.value, newPassword: nw.value } : { newPassword: nw.value });
        auth.set({ ...auth.data, user: { ...auth.data.user, hasPassword: true } }); md.close(); toast('Пароль сохранён');
      } catch (e) { toast(e.message); }
    } }, icon('check', 18), 'Сохранить');
    const rm = hasPw ? h('button', { class: 'btn danger', onclick: async () => {
      try { await api('POST', '/auth/password/remove', { password: cur.value }); auth.set({ ...auth.data, user: { ...auth.data.user, hasPassword: false } }); md.close(); toast('Пароль убран'); } catch (e) { toast(e.message); }
    } }, icon('trash', 18), 'Убрать') : null;
    const md = modal(hasPw ? 'Смена пароля' : 'Установить пароль', h('div', { class: 'list', style: 'gap:8px' }, hasPw ? cur : null, nw,
      h('div', { class: 'muted small' }, 'Другие устройства выйдут из аккаунта.')), [rm, ok]);
  }

  async function loadBlocked() {
    try {
      const r = await api('GET', '/blocked');
      blocked.replaceChildren(...(r.users.length ? r.users.map(u => h('div', { class: 'dev' }, avatar(u.avatarUrl, u.displayName, 36),
        h('span', { class: 'grow' }, h('div', { class: 't' }, u.displayName), h('div', { class: 's' }, '@' + u.username)),
        h('button', { class: 'btn sm', onclick: async () => { try { await api('DELETE', '/blocked/' + u.id); loadBlocked(); } catch (e) { toast(e.message); } } }, icon('check', 16), 'Разблокировать'))) : [h('div', { class: 'muted' }, 'Никого')]));
    } catch (e) { blocked.textContent = e.message; }
  }

  const u = auth.data.user;
  const accountsCount = sessions().length;
  const head = h('div', { class: 'set-head' },
    avatar(u.avatarUrl, u.displayName, 56),
    h('div', {}, h('h2', { style: 'margin:0' }, 'Настройки'), h('p', {}, '@' + (u.username || 'user'))));

  const ghostCard = section('ghost', 'Режим призрака', 'Вас нет «в сети»: socket не открывается, прочтение и «печатает» не отправляются. Сообщения подтягиваются опросом.',
    row('Включить', null, ghost),
    row('Обновление', '10–300 секунд', poll),
    row('Локальное прочтение', 'По умолчанию включено: просмотренные сообщения помечаются только локально, без отправки прочтения на сервер', localRead));

  const designCard = section('palette', 'Оформление', 'Размер интерфейса и тему можно менять прямо здесь — изменения применяются сразу.',
    row('Размер', 'Компактный / обычный / крупный', seg([['compact', 'Компакт'], ['normal', 'Обычный'], ['large', 'Крупный']], settings.scale || 'large', v => saveSettings({ scale: v }))),
    row('Тема', null, seg([['auto', 'Системная'], ['light', 'Светлая'], ['dark', 'Тёмная']], settings.theme, v => saveSettings({ theme: v }))),
    row('Акцент', 'Готовые цвета или выберите свой цвет', h('div', { class: 'accent-control' }, swatches,
      h('label', { class: 'accent-picker', title: 'Выбрать свой цвет акцента' }, accent, h('span', {}, 'Свой цвет')))));

  const serverCard = section('server', 'Сервер', 'Прямые подключения без прокси и зеркал. Адрес зафиксирован в клиенте — поля изменения недоступны.',
    h('div', { class: 'set-actions' },
      h('span', { class: 'server-chip' }, icon('link', 16), 'SlimChat API · ' + CONFIG.API),
      h('span', { class: 'server-chip' }, icon('refresh', 16), 'WebSocket · ' + CONFIG.WS),
      h('span', { class: 'server-chip' }, icon('shield', 16), 'MilsAnon · https://api.mail.tm')));

  root.append(h('div', { class: 'page' }, h('div', { class: 'page-in' }, head,
    h('div', { class: 'set-grid' },
      ghostCard,
      section('trash', 'Шпион', 'Локально сохраняет последние сообщения и снимки удалённых, чтобы восстановить текст после перезахода. Удалённый архив хранится отдельно и доступен только в этом браузере.',
        row('Включить шпиона', null, spy),
        row('Метка «удалено»', 'Показывать в действиях сообщения значение времени отправки и удаления (включается отдельно)', spyDeletedBadge),
        row('Метка призрака', '«Отметка о прочтении не отправлена» в действиях сообщения', spyGhostBadge),
        row('Фоновая синхронизация', 'Экстра-режим: периодически обновлять кэш неоткрытых чатов. По умолчанию выключено — удаление берётся из локальной копии или события', spyBackgroundSync),
        row('Интервал синхронизации', 'Только для экстра-режима, 10–300 секунд', spySync),
        row('Сохранять медиа', 'Копировать фото, видео и кружки в локальный архив. До 20 МБ на файл и 150 МБ в сумме', spySaveMedia),
        row('Снимок перед удалением', 'Экстра-режим: дополнительно сохранять всю текущую ленту перед удалением сообщения или очисткой чата', spyAutoSnapshot)),
      designCard,
      serverCard,
      section('shield', 'Приватность аккаунта', 'Кто видит ваши данные.', privBox),
      section('users', 'Заблокированные', null, blocked),
      section('users', 'Аккаунты', 'Несколько сессий можно держать в одном браузере и переключаться между ними. Повторный вход в тот же аккаунт создаёт отдельную сессию.',
        h('div', { class: 'set-actions' },
          h('button', { class: 'btn', onclick: openAccounts }, icon('users', 18), `Аккаунты (${accountsCount})`),
          h('button', { class: 'btn', onclick: startAddAccount }, icon('plus', 18), 'Добавить аккаунт'),
          h('button', { class: 'btn', onclick: () => go('/anon') }, icon('ghost', 18), 'MilsAnon', betaBadge()))),
      section('lock', 'Безопасность', null,
        h('div', { class: 'set-actions' },
          h('button', { class: 'btn', onclick: passwordModal }, icon('lock', 18), u.hasPassword ? 'Сменить пароль' : 'Установить пароль'),
          h('button', { class: 'btn', onclick: async () => { try { const r = await api('POST', '/auth/recovery-code'); modal('Код восстановления', h('div', {}, h('p', { class: 'pname' }, r.recoveryCode), h('p', { class: 'muted' }, 'Сохраните его: показывается один раз, старый код больше не работает.'))); } catch (e) { toast(e.message); } } }, icon('shield', 18), 'Новый код восстановления'))),
      section('devices', 'Устройства', null, devices,
        h('div', { class: 'set-actions' }, h('button', { class: 'btn', onclick: async () => { try { await api('DELETE', '/auth/devices'); toast('Остальные сеансы завершены'); loadDevices(); } catch (e) { toast(e.message); } } }, icon('devices', 18), 'Завершить остальные'))),
      section('refresh', 'Кэш и обновление', 'Полная очистка локальных кэшей (localStorage, sessionStorage) и перезагрузка приложения. Полезно при проблемах с отображением или после обновлений.',
        h('div', { class: 'set-actions' },
          h('button', { class: 'btn danger', onclick: () => { if (confirm('Очистить все локальные кэши и перезагрузить?')) clearCacheAndReload(); } }, icon('refresh', 18), 'Обновить (очистить кэш)'))),
      h('div', { class: 'set-actions' }, h('button', { class: 'btn danger', onclick: () => logout() }, icon('logout', 18), 'Выйти из аккаунта'))))));

  async function loadDevices() {
    try {
      const r = await api('GET', '/auth/devices');
      devices.replaceChildren(...r.devices.map(d => h('div', { class: 'dev' },
        h('span', { class: 'grow' }, `${d.platform || '?'} · ${fmtTime(d.lastSeenAt)}${d.isCurrent ? ' · это устройство' : ''}`),
        d.isCurrent ? null : h('button', { class: 'btn sm', onclick: async () => { try { await api('DELETE', '/auth/devices/' + d.id); loadDevices(); } catch (e) { toast(e.message); } } }, 'Завершить'))));
    } catch (e) { devices.textContent = e.message; }
  }
  async function loadPrivacy() {
    try {
      const p = (await api('GET', '/privacy')).privacy;
      privBox.replaceChildren(...PRIV.map(([k, label]) => h('div', { class: 'dev' }, h('span', {}, label),
        h('select', { onchange: async e => { try { await api('PATCH', '/privacy', { [k]: e.target.value }); toast('Сохранено'); } catch (er) { toast(er.message); } } },
          WHO.map(([v, t]) => h('option', { value: v, selected: p[k] === v }, t))))));
    } catch (e) { privBox.textContent = e.message; }
  }
  loadDevices(); loadPrivacy(); loadBlocked();
  return { destroy() {} };
}
