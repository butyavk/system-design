const ru = new URLSearchParams(location.search).get('lang') === 'ru';
const tr = (en, russian) => ru ? russian : en;
const $ = selector => document.querySelector(selector);
document.documentElement.lang = tr('en', 'ru');
$('.langs a[href="?lang=' + document.documentElement.lang + '"]').setAttribute('aria-current', 'true');
const title = tr('Video premiere · CDN, origin shield and DNS', 'Видеопремьера · CDN, щит источника и DNS');
document.title = $('#title').textContent = title;
$('#experiments').textContent = tr('Experiments', 'Эксперименты');
$('#switches').textContent = tr('Settings', 'Настройки');
$('#reset').textContent = tr('Reset', 'Сбросить');
$('#custom').textContent = tr('Run with these settings', 'Запустить с этими настройками');
$('#details-title').textContent = tr('Requests and costs', 'Запросы и издержки');

const groups = [
  [tr('Cold premiere', 'Премьера с холодным кэшем'), [['cold']]],
  [tr('Collapse requests at the edge', 'Объединение запросов на краю'), [['collapse']]],
  [tr('Origin shield', 'Щит источника'), [
    ['shield', tr('3 edges', '3 узла')],
    ['many-collapse', tr('16 edges, no shield', '16 узлов без щита')],
    ['many-shield', tr('16 edges with shield', '16 узлов со щитом')],
  ]],
  [tr('Warm the edge caches', 'Прогрев кэшей'), [['warm']]],
  [tr('Adaptive bitrate', 'Адаптивный битрейт'), [['fixed', tr('Fixed', 'Фикс.')], ['adaptive', tr('Adaptive', 'Адапт.')]]],
  [tr('Edge failure and DNS', 'Отказ узла и DNS'), [['long', tr('Long TTL', 'Длинный TTL')], ['short', tr('Short TTL', 'Короткий TTL')]]],
];

const labels = {
  edges: tr('CDN edges', 'Узлы CDN'),
  collapse: tr('Edge collapsing', 'Объединение на краю'),
  shield: tr('Origin shield', 'Щит источника'),
  warm: tr('Pre-warming', 'Прогрев'),
  abr: tr('Adaptive bitrate', 'Адаптивный битрейт'),
  event: tr('Event after premiere', 'Событие после премьеры'),
  ttl: 'DNS TTL',
};
const options = {
  off: tr('Off', 'Выкл.'), on: tr('On', 'Вкл.'),
  premiere: tr('None', 'Нет'), slow: tr('Slow edge A', 'Узел A замедляется'),
  down: tr('Edge A fails', 'Узел A отказывает'), long: tr('9 s', '9 с'), short: tr('1.2 s', '1,2 с'),
};
const format = new Intl.NumberFormat(document.documentElement.lang, {maximumFractionDigits: 2});
const number = value => value == null ? '—' : format.format(value);
const seconds = value => value == null ? '—' : number(value) + tr(' s', ' с');
const pct = value => value == null ? '—' : number(value) + '%';
const mb = value => value == null ? '—' : number(value / 1e6) + tr(' MB', ' МБ');

let state;
let busy = false;
let controlEpoch;
let transportError;
const presetRows = new Map();

for (const [name, variants] of groups) {
  const item = document.createElement('li');
  for (const [preset, variant] of variants) {
    const row = document.createElement('div');
    row.className = 'row';
    const label = document.createElement('span');
    label.className = 'name';
    label.textContent = variant ? name + ' · ' + variant : name;
    const button = document.createElement('button');
    button.textContent = tr('Run', 'Запустить');
    button.setAttribute('aria-label', button.textContent + ' · ' + label.textContent);
    button.dataset.preset = preset;
    button.disabled = true;
    button.addEventListener('click', () => command({preset}));
    row.append(label, button);
    item.append(row);
    presetRows.set(preset, row);
  }
  $('#exps').append(item);
}
for (const [key, label] of Object.entries(labels)) {
  const field = document.createElement('label');
  const select = document.createElement('select');
  const values = {edges: ['3', '4', '8', '12', '16'], event: ['premiere', 'slow', 'down'], ttl: ['long', 'short']};
  for (const value of values[key] ?? ['off', 'on']) select.add(new Option(options[value] ?? value, value));
  select.name = key;
  field.append(label, select);
  $('#controls').append(field);
}

