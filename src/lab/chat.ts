/** Turns the recorded chat into scenes: messages between two phones and the server, and what each of them shows. */
import data from '../../labs/chat-delivery/flow/lab.json';

export interface Setup { number: boolean; ask: boolean }
type Kind = 'on' | 'off' | 'send' | 'save' | 'known' | 'nobody' | 'show' | 'late' | 'reply' | 'lost' | 'timeout' | 'ask';
type Event = [t: number, kind: Kind, message: number, value?: number];
export interface Run extends Setup { lang: string; copies: number; missing: number; requests: number; rows: number; ms: number; events: Event[] }
/** Columns: your phone, the server, the friend's phone. A lost reply stops halfway. */
export interface Flight { a: number; b: number; end: number; from: number; to: number; slot: number; kind: 'message' | 'reply' | 'ask'; text: string; lost?: boolean }
/** Every sending has a line of its own that goes through all three columns, so a repeated message stands next to the first one. */
export interface Line { message: number; again: boolean; mine: '' | 'wait' | 'silent' | 'ok'; server: '' | 'saved' | 'known';
  friend: '' | 'shown' | 'copy' | 'held' | 'missed' | 'late'; lost: boolean }
export interface State { at: number; lines: Line[]; me: string; server: string; friend: string; online: boolean; requests: number }
export interface Scene { length: number; tail?: number; flights: Flight[]; states: State[]; focus?: number[];
  /** Only what the sender can see. */
  mine?: boolean }
export interface Step { title: string; text: string; scene: Scene }

export const RECORDED = data.recorded;
export const LINES = 7;
const NUMBERS = data.numbers;
export const TOTAL = NUMBERS.length;
const runs = data.runs as unknown as Run[];
export const find = (s: Setup, ru: boolean) => runs.find(r => r.number === s.number && r.ask === s.ask && r.lang === (ru ? 'ru' : 'en'))!;
export const text = (message: number, ru: boolean) => data.texts[ru ? 'ru' : 'en'][message - 1];
export const number = (message: number) => NUMBERS[message - 1];
/** The message whose reply gets lost. */
export const REPEATED = runs[0].events.find(e => e[1] === 'lost')![2];
export const MISSED = [...new Set(runs[0].events.filter(e => e[1] === 'nobody').map(e => e[2]))];

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    number: (yes: boolean) => yes ? t('Text and message number', 'Текст и номер сообщения') : t('Text only', 'Только текст'),
    ask: (yes: boolean) => yes ? t('Asks what it missed', 'Спрашивает, что пропустил') : t('Waits for new messages', 'Ждёт новых сообщений'),
    short: (s: Setup) => `${s.number ? t('text and number', 'текст и номер') : t('text only', 'только текст')}, ${s.ask ? t('asks what it missed', 'спрашивает, что пропустил') : t('waits for new messages', 'ждёт новых сообщений')}`,
    quote: (message: number) => t(`“${text(message, ru)}”`, `«${text(message, ru)}»`),
    hash: (message: number) => t(`#${number(message)}`, `№ ${number(message)}`),
    start: { title: t('What will your friend see?', 'Что увидит друг?'), button: t('Send the messages', 'Отправить сообщения'),
      text: t('Send all six, then change the settings one by one and compare', 'Отправьте все шесть, потом меняйте настройки по одной и сравнивайте') },
    ready: t('6 messages', '6 сообщений'),
    waits: t('waiting…', 'ждёт ответа'),
    silent: t('no reply', 'ответа нет'),
    again: t('sends again', 'шлёт ещё раз'),
    got: t('got a reply', 'ответ пришёл'),
    done: t('all sent', 'всё отправлено'),
    saved: t('saved it', 'сохранил'),
    known: t('already has it', 'уже есть'),
    nobody: t('friend is offline', 'друг не в сети'),
    looks: t('checks its log', 'ищет'),
    online: t('online', 'в сети'),
    offline: t('offline', 'нет сети'),
    question: (message: number) => t(`Anything after “${text(message, ru)}”?`, `Что было после «${text(message, ru)}»?`),
  };
}
type Words = ReturnType<typeof words>;

