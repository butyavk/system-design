/** Turns the recorded rush for an expired page into scenes: people, messages, the cache and the database over time. */
import data from '../../labs/cache-stampede/flow/lab.json';
import { fixed, glue } from './glue';

export type Who = 'each' | 'server' | 'one' | 'old';
export interface Setup { who: Who; servers: number }
type Kind = 'now' | 'waited' | 'old' | 'refused' | 'late';
export interface Run extends Setup {
  requests: number; errors: number; waited: number; old: number; longest: number;
  /** When the new page got into the cache. All times are in milliseconds from the moment the copy expired. */
  filled: number;
  people: [came: number, took: number, kind: Kind][];
  /** Requests to the database; one without a start was refused. */
  jobs: [person: number, came: number, start: number | null, done: number | null][];
}
/** `come` and `end` are times on the screen, the rest is from the recording. */
export interface Person { server: number; kind: Kind; came: number; took: number; come: number; end: number }
/** A request in the database; after `left` nobody waits for it. */
export interface Job { server: number; at: number; start: number; done: number; left: number; refused: boolean }
export type Tone = 'fresh' | 'old' | 'none' | 'build' | 'page' | 'no' | 'mark' | 'ask';
export interface Message { server: number; to: 'cache' | 'db'; out: boolean; a: number; b: number; end: number; tone: Tone; label?: string }
type Copy = 'fresh' | 'none' | 'old';
export interface Scene {
  length: number; tail?: number;
  people: Person[]; jobs: Job[]; messages: Message[];
  copy: [at: number, state: Copy][];
  /** Whose flag "I am building the page" is in the cache; -1 is nobody's. */
  mark: [at: number, server: number][];
  clock: (v: number) => number;
  /** The servers this step is about. */
  focus?: number[];
}
export interface Step { title: string; text: string; scene: Scene }

export const PEOPLE = 200;
export const RECORDED = data.recorded;
export const WORKERS = data.workers;
export const QUEUE = data.queue;
const runs = data.runs as unknown as Run[];
export const find = (s: Setup) => runs.find(r => r.who === s.who && r.servers === s.servers)!;
/** People the database turned away because its line was full. */
export const refused = (run: Run) => run.people.filter(p => p[2] === 'refused').length;
export const late = (run: Run) => run.people.filter(p => p[2] === 'late').length;
/** The longest a server waits for the database before it gives up. */
const PATIENCE = 1250;

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    who: { each: t('Everyone who needs it', 'Каждый, кому нужна страница'), server: t('One per server', 'Один на каждый сервер'),
      one: t('One for all servers', 'Один на все серверы'), old: t('One for all, old copy meanwhile', 'Один на все, людям пока старая копия') } as Record<Who, string>,
    servers: (n: number) => glue(t(`${n} servers`, `${n} ${plural(n, 'сервер', 'сервера', 'серверов')}`)),
    start: { title: t('What will happen to the database?', 'Что будет с базой?'), button: t('Let people in', 'Пустить людей'),
      text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке') },
  };
}

/** What a server does for one person, as list items; steps the previous way did not have are marked. */
export function path(who: Who, ru: boolean, before: Who = who) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const look = [t('Look in the cache', 'Посмотреть в кэш'), 'get page'];
  const save = [t('Put the page in the cache and show it', 'Положить страницу в кэш и показать'), 'set page'];
  const mark = [t('No fresh copy: try to set an “I am on it” flag in the cache', 'Свежей копии нет: попробовать поставить в кэше метку «собираю»'), 'set flag if absent'];
  const steps: Record<Who, string[][]> = {
    each: [look, [t('No fresh copy: have the database build one, 0.9 s', 'Свежей копии нет: собрать её в базе, 0,9 с'), 'SELECT …'], save],
    server: [look, [t('No fresh copy: if this server is already getting one, wait for it', 'Свежей копии нет: если этот сервер за ней уже пошёл, подождать')], [t('If not, have the database build one, 0.9 s', 'Если ещё не пошёл, собрать её в базе, 0,9 с'), 'SELECT …'], save],
    one: [look, mark, [t('It worked: have the database build a copy. Already there: wait', 'Получилось: собрать копию в базе. Уже стоит: подождать'), 'SELECT …'], save],
    old: [look, [t('The copy is old: show it right away', 'Копия старая: сразу показать её')], [t('Also try to set an “I am on it” flag in the cache', 'Заодно попробовать поставить в кэше метку «собираю»'), 'set flag if absent'], [t('It worked: build a new copy and put it in the cache', 'Получилось: собрать новую копию и положить в кэш'), 'SELECT …, set page']],
  };
  const known = steps[before].map(x => x[0]);
  return steps[who].map(([text, code]) => `<li class="${known.includes(text) ? '' : 'new'}">${text}${code ? `<code>${code}</code>` : ''}</li>`).join('');
}

