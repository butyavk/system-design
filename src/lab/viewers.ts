/** Turns the recorded show with a node that goes off into scenes: who remembers which address, whose video stops, who asks whom. */
import data from '../../labs/video-premiere-cdn/flow/lab.json';
import { fixed, glue } from './glue';

export type Memory = 'long' | 'short';
export type Retry = 'same' | 'spare';
export interface Setup { memory: Memory; retry: Retry }
type Range = [min: number, max: number];
interface Person {
  came: number; first: number; end: number;
  /** Questions to the directory; `until` is when the player forgets the address. */
  asks: [sent: number, got: number, node: number, spare: number, until: number][];
  /** Requests for a piece of video; `left` is how much video the player still had. */
  gets: [sent: number, got: number, node: number, ok: number, left: number][];
  stops: [from: number, to: number][];
}
/** All times are in milliseconds from the start of the show. */
export interface Run extends Setup {
  /** Viewers whose video stopped, the longest pause, requests to the switched-off node, questions to the directory before that. */
  stopped: number; longest: number; knocks: number; last: number; asked: number;
  spread: Record<'stopped' | 'longest' | 'knocks' | 'last' | 'asked', Range>;
  people: Person[];
}
export type State = 'play' | 'stop' | 'again' | 'fine' | 'late';
/** Times in a scene are times on the screen. */
export interface Viewer { stays: [at: number, node: number, slot: number][]; states: [at: number, state: State][] }
export type Tone = 'question' | 'address' | 'request' | 'video' | 'silent';
/** To the directory (node 0) or to a node, from the row of the viewers who remember `row`. A silent node shows a cross instead of an answer. */
export interface Message { row: number; node: number; out: boolean; a: number; b: number; end: number; tone: Tone; label?: string }
export interface Scene {
  length: number; tail?: number;
  viewers: Viewer[]; messages: Message[];
  off: number; asked: number[]; knocks: number[];
  clock: (v: number) => number;
  focus?: number;
}
export interface Step { title: string; text: string; scene: Scene }

const runs = data.runs as unknown as Run[];
export const RECORDED = data.recorded;
export const OFF = data.off;
export const PEOPLE = runs[0].people.length;
export const SETS = data.others + 1;
const MEMORY = data.memory;
export const find = (s: Setup) => runs.find(r => r.memory === s.memory && r.retry === s.retry)!;
/** From here on everybody is watching. */
const START = Math.ceil(Math.max(...runs.flatMap(r => r.people.map(p => p.first))) / 500) * 500;
/** One way of a message in the recording. */
const WAY = 100;

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;
/** Keeps “servers 2 and 3” on one line. */
export const tie = (s: string) => s.replace(/((?:server|spare|узел|узл|запасной)\p{L}*) (?=\d)/giu, '$1\u00a0').replace(/(\d) (and|и) (?=\d)/g, '$1\u00a0$2\u00a0');

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    memory: { long: t('9 seconds', '9 секунд'), short: t('1.2 seconds', '1,2 секунды') } as Record<Memory, string>,
    retry: { same: t('asks it again', 'спрашивает его снова'), spare: t('tries a spare server', 'пробует запасной узел') } as Record<Retry, string>,
    start: { title: t('What happens when server 1 goes down?', 'Что будет, когда узел 1 выключится?'), button: t('Start the video', 'Включить видео'),
      text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке') },
  };
}

