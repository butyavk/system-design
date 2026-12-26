/** Turns the recorded runs of a dispatcher and three servers into scenes: where every person is at any moment. */
import data from '../../labs/load-balancing/flow/lab.json';
import { fixed, glue } from './glue';

export type Rule = 'turn' | 'fewest' | 'skip';
export type Ill = 'slow' | 'fail';
export interface Setup { rule: Rule; ill: Ill }
type Kind = 'quick' | 'waited' | 'late' | 'error';
/** All times are in milliseconds from the first person. */
export interface Run extends Setup {
  late: number; errors: number; waited: number; longest: number; sick: number; median: number;
  /** When the dispatcher stopped sending people to server 3. */
  skipped: number | null;
  /** `counts` is what the dispatcher saw when it chose; the last two are the server's work, null if it never started. */
  people: [came: number, end: number, kind: Kind, server: number, counts: number[], start: number | null, done: number | null][];
}
/** Times on the screen: on the way to the server until `at`, in line until `start`, away at `leave`, back at the dispatcher at `back`. */
export interface Person {
  server: number; kind: Kind; came: number; took: number;
  send: number; at: number; start: number; free: number; leave: number; back: number;
  /** The dispatcher counts this person until then. */
  known: number;
}
export type Tone = 'go' | 'quick' | 'waited' | 'wrong';
/** A message between the dispatcher and a server; a `still` one appears next to the dispatcher. */
export interface Message { server: number; out: boolean; a: number; b: number; end: number; tone: Tone; label?: string; still?: boolean }
export interface Scene {
  length: number; tail?: number;
  people: Person[]; messages: Message[];
  /** Since when server 3 is ill and since when it is skipped. */
  ill: number; skipped: number;
  clock: (v: number) => number;
}
export interface Step { title: string; text: string; scene: Scene }

const runs = data.runs as unknown as Run[];
export const RECORDED = data.recorded;
export const PEOPLE = runs[0].people.length;
export const find = (s: Setup) => runs.find(r => r.rule === s.rule && r.ill === s.ill)!;
/** People who never got the page. */
export const lost = (run: Run) => run.late + run.errors;
export const received = (run: Run, server: number) => run.people.filter(p => p[3] === server).length;

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    rule: { turn: t('Each server in turn', 'По очереди к каждому'), fewest: t('Where the fewest people are', 'Туда, где меньше людей'),
      skip: t('Fewest people, but skip a broken server', 'Где меньше людей, кроме сломанного') } as Record<Rule, string>,
    ill: { slow: t('Slow: 0.5\u00a0s per page', 'Медленным: страница за 0,5\u00a0с'), fail: t('Broken: an error right away', 'Сломанным: сразу ошибка') } as Record<Ill, string>,
    start: { title: t('What happens when server 3 gets sick?', 'Что будет, когда сервер 3 заболеет?'), button: t('Let people in', 'Пустить людей'),
      text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке') },
  };
}

/** What the dispatcher does for one person, as list items; steps the previous way did not have are marked. */
export function path(rule: Rule, ru: boolean, before: Rule = rule) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const fewest = [t('Find the server with the fewest people', 'Найти сервер, где меньше всего людей'), 'min(in_progress)'];
  const wait = [t('Send the person there and wait up to 2 s', 'Отправить человека туда и ждать ответа до 2 с')];
  const steps: Record<Rule, string[][]> = {
    turn: [[t('Take the next server in the circle', 'Взять следующий сервер по кругу'), 'next = (next + 1) % 3'], wait],
    fewest: [fewest, wait],
    skip: [[t('Skip a server that has just failed 5 times in a row', 'Не слать к серверу, который выдал 5 ошибок подряд'), 'errors_in_a_row >= 5'], fewest, wait],
  };
  const known = steps[before].map(x => x[0]);
  return steps[rule].map(([text, code]) => `<li class="${known.includes(text) ? '' : 'new'}">${text}${code ? `<code>${code.replace('>', '&gt;')}</code>` : ''}</li>`).join('');
}

/** Keeps “server 3” and “— 3” on one line. */
export const tie = (s: string) => s.replace(/(^|[ \u00a0])(у) (?=сервер)/gi, '$1$2\u00a0').replace(/((?:server|сервер)\S*) (?=\d)/gi, '$1\u00a0').replace(/ — (?=\d|никого)/g, '\u00a0—\u00a0');

