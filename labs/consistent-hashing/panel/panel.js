const lang = document.documentElement.lang;
const tr = (en, ru) => lang === 'ru' ? ru : en;
const get = id => document.getElementById(id);
const format = new Intl.NumberFormat(lang, {style: 'percent', maximumFractionDigits: 1});
const integer = new Intl.NumberFormat(lang);
document.documentElement.lang = lang;
document.title = get('title').textContent = tr('Consistent hashing lab', 'Лабораторная: консистентное хеширование');
document.querySelector(`nav a[href="?lang=${lang}"]`).setAttribute('aria-current', 'true');
get('experiment-title').textContent = tr('Experiments', 'Эксперименты');
get('result-title').textContent = tr('Shard placement', 'Распределение по шардам');

const defaults = {algorithm: 'modulo', nodes: 4, change: 'add', replicas: 128, hot_percent: 0};
const presets = {
  modulo: [tr('Modulo', 'Остаток от деления'), {}],
  sparse: [tr('One token per node', 'Один токен на узел'), {algorithm: 'ring', replicas: 1}],
  ring: [tr('128 tokens per node', '128 токенов на узел'), {algorithm: 'ring'}],
  hot: [tr('Hot key', 'Горячий ключ'), {algorithm: 'ring', hot_percent: 40}],
};
const form = get('settings');
let busy = false;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function field(name, title, details) {
  const label = element('label', title);
  const input = element(Array.isArray(details) ? 'input' : 'select');
  input.name = name;
  if (Array.isArray(details)) {
    input.type = 'number';
    [input.min, input.max] = details;
    input.required = true;
  } else {
    for (const [value, text] of Object.entries(details)) input.add(new Option(text, value));
  }
  input.value = defaults[name];
  label.append(input);
  form.append(label);
}

field('algorithm', tr('Placement', 'Распределение'), {modulo: tr('Modulo', 'Остаток'), ring: tr('Hash ring', 'Кольцо')});
field('nodes', tr('Nodes before change', 'Узлов до изменения'), [2, 16]);
field('change', tr('Topology change', 'Изменение'), {add: tr('Add a node', 'Добавить узел'), remove: tr('Remove N1', 'Убрать N1')});
field('replicas', tr('Ring tokens per node', 'Токенов на узел'), [1, 256]);
field('hot_percent', tr('Share directed to one key, %', 'Доля запросов на один ключ, %'), [0, 90]);
const hint = element('p', tr(
  'At 40%, 40 out of every 100 requests target one key. The remaining 60 are spread across all keys, including that key.',
  'При 40% из каждых 100 запросов 40 направляются на один ключ. Остальные 60 распределяются по всем ключам, включая этот.'
));
hint.id = 'hot-share';
form.elements.hot_percent.setAttribute('aria-describedby', hint.id);
form.after(hint);
form.append(element('button', tr('Run with these settings', 'Запустить с этими настройками')));
form.onsubmit = event => {
  event.preventDefault();
  run(Object.fromEntries(new FormData(form)));
};

for (const [name, [title, settings]] of Object.entries(presets)) {
  const button = element('button', title);
  button.dataset.preset = name;
  button.type = 'button';
  button.setAttribute('aria-pressed', 'false');
  button.onclick = () => {
    const values = {...defaults, ...settings};
    for (const [key, value] of Object.entries(values)) form.elements[key].value = value;
    run(values, name);
  };
  get('examples').append(button);
}

function reading(share, title, className) {
  const cell = element('div', '', `reading ${className}`);
  const track = element('div', '', 'track');
  const fill = element('div', '', 'fill');
  fill.style.width = (share * 100) + '%';
  track.append(fill);
  const value = element('span', format.format(share));
  value.setAttribute('aria-label', title + ': ' + value.textContent);
  cell.append(track, value);
  return cell;
}

function graph(title, shards, result) {
  const plot = element('figure', '', 'plot');
  plot.append(element('figcaption', title));
  for (const shard of shards) {
    const row = element('div', '', 'row');
    const bars = element('div');
    bars.append(
      reading(shard.keys / result.key_count, tr('Keys', 'Ключи'), 'keys'),
      reading(shard.requests / result.request_count, tr('Traffic', 'Трафик'), 'request'),
    );
    row.append(element('b', 'N' + (shard.node + 1)), bars);
    plot.append(row);
  }
  return plot;
}

function render(result) {
  const tiles = [
    [format.format(result.moved / result.key_count), tr('Keys moved', 'Ключи, сменившие узел')],
    [integer.format(result.moved), tr('Moved keys out of ', 'Перенесено ключей из ') + integer.format(result.key_count)],
    [format.format(Math.max(...result.after.map(shard => shard.keys)) / result.key_count), tr('Largest shard by keys', 'Наибольшая доля ключей')],
    [format.format(Math.max(...result.after.map(shard => shard.requests)) / result.request_count), tr('Busiest shard by traffic', 'Наибольшая доля трафика')],
  ];
  get('tiles').replaceChildren(...tiles.map(([value, label]) => {
    const tile = element('div', '', 'tile');
    tile.append(element('strong', value), element('span', label));
    return tile;
  }));
  get('legend').replaceChildren(element('span', tr('Keys', 'Ключи')), element('span', tr('Traffic', 'Трафик')));
  get('plots').replaceChildren(graph(tr('Before', 'До изменения'), result.before, result),
    graph(tr('After', 'После изменения'), result.after, result));
  get('results').hidden = false;
}

let runNumber = 0;
async function run(values, preset) {
  if (busy) return;
  busy = true;
  const id = ++runNumber;
  const buttons = [...document.querySelectorAll('main button')];
  buttons.forEach(button => { button.disabled = true; });
  get('status').textContent = tr('Calculating…', 'Считаем…');
  try {
    const response = await fetch('/api/measure?' + new URLSearchParams(values));
    if (!response.ok) throw new Error(response.status);
    render(await response.json());
    get('tiles').dataset.guideRun = JSON.stringify([preset ?? '', id, 'complete']);
    document.querySelectorAll('[data-preset]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.preset === preset));
    });
    get('status').textContent = tr('All bars use a 0–100% scale.', 'Для всех полос используется шкала 0–100%.');
  } catch {
    get('tiles').dataset.guideRun = JSON.stringify([preset ?? '', id, 'error']);
    get('status').textContent = tr('Could not run the experiment. Check the settings and try again.', 'Не удалось запустить опыт. Проверьте настройки и попробуйте снова.');
  } finally {
    busy = false;
    buttons.forEach(button => { button.disabled = false; });
  }
}
run(defaults, 'modulo');
