// TahcMils desktop: API всегда один — прямой SlimChat.
// Настройки сервера и зеркала убраны из интерфейса.
// Официальный SlimChat Web отдаёт API с корня домена: /auth/..., /chats, /uploads/...
const DIRECT = 'https://slimchat.me';

export const CONFIG = {
  // setter игнорируется: любые попытки задать прокси (в т.ч. из старых
  // сессий в accounts.js) не могут изменить адрес в десктопе.
  get API() { return DIRECT; },
  set API(_v) {},
  API_MIRRORS: [],
  API_FALLBACK: false,
  get API_LIST() { return [DIRECT]; },
  set API_LIST(_v) {},
  WS: 'wss://slimchat.me/ws',
  // MilsAnon-мост в Rust: только этот путь перехватывается локально.
  ANON: '/api/x',
  CLIENT: 'TahcMils/1.0',
  PLATFORM: 'web',
  GHOST_DEFAULT_POLL_SEC: 30
};
