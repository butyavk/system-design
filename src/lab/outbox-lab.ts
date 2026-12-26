/** The outbox lab: its texts and picture. */
import { LOST, ORDERS, SLOWER, TWICE, find, path, plural, walk, whole, words, type Doing, type Route, type Run, type Scene, type Setup, type State, type Way } from './outbox';
import { LabShell, label, type Figure } from './shell';
import { fixed } from './glue';

const LINE = 'var(--sl-color-gray-4)';
type Box = [x: number, y: number, w: number, h: number];
type Line = [x0: number, y0: number, x1: number, y1: number];
interface Layout { W: number; H: number; shop: Box; db: Box; helper: Box; shipping: Box; lines: Record<Route, Line>; count: Record<'direct' | 'helper', [x: number, y: number, anchor: string]> }
/** A row for a wide page, a column for a phone and a low row for a phone on its side. */
const LAYOUTS: Record<'wide' | 'tall' | 'low', Layout> = {
  wide: { W: 700, H: 216, shop: [0, 0, 206, 58], db: [0, 74, 206, 142], helper: [296, 92, 136, 86], shipping: [522, 0, 178, 216],
    lines: { direct: [206, 30, 522, 30], note: [206, 135, 296, 135], helper: [432, 135, 522, 135] }, count: { direct: [364, 62, 'middle'], helper: [364, 200, 'middle'] } },
  tall: { W: 340, H: 284, shop: [0, 0, 150, 58], db: [164, 0, 176, 94], helper: [164, 130, 176, 44], shipping: [0, 210, 340, 74],
    lines: { direct: [75, 58, 75, 210], note: [300, 94, 300, 130], helper: [300, 174, 300, 210] }, count: { direct: [118, 138, 'start'], helper: [262, 197, 'end'] } },
  low: { W: 410, H: 172, shop: [0, 0, 134, 46], db: [0, 58, 134, 114], helper: [184, 66, 88, 62], shipping: [310, 0, 100, 172],
    lines: { direct: [134, 23, 310, 23], note: [134, 97, 184, 97], helper: [272, 97, 310, 97] }, count: { direct: [222, 52, 'middle'], helper: [228, 146, 'middle'] } },
};

class OutboxLab extends LabShell<Setup, Run, Scene> {
  /** What the row of packages shows now, so that it is not redrawn in every frame. */
  private look = '';
  protected readonly settings: ('way' | 'memory')[] = ['way', 'memory'];
  connectedCallback() {
    super.connectedCallback();
    addEventListener('resize', () => this.draw());
  }
  protected parse(v: Record<string, string>) { return { way: v.way as Way, memory: v.memory === 'yes' }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return whole(run); }
  protected idle(run: Run): Scene { return { length: 0, messages: [], states: [whole(run).states[0]] }; }
  /** The program goes down in the same place whether shipping remembers or not. */
  protected walk(run: Run) { return walk(run, this.ru, !this.fromBase(run, 'way') && this.walked.some(r => r.way === run.way)); }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  protected bad(run: Run) { return run.missing + run.stray + run.extra > 0; }
  protected solved(run: Run) { return !this.bad(run); }
  protected option(setting: 'way' | 'memory', s: Setup) { return setting === 'way' ? this.quote(this.w.ways[s.way]) : this.quote(this.w.memory(s.memory)); }
  private quote(s: string) { return this.t(`“${s}”`, `«${s}»`); }
  private short(s: Setup) { return `${this.w.ways[s.way]}, ${this.w.memory(s.memory)}`; }
  protected heading(s: Setup) { return this.quote(this.short(s)); }
  protected runName(s: Setup) { return this.t(`the run ${this.heading(s)}`, `запуском ${this.heading(s)}`); }
  private get lost() { return LOST.join(this.t(' and ', ' и ')); }
  private get twice() { return `${TWICE.slice(0, -1).join(', ')}${this.t(' and ', ' и ')}${TWICE.at(-1)}`; }