const never = Infinity;
const byServer = (run: Run, person: number) => person % run.servers;

/**
 * The whole rush, slowed down. In the recording a message takes about a millisecond, so on the screen its way is stretched.
 * To keep causes before effects, everything in the database is shown later by the length of that way,
 * and the arrivals stop for a moment when the first new page travels to the cache.
 */
export function rush(run: Run): Scene {
  const pace = 5, near = 200, far = 420, start = 300;
  const from = -run.people[0][0];
  const pause = near + 2 * far + near + 40;
  const plain = (t: number) => start + (t + from) * pace;
  const v = (t: number) => plain(t) + (t >= run.filled ? pause : 0);
  const inDb = (t: number) => (t < run.filled + 60 ? plain(t) : v(t)) + near + far;
  const messages: Message[] = [];
  const send = (server: number, to: Message['to'], out: boolean, a: number, tone: Tone) => {
    const b = a + (to === 'db' ? far : near);
    messages.push({ server, to, out, a, b, end: b, tone });
    return b;
  };
  const jobOf = new Map(run.jobs.map(j => [j[0], j]));
  const answered = new Map<number, number>();
  const jobs: Job[] = run.jobs.map(([person, came, begun, done]) => {
    const server = byServer(run, person), at = inDb(came), [asked, took, kind] = run.people[person];
    send(server, 'db', true, at - far, 'build');
    if (begun === null) {
      send(server, 'db', false, at, 'no');
      return { server, at, start: never, done: never, left: never, refused: true };
    }
    // Nobody waits any more for a page that is built after its server has given up.
    const useless = kind === 'late', end = inDb(done!);
    if (!useless) {
      const back = send(server, 'db', false, end, 'page');
      if (!answered.has(server)) answered.set(server, back);
      send(server, 'cache', true, back, 'page');
    }
    return { server, at, start: inDb(begun), done: end, left: useless ? v(asked + took) : never, refused: false };
  });
  const first = jobs[0], ready = first.done + far + near;
  const people = run.people.map(([came, took, kind], i): Person => {
    const server = byServer(run, i), come = v(came), known = come + near;
    const person = { server, kind, came, took, come, end: known };
    if (kind === 'now' || kind === 'old') send(server, 'cache', false, come, kind === 'now' ? 'fresh' : 'old');
    else send(server, 'cache', false, come, 'none');
    if (kind === 'refused') person.end = inDb(jobOf.get(i)![1]) + far;
    if (kind === 'late') person.end = v(came + took);
    if (kind === 'waited') person.end = answered.get(server) ?? ready + near;
    return person;
  });
  if (run.who === 'one') for (let s = 0; s < run.servers; s++) if (s !== first.server) send(s, 'cache', false, ready, 'fresh');
  const lone = run.who === 'one' || run.who === 'old';
  const over = Math.max(...people.map(p => p.end)), busy = Math.max(...jobs.map(j => j.refused ? 0 : j.done));
  const length = Math.max(over, busy) + 300;
  const points: [number, number][] = [[0, -from], [start, -from], [plain(run.filled), run.filled], [v(run.filled), run.filled], [v(run.filled) + 1e6, run.filled + 1e6 / pace]];
  // The clock stops with the last answer or the last page the database has built.
  const passed = between(points), quiet = Math.max(...run.people.map(([came, took]) => came + took), ...run.jobs.map(j => j[3] ?? 0));
  return { length, tail: busy > over + 600 ? over + 200 : undefined, people, jobs, messages,
    copy: [[0, 'fresh'], [plain(0), run.who === 'old' ? 'old' : 'none'], [ready, 'fresh']],
    mark: lone ? [[0, -1], [first.at - far, first.server], [ready, -1]] : [[0, -1]], clock: x => Math.min(quiet, passed(x)) };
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
  const people = run.people.map(([came, took, kind], i): Person => ({ server: byServer(run, i), kind, came, took,
    come: came <= t ? -1 : never, end: came + took <= t ? -1 : never }));
  const jobs = run.jobs.map(([person, came, begun, done]): Job => ({ server: byServer(run, person), refused: begun === null,
    at: came <= t ? -1 : never, start: begun !== null && begun <= t ? -1 : never, done: done !== null && done <= t ? -1 : never,
    left: run.people[person][2] === 'late' && run.people[person][0] + run.people[person][1] <= t ? -1 : never }));
  const lone = (run.who === 'one' || run.who === 'old') && t >= run.jobs[0][1] && t < run.filled;
  return { length: 0, people, jobs, messages: [], copy: [[0, t < 0 || t >= run.filled ? 'fresh' : run.who === 'old' ? 'old' : 'none']],
    mark: [[0, lone ? byServer(run, run.jobs[0][0]) : -1]], clock: () => t };
}

