/** Turns the recorded courier orders into scenes: messages on the line, what each side knows and who is on the way. */
import data from '../../labs/idempotent-provider/flow/lab.json';

export type Key = 'none' | 'attempt' | 'order';
export interface Setup { retry: boolean; key: Key }
type Kind = 'send' | 'lost-request' | 'dispatch' | 'replay' | 'lost-reply' | 'timeout' | 'reply' | 'unknown';
type Event = [t: number, order: number, kind: Kind, value?: string | number];
export interface Run extends Setup {
  couriers: number; none: number; two: number; requests: number; replies: number; ms: number; events: Event[];
}
/** A pill moves from `a` to `b`, then stays until `end`. A lost one stops halfway. */
export interface Message { out: boolean; a: number; b: number; end: number; label: string[];
  /** For a phone, where a long pill would have nowhere to go. */
  short: string; lost?: boolean }
export interface State { at: number; house: number; shop: string; desk: string; requests: number; lostRequests: number; replies: number; lostReplies: number;
  couriers: number; known: number[];
  /** Couriers on the way whose reply never reached the shop. */
  missed: number[]; unanswered: number; numbers: string[]; key?: string; homes: number[]; done: boolean[] }
export interface Scene { length: number; messages: Message[]; states: State[]; focus?: number[];
  /** Only what the shop itself can see. */
  shopView?: string[] }
export interface Step { title: string; text: string; scene: Scene }

export const HOMES = data.homes;
export const RECORDED = data.recorded;
const runs = data.runs as unknown as Run[];
export const find = (s: Setup) => runs.find(r => r.retry === s.retry && r.key === s.key)!;
export const plural = (n: number, one: string, few: string, many: string) =>
  `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    retry: (yes: boolean) => yes ? t('Retry', 'Отправить ещё раз') : t('Do not retry', 'Не повторять'),
    keys: { none: t('Address only', 'Только адрес'), attempt: t('Address and request number', 'Адрес и номер заявки'),
      order: t('Address and order number', 'Адрес и номер заказа') } as Record<Key, string>,
    short: (s: Setup) => `${s.retry ? t('with a retry', 'с повтором') : t('no retry', 'без повтора')}, ${{ none: t('address only', 'только адрес'),
      attempt: t('request number', 'номер заявки'), order: t('order number', 'номер заказа') }[s.key]}`,
    start: { title: t('How many couriers will leave?', 'Сколько курьеров выедет?'), button: t('Send the orders', 'Отправить заказы'),
      text: t('Send the orders, then change the settings one by one and compare.', 'Отправьте заказы, потом меняйте настройки по одной и сравнивайте.') },
    house: (n: number) => t(`house ${n}`, `дом ${n}`),
    number: (key: string) => t(`#${key}`, `№ ${key}`),
    sends: t('sends a request', 'шлёт заявку'),
    again: t('sends it again', 'шлёт ещё раз'),
    waits: t('waiting for a reply', 'ждёт ответа'),
    silent: t('no reply', 'ответа нет'),
    knows: t('got the reply', 'получил ответ'),
    fresh: (key?: string) => key ? t(`${key} is new`, `${key}: новый номер`) : '',
    found: (key: string) => t(`${key} is on the list`, `${key} уже в списке`),
    left: (n: number) => t(`courier ${n} left`, `выехал курьер ${n}`),
    extra: (n: number) => t(`courier ${n} left too`, `выехал ещё и ${n}-й`),
    going: (n: number) => [t('sent', 'едет'), t(`courier ${n}`, `курьер ${n}`)],
    reply: (n: number) => t(`courier ${n}`, `курьер ${n}`),
    already: (n: number) => [t('already sent', 'уже едет'), t(`courier ${n}`, `курьер ${n}`)],
    done: t('finished', 'закончил'),
    idle: t('waiting for requests', 'ждёт заявок'),
  };
}
type Words = ReturnType<typeof words>;