/** What happens to a message, as list items; steps the previous setup did not have are marked. */
export function path({ number: numbered, ask }: Setup, ru: boolean, before: Setup = { number: numbered, ask }) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const steps = (s: Setup): string[][] => [
    s.number ? [t('Your phone sends the text and a number. No reply for 0.5\u00a0s: it sends both again', 'Ваш телефон шлёт текст и номер. Нет ответа 0,5\u00a0с — ещё раз с тем же номером'), `${t('#', '№ ')}${number(REPEATED)} · ${text(REPEATED, ru)}`]
      : [t('Your phone sends the text. No reply for 0.5\u00a0s: it sends the text again', 'Ваш телефон шлёт текст. Нет ответа 0,5\u00a0с — ещё раз')],
    [s.number ? t('The server saves the message if it does not have this number yet, and passes it on', 'Сервер сохраняет сообщение, если такого номера у него ещё нет, и передаёт другу')
      : t('The server saves everything and passes it on', 'Сервер сохраняет всё и передаёт другу')],
    s.ask ? [t('Your friend is back online: their phone asks for everything after the last message it has', 'Друг снова в сети: его телефон спрашивает всё, что было после последнего полученного')]
      : [t('Your friend is back online: their phone waits for new messages', 'Друг снова в сети: его телефон ждёт новых сообщений')],
  ];
  const old = steps(before).map(x => x[0]);
  return steps({ number: numbered, ask }).map(([line, code]) => `<li class="${old.includes(line) ? '' : 'new'}">${line}${code ? `<code>${code}</code>` : ''}</li>`).join('');
}

interface Pace { flight: number; work: number; timeout: number; pause: number; gap: number }
const LIVE: Pace = { flight: 330, work: 90, timeout: 1250, pause: 260, gap: 170 };
const SLOW: Pace = { flight: 950, work: 420, timeout: 3000, pause: 350, gap: 350 };

/**
 * Plays the recorded events from one index to another; everything before them has already happened.
 * On one computer a message arrives at once, so flights get a visible time, and the timeout grows with them.
 */
