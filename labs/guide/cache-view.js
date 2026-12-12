import { createMap } from './cache-map.js';
import { mountCacheStory } from './cache-story.js';

// One column per second. The vertical line marks expiry, even before it happens.
function plot(points, field, label, floor) {
  const samples = points.filter(p => Number.isFinite(p[field]));
  const max = Math.max(floor, ...samples.map(p => p[field]));
  const bars = samples.map(p => {
    const height = 65 * p[field] / max;
    return `<rect data-second="${p.t}" x="${31 + 16 * (p.t + 10)}" y="${76 - height}" width="12" height="${Math.max(2, height)}" rx="2">
      <title>${p.t} s · ${p[field]}</title></rect>`;
  }).join('');
  const peak = Math.max(0, ...samples.map(p => p[field]));
  const ticks = [-10,-5,0,5,8].map(t =>
    `<text x="${29 + 16 * (10+t)}" y="94" text-anchor="middle">${t > 0 ? '+' : ''}${t}</text>`).join('');
  return `<svg viewBox="0 0 330 100" role="img" aria-label="${label} · ${samples.length ? peak : '—'}">
    <path d="M29 11H317 M29 44H317 M29 76H317" stroke="var(--bd)"/>
    <text x="23" y="15" text-anchor="end">${max}</text>
    <text x="23" y="79" text-anchor="end">0</text>${ticks}
    ${bars}<path class="cursor" stroke="currentColor" stroke-width="2"/><path d="M189 4V80" stroke="var(--warn)" stroke-width="2" stroke-dasharray="4 3"/>
  </svg>`;
}

