/** The lab about a friend's post behind a celebrity's: its texts and picture. */
import { ALL, CELLS, FRIEND, LIMIT, LINE, RATE, REPEATS, SLOTS, STAR, authors, celebrities, find, path, plural, rush, walk, words, type How, type Place, type Run, type Scene, type Setup, type Tone, type Who } from './feed';
import { LabShell, label, type Figure } from './shell';

const HOWS: How[] = ['copy', 'open', 'mix'];
const COLOUR: Record<Tone, string> = { star: 'ask', friend: 'good', ask: 'none', feed: 'none', no: 'bad' };
/** How many copies one square of the line stands for. */
const PACK = 40;

class FeedLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('how' | 'who')[] = ['how', 'who'];
  protected parse(v: Record<string, string>) { return { how: v.how as How, who: v.who as Who }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return rush(run); }
  protected idle(run: Run): Scene {
    const all = rush(run);
    return { ...all, messages: [], saved: [Infinity, Infinity], queued: [Infinity, Infinity], batches: [], jobs: [], cells: [], arrived: Infinity };
  }
  protected walk(run: Run) { return walk(run, this.ru, !this.fromBase(run, 'how') && this.walked.some(r => r.how === run.how && r !== run)); }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  /** The friend's post is late or some feeds do not open. */
  protected bad(run: Run) { return run.how !== 'mix'; }
  protected solved(run: Run) { return run.how === 'mix'; }
  private name(how: How) { return this.t(`“${this.w.how[how]}”`, `«${this.w.how[how]}»`); }
  private stars(who: Who) { return this.w.who[who]; }
  protected option(setting: 'how' | 'who', s: Setup) { return setting === 'how' ? this.name(s.how) : this.stars(s.who); }
  protected runName(r: Setup) { return `${this.name(r.how)}, ${this.stars(r.who)}`; }

  protected get start() { return this.w.start; }
  protected running(run: Run) {
    return run.how === 'copy' ? this.t('In real time. Watch the queue of copies and your feed.', 'В реальном времени. Следите за очередью копий и своей лентой.')
      : run.how === 'open' ? this.t('In real time. Watch the post store and your feed.', 'В реальном времени. Следите за хранилищем постов и своей лентой.')
      : this.t('In real time. Watch the queue of copies, the store and your feed.', 'В реальном времени. Следите за очередью копий, хранилищем и своей лентой.');
  }
  protected hurrying() {
    return { title: this.t('Your friend’s post is in the feed', 'Пост друга уже в ленте'), text: this.t('From here on it is more of the same, so we sped this up.', 'Дальше всё то же самое. Показываем быстрее.') };
  }
  protected question() { return this.t('When will your friend’s post arrive, and how fast will the feed open?', 'Когда дойдёт пост друга и быстро ли откроется лента?'); }
  protected resultTitle(run: Run) {
    if (run.how === 'copy') return this.t(`Your friend’s post took ${this.w.delay(run.delay)} to arrive`, `Пост друга шёл ${this.w.delay(run.delay)}`);
    if (run.how === 'open') {
      const mine = run.opens.filter(o => o[4]), good = mine.filter(o => !o[3]).length;
      return this.t(`Your feed opened ${good} times out of ${mine.length}. For all readers together, ${run.failed} of ${ALL} attempts failed`,
        `Ваша лента открылась ${good} ${plural(good, 'раз', 'раза', 'раз')} из ${mine.length}, а у всех читателей вместе ${run.failed} ${plural(run.failed, 'отказ', 'отказа', 'отказов')} из ${ALL}`);
    }
    return this.t(`Your friend’s post arrived in ${this.w.delay(run.delay)}`, `Пост друга дошёл за ${this.w.delay(run.delay)}`);
  }
  /** When the friend's post could be read for the first time. */
  private ready(run: Run) { return run.delay < 50 ? this.t('at once', 'сразу') : this.t(`after ${this.w.delay(run.delay)}`, `через ${this.w.delay(run.delay)}`); }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }
  protected note(run?: Run) {
    if (!run) return '';
    const { spread: { delay, failed } } = run, slowest = [this.w.bottom(run.spread.slowest[0]), this.w.top(run.spread.slowest[1])], range = ([a, b]: number[], show: (n: number) => string) => {
      const [x, y] = [show(a), show(b)];
      return x === y ? this.t(`${x} every time`, `каждый раз ${x}`) : this.t(`from ${x} to ${y}`, `от ${x} до ${y}`);
    };
    const longest = slowest[0] < 10 && slowest[1] >= 10 ? this.t(`no more than ${this.w.within(slowest[1])}`, `не больше ${this.w.within(slowest[1])}`) : range(slowest, this.w.within);
    const parts = [run.how !== 'open' && this.t(`the friend’s post took ${range(delay, this.w.delay)}`, `пост друга шёл ${range(delay, this.w.delay)}`),
      this.t(`the slowest open of your feed took ${longest}`, `самое долгое открытие вашей ленты заняло ${longest}`),
      run.how === 'open' && this.t(`${range(failed, String)} attempts failed`, `неудачных открытий было ${range(failed, String)}`)].filter(Boolean);
    return this.t(` We made this run ${REPEATS} times: ${parts.slice(0, -1).map(p => `${p}, `).join('')}${parts.length > 1 ? 'and ' : ''}${parts.at(-1)}.`, ` Этот прогон мы сделали ${REPEATS} раз: ${parts.join(', ')}.`);
  }

  protected outcome(run: Run) {
    const slowest = this.w.within(this.w.top(run.slowest));
    if (run.how === 'copy') return this.t(`Your feed opened quickly every time, but for ${this.w.delay(run.delay)} your friend’s post was not in it.`,
      `Лента каждый раз открывалась быстро, но ${this.w.delay(run.delay)} поста друга в ней не было.`);
    if (run.how === 'open') {
      const yours = run.opens.filter(o => o[4]), failed = yours.filter(o => o[3]).length, first = this.w.within(yours[0][1]);
      return this.t(`Your friend’s post was in the very first feed, which opened in ${first}. But the store could not keep up: ${failed ? `${failed} times out of ${yours.length} your feed did not open, and the slowest open took ${slowest}` : `your feed took up to ${slowest} to open, and some people’s did not open at all`}.`,
        `Пост друга был в первой же ленте, она открылась за ${first}. Но хранилище не справилось: ${failed ? `${failed} раза из ${yours.length} ваша лента не открылась, а самое долгое открытие заняло ${slowest}` : `на открытие вашей ленты уходило до ${slowest}, а у некоторых других людей она не открылась совсем`}.`);
    }
    return run.who === 'one' ? this.t(`Every feed opened, and yours never took longer than ${slowest}.`, `Все ленты открылись, ваша — не дольше чем за ${slowest}.`)
      : this.t(`Every feed opened, but yours took up to ${slowest}: the posts of 24 celebrities had to be added.`, `Все ленты открылись, но на вашу уходило до ${slowest}: в неё добавляли посты 24 знаменитостей.`);
  }

  protected figures(prev: Run, run: Run): Figure[] {
    const { delay, open, top, number } = this.w;
    const failed: Figure = [this.t('Failed attempts, all readers', 'Неудачных открытий у всех'), prev.failed, run.failed];
    // The reader watches their own feed, and it may have got worse while everybody's got better.
    const [was, now] = [prev, run].map(r => r.opens.filter(o => o[4] && o[3]).length), yours: Figure[] = was !== now && (was < now) !== (prev.failed < run.failed) ? [[this.t('Failed attempts, yours', 'Неудачных открытий у вас'), was, now]] : [];
    // Failed attempts are the worst that can happen here, so once the number moves, it leads. When feeds are only just collected on opening, the title has already said it, and a phone shows two lines: the wait must be one of them.
    const said = run.how === 'open' && prev.how !== 'open', lead = !said && prev.failed !== run.failed;
    return [...yours, ...(lead ? [failed] : []), [this.t('Friend’s post available', 'Пост друга доступен'), this.ready(prev), this.ready(run)], [this.t('Slowest open', 'Самое долгое открытие'), open(top(prev.slowest)), open(top(run.slowest))],
      ...(lead || said ? [] : [failed]), [this.t('Copies', 'Копий'), number(prev.copies), number(run.copies)]];
  }

  protected reason(prev: Run, run: Run) {
    const { how, who } = run, n = authors(who), star = this.w.number(STAR);
    if (prev.how === how) {
      if (how === 'copy') return this.t('There is one queue for everybody, whoever you follow: your friend’s post waits for the same copies.', 'Очередь одна на всех, на кого бы вы ни подписались: пост друга ждёт те же копии.')
        + (this.w.delay(prev.delay) === this.w.delay(run.delay) ? '' : this.t(' The small difference is due to chance.', ' Небольшая разница случайна.'));
      // Whose feeds were refused is chance: in the recording with 24 celebrities all of yours opened.
      const mine = run.opens.filter(o => o[4] && o[3]).length;
      if (how === 'open') return who === 'many' ? this.t(`Now the store reads the posts of ${n} authors for your feed instead of ${authors(prev.who)}. That takes longer, so there is less room for the others.${mine ? '' : ' Your feed opened every time, but other people were refused.'}`, `Теперь для вашей ленты хранилище читает посты ${n} авторов вместо ${authors(prev.who)}. Это дольше, и остальным чаще не хватает места.${mine ? '' : ' Ваша лента открылась каждый раз, отказали другим.'}`)
        : this.t(`Now the store reads the posts of ${n} authors for your feed instead of ${authors(prev.who)}. But the other people’s feeds are the same, so it is still overloaded.${mine ? ` This time your feed was refused too, ${mine === 2 ? 'twice' : `${mine} times`}: whoever comes when there is no room is refused.` : ''}`, `Теперь для вашей ленты хранилище читает посты ${n} авторов вместо ${authors(prev.who)}. Но у остальных людей ленты прежние, и оно по-прежнему перегружено.${mine ? ` На этот раз отказали и вам, ${mine === 2 ? 'дважды' : `${mine} ${plural(mine, 'раз', 'раза', 'раз')}`}: отказ получает тот, кто пришёл, когда места нет.` : ''}`);
      return who === 'many' ? this.t('Your friend’s post still does not wait for other copies. But for each open the store now looks up 24 celebrities instead of one.', 'Пост друга по-прежнему не ждёт чужих копий. Но при каждом открытии хранилище ищет посты 24 знаменитостей, а не одной.')
        : this.t('Your friend’s post still does not wait for other copies. And for each open the store now looks up one celebrity instead of 24.', 'Пост друга по-прежнему не ждёт чужих копий. А при каждом открытии хранилище ищет посты одной знаменитости, а не 24.');
    }
    if (how === 'copy') return prev.how === 'open' ? this.t(`Feeds are ready in advance now, so they open quickly. But your friend’s copy waits for ${star} others.`, `Ленты теперь готовы заранее и открываются быстро. Но копия поста друга ждёт, пока сделают ${star} чужих.`)
      : this.t(`Now the celebrity’s post is copied too, and ${star} copies joined the queue ahead of your friend’s. `, `Теперь и пост знаменитости копируют: ${star} копий встали в очередь раньше копий поста друга. `)
        + (prev.who === 'many' ? this.t('But the posts of 24 celebrities no longer have to be added, and the feed opens much faster.', 'Зато посты 24 знаменитостей добавлять не нужно, и лента открывается быстрее.')
          : this.t('The feed opens faster, because nothing has to be added to it.', 'Зато в ленту ничего не нужно добавлять, и открывается она быстрее.'));
    if (how === 'open') return prev.how === 'copy' ? this.t('There are no copies to wait for: the first feed that opens already has your friend’s post. But now the store builds every feed anew each time, and it cannot keep up.', 'Копий нет, и ждать их не нужно: пост друга есть в первой же ленте, которая откроется. Но теперь хранилище каждый раз собирает ленту заново и не успевает.')
      : this.t('There are no copies, so your friend’s post is available right away. But now the store reads the posts of all the authors, not only of celebrities, and cannot keep up.', 'Копий больше нет, и пост друга доступен сразу. Но хранилище теперь читает посты всех авторов, а не только знаменитостей, и не успевает.');
    const add = who === 'many' ? this.t(' The posts of 24 celebrities are added when you open the feed, and that takes time.', ' Посты 24 знаменитостей добавляются, когда вы открываете ленту, и на это уходит время.') : this.t(' The celebrity’s post is added when you open the feed, and that is quick.', ' Пост знаменитости добавляют, когда вы открываете ленту, и это быстро.');
    return prev.how === 'copy' ? this.t('The celebrity’s post is no longer copied, so nothing is ahead of your friend’s post in the queue.', 'Пост знаменитости больше не встаёт в очередь, и перед постом друга никого нет.') + add
      : this.t('Friends’ posts are ready in advance, and copying them took a moment. The store looks up only celebrity posts and keeps up.', 'Посты друзей готовы заранее, копии заняли мгновение. Хранилище ищет только посты знаменитостей и успевает.')
      + (who === 'many' ? this.t(' But there are 24 celebrities, and that still takes time.', ' Но знаменитостей 24, и на это всё равно уходит время.') : '');
  }

  protected conclusion(run: Run) {
    const title = run.how === 'copy' ? this.t('Why it happened', 'Почему так вышло') : run.how === 'open' ? this.t('Half a solution', 'Это половина решения')
      : run.who === 'one' ? this.t('Your friend’s post does not wait, and feeds open', 'Пост друга не ждёт, и ленты открываются') : this.t('This speed has a price', 'У скорости есть цена');
    return { title, text: `${this.lesson(run)} ${this.advice(run)}`.trim() };
  }

  private lesson(run: Run) {
    const wait = Math.round(STAR / RATE);
    if (run.how === 'copy') return this.t(`The service makes ${RATE} copies a second, so one celebrity’s post keeps it busy for about ${wait} s. Everybody who posts after that waits.`,
      `Сервис делает ${RATE} копий в секунду, и один пост знаменитости занимает его примерно на ${wait} с. Все, кто написал позже, ждут.`);
    if (run.how === 'open') return this.t('Your friend’s post does not wait, but readers do. The same feeds are collected again on every open, and there are far more opens than new posts.',
      'Пост друга не ждёт, зато ждут читатели. Одни и те же ленты собираются заново при каждом открытии, а открывают их намного чаще, чем пишут посты.');
    const limit = this.t(`The service decides who counts as a celebrity, and here the limit is ${LIMIT} followers. The service makes ${RATE} copies a second, so a post by an author just under that limit holds everybody else up for about 1 s.`,
      `Кого считать знаменитостью, решает сервис, здесь граница — ${LIMIT} подписчиков. Он делает ${RATE} копий в секунду, и пост автора у самой границы задержит остальных примерно на 1 с.`);
    if (run.who === 'one') return limit;
    const one = find({ how: 'mix', who: 'one' });
    return this.t(`The store looks up 24 celebrities on every open. That is why your feed takes up to ${this.w.open(this.w.top(run.slowest))}, and with one celebrity it takes up to ${this.w.open(this.w.top(one.slowest))}. The more of them you follow, the longer it takes.`,
      `При каждом открытии хранилище ищет посты 24 знаменитостей. Поэтому на открытие ленты уходит до ${this.w.open(this.w.top(run.slowest))}, а с одной знаменитостью — до ${this.w.open(this.w.top(one.slowest))}. Чем больше таких подписок, тем дольше.`);
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private get untried() { return HOWS.filter(how => !this.tried({ how })); }
  private get other(): Who | undefined { return (['many', 'one'] as const).find(who => !this.tried({ how: 'mix', who })); }
  private advice(run: Run) {
    const { untried, other } = this;
    if (run.how === 'mix') {
      if (other) return other === 'many' ? this.t('Now follow 24 celebrities: this option has a price.', 'Теперь подпишитесь на 24 знаменитости: у этого способа есть цена.') : this.t('Now compare it with 1\u00a0celebrity.', 'Теперь сравните с 1\u00a0знаменитостью.');
      return untried.length ? this.t(`To compare, try ${this.name(untried[0])}.`, `Для сравнения попробуйте ${this.name(untried[0])}.`) : '';
    }
    if (untried.length === 2) return this.t('Now change how posts get into feeds. What could help?', 'Теперь измените, как пост попадает в ленты. Что поможет?');
    return untried.length ? untried[0] === 'mix' ? this.t(`Now try ${this.name('mix')}.`, `Теперь попробуйте ${this.name('mix')}.`) : this.t(`To compare, try ${this.name(untried[0])}.`, `Для сравнения попробуйте ${this.name(untried[0])}.`) : '';
  }
  /** The settings the conclusion talks about. */
  protected suggest(run: Run) { return run.how === 'mix' && this.other ? ['who'] : this.untried.length ? ['how'] : []; }

  protected reply(choice: string) {
    return { right: choice === 'site', html: {
      faster: this.t('<b>Not quite.</b> Even if the emails go out twice as fast, the class will still wait at the back of the queue.', '<b>Не совсем.</b> Даже если письма пойдут вдвое быстрее, класс всё равно останется в конце очереди.'),
      none: this.t('<b>Not quite.</b> Nobody waits in the queue now. But the parents in that class will only learn the news when they happen to look, and in the morning everyone opens the site at once.', '<b>Не совсем.</b> Очереди больше нет. Но теперь и 25 родителей узнают новость, только если сами зайдут, а утром на сайт приходят все разом.'),
      site: this.t('<b>Yes.</b> The short job no longer stands behind the long one. The price: a parent sees the school-wide news only after opening the site. A separate queue for big mailings would also help the class, but all 3,000 emails would still have to be sent.', '<b>Верно.</b> Короткая работа больше не стоит за длинной. Цена: общее объявление увидит только тот, кто зашёл на сайт. Помогла бы и отдельная очередь для больших рассылок, но все 3000 писем всё равно пришлось бы отправить.'),
    }[choice]! + ' ' + this.t('Such problems always look the same: small jobs and a huge one share a single queue.', 'Такие сбои всегда устроены одинаково: мелкие дела и одно огромное стоят в общей очереди.') };
  }

  protected sceneLabel(run?: Run) {
    const names = this.t('The queue of copies, the ready feeds and the post store', 'Очередь копий, готовые ленты и хранилище постов');
    return run ? `${names}. ${this.t(`Friend’s post available: ${this.ready(run)}, copies made: ${this.w.number(run.copies)}, failed attempts to open a feed: ${run.failed}`, `Пост друга доступен: ${this.ready(run)}, сделано копий: ${this.w.number(run.copies)}, неудачных открытий: ${run.failed}`)}` : names;
  }
  protected cells(r: Run) {
    return `<td>${this.w.how[r.how]}, ${this.stars(r.who)}</td><td class="${r.delay > 1000 ? 'bad' : 'good'}">${this.ready(r)}</td><td class="${r.slowest > 100 ? 'slow' : ''}">${this.w.open(this.w.top(r.slowest)).replace('<', '&lt;')}</td>
      <td class="${r.failed ? 'bad' : 'good'}">${r.failed}</td><td>${this.w.number(r.copies)}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide, setup } = this, run = this.find(setup), { how } = setup, { number } = this.w;
    const gray = 'var(--sl-color-gray-3)', size = wide ? 14 : 12.5, head = wide ? 15 : 13;
    const W = wide ? 700 : 340, gap = wide ? 26 : 14, half = (W - gap) / 2, pad = wide ? 13 : 8;
    const lane = wide ? 44 : 34, h1 = wide ? 98 : 84, y2 = lane + h1 + lane, h2 = wide ? 108 : 108, H = y2 + h2, x2 = half + gap;
    const author = (h2 - (wide ? 10 : 8)) / 2;
    const box: Record<Place, [x: number, y: number, w: number, h: number]> = { you: [0, 0, W, 0], ready: [0, lane, half, h1], store: [x2, lane, half, h1], queue: [0, y2, half, h2],
      star: [x2, y2, half, author], friend: [x2, y2 + h2 - author, half, author] };
    // A part that this option does not use says so in words, and they must stay readable.
    const out: string[] = [], unused: Place[] = how === 'open' ? ['ready', 'queue'] : how === 'copy' ? ['store'] : [];
    const dim = (...p: Place[]) => scene.focus && !p.some(x => scene.focus!.includes(x) || unused.includes(x)) ? .55 : 1;
    const frame = (place: Place, stroke: string, bold = false, off = false) => {
      const [x, y, w, h] = box[place];
      return `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--${stroke})" stroke-width="${bold ? 2 : 1}" ${off ? 'stroke-dasharray="5 5"' : ''}/>`;
    };
    const group = (place: Place, parts: string[]) => out.push(`<g opacity="${dim(place)}">${parts.join('')}</g>`);
    const sum = (friend: boolean, when: 'left' | 'landed') => scene.batches.reduce((n, b) => n + (b.friend === friend && b[when] <= v ? b.copies : 0), 0);
    const [stars, friends] = [scene.queued[0] <= v ? STAR - sum(false, 'left') : 0, scene.queued[1] <= v ? FRIEND - sum(true, 'left') : 0], made = sum(false, 'landed') + sum(true, 'landed');
    const [HEART, STARS] = ['♥︎', '★'];

    // Feeds that are ready before anybody opens them.
    const line = (x: number, y: number, sign: string, colour: string, text: string, weight = 560) => label(x, y, sign, size, `var(--${colour})`, 700) + label(x + (wide ? 21 : 17), y, text, size, undefined, weight);
    const [rx, ry] = [pad, lane + (wide ? 25 : 20)];
    group('ready', [frame('ready', 'sl-color-gray-4', false, how === 'open'), label(rx, ry, this.t('Ready feeds', 'Готовые ленты'), head, how === 'open' ? gray : undefined, 650),
      ...how === 'open' ? [label(rx, ry + (wide ? 24 : 20), this.t('this option has none', 'в этом способе их нет'), size, gray)]
      : [line(rx, ry + (wide ? 25 : 22), HEART, 'good', this.t(`friend’s: ${sum(true, 'landed')} of ${FRIEND}`, `друга: ${sum(true, 'landed')} из ${FRIEND}`)),
        line(rx, ry + (wide ? 48 : 41), STARS, 'ask', how === 'copy' ? this.t(`${wide ? 'celebrity’s: ' : ''}${number(sum(false, 'landed'))} of ${number(STAR)}`, `${wide ? 'знаменитости: ' : ''}${number(sum(false, 'landed'))} из ${number(STAR)}`) : this.t('not copied', 'не копируем'))]]);

    const jobs = scene.jobs.filter(j => j.at <= v), working = jobs.filter(j => j.start <= v && j.done > v).length, queued = jobs.filter(j => !j.refused && j.start > v).length, refused = jobs.filter(j => j.refused).length;
    const sx = x2 + pad, cell = wide ? 15 : 10.5, cx = sx + (wide ? 78 : 62);
    const slot = (x: number, y: number, on: boolean, colour: string) => `<rect x="${x}" y="${y}" width="${cell - 2}" height="${cell - 2}" rx="2.5" stroke="var(--${on ? colour : 'sl-color-gray-4'})" fill="${on ? `var(--${colour})` : 'none'}"/>`;
    const row = (y: number, name: string, n: number, on: number, colour: string) => label(sx, y + cell - 3, name, wide ? 13.5 : 12.5, gray) + Array.from({ length: n }, (_, i) => slot(cx + i * cell, y, i < on, colour)).join('');
    const posts = `${scene.saved[0] <= v ? `<tspan fill="var(--ask)">${STARS}</tspan> ` : ''}${scene.saved[1] <= v ? `<tspan fill="var(--good)">${HEART}</tspan>` : ''}`;
    group('store', [frame('store', refused ? 'bad' : 'sl-color-gray-4', refused > 0), label(sx, ry, this.t('Post store', wide ? 'Хранилище постов' : 'Хранилище'), head, undefined, 650),
      `<text x="${x2 + half - pad}" y="${ry}" font-size="${head}" font-weight="700" text-anchor="end">${posts}</text>`,
      ...how === 'copy' ? [label(sx, ry + (wide ? 24 : 20), this.t('feeds do not need it', 'для лент не нужно'), size, gray)]
      : [row(ry + (wide ? 10 : 10), this.t('reading', 'читает'), SLOTS, working, 'ask'), row(ry + (wide ? 30 : 27), this.t('waiting', 'ждут'), LINE, queued, 'wait')],
      refused ? label(sx, lane + h1 - (wide ? 10 : 7), this.step >= 0 ? this.t(`refused so far: ${refused}`, `пока отказов: ${refused}`) : this.t(`refused: ${refused}`, `отказов: ${refused}`), size, 'var(--bad)', 650) : '']);

    // The line of copies: the head of it is on the left, one square is a pack of copies.
    const qy = y2 + (wide ? 25 : 20), cols = wide ? 21 : 16, step = (half - 2 * pad) / cols, ahead = friends > 0 && stars > 0;
    const packs = [Math.ceil(stars / PACK), Math.ceil(friends / PACK)], squares: string[] = [];
    for (let i = 0; i < packs[0] + packs[1]; i++) {
      const own = i >= packs[0], x = pad + i % cols * step, y = qy + (wide ? 36 : 45) + Math.floor(i / cols) * step, s = step - (wide ? 3 : 2);
      squares.push(own ? `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${s / 2}" fill="var(--good)"/>` : `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="2" fill="var(--ask)"/>`);
    }
    const status = ahead ? this.t(`${wide ? 'ahead of your friend’s' : 'ahead of friend'}: ${number(stars)}`, `${wide ? 'перед постом друга' : 'до поста друга'}: ${number(stars)}`)
      : stars ? this.t(`celebrity’s: ${number(stars)}`, `знаменитости: ${number(stars)}`) : friends ? this.t(`your friend’s: ${friends}`, `друга: ${friends}`) : how === 'open' ? this.t('no copies are made', 'копий не делаем') : this.t('empty', 'пусто');
    group('queue', [frame('queue', ahead ? 'bad' : 'sl-color-gray-4', ahead, how === 'open'), label(pad, qy, this.t('Queue of copies', 'Очередь копий'), head, how === 'open' ? gray : undefined, 650),
      wide ? label(half - pad, qy, how === 'open' ? '' : this.t(`${RATE} a second`, `${RATE} в секунду`), 13.5, gray, 500, 'end') : how === 'open' ? '' : label(pad, qy + 16, this.t(`${RATE} a second`, `${RATE} в секунду`), 12.5, gray),
      label(pad, qy + (wide ? 24 : how === 'open' ? 20 : 35), status, wide ? 15 : 13, ahead ? 'var(--bad)' : stars || friends ? undefined : gray, ahead ? 700 : 560), ...squares]);

    for (const [place, sign, colour, name, n] of [['star', STARS, 'ask', this.t('Celebrity', 'Знаменитость'), STAR], ['friend', HEART, 'good', this.t('Your friend', 'Ваш друг'), FRIEND]] as const) {
      // On a phone the name and “1 of 24” share the line only in slightly smaller letters.
      const [x, y] = box[place], many = place === 'star' && setup.who === 'many', tight = many && !wide;
      group(place, [frame(place, 'sl-color-gray-4'), label(x + pad, y + (wide ? 21 : 23), sign, size, `var(--${colour})`, 700), label(x + pad + (wide ? 21 : tight ? 15 : 17), y + (wide ? 21 : 23), name, tight ? 12 : head, undefined, 650),
        many ? label(x + half - pad, y + (wide ? 21 : 23), this.t('1 of 24', '1 из 24'), tight ? 12 : size, gray, 500, 'end') : '',
        label(x + pad, y + (wide ? 41 : 43), this.t(`${number(n)} followers`, `${number(n)} ${plural(n, 'подписчик', 'подписчика', 'подписчиков')}`), size, gray)]);
    }

    // Where a message leaves and where it arrives.
    const along = (p: Place, spot: number) => box[p][0] + 22 + spot * (box[p][2] - 44);
    const centre = (p: Place) => { const [x, y, w, h] = box[p]; return [x + w / 2, y + h / 2]; };
    const ways = (m: Scene['messages'][number], w: number): [number, number, number, number] => {
      if (m.from === 'you' || m.to === 'you') {
        const place = m.from === 'you' ? m.to : m.from, down = m.from === 'you', x = m.label || m.spot === undefined ? centre(place)[0] : along(place, m.spot);
        const [top, bottom] = w ? [12, lane - (wide ? 4 : 2)] : [m.tone === 'no' ? 10.5 : 8, lane - 5];
        // An answer with a caption stops on the edge of the box it came from: higher up it would read as a note to the number above it.
        return down ? [x, top, x, bottom] : w ? [x, lane + 2, x, lane - (wide ? 12 : 10)] : [x, bottom, x, top];
      }
      const [x, y] = m.from === 'queue' && m.spot !== undefined ? [along('queue', m.spot), 0] : centre(m.from);
      if (m.from === 'queue') return [x, y2 - (w ? 0 : 6), x, lane + h1 + (w ? 8 : 6)];
      if (m.to === 'store') return [x + half * .3, y2 + (m.from === 'friend' ? author + 20 : 8), x + half * .3, lane + h1 + 4];
      return [x2 + (w ? w / 2 - (wide ? 20 : 30) : 4), y, half - (w ? w / 2 - 14 : 6), y];
    };
    // In real time your request is still on its way when the answer starts back: one caption is enough for both.
    const latest = Math.max(...scene.messages.filter(m => m.mine && !m.label && v >= m.a && v <= m.end).map(m => m.a));
    // What has a caption goes on top of the crowd.
    for (const m of [...scene.messages].sort((a, b) => Number(!!(a.label || a.mine)) - Number(!!(b.label || b.mine)))) {
      if (v < m.a || v > m.end) continue;
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), k = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const s = wide ? 14 : 12.5, h = wide ? 26 : 22, text = m.label ?? (m.mine && m.a === latest ? this.t('you', 'вы') : ''), w = text ? text.length * s * .58 + 16 : 0;
      const [x1, y1, x2, y3] = ways(m, w), x = x1 + (x2 - x1) * k, y = y1 + (y3 - y1) * k, colour = `var(--${m.mine && m.tone !== 'no' ? 'sl-color-accent' : COLOUR[m.tone]})`, hollow = m.tone === 'ask' && !m.mine;
      if (text) out.push(`<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${hollow ? 'var(--sl-color-bg)' : colour}" stroke="${hollow ? colour : 'var(--sl-color-bg)'}" stroke-width="1.5"/>`, label(x, y + s * .35, text, s, hollow ? 'var(--sl-color-gray-1)' : 'var(--sl-color-black)', 620, 'middle'));
      else if (m.tone === 'no') out.push(`<circle cx="${x}" cy="${y}" r="${wide ? 9 : 7.5}" fill="${colour}"/>`, label(x, y + 4.5, '!', 12.5, 'var(--sl-color-black)', 700, 'middle'));
      // On its way from the author it is a post, not copies.
      else if (m.from === 'star' || m.from === 'friend') out.push(label(x, y + 5.5, m.from === 'star' ? STARS : HEART, wide ? 17 : 15, colour, 700, 'middle'));
      else if (m.tone === 'star' || m.tone === 'friend') out.push(m.tone === 'star' ? `<rect x="${x - 5}" y="${y - 5}" width="10" height="10" rx="2" fill="${colour}"/>` : `<circle cx="${x}" cy="${y}" r="5.5" fill="${colour}"/>`);
      else out.push(`<circle cx="${x}" cy="${y}" r="${wide ? 4 : 3.5}" fill="${hollow ? 'var(--sl-color-bg)' : colour}" stroke="${colour}" stroke-width="1.75"/>`);
    }
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = out.join('');

    const key: [string, string, string, string?][] = [['✓', 'good', this.t(wide ? 'friend’s post is there' : 'has the post', wide ? 'пост друга есть' : 'пост есть')]];
    if (how === 'copy') key.push(['–', 'wait', this.t(wide ? 'no friend’s post' : 'no', wide ? 'поста друга нет' : 'нет'), 'line']);
    if (how === 'open') key.push(['!', 'bad', wide ? this.t('did not open', 'не открылась') : this.t('refused', 'отказ')]);
    if (how === 'copy') key.push(['', 'ask', this.t(`up to ${PACK} copies`, `до ${PACK} копий`), 'pack']);
    if (how !== 'open') key.push(['', 'good', wide ? this.t('copies of the friend’s post', 'копии поста друга') : this.t('friend’s copies', 'копии друга'), 'dot']);
    key.push(['', 'none', wide ? this.t('somebody opens a feed', 'кто-то открывает ленту') : this.t('opens a feed', 'открывают'), 'dot line'], ['', 'none', wide ? this.t('the feed has arrived', 'лента пришла') : this.t('gets it', 'получили'), 'dot']);
    const html = key.map(([sign, colour, name, shape]) => `<span><i class="${shape ?? ''}" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;

    // Our reader's feed: every cell is one open, half a second apart.
    const opened = scene.cells.filter(c => c.at <= v), last = opened.at(-1), over = this.step < 0 && scene.length > 0 && v >= scene.length && opened.length === CELLS;
    this.querySelectorAll('[data-cells] i').forEach((cell, i) => {
      const c = scene.cells[i], look = c && c.at <= v ? c.look : '';
      if (cell.className === look) return;
      cell.className = look;
      cell.textContent = { yes: '✓', no: '–', lost: '!', '': '' }[look];
    });
    const figure = (name: string, title: string, value: string, tone = '') => {
      const el = this.$(name);
      el.className = tone;
      el.innerHTML = `<span>${title}</span><b>${value.replace('<', '&lt;')}</b>`;
    };
    const there = scene.arrived <= v, written = scene.saved[1] <= v, waited = scene.waited(v);
    figure('friend', there ? this.t(wide ? 'Friend’s post available' : 'Post available', wide ? 'Пост друга доступен' : 'Пост доступен') : this.t(wide ? 'Friend’s post on its way' : 'Post on its way', wide ? 'Пост друга в пути' : 'Пост в пути'), there ? this.ready(run) : written ? this.w.delay(waited) : '—', there ? run.delay > 1000 ? 'bad' : 'good' : waited > 1000 ? 'bad' : '');
    figure('opened', over ? this.t('Slowest open', wide ? 'Самое долгое открытие' : 'Открывалась до') : last?.look === 'lost' ? this.t('Your feed', 'Ваша лента') : this.t('Feed opened in', wide ? 'Лента открылась за' : 'Открылась за'), over ? this.w.open(this.w.top(run.slowest)) : !last ? '—' : last.look === 'lost' ? this.t('failed', 'отказ') : this.w.open(last.took), !over && last?.look === 'lost' ? 'bad' : (over ? run.slowest : last?.took ?? 0) > 100 ? 'slow' : '');
    figure('made', this.t('Copies made', 'Сделано копий'), number(made));
  }
}
customElements.define('feed-lab', FeedLab);
