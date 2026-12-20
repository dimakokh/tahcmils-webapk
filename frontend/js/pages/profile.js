import { api, auth, mediaUrl } from '../api.js?v=100';
import { h, fmtTime, toast, copyText, put } from '../utils.js?v=100';
import { avatar } from '../ui.js?v=100';
import { giftById } from '../gifts.js?v=100';
import { giftModal } from '../components/modals.js?v=100';
import { go } from '../router2.js?v=100';
import { icon } from '../icons.js?v=100';
import { loadChats } from '../live.js?v=100';
import { cssUrl, safeColor } from '../sanitize.js?v=100';
import { isMilsAnon, anonInk } from '../anon.js?v=100';

const senderCache = new Map();

export function mount(root, ctx) {
  const inner = h('div', { class: 'page-in' });
  root.append(h('div', { class: 'page' }, inner));
  let id = ctx.params.id, dead = false;

  async function dm() { return (await api('POST', '/chats/dm', { userId: id, secret: false })).chatId; }

  async function load() {
    put(inner, h('div', { class: 'muted' }, 'Загрузка…'));
    try {
      const [u, av, gf, common, ct] = await Promise.all([
        api('GET', '/users/' + id),
        api('GET', `/users/${id}/avatars`).catch(() => ({ items: [] })),
        api('GET', `/users/${id}/gifts`).catch(() => ({ gifts: [] })),
        api('GET', `/users/${id}/common-groups`).catch(() => ({ chats: [] })),
        api('GET', '/contacts').catch(() => ({ contacts: [] }))]);
      if (!dead) {
        const senders = [...new Set((gf.gifts || []).map(g => g.senderId).filter(Boolean))].slice(0, 40);
        await Promise.allSettled(senders.map(sid => api('GET', '/users/' + sid).then(x => senderCache.set(sid, x))));
        if (!dead) render(u, av.items || [], gf.gifts || [], common.chats || [], (ct.contacts || []).includes(id));
      }
    } catch (e) { put(inner, h('div', { class: 'err' }, e.message)); }
  }

  function render(u, avatars, gifts, common, isContact) {
    const self = u.id === auth.data.user.id;
    const banner = h('div', { class: 'banner' });
    const bannerColor = safeColor(u.bannerColor);
    if (bannerColor) banner.style.backgroundColor = bannerColor;
    if (u.bannerUrl) mediaUrl(u.bannerUrl).then(url => { if (url) banner.style.backgroundImage = cssUrl(url); }).catch(() => {});
    else if (isMilsAnon(u)) {
      // Для MilsAnon без пользовательской шапки показываем фирменный баннер
      // цвета аватарки, чтобы профиль выглядел цельно.
      banner.classList.add('anon-banner');
      const bc = bannerColor || '#5b6cff';
      banner.style.background = `linear-gradient(135deg, ${bc}, color-mix(in srgb, ${bc} 45%, #111827))`;
      banner.append(h('div', { class: 'anon-banner-mark' }, icon('ghost', 54)), h('div', { class: 'anon-banner-name' }, 'TahcMils'));
      banner.style.color = anonInk(bc);
    }
    const status = u.online ? 'в сети' : (u.lastSeenHidden || !u.lastSeenAt ? 'был(а) недавно' : 'был(а) ' + fmtTime(u.lastSeenAt));
    const name = u.deleted ? 'Удалённый аккаунт' : u.displayName;

    const btns = [];
    const btn = (ico, label, cls, fn) => h('button', { class: 'btn ' + (cls || ''), onclick: fn }, icon(ico, 18), label);
    if (self) btns.push(btn('edit', 'Редактировать', 'primary', () => go('/web/me')));
    else if (!u.deleted) {
      btns.push(btn('chat', 'Написать', 'primary', async () => { try { go('/web/dialogs/' + await dm()); loadChats(); } catch (e) { toast(e.message); } }));
      btns.push(btn('gift', 'Подарить', '', async () => {
        try { const cid = await dm(); giftModal(cid, () => { toast('Подарок отправлен'); load(); }); } catch (e) { toast(e.message); }
      }));
      btns.push(btn(isContact ? 'close' : 'plus', isContact ? 'Из контактов' : 'В контакты', '', async () => {
        try { isContact ? await api('DELETE', '/contacts/' + id) : await api('POST', '/contacts/' + id); load(); } catch (e) { toast(e.message); }
      }));
      btns.push(btn('shield', u.isBlockedByMe ? 'Разблокировать' : 'Заблокировать', '', async () => {
        try { u.isBlockedByMe ? await api('DELETE', '/blocked/' + id) : await api('POST', '/blocked/' + id); load(); } catch (e) { toast(e.message); }
      }));
    }

    put(inner, 
      banner,
      h('div', { class: 'phead' }, avatar(u.deleted ? null : u.avatarUrl, name, 88, { color: bannerColor }),
        h('div', { style: 'padding-bottom:6px' }, h('div', { class: 'pname inline' }, name, u.verified ? icon('check', 18) : null, u.supporter ? h('span', { class: 'fav' }, icon('starFilled', 18)) : null),
          h('div', { class: 'muted' }, (u.username ? '@' + u.username + ' · ' : '') + (u.deleted ? '' : status)))),
      h('div', { class: 'chips' },
        u.isBot ? h('span', { class: 'chip' }, '🤖 бот') : null,
        u.birthday ? h('span', { class: 'chip' }, '🎂 ' + new Date(u.birthday).toLocaleDateString('ru', { day: 'numeric', month: 'long' })) : null,
        u.gender ? h('span', { class: 'chip' }, u.gender === 'male' ? '♂ мужской' : '♀ женский') : null,
        u.profileMusicTitle ? h('span', { class: 'chip' }, '🎵 ' + u.profileMusicTitle) : null,
        u.blockedMe ? h('span', { class: 'chip' }, 'Вас заблокировали') : null),
      u.bio ? h('p', { style: 'white-space:pre-wrap' }, u.bio) : null,
      h('div', { class: 'inline' }, btns),
      gifts.length ? h('div', {}, h('h3', {}, `Подарки · ${gifts.length}`),
        h('div', { class: 'gift-list' }, gifts.map(g => {
          const gi = giftById(g.giftId);
          const su = g.senderId ? senderCache.get(g.senderId) : null;
          const sender = g.senderId
            ? h('span', { class: 'gift-sender', title: 'Открыть профиль: ' + (su?.displayName || g.senderId), onclick: e => { e.stopPropagation(); go('/web/profile/' + g.senderId); } },
                avatar(su?.avatarUrl, su?.displayName || '?', 24),
                h('span', {}, g.senderId === auth.data.user.id ? 'Вы' : (su?.displayName || 'Профиль отправителя')))
            : h('span', { class: 'muted small' }, 'Анонимно');
          return h('div', { class: 'gift-item' },
            h('div', { class: 'ge' }, gi?.e || '🎁'),
            h('div', { class: 'gi-body' },
              h('div', { class: 'gt' }, gi?.name || g.giftId),
              h('div', { class: 'gprice inline' }, icon('coin', 15), h('b', {}, g.giftPrice)),
              h('div', { class: 'gdate inline' }, icon('clock', 13), fmtTime(g.createdAt)),
              g.giftCaption ? h('div', { class: 'gs' }, g.giftCaption) : null,
              sender));
        }))) : null,
      avatars.length > 1 ? h('div', {}, h('h3', {}, 'Фото профиля'), h('div', { class: 'strip' }, avatars.map(a => {
        const img = h('img', { alt: '', style: 'width:84px;height:84px;object-fit:cover;border-radius:14px' });
        const link = h('a', { target: '_blank', rel: 'noopener' }, img);
        mediaUrl(a.url).then(url => { img.src = url; link.href = url; }).catch(() => link.remove());
        return link;
      }))) : null,
      common.length ? h('div', {}, h('h3', {}, 'Общие группы'), h('div', { class: 'list' }, common.map(c => h('div', { class: 'li', onclick: () => go('/web/dialogs/' + c.id) }, avatar(c.avatarUrl, c.title, 36), h('div', { class: 't' }, c.title))))) : null);
  }

  load();
  return { update(c) { id = c.params.id; load(); }, destroy() { dead = true; } };
}
