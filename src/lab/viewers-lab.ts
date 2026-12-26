/** The switched-off node lab: its texts and picture. */
import { OFF, PEOPLE, SETS, calm, find, path, plural, tie, walk, whole, words, type Memory, type Retry, type Run, type Scene, type Setup, type State, type Tone } from './viewers';
import { LabShell, label, type Figure } from './shell';

const COLOUR: Record<Tone, string> = { question: 'wait', address: 'wait', request: 'ask', video: 'ask', silent: 'bad' };
const SIGN: Record<Tone, string> = { question: '?', address: '!', request: '?', video: '▸', silent: '✕' };
const ICON: Record<State, string> = { play: 'ask', stop: 'bad', again: 'wait', fine: 'good', late: 'wait' };
/** The server that goes down. */
const SICK = 1;

class ViewersLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('memory' | 'retry')[] = ['memory', 'retry'];
  protected parse(v: Record<string, string>) { return { memory: v.memory as Memory, retry: v.retry as Retry }; }
  protected find(setup: Setup) { return find(setup); }
  protected t(en: string, ru: string) { return tie(super.t(en, ru)); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return whole(run); }
  protected idle(run: Run) { return calm(run); }
  /** The questions before every piece of video are the same with and without a spare address. */
  protected walk(run: Run) { return walk(run, this.ru, !this.fromBase(run, 'memory') && this.walked.some(r => r.memory === 'short' && r.retry !== run.retry)); }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  protected bad(run: Run) { return run.stopped > 0; }
  protected solved(run: Run) { return run.retry === 'spare'; }
  private time(memory: Memory) { return memory === 'long' ? this.t('9 s', '9 с') : this.t('1.2 s', '1,2 с'); }
  private deed(retry: Retry) { return retry === 'same' ? this.t('asks the same server', 'спрашивает тот же узел') : this.t('tries a spare server', 'пробует запасной узел'); }
  protected option(setting: 'memory' | 'retry', s: Setup) { return setting === 'memory' ? this.t(`remembers for ${this.time(s.memory)}`, `помнит ${this.time(s.memory)}`) : this.deed(s.retry); }
  protected runName(r: Setup) { return this.t(`“${this.time(r.memory)}, ${this.deed(r.retry)}”`, `«${this.time(r.memory)}, ${this.deed(r.retry)}»`); }
  protected heading(r: Setup) { return this.t(`remembers for ${this.time(r.memory)}, ${this.deed(r.retry)}`, `помнит ${this.time(r.memory)}, ${this.deed(r.retry)}`); }

  protected get start() { return this.w.start; }
  protected running() { return this.t('Server 1 goes down partway through. Watch the players that remember its address.', 'По ходу показа узел 1 выключается. Следите за плеерами, которые помнят его адрес.'); }
  protected hurrying() { return { title: this.t('Nothing more happens', 'Дальше всё спокойно'), text: this.t('People are just watching to the end. We sped this up.', 'Люди досматривают видео. Показываем быстрее.') }; }
  protected question() { return this.t('Whose video will freeze, and how often will players ask the directory?', 'У кого остановится видео и как часто будут спрашивать справочную?'); }
  protected resultTitle(run: Run) {
    return run.stopped ? this.t(`The video froze for ${run.stopped === 1 ? 'one person' : `${run.stopped} people`} out of ${PEOPLE}`, `Видео останавливалось у ${run.stopped === 1 ? 'одного человека' : `${run.stopped} ${plural(run.stopped, 'человека', 'человек', 'человек')}`} из ${PEOPLE}`)
      : this.t('The video did not freeze for anyone', 'Видео ни у кого не остановилось');
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }
  private knocks(n: number) { return this.t(`${n} ${n === 1 ? 'request' : 'requests'}`, `${n} ${plural(n, 'запрос', 'запроса', 'запросов')}`); }

  protected outcome(run: Run) {
    const sent = this.t(`${this.knocks(run.knocks)} reached server 1 after it went down.`, `К выключенному узлу 1 пришло ${this.knocks(run.knocks)}.`);
    if (!run.stopped) return `${sent} ${this.t('It did not answer, and those players went straight to the spare server.', 'Ответа не было, и плееры сразу шли к запасному узлу.')}`;
    return `${sent} ${this.t(`The longest pause was ${this.seconds(run.longest)}.`, `Самая долгая пауза — ${this.seconds(run.longest)}.`)}`;
  }

  protected figures(prev: Run, run: Run): Figure[] {
    return [[this.t('Viewers with a pause', 'Зрителей с паузой'), prev.stopped, run.stopped], [this.t('Requests with no answer', 'Запросов без ответа'), prev.knocks, run.knocks],
      [this.t('Questions to the directory before the shutdown', 'Вопросов к справочной до выключения'), prev.asked, run.asked]];
  }

  /** Why the numbers differ from the earlier run. */
  protected reason(prev: Run, run: Run) {
    const more = this.t('The cost: twice as many questions to the directory.', 'Цена: вдвое больше вопросов к справочной.');
    const less = this.t('The directory gets half as many questions, because an address stays good for longer.', 'Справочная получает вдвое меньше вопросов, потому что адрес дольше не устаревает.');
    if (run.retry === 'same') {
      if (run.memory === 'long') {
        const stuck = this.t('Players keep asking server 1 until its address is too old. Many of them run out of video while they wait.', 'Плееры спрашивают узел 1, пока его адрес не устареет, и у многих за это время кончается запас видео.');
        return prev.memory === 'long' ? `${this.t('There is no spare address any more.', 'Запасного адреса больше нет.')} ${stuck}` : `${stuck} ${less}`;
      }
      return prev.retry === 'same' ? `${this.t('The old address is soon forgotten, and the directory gives a new one.', 'Старый адрес быстро забывается, и справочная даёт новый.')} ${more}`
        : prev.memory === 'long' ? `${this.t('The old address is soon forgotten, so fewer players go to server 1. But one viewer still had to wait.', 'Старый адрес быстро забывается, и к узлу 1 идёт меньше плееров. Но один зритель всё же ждал.')} ${more}`
          : this.t('Without a spare address a player has to wait until the old one is forgotten. One viewer did not have enough video in reserve.', 'Без запасного адреса плееру приходится ждать, пока забудется старый. Одному зрителю не хватило запаса видео.');
    }
    const spare = this.t('One request without an answer is enough: the player goes straight to the spare server.', 'Хватает одного запроса без ответа: плеер сразу идёт к запасному узлу.');
    if (prev.memory === run.memory) return `${spare} ${this.t('It remembers addresses for as long as before, so the directory gets the same number of questions.', 'Адрес он помнит столько же, поэтому и вопросов к справочной столько же.')}`;
    if (prev.retry === 'spare') return run.memory === 'short'
      ? `${this.t('There were no pauses before either. The old address is forgotten sooner, so fewer players go to server 1.', 'Пауз и так не было. Старый адрес забывается быстрее, поэтому к узлу 1 идёт меньше плееров.')} ${more}`
      : `${this.t('More players still remember server 1 and go there. But each one asks once and moves to the spare, so there are still no pauses.', 'Больше плееров ещё помнят узел 1 и идут к нему. Но каждый спрашивает один раз и уходит к запасному, поэтому пауз по-прежнему нет.')} ${less}`;
    return run.memory === 'short' ? `${spare} ${this.t('And the old address is soon forgotten.', 'Да и старый адрес быстро забывается.')} ${more}`
      : `${spare} ${this.t('More players still remember server 1, so it gets more requests.', 'Узел 1 помнят больше плееров, поэтому и запросов к нему больше.')} ${less}`;
  }

  protected conclusion(run: Run) {
    const title = run.memory === 'long' && run.retry === 'same' ? this.t('Why it happened', 'Почему так вышло') : run.retry === 'same' ? this.t('A short memory helps, but it is not free', 'Короткая память помогает, но не бесплатно')
      : run.memory === 'long' ? this.t('No pauses, but a spare has a price', 'Пауз нет, но у запасного есть цена') : this.t('No pauses with a spare', 'С запасным пауз нет');
    return { title, text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    const other = find({ memory: run.memory === 'long' ? 'short' : 'long', retry: run.retry });
    if (run.retry === 'same') return run.memory === 'long'
      ? this.t('The directory knew about the shutdown at once, but it calls nobody. A player finds out only when it asks, and it asks only when the old address is forgotten.',
        'Справочная узнала о выключении сразу, но сама никому не звонит. Плеер узнает, только когда спросит, а спросит, только когда забудет старый адрес.')
      : this.t(`The old address is forgotten in 1.2 s, yet one viewer still had to wait. The price: even when nothing is broken, players ask the directory twice as often. That made ${run.asked} questions before the shutdown. With a 9 s memory it would be ${other.asked}.`,
        `Старый адрес забывается за 1,2 с, и всё же один зритель ждал. Цена: даже без поломок плееры спрашивают справочную вдвое чаще. До выключения вышло ${run.asked} вопроса. Если помнить адрес 9 с, было бы ${other.asked}.`);
    if (run.memory === 'long') return this.t('The player gets around the shutdown on its own. The price: the directory has to give out two addresses in advance, and the player is more complex. The other servers get about 50% more viewers with any setting, but with a spare it happens almost at once.',
      'Плеер сам обходит выключенный узел. Цена: справочная заранее даёт два адреса, а плеер сложнее. Зрителей у других узлов станет в полтора раза больше при любых настройках, но с запасным это случится почти сразу.');
    return this.t(`With a spare there are no pauses even when players remember the address for 9 s. The short memory cuts requests with no answer from ${other.knocks} to ${run.knocks}, but the directory gets ${run.asked} questions before the shutdown instead of ${other.asked}. The price of the spare: two addresses given out in advance, and room on the other servers. Here each went from 20 viewers to 30.`,
      `С запасным узлом пауз нет, даже когда адрес помнят 9 с. С короткой памятью запросов без ответа меньше: ${run.knocks} вместо ${other.knocks}. Зато справочную до выключения спрашивают ${run.asked} раза вместо ${other.asked}. Цена запасного: два адреса надо дать заранее, а на других узлах держать место. Здесь на каждом стало 30 зрителей вместо 20.`);
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private get useful(): 'memory' | 'retry' | '' {
    const run = this.last!, memory: Setup = { ...run, memory: run.memory === 'long' ? 'short' : 'long' }, retry: Setup = { ...run, retry: run.retry === 'same' ? 'spare' : 'same' };
    const order: ['memory' | 'retry', Setup][] = run.memory === 'long' && run.retry === 'same' || run.retry === 'spare' ? [['memory', memory], ['retry', retry]] : [['retry', retry], ['memory', memory]];
    return order.find(([, s]) => !this.tried({ memory: s.memory, retry: s.retry }))?.[0] ?? '';
  }
  private advice(run: Run) {
    if (this.useful === 'memory') return run.memory === 'long' ? this.t(' What if players remember an address for only 1.2 s?', ' А если плеер будет помнить адрес только 1,2 с?')
      : this.t(' To compare, let players remember an address for 9 s.', ' Для сравнения пусть плеер помнит адрес 9 с.');
    if (this.useful === 'retry') return run.retry === 'same' ? this.t(' Now let the player try a spare server.', ' Теперь пусть плеер пробует запасной узел.')
      : this.t(' To compare, take the spare away.', ' Для сравнения уберите запасной.');
    return '';
  }
  protected suggest() { return this.useful ? [this.useful] : this.runs.length < 4 ? this.settings : []; }

  protected note(run?: Run) {
    if (!run) return '';
    const [min, max] = run.spread.stopped;
    return ' ' + (max ? this.t(`Who gets a pause depends on when each player last asked for the address. We tried ${SETS} sets of such moments: ${min} to ${max} viewers had a pause.`,
      `У кого остановится видео, зависит от того, когда плеер последний раз спросил адрес. Мы проверили ${SETS} набор таких моментов: с паузой выходило от ${min} до ${max} зрителей.`)
      : this.t(`We tried ${SETS} sets of moments when players last asked for the address, and nobody had a pause in any of them.`, `Мы проверили ${SETS} набор моментов, когда плееры последний раз спросили адрес: пауз не было ни в одном.`));
  }

  protected reply(choice: string) {
    return { right: choice === 'spare', html: {
      fix: this.t('<b>Not quite.</b> The information desk already gives the right address. Those who remember the old one do not call it.', '<b>Не совсем.</b> В справочной уже верный адрес. Туда не звонят те, кто помнит старый.'),
      call: this.t('<b>Not quite.</b> Almost nobody would come to a closed door. But everybody would have to call before every visit, even when nothing has changed.', '<b>Не совсем.</b> К закрытой двери почти никто не придёт. Но всем придётся звонить перед каждым визитом, даже когда ничего не изменилось.'),
      spare: this.t('<b>Yes.</b> At the closed door people already know where to go. The price: the second clinic needs room for extra patients.', '<b>Верно.</b> У закрытой двери человек уже знает, куда идти. Цена: второй поликлинике нужно место для чужих пациентов.'),
    }[choice]! + ' ' + this.t('The lesson is the same: a remembered address can be out of date, so have a second one ready.', 'Вывод тот же: адрес в памяти может устареть, и второй лучше иметь заранее.') };
  }

  protected sceneLabel(run?: Run) {
    return run ? this.t(`The directory, three servers and ${PEOPLE} viewers. Server 1 is down. Viewers with a pause: ${run.stopped}. Requests to server 1 without an answer: ${run.knocks}`,
      `Справочная, три узла и ${PEOPLE} зрителей. Узел 1 выключен. Зрителей с паузой: ${run.stopped}. Запросов к узлу 1 без ответа: ${run.knocks}`)
      : this.t(`The directory, three servers and ${PEOPLE} viewers`, `Справочная, три узла и ${PEOPLE} зрителей`);
  }
  protected cells(r: Run) {
    return `<td>${this.t(`${this.time(r.memory)}, ${this.deed(r.retry)}`, `${this.time(r.memory)}, ${this.deed(r.retry)}`)}</td><td class="${r.stopped > 5 ? 'bad' : r.stopped ? 'slow' : 'good'}">${r.stopped}</td><td>${r.knocks}</td><td>${r.asked}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide } = this;
    const gray = 'var(--sl-color-gray-3)', small = wide ? 14 : 12.5, big = wide ? 15 : 13;
    const W = wide ? 700 : 340, top = wide ? 44 : 42, gapTop = wide ? 14 : 9, gap = wide ? 9 : 5, boxH = wide ? 70 : 66;
    const left = wide ? 420 : 214, right = wide ? 172 : 93, x2 = W - right, pad = wide ? 13 : 8;
    const y = (n: number) => top + gapTop + (n - 1) * (boxH + gap), mid = (n: number) => y(n) + boxH / 2, H = y(3) + boxH;
    const lane = left + (wide ? 22 : 11);
    const out: string[] = [], titles: string[] = [], started = !!scene.length || this.step >= 0, now = scene.clock(v), down = scene.off <= v;
    const row = (viewer: Scene['viewers'][number]) => viewer.stays.findLast(s => s[0] <= v);
    const counts = [1, 2, 3].map(n => scene.viewers.filter(p => row(p)?.[1] === n).length);

    // The directory.
    out.push(`<line x1="${lane}" y1="${top}" x2="${lane}" y2="${mid(3)}" stroke="var(--sl-color-gray-5)" stroke-width="1.5"/>`,
      `<rect x="1" y="1" width="${W - 2}" height="${top - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--sl-color-gray-4)"/>`);
    const names = down ? this.t('names only servers 2 and 3', 'называет только узлы 2 и 3') : this.t('names servers 1, 2 and 3', 'называет узлы 1, 2 и 3');
    const asked = scene.asked.filter(x => x <= v).length, tally = started ? this.t(`questions before the shutdown: ${asked}`, `вопросов до выключения: ${asked}`) : '';
    if (wide) out.push(label(pad, 28, this.t('Directory', 'Справочная'), big, undefined, 650), label(pad + (this.ru ? 96 : 80), 28, names, small, down ? 'var(--sl-color-gray-1)' : gray, down ? 620 : 500),
      label(W - pad, 28, tally, small, gray, 500, 'end'));
    else out.push(label(pad, 18, this.t('Directory', 'Справочная'), big, undefined, 650), label(W - pad, 18, names, small, down ? 'var(--sl-color-gray-1)' : gray, down ? 620 : 500, 'end'),
      label(pad, 34, tally, small, gray));

    // Viewers in the rows of the servers they remember. With a spare a player has two addresses, so the row is the one it asks first.
    const spare = this.setup.retry === 'spare';
    const across = wide ? 17 : 11, stepX = wide ? 23.6 : 18.6, stepY = wide ? 19 : 14, iw = wide ? 19 : 15, ih = wide ? 14 : 11;
    const spot = (node: number, slot: number) => [pad + slot % across * stepX, y(node) + (wide ? 29 : 21) + Math.floor(slot / across) * stepY];
    for (const n of [1, 2, 3]) {
      const dead = n === SICK && down, tint = dead ? 'var(--bad)' : 'var(--sl-color-gray-4)';
      out.push(`<line x1="${left}" y1="${mid(n)}" x2="${x2}" y2="${mid(n)}" stroke="var(--sl-color-gray-${dead ? 5 : 4})" stroke-width="1.5" ${dead ? 'stroke-dasharray="3 6"' : ''}/>`,
        `<rect x="1" y="${y(n) + 1}" width="${left - 1}" height="${boxH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--sl-color-gray-4)"/>`,
        `<rect x="${x2}" y="${y(n) + 1}" width="${right - 1}" height="${boxH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="${tint}" stroke-width="${dead ? 2 : 1}"/>`,
        label(x2 + pad, y(n) + (wide ? 24 : 18), (dead && !wide ? '✕ ' : '') + this.t(`Server ${n}`, `Узел ${n}`), big, dead && !wide ? 'var(--bad)' : undefined, 650));
      titles.push(label(pad, y(n) + (wide ? 20 : 15), spare ? wide ? this.t(`Players that ask server ${n} first: ${counts[n - 1]}`, `Плееры, которые сначала идут к узлу ${n}: ${counts[n - 1]}`) : this.t(`First choice of ${counts[n - 1]} ${counts[n - 1] === 1 ? 'player' : 'players'}`, `Основной у ${counts[n - 1]} ${counts[n - 1] % 10 === 1 && counts[n - 1] !== 11 ? 'плеера' : 'плееров'}`)
        : wide ? this.t(`Players that remember server ${n}: ${counts[n - 1]}`, `Плееры, которые помнят узел ${n}: ${counts[n - 1]}`) : this.t(`Remember server ${n}: ${counts[n - 1]}`, `Помнят узел ${n}: ${counts[n - 1]}`), small, gray));
      // On a phone the time stands in the box of server 1: in the box of the directory it would seem to be about the directory.
      const past = this.seconds(Math.abs(now - OFF)), status = dead ? wide ? this.t('✕ is down', '✕ выключен') : this.t(`down ${past}`, `выкл. ${past}`) : this.t('works', 'работает');
      if (wide) out.push(label(x2 + pad + (this.ru ? 54 : 68), y(n) + 24, status, small, dead ? 'var(--bad)' : gray, dead ? 650 : 500));
      else out.push(label(x2 + pad, y(n) + 31, status, small, dead ? 'var(--bad)' : gray, dead ? 650 : 500));
      if (!wide && n === SICK && started && !down) out.push(label(x2 + pad, y(n) + 46, this.t(`${past} more`, `ещё ${past}`), small, gray));
      if (dead) {
        const k = scene.knocks.filter(x => x <= v).length;
        out.push(wide ? label(x2 + pad, y(n) + 53, String(k), 24, 'var(--bad)', 700) + label(x2 + pad + 10 + 14 * String(k).length, y(n) + 52, this.t('unanswered', 'без ответа'), small, gray)
          : label(x2 + pad, y(n) + 46, String(k), 16, 'var(--bad)', 700) + label(x2 + pad, y(n) + 59, this.t('unanswered', 'без ответа'), 12.5, gray));
      } else if (down) {
        const text = `20 → ${counts[n - 1]}`;
        out.push(wide ? label(x2 + pad, y(n) + 50, this.t(`viewers: ${text}`, `зрителей: ${text}`), small, counts[n - 1] > 20 ? 'var(--wait)' : gray, 620) : label(x2 + pad, y(n) + 45, this.t('viewers', 'зрителей'), 12.5, gray) + label(x2 + pad, y(n) + 59, text, small, counts[n - 1] > 20 ? 'var(--wait)' : gray, 620));
      }
    }

    // When everything is over, the rows close up: a gap left by somebody who moved would look like a lost viewer.
    const rank = new Map<number, number>();
    if (!scene.focus && this.step < 0 && v >= scene.length) for (const n of [1, 2, 3]) scene.viewers.map((p, i) => [row(p)?.[2] ?? 0, i, row(p)?.[1]]).filter(x => x[2] === n).sort((a, b) => a[0]! - b[0]!).forEach(([, i], k) => rank.set(i!, k));
    let ring = '';
    const front: string[] = [];
    const state = (p: Scene['viewers'][number]) => p.states.findLast(s => s[0] <= v)![1];
    scene.viewers.forEach((p, i) => {
      const k = p.stays.findLastIndex(s => s[0] <= v);
      if (k < 0) return;
      const [at, node, slot] = p.stays[k], part = v < scene.length ? Math.min(1, (v - at) / 350) : 1, moving = part < 1 && k > 0 && at >= 0;
      let [x, yy] = spot(node, rank.get(i) ?? slot);
      if (moving) {
        const [x0, y0] = spot(p.stays[k - 1][1], p.stays[k - 1][2]);
        x = x0 + (x - x0) * part; yy = y0 + (yy - y0) * part;
      }
      const s = state(p), c = started ? `var(--${ICON[s]})` : 'var(--sl-color-gray-4)', solid = s === 'stop' || s === 'fine' || s === 'late', cx = x + iw / 2, cy = yy + ih / 2, mark = solid ? 'var(--sl-color-black)' : c, u = ih / 14;
      // The frame is drawn over the title of the group: the top row stands right under it.
      if (scene.focus === i) ring = `<rect x="${x - 3}" y="${yy - 3}" width="${iw + 6}" height="${ih + 6}" rx="5" fill="none" stroke="var(--sl-color-white)" stroke-width="2"/>`;
      // Somebody who changes places goes over the others, or they would hide the only one whose video stands still.
      (moving ? front : out).push(`<rect x="${x + .5}" y="${yy + .5}" width="${iw - 1}" height="${ih - 1}" rx="2.5" fill="${solid ? c : 'var(--sl-color-bg)'}" stroke="${c}" stroke-width="${s === 'again' ? 2 : 1.2}"/>`,
        s === 'stop' ? `<path d="M${cx - 2.5 * u} ${cy - 4 * u}v${8 * u}M${cx + 2.5 * u} ${cy - 4 * u}v${8 * u}" stroke="${mark}" stroke-width="${2.4 * u}"/>`
          : s === 'fine' ? `<path d="M${cx - 4 * u} ${cy}l${3 * u} ${3 * u}l${5 * u} ${-6 * u}" fill="none" stroke="${mark}" stroke-width="${2 * u}"/>`
            : s === 'late' ? `<path d="M${cx - 4 * u} ${cy}h${8 * u}" stroke="${mark}" stroke-width="${2.2 * u}"/>`
              : `<path d="M${cx - 2.6 * u} ${cy - 3.6 * u}l${6.4 * u} ${3.6 * u}l${-6.4 * u} ${3.6 * u}z" fill="${mark}"/>`);
    });

    // Players on their way to another server pass under the titles, not over them.
    out.push(...front, `<g paint-order="stroke" stroke="var(--sl-color-gray-7)" stroke-width="6" stroke-linejoin="round">${titles.join('')}</g>${ring}`);

    for (const m of scene.messages) {
      if (v < m.a || v >= m.end) continue;
      const p = m.b > m.a ? Math.min(1, (v - m.a) / (m.b - m.a)) : 1, ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const c = `var(--${COLOUR[m.tone]})`, walking = this.step >= 0 && scene.focus !== undefined, addresses = walking && m.tone === 'address' ? (m.label ?? '').replace(/\D+/g, ' ').trim().replace(' ', this.t(' & ', ' и ')) : '', text = wide ? m.label : undefined, r = walking ? 10.5 : 4;
      const w = text ? text.length * 14 * .57 + 18 : 2 * r;
      let x = lane, cy = 0;
      if (!m.node) {
        const a = mid(m.row), b = top + (walking ? 14 : 5), k = m.out ? ease : 1 - ease;
        cy = a + (b - a) * k;
        // Its words must not cover the players of the row.
        if (text) x = Math.max(lane, left + 4 + w / 2);
      } else {
        const a = left + w / 2 + 2, b = x2 - w / 2 - 2, k = m.out || m.tone === 'silent' ? ease : 1 - ease;
        x = a + (b - a) * k; cy = mid(m.row) + (walking ? 0 : m.out ? -5 : 5);
      }
      if (text) out.push(`<rect x="${x - w / 2}" y="${cy - 13}" width="${w}" height="26" rx="13" fill="${c}"/>`, label(x, cy + 5, text, 14, 'var(--sl-color-black)', 620, 'middle'));
      else {
        const radius = m.tone === 'silent' && !walking ? 6.5 : r;
        // On a phone there is room only for the numbers of the servers.
        if (addresses.length > 1) out.push(`<rect x="${x - 20}" y="${cy - r}" width="40" height="${2 * r}" rx="${r}" fill="${c}"/>`);
        else out.push(`<circle cx="${x}" cy="${cy}" r="${radius}" fill="${c}"/>`);
        if (walking || m.tone === 'silent') out.push(label(x, cy + (walking ? 5 : 4), addresses || SIGN[m.tone], walking ? 14 : 11, 'var(--sl-color-black)', 750, 'middle'));
      }
    }

    const rest = now - OFF, time = !started ? '' : rest < 0 ? this.t(`${this.seconds(-rest)} to the shutdown`, `До выключения ${this.seconds(-rest)}`) : this.t(`${this.seconds(rest)} after the shutdown`, `После выключения ${this.seconds(rest)}`);
    if (wide) out.push(label(2, H + 20, time, small, gray));
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + (wide ? 27 : 4)}`);
    svg.innerHTML = out.join('');

    // The other states are explained by the counts above the picture.
    const key: [string, string, string, string?][] = [['▸', 'ask', this.t('playing', 'видео идёт'), 'tile line'], ['‖', 'bad', this.t('frozen', 'стоит'), 'tile'], ['▸', 'wait', this.t('playing after a pause', 'идёт после паузы'), 'tile line'],
      ['', 'wait', wide ? this.t('question to the directory', 'вопрос к справочной') : this.t('to the directory', 'в справочную'), 'dot'], ['', 'ask', this.t('video request', 'запрос видео'), 'dot'], ['✕', 'bad', this.t('no answer', 'нет ответа')]];
    // The signs of a single viewer's messages appear only in the steps, and only on a phone: a wide screen has room for words.
    if (!wide && this.step >= 0 && scene.focus !== undefined) {
      const said = scene.messages.find(m => m.tone === 'address')?.label?.match(/\d/g), has = (tone: Tone) => scene.messages.some(m => m.tone === tone && (!this.still || m.a <= v && v < m.end));
      key.splice(3, 3, ...([['question', '?', 'wait', this.t('to the directory', 'в справочную')], ['address', said?.join(this.t(' & ', ' и ')) ?? '', 'wait', said?.length === 2 ? this.t('two addresses', 'два адреса') : this.t('address', 'адрес')],
        ['request', '?', 'ask', this.t('video request', 'запрос видео')], ['video', '▸', 'ask', this.t('video', 'видео')], ['silent', '✕', 'bad', this.t('no answer', 'нет ответа')]] as [Tone, string, string, string][]).filter(x => has(x[0])).map(([tone, sign, colour, name]): [string, string, string, string] => [sign, colour, name, tone]));
    }
    // Once somebody has finished, their signs need words too.
    else if (scene.viewers.some(p => /^(fine|late)$/.test(state(p)))) {
      if (!scene.viewers.some(p => state(p) === 'stop')) key.splice(1, 1);
      key.push(['✓', 'good', this.t('watched with no pause', 'досмотрел без пауз'), 'tile'], ['–', 'wait', this.t('finished after a pause', 'досмотрел с паузой'), 'tile']);
    }
    // When everybody has finished, only two signs are left in the picture.
    if (scene.viewers.every(p => /^(fine|late)$/.test(state(p)))) key.splice(0, key.length, ['✓', 'good', this.t('watched with no pause', 'досмотрел без пауз'), 'tile'], ['–', 'wait', this.t('finished after a pause', 'досмотрел с паузой'), 'tile']);
    const html = key.map(([sign, colour, name, kind]) => `<span><i class="${kind ?? ''}" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;

    const states = scene.viewers.map(state), count = (...kinds: State[]) => states.filter(s => kinds.includes(s)).length;
    const groups = { now: count('fine'), paused: count('stop', 'again', 'late'), wait: started ? count('play') : 0 };
    for (const [name, n] of Object.entries(groups)) this.querySelector<HTMLElement>(`[data-bar] .${name}`)!.style.width = `${100 * n / PEOPLE}%`;
    // People count the viewers without a pause; whether they are still watching is said by the line above.
    for (const [name, n] of [['now', groups.now + groups.wait], ['paused', groups.paused]] as const) {
      const number = this.querySelector<HTMLElement>(`[data-counts] .${name}`)!;
      number.querySelector('b')!.textContent = String(n);
      number.classList.toggle('zero', !n);
      if (name === 'now') number.classList.toggle('playing', groups.wait > 0), number.querySelector('i')!.textContent = groups.wait ? '▸' : '✓';
    }
    const frozen = count('stop');
    this.$('frozen').textContent = frozen ? this.t(`Video is frozen right now: ${frozen}`, `Видео стоит прямо сейчас: ${frozen}`)
      : count('fine', 'late') === PEOPLE ? this.t(`All ${PEOPLE} have finished watching`, `Все ${PEOPLE} досмотрели`) : started ? count('fine', 'late') ? this.t(`No pauses right now. Finished: ${count('fine', 'late')} of ${PEOPLE}`, `Сейчас пауз нет. Досмотрели: ${count('fine', 'late')} из ${PEOPLE}`) : this.t('Video is playing for everyone', 'Видео идёт у всех') : this.t('The video has not started yet', 'Видео ещё не включили');
    this.$('frozen').classList.toggle('some', !!frozen);
  }
}
customElements.define('viewers-lab', ViewersLab);