  protected get start() { return this.w.start; }
  protected running(run: Run) {
    return run.way === 'note' ? this.t(`Shown ${SLOWER}× slower. Watch the notes in the database: what happens to them after a crash?`, `Замедлено втрое. Следите за заметками в базе: что с ними после сбоя?`)
      : this.t(`Shown ${SLOWER}× slower. Watch what the shop doesn’t get to do before it crashes.`, 'Замедлено втрое. Следите, чего магазин не успевает перед сбоем.');
  }
  protected hurrying(run: Run) { return { title: this.heading(run), text: this.running(run) }; }
  protected question() { return this.t('Will every order get exactly one package now?', 'Выйдет ли теперь на каждый заказ ровно одна посылка?'); }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected resultTitle(run: Run) {
    if (run.missing) return this.t(`Shipping never heard about ${run.missing} orders`, `О ${run.missing} заказах доставка не знает`);
    if (run.stray) return this.t(`${run.stray} packages shipped with no order`, `${run.stray} посылки уехали без заказа`);
    if (run.extra) return this.t(`${run.extra} orders were shipped twice`, `${run.extra} заказа отправили дважды`);
    return this.t(`${run.orders} orders, ${run.parcels} packages`, `${run.orders} заказов, ${run.parcels} посылок`);
  }
  protected outcome(run: Run) {
    if (run.missing) return this.t(`The shop has saved all ${run.orders} orders, but only ${run.parcels} packages went out. Orders ${this.lost} are in the database, but the customers will never receive their packages.`, `Магазин записал все ${run.orders} заказов, а посылок уехало ${run.parcels}. Заказы ${this.lost} в базе есть, но покупатели их не дождутся.`);
    if (run.stray) return this.t(`${run.parcels} packages went out, but the shop’s database has only ${run.orders} orders. It knows nothing about packages ${this.lost}.`, `Уехало ${run.parcels} посылок, а в базе магазина ${run.orders} заказов. О посылках ${this.lost} магазин ничего не знает.`);
    if (run.extra) return this.t(`Every order reached shipping, even the two on which the shop crashed. But orders ${this.twice} were shipped twice.`, `До доставки дошли все заказы, даже те два, на которых упал магазин. Но заказы ${this.twice} уехали дважды.`);
    return this.t('The shop crashed twice and the helper three times. Still, every order got exactly one package.', 'Магазин упал дважды, помощник трижды. И всё равно на каждый заказ вышла одна посылка.');
  }

  protected figures(prev: Run, run: Run): Figure[] {
    const all: [string, number, number][] = [[this.t('Shipping not told', 'Доставке не сообщили'), prev.missing, run.missing], [this.t('Packages with no order', 'Посылок без заказа'), prev.stray, run.stray], [this.t('Extra packages', 'Лишних посылок'), prev.extra, run.extra]];
    const seen: Figure[] = all.filter(([, before, now]) => before || now);
    // The price of the note: an order waits for the helper.
    if ((prev.way === 'note') !== (run.way === 'note')) seen.push([this.t('Longest wait, shipped orders', 'Самое долгое ожидание отправленного заказа'), this.sec(prev.wait), this.sec(run.wait)]);
    return seen;
  }

