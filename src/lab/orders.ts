/** Turns the recorded sale into scenes: messages about orders, queues, workers and what the customers see over time. */
import data from '../../labs/kafka-partitions/flow/lab.json';
import { fixed, glue } from './glue';

export type Route = 'store' | 'any' | 'order';
export interface Setup { route: Route; workers: number }
export interface Run extends Setup {
  /** All times are ticks of the model clock from the start. */
  end: number; wait: number;
  /** Orders whose status came late, came in the wrong order, stayed wrong, and orders that a newer one overtook. */
  late: number; mixed: number; wrong: number; overtaken: number;
  idle: number;
  /** `rank` tells which came first when two messages were handled within one tick. */
  events: [order: number, step: number, queue: number, made: number, begun: number, done: number, rank: number][];
}
/** One message; `come`, `take` and `show` are times on the screen, the rest is from the recording. */
export interface Item { order: number; step: number; queue: number; made: number; begun: number; done: number; rank: number; come: number; take: number; show: number; sale: boolean }
/** A message on its way; a pill has a label. The worker of a queue has the number of that queue. */
export interface Message { queue: number; sale: boolean; toWorker: boolean; a: number; b: number; end: number; label?: string }
export interface Scene {
  length: number; tail?: number;
  items: Item[]; messages: Message[];
  clock: (v: number) => number;
  /** The orders whose customers are shown in this step. */
  orders?: number[];
  /** The message its worker keeps on the screen till the end. */
  held?: Item;
  /** How long each queue ever was. */
  peaks?: number[];
  /** The queues this step is about. */
  focus?: number[];
}
export interface Step { title: string; text: string; scene: Scene }

export const QUEUES = 4;
export const RECORDED = data.recorded;
export const TICK = data.tick;
export const STORES: number[] = data.stores;
export const ORDERS = STORES.length;
export const IDLE = data.idle;
export const LATE = data.late;
/** How long most messages take: all but a few of them are the same. */
const USUAL = data.runs[0].events.map(e => e[5] - e[4]).sort((a, b) => a - b)[Math.floor(data.runs[0].events.length / 2)];
export const onSale = (order: number) => STORES[order] === data.hot;
export const SALE = STORES.filter(s => s === data.hot).length;
const runs = data.runs as unknown as Run[];
export const find = (s: Setup) => runs.find(r => r.route === s.route && r.workers === s.workers)!;
/** Where the sale goes when a store keeps to one queue. */
export const SALE_QUEUE = find({ route: 'store', workers: 4 }).events.find(e => onSale(e[0]))![2];
/** Orders of the other stores that got stuck behind the sale. */
export const bystanders = (run: Run) => new Set(run.events.filter(e => e[5] - e[3] > LATE && !onSale(e[0])).map(e => e[0])).size;

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    routes: { store: t('Same queue for the whole store', 'Весь магазин в одну очередь'), any: t('Next queue in turn', 'По кругу'), order: t('Same queue for the whole order', 'Весь заказ в одну очередь') } as Record<Route, string>,
    workers: (n: number) => glue(t(`${n} workers`, n === 4 ? '4 работника' : `${n} работников`)),
    steps: [t('created', 'создан'), t('paid', 'оплачен'), t('shipped', 'отправлен')],
    start: { title: t('Will the workers keep up?', 'Успеют ли работники?'), button: t('Start the sale', 'Начать распродажу'),
      text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке') },
  };
}

/** The way of one message, as list items; steps the previous setup did not have are marked. */
export function path(route: Route, ru: boolean, before: Route = route) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const steps = (r: Route) => [
    [t('The store sends a message about an order', 'Магазин присылает сообщение о заказе')],
    { store: [t('The store’s number picks the queue', 'Очередь выбирают по номеру магазина'), 'hash(store) % 4'], any: [t('It goes to the next queue in turn', 'Сообщение идёт в следующую по кругу очередь'), 'n++ % 4'],
      order: [t('The order’s number picks the queue', 'Очередь выбирают по номеру заказа'), 'hash(order) % 4'] }[r],
    [t('That queue’s worker takes messages one by one', 'Работник очереди берёт сообщения по одному')],
    [t('The customer sees the status from the message', 'Покупатель видит статус из сообщения'), "status = 'paid'"],
  ];
  const known = steps(before).map(x => x[0]);
  return steps(route).map(([text, code]) => `<li class="${known.includes(text) ? '' : 'new'}">${text}${code ? `<code>${code}</code>` : ''}</li>`).join('');
}

