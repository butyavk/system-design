/** Turns the recorded attack on a limited site into scenes: requests, gates, counters and the server over time. */
import data from '../../labs/rate-limiter/flow/lab.json';
import { fixed, glue } from './glue';

export type How = 'clock' | 'last' | 'reserve';
export type Where = 'own' | 'one';
export interface Setup { how: How; where: Where }
export type Who = 'person' | 'bot' | 'app';
type Measure = 'bot' | 'app' | 'errors' | 'slow' | 'slowest' | 'queue' | 'check';
/** All times are in milliseconds from the moment the clock moves to the next second. */
type Row = [who: Who, gate: number, came: number, took: number, status: 'ok' | 'limit' | 'full', at: number | null, start: number | null];
export interface Run extends Setup, Record<Measure, number> { spread: Record<Measure, [number, number]>; rows: Row[] }

/** One request; all times but `came` are times on the screen. */
export interface Ask {
  who: Who; gate: number; came: number; passed: boolean; refused: boolean; slow: boolean;
  sent: number; decided: number; at: number; start: number; done: number; end: number;
}
export type Place = Who | 'counter' | 'server' | number;
export interface Message { who: Who; from: Place; to: Place; a: number; b: number; end: number; no?: boolean; label?: string; /** Refused by the server, not by the limit. */ full?: boolean }
export interface Scene {
  length: number; asks: Ask[]; messages: Message[];
  /** When the clock moves to the next second. */
  second: number;
  clock: (v: number) => number;
}
export interface Step { title: string; text: string; scene: Scene }

export const { recorded: RECORDED, limit: LIMIT, reserve: RESERVE, gates: GATES, slots: SLOTS, places: PLACES, page: PAGE, slow: SLOW } = data;
export const runs = data.runs as unknown as Run[];
export const find = (s: Setup) => runs.find(r => r.how === s.how && r.where === s.where)!;
const all = (who: Who) => runs[0].rows.filter(r => r[0] === who);
export const PEOPLE = all('person').length;
export const BOT = all('bot').length;
export const APP = all('app').length;
export const LAUNCH = all('app')[0][2];
export const FROM = runs[0].rows[0][2];
/** Nobody comes after this moment. The counters are shown as they were then: later they only run out or refill. */
export const END = 900;
/** When the bot sends its two packs. */
export const PACKS = [...new Set(all('bot').map(r => r[2] < 0))].map(early => all('bot').find(r => r[2] < 0 === early)![2]);
const isSlow = (r: Row) => r[4] === 'ok' && r[3] > SLOW;
/** People who waited long because of the bot and because of the app's launch. */
export const slowed = (run: Run) => [true, false].map(bot => run.rows.filter(r => r[0] === 'person' && isSlow(r) && r[2] < LAUNCH - 50 === bot).length);
export const passed = (run: Run, who: Who, early?: boolean) => run.rows.filter(r => r[0] === who && r[4] !== 'limit' && (early === undefined || r[2] < 0 === early)).length;

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    how: { clock: t('Within each second on the clock', 'В каждой секунде на часах'), last: t('Over the last second', 'За последнюю секунду'),
      reserve: t('From a reserve that refills', 'Из запаса, который пополняется') } as Record<How, string>,
    where: { own: t('Each gate has its own', 'У каждого входа свой'), one: t('One for all gates', 'Один на все входы') } as Record<Where, string>,
    start: { title: t('Will the limit stop the bot?', 'Остановит ли лимит бота?'), button: t('Start the bot', 'Запустить бота'),
      text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке') },
  };
}