  protected reason(prev: Run, run: Run) {
    const { lost } = this, same = prev.way === run.way, swapped = !same && prev.way !== 'note' && run.way !== 'note';
    const aside = swapped && prev.memory !== run.memory ? this.t(' Memory made no difference: nothing was sent twice.', ' Память тут ни при чём: повторов не было.') : '';
    if (run.way === 'note') {
      if (same) return run.memory ? this.t(`The helper still sends ${run.messages} messages for ${ORDERS} orders. But shipping now recognises the order number and does not send a second package.`, `Помощник по-прежнему шлёт ${run.messages} сообщений о ${ORDERS} заказах. Но доставка теперь узнаёт номер заказа и вторую посылку не отправляет.`)
        : this.t(`The helper sends the same ${run.messages} messages. Shipping used to recognise the repeated ones, and now it sends a package for each.`, `Помощник шлёт те же ${run.messages} сообщений. Раньше доставка узнавала повторы, а теперь на каждое сообщение отправляет посылку.`);
      return (prev.way === 'save' ? this.t('The note was saved together with the order, so after the shop crashed, the helper still told shipping.', 'Заметка записана вместе с заказом, и после сбоя магазина по ней сообщил помощник.')
        : this.t('The note is saved together with the order, so shipping hears only about saved orders.', 'Доставка узнаёт только о записанных заказах: заметка попадает в базу вместе с заказом.'))
        + (run.memory ? this.t(' The helper crashed too and sent the messages for three orders again, but shipping recognised the numbers.', ' Помощник тоже падал и о трёх заказах сообщил повторно, но доставка узнала их по номерам.')
          : this.t(' But the helper crashes too: three times it did not get to cross out a note, so three orders were shipped twice.', ' Но падает и помощник: три раза он не успел вычеркнуть заметку, и три заказа уехали дважды.'));
    }
    if (same) return !run.memory ? this.t('Shipping no longer remembers past messages, but its memory did not help before either: nothing was sent twice.', 'Памяти больше нет, но она и раньше не помогала: повторов здесь не было.')
      : run.way === 'save' ? this.t(`Memory only helps spot a repeat, and there wasn’t one. Nobody told shipping about orders ${lost} at all.`, `По памяти можно узнать повтор, а его не было. О заказах ${lost} доставке не сообщили ни разу.`)
      : this.t(`Memory only helps spot a repeat, and there wasn’t one. Shipping was told about orders ${lost} only once. They just aren’t in the database.`, `По памяти можно узнать повтор, а его не было. О заказах ${lost} сообщили по одному разу, просто в базе их нет.`);
    if (prev.way === 'note') return (run.way === 'save' ? this.t(`There are no notes now. The shop crashed before telling shipping about orders ${lost}, and nobody will do it later.`, `Заметок больше нет. Магазин упал, не успев сообщить о заказах ${lost}, и сделать это потом некому.`)
      : this.t(`There are no notes now. The shop tells shipping first and crashes before saving orders ${lost}.`, `Заметок больше нет. Магазин сначала сообщает и падает, не успев записать заказы ${lost}.`))
      + (prev.extra ? this.t(' And without the helper nothing is repeated.', ' А без помощника нет и повторов.') : '');
    return (run.way === 'tell' ? this.t(`The shop crashes on the same orders, but now it tells shipping first. Shipping heard about orders ${lost}, but the shop crashed before saving them.`, `Магазин падает на тех же заказах, но теперь сначала сообщает. О заказах ${lost} доставка узнала, а записать их он не успел.`)
      : this.t(`The shop crashes on the same orders, but now it saves first. Orders ${lost} are in the database, but the shop crashed before telling shipping.`, `Магазин падает на тех же заказах, но теперь сначала записывает. Заказы ${lost} в базе есть, а сообщить о них он не успел.`)) + aside;
  }

  protected conclusion(run: Run) {
    return { title: this.solved(run) ? this.t('One package for every order', 'На каждый заказ одна посылка') : this.t('Why it happened', 'Почему так вышло'), text: this.lesson(run) + this.advice[0] };
  }
  private lesson(run: Run) {
    if (run.way === 'save') return this.t('There is a gap between the two steps. The shop saved the order and crashed, and nothing in the database says that shipping still has to be told.', 'Между двумя делами есть промежуток. Магазин записал заказ и упал, а о том, что надо ещё сообщить доставке, нигде не записано.')
      + (run.memory ? this.t(' Shipping’s memory cannot help: there was nothing to remember.', ' Память доставки не поможет: ей нечего вспоминать.') : '');
    if (run.way === 'tell') return (this.compared(run)?.way === 'tell'
      ? this.t('The gap is still there, and so is the mistake: the package is on its way, and the shop has no such order.', 'Промежуток никуда не делся, и ошибка та же: посылка едет, а заказа у магазина нет.')
      : this.compared(run)?.way === 'save'
      ? this.t('The gap is still there; it just causes a different mistake: the package is on its way, and the shop has no such order.', 'Промежуток никуда не делся, изменилась только ошибка: посылка едет, а заказа у магазина нет.')
      : this.t('There is a gap between the two steps. The shop told shipping and crashed: the package is on its way, and the shop has no such order.', 'Между двумя делами есть промежуток. Магазин сообщил доставке и упал: посылка едет, а заказа у магазина нет.'))
      + (run.memory ? this.t(' Shipping’s memory cannot help: it was told only once.', ' Память доставки не поможет: сообщили ей один раз.') : '');
    if (!run.memory) return this.t('A shop crash is no longer a problem: the note stays in the database. But the helper has two steps as well: tell shipping, then cross out the note. If it crashes in between, it tells shipping again.', 'Сбой магазина больше не страшен: заметка лежит в базе. Но у помощника тоже два дела: сообщить и вычеркнуть заметку. Упал между ними — сообщит ещё раз.');
    const plain = find({ way: 'save', memory: true });
    return this.t(`The note keeps an order from being forgotten, and memory keeps it from being shipped twice. The cost: one more program, and while it is down, orders wait: up to ${this.sec(run.wait)}, while without a note those that shipped waited up to ${this.sec(plain.wait)}.`,
      `Заметка не даёт забыть о заказе, а память — отправить его дважды. Цена: ещё одна программа, и пока она не работает, заказы ждут: до ${this.sec(run.wait)}, а без заметки те, что уехали, ждали до ${this.sec(plain.wait)}.`);
  }
  private sec(ms: number) { return this.seconds(ms, 2); }

