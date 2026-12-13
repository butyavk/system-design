const lang = document.documentElement.lang;
const tr = (en, ru) => lang === 'ru' ? ru : en;
const get = id => document.getElementById(id);
get('messenger').href = '/messenger/?lang=' + lang;
get('messenger').textContent = tr('Live WebSocket messenger ↗', 'Живой мессенджер · WebSocket ↗');
const sequence = seq => '#' + seq;
const presets = {
  duplicate: tr('Lost acknowledgement', 'Потеря подтверждения'),
  dedup: tr('Deduplicate the send', 'Дедупликация отправки'),
  'live-only': tr('Reconnect to live only', 'Переподключение без истории'),
  'catch-up': tr('Read missed messages', 'Дочитать пропущенное'),
};
const names = {
  A: tr('Are you free?', 'Ты свободен?'),
  B: tr('Let’s meet at six.', 'Давай встретимся в шесть.'),
  C: tr('I’ll book a table.', 'Забронирую столик.'),
  D: tr('See you there!', 'До встречи!'),
};
let frames = [];
let index = 0;
let timer = null;

document.documentElement.lang = lang;
document.title = get('title').textContent = tr('Chat delivery lab', 'Лабораторная: доставка сообщений в чате');
document.querySelector(`nav a[href="?lang=${lang}"]`).setAttribute('aria-current', 'true');
get('experiments-title').textContent = tr('Experiments', 'Эксперименты');
get('trace-title').textContent = tr('Delivery trace', 'Ход доставки');
get('sender-title').textContent = tr('Sender', 'Отправитель');
get('store-title').textContent = tr('Server log', 'Журнал сервера');
get('recipient-title').textContent = tr('Recipient', 'Получатель');
get('last').textContent = tr('Jump to result', 'К итогу');
get('last').onclick = () => jump(frames.length - 1);
get('previous').textContent = tr('Previous event', 'Предыдущее событие');
get('next').textContent = tr('Next event', 'Следующее событие');

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

for (const [preset, title] of Object.entries(presets)) {
  const button = el('button', title);
  button.type = 'button';
  button.dataset.preset = preset;
  button.onclick = () => run(preset);
  button.addEventListener('lab-guide-run', () => run(preset, true));
  get('presets').append(button);
}

function describe({event, id, seq, cursor, replayed}) {
  const n = sequence(seq);
  const events = {
    start: () => tr('Both clients are connected. The log is empty.', 'Оба клиента подключены. Журнал пуст.'),
    send: () => tr(`The sender submits message ${id}.`, `Отправитель посылает сообщение ${id}.`),
    retry: () => tr(`The sender retries with the same client ID ${id}.`, `Отправитель повторяет запрос с тем же ID сообщения ${id}.`),
    commit: () => tr(`The server commits ${id} as row ${n}.`, `Сервер сохраняет ${id} как запись ${n}.`),
    reuse: () => tr(`The server finds ${id} in row ${n} and reuses its number.`, `Сервер находит ${id} в записи ${n} и возвращает её номер.`),
    ack: () => tr(`The sender receives an acknowledgement for ${n}.`, `Отправитель получает подтверждение для ${n}.`),
    'ack-lost': () => tr(`The acknowledgement for ${n} is lost after commit.`, `Подтверждение для ${n} теряется после записи.`),
    deliver: () => tr(`The live notification delivers ${n} to the recipient.`, `По уведомлению получатель загружает запись ${n}.`),
    'missed-signal': () => tr(`The offline recipient misses the notification for ${n}.`, `Получатель не в сети и пропускает уведомление для ${n}.`),
    disconnect: () => tr('The recipient goes offline.', 'Получатель теряет связь.'),
    reconnect: () => tr('The recipient reconnects.', 'Получатель снова подключается.'),
    'read-history': () => tr(
      `The recipient reads after ${sequence(cursor)} and applies ${replayed.map(sequence).join(', ')} in order.`,
      `Получатель читает журнал после ${sequence(cursor)} и добавляет по порядку записи ${replayed.map(sequence).join(', ')}.`,
    ),
    'ignore-signal': () => tr(`The live notification for ${n} arrives after replay. The client already has that row.`, `После чтения журнала приходит уведомление для ${n}. Эта запись уже есть у клиента.`),
  };
  return events[event]();
}

