/** Turns the recorded arrival of a fifth cache server into scenes: people, shelves with copies and the database over time. */
import data from '../../labs/consistent-hashing/flow/lab.json';
import { fixed, glue } from './glue';

export type How = 'rest' | 'one' | 'many';
export type What = 'all' | 'same';
export interface Setup { how: How; what: What }
/** `full` was turned away by a busy server, `refused` by the database. */
type Answer = 'copy' | 'base' | 'full' | 'refused';
export interface Run extends Setup {
  /** Pages that changed servers. */
  moved: number;
  /** The server of every page with four and with five servers. */
  before: number[]; after: number[];
  /** All times are in milliseconds from the moment the fifth server joined. */
  people: [came: number, page: number, server: number, turn: number | null, served: number | null, took: number, answer: Answer][];
  /** Requests to the database; one without a start was refused. */
  jobs: [page: number, came: number, start: number | null, done: number | null][];
  /** The fewest and the most errors in all the repeats. */
  spread: [number, number];
}
export type Kind = 'now' | 'waited' | 'wrong';
/** `come`, `turn`, `served` and `end` are times on the screen, `came` is from the recording. */
export interface Person { server: number; page: number; kind: Kind; full: boolean; came: number; come: number; turn: number; served: number; end: number }
export interface Job { server: number; page: number; came: number; at: number; start: number; done: number; back: number; refused: boolean }
export type Tone = 'ask' | 'page' | 'no';
export interface Message { server: number; to: 'db' | 'people'; out: boolean; a: number; b: number; end: number; tone: Tone; label?: string }
export interface Scene {
  length: number; tail?: number;
  people: Person[]; jobs: Job[]; messages: Message[];
  /** When the fifth server joins. */
  join: number;
  clock: (v: number) => number;
  /** Pages drawn large, with their numbers. */
  big: number[];
  /** The pages and the servers this step is about. */
  only?: number; focus?: number[];
  /** Show who owns which piece of the scale. */
  scale?: boolean;
}
export interface Step { title: string; text: string; scene: Scene }

export const PEOPLE = 300;
export const PAGES = 100;
export const HOT = 1;
export const { recorded: RECORDED, workers: WORKERS, queue: QUEUE, repeats: REPEATS } = data;
/** How many people a second a server can answer, and how many pages a second the database can build. */
export const SERVER_RATE = Math.floor(1000 / data.answer);
export const DB_RATE = Math.round(1000 * WORKERS / data.query);
export const SCALES = data.scales as unknown as Record<'one' | 'many', [end: number, server: number][]>;
const runs = data.runs as unknown as Run[];
export const find = (s: Setup) => runs.find(r => r.how === s.how && r.what === s.what)!;

const kind = ([, , , , , took, answer]: Run['people'][number]): Kind => answer === 'full' || answer === 'refused' ? 'wrong' : took > data.waited ? 'waited' : 'now';
/** The most requests that came to the database within one second. */
export const peak = (came: number[]) => Math.max(0, ...came.map(t => came.filter(x => x >= t && x < t + 1000).length));
export function busiest(servers: number[]) {
  const count = [1, 2, 3, 4, 5].map(s => servers.filter(x => x === s).length), most = Math.max(...count);
  return { server: count.indexOf(most) + 1, share: Math.round(100 * most / servers.length) };
}
export interface Totals { peak: number; server: number; share: number; errors: number; full: number; refused: number; waited: number }
const known = new Map<Run, Totals>();
export function totals(run: Run): Totals {
  if (!known.has(run)) {
    const count = (answer: Answer) => run.people.filter(p => p[6] === answer).length, full = count('full'), refused = count('refused');
    known.set(run, { peak: peak(run.jobs.map(j => j[1])), ...busiest(run.people.filter(p => p[0] >= 0).map(p => p[2])),
      full, refused, errors: full + refused, waited: run.people.filter(p => kind(p) === 'waited').length });
  }
  return known.get(run)!;
}

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    how: { rest: t('By the remainder', 'По\u00a0остатку от\u00a0деления'), one: t('One big piece each', 'По\u00a0одному куску'), many: t('Many small pieces each', 'По\u00a0многу кусков') } as Record<How, string>,
    what: { all: t('Different pages', 'Разные страницы'), same: t('40 in 100 open the same page', '40 из 100 открывают одну и ту же страницу') } as Record<What, string>,
    start: { title: t('Will a fifth server help?', 'Станет ли легче с пятым сервером?'), button: t('Add the fifth server', 'Подключить пятый сервер'),
      text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке') },
  };
}