/** What a gate does with one request, as list items; steps the previous way did not have are marked. */
export function path({ how, where }: Setup, ru: boolean, before: Setup = { how, where }) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const steps = (s: Setup) => [
    s.where === 'own' ? [t('Look at this gate’s own counter', 'Посмотреть в свой счётчик')] : [t('Ask the shared counter and wait for the answer', 'Спросить общий счётчик и дождаться ответа')],
    ...{ clock: [[t('How many from this client in this second?', 'Сколько прошло от клиента в эту секунду?'), 'count[client, 10:00:01]'],
      [t(`Fewer than ${LIMIT}: let it in. Already ${LIMIT}: refuse`, `Меньше ${LIMIT}: пропустить. Уже ${LIMIT}: отказать`)]],
    last: [[t('How many from this client in the last second, up to this moment?', 'Сколько прошло от клиента за последнюю секунду, до этого момента?'), 'times[client] > now - 1s'],
      [t(`Fewer than ${LIMIT}: let it in. Already ${LIMIT}: refuse`, `Меньше ${LIMIT}: пропустить. Уже ${LIMIT}: отказать`)]],
    reserve: [[t(`How much does this client have in reserve? It holds up to ${RESERVE} and gains ${LIMIT} per second`, `Какой запас у этого клиента? В нём до ${RESERVE} запросов, и он растёт на ${LIMIT} в секунду`), 'reserve[client]'],
      [t('Something left: take one and let it in. Empty: refuse', 'Есть: взять один и пропустить. Пусто: отказать')]] }[s.how],
  ];
  const known = steps(before).map(x => x[0]);
  return steps({ how, where }).map(([text, code]) => `<li class="${known.includes(text) ? '' : 'new'}">${text}${code ? `<code>${code}</code>` : ''}</li>`).join('');
}

const never = Infinity;

function between(points: [number, number][]) {
  return (x: number) => {
    const i = points.findIndex(p => p[0] >= x);
    if (i < 1) return points.at(i)![1];
    const [[x0, t0], [x1, t1]] = [points[i - 1], points[i]];
    return x1 === x0 ? t1 : t0 + (t1 - t0) * (x - x0) / (x1 - x0);
  };
}

/**
 * The whole attack, slowed down, most of all around the new second and the launch of the app.
 * In the recording a message takes about a millisecond. On the screen its way is stretched, so everything
 * behind a gate is shown later by the same delay.
 */
export function attack(run: Run): Scene {
  const leg = 280, spread = 260, begin = 200;
  const pace: [until: number, times: number][] = [[PACKS[0] - 40, 2.6], [PACKS[1] + 40, 15], [LAUNCH - 20, 4], [LAUNCH + 50, 12], [2000, 4.5]];
  const points: [number, number][] = [[0, FROM], [begin, FROM]];
  for (const [until, times] of pace) points.push([points.at(-1)![0] + (until - points.at(-1)![1]) * times, until]);
  const v = between(points.slice(1).map(([a, b]) => [b, a])), one = run.where === 'one';
  const time = between([...points, [1e6, 2000]]);
  const messages: Message[] = [], delay = (one ? 4 : 2) * leg + spread;
  const send = (who: Who, from: Place, to: Place, a: number, no?: boolean, full?: boolean) => { messages.push({ who, from, to, a, b: a + leg, end: a + leg, no, full }); return a + leg; };
  // Requests of one burst reach the counter one after another, so the ones it let in go before the ones it turned away.
  const turn = new Map<Run['rows'][number], number>();
  for (const [who, early] of [['bot', true], ['bot', false], ['app', false]] as const) {
    const burst = run.rows.filter(r => r[0] === who && r[2] < 0 === early);
    [...burst.filter(r => r[4] !== 'limit'), ...burst.filter(r => r[4] === 'limit')].forEach((r, i) => turn.set(r, i / burst.length));
  }
  const asks = run.rows.map((row): Ask => {
    const [who, gate, came, took, status, at, start] = row, place = turn.get(row) ?? 1;
    const sent = v(came) + place * spread, reached = send(who, who, gate, sent), decided = one ? send(who, gate, 'counter', reached) : reached;
    const ask = { who, gate, came, passed: status !== 'limit', refused: status === 'full', slow: false, sent, decided, at: never, start: never, done: never, end: never };
    if (one) send(who, 'counter', gate, decided, status === 'limit');
    if (status === 'limit') return { ...ask, end: send(who, gate, who, decided + (one ? leg : 0), true) };
    const arrived = v(at!) + delay;
    send(who, gate, 'server', arrived - leg);
    if (status === 'full') return { ...ask, at: arrived, end: send(who, gate, who, send(who, 'server', gate, arrived, true, true), true, true) };
    const done = v(start! + PAGE) + delay;
    return { ...ask, slow: took > SLOW, at: arrived, start: v(start!) + delay, done, end: done + leg };
  });
  return { length: Math.max(...asks.map(a => a.end)) + 300, asks, messages, second: v(0), clock: x => Math.min(END, time(x)) };
}