/** What a player does for the next piece of video, as list items; steps the previous way did not have are marked. */
export function path(s: Setup, ru: boolean, before: Setup = s) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const steps = ({ memory, retry }: Setup) => {
    const age = memory === 'long' ? t('9 s', '9 с') : t('1.2 s', '1,2 с');
    return [
      [retry === 'spare' ? t(`Address older than ${age}: get two addresses from the directory`, `Адрес старше ${age}: взять у справочной два адреса`)
        : t(`Address older than ${age}: ask the directory`, `Адрес старше ${age}: спросить справочную`), `DNS, TTL = ${memory === 'long' ? 9 : 1.2} s`],
      [t('Ask that server for the next 2 s of video', 'Попросить у узла следующие 2 с видео'), 'GET segment'],
      retry === 'spare' ? [t('No answer: ask the spare server right away', 'Нет ответа: сразу спросить запасной узел'), 'server = spare']
        : [t('No answer: wait a little and ask it again', 'Нет ответа: подождать и спросить снова'), 'sleep 0.3–0.9 s, retry'],
    ];
  };
  const known = steps(before).map(x => x[0]);
  return steps(s).map(([text, code]) => `<li class="${known.includes(text) ? '' : 'new'}">${tie(glue(text))}<code>${code}</code></li>`).join('');
}

const never = Infinity;
type Clock = (t: number) => number;

/** Which address every player remembers over time, with a place for its icon that does not jump when others leave. */
const places = new Map<Run, [at: number, node: number, slot: number][][]>();
function stays(run: Run) {
  if (places.has(run)) return places.get(run)!;
  const moves = run.people.flatMap((p, i) => [
    ...p.asks.map(([, got, node]) => ({ at: got, i, node })),
    ...p.gets.filter(g => !g[3]).map(g => ({ at: g[1], i, node: run.retry === 'spare' ? p.asks.findLast(a => a[1] <= g[0])![3] : g[2] })),
  ]).sort((a, b) => a.at - b.at || a.i - b.i);
  const result: [number, number, number][][] = run.people.map(() => []), taken = [1, 2, 3].map(() => new Set<number>());
  for (const { at, i, node } of moves) {
    const last = result[i].at(-1);
    if (last?.[1] === node) continue;
    if (last) taken[last[1] - 1].delete(last[2]);
    let slot = 0;
    while (taken[node - 1].has(slot)) slot++;
    taken[node - 1].add(slot);
    result[i].push([at, node, slot]);
  }
  places.set(run, result);
  return result;
}

/** The recording on the screen: `v` says when a recorded moment is shown. */
function picture(run: Run, v: Clock): Omit<Scene, 'length' | 'clock' | 'messages'> {
  return {
    viewers: run.people.map((p, i) => ({
      stays: stays(run)[i].map(([at, node, slot]) => [v(at), node, slot]),
      states: [[-1, 'play'], ...p.stops.flatMap(([from, to]): [number, State][] => [[v(from), 'stop'], [v(to), 'again']]), [v(p.end), p.stops.length ? 'late' : 'fine']],
    })),
    off: v(OFF),
    asked: run.people.flatMap(p => p.asks.filter(a => a[0] + WAY < OFF).map(a => v(a[0] + WAY))),
    knocks: run.people.flatMap(p => p.gets.filter(g => !g[3]).map(g => v(g[0] + WAY))),
  };
}

/** The messages of one player between two recorded moments. */
function mail(run: Run, i: number, v: Clock, from: number, to: number, label: (tone: Tone, node: number, spare: number) => string | undefined = () => undefined): Message[] {
  const p = run.people[i], result: Message[] = [];
  const add = (sent: number, node: number, tone: Tone, a: number, b: number, end = b, text = label(tone, node, 0)) => {
    const row = stays(run)[i].findLast(s => s[0] <= sent)?.[1] ?? 2;
    result.push({ row, node, out: tone === 'question' || tone === 'request', a: v(a), b: v(b), end: v(end), tone, label: text });
  };
  for (const [sent, got, node, spare] of p.asks) if (sent >= from && got <= to) {
    add(sent, 0, 'question', sent, sent + WAY);
    add(sent, 0, 'address', sent + WAY, got, got, label('address', node, spare));
  }
  for (const [sent, got, node, ok] of p.gets) if (sent >= from && got <= to) {
    const there = sent + 1.5 * WAY;
    add(sent, node, 'request', sent, there);
    if (ok) add(sent, node, 'video', got - 1.5 * WAY, got);
    else add(sent, node, 'silent', there, there, got);
  }
  return result;
}

