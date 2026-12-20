// Роутер на History API: URL меняется, страница не перезагружается
// BASE учитывает, что site может быть опубликован на /tahcmils/ (GitHub Pages)
const BASE = location.pathname.startsWith('/tahcmils/') || location.pathname === '/tahcmils' ? '/tahcmils' : '';

export function url(path) {
  if (!path || !path.startsWith('/')) return path;
  // Уже префиксованный путь (например, href из меню) не добавляем второй раз
  if (BASE && (path === BASE || path.startsWith(BASE + '/'))) return path;
  return BASE + path;
}

const routes = [];

export function route(pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ re, keys, handler });
}

export function go(path, replace = false) {
  const full = url(path);
  if (full === location.pathname + location.search) return resolve();
  history[replace ? 'replaceState' : 'pushState'](null, '', full);
  resolve();
}

export function resolve() {
  let p = location.pathname;
  if (BASE && p.startsWith(BASE + '/')) p = p.slice(BASE.length);
  else if (BASE && p === BASE) p = '/';
  p = p.replace(/\/+$/, '') || '/';
  for (const r of routes) {
    const m = r.re.exec(p);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => params[k] = decodeURIComponent(m[i + 1]));
      return r.handler({ params, path: p });
    }
  }
  go('/web/dialogs', true);
}

document.addEventListener('click', e => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});
window.addEventListener('popstate', resolve);
