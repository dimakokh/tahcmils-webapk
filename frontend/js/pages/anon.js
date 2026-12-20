import { api, auth } from '../api.js?v=100';
import { CONFIG } from '../config.js?v=100';
import { h, put, bus, copyText, setAnonEditCookie } from '../utils.js?v=100';
import { icon } from '../icons.js?v=100';
import { betaBadge } from '../ui.js?v=100';
import { endAddAccount, isAddMode } from '../accounts.js?v=100';
import { go, url } from '../router2.js?v=100';
import { anonFetch, anonUsername, anonLog, ANON_NAME } from '../anon.js?v=100';
import { settings } from '../settings.js?v=100';
import { anonPalette } from '../anon-assets.js?v=100';
import { applyAnonLock } from '../anon-lock.js?v=100';

const PERKS = [
  ['ghost', 'Аватар-призрак и ник MilsAnon — узнаваемо и не похоже на личный аккаунт.'],
  ['shield', 'Не нужна ваша почта: регистрация идёт через временный ящик mail.tm.'],
  ['sparkle', 'MilsAnon продвигает TahcMils: таким аккаунтом удобно делиться, не раскрывая себя.'],
  ['clock', 'Почта mail.tm временная и публичная. Код и доступ к ящику — публичные, поэтому не храните там ничего важного.']
];

const MAIL_KEY = 'tm_anon_mail';
const MAIL_TTL = 24 * 60 * 60 * 1000;
// SlimChat says the code lives 5 minutes. Treat anything older as expired so
// an old message in the same mailbox is never submitted as a fresh code.
const CODE_TTL = 4.5 * 60 * 1000;

function savedMail() {
  try {
    const value = JSON.parse(localStorage.getItem(MAIL_KEY) || 'null');
    if (!value || !value.email || !value.token) return null;
    if (Date.now() - Number(value.createdAt || 0) > MAIL_TTL) return null;
    return value;
  } catch { return null; }
}

function storeMail(value) {
  try { localStorage.setItem(MAIL_KEY, JSON.stringify(value)); } catch {}
}

function dropMail() {
  try { localStorage.removeItem(MAIL_KEY); } catch {}
}

