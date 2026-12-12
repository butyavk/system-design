// Guided walkthrough of two real runs. Narration controls the pacing of the
// replay, never the load generator. Only measurements come from cache-sample.
export function mountCacheStory(ui, tr, guide, flow) {
  const get = id => ui.getElementById(id);
  const ru = document.documentElement.lang === 'ru';
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/guide/cache-story.css';
  ui.append(style);
  if (new URLSearchParams(location.search).get('mode') === 'story') {
    for (const link of document.querySelectorAll('.langs a')) {
      const url = new URL(link.href);
      url.searchParams.set('mode', 'story');
      link.href = url;
    }
  }
  const box = document.createElement('section');
  box.id = 'lesson';
  box.hidden = true;
  get('modes').after(box);
  box.innerHTML = `
    <div class="chapter"><span id="lesson-part"></span><div id="lesson-steps">${'<i></i>'.repeat(5)}</div>
      <button id="sound"></button></div>
    <div class="stage">
      <h2 id="lesson-title"></h2>
      <div id="lesson-stats"></div>
    </div>
    <div class="guide-note"><div id="lesson-text" role="status"></div>
      <div class="lesson-actions"><button id="continue-story"></button><button id="guess" hidden></button></div>
    </div>
    <div class="lesson-foot"><span id="lesson-hint"></span><button id="to-analysis">${tr('Explore the charts →','К графикам →')}</button></div>`;
  const main = get('continue-story'), other = get('guess'), sound = get('sound');
  const audio = new Audio();

  let stage = 'intro', visible = false, paused = false, muted = false;
  let data, previousId, observedId, first, second, choice, unavailable = false;
  let segment = 0, startTime = 0, elapsed = 0, frame, lastKey, lastSample;
  const playing = () => stage === 'first' || stage === 'second';
  const text = (id, value) => { get(id).textContent = value; };
  function meter(id, count) {
    Array.from(get(id).children).forEach((el, i) => el.classList.toggle('on', i < count));
  }
  function paint() {
    if (!visible) return;
    const result = stage === 'done';
    const question = stage === 'question';
    const reveal = stage === 'second' && elapsed < (ru ? 7 : 3);
    const busy = !playing() && !!data?.run?.active;
    const protectedRun = result || stage === 'second' && !reveal;
    const source = busy ? data : protectedRun ? second : first;
    const expired = stage === 'first' && elapsed >= (ru ? 11.5 : 10);
    const event = result || expired || reveal || question || protectedRun && elapsed >= 10;
    const chapter = result ? 4 : protectedRun ? 3 : reveal || question ? 2 : expired ? 1 : 0;
    const point = busy ? data.points.at(-1) : event ? source?.points.find(p => p.t === 0)
      : source?.points.filter(p => p.t < 0).at(-1);
    const original = first?.points.find(p => p.t === 0)?.example;
    const item = protectedRun ? second?.coldReads?.[original?.id] : original;
    // Invalidate on *every* new sample, including late responses from waiters.
    // A partial set of counters as the cache key used to freeze the waiter count.
    const key = [chapter,stage,paused,muted,unavailable,busy,choice,event,elapsed >= 7.7,elapsed >= 15.7,
      elapsed >= 19.5,elapsed >= 22,elapsed >= 17].join('/');
    if (lastKey === key && lastSample === source) return;
    lastKey = key;
    lastSample = source;
    box.dataset.state = stage;
    box.dataset.part = String(chapter);
    const focus = question || reveal ? 'case' : result ? 'buyers' : protectedRun
      ? (event && point?.phoneWaited ? 'cache' : 'apps') : expired
      ? (elapsed < 15.7 ? 'cache' : elapsed < 19.5 ? 'apps' : 'database') : 'cache';
    box.dataset.focus = focus;
    flow.draw(point, source?.run, {
      moving: busy || playing() && !paused, question, example:item,
      focusCase:question || reveal || result, preparing:protectedRun && !event,
      hideCase: !busy && (!item || !(question || reveal || result || protectedRun && event)),
    });
    meter('lesson-steps', chapter + 1);
    const parts = [tr('Sale','Распродажа'), tr('Expiry','Промах'),tr('Prediction','Прогноз'),
      tr('One loader','Аренда'),tr('Results','Итоги')];
    text('lesson-part', (chapter + 1) + ' / 5   ·   ' + parts[chapter]);
    text('lesson-title', busy ? data.title : [
      tr('Why can’t I buy a phone case?', 'Почему не получается купить чехол?'),
      tr('Four apps reload the same phone', 'Четыре приложения загружают один товар'),
      tr('What happens to the case?', 'А что будет с чехлом?'),
      tr('Who gets to reload the phone?', 'Кто теперь загрузит смартфон?'),
      tr('Same load, one change', 'Та же нагрузка, одно изменение'),
    ][chapter]);
    const stats = get('lesson-stats');
    stats.replaceChildren();
    const metric = (label, value) => {
      const item = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = value;
      item.append(label + ' ', strong);
      stats.append(item);
    };
    if (result) {
      for (const [i,label] of [[0,tr('Phone → DB','Смартфон → БД')],[2,tr('Peak queue','Пик очереди')],[3,tr('Other item errors','Ошибки других товаров')]]) {
        metric(label, first.tiles[i][0] + ' → ' + second.tiles[i][0]);
      }
    } else if (busy) {
      stats.textContent = tr('An experiment is already running','Сейчас идёт другой опыт');
    } else if (event && point) {
      if (reveal) {
        metric(tr('Other item refusals','Отказы по другим товарам'), point.otherRefused);
        metric(tr('Other item timeouts','Тайм-ауты по ним'), point.otherTimeouts);
      } else if (protectedRun) {
        metric(tr('DB reads · phone + others','В БД · смартфон + другие'), point.popular + ' + ' + (point.attempts - point.popular));
        metric(tr('Cached immediately','Сразу из кэша'), point.phoneHits);
        metric(tr('Waited','Дождались'), point.phoneWaited);
        metric(tr('Phone successes','Успешно по смартфону'), point.phoneOK + ' / ' + point.phoneIssued);
      } else {
        stats.textContent = tr(
          `Database attempts: ${point.attempts} = ${point.popular} for the phone + ${point.attempts - point.popular} for other items`,
          `Обращения к базе · ${point.attempts} = ${point.popular} за смартфоном + ${point.attempts - point.popular} за другими товарами`);
      }
    } else stats.textContent = protectedRun ? tr('The cache will grant one lease when the copy expires','Когда копия устареет, кэш выдаст одно право на загрузку')
      : tr('Each API checks the cache first','Каждое приложение сначала проверяет кэш');
    const failed = stage === 'failed';
    const answer = choice === 'wait' ? tr('Only if there is room. ', 'Только если есть место. ') : tr('Correct. ', 'Верно. ');
    const totals = result && first.points.reduce((v,p) => [v[0]+p.otherRefused,v[1]+p.otherTimeouts], [0,0]);
    const split = result && totals[0] + totals[1] === first.tiles[3][0];
    const before = split ? tr(`Across the first run, other items had ${totals[0]} refusals and ${totals[1]} timeouts. `,
      `В первом опыте по другим товарам зафиксировали отказы БД (${totals[0]}) и тайм-ауты (${totals[1]}). `) : '';
    text('lesson-text', failed ? tr('Run interrupted. Check the panel and restart.', 'Опыт прервался. Проверьте панель и запустите снова.')
      : busy ? tr('You can inspect its charts now.', 'Можно посмотреть графики текущего запуска.')
      : stage === 'intro' ? tr('Follow the phone and the case through two experiments. You’ll predict the outcome and change one rule.',
        'Проследите путь двух запросов. В середине вы предскажете судьбу чехла, а потом измените одно правило.')
      : question ? tr('A new case is missing from cache. If the queue is already full, what does the database do?',
        'Приложение не нашло чехол в кэше. Все места в базе и очереди заняты. Что сделает база с новым запросом?')
      : reveal ? answer + tr('A full queue means immediate refusal. A request already in the queue can still time out after 250 ms.',
        'Когда очередь полна, база сразу отказывает. Если запрос уже в очереди, приложение может не дождаться ответа за 250 мс.')
      : result ? before + (second.tiles[3][0] === 0 ? tr('Now other items succeed. Phone buyers still wait for the first read.',
        'Теперь другие товары открываются. Покупатели смартфона всё ещё ждут первую загрузку.')
        : tr('Other items still failed in this run.', 'В этом запуске остались ошибки других товаров.'))
      : protectedRun && !event ? tr('The cache will let just one app refill the listing. Watch the API boxes when it expires.',
        'Теперь у карточки будет один загрузчик. Следите за четырьмя API в момент истечения.')
      : protectedRun && point?.leases.some(Boolean) ? tr(
        `API ${point.leases.findIndex(Boolean)+1} won the lease. The other apps look for its copy in the cache instead of loading it again.`,
        `Аренду получило приложение API ${point.leases.findIndex(Boolean)+1}. Остальные проверяют кэш и забирают готовую копию.`)
      : protectedRun ? tr('Watch for the first load.', 'Ждём первую загрузку.')
      : expired && elapsed >= 19.5 ? tr('All items share four workers and twelve waiting slots. Look at the database.',
        'Посмотрите на базу. Для всех товаров есть четыре обработчика и двенадцать мест в очереди.')
      : expired ? tr('A phone read takes 900 ms. See how often each app asks the database for the same listing.',
        'Смартфон читается 900 мс. Число у каждого API показывает, сколько раз он пошёл в базу за той же карточкой.')
      : tr('Each request goes to one of four apps. A cached listing can return immediately, without a database read.',
        'Запрос получает одно из четырёх приложений. Если карточка есть в кэше, приложение сразу возвращает её покупателю.'));
    main.disabled = other.disabled = busy;
    main.textContent = question ? tr('Queue it','Поставит в очередь') : playing() ? (paused ? tr('▶ Resume','▶ Продолжить') : tr('Ⅱ Pause','Ⅱ Пауза'))
      : result || failed ? tr('↻ Replay','↻ Ещё раз') : tr('▶ Start the story','▶ Запустить с объяснением');
    other.hidden = !question;
    other.textContent = tr('Refuse it','Отклонит запрос');
    sound.textContent = muted ? tr('Sound off','Звук выключен') : tr('Sound on','Звук включён');
    sound.setAttribute('aria-pressed', String(!muted));
    text('lesson-hint', unavailable ? tr('Voice unavailable · text mode','Голос недоступен · показ с текстом')
      : result ? tr('Totals for both runs · diagram at expiry','Итоги двух запусков · схема в момент истечения')
      : paused ? tr('Story paused · measurements continue','Показ на паузе · замеры продолжаются')
      : question ? tr('Paused for your prediction','Пауза для ответа')
      : event ? tr('At expiry · second 0 · peak occupancy','Секунда 0 · пик занятости при истечении копии')
      : tr('Case = a first-time item · measured values','Чехол — пример редкого товара · числа из опыта'));
  }
  // RU edit of public/cache-film/short-wide.mp4: 0–19.36, 23.89–29.91,
  // 29.97–47.02 and 55.38–60.56. The original run's numbers are omitted.
  const breakAt = 25.38;
  let playId = 0;
  function halt() {
    playId++;
    cancelAnimationFrame(frame);
    audio.pause();
  }
  function fail() {
    if (!playing()) return;
    halt();
    stage = 'failed';
    paint();
  }
  function tick() {
    if (!playing() || paused || !visible) return;
    if (!unavailable && !audio.ended) {
      elapsed = Math.max(0, audio.currentTime - segment);
      startTime = performance.now() - elapsed * 1000;
    } else {
      elapsed = (performance.now() - startTime) / 1000;
    }
    const firstRun = stage === 'first';
    const record = firstRun ? first : second;
    const end = firstRun ? (ru ? breakAt : 18) : (ru ? 22.22 : 19);
    if (elapsed >= end && record && !record.run.active) {
      halt();
      stage = firstRun ? 'question' : 'done';
      paint();
      return;
    }
    paint();
    frame = requestAnimationFrame(tick);
  }
  function play() {
    const id = ++playId;
    paused = false;
    startTime = performance.now() - elapsed * 1000;
    function fallback() {
      if (id !== playId) return;
      unavailable = true;
      audio.pause();
      startTime = performance.now() - elapsed * 1000;
    }
    if (!unavailable) {
      audio.onerror = fallback;
      audio.play().catch(fallback);
      setTimeout(() => {
        if (id === playId && !audio.ended && audio.readyState < 2) fallback();
      }, 2000);
    }
    tick();
  }
  function pause() {
    halt();
    paused = true;
    paint();
  }
  function begin(index) {
    halt();
    previousId = data?.run?.at;
    observedId = undefined;
    if (!index) first = undefined;
    second = undefined;
    stage = index ? 'second' : 'first';
    if (!guide.start(index)) return fail();
    elapsed = 0;
    segment = ru && index ? breakAt : 0;
    unavailable = false;
    const file = ru ? 'ru/story' : index ? 'en/lease' : 'en/expiry';
    const path = '/guide/audio/cache-stampede/' + file + '.mp3';
    if (audio.getAttribute('src') !== path) audio.src = path;
    audio.currentTime = segment;
    play();
    main.focus({preventScroll:true});
    if (main.getBoundingClientRect().bottom > innerHeight) box.scrollIntoView({block:'start'});
  }
  main.onclick = () => {
    if (playing()) return paused ? play() : pause();
    choice = 'wait';
    begin(stage === 'question' ? 1 : 0);
  };
  other.onclick = () => { choice = 'reject'; begin(1); };
  sound.onclick = () => { muted = !muted; audio.muted = muted; paint(); };
  get('to-analysis').onclick = () => get('analysis').click();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing() && !paused) pause();
  });
  return {
    visible: () => visible,
    matchedItem(run) {
      if (!second || second.run.at !== run?.at) return;
      const id = first?.points.find(p => p.t === 0)?.example?.id;
      return second.coldReads?.[id];
    },
    show(on) {
      if (visible === on) return;
      visible = on;
      box.hidden = !on;
      (on ? get('lesson-title') : get('timeline')).after(flow.map);
      lastKey = null;
      get('walkthrough').classList.toggle('behind-story', on);
      if (!on && playing()) pause();
      if (on) {
        guide.stopNarration();
        paint();
      }
    },
    sample(next) {
      data = next;
      if (!playing()) {
        if (visible) paint();
        return;
      }
      if (next.error) return fail();
      if (!next.run || next.run.at === previousId) {
        if (observedId != null) fail();
        return;
      }
      observedId ??= next.run.at;
      if (next.run.at !== observedId || next.run.name !== (stage === 'first' ? 'naive' : 'lease')) return fail();
      if (stage === 'first') first = next;
      else second = next;
    },
    fail,
  };
}
