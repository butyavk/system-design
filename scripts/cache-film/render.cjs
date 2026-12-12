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
  [7, 4, 4, 14.9],
  [11.2, 6, 0, 5],
  [17.6, 7, 3, 12],
  [21.8, 10, 4, 16],
  [26, 8, 7.8, 12],
  [30.2, 13, 3, 14],
  [36.3, 14, 1.9, 6],
  [38.8, 16, 1, 7.96],
  [42.2, 16, 8, 14],
  [43.4, 16, 14, 17.21],
  [46.6, 16, 17.22, 17.9],
  [47.6, 18, 10, 20],
];
const runs = require('../../src/data/lab-recordings.json')['cache-stampede']
  .runs;
const chapters = short
  ? [
      [0, 'Сбой на распродаже'],
      [11.2, 'Лавина запросов'],
      [30.2, 'Общая аренда'],
      [38.8, 'Результат опыта'],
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
  const stuck = t > 3.5;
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
    t < 3.5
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
  const miss = i === 6 || i === 7 || (i === 5 && t > 12.8);
  const warm = i === 4 || (i === 5 && !miss) || (i === 3 && t > 8.7);
  const freeze = i === 6 && t > 5.1,
    old = t;
  if (freeze) t = 5.1;
  const many = i === 7 && t > 4.7,
    all = i >= 4;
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
    node(x, 218, 'API ' + (k + 1), on ? blue : edge, 119);
  }
  if (!warm && i !== 2) {
    const active = i !== 6 || t > 2.9;
    flow(
      280,
      352,
      419,
      352,
      gold,
      active ? (many ? 7 : 1) : 0,
      i === 6 ? 0.18 : 0.55,
    );
  } else line(280, 352, 419, 352);
  node(330, 37, 'Покупатели', blue, 230);
  node(330, 115, 'Балансировщик', blue, 265);
  node(199, 352, miss ? 'Пусто' : 'Кэш', miss ? red : mint, 158);
  node(506, 352, 'База', warm ? edge : gold);
  if (i === 6 && freeze) {
    node(330, 115, 'Пауза  ·  запрос № 2', gold, 300);
  }
  if (i === 4 || i === 5) {
    const remaining = i === 4 ? 1 - ease((t - 6) / 9) : 1 - ease((t - 9.8) / 3);
    box(120, 395, 158, 8, 4, edge);
    if (remaining > 0.02) box(120, 395, 158 * remaining, 8, 4, mint);
  }
  t = old;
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
        ? 'Чехол  ·  100 мс работы'
        : t < 8
          ? 'Очередь заполнена'
          : 'Ожидание и чтение  ≤  250 мс',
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
    i === 10 ? 'Попытки загрузки' : 'Ошибки по другим ключам',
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
    i === 10 ? 'Попытки ≠ выполненные запросы' : 'Итог по остальным товарам',
    col,
  );
}
function leases() {
  const local = i === 12,
    cold = i === 20,
    won = (i === 13 && t > 9) || i === 14 || i === 15;
  const winner = i === 15 && t > 5 ? 3 : 1,
    filled = i === 14 && t > 6.5;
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
    node(x, 79, 'API ' + (k + 1), won ? clr : blue, 129);
    if (won && !ok && !filled) txt('ждёт', x, 25, 21, dim);
  }
  if (!local && !cold) {
    flow(330, 209, 330, 349, mint, won && !filled ? 1 : 0);
    node(
      330,
      209,
      filled
        ? 'Кэш заполнен'
        : won
          ? 'Аренда у API ' + (winner + 1)
          : 'Общая аренда',
      mint,
      289,
    );
    if (i === 15) {
      box(192, 259, 276, 10, 4, edge);
      box(192, 259, Math.max(6, 276 * (1 - limit((t - 1) / 4))), 10, 4, gold);
    }
  }
  node(330, 349, 'База', gold, 186);
  label(
    local
      ? 'До четырёх загрузчиков'
      : cold
        ? t < 16
          ? 'Разные ключи  ·  разные аренды'
          : 'Добавим лимит на загрузки'
        : i === 15
          ? t < 5
            ? 'Срок аренды  ·  1,5 с'
            : 'Другой загрузчик продолжит'
          : filled
            ? 'Копия доступна всем'
            : won
              ? 'Только один загрузчик'
              : 'Кто первым получит право?',
  );
}
function compare() {
  const focus = i === 16 ? (t < 10.8 ? 0 : t < 13.9 ? 2 : 3) : i === 17 ? 1 : 4;
  txt('Без защиты', 387, 47, 23, gold);
  txt('Аренда', 562, 47, 23, mint);
  const names = ['Попытки', 'В работе', 'Очередь', 'Ошибки', 'Пик p99'];
  names.forEach((name, k) => {
    const y = 111 + k * 67,
      a = runs.expiry.at(-1)[k],
      b = runs.lease.at(-1)[k],
      on = k === focus;
    if (on) box(12, y - 30, 636, 60, 13, card, edge);
    txt(name, 32, y, 27, on ? ink : dim, 'left');
    [a, b].forEach((v, j) => {
      let x = 387 + j * 175,
        col = j ? mint : gold;
      const w = scenes[i].words;
      if (i === 16 && j === 1 && t < [w.одна, 17, w.двух, w.нулю, 17][k])
        return;
      txt(v.replace('ms', 'мс'), x, y, 28, on ? col : dim);
      if (on)
        box(
          x - 67,
          y + 19,
          Math.max(4, ((134 * parseInt(v)) / parseInt(a)) * ease(t)),
          5,
          2,
          col,
        );
    });
  });
  label(
    i === 17
      ? 'Одинаковый пик, разная очередь'
      : i === 18
        ? 'Одно чтение всё ещё долгое'
        : 'Два записанных прогона',
  );
}
function options() {
  const summary = i === 21,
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
        ? 'Для каких данных это допустимо?'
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
  'Холодный старт',
  'Самостоятельный опыт',
];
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
    '0' + (chapter + 1) + '   /   0' + chapters.length,
    W - left,
    59,
    21,
    mint,
    'right',
  );
  c.save();
  c.translate(left, (tall ? 126 : 212) + 14 * (1 - ease(t * 2)));
  txt(notes[i], 0, 0, 26, mint, 'left', 420);
  titles[i]
    .split('|')
    .forEach((s, k) =>
      txt(
        s,
        0,
        79 + 69 * k,
        tall ? 66 : 57,
        ink,
        'left',
        tall ? 625 : 444,
        700,
      ),
    );
  c.restore();
  c.save();
  c.translate(tall ? 30 : 560, tall ? 317 : 90);
  const scale = 0.972 + 0.028 * ease(t * 1.65);
  c.translate(330, 252);
  c.scale(scale, scale);
  c.translate(-330, -252);
  if (i === 0) shop();
  else if (i === 1 || i === 19 || i === 21) options();
  else if (i <= 7) architecture();
  else if (i <= 9) queue();
  else if (i <= 11) chart();
  else if (i <= 15 || i === 20) leases();
  else compare();
  c.restore();
  const y = tall ? 899 : 613;
  txt(chapters[chapter][1], left, y, 23, dim, 'left');
  const width = (W - left * 2 - (chapters.length - 1) * 8) / chapters.length;
  chapters.forEach(([at], k) => {
    const x = left + (width + 8) * k;
    box(x, y + 34, width, 5, 2, edge);
    let v = limit(
      (pos - at) /
        ((chapters[k + 1]?.[0] ||
          sequence.at(-1).n / 24 + sequence.at(-1).frame / 24) -
          at),
    );
    if (v > 0.02) box(x, y + 34, width * v, 5, 2, mint);
  });
}
for (let s = 0; s < sequence.length; s++) {
  if (preview) {
    draw(s, Math.floor(scenes[s].n * 0.71));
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