const charts = [
  [tr('Origin requests / s', 'Запросы к источнику / с'), [['rate', tr('Requests', 'Запросы'), '--pr']]],
  [tr('Origin queue and slots', 'Очередь и слоты источника'), [
    ['queue', tr('Queued', 'В очереди'), '--warn'], ['queue_limit', tr('Queue limit', 'Предел очереди'), '--mu'],
    ['active', tr('Busy slots', 'Занятые слоты'), '--pr'], ['capacity', tr('Slot limit', 'Всего слотов'), '--vi']]],
  [tr('Origin errors / s', 'Ошибки источника / с'), [['errors', tr('Rejected', 'Отклонено'), '--bad']]],
  [tr('First frame · seconds', 'Первый кадр · секунды'), [['p50', 'p50', '--ok'], ['p99', 'p99', '--bad']]],
  [tr('Oldest origin request · seconds', 'Самое долгое ожидание в очереди · с'), [['oldest', tr('Wait', 'Ожидание'), '--warn']]],
  [tr('Edge hit ratio · %', 'Попадания в кэши CDN · %'), [['hit', tr('Hits', 'Попадания'), '--ok']], 100],
  [tr('Stalls / s', 'Остановки / с'), [['stalls', tr('New stalls', 'Новые остановки'), '--bad']]],
  [tr('Time stalled · %', 'Доля времени в остановках · %'), [['stall_share', tr('Stalled', 'Остановки'), '--warn']], 100],
  [tr('Playback quality · %', 'Время просмотра по качеству · %'), [
    ['low', tr('Low', 'Низкое'), '--warn'], ['medium', tr('Medium', 'Среднее'), '--vi'],
    ['high', tr('High', 'Высокое'), '--ok']], 100],
  [tr('DNS and stale routes / s', 'DNS и устаревшие маршруты / с'), [
    ['dns', tr('DNS lookups', 'Запросы DNS'), '--pr'], ['dead', tr('Dead edge', 'Упавший узел'), '--bad']]],
  [tr('Pre-warm traffic · MB', 'Трафик прогрева · МБ'), [['warm', tr('Delivered', 'Доставлено'), '--vi']]],
  [tr('Shield requests waiting upstream', 'Запросы в щите, ожидающие источник'), [['shield_wait', tr('Waiting', 'Ожидают'), '--warn']]],
].map(([name, lines, limit]) => {
  const card = document.createElement('div');
  card.className = 'card';
  const heading = document.createElement('h2');
  heading.textContent = name;
  const legend = document.createElement('div');
  legend.className = 'legend';
  for (const [, label, color] of lines) {
    const entry = document.createElement('span');
    const swatch = document.createElement('i');
    swatch.style.background = 'var(' + color + ')';
    entry.append(swatch, label);
    legend.append(entry);
  }
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', name);
  card.append(heading, legend, canvas);
  $('#charts').append(card);
  return {canvas, lines, limit};
});

function draw({canvas, lines, limit}) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const colors = getComputedStyle(canvas);
  const left = 28, right = width - 12, top = 12, bottom = height - 24;
  const x = t => left + (right - left) * t / (state?.duration || 30);
  const values = (state?.history || []).map(point => ({...point, capacity: state.capacity, queue_limit: state.queue_limit}));
  const max = limit || Math.max(1, ...values.flatMap(point => lines.map(([key]) => point[key] ?? 0)));
  const y = value => bottom - (bottom - top) * value / max;
  ctx.font = '10px system-ui';
  ctx.fillStyle = colors.getPropertyValue('--mu');
  ctx.strokeStyle = colors.getPropertyValue('--bd');
  for (const value of [0, max / 2, max]) {
    ctx.beginPath();
    ctx.moveTo(left, y(value));
    ctx.lineTo(right, y(value));
    ctx.stroke();
    ctx.fillText(number(value), 0, y(value) + 3);
  }
  ctx.fillText('0', left, height - 6);
  ctx.fillText(seconds(state?.duration || 30), Math.max(left, right - 24), height - 6);
  if (!state) return;
  const markers = [[state.premiere, '▶']];
  if (state.settings.event !== 'premiere') markers.push([state.event, '◆']);
  for (const [t, mark] of markers) {
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x(t), top);
    ctx.lineTo(x(t), bottom);
    ctx.stroke();
    ctx.fillText(mark, x(t) - 4, height - 6);
  }
  for (const [key, , color] of lines) {
    ctx.setLineDash(['queue_limit', 'capacity'].includes(key) ? [4, 3] : []);
    ctx.strokeStyle = colors.getPropertyValue(color);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let connected = false;
    for (const point of values) {
      if (point[key] == null) {
        connected = false;
        continue;
      }
      if (connected) ctx.lineTo(x(point.t), y(point[key]));
      else ctx.moveTo(x(point.t), y(point[key]));
      connected = true;
    }
    ctx.stroke();
  }
}