/** What happens to one order, as list items; steps the previous setup did not have are marked. */
export function path({ retry, key }: Setup, ru: boolean, before: Setup = { retry, key }) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const [first, second] = find({ retry: true, key }).events.filter(e => e[2] === 'send' && e[1] === 3).map(e => e[3]);
  const header = (value?: string | number) => value ? t(`#${value}`, `№ ${value}`) : '';
  const steps = (s: Setup): string[][] => [
    [{ none: t('The shop sends a request with the address', 'Магазин шлёт заявку с адресом'), attempt: t('The shop sends a request with the address and the request number', 'Магазин шлёт заявку с адресом и номером заявки'),
      order: t('The shop sends a request with the address and the order number', 'Магазин шлёт заявку с адресом и номером заказа') }[s.key], header(first)],
    [s.key === 'none' ? t('The service sends a courier for every request', 'Служба на каждую заявку отправляет курьера')
      : t('The service sends a courier if it has not seen this number yet', 'Служба отправляет курьера, если такого номера ещё не видела')],
    !s.retry ? [t('No reply for 0.5 s: the shop does nothing', 'Ответа нет 0,5 с: магазин ничего не делает')]
      : s.key === 'none' ? [t('No reply for 0.5 s: the shop sends the same request again', 'Ответа нет 0,5 с: магазин шлёт заявку ещё раз')]
      : s.key === 'attempt' ? [t('No reply for 0.5 s: the shop sends the request again with a new number', 'Ответа нет 0,5 с: магазин шлёт заявку ещё раз, и номер у неё новый'), header(second)]
      : [t('No reply for 0.5 s: the shop sends the request again with the same order number', 'Ответа нет 0,5 с: магазин шлёт заявку ещё раз, номер заказа тот же'), header(second)],
  ];
  const old = steps(before).map(x => x[0]);
  return steps({ retry, key }).map(([text, code]) => `<li class="${old.includes(text) ? '' : 'new'}">${text}${code ? `<code>${code}</code>` : ''}</li>`).join('');
}

/** `timeout` counts from the moment of sending: a lost request and a lost reply take the shop equally long to give up on. */
interface Pace { flight: number; work: number; timeout: number; pause: number; gap: number }
const LIVE: Pace = { flight: 210, work: 90, timeout: 900, pause: 240, gap: 70 };
const SLOW: Pace = { flight: 900, work: 450, timeout: 2300, pause: 300, gap: 0 };

/**
 * Plays the recorded events from one index to another; everything before them has already happened.
 * On one computer a message arrives at once, so flights get a visible time, and the timeout grows with them.
 */
