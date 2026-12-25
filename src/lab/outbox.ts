/** Turns the recorded orders into scenes: what the shop saved, what shipping was told and where a program went down. */
import data from '../../labs/dual-write-outbox/flow/lab.json';

export type Way = 'save' | 'tell' | 'note';
export interface Setup { way: Way; memory: boolean }
type Who = 'shop' | 'helper' | 'shipping';
type Kind = 'order' | 'saved' | 'send' | 'down' | 'up' | 'take' | 'marked' | 'parcel' | 'repeat';
type Event = [t: number, who: Who, kind: Kind, order: number];
export interface Run extends Setup {
  orders: number; parcels: number; missing: number; stray: number; extra: number; messages: number;
  /** From taking an order to its package, in milliseconds: the middle one and the longest one. */
  usual: number; wait: number; spread: Record<'usual' | 'wait', [number, number]>; events: Event[];
}
export type Status = 'idle' | 'start' | 'saved' | 'told' | 'down' | 'up' | 'took' | 'marked' | 'parcel' | 'second' | 'known' | 'done';
/** What a program is doing, and with which order. */
export type Doing = [Status, number?];
export type Route = 'direct' | 'note' | 'helper';
export interface Message { route: Route; order: number; a: number; b: number; end: number }
export interface State { at: number; shop: Doing; helper: Doing; shipping: Doing; saved: number[]; notes: number[]; messages: number;
  /** Packages sent for every order. */
  parcels: number[];
  /** Orders the shop will not return to. */
  over: number[] }
export interface Scene { length: number; messages: Message[]; states: State[]; focus?: number[] }
export interface Step { title: string; text: string; scene: Scene }

export const ORDERS = data.orders;
export const RECORDED = data.recorded;
/** The run is shown this many times slower. */
export const SLOWER = 3;

/**
 * A package appears as soon as shipping gets the message; in the recording its own work takes a few milliseconds more.
 * A shop that tells shipping first does not wait for it: by then it has saved the order or gone down.
 */
function together(events: Event[], way: Way) {
  const packed = events.filter(e => e[1] === 'shipping'), rest = events.filter(e => e[1] !== 'shipping');
  const parcel = (order?: number) => packed.splice(packed.findIndex(p => p[3] === order), 1)[0];
  return rest.flatMap((e, i) => way === 'tell' ? rest[i - 1]?.[2] === 'send' ? [e, parcel(rest[i - 1][3])] : [e] : e[2] === 'send' ? [e, parcel(e[3])] : [e]);
}
const runs = (data.runs as unknown as Run[]).map(r => ({ ...r, events: together(r.events, r.way) }));
export const find = (s: Setup) => runs.find(r => r.way === s.way && r.memory === s.memory)!;
/** The orders on which a program went down: the event before the crash names the order. */
const crashes = (run: Run, who: Who) => run.events.flatMap((e, i) => e[1] === who && e[2] === 'down' ? [run.events.slice(0, i).findLast(p => p[1] === who)![3]] : []);
export const LOST = crashes(find({ way: 'save', memory: false }), 'shop');
export const TWICE = crashes(find({ way: 'note', memory: false }), 'helper');

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const ways: Record<Way, string> = { save: t('Save first', 'Сначала записать'), tell: t('Tell shipping first', 'Сначала сообщить'), note: t('Save with a note', 'Записать с заметкой') };
  const memory = (yes: boolean) => yes ? t('shipping remembers', 'доставка помнит') : t('shipping doesn’t remember', 'доставка не помнит');
  return {
    ways, memory,
    yes: (yes: boolean) => yes ? t('Yes', 'Да') : t('No', 'Нет'),
    start: { title: t('Will every order ship exactly once?', 'Уедет ли по каждому заказу ровно одна посылка?'), button: t('Take the orders', 'Принять заказы'),
      text: t('Run it, then change one setting at a time.', 'Запустите и меняйте по одной настройке.') },
  };
}

/** What happens to one order, as list items; steps that differ from the previous setup are marked. */
export function path(setup: Setup, ru: boolean, before = setup) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const save = t('The shop saves the order in its database', 'Магазин записывает заказ в базу'), tell = t('The shop tells shipping', 'Магазин сообщает доставке');
  const parcel = ({ memory }: Setup) => memory ? t('Shipping sends a package if this order is new to it', 'Доставка отправляет посылку, если о заказе ещё не слышала') : t('Shipping sends a package', 'Доставка отправляет посылку');
  /** In the order in which it happens in the recording. */
  const steps = (s: Setup) => ({ save: [save, tell, parcel(s)], tell: [tell, save, parcel(s)], note: [
      t('The shop saves the order and a note “tell shipping” in one go', 'Магазин одним действием записывает заказ и заметку «сообщить»'),
      t('A helper reads the note and tells shipping', 'Помощник читает заметку и сообщает доставке'),
      parcel(s),
      t('The helper crosses out the note', 'Помощник вычёркивает заметку')] })[s.way];
  const old = steps(before), same = before.way === setup.way;
  return steps(setup).map((text, i) => `<li class="${(same || text === parcel(setup) ? old.includes(text) : old[i] === text) ? '' : 'new'}">${text}</li>`).join('');
}