function paint() {
  if (!state) return;
  for (const [preset, row] of presetRows) row.classList.toggle('cur', preset === state.preset);
  document.querySelectorAll('button, select').forEach(control => { control.disabled = busy || state.running; });
  if (controlEpoch !== state.epoch) {
    for (const [name, value] of Object.entries(state.settings)) $('#controls select[name="' + name + '"]').value = value;
    controlEpoch = state.epoch;
  }
  const status = $('#status');
  const error = transportError || state.error;
  const point = state.history.at(-1);
  status.className = 'status' + (error ? ' bad' : !state.running && point ? ' ok' : '');
  let message = tr('Ready. ▶ Premiere at 4 s · ◆ Edge event at 9.5 s', 'Готово. ▶ Премьера на 4-й секунде · ◆ Событие на узле на 9,5 с');
  if (state.running) message = tr('Running', 'Идёт эксперимент') + ' · ' + seconds(point?.t ?? 0);
  if (!state.running && point) message = tr('Run complete', 'Эксперимент завершён');
  if (state.lag >= .15) message += ' · ' + tr('Display fell behind by ', 'Отставание показа ') + seconds(state.lag)
    + tr(' wall time. Metrics use model time.', ' реального времени. Метрики рассчитаны по времени модели.');
  status.textContent = error || message;
  $('#tiles').dataset.guideRun = JSON.stringify([
    state.preset ?? '', state.epoch, error ? 'error' : state.running ? 'active' : point ? 'complete' : 'idle',
  ]);
  const s = state.summary;
  const failover = state.settings.event === 'down';
  const tiles = [
    [tr('First frame · p50 / p99', 'Первый кадр · p50 / p99'), seconds(s.p50) + ' / ' + seconds(s.p99)],
    failover ? [tr('Requests to dead edge', 'Запросы к упавшему узлу'), number(s.dead)]
      : [tr('Peak origin queue', 'Пик очереди источника'), number(s.queue)],
    failover ? [tr('Last stale request after failure', 'Последний запрос после отказа'), seconds(s.last_stale)]
      : [tr('Origin errors', 'Ошибки источника'), number(s.errors)],
    failover ? [tr('Time stalled after failure', 'Доля времени в остановках после отказа'), pct(s.post_event_stall)]
      : [tr('Time stalled', 'Доля времени в остановках'), pct(s.stall_share)],
  ];
  $('#tiles').replaceChildren(...tiles.map(([label, value]) => {
    const tile = document.createElement('div');
    tile.className = 'tile';
    const n = document.createElement('div');
    n.className = 'n';
    n.textContent = value;
    const l = document.createElement('div');
    l.className = 'l';
    l.textContent = label;
    tile.append(n, l);
    return tile;
  }));
  const ex = s.example;
  $('#example').hidden = !ex;
  if (ex) {
    const cache = ex.hit ? tr('a cache hit', 'попадание в кэш') : tr('a cache miss', 'промах кэша');
    $('#example').textContent = tr(
      `Viewer #${ex.viewer} waited ${seconds(ex.first)} for the first frame. The first successful segment request was ${cache}. This viewer has retried ${number(ex.errors)} failed requests.`,
      `Зритель №${ex.viewer} ждал первый кадр ${seconds(ex.first)}. При первом успешном запросе сегмента — ${cache}. Зритель повторил запрос после ошибки ${number(ex.errors)} раз(а).`,
    );
  }
  const details = [
    [tr('Viewers started / finished', 'Зрители начали / закончили'), number(s.started) + ' / ' + number(s.completed)],
    [tr('Origin requests at premiere + 1 s', 'Запросы к источнику за первую секунду премьеры'), number(s.launch)],
    [tr('Origin requests for first high segment', 'Запросы к источнику за первым сегментом высокого качества'), number(s.keys?.['0:high'] ?? (point ? 0 : null))],
    [tr('Shield peak waiting', 'Пик ожидающих запросов в щите'), number(s.shield_wait)],
    [tr('Pre-warm delivered / unused', 'Прогрев · доставлено / не использовано'), mb(s.warm) + ' / ' + mb(s.unused)],
    [tr('Stalls per viewer', 'Остановки на зрителя'), number(s.stalls)],
    [tr('DNS lookups / s before edge event', 'Запросы DNS / с до события на узле'), number(s.normal_dns)],
    [tr('Time stalled after edge event', 'Остановки после события на узле'), state.settings.event === 'premiere' ? '—' : pct(s.post_event_stall)],
  ];
  $('#details').replaceChildren(...details.map(([label, value]) => {
    const row = document.createElement('div');
    row.textContent = label + ' · ' + value;
    return row;
  }));
  charts.forEach(draw);
}

async function api(body) {
  const method = body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {};
  const response = await fetch(body ? '/api/run' : '/api/state', method);
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : response.statusText);
  return data;
}

async function refresh() {
  try {
    if (!busy) {
      const next = await api();
      if (!busy && (!state || next.epoch >= state.epoch)) {
        state = next;
        paint();
      }
    }
  } catch (error) {
    $('#status').textContent = error.message;
  } finally {
    setTimeout(refresh, 300);
  }
}

async function command(body) {
  if (busy || !state || state.running) return;
  busy = true;
  transportError = null;
  paint();
  try {
    state = await api({...body, epoch: state.epoch});
  } catch (error) {
    transportError = error.message;
  } finally {
    busy = false;
    paint();
  }
}

$('#form').addEventListener('submit', event => {
  event.preventDefault();
  command({settings: Object.fromEntries(new FormData(event.currentTarget))});
});
$('#reset').addEventListener('click', () => command({action: 'reset'}));
window.addEventListener('resize', () => charts.forEach(draw));
refresh();