/** How the server of a page is found, as list items; steps the previous way did not have are marked. */
export function path(how: How, ru: boolean, before: How = how) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const spot = [t('Find the page’s place on a scale. It never changes', 'Посчитать место страницы на шкале. Оно не меняется никогда'), 'hash(11)'];
  const load = [t('No copy? Get the page from the database (0.13\u00a0s) and save a copy', 'Копии нет? Взять страницу в базе (0,13\u00a0с) и сохранить копию'), 'SELECT …'];
  const steps: Record<How, string[][]> = {
    rest: [[t('Divide the page number by the number of servers', 'Разделить номер страницы на число серверов'), t('11 / 5: remainder 1', '11 : 5, остаток 1')],
      [t('The remainder is the server number; 0 means the last server', 'Остаток — это номер сервера. Остаток 0 — последний сервер')], load],
    one: [spot, [t('The scale is cut into pieces, one per server. Find whose piece the page is on', 'Шкала поделена на куски, по одному на сервер. Найти, в чей кусок попала страница')], load],
    many: [spot, [t('The scale is cut into small pieces, 128 per server. Find whose piece the page is on', 'Шкала поделена на мелкие куски, по 128 на сервер. Найти, в чей кусок попала страница')], load],
  };
  const old = steps[before].map(x => x[0]);
  return steps[how].map(([text, code]) => `<li class="${old.includes(text) ? '' : 'new'}">${text}${code ? `<code>${code}</code>` : ''}</li>`).join('');
}

const never = Infinity;
const popular = (run: Run) => run.what === 'same' ? [HOT] : [];

/**
 * The whole run, slowed down, with a stop while the fifth server joins. In the recording a message takes about a millisecond,
 * so on the screen its way is stretched, and everything in the database is shown later by the length of that way.
 */
export function rush(run: Run): Scene {
  const pace = 4, far = 300, start = 300, pause = 1700;
  const from = -run.people[0][0], join = start + from * pace;
  const v = (t: number) => start + (t + from) * pace + (t >= 0 ? pause : 0);
  const messages: Message[] = [], landed = new Map<number, number>();
  const jobs = run.jobs.map(([page, came, begun, done]): Job => {
    const server = run.after[page - 1], at = v(came) + far, end = done === null ? at : v(done) + far;
    messages.push({ server, to: 'db', out: true, a: at - far, b: at, end: at, tone: 'ask' },
      { server, to: 'db', out: false, a: end, b: end + far, end: end + far, tone: begun === null ? 'no' : 'page' });
    if (done !== null) landed.set(page, end + far);
    return { server, page, came, at, start: begun === null ? never : v(begun) + far, done: end, back: end + far, refused: begun === null };
  });
  const people = run.people.map((p): Person => {
    const [came, page, server, turn, served, took, answer] = p, come = v(came);
    const end = answer === 'full' ? come : answer === 'copy' ? Math.max(v(served!), came < 0 ? 0 : landed.get(page) ?? 0) : v(came + took) + 2 * far;
    return { server, page, came, come, kind: kind(p), full: answer === 'full', turn: turn === null ? never : v(turn), served: served === null ? never : v(served), end };
  });
  const over = Math.max(...people.map(p => p.end), ...jobs.map(j => j.back));
  const calm = Math.max(...jobs.map(j => j.back)) + 500;
  return { length: over + 300, tail: totals(run).errors ? undefined : calm, people, jobs, messages, join, big: popular(run),
    clock: between([[0, -from], [start, -from], [join, 0], [join + pause, 0], [join + pause + 1e6, 1e6 / pace]]) };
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
  return { length: 0, messages: [], join: t < 0 ? never : -1, big: popular(run), clock: () => t,
    people: run.people.map((p): Person => ({ server: p[2], page: p[1], kind: kind(p), full: p[6] === 'full', came: p[0],
      come: past(p[0]), turn: past(p[3]), served: past(p[4]), end: past(p[0] + p[5]) })),
    jobs: run.jobs.map(([page, came, begun, done]): Job => ({ server: run.after[page - 1], page, came, refused: begun === null,
      at: past(came), start: past(begun), done: past(done ?? came), back: past(done ?? came) })) };
}