function list(id, entries) {
  const items = entries.map(([text, meta]) => {
    const item = el('li', text, 'message');
    item.append(el('small', meta));
    return item;
  });
  get(id).replaceChildren(...(items.length ? items : [el('li', tr('Empty', 'Пока пусто'), 'empty')]));
}

let runNumber = 0;
let currentRun;
function display() {
  const state = frames[index];
  get('event').textContent = describe(state);
  get('connection').textContent = state.online ? tr('Online', 'В сети') : tr('Offline', 'Не в сети');
  list('sender', Object.entries(state.sender).map(([id, seq]) => [
    names[id], seq == null ? tr(`Client ID ${id} · waiting for ACK`, `ID ${id} · ждёт подтверждения`) : `${id} · ${sequence(seq)}`,
  ]));
  for (const role of ['stored', 'delivered']) {
    list(role, state[role].map(({id, seq}) => [names[id], `${sequence(seq)} · ${id}`]));
  }
  const metrics = [
    [state.attempts, tr('Send attempts', 'Попыток отправки')],
    [state.stored.length, tr('Server log rows', 'Записей в журнале')],
    [state.duplicates, tr('Duplicates at recipient', 'Дублей у получателя')],
    [state.missing.length, tr('Stored rows not yet received', 'Записей ещё нет у получателя')],
  ];
  get('tiles').replaceChildren(...metrics.map(([value, label]) => {
    const tile = el('div', '', 'tile');
    tile.append(el('strong', String(value)), el('span', label));
    return tile;
  }));
  get('results').dataset.guideRun = JSON.stringify([
    currentRun.preset, currentRun.id, index === frames.length - 1 ? 'complete' : timer === null ? 'trace' : 'active',
  ]);
  [...get('timeline').querySelectorAll('button')].forEach((button, frame) => {
    button.setAttribute('aria-current', String(index === frame));
  });
  get('previous').disabled = index === 0;
  get('last').setAttribute('aria-disabled', String(index === frames.length - 1));
  get('next').disabled = index === frames.length - 1;
  get('play').textContent = timer !== null
    ? tr('Pause', 'Пауза')
    : index === frames.length - 1 ? tr('Replay', 'Повторить') : tr('Play', 'Воспроизвести');
}

function stop() {
  clearInterval(timer);
  timer = null;
}

function notifyPlayback(action) {
  if (!currentRun.guided) return;
  const detail = {preset: currentRun.preset, action};
  get('results').dispatchEvent(new CustomEvent('lab-guide-playback', {detail}));
  return detail.started;
}

function jump(frame) {
  stop();
  index = frame;
  display();
  notifyPlayback('seek');
}

function play() {
  timer = setInterval(() => {
    index += 1;
    if (index === frames.length - 1) stop();
    display();
  }, 1500);
  display();
}

get('previous').onclick = () => jump(index - 1);
get('next').onclick = () => jump(index + 1);
get('play').onclick = () => {
  if (timer !== null) {
    stop();
    display();
    notifyPlayback('pause');
  } else {
    const replaying = index === frames.length - 1;
    if (replaying) index = 0;
    play();
    notifyPlayback(replaying ? 'start' : 'resume');
  }
};

async function run(preset, guided = false) {
  stop();
  const id = ++runNumber;
  const buttons = [...get('presets').querySelectorAll('button')];
  buttons.forEach(button => { button.disabled = true; });
  get('status').textContent = tr('Loading experiment…', 'Загружаем эксперимент…');
  try {
    const response = await fetch('/api/run?' + new URLSearchParams({preset}));
    if (!response.ok) throw new Error(response.status);
    ({frames} = await response.json());
    currentRun = {preset, id, guided};
    index = 0;
    get('timeline').replaceChildren(...frames.map((frame, number) => {
      const item = el('li');
      const button = el('button', String(number + 1));
      button.type = 'button';
      button.setAttribute('aria-label', `${number + 1}. ${describe(frame)}`);
      button.onclick = () => jump(number);
      item.append(button);
      return item;
    }));
    // Start the trace when the recording starts, or after the guide falls back to text.
    if (guided) await notifyPlayback('start');
    get('results').hidden = false;
    get('clients').hidden = false;
    get('status').textContent = presets[preset];
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) display();
    else play();
  } catch {
    get('status').textContent = tr('Could not load this experiment. Try again.', 'Не удалось загрузить эксперимент. Попробуйте ещё раз.');
    if (frames.length) display();
    get('results').dataset.guideRun = JSON.stringify([preset, id, 'error']);
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}