  /** The next run worth trying, one change away where possible, and the settings to change for it. */
  private get advice(): [text: string, settings: string[]] {
    const run = this.last!, tried = (s: Partial<Setup>) => this.tried(s);
    if (run.way === 'save' && !tried({ way: 'tell' }) && !tried({ way: 'note' })) return [this.t(' Now try swapping the two steps.', ' Теперь попробуйте поменять эти два шага местами.'), ['way']];
    if (!tried({ way: 'note' })) return [this.t(` Now try “${this.w.ways.note}”.`, ` Теперь попробуйте ${this.quote(this.w.ways.note)}.`), ['way']];
    if (!tried({ way: 'note', memory: true })) return run.way === 'note' ? [this.t(' Now let shipping remember past messages.', ' Теперь пусть доставка помнит прошлые сообщения.'), ['memory']]
      : run.memory ? [this.t(' Now bring the note back.', ' Теперь верните заметку.'), ['way']] : [this.t(' Now let shipping remember past messages.', ' Теперь пусть доставка помнит прошлые сообщения.'), ['memory']];
    if (!tried({ way: 'note', memory: false })) return run.way === 'note' ? [this.t(' Now check whether the memory is really needed: turn it off.', ' Проверьте, нужна ли тут память: выключите её.'), ['memory']]
      : run.memory ? [this.t(' Now bring the note back, then turn the memory off. How many packages will go out?', ' Теперь верните заметку, а потом выключите память доставки. Сколько посылок уедет?'), ['way']]
        : [this.t(` Now try “${this.w.ways.note}” when shipping doesn’t remember.`, ` Теперь попробуйте ${this.quote(this.w.ways.note)}, когда доставка не помнит.`), ['way']];
    if (!this.runs.some(r => r.way !== 'note' && r.memory)) return run.way === 'note' && !run.memory ? [this.t(' Would memory alone be enough, without the note? Turn it on, then change what the shop does.', ' А хватит ли одной памяти, без заметки? Включите её, а потом измените то, что делает магазин.'), ['memory']]
      : [this.t(' Would memory alone be enough, without the note? Try it.', ' А хватит ли одной памяти, без заметки? Проверьте.'), run.memory ? ['way'] : ['memory']];
    if (!tried({ way: 'tell' })) return [this.t(` To compare, try “${this.w.ways.tell}”.`, ` Для сравнения попробуйте ${this.quote(this.w.ways.tell)}.`), ['way']];
    if (!tried({ way: 'save' })) return [this.t(` To compare, try “${this.w.ways.save}”.`, ` Для сравнения попробуйте ${this.quote(this.w.ways.save)}.`), ['way']];
    return ['', []];
  }
  protected suggest() { return this.advice[1]; }

  protected reply(choice: string) {
    return { right: choice === 'note', html: {
      first: this.t('<b>Not quite.</b> If the doctor is interrupted after the call, the patient will come, but the appointment is not in the book. The gap is still there; it just causes a different mistake.', '<b>Не совсем.</b> Если врача отвлекут после звонка, пациент придёт, а в журнале его нет. Промежуток остался, изменилась только ошибка.'),
      note: this.t('<b>Yes.</b> The note appears together with the entry, so the receptionist will find it even if the doctor has left. The worst case is a second call.', '<b>Верно.</b> Пометка появляется вместе с записью, и администратор найдёт её, даже если врач ушёл. В худшем случае пациенту позвонят дважды.'),
      patient: this.t('<b>Not quite.</b> That helps when there are two calls. Here there wasn’t even one.', '<b>Не совсем.</b> Это помогло бы, если бы позвонили дважды. А здесь не позвонили ни разу.'),
    }[choice]! + ' ' + this.t('Such problems always look the same: two steps in a row, and something can interrupt you in between. The first step has to leave a written trace, so that someone can finish the second.', 'Такие сбои всегда устроены одинаково: два дела подряд, и между ними могут прервать. Первое должно оставить письменный след, чтобы второе было кому доделать.') };
  }