const never = Infinity;

/**
 * A piece of the recording from one tick to another at a given pace. In the recording messages travel within one tick;
 * on the screen their way is visible, so everything after a queue is shown later by the length of the second way.
 */
function piece(run: Run, from: number, to: number, pace: number, [enter, leave]: [number, number], labels: Record<number, string> = {}): Scene {
  const v = (tick: number) => tick <= from ? -1 : tick > to ? never : enter + (tick - from) * pace;
  const messages: Message[] = [];
  const items = run.events.map(([order, step, queue, made, begun, done, rank], i): Item => {
    const sale = onSale(order), item = { order, step, queue, made, begun, done, rank, sale, come: v(made), take: v(begun), show: v(done) < 0 ? -1 : v(done) + leave };
    const add = (toWorker: boolean, a: number, b: number) => messages.push({ queue, sale, toWorker, a, b, end: b, label: labels[i] });
    if (item.come > 0 && item.come < never) add(false, item.come - enter, item.come);
    if (item.take > 0 && item.take < never) add(true, item.take, item.take + leave);
    return item;
  });
  messages.sort((a, b) => +!!a.label - +!!b.label);
  return { length: enter + (to - from) * pace + leave + 100, items, messages, clock: x => Math.max(from, Math.min(to, from + (x - enter) / pace)) };
}

/** The last picture belongs to one message: its worker still shows it and has not taken the next one. */
function stays(scene: Scene, i: number): Scene {
  const item = scene.items[i];
  scene.held = item;
  for (const x of scene.items) if (x !== item && x.queue === item.queue && x.take > item.take) x.take = never;
  scene.messages = scene.messages.filter(m => !(m.toWorker && m.queue === item.queue && m.a > item.take));
  return scene;
}

/** The whole sale; the pace is a little faster than the recording. */
export const PACE = 36;
export function sale(run: Run): Scene {
  const scene = piece(run, -1, run.end, PACE, [260, 140]);
  const last = Math.max(...run.events.map(e => e[3]));
  scene.length += 300;
  scene.peaks = Array.from({ length: QUEUES }, (_, queue) => Math.max(...run.events.filter(e => e[2] === queue).map(e => waiting(run, queue, e[3] + 1))));
  if (run.end - last > 100) scene.tail = 260 + (last + 1) * PACE;
  return scene;
}

/** The recorded events of an order by step. */
const of = (run: Run, order: number) => run.events.filter(e => e[0] === order).sort((a, b) => a[1] - b[1]);
/** Messages of the same queue that still wait when this one takes its place at the end, those of the same moment included. */
const ahead = (run: Run, e: Run['events'][0]) => run.events.filter(x => x[2] === e[2] && x[4] > e[3] && x[4] < e[4]).length;
const waiting = (run: Run, queue: number, tick: number) => run.events.filter(e => e[2] === queue && e[3] < tick && e[4] >= tick).length;

/** One order for all the walks: with turns its "shipped" overtakes a slow "paid", with order numbers a newer order overtakes it. */
const HERO = (() => {
  const [any, order] = [find({ route: 'any', workers: 4 }), find({ route: 'order', workers: 4 })];
  return STORES.findLastIndex((_, i) => {
    const [a, b, c] = of(any, i);
    return onSale(i) && a[5] < c[5] && c[5] < b[5] && b[2] !== c[2] && b[5] - b[4] > c[5] - c[4] && rival(order, i) >= 0;
  });
})();
/** The newest order of the same store whose first message was handled earlier. */
function rival(run: Run, order: number) {
  const done = of(run, order)[0][5];
  return run.events.findLast(e => e[1] === 0 && e[0] > order && STORES[e[0]] === STORES[order] && e[5] < done)?.[0] ?? -1;
}

