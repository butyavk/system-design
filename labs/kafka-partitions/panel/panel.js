const ru = document.documentElement.lang === 'ru';
const l = (en, russian) => ru ? russian : en;
const $ = id => document.getElementById(id);
const n = new Intl.NumberFormat(ru ? 'ru' : 'en', { maximumFractionDigits: 2 });
const fmt = value => value == null ? '—' : n.format(value);
const groups = [
  [l('Hot key', 'Горячий ключ'), { hot: l('One hot store', 'Один горячий магазин') }],
  [l('Group capacity', 'Мощность группы'), {
    capacity: l('4 partitions / 4 consumers', '4 партиции / 4 потребителя'),
    extra: l('4 partitions / 8 consumers', '4 партиции / 8 потребителей'),
    partitions: l('8 partitions / 8 consumers', '8 партиций / 8 потребителей'),
  }],
  [l('Key salting', 'Соль в ключе'), { salt: l('Spread Store #3 across 4 partitions', 'Магазин № 3 в 4 партициях') }],
  [l('Join and leave', 'Вход и выход из группы'), {
    eager: l('Eager', 'Полный отзыв'), cooperative: l('Cooperative', 'Частичный отзыв'),
  }],
  [l('Crash mid-batch', 'Сбой посреди пачки'), {
    before: l('Commit before', 'Коммит до обработки'), after: l('Commit after', 'Коммит после обработки'),
    idempotent: l('Commit after + dedupe', 'Коммит после + дедупликация'),
  }],
  [l('Slow processing', 'Медленная обработка'), {
    storm: l('Poll timeout', 'Истекает срок poll'), smaller: l('Smaller batches', 'Меньше пачка'),
    longer: l('Longer poll interval', 'Длиннее интервал poll'),
  }],
];
const labels = {
  partitions: l('Partitions', 'Партиции'), consumers: l('Consumers', 'Потребители'),
  rate: l('Orders per second', 'Заказов в секунду'), hot: l('Hot store share, %', 'Доля горячего магазина, %'),
  salt: l('Salt lanes', 'Вариантов соли'), protocol: l('Rebalance protocol', 'Протокол перераспределения'),
  batch: l('Max orders per batch', 'Заказов в пачке, максимум'),
  work: l('Processing time, × 50 ms', 'Обработка, × 50 мс'),
  poll: l('Max poll interval, × 50 ms', 'Интервал poll, × 50 мс'),
  session: l('Session timeout, × 50 ms', 'Тайм-аут сессии, × 50 мс'),
  commit: l('Offset commit', 'Коммит смещения'), idempotent: l('Idempotent sink', 'Дедупликация в приёмнике'),
  trigger: l('Trigger', 'Событие эксперимента'),
};
const choices = {
  eager: l('Eager', 'Полный отзыв'), cooperative: l('Cooperative', 'Частичный отзыв'),
  before: l('Before processing', 'До обработки'), after: l('After processing', 'После обработки'),
  none: l('None', 'Нет'), hot: l('Hot traffic', 'Перекос трафика'), join: l('Join then leave', 'Вход и выход'),
  crash: l('Crash', 'Сбой'), slow: l('Burst and slowdown', 'Всплеск и замедление'),
  true: l('On', 'Вкл.'), false: l('Off', 'Выкл.'),
};
const colors = ['#2879d0', '#d13d70', '#198462', '#af6418', '#8657cf', '#00838f', '#a52a22', '#637600'];
const parts = index => 'P' + (index + 1);
let state, pending = false, requestError = '', generation;

function build() {
  document.documentElement.lang = ru ? 'ru' : 'en';
  document.title = $('title').textContent = l('Event streaming · Partitions and consumer groups', 'Потоки событий · Партиции и группы потребителей');
  document.querySelector(`.langs a[href="?lang=${ru ? 'ru' : 'en'}"]`).setAttribute('aria-current', 'true');
  $('experiments').textContent = l('Experiments', 'Эксперименты');
  $('switches').textContent = l('Settings', 'Настройки');
  $('custom').textContent = l('Run with these settings', 'Запустить с этими настройками');
  $('chart-data-title').textContent = l('Chart data for the completed run', 'Данные графиков завершённого опыта');
  $('details-title').textContent = l('Assignments and outcomes', 'Назначения и результаты');
  for (const [title, variants] of groups) {
    const row = document.createElement('li');
    row.innerHTML = `<strong>${title}</strong>`;
    for (const [id, name] of Object.entries(variants)) {
      const variant = document.createElement('div');
      variant.className = 'row';
      variant.innerHTML = `<span class="name">${name}</span><button type="button" disabled>${l('Run', 'Запуск')}</button>`;
      variant.querySelector('button').setAttribute('aria-label', `${l('Run', 'Запуск')} · ${title} · ${name}`);
      variant.querySelector('button').onclick = () => start({ preset: id });
      variant.id = 'preset-' + id;
      row.append(variant);
    }
    $('exps').append(row);
  }
}

