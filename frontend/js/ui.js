import { h } from './utils.js?v=100';
import { mediaUrl, auth } from './api.js?v=100';
import { icon, iconButton } from './icons.js?v=100';
import { isMilsAnon, anonInk } from './anon.js?v=100';
import { safeColor } from './sanitize.js?v=100';

const ICONS = { '✚': 'plus', '＋': 'plus', '🔍': 'search', '⋮': 'more', '🗄': 'archive', '✕': 'close', '🔔': 'bell', '🔕': 'bellOff', '⏳': 'clock', '🎁': 'gift', '📊': 'poll', '↩': 'reply', '📌': 'pin', '✎': 'edit', '🗑': 'trash' };
export const ibtn = (text, title, onclick) => ICONS[text]
  ? iconButton(ICONS[text], title, onclick)
  : h('button', { class: 'ibtn', title, onclick }, text);

// Маленький значок беты рядом с названием проекта.
export const betaBadge = () => h('span', { class: 'beta', title: 'beta', 'aria-label': 'beta' }, 'β');

export function avatar(url, name, size = 44, opts = {}) {
  const ghost = !url && isMilsAnon({ displayName: name, username: name });
  const el = h('div', { class: 'ava' + (ghost ? ' anon-ava' : ''), style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px` },
    ghost ? icon('ghost', Math.round(size * 0.58)) : (name || '?').trim()[0]?.toUpperCase() || '?');
  if (ghost) {
    const color = safeColor(opts.color || (isMilsAnon(auth.data?.user) ? auth.data?.user?.bannerColor : ''));
    if (color) { el.style.background = color; el.style.color = anonInk(color); }
  }
  if (url) mediaUrl(url).then(u => {
    const vid = /\.(mp4|webm|mov)$/i.test(url);
    const m = vid ? h('video', { src: u, autoplay: true, loop: true, muted: true, playsinline: true }) : h('img', { src: u, alt: '' });
    m.onerror = () => m.remove();
    el.textContent = ''; el.append(m);
  }).catch(() => {});
  return el;
}

export function modal(title, body, actions = []) {
  const close = () => { back.remove(); document.removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') close(); };
  const box = h('div', { class: 'modal' },
    h('div', { class: 'modal-head' }, h('b', {}, title), iconButton('close', 'Закрыть', close)),
    h('div', { class: 'modal-body' }, body),
    actions.length ? h('div', { class: 'modal-foot' }, actions) : null);
  const back = h('div', { class: 'modal-back', onpointerdown: e => { if (e.target === back) close(); } }, box);
  document.body.append(back);
  document.addEventListener('keydown', esc);
  return { close, box, back };
}

export function contextMenu(e, items) {
  document.querySelectorAll('.menu').forEach(m => m.remove());
  const menu = h('div', { class: 'menu' });
  const close = () => { menu.remove(); document.removeEventListener('pointerdown', off, true); };
  const off = ev => { if (!menu.contains(ev.target)) close(); };
  for (const it of items) {
    if (!it) continue;
    if (it.info) menu.append(h('div', { class: 'menu-info' + (it.ghost ? ' ghost-info' : '') }, it.info));
    else if (it.row) menu.append(h('div', { class: 'menu-row' }, it.row.map(em => h('button', { onclick: () => { close(); it.onpick(em); } }, em))));
    else menu.append(h('button', { class: 'menu-item' + (it.danger ? ' danger' : ''), onclick: () => { close(); it.onclick(); } },
      it.icon ? h('span', { class: 'inline' }, icon(it.icon, 18), it.label) : it.label));
  }
  document.body.append(menu);
  // zoom на <html> масштабирует и getBoundingClientRect, и координаты мыши,
  // поэтому переводим всё в систему координат style.left/top (до масштабирования).
  const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const vw = innerWidth / z, vh = innerHeight / z;
  const unzoom = r => r && ({ left: r.left / z, top: r.top / z, right: r.right / z, bottom: r.bottom / z });
  const anchor = unzoom(e.currentTarget?.getBoundingClientRect?.());
  const fromButton = e.type !== 'contextmenu' && !!anchor;
  const box = fromButton ? (e.currentTarget?.closest?.('.msgs, .thread, .dlg, .view') || document.documentElement) : document.documentElement;
  const viewport = { left: 0, top: 0, right: vw, bottom: vh };
  const cr = box === document.documentElement ? viewport : (unzoom(box.getBoundingClientRect?.()) || viewport);
  const pad = 4 / z, gap = 0, mw = menu.offsetWidth, mh = menu.offsetHeight;
  let x = fromButton ? anchor.left : (e.clientX != null ? e.clientX / z : anchor?.left ?? pad);
  let y = fromButton ? anchor.bottom + gap : (e.clientY != null ? e.clientY / z : anchor?.bottom ?? pad);
  if (y + mh > cr.bottom - pad) y = fromButton && anchor ? anchor.top - mh : cr.bottom - mh - pad;
  if (x + mw > cr.right - pad) x -= x + mw - (cr.right - pad);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  x = clamp(x, cr.left + pad, cr.right - mw - pad);
  y = clamp(y, cr.top + pad, cr.bottom - mh - pad);
  x = clamp(x, pad, vw - mw - pad);
  y = clamp(y, pad, vh - mh - pad);
  menu.style.left = x + 'px'; menu.style.top = y + 'px';
  setTimeout(() => document.addEventListener('pointerdown', off, true));
  return close;
}

export function confirmBox(text, ok = 'Да', danger = false) {
  return new Promise(res => {
    let done = false;
    const fin = v => { if (!done) { done = true; res(v); } };
    const m = modal('Подтверждение', h('p', {}, text), [
      h('button', { class: 'btn', onclick: () => { m.close(); fin(false); } }, 'Отмена'),
      h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => { m.close(); fin(true); } }, ok)]);
  });
}

export function askText(title, value = '', multiline = false) {
  return new Promise(res => {
    const inp = h(multiline ? 'textarea' : 'input', { rows: 4, class: 'full' });
    inp.value = value;
    const m = modal(title, inp, [
      h('button', { class: 'btn', onclick: () => { m.close(); res(null); } }, 'Отмена'),
      h('button', { class: 'btn primary', onclick: () => { m.close(); res(inp.value); } }, 'ОК')]);
    inp.focus();
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !multiline) { m.close(); res(inp.value); } });
  });
}