/** The same recording step by step. `brief` skips what the reader has already seen with the same way to split the pages. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const F = 900, steps: Step[] = [], { how, moved, before, after } = run, sum = totals(run);
  const sec = (ms: number, digits: number) => { const s = fixed(ms, digits); return ru ? s.replace('.', ',') : s; };
  const step = (title: string, text: string, scene: Scene, length = 0) => {
    scene.length = Math.max(length, ...scene.messages.map(m => m.b)) + 100;
    steps.push({ title, text: glue(text).replace(/((?:server|page|сервер|страниц)\S*) (\d)/gi, '$1 $2'), scene });
  };
  const fly = (s: Scene, server: number, to: Message['to'], out: boolean, a: number, tone: Tone, label: string, stay = false) =>
    s.messages.push({ server, to, out, a, b: a + F, end: stay ? never : a + F, tone, label });
  const want = (page: number) => t(`page ${page}?`, `стр. ${page}?`), ready = t('page', 'страница'), no = t('error', 'ошибка');
  const index = (test: (p: Run['people'][number]) => boolean) => run.people.findIndex(test);

  /** Someone opens a page that has got a new server: nothing is there yet. */
  const missing = (title: string, text: (page: number, server: number, wait: string) => string) => {
    const i = index(p => p[6] === 'base'), [came, page, server, , , took] = run.people[i], s = moment(run, came - 1), job = s.jobs[run.jobs.findIndex(j => j[0] === page)];
    s.join = -1;
    s.big = [page, ...s.big.filter(x => x !== page)];
    s.focus = [server];
    Object.assign(s.people[i], { come: F, turn: F, served: F, end: 5 * F });
    fly(s, server, 'people', false, 0, 'ask', want(page));
    fly(s, server, 'db', true, F, 'ask', want(page));
    Object.assign(job, { at: 2 * F, start: 2 * F, done: 3 * F, back: 4 * F });
    fly(s, server, 'db', false, 3 * F, 'page', ready);
    fly(s, server, 'people', true, 4 * F, 'page', ready);
    s.clock = between([[0, came], [2 * F, came], [3 * F, run.people[i][0] + run.people[i][5]], [1e7, run.people[i][0] + run.people[i][5]]]);
    step(title, text(page, server, t((took / 1000).toFixed(2), (took / 1000).toFixed(2).replace('.', ','))), s);
  };
  /** The first person the database turns away. */
  const flood = () => {
    const n = run.jobs.findIndex(j => j[2] === null), [page, came] = run.jobs[n], server = after[page - 1], s = moment(run, came);
    const i = index(p => p[6] === 'refused' && p[1] === page);
    fly(s, server, 'db', true, 0, 'ask', want(page));
    Object.assign(s.jobs[n], { at: F, done: F, back: 2 * F });
    fly(s, server, 'db', false, F, 'no', no);
    fly(s, server, 'people', true, 2 * F, 'no', no, true);
    s.people[i].end = 3 * F;
    s.big = [page, ...s.big.filter(x => x !== page)];
    s.focus = [server];
    s.clock = () => came;
    step(t(`${sec(came, 1)} s after server 5 joined`, `Через ${sec(came, 1)} с после подключения`), t(`${run.what === 'all' ? 'Another person' : 'Someone'} opens page ${page}. The database is already working on ${WORKERS} requests, ${QUEUE} more wait in the queue, and there is no more room. The person gets an error, and no copy is made.`,
      `${run.what === 'all' ? 'Другой человек' : 'Кто-то'} открывает страницу ${page}. База уже выполняет ${WORKERS} запроса, ещё ${QUEUE} ждут, и мест больше нет. Человек получает ошибку, а копия не появится.`), s);
  };
  /** The first person a busy server turns away after the fifth one has joined. */
  const crowded = (title: string, text: (server: number, page: number) => string, since = 0) => {
    const i = index(p => p[0] > since && p[6] === 'full' && (run.what === 'all' || p[1] === HOT)), [came, page, server] = run.people[i], s = moment(run, came - 1);
    s.join = -1;
    s.focus = [server];
    fly(s, server, 'people', false, 0, 'ask', want(page));
    fly(s, server, 'people', true, F, 'no', no, true);
    Object.assign(s.people[i], { come: F, end: F });
    s.clock = () => came;
    step(title, text(server, page), s);
  };
  const joining = (s = moment(run, -1)) => { s.join = 700; s.clock = v => v < 700 ? -1 : 0; return s; };

  if (how === 'rest' && !brief && run.what === 'all') {
    const page = run.people[index(p => p[6] === 'base')][1], a = before[page - 1], b = after[page - 1], s = joining();
    s.big = [page, ...s.big.filter(x => x !== page)];
    s.only = page;
    s.focus = [a, b];
    const rest = (n: number) => t(`${page} divided by ${n} leaves ${page % n}`, `${page} делим на ${n}, остаток ${page % n}`);
    step(t(`Take page ${page}`, `Возьмём страницу ${page}`), t(`With four servers its copy was on server ${a}: ${rest(4)}. Now there are five servers, and ${rest(5)}. So from now on people look for it on server ${b}.`,
      `Пока серверов было четыре, копия лежала на сервере ${a}: ${rest(4)}. Теперь серверов пять: ${rest(5)}. Искать её станут на сервере ${b}.`), s, 2100);
  }
  if (how === 'rest' && !brief) {
    const all = run.what === 'all';
    step(all ? t('The same with most pages', 'То же у большинства страниц') : t('The fifth server joins', 'Подключили пятый сервер'), (all ? '' : t('The page number used to be divided by 4, now it is divided by 5. ', 'Номер страницы делили на 4, теперь на 5. ')) + t(`${moved} of ${PAGES} pages changed servers. The copies are still on the old servers, where nobody looks any more, and the new places are empty. The old copies are not drawn after this step.`,
      `Сервер сменился у ${moved} страниц из ${PAGES}. Копии остались на старых серверах, где их больше не ищут, а на новых местах пусто. Дальше старые копии не рисуем.`), joining(), 2100);
  }
  if (how === 'rest' && run.what === 'all') {
    missing(t('The first person to find no copy', 'Первый, кому не хватило копии'), (page, server, wait) => t(`Someone opens page ${page}. Server ${server} does not have it, so it asks the database. The person waits ${wait} s: first in the queue at the server, then for the database, which takes 0.13 s. A copy stays on the server.`,
      `Кто-то открывает страницу ${page}. Копии на сервере ${server} нет, и сервер идёт в базу. Человек ждёт ${wait} с: сначала своей очереди на сервере, потом ответа базы, ей нужно 0,13 с. Копия остаётся на сервере.`));
    flood();
  }
  if (how === 'rest' && run.what === 'same') flood();

  if (how !== 'rest' && (!brief || how === 'one' && run.what === 'all')) {
    const pages = (n: number) => t(`${n} ${n === 1 ? 'page' : 'pages'}`, `${n} ${plural(n, 'страница', 'страницы', 'страниц')}`);
    if (how === 'one') {
      const s = moment(run, -1), big = totals(find({ how, what: 'all' })).server, n = before.filter(x => x === big).length;
      s.scale = true;
      if (run.what === 'all') {
        s.focus = [big];
        step(t('Four servers, four pieces', 'Четыре сервера, четыре куска'), t(`Every page has its own place on the scale. The scale is cut into pieces, one for each server. Where the cuts fall is a matter of chance, and server ${big} got ${n} of ${PAGES} pages.`,
          `У каждой страницы своё место на шкале. Шкала разрезана на куски, по одному на сервер. Где пройдёт разрез — дело случая, и серверу ${big} досталось ${pages(n)} из ${PAGES}.`), s, 300);
      }
      const j = joining(), donor = before[after.findIndex((x, i) => x !== before[i])];
      j.scale = true;
      if (!brief) step(t('The fifth server joins', 'Подключили пятый сервер'), t(`It cut its piece from server ${donor} only and took ${pages(moved)}. All the other copies are where they were, so the database has almost nothing to do. But server ${big} still has ${pages(n)}.`,
        `Он отрезал себе кусок только у сервера ${donor} и забрал ${pages(moved)}. Остальные копии на своих местах, и у базы почти нет работы. Но у сервера ${big} как было ${pages(n)}, так и осталось.`), j, 2100);
    } else {
      const j = joining();
      j.scale = true;
      step(t('The fifth server joins', 'Подключили пятый сервер'), t(`The scale is cut into small pieces, 128 for each server. There are only ${PAGES} pages, so many pieces are empty. The new server took a little from each of the four and got ${pages(moved)}. The other copies are where they were.`,
        `Шкала разрезана на мелкие куски, по 128 на сервер. Страниц всего ${PAGES}, поэтому многие куски пустые. Новый взял понемногу у каждого из четырёх, и ему досталось ${pages(moved)}. Остальные копии на месте.`), j, 2100);
    }
  }
  if (run.what === 'all') {
    if (how === 'one') crowded(t('But the big piece is still there', 'А большой кусок остался'), server => t(`${sum.share} people in 100 go to server ${server}, and it can handle ${SERVER_RATE}. All ${QUEUE} places in its queue are taken, so the next person gets an error.`,
      `К серверу ${server} идут ${sum.share} ${plural(sum.share, 'человек', 'человека', 'человек')} из 100, а успевает он ${SERVER_RATE}. Все ${QUEUE} мест в очереди заняты, и следующий получает ошибку.`));
    if (how === 'many') {
      missing(t('The first person to find no copy', 'Первый, кому не хватило копии'), (page, server) => t(`Someone opened page ${page}, which now belongs to server ${server}. That server is new and had no copy, so it fetched the page from the database while the person waited. Now the copy is there.`,
        `Кто-то открыл страницу ${page}, теперь она у сервера ${server}. Он новый, копии у него не было, поэтому он сходил в базу, а человек подождал. Теперь копия на месте.`));
      const last = run.jobs.at(-1)!, i = index(p => p[1] === last[0] && p[6] === 'base'), s = moment(run, last[3]! - 1), job = s.jobs.at(-1)!;
      job.done = 0;
      job.back = F;
      fly(s, job.server, 'db', false, 0, 'page', ready);
      fly(s, job.server, 'people', true, F, 'page', ready);
      s.people[i].end = 2 * F;
      s.focus = [job.server];
      s.clock = () => last[3]!;
      step(t(`${sec(last[3]!, 1)} s after server 5 joined`, `Через ${sec(last[3]!, 1)} с после подключения`), t(`The new server has collected all its copies. At the peak the database got ${sum.peak} requests a second, and it can handle ${DB_RATE}, so nobody was refused. The cost: ${sum.waited} people waited.`,
        `Новый сервер собрал все свои копии. На пике в базу приходило ${sum.peak} запросов в секунду, а успевает она ${DB_RATE}, поэтому отказов нет. Цена: ${sum.waited} ${plural(sum.waited, 'человек ждал', 'человека ждали', 'человек ждали')}.`), s);
    }
  } else {
    // Someone who came at the very moment a place became free would make the line look longer than it can be.
    const room = (came: number, server: number) => moment(run, came - 1).people.filter(p => p.server === server && !p.full && p.come < 0 && p.turn > 0).length < QUEUE;
    const i = index(p => p[0] > 0 && p[1] === HOT && p[6] !== 'full' && room(p[0], p[2])), [came, , server] = run.people[i], s = moment(run, came - 1);
    const old = before[HOT - 1];
    fly(s, server, 'people', false, 0, 'ask', want(HOT));
    Object.assign(s.people[i], { come: F, turn: never, served: never, end: never });
    s.join = -1;
    s.focus = [server];
    s.clock = () => came;
    const again = how === 'rest' ? t('Back to the start. ', 'Вернёмся к началу. ') : '';
    step(t('The popular page', 'Популярная страница'), again + (old === server
      ? t(`40 people in 100 open page ${HOT}. As before, it is on server ${server}. They all go there: some wait in the queue, and when it is full, the rest are refused.`,
        `40 человек из 100 открывают страницу ${HOT}. Она, как и раньше, на сервере ${server}. Все они идут туда: кто-то ждёт в очереди, а когда она полна, остальные получают отказ.`)
      : t(`40 people in 100 open page ${HOT}. Its place on the scale now belongs to server ${server}. They used to crowd at server ${old}, and now they all come here.`,
        `40 человек из 100 открывают страницу ${HOT}. Её место на шкале теперь у сервера ${server}. Раньше все они шли на сервер ${old}, а теперь идут сюда.`)), s);
    crowded(t('One server for everyone', 'Один сервер на всех'), n => t(`These 40 and ${sum.share - 40} more, who want other pages, go to server ${n}: ${sum.share} people in 100. It can handle ${SERVER_RATE}. The queue is full, so the next person gets an error. Nobody looks for this page on the other servers.`,
      `К серверу ${n} идут эти 40 и ещё ${sum.share - 40} за другими страницами. Всего ${sum.share} из 100, а успевает он ${SERVER_RATE}. Очередь полна, и следующий получает ошибку. На других серверах эту страницу не ищут.`), came);
  }
  return steps;
}