  protected note(run?: Run) {
    if (run?.way !== 'note') return '';
    const [from, to] = run.spread.wait.map(ms => fixed(ms, 2).replace('.', this.ru ? ',' : '.'));
    return from === to ? '' : this.t(` Orders wait longest while the helper is down. That time changes a little from one run to the next: we got ${from} to ${to} s.`, ` Дольше всего заказы ждут, пока помощник не работает. От прогона к прогону это время немного меняется: у нас выходило от ${from} до ${to} с.`);
  }
  protected sceneLabel(run?: Run) {
    return this.t('The shop, its database and shipping', 'Магазин, его база и доставка') + (run ? this.t(`. Orders in the database: ${run.orders}, packages: ${run.parcels}. Shipping was not told about: ${run.missing}, packages with no order: ${run.stray}, extra packages: ${run.extra}`,
      `. Заказов в базе: ${run.orders}, посылок: ${run.parcels}. Доставке не сообщили: ${run.missing}, посылок без заказа: ${run.stray}, лишних посылок: ${run.extra}`) : '');
  }
  protected cells(r: Run) {
    const wrong = r.missing ? this.t(`not told: ${r.missing}`, `не сообщили: ${r.missing}`) : r.stray ? this.t(`no order: ${r.stray}`, `без заказа: ${r.stray}`) : r.extra ? this.t(`extra: ${r.extra}`, `лишних: ${r.extra}`) : this.t('everything matches', 'всё сошлось');
    return `<td>${this.short(r)}</td><td>${this.t(`${r.orders} and ${r.parcels}`, `${r.orders} и ${r.parcels}`).replaceAll(' ', '&nbsp;')}</td><td class="${this.bad(r) ? 'bad' : 'good'}">${wrong}</td><td class="${r.way === 'note' ? 'slow' : ''}">${this.sec(r.wait)}${r.missing ? this.t(`; ${r.missing} not shipped`, `; ${r.missing} не отправлены`) : ''}</td>`;
  }

  /** A line under the name of a program or a store. `low` leaves room for a few words only. */
  private doing([status, order]: Doing, who: 'shop' | 'helper' | 'shipping', low: boolean): string {
    const n = order ?? '';
    switch (status) {
      case 'start': return this.t(`order ${n}`, `заказ ${n}`);
      case 'saved': return this.t(`order ${n}: saved`, `заказ ${n}: записал`);
      case 'told': return who === 'shop' ? this.t(low ? 'told shipping' : `order ${n}: told shipping`, `заказ ${n}: сообщил`) : low ? this.t(`told #${n}`, `сообщил № ${n}`) : this.t(`told about ${n}`, `заказ ${n}: сообщил`);
      case 'took': return this.t(`note ${n}`, `заметка ${n}`);
      case 'marked': return low ? `✓ ${n}` : this.t(`crossed out ${n}`, `вычеркнул ${n}`);
      case 'up': return low ? this.t('is back', 'работает') : this.t('running again', 'снова работает');
      case 'parcel': return this.t(low ? `sent #${n}` : `order ${n}: shipped`, low ? `№ ${n} уехал` : `заказ ${n}: отправила`);
      case 'second': return low ? this.t(`#${n} again`, `ещё одна № ${n}`) : this.t(`order ${n}: again`, `заказ ${n}: ещё одна`);
      case 'known': return low ? this.t(`#${n}: known`, `№ ${n} уже был`) : this.t(`${n} is on the list`, `${n} уже в списке`);
      case 'done': return this.t('finished', who === 'shipping' ? 'закончила' : 'закончил');
      default: return '';
    }
  }