function settings() {
  $('controls').replaceChildren();
  for (const [key, label] of Object.entries(labels)) {
    const range = state.limits[key];
    const field = document.createElement(range ? 'input' : 'select');
    if (range) {
      field.type = 'number';
      [field.min, field.max] = range;
      field.required = true;
    } else {
      for (const option of state.choices[key] || ['false', 'true']) {
        field.add(new Option(choices[option], option));
      }
    }
    field.name = key;
    field.value = state.settings[key];
    const wrapper = document.createElement('label');
    wrapper.append(label, field);
    $('controls').append(wrapper);
  }
}

async function start(options) {
  if (!state || pending || state.running) return;
  pending = true;
  requestError = '';
  render();
  try {
    const response = await fetch('/api/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ epoch: state.epoch, ...options }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.detail);
    state = payload;
  } catch (error) {
    requestError = error.message;
  } finally {
    pending = false;
    render();
  }
}

function chart(title, series, container = "charts") {
  const card = document.createElement('section');
  card.className = 'card';
  card.innerHTML = `<h2>${title}</h2><div class="legend"></div><canvas role="img" aria-label="${title}"></canvas>`;
  card.querySelector('.legend').innerHTML = series.map(([name, color]) =>
    `<span><i style="background:${color}"></i>${name}</span>`).join('');
  $(container).append(card);
  const canvas = card.querySelector('canvas');
  const { width, height } = canvas.getBoundingClientRect();
  const scale = devicePixelRatio;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const css = getComputedStyle(document.body);
  const fg = css.getPropertyValue('--mu');
  const border = css.getPropertyValue('--bd');
  const left = 34, right = width - 11, bottom = height - 20, top = 8;
  const max = Math.max(1, ...series.flatMap(([, , values]) => values));
  const x = time => left + time / state.duration * (right - left);
  const y = value => bottom - value / max * (bottom - top);
  ctx.font = '10px system-ui';
  ctx.fillStyle = fg;
  ctx.strokeStyle = border;
  for (const value of [0, max / 2, max]) {
    ctx.beginPath();
    ctx.moveTo(left, y(value));
    ctx.lineTo(right, y(value));
    ctx.stroke();
    ctx.fillText(fmt(value), 0, y(value) + 3);
  }
  for (const [time, label] of [[0, '0'], [state.duration, fmt(state.duration) + l(' s', ' с')]]) {
    ctx.fillText(label, x(time) - (time ? 19 : 0), height - 4);
  }
  for (const time of [state.trigger, state.leave, state.input_end].filter(v => v != null)) {
    ctx.beginPath();
    ctx.strokeStyle = time === state.input_end ? border : fg;
    ctx.setLineDash([4, 4]);
    ctx.moveTo(x(time), top);
    ctx.lineTo(x(time), bottom);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.lineWidth = 2;
  for (const [, color, values] of series) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    values.forEach((value, i) => ctx.lineTo(x(state.history[i].t), y(value)));
    ctx.stroke();
  }
}

let tableEpoch;
function renderChartData() {
  const details = $('chart-data');
  details.hidden = pending || state.running || Boolean(state.error) || !state.history.length;
  if (details.hidden || tableEpoch === state.epoch) return;
  details.open = false;
  tableEpoch = state.epoch;
  const columns = [
    [l('Time, s', 'Время, с'), point => point.t],
    ...state.history[0].lag.map((_, i) => [l('Lag ', 'Отставание ') + parts(i), point => point.lag[i]]),
    [l('Oldest, s', 'Старейший заказ, с'), point => point.oldest],
    [l('Produced', 'Вход'), point => point.produced],
    [l('Processed', 'Обработка'), point => point.processed],
    [l('Rebalances', 'Перераспределения'), point => point.rebalances],
    [l('Pause, s', 'Пауза, с'), point => point.paused],
    [l('Lost', 'Потери'), point => point.lost],
    [l('Extra notifications', 'Лишние уведомления'), point => point.duplicates],
    [l('Late arrivals', 'Поздние события'), point => point.out_of_order],
  ];
  const head = columns.map(([title]) => `<th scope="col">${title}</th>`).join('');
  const rows = state.history.map(point => {
    const cells = columns.slice(1).map(([, value]) => `<td>${fmt(value(point))}</td>`).join('');
    return `<tr><th scope="row">${fmt(point.t)}</th>${cells}</tr>`;
  }).join('');
  $('chart-table').innerHTML = `<thead><tr>${head}</tr></thead><tbody>${rows}</tbody>`;
}

function render() {
  if (!state) return;
  if (generation !== state.epoch) {
    generation = state.epoch;
    settings();
  }
  document.querySelectorAll('button, input, select').forEach(node => { node.disabled = pending || state.running; });
  document.querySelectorAll('.row').forEach(row => row.classList.toggle('cur', row.id === 'preset-' + state.preset));
  const s = state.summary;
  const hasRun = s.t != null;
  const error = state.error || requestError;
  $('status').classList.toggle('bad', Boolean(error));
  let status = l('Choose an experiment to begin.', 'Выберите эксперимент.');
  if (hasRun) {
    status = (state.running ? l('Running', 'Выполняется') : l('Complete', 'Завершено')) +
      ` · ${fmt(state.running ? s.t : state.duration)} / ${state.duration} ${l('model s', 'с модели')} · ${l('max wall lag', 'отставание от реального времени')}: ${fmt(state.wall_lag)} ${l('s', 'с')}`;
  }
  $('status').textContent = error || status;
  $('tiles').dataset.guideRun = JSON.stringify([
    state.preset ?? '', state.epoch, error ? 'error' : state.running ? 'active' : hasRun ? 'complete' : 'idle',
  ]);
  const hot = state.settings.hot && hasRun && s.hot_produced > 0;
  const outcome = hot ? [
    [l('Store #3 orders in view / sent', 'Заказы магазина № 3 в витрине / отправлено'), `${fmt(s.store_count)} / ${fmt(s.hot_produced)}`],
    state.settings.salt === 1
      ? [l('Hot partition consumer busy', 'Занятость потребителя горячей партиции'), s.owners[s.hot_partition] == null ? '—' : `${fmt(s.utilization[s.owners[s.hot_partition]])}%`]
      : [l('Store #3 orders out of order', 'Заказы магазина № 3 вне порядка'), fmt(s.out_of_order[3] || 0)],
  ] : [
    [l('Lost orders', 'Потерянные заказы'), fmt(s.lost)],
    [l('Extra notifications', 'Лишние уведомления'), fmt(s.duplicates)],
  ];
  $('tiles').innerHTML = [
    [l('Peak lag on one partition', 'Пик отставания одной партиции'), fmt(hasRun ? Math.max(...s.peak_lag) : null)],
    [l('Oldest event, peak seconds', 'Возраст старейшего события, пик в секундах'), fmt(hasRun ? Math.max(...s.peak_age) : null)],
    ...outcome,
  ].map(([label, value]) => `<div class="tile"><div class="n">${value}</div><div class="l">${label}</div></div>`).join('');
  renderChartData();
  const example = $('example');
  example.hidden = !hasRun;
  if (!hasRun) {
    $('charts').replaceChildren();
    $('secondary').replaceChildren();
    $('details').textContent = '—';
    return;
  }
  const p = s.hot_partition;
  const share = state.settings.hot;
  if (hot) {
    const lag = s.peak_lag[p];
    example.textContent = state.settings.salt === 1
      ? l(`Store #3 sends about ${share}% of new orders after the trigger. Its partition, ${parts(p)}, reached ${fmt(lag)} orders of lag.`,
          `После отметки примерно ${share}% новых заказов приходится на магазин № 3. Его партиция ${parts(p)} отставала на ${fmt(lag)} заказов.`)
      : l(`Store #3 spreads its orders across ${state.settings.salt} partitions. ${fmt(s.out_of_order[3] || 0)} arrived after a newer order from that store.`,
          `Заказы магазина № 3 идут в ${state.settings.salt} партиции. После более нового заказа пришло ${fmt(s.out_of_order[3] || 0)} старых.`);
  } else {
    example.textContent = l(`${fmt(s.applied)} orders reached the store view. ${fmt(s.replayed)} processing attempts revisited an order that the sink had already seen.`,
      `В витрину попало ${fmt(s.applied)} заказов. ${fmt(s.replayed)} раз обработчик вернулся к заказу, который приёмник уже видел.`);
  }
  $('charts').replaceChildren();
  $('secondary').replaceChildren();
  const line = (key, name, color) => [name, color, state.history.map(point => point[key])];
  chart(l('Committed lag · orders', 'Отставание по коммиту · заказы'),
    s.lag.map((_, i) => [parts(i), colors[i], state.history.map(point => point.lag[i])]));
  chart(l('Oldest unprocessed order · seconds', 'Старейший необработанный заказ · секунды'),
    [line('oldest', l('Age', 'Возраст'), colors[1])]);
  chart(l('Traffic · orders per second', 'Трафик · заказов в секунду'), [
    line('produced', l('Produced', 'Вход'), colors[0]), line('processed', l('Processed', 'Обработка'), colors[2]),
  ]);
  chart(l('Rebalance count', 'Число перераспределений'), [line('rebalances', l('Rebalances', 'Перераспределения'), colors[0])], 'secondary');
  chart(l('Partition pause · seconds summed', 'Пауза партиций · сумма секунд'), [line('paused', l('Pause', 'Пауза'), colors[4])], 'secondary');
  chart(l('Notification errors', 'Ошибки уведомлений'), [
    line('lost', l('Lost', 'Потери'), colors[1]), line('duplicates', l('Extra', 'Лишние'), colors[3]),
  ], 'secondary');
  chart(l('Out of order · Store #3', 'Вне порядка · магазин № 3'), [line('out_of_order', l('Late arrival', 'Позднее событие'), colors[1])], 'secondary');
  const workers = Object.entries(s.utilization).map(([id, busy]) => {
    const owned = s.owners.flatMap((owner, i) => owner === Number(id) ? [parts(i)] : []);
    return `<div class="worker"><b>C${Number(id) + 1}</b><span>${owned.join(', ') || '—'}</span><meter min="0" max="100" value="${busy}" aria-label="${l('Busy time', 'Занятость')} C${Number(id) + 1}"></meter><span>${busy}%</span></div>`;
  });
  const reordered = Object.entries(s.out_of_order).map(([id, count]) => `#${id} · ${fmt(count)}`).join(', ');
  $('details').innerHTML = `<div class="workers">${workers.join('')}</div><p>${l('Pause by partition', 'Пауза по партициям')} · ${s.paused.map((value, i) => parts(i) + ' ' + fmt(value) + l(' s', ' с')).join(' · ')}</p>
    <p>${l('Commits', 'Коммиты')} ${s.commits} · ${l('Evictions', 'Исключения из группы')} ${s.evictions} · ${l('Stored dedupe IDs', 'Записано ID для дедупликации')} ${s.dedupe_ids}</p>
    <p>${l('Out-of-order arrivals by store', 'Нарушения порядка по магазинам')} · ${reordered || '0'}</p>`;
}

$('form').onsubmit = event => {
  event.preventDefault();
  const entries = Array.from(new FormData(event.target), ([key, value]) => {
    if (key in state.limits) return [key, Number(value)];
    return [key, key === 'idempotent' ? value === 'true' : value];
  });
  start({ settings: Object.fromEntries(entries) });
};

async function poll() {
  try {
    if (!pending) {
      const response = await fetch('/api/state', { cache: 'no-store' });
      if (!response.ok) throw new Error(response.status);
      const next = await response.json();
      if (!pending && (!state || next.epoch >= state.epoch)) {
        state = next;
        render();
      }
    }
  } catch (error) {
    $('status').textContent = l('Panel connection failed', 'Нет связи с панелью') + ' · ' + error.message;
  } finally {
    setTimeout(poll, 320);
  }
}

build();
poll();
