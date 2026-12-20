import { h, uid, toast, bus, copyText, fmtTime } from '../utils.js?v=100';
import { api, auth } from '../api.js?v=100';
import { modal, avatar, askText } from '../ui.js?v=100';
import { GIFTS } from '../gifts.js?v=100';
import { state, chatTitle } from '../state.js?v=100';
import { go } from '../router2.js?v=100';
import { loadChats } from '../live.js?v=100';
import { icon } from '../icons.js?v=100';

const field = (label, el) => h('div', { class: 'field' }, h('label', {}, label), el);

export function giftModal(chatId, onSent) {
  let sel = null;
  const cap = h('input', { placeholder: 'Подпись (необязательно)', maxlength: 120, class: 'full' });
  const anon = h('input', { type: 'checkbox' }), mask = h('input', { type: 'checkbox' });
  const send = h('button', { class: 'btn primary', disabled: true, onclick: async () => {
    send.disabled = true;
    try {
      const m = await api('POST', `/chats/${chatId}/messages`, { clientMessageId: uid(), body: '🎁',
        gift: { id: sel.id, price: sel.price, caption: cap.value.trim() || undefined, anonymous: anon.checked, masked: mask.checked } });
      md.close(); bus.emit('coins'); onSent?.(m);
    } catch (e) { toast(e.message); send.disabled = false; }
  } }, 'Выберите подарок');
  const grid = h('div', { class: 'gift-grid' }, GIFTS.map(g => {
    const b = h('button', { class: 'gift', onclick: () => {
      sel = g; grid.querySelectorAll('.gift').forEach(x => x.classList.remove('on')); b.classList.add('on');
      send.replaceChildren(document.createTextNode(`Отправить ${g.e} · `), icon('coin', 16), document.createTextNode(String(g.price))); send.disabled = false;
    } }, h('span', { class: 'ge' }, g.e), h('span', { class: 'gp inline' }, icon('coin', 13), g.price));
    return b;
  }));
  const bal = h('div', { class: 'muted inline' }, 'Баланс:', icon('coin', 16), h('span', {}, state.coins));
  const off = bus.on('coinsvalue', v => { bal.lastChild.textContent = v; });
  const md = modal('Подарок', h('div', {}, bal, grid, cap,
    h('label', { class: 'switch' }, anon, ' Анонимно'), h('label', { class: 'switch' }, mask, ' Скрыть подарок до открытия')), [send]);
  bus.emit('coins');
  return md;
}

export function pollModal(chatId, onSent) {
  const q = h('input', { class: 'full', placeholder: 'Вопрос', maxlength: 255 });
  const opts = h('textarea', { class: 'full', rows: 4, placeholder: 'Варианты — каждый с новой строки (2–10)' });
  const anon = h('input', { type: 'checkbox', checked: true }), mult = h('input', { type: 'checkbox' });
  const go1 = h('button', { class: 'btn primary', onclick: async () => {
    const options = opts.value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 10);
    if (!q.value.trim() || options.length < 2) return toast('Нужен вопрос и минимум 2 варианта');
    try {
      const m = await api('POST', `/chats/${chatId}/polls`, { clientMessageId: uid(), question: q.value.trim(), options, anonymous: anon.checked, multiple: mult.checked });
      md.close(); onSent?.(m);
    } catch (e) { toast(e.message); }
  } }, 'Создать');
  const md = modal('Новый опрос', h('div', {}, q, opts, h('label', { class: 'switch' }, anon, ' Анонимный'), h('label', { class: 'switch' }, mult, ' Несколько ответов')), [go1]);
}

export function scheduleModal(chatId, text, onDone) {
  const body = h('textarea', { class: 'full', rows: 3, placeholder: 'Текст' }); body.value = text || '';
  const when = h('input', { type: 'datetime-local' });
  const d = new Date(Date.now() + 3600e3); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); when.value = d.toISOString().slice(0, 16);
  const ok = h('button', { class: 'btn primary', onclick: async () => {
    if (!body.value.trim()) return toast('Введите текст');
    try {
      await api('POST', `/chats/${chatId}/scheduled`, { body: body.value.trim(), sendAt: new Date(when.value).toISOString() });
      md.close(); toast('Запланировано'); onDone?.();
    } catch (e) { toast(e.message); }
  } }, 'Запланировать');
  const md = modal('Отложенное сообщение', h('div', {}, body, field('Когда отправить', when), h('div', { class: 'muted small' }, 'Уйдёт в пределах 20 секунд после выбранного времени.')), [ok]);
}