function between(points: [number, number][]) {
  return (x: number) => {
    const i = points.findIndex(p => p[0] >= x);
    if (i < 1) return points.at(i)![1];
    const [[x0, t0], [x1, t1]] = [points[i - 1], points[i]];
    return x1 === x0 ? t1 : t0 + (t1 - t0) * (x - x0) / (x1 - x0);
  };
}

/** The whole show from the moment everybody is watching, at the speed of the recording; the calm end goes faster. */
export function whole(run: Run): Scene {
  const lead = 300, calm = Math.max(run.last, left(run), ...run.people.flatMap(p => p.stops.map(s => s[1] - OFF))) + OFF + 700;
  const end = Math.max(...run.people.map(p => p.end));
  const points: [number, number][] = [[START, lead], [calm, lead + calm - START], [end, lead + calm - START + (end - calm) / 1.6]];
  const show = between(points), v: Clock = t => t < START ? -1 : show(t);
  return { ...picture(run, v), length: v(end) + 300, tail: v(calm), clock: between(points.map(([t, x]) => [x, t])),
    messages: run.people.flatMap((_, i) => mail(run, i, v, START, end)) };
}

/** The recorded state at one moment: everything that has already happened, nothing on the way. */
export function moment(run: Run, t: number): Scene {
  return { ...picture(run, x => x <= t ? -1 : never), length: 0, messages: [], clock: () => t };
}
export const calm = (run: Run) => moment(run, START);

/** The viewer whose video stops for the longest time when players have no spare address. */
const hero = (memory: Memory) => {
  const pause = (p: Person) => p.stops.reduce((sum, [from, to]) => sum + to - from, 0) * 100 + p.gets.length;
  const { people } = find({ memory, retry: 'same' });
  return people.reduce((best, p, i) => pause(p) > pause(people[best]) ? i : best, 0);
};
/** How many players remember every node at this moment. */
export const load = (run: Run, t: number) => [1, 2, 3].map(node => stays(run).filter(s => s.findLast(x => x[0] <= t)?.[1] === node).length);
/** When the last player has left the switched-off node. */
export const left = (run: Run) => Math.max(...stays(run).flatMap(s => s.filter((x, i) => i && s[i - 1][1] === 1 && x[0] > OFF).map(x => x[0]))) - OFF;