/** One order from the same recording, slowed down. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const w = words(ru), steps: Step[] = [], N = HERO + 1;
  const sec = (ticks: number, digits = 1) => { const s = fixed(ticks * TICK, digits); return ru ? `${s.replace('.', ',')} с` : `${s} s`; };
  const labels = Object.fromEntries(run.events.flatMap((e, i) => e[0] === HERO ? [[i, w.steps[e[1]]]] : []));
  const step = (title: string, text: string, scene: Scene, orders: number[], focus?: number[]) => {
    steps.push({ title, text: glue(text).replace(/((?:queue|queues|worker|workers|order|очеред\S*|работник\S*|заказ\S*) )(\d)/gi, (_, a, b) => a.trimEnd() + ' ' + b), scene: { ...scene, orders, focus } });
  };
  const [created, paid, shipped] = of(run, HERO), q = (e: Run['events'][0]) => e[2] + 1;
  const extra = run.workers > QUEUES;
  const F: [number, number] = [800, 600];

  if (run.route === 'store') {
    const Q = q(created);
    if (!brief) step(t('A new order', 'Новый заказ'),
      t(`A customer at the sale places order ${N}. The “created” message goes to queue ${Q}, like every message from this store. There are already ${ahead(run, created)} messages ahead of it.`,
        `Покупатель на распродаже оформил заказ ${N}. Сообщение «создан» встаёт в очередь ${Q}, как и всё от этого магазина. Перед ним уже ${ahead(run, created)} ${plural(ahead(run, created), 'сообщение', 'сообщения', 'сообщений')}.`),
      piece(run, created[3] - 1, created[3], 100, F, labels), [HERO], [created[2]]);
    // A moment when the other three have nothing to do and the fourth takes the next message.
    const next = run.events.find(e => e[2] === created[2] && e[4] > created[3] && !run.events.some(x => x[2] !== e[2] && x[3] <= e[4] && x[5] >= e[4] - 1))!;
    step(extra ? t('Eight workers, four queues', 'Очередей всего четыре') : t('Who can help', 'Кто может помочь'), extra
      ? t(`Only one worker reads each queue. Workers 1–\u20604 got the four queues, workers 5–\u20608 got none. Only worker ${Q} reads queue ${Q}.`,
        `Каждую очередь читает один работник. Очереди достались работникам 1–\u20604, а работникам 5–\u20608 ничего. Очередь ${Q} разбирает только работник ${Q}.`)
      : t(`Only one worker reads each queue. Worker ${Q} takes messages one by one. Workers 1–3 are free right now, but they may not take anything from queue ${Q}.`,
        `Каждую очередь читает только один работник. Работник ${Q} берёт сообщения по одному. Работники 1–3 сейчас свободны, но брать из очереди ${Q} им нельзя.`),
    piece(run, next[4] - 1, next[4], 100, F, { [run.events.indexOf(next)]: w.steps[next[1]] }), [HERO]);
    const others = bystanders(run);
    step(t(`Order ${N} waited ${sec(created[5] - created[3])}`, `Заказ ${N} ждал ${sec(created[5] - created[3])}`),
      t(`Only now does worker ${Q} get to order ${N}, and the customer sees “created”. In all, ${run.late} orders waited more than ${LATE * TICK / 1000} s for a status. ${others} of them are from other stores: they share queue ${Q} with the sale.`,
        `Только теперь работник ${Q} дошёл до заказа ${N}, и покупатель увидел «создан». Всего ${run.late} ${plural(run.late, 'заказ ждал', 'заказа ждали', 'заказов ждали')} новый статус дольше ${LATE * TICK / 1000} с. Из них ${others} — из других магазинов: они попали в ту же очередь ${Q}.`),
      stays(piece(run, created[4] - 1, created[5], 200, F, labels), run.events.indexOf(created)), [HERO], [created[2]]);
    return steps;
  }

  const idle = t(' Workers 5–\u20608 have no queue.', ' Работникам 5–\u20608 очереди не досталось.');
  if (run.route === 'any') {
    step(t('Three messages, one order', 'Три сообщения о заказе'),
      t(`The store sends three messages about order ${N}. Messages about all the orders go to the queues in turn. ${q(created) === q(paid) ? `Queue ${q(created)} got “created”. Then messages about other orders came in, and “paid” also went to queue ${q(paid)}. “Shipped” went to queue ${q(shipped)}` : `So “created” went to queue ${q(created)}, “paid” to queue ${q(paid)}, and “shipped” to queue ${q(shipped)}`}.`,
        `Магазин присылает три сообщения о заказе ${N}. По кругу раскладывают сообщения всех заказов. ${q(created) === q(paid) ? `«Создан» попал в очередь ${q(created)}. Потом пришли сообщения о других заказах, и «оплачен» тоже попал в очередь ${q(paid)}. «Отправлен» попал в очередь ${q(shipped)}` : `Поэтому «создан» попал в очередь ${q(created)}, «оплачен» в очередь ${q(paid)}, а «отправлен» в очередь ${q(shipped)}`}.`),
      piece(run, created[3] - 1, shipped[3], 230, F, labels), [HERO], [created[2], paid[2], shipped[2]]);
    step(t('Who finishes first', 'Кто закончит раньше'),
      t(`Worker ${q(paid)} is still busy with “paid”: this one takes ${sec(paid[5] - paid[4])}, and most messages take ${sec(USUAL)}. Worker ${q(shipped)} finished “shipped” in ${sec(shipped[5] - shipped[4])} and moved on to other orders. So the status jumps from “created” to “shipped”.`,
        `Работник ${q(paid)} ещё занят сообщением «оплачен»: на него уходит ${sec(paid[5] - paid[4])}, а на большинство хватает ${sec(USUAL)}. Работник ${q(shipped)} закончил «отправлен» за ${sec(shipped[5] - shipped[4])} и перешёл к другим заказам. Поэтому после «создан» сразу появился «отправлен».`),
      piece(run, shipped[3], shipped[5], 420, F, labels), [HERO], [paid[2], shipped[2]]);
    const fixed = run.mixed - run.wrong;
    step(t('An old status on top of a new one', 'Старый статус поверх нового'),
      t(`Now worker ${q(paid)} finishes “paid” and writes it over “shipped”. No more messages will come, so the wrong status stays. That happened to ${run.wrong} orders. For ${fixed} more it jumped back, but ended up right.`,
        `Теперь работник ${q(paid)} закончил с «оплачен» и записал его поверх «отправлен». Новых сообщений не будет, и неверный статус останется. Так вышло с ${run.wrong} ${plural(run.wrong, 'заказом', 'заказами', 'заказами')}. Ещё у ${fixed} статус скакнул назад, но исправился.`),
      piece(run, shipped[5], paid[5], 900, [300, 300], labels), [HERO], [paid[2]]);
    return steps;
  }

  const R = rival(run, HERO), other = of(run, R)[0], M = R + 1;
  step(t('One order, one queue', 'Один заказ, одна очередь'),
    t(`Order number ${N} points to queue ${q(created)}. All three messages about this order go there: “created”, “paid”, “shipped”.`,
      `Номер заказа ${N} указывает на очередь ${q(created)}. Туда идут все три сообщения об этом заказе: «создан», «оплачен», «отправлен».`) + (extra ? idle : ''),
    piece(run, created[3] - 1, shipped[3], 230, F, labels), [HERO], [created[2]]);
  step(t('One after another', 'Одно за другим'),
    t(`Worker ${q(created)} takes them in the same order, one at a time. “Shipped” cannot get ahead of “paid”, even if “paid” takes longer.`,
      `Работник ${q(created)} берёт их в том же порядке и по одному. «Отправлен» не обгонит «оплачен», даже если тот обрабатывают дольше.`),
    piece(run, shipped[3], shipped[5], 230, F, labels), [HERO], [created[2]]);
  const pair = { [run.events.indexOf(created)]: `№ ${N}`, [run.events.indexOf(other)]: `№ ${M}` };
  if (!ru) for (const i in pair) pair[i] = pair[i].replace('№ ', '#');
  step(t('What we gave up', 'Чем заплатили'),
    t(`Back to the moment order ${N} came. Order ${M} from the same store came ${sec(other[3] - created[3], 2)} later but went to queue ${q(other)} and got its status first. In all, ${run.overtaken} of ${ORDERS} orders were overtaken like this.`,
      `Вернёмся к моменту, когда пришёл заказ ${N}. Заказ ${M} того же магазина пришёл на ${sec(other[3] - created[3], 2)} позже, но попал в очередь ${q(other)} и получил статус раньше. Всего так обогнали ${run.overtaken} ${plural(run.overtaken, 'заказ', 'заказа', 'заказов')} из ${ORDERS}.`),
    piece(run, created[3] - 1, created[5], 260, F, pair), [HERO, R], [created[2], other[2]]);
  return steps;
}
