// Render in logical pixels. The stage is shared, the camera and type reflow.
const { createCanvas } = require('@napi-rs/canvas');
const fs = require('node:fs');
const work = process.argv[2],
  tall = process.argv[3].endsWith('phone'),
  preview = process.argv[4];
const short = process.argv[3].startsWith('short-');
const scenes = require(work + '/scenes.json');
const sequence = short ? require(work + '/short/scenes.json') : scenes;
const cuts = [
  // Narration time, source scene, first and last animation times.
  [0, 0, 0, 12],
  [6.82, 4, 4, 15],
  [10.4, 6, 0, 5],
  [14.37, 7, 1, 7],
  [18.25, 10, 4, 9.47],
  [20.11, 10, 9.47, 16],
  [22.56, 8, 1, 5.6],
  [24.95, 8, 5.6, 8.3],
  [27, 8, 8.3, 12],
  [28.17, 9, 0, 8],
  [33.59, 13, 4, 14],
  [38.14, 14, 2, 10.5],
  [40.29, 16, 1, 17],
  [47.96, 18, 10, 17],
  [50.26, 0, 14, 16],
  [51.97, 23, 0, 3],
];
const runs = require('../../src/data/lab-recordings.json')['cache-stampede']
  .runs;
const chapters = short
  ? [
      [0, 'Сбой на распродаже'],
      [10.4, 'Лавина запросов'],
      [33.59, 'Одна загрузка'],
      [40.29, 'Результат опыта'],
    ]
  : require('./chapters.json').chapters;
const W = tall ? 720 : 1280,
  H = tall ? 1080 : 720,
  canvas = createCanvas(W, H),
  c = canvas.getContext('2d');
const ink = '#f2f6ff',
  dim = '#acbdd5',
  mint = '#59efc1',
  gold = '#ffce72',
  red = '#ff826e',
  blue = '#81b9ff',
  dark = '#091629',
  card = '#152a44',
  edge = '#35506b';
const limit = (x) => Math.max(0, Math.min(1, x)),
  ease = (x) => limit(x) ** 2 * (3 - 2 * limit(x));