  protected draw() {
    const { scene, at: v, wide, setup } = this, kind = wide ? 'wide' : innerHeight <= 480 && this.$('scene').parentElement!.clientWidth >= 400 ? 'low' : 'tall', low = kind === 'low', tall = kind === 'tall';
    const s = scene.states.filter(x => x.at <= v).at(-1)!, { W, H, lines, count, ...boxes } = LAYOUTS[kind], noted = setup.way === 'note';
    const gray = 'var(--sl-color-gray-3)', small = wide ? 14 : 12.5, head = wide ? 15 : 13, big = wide ? 38 : 30, pad = wide ? 12 : 9, gap = wide ? 21 : 18;
    const out: string[] = [], text = (x: number, y: number, words: string, size = small, fill?: string, weight?: number, anchor?: string) => out.push(label(x, y, words, size, fill, weight, anchor));
    const frame = ([x, y, w, h]: Box, down = false, wrong = false) => out.push(`<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" rx="9" fill="${down ? 'none' : 'var(--sl-color-gray-7)'}" stroke="${down || wrong ? 'var(--bad)' : LINE}" stroke-width="${down || wrong ? 2 : 1}"${down ? ' stroke-dasharray="6 4"' : ''}/>`);
    const arrow = ([x0, y0, x1, y1]: Line) => {
      const [dx, dy] = [Math.sign(x1 - x0), Math.sign(y1 - y0)], [x, y] = [x1 - dx * 3, y1 - dy * 3];
      out.push(`<path d="M${x0 + dx * 3} ${y0 + dy * 3}L${x} ${y}M${x - dx * 7 - dy * 5} ${y - dy * 7 - dx * 5}L${x} ${y}L${x - dx * 7 + dy * 5} ${y - dy * 7 + dx * 5}" fill="none" stroke="${LINE}" stroke-width="1.5"/>`);
    };

    // The shop is a program and its database: the program goes down, the database stays.
    const program = (box: Box, name: string, who: 'shop' | 'helper', missed: string) => {
      const [x, y, w] = box, state = s[who], down = state[0] === 'down', top = y + pad + (wide ? 11 : 9);
      frame(box, down);
      text(x + pad, top, name, head, undefined, 650);
      const crashed = this.t('✕ crashed', '✕ упал');
      if (!down) text(x + pad, top + gap, this.doing(state, who, low), small, state[0] === 'up' ? 'var(--ask)' : undefined);
      else if (who === 'shop') {
        text(x + w - pad, top, crashed, small, 'var(--bad)', 700, 'end');
        text(x + pad, top + gap, missed, small, noted ? undefined : 'var(--bad)', 600);
      } else {
        text(tall ? x + w - pad : x + pad, tall ? top : top + gap, crashed, small, 'var(--bad)', 700, tall ? 'end' : 'start');
        if (!low) text(x + pad, top + gap * (tall ? 1 : 2), missed, small, 'var(--bad)', 600);
      }
    };
    program(boxes.shop, this.t('Shop', 'Магазин'), 'shop', noted ? this.t('order is saved', 'заказ записан') : setup.way === 'save' ? this.t('shipping not told', 'не успел сообщить') : this.t('order not saved', 'не успел записать'));

    const amount = (x: number, y: number, n: number, word: string, extra = '', bad = !!extra) => {
      text(x, y, String(n), big, bad ? 'var(--bad)' : undefined, 700);
      if (low) {
        text(x, y + 17, word, small, gray);
        if (extra) text(x, y + 32, extra, small, 'var(--bad)', 650);
        return;
      }
      const nx = x + String(n).length * big * .57 + 8;
      text(nx, y - (extra ? big * .42 : 2), word, small, gray);
      if (extra) text(nx, y, extra, small, 'var(--bad)', 650);
    };
    const [dx, dy, , dh] = boxes.db, title = dy + pad + (wide ? 11 : 9);
    out.push(tall ? `<path d="M150 29H164" stroke="${LINE}" stroke-width="1.5"/>` : `<path d="M${boxes.shop[2] / 2} ${boxes.shop[3]}V${dy}" stroke="${LINE}" stroke-width="1.5"/>`);
    frame(boxes.db);
    text(dx + pad, title, this.t('Shop’s database', 'База магазина'), head, undefined, 650);
    amount(dx + pad, title + (wide ? 46 : low ? 31 : 32), s.saved.length, this.t(s.saved.length === 1 ? 'order' : 'orders', plural(s.saved.length, 'заказ', 'заказа', 'заказов')));
    if (noted) {
      const y = dy + dh - (wide ? 17 : 12), name = this.t('notes:', 'заметки:'), left = dx + pad + name.length * small * .56 + 8, cell = wide ? 30 : low ? 20 : 24;
      text(dx + pad, y, name, small, gray);
      if (!s.notes.length) text(left, y, this.t('none', 'нет'), small, gray);
      s.notes.forEach((n, i) => {
        const x = left + i * cell, on = scene.focus?.includes(n) ?? true, h = wide ? 23 : 19, w = cell - 4;
        out.push(`<g opacity="${on ? 1 : .45}"><path d="M${x} ${y - h + 6}h${w - 6}l6 6v${h - 6}h${-w}z" fill="none" stroke="var(--wait)" stroke-width="1.5" stroke-linejoin="round"/>${label(x + w / 2, y + 1, String(n), small, 'var(--wait)', 700, 'middle')}</g>`);
      });
    }

    const [px, py, pw, ph] = boxes.shipping;
    if (noted) {
      arrow(lines.note);
      arrow(lines.helper);
      program(boxes.helper, this.t('Helper', 'Помощник'), 'helper', this.t('note still there', 'не вычеркнул'));
    } else arrow(lines.direct);
    const [cx, cy, anchor] = count[noted ? 'helper' : 'direct'];
    text(cx, cy, this.t(`messages: ${s.messages}`, `сообщений: ${s.messages}`), small, gray, 500, anchor);

    const { missing, stray, extra } = this.tally(s), sent = s.parcels.reduce((a, b) => a + b);
    const wrong = missing ? this.t(`not told: ${missing}`, this.low ? `не знает: ${missing}` : `не сообщили: ${missing}`) : stray ? this.t(`no order: ${stray}`, `без заказа: ${stray}`) : extra ? this.t(`extra: ${extra}`, `лишних: ${extra}`) : '';
    frame(boxes.shipping, false, !!wrong);
    text(px + pad, py + pad + (wide ? 11 : 9), this.t('Shipping', 'Доставка'), head, undefined, 650);
    text(px + pad, py + pad + (wide ? 11 : 9) + gap, this.doing(s.shipping, 'shipping', low), small, s.shipping[0] === 'second' ? 'var(--bad)' : s.shipping[0] === 'known' ? 'var(--ask)' : undefined, s.shipping[0] === 'second' || s.shipping[0] === 'known' ? 650 : 500);
    amount(tall ? 190 : px + pad, py + (wide ? 90 : low ? 70 : 38), sent, this.t(sent === 1 ? 'package' : 'packages', plural(sent, 'посылка', 'посылки', 'посылок')), wrong, !!(stray || extra));
    const memoryY = wide ? 128 : tall ? py + ph - 12 : 119;
    if (!setup.memory) text(px + pad, memoryY, low ? this.t('no memory', 'не помнит') : this.t('remembers nothing', 'ничего не помнит'), small, gray);
    else {
      const name = low ? this.t('knows:', 'помнит:') : this.t('remembers:', 'помнит:'), known = s.parcels.flatMap((n, i) => n ? [i + 1] : []);
      text(px + pad, memoryY, name, small, gray);
      const cols = wide ? 6 : tall ? 12 : 5, left = tall ? px + pad + 74 : px + pad, cell = (px + pw - pad - left) / cols;
      known.forEach((n, i) => {
        const x = left + cell * (i % cols + .5), y = memoryY + (tall ? 0 : (Math.floor(i / cols) + 1) * (wide ? 24 : 15)), hit = s.shipping[0] === 'known' && s.shipping[1] === n;
        if (hit) out.push(`<rect x="${x - cell / 2}" y="${y - (wide ? 15 : 12.5)}" width="${cell}" height="${wide ? 20 : 16}" rx="4" fill="none" stroke="var(--ask)" stroke-width="1.5"/>`);
        text(x, y, String(n), small, hit ? 'var(--ask)' : undefined, hit ? 700 : 500, 'middle');
      });
    }

    for (const m of scene.messages) {
      if (v < m.a || v > m.end) continue;
      const [x0, y0, x1, y1] = lines[m.route], across = x0 !== x1, note = m.route === 'note', colour = note ? 'var(--wait)' : 'var(--ask)';
      const name = low || wide && noted ? this.t(`#${m.order}`, `№ ${m.order}`) : note ? this.t(`note ${m.order}`, `заметка ${m.order}`) : this.t(`order ${m.order}`, `заказ ${m.order}`);
      const h = wide ? 26 : 22, w = name.length * small * .58 + 14, edge = across ? Math.min(w / 2 + 3, (x1 - x0) / 2) : 0;
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const x = Math.min(W - w / 2 - 2, x0 + edge + (x1 - x0 - 2 * edge) * ease), y = y0 + (y1 - y0) * ease;
      out.push(`<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${colour}"/>`, label(x, y + small * .35, name, small, 'var(--sl-color-black)', 650, 'middle'));
    }
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = out.join('');
    // Elsewhere what moves is named in full.
    const key = low || wide && noted ? [['ask', this.t('a message about an order', 'сообщение о заказе')], ...(noted ? [['wait', this.t('a note', 'заметка')]] : [])] : [];
    const html = key.map(([colour, name]) => `<span><i style="--c:var(--${colour})">${this.t('#', '№')}</i>${name}</span>`).join('') + `<span><i class="line open" style="--c:var(--ask)"></i>${this.t('the order is not finished yet', 'заказ ещё в работе')}</span>`;
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;
    this.row(s);
  }