const never = Infinity;
const tone = (kind: Kind): Tone => kind === 'late' || kind === 'error' ? 'wrong' : kind;

/**
 * The whole run, slowed down. In the recording a message takes about a millisecond, so on the screen its way is stretched:
 * everything at the servers is shown later by one way, every reply by two. When the dispatcher gives up on server 3,
 * the arrivals stop for a moment, so that the last error comes back before its consequence.
 */
export function whole(run: Run): Scene {
  const pace = 3, way = 240, start = 300, pause = run.skipped === null ? 0 : 2 * way + 500;
  const v = (t: number) => start + t * pace + (run.skipped !== null && t > run.skipped ? pause : 0);
  const messages: Message[] = [];
  const people = run.people.map(([came, end, kind, server, , begun, done]): Person => {
    const send = v(came), at = send + way, late = kind === 'late', leave = v(end) + way, back = late ? leave : leave + way;
    messages.push({ server, out: true, a: send, b: at, end: at, tone: 'go' });
    messages.push(late ? { server, out: false, a: leave, b: leave, end: leave + 450, tone: 'wrong', still: true }
      : { server, out: false, a: leave, b: back, end: back, tone: tone(kind) });
    return { server, kind, came, took: end - came, send, at, leave, back, known: v(end),
      start: begun === null ? never : Math.max(at, v(begun) + way), free: done === null ? never : late ? v(done) + way : leave };
  });
  const over = Math.max(...people.map(p => p.back)), last = people.at(-1)!.at;
  const skipped = run.skipped === null ? never : v(run.skipped) + 2 * way;
  const points: [number, number][] = [[0, 0], [start, 0]];
  if (run.skipped !== null) points.push([v(run.skipped), run.skipped], [v(run.skipped) + pause, run.skipped]);
  const end = Math.max(...run.people.map(p => p[1]));
  points.push([v(end), end], [1e7, end]);
  const idle = Math.max(...people.map(p => p.free === never ? 0 : p.free));
  return { length: Math.max(over + 200, idle) + 300, tail: last + 200, people, messages, ill: v(data.ill_at) + way, skipped, clock: between(points) };
}

function between(points: [number, number][]) {
  return (x: number) => {
    const i = points.findIndex(p => p[0] >= x);
    if (i < 1) return points.at(i)![1];
    const [[x0, t0], [x1, t1]] = [points[i - 1], points[i]];
    return x1 === x0 ? t1 : t0 + (t1 - t0) * (x - x0) / (x1 - x0);
  };
}

/** The recorded state at one moment: everything that has already happened, nothing on the way. */
function moment(run: Run, t: number): Scene {
  const past = (x: number | null) => x !== null && x <= t ? -1 : never;
  return { length: 0, messages: [], clock: () => t, ill: data.ill_at <= t ? -1 : never, skipped: past(run.skipped),
    people: run.people.map(([came, end, kind, server, , begun, done]) => ({ server, kind, came, took: end - came,
      send: past(came), at: past(came), start: past(begun), free: past(done), leave: past(end), back: past(end), known: past(end) })) };
}