/** The same recording step by step, one message at a time. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const F = 900, steps: Step[] = [];
  const [p] = run.jobs[0], q = p + 1, A = byServer(run, p), B = byServer(run, q);
  const Server = (s: number) => t(`Server ${s + 1}`, `Сервер ${s + 1}`), server = (s: number) => t(`server ${s + 1}`, `сервер ${s + 1}`);
  const sec = (x: string) => ru ? x.replace('.', ',') : x;
  const before = (i: number) => run.people[i][0] - 1;
  const build = t('build', 'собери'), empty = t('empty', 'пусто'), old = t('old', 'старая'), ask = t('page?', 'есть?'), page = t('page', 'готово'), mark = t('flag', 'метка');
  const step = (title: string, text: string, scene: Scene, focus?: number[]) => {
    scene.length = Math.max(...scene.messages.map(m => m.b), 0) + 100;
    scene.focus = focus;
    steps.push({ title, text: glue(text).replace(/((?:server|сервер)\S*) (\d)/gi, '$1\u00a0$2'), scene });
  };
  const fly = (s: Scene, server: number, to: Message['to'], out: boolean, a: number, tone: Tone, label: string, stay = false) =>
    s.messages.push({ server, to, out, a, b: a + F, end: stay ? never : a + F, tone, label });
  /** The clock of a step runs while its messages fly. */
  const tick = (s: Scene, from: number, to: number, a = 0, b = 2 * F) => { s.clock = between([[0, from], [a, from], [b, to], [b + 1e6, to]]); };

  const requested = (person: number, a: number, s: Scene) => {
    const job = s.jobs[run.jobs.findIndex(j => j[0] === person)];
    job.at = a;
    if (run.jobs.find(j => j[0] === person)![2] !== null && s.jobs.filter(j => j.start <= a && j.done > a).length < WORKERS) job.start = a;
  };
  /** A server finds nothing in the cache and goes to the database. */
  const asks = (person: number, text: string, title: string) => {
    const s = moment(run, before(person)), n = byServer(run, person);
    if (person === p) s.copy = [[0, 'none']];
    s.people[person].come = 0;
    fly(s, n, 'cache', true, 0, 'ask', ask);
    fly(s, n, 'cache', false, F, 'none', empty);
    fly(s, n, 'db', true, 2 * F, 'build', build, true);
    requested(person, 3 * F, s);
    tick(s, run.people[person][0], run.people[person][0]);
    step(title, text, s, [n]);
  };
  const seen = t('The copy has expired', 'Копия устарела');
  const done = run.jobs[0][3]!, nine = t('After 0.9 s', 'Через 0,9 с');
  const finish = (text: string, scene: Scene) => step(t('0.9 s after expiry', 'Копия устарела 0,9 с назад'), text, scene);
  /** The first page is built and goes through its server into the cache. */
  const arrives = () => {
    const s = moment(run, done - 1);
    s.jobs[0].done = 0;
    const following = s.jobs.find(j => !j.refused && j.start > 0);
    if (following) following.start = 0;
    fly(s, A, 'db', false, 0, 'page', page);
    fly(s, A, 'cache', true, F, 'page', page);
    s.copy.push([2 * F, 'fresh']);
    s.mark.push([2 * F, -1]);
    s.people.forEach(x => { if (x.server === A && x.kind === 'waited' && x.come < 0) x.end = F; });
    tick(s, done - 1, run.filled, F, 2 * F);
    return s;
  };

  if (run.who === 'each') {
    asks(p, t(`The cache has deleted the expired copy. A person comes to ${server(A)}, and there is nothing to show. The server asks the database to build the page. That takes 0.9 s.`,
      `Кэш удалил устаревшую копию. Человек приходит на ${server(A)}, а показать нечего. Сервер просит базу собрать страницу. На это нужно 0,9 с.`), seen);
    asks(q, t(`A moment later the same thing happens on ${server(B)}. The page is not ready yet, so this server asks the database to build the same page.`,
      `Через мгновение то же самое на сервере ${B + 1}. Страница ещё не готова, и этот сервер тоже просит базу её собрать.`), t('The next person', 'Следующий человек'));
    const n = run.jobs.findIndex(j => j[2] === null), who = run.jobs[n][0], C = byServer(run, who);
    const s = moment(run, before(who));
    s.people[who].come = 0;
    fly(s, C, 'db', true, 0, 'build', build);
    fly(s, C, 'db', false, F, 'no', t('error', 'ошибка'), true);
    s.jobs[n].at = F;
    s.people[who].end = 2 * F;
    tick(s, run.people[who][0], run.people[who][0]);
    step(t(`${sec(fixed(run.people[who][0], 2))} s after expiry`, `Копия устарела ${sec(fixed(run.people[who][0], 2))} с назад`),
      t(`The database has received ${n + 1} requests. It works on ${WORKERS}, and ${QUEUE} wait in the queue. There is no room for number ${n + 1}, so that person gets an error right away.`,
        `В базу пришло ${n + 1} запросов: ${WORKERS} она выполняет, ещё ${QUEUE} ждут в очереди. Для ${n + 1}-го места нет, и человек сразу получает ошибку.`), s, [C]);
    const end = arrives(), waiting = end.people.filter(x => x.come < 0 && x.end === never).length;
    finish(t(`The first person has the page, and new people get it from the cache. But the ${waiting} old requests still wait for the database and never look in the cache again: ${waiting - late(run)} will get the page, ${late(run)} will not within ${fixed(PATIENCE, 2)} s. With the ${refused(run)} refused, that makes ${run.errors} errors.`,
      `Первый человек страницу получил, новые берут её из кэша. А ${waiting} прежних запросов ждут базу и в кэш больше не заглянут: ${waiting - late(run)} дождутся, ${late(run)} не успеют за ${sec(fixed(PATIENCE, 2))} с. Вместе с ${refused(run)} отказами это ${run.errors} ошибок.`), end);
    return steps;
  }

  if (run.who === 'server') {
    if (!brief) asks(p, t(`The cache has deleted the expired copy. A person comes to ${server(A)}, and there is nothing to show. The server asks the database to build the page.`,
      `Кэш удалил устаревшую копию. Человек приходит на ${server(A)}, а показать нечего. Сервер просит базу собрать страницу.`), seen);
    const others = moment(run, run.people[p][0] + 1);
    run.jobs.slice(1).forEach(([person], i) => {
      const a = i * (run.servers === 4 ? 350 : 110);
      others.people[person].come = a;
      others.messages.push({ server: byServer(run, person), to: 'db', out: true, a, b: a + F, end: a + F, tone: 'build', label: run.servers > 4 ? '?' : build });
      requested(person, a + F, others);
    });
    const last = run.jobs.at(-1)![0];
    tick(others, run.people[p][0], run.people[last][0]);
    step(t('Every server on its own', 'Каждый сервер сам по себе'), run.requests <= WORKERS
      ? t(`Each server sends its own request, because it knows nothing about the others. That makes ${run.requests}, exactly as many as the database can work on at once.`,
        `Каждый сервер шлёт свой запрос: о других он не знает. Всего ${run.requests}, и база как раз может собирать ${WORKERS} страницы одновременно.`)
      : t(`Each server sends its own request, because it knows nothing about the others. That makes ${run.requests}: the database works on ${WORKERS}, and ${run.requests - WORKERS} wait in the queue.`,
        `Каждый сервер шлёт свой запрос: о других он не знает. Всего ${run.requests}: база выполняет ${WORKERS}, ещё ${run.requests - WORKERS} ждут в очереди.`), others);
    const next = p + run.servers, s = moment(run, before(next));
    s.people[next].come = 0;
    fly(s, A, 'cache', true, 0, 'ask', ask);
    fly(s, A, 'cache', false, F, 'none', empty);
    tick(s, run.people[next][0], run.people[next][0]);
    step(t('One more person', 'Ещё один человек'), t(`Another person comes to ${server(A)}. That server has already asked the database, so it sends no second request. Both people wait for the same page.`,
      `На ${server(A)} приходит ещё один человек. Сервер уже попросил базу и второго запроса не шлёт: оба ждут одну и ту же страницу.`), s, [A]);
    const all = moment(run, done - 1), served = run.jobs.filter(j => run.people[j[0]][2] === 'waited');
    served.forEach(([person], i) => {
      const n = byServer(run, person), a = i * 200;
      all.jobs[i].done = a;
      fly(all, n, 'db', false, a, 'page', run.servers > 4 ? '✓' : page);
      all.people.forEach(x => { if (x.server === n && x.kind === 'waited') { if (x.come > 0) x.come = 0; x.end = a + F; } });
      if (!i) fly(all, n, 'cache', true, F, 'page', page);
    });
    all.copy.push([2 * F, 'fresh']);
    tick(all, done - 1, run.filled, 0, F);
    if (run.errors) {
      all.jobs.forEach((j, i) => { if (i >= WORKERS && i < 2 * WORKERS) j.start = (i - WORKERS) * 200; });
      const gone = 2 * F + 300, silent = new Set(run.jobs.slice(served.length).map(j => byServer(run, j[0])));
      all.people.forEach(x => { if (x.kind === 'late') { if (x.come > 0) x.come = 0; x.end = gone + 40 * ((x.server - B + run.servers) % run.servers); } });
      all.jobs.forEach(j => { if (silent.has(j.server)) j.left = gone; });
      const end = Math.max(...run.people.filter(x => x[2] === 'late').map(x => x[0] + x[1]));
      // Whoever comes after the page is ready gets it from the cache while the clock runs to the last error.
      run.people.forEach(([came, , kind], i) => { if (kind === 'now' && came > run.filled && came <= end) { const x = gone + 600 * (came - run.filled) / (end - run.filled); Object.assign(all.people[i], { come: x, end: x }); } });
      all.clock = between([[0, done - 1], [F, run.filled], [2 * F, run.filled], [gone + 600, end], [1e7, end]]);
      step(t('How it ended', 'Чем кончилось'), t(`A server waits for the database for at most ${fixed(PATIENCE, 2)} s (1.3 s in the results). The first ${served.length} pages were ready after 0.9 s. The other ${silent.size} servers ran out of time and never looked in the cache again: ${run.errors} people got an error.`,
        `Сервер ждёт базу не дольше ${sec(fixed(PATIENCE, 2))} с (в итогах это 1,3 с). Первые ${served.length} страницы были готовы через 0,9 с, а ${silent.size} серверов своих не дождались и в кэш больше не заглянули. ${run.errors} человек увидели ошибку.`), all);
      all.length = gone + 900;
    } else finish(t(`All ${run.requests} pages are ready, and everyone who waited got one. But the database built the same page ${run.requests} times and could do nothing else meanwhile.`,
      `Все ${run.requests} страницы готовы, люди дождались. Но база ${run.requests} раза собрала одно и то же и всё это время была занята целиком.`), all);
    return steps;
  }

  const stale = run.who === 'old', s = moment(run, before(p));
  s.copy = [[0, stale ? 'old' : 'none']];
  s.people[p].come = 0;
  fly(s, A, 'cache', true, 0, 'ask', ask);
  fly(s, A, 'cache', false, F, stale ? 'old' : 'none', stale ? old : empty);
  if (stale) s.people[p].end = 2 * F;
  fly(s, A, 'cache', true, 2 * F, 'mark', mark);
  s.mark.push([3 * F, A]);
  fly(s, A, 'db', true, 3 * F, 'build', build, true);
  requested(p, 4 * F, s);
  tick(s, run.people[p][0], run.people[p][0]);
  step(seen, stale
    ? t(`Here the cache does not delete an expired copy right away. ${Server(A)} shows it to the person, sets an “I am on it” flag and goes to the database for a new page.`,
      `Здесь кэш не удаляет устаревшую копию сразу. ${Server(A)} показывает её человеку, а сам ставит метку «собираю» и идёт в базу за новой.`)
    : t(`The cache has deleted the expired copy. ${Server(A)} finds nothing, sets an “I am on it” flag in the cache and asks the database to build the page.`,
      `Кэш удалил устаревшую копию. ${Server(A)} ничего не находит, ставит в кэше метку «собираю» и просит базу собрать страницу.`), s, [A]);
  const next = moment(run, before(q));
  next.people[q].come = 0;
  fly(next, B, 'cache', true, 0, 'ask', ask);
  fly(next, B, 'cache', false, F, stale ? 'old' : 'none', stale ? old : t('flag', 'метка'), true);
  if (stale) next.people[q].end = 2 * F;
  tick(next, run.people[q][0], run.people[q][0]);
  step(t('The next person', 'Следующий человек'), stale
    ? t(`${Server(B)} shows the old copy too. The flag is already there, so it does not go to the database.`,
      `${Server(B)} тоже показывает старую копию. Метка уже стоит, поэтому в базу он не идёт.`)
    : t(`${Server(B)} finds no copy either, but it sees the flag. It does not go to the database: it waits and keeps checking the cache.`,
      `${Server(B)} тоже не находит копию, но видит метку. В базу он не идёт: ждёт и раз за разом проверяет кэш.`), next, [B]);
  const end = arrives();
  if (stale) {
    const fresh = run.people.findIndex(x => x[0] > run.filled), n = byServer(run, fresh);
    run.people.forEach((x, i) => { if (x[0] < run.filled) Object.assign(end.people[i], { come: -1, end: -1 }); });
    end.people[fresh].come = 2 * F;
    end.people[fresh].end = 3 * F;
    fly(end, n, 'cache', false, 2 * F, 'fresh', page, true);
    finish(t(`The new page is in the cache, and the next person sees it. Until then, ${run.old} people saw the old one. Only one request went to the database.`,
      `Новая страница в кэше, и следующий человек видит уже её. А старую за это время ${plural(run.old, 'увидел', 'увидели', 'увидели')} ${run.old} ${plural(run.old, 'человек', 'человека', 'человек')}. В базу ушёл один запрос.`), end);
  } else {
    run.people.forEach((x, i) => { if (x[2] === 'waited') end.people[i].come = -1; });
    end.people.forEach(x => { if (x.kind === 'waited') x.end = x.server === A ? F : 3 * F; });
    for (let n = 0; n < run.servers; n++) if (n !== A) fly(end, n, 'cache', false, 2 * F, 'fresh', page);
    finish(t(`The page is in the cache, and the other servers take it from there. One request for everyone. The cost: ${run.waited} people waited, the longest for 0.9 s.`,
      `Страница в кэше, и остальные серверы берут её оттуда. Один запрос на всех. Цена: ${plural(run.waited, 'ждал', 'ждали', 'ждали')} ${run.waited} ${plural(run.waited, 'человек', 'человека', 'человек')}, дольше всего 0,9 с.`), end);
  }
  return steps;
}