/** The recorded state at one moment: everything that has already happened, nothing on the way. */
function moment(run: Run, t: number): Scene {
  const past = (x: number | null) => x !== null && x <= t ? -1 : never;
  return { length: 0, messages: [], second: past(0), clock: () => t, asks: run.rows.map(([who, gate, came, took, status, at, start]) => ({
    who, gate, came, passed: status !== 'limit', refused: status === 'full', slow: took > SLOW && status === 'ok', sent: past(came), decided: past(came + (status === 'limit' ? took : 0)),
    at: past(at), start: past(start), done: past(start === null ? null : start + PAGE), end: past(came + took) })) };
}

/** What a client still has at a gate, or at all of them: requests let through or, with a reserve, requests left. */
export function count(scene: Scene, { how }: Setup, who: Who, v: number, gate?: number) {
  const mine = scene.asks.filter(a => a.who === who && a.passed && a.decided <= v && (gate === undefined || a.gate === gate));
  if (how === 'clock') return mine.filter(a => a.came < 0 === v < scene.second).length;
  if (how === 'last') return mine.length;
  let left = RESERVE, before = -Infinity;
  const refill = (t: number) => { left = Math.min(RESERVE, left + (t - before) * LIMIT / 1000); before = t; };
  for (const { came } of mine) { refill(came); left -= 1; }
  if (mine.length) refill(Math.max(before, Math.min(END, scene.clock(v))));
  return Math.max(0, Math.floor(left + 1e-6));
}