/** The same recording step by step, one message at a time. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const F = 900, SICK = 3, steps: Step[] = [], { people } = run;
  const sec = (ms: number, digits = 1) => { const s = fixed(ms, digits); return ru ? `${s.replace('.', ',')} с` : `${s} s`; };
  const men = (n: number) => t(n === 1 ? '1 person' : `${n} people`, `${n} ${plural(n, 'человек', 'человека', 'человек')}`);
  /** How many people the dispatcher sees at the servers. */
  const there = (n: number[]) => n.length === 2 ? t(`There are ${men(n[0])} at server 1 and ${n[1]} at server 2.`, `У сервера 1 сейчас ${men(n[0])}, у сервера 2 — ${n[1]}.`)
    : t(`There are ${men(n[0])} at server 1, ${n[1]} at server 2 and ${n[2] || 'nobody'} at server 3.`.replace('There are 1 ', 'There is 1 '), n[0] === n[1] && !n[2] ? `У серверов 1 и 2 сейчас по ${n[0] === 1 ? 'одному человеку' : men(n[0])}, у сервера 3 никого.` : `У сервера 1 сейчас ${men(n[0])}, у сервера 2 — ${n[1]}, у сервера 3 — ${n[2] || 'никого'}.`);
  /** The same count in the past tense: by the end of the step one more person has come. */
  const seen = ([a, b, c]: number[]) => t(`The dispatcher counted ${men(a)} at server 1, ${b} at server 2 and ${c || 'nobody'} at server 3.`,
    a === 1 && b === 1 && !c ? 'Диспетчер насчитал у серверов 1 и 2 по одному человеку, у сервера 3 — никого.' : `Диспетчер насчитал ${a} ${plural(a, 'человека', 'человека', 'человек')} у сервера 1, ${b} у сервера 2 и ${c || 'никого'} у сервера 3.`);
  const page = t('page', 'страница'), error = t('error', 'ошибка'), person = t('person', 'человек');
  /** The moment the dispatcher chooses for person `i`: the servers hold exactly the people it counts. */
  const before = (i: number) => {
    const s = moment(run, people[i][0]), [came, , , , counted] = people[i];
    s.people.forEach((p, n) => {
      if (n >= i) Object.assign(p, { send: never, at: never, start: never, free: never, leave: never, back: never, known: never });
      // An error takes a few milliseconds: whoever is getting one is as good as gone.
      else if (p.kind === 'error' && p.leave > 0) Object.assign(p, { leave: -1, back: -1, known: -1 });
    });
    counted.forEach((n, k) => {
      const here = (p: Person) => p.server === k + 1 && p.at < 0, gone = s.people.filter(p => here(p) && p.leave < 0 && p.kind !== 'error').sort((a, b) => b.came + b.took - a.came - a.took);
      const extra = n - s.people.filter(p => here(p) && p.leave > 0).length;
      // The page has left, but the dispatcher has not crossed this person out yet.
      gone.slice(0, Math.max(extra, 0)).forEach(p => { if (came - p.came - p.took < 20) Object.assign(p, { free: never, leave: never, back: never, known: never }); });
    });
    return s;
  };
  const at = (i: number) => t(`${sec(people[i][0])} after the start`, `Прошло ${sec(people[i][0])}`);
  const step = (title: string, text: string, scene: Scene) => {
    scene.length = Math.max(...scene.messages.map(m => m.b), 0) + 200;
    steps.push({ title, text: tie(glue(text)), scene });
  };
  /** The dispatcher sends person `i` at the time `a`; says when the person is at the server. */
  const send = (s: Scene, i: number, a: number, way = F) => {
    const x = s.people[i], server = people[i][3];
    Object.assign(x, { send: a, at: a + way, start: people[i][5] !== null && s.people.filter(p => p.server === server && p.start < 0 && p.free > 0).length < 2 ? a + way : never,
      free: never, leave: never, back: never, known: never });
    s.messages.push({ server, out: true, a, b: a + way, end: a + way, tone: 'go', label: way === F ? person : undefined });
    return a + way;
  };
  const reply = (s: Scene, i: number, a: number, stay = false, way = F) => {
    const wrong = tone(people[i][2]) === 'wrong';
    Object.assign(s.people[i], { leave: a, free: a, back: a + way, known: a + way });
    s.messages.push({ server: people[i][3], out: false, a, b: a + way, end: stay ? never : a + way, tone: tone(people[i][2]), label: way === F ? wrong ? error : page : undefined });
    return a + way;
  };
  const counts = (i: number) => people[i][4];
  /** The clock of a step stays at the moment it shows. */
  const from = data.ill_at + (run.rule === 'skip' && run.ill === 'fail' ? 0 : 150);
  const first = (test: (i: number) => boolean) => people.findIndex((p, i) => p[0] > from && test(i));

  if (run.rule === 'turn') {
    const i = first(n => people[n][3] === 1), s = before(i);
    let v = 0;
    for (const n of [i, i + 1, i + 2]) v = send(s, n, v);
    if (run.ill === 'fail') reply(s, i + 2, v, true);
    step(t('Around the circle', 'По кругу'), run.ill === 'fail'
      ? t('The dispatcher goes around in a circle: server 1, server 2, server 3. Server 3 is broken, so every third person gets an error right away.',
        'Диспетчер отправляет людей по кругу: сервер 1, сервер 2, сервер 3. Сервер 3 сломан, и каждый третий сразу получает ошибку.')
      : t('The dispatcher goes around in a circle: server 1, server 2, server 3. Server 3 is already slow, but the dispatcher does not know that.',
        'Диспетчер отправляет людей по кругу: сервер 1, сервер 2, сервер 3. Сервер 3 уже стал медленным, но диспетчер этого не знает.'), s);
    if (run.ill === 'fail') {
      const next = before(i + 5);
      reply(next, i + 5, send(next, i + 5, 0), true);
      step(t('The next round', 'Следующий круг'), t(`The dispatcher sees the error but changes nothing, and in the next round it is server 3’s turn again. By the end of the run ${run.errors} people out of ${PEOPLE} will get an error this way.`,
        `Диспетчер видит ошибку, но ничего не меняет, и в следующем круге снова доходит очередь до сервера 3. Так к концу прогона ошибку получат ${run.errors} ${plural(run.errors, 'человек', 'человека', 'человек')} из ${PEOPLE}.`), next);
      return steps;
    }
    const p = people.findIndex(x => x[2] === 'late'), [c1, c2, c3] = counts(p), full = before(p);
    send(full, p, 0);
    step(at(p), t(`There are ${c3} people at server 3 already, ${c1} at server 1 and ${c2} at server 2. But it is server 3’s turn, and one more person goes there.`,
      `${there([c1, c2, c3])} Но по кругу пришёл черёд сервера 3, и к нему идёт ещё один.`), full);
    const gone = moment(run, people[p][1] - 1), began = people[p][5] !== null;
    Object.assign(gone.people[p], { leave: F, back: F, known: F });
    gone.messages.push({ server: SICK, out: false, a: F, b: F, end: never, tone: 'wrong', still: true, label: error });
    gone.length = F;
    step(t('2 seconds later', 'Прошло ещё 2 с'), t(`This person still has no page${began ? '' : ': their turn has not even come'}. The dispatcher waits no longer than 2 s, then shows an error. By the end of the run this will happen to ${men(run.late)}.`,
      `${began ? 'Страница этого человека ещё не готова' : 'До этого человека очередь так и не дошла'}. Диспетчер ждёт не дольше 2 с, а потом показывает ошибку. К концу прогона так выйдет с ${run.late} людьми.`), gone);
    return steps;
  }

  /** Someone who goes past the busiest server 3 to the only server with the fewest people. */
  const choice = () => {
    const i = first(n => { const [a, b, c] = counts(n); return people[n][3] !== SICK && c > Math.min(a, b) && a !== b && c >= 2; });
    const [a, b, c] = counts(i), s = before(i), to = people[i][3];
    send(s, i, 0);
    step(t('Counting people', 'Диспетчер считает людей'), t(`${seen([a, b, c])} The next person goes to server ${to}, which makes ${[a, b, c][to - 1] + 1} there. The dispatcher does not know that server 3 is slow. ${run.rule === 'skip' ? 'It counts people and errors, not how long a page takes.' : 'It only counts people.'}`,
      `${seen([a, b, c])} Следующего он отправляет к серверу ${to}, и там их станет ${[a, b, c][to - 1] + 1}. Что сервер 3 медленный, он не знает: ${run.rule === 'skip' ? 'он считает людей и ошибки, а не время ответа' : 'он просто считает людей'}.`), s);
  };
  if (run.ill === 'slow') {
    if (!brief) choice();
    const longest = people.reduce((best, p, i) => p[3] === SICK && p[1] - p[0] > people[best][1] - people[best][0] ? i : best, people.findIndex(p => p[3] === SICK));
    const [a, b, c] = counts(longest), s = before(longest), took = people[longest][1] - people[longest][0];
    send(s, longest, 0);
    step(t('Someone still goes there', 'Кто-то всё же попадает туда'), c < Math.min(a, b)
      ? t(`${seen([a, b, c])} The next person goes to the slow one and will wait ${sec(took)}, longer than anyone else.`, `${seen([a, b, c])} Следующий идёт к медленному и прождёт дольше всех, ${sec(took)}.`)
      : t(`${seen([a, b, c])} The slow server had no more people than the others, so the next person goes there and makes it ${c + 1}. This one will wait ${sec(took)}, longer than anyone else.`,
        `${seen([a, b, c])} У медленного не больше, чем у других, поэтому следующего отправляют туда, и там их станет ${c + 1}. Этот человек прождёт дольше всех, ${sec(took)}.`), s);
    if (run.rule === 'skip') {
      const done = moment(run, people[longest][1] - 1);
      Object.assign(done.people[longest], { leave: 0 });
      reply(done, longest, 0, true);
      // Whoever is still at a server gets the page right after, so the step ends with the same numbers as the result.
      people.forEach((p, i) => { if (i !== longest && p[1] >= people[longest][1]) reply(done, i, F, false, 600); });
      step(t('Slow is not broken', 'Медленный — не сломанный'), t(`After ${sec(took)} the page arrives. It is late, but it is not an error. Only errors make the dispatcher skip a server, and server 3 has given none.`,
        `Через ${sec(took)} страница приходит. Поздно, но это не ошибка. Исключить сервер диспетчер может только из-за ошибок, а их у сервера 3 нет.`), done);
    }
    return steps;
  }

  if (run.rule === 'fewest' || !brief) {
    let best = 0, length = 0;
    people.forEach((_, k) => { let m = 0; while (people[k + m]?.[2] === 'error') m++; if (m > length) [best, length] = [k, m]; });
    const n = run.rule === 'fewest' ? best : first(k => { const [a, b, c] = counts(k); return people[k][2] === 'error' && c === 0 && a > 0 && b > 0; });
    const [a, b] = counts(n), s = before(n);
    reply(s, n, send(s, n, 0), true);
    step(t('Counting people', 'Диспетчер считает людей'), t(`${seen([a, b, 0])} It sends the next person to server 3, and the error comes back at once.`,
      `${seen([a, b, 0])} Следующего он отправляет к серверу 3, и человек сразу получает ошибку.`), s);
    if (run.rule === 'fewest') {
      const next = before(n + 1);
      Object.assign(next.people[n], { send: -1, at: -1, leave: -1, back: -1, known: -1 });
      reply(next, n + 1, send(next, n + 1, 0), true);
      step(t('The next person', 'Следующий человек'), t('An error takes no time, so server 3 is empty again. It looks like the least busy one, and the next person goes there too.',
        'На ошибку время не нужно, поэтому у сервера 3 снова никого. Он кажется самым свободным, и следующий идёт туда же.'), next);
      const row = before(best + 2);
      for (let k = 2; k < length; k++) reply(row, best + k, send(row, best + k, (k - 2) * 260, 600), k === length - 1, 600);
      step(t(`${length} people in a row`, `${length} ${plural(length, 'человек', 'человека', 'человек')} подряд`), t(`It went on like this: all ${length} of them came to the broken server. In all it got ${run.sick} people out of ${PEOPLE}: the first ${run.sick - run.errors} got the page, the other ${run.errors} saw an error.`,
        `Так и пошло: все они попали к сломанному серверу. Всего ему ${plural(run.sick, 'достался', 'достались', 'досталось')} ${run.sick} из ${PEOPLE}: первые ${run.sick - run.errors} получили страницу, остальные ${run.errors} — ошибку.`), row);
      return steps;
    }
  }
  const fifth = people.findLastIndex(p => p[2] === 'error'), s = before(fifth);
  const known = reply(s, fifth, send(s, fifth, 0), true);
  s.skipped = known;
  step(t('The fifth error in a row', 'Пятая ошибка подряд'), t('The dispatcher counts errors in a row. After the fifth one it decides that server 3 is broken and sends nobody there for 30 seconds. Then it will try again.',
    'Диспетчер считает ошибки подряд. После пятой он решает, что сервер 3 сломан, и 30 секунд никого туда не отправляет. Потом попробует снова.'), s);
  const next = people.findIndex((p, i) => i > fifth && p[0] > run.skipped! && p[4][0] > 0 && p[4][1] > 0), other = before(next);
  send(other, next, 0);
  step(t('The next person', 'Следующий человек'), t(`Nobody is at server 3, but the dispatcher skips it. The person goes to server ${people[next][3]}.`,
    `У сервера 3 никого, но диспетчер туда не шлёт. Человек идёт к серверу ${people[next][3]}.`), other);
  const slow = people.reduce((best, p, i) => p[1] - p[0] > people[best][1] - people[best][0] ? i : best, 0), [x, y] = counts(slow), busy = before(slow);
  send(busy, slow, 0);
  step(t('Two do the work of three', 'Двое работают за троих'), t(`A little later: ${there([x, y])} The next person waits ${sec(people[slow][1] - people[slow][0])} for a page that takes 0.1 s to make.`.replace(': There', ', there'),
    `Чуть позже людей прибавилось. ${there([x, y])} Следующий ждёт ${sec(people[slow][1] - people[slow][0])}, хотя сама страница готовится за 0,1 с.`), busy);
  return steps;
}