export async function scheduledModal(chatId) {
  const list = h('div', { class: 'list' }, h('div', { class: 'muted' }, 'Загрузка…'));
  modal('Запланированные', list);
  try {
    const all = await api('GET', '/scheduled');
    const mine = all.filter(s => s.chatId === chatId);
    list.replaceChildren(...(mine.length ? mine.map(s => h('div', { class: 'li' },
      h('div', { class: 'grow' }, h('div', { class: 't' }, s.body || '📎'), h('div', { class: 's' }, fmtTime(s.sendAt))),
      h('button', { class: 'btn sm', onclick: async e => { try { await api('DELETE', '/scheduled/' + s.id); e.target.closest('.li').remove(); } catch (er) { toast(er.message); } } }, 'Отменить'))) : [h('div', { class: 'muted' }, 'Пусто')]));
  } catch (e) { list.textContent = e.message; }
}

export function searchModal(chatId, onJump) {
  const q = h('input', { class: 'full', placeholder: 'Текст сообщения…' });
  const res = h('div', { class: 'list' });
  let t;
  q.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      if (!q.value.trim()) return res.replaceChildren();
      try {
        const r = await api('GET', `/chats/${chatId}/messages/search?q=${encodeURIComponent(q.value.trim())}&limit=30`);
        res.replaceChildren(...(r.hits.length ? r.hits.map(x => h('div', { class: 'li', onclick: () => { md.close(); onJump(x.id); } },
          h('div', { class: 'grow' }, h('div', { class: 's' }, `${x.senderName} · ${fmtTime(x.createdAt)}`), h('div', {}, (x.body || '').slice(0, 140))))) : [h('div', { class: 'muted pad' }, 'Ничего не найдено')]));
      } catch (e) { toast(e.message); }
    }, 350);
  });
  const md = modal('Поиск по сообщениям', h('div', {}, q, res));
  q.focus();
}

export async function pinsModal(chat, onJump) {
  const list = h('div', { class: 'list' }, h('div', { class: 'muted' }, 'Загрузка…'));
  const md = modal('Закреплённые', list);
  const can = chat.type === 'dm' || chat.myRole === 'owner' || chat.myRole === 'admin';
  try {
    const r = await api('GET', `/chats/${chat.id}/pins`);
    list.replaceChildren(...(r.pinnedMessages.length ? r.pinnedMessages.map(p => h('div', { class: 'li', onclick: () => { md.close(); onJump(p.id); } },
      h('div', { class: 'grow' }, p.body || '📎'),
      can ? h('button', { class: 'btn sm', onclick: async e => { e.stopPropagation(); try { await api('DELETE', `/chats/${chat.id}/pin/${p.id}`); e.target.closest('.li').remove(); loadChats(); } catch (er) { toast(er.message); } } }, 'Открепить') : null)) : [h('div', { class: 'muted' }, 'Нет закрепов')]));
  } catch (e) { list.textContent = e.message; }
}

export function newGroupModal(onCreated) {
  const t = h('input', { class: 'full', placeholder: 'Название группы', maxlength: 64 });
  const ok = h('button', { class: 'btn primary', onclick: async () => {
    if (!t.value.trim()) return;
    try { const r = await api('POST', '/chats/group', { title: t.value.trim(), memberIds: [] }); md.close(); await loadChats(); onCreated?.(r.chatId); } catch (e) { toast(e.message); }
  } }, 'Создать');
  const md = modal('Новая группа', t, [ok]);
  t.focus();
}