export function mount(root) {
  const wasSignedIn = !!auth.data;
  let busy = false, mail = null, mode = 'register', regToken = null;

  const err = h('div', { class: 'err' });
  const logBox = h('div', { class: 'anon-log' });
  const loading = h('div', { class: 'anon-loading', hidden: true }, h('span', { class: 'spinner' }), 'Запрос выполняется…');
  const box = h('div', { class: 'login-card anon-card' });
  root.append(h('div', { class: 'login-wrap' }, box));

  const addLog = (text, kind = '') => {
    logBox.append(h('div', { class: 'anon-log-line ' + kind }, h('span', { class: 'anon-dot' }), text));
    logBox.scrollTop = logBox.scrollHeight;
  };

  const run = async fn => {
    if (busy) return;
    busy = true;
    err.textContent = '';
    loading.hidden = false;
    box.classList.add('busy');
    try { await fn(); }
    catch (e) {
      const bridge = document.documentElement.getAttribute('data-tauri-bridge') || 'не проверен';
      err.textContent = e.message + (e.retryAfter ? ` (подождите ${e.retryAfter} с)` : '') + ' [мост: ' + bridge + ']';
      anonLog('×', e.message, e.retryAfter ? '(подождите ' + e.retryAfter + ' с)' : '', 'мост:', bridge);
      addLog(e.message, 'bad');
    }
    finally { busy = false; loading.hidden = true; box.classList.remove('busy'); }
  };

  const leave = () => {
    if (isAddMode()) endAddAccount();
    go(auth.data ? '/web/dialogs' : '/web/login', true);
  };

  const goChats = () => {
    if (wasSignedIn) { location.replace(url('/web/dialogs')); return; }
    bus.emit('login');
  };

  const finish = async (r, created) => {
    endAddAccount();
    dropMail();
    auth.set({ accessToken: r.accessToken, refreshToken: r.refreshToken, deviceId: r.deviceId, user: r.user });
    // Новый/вход в MilsAnon всегда начинается с заблокированного профиля:
    // так сразу включаются анонимные аватарки, приватность и чистая история.
    setAnonEditCookie(false);
    if (created) {
      // Аватар и баннер генерируются прямо в браузере (Canvas → PNG) и
      // загружаются на сервер SlimChat, поэтому их видно со всех клиентов.
      // Цвет зависит только от ника, темы и акцента — не от рандома.
      const theme = settings.theme || 'auto';
      const accent = settings.accent || '#5b6cff';
      const bannerColor = anonPalette(theme, accent).bg;
      try {
        const res = await applyAnonLock(auth.data.user, theme, accent, { force: true });
        const u = await api('PATCH', '/profile', { bannerColor });
        auth.set({ ...auth.data, user: { ...auth.data.user, ...(res?.user || {}), ...(u || {}), bannerColor: u?.bannerColor || bannerColor } });
        anonLog('assets ready', bannerColor);
      } catch (e) {
        anonLog('assets skip', e.message || e);
        try {
          const u = await api('PATCH', '/profile', { bannerColor });
          auth.set({ ...auth.data, user: { ...auth.data.user, ...u, bannerColor: u?.bannerColor || bannerColor } });
        } catch (e2) {
          anonLog('profile color fallback skip', e2.message || e2);
        }
      }
    }
    stepDone(typeof r.recoveryCode === 'string' ? r.recoveryCode : '', created);
  };

  const hero = () => h('div', { class: 'anon-hero' },
    h('div', { class: 'anon-ghost' }, icon('ghost', 64)),
    h('div', { class: 'anon-hero-text' },
      h('div', { class: 'logo inline' }, 'MilsAnon', betaBadge()),
      h('p', { class: 'muted small' }, 'Анонимный аккаунт TahcMils на публичной почте mail.tm')));

  function render(...kids) {
    put(box,
      h('button', { class: 'btn anon-back', onclick: leave }, icon('back', 18), auth.data ? 'Назад в чаты' : 'Назад ко входу'),
      hero(),
      ...kids,
      err,
      loading,
      logBox);
    box.querySelector('input')?.focus({ preventScroll: true });
    if (box.parentElement) box.parentElement.scrollTop = 0;
  }

  const intro = () => render(
    h('p', { class: 'muted' }, 'MilsAnon — быстрый анонимный аккаунт без вашей почты и пароля. Подходит, когда не хочется светить личный адрес: вы получаете готовый ник, аватар-призрака и сразу попадаете в чаты.'),
    h('div', { class: 'anon-perks' }, PERKS.map(([ic, text]) => h('div', { class: 'anon-perk' }, icon(ic, 20), h('span', {}, text)))),
    h('p', { class: 'anon-note' }, icon('shield', 18), 'Код — это 6-значный второй фактор. Приложение читает его из публичного ящика mail.tm — любой, кто знает адрес, может открыть его. Не храните там ничего важного.'),
    h('button', { class: 'btn primary anon-cta', onclick: () => run(start) }, icon('ghost', 18), 'Продолжить'));

  async function waitCode(attempts = 12) {
    addLog('Ждём письмо с 6-значным кодом в почте mail.tm…');
    let lastime = Number(mail.lastime) || 0;
    const sentAt = Number(mail.codeSentAt) || 0;
    if (sentAt) lastime = Math.max(lastime, sentAt - 30000);
    let toldEmpty = false, toldNoCode = false, toldStale = false;
    for (let i = 0; i < attempts; i++) {
      const got = await anonFetch('read', { email: mail.email, token: mail.token, uuid: mail.uuid, lastime });
      if (got.code) {
        const time = Number(got.time) || 0;
        if (time && Date.now() - time > CODE_TTL) {
          // Old message from a previous request — its code has expired.
          lastime = Math.max(lastime, time);
          mail.lastime = lastime;
          storeMail(mail);
          if (!toldStale) {
            toldStale = true;
            addLog('В ящике лежит старый код, он уже истёк. Ждём новый…', 'bad');
          }
        } else {
          mail.lastime = time || lastime;
          storeMail(mail);
          return got.code;
        }
      } else {
        lastime = Number(got.time) || lastime;
        if (Number(got.fresh) > 0 && !toldNoCode) {
          toldNoCode = true;
          addLog('Письмо в ящике есть, но 6-значный код в нём не распознан. Ждём следующее…', 'bad');
        } else if (i === 3 && attempts > 4 && !toldEmpty && !toldNoCode) {
          toldEmpty = true;
          addLog('Письмо пока не пришло. Ящик ' + mail.email + ' сохранён, продолжаем ждать…');
        }
      }
      if (i < attempts - 1) await new Promise(resolve => setTimeout(resolve, 8000));
    }
    mail.lastime = lastime;
    storeMail(mail);
    throw new Error('Код не пришёл за ' + Math.round(attempts * 8) + ' секунд. Ящик ' + mail.email + ' сохранён — можно нажать «Продолжить» ещё раз без создания нового.');
  }

  function saveMail(patch) {
    mail = { ...mail, ...patch };
    storeMail(mail);
  }

  async function requestSlimCode() {
    const now = Date.now();
    const waitLeft = Math.ceil((Number(mail.cooldownUntil) - now) / 1000);
    if (waitLeft > 0) {
      anonLog('cooldown', waitLeft + ' с', '— по кнопке всё равно пробуем серверы');
      addLog('Прошлый запрос упёрся в лимит. Пробуем серверы ещё раз — вдруг у зеркала другой IP…', 'bad');
    }

    addLog('Запрашиваем код SlimChat…');
    const startCooldown = seconds => {
      const wait = Math.max(1, Number(seconds) || 60);
      anonLog('cooldown', wait + ' с');
      saveMail({ cooldownUntil: Date.now() + wait * 1000 });
      const e = new Error('SlimChat ограничил запросы и код не отправил. Почта ' + mail.email + ' сохранена — новую создавать не нужно. Попробуйте через ~' + Math.ceil(wait / 60) + ' мин.');
      e.retryAfter = wait;
      e.cooldown = true;
      return e;
    };
    try {
      const sent = await api('POST', '/auth/email/request-code', { email: mail.email });
      // api() уже пробует зеркала; retryAfter здесь значит, что лимит сработал на всех доступных серверах.
      if (sent?.retryAfter) throw startCooldown(sent.retryAfter);
      mode = 'register';
      saveMail({ codeSentAt: Date.now(), cooldownUntil: 0, slimMode: 'register' });
    } catch (e) {
      if (e.cooldown) throw e;
      if (e.code === 'EMAIL_TAKEN') {
        addLog('Почта уже зарегистрирована — входим по коду', 'ok');
        const login = await api('POST', '/auth/login/request-code', { username: mail.email });
        if (login?.retryAfter) throw startCooldown(login.retryAfter);
        if (!login.sent) throw new Error('У аккаунта есть пароль. MilsAnon входит только в аккаунты без пароля.');
        mode = 'login';
        saveMail({ codeSentAt: Date.now(), cooldownUntil: 0, slimMode: 'login' });
        return;
      }
      if (e.retryAfter) throw startCooldown(e.retryAfter);
      throw e;
    }
  }

  async function obtainCode() {
    const waitLeft = Math.ceil((Number(mail.cooldownUntil) - Date.now()) / 1000);
    const codeAge = Date.now() - Number(mail.codeSentAt || 0);
    if (mail.codeSentAt && waitLeft <= 0 && codeAge < CODE_TTL) {
      addLog('Код уже запрашивали раньше — сначала проверяем ящик…');
      try { return await waitCode(3); }
      catch { addLog('Письма нет — запрашиваем код заново…'); }
    } else if (waitLeft > 0) {
      addLog('Почту не опрашиваем: прошлый запрос не отправил код. Пробуем серверы…', 'bad');
    } else if (mail.codeSentAt) {
      addLog('Прошлый код уже истёк — запрашиваем новый…');
    }
    try {
      await requestSlimCode();
    } catch (e) {
      if (!e.retryAfter) throw e;
      // SlimChat говорит «письмо уже отправляли недавно» — значит, код мог прийти.
      anonLog('SlimChat:', e.message, '— проверяем ящик');
      addLog('SlimChat сообщил, что письмо уже отправляли недавно. Проверяем ящик…', 'bad');
      saveMail({ codeSentAt: mail.codeSentAt || Date.now() });
      try { return await waitCode(5); }
      catch { throw e; }
    }
    addLog('Код отправлен. Читаем письмо из mail.tm автоматически…', 'ok');
    return waitCode();
  }

  async function start() {
    mode = 'register';
    regToken = null;

    const cached = savedMail();
    if (cached) {
      mail = cached;
      if (mail.codeSentAt && mail.slimMode === 'login') mode = 'login';
      addLog('Используем недавно созданную почту: ' + mail.email, 'ok');
    } else {
      addLog('Создаём временную почту mail.tm…');
      const created = await anonFetch('new', {});
      mail = { email: created.email, uuid: created.uuid, token: created.token, createdAt: Date.now(), codeSentAt: 0, cooldownUntil: 0, lastime: 0 };
      storeMail(mail);
      addLog('Почта: ' + mail.email, 'ok');
    }

    const code = await obtainCode();
    addLog('Код найден автоматически', 'ok');
    await confirmCode(code, '');
  }

  async function register(inviteCode) {
    addLog('Создаём аккаунт ' + ANON_NAME + '…');
    let r = null;
    for (let i = 0; i < 3; i++) {
      const body = { registrationToken: regToken, displayName: ANON_NAME, username: anonUsername(), platform: CONFIG.PLATFORM };
      if (inviteCode) body.code = inviteCode;
      try { r = await api('POST', '/auth/register', body); break; }
      catch (e) { if (e.code !== 'USERNAME_TAKEN' || i === 2) throw e; }
    }
    if (!r) throw new Error('Не удалось создать аккаунт');
    addLog('Аккаунт создан', 'ok');
    finish(r, true);
  }

  async function confirmCode(code, inviteCode) {
    if (mode === 'login') {
      addLog('Подтверждаем код входа…');
      const r = await api('POST', '/auth/login/confirm-code', { username: mail.email, code, platform: CONFIG.PLATFORM });
      if (!r.accessToken) throw new Error('У аккаунта есть пароль. MilsAnon входит только в аккаунты без пароля.');
      addLog('Вход выполнен', 'ok');
      return finish(r, false);
    }
    if (!regToken) {
      addLog('Подтверждаем код регистрации…');
      const confirmed = await api('POST', '/auth/email/confirm-code', { email: mail.email, code });
      regToken = confirmed.registrationToken;
      if (!regToken) throw new Error('Сервер не вернул registrationToken');
      addLog('Код подтверждён', 'ok');
    }
    try { await register(inviteCode); }
    catch (e) {
      if (e.code === 'INVITE_REQUIRED' || e.code === 'INVALID_INVITE') { stepInvite(e.message); return; }
      throw e;
    }
  }

  const stepInvite = message => {
    const invite = h('input', { placeholder: 'Код приглашения', maxlength: 64, autocomplete: 'off' });
    const submit = () => run(async () => {
      const value = invite.value.trim();
      if (!value) throw new Error('Введите код приглашения');
      addLog('Проверяем код приглашения…');
      await register(value);
    });
    invite.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    render(
      h('p', { class: 'muted' }, message || 'Для регистрации нужен код приглашения.'),
      h('div', { class: 'field' }, h('span', {}, 'Код приглашения'), invite),
      h('button', { class: 'btn primary', onclick: submit }, icon('check', 18), 'Создать аккаунт'),
      h('p', { class: 'muted small' }, 'Код нужен один раз. После создания аккаунта он больше не понадобится.'));
    invite.focus();
  };

  const stepDone = (code, created) => render(
    h('p', {}, created ? 'Аккаунт MilsAnon создан' : 'Вход в MilsAnon выполнен'),
    h('p', { class: 'muted small' }, created
      ? 'Почта mail.tm временная и публичная. Если потеряете к ней доступ, войти в аккаунт по коду не получится — сохраните код восстановления отдельно.'
      : 'Почта mail.tm временная и публичная. Если потеряете к ней доступ, вход по коду из ящика больше не сработает.'),
    code ? h('div', { class: 'recovery-code', tabindex: '0' }, code) : created ? h('p', { class: 'muted' }, 'Сервер не вернул код восстановления. Новый можно выпустить в настройках.') : null,
    h('div', { class: 'inline' },
      code ? h('button', { class: 'btn', onclick: () => copyText(code) }, icon('copy', 18), 'Скопировать') : null,
      h('button', { class: 'btn primary', onclick: goChats }, 'Перейти в чаты')),
    h('p', { class: 'muted small' }, 'Не меняйте ник MilsAnon без необходимости — так проект заметнее. Но если очень хочется, можно: просто помните, что почта временная.'));

  intro();
  return {};
}
