import { api, auth } from '../api.js?v=100';
import { h, fmtTime, fmtDay, uid, bus, toast, copyText } from '../utils.js?v=100';
import { state, getMsgs, upsert, removeMsg, chatTitle, isSaved } from '../state.js?v=100';
import { loadChats, syncChat, loadCachedChat, forgetChatCache, markRead, sendTyping, isGhost, nextPollIn, refreshNow } from '../live.js?v=100';
import { settings, saveSettings } from '../settings.js?v=100';
import { markLocal, localUnread, isLocalRead } from '../localread.js?v=100';
import { go, url } from '../router2.js?v=100';
import { icon, iconButton } from '../icons.js?v=100';
import { avatar, contextMenu, confirmBox, modal, ibtn } from '../ui.js?v=100';
import { renderMessage } from '../components/message.js?v=100';
import { giftModal, pollModal, scheduleModal, scheduledModal, searchModal, pinsModal, groupInfo, newGroupModal, joinByLink } from '../components/modals.js?v=100';
import { listArchived, deleteArchived, clearArchived, clearSpyCache, archiveClearedChat, spyMediaUrl, archiveDeleted, rememberMessage } from '../spy.js?v=100';
import { formatText } from '../format.js?v=100';

const TTLS = [[0, 'выкл'], [60, '1 мин'], [3600, '1 ч'], [86400, '1 день'], [604800, '1 нед']];
const clockTime = iso => new Date(iso).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });

export function mount(root, ctx) {
  const me = auth.data.user;
  const offs = [];
  let filter = '', showArchived = false, replyTo = null, editing = null, lastTyping = 0;
  const readSent = {}, opts = { silent: false, ttl: 0 };
  let spyRecords = [], spyRecordsChat = null, spyMediaUrls = new WeakMap();
  let chatReady = false, virtualChat = null, previewMode = false;
  const chat = () => state.chats.find(c => c.id === state.current)
    || (state.previewChat?.id === state.current ? state.previewChat : null)
    || (virtualChat?.id === state.current ? virtualChat : null);

  // ---------- левая колонка ----------
  const ghostInfo = h('div', { class: 'ghost-info' });
  const ghostText = h('span', { class: 'grow' });
  const refreshBtn = iconButton('refresh', 'Обновить сейчас', async () => {
    refreshBtn.disabled = true;
    try { await refreshNow(); } finally { refreshBtn.disabled = false; renderGhostUi(); }
  });
  refreshBtn.querySelector('.ico').setAttribute('width', '14');
  refreshBtn.querySelector('.ico').setAttribute('height', '14');
  ghostInfo.append(icon('ghost', 14), ghostText, refreshBtn);
  const archBtn = ibtn('🗄', 'Архив', () => { showArchived = !showArchived; archBtn.classList.toggle('on', showArchived); renderList(); });
  const newBtn = ibtn('✚', 'Новая группа или вступить по ссылке', e => contextMenu(e, [
    { icon: 'users', label: 'Создать группу', onclick: () => newGroupModal(id => go('/web/dialogs/' + id)) },
    { icon: 'link', label: 'Вступить по ссылке или коду', onclick: () => joinByLink(id => go('/web/dialogs/' + id)) }]));
  const search = h('input', { class: 'search', placeholder: 'Поиск', oninput: e => { filter = e.target.value.toLowerCase(); renderList(); } });
  const items = h('div', { class: 'items' });
  const syncLabel = document.createTextNode('Диалоги');
  const dlistTitle = h('b', { class: 'grow' }, icon('refresh', 16), syncLabel);
  const dlist = h('aside', { class: 'dlist' }, h('div', { class: 'dlist-head' }, dlistTitle, archBtn, newBtn), ghostInfo, search, items);
  let syncing = 0;
  const renderSyncing = () => {
    const on = syncing > 0;
    document.documentElement.classList.toggle('syncing', on);
    dlistTitle.classList.toggle('sync-chip', on);
    syncLabel.textContent = on ? 'Синхронизация…' : 'Диалоги';
  };

  // ---------- правая колонка ----------
  const head = h('div', { class: 'thead' });
  const pinBar = h('div', { class: 'pinbar hidden' });
  const msgsEl = h('div', { class: 'msgs' });
  const noteBar = h('div', { class: 'bar-note hidden' });
  const input = h('textarea', { rows: 1, placeholder: 'Сообщение…', title: 'Разметка: **жирный** · *курсив* · ~~зачёркнутый~~ · ||спойлер|| · `код` · [подпись](https://slimchat.me/web/) · блок кода ```python ... ```', onkeydown: onKey, oninput: onTyping });
  const fileInp = h('input', { type: 'file', multiple: true, class: 'hidden', onchange: e => uploadFiles([...e.target.files]) });
  const plus = ibtn('＋', 'Ещё', plusMenu);
  const fileBtn = h('label', { class: 'ibtn', title: 'Файл' }); fileBtn.append(icon('attach', 22), fileInp);
  const composer = h('div', { class: 'composer' }, fileBtn, plus, input, iconButton('send', 'Отправить', send, 'primary'));
  const noWrite = h('div', { class: 'nowrite hidden' });
  const thread = h('section', { class: 'thread hidden' }, head, pinBar, msgsEl, noteBar, composer, noWrite);
  const empty = h('div', { class: 'empty' }, 'Выберите диалог');
  const dview = h('div', { class: 'dview', style: 'display:flex;flex-direction:column;min-height:0;min-width:0;height:100%' }, thread, empty);
  const layout = h('div', { class: 'dlg' }, dlist, dview);
  root.append(layout);

  // ---------- список ----------
  function renderList() {
    const arr = state.chats.filter(c => !!c.archived === showArchived && (!filter || chatTitle(c).toLowerCase().includes(filter)));
    arr.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    items.replaceChildren(...arr.map(c => {
      const lm = c.lastMessage;
      const cachedMessages = state.msgs.get(c.id);
      const unread = localUnread(c.id, cachedMessages, me.id, c.unread, c.lastReadSeq);
      return h('a', { href: url('/web/dialogs/' + c.id), class: 'item' + (c.id === state.current ? ' active' : ''), onclick: e => openFromList(e, c.id) },
        avatar(c.type === 'dm' ? c.peer?.avatarUrl : c.avatarUrl, chatTitle(c)),
        h('div', { class: 'ib' },
          h('div', { class: 'it' }, h('span', { class: 'ititle', style: 'display:flex;align-items:center;gap:4px' },
            c.pinned ? icon('pin', 13) : null, c.notifMuted ? icon('bellOff', 13) : null,
            h('span', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' },
              isSaved(c) ? h('span', { class: 'fav' }, icon('starFilled', 13)) : null, chatTitle(c))),
            h('span', { class: 'itime' }, lm ? fmtTime(lm.createdAt) : '')),
          h('div', { class: 'ib2' }, h('span', { class: 'ilast' }, lm ? ((c.type !== 'dm' && lm.senderName && !lm.isSystem ? lm.senderName + ': ' : '') + (lm.body || '')) : 'Нет сообщений'),
            unread ? h('span', { class: 'badge' + (c.notifMuted ? ' muted' : '') }, unread) : null)));
    }));
    if (!arr.length) items.append(h('div', { class: 'muted pad' }, showArchived ? 'Архив пуст' : 'Диалогов нет'));
  }

  function openFromList(e, id) {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault(); e.stopPropagation();
    const href = '/web/dialogs/' + id;
    try { go(href); } catch (er) { console.error(er); }
    if (state.current !== id) location.assign(url(href));
  }

  function renderGhostUi() {
    ghostInfo.classList.toggle('hidden', !settings.ghost);
    ghostText.textContent = settings.ghost ? `Призрак · обновление через ${nextPollIn()} с` : '';
  }

  function ghostInfoItem(m) {
    const c = chat();
    if (!settings.spyGhostBadge || !c || c.type !== 'dm' || m?.senderId === me.id) return null;
    if (!isLocalRead(c.id, m.seq) || (c.lastReadSeq || 0) >= m.seq) return null;
    const time = m.createdAt ? ` · ${clockTime(m.createdAt)}` : '';
    return { ghost: true, info: h('span', { class: 'inline' }, icon('ghost', 14), `Отметка о прочтении не отправлена${time}`) };
  }

  function deletedInfoItem(record) {
    if (!settings.spyDeletedBadge || !record?.message) return null;
    const m = record.message;
    const sent = m.createdAt ? `Отправлено ${clockTime(m.createdAt)}` : 'Время отправки неизвестно';
    const removed = record.deletedAt ? `Удалено ${clockTime(record.deletedAt)}` : 'Удалено';
    return { info: h('span', { class: 'inline' }, icon('spyTrash', 14), `${sent} · ${removed}`) };
  }

  // ---------- шапка ----------
  function statusText(c) {
    if (c.missing) return 'чат недоступен';
    const typ = state.typing.get(c.id);
    if (typ && typ.size) return 'печатает…';
    if (c.type === 'dm' && c.peer) return c.peer.online ? 'в сети' : (c.peer.lastSeenHidden || !c.peer.lastSeenAt ? 'был(а) недавно' : 'был(а) ' + fmtTime(c.peer.lastSeenAt));
    return c.type === 'channel' ? 'канал' : c.type === 'group' ? 'группа' : '';
  }

  function renderHead() {
    const c = chat();
    layout.classList.toggle('open', !!c);
    document.body.classList.toggle('dlg-open', !!c);
    thread.classList.toggle('hidden', !c);
    empty.classList.toggle('hidden', !!c);
    if (!c) return;
    const canWrite = c.canWrite && !c.isSecret;
    composer.classList.toggle('hidden', !canWrite);
    noWrite.classList.toggle('hidden', canWrite);
    noWrite.replaceChildren(icon('lock', 18), document.createTextNode(c.isSecret ? ' Секретные чаты в этом клиенте не поддерживаются' : ' Писать сюда сейчас нельзя'));
    head.replaceChildren(
      h('a', { href: url('/web/dialogs'), class: 'ibtn back', title: 'Назад', onclick: e => { e.preventDefault(); go('/web/dialogs'); } }, icon('back', 20)),
      h('div', { class: 'hinfo', onclick: openInfo }, avatar(c.type === 'dm' ? c.peer?.avatarUrl : c.avatarUrl, chatTitle(c), 40),
        h('div', {}, h('div', { class: 'ht' }, isSaved(c) ? h('span', { class: 'fav' }, icon('starFilled', 16)) : null, chatTitle(c)), h('div', { class: 'hs' }, statusText(c)))),
      ibtn('🔍', 'Поиск', () => searchModal(c.id, jump)), ibtn('⋮', 'Меню', headMenu));
    const pin = c.pinnedMessages?.[0];
    pinBar.classList.toggle('hidden', !pin);
    pinBar.replaceChildren(...(pin ? [icon('pin', 14), h('span', {}, pin.body || 'Вложение')] : []));
    pinBar.onclick = () => pinsModal(c, jump);
  }

  // Предпросмотр чата, в котором мы ещё не состоим (или который не найден).
  // В списке поиска кнопки «Вступить» нет — решение принимается здесь.
  function renderPreview(c, reason, allowJoin = true) {
    previewMode = true;
    const missing = !!c.missing;
    const join = allowJoin ? h('button', { class: 'btn primary', onclick: async () => {
      join.disabled = true;
      join.textContent = 'Вступаем…';
      try {
        const r = await api('POST', `/chats/${c.id}/join`);
        if (r.status === 'pending') {
          join.textContent = 'Заявка отправлена';
          toast('Заявка отправлена на одобрение');
          return;
        }
        state.msgs.delete(c.id);
        state.previewChat = null;
        await loadChats();
        await open(c.id);
      } catch (e) {
        toast(e.message);
        join.disabled = false;
        join.replaceChildren(icon('plus', 18), document.createTextNode(' Вступить'));
      }
    } }, icon('plus', 18), 'Вступить') : null;
    const byLink = h('button', { class: 'btn', onclick: () => joinByLink(id => go('/web/dialogs/' + id)) }, icon('link', 18), 'По ссылке');
    const back = h('button', { class: 'btn', onclick: () => go('/web/dialogs') }, icon('back', 18), 'К списку');
    msgsEl.replaceChildren(h('div', { class: 'chat-preview' },
      avatar(c.type === 'dm' ? c.peer?.avatarUrl : c.avatarUrl, chatTitle(c), 72),
      h('h2', {}, missing ? 'Чат недоступен' : chatTitle(c)),
      c.publicUsername && !missing ? h('div', { class: 'muted small' }, '@' + c.publicUsername) : null,
      c.description ? h('p', { class: 'preview-desc' }, c.description) : null,
      missing ? null : h('div', { class: 'chips' },
        h('span', { class: 'chip' }, c.type === 'channel' || c.isChannel ? 'Канал' : 'Группа'),
        c.memberCount ? h('span', { class: 'chip' }, c.memberCount + ' участников') : null),
      h('p', { class: 'muted' }, reason),
      h('div', { class: 'preview-actions' }, join, byLink, back)));
  }

  async function openSpyArchive() {
    const c = chat(); if (!c) return;
    const list = h('div', { class: 'spy-archive' }, h('div', { class: 'muted' }, 'Загрузка архива…'));
    const clear = h('button', { class: 'btn danger sm', onclick: async () => {
      if (!await confirmBox('Удалить локальный архив этого чата?', 'Удалить архив', true)) return;
      try { await clearArchived(c.id); await draw(); } catch (e) { toast(e.message); }
    } }, icon('trash', 16), 'Очистить архив');
    const clearCache = h('button', { class: 'btn sm', onclick: async () => {
      if (!await confirmBox('Удалить временные снимки доступных сообщений этого чата и освободить место? Архив уже удалённых сообщений останется.', 'Очистить кэш', true)) return;
      try {
        await clearSpyCache(c.id);
        toast('Временный кэш чата очищен');
      } catch (e) { toast(e.message); }
    } }, icon('trash', 16), 'Очистить кэш чата');
    const md = modal('Шпион · удалённые сообщения', list, [clearCache, clear]);
    async function draw() {
      try {
        const records = await listArchived(c.id);
        list.replaceChildren(...(records.length ? records.map(record => {
          const m = record.message;
          const sender = m?.senderName || (m?.senderId === me.id ? 'Вы' : 'Сообщение');
          const media = (m?.attachments || []).map(a => {
            const preview = h('div', { class: 'spy-media' }, a.meta?.filename || a.kind || 'Вложение',
              a.spyMediaError ? h('small', { class: 'muted' }, a.spyMediaError) : null);
            if (a.spyBlob) spyMediaUrl(a).then(src => {
              preview.replaceChildren(a.kind === 'image' || a.meta?.isSticker
                ? h('img', { src, alt: a.meta?.filename || 'Сохранённое фото' })
                : h('video', { src, controls: true, preload: 'metadata' }));
            }).catch(() => {});
            return preview;
          });
          const remove = h('button', { class: 'ibtn spy-record-delete', title: 'Удалить из архива', onclick: async () => {
            try { await deleteArchived(record.key); await draw(); } catch (e) { toast(e.message); }
          } }, icon('trash', 17));
          const card = h('article', { class: 'spy-record' },
            h('div', { class: 'spy-record-head' }, h('b', {}, sender), h('time', { class: 'muted small' }, fmtTime(record.deletedAt)), remove),
            h('div', { class: 'spy-record-meta muted small' }, `${record.chatTitle || chatTitle(c)} · ${m?.seq != null ? `seq ${m.seq} · ` : ''}${m?.createdAt ? fmtTime(m.createdAt) : 'сообщение уже удалено до входа'}`),
            m?.body ? h('div', { class: 'spy-record-body' }, m.body) : null,
            media,
            !m?.body && !(m?.attachments || []).length ? h('div', { class: 'muted small' }, `Нет доступного снимка сообщения · ${record.source}`) : null);
          card.addEventListener('contextmenu', e => { e.preventDefault(); archivedMenu(record, e); });
          return card;
        }) : [h('div', { class: 'muted pad' }, 'Пока нет удалённых сообщений') ]));
      } catch (e) { list.replaceChildren(h('div', { class: 'muted pad' }, `Не удалось открыть локальный архив: ${e.message}`)); }
    }
    await draw();
  }

  async function loadSpyRecords(chatId) {
    spyRecordsChat = chatId;
    try { spyRecords = await listArchived(chatId); }
    catch (e) { console.warn('spy archive render', e); spyRecords = []; }
    if (state.current === chatId && spyRecordsChat === chatId) renderMsgs();
  }

  function archivedMenu(record, e) {
    const m = record.message || {};
    contextMenu(e, [
      deletedInfoItem(record),
      ghostInfoItem(m),
      m.body ? { icon: 'copy', label: 'Копировать', onclick: () => copyText(m.body) } : null,
      { icon: 'trash', label: 'Удалить из архива', danger: true, onclick: async () => {
        if (!await confirmBox('Удалить запись из локального архива? Она больше не вернётся.', 'Удалить', true)) return;
        try { await deleteArchived(record.key); toast('Запись удалена из архива'); } catch (er) { toast(er.message); }
      } }
    ]);
  }

  function archivedMessage(record, X) {
    const m = record.message;
    const mine = m.senderId === me.id;
    const row = h('div', { class: 'row archived' + (mine ? ' mine' : ''), 'data-id': m.id, title: 'Удалённое сообщение из локального архива' });
    const bubble = h('div', { class: 'bubble' });
    if (!mine && X.chat.type !== 'dm' && m.senderName) bubble.append(h('div', { class: 'sname' }, m.senderName));
    if (m.body) bubble.append(h('div', { class: 'text' }, m.body));
    for (const a of m.attachments || []) {
      if (a.spyBlob) {
        let src = spyMediaUrls.get(a.spyBlob);
        if (!src) { src = URL.createObjectURL(a.spyBlob); spyMediaUrls.set(a.spyBlob, src); }
        bubble.append(a.kind === 'image' || a.meta?.isSticker
          ? h('img', { class: a.meta?.isSticker ? 'sticker' : 'photo', src, alt: a.meta?.filename || 'Сохранённое фото' })
          : h('video', { class: 'photo', src, controls: true, preload: 'metadata' }));
      } else {
        bubble.append(h('div', { class: 'archived-attachment' }, icon('attach', 14), a.meta?.filename || a.kind || 'Вложение', a.spyMediaError ? ` · ${a.spyMediaError}` : ' · локальной копии нет'));
      }
    }
    // Время удаления показываем только в меню действий, чтобы не дублировать подпись в ленте.
    bubble.append(h('div', { class: 'meta inline archived-meta' }, icon('spyTrash', 13), h('span', {}, fmtTime(m.createdAt || record.deletedAt))));
    row.append(bubble, h('button', { class: 'mbtn', title: 'Действия', onclick: e => archivedMenu(record, e) }, icon('more', 18)));
    row.addEventListener('contextmenu', e => { e.preventDefault(); archivedMenu(record, e); });
    return row;
  }

  function openInfo() {
    const c = chat(); if (!c) return;
    if (c.type === 'dm') { if (c.peer) go('/web/profile/' + c.peer.id); else go('/web/me'); }
    else groupInfo(c);
  }

  async function setState(patch) {
    const c = chat();
    try { await api('PATCH', `/chats/${c.id}/state`, patch); Object.assign(c, patch); renderList(); renderHead(); } catch (e) { toast(e.message); }
  }

  function headMenu(e) {
    const c = chat();
    contextMenu(e, [
      { icon: 'search', label: 'Поиск по сообщениям', onclick: () => searchModal(c.id, jump) },
      { icon: 'pin', label: 'Закрепы', onclick: () => pinsModal(c, jump) },
      { icon: 'clock', label: 'Запланированные', onclick: () => scheduledModal(c.id) },
      { icon: c.notifMuted ? 'bell' : 'bellOff', label: c.notifMuted ? 'Включить звук' : 'Без звука', onclick: () => setState({ notifMuted: !c.notifMuted }) },
      { label: c.pinned ? 'Открепить в списке' : 'Закрепить в списке', onclick: () => setState({ pinned: !c.pinned }) },
      { label: c.archived ? 'Вернуть из архива' : 'В архив', onclick: () => setState({ archived: !c.archived }) },
      { label: 'Очистить у себя', danger: true, onclick: async () => {
        if (!await confirmBox('Очистить историю только у вас?', 'Очистить', true)) return;
        try {
          if (settings.spy && settings.spyAutoSnapshot) for (const m of getMsgs(c.id)) await rememberMessage(c.id, m, 'before-clear', { saveMedia: true });
          await api('POST', `/chats/${c.id}/clear`, { forEveryone: false });
          if (settings.spy) await archiveClearedChat(c.id);
          state.msgs.delete(c.id); forgetChatCache(c.id); chatReady = true; renderMsgs(true); loadChats();
        } catch (er) { toast(er.message); }
      } },
      c.type !== 'dm' ? { label: 'Выйти', danger: true, onclick: async () => {
        if (!await confirmBox('Выйти из чата?', 'Выйти', true)) return;
        try { await api('POST', `/chats/${c.id}/leave`); await loadChats(); go('/web/dialogs'); } catch (er) { toast(er.message); }
      } } : null]);
  }

  // ---------- сообщения ----------
  const acts = {
    menu: msgMenu,
    react: async (m, emoji) => { try { m.reactions = await api('POST', `/chats/${m.chatId}/messages/${m.id}/reactions`, { emoji }); renderMsgs(); } catch (e) { toast(e.message); } },
    jump: id => jump(id),
    // Команды ботов (/start, /help и т.п.) отправляются тем же текстом, что и нажали.
    command: text => postText(text, state.current),
    vote: async (m, optId) => {
      const p = m.poll; let ids;
      if (p.multiple) { const s = new Set(p.myVotes || []); s.has(optId) ? s.delete(optId) : s.add(optId); ids = [...s]; }
      else ids = (p.myVotes || []).includes(optId) ? [] : [optId];
      try { m.poll = await api('POST', `/chats/${m.chatId}/messages/${m.id}/poll/votes`, { optionIds: ids }); renderMsgs(); } catch (e) { toast(e.message); }
    },
    gift: async (m, patch) => {
      try {
        Object.assign(m, await api('PATCH', `/chats/${m.chatId}/messages/${m.id}/gift`, patch));
        if (patch.sold) bus.emit('coins');
        renderMsgs();
      } catch (e) { toast(e.message); }
    },
    comments: m => commentsModal(m)
  };

  // Держим вид по конкретному сообщению: при синхронизации/archived-вставках
  // пиксельный scrollTop сдвигает ленту, даже если число осталось прежним.
  function captureScroll() {
    const top = msgsEl.scrollTop;
    const nearBottom = msgsEl.scrollHeight - top - msgsEl.clientHeight < 140;
    const boxTop = msgsEl.getBoundingClientRect().top;
    const anchor = [...msgsEl.querySelectorAll('.row[data-id]')]
      .find(el => el.getBoundingClientRect().bottom > boxTop + 2);
    return { top, nearBottom, id: anchor?.dataset.id || null,
      offset: anchor ? anchor.getBoundingClientRect().top - boxTop : 0 };
  }

  function restoreScroll(snap, forceBottom = false) {
    if (forceBottom || snap.nearBottom) { msgsEl.scrollTop = msgsEl.scrollHeight; return; }
    if (snap.id) {
      const el = [...msgsEl.querySelectorAll('.row[data-id]')].find(node => node.dataset.id === snap.id);
      if (el) {
        msgsEl.scrollTop += el.getBoundingClientRect().top - msgsEl.getBoundingClientRect().top - snap.offset;
        return;
      }
    }
    msgsEl.scrollTop = snap.top;
  }

  function renderMsgs(forceBottom = false, relayout = true) {
    if (previewMode) return;
    const c = chat(); if (!c) return;
    if (!chatReady) { msgsEl.replaceChildren(h('div', { class: 'sys' }, 'Загрузка переписки…')); return; }
    const snap = captureScroll();
    const arr = getMsgs(c.id);
    const X = { chat: c, me, byId: id => arr.find(x => x.id === id), acts };
    const nodes = []; let prev = '';
    if (c.isSecret) nodes.push(h('div', { class: 'empty' }, '🔒 Зашифрованный чат'));
    else {
      if (arr.length && arr[0].seq > 1) nodes.push(h('button', { class: 'btn sm', style: 'align-self:center', onclick: loadOlder }, 'Загрузить ещё'));
      const visibleRecords = settings.spy && spyRecordsChat === c.id
        ? spyRecords.filter(record => record.message && Number.isFinite(Number(record.message.seq)) && !arr.some(message => message.id === record.messageId))
        : [];
      const timeline = [
        ...arr.map(message => ({ message, record: null, seq: Number(message.seq) || 0, createdAt: message.createdAt || '' })),
        ...visibleRecords.map(record => ({ message: record.message, record, seq: Number(record.message.seq) || 0, createdAt: record.message.createdAt || record.deletedAt || '' }))
      ].sort((a, b) => a.seq - b.seq || String(a.createdAt).localeCompare(String(b.createdAt)) || Number(!!b.record) - Number(!!a.record));
      for (const item of timeline) {
        const m = item.message;
        const createdAt = m.createdAt || item.record?.deletedAt;
        const d = createdAt ? new Date(createdAt).toDateString() : '';
        if (d && d !== prev) { prev = d; nodes.push(h('div', { class: 'day' }, fmtDay(createdAt))); }
        nodes.push(item.record ? archivedMessage(item.record, X) : renderMessage(m, X));
      }
    }
    msgsEl.replaceChildren(...nodes);
    // Синхронизация и реакции не должны выбрасывать читателя наверх ленты.
    restoreScroll(snap, forceBottom);
    // После синхронизации новые сообщения могли попасть в viewport: отметки
    // сохраняются здесь, а значёк призрака должен обновиться в этой же отрисовке.
    if (relayout && markVisibleLocal()) {
      renderMsgs(false, false);
      return;
    }
    const last = arr[arr.length - 1];
    if (last && !document.hidden) {
      if (!isGhost() && last.seq > (readSent[c.id] ?? c.lastReadSeq)) {
        readSent[c.id] = last.seq;
        c.lastReadSeq = Math.max(c.lastReadSeq || 0, last.seq);
        markRead(c.id, last.seq);
      }
    }
  }

  let localReadFrame = 0;
  function markVisibleLocal() {
    const c = chat();
    if (!settings.localRead || document.hidden || !c) return;
    const arr = getMsgs(c.id), box = msgsEl.getBoundingClientRect();
    const visible = [...msgsEl.querySelectorAll('.row[data-id]')]
      .filter(el => {
        const r = el.getBoundingClientRect();
        return r.bottom > box.top && r.top < box.bottom;
      })
      .map(el => arr.find(m => m.id === el.dataset.id))
      .filter(m => m && !m.isSystem && m.senderId !== me.id)
      .map(m => m.seq);
    const changed = markLocal(c.id, visible);
    if (changed) renderList();
    return changed;
  }
  msgsEl.addEventListener('scroll', () => {
    if (localReadFrame) return;
    localReadFrame = requestAnimationFrame(() => {
      localReadFrame = 0;
      markVisibleLocal();
    });
  }, { passive: true });

  async function loadOlder() {
    const id = state.current, arr = getMsgs(id); if (!arr.length) return;
    const prev = msgsEl.scrollHeight;
    try {
      const r = await api('GET', `/chats/${id}/messages?limit=50&beforeSeq=${arr[0].seq}`);
      if (settings.spy) for (const m of r.messages) await rememberMessage(id, m, 'history', { saveMedia: true });
      r.messages.forEach(m => upsert(id, m));
      renderMsgs(); msgsEl.scrollTop = msgsEl.scrollHeight - prev;
    } catch (e) { toast(e.message); }
  }

  async function jump(id) {
    const c = chat(); if (!c) return;
    const flash = () => {
      const el = [...msgsEl.querySelectorAll('.row[data-id]')].find(node => node.dataset.id === String(id)); if (!el) return false;
      el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1800); return true;
    };
    if (flash()) return;
    try {
      const r = await api('GET', `/chats/${c.id}/messages/around/${id}`);
      if (settings.spy) for (const m of r.messages) await rememberMessage(c.id, m, 'around', { saveMedia: true });
      r.messages.forEach(m => upsert(c.id, m)); renderMsgs(); setTimeout(flash, 30);
    } catch (e) { toast(e.message); }
  }

  // Комментарии к посту канала. Кнопка «Открыть чат» ведёт в группу обсуждения
  // и переходит к корневому сообщению поста. Без неё — компактный список.
  async function commentsModal(m) {
    const chatId = m.chatId || state.current;
    let discussionId = null, rootMessageId = null;

    const list = h('div', { class: 'comments-list' }, h('div', { class: 'muted pad' }, 'Загрузка…'));
    const input = h('textarea', { rows: 1, placeholder: 'Комментарий…', maxlength: 4000, onkeydown: e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
    } });
    const sendBtn = iconButton('send', 'Отправить', () => submit(), 'primary');
    const openDiscussion = async () => {
      if (!discussionId) return;
      try { await loadChats(); } catch (e) { console.warn('comments: loadChats', e); }
      md.close();
      go('/web/dialogs/' + discussionId);
      if (rootMessageId) {
        const tryJump = (n = 0) => {
          if (state.current !== discussionId) { if (n < 20) setTimeout(() => tryJump(n + 1), 150); return; }
          jump(rootMessageId);
        };
        setTimeout(() => tryJump(), 150);
      }
    };
    const openChatBtn = h('button', { class: 'btn sm hidden', onclick: openDiscussion },
      icon('chat', 16), 'Открыть чат');
    const composer = h('div', { class: 'composer comments-composer' }, input, sendBtn);
    const box = h('div', { class: 'comments' }, list, composer);
    const md = modal('Комментарии', box, [openChatBtn]);
    md.box.classList.add('comments-modal');

    const commentRow = c => {
      const mine = c.senderId === me.id;
      return h('div', { class: 'comment' },
        avatar(c.senderAvatarUrl, c.senderName, 32),
        h('div', { class: 'grow' },
          h('div', { class: 'comment-head' },
            h('b', {}, mine ? 'Вы' : (c.senderName || 'Комментарий')),
            h('span', { class: 'muted small' }, c.createdAt ? fmtTime(c.createdAt) : '')),
          h('div', { class: 'text' }, ...formatText(c.body || ''))));
    };

    async function load() {
      const r = await api('GET', `/chats/${chatId}/messages/${m.id}/comments`);
      discussionId = r.chatId || null;
      rootMessageId = r.rootMessageId || null;
      openChatBtn.classList.toggle('hidden', !discussionId);
      const visible = (r.comments || []).filter(c => !c.deletedAt);
      m.commentCount = visible.length;
      list.replaceChildren(...(visible.length
        ? visible.map(commentRow)
        : [h('div', { class: 'muted pad' }, r.chatId ? 'Пока нет комментариев' : 'У поста нет группы обсуждения')]));
      composer.classList.toggle('hidden', !r.chatId);
      renderMsgs();
      return r;
    }

    let sending = false;
    async function submit() {
      const body = input.value.trim();
      if (!body || sending) return;
      sending = true; sendBtn.disabled = true;
      try {
        await api('POST', `/chats/${chatId}/messages/${m.id}/comments`, { body });
        input.value = ''; input.style.height = 'auto';
        await load();
        list.scrollTop = list.scrollHeight;
      } catch (e) {
        toast(e.message + (e.retryAfter ? ` (${e.retryAfter} с)` : ''));
      } finally { sending = false; sendBtn.disabled = false; }
    }

    try { await load(); }
    catch (e) { list.replaceChildren(h('div', { class: 'muted pad' }, 'Не удалось загрузить комментарии: ' + e.message)); }

    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 120) + 'px';
    });
    if (!composer.classList.contains('hidden')) input.focus();
  }

  function msgMenu(e, m) {
    const c = chat(), mine = m.senderId === me.id, admin = c.myRole === 'owner' || c.myRole === 'admin';
    const pinned = (c.pinnedMessages || []).some(p => p.id === m.id);
    const recog = (m.attachments || []).some(a => ['audio', 'circle', 'image'].includes(a.kind));
    contextMenu(e, [
      deletedInfoItem(spyRecords.find(r => r.messageId === m.id)),
      ghostInfoItem(m),
      c.type === 'channel' || m.commentCount != null
        ? { icon: 'chat', label: m.commentCount ? `Комментарии (${m.commentCount})` : 'Комментарии', onclick: () => commentsModal(m) }
        : null,
      { row: ['👍', '❤️', '😂', '🔥', '😮', '😢'], onpick: em => acts.react(m, em) },
      { icon: 'reply', label: 'Ответить', onclick: () => { editing = null; replyTo = m; renderNote(); input.focus(); } },
      m.body && !m.giftId ? { icon: 'copy', label: 'Копировать', onclick: () => copyText(m.body) } : null,
      mine && m.body && !m.giftId && !m.poll ? { icon: 'edit', label: 'Изменить', onclick: () => { replyTo = null; editing = m; input.value = m.body; renderNote(); input.focus(); } } : null,
      c.type === 'dm' || admin ? { icon: 'pin', label: pinned ? 'Открепить' : 'Закрепить', onclick: () => pin(m, pinned) } : null,
      recog ? { icon: 'sparkle', label: 'Распознать текст', onclick: () => recognize(m) } : null,
      mine || admin ? { icon: 'trash', label: 'Удалить у всех', danger: true, onclick: () => del(m) } : null]);
  }

  async function pin(m, pinned) {
    try { pinned ? await api('DELETE', `/chats/${m.chatId}/pin/${m.id}`) : await api('PATCH', `/chats/${m.chatId}/pin`, { messageId: m.id }); await loadChats(); } catch (e) { toast(e.message); }
  }
  async function recognize(m) {
    toast('Распознаю…');
    try { const r = await api('POST', `/chats/${m.chatId}/messages/${m.id}/recognize`); modal('Распознанный текст', h('div', { class: 'text' }, r.text || '(пусто)')); } catch (e) { toast(e.message); }
  }
  async function del(m) {
    if (!await confirmBox('Удалить сообщение у всех?', 'Удалить', true)) return;
    try {
      if (settings.spy && settings.spyAutoSnapshot) await rememberMessage(m.chatId, m, 'before-delete', { saveMedia: true });
      await api('DELETE', `/chats/${m.chatId}/messages/${m.id}`);
      if (settings.spy) await archiveDeleted(m.chatId, m, { source: 'self-delete' });
      removeMsg(m.chatId, m.id); renderMsgs(); loadChats();
    } catch (e) { toast(e.message); }
  }

  // ---------- отправка ----------
  function renderNote() {
    const parts = [];
    if (editing) parts.push(h('span', { class: 'inline' }, icon('edit', 14), 'Правка: ' + (editing.body || '').slice(0, 50)));
    else if (replyTo) parts.push(h('span', { class: 'inline' }, icon('reply', 14), (replyTo.senderName || '') + ': ' + (replyTo.body || 'Вложение').slice(0, 50)));
    if (opts.silent) parts.push(h('span', { class: 'inline' }, icon('bellOff', 14), 'без звука'));
    if (opts.ttl) parts.push(h('span', { class: 'inline' }, icon('clock', 14), TTLS.find(t => t[0] === opts.ttl)[1]));
    noteBar.classList.toggle('hidden', !parts.length);
    const kids = [];
    parts.forEach((p, i) => { if (i) kids.push(h('span', { class: 'muted' }, ' · ')); kids.push(p); });
    kids.push(iconButton('close', 'Сбросить', () => { if (editing) input.value = ''; editing = null; replyTo = null; opts.silent = false; opts.ttl = 0; renderNote(); }));
    noteBar.replaceChildren(...kids);
  }

  function plusMenu(e) {
    const c = chat(); if (!c) return;
    contextMenu(e, [
      c.type === 'dm' && c.peer && !c.peer.isBot ? { icon: 'gift', label: 'Подарок', onclick: () => giftModal(c.id, afterSend) } : null,
      { icon: 'poll', label: 'Опрос', onclick: () => pollModal(c.id, afterSend) },
      { icon: 'clock', label: 'Запланировать', onclick: () => scheduleModal(c.id, input.value.trim(), () => { input.value = ''; }) },
      { icon: opts.silent ? 'bell' : 'bellOff', label: opts.silent ? 'Со звуком' : 'Без звука', onclick: () => { opts.silent = !opts.silent; renderNote(); } },
      { icon: 'clock', label: `Исчезающие: ${TTLS.find(t => t[0] === opts.ttl)[1]}`, onclick: () => { const i = TTLS.findIndex(t => t[0] === opts.ttl); opts.ttl = TTLS[(i + 1) % TTLS.length][0]; renderNote(); toast('Исчезающие: ' + TTLS.find(t => t[0] === opts.ttl)[1]); } }]);
  }

  function afterSend(m) { const id = state.current; upsert(id, m); renderMsgs(true); loadChats(); }

  function onKey(e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    else if (e.key === 'Escape' && (editing || replyTo)) { if (editing) input.value = ''; editing = null; replyTo = null; renderNote(); }
  }
  function onTyping() {
    input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px';
    if (Date.now() - lastTyping > 3000) { lastTyping = Date.now(); sendTyping(state.current, 'text'); }   // в призраке — ничего не шлёт
  }

  async function postText(text, id) {
    if (!id || !text) return;
    const body = { clientMessageId: uid(), body: text };
    if (replyTo) body.replyToId = replyTo.id;
    if (opts.silent) body.silent = true;
    if (opts.ttl) body.ttlSeconds = opts.ttl;
    try { const m = await api('POST', `/chats/${id}/messages`, body); replyTo = null; renderNote(); afterSend(m); return true; }
    catch (e) { toast(e.message + (e.retryAfter ? ` (${e.retryAfter} с)` : '')); return false; }
  }

  async function send() {
    const id = state.current, text = input.value.trim(); if (!id || !text) return;
    if (editing) {
      const m = editing;
      if (text === m.body) { editing = null; input.value = ''; renderNote(); return; }
      try { upsert(m.chatId, await api('PATCH', `/chats/${m.chatId}/messages/${m.id}`, { body: text }), { partial: true }); editing = null; input.value = ''; renderNote(); renderMsgs(); } catch (e) { toast(e.message); }
      return;
    }
    input.value = ''; input.style.height = 'auto';
    if (!await postText(text, id)) input.value = text;
  }

  async function uploadFiles(files) {
    const id = state.current; if (!id || !files.length) return;
    const fd = new FormData();                       // текстовые поля — до файлов
    fd.append('clientMessageId', uid());
    if (input.value.trim()) fd.append('body', input.value.trim());
    if (replyTo) fd.append('replyToId', replyTo.id);
    if (opts.ttl) fd.append('ttlSeconds', String(opts.ttl));
    files.forEach(f => fd.append('file', f));
    fileInp.value = '';
    try { const m = await api('POST', `/chats/${id}/attachments`, fd); input.value = ''; replyTo = null; renderNote(); afterSend(m); } catch (e) { toast(e.message); }
  }

  // ---------- открытие ----------
  async function open(id) {
    state.current = id || null; editing = null; replyTo = null; virtualChat = null; previewMode = false; renderNote();
    if (state.previewChat && state.previewChat.id !== id) state.previewChat = null;
    renderList(); renderHead();
    if (!id) { chatReady = true; renderMsgs(); return; }

    // Прямой переход по ID, которого нет в списке чатов: показываем
    // понятный экран вместо пустого «выберите диалог».
    if (!state.chats.some(c => c.id === id) && state.previewChat?.id !== id) {
      virtualChat = {
        id, type: 'group', title: 'Неизвестный чат', canWrite: false,
        myRole: null, preview: true, missing: true
      };
      renderList(); renderHead();
      chatReady = true;
      renderPreview(virtualChat, 'Чат не найден или доступен только участникам. Если у вас есть ссылка-приглашение, откройте её ниже.', false);
      return;
    }

    chatReady = false;
    msgsEl.replaceChildren(h('div', { class: 'sys' }, 'Загрузка переписки…'));
    if (settings.spy) loadSpyRecords(id);
    else { spyRecords = []; spyRecordsChat = id; }
    await loadCachedChat(id);
    if (state.current !== id) return;
    chatReady = true;
    renderMsgs(true);
    syncing++; renderSyncing();
    try { await syncChat(id); if (state.current === id) renderMsgs(true); }
    catch (e) {
      const c = chat();
      const noAccess = state.current === id && c && (e.status === 403 || e.status === 404 || e.code === 'NOT_MEMBER' || e.code === 'FORBIDDEN' || e.code === 'PRIVATE');
      if (noAccess) {
        // Ожидаемая ситуация для превью: не сбрасываем пользователя в тост,
        // экран уже объясняет, что нужна ссылка-приглашение или вступление.
        console.warn('open dialog: no access', id, e.code || e.status);
        renderPreview(c, 'Сообщения доступны только участникам. Вступите в чат, чтобы читать и писать.');
      } else {
        console.error('open dialog', id, e);
        if (state.current === id && !getMsgs(id).length) {
          msgsEl.replaceChildren(h('div', { class: 'sys' }, `Не удалось загрузить: ${e.code || e.status || ''} ${e.message}`));
        }
        toast(e.message);
      }
    }
    finally { syncing--; renderSyncing(); }
  }

  offs.push(bus.on('chats', () => { renderList(); renderHead(); renderMsgs(); }));
  offs.push(bus.on('messages', id => { if (id === state.current) renderMsgs(); }));
  offs.push(bus.on('typing', renderHead));
  offs.push(bus.on('settings', next => {
    renderGhostUi(); renderList(); renderHead(); renderMsgs();
    const c = chat();
    if (c && next.spy && spyRecordsChat !== c.id) loadSpyRecords(c.id);
    else if (!next.spy) { spyRecords = []; spyRecordsChat = c?.id || null; renderMsgs(); }
  }));
  offs.push(bus.on('spy', () => { const c = chat(); if (c && settings.spy) loadSpyRecords(c.id); }));
  offs.push(bus.on('spy:open-archive', () => { if (chat()) openSpyArchive(); else toast('Сначала выберите диалог'); }));
  const t = setInterval(renderGhostUi, 1000);
  const onVis = () => { if (!document.hidden) renderMsgs(); };
  document.addEventListener('visibilitychange', onVis);

  renderGhostUi(); renderList(); renderSyncing();
  const boot = state.chats.length
    ? Promise.resolve()
    : (syncing++, renderSyncing(), loadChats().catch(e => toast(e.message)).finally(() => { syncing--; renderSyncing(); }));
  boot.then(() => open(ctx.params.id));

  return {
    update(c) { open(c.params.id); },
    destroy() { offs.forEach(f => f()); clearInterval(t); document.removeEventListener('visibilitychange', onVis); document.body.classList.remove('dlg-open'); state.current = null; state.previewChat = null; }
  };
}