/** The same recording step by step, one wave of messages at a time. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const F = 900, steps: Step[] = [], one = run.where === 'one', { how } = run, pack = BOT / 2;
  const sec = (ms: number, digits: number) => fixed(ms, digits).replace('.', ru ? ',' : '.');
  const step = (title: string, text: string, scene: Scene) => { steps.push({ title, text: glue(text), scene }); };
  const fly = (s: Scene, who: Who, from: Place, to: Place, a: number, label: string, no = false) => s.messages.push({ who, from, to, a, b: a + F, end: a + F, no, label });
  /** A pack goes through the gates; everything else that happened meanwhile is shown when it reaches the server. */
  const wave = (who: 'bot' | 'app', early: boolean) => {
    const rows = run.rows.filter(r => r[0] === who && r[2] < 0 === early), came = rows[0][2], last = Math.max(came + 8, ...rows.flatMap(r => r[5] ?? []));
    const s = moment(run, came - 1), after = moment(run, last + 1), decided = one ? 2 * F : F, inside = decided + (one ? 2 * F : F);
    s.asks.forEach((a, i) => {
      const b = after.asks[i], mine = a.who === who && a.came < 0 === early;
      if (mine) Object.assign(a, { sent: 0, decided, at: a.passed ? inside : never });
      else if (a.sent > 0 && b.sent < 0) Object.assign(a, { sent: inside, decided: inside });
      for (const key of ['at', 'start', 'done', 'end'] as const) if (a[key] > 0 && b[key] < 0) a[key] = Math.max(a[key] === never ? 0 : a[key], inside);
      if (mine && a.refused) a.end = inside;
    });
    s.clock = between([[0, came], [decided, came], [inside, last], [1e6, last]]);
    for (let g = 0; g < GATES; g++) {
      const sent = rows.filter(r => r[1] === g).length, ok = rows.filter(r => r[1] === g && r[4] !== 'limit').length;
      fly(s, who, who, g, 0, String(sent));
      if (one) {
        fly(s, who, g, 'counter', F, `${sent}?`);
        fly(s, who, 'counter', g, 2 * F, ok ? `✓${ok}${ok < sent ? ` ✕${sent - ok}` : ''}` : `✕${sent}`, !ok);
      }
      if (ok) fly(s, who, g, 'server', decided + (one ? F : 0), String(ok));
    }
    s.length = inside + 500;
    if (who === 'app') {
      // The app needs answers, so its step goes on until the last of them is back.
      const until = Math.max(...rows.map(r => r[2] + r[3])), whole = moment(run, until), shown = between([[last, inside], [until, inside + 2 * F]]);
      s.asks.forEach((a, i) => {
        const [, , came, took, status, at, start] = run.rows[i], real = { sent: came, decided: came, at, start, done: start === null ? null : start + PAGE, end: came + took };
        if (status === 'limit' && a.who === 'app') return;
        for (const key of ['sent', 'decided', 'at', 'start', 'done', 'end'] as const) if (a[key] === never && whole.asks[i][key] < 0) a[key] = Math.max(inside, shown(real[key]!));
        if (a.who === 'app') a.end = inside + 2 * F;
      });
      for (let g = 0; g < GATES; g++) {
        const ok = rows.filter(r => r[1] === g && r[4] === 'ok').length;
        if (!ok) continue;
        fly(s, who, 'server', g, inside, `✓${ok}`);
        fly(s, who, g, who, inside + F, `✓${ok}`);
      }
      s.clock = between([[0, came], [decided, came], [inside, last], [inside + 2 * F, until], [1e6, until]]);
      s.length = inside + 2 * F + 300;
    }
    return s;
  };
  const early = t(`${sec(-PACKS[0], 2)} s before the new second`, `За ${sec(-PACKS[0], 2)} с до новой секунды`), later = t(`${sec(PACKS[1] - PACKS[0], 1)} s after the first burst`, `Через ${sec(PACKS[1] - PACKS[0], 1)} с после первой пачки`);
  const first = passed(run, 'bot', true), second = passed(run, 'bot', false), [byBot, byApp] = slowed(run);
  const people = (n: number) => t(n === 1 ? 'person' : 'people', plural(n, 'человек', 'человека', 'человек'));
  const wait = sec(SLOW, 2);

  if (!one) {
    const each = pack / GATES;
    const opening = wave('bot', true), refused = opening.asks.filter(a => a.refused && a.at <= opening.length), full = refused.length, human = refused.filter(a => a.who === 'person').length;
    if (!brief) step(early, {
      clock: t(`The bot sends ${pack} requests, ${each} to each gate. Every gate sees only its own ${each}, and the limit is ${LIMIT}. They let all of them in.`,
        `Бот шлёт ${pack} запроса, по ${each} на каждый вход. Вход видит только свои ${each} при лимите ${LIMIT} и пропускает их все.`),
      last: t(`The bot sends ${pack} requests, ${each} to each gate. Every gate counts only its own ${each}, and the limit is ${LIMIT}. All ${pack} get through.`,
        `Бот шлёт ${pack} запроса, по ${each} на каждый вход. Вход считает только свои ${each} при лимите ${LIMIT}. Проходят все ${pack}.`),
      reserve: t(`Every gate keeps its own reserve of ${RESERVE} requests for the bot. The bot sends ${pack}, ${each} to each gate, and there is plenty for all of them.`,
        `У каждого входа свой запас для бота, ${RESERVE} запросов. Бот шлёт ${pack}, по ${each} на вход, и запаса хватает на все.`),
    }[how] + t(` The server has already refused ${full} requests${human ? `, including ${human === 1 ? 'one from a person' : `${human} from people`}` : ''}.`, ` Сервер уже отклонил ${full} ${plural(full, 'запрос', 'запроса', 'запросов')}${human ? `, включая ${human === 1 ? 'один от человека' : `${human} от людей`}` : ''}.`), opening);
    step(how === 'clock' ? t('The new second has begun', 'Началась новая секунда') : later, {
      clock: t(`Every gate starts from zero, and together they let in ${pack} more requests. The server has no room for so many and turns away even more.`, `Входы начинают счёт с нуля и вместе пропускают ещё ${pack} запроса. Столько мест у сервера нет, и отказов становится больше.`),
      last: t(`The bot sends ${pack} more. Over the last second every gate has seen ${each} + ${each} = ${2 * each}. That is exactly the limit, so all of them get through. No gate knows that there are ${BOT} in total.`,
        `Бот шлёт ещё ${pack}. За последнюю секунду каждый вход видит ${each} + ${each} = ${2 * each}. Это ровно лимит, и проходят все. А что всего их ${BOT}, не знает ни один вход.`),
      reserve: t(`The bot sends ${pack} more, and every gate still has enough. Four gates mean four reserves: ${GATES * RESERVE} requests instead of ${RESERVE}.`,
        `Бот шлёт ещё ${pack}, и на каждом входе запаса снова хватает. Четыре входа — это четыре запаса: ${GATES * RESERVE} запросов вместо ${RESERVE}.`),
    }[how], wave('bot', false));
    const [who] = run.rows.filter(r => r[0] === 'person' && r[4] === 'full' && r[2] > 0), lost = who ?? run.rows.find(r => r[0] === 'person' && r[4] === 'full')!;
    const s = moment(run, lost[5]! - 1), a = s.asks[run.rows.indexOf(lost)];
    Object.assign(a, { sent: 0, decided: F, at: 2 * F, end: 4 * F });
    s.messages = [];
    fly(s, 'person', 'person', lost[1], 0, '1');
    fly(s, 'person', lost[1], 'server', F, '1');
    fly(s, 'person', 'server', lost[1], 2 * F, t('no room', 'мест нет'), true);
    fly(s, 'person', lost[1], 'person', 3 * F, t('error', 'ошибка'), true);
    s.length = 4 * F + 400;
    step(t('A person comes', 'Приходит человек'), t(`The server works on ${SLOTS} requests, and ${PLACES} more can wait. There are no places left, and the bot has taken almost all of them, so this person gets an error.`,
      `Сервер выполняет ${SLOTS} запроса, ещё ${PLACES} могут ждать. Свободных мест нет, почти все занял бот, и человек получает ошибку.`), s);
    return steps;
  }

  if (how === 'reserve') {
    step(early, t(`The bot has been quiet, so its reserve is full: ${RESERVE} requests. It sends ${pack} at once. ${first} get through, and the reserve is empty.`,
      `Бот до сих пор молчал, и запас у него полный: ${RESERVE} запросов. Он шлёт ${pack} разом. Проходят ${first}, и запас пуст.`), wave('bot', true));
    step(later, t(`The reserve gains ${LIMIT} requests per second, so there is ${second} new one by now. It gets through, and the other ${pack - second} are refused.`,
      `Запас растёт на ${LIMIT} запросов в секунду, и пока в нём появился только ${second}. Он и проходит, остальные ${pack - second} получают отказ.`), wave('bot', false));
    step(t('The app starts', 'Запускается приложение'), t(`The app has a reserve of its own, also ${RESERVE}, enough for all its requests. But ${APP} at once make people wait too: ${byApp} more ${byApp === 1 ? 'is' : 'are'} about to wait longer than ${wait} s, ${byBot + byApp} in all.`,
      `У приложения свой запас, тоже ${RESERVE}, и его хватает на все запросы. Но и ${APP} запросов разом задерживают людей: ещё ${byApp} ${people(byApp)} ${plural(byApp, 'прождёт', 'прождут', 'прождут')} дольше ${wait} с, всего выйдет ${byBot + byApp}.`), wave('app', false));
    return steps;
  }

  if (!brief) step(early, t(`The bot sends ${pack} requests. The gates ask the shared counter about each one. It lets ${first} through and refuses the other ${pack - first}.`,
    `Бот шлёт ${pack} запроса. Входы спрашивают о каждом общий счётчик. Он пропускает ${first}, а остальным ${pack - first} отказывает.`), wave('bot', true));
  if (how === 'last') {
    step(t('The new second has begun', 'Началась новая секунда'), t(`The counter does not start from zero. It looks back one second from each request, and the first ${first} are still there. The whole second burst is refused.`,
      `Но счётчик не обнуляется: для каждого запроса он отсчитывает секунду назад. Первые ${first} всё ещё в ней, и вся вторая пачка получает отказ.`), wave('bot', false));
    step(t('The app starts', 'Запускается приложение'), t(`An honest app needs ${APP} answers at once. It has its own count, but the limit is the same: ${run.app} get through, ${APP - run.app} are refused.`,
      `Честному приложению нужны ${APP} ответов сразу. Счёт у него свой, но лимит тот же: ${run.app} проходят, ${APP - run.app} получают отказ.`), wave('app', false));
    return steps;
  }
  const zero = moment(run, PACKS[0] + 45);
  zero.second = F;
  zero.clock = between([[0, -25], [F, 0], [2 * F, 25], [1e6, 25]]);
  zero.length = 2 * F + 300;
  step(t('The new second has begun', 'Началась новая секунда'), t(`The counter goes by the seconds on the clock, so it starts from zero. It no longer remembers the ${first} requests that have just come through.`,
    `Счёт идёт по секундам на часах и начинается с нуля. О ${first} запросах, которые прошли только что, счётчик уже не помнит.`), zero);
  step(t(`${sec(PACKS[1], 2)} s later`, `Ещё через ${sec(PACKS[1], 2)} с`), t(`The bot sends its second burst, and ${second} more get through. That is ${first + second} in ${sec(PACKS[1] - PACKS[0], 1)} s, although each second on the clock has only its ${LIMIT}.`,
    `Бот шлёт вторую пачку, и проходят ещё ${second}. Всего ${first + second} за ${sec(PACKS[1] - PACKS[0], 1)} с, хотя в каждой секунде на часах ровно ${LIMIT}.`), wave('bot', false));
  return steps;
}
