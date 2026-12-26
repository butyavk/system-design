/** The endless queue lab: its texts and picture. */
import { LIMIT, PATIENCE, PEOPLE, PLACES, REPEATS, drawn, find, leaves, path, plural, taken, waiting, walk, wasted, whole, words, type Rule, type Run, type Scene, type Setup, type Video } from './queue';
import { LabShell, label, type Figure } from './shell';

type Point = [x: number, y: number];
/** How long a video travels on the screen, in milliseconds of the recording: in the run itself it takes about one. */
const TO_WORKER = 15, TO_ARTIST = 25;
const between = ([x, y]: Point, [a, b]: Point, k: number): Point => { const p = Math.max(0, Math.min(1, k)); return [x + (a - x) * p, y + (b - y) * p]; };

/** An arrow that turns back, on a 16 by 16 grid. */
const BACK = 'd="M6.4 4.2 3.8 6.8l2.6 2.6M4 6.8h5.4a2.4 2.4 0 0 1 0 4.8H7" fill="none" stroke="var(--wait)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';

class QueueLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('rule' | 'workers')[] = ['rule', 'workers'];
  protected parse(v: Record<string, string>) { return { rule: v.rule as Rule, workers: Number(v.workers) }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return whole(run); }
  protected idle(run: Run) { return { ...whole(run), empty: true }; }
  /** The limit works the same with and without throwing videos out. */
  protected walk(run: Run) { return walk(run, this.ru, this.walked.some(r => r.rule !== 'all' && r.rule !== run.rule && r.workers === run.workers)); }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  protected bad(run: Run) { return !this.solved(run); }
  protected solved(run: Run) { return run.rule !== 'all' && run.workers === PLACES; }
  private name(rule: Rule) { return { all: this.t('“Takes everything”', '«Берёт всё»'), limit: this.t(`“Holds up to ${LIMIT}”`, `«Держит до ${LIMIT}»`),
    drop: this.t(`“Up to ${LIMIT}, throws out late ones”`, `«До ${LIMIT}, опоздавшие выбрасывает»`) }[rule]; }
  private crew(n: number) { return this.t(`${n} workers`, `${n} ${plural(n, 'работник', 'работника', 'работников')}`); }
  protected option(setting: 'rule' | 'workers', s: Setup) { return setting === 'rule' ? this.name(s.rule) : this.crew(s.workers); }
  protected runName(r: Setup) { return `${this.name(r.rule)}, ${this.crew(r.workers)}`; }
  private people(n: number) { return this.t(n === 1 ? '1 person' : `${n} people`, `${n} ${plural(n, 'человек', 'человека', 'человек')}`); }

  protected get start() { return this.w.start; }
  protected running() {
    if (this.setup.rule !== 'all') return this.t(`Shown 3× slower. The ${LIMIT} spots cover the queue, the workers and the artist together. When all are taken, the next video is refused at once.`, `Замедлено в 3 раза. ${LIMIT} мест — это очередь, работники и художник вместе. Когда все заняты, новое видео сразу получает отказ.`);
    return this.t('Shown 3× slower. Watch the queue: after one second the person leaves, and their video becomes a red ring.', 'Замедлено в 3 раза. Следите за очередью: через секунду человек уходит, и его видео становится красным кольцом.');
  }
  protected hurrying() { return { title: this.t('No more uploads', 'Новых видео больше нет'), text: this.t('The artist is working through what is left in the queue, so we sped this up.', 'Художник дорисовывает то, что осталось в очереди. Показываем быстрее.') }; }
  protected question() { return this.t('How many people will get a thumbnail in time?', 'Сколько людей получат обложку вовремя?'); }
  protected resultTitle(run: Run) {
    const n = wasted(run);
    if (run.rule === 'all') return this.t(`${this.people(n)} waited for nothing`, `${this.people(n)} ${plural(n, 'ждал', 'ждали', 'ждали')} зря`);
    if (n) return this.t(`${run.ok} got a thumbnail in time, ${n} waited for nothing`, `${this.people(run.ok)} ${plural(run.ok, 'получил', 'получили', 'получили')} обложку вовремя, ${n} ${plural(n, 'ждал', 'ждали', 'ждали')} зря`);
    return this.t(`${run.ok} got a thumbnail in time, ${run.refused} were refused at once`, `${this.people(run.ok)} ${plural(run.ok, 'получил', 'получили', 'получили')} обложку вовремя, ${run.refused} — отказ`);
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  /** What happened in this run, without comparing it with another one. */
  protected outcome(run: Run) {
    const longest = this.seconds(run.longest), busy = this.t(`Workers took accepted videos to a busy artist and back ${run.busy} times.`, `Принятые видео работники ${run.busy} ${plural(run.busy, 'раз', 'раза', 'раз')} зря носили к занятому художнику.`);
    if (run.rule === 'all') {
      const all = this.t(`The queue refused nobody, but only ${run.ok} people out of ${PEOPLE} got a thumbnail within a second. The slowest one took ${longest}.`,
        `Очередь никому не отказала, но за секунду обложку ${plural(run.ok, 'получил', 'получили', 'получили')} только ${run.ok} из ${PEOPLE}. Самую долгую сделали через ${longest}.`);
      return run.workers === PLACES ? all : `${all} ${busy}`;
    }
    if (run.workers === PLACES) return this.t(`Every accepted video got a thumbnail in time: the slowest took ${longest}.`, `Все принятые видео получили обложку вовремя: самая долгая была готова через ${longest}.`)
      + (run.rule === 'drop' ? this.t(' There was nothing to throw out.', ' Выбрасывать оказалось нечего.') : '');
    return `${this.unlucky(run)} ${this.t(`${run.refused} were refused at once.`, `Ещё ${this.people(run.refused)} сразу ${plural(run.refused, 'получил', 'получили', 'получили')} отказ.`)} ${busy}`;
  }
  private unlucky(run: Run) {
    const { dropped, late } = run;
    if (!dropped) return this.t(`For those ${late}, the queue took the video, but the thumbnail came too late.`, 'У тех, кто ждал зря, видео взяли, но обложка опоздала.');
    return this.t(`The queue threw out ${dropped} late ${dropped === 1 ? 'video' : 'videos'}.`, `Очередь выбросила ${dropped} ${plural(dropped, 'опоздавшее видео', 'опоздавших видео', 'опоздавших видео')}.`)
      + (late ? this.t(` ${late} more came out too late.`, ` Ещё ${late} ${plural(late, 'обложка', 'обложки', 'обложек')} ${plural(late, 'опоздала', 'опоздали', 'опоздали')}.`) : '');
  }

  protected figures(prev: Run, run: Run): Figure[] {
    return [[this.t('Got it in time', 'Получили вовремя'), prev.ok, run.ok, true], [this.t('Waited for nothing', 'Ждали зря'), wasted(prev), wasted(run)],
      [this.t('Refused at once', 'Отказали сразу'), prev.refused, run.refused]];
  }

  /** Why the numbers differ from the earlier run: it must be true for this very pair. */
  protected reason(prev: Run, run: Run) {
    const many = run.workers > PLACES, open = run.rule === 'all';
    if ((prev.rule === 'all') !== open) {
      if (open) return this.t('Nobody is refused any more, but the queue kept growing while videos came in. Those who come later do not get a thumbnail within a second.', 'Отказов больше нет, зато очередь росла всё время, пока приходили видео. Кто пришёл позже, за секунду обложку уже не получает.')
        + (many && prev.workers === PLACES ? this.t(' Extra workers do not help: the artist still draws three at a time.', ' Лишние работники не помогают: художник рисует по-прежнему три сразу.') : '');
      return this.t('Now extra videos are refused at once, so the queue stays short and more people get a thumbnail in time.', 'Теперь лишним видео сразу отказывают. Очередь остаётся короткой, и вовремя обложку получает больше людей.')
        + (many ? ` ${this.why(run).replace(/^And/, 'But').replace(/^И/, 'Но')}` : prev.workers > PLACES ? this.t(' And three workers fit into three places: nobody hears “busy”.', ' А трём работникам места у художника хватает: «занято» никто не слышит.') : '');
    }
    if (prev.workers !== run.workers) {
      const stuck = run.refused <= prev.refused ? this.why(run) : this.t('Some videos are sent back with “busy” again and again. They come out too late and hold spots in the queue, so more people are refused.', 'Некоторые видео раз за разом возвращают с ответом «занято». Они опаздывают и держат места в очереди, поэтому отказов больше.');
      const fewer = run.refused < prev.refused;
      if (open) return many ? this.t('The artist still draws three at a time. The extra workers only hear “busy” and carry videos back, so the queue moves no faster.', 'Художник по-прежнему рисует три обложки сразу. Лишние работники только слышат «занято» и носят видео обратно, поэтому быстрее очередь не идёт.')
        : this.t('Nobody hears “busy” any more, but the artist draws as fast as before. The queue grows just the same.', 'Теперь никто не слышит «занято», но рисует художник с той же скоростью. Очередь растёт так же.');
      return many ? this.t(`It got worse. While extra workers wait to hear “busy”, a place next to the artist often stays empty. ${stuck}`, `Стало хуже. Пока лишние работники ждут ответа «занято», место у художника часто пустует. ${stuck}`)
        : this.t(`Three workers for three places: nobody hears “busy”, and places are hardly ever empty while videos wait. So the artist draws more, ${fewer ? 'fewer people are refused, ' : ''}and nobody waits for nothing.`, `Работников трое, и у художника три места: никто не слышит «занято», и художник почти не простаивает, пока видео ждут. Поэтому обложек больше, ${fewer ? 'отказов меньше, ' : ''}а зря никто не ждёт.`);
    }
    if (open) return '';
    if (!many) return run.rule === 'drop' ? this.t('It changed nothing. With a short queue every video it takes is ready within a second, so there is nothing to throw out.', 'Это ничего не изменило. Очередь короткая, всё, что она берёт, готово за секунду, и выбрасывать нечего.')
      : this.t('The queue no longer throws videos out, and nothing changed: it is short, so no video was ever too late.', 'Очередь больше не выбрасывает опоздавшие, и ничего не изменилось: она короткая, и опоздавших не было.');
    return run.rule === 'drop' ? this.t('The queue now throws out late videos before the artist spends any time on them. But this does not help the people who uploaded them: they still get no thumbnail.', 'Опоздавшие видео очередь теперь выбрасывает, и художник не рисует их зря. Но тем, кто их загрузил, это не помогает: обложку они не получили.') + this.luck
      : this.t('Late videos stay in the queue again. They take up spots, and the artist draws them for people who have left.', 'Опоздавшие видео снова остаются в очереди. Они занимают места, и художник рисует их для тех, кто уже ушёл.') + this.luck;
  }
  private get luck() { return this.t(' The number of unlucky videos changes a little from run to run.', ' Число таких видео немного меняется от прогона к прогону.'); }
  private why(run: Run) {
    return run.rule === 'drop' ? this.t('And some videos are sent back with “busy” so many times that the queue throws them out.', 'И некоторые видео столько раз возвращают с ответом «занято», что очередь их выбрасывает.')
      : this.t('And some videos are sent back with “busy” so many times that they are too late.', 'И некоторые видео столько раз возвращают с ответом «занято», что они опаздывают.');
  }

  protected conclusion(run: Run) {
    const title = run.rule === 'all' ? this.t('Why it happened', 'Почему так вышло') : this.solved(run) ? this.t('Fast, but not for everyone', 'Быстро, но не всем') : this.t('The limit helps, extra workers hurt', 'Предел помогает, лишние работники мешают');
    return { title, text: `${this.lesson(run)} ${this.advice(run)}`.trim() };
  }
  private lesson(run: Run) {
    if (run.rule === 'all') return run.workers === PLACES
      ? this.t('Videos come faster than the artist draws, and the queue hides it: it says yes to everyone, and people find out only after waiting.', 'Видео приходят быстрее, чем художник рисует, а очередь это прячет. Она всем говорит «да», и люди узнают правду, только прождав зря.')
      : this.t('The bottleneck is the artist, not the workers. More workers ask more often, but the artist does not draw any faster.', 'Не успевает художник, а не работники. Девять работников чаще спрашивают, но художник быстрее рисовать не стал.');
    if (run.workers > PLACES) return run.rule === 'limit' ? this.t('The queue is short. But while the extra workers wait to hear “busy”, a place next to the artist often stays empty.', 'Очередь короткая. Но пока лишние работники ждут ответа «занято», место у художника часто пустует.')
      : this.t('Throwing videos out saves the artist’s time, but it does not fix the cause. While the extra workers wait to hear “busy”, a place next to the artist often stays empty.', 'Выбрасывать опоздавшие полезно: художник не тратит на них время. Но причина осталась: пока лишние работники ждут ответа «занято», место у художника часто пустует.');
    return this.t(`The price is ${run.refused} refusals. The artist cannot draw for everyone anyway, but now people learn it at once and can decide: try later or go on without a thumbnail.`,
      `Цена — ${run.refused} ${plural(run.refused, 'отказ', 'отказа', 'отказов')}. На всех художника всё равно не хватит, но теперь люди узнают это сразу и решают сами: попробовать позже или обойтись без обложки.`);
  }

  /** The run worth trying next: one change from what the reader has seen, so that they can tell what made the difference. */
  private get ahead(): Setup | undefined {
    const order: Setup[] = [{ rule: 'all', workers: 3 }, { rule: 'all', workers: 9 }, { rule: 'limit', workers: 3 }, { rule: 'drop', workers: 3 }, { rule: 'drop', workers: 9 }, { rule: 'limit', workers: 9 }];
    const left = order.filter(s => !this.tried(s)), run = this.last!;
    if (run.rule === 'all') return left.find(s => s.rule === 'all') ?? left[0];
    if (run.workers > PLACES) return left.find(s => s.rule === run.rule) ?? left.find(s => s.workers === run.workers) ?? left[0];
    return left.find(s => s.workers === run.workers && s.rule !== 'all') ?? left.find(s => s.rule === run.rule) ?? left[0];
  }
  private advice(run: Run) {
    const next = this.ahead;
    if (!next) return '';
    if (run.rule === 'all' && next.rule === 'all' && next.workers === 9) return this.t('What if there are more workers?', 'А если взять больше работников?');
    if (run.rule === 'all' && next.rule === 'limit' && run.workers > PLACES) return this.t('Now change what the queue does.', 'Теперь измените то, что делает очередь.');
    if (run.rule === 'all' && next.rule !== 'all' && next.workers === run.workers) return this.t('Now change what the queue does.', 'Теперь измените то, что делает очередь.');
    if (next.workers === run.workers && next.rule === 'drop') return this.t('Now let the queue also throw out late videos.', 'Теперь пусть очередь ещё и выбрасывает опоздавшие видео.');
    if (next.workers === run.workers) return this.t(`Now try ${this.name(next.rule)}.`, `Теперь попробуйте ${this.name(next.rule)}.`);
    if (next.rule === run.rule) return this.t(`Now try the same with ${this.crew(next.workers)}.`, `Теперь попробуйте то же самое с ${next.workers} работниками.`);
    return this.t(`To compare, try ${this.runName(next)}.`, `Для сравнения попробуйте ${this.runName(next)}.`);
  }
  /** The settings the conclusion talks about. */
  protected suggest(run: Run) { const next = this.ahead; return next ? this.settings.filter(n => next[n] !== run[n]) : []; }

  protected note(run?: Run) {
    if (!run) return '';
    const [from, to] = run.range;
    return ' ' + this.t(`We made ${REPEATS} runs and show the one in the middle: between ${from} and ${to} people got a thumbnail in time.`, `Мы сделали ${REPEATS} прогонов и показываем тот, что посередине: вовремя обложку получали от ${from} до ${to} человек.`)
      + (run.ok === from || run.ok === to ? this.t(` Most often it was ${run.ok}.`, ` Чаще всего ${run.ok}.`) : '');
  }

  protected reply(choice: string) {
    return { right: choice === 'stop', html: {
      couriers: this.t('<b>Not quite.</b> Couriers deliver what is ready, and there is still one oven. They will only stand next to it and wait.', '<b>Не совсем.</b> Курьеры развозят готовое, а печь по-прежнему одна. Они будут стоять рядом с ней без дела.'),
      stop: this.t('<b>Yes.</b> Those who have ordered will get their pizza soon, and the rest will know right away and can go elsewhere. The cost is lost orders. If this happens every evening, it is time for a second oven.', '<b>Верно.</b> Кто успел заказать, скоро получит пиццу, а остальные сразу узнают и пойдут в другое место. Цена — потерянные заказы. Если так каждый вечер, пора ставить вторую печь.'),
      all: this.t('<b>Not quite.</b> The oven will not bake faster, and the queue will grow. Many people will wait for hours and learn only at the end how late their pizza is.', '<b>Не совсем.</b> Печь быстрее не станет, а очередь вырастет. Многие прождут несколько часов и только в конце узнают, как сильно опоздала пицца.'),
    }[choice]! + ' ' + this.t('The lesson is the same: an early no is better than a late yes.', 'Вывод тот же: лучше сразу «нет», чем слишком позднее «да».') };
  }

  protected sceneLabel(run?: Run) {
    return run ? this.t(`The queue, the workers and the artist. Thumbnail within a second: ${run.ok}. Waited for nothing: ${wasted(run)}. Refused at once: ${run.refused}`,
      `Очередь, работники и художник. Получили вовремя: ${run.ok}. Ждали зря: ${wasted(run)}. Отказали сразу: ${run.refused}`)
      : this.t('The queue, the workers and the artist', 'Очередь, работники и художник');
  }
  protected cells(r: Run) {
    const n = wasted(r);
    return `<td>${this.runName(r)}</td><td class="${this.solved(r) ? 'good' : ''}">${r.ok}</td><td class="${n ? 'bad' : 'good'}">${n}</td><td class="${r.refused ? 'slow' : ''}">${r.refused}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide, setup } = this, { run, focus } = scene, bounded = run.rule !== 'all';
    const t = scene.empty ? -1 : scene.clock(v), gray = 'var(--sl-color-gray-3)', small = wide ? 14 : 12.5;
    const W = wide ? 700 : 340, H = wide ? 218 : 238, n = setup.workers, few = n <= PLACES;
    const videos = run.videos.filter(x => x.came <= t);
    const out: string[] = [];
    const box = (x: number, y: number, w: number, h: number) => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--sl-color-gray-4)"/>`);

    const door: Point = wide ? [269, 110] : [170, 89];
    const worker = (i: number): Point => wide ? [354, few ? 62 + i * 48 : 38 + i * 20.5] : [few ? 135 + i * 80 : 104 + i * 27.5, 122];
    const place = (i: number): Point => wide ? [486, 62 + i * 48] : [135 + i * 40, 174];
    /** Where a worker stands when the artist has no place for the video. */
    const stop = (i: number): Point => wide ? [430, worker(i)[1]] : [worker(i)[0], 146];
    const cell = few ? wide ? 28 : 22 : 18;

    if (wide) { box(1, 1, 268, H - 2); box(456, 1, 243, H - 2); } else { box(1, 1, 338, 88); box(1, 156, 338, H - 157); }
    for (let i = 0; i < n; i++) out.push(`<line x1="${door[0]}" y1="${door[1]}" x2="${worker(i)[0]}" y2="${worker(i)[1]}" stroke="var(--sl-color-gray-5)" stroke-width="1.3"/>`);

    const trips = videos.flatMap(x => x.trips.filter(y => y.leave <= t && y.back > t));
    for (const y of trips) {
      const [a, b] = worker(y.worker), [c, d] = y.done ? place(y.place) : stop(y.worker);
      out.push(`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="var(--${y.done ? 'ask' : 'wait'})" stroke-width="2" ${y.done ? '' : 'stroke-dasharray="4 3"'} ${focus === undefined ? '' : 'opacity=".45"'}/>`);
    }
    for (let i = 0; i < n; i++) {
      const [x, y] = worker(i), busy = trips.some(z => z.worker === i);
      out.push(`<rect x="${x - cell / 2}" y="${y - cell / 2}" width="${cell}" height="${cell}" rx="5" fill="var(--sl-color-bg)" stroke="var(--sl-color-gray-${busy ? 2 : 4})" stroke-width="${busy ? 1.6 : 1.2}"/>`);
    }
    const slot = wide ? 32 : 26;
    for (let i = 0; i < PLACES; i++) {
      const [x, y] = place(i);
      out.push(`<rect x="${x - slot / 2}" y="${y - slot / 2}" width="${slot}" height="${slot}" rx="6" fill="var(--sl-color-bg)" stroke="var(--sl-color-gray-${trips.some(z => z.done && z.place === i) ? 3 : 4})" stroke-width="1.4"/>`);
    }

    /** A video whose person is gone is told by the shape as well as by the colour. */
    const mark = (x: Video, [cx, cy]: Point, r: number) => {
      const gone = t > x.came + PATIENCE, own = run.videos[focus!] === x, dim = focus !== undefined && !own ? 'opacity=".4"' : '';
      if (own) r += wide ? 2 : 1.6;
      out.push(gone ? `<circle cx="${cx}" cy="${cy}" r="${r - .9}" fill="var(--sl-color-bg)" stroke="var(--bad)" stroke-width="${r > 5 ? 2.4 : 1.8}" ${dim}/>` : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--ask)" ${dim}/>`);
      if (own) out.push(`<circle cx="${cx}" cy="${cy}" r="${r + 3}" fill="none" stroke="var(--sl-color-white)" stroke-width="1.6"/>`);
    };
    const cross = ([x, y]: Point, r: number, faint = false) => out.push(`<g ${faint ? 'opacity=".45"' : ''}><circle cx="${x}" cy="${y}" r="${r}" fill="var(--wait)"/><path d="M${x - r * .4} ${y - r * .4}l${r * .8} ${r * .8}m0 ${-r * .8}l${-r * .8} ${r * .8}" stroke="var(--sl-color-black)" stroke-width="1.7"/></g>`);

    /** Not a refusal: the video goes back to the queue. */
    const back = ([x, y]: Point, r: number, faint = false) => out.push(`<g ${faint ? 'opacity=".45"' : ''}><circle cx="${x}" cy="${y}" r="${r}" fill="var(--sl-color-bg)" stroke="var(--wait)" stroke-width="1.4"/><path transform="translate(${x - r} ${y - r}) scale(${r / 8})" ${BACK}</path></g>`);

    const line = videos.filter(x => waiting(x, t)), row = wide ? 20 : 26, gap = wide ? 12.2 : 10.4, dx = wide ? 18 : 12, dy = wide ? 84 : 37;
    // The ring around the video of a step needs room, or it hides the ones next to it.
    const chosen = focus === undefined ? -1 : line.indexOf(run.videos[focus]), aside = (i: number) => chosen < 0 || Math.floor(i / row) !== Math.floor(chosen / row) || i < chosen ? 0 : (chosen % row ? 5 : 3) + (i > chosen ? 5 : 0);
    const inLine = (i: number): Point => [dx + i % row * gap + aside(i), dy + Math.floor(i / row) * gap];
    const later: [Video, Point][] = [];
    line.forEach((x, i) => {
      const last = x.trips.findLast(y => y.back <= t);
      // A video that has just been turned away is still on its way back. In a step only its own video is seen moving: a still picture must not leave the others in mid-air.
      if (last && t - last.back < TO_ARTIST && (focus === undefined || run.videos[focus] === x)) later.push([x, between(between(stop(last.worker), worker(last.worker), (t - last.back) / 12), door, (t - last.back - 12) / 13)]);
      else if (run.videos[focus!] === x) later.push([x, inLine(i)]);
      else mark(x, inLine(i), wide ? 4.7 : 4);
    });
    videos.filter(x => x.kind === 'refused' && t - x.came < (focus === undefined ? 130 : 60)).slice(-5).forEach((x, i, all) => {
      const own = run.videos[focus!] === x;
      cross([(wide ? 248 : 272) - (all.length - 1 - i) * (wide ? 19 : 17), dy], own ? 9.5 : wide ? 7.5 : 7, focus !== undefined && !own);
    });
    for (const x of videos) for (const y of x.trips) {
      if (y.leave > t || y.back <= t) continue;
      const age = t - y.leave, goal = y.done ? place(y.place) : stop(y.worker);
      const at = age < TO_WORKER ? between(door, worker(y.worker), age / TO_WORKER) : between(worker(y.worker), goal, (age - TO_WORKER) / TO_ARTIST);
      if (!y.done && age >= TO_WORKER + TO_ARTIST) back(wide ? [at[0] + (run.videos[focus!] === x ? 18 : 13), at[1]] : [at[0], at[1] - (run.videos[focus!] === x ? 17 : 13)], wide ? 6.5 : 6, focus !== undefined && run.videos[focus] !== x);
      if (run.videos[focus!] === x) later.push([x, at]); else mark(x, at, wide ? 6.5 : 5.6);
    }
    for (const [x, at] of later) mark(x, at, wide ? 6.5 : 5.6);

    const texts: [Point, string, number, string?, number?, string?][] = [];
    const oldest = Math.max(0, ...line.map(x => t - x.came)), refused = videos.filter(x => x.kind === 'refused').length, out_ = videos.filter(x => x.kind === 'dropped' && x.end <= t).length;
    const vain = videos.filter(x => x.kind === 'late' && x.end <= t).length, busy = videos.reduce((sum, x) => sum + x.trips.filter(y => !y.done && y.leave + TO_WORKER + TO_ARTIST <= t).length, 0), held = taken(run, t);
    const title = wide ? 15 : 13, big = wide ? 34 : 26;
    texts.push([wide ? [14, 25] : [9, 20], this.t('Queue', 'Очередь'), title, undefined, 650], [wide ? [255, 40] : [331, 27], String(line.length), big, undefined, 700, 'end'],
      [wide ? [255, 59] : [331, 43], this.t(line.length === 1 ? 'video' : 'videos', 'видео'), small, gray, 500, 'end']);
    const state = !bounded && oldest < 50 ? '' : bounded ? wide || run.rule === 'limit' ? this.t(`queued or in progress: ${held} of ${LIMIT}`, `в очереди и в работе: ${held} из ${LIMIT}`) : this.t(`taken: ${held} of ${LIMIT}`, `места: ${held} из ${LIMIT}`) : this.t(`oldest one: ${this.seconds(oldest)}`, `самое старое: ${this.seconds(oldest)}`);
    texts.push([wide ? [14, 152] : [9, 81], state, small, bounded && held === LIMIT ? 'var(--wait)' : oldest > PATIENCE && !bounded ? 'var(--bad)' : gray, 620]);
    if (bounded) texts.push([wide ? [14, 173] : [run.rule === 'drop' ? 200 : 331, 81], this.t(`refused: ${refused}`, `отказов: ${refused}`), small, refused ? 'var(--wait)' : gray, 620, wide ? 'start' : 'end']);
    if (run.rule === 'drop') texts.push([wide ? [255, 173] : [331, 81], this.t(`thrown out: ${out_}`, `выброшено: ${out_}`), small, out_ ? 'var(--bad)' : gray, 620, 'end']);
    texts.push([wide ? [354, 19] : [9, 126], this.t('Workers', 'Работники'), title, undefined, 650, wide ? 'middle' : 'start']);
    texts.push([wide ? [470, 25] : [9, 178], this.t('Artist', 'Художник'), title, undefined, 650], [wide ? [686, 40] : [331, 183], String(drawn(run, t)), big, undefined, 700, 'end'],
      [wide ? [686, 59] : [331, 199], this.t('drawn', 'нарисовано'), small, gray, 500, 'end']);
    if (!bounded || vain) texts.push([wide ? [686, 110] : [331, 230], this.t(`for people who left: ${vain}`, `для ушедших: ${vain}`), small, vain ? 'var(--bad)' : gray, 620, 'end']);
    if (!few) texts.push([wide ? [686, 132] : [9, 230], this.t(`said “busy”: ${busy}`, `отвечал «занято»: ${busy}`), small, busy ? 'var(--wait)' : gray, 620, wide ? 'end' : 'start']);
    for (const [[x, y], text, size, fill, weight, anchor] of texts) out.push(label(x, y, text, size, fill, weight, anchor));

    if (focus !== undefined && run.videos[focus].came <= t) {
      const x = run.videos[focus], age = Math.max(0, t - x.came), trip = x.trips.find(y => y.leave <= t && y.back > t), over = x.end <= t, gone = age > PATIENCE;
      const [text, colour, where] = over ? {
        refused: [this.t('✕ refused', '✕ отказ'), 'wait', 0], dropped: [this.t('✕ thrown out', '✕ выброшено'), 'bad', 0],
        ok: [this.t(`✓ ready in ${this.seconds(x.end - x.came, 2)}`, `✓ готова через ${this.seconds(x.end - x.came, 2)}`), 'good', 1],
        late: [this.t(`ready in ${this.seconds(x.end - x.came, 2)}, too late`, `через ${this.seconds(x.end - x.came, 2)}, поздно`), 'bad', 1] }[x.kind]
        : trip ? t - trip.leave < TO_WORKER + TO_ARTIST ? [this.t('on its way', 'несут художнику'), gone ? 'bad' : 'ask', 1] : trip.done ? [this.t('drawing', 'рисует'), gone ? 'bad' : 'ask', 1] : [this.t('busy, going back', 'занято, несут обратно'), 'wait', 1]
        : [gone ? this.t(`${this.seconds(age)}, the person left`, `${this.seconds(age)}, человек ушёл`) : this.t(`waiting for ${this.seconds(age)}`, `ждёт ${this.seconds(age)}`), gone ? 'bad' : 'ask', 0];
      const size = small, w = String(text).length * size * .57 + 18, [cx, cy] = wide ? where ? [578, 198] : [135, 198] : where ? [160, 203] : [182, 15];
      out.push(`<rect x="${cx - w / 2}" y="${cy - 11}" width="${w}" height="22" rx="11" fill="var(--${colour})"/>`, label(cx, cy + 4.6, String(text), size, 'var(--sl-color-black)', 650, 'middle'));
    }

    out.push(label(2, H + 18, this.t(`${this.seconds(Math.max(0, Math.min(t, run.over)))} since the start`, `С начала прошло ${this.seconds(Math.max(0, Math.min(t, run.over)))}`), small, gray));
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + 24}`);
    svg.innerHTML = out.join('');

    const key: [string, string, string, string][] = [['', 'ask', this.t('person is waiting', 'человек ждёт'), 'dot'], ['', 'bad', this.t('person has left', 'ушёл'), 'ring']];
    if (bounded) key.push(['✕', 'wait', this.t('refused', 'отказ'), '']);
    if (!few) key.push([`<svg viewBox="0 0 16 16" width="100%" height="100%"><path ${BACK}</path></svg>`, 'wait', this.t('“busy”, back to the queue', '«занято», обратно в очередь'), 'turn']);
    key.push(['', 'ask', this.t('still waiting', 'ещё ждут'), 'dash']);
    const html = key.map(([sign, colour, name, form]) => `<span><i class="${form}" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;

    const done = videos.filter(x => leaves(x) <= t), groups = { now: done.filter(x => x.kind === 'ok').length, vain: done.filter(x => x.kind === 'late' || x.kind === 'dropped').length, no: done.filter(x => x.kind === 'refused').length, wait: videos.length - done.length };
    for (const [name, count] of Object.entries(groups)) {
      this.querySelector<HTMLElement>(`[data-bar] .${name}`)!.style.width = `${100 * count / PEOPLE}%`;
      const number = this.querySelector<HTMLElement>(`[data-counts] .${name}`);
      if (number) { number.querySelector('b')!.textContent = String(count); number.classList.toggle('zero', !count); this.agree(number, count); }
      if (name === 'no') number!.querySelector('.word')!.textContent = this.t('refused', plural(count, 'отказ', 'отказа', 'отказов'));
    }
    this.$('came').textContent = this.t(`Videos uploaded: ${videos.length} of ${PEOPLE}`, `Загружено видео: ${videos.length} из ${PEOPLE}`);
  }
}

customElements.define('queue-lab', QueueLab);