/** The same recording step by step for one viewer. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const F = 900, steps: Step[] = [], who = hero(run.memory), p = run.people[who];
  const sec = (ms: number) => { const s = fixed(ms).replace(/\.0$/, ''); return ru ? `${s.replace('.', ',')} с` : `${s} s`; };
  const label = (tone: Tone, node: number, spare: number) => ({
    question: t('where to?', 'куда идти?'), address: spare ? t(`${node} and ${spare}`, `${node} и ${spare}`) : t(`server ${node}`, `узел ${node}`),
    request: t('video?', 'видео?'), video: t('video', 'видео'), silent: t('no answer', 'нет ответа'),
  })[tone];
  /** Shows the recording between the given moments; only this viewer's messages are drawn unless the step is about everybody. */
  const step = (title: string, text: string, points: [t: number, screen: number][], everybody = false, plain = false) => {
    const from = points[0][0], [to, length] = points.at(-1)!, show = between(points);
    const v: Clock = x => x < from ? -1 : x > to ? never : show(x);
    const messages = everybody ? run.people.flatMap((_, i) => mail(run, i, v, from, to)) : mail(run, who, v, from, to, plain ? undefined : label);
    // The answer that ends the step stays on the screen.
    const last = messages.at(-1);
    if (!everybody && last && last.end >= length) last.end = never;
    steps.push({ title, text: tie(glue(text)), scene: { ...picture(run, v), length: length + 100, messages, clock: between(points.map(([x, y]) => [y, x])), focus: everybody ? undefined : who } });
  };
  const failed = p.gets.filter(g => !g[3]), knock = failed[0], ask = p.asks.findLast(a => a[1] <= knock[0])!;

  /** The price of a short memory: a question before nearly every piece of video. */
  const often = () => {
    const [sent, got, node, extra] = p.asks.findLast(a => a[1] < ask[0])!, get = p.gets.find(g => g[0] >= got)!;
    step(t('While everything still works', 'Пока всё исправно'),
      t(`Video comes in 2 s pieces. The circled viewer’s player asks the directory, hears “server ${node}${extra ? `, spare ${extra}` : ''}” and gets a piece. By the next piece the ${extra ? 'addresses' : 'address'} will be too old, and the player will have to ask again.`,
        `Видео приходит кусками по 2 с. Плеер обведённого зрителя спрашивает справочную, слышит «узел ${node}${extra ? `, запасной ${extra}` : ''}» и получает кусок. К следующему куску ${extra ? 'адреса устареют' : 'адрес устареет'}, и придётся спрашивать снова.`),
      [[sent, 0], [got, 2 * F], [get[1], 4 * F]]);
  };

  if (run.retry === 'same' && run.memory === 'long') {
    const stop = p.stops[0], again = p.asks.find(a => a[0] >= failed.at(-1)![1])!;
    step(t('The server has just gone down', 'Узел только что выключился'), t(`The directory already names only servers 2 and 3. But the circled viewer’s player will remember server 1 for another ${sec(ask[4] - knock[0])}. It asks for video and gets no answer.`,
      `Справочная уже называет только узлы 2 и 3. Но плеер обведённого зрителя будет помнить узел 1 ещё ${sec(ask[4] - knock[0])}. Плеер просит у этого узла видео, а ответа нет.`), [[knock[0], 0], [knock[1], 2 * F]]);
    step(t('Again and again', 'Снова и снова'), t(`The player asks the same server ${failed.length - 1} more times. It had some video in reserve, but ${sec(stop[0] - OFF)} after the shutdown the reserve ran out and the picture froze.`,
      `Плеер спрашивает тот же узел ещё ${failed.length - 1} ${plural(failed.length - 1, 'раз', 'раза', 'раз')}. Немного видео было в запасе, но через ${sec(stop[0] - OFF)} после выключения запас кончился, и картинка остановилась.`),
      [[knock[1], 0], [failed.at(-1)![1], (failed.length - 1) * 480]], false, true);
    step(t('The address is finally too old', 'Адрес наконец устарел'), t(`Only now does the player ask the directory again. It names server ${again[2]}, and the video goes on. This viewer waited ${sec(run.longest)}. In all, the video froze for ${run.stopped} people out of ${PEOPLE}.`,
      `Только теперь плеер снова спрашивает справочную. Она называет узел ${again[2]}, и видео идёт дальше. Этот зритель ждал ${sec(run.longest)}. Всего видео вставало у ${run.stopped} из ${PEOPLE}.`),
      [[again[0], 0], [again[1], 2 * F], [stop[1], 4 * F]]);
    return steps;
  }

  if (run.retry === 'same') {
    if (!brief) often();
    const stop = p.stops[0], again = p.asks.find(a => a[0] >= failed.at(-1)![1])!;
    step(t('Bad timing', 'Не повезло'), t(`The player asked ${sec(OFF - ask[0])} before the shutdown, and the directory still named server 1. Right after that, the server went down, and this player got no answer to ${failed.length === 2 ? 'two requests' : `${failed.length} requests`}.`,
      `Плеер спросил за ${sec(OFF - ask[0])} до выключения, и справочная ещё назвала узел 1. Узел тут же выключился, и этот плеер ${failed.length === 2 ? 'дважды' : `${failed.length} раз`} не получил ответа.`),
      [[ask[0], 0], [ask[1], 1.6 * F], [failed[0][1], 3.2 * F], [failed[1][0], 3.4 * F], [failed[1][1], 5 * F]]);
    step(t('A new address', 'Новый адрес'), t(`The address is already too old, so the player asks the directory and hears “server ${again[2]}”. The video froze for just ${sec(run.longest)}, and only for this one viewer out of ${PEOPLE}.`,
      `Адрес уже устарел, поэтому плеер спрашивает справочную и слышит «узел ${again[2]}». Видео стояло всего ${sec(run.longest)}, и только у этого зрителя из ${PEOPLE}.`),
      [[again[0], 0], [again[1], 2 * F], [stop[1], 4 * F]]);
    return steps;
  }

  const spare = p.gets.find(g => g[0] >= knock[1])!, gone = left(run) + OFF;
  if (run.memory === 'long') {
    step(t('Two addresses at once', 'Сразу два адреса'), t(`Server 1 still works. The directory gives the circled viewer’s player two addresses: server ${ask[2]} and server ${ask[3]} as a spare. The player will remember both for 9 s.`,
      `Узел 1 ещё работает. Справочная даёт плееру обведённого зрителя два адреса: узел ${ask[2]} и запасной узел ${ask[3]}. Плеер запомнит оба на 9 с.`), [[ask[0], 0], [ask[1], 2 * F]]);
    step(t('The server has just gone down', 'Узел только что выключился'), t(`Server 1 does not answer. The player goes straight to server ${spare[2]} and gets the same piece of video there. It still had ${sec(knock[4])} of video in reserve, so the viewer noticed nothing.`,
      `Узел 1 не отвечает. Плеер сразу идёт к узлу ${spare[2]} и получает тот же кусок видео там. В запасе было ещё ${sec(knock[4])} видео, и зритель ничего не заметил.`), [[knock[0], 0], [knock[1], 2 * F], [spare[1], 4 * F]]);
    const [, two, three] = load(run, gone);
    step(t(`The same for ${run.knocks} of the ${PEOPLE / 3} players`, `Так у ${run.knocks} плееров из ${PEOPLE / 3}`), t(`${run.knocks} players went to server 1 once each and moved to the spare. The other ${PEOPLE / 3 - run.knocks} got a new address from the directory. In ${sec(gone - OFF)} servers 2 and 3 went from 20 viewers each to ${two} and ${three}. They need that much room in advance.`,
      `${run.knocks} ${plural(run.knocks, 'плеер', 'плеера', 'плееров')} по одному разу обратились к узлу 1 и ушли к запасному. Ещё ${PEOPLE / 3 - run.knocks} получили новый адрес у справочной. За ${sec(gone - OFF)} у узлов 2 и 3 стало ${two} и ${three} зрителей вместо 20. Место для них нужно держать заранее.`),
      [[spare[1], 0], [gone + 10, (gone + 10 - spare[1]) * 1.6]], true);
    return steps;
  }
  if (!brief) often();
  step(t('Bad timing, but there is a spare', 'Не повезло, но есть запасной'), t(`The player asked ${sec(OFF - ask[0])} before the shutdown and got two addresses: server ${ask[2]} and server ${ask[3]} as a spare. Server 1 does not answer, so the player goes straight to the spare. The video does not stop.`,
    `Плеер спросил за ${sec(OFF - ask[0])} до выключения и получил два адреса: узел ${ask[2]} и запасной узел ${ask[3]}. Узел 1 не ответил, и плеер сразу пошёл к запасному. Видео не остановилось.`),
    [[ask[0], 0], [ask[1], 2 * F], [knock[1], 3.6 * F], [spare[1], 5.2 * F]]);
  step(t('The others', 'Остальные'), t(`Only ${run.knocks} players had to use the spare. The other viewers of server 1 needed the next piece of video later. By then the old address was forgotten, and the directory gave a working one.`,
    `Запасной понадобился только ${run.knocks} плеерам. Остальным зрителям узла 1 следующий кусок видео был нужен позже. К тому времени старый адрес забылся, и справочная дала рабочий.`),
    [[spare[1], 0], [gone + 10, (gone + 10 - spare[1]) * 1.6]], true);
  return steps;
}
