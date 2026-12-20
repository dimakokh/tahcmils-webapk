import { api, auth } from '../api.js?v=100';
import { CONFIG } from '../config.js?v=100';
import { h, put, bus, copyText } from '../utils.js?v=100';
import { icon } from '../icons.js?v=100';
import { betaBadge } from '../ui.js?v=100';
import { endAddAccount, isAddMode } from '../accounts.js?v=100';
import { go, url } from '../router2.js?v=100';

export function mount(root) {
  let username = '', loginToken = null;
  let regEmail = '', regToken = null, done = false, busy = false;
  if (!auth.data && isAddMode()) endAddAccount();
  const adding = !!auth.data || isAddMode();
  const err = h('div', { class: 'err' });
  const box = h('div', { class: 'login-card' });
  root.append(h('div', { class: 'login-wrap' }, box));

  const goChats = wasSignedIn => {
    if (wasSignedIn) { location.replace(url('/web/dialogs')); return; }
    bus.emit('login');
  };

  const finish = s => {
    const wasSignedIn = !!auth.data;
    endAddAccount();
    auth.set({ accessToken: s.accessToken, refreshToken: s.refreshToken, deviceId: s.deviceId, user: s.user });
    // Добавление второй сессии: полная перезагрузка, чтобы не осталось
    // состояния, сокетов и blob-ссылок предыдущего аккаунта.
    goChats(wasSignedIn);
  };
  const cancel = () => { endAddAccount(); go('/web/dialogs', true); };
  // Поля сервера перерисовываются вместе с шагом входа. Перед каждым
  // запросом забираем из них актуальные адреса, даже если change не успел
  // сработать (например, при отправке по Enter).
  let applyServerSettings = () => {};

  const run = async fn => {
    if (busy) return;
    busy = true;
    err.textContent = '';
    applyServerSettings();
    try { await fn(); }
    catch (e) {
      const msg = /failed to fetch|networkerror|load failed|network request failed/i.test(e.message || '')
        ? 'Сервер недоступен. Проверьте адрес API и соединение.'
        : e.message;
      err.textContent = msg + (e.retryAfter ? ` (подождите ${e.retryAfter} с)` : '');
    }
    finally { busy = false; }
  };

  const checkCooldown = r => {
    if (!r?.retryAfter) return;
    const e = new Error('SlimChat ограничил запросы и код не отправил.');
    e.retryAfter = Number(r.retryAfter) || 60;
    throw e;
  };

  function field(label, type, onSubmit, opts = {}) {
    const inp = h('input', { type, placeholder: label, autocomplete: 'off', ...opts });
    const btn = h('button', { class: 'btn primary', onclick: () => run(() => onSubmit(inp.value.trim())) }, 'Далее');
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') btn.click(); });
    return [inp, btn];
  }
  // Десктоп всегда работает с прямым SlimChat — поля прокси убраны.
  // Показываем только SVG-бейджи с зафиксированными адресами.
  const serverBox = () => {
    applyServerSettings = () => {};
    return h('div', { class: 'login-server' },
      h('span', { class: 'server-chip' }, icon('link', 14), CONFIG.API),
      h('span', { class: 'server-chip' }, icon('shield', 14), 'MilsAnon · api.mail.tm'));
  };
  const backToLogin = () => h('button', { class: 'btn', onclick: () => { err.textContent = ''; stepName(); } }, icon('back', 18), 'Назад ко входу');
  function render(...kids) {
    put(box,
      h('div', { class: 'logo inline' }, icon('ghost', 28), 'TahcMils'),
      serverBox(),
      adding && !done ? h('p', { class: 'muted small', style: 'margin:0' }, 'Новая сессия появится в списке аккаунтов') : null,
      ...kids, err,
      adding && !done ? h('button', { class: 'btn', onclick: cancel }, icon('back', 18), 'Назад к аккаунту') : null);
    box.querySelector('input')?.focus();
  }

  const stepName = () => render(h('p', { class: 'muted' }, adding ? 'Вход в дополнительный аккаунт' : 'Неофициальный клиент SlimChat'),
    ...field('Ник или почта', 'text', async v => {
      username = v;
      const r = await api('POST', '/auth/login/request-code', { username });
      checkCooldown(r);
      r.sent ? stepCode(r.email) : stepPassword(false);
    }),
    h('button', { class: 'btn', onclick: () => { err.textContent = ''; stepRegisterEmail(); } }, icon('plus', 18), 'Создать аккаунт'),
    h('button', { class: 'btn', onclick: () => go('/anon') }, icon('ghost', 18), 'Войти как MilsAnon', betaBadge()));

  const stepCode = mail => render(h('p', { class: 'muted' }, `Код отправлен на ${mail || 'почту'}`),
    ...field('Код из письма', 'text', async v => {
      const r = await api('POST', '/auth/login/confirm-code', { username, code: v, platform: CONFIG.PLATFORM });
      if (r.accessToken) return finish(r);
      loginToken = r.loginToken; stepPassword(true);
    }, { inputmode: 'numeric' }));

  const stepPassword = withToken => render(h('p', { class: 'muted' }, 'Пароль (6 цифр)'),
    ...field('Пароль', 'password', async v => {
      const body = { username, password: v, platform: CONFIG.PLATFORM };
      if (withToken) body.loginToken = loginToken;
      finish(await api('POST', '/auth/login', body));
    }, { inputmode: 'numeric', maxlength: 6 }));

  // ---------- регистрация по почте ----------
  const stepRegisterEmail = () => render(h('p', { class: 'muted' }, 'Регистрация по почте'),
    ...field('Почта', 'email', async v => {
      regEmail = v;
      checkCooldown(await api('POST', '/auth/email/request-code', { email: regEmail }));
      stepRegisterCode();
    }, { inputmode: 'email', autocomplete: 'email' }),
    backToLogin());

  const stepRegisterCode = () => render(h('p', { class: 'muted' }, `Код отправлен на ${regEmail}`),
    ...field('Код из письма', 'text', async v => {
      const r = await api('POST', '/auth/email/confirm-code', { email: regEmail, code: v });
      regToken = r.registrationToken;
      stepRegisterProfile();
    }, { inputmode: 'numeric', maxlength: 6 }),
    h('button', { class: 'btn', onclick: () => { err.textContent = ''; stepRegisterEmail(); } }, icon('back', 18), 'Изменить почту'));

  const stepRegisterProfile = () => {
    const name = h('input', { placeholder: 'Имя (1–64)', maxlength: 64, autocomplete: 'name' });
    const uname = h('input', { placeholder: 'Ник — необязательно', maxlength: 24, autocomplete: 'username' });
    const invite = h('input', { placeholder: 'Код приглашения — если нужен', maxlength: 64 });
    const create = h('button', { class: 'btn primary', onclick: () => run(async () => {
      const displayName = name.value.trim();
      if (!displayName) throw new Error('Введите имя');
      const nick = uname.value.trim().replace(/^@/, '');
      if (nick && !/^(?=.*[A-Za-z])[A-Za-z0-9_]{5,24}$/.test(nick)) {
        throw new Error('Ник: 5–24 символа, буквы, цифры и _, хотя бы одна буква');
      }
      const body = { registrationToken: regToken, displayName, platform: CONFIG.PLATFORM };
      if (nick) body.username = nick;
      if (invite.value.trim()) body.code = invite.value.trim();
      const r = await api('POST', '/auth/register', body);
      const wasSignedIn = !!auth.data;
      done = true;
      endAddAccount();
      auth.set({ accessToken: r.accessToken, refreshToken: r.refreshToken, deviceId: r.deviceId, user: r.user });
      stepRecovery(r.recoveryCode, wasSignedIn);
    }) }, 'Создать аккаунт');
    for (const inp of [name, uname, invite]) {
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') create.click(); });
    }
    render(h('p', { class: 'muted' }, 'Как вас будут видеть'),
      h('div', { class: 'field' }, h('span', {}, 'Имя'), name),
      h('div', { class: 'field' }, h('span', {}, 'Ник'), uname),
      h('div', { class: 'field' }, h('span', {}, 'Приглашение'), invite),
      create,
      h('button', { class: 'btn', onclick: () => { err.textContent = ''; stepRegisterCode(); } }, icon('back', 18), 'Назад'));
    name.focus();
  };

  const stepRecovery = (code, wasSignedIn) => {
    const value = typeof code === 'string' ? code : '';
    render(h('p', {}, 'Аккаунт создан'),
      h('p', { class: 'muted small' }, 'Код восстановления показывается один раз. Сохраните его: без него доступ к аккаунту можно потерять.'),
      value ? h('div', { class: 'recovery-code', tabindex: '0' }, value) : h('p', { class: 'muted' }, 'Сервер не вернул код. Новый можно выпустить в настройках.'),
      h('div', { class: 'inline' },
        value ? h('button', { class: 'btn', onclick: () => copyText(value) }, icon('copy', 18), 'Скопировать') : null,
        h('button', { class: 'btn primary', onclick: () => goChats(wasSignedIn) }, 'Перейти в чаты')));
  };

  stepName();
  return { destroy() {} };
}
