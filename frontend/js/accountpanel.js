import { sessions, switchSession, forgetSession, startAddAccount, activeSid } from './accounts.js?v=100';
import { logout } from './api.js?v=100';
import { h, toast } from './utils.js?v=100';
import { avatar, modal, confirmBox, betaBadge } from './ui.js?v=100';
import { icon } from './icons.js?v=100';
import { go } from './router2.js?v=100';

const label = s => s?.user?.displayName || s?.user?.username || 'Аккаунт';

export function openAccounts() {
  const body = h('div', {});
  const md = modal('Аккаунты', body, [
    h('button', { class: 'btn', onclick: () => { md.close(); go('/anon'); } }, icon('ghost', 18), 'MilsAnon', betaBadge()),
    h('button', { class: 'btn primary', onclick: () => { md.close(); startAddAccount(); } }, icon('plus', 18), 'Добавить аккаунт')
  ]);

  const removeOther = async s => {
    md.close();
    if (!await confirmBox('Удалить сохранённую сессию «' + label(s) + '»?', 'Удалить', true)) { openAccounts(); return; }
    forgetSession(s.sid);
    toast('Сессия удалена');
    openAccounts();
  };

  const leaveActive = async s => {
    md.close();
    if (await confirmBox('Выйти из аккаунта «' + label(s) + '»?', 'Выйти', true)) logout();
  };

  function row(s, active, sub) {
    const open = () => { if (!active) switchSession(s.sid); };
    const el = h('div', {
      class: 'acc-row' + (active ? ' on' : ''),
      role: 'button',
      tabindex: '0',
      'aria-label': label(s) + (active ? ', активный' : ''),
      title: active ? 'Активный аккаунт' : 'Переключиться на этот аккаунт'
    },
      avatar(s.user?.avatarUrl, label(s), 42),
      h('div', { class: 'acc-meta' },
        h('div', { class: 'acc-name' }, label(s)),
        h('div', { class: 'acc-sub' }, sub)),
      active ? h('span', { class: 'acc-check', title: 'Активный' }, icon('check', 18)) : null,
      h('button', {
        class: 'ibtn acc-del',
        type: 'button',
        title: active ? 'Выйти из аккаунта' : 'Удалить сессию',
        'aria-label': active ? 'Выйти из аккаунта' : 'Удалить сессию',
        onclick: e => { e.stopPropagation(); active ? leaveActive(s) : removeOther(s); }
      }, icon(active ? 'logout' : 'trash', 18)));
    el.addEventListener('click', open);
    el.addEventListener('keydown', e => {
      if (e.target !== el) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
    return el;
  }

  function draw() {
    const list = sessions();
    const active = activeSid();
    const totals = new Map(), order = new Map();
    for (const s of list) {
      const id = s.user?.id || '';
      totals.set(id, (totals.get(id) || 0) + 1);
      const arr = order.get(id) || [];
      arr.push(s.sid);
      order.set(id, arr);
    }
    // Номер сессии внутри одного аккаунта не зависит от того, какая сейчас активна.
    for (const arr of order.values()) arr.sort();
    body.replaceChildren(
      h('p', { class: 'muted small' }, 'Сессии хранятся только в этом браузере. Повторный вход в тот же аккаунт создаёт отдельную сессию.'),
      h('div', { class: 'acc-list' }, ...list.map(s => {
        const id = s.user?.id || '';
        const parts = ['@' + (s.user?.username || '—')];
        if ((totals.get(id) || 0) > 1) parts.push('сессия ' + ((order.get(id) || []).indexOf(s.sid) + 1));
        if (s.sid === active) parts.push('активный');
        return row(s, s.sid === active, parts.join(' · '));
      }))
    );
  }

  draw();
}