function play(run: Run, w: Words, from: number, to: number, pace: Pace): Scene {
  const messages: Message[] = [];
  let state: State = { at: 0, house: 0, shop: '', desk: '', requests: 0, lostRequests: 0, replies: 0, lostReplies: 0, couriers: 0, known: [], missed: [], unanswered: 0,
    numbers: [], homes: Array(HOMES).fill(0), done: Array(HOMES).fill(false) };
  let states: State[] = [state];
  let v = 0, sent = 0, message: Message | undefined, courier = 0;
  const { events } = run;
  const set = (at: number, part: Partial<State>) => states.push(state = { ...state, ...part, at });
  const send = (out: boolean, short: string, label: string[]) => messages.push(message = { out, a: v, b: v + pace.flight, end: v + pace.flight, label, short });
  const lose = () => {
    message!.lost = true;
    message!.b = message!.a + pace.flight * .55;
    message!.end = Infinity;
    v = message!.b;
  };
  for (let i = 0; i < to; i++) {
    if (i === from) {
      states = [state = { ...state, at: 0 }];
      messages.length = v = 0;
    }
    const [, order, kind, value] = events[i], next = events[i + 1];
    const again = events[i - 1]?.[1] === order;
    if (kind === 'send') {
      const key = value as string | undefined, seen = !!key && state.numbers.includes(key);
      for (const m of messages) m.end = Math.min(m.end, v);
      set(v, { house: order, shop: again ? w.again : w.sends, desk: '', requests: state.requests + 1, key: undefined });
      sent = v;
      send(true, key ?? w.house(order), [w.house(order), ...key ? [w.number(key)] : []]);
      if (next[2] === 'lost-request') continue;
      v += pace.flight;
      set(v, { shop: w.waits, desk: seen ? w.found(key!) : w.fresh(key), key });
    } else if (kind === 'lost-request') {
      lose();
      set(v, { shop: w.waits, lostRequests: state.lostRequests + 1 });
    } else if (kind === 'dispatch' || kind === 'replay') {
      courier = value as number;
      v += pace.work;
      if (kind === 'dispatch') set(v, { desk: (state.homes[order - 1] ? w.extra : w.left)(courier), couriers: state.couriers + 1, numbers: state.key ? [...state.numbers, state.key] : state.numbers,
        homes: state.homes.map((n, h) => n + +(h === order - 1)) });
      set(v, { replies: state.replies + 1 });
      send(false, w.reply(courier), kind === 'dispatch' ? w.going(courier) : w.already(courier));
    } else if (kind === 'lost-reply') {
      lose();
      set(v, { lostReplies: state.lostReplies + 1 });
    } else if (kind === 'reply') {
      v += pace.flight;
      set(v, { shop: w.knows, known: [...state.known, courier], missed: state.missed.filter(c => c !== courier) });
      message!.end = v + pace.gap;
    } else if (kind === 'timeout') {
      v = Math.max(v, sent + pace.timeout);
      set(v, { shop: w.silent, missed: state.homes[order - 1] ? [...state.missed, courier] : state.missed });
      v += pace.pause;
    } else set(v, { unanswered: state.unanswered + 1 });
    if (next?.[1] !== order) {
      set(v, { done: state.done.map((d, h) => d || h === order - 1) });
      v += pace.gap;
    }
  }
  return { length: v + 100, messages, states };
}

/** All the orders of the run, one after another. */
export function whole(run: Run, w: Words): Scene {
  const scene = play(run, w, 0, run.events.length, LIVE), last = scene.states.at(-1)!;
  for (const m of scene.messages) m.end = Math.min(m.end, scene.length - 1);
  scene.states.push({ ...last, at: scene.length, house: 0, shop: w.done, desk: '', key: undefined });
  return scene;
}

