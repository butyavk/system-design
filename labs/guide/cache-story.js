// Opt-in walkthrough of two real runs. Narration controls the pacing of the
// replay, never the load generator. Only measurements come from cache-sample.
export function mountCacheStory(ui, tr, guide) {
  const get = id => ui.getElementById(id);
  const ru = document.documentElement.lang === 'ru';
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/guide/cache-story.css';
  ui.append(style);
  get('brief').textContent = tr('Story', 'Объяснение');
  for (const link of document.querySelectorAll('.langs a')) {
    const url = new URL(link.href);
    url.searchParams.set('mode', 'story');
    link.href = url;
  }
  const box = document.createElement('section');
  box.id = 'lesson';
  box.hidden = true;
  get('modes').after(box);
  const blocks = (n, id) => `<div id="${id}" aria-hidden="true">${'<i></i>'.repeat(n)}</div>`;
  const link = '<div class="travel" aria-hidden="true"><i></i><i></i><i></i></div>';
  box.innerHTML = `
    <div class="chapter"><span id="lesson-part"></span><div id="lesson-steps">${'<i></i>'.repeat(5)}</div>
      <button id="sound"></button></div>
    <div class="stage">
      <h2 id="lesson-title"></h2>
      <div class="map" aria-hidden="true">
        <div class="station product">
          <svg viewBox="0 0 112 76" fill="none" stroke-width="2.5">
            <g transform="rotate(-10 43 36)" stroke="#79c4ff"><rect x="23" y="5" width="39" height="65" rx="8" fill="#183f69"/>
            <path d="M36 11h12m-10 53h9" stroke-linecap="round"/><path d="m32 46 19-21" stroke-width="3"/>
            <circle cx="35" cy="29" r="3"/><circle cx="49" cy="43" r="3"/></g>
            <g transform="rotate(10 73 40)" stroke="#5ce3ca"><rect x="57" y="11" width="35" height="59" rx="8" fill="#0f494d"/>
            <rect x="62" y="16" width="12" height="14" rx="4" fill="#0c1c30"/><circle cx="75" cy="44" r="9"/></g>
          </svg>
          <b id="product-title"></b><span id="product-info"></span>
        </div>${link}
        <div class="station memory">
          <svg viewBox="0 0 112 76" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round">
            <path d="M20 48 56 66 92 48M20 36 56 54 92 36"/>
            <path d="M20 24 56 6 92 24 56 42z" fill="currentColor" fill-opacity=".16"/>
            <path id="check-copy" d="m46 23 7 6 13-12" stroke-width="4"/><path id="no-copy" d="m49 17 14 14m0-14L49 31" stroke-width="4"/>
          </svg>
          <b>${tr('Cache','Кэш')}</b><span id="copy-info"></span>
        </div>${link}
        <div class="station waiting">${blocks(12,'places')}<b>${tr('Queue','Очередь')}</b><span id="queue-info"></span></div>${link}
        <div class="station database">${blocks(4,'seats')}<b>${tr('Database','База данных')}</b><span id="db-info"></span></div>
      </div>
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
  let segment = 0, startTime = 0, elapsed = 0, frame, lastKey;
  const playing = () => stage === 'first' || stage === 'second';
  const text = (id, value) => { get(id).textContent = value; };
  function meter(id, count) {
    Array.from(get(id).children).forEach((el, i) => el.classList.toggle('on', i < count));
  }
  function paint() {
    const a = first?.points.find(p => p.t === 0);
    const b = second?.points.find(p => p.t === 0);
    const result = stage === 'done';
    const question = stage === 'question';
    const blocked = question || stage === 'second' && elapsed < (ru ? 7 : 3);
    const reveal = blocked && !question;
    const protectedRun = result || stage === 'second' && !blocked;
    const point = protectedRun ? b : a;
    const expired = blocked || protectedRun || stage === 'first' && elapsed >= (ru ? 11.5 : 10);
    const rush = expired && !protectedRun && (blocked || elapsed >= (ru ? 15.7 : 11));
    const showNumbers = rush || protectedRun && !!b;
    const chapter = result ? 4 : protectedRun ? 3 : blocked ? 2 : expired ? 1 : 0;
    const busy = !playing() && !!data?.run?.active;
    const highlight = rush && !blocked ? Math.floor(Math.max(0,elapsed - (ru ? 19.5 : 12)) * 3) : 20;
    const key = [chapter, stage, paused, muted, rush, unavailable, busy, choice, point?.popular,
      point?.queue, point?.concurrent, point?.rejected, Math.min(16,highlight), elapsed >= 7.7, result].join('/');
    if (lastKey === key) return;
    lastKey = key;
    box.dataset.state = stage;
    box.dataset.part = String(chapter);
    box.classList.toggle('moving', playing() && !paused);
    box.classList.toggle('flood', rush);
    box.classList.toggle('miss', expired && !result);
    box.classList.toggle('stop', reveal && !!a?.rejected);
    meter('lesson-steps', chapter + 1);
    const parts = [tr('The sale','Распродажа'), tr('One missing copy','Копия устарела'),
      tr('Prediction','Прогноз'),tr('One loader','Один загрузчик'),tr('Results','Итоги')];
    text('lesson-part', (chapter + 1) + ' / 5   ·   ' + parts[chapter]);
    text('lesson-title', [
      tr('Why can’t I buy a phone case?', 'Почему не получается купить чехол?'),
      tr('Everyone asks for the same phone', 'Все пришли за одним смартфоном'),
      tr('What happens to the case?', 'А что будет с чехлом?'),
      tr('Only one app reloads the phone', 'За смартфоном идёт одно приложение'),
      tr('What changed for the shopper?', 'Что изменилось для покупателя?'),
    ][chapter]);
    text('product-title', blocked || result ? tr('Case','Чехол') : tr('Smartphone','Смартфон'));
    text('product-info', result ? tr('Other product','Другой товар')
      : blocked ? tr('First visit','Первый запрос') : tr('On sale','Распродажа'));
    text('copy-info', blocked ? tr('No case yet','Чехла ещё нет') : result ? tr('Updated','Обновлён')
      : protectedRun ? tr('One loader','Одна загрузка') : expired ? tr('Expired','Срок истёк') : tr('Copy ready','Есть копия'));
    const warm = first?.points.find(p => p.t === -1);
    const shown = showNumbers ? point : !expired ? warm : null;
    for (const [id,label,count,max] of [['places','queue-info',shown?.queue,12],['seats','db-info',shown?.concurrent,4]]) {
      // Build up the illustration in narration order. The labels always show
      // measured one-second peaks, not a synthetic sequence of samples.
      const limit = id === 'seats' ? highlight : highlight - 4;
      meter(id, Math.min(count ?? 0, limit));
      text(label, count == null ? tr('Capacity · ','Мест · ') + max : (count + ' / ' + max + tr(' peak',' на пике')));
    }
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
      for (const [i,label] of [[0,tr('Phone loads attempted','Попытки загрузки')],[2,tr('Peak queue','Пик очереди')],[3,tr('Other item errors','Ошибки других товаров')]]) {
        metric(label, first.tiles[i][0] + ' → ' + second.tiles[i][0]);
      }
    } else if (showNumbers && point) {
      metric(tr('Phone reads attempted','Попытки загрузить смартфон'), point.popular);
      if (reveal) metric(tr('DB refusals · all items','Отказы БД по всем товарам'), point.rejected);
      else if (protectedRun) metric(tr('Received a shared copy','Дождались копии'), point.reuse);
      else metric(tr('All reads attempted','Всего обращений к базе'), point.attempts);
    } else stats.textContent = protectedRun ? tr('Other requests wait for the copy','Остальные ждут общую копию')
      : expired ? tr('A phone read takes 900 ms','Чтение смартфона занимает 900 мс')
      : tr('A cache hit skips the database','Если копия есть, в базу идти не нужно');
    const failed = stage === 'failed';
    const answer = choice === 'wait' ? tr('Only if there is room. ', 'Только если есть место. ') : tr('Exactly. ', 'Верно. ');
    text('lesson-text', failed ? tr('Run interrupted. Check the panel and restart.', 'Опыт прервался. Проверьте панель и запустите снова.')
      : busy ? tr('Another run is active. You can inspect its charts.', 'Уже идёт другой опыт. Можно посмотреть его графики.')
      : stage === 'intro' ? tr('Run two experiments with narration. Predict what happens when a popular listing expires.',
        'Два живых опыта с голосом. Сначала посмотрим, как распродажа влияет на весь магазин. Затем изменим одно правило.')
      : question ? tr('The case is missing from cache. What will the database do if every waiting slot is taken?',
        'Чехла в кэше нет. Если в очереди не осталось мест, что сделает база с новым запросом?')
      : blocked ? answer + tr('The database refuses the request. The case and the phone use the same queue.',
        'База отклонит запрос. У чехла и смартфона общая очередь.')
      : result ? (second.tiles[3][0] === 0 ? tr('Other products no longer fail. Phone shoppers still wait for the first read.',
        'Другие товары открываются без ошибок. Покупатели смартфона всё ещё ждут первую загрузку.')
        : tr('One loader reduces duplicates, but other items still failed in this run.', 'Повторных загрузок стало меньше, но в этом запуске остались ошибки других товаров.'))
      : protectedRun ? tr('One app gets temporary permission to fill the cache. The rest wait for its copy.',
        'Одно приложение получает временное право заполнить кэш. Остальные ждут готовую копию.')
      : rush ? tr('Repeated reads compete for four workers. Only twelve more requests can wait.',
        'Повторные чтения занимают четыре рабочих места. Ждать в очереди могут ещё двенадцать запросов.')
      : expired ? tr('The first read needs 900 ms. More shoppers arrive while it is in progress.',
        'Первая загрузка занимает 900 мс. За это время за смартфоном приходят другие покупатели.')
      : ru && elapsed < 7.7 ? 'Вы выбираете чехол. В это время другие покупатели смотрят на смартфон со скидкой. Что их связывает?'
      : tr('The store keeps a copy of the phone listing in fast memory. What if it expires?',
        'Магазин хранит копию карточки смартфона в быстрой памяти. Что случится, когда срок копии истечёт?'));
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
      : showNumbers ? tr('At expiry · second 0','Момент истечения · секунда 0')
      : tr('Requests are illustrated · measured values are live','Движение условное · числа из лабораторной'));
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
    show(on) {
      if (visible === on) return;
      visible = on;
      box.hidden = !on;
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