/**
 * Plays the recorded events from one index to another; everything before them has already happened.
 * The whole run keeps its own clock, slowed down. A step shows one thing at a time and only the orders in `focus`:
 * whatever happens to the others meanwhile is just there. On one computer a message arrives at once, so its trip is stretched.
 */
function play(run: Run, from: number, to: number, focus?: number[]): Scene {
  const pace = focus ? { work: 500, flight: 950, take: 800, pause: 450 } : { work: 110, flight: 270, take: 150, pause: 40 };
  const free = { shop: 0, helper: 0, shipping: 0 };
  const changes: { at: number; change: (s: State) => Partial<State> }[] = [], messages: Message[] = [];
  let before: State = { at: 0, shop: ['idle'], helper: ['idle'], shipping: ['idle'], saved: [], notes: [], messages: 0, parcels: Array(ORDERS).fill(0), over: [] };
  let arrived = 0, clock = 0;
  const { events, way } = run;
  events.slice(0, to).forEach(([t, who, kind, order], i) => {
    const past = i < from, aside = !past && !!focus && !!order && !focus.includes(order);
    const start = past ? 0 : focus ? clock : Math.max(t * SLOWER, free[who]);
    const last = events.slice(0, i).findLast(e => e[1] === who)?.[3];
    let end = start;
    const set = (at: number, change: (s: State) => Partial<State>) => { if (past) before = { ...before, ...change(before) }; else changes.push({ at, change }); };
    const fly = (route: Route, length: number) => {
      end = start + length;
      messages.push({ route, order, a: start, b: end, end: end + (focus ? 0 : 60) });
    };
    const quiet = past || aside;
    if (kind === 'order') set(start, () => ({ shop: ['start', order] }));
    else if (kind === 'saved') {
      if (!quiet) end = start + pace.work;
      set(end, s => ({ shop: ['saved', order], saved: [...s.saved, order], notes: way === 'note' ? [...s.notes, order] : s.notes }));
      if (!quiet) end += pace.pause;
    } else if (kind === 'take') {
      if (!quiet) fly('note', pace.take);
      set(end, () => ({ helper: ['took', order] }));
    } else if (kind === 'send') {
      if (!quiet) fly(who === 'shop' ? 'direct' : 'helper', pace.flight);
      arrived = end;
      set(end, s => ({ [who]: ['told', order], messages: s.messages + 1, over: way === 'save' ? [...s.over, order] : s.over }));
      if (!quiet) end += pace.pause;
    } else if (kind === 'parcel' || kind === 'repeat') {
      end = past ? 0 : way === 'tell' ? free.shop : arrived;
      set(end, s => ({ shipping: [kind === 'repeat' ? 'known' : s.parcels[order - 1] ? 'second' : 'parcel', order], parcels: s.parcels.map((n, j) => n + +(kind === 'parcel' && j === order - 1)), over: way === 'tell' ? [...s.over, order] : s.over }));
    } else if (kind === 'marked') {
      if (!quiet && focus) end = start + pace.work;
      set(end, s => ({ helper: ['marked', order], notes: s.notes.filter(n => n !== order) }));
      if (!quiet) end += pace.pause;
    } else if (kind === 'down') {
      if (focus && !past) end = start + pace.work;
      set(end, s => ({ [who]: ['down', last], over: way === 'save' ? [...s.over, last!] : s.over }));
      if (focus && !past) end += pace.pause;
    } else {
      set(end, () => ({ [who]: ['up'] }));
      if (focus && !past) end += pace.pause * 2;
    }
    if (past) return;
    free[who] = clock = Math.max(clock * +!!focus, end);
    if (!focus) clock = 0;
  });
  changes.sort((a, b) => a.at - b.at);
  let state = { ...before, at: 0 };
  const states = [state, ...changes.map(({ at, change }) => state = { ...state, ...change(state), at })];
  const length = Math.max(...changes.map(c => c.at), ...messages.map(m => m.end), 0) + 200;
  return { length, messages, states, focus };
}

/** All the orders of the run. */
export function whole(run: Run): Scene {
  const scene = play(run, 0, run.events.length), last = scene.states.at(-1)!;
  scene.states.push({ ...last, at: scene.length, shop: ['done'], helper: ['done'], shipping: ['done'] });
  return scene;
}