export function mountCacheView(ui, tr, openGuide, guide) {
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
  tabs.innerHTML = `<button id="brief">${tr('Story', 'Объяснение')}</button>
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
  const series = [
    ['attempts', tr('DB attempts / s','Обращения к БД / с'), 10],
    ['queue', tr('Waiting in the DB queue','Запросы в очереди БД'), 12],
    ['otherErrors', tr('Other item errors / s','Ошибки других товаров / с'), 5],
  ];
  scene.innerHTML = `
    <div id="story"><strong id="phase"></strong><span id="why"></span></div>
    <div id="timeline">
      <label for="second" id="time"></label>
      <input id="second" type="range" min="-10" max="7" step="1" value="-10">
      <button id="follow"></button>
    </div>
    <div id="totals"><strong id="interval"></strong><span id="error-count"></span><span id="delay"></span><span id="limited"></span><span id="baseline"></span></div>
    <div id="plots">${series.map(([field,title]) => `<div class="plot" id="${field}">
      <div>${title}<b></b></div><div class="bars"></div></div>`).join('')}</div>
    <div id="axis">${tr('Select a bar to inspect that second. The dashed line marks the trigger. Open a node for details.',
      'Нажмите на столбик, чтобы разобрать секунду. Пунктир отмечает событие. Нажмите на узел для подробностей.')}</div>
    <button id="resume-guide" hidden>${tr('Back to guided experiments','К пошаговым опытам')}</button>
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
  const flow = createMap(ui, tr);
  get('timeline').after(flow.map);
  const story = mountCacheStory(ui, tr, guide, flow);
  let mode = new URLSearchParams(location.search).get('mode') === 'story' ? 'brief' : 'analysis';
  let step, runId, phase, sample, selected, hover, visibleRun;
  let fullMode = false, manualId;
  const isManual = () => manualId != null && manualId === sample?.run?.at && runId !== manualId;
  get('resume-guide').onclick = () => {
    manualId = undefined;
    render();
    get('step').focus();
  };
  const range = get('second');
  const unit = tr(' s', ' с');
  function setMetrics(open) {
    numbers.hidden = !open;
    metrics.setAttribute('aria-expanded', String(open));
    metrics.textContent = open ? tr('Hide measurements','Скрыть измерения') : tr('All measurements','Все измерения');
  }
  function modes(full = false) {
    story.show(!full && mode === 'brief');
    toggle.textContent = tr('Engineering', 'Инженерный');
    toggle.removeAttribute('aria-expanded');
    toggle.removeAttribute('aria-controls');
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(full ? b === toggle : b.id === mode));
    get('plots').hidden = get('axis').hidden = full || mode === 'brief';
    if (full !== fullMode) {
      fullMode = full;
      setMetrics(false);
      (full ? tabs : get('feedback')).after(scene);
    }
    hover = undefined;

  }
  for (const id of ['brief', 'analysis']) get(id).onclick = async () => {
    mode = id;
    if (mode === 'brief') setMetrics(false);
    if (get('walkthrough').hidden) {
      manualId = sample?.run?.at !== runId ? sample?.run?.at : undefined;
      await openGuide();
    }
    else { modes(); render(); }
    get(id).focus({preventScroll: true});
  };
  function explain(p, run) {
    if (!p) {
      if (fullMode) return tr('Choose an experiment below. Arrows show requests and replies.',
        'Запустите опыт ниже. Стрелки покажут путь запроса, а цвет выделит перегрузку.');
      return step?.preset === 'lease'
        ? tr('One app reloads the phone. Will other items still fail?', 'Смартфон загрузит одно приложение. Останутся ли ошибки у других товаров?')
        : tr('A phone is on sale. Why might another shopper fail to open a case?', 'На смартфон скидка. Почему у другого покупателя может не открыться чехол?');
    }
    const cold = run.trigger === 'cold' && p.t >= 0;
    const wave = run.trigger === 'wave';
    const cause = cold ? tr('The cache was cleared. ', 'Кэш очистили. ')
      : wave && p.queue ? tr('Many listings need a refresh. ', 'Многим карточкам нужно обновление. ')
      : p.popular > 1 ? tr(`The app tried to load one phone listing ${p.popular} times. `, `Попыток загрузить одну карточку смартфона — ${p.popular}. `) : '';
    if (p.rejected) return cause + tr('All 12 waiting slots filled up. The database refused new reads.',
      'Все 12 мест в очереди заняты. База отклонила новые запросы.');
    if (p.shed) return cause + tr('The app stopped extra loads at its own limit, before they reached the database.',
      'Приложение достигло лимита загрузок и отклонило лишние запросы до базы.');
    if (p.otherTimeouts) return cause + tr('Other items timed out after 250 ms. The database still finishes accepted reads.',
      'Другие товары не дождались ответа за 250 мс. База продолжает выполнять принятые запросы.');
    if (p.timeouts) return cause + tr('The app ran out of time waiting for the phone. Accepted reads can keep running.',
      'Приложение не дождалось карточки смартфона. Принятые запросы могут ещё выполняться.');
    if (p.errors) return cause + tr('Some requests failed. Check the app and database connections.',
      'Часть запросов завершилась ошибкой. Проверьте связь с приложением и базой.');
    if (p.servedStale) return tr('Shoppers see the older copy while the app refreshes it in the background.',
      'Покупатели видят прежнюю копию, пока приложение обновляет её в фоне.');
    if (p.early) return tr('The app started a refresh while the cached copy was still valid.',
      'Приложение начало обновление заранее, пока копия в кэше ещё действовала.');
    if (run.cfg.lease && p.popular === 1 && p.phoneWaited && run.trigger === 'hot') return tr(
      `One read for the phone. Requests served by waiting for a shared copy: ${p.phoneWaited}.`,
      `За смартфоном в базу сходили один раз. Запросов, которые дождались общей копии, — ${p.phoneWaited}.`);
    if (run.cfg.lease && p.popular === 1) return cause + tr('One app reloads the phone. The others can wait for its copy.',
      'Право на загрузку смартфона получило одно приложение. Остальные могут дождаться его копии.');
    if (p.popular > 1) return cause + (run.cfg.single
      ? tr('Each app combines reads locally. Different instances still compete for workers.',
        'Каждое приложение объединяет запросы только у себя. Разные экземпляры всё ещё занимают места в базе.')
      : tr('Each read takes a worker for 900 ms. Other products compete for the same four workers.',
        'Загрузка занимает место на 900 мс. В базе всего четыре места для всех товаров.'));
    if (p.queue) return cause + tr('All four workers were busy. New reads had to wait.',
      'Все четыре обработчика были заняты. Новым запросам пришлось ждать.');
    if (p.reuse) return tr('Waiting shoppers received the shared copy.', 'Покупатели дождались общей копии.');
    if (p.t >= 0 && run.trigger === 'hot' && p.phoneHits) return tr('The phone is served from cache again. Other items can reach the database without queuing.',
      'Кэш снова отдаёт карточку смартфона. Другие товары попадают в базу без очереди.');
    return cause + tr('The app returns cached items directly. Missing listings need a database read.',
      'Готовые карточки приложение сразу отдаёт из кэша. За недостающими обращается к базе.');
  }

  function drawFlow(p) {
    if (story.visible()) return;
    const count = key => p ? p[key] ?? 0 : '—';
    flow.draw(p, visibleRun?.run, {
      moving:scene.classList.contains('running'),
      example:p?.t === 0 ? story.matchedItem(visibleRun.run) : undefined,
    });
    get('interval').textContent = p ? tr('In this second', 'За эту секунду') : tr('Per second','За секунду');
    get('error-count').textContent = tr('Other item errors · ', 'Ошибки других товаров · ') + count('otherErrors');
    get('delay').textContent = tr('App timeouts · ', 'Тайм-ауты приложения · ') + count('timeouts');
    get('limited').textContent = tr('App refused · ', 'Отказы приложения · ') + count('shed');
    for (const [id,key] of [['error-count','otherErrors'], ['delay','timeouts'], ['limited','shed']]) {
      get(id).classList.toggle('bad', !!p?.[key]);
    }
  }

  function drawSecond() {
    const {run, points} = visibleRun || {points: []};
    const latest = points.at(-1);
    // An unrelated spike can exceed the protected load. Compare both runs at expiry.
    const early = run?.trigger === 'hot' && points.find(p => p.early);
    const eventPoint = early || points.find(p => p.t === 0) || latest;
    const pinned = hover ?? selected;
    const p = points.find(point => point.t === pinned) ?? (run?.active ? latest : eventPoint);
    const hot = run?.trigger === 'hot' && !run.cfg.xfetch;
    const event = run?.trigger === 'cold' ? tr('Cache flush','Очистка кэша') : tr('Trigger','Событие');
    const interrupted = sample?.error || (!fullMode && phase === 'error');
    const stage = interrupted ? tr('Run interrupted','Опыт прерван')
      : !run ? tr('Before you start','Перед запуском')
      : pinned != null && run.active ? tr('Inspecting a second','Разбор секунды')
      : !run.active ? tr('Finished','Итог')
      : hot ? (run.elapsed < 0
        ? tr('Expiry in ', 'До истечения ') + Math.ceil(-run.elapsed) + unit
        : run.elapsed < 1 ? tr('Copy expired','Срок истёк')
        : tr('After expiry · +','После истечения · +') + Math.floor(run.elapsed) + unit)
      : event + ' · ' + (run.elapsed >= 0 ? '+' : '') + Math.floor(run.elapsed) + unit;
    get('phase').textContent = ((fullMode || isManual()) && run ? visibleRun.title + ' · ' : '') + stage;
    get('why').textContent = interrupted ? tr('Check the connection and restart.', 'Проверьте соединение и повторите запуск.') : explain(p, run);
    get('timeline').hidden = !p;
    scene.classList.toggle('running', !!run?.active && pinned == null);
    if (p) {
      const follow = run.active ? tr('Live','Сейчас') : tr('Event','Событие');
      const suffix = p.t > 0 ? '+' + p.t : String(p.t);
      const prefix = pinned == null ? follow : tr('Selected','Выбрано');
      const partial = run.active && run.elapsed < p.t + 1;
      const stamp = prefix + ' · ' + suffix + unit + (partial ? tr(' (partial)', ' (идёт)') : '');
      get('time').textContent = stamp;
      range.value = p.t;
      range.setAttribute('aria-valuetext', stamp);
      get('follow').textContent = run.active ? tr('Back to live','К текущему моменту') : tr('Show event','К событию');
      get('follow').disabled = pinned == null;
    }
    drawFlow(p);
    const warm = points.filter(q => q.t < 0 && q.t < run.elapsed - 1);
    const baseline = get('baseline');
    baseline.hidden = !warm.length || p.t < 0;
    if (!baseline.hidden) baseline.textContent = tr('DB reads/s before trigger ≈ ', 'До события ≈ ') +
      Math.round(warm.reduce((sum,q) => sum + q.attempts, 0) / warm.length) + tr('', ' обращений к БД/с');
    for (const [field] of series) {
      const card = get(field);
      card.querySelector('b').textContent = p?.[field] ?? '—';
      if (p) card.querySelector('.cursor')?.setAttribute('d', 'M' + (37 + 16 * (p.t + 10)) + ' 4V80');
    }
    for (const svg of document.querySelectorAll('#charts svg')) {
      const marker = svg.querySelector('.cursor');
      if (!marker) continue;
      const {width,height} = svg.viewBox.baseVal;
      marker.setAttribute('d', p && fullMode ? 'M' + (40 + (p.t + 10) * (width - 53) / 18) + ' 8V' + (height-22) : '');
    }
  }

  const lastPlots = new Map();
  function render() {
    const manual = !fullMode && isManual() && !sample.error;
    get('walkthrough').classList.toggle('manual', manual);
    get('resume-guide').hidden = !manual || sample.run.active;
    const valid = sample?.run && !sample.error && (fullMode || manual || sample.run.at === runId);
    const data = valid ? sample : null;
    const {run, points, tiles} = data || {points: []};
    if (run?.at !== visibleRun?.run.at) selected = hover = undefined;
    visibleRun = data;
    summary.hidden = !summary.childElementCount || !!run?.active;
    for (const [field,label,floor] of series) {
      const html = plot(points, field, label, floor);
      if (lastPlots.get(field) === html) continue;
      get(field).querySelector('.bars').innerHTML = html;
      lastPlots.set(field, html);
    }
    drawSecond();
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
  function select(t) {
    hover = undefined;
    selected = t;
    drawSecond();
  }
  range.oninput = () => {
    if (visibleRun) select(Math.min(range.valueAsNumber, visibleRun.points.at(-1).t));
  };
  get('follow').onclick = () => select(undefined);
  for (const panel of [get('plots'), document.querySelector('#charts')]) {
    function secondAt(event) {
      const svg = event.target.closest('svg');
      if (!svg || !visibleRun) return;
      const x = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse()).x;
      const index = panel === get('plots') ? Math.floor((x-29)/16) : Math.round((x-40)*18/(svg.viewBox.baseVal.width-53));
      return visibleRun.points[index]?.t;
    }
    panel.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse' || selected != null || panel.hidden) return;
      const t = secondAt(e);
      if (hover === t) return;
      hover = t;
      drawSecond();
    });
    panel.addEventListener('pointerleave', () => {
      if (hover != null) { hover = undefined; drawSecond(); }
    });
    panel.addEventListener('click', e => {
      const t = secondAt(e);
      if (t == null) return;
      select(t === selected ? undefined : t);
      if (fullMode) scene.scrollIntoView({block:'nearest'});
    });
  }
  document.addEventListener('cache-sample', e => {
    const previous = sample;
    sample = e.detail;
    story.sample(sample);
    if (sample.run?.active && !['naive','lease'].includes(sample.run.name)) manualId = sample.run.at;
    if (!previous || fullMode || runId != null || sample.error || previous?.error ||
        isManual() || previous?.run?.at !== sample.run?.at) render();
  });
  return {
    compare,
    update(selected, id, state) {
      if (id !== runId || selected !== step) setMetrics(false);
      step = selected;
      runId = id;
      phase = state;
      if (state === 'error') story.fail();
      if (!get('walkthrough').hidden) modes();
      render();
    },
    full() { modes(true); render(); },
    follow() {
      if (story.visible()) return;
      scene.focus({preventScroll: true});
      if (fullMode) return scene.scrollIntoView({block:'start'});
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