/** Two orders from the same recording: one whose reply was lost and one whose request was. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, w: Words, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const { events, key, retry } = run;
  const order = (kind: Kind) => events.find(e => e[2] === kind)![1];
  const A = order('lost-reply'), B = order('lost-request');
  const start = (o: number) => events.findIndex(e => e[1] === o);
  const end = (o: number) => events.findLastIndex(e => e[1] === o) + 1;
  const [a, b] = [start(A), start(B)];
  const courier = events[a + 1][3];
  const [n1, n2] = events.filter(e => e[1] === A && e[2] === 'send').map(e => e[3]);
  const steps: Step[] = [];
  const step = (house: number, text: string, from: number, to: number, pace = SLOW) => {
    const scene = play(run, w, from, to, pace);
    scene.messages.at(-1)!.end = Infinity;
    steps.push({ title: t(`House ${house}`, `Дом ${house}`), text: text.replace(/([a-zа-я]) (\d)/g, '$1\u00a0$2'), scene: { ...scene, focus: [house] } });
  };

  // Up to the timeout: the shop has heard nothing.
  if (!brief) step(A, key === 'none'
    ? t(`The shop requests a courier for house ${A}. The request arrives and courier ${courier} leaves. But the reply is lost, so the shop does not know about it.`, `Магазин вызывает курьера в дом ${A}. Заявка дошла, и курьер ${courier} выехал. Но ответ потерялся, и магазин об этом не знает.`)
    : t(`${key === 'order' ? 'The request for order' : 'Request'} ${n1} arrives. The service puts the number on its list and sends courier ${courier}. But the reply is lost, so the shop does not know about it.`,
      `Дошла заявка ${key === 'order' ? 'на заказ ' : ''}${n1}. Служба записала номер и отправила курьера ${courier}. Но ответ потерялся, и магазин об этом не знает.`), a, a + 4);
  if (!retry) {
    step(B, t('Here the request itself is lost. The service has not heard of this order, and nobody goes to the house.', 'Здесь потерялась сама заявка. Служба о заказе не слышала, и в этот дом никто не едет.'), b, end(B));
    const scene = play(run, w, end(B) - 1, end(B), SLOW);
    steps.push({ title: t('What the shop sees', 'Что видит магазин'),
      text: t(`For houses ${A} and ${B} the shop sees the same thing: no reply. A courier is on the way to house ${A} and nobody is going to house ${B}, but the shop cannot tell these cases apart.`,
        `По домам ${A} и ${B} магазин видит одно и то же: ответа нет. В дом ${A} курьер едет, в дом ${B} нет, но отличить эти случаи магазин не может.`),
      scene: { ...scene, messages: [], focus: [A, B], shopView: [A, B].map(h => `${w.house(h)}: ${w.silent}`) } });
    return steps;
  }
  const already = !brief ? '' : key === 'none' ? t(`Courier ${courier} has left, but the reply is lost. `, `Курьер ${courier} уже выехал, но ответ потерялся. `)
    : t(`Courier ${courier} has left for ${key === 'order' ? 'order' : 'request'} ${n1}, but the reply is lost. `, `По ${key === 'order' ? 'заказу' : 'заявке'} ${n1} курьер ${courier} уже выехал, но ответ потерялся. `);
  const again = a + 4, answer = again + 1;
  if (key === 'none') step(A, already + t(`The shop sends the request again. It has only the address, so the service cannot tell it is a retry, and courier ${events[answer][3]} leaves too.`,
    `Магазин шлёт заявку ещё раз. В ней только адрес, повтор по нему не узнать, и выезжает ещё и курьер ${events[answer][3]}.`), again, end(A));
  else if (key === 'attempt') {
    step(A, already + t(`The shop sends the request again, now with number ${n2}. The service looks at its list: ${n1} is there, ${n2} is not.`,
      `Магазин шлёт заявку ещё раз, уже с номером ${n2}. Служба смотрит в список: ${n1} там есть, а ${n2} нет.`), again, answer);
    step(A, t(`To the service, a new number means a new order, so courier ${events[answer][3]} leaves for the same house. The address does not help: one house may really be expecting two packages.`,
      `Для службы новый номер — это новый заказ, и в тот же дом выезжает курьер ${events[answer][3]}. По адресу повтор не узнать: в один дом могут ехать и две разные посылки.`), answer, end(A));
  } else {
    step(A, already + t(`The shop sends the request again. The order number is still ${n1}, and the service finds it on its list.`, `Магазин шлёт заявку ещё раз. Номер заказа прежний, ${n1}, и служба находит его в своём списке.`), again, answer);
    step(A, t(`The service does not send a second courier. It replies that courier ${courier} has already left, and now the shop knows it too.`, `Второго курьера служба не отправляет, а отвечает, что курьер ${courier} уже едет. Теперь об этом знает и магазин.`), answer, end(A));
  }
  if (key !== 'attempt') {
    const n = events[b][3];
    step(B, key === 'none'
      ? t('Here the request itself was lost, and the retry helps: without it nobody would come. But the shop cannot know in advance which case it is.', 'Здесь потерялась сама заявка, и повтор помог: без него никто бы не приехал. Но магазин заранее не знает, какой это случай.')
      : t(`Here the request itself was lost, so order number ${n} is not on the list yet. The retry brings it, and one courier leaves.`, `Здесь потерялась сама заявка, и номера заказа ${n} в списке ещё нет. Он приходит с повтором, и выезжает один курьер.`),
    b, end(B), { ...SLOW, flight: 650, timeout: 1700, work: 300 });
  }
  return steps;
}