  private tally(s: State) {
    const state = s.parcels.map((n, i) => this.fate(s, i + 1));
    const many = (name: string) => state.filter(x => x === name).length;
    return { good: many('good'), missing: many('missing'), stray: many('stray'), extra: many('extra') };
  }
  /** What has become of an order so far. A package without an order counts only when the shop will not save it any more. */
  private fate(s: State, order: number) {
    const sent = s.parcels[order - 1], saved = s.saved.includes(order), over = s.over.includes(order);
    if (sent > 1) return 'extra';
    if (sent) return saved ? 'good' : over ? 'stray' : 'busy';
    return saved && over ? 'missing' : saved || s.shop[0] === 'told' && s.shop[1] === order ? 'busy' : '';
  }

  /** One package for every order: the result for people. */
  private row(s: State) {
    const { wide, scene } = this, { good, missing, stray, extra } = this.tally(s);
    const part = (cls: string, sign: string, words: string) => `<span class="${cls}"><i aria-hidden="true">${sign}</i>${words}</span>`;
    const html = part(good ? 'good' : 'good zero', '✓', (wide ? this.t('saved and shipped once: ', 'записан и отправлен один раз: ') : this.t('order and package: ', 'заказ и посылка: ')) + (wide ? this.t(`${good} of ${ORDERS}`, `${good} из ${ORDERS}`) : good))
      + (missing ? part('bad line', '–', (wide ? this.t('shipping was not told: ', 'доставке не сообщили: ') : this.t('not told: ', this.low ? 'не знает: ' : 'не сообщили: ')) + missing) : '')
      + (stray ? part('bad', '!', this.t('no order: ', 'без заказа: ') + stray) : '')
      + (extra ? part('bad', '×2', (wide ? this.t('shipped twice: ', 'уехали дважды: ') : this.t('twice: ', 'дважды: ')) + extra) : '');
    const look = [wide, html, s.parcels, s.saved.length, s.shop, s.over, scene.focus].join('|');
    if (this.look === look) return;
    this.look = look;
    this.$('sum').innerHTML = html;
    const W = wide ? 700 : 340, cell = W / ORDERS, half = wide ? 21 : 12.5, h = wide ? 30 : 23, size = wide ? 17 : 13;
    this.$('row').innerHTML = `<svg viewBox="0 0 ${W} ${h + 18}">${s.parcels.map((_, i) => {
      const c = cell * (i + .5), here = !!scene.focus?.includes(i + 1), fate = this.fate(s, i + 1), full = fate && fate !== 'missing' && fate !== 'busy';
      const colour = fate === 'good' ? 'var(--good)' : fate === 'busy' ? 'var(--ask)' : fate ? 'var(--bad)' : LINE;
      const sign = { good: '✓', missing: '–', stray: '!', extra: '×2', busy: '', '': '' }[fate];
      return `<g opacity="${scene.focus && !here ? .35 : 1}"><rect x="${c - half}" y="1.5" width="${half * 2}" height="${h - 3}" rx="3" fill="${full ? colour : 'none'}" stroke="${colour}" stroke-width="${here || fate === 'busy' ? 2.5 : 1.5}"${fate === 'missing' ? ' stroke-dasharray="4 3"' : ''}/>
        ${sign ? '' : `<path d="M${c - half * .3} 2v${h * .3}h${half * .6}v${-h * .3}" fill="none" stroke="${colour}" stroke-width="1.5"/>`}${label(c, h / 2 + size * .35, sign, size, full ? 'var(--sl-color-black)' : 'var(--bad)', 700, 'middle')}
        ${label(c, h + 14, String(i + 1), 12.5, here ? undefined : 'var(--sl-color-gray-3)', here ? 700 : 500, 'middle')}</g>`;
    }).join('')}</svg>`;
  }
}
customElements.define('outbox-lab', OutboxLab);
