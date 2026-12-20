// TahcMils desktop.
// ВСЕ запросы к SlimChat идут напрямую через нативный Tauri HTTP-клиент —
// CORS в WebView не применяется. Единственное исключение: /api/x — локальная
// Rust-команда для почты/аватарок MilsAnon (mail.tm).
(function () {
  var attempts = 0;

  function install() {
    var T = window.__TAURI__;
    // Tauri v2 экспортирует invoke в __TAURI__.core, а не на верхнем уровне.
    var invoke = T && T.core && T.core.invoke;
    if (!T || !T.http || !invoke) {
      // Tauri injected-скрипт иногда появляется позже нашего <script>.
      if (attempts++ < 200) {
        setTimeout(install, 25);
        return;
      }
      console.warn('[tauri] bridge unavailable after ' + attempts + ' attempts — fallback to browser fetch');
      document.documentElement.setAttribute('data-tauri-bridge', 'missing');
      return;
    }

    document.documentElement.setAttribute('data-tauri-bridge', 'ready');
    var tFetch = T.http.fetch;
    var nativeFetch = window.fetch.bind(window);
    var SLIM = 'https://slimchat.me';

    function json(data, status) {
      return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // /api/x — только для анонимного аккаунта: почта и аватарка.
    function handleAnon(bodyText) {
      var envelope;
      try {
        // POST присылает JSON {"c":"..."} , GET — чистый base64 в ?c=...
        envelope = JSON.parse(bodyText);
        if (typeof envelope.c !== 'string' || !envelope.c) throw new Error('empty payload');
      } catch (e) {
        var raw = String(bodyText || '').trim();
        if (/^[A-Za-z0-9+/=_-]+$/.test(raw)) envelope = { c: raw };
        else return Promise.resolve(json({ error: 'bad anon envelope: ' + (e.message || e) }, 400));
      }
      return invoke('anon_op', { envelope: envelope })
        .then(function (data) { return json(data, 200); })
        .catch(function (e) {
          return json({ error: String((e && e.message) || e) }, 502);
        });
    }

    function bodyString(input, init) {
      if (init && typeof init.body === 'string') return Promise.resolve(init.body);
      if (input && typeof input !== 'string' && typeof input.clone === 'function') {
        return input.clone().text();
      }
      return Promise.resolve(null);
    }

    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';

      // ВАЖНО: Tauri v2 сам использует fetch('http://ipc.localhost/...') для IPC.
      // Если пропустить его через tauri-plugin-http, команды никогда не отвечают.
      if (/^https?:\/\/ipc\.localhost\//i.test(url) || /^(tauri|asset|data|blob):/i.test(url)) {
        return nativeFetch(input, init);
      }

      // Анон-операции (почта/аватарка) — в Rust, минуя сеть.
      if (/\/api\/x(?:\?|$)/.test(url) || /\/api\/anon(?:\/|\?|$)/.test(url)) {
        var m = /[?&]c=([^&]+)/.exec(url);
        if (m) return handleAnon(decodeURIComponent(m[1]));
        return bodyString(input, init).then(function (text) {
          return handleAnon(text || '');
        });
      }

      // Приводим только известные API/медиа-пути к SlimChat.
      // Важно: SlimChat Web работает без префикса /api — /auth/..., /chats, /uploads/...
      var out = url;
      if (/^\/api\//.test(out)) out = SLIM + out.replace(/^\/api/, '');
      else if (/^\/uploads\//.test(out)) out = SLIM + out;
      else if (/^https?:\/\/[^\/]+\/api\//i.test(out)) {
        out = out.replace(/^https?:\/\/[^\/]+\/api\//i, SLIM + '/');
      }

      // Медиа лежат в /uploads, а не /api/uploads.
      out = out.replace(/^https:\/\/slimchat\.me\/api\/uploads\//, SLIM + '/uploads/');

      // Через нативный HTTP гоняем только SlimChat. Остальное (включая IPC и
      // сторонние адреса) остаётся браузерному fetch.
      if (/^https:\/\/slimchat\.me\//i.test(out)) return tFetch(out, init);
      return nativeFetch(input, init);
    };

    console.log('[tauri] all API →', SLIM, '(no CORS); /api/x → Rust anon');
  }

  install();
})();
