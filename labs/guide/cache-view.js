// One column per second. The vertical line marks expiry, even before it happens.
function plot(points, field, label, floor) {
  const samples = points.filter(p => Number.isFinite(p[field]));
  const max = Math.max(floor, ...samples.map(p => p[field]));
  const bars = samples.map(p => {
    const height = 65 * p[field] / max;
    return `<rect x="${31 + 16 * (p.t + 10)}" y="${76 - height}" width="12" height="${Math.max(2, height)}" rx="2">
      <title>${p.t} s · ${p[field]}</title></rect>`;
  }).join('');
  const peak = Math.max(0, ...samples.map(p => p[field]));
  const ticks = [-10,-5,0,5,8].map(t =>
    `<text x="${29 + 16 * (10+t)}" y="94" text-anchor="middle">${t > 0 ? '+' : ''}${t}</text>`).join('');
  return `<svg viewBox="0 0 330 100" role="img" aria-label="${label} · ${samples.length ? peak : '—'}">
    <path d="M29 11H317 M29 44H317 M29 76H317" stroke="var(--bd)"/>
    <text x="23" y="15" text-anchor="end">${max}</text>
    <text x="23" y="79" text-anchor="end">0</text>${ticks}
    ${bars}<path d="M189 4V80" stroke="var(--warn)" stroke-width="2" stroke-dasharray="4 3"/>
  </svg>`;
}

const icons = [
  '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  '<path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5M3 12a9 3 0 0 0 18 0"/>',
  '<path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"/>',
];

