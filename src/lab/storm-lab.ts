/** The retry storm lab: its texts and picture. */
import { CAME, Count, END, PACE, PEOPLE, PLACES, SPEED, STEP, count, find, load, path, perPerson, plural, revival, walk, whole, words, type Message, type Place, type Run, type Scene, type Setup, type When, type Who } from './storm';
import { LabShell, label, type Figure } from './shell';

const COLOUR: Record<Message['tone'], string> = { ask: 'wait', ok: 'good', lost: 'bad', no: 'bad', full: 'bad' };
/** One dot in a stream and one cell of the line stand for this many requests. */
const GRAIN = 10;
const WHO: Who[] = ['both', 'site', 'budget'];
/** The moments when a total passes every next ten. */
const passes = (run: Run, column: Count) => {
  const all: number[] = [], total = run.series[column];
  for (let i = 1; i < total.length; i++) for (let n = Math.floor(total[i - 1] / GRAIN) + 1; n * GRAIN <= total[i]; n++)
    all.push((i - 1 + (n * GRAIN - total[i - 1]) / (total[i] - total[i - 1])) * STEP);
  return all;
};

const PATTERN = (id: string) => `<defs><pattern id="${id}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="var(--bad)"/><rect width="1.4" height="4" fill="var(--sl-color-bg)" opacity=".55"/></pattern></defs>`;

class StormLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('who' | 'when')[] = ['who', 'when'];
  private streams?: { run: Run; dots: Record<'calls' | 'sent' | 'useful' | 'wasted', number[]> };
  /** A phone on its side: the picture is wider and lower. */
  private get flat() { return !this.wide && innerHeight <= 480 && innerWidth >= 640; }
  private get lowWidth() { return Math.min(430, Math.max(340, Math.round(this.$('scene').getBoundingClientRect().width) || 430)); }
  connectedCallback() {
    if (!this.dataset.ready) addEventListener('resize', () => this.draw());
    super.connectedCallback();
  }
  protected parse(v: Record<string, string>) { return { who: v.who as Who, when: v.when as When }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return whole(run); }
  protected idle(run: Run) { return { ...whole(run), to: 0, over: false }; }
  protected walk(run: Run) {
    return walk(run, this.ru, { person: this.walked.some(r => r.who !== 'budget'), waste: this.walked.length > 0 });
  }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  protected bad(run: Run) { return run.back === null; }
  protected solved(run: Run) { return run.back !== null; }
  private name(who: Who) { return this.t(`“${this.w.who[who]}”`, `«${this.w.who[who]}»`); }
  private pause(when: When) { return this.t(`“${this.w.when[when]}”`, `«${this.w.when[when]}»`); }
  protected option(setting: 'who' | 'when', s: Setup) { return setting === 'who' ? this.name(s.who) : this.pause(s.when); }
  protected runName(r: Setup) { return `${this.option('who', r)}, ${this.w.when[r.when].toLowerCase()}`; }
  private number(n: number, digits = 1) { const s = n.toFixed(digits); return this.ru ? s.replace('.', ',') : s; }
  private each(run: Run) { return this.ratio(perPerson(run)); }
  private ratio(n: number) { return this.number(n, n < 2 ? 2 : 1); }
  private back(run: Run) { const s = revival(run); return s === null ? this.t('no', 'нет') : this.t(`after ${s}\u00a0s`, `через ${s}\u00a0с`); }

  protected get start() { return this.w.start; }
  protected running() {
    return this.t(`Shown about ${PACE}× faster. Watch what people get after the server comes back.`, `Ускорено примерно в ${PACE} раз. Следите, что получат люди, когда сервер оживёт.`);
  }
  protected hurrying() {
    return { title: this.t('The server is back, the answers are not', 'Сервер ожил, а ответов всё нет'), text: this.t('It goes on like this, so we sped it up.', 'Дальше всё то же самое, поэтому показываем быстрее.') };
  }
  protected question() { return this.t('Will the service come back on its own?', 'Оживёт ли сервис сам?'); }
  protected resultTitle(run: Run) {
    return run.back === null ? this.t('The server came back, but the service never did', 'Сервер ожил, а сервис так и не заработал')
      : this.t(`The server came back, and the service followed ${this.back(run).replace('after ', '')} later`, `Сервер ожил, и сервис заработал ${this.back(run)}`);
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }
  protected outcome(run: Run) {
    const more = Math.round((END - run.heal) / 1000);
    return run.back === null
      ? this.t(`We watched for ${more} s more, and nobody who came after the freeze began got an answer. The server received ${this.each(run)} requests per person on average.`,
        `Мы ждали ещё ${more} с, но из тех, кто пришёл после начала сбоя, ответа не получил никто. На одного человека серверу пришло в среднем ${this.each(run)} запроса.`)
      : this.t(`${PEOPLE - run.ok} people saw an error. Everyone who came after the service recovered got an answer. The server received ${this.each(run)} requests per person.`,
        `Ошибку увидели ${this.people(PEOPLE - run.ok)}. Все, кто пришёл после восстановления, получили ответ. На одного человека серверу пришло ${this.each(run)} запроса.`);
  }
  private people(n: number) { return `${n} ${plural(n, 'человек', 'человека', 'человек')}`; }

  protected figures(prev: Run, run: Run): Figure[] {
    // A few people more or fewer is chance: the repeated runs differ as much.
    const near = Math.abs(prev.ok - run.ok) <= 5, about = this.t(`about ${run.ok}`, `около ${run.ok}`);
    return [[this.t('Requests per person', 'Запросов на человека'), this.each(prev), this.each(run)],
      [this.t('Service works again', 'Сервис заработал'), this.back(prev), this.back(run)],
      [this.t('Got an answer', 'Получили ответ'), near ? about : prev.ok, near ? about : run.ok, true]];
  }

  protected reason(prev: Run, run: Run) {
    const few = this.t(`about ${load(run)} a second, and the server handles ${SPEED}`, `около ${load(run)} в секунду, а сервер успевает ${SPEED}`);
    const early = prev.back === null ? this.t(' Again, only those who came before the freeze got an answer.', ' Ответ снова получили только пришедшие до сбоя.')
      : this.t(' Only people who came before the freeze got an answer.', ' Ответ получили только пришедшие до сбоя.');
    if (prev.who === run.who) {
      if (run.who === 'budget') return this.t('There are hardly any retries here, so pauses between them change little.', 'Повторов здесь почти нет, поэтому и паузы между ними мало что меняют.');
      return (run.when === 'later' ? this.t('The retries came a little later, but there were almost as many of them.', 'Повторы пришли чуть позже, но их было почти столько же.')
        : this.t('The retries came a little sooner, but there were almost as many of them.', 'Повторы пришли чуть раньше, но их было почти столько же.')) + early;
    }
    if (run.who === 'budget') return this.t(`There are hardly any retries now. While the queue was shrinking, requests came in at ${few}.`, `Повторов почти не осталось. Пока очередь таяла, запросов приходило ${few}.`);
    if (run.who === 'both') return this.t(`Now both the app and the site retry, up to 4 × 4 = 16 requests per person. That is ${few}.`, `Теперь повторяют и приложение, и сайт: до 4 × 4 = 16 запросов на человека. Это ${few}.`) + early;
    return (prev.who === 'both' ? this.t(`Only the site retries: far fewer requests, but still too many, ${few}.`, `Повторяет только сайт. Запросов намного меньше, но всё ещё много: ${few}.`)
      : this.t(`Without the “1 retry per 10 requests” rule, everyone who gets no answer costs the server up to 4 requests. That is ${few}.`, `Без правила «1 повтор на 10 запросов» от каждого, кто не дождался, серверу приходит до 4 запросов. Это ${few}.`)) + early;
  }

  protected conclusion(run: Run) {
    const title = run.back !== null ? this.t('It recovers on its own', 'Сервис заработал сам')
      : this.pausesFailed(run) ? this.t('Pauses did not help', 'Паузы не помогли') : run.who === 'both' ? this.t('Why it stays down', 'Почему сервис лежит') : this.t('Even the site alone retries too much', 'Даже один сайт повторяет слишком много');
    return { title, text: this.lesson(run) + this.advice(run) };
  }
  /** The pauses are the news only when the same retries have been seen without them, and not twice in a row. */
  private pausesFailed(run: Run) {
    return run.when === 'later' && this.fromBase(run, 'when') && this.tried({ who: run.who, when: 'now' }) && !(run.who === 'site' && this.tried({ who: 'both', when: 'later' }));
  }
  private lesson(run: Run) {
    if (run.back !== null) return this.t('Requests now arrive more slowly than the server works, so it clears the queue. The cost: when the first try fails, few people get a second one, and the others see an error after 0.5 s.',
      'Запросы приходят медленнее, чем сервер работает, и он разбирает очередь. Цена: если первая попытка не удалась, вторую получают немногие, а остальные через 0,5 с видят ошибку.');
    if (this.pausesFailed(run)) return this.t('The queue is 20 s long, and the pauses are under half a second. The retries still come, and there are almost as many as without pauses.', 'Очередь длиной 20 с, а паузы короче полусекунды. Повторы всё равно приходят, и их почти столько же, сколько без пауз.');
    if (run.who === 'both') return this.t('The server works, but only on old requests: the queue is 20 s long, and the site waits 0.5 s. Everyone who gets no answer costs it up to 16 requests.',
      'Сервер работает, но только над старыми запросами: очередь на 20 с, а сайт ждёт 0,5 с. От каждого, кто не дождался, приходит до 16 запросов.');
    return this.t(`It sends about ${load(run)} requests a second, and the server handles ${SPEED}.`, `От него приходит около ${load(run)} запросов в секунду, а сервер успевает ${SPEED}.`)
      + (run.when === 'later' ? this.t(' Pauses of under half a second do not change that.', ' Паузы короче полусекунды этого не меняют.') : '');
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private advice(run: Run) {
    if (!this.tried({ who: 'budget' })) {
      if (run.who === 'both' && run.when === 'now' && !this.tried({ who: 'both', when: 'later' }) && !this.tried({ who: 'site' })) return this.t(' Now change one setting. What could help?', ' Теперь измените одну настройку. Что поможет?');
      return run.who === 'site' ? this.t(' Now limit the retries themselves.', ' Теперь ограничьте сами повторы.') : this.t(' Now change who asks again.', ' Теперь измените, кто спрашивает ещё раз.');
    }
    const missed = this.missed(run);
    return missed ? this.t(` To compare, try ${missed}.`, ` Для сравнения попробуйте ${missed}.`) : '';
  }
  private missed(run: Run) {
    const who = WHO.find(x => !this.tried({ who: x }));
    if (who) return this.name(who);
    return this.tried({ when: 'later' }) && this.tried({ when: 'now' }) ? '' : this.pause(run.when === 'now' ? 'later' : 'now');
  }
  /** The settings the conclusion talks about. */
  protected suggest(run: Run) {
    if (!this.tried({ who: 'budget' })) return run.who === 'both' && run.when === 'now' && !this.tried({ who: 'both', when: 'later' }) && !this.tried({ who: 'site' }) ? this.settings : ['who'];
    return WHO.some(x => !this.tried({ who: x })) ? ['who'] : this.missed(run) ? ['when'] : [];
  }

  protected reply(choice: string) {
    return { right: choice === 'limit', html: {
      later: this.t('<b>Not quite.</b> The same messages will come, only an hour later. The pile is days long, so an hour changes nothing.', '<b>Не совсем.</b> Придут те же обращения, только на час позже. А завал на несколько дней, и час ничего не меняет.'),
      order: this.t('<b>Not quite.</b> Most of the time will go to duplicates and to people who no longer need an answer. Meanwhile others give up waiting and write again.', '<b>Не совсем.</b> Почти всё время уйдёт на повторы и на тех, кому ответ уже не нужен. А новые люди тем временем не дождутся и напишут ещё раз.'),
      limit: this.t('<b>Yes.</b> Without repeats less comes in, and the pile shrinks as soon as the team answers faster than new messages arrive. The cost: some people get a quick “no” instead of a second chance.', '<b>Верно.</b> Без повторов приходит меньше, и завал тает, как только команда отвечает быстрее, чем приходят новые обращения. Цена: кто-то вместо второй попытки сразу получит отказ.'),
    }[choice]! + ' ' + this.t('The pattern is the same: every failure adds work for someone who is already behind.', 'Закономерность та же: каждая неудача добавляет работы тому, кто и так не справляется.') };
  }

  protected sceneLabel(run?: Run) {
    const all = this.t('The app, the site and the booking server', 'Приложение, сайт и сервер бронирования');
    return run ? all + this.t(`. Requests per person: ${this.each(run)}, answers: ${run.ok} of ${PEOPLE}`, `. Запросов на человека: ${this.each(run)}, ответов: ${run.ok} из ${PEOPLE}`) : all;
  }
  protected cells(r: Run) {
    return `<td>${this.w.who[r.who]}, ${this.w.when[r.when].toLowerCase()}</td><td class="${perPerson(r) > 2 ? 'bad' : ''}">${this.each(r)}</td>
      <td class="${r.back === null ? 'bad' : 'good'}">${this.back(r)}</td><td>${r.ok}</td>`;
  }

  /** The shown run: the finished one also stands behind the steps. */
  private get run_() { return find(this.setup); }

  private crowd(t: number, over: boolean) {
    const { wide, flat } = this, run = this.run_, W = wide ? 700 : flat ? this.lowWidth : 340, top = wide ? 19 : 17, high = wide ? 54 : flat ? 26 : 40, H = top + high + (wide ? 21 : 19), size = wide ? 13.5 : 12.5;
    const gray = 'var(--sl-color-gray-3)', col = W / (END / 1000), unit = high / 25, x = (ms: number) => ms / 1000 * col, out: string[] = [], n = { ok: 0, wrong: 0, wait: 0 };
    const columns = Array.from({ length: END / 1000 }, () => ({ ok: 0, wrong: 0, wait: 0 }));
    CAME.forEach((came, i) => {
      if (came > t) return;
      const took = run.took[i], kind = !over && came + Math.abs(took) > t ? 'wait' : took > 0 ? 'ok' : 'wrong';
      n[kind]++;
      columns[Math.floor(came / 1000)][kind]++;
    });
    out.push(PATTERN('storm-lines'));
    if (t >= run.freeze) out.push(`<rect x="${x(run.freeze)}" y="${top - 2}" width="${x(Math.min(t, run.heal) - run.freeze)}" height="${high + 2}" fill="var(--sl-color-gray-5)" opacity=".75"/>`,
      label(x(run.freeze) - 4, top - 6, wide ? this.t('server froze →', 'сервер завис →') : this.t('froze →', 'завис →'), size, 'var(--bad)', 620, 'end'));
    if (t >= run.heal) out.push(label(x(run.heal) + 1, top - 6, wide ? this.t('server is back', 'сервер ожил') : this.t('is back', 'ожил'), size, 'var(--good)', 620));
    if (run.back !== null && t >= run.back) out.push(label(x(run.back) + (wide ? 0 : 2), top - 6, this.t('answers everyone', 'отвечает всем'), size, 'var(--good)', 620),
      `<path d="M${x(run.back)} ${top - 2}v${high + 2}" stroke="var(--good)" stroke-width="1.5" stroke-dasharray="3 3"/>`);
    columns.forEach((c, i) => {
      let y = top + high;
      for (const [kind, fill] of [['ok', 'var(--good)'], ['wrong', 'url(#storm-lines)'], ['wait', 'none']] as const) if (c[kind]) {
        const h = c[kind] * unit;
        y -= h;
        out.push(kind === 'wait' ? `<rect x="${i * col + 1}" y="${y + .5}" width="${col - 2}" height="${Math.max(1, h - 1)}" fill="none" stroke="var(--wait)"/>`
          : `<rect x="${i * col + .5}" y="${y}" width="${col - 1}" height="${h}" fill="${fill}"/>`);
      }
    });
    out.push(`<path d="M0 ${top + high + .5}H${W}" stroke="var(--sl-color-gray-4)"/>`,
      label(0, H - 5, wide ? this.t('Each bar: people who came in one second. Hatched: got an error, empty: still waiting', 'Столбик — люди, которые пришли за 1 с. Штриховка — с ошибкой, пусто — ещё ждут')
        : this.t('People per second. Hatched: error, empty: waiting', 'Люди за 1 с. Штриховка — ошибка, пусто — ждут'), size, gray), label(W, H - 5, this.t(`${END / 1000} s`, `${END / 1000} с`), size, gray, 500, 'end'));
    const svg = this.$('crowd');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = out.join('');
    for (const [name, value] of Object.entries(n)) {
      const box = this.querySelector<HTMLElement>(`[data-counts] .${name}`)!;
      box.querySelector('b')!.textContent = String(value);
      // Room for three digits, kept after the words so that the sign stays next to its number.
      box.style.setProperty('--spare', String(3 - String(value).length));
      box.classList.toggle('zero', !value);
      this.agree(box, value);
    }
  }

  protected draw() {
    const { scene, at: v, wide, flat } = this, run = this.run_, gray = 'var(--sl-color-gray-3)', small = wide ? 13.5 : 12.5, head = wide ? 15 : 13.5;
    const part = scene.length ? Math.min(1, v / scene.length) : 1, t = scene.from + (scene.to - scene.from) * part, ended = !!scene.over && v >= scene.length;
    // A service that never recovered is still at work at the end of the recording, so the last people are still waiting.
    const over = ended && run.back !== null;
    this.crowd(t, over);

    const W = wide ? 700 : flat ? this.lowWidth : 340, H = wide ? 196 : flat ? 198 : 228, boxW = wide ? 132 : 126, boxH = wide ? 108 : flat ? 50 : 62, boxY = wide ? 44 : 0;
    const siteX = wide ? 236 : W - boxW, sx = wide ? 462 : 0, sy = wide ? 0 : flat ? 84 : 108, sw = W - sx, sh = H - sy, out: string[] = [];
    // Where the two roads begin and end, and a step aside from each: requests keep to one side, answers to the other.
    const roads = { app: [[boxW, boxY + boxH / 2], [siteX, boxY + boxH / 2], [0, 1]], server: wide ? [[siteX + boxW, boxY + boxH / 2], [sx, boxY + boxH / 2], [0, 1]] : [[siteX + boxW / 2 + 22, boxH], [siteX + boxW / 2 + 22, sy], [-1, 0]] };
    const spot = (road: 'app' | 'server', k: number, aside: number) => {
      const [[x0, y0], [x1, y1], [dx, dy]] = roads[road];
      return [x0 + (x1 - x0) * k + dx * aside, y0 + (y1 - y0) * k + dy * aside];
    };

    const line = Math.round(count(run, Count.line, t)), stale = Math.round(count(run, Count.stale, t)), wasted = Math.round(count(run, Count.wasted, t)), refused = Math.round(count(run, Count.refused, t));
    const frozen = t >= run.freeze && t < run.heal, full = line > PLACES - 12;
    // A new figure four times a second: the arrivals are random, and a number that never rests cannot be read. At the end of the run and of a step, the average since the repair, as in the text.
    const calm = part >= 1 && (ended || this.step >= 0), beat = !calm ? Math.floor(t / 1250) * 1250 : ended ? t : run.back ?? END, since = calm ? run.heal : Math.max(0, beat - 2500);
    const rate = (column: Count) => beat > since ? Math.round((count(run, column, beat) - count(run, column, since)) / (beat - since) * 1000) : 0;
    const flying = scene.messages, sentBy = (from: Place, to: Place) => flying.filter(m => m.from === from && m.to === to && m.a <= v).length;

    if (scene.flow && scene.to) {
      if (this.streams?.run !== run) this.streams = { run, dots: { calls: passes(run, Count.calls), sent: passes(run, Count.sent), useful: passes(run, Count.useful), wasted: passes(run, Count.wasted) } };
      const trip = 500 * PACE, { dots } = this.streams;
      const stream = (times: number[], road: 'app' | 'server', back: boolean, delay: number, colour: string, hollow = false) => times.forEach((time, i) => {
        const k = (t - time - delay * trip) / trip;
        if (k < 0 || k > 1) return;
        const [x, y] = spot(road, back ? 1 - k : k, !wide && road === 'app' ? back ? flat ? -2 : -5 : flat ? 10 + (i * 7 % 5 - 2) * 1.8 : 7 + (i * 7 % 5 - 2) * 2.6 : back ? -13 : 9 + (i * 7 % 5 - 2) * 3.4);
        out.push(`<circle cx="${x}" cy="${y}" r="${hollow ? 3.6 : 3.4}" fill="${hollow ? 'none' : `var(--${colour})`}" stroke="var(--${colour})" stroke-width="1.5"/>`);
      });
      // A dot leaves when its request is sent, so no wave is seen before its cause. The road always holds what was sent in 2.5 s, the same span as in the figure above it, so the crowd on it can be compared.
      stream(dots.calls, 'app', false, 0, 'wait');
      stream(dots.sent, 'server', false, 0, 'wait');
      stream(dots.useful, 'server', true, 0, 'good');
      stream(dots.useful, 'app', true, 1, 'good');
      stream(dots.wasted, 'server', true, 0, 'bad', true);
    }

    const people = over ? 0 : CAME.filter((came, i) => came <= t && came + Math.abs(run.took[i]) > t).length;
    const box = (x: number, name: string, lines: [string, string?][]) => out.push(`<rect x="${x + 1}" y="${boxY + 1}" width="${boxW - 2}" height="${boxH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--sl-color-gray-4)"/>`,
      label(x + boxW / 2, boxY + (wide ? 32 : flat ? 16 : 20), name, head, undefined, 650, 'middle'), ...lines.map(([s, colour], i) => label(x + boxW / 2, boxY + (wide ? 60 : flat ? 31 : 38) + i * (wide ? 21 : flat ? 14 : 16), s, small, colour ?? gray, colour ? 620 : 500, 'middle')));
    const upTo = this.t('up to 3 retries', 'до 3 повторов');
    box(0, this.t('App', 'Приложение'), [[run.who === 'both' ? upTo : this.t('no retries', 'без повторов')], [this.t(`waiting: ${people}`, `ждут: ${people}`), people ? 'var(--wait)' : undefined]]);
    box(siteX, this.t('Site', 'Сайт'), [[run.who === 'budget' ? this.t('1 retry per 10', '1 повтор на 10') : upTo]]);

    // How many requests go down each road.
    const amount = (road: 'app' | 'server', column: Count) => {
      const n = scene.flow ? rate(column) : road === 'app' ? sentBy('app', 'site') : sentBy('site', 'server'), hot = road === 'server' && (scene.flow ? n > SPEED && t >= run.freeze : n > 4);
      if (!scene.flow && !flying.length || n === 0 && !scene.flow) return;
      const refusals = road === 'server' ? flying.filter(m => m.from === 'server' && m.tone === 'full' && m.a <= v).length : 0, refusal = this.t(`refused: ${refusals}`, `отказов: ${refusals}`);
      const unit = scene.flow ? this.t('per second', 'в секунду') : this.t(n === 1 ? 'request' : 'requests', plural(n, 'запрос', 'запроса', 'запросов')), colour = hot ? 'var(--bad)' : undefined;
      const [x, y] = spot(road, .5, 0);
      // Nothing has been counted yet, though the first requests are already on the road.
      const shown = scene.flow && beat <= since ? '–' : String(n);
      if (road === 'app' || wide) out.push(label(x, y - (wide ? 28 : flat ? 9 : 17), shown, wide ? 24 : 18, colour, 700, 'middle'), label(x, y + (wide ? 44 : flat ? 29 : scene.flow ? 31 : 36), unit, small, gray, 500, 'middle'));
      else {
        // Turned sideways, a phone has no room for a second line, so the refusals go after the number.
        const end = x - 34 - (flat && refusals ? 84 : 0), up = refusals && !flat ? 5 : 0;
        out.push(label(end, y + 6 - up, shown, 20, colour, 700, 'end'), label(end - shown.length * 12 - 6, y + 5 - up, scene.flow ? this.t('per second:', 'в секунду:') : this.t('requests:', 'запросов:'), small, gray, 500, 'end'));
      }
      if (refusals) out.push(wide ? label(x, y + 62, refusal, small, 'var(--bad)', 620, 'middle') : label(x - 34, y + (flat ? 5 : 16), refusal, small, 'var(--bad)', 620, 'end'));
    };
    amount('app', Count.calls);
    amount('server', Count.sent);

    // Its own pattern: the one of the chart is gone when the chart is hidden on the narrowest phones.
    out.push(PATTERN('storm-cells'));
    const pad = wide ? 14 : 11, bx = sx + pad, state = frozen ? this.t('✕ frozen', '✕ завис') : this.t('✓ working', '✓ работает');
    out.push(`<rect x="${sx + 1}" y="${sy + 1}" width="${sw - 2}" height="${sh - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--${frozen ? 'bad' : 'sl-color-gray-4'})" stroke-width="${frozen ? 2 : 1}"/>`,
      label(bx, sy + (wide ? 24 : 20), this.t('Server', 'Сервер'), head, undefined, 650),
      label(sx + sw - pad, sy + (wide ? 24 : 20), state, small, `var(--${frozen ? 'bad' : 'good'})`, 650, 'end'),
      label(bx, sy + (wide ? 45 : 38), this.t(`handles ${SPEED} requests a second`, `успевает ${SPEED} запросов в секунду`), small, gray));
    // A step follows one person, but the queue is still everybody's.
    const row = sy + (wide ? 84 : flat ? 61 : 66), hot = line > 40, alone = this.step >= 0 && !scene.flow;
    out.push(label(bx, row, String(line), wide ? 32 : 24, hot ? 'var(--bad)' : undefined, 700),
      label(bx + String(line).length * (wide ? 19 : 14.5) + 8, row - (wide ? 2 : 1), alone ? this.t('queued, from everyone', 'в очереди, от всех') : wide ? this.t(line === 1 ? 'request queued' : 'requests queued', `${plural(line, 'запрос', 'запроса', 'запросов')} в очереди`) : this.t('queued', 'в очереди'), small));
    const cell = (sw - 2 * pad) / 20, cy = row + (wide ? 11 : 8), ch = wide ? 10 : 9;
    for (let i = 0; i < PLACES / GRAIN; i++) {
      const x = bx + i % 20 * cell + .75, y = cy + Math.floor(i / 20) * (ch + 3), part = (n: number) => Math.max(0, Math.min(1, n / GRAIN - i)), old = part(stale), on = part(line), long = cell - 2.5;
      // A cell is ten requests, so nine of them fill nine tenths of it.
      out.push(on > old ? `<rect x="${x + long * old}" y="${y}" width="${long * (on - old)}" height="${ch}" rx="${old ? 0 : 2}" fill="var(--wait)"/>` : '', old ? `<rect x="${x}" y="${y}" width="${long * old}" height="${ch}" rx="2" fill="url(#storm-cells)"/>` : '',
        `<rect x="${x}" y="${y}" width="${long}" height="${ch}" rx="2" fill="none" stroke="var(--${old === 1 ? 'bad' : on ? 'wait' : 'sl-color-gray-5'})"/>`);
    }
    const under = cy + 2 * ch + (wide ? 23 : 19), next = wide ? 19 : 0;
    // The key to the hatched cells stands next to them: in the chart above the same hatching means an error.
    out.push(`<rect x="${bx + .75}" y="${under - 10}" width="13" height="10" rx="2" fill="url(#storm-cells)" stroke="var(--bad)"/>`, label(bx + 19, under, this.t(`no longer needed: ${stale}`, `из них уже не ждут: ${stale}`), small, stale ? 'var(--bad)' : gray, stale ? 620 : 500));
    if (wide) out.push(label(bx, under + next, this.t(`done for nothing in all: ${wasted}`, `всего сделано впустую: ${wasted}`), small, wasted ? 'var(--bad)' : gray, wasted ? 620 : 500));
    else out.push(label(sx + sw - pad, under, this.t(`answered too late: ${wasted}`, `ответили поздно: ${wasted}`), small, wasted ? 'var(--bad)' : gray, wasted ? 620 : 500, 'end'));
    const many = this.ru ? String(refused).replace(/(\d{2,})(?=\d{3}$)/, '$1\u00a0') : refused.toLocaleString('en-US');
    if (full || refused) out.push(wide ? label(bx, under + 2 * next, this.t(`requests refused: ${many}`, `отклонено запросов: ${many}`), small, 'var(--bad)', 620) : label(sx + sw - pad, row - 1, alone ? this.t(`refused in all: ${many}`, `всего отказов: ${many}`) : this.t(`requests refused: ${many}`, `отклонено запросов: ${many}`), small, 'var(--bad)', 620, 'end'));

    // The short road on a phone has no room for a row of numbers: they would cover each other, and the counters beside it say how many.
    const dots = !wide && flying.filter(m => m.from === 'server' || m.to === 'server').length > 6;
    for (const m of flying) {
      if (v < m.a || v > m.end) continue;
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const road = m.from === 'app' || m.to === 'app' ? 'app' : 'server', back = m.to === 'app' || m.from === 'server', dot = dots && road === 'server', r = dot ? 4.5 : wide ? 11 : 10;
      // A message stops before the box, not on its text.
      const [[x0, y0], [x1, y1]] = roads[road], edge = (r + 2) / Math.hypot(x1 - x0, y1 - y0), k = edge + (1 - 2 * edge) * ease;
      const [x, y] = spot(road, back ? 1 - k : k, !back ? 11 : wide || road === 'server' ? -11 : flat ? 2 : -4), colour = `var(--${COLOUR[m.tone]})`, hollow = m.tone === 'lost';
      out.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${hollow ? 'var(--sl-color-bg)' : colour}" stroke="${colour}" stroke-width="1.75"/>`,
        dot ? '' : label(x, y + 4.5, m.label, 12.5, hollow ? colour : 'var(--sl-color-black)', 700, 'middle'));
    }

    const clock = t < run.freeze ? this.t(`Freezes in ${this.seconds(run.freeze - t, 0)}`, `Зависнет через ${this.seconds(run.freeze - t, 0)}`) : frozen ? t - run.freeze < 100 ? this.t('Has just frozen', 'Только что завис') : this.t(`Frozen for ${this.seconds(t - run.freeze)}`, `Завис ${this.seconds(t - run.freeze)} назад`)
      : t - run.heal < 1000 ? this.t('Has just come back', 'Только что ожил') : this.t(`Came back ${this.seconds(t - run.heal, 0)} ago`, `Ожил ${this.seconds(t - run.heal, 0)} назад`);
    const came = CAME.filter(x => x <= t).length, ratio = t < run.freeze ? Math.min(came, 1) : count(run, Count.sent, t) / came;
    out.push(label(2, H + 20, clock, small, gray), label(W - 2, H + 20, alone ? this.t(`Average: ${this.ratio(ratio)} requests a person`, `В среднем ${this.ratio(ratio)} запроса на человека`) : this.t(`Requests per person: ${this.ratio(ended ? perPerson(run) : ratio)}`, `Запросов на человека: ${this.ratio(ended ? perPerson(run) : ratio)}`), small, gray, 500, 'end'));
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + 26}`);
    svg.innerHTML = out.join('');

    const has = (tone: Message['tone']) => flying.some(m => m.tone === tone);
    // A step shows every request of one person; the dots of the whole recording stand for ten.
    const key = scene.flow ? [['wait', 'dot', wide ? this.t('requests on the way', 'запросы в пути') : this.t('on the way', 'в пути')], ['wait', 'cell', this.t(`full cell: ${GRAIN}`, `полная клетка: ${GRAIN}`)], ['good', 'dot', this.t('answers', 'ответы')], ['bad', 'dot line', this.t(wide ? 'late answers' : 'late', wide ? 'ответы с опозданием' : 'опоздали')]]
      : [...has('ask') ? [['wait', dots ? ',dot' : '', this.t('their request', 'его запрос'), '1']] : [], ...has('ok') ? [['good', '', this.t('answer', 'ответ'), '✓']] : [], ...has('full') ? [['bad', dots ? ',dot' : '', this.t('refused', 'отказ'), '✕']] : [], ...has('no') ? [['bad', '', this.t('error', 'ошибка'), '!']] : [],
        ...has('lost') ? [['bad', 'line', this.t('late answer', 'ответ опоздал'), '✕']] : [], ['wait', 'cell', wide ? this.t(`full cell: ${GRAIN} requests`, `полная клетка: ${GRAIN} запросов`) : this.t(`full cell: ${GRAIN}`, `полная клетка: ${GRAIN}`)]];
    const html = key.map(([colour, shapes, name, sign]) => `<span>${shapes.split(',').map(shape => `<i class="${shape}" style="--c:var(--${colour})">${shape === 'dot' ? '' : sign ?? ''}</i>`).join('')}${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;
  }
}
customElements.define('storm-lab', StormLab);
