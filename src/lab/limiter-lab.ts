/** The rate limit lab: its texts and picture. */
import { APP, BOT, END, FROM, GATES, LAUNCH, LIMIT, PACKS, PEOPLE, PLACES, RESERVE, SLOTS, SLOW, attack, count, find, path, plural, walk, words, type How, type Place, type Run, type Scene, type Setup, type Where, type Who } from './limiter';
import { LabShell, label, type Figure } from './shell';

type Box = [x: number, y: number, w: number, h: number];
const COLOUR: Record<Who, string> = { person: 'var(--person)', bot: 'var(--bot)', app: 'var(--ask)' };
/** Who sent a request is told by the shape as well as by the colour. */
const shape = (who: Who, x: number, y: number, r: number, fill = COLOUR[who]) => who === 'person' ? `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
  : who === 'bot' ? `<rect x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" rx="1.5" fill="${fill}"/>`
  : `<path d="M${x} ${y - r * 1.15}l${r * 1.2} ${r * 2.15}h${-r * 2.4}z" fill="${fill}"/>`;

class LimiterLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('how' | 'where')[] = ['how', 'where'];
  protected parse(v: Record<string, string>) { return { how: v.how as How, where: v.where as Where }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return attack(run); }
  protected idle(run: Run): Scene { return { ...attack(run), asks: [], messages: [], second: Infinity }; }
  /** The first pack goes the same way for every own counter, and for a shared one that does not have a reserve. */
  protected walk(run: Run) { return walk(run, this.ru, !this.fromBase(run, 'where') && this.walked.some(r => r.where === run.where && (run.where === 'own' || r.how !== 'reserve'))); }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  protected bad(run: Run) { return !this.solved(run); }
  /** The bot gets no more than was promised. A reserve is another promise, not a mistake. */
  protected solved(run: Run) { return run.where === 'one' && run.how !== 'clock'; }
  private name(text: string) { return this.t(`“${text}”`, `«${text}»`); }
  protected option(setting: 'how' | 'where', s: Setup) { return setting === 'how' ? this.name(this.w.how[s.how]) : s.where === 'own' ? this.t('each gate has its own counter', 'у каждого входа свой счётчик') : this.t('one counter for all gates', 'один счётчик на все входы'); }
  protected runName(r: Setup) { return `${this.option('how', r)}, ${this.option('where', r)}`; }
  private people(n: number) { return `${n} ${this.t(n === 1 ? 'person' : 'people', plural(n, 'человек', 'человека', 'человек'))}`; }
  private get wait() { return this.seconds(SLOW, 2); }

  protected get start() { return this.w.start; }
  protected running(run: Run) {
    return run.where === 'one' ? this.t('Slowed down, most of all as the new second begins, and the dots fly even slower. Watch the shared counter.', 'Запись замедлена, сильнее всего на границе секунд, а точки летят ещё медленнее. Следите за общим счётчиком.')
      : this.t('Slowed down, most of all as the new second begins. Watch the counters at the gates.', 'Запись замедлена, сильнее всего на границе секунд. Следите за счётчиками на входах.');
  }
  protected hurrying(run: Run) { return { title: this.runName(run), text: this.running(run) }; }
  protected question() { return this.t('How many of the bot’s requests will get through, and will the app get all 20 answers?', 'Сколько запросов бота пройдёт и получит ли приложение все 20 ответов?'); }
  protected resultTitle(run: Run) {
    if (run.where === 'own') return run.how === 'reserve' ? this.t(`A reserve of ${RESERVE} at every gate, and all ${run.bot} were let in`, `Запас ${RESERVE} на каждом входе, и впустили все ${run.bot}`)
      : this.t(`The limit is ${LIMIT}, but all ${run.bot} were let in`, `Лимит ${LIMIT}, а впустили все ${run.bot}`);
    return { clock: this.t(`${run.bot} bot requests got through, twice the limit`, `От бота прошло ${run.bot}, вдвое больше лимита`), last: this.t(`Only ${run.bot} from the bot, but also only ${run.app} of the app’s ${APP}`, `От бота прошло ${run.bot}, но и от приложения только ${run.app} из ${APP}`),
      reserve: this.t('The app got everything, but the bot got plenty too', 'Приложение получило всё, но и бот успел много') }[run.how];
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected outcome(run: Run) {
    const waited = this.t(`${this.people(run.slow)} waited longer than ${this.wait}`, `${this.people(run.slow)} ${plural(run.slow, 'ждал', 'ждали', 'ждали')} дольше ${this.wait}`);
    if (run.where === 'own') {
      const turned = this.turned(run);
      return this.t(`The limit did not stop a single request from the bot. But the server ran out of room: ${turned} of those requests and ${this.people(run.errors)} got an error. Another ${waited}.`,
        `Лимит не остановил ни одного запроса бота. Но серверу не хватило мест: ошибку получили ${turned} ${plural(turned, 'запрос', 'запроса', 'запросов')} бота и ${this.people(run.errors)}. Ещё ${waited}.`);
    }
    if (run.how === 'clock') return this.t(`All ${run.bot} got through within ${this.gap}. No person got an error, but ${waited}. Only ${run.app} of the app’s ${APP} requests got through.`, `Все ${run.bot} прошли за ${this.gap}. Люди ошибок не получили, но ${waited}. От приложения прошли только ${run.app} из ${APP}.`);
    if (run.how === 'last') return this.t(`Nobody waited longer than ${this.wait}. But only ${run.app} of the app’s ${APP} requests got through. The rest were refused.`, `Никто не ждал дольше ${this.wait}. Но от приложения прошли только ${run.app} запросов из ${APP}, остальные получили отказ.`);
    return this.t(`The app got all ${run.app} answers. The bot got ${run.bot} requests through, and ${waited}.`, `Приложение получило все ${run.app} ответов. От бота прошёл ${run.bot} запрос, и ${waited}.`);
  }
  /** Bot requests that a gate let in and the server had no room for. */
  private turned(run: Run) { return run.rows.filter(r => r[0] === 'bot' && r[4] === 'full').length; }
  /** Time between the bot's two packs. */
  private get gap() { return this.seconds(PACKS[1] - PACKS[0]); }

  protected figures(prev: Run, run: Run): Figure[] {
    // The title already says how many the bot got.
    return [[this.t('People who waited or got an error', 'Людей с ожиданием или ошибкой'), prev.slow + prev.errors, run.slow + run.errors], [this.t('Bot requests let in', 'Прошло от бота'), prev.bot, run.bot], [this.t('App requests served', 'Успешных запросов приложения'), prev.app, run.app, true]];
  }

  /** Why the numbers differ from the earlier run: it must be true for this very pair. */
  protected reason(prev: Run, run: Run) {
    if (run.where === 'own') return prev.where === 'own' ? this.t(`We count differently now, but every gate still sees only a quarter of the bot’s requests. The server ran out of room: ${this.turned(run)} of the bot’s requests and ${this.people(run.errors)} got an error.`, `Считаем иначе, но каждый вход по-прежнему видит только четверть запросов бота. Серверу не хватило мест: ошибку получили ${this.turned(run)} ${plural(this.turned(run), 'запрос', 'запроса', 'запросов')} бота и ${this.people(run.errors)}.`)
      : this.t(`Now every gate counts only its own requests. The bot sent ${BOT / GATES} to each, and no gate noticed anything wrong.`, `Теперь каждый вход считает только свои запросы. Бот прислал на каждый по ${BOT / GATES}, и ни один не заметил лишнего.`);
    if (prev.where === 'own') return {
      clock: this.t(`One counter now sees everything the bot sends. But it starts from zero with the new second, so two bursts of ${LIMIT} got through. The app needed ${APP} within one second and got ${LIMIT}.`,
        `Один счётчик видит все запросы бота. Но с новой секундой он начинает с нуля, и прошли две пачки по ${LIMIT}. Приложению нужно было ${APP} за одну секунду, а дали ${LIMIT}.`),
      last: this.t('One counter now sees everything let in over the last second through any gate. The app has its own count, but the same limit.', 'Один счётчик видит всё, что прошло за последнюю секунду через любой вход. У приложения свой счёт, но лимит тот же.'),
      reserve: prev.how === 'reserve' ? this.t(`The bot now has one reserve of ${RESERVE} for all the gates instead of four, plus ${run.bot - RESERVE} that refilled. The app needs exactly ${APP}.`, `Теперь у бота не четыре запаса, а один на все входы: ${RESERVE} запросов, и ещё ${run.bot - RESERVE} запрос успел накопиться. Приложению нужно как раз ${APP}.`)
        : this.t(`One counter now covers all the gates and gives each client a reserve of ${RESERVE}. The bot also got ${run.bot - RESERVE} more, because its reserve had refilled a little. The app needs exactly ${APP}.`, `Счётчик теперь один на все входы и даёт каждому клиенту запас в ${RESERVE} запросов. У бота ещё ${run.bot - RESERVE} запрос успел накопиться. Приложению нужно как раз ${APP}.`),
    }[run.how];
    if (run.how === 'clock') return prev.how === 'last' ? this.t(`The counter starts from zero at each new second, and the bot gets ${LIMIT} more.`, `С новой секундой счётчик начинает с нуля, и бот получает ещё ${LIMIT}.`)
      : this.t(`This way of counting has no reserve, just ${LIMIT} in each second on the clock. The bot’s requests fell into two different seconds, the app’s into one.`, `Теперь считаем без запаса: по ${LIMIT} в каждую секунду на часах. Запросы бота попали в две разные секунды, а запросы приложения — в одну.`);
    if (run.how === 'last') return prev.how === 'clock' ? this.t('The new second on the clock no longer helps the bot: its first burst is still in the last second.', 'Новая секунда на часах боту больше не помогает: первая пачка всё ещё в последней секунде.')
      : this.t(`This way of counting has no reserve: ${LIMIT} requests in any one second, for the bot and the app alike.`, `Теперь считаем без запаса: за любую секунду проходит не больше ${LIMIT} запросов бота и не больше ${LIMIT} запросов приложения.`);
    return this.t(`A client that has been quiet may send ${RESERVE} at once. That is what the app needed. The bot used its reserve too and got ${run.bot - RESERVE} more that had refilled. Bigger bursts mean more waiting.`, `Кто молчал, может прислать сразу ${RESERVE}. Приложению этого хватило. Бот тоже потратил запас, и накопился ещё ${run.bot - RESERVE} запрос. Пачки больше, и люди ждут чаще.`);
  }

  protected conclusion(run: Run) {
    const title = !this.solved(run) ? this.t('Why it happened', 'Почему так вышло') : run.how === 'last' ? this.t(`No more than ${LIMIT} in any one second`, `В любую секунду не больше ${LIMIT}`) : this.t(`Up to ${RESERVE} at once, ${LIMIT} a second on average`, `Сразу до ${RESERVE}, а в среднем ${LIMIT} в секунду`);
    return { title, text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    if (run.where === 'own') return this.t(`There are four gates, and each one gives the bot a separate limit. Together they allow four times as much, and no gate can see it.`, 'Входов четыре, и каждый даёт боту отдельный лимит. Вместе они разрешают вчетверо больше, и ни один вход этого не видит.');
    if (run.how === 'clock') return this.t(`“${LIMIT} in each second on the clock” is not the same as “${LIMIT} in any one second”. Around the change of seconds twice as many get through, yet each second on the clock has only ${LIMIT}.`,
      `«${LIMIT} в каждую секунду на часах» и «${LIMIT} за любую секунду» — разные обещания. На стыке секунд проходит вдвое больше, хотя в каждой секунде на часах только ${LIMIT}.`);
    const price = this.t(`every request waits about ${this.seconds(run.check, 3)} for the shared counter`, `каждый запрос ждёт общий счётчик, около ${this.seconds(run.check, 3)}`);
    return run.how === 'last' ? this.t(`The cost: an honest app that needs ${APP} answers at once misses out on ${APP - run.app}. And ${price}.`, `Цена: честное приложение, которому нужны ${APP} ответов сразу, ${APP - run.app} из них не получает. И ${price}.`)
      : this.t(`Good for apps that start with a burst, but the server must cope with such a burst from anyone. And ${price}.`,
        `Удобно приложениям, которые на старте шлют пачку, но такую пачку сервер должен выдержать от любого. И ${price}.`);
  }

  /** The most useful run that is still missing, one change away where possible. */
  private get missing() {
    const tried = (part: Partial<Setup>) => this.tried(part);
    return { one: !tried({ where: 'one' }), clock: !tried({ how: 'clock', where: 'one' }), last: !tried({ how: 'last', where: 'one' }), reserve: !tried({ how: 'reserve', where: 'one' }), own: !tried({ where: 'own' }) };
  }
  private advice(run: Run) {
    const { missing } = this, own = this.runs.filter(r => r.where === 'own').length;
    if (run.where === 'own') {
      if (missing.one) return own > 1 ? this.t(' Counting differently does not help. Now change where the counter is.', ' Считать иначе не помогает. Теперь измените, где лежит счётчик.') : this.t(' Now change one setting. What could help?', ' Теперь измените одну настройку. Что поможет?');
      return missing.last || missing.reserve || missing.clock ? this.t(' Now go back to one counter for all gates.', ' Теперь верните один счётчик на все входы.') : '';
    }
    if (run.how === 'clock' && missing.last) return this.t(' Now change how you count. What could help?', ' Теперь измените, как считать. Что поможет?');
    if (missing.reserve) return this.t(` Now try “${this.w.how.reserve}”.`, ` Теперь попробуйте ${this.name(this.w.how.reserve)}.`);
    const next = missing.last ? this.w.how.last : missing.clock ? this.w.how.clock : missing.own ? this.w.where.own : '';
    return next && this.t(` To compare, try “${next}”.`, ` Для сравнения попробуйте ${this.name(next)}.`);
  }
  /** The settings the conclusion talks about. */
  protected suggest(run: Run) {
    const { missing } = this;
    if (run.where === 'own') return missing.one ? this.runs.filter(r => r.where === 'own').length > 1 ? ['where'] : this.settings : missing.last || missing.reserve || missing.clock ? ['where'] : [];
    return missing.last || missing.reserve || missing.clock ? ['how'] : missing.own ? ['where'] : [];
  }

  protected reply(choice: string) {
    return { right: choice === 'days', html: {
      days: this.t('<b>Yes.</b> On Monday the three Sunday guests still count, so there is no room for three more. The cost: the gym has to remember the date of every visit.', '<b>Верно.</b> В понедельник троих воскресных гостей ещё помнят, и новых троих не пустят. Цена: залу придётся хранить дату каждого визита.'),
      check: this.t('<b>Not quite.</b> The check will find three guests in one week and three in the next. By the calendar everything is fine.', '<b>Не совсем.</b> Проверка найдёт троих в одной неделе и троих в другой. По календарю всё в порядке.'),
      logs: this.t('<b>Not quite.</b> Now each entrance has its own three, and even more guests can get in. The logs would have to be added up.', '<b>Не совсем.</b> Теперь на каждом входе свои трое, и гостей можно провести ещё больше. Записи пришлось бы складывать.'),
    }[choice]! + ' ' + this.t('The warning sign is always the same: the count resets on a calendar date, no matter what has just happened.', 'Примета этой ошибки везде одна: счётчик обнуляется по календарю, что бы ни случилось минуту назад.') };
  }

  protected note(run?: Run) {
    if (!run) return '';
    const span = ([from, to]: [number, number]) => from === to ? '' : `${from}–${to}`, waited = span(run.spread.slow), errors = span(run.spread.errors);
    if (!waited) return '';
    return errors ? this.t(` The numbers change a little from one run to the next: ${errors} people got an error, and ${waited} waited longer than ${this.wait}.`, ` От прогона к прогону числа немного меняются: ошибку получали ${errors} человека, дольше ${this.wait} ждали ${waited}.`)
      : this.t(` The numbers change a little from one run to the next: ${waited} people waited longer than ${this.wait}.`, ` От прогона к прогону числа немного меняются: дольше ${this.wait} ждали ${waited} человек.`);
  }
  protected sceneLabel(run?: Run) {
    return this.t('People, the bot and the app, four gates and the server', 'Люди, бот и приложение, четыре входа и сервер')
      + (run ? this.t(`. Bot requests let in: ${run.bot} of ${BOT}, app requests served: ${run.app} of ${APP}, longest queue: ${run.queue}`, `. Прошло от бота: ${run.bot} из ${BOT}, успешных запросов приложения: ${run.app} из ${APP}, самая длинная очередь: ${run.queue}`) : '');
  }
  protected cells(r: Run) {
    const how = this.w.how[r.how].replace(/,? (который пополняется|that refills)/, '<span class="more">$&</span>');
    return `<td>${how}, ${r.where === 'one' ? this.t('one counter for all gates', 'счётчик один на все входы') : this.t('each gate has its own counter', 'у каждого входа свой счётчик')}</td><td class="${this.solved(r) ? r.bot > LIMIT ? 'slow' : 'good' : 'bad'}">${r.bot}</td>
      <td class="${r.app < APP ? 'slow' : 'good'}">${r.app}</td><td class="${r.slow ? 'slow' : ''}">${r.slow}</td><td class="${r.errors ? 'bad' : 'good'}">${r.errors}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide, setup } = this, { how, where } = setup, one = where === 'one';
    const gray = 'var(--sl-color-gray-3)', small = wide ? 14 : 12.5, head = wide ? 15 : 13, line = 'var(--sl-color-gray-4)';
    const W = wide ? 700 : 340, H = wide ? 246 : 240;
    const gates = Array.from({ length: GATES }, (_, g): Box => wide ? [214, g * 63, 154, 57] : [g * 87, 78, 79, 56]);
    const boxes: Record<Who | 'counter' | 'server', Box> = wide
      ? { person: [0, 0, 144, 40], bot: [0, 50, 144, 98], app: [0, 158, 144, 88], counter: [450, 0, 250, 96], server: [450, 106, 250, 140] }
      : { person: [0, 0, 79, 56], bot: [85, 0, 123, 56], app: [214, 0, 126, 56], counter: [0, 156, 132, 84], server: [139, 156, 201, 84] };
    const box = (p: Place) => typeof p === 'number' ? gates[p] : boxes[p];
    const out: string[] = [], text = (x: number, y: number, s: string, size = small, fill?: string, weight?: number, anchor?: string) => out.push(label(x, y, s, size, fill, weight, anchor));
    const frame = ([x, y, w, h]: Box, stroke = line, width = 1, dash = '') => out.push(`<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" rx="9" fill="${dash ? 'none' : 'var(--sl-color-gray-7)'}" stroke="${stroke}" stroke-width="${width}" stroke-dasharray="${dash}"/>`);
    const pad = wide ? 12 : 8;

    const mine = (who: Who) => scene.asks.filter(a => a.who === who), sent = (who: Who) => mine(who).filter(a => a.sent <= v).length;
    const through = mine('bot').filter(a => a.passed && a.decided <= v).length, answers = mine('app').filter(a => a.passed && !a.refused && a.end <= v).length;

    // Who sends requests.
    const source = (who: Who, name: string, n?: number, word = '', of = '', colour?: string) => {
      const [x, y, w, h] = boxes[who];
      frame([x, y, w, h], COLOUR[who], 1.5);
      out.push(shape(who, x + pad + 5, y + (wide ? 20 : 15), wide ? 6 : 5));
      text(x + pad + (wide ? 18 : 14), y + (wide ? 25 : 19.5), name, head, undefined, 650);
      if (n === undefined) return;
      const big = wide ? 36 : 27, by = y + (wide ? h - 17 : 47), nx = x + pad + String(n).length * big * .6 + (wide ? 8 : 5);
      text(x + pad, by, String(n), big, colour, 700);
      text(nx, by - (wide ? 17 : 13.5), word, small, gray);
      text(nx, by, of, small, gray);
    };
    source('person', this.t('People', 'Люди'));
    // On the smallest phones a step has no row of people above, so their errors are counted here.
    const wrong = this.step >= 0 ? mine('person').filter(a => a.refused && a.end <= v).length : 0;
    if (!wide) text(pad, 42, wrong ? this.t(`errors: ${wrong}`, `ошибок: ${wrong}`) : this.t('one by one', 'по одному'), 12.5, wrong ? 'var(--bad)' : gray, wrong ? 620 : undefined);
    source('bot', this.t('Bot', 'Бот'), through, this.t('let in', 'впустили'), this.t(`of ${sent('bot')}`, `из ${sent('bot')}`), through > LIMIT ? one && how !== 'clock' ? 'var(--wait)' : 'var(--bad)' : undefined);
    source('app', this.t('App', 'Приложение'), answers, this.t(answers === 1 ? 'answer' : 'answers', plural(answers, 'ответ', 'ответа', 'ответов')), this.t(`of ${sent('app')}`, `из ${sent('app')}`), mine('app').some(a => !a.passed && a.decided <= v) ? 'var(--wait)' : undefined);

    const total = how === 'reserve' ? RESERVE : LIMIT;
    const meter = (who: Who, x: number, y: number, gate?: number, size = small) => {
      const n = count(scene, setup, who, v, gate), full = how === 'reserve' ? !n : n >= LIMIT;
      out.push(shape(who, x + 5, y - 4.5, 4.5));
      // In the other two ways the same place shows what has been let in, so on a phone what is left is written in another way.
      text(x + 14, y, wide && gate !== undefined ? `${n}/${total}` : gate !== undefined && how === 'reserve' ? this.t(`${n} left`, `ещё ${n}`) : this.t(`${n} of ${total}`, `${n} из ${total}`), size, full ? 'var(--wait)' : undefined, full ? 700 : 560);
      return n;
    };
    const fresh = how === 'clock' && v >= scene.second && v < scene.second + 1100 && scene.second > 0;
    gates.forEach(([x, y, w, h], g) => {
      frame([x, y, w, h], fresh && !one ? 'var(--sl-color-accent)' : line, fresh && !one ? 2.5 : 1);
      const name = this.t(`Gate ${g + 1}`, `Вход ${g + 1}`);
      if (one) return text(x + w / 2, y + h / 2 + 5, name, head, undefined, 650, 'middle');
      text(x + (wide ? pad : 7), y + (wide ? 22 : 17), name, head, undefined, 650);
      // The same place shows “let in” in the other two ways.
      if (wide && how === 'reserve') text(x + w - pad, y + 22, this.t('left', 'осталось'), 13.5, gray, 500, 'end');
      meter('bot', x + (wide ? pad : 6), y + (wide ? 44 : 34), g);
      meter('app', x + (wide ? 82 : 6), y + (wide ? 44 : 51), g);
    });

    // The shared counter, or a note about what the gates' own counters show.
    const what = { clock: this.t('this second', 'в эту секунду'), last: this.t('last second', 'последняя секунда'), reserve: this.t('left in reserve', 'осталось') }[how];
    const [cx, cy, cw, ch] = boxes.counter;
    if (one) {
      frame(boxes.counter, fresh ? 'var(--sl-color-accent)' : line, fresh ? 2.5 : 1);
      text(cx + pad, cy + (wide ? 23 : 18), this.t('Shared counter', 'Общий счётчик'), head, undefined, 650);
      const note = fresh ? this.t(wide ? 'new second: from zero' : 'from zero', wide ? 'новая секунда: с нуля' : 'снова с нуля') : wide ? { clock: this.t('let in this second', 'прошло в эту секунду'), last: this.t('let in over the last second', 'прошло за последнюю секунду'), reserve: this.t('left in reserve', 'осталось в запасе') }[how] : what;
      text(cx + pad, cy + (wide ? 42 : 35), note, wide ? 13.5 : 12.5, fresh ? 'var(--sl-color-accent-high)' : gray, fresh ? 700 : 500);
      (['bot', 'app'] as const).forEach((who, i) => {
        const y = cy + (wide ? 64 : 56) + i * (wide ? 20 : 19), n = meter(who, cx + pad, y);
        const x0 = cx + (wide ? 104 : 84), space = cx + cw - pad - x0;
        out.push(`<rect x="${x0}" y="${y - 9}" width="${space}" height="9" rx="2" fill="none" stroke="${line}"/><rect x="${x0}" y="${y - 9}" width="${space * n / total}" height="9" rx="2" fill="${COLOUR[who]}"/>`);
      });
    } else {
      frame(boxes.counter, line, 1, '4 5');
      const lines = wide ? [this.t('No shared counter', 'Общего счётчика нет'), fresh ? this.t('New second:', 'Новая секунда:') : this.t('Each gate counts only', how === 'last' ? 'Каждый вход сам считает, что' : 'Каждый вход сам считает,'),
        fresh ? this.t('every gate starts from zero', 'каждый вход считает с нуля') : { clock: this.t('what it let in this second', 'что прошло в эту секунду'), last: this.t('what it let in over the last second', 'прошло за последнюю секунду'), reserve: this.t('its own reserve', 'сколько осталось в запасе') }[how]]
        : fresh ? [this.t('No shared', 'Общего счётчика'), this.t('counter', 'нет'), this.t('gates: from zero', 'входы: с нуля')]
          : [this.t('No shared counter', 'Общего счёта нет'), ...{ clock: [this.t('gates count only', 'входы помнят'), this.t('this second', 'только эту секунду')], last: [this.t('gates count only', 'входы помнят'), this.t('the last second', 'последнюю секунду')], reserve: [this.t('each gate has', 'у каждого входа'), this.t('its own reserve', 'свой запас')] }[how]];
      lines.forEach((s, i) => text(cx + cw / 2, cy + ch / 2 + (i - 1) * (wide ? 21 : 19) + 5, s, small, fresh && i === 2 ? 'var(--sl-color-accent-high)' : gray, i ? fresh && i === 2 ? 700 : 500 : 600, 'middle'));
    }

    const [sx, sy, sw, sh] = boxes.server, inside = scene.asks.filter(a => a.at <= v && !a.refused && a.done > v);
    const working = inside.filter(a => a.start <= v), queue = inside.filter(a => a.start > v).sort((a, b) => a.start - b.start), turned = scene.asks.filter(a => a.refused && a.at <= v).length;
    const crowded = queue.length >= PLACES - 1;
    // The frame tells how the server is now, the number how many it has refused in all.
    const packed = queue.length >= PLACES;
    frame(boxes.server, packed ? 'var(--bad)' : crowded ? 'var(--wait)' : line, crowded ? 2 : 1);
    text(sx + pad, sy + (wide ? 23 : 18), this.t('Server', 'Сервер'), head, undefined, 650);
    if (turned) text(sx + sw - pad, sy + (wide ? 23 : 37), this.t(`refused: ${turned}`, `отказов: ${turned}`), small, 'var(--bad)', 650, 'end');
    const cell = wide ? 21 : 18, slot = (x: number, y: number, who?: Who) => out.push(`<rect x="${x}" y="${y}" width="${cell - 3}" height="${cell - 3}" rx="3" fill="none" stroke="${line}"/>${who ? shape(who, x + (cell - 3) / 2, y + (cell - 3) / 2, wide ? 5.5 : 4.8) : ''}`);
    const wy = sy + (wide ? 36 : 5), qy = sy + (wide ? 88 : 44), right = wide ? sx + pad + 92 : sx + sw - 4 - SLOTS * cell;
    text(wide ? sx + pad : right - 5, wy + cell - (wide ? 7 : 5), this.t('in progress', 'в работе'), small, gray, 500, wide ? 'start' : 'end');
    for (let i = 0; i < SLOTS; i++) slot(right + i * cell, wy, working[i]?.who);
    text(sx + pad, qy - 7, wide ? this.t(`queue: ${queue.length} of ${PLACES}`, `в очереди: ${queue.length} из ${PLACES}`) : this.t(`queue: ${queue.length}/${PLACES}`, `очередь: ${queue.length}/${PLACES}`), small, queue.length ? 'var(--wait)' : gray, queue.length ? 650 : 500);
    for (let i = 0; i < PLACES; i++) slot(sx + pad + i % 10 * cell, qy + Math.floor(i / 10) * cell, queue[i]?.who);

    this.time(H + (wide ? 14 : 8), W, out);

    // A labeled message stays clear of the boxes, and four of them to one box do not cover each other.
    const side = (from: Place, to: Place, size = 0): [number, number, number, number] => {
      const [a, b] = [box(from), box(to)], gate = typeof from === 'number' ? from : to as number;
      const mid = (p: Place, [x, y, w, h]: Box) => {
        const shift = size && typeof p !== 'number' ? (gate - (GATES - 1) / 2) * Math.min(wide ? 28 : 46, ((wide ? h : w) - (wide ? 20 : size)) / (GATES - 1)) : 0;
        return [x + w / 2 + (wide ? 0 : shift), y + h / 2 + (wide ? shift : 0)];
      };
      const [ax, ay] = mid(from, a), [bx, by] = mid(to, b), off = size && (wide ? size / 2 + 3 : 11);
      if (wide) return ax < bx ? [a[0] + a[2] + off, ay, b[0] - off, by] : [a[0] - off, ay, b[0] + b[2] + off, by];
      return ay < by ? [ax, a[1] + a[3] + off, bx, b[1] - off] : [ax, a[1] - off, bx, b[1] + b[3] + off];
    };
    for (const m of scene.messages) {
      if (v < m.a || v > m.end) continue;
      const size = wide ? 14 : 12.5, h = wide ? 26 : 22, w = m.label ? Math.max(h, m.label.length * size * .58 + 14) : 0;
      const p = (v - m.a) / (m.b - m.a), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2, [x0, y0, x1, y1] = side(m.from, m.to, w);
      const x = x0 + (x1 - x0) * ease, y = Math.max(m.label ? h / 2 + 1 : 0, y0 + (y1 - y0) * ease), colour = m.no ? 'var(--bad)' : COLOUR[m.who];
      if (m.label) {
        const px = Math.min(W - w / 2 - 1, Math.max(w / 2 + 1, x)), ask = m.label.endsWith('?');
        out.push(`<rect x="${px - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${ask ? 'var(--sl-color-black)' : colour}" stroke="${colour}" stroke-width="1.5"/>`);
        text(px, y + size * .35, m.label, size, ask ? colour : 'var(--sl-color-black)', 650, 'middle');
      } else if (m.full) out.push(`<path d="M${x} ${y - 6.5}v7.5m0 4.5v.01" stroke="${colour}" stroke-width="3.4" stroke-linecap="round"/>`);
      else if (m.no) out.push(`<path d="M${x - 4} ${y - 4}l8 8m0 -8l-8 8" stroke="${colour}" stroke-width="2.5" stroke-linecap="round"/>`);
      else out.push(shape(m.who, x, y, wide ? 5 : 4.5));
    }
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + (wide ? 66 : 52)}`);
    svg.innerHTML = out.join('');

    // Both signs are always there: a legend that depends on the settings would give the result away.
    const html = `<span><i class="cross">✕</i>${this.t('over the limit', 'сверх лимита')}</span><span><i class="cross">!</i>${this.t('no room at the server', 'на сервере нет места')}</span>`
      + (one && this.step >= 0 ? `<span><i class="ask">5?</i>${this.t('let 5 in?', 'пустить 5?')}</span><span><i class="yes">✓3</i>${this.t('yes, 3 of them', 'можно 3')}</span>` : '')
      + `<span><i class="yet"></i>${this.wide ? this.t('a person still waiting', 'человек ещё ждёт') : this.t('still waiting', 'ещё ждёт')}</span>` + `<span><i class="sent"></i>${this.t('sent', 'прислали')}</span><span><i class="in"></i><i class="in app"></i>${this.t('let in', 'впустили')}</span><span><i class="at"></i>${this.t('now', 'сейчас')}</span>` + (how === 'reserve' ? '' : `<span><i class="seen"></i>${this.t('what the counter remembers', 'что помнит счётчик')}</span>`);
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;
    this.drawPeople();
  }

  /** The run along the clock: the packs, the change of seconds and what the counter still remembers. */
  private time(top: number, W: number, out: string[]) {
    const { scene, at: v, wide, setup: { how } } = this, size = wide ? 13.5 : 12.5, gray = 'var(--sl-color-gray-3)';
    const x = (t: number) => 2 + (W - 4) * (Math.min(END, Math.max(FROM, t)) - FROM) / (END - FROM), base = top + (wide ? 44 : 38), now = scene.clock(v), zero = x(0), started = scene.asks.length > 0;
    if (started && how !== 'reserve') {
      const from = how === 'last' ? now - 1000 : now < 0 ? FROM : 0;
      out.push(`<rect x="${x(from)}" y="${top + 17}" width="${Math.max(0, x(now) - x(from))}" height="${base - top - 17}" fill="var(--sl-color-accent)" opacity=".2"/>`);
    }
    out.push(`<path d="M2 ${base}H${W - 2}" stroke="var(--sl-color-gray-4)" stroke-width="1.5"/><path d="M${zero} ${top}V${base + 6}" stroke="var(--sl-color-gray-2)" stroke-width="1.5" stroke-dasharray="4 3"/>`,
      label(zero - 8, top + 12, this.t('one second', 'одна секунда'), size, gray, 500, 'end'), label(zero + 14, top + 12, this.t('the next second', 'следующая секунда'), size, gray));
    const bar = wide ? 18 : 13, tall = wide ? 26 : 21;
    for (const [who, t] of [['bot', PACKS[0]], ['bot', PACKS[1]], ['app', LAUNCH]] as const) {
      const pack = scene.asks.filter(a => a.who === who && Math.abs(a.came - t) < 40), known = pack.filter(a => a.decided <= v);
      if (!known.length) continue;
      // On the other side the number would stand under the change of seconds or under the line of the clock.
      const before = t !== PACKS[1];
      const n = known.filter(a => a.passed).length, h = tall * pack.length / (BOT / 2), full = n && Math.max(3, tall * n / (BOT / 2)), left = x(t) - bar / 2;
      out.push(`<rect x="${left}" y="${base - h}" width="${bar}" height="${h}" fill="none" stroke="${COLOUR[who]}" stroke-dasharray="2 2"/><rect x="${left}" y="${base - full}" width="${bar}" height="${full}" fill="${COLOUR[who]}"/>`,
        label(before ? left - 6 : left + bar + (wide ? 11 : 6), base - 5, String(n), wide ? 17 : 15, 'var(--sl-color-white)', 700, before ? 'end' : 'start'));
    }
    // It starts under the labels: next to the change of seconds it would cross them out.
    if (started) out.push(`<path d="M${x(now)} ${top + 16}V${base + 4}" stroke="var(--sl-color-gray-1)" stroke-width="2"/>`);
  }

  /** People in the order they came: one mark for each. */
  private drawPeople() {
    const { scene, at: v } = this, people = scene.asks.filter(a => a.who === 'person'), seen = { now: 0, slow: 0, wrong: 0 };
    const cells = this.$('people').children;
    for (let i = 0; i < PEOPLE; i++) {
      const a = people[i], state = !a || a.sent > v ? '' : a.end > v ? 'wait' : a.refused ? 'wrong' : a.slow ? 'slow' : 'now';
      if (state && state !== 'wait') seen[state]++;
      if (cells[i].className !== state) cells[i].className = state;
    }
    this.$('came').textContent = this.t(`People opening a page: ${people.filter(a => a.sent <= v).length} of ${PEOPLE}`, `Люди открывают страницу: ${people.filter(a => a.sent <= v).length} из ${PEOPLE}`);
    for (const [name, n] of Object.entries(seen)) {
      const number = this.querySelector<HTMLElement>(`[data-counts] .${name}`)!;
      number.querySelector('b')!.textContent = String(n);
      number.classList.toggle('zero', !n);
      this.agree(number, n);
    }
  }
}
customElements.define('limiter-lab', LimiterLab);