export function mountCacheView(ui, tr, openGuide) {
  const get = id => ui.getElementById(id);
  const toggle = get('toggle');
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/guide/cache-view.css';
  ui.append(style);
  document.body.classList.add('cache-guide');
  const tabs = document.createElement('div');
  tabs.id = 'modes';
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', tr('Display mode', 'Режим просмотра'));
  tabs.innerHTML = `<button id="brief">${tr('Brief', 'Кратко')}</button>
    <button id="analysis">${tr('Live analysis', 'Разбор')}</button>`;
  toggle.before(tabs);
  tabs.append(toggle);
  const controls = get('run').parentElement;
  controls.id = 'controls';
  controls.append(get('listen'), get('replay'));
  const scene = document.createElement('section');
  scene.id = 'scene';
  scene.tabIndex = -1;
  scene.setAttribute('aria-label', tr('Request path', 'Путь запроса'));
  get('feedback').after(scene);
  const parts = [tr('Shoppers','Покупатели'), tr('Cache','Кэш'), tr('Database','База данных'), tr('DB queue','Очередь БД')];
  const series = [
    ['attempts', tr('DB attempts / s','Обращения к БД / с'), 10],
    ['queue', tr('Waiting in the DB queue','Запросы в очереди БД'), 12],
    ['otherErrors', tr('Other item errors / s','Ошибки других товаров / с'), 5],
  ];
  scene.innerHTML = `
    <div id="story"><strong id="phase"></strong><span id="why"></span></div>
    <div id="flow">${parts.map((label, i) => `<div class="node">
      <div><svg viewBox="0 0 24 24" aria-hidden="true">${icons[i]}</svg>${label}</div>
      <strong id="value${i}"></strong><span id="label${i}"></span>
    </div>`).join('')}</div>
    <div id="pressure">
      <div><span id="work-label"></span><span class="slots" id="workers" aria-hidden="true"></span></div>
      <div><span id="wait-label"></span><span class="slots" id="waiting" aria-hidden="true"></span></div>
    </div>
    <div id="totals"><span id="error-count"></span><span id="delay"></span></div>
    <div id="plots">${series.map(([field,title]) => `<div class="plot" id="${field}">
      <div>${title}<b></b></div><div class="bars"></div></div>`).join('')}</div>
    <div id="axis">${tr('Seconds relative to expiry. The dashed line marks expiry. The last second may be partial.',
      'Время в секундах. Пунктир — момент истечения записи. Последняя секунда может быть неполной.')}</div>
    <section id="numbers" hidden tabindex="-1" aria-labelledby="numbers-title">
      <h3 id="numbers-title">${tr('All measurements for this run','Все измерения текущего запуска')}</h3><dl></dl>
    </section>`;
  const summary = document.createElement('section');
  summary.id = 'changes';
  summary.hidden = true;
  get('comparison').before(summary);
  function compare(saved) {
    const baseline = saved.get('expiry'), protectedRun = saved.get('lease');
    summary.hidden = !baseline || !protectedRun;
    if (summary.hidden) {
      summary.replaceChildren();
      return;
    }
    const title = document.createElement('h3');
    title.textContent = tr('Saved runs · unprotected → one loader', 'Сохранённые опыты · без защиты → один загрузчик');
    const results = document.createElement('div');
    // Saved cards keep the panel's tile order and the language of each run.
    for (const [i, label] of [[0, tr('Load attempts','Попытки загрузки')], [2, tr('Peak queue','Пик очереди')], [3, tr('Other item errors','Ошибки других товаров')]]) {
      const metric = result => result.lines[i]?.split(': ').at(-1) || '—';
      const row = document.createElement('span');
      const pair = document.createElement('b');
      pair.textContent = metric(baseline) + ' → ' + metric(protectedRun);
      row.append(label, pair);
      results.append(row);
    }
    summary.replaceChildren(title, results);
  }
  const numbers = get('numbers');
  const metrics = get('metrics');
  metrics.setAttribute('aria-controls', 'numbers');
  const nodes = scene.querySelectorAll('.node');
  for (const [id, count] of [['workers',4],['waiting',12]]) {
    for (let i = 0; i < count; i++) get(id).append(document.createElement('i'));
  }
  function pressure(id, amount) {
    Array.from(get(id).children).forEach((slot, i) => slot.classList.toggle('used', i < amount));
  }
  let mode = 'analysis';
  let step, runId, phase, sample;
  function setMetrics(open) {
    numbers.hidden = !open;
    metrics.setAttribute('aria-expanded', String(open));
    metrics.textContent = open ? tr('Hide measurements','Скрыть измерения') : tr('All measurements','Все измерения');
  }
  function modes(full = false) {
    toggle.textContent = tr('All experiments and settings', 'Все опыты и настройки');
    toggle.removeAttribute('aria-expanded');
    toggle.removeAttribute('aria-controls');
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(full ? b === toggle : b.id === mode));
    get('plots').hidden = get('axis').hidden = get('pressure').hidden = mode === 'brief';

  }
  for (const id of ['brief', 'analysis']) get(id).onclick = async () => {
    mode = id;
    if (mode === 'brief') setMetrics(false);
    if (get('walkthrough').hidden) await openGuide();
    else modes();
    get(id).focus({preventScroll: true});
  };
  function node(i, value, label) {
    get('value'+i).textContent = value;
    get('label'+i).textContent = label;
  }
  function render() {
    if (!step || get('walkthrough').hidden) return;
    const lease = step.preset === 'lease';
    const valid = runId != null && sample?.run?.at === runId && !sample.error;
    const {run, hot, points, tiles, users} = valid ? sample : {points: []};
    const expired = run?.elapsed >= 0;
    const done = phase === 'complete' && valid;
    const attempts = hot?.attempts || 0;
    const queue = tiles?.[2][0] || 0;
    const errors = tiles?.[3][0] || 0;
    const filled = expired && Object.entries(users).some(([t, row]) => +t >= 0 && row.hot_hit);
    const seconds = Math.ceil(-run?.elapsed);
    const unit = tr(' s', ' с');
    const stage = phase === 'error' ? tr('Run interrupted','Опыт прерван')
      : !run ? tr('Before you start','Перед запуском')
      : done ? tr('Result','Итог')
      : !expired ? tr('Expiry in ', 'До истечения ') + seconds + unit
      : run.elapsed < 1 ? tr('Copy expired', 'Срок истёк')
      : tr('After expiry · +', 'После истечения · +') + Math.floor(run.elapsed) + unit;
    const why = phase === 'error' ? tr('Check the connection and restart the experiment.', 'Проверьте соединение и запустите опыт ещё раз.')
      : !run ? (lease
      ? tr('Only one app can reload the phone. Will other items still fail?', 'Смартфон загрузит одно приложение. Останутся ли ошибки у других товаров?')
      : tr('A phone is on sale. Why might a shopper fail to open a case?', 'На смартфон скидка. Почему у другого покупателя может не открыться чехол?'))
      : !expired ? tr('The cache serves the phone. Watch the database when the copy expires.',
        'Пока кэш отдаёт карточку смартфона, база обслуживает другие товары. Следите за очередью.')
      : !attempts ? tr('The cached copy expired. Waiting for a read.', 'Копия устарела. Ждём первый запрос.')
      : lease && attempts === 1 ? tr('One app reloads the phone. The others wait for its copy, saving database work.',
        'Одно приложение загружает карточку, остальные ждут копию. Базе не приходится повторять работу.')
      : queue >= 12 ? tr('Repeated reads filled all 12 waiting slots. Even unrelated items can fail.',
        'Повторные чтения заняли все 12 мест в очереди. Из-за этого запросы других товаров тоже могут завершиться ошибкой.')
      : tr('Each extra read competes with other items for four database workers.',
        'Каждая лишняя загрузка отнимает у других товаров одно из четырёх рабочих мест в базе.');
    get('phase').textContent = stage;
    get('why').textContent = why;
    scene.classList.toggle('running', !!run?.active);
    scene.classList.toggle('expired', !!expired);
    nodes[2].classList.toggle('alarm', attempts > 1);
    nodes[3].classList.toggle('alarm', queue >= 12);
    const rate = run?.cfg.rate ?? sample?.defaults?.rate;
    node(0, rate ? rate + tr(' / s', ' / с') : '—', tr('Target requests','Запросов по плану'));
    node(1, !run ? tr('Phone','Смартфон') : !expired ? tr('Fresh','В кэше') : filled ? tr('Refilled','Обновлён') : tr('Expired','Промах'),
      tr('Phone listing','Карточка смартфона'));
    node(2, run ? attempts : '—', tr('Phone load attempts','Попыток загрузить карточку'));
    node(3, (run ? queue : '—') + ' / 12', tr('Peak waiting slots used','Занято мест на пике'));
    const workers = tiles?.[1][0] || 0;
    pressure('workers', workers);
    pressure('waiting', queue);
    get('work-label').textContent = tr('Busy workers at peak', 'Занято на пике') + ' · ' + (run ? workers : '—') + tr(' of 4 workers', ' из 4 обработчиков БД');
    get('wait-label').textContent = tr('Queue at peak', 'Очередь на пике') + ' · ' + (run ? queue : '—') + tr(' of 12 slots', ' из 12 мест');
    get('error-count').textContent = tr('Other item errors · ', 'Ошибки других товаров · ') + (run ? errors : '—');
    get('delay').textContent = tr('Peak p99 latency · ', 'Пик задержки p99 · ') + (run ? tiles[5][0] : '—');
    summary.hidden = !summary.childElementCount || (!done && !!run);
    for (const [field,label,floor] of series) {
      const card = get(field);
      const values = points.map(p => p[field]).filter(Number.isFinite);
      card.querySelector('b').textContent = values.length ? tr('Peak ', 'Пик ') + Math.max(...values) : '—';
      card.querySelector('.bars').innerHTML = plot(points, field, label, floor);
    }
    if (run && !numbers.hidden) {
      const list = numbers.querySelector('dl');
      list.replaceChildren(...tiles.flatMap(([value, label]) => {
        const name = document.createElement('dt'), n = document.createElement('dd');
        name.textContent = label;
        n.textContent = value;
        return [name, n];
      }));
    }
  }
  document.addEventListener('cache-sample', e => {
    const initial = !sample;
    sample = e.detail;
    if (initial || (runId != null && (sample.run?.active || phase === 'active' || sample.error))) render();
  });
  return {
    compare,
    update(selected, id, state) {
      if (id !== runId || selected !== step) setMetrics(false);
      step = selected;
      runId = id;
      phase = state;
      if (!get('walkthrough').hidden) modes();
      render();
    },
    full() { modes(true); },
    follow() {
      scene.focus({preventScroll: true});
      if (scene.getBoundingClientRect().bottom > innerHeight) {
        const start = scene.offsetHeight + controls.offsetHeight + 60 > innerHeight ? scene : controls;
        start.scrollIntoView({block: 'start'});
      }
    },
    toggleMetrics() {
      setMetrics(numbers.hidden);
      render();
      if (!numbers.hidden) {
        numbers.focus({preventScroll: true});
        numbers.scrollIntoView({block: 'nearest'});
      }
    },
  };
}
