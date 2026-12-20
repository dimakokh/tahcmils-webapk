import { h, fmtTime } from '../utils.js?v=100';
import { mediaUrl } from '../api.js?v=100';
import { giftById } from '../gifts.js?v=100';
import { go } from '../router2.js?v=100';
import { avatar } from '../ui.js?v=100';
import { icon } from '../icons.js?v=100';
import { isLocalRead } from '../localread.js?v=100';
import { formatText } from '../format.js?v=100';

export const linkify = text => formatText(text);

function attEl(a) {
  const mk = (tag, attrs) => { const el = h(tag, attrs); mediaUrl(a.storageKey).then(u => { el.src = u; }).catch(() => el.replaceWith(h('div', { class: 'muted' }, '⚠ не загрузилось'))); return el; };
  let node;
  if (a.kind === 'image' || a.meta?.isSticker) {
    const img = mk('img', { class: a.meta?.isSticker ? 'sticker' : 'photo', alt: '' });
    const link = h('a', { target: '_blank', rel: 'noopener' }, img);
    mediaUrl(a.storageKey).then(u => { link.href = u; }).catch(() => {});
    node = link;
  } else if (a.kind === 'audio') node = mk('audio', { controls: true, preload: 'none' });
  else if (a.kind === 'video' || a.kind === 'circle') {
    const btn = h('button', { class: 'btn sm', onclick: async () => {
      btn.textContent = '…';
      try { const u = await mediaUrl(a.storageKey); btn.replaceWith(h('video', { src: u, controls: true, class: a.kind === 'circle' ? 'circle' : 'photo' })); } catch { btn.textContent = '⚠ ошибка'; }
    } }, a.kind === 'circle' ? '▶ Кружок' : '▶ Видео');
    node = btn;
  } else {
    const name = a.meta?.filename || 'файл';
    const btn = h('button', { class: 'btn sm', onclick: async () => {
      btn.textContent = '…';
      try { const u = await mediaUrl(a.storageKey); btn.replaceWith(h('a', { class: 'btn sm', href: u, download: name }, '⬇ ' + name)); } catch { btn.textContent = '⚠ ошибка'; }
    } }, `📎 ${name} (${Math.round(a.size / 1024)} КБ)`);
    node = btn;
  }
  return a.meta?.recognized ? h('div', {}, node, h('div', { class: 'rec' }, a.meta.recognized)) : node;
}

function giftCard(m, X) {
  const g = giftById(m.giftId), mine = m.senderId === X.me.id;
  const hidden = m.giftMasked && !m.giftRevealed && !mine;
  const sender = (!m.giftAnonymous || mine) && m.senderId
    ? h('div', { class: 'g-sender', title: 'Открыть профиль отправителя', onclick: e => { e.stopPropagation(); go('/web/profile/' + m.senderId); } },
        avatar(m.senderAvatarUrl, m.senderName, 22), h('span', {}, mine ? 'Вы' : (m.senderName || 'Отправитель')))
    : null;
  const acts = [];
  if (!mine && X.chat.type === 'dm') {
    if (hidden) acts.push(h('button', { class: 'btn sm', onclick: () => X.acts.gift(m, { revealed: true }) }, 'Открыть'));
    if (!m.giftSold) acts.push(h('button', { class: 'btn sm', onclick: () => X.acts.gift(m, { sold: true }) }, 'Продать за ', icon('coin', 15), Math.floor(m.giftPrice * 0.95)));
    acts.push(h('button', { class: 'btn sm', onclick: () => X.acts.gift(m, { hidden: !m.giftHidden }) }, m.giftHidden ? 'Показать в профиле' : 'Скрыть в профиле'));
  }
  return h('div', { class: 'giftcard' },
    h('div', { class: 'gbig' }, hidden ? '🎁' : (g?.e || '🎁')),
    h('div', { class: 'gname' }, hidden ? 'Скрытый подарок' : (g?.name || m.giftId)),
    m.giftCaption ? h('div', { class: 'gcap' }, m.giftCaption) : null,
    sender,
    h('div', { class: 'gmeta inline' }, icon('coin', 17), h('b', {}, m.giftPrice)),
    h('div', { class: 'gdate inline' }, icon('clock', 14), fmtTime(m.createdAt)),
    (m.giftAnonymous || m.giftSold) ? h('div', { class: 'gtags' },
      m.giftAnonymous ? h('span', { class: 'gtag' }, 'анонимно') : null,
      m.giftSold ? h('span', { class: 'gtag' }, 'продан') : null) : null,
    acts.length ? h('div', { class: 'gacts' }, acts) : null);
}

