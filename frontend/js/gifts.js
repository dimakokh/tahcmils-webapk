// Каталог подарков из документации: id -> цена в монетах. Эмодзи подобраны под названия.
export const GIFTS = [
  { id: 'popcorn',    e: '🍿', price: 45,  name: 'Попкорн' },
  { id: 'fox',        e: '🦊', price: 55,  name: 'Лиса' },
  { id: 'watermelon', e: '🍉', price: 65,  name: 'Арбуз' },
  { id: 'turtle',     e: '🐢', price: 75,  name: 'Черепаха' },
  { id: 'popper',     e: '🎉', price: 85,  name: 'Хлопушка' },
  { id: 'ball',       e: '⚽', price: 90,  name: 'Мяч' },
  { id: 'cake',       e: '🎂', price: 100, name: 'Торт' },
  { id: 'dragon',     e: '🐉', price: 120, name: 'Дракон' },
  { id: 'cow',        e: '🐄', price: 180, name: 'Корова' },
  { id: 'bee',        e: '🐝', price: 200, name: 'Пчела' },
  { id: 'hippo',      e: '🦛', price: 220, name: 'Бегемот' }
];
export const giftById = id => GIFTS.find(g => g.id === id);