/** One or two orders of the recording on which a program goes down. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const { events, way, memory } = run, steps: Step[] = [];
  const at = (kind: Kind, order: number, nth = 0) => events.findIndex(e => e[2] === kind && e[3] === order && !nth--);
  const after = (kind: Kind, from: number) => events.findIndex((e, i) => i >= from && e[2] === kind);
  const step = (title: string, text: string, from: number, to: number, focus: number[]) => steps.push({ title, text, scene: play(run, from, to, focus) });
  const name = (n: number) => t(`Order ${n}`, `Заказ ${n}`), restart = t('The program is back', 'Программа снова работает');
  const [A] = LOST, B = TWICE[0], next = A + 1;

  if (way === 'note') {
    const down = after('down', at('order', B));
    if (!brief) {
      step(name(A), t(`The shop saves order ${A} and a note about it in one go. Right after that it crashes, and shipping has not been told yet.`, `Магазин одним действием записывает заказ ${A} и заметку о нём. И сразу падает, а доставке ещё никто не сообщил.`), at('order', A), after('down', 0) + 1, [A]);
      step(name(A), t('The helper is a separate program, and it is still running. It finds the note in the database, tells shipping and crosses the note out.', 'Помощник — отдельная программа, и сбой магазина его не задел. Он находит заметку в базе, сообщает доставке и вычёркивает заметку.'), at('take', A), at('marked', A) + 1, [A]);
    }
    step(name(B), t(`The helper has told shipping about order ${B} and crashes before it can cross the note out.`, `О заказе ${B} помощник сообщил, но тут же упал и не успел вычеркнуть заметку.`), at('order', B), down + 1, [B]);
    step(t('The helper is back', 'Помощник снова работает'), memory
      ? t(`Note ${B} was still there, so the helper told shipping again. Shipping found number ${B} on its list and did not send a second package. Now the note is crossed out.`, `Заметка ${B} осталась, и помощник сообщил о заказе ещё раз. Доставка нашла номер ${B} в своём списке и вторую посылку не отправила. Теперь заметка вычеркнута.`)
      : t(`Note ${B} was still there, and nothing said that shipping had been told. The helper told it again, and a second package went out. Now the note is crossed out.`, `Заметка ${B} осталась, и нигде не было сказано, что доставка уже знает. Помощник сообщил ещё раз, и уехала вторая посылка. Теперь заметка вычеркнута.`),
      down + 1, at('marked', B) + 1, [B]);
    return steps;
  }
  const down = after('down', 0), last = events.findIndex(e => e[2] === 'order' && e[3] === next + 1);
  if (way === 'save') {
    if (brief) step(name(A), t(`The same thing happens: the shop saves order ${A} and crashes before telling shipping.`, `Всё повторяется: магазин записал заказ ${A} и упал, не успев сообщить доставке.`), at('order', A), down + 1, [A]);
    else {
      step(name(A), t(`The shop saves order ${A} in its database. Now it has to tell shipping.`, `Магазин записал заказ ${A} в базу. Теперь о нём надо сообщить доставке.`), at('order', A), down, [A]);
      step(name(A), t('But the program crashes right here. The order is in the database, and the message was never sent.', 'Но в этот момент программа падает. Заказ в базе есть, а сообщение так и не ушло.'), down, down + 1, [A]);
    }
    step(restart, memory
      ? t(`The shop takes order ${next}. Shipping checks what it remembers, but that only helps with a message that comes twice. For order ${A} there wasn’t even one.`, `Магазин берётся за заказ ${next}. Доставка сверяется с тем, что помнит, но это помогает, когда сообщение пришло дважды. А о заказе ${A} не было ни одного.`)
      : t(`The shop takes order ${next}. Nothing in the database says that shipping still has to hear about order ${A}.`, `Магазин берётся за заказ ${next}. В базе нигде не сказано, что о заказе ${A} доставка ещё не знает.`), down + 1, last, [next, A]);
    return steps;
  }
  if (brief) step(name(A), t(`The same thing happens: the shop tells shipping about order ${A} and crashes before saving it.`, `Всё повторяется: магазин сообщил о заказе ${A} и упал, не успев его записать.`), at('order', A), down + 2, [A]);
  else {
    step(name(A), t(`The shop tells shipping about order ${A} first. Now the order has to be saved.`, `О заказе ${A} магазин сначала сообщает доставке. Теперь заказ надо записать.`), at('order', A), down, [A]);
    step(name(A), t('But the program crashes right here, before it saves anything. Shipping already has the message and sends a package.', 'Но в этот момент программа падает и записать ничего не успевает. А сообщение уже у доставки, и посылка уезжает.'), down, down + 2, [A]);
  }
  step(restart, memory
    ? t(`The shop takes order ${next}. Shipping remembers order ${A}, but that does not help: it was told only once, and the order is still missing from the shop’s database.`, `Магазин берётся за заказ ${next}. Доставка помнит заказ ${A}, но это не помогает: сообщили о нём один раз, а в базе магазина его по-прежнему нет.`)
    : t(`The shop takes order ${next}. Package ${A} is on its way, but the shop’s database knows nothing about it.`, `Магазин берётся за заказ ${next}. Посылка ${A} уже едет, а в базе магазина такого заказа нет.`), down + 2, last, [next, A]);
  return steps;
}