function play(run: Run, w: Words, ru: boolean, from: number, to: number, pace: Pace): Scene {
  let state: State = { at: 0, lines: [], me: w.ready, server: '', friend: w.online, online: true, requests: 0 };
  let changes: { at: number; make: (s: State) => Partial<State> }[] = [], flights: Flight[] = [];
  let v = 0, sent = 0, attempts = 0, shown = 0;
  const rows = new Map<number, number>(), first = new Map<number, number>(), seen = new Set<number>();
  const set = (at: number, make: (s: State) => Partial<State>) => changes.push({ at, make });
  const line = (slot: number, part: Partial<Line>) => (s: State) => ({ lines: s.lines.map((l, i) => i === slot ? { ...l, ...part } : l) });
  const fly = (a: number, start: number, end: number, slot: number, kind: Flight['kind'], label: string) => {
    const flight: Flight = { a, b: a + pace.flight, end: a + pace.flight, from: start, to: end, slot, kind, text: label };
    flights.push(flight);
    return flight;
  };
  /** The server passes a message on and replies at once, so the changes come out of order. */
  const settle = () => {
    const states = [state];
    // Stable: changes of the same moment stay in the recorded order.
    for (const { at, make } of changes.sort((a, b) => a.at - b.at)) states.push(state = { ...state, ...make(state), at });
    changes = [];
    return states;
  };
  for (let i = 0; i < to; i++) {
    if (i === from) {
      settle();
      state = { ...state, at: 0 };
      flights = [];
      v = shown = 0;
    }
    const [, kind, message, value] = run.events[i], slot = attempts - 1;
    if (kind === 'on') {
      if (i) v += pace.gap;
      set(v, () => ({ online: true, friend: w.online, server: '' }));
      if (i) v += pace.gap;
      // What the server kept is lost to the friend only when the phone is back and does not ask for it.
      if (!run.ask) set(v, s => ({ lines: s.lines.map(l => l.friend === 'held' ? { ...l, friend: 'missed' as const } : l) }));
    } else if (kind === 'off') {
      v = Math.max(v, shown) + pace.gap;
      set(v, () => ({ online: false, friend: w.offline }));
      v += pace.gap;
    } else if (kind === 'send') {
      const again = first.has(message);
      v = Math.max(v, shown) + (again ? 0 : pace.gap);
      if (!again) first.set(message, attempts);
      set(v, s => ({ lines: [...s.lines, { message, again, mine: again ? '' : 'wait', server: '', friend: '', lost: false }], me: again ? w.again : w.waits, server: '', requests: s.requests + 1 }));
      fly(v, 0, 1, attempts++, 'message', (run.number ? number(message) + ' ' : '') + text(message, ru));
      sent = v;
      v += pace.flight;
    } else if (kind === 'save') {
      rows.set(value!, slot);
      set(v, s => ({ ...line(slot, { server: 'saved' })(s), server: w.saved }));
      v += pace.work;
    } else if (kind === 'known') {
      set(v, s => ({ ...line(slot, { server: 'known' })(s), server: w.known }));
      v += pace.work;
    } else if (kind === 'nobody') {
      set(v - pace.work / 2, s => ({ ...line(slot, { friend: 'held' })(s), server: w.nobody }));
    } else if (kind === 'show' || kind === 'late') {
      const at = rows.get(value!)!, how = seen.has(message) ? 'copy' : kind === 'late' ? 'late' : 'shown';
      seen.add(message);
      shown = fly(v, 1, 2, at, 'message', text(message, ru)).b;
      set(shown, line(at, { friend: how }));
      if (kind === 'late') v = shown;
    } else if (kind === 'reply') {
      fly(v, 1, 0, slot, 'reply', '✓');
      v += pace.flight;
      set(v, s => ({ ...line(first.get(message)!, { mine: 'ok' })(s), me: w.got }));
    } else if (kind === 'lost') {
      const flight = fly(v, 1, 0, slot, 'reply', '✓');
      flight.lost = true;
      v = flight.b = flight.end = v + pace.flight * .5;
      set(v, line(slot, { lost: true }));
    } else if (kind === 'timeout') {
      v = Math.max(v, shown, sent + pace.timeout);
      set(v, s => ({ ...line(slot, { mine: 'silent' })(s), me: w.silent }));
      v += pace.pause;
    } else {
      const flight = fly(v, 2, 1, attempts, 'ask', w.question(message));
      flight.b = flight.end = v + pace.flight * 1.6;
      set(v, s => ({ requests: s.requests + 1 }));
      v = flight.b;
      set(v, () => ({ server: w.looks }));
      v += pace.work;
    }
  }
  const length = Math.max(v, shown) + 100;
  return { length, flights, states: settle() };
}

/** The whole chat, message after message. */
export function whole(run: Run, w: Words, ru: boolean): Scene {
  const scene = play(run, w, ru, 0, run.events.length, LIVE), last = scene.states.at(-1)!;
  scene.states.push({ ...last, at: scene.length, me: w.done, server: '' });
  return scene;
}