export async function joinByLink(onJoined) {
  const raw = await askText('Ссылка-приглашение или код');
  if (!raw || !raw.trim()) return;
  const code = raw.trim().replace(/^.*\/join\//, '').replace(/[/?#].*$/, '');
  try {
    const info = await api('GET', '/chats/invite/' + encodeURIComponent(code));
    const open = h('button', { class: 'btn', onclick: () => {
      md.close();
      const id = info.id || info.chatId || code;
      state.previewChat = id && !state.chats.some(c => c.id === id) ? {
        id, type: info.isChannel ? 'channel' : 'group', title: info.title || 'Чат',
        avatarUrl: info.avatarUrl, memberCount: info.memberCount, isChannel: !!info.isChannel,
        canWrite: false, myRole: null, preview: true
      } : null;
      onJoined?.(id);
    } }, icon('eye', 18), 'Посмотреть чат');
    const ok = h('button', { class: 'btn primary', disabled: info.isMember, onclick: async () => {
      try {
        const r = await api('POST', '/chats/join-by-code', { code });
        md.close();
        if (r.status === 'joined') { await loadChats(); onJoined?.(r.chatId); } else toast('Заявка отправлена');
      } catch (e) { toast(e.message); }
    } }, info.isMember ? 'Вы уже участник' : info.requireApproval ? 'Подать заявку' : 'Вступить');
    const md = modal(info.title || 'Чат', h('div', {},
      h('div', { class: 'inline' }, avatar(info.avatarUrl, info.title, 56), h('div', {}, h('div', { class: 'muted' }, `${info.isChannel ? 'Канал' : 'Группа'} · ${info.memberCount} участников`))),
      h('p', { class: 'muted small' }, 'Посмотреть чат можно без вступления. Вступление нужно только для отправки сообщений.')), [open, ok]);
  } catch (e) { toast(e.message); }
}

export async function groupInfo(chat) {
  const me = auth.data.user, admin = chat.myRole === 'owner' || chat.myRole === 'admin';
  const members = h('div', { class: 'list' }, h('div', { class: 'muted' }, 'Загрузка…'));
  const body = h('div', {},
    h('div', { class: 'inline' }, avatar(chat.avatarUrl, chat.title, 64), h('div', {}, h('div', { class: 'pname' }, chat.title), h('div', { class: 'muted' }, chat.type === 'channel' ? 'Канал' : 'Группа'))),
    chat.description ? h('p', {}, chat.description) : null,
    h('div', { class: 'inline' },
      admin ? h('button', { class: 'btn sm', onclick: async () => {
        const t = await askText('Название', chat.title); if (!t || !t.trim()) return;
        try { await api('PATCH', `/chats/${chat.id}`, { title: t.trim() }); loadChats(); md.close(); } catch (e) { toast(e.message); }
      } }, icon('edit', 16), 'Название') : null,
      admin ? h('button', { class: 'btn sm', onclick: async () => {
        const t = await askText('Описание', chat.description || '', true); if (t == null) return;
        try { await api('PATCH', `/chats/${chat.id}`, { description: t.trim() || null }); loadChats(); md.close(); } catch (e) { toast(e.message); }
      } }, icon('edit', 16), 'Описание') : null,
      admin ? h('button', { class: 'btn sm', onclick: async () => {
        try { const r = await api('POST', `/chats/${chat.id}/invite`); copyText(`https://slimchat.me/join/${r.inviteCode}`); } catch (e) { toast(e.message); }
      } }, icon('link', 16), 'Ссылка-приглашение') : null),
    h('h3', {}, 'Участники'), members);
  const md = modal(chatTitle(chat), body);
  try {
    const r = await api('GET', `/chats/${chat.id}/members`);
    members.replaceChildren(...r.members.map(u => h('div', { class: 'li', onclick: () => { md.close(); go('/web/profile/' + u.id); } },
      avatar(u.avatarUrl, u.displayName, 36), h('div', { class: 'grow' }, h('div', { class: 't' }, u.displayName + (u.id === me.id ? ' (вы)' : '')), h('div', { class: 's' }, '@' + u.username)),
      u.role !== 'member' ? h('span', { class: 'chip' }, u.role === 'owner' ? 'владелец' : 'админ') : null)));
    if (r.total > r.members.length) members.append(h('div', { class: 'muted small pad' }, `Показано ${r.members.length} из ${r.total}`));
  } catch (e) { members.textContent = e.message; }
}