function box(x, y, w, h, r, col, border) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = col;
  c.fill();
  if (border) {
    c.lineWidth = 2;
    c.strokeStyle = border;
    c.stroke();
  }
}
function dot(x, y, r, col) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = col;
  c.fill();
}
function line(x, y, u, v, col = edge, w = 3) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(u, v);
  c.lineCap = 'round';
  c.strokeStyle = col;
  c.lineWidth = w;
  c.stroke();
}
function txt(
  s,
  x,
  y,
  n = 27,
  col = ink,
  align = 'center',
  max = 650,
  weight = 600,
) {
  c.font = weight + ' ' + n + 'px "Helvetica Neue", Arial';
  c.textBaseline = 'middle';
  c.textAlign = align;
  c.fillStyle = col;
  if (preview && c.measureText(String(s)).width > max * 1.07)
    console.error('fit', s, max);
  c.fillText(String(s), x, y, max);
}
let t, p, i;
function flow(x, y, u, v, col, num = 2, speed = 0.52, offset = 0) {
  line(x, y, u, v, edge, 4);
  for (let j = 0; j < num; j++) {
    const f = (t * speed + j / num + offset) % 1,
      xx = x + (u - x) * f,
      yy = y + (v - y) * f;
    dot(xx, yy, 12, col + '25');
    dot(xx, yy, 6, col);
  }
}
function label(s, color = mint) {
  box(30, 431, 600, 65, 20, card, edge);
  txt(s, 330, 464, 28, color, 'center', 565);
}
function device(x, y, color, cover) {
  box(x - 48, y - 83, 96, 166, 18, cover ? card : color, color);
  if (cover) {
    box(x - 38, y - 72, 41, 45, 10, dark, color);
    dot(x - 26, y - 60, 5, color);
    dot(x - 9, y - 41, 5, color);
  } else {
    box(x - 40, y - 75, 80, 150, 13, dark);
    box(x - 15, y - 68, 30, 6, 3, color);
    dot(x, y, 33, color);
    dot(x + 15, y - 10, 24, dark);
    line(x - 14, y + 65, x + 14, y + 65, ink);
  }
}
function shop() {
  const stuck = t > 3.5 && t < 14;
  for (let k = 0; k < 2; k++) {
    let x = 172 + 316 * k,
      col = k ? gold : blue;
    c.save();
    c.globalAlpha = k ? 0.15 + 0.85 * ease((t - 4.7) / 0.6) : 1;
    box(x - 139, 29, 278, 360, 26, card, col);
    txt(k ? 'Смартфон' : 'Чехол', x, 79, 32);
    device(x, 195, col, !k);
    if (!k && stuck) {
      c.beginPath();
      c.arc(x, 334, 17, t * 4, t * 4 + 4.8);
      c.strokeStyle = red;
      c.lineWidth = 5;
      c.stroke();
    } else {
      box(x - 100, 309, 200, 51, 15, col);
      txt(k ? 'Распродажа' : 'Купить', x, 335, 24, dark);
    }
    c.restore();
  }
  label(
    t >= 14
      ? 'Чехол снова доступен'
      : t < 3.5
        ? 'Магазин открывается…'
        : t < 7.6
          ? 'Карточка не отвечает'
          : 'Что связывает два товара?',
    stuck ? red : mint,
  );
}
function node(x, y, s, col, w = 176) {
  box(x - w / 2, y - 30, w, 60, 16, card, col);
  txt(s, x, y, 25, col, 'center', w - 18);
}
function architecture() {
  const miss = i === 6 || i === 7 || (i === 5 && t > 10.47);
  const warm = i === 4 || (i === 5 && !miss) || (i === 3 && t > 8.7);
  const freeze = i === 6 && t > 5.1,
    old = t;
  if (freeze) t = 5.1;
  const many = i === 7 && t > 1.8,
    all = i >= 4 && i !== 6;
  flow(330, 48, 330, 113, blue, all ? 4 : 1);
  for (let k = 0; k < 4; k++) {
    const x = 105 + k * 150,
      on = (all || k === 1) && !(i === 2 && t < 4.7);
    flow(330, 115, x, 218, blue, on ? 1 : 0, 0.7, k / 4);
    flow(
      x,
      218,
      199,
      352,
      warm ? mint : gold,
      on && (i !== 3 || warm) ? (all ? 3 : 1) : 0,
      0.55,
      k / 4,
    );
    // Cache-aside. Only the application talks to the database.
    if (!warm && i !== 2 && (many || k === 1) && (i !== 6 || t > 2.9)) {
      flow(x, 218, 506, 352, gold, many ? 4 : 1, i === 6 ? 0.18 : 0.55, k / 4);
    }
  }
  for (let k = 0; k < 4; k++)
    node(
      105 + k * 150,
      218,
      (short ? '№ ' : 'API ') + (k + 1),
      all || k === 1 ? blue : dim,
      119,
    );
  node(330, 37, 'Покупатели', blue, 230);
  node(330, 115, short ? 'Сайт магазина' : 'Балансировщик', blue, 265);
  node(199, 352, miss ? 'Нет копии' : 'Кэш', miss ? red : mint, 158);
  node(506, 352, 'База', warm ? edge : gold);
  if (i === 6 && freeze) {
    node(330, 115, 'Пауза  ·  запрос № 2', gold, 300);
  }
  if (i === 4 || i === 5) {
    const remaining =
      i === 4 ? 1 - ease((t - 6) / 9) : 1 - ease((t - 7.7) / 2.77);
    box(120, 395, 158, 8, 4, edge);
    if (remaining > 0.02) box(120, 395, 158 * remaining, 8, 4, mint);
  }
  t = old;
  if (i === 7 && !short && t > 3.8)
    return label(
      t < 7.2
        ? '≈ 50 чтений в секунду'
        : t < 10.5
          ? '50 в секунду × 0,9 с'
          : '50 × 0,9 ≈ 45 попыток',
      gold,
    );
  if (i === 5 && t > 12.5)
    return label('−10 с   →   0  ·  истечение   →   +8 с', gold);
  if (i === 6 && short) return label('Приложение читает из базы', gold);

  label(
    i === 2
      ? t < 4.7
        ? 'Один запрос'
        : '1 из 4 приложений'
      : i === 3
        ? warm
          ? 'Сначала проверим кэш'
          : 'Чтение из базы  ·  900 мс'
        : i === 4
          ? 'У копии есть срок жизни'
          : i === 5
            ? miss
              ? 'Ключ исчез'
              : '300 чтений в секунду'
            : i === 6
              ? freeze
                ? 'Что увидит второй читатель?'
                : 'Первый читатель ждёт'
              : many
                ? 'Растёт число повторов'
                : 'Копии пока нет',
    miss ? gold : mint,
  );
}
function queue() {
  let active = i === 8 ? Math.ceil(ease((t - 1) / 2) * 4) : 4,
    waiting = i === 8 ? Math.ceil(ease((t - 5.6) / 2.6) * 12) : 12;
  txt('В работе', 38, 34, 27, dim, 'left');
  txt(active + ' / 4', 618, 34, 30, gold, 'right');
  for (let k = 0; k < 4; k++) {
    let x = 39 + k * 149;
    box(x, 70, 135, 98, 16, card, k < active ? gold : edge);
    if (k < active) {
      txt('БД ' + (k + 1), x + 68, 108, 25, gold);
      box(x + 16, 141, 103, 7, 3, edge);
      box(x + 16, 141, 6 + 97 * ((t * 0.6 + k * 0.24) % 1), 7, 3, gold);
    }
  }
  txt('В очереди', 38, 221, 27, dim, 'left');
  txt(waiting + ' / 12', 618, 221, 30, red, 'right');
  for (let k = 0; k < 12; k++) {
    let x = 39 + (k % 6) * 99,
      y = 261 + Math.floor(k / 6) * 71;
    box(
      x,
      y,
      85,
      56,
      13,
      k < waiting ? '#512e35' : card,
      k < waiting ? red : edge,
    );
    if (k < waiting) txt(k + 1, x + 42, y + 28, 23, ink);
  }
  label(
    i === 8
      ? waiting === 12
        ? 'Мест нет  ·  отказ'
        : 'Ограниченная очередь'
      : t < 4
        ? 'Чехла пока нет в кэше'
        : t < 8
          ? 'Очередь заполнена'
          : t < 14
            ? 'Ожидание и чтение  ≤  250 мс'
            : '100 мс на само чтение',
    waiting === 12 ? red : mint,
  );
}
function chart() {
  const idx = i === 10 ? 0 : 3,
    values = runs.expiry.map((row) => Number(row[idx])),
    col = i === 10 ? gold : red;
  const w = scenes[i].words;
  const step =
    i === 10
      ? 4 * limit(t / w.двух) +
        limit((t - w.двух) / (w.девяти - w.двух)) +
        4 * limit((t - w.девяти) / 5)
      : 9 * limit(t / w.пять);
  const x = (k) => 54 + k * 61,
    y = (k) => 361 - values[k] * 4.2;
  txt(
    i === 10 ? 'Попытки загрузки' : 'Ошибки по другим товарам',
    47,
    46,
    30,
    dim,
    'left',
    460,
  );
  txt(values[Math.floor(step)], 606, 48, 58, col, 'right');
  for (let a = 0; a < 4; a++)
    line(54, 361 - a * 70, 604, 361 - a * 70, edge, 1);
  line(x(4), 116, x(4), 365, dim, 2);
  txt('промах', x(4), 96, 22);
  for (let k = 0; k < 9; k++) {
    if (step <= k) break;
    let a = Math.min(1, step - k);
    line(x(k), y(k), x(k) + 61 * a, y(k) + (y(k + 1) - y(k)) * a, col, 6);
    dot(x(k), y(k), 7, col);
  }
  dot(x(Math.floor(step)), y(Math.floor(step)), 10, col);
  txt('Начало', 54, 395, 21, dim, 'left');
  txt('Конец', 604, 395, 21, dim, 'right');
  label(
    i === 10
      ? short
        ? 'Один товар  ·  много повторов'
        : 'Попытки ≠ выполненные запросы'
      : t < 8
        ? 'Итог по остальным товарам'
        : t < 15.8
          ? 'База завершает повторы'
          : 'Можно ли отменить лишнюю работу?',
    col,
  );
}
function leases() {
  const local = i === 12,
    cold = i === 22,
    won = (i === 13 && t > (short ? 7.5 : 11.4)) || i === 14 || i === 15;
  const winner = i === 15 && t > 9.8 ? 3 : 1,
    filled = i === 14 && t > 9.8;
  for (let k = 0; k < 4; k++) {
    let x = 99 + k * 154,
      ok = k === winner || local || cold,
      clr = ok ? mint : dim;
    if (local || cold) {
      flow(x, 79, x, 209, clr, 1);
      flow(x, 209, 330, 349, gold, 2);
      node(x, 209, cold ? 'Ключ ' + (k + 1) : 'Флаг', mint, 133);
    } else
      flow(
        ...(filled ? [330, 209, x, 79] : [x, 79, 330, 209]),
        filled ? mint : won ? clr : blue,
        won && !ok && !filled ? 0 : 2,
      );
    node(x, 79, (short ? '№ ' : 'API ') + (k + 1), won ? clr : blue, 129);
    if (won && !ok && !filled) txt('ждёт', x, 25, 21, dim);
  }
  if (!local && !cold) {
    if (won && !filled && (i !== 15 || t > 9.8)) {
      const x = 99 + winner * 154;
      const db = winner === 1 ? 105 : 550;
      const reply = i === 14 && t > 7.5;
      flow(...(reply ? [db, 349, x, 79] : [x, 79, db, 349]), gold, 1, 0.55);
      node(x, 79, (short ? '№ ' : 'API ') + (winner + 1), mint, 129);
    }
    node(
      330,
      209,
      filled
        ? 'Кэш заполнен'
        : won
          ? (short ? 'Загружает № ' : 'Аренда у API ') + (winner + 1)
          : short
            ? 'Кто загрузит?'
            : 'Общая аренда',
      mint,
      289,
    );
    if (i === 15) {
      box(192, 259, 276, 10, 4, edge);
      box(192, 259, Math.max(6, 276 * (1 - limit((t - 1) / 8.8))), 10, 4, gold);
    }
  }
  node(local || cold ? 330 : winner === 1 ? 105 : 550, 349, 'База', gold, 186);
  if (i === 15 && t >= 5.1 && t < 9.8)
    return label('Лимит ожидания 1,25 с  →  ошибка', red);
  if (i === 15 && t > 14.7)
    return label('Старый токен  →  запись отклонена', red);
  if (i === 13 && !short && t < 8.6)
    return label('Аренда  ·  временное право загрузки');
  if (i === 14 && !short && t > 2.6 && t < 8.7)
    return label(
      t < 6.2 ? 'Проверка каждые 10 мс' : 'Ждём не дольше 1,25 с',
      gold,
    );
  if (cold && t > 6.4)
    return label(
      t < 12
        ? 'Лимит  ·  1 загрузка на приложение'
        : 'Лишние загрузки отклоняет API',
      t < 12 ? mint : red,
    );
  label(
    local
      ? 'До четырёх загрузчиков'
      : cold
        ? t < 16
          ? 'Разные ключи  ·  разные аренды'
          : 'Добавим лимит на загрузки'
        : i === 15
          ? t < 9.8
            ? 'Срок аренды  ·  1,5 с'
            : 'Другой загрузчик продолжит'
          : filled
            ? 'Копия доступна всем'
            : won
              ? 'Только один загрузчик'
              : 'Кто первым получит право?',
  );
}
function briefResult(elapsed) {
  // Keep the two spoken comparisons visible until the return to the shop.
  const rows = [
    ['Попытки загрузки', 0, 40.29, 43.65],
    ['Ошибки по другим товарам', 3, 44.44, 47.48],
  ];
  rows.forEach(([name, key, from, after], k) => {
    if (elapsed < from) return;
    const y = 18 + k * 200;
    box(30, y, 600, 180, 22, card, edge);
    txt(name, 330, y + 38, 30);
    txt('Было', 155, y + 82, 22, dim);
    txt(runs.expiry.at(-1)[key], 155, y + 133, 58, gold);
    txt('→', 330, y + 120, 48, dim);
    txt('Стало', 505, y + 82, 22, dim);
    txt(
      elapsed >= after ? runs.lease.at(-1)[key] : '…',
      505,
      y + 133,
      58,
      mint,
    );
  });
  label(
    elapsed >= 47.96
      ? 'Первый читатель всё ещё ждёт'
      : 'Одна загрузка на товар',
  );
}
function compare() {
  const focus = i === 16 ? (t < 10.8 ? 0 : t < 13.9 ? 2 : 3) : i === 17 ? 1 : 4;
  const rows = i === 16 ? [0, 2, 3] : i === 17 ? [1, 2, 3] : [4, 3];
  const names = ['Попытки', 'В работе', 'Очередь', 'Ошибки', 'Пик p99'];
  txt('Без защиты', 340, 50, 33, gold);
  txt('Аренда', 552, 50, 33, mint);
  rows.forEach((k, row) => {
    const y = 141 + row * 105,
      a = runs.expiry.at(-1)[k],
      b = runs.lease.at(-1)[k],
      on = k === focus;
    if (on) box(8, y - 44, 644, 88, 16, card, edge);
    txt(names[k], 26, y, 36, ink, 'left', 203);
    [a, b].forEach((v, j) => {
      const x = 340 + j * 212,
        col = j ? mint : gold,
        w = scenes[i].words;
      if (i === 16 && j === 1 && t < [w.одна, 17, w.двух, w.нулю, 17][k]) {
        txt('…', x, y, 36, dim);
        return;
      }
      txt(v.replace('ms', 'мс'), x, y, 39, on ? col : ink, 'center', 195);
      if (on && parseInt(v) > 0)
        box(
          x - 67,
          y + 29,
          Math.max(4, ((134 * parseInt(v)) / parseInt(a)) * ease(t)),
          5,
          2,
          col,
        );
    });
  });
  label(
    i === 17
      ? '4 рабочих места  ·  это предел'
      : i === 18
        ? t >= 19
          ? 'Сверяйте задержку с ошибками'
          : t >= 14.4
            ? 'Лимит в обоих опытах  ·  1 250 мс'
            : 'Все товары  ·  включая отказы'
        : 'В этих двух записях',
  );
}
function options() {
  if (short) {
    node(330, 117, '1   Без защиты', gold, 490);
    node(330, 243, '2   Один загрузчик', mint, 490);
    label('Сравните опыты под видео ↓');
    return;
  }
  const summary = i === 23,
    stale = i === 19;
  for (let k = 0; k < 2; k++) {
    const y = 45 + 189 * k,
      col = k ? mint : gold;
    box(29, y, 602, 160, 22, card, edge);
    txt(
      summary
        ? k
          ? 'Разные ключи'
          : 'Один ключ'
        : stale
          ? k
            ? 'В фоне'
            : 'Сразу'
          : k
            ? 'Опыт 02'
            : 'Опыт 01',
      57,
      y + 42,
      26,
      col,
      'left',
    );
    txt(
      summary
        ? k
          ? 'Ограничить загрузки'
          : 'Объединить запросы'
        : stale
          ? k
            ? 'Обновить кэш'
            : 'Отдать старую копию'
          : k
            ? 'С общей арендой'
            : 'Без защиты',
      57,
      y + 102,
      31,
      ink,
      'left',
      392,
    );
    for (let a = 0; a < 3; a++)
      flow(467, y + 53 + a * 27, 575, y + 80, col, 1, 0.44, a / 3);
    dot(579, y + 80, 15, col);
  }
  label(
    summary
      ? 'Проверьте на холодном кэше'
      : stale
        ? t < 16.4
          ? 'До 3 с на фоновое обновление'
          : 'Окно закрыто  ·  нужна свежая копия'
        : 'Записанные измерения лабы',
  );
}
const titles = [
  'При чём тут|смартфон?',
  'Один магазин,|два опыта',
  'Куда идёт|запрос',
  'Зачем нужен|кэш',
  'Копия|не вечна',
  'Десятая|секунда',
  'Остановим|время',
  'Как растёт|лавина',
  'Внутри|базы данных',
  'Почему|завис чехол',
  'Сколько было|попыток?',
  'Кто ещё|пострадал',
  'Четыре|флажка',
  'Один ключ,|одна аренда',
  'Кто пойдёт|в базу?',
  'Загрузчик|упал',
  'Что дала|аренда',
  'Обманчивый|график',
  'Почему p99|ещё высок?',
  'Можно ли|не ждать?',
  'Обновить|заранее',
  'Тысяча|записей',
  'А если исчез|весь кэш?',
  'Теперь|ваш ход',
];
const notes = [
  'Сбой на распродаже',
  'Условия эксперимента',
  'От клиента до сервиса',
  'Быстрый путь чтения',
  'Срок жизни записи',
  'Истечение ключа',
  'Первый промах',
  'Повторная работа',
  'Очередь ограничена',
  'Бюджет ожидания',
  'Прогон без защиты',
  'Цена перегрузки',
  'Локальная защита',
  'Общая координация',
  'Заполнение кэша',
  'Срок аренды',
  'Повторный прогон',
  'Пик параллелизма',
  'Хвост задержек',
  'Фоновое обновление',
  'Раннее обновление',
  'Разброс срока жизни',
  'Холодный старт',
  'Самостоятельный опыт',
];
function timing() {
  if (i === 20) {
    txt('Шанс на одно чтение', 330, 54, 31);
    const progress = limit((t - 2) / 12);
    for (let k = 0; k <= 100; k++) {
      const x = 59 + k * 5.35,
        y = 340 - 222 * Math.exp((k - 100) / 18);
      dot(x, y, 3, k / 100 <= progress ? mint : edge);
    }
    line(594, 103, 594, 352, gold, 3);
    dot(
      59 + 535 * progress,
      340 - 222 * Math.exp(((progress - 1) * 100) / 18),
      9,
      mint,
    );
    txt('Раньше', 59, 382, 24, dim, 'left');
    txt('Истечение', 594, 382, 24, gold, 'right');
    label(
      t < 18.4
        ? 'Ближе к сроку  →  шанс выше'
        : t < 22.5
          ? 'В этом опыте  ·  за 9 с до срока'
          : t < 26.8
            ? 'Один ждёт, остальные читают'
            : 'Цена  ·  больше пересчётов',
    );
  } else {
    const spread = ease((t - 10.7) / 3);
    txt(spread ? 'Разные сроки' : 'Один срок у всех', 330, 46, 32);
    for (let k = 0; k < 35; k++) {
      const x = 330 + spread * (((k * 19) % 35) - 17) * 15;
      dot(x, 102 + 7 * k, 4.5, spread ? mint : red);
    }
    line(65, 360, 595, 360);
    for (let k = 0; k < 3; k++)
      txt(5 + 5 * k + ' с', 65 + k * 265, 388, 23, dim);
    label(
      t < 13.9
        ? 'От старта  ·  оба опыта без аренды'
        : t < 16.5
          ? 'Сглаживаем общую волну'
          : 'Повторы по одному товару остаются',
      spread ? mint : gold,
    );
  }
}
function draw(index, f) {
  i = index;
  t = f / 24;
  p = f / sequence[i].n;
  const elapsed = t;
  if (short) {
    const k = cuts.findLastIndex(([at]) => at <= elapsed);
    const [at, source, from, to] = cuts[k];
    i = source;
    t =
      from +
      ((to - from) * (elapsed - at)) /
        ((cuts[k + 1]?.[0] ?? sequence[0].n / 24) - at);
  }
  const pos = short ? elapsed : scenes[i].frame / 24 + t,
    chapter = chapters.findLastIndex(([at]) => at <= pos + 0.005);
  c.fillStyle = dark;
  c.fillRect(0, 0, W, H);
  const g = c.createRadialGradient(
    W * 0.72,
    H * 0.4,
    10,
    W * 0.72,
    H * 0.4,
    W * 0.75,
  );
  g.addColorStop(0, '#153351');
  g.addColorStop(1, dark);
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  for (let x = 20; x < W; x += 35)
    for (let y = 20; y < H; y += 35) dot(x, y, 1, '#bedfff18');
  const left = tall ? 42 : 60;
  dot(left + 7, 58, 7, mint);
  txt('СИСТЕМНЫЙ ДИЗАЙН     /     КЭШ', left + 28, 59, 19, dim, 'left');
  txt(
    String(chapter + 1).padStart(2, '0') +
      '   /   ' +
      String(chapters.length).padStart(2, '0'),
    W - left,
    59,
    21,
    mint,
    'right',
  );
  c.save();
  c.translate(left, (tall ? 102 : 212) + 14 * (1 - ease(t * 2)));
  txt(
    short && i === 0 && t >= 14
      ? 'Итог опыта'
      : short && i === 18
        ? 'Время ожидания'
        : short && i === 9
          ? 'Отказ базы'
          : short && i === 13
            ? 'Одно правило'
            : i === 21
              ? 'Без аренды · от старта'
              : notes[i],
    0,
    0,
    26,
    mint,
    'left',
    420,
  );
  (short && i === 13
    ? 'Кто загрузит|карточку?'
    : short && i === 16
      ? 'Что|изменилось?'
      : short && i === 0 && t >= 14
        ? 'Покупка|удалась'
        : short && i === 18
          ? 'Почему всё|ещё ждём?'
          : short && i === 6
            ? 'Копия|устарела'
            : titles[i]
  )
    .split('|')
    .forEach((s, k) =>
      txt(
        s,
        0,
        64 + 61 * k,
        tall ? 58 : 57,
        ink,
        'left',
        tall ? 625 : 444,
        700,
      ),
    );
  c.restore();
  c.save();
  c.translate(tall ? 30 : 560, tall ? 268 : 56);
  const scale = 0.972 + 0.028 * ease(t * 1.65);
  c.translate(330, 252);
  c.scale(scale, scale);
  c.translate(-330, -252);
  if (i === 0) shop();
  else if (i === 1 || i === 19 || i === 23) options();
  else if (i <= 7) architecture();
  else if (i <= 9) queue();
  else if (i <= 11) chart();
  else if (i <= 15 || i === 22) leases();
  else if (i === 20 || i === 21) timing();
  else if (short) briefResult(elapsed);
  else compare();
  c.restore();
  if (process.env.CAPTIONED) {
    const cue = sequence[index].cues.find(
      ([a, b]) => a <= elapsed && elapsed < b,
    );
    if (cue) {
      const text = cue[2],
        words = text.split(' ');
      const size = tall ? 38 : 35,
        max = W - 72;
      c.font = '600 ' + size + 'px "Helvetica Neue", Arial';
      const width = (s) => c.measureText(s).width;
      let lines = [text];
      if (width(text) > max) {
        let best = Infinity;
        for (let j = 1; j < words.length; j++) {
          const parts = [words.slice(0, j).join(' '), words.slice(j).join(' ')];
          const cost =
            Math.max(...parts.map(width)) + (words[j - 1].length < 3 ? 28 : 0);
          if (cost < best) {
            best = cost;
            lines = parts;
          }
        }
      }
      box(0, tall ? 845 : 594, W, tall ? 235 : 126, 0, dark);
      const center = tall ? 928 : 650;
      lines.forEach((line, k) =>
        txt(
          line,
          W / 2,
          center + (k - (lines.length - 1) / 2) * (size + 9),
          size,
          ink,
          'center',
          max,
        ),
      );
    }
    return;
  }
  // Keep the lower band free for native captions and transport controls.
}
for (let s = 0; s < sequence.length; s++) {
  if (preview) {
    draw(s, Math.floor(sequence[s].n * 0.71));
    fs.writeFileSync(
      work + '/' + process.argv[3] + s + '.jpg',
      canvas.toBuffer('image/jpeg', 90),
    );
  } else {
    for (let f = 0; f < sequence[s].n; f++) {
      draw(s, f);
      const data = canvas.data();
      for (let b = 0; b < data.length;) b += fs.writeSync(1, data, b);
    }
    console.error('Rendered', s);
  }
}