function pollEl(m, X) {
  const p = m.poll, total = p.totalVoters || 0, my = p.myVotes || [];
  return h('div', { class: 'poll' },
    h('b', { class: 'inline' }, icon('poll', 18), p.question),
    h('div', { class: 'muted small' }, [p.anonymous ? 'анонимный' : 'открытый', p.multiple ? 'несколько ответов' : null, p.quiz ? 'викторина' : null, p.closed ? 'закрыт' : null].filter(Boolean).join(' · ')),
    ...p.options.map(o => {
      const pct = total ? Math.round(o.votes * 100 / total) : 0, on = my.includes(o.id);
      const right = !!(p.quiz && p.correctOptionId && my.length && o.id === p.correctOptionId);
      return h('button', { class: 'opt' + (on ? ' on' : ''), disabled: p.closed, onclick: () => X.acts.vote(m, o.id) },
        h('span', { class: 'bar', style: `width:${pct}%` }),
        h('span', { class: 'inline' }, on ? icon('check', 14) : null, o.text, right ? icon('check', 14) : null),
        h('span', {}, total ? pct + '%' : ''));
    }),
    h('div', { class: 'muted small' }, `Проголосовало: ${total}`));
}

export function renderMessage(m, X) {
  if (m.isSystem) return h('div', { class: 'sys', 'data-id': m.id }, m.body || '');
  const c = X.chat, mine = m.senderId === X.me.id;
  const q = m.replyTo || (m.replyToId && X.byId(m.replyToId));
  const react = Object.entries(m.reactions || {}).filter(([, u]) => u.length);
  // Комментарии есть у постов канала; commentCount приходит в объекте сообщения.
  const comments = (c.type === 'channel' || m.commentCount != null) && X.acts.comments
    ? h('button', { class: 'comment-btn', title: 'Комментарии', onclick: e => { e.stopPropagation(); X.acts.comments(m); } },
        icon('chat', 14), h('span', {}, m.commentCount ? String(m.commentCount) : 'Комментарии'))
    : null;
  // Призрак показываем только если прочли локально и отметку на сервер не отправляли.
  const local = c.type === 'dm' && !mine && isLocalRead(c.id, m.seq) && (c.lastReadSeq || 0) < m.seq;
  const ticks = mine && c.type === 'dm'
    ? h('span', { class: 'tick', title: c.othersReadSeq >= m.seq ? 'Прочитано' : 'Отправлено' }, icon(c.othersReadSeq >= m.seq ? 'checks' : 'check', 14))
    : (!mine && local ? h('span', { class: 'tick local', title: 'Прочитано локально, без отправки' }, icon('ghost', 14)) : null);
  const row = h('div', { class: 'row' + (mine ? ' mine' : '') + (!mine && local ? ' localread' : ''), 'data-id': m.id },
    h('div', { class: 'bubble' },
      !mine && c.type !== 'dm' ? h('div', { class: 'sname' }, m.senderName) : null,
      q ? h('div', { class: 'quote', onclick: () => X.acts.jump(q.id) }, h('b', {}, q.senderName || ''), ' ', (q.body || '📎').slice(0, 80)) : null,
      ...(m.attachments || []).map(attEl),
      m.giftId ? giftCard(m, X) : (m.body ? h('div', { class: 'text' }, ...formatText(m.body, cmd => X.acts.command?.(cmd))) : null),
      m.poll ? pollEl(m, X) : null,
      react.length ? h('div', { class: 'reacts' }, react.map(([e, u]) => h('span', { class: 'react' + (u.includes(X.me.id) ? ' me' : ''), onclick: () => X.acts.react(m, e) }, e + ' ' + u.length))) : null,
      h('div', { class: 'meta inline' }, fmtTime(m.createdAt) + (m.editedAt ? ' · изм.' : ''), ticks,
        m.expiresAt ? icon('clock', 12) : null, m.viewOnce ? icon('eye', 12) : null),
      comments),
    h('button', { class: 'mbtn', title: 'Действия', onclick: e => X.acts.menu(e, m) }, icon('more', 18)));
  row.addEventListener('contextmenu', e => { e.preventDefault(); X.acts.menu(e, m); });
  return row;
}