/** The repeated message and the ones that found the friend offline. A part the reader has already seen is shortened or skipped. */
export function walk(run: Run, ru: boolean, w: Words, known = false, seenNumber = false, seenAsk = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const { events } = run, twice = w.quote(REPEATED), [m1, m2] = MISSED.map(w.quote), fresh = w.quote(TOTAL), n = number(REPEATED);
  const index = (kind: Kind, message?: number) => events.findIndex(e => e[1] === kind && (message === undefined || e[2] === message));
  const last = (kind: Kind, message?: number) => events.findLastIndex(e => e[1] === kind && (message === undefined || e[2] === message));
  const slots = (...messages: number[]) => messages.map(m => m > REPEATED ? m : m - 1);
  const steps: Step[] = [];
  const step = (title: string, body: string, from: number, to: number, focus: number[]) => steps.push({ title, text: body, scene: { ...play(run, w, ru, from, to, SLOW), focus } });

  /** Neither half or both of them are new: show both, the second time without their beginnings. */
  const both = seenNumber === seenAsk, brief = known && both;

  if (both || !seenNumber) {
    const pair = [REPEATED - 1, REPEATED];
    if (!brief) step(twice, run.number
      ? t(`${known ? 'Now a' : 'A'} random number, ${n}, goes with the text, and the server writes it down. Your friend has the message, but the server’s reply does not reach your phone.`,
        `${known ? 'Теперь с' : 'С'} текстом идёт случайный номер ${n}, и сервер его записал. Сообщение уже у друга, но ответ сервера до вашего телефона не дошёл.`)
      : t('The server saved the message and passed it on to your friend. But the server’s reply did not reach your phone, so there is no check mark.',
        'Сервер сохранил сообщение и передал другу. Но ответ сервера до вашего телефона не дошёл, и галочки нет.'), index('send', REPEATED), index('timeout') + 1, pair);
    const why = brief ? t('The reply got lost again, so your phone sends the message once more', 'Ответ снова потерялся, и телефон шлёт сообщение ещё раз') : t('Your phone does not know that the message arrived, so it sends it again', 'Телефон не знает, что сообщение дошло, и шлёт его ещё раз');
    step(twice, run.number
      ? t(`${why}, with the same number ${n}. The server finds this number, does not save the message again and only replies. Now you have your check mark.`,
        `${why} с тем же номером ${n}. Сервер находит этот номер у себя, второй раз не сохраняет и только отвечает. Теперь у вас есть галочка.`)
      : t(`${why}. The server sees only the text, and people do write the same thing twice. So it saves one more message, and your friend gets a second copy.`,
        `${why}. Сервер видит только текст, а одно и то же можно написать и нарочно. Он сохраняет ещё одно сообщение, и у друга две копии.`), last('send', REPEATED), last('reply', REPEATED) + 1, pair);
  }
  if (both || !seenAsk) {
    const gone = t('Your friend is offline', 'Друг без сети'), back = t('Your friend is back', 'Друг снова в сети');
    const missed = slots(...MISSED), all = slots(...MISSED, TOTAL), on = last('on'), end = events.length;
    if (!known) step(gone, t(`The server saves ${m1} and ${m2}, but there is nobody to pass them on to. You still see check marks: they only mean “the server has saved it”.`,
      `Сервер сохраняет ${m1} и ${m2}, но передать их некому. А у вас на обоих появятся галочки: они значат только «сервер сохранил».`), index('off'), last('reply', MISSED.at(-1)) + 1, missed);
    const after = events[last('ask')]?.[2];
    // The text names the last message the friend had, so that row stays bright too.
    const had = after === undefined ? [] : slots(after);
    if (run.ask && !known) step(back, t(`Their phone asks the server what came after ${w.quote(after)}, the last message it has. The server sends both missed messages in order, and then the new one arrives.`,
      `Его телефон спрашивает сервер, что было после ${w.quote(after)}: это последнее, что он получил. Сервер передаёт оба пропущенных по порядку, а потом приходит новое.`), on, end, [...had, ...all]);
    else if (run.ask) {
      step(back, t(`Two messages are waiting on the server. The phone remembers that the last one it got was ${w.quote(after)}, and asks what came after it.`,
        `На сервере лежат два сообщения. Телефон помнит, что последним получил ${w.quote(after)}, и спрашивает, что было после него.`), on, index('ask') + 1, [...had, ...missed]);
      step(back, t(`The server finds ${m1} and ${m2} in its log and sends them in order. The new message arrives as usual.`,
        `Сервер находит у себя ${m1} и ${m2} и передаёт их по порядку. Новое сообщение приходит как обычно.`), index('ask') + 1, end, all);
    } else {
      step(back, t(`Their phone waits for new messages and gets ${fresh}. Nobody tells it about the two it missed, although the server has them.`,
        `Его телефон ждёт новых сообщений и получает ${fresh}. О двух пропущенных ему никто не говорит, хотя они лежат на сервере.`), on, end, all);
      if (known) steps.push({ title: t('What you see', 'Что видите вы'), text: t('You have check marks on all six messages. They mean that the server has saved them. Your phone does not show that two of them never reached your friend.',
        'На всех шести сообщениях галочки. Они значат, что сервер их сохранил. Что два из них до друга не дошли, ваш телефон не показывает.'),
        scene: { ...play(run, w, ru, end - 1, end, SLOW), flights: [], mine: true } });
    }
  }
  return steps;
}
