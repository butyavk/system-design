/** Turns the recorded celebrity's and friend's posts into scenes: copies, the post store and one reader's feed over time. */
import data from '../../labs/news-feed-fan-out/flow/lab.json';
import { fixed, glue } from './glue';

export type How = 'copy' | 'open' | 'mix';
export type Who = 'one' | 'many';
export interface Setup { how: How; who: Who }
type Range = [least: number, most: number];
/** All times are in milliseconds from the moment of the two posts. */
export interface Run extends Setup {
  /** How long the friend's post took to become available to our reader, and the longest our reader waited for a feed. */
  delay: number; slowest: number;
  /** Failed attempts to open a feed, for all readers together. */
  failed: number; copies: number;
  posted: [star: number, friend: number]; queued: [star: number, friend: number]; arrived: number;
  opens: [came: number, took: number, many: number, failed: number, mine: number, star: number, friend: number][];
  /** Requests to the store; one without a start was refused. */
  jobs: [came: number, start: number | null, done: number | null, authors: number][];
  batches: [done: number, friend: number, copies: number][];
  spread: Record<'delay' | 'slowest' | 'failed' | 'copies', Range>;
}

export type Place = 'you' | 'ready' | 'store' | 'queue' | 'star' | 'friend';
export type Tone = 'star' | 'friend' | 'ask' | 'feed' | 'no';
export interface Message { from: Place; to: Place; a: number; b: number; end: number; tone: Tone; label?: string; mine?: boolean;
  /** Where along the box it travels, from 0 to 1: a crowd must not walk in single file. */
  spot?: number }
export type Look = 'yes' | 'no' | 'lost';
/** Everything here but `took` and the counts is a time on the screen. */
export interface Scene {
  length: number; tail?: number;
  messages: Message[];
  /** When each post got into the store and its copies into the line. */
  saved: [star: number, friend: number]; queued: [star: number, friend: number];
  batches: { left: number; landed: number; friend: boolean; copies: number }[];
  jobs: { at: number; start: number; done: number; refused: boolean }[];
  /** Every time our reader opened the feed. */
  cells: { at: number; look: Look; took: number }[];
  /** How long the friend's post has been on its way. */
  waited: (v: number) => number;
  arrived: number;
  focus?: Place[];
}
export interface Step { title: string; text: string; scene: Scene }

export const RECORDED = data.recorded, REPEATS = data.repeats, RATE = data.rate, OPENS = data.opens, SLOTS = data.slots, LINE = data.line;
export const [STAR, FRIEND] = data.followers;
/** An account with more followers is a celebrity here. */
export const LIMIT = 500;
const runs = data.runs as unknown as Run[];
export const ALL = runs[0].opens.length;
export const CELLS = runs[0].opens.filter(o => o[4]).length;
export const find = (s: Setup) => runs.find(r => r.how === s.how && r.who === s.who)!;
export const celebrities = (who: Who) => who === 'one' ? 1 : 24;
/** Everyone follows eight friends as well. */
export const authors = (who: Who) => 8 + celebrities(who);
/** Everyone whose posts are in your feed, in words. */
const followed = (who: Who, ru: boolean) => {
  const stars = celebrities(who);
  return ru ? `8 друзей и ${stars} ${stars === 1 ? 'знаменитости' : 'знаменитостей'}` : `8 friends and ${stars} ${stars === 1 ? 'celebrity' : 'celebrities'}`;
};

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const number = (n: number) => ru ? String(n).replace(/(\d{2,})(?=\d{3}$)/, '$1 ') : n.toLocaleString('en-US');
  const seconds = (ms: number, digits: number) => `${ru ? fixed(ms, digits).replace('.', ',') : fixed(ms, digits)} ${t('s', 'с')}`;
  return {
    number,
    how: { copy: t('Copy it to every follower', 'Копируем каждому'), open: t('Collect posts on open', 'Собираем при открытии'),
      mix: t('Copy all except celebrity posts', 'Копируем всё, кроме постов знаменитостей') } as Record<How, string>,
    who: { one: t('1\u00a0celebrity', '1\u00a0знаменитость'), many: t('24 celebrities', '24 знаменитости') } as Record<Who, string>,
    start: { title: t('When will you see your friend’s post?', 'Когда вы увидите пост друга?'), button: t('Publish both posts', 'Опубликовать посты'),
      text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке') },
    /** How long the friend's post took. */
    delay: (ms: number) => ms < 50 ? `0 ${t('s', 'с')}` : seconds(ms, 1),
    /** The upper limit of something that took this long: rounded up, or “up to” would not be true. */
    top: (ms: number) => ms < 10 ? ms : Math.ceil(ms / 10) * 10,
    /** The lower limit: rounded down for the same reason. */
    bottom: (ms: number) => ms < 10 ? ms : Math.floor(ms / 10) * 10,
    /** How long a feed took to open: much shorter, so with one more digit. */
    open: (ms: number) => ms < 10 ? `<${seconds(10, 2)}` : seconds(ms, 2),
    /** The same inside a sentence. */
    within: (ms: number) => ms < 10 ? t(`less than ${seconds(10, 2)}`, `меньше ${seconds(10, 2)}`) : seconds(ms, 2),
  };
}

/** What the service does for a post and for a feed, as list items; steps the previous setup did not have are marked. */
export function path({ how, who }: Setup, ru: boolean, before: Setup = { how, who }) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const list = ({ how, who }: Setup): string[][] => {
    const save = [t('A new post: save it once', 'Новый пост: сохранить один раз'), 'INSERT post'];
    const ready = [t('A feed is opened: show the ready one', 'Открыли ленту: показать готовую'), 'get feed'];
    if (how === 'copy') return [save, [t('Put a copy for every follower in the queue', 'Поставить в очередь копию каждому'), 'enqueue copies'], ready];
    if (how === 'open') return [save, [t(`A feed is opened: read the posts of ${followed(who, false)}`, `Открыли ленту: прочитать посты ${followed(who, true)}`), `SELECT … × ${authors(who)}`]];
    return [save, [t(`Fewer than ${LIMIT} followers: put the copies in the queue`, `Подписчиков меньше ${LIMIT}: поставить копии в очередь`), 'enqueue copies'], [t('A feed is opened: take the ready one', 'Открыли ленту: взять готовую'), 'get feed'],
      [who === 'one' ? t('Add the posts of the celebrity you follow', 'Добавить посты знаменитости') : t('Add the posts of the 24 celebrities you follow', 'Добавить посты 24 знаменитостей'), `SELECT … × ${celebrities(who)}`]];
  };
  const known = list(before).map(x => x[0]);
  return list({ how, who }).map(([text, code]) => `<li class="${known.includes(text) ? '' : 'new'}">${text}<code>${code}</code></li>`).join('');
}

const never = Infinity;
const look = (o: Run['opens'][number]): Look => o[3] ? 'lost' : o[6] ? 'yes' : 'no';
const mine = (run: Run) => run.opens.filter(o => o[4]);

/** The way of a message on the screen of a full run. In the recording it takes about a millisecond. */
const WAY = 260;
/** The two posts and what follows, in real time. Every leg of a way is stretched, so what comes next is shown later by as much. */
export function rush(run: Run): Scene {
  const from = 300 - run.opens[0][0], v = (t: number) => from + t, messages: Message[] = [];
  const send = (from: Place, to: Place, a: number, tone: Tone, own = false, spot?: number) => { messages.push({ from, to, a, b: a + WAY, end: a + WAY, tone, mine: own, spot }); };
  const [star, friend] = run.posted;
  send('star', 'store', v(star), 'star');
  // The two posts are milliseconds apart; the eye needs a little more.
  const gap = 200;
  send('friend', 'store', v(friend) + gap, 'friend');
  if (run.how === 'copy') send('star', 'queue', v(star), 'star');
  if (run.how !== 'open') send('friend', 'queue', v(friend) + gap, 'friend');
  const spread = (i: number) => i * .618 % 1;
  const batches = run.batches.map(([done, isFriend, copies], i) => {
    const left = v(done) + 2 * WAY;
    send('queue', 'ready', left, isFriend ? 'friend' : 'star', false, spread(i));
    return { left, landed: left + WAY, friend: !!isFriend, copies };
  });
  const jobs = run.jobs.map(([came, start, done]) => ({ at: v(came) + 3 * WAY, start: start === null ? never : v(start) + 3 * WAY, done: done === null ? never : v(done) + 3 * WAY, refused: start === null }));
  const cells: Scene['cells'] = [];
  for (const [i, o] of run.opens.entries()) {
    const come = v(o[0]) + 2 * WAY, back = v(o[0] + o[1]) + 3 * WAY, own = !!o[4];
    const places: Place[] = run.how === 'copy' ? ['ready'] : run.how === 'open' ? ['store'] : ['ready', 'store'];
    for (const place of places) {
      send('you', place, come, 'ask', own, spread(i));
      send(place, 'you', back, o[3] && place === 'store' ? 'no' : 'feed', own, spread(i));
    }
    if (own) cells.push({ at: back + WAY, look: look(o), took: o[1] });
  }
  const saved: Scene['saved'] = [v(star) + WAY, v(friend) + gap + WAY], arrived = run.how === 'open' ? saved[1] : v(run.arrived) + 3 * WAY;
  const length = Math.max(...messages.map(m => m.b)) + 300;
  return { length, tail: run.how === 'mix' ? arrived + 2500 : undefined, messages, saved, queued: [run.how === 'copy' ? saved[0] : never, run.how === 'open' ? never : saved[1]],
    batches, jobs, cells, arrived, waited: x => run.delay * Math.max(0, Math.min(1, (x - saved[1]) / Math.max(1, arrived - saved[1]))) };
}

/** The recorded state at one moment: everything that has already happened, nothing on the way. */
function moment(run: Run, t: number): Scene {
  const was = (x: number | null) => x !== null && x <= t ? -1 : never;
  return { length: 0, messages: [], saved: [was(run.posted[0]), was(run.posted[1])],
    queued: [run.how === 'copy' ? was(run.queued[0]) : never, run.how === 'open' ? never : was(run.queued[1])],
    batches: run.batches.map(([done, friend, copies]) => ({ left: was(done), landed: was(done), friend: !!friend, copies })),
    jobs: run.jobs.map(([came, start, done]) => ({ at: was(came), start: was(start), done: was(done), refused: start === null })),
    cells: mine(run).map(o => ({ at: was(o[0] + o[1]), look: look(o), took: o[1] })),
    arrived: was(run.arrived), waited: () => Math.max(0, Math.min(run.delay, t - run.posted[1])) };
}

/** The same recording step by step, one message at a time. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en, w = words(ru), F = 900, steps: Step[] = [];
  const count = (n: number) => t(`${w.number(n)} copies`, `${w.number(n)} ${plural(n, 'копия', 'копии', 'копий')}`);
  const post = t('post', 'пост'), feed = t('feed?', 'лента?');
  const step = (title: string, text: string, scene: Scene, focus: Place[]) => {
    scene.length = Math.max(...scene.messages.map(m => m.b), 0) + 100;
    scene.focus = focus;
    steps.push({ title, text: glue(text), scene });
  };
  const fly = (s: Scene, from: Place, to: Place, a: number, tone: Tone, label: string, stay = false) =>
    s.messages.push({ from, to, a, b: a + F, end: stay ? never : a + F, tone, label });
  const [star, friend] = run.posted, [first] = mine(run);
  const stars = t('The celebrity publishes a post', 'Пишет знаменитость'), friends = brief ? t('Your friend posts right after the celebrity', 'Сразу за знаменитостью пишет друг') : t('Your friend posts right after', 'Сразу за ней пишет друг'), opens = t('You open your feed', 'Вы открываете ленту');
  /** The state before our reader's open, whose answer comes at the end of the step. */
  const before = (o: Run['opens'][number]) => {
    const s = moment(run, o[0]);
    return { s, cell: s.cells[mine(run).indexOf(o)] };
  };

  if (run.how === 'copy') {
    if (!brief) {
      const s = moment(run, star - 1);
      fly(s, 'star', 'store', 0, 'star', post);
      fly(s, 'star', 'queue', F, 'star', count(STAR));
      s.saved[0] = F;
      s.queued[0] = 2 * F;
      step(stars, t(`The post is saved once. But every follower needs a copy, and that makes ${w.number(STAR)}. All of them join the queue.`,
        `Пост сохранили один раз. Но копия нужна каждому подписчику, а это ${w.number(STAR)} штук. Все они встали в очередь.`), s, ['star', 'store', 'queue']);
      const f = moment(run, star - 1);
      f.saved[0] = f.queued[0] = -1;
      fly(f, 'friend', 'store', 0, 'friend', post);
      fly(f, 'friend', 'queue', F, 'friend', count(FRIEND));
      f.saved[1] = F;
      f.queued[1] = 2 * F;
      step(friends, t(`Your friend’s post needs only ${FRIEND} copies. But there is a single queue, so they stand behind the celebrity’s ${w.number(STAR)}.`,
        `Посту друга нужно всего ${FRIEND} копий. Но очередь одна, и они встали за ${w.number(STAR)} копиями знаменитости.`), f, ['friend', 'store', 'queue']);
    }
    const { s, cell } = before(first), done = run.batches.filter(b => !b[1] && b[0] <= first[0]).reduce((n, b) => n + b[2], 0);
    fly(s, 'you', 'ready', 0, 'ask', feed);
    fly(s, 'ready', 'you', F, 'feed', t('not there', 'поста нет'), true);
    cell.at = 2 * F;
    step(opens, t(`A ready feed opens in ${w.within(first[1])}. But your friend’s post is not there: ${w.number(STAR - done)} of the celebrity’s copies are still ahead of it.`,
      `Готовая лента открылась ${first[1] < 10 ? `быстрее чем за ${w.open(10)}` : `за ${w.open(first[1])}`}. Но поста друга в ней нет: впереди ещё ${w.number(STAR - done)} ${plural(STAR - done, 'копия', 'копии', 'копий')} знаменитости.`), s, ['ready', 'queue']);
    const sees = mine(run).find(o => o[6])!, end = moment(run, run.arrived - 1), at = mine(run).indexOf(sees);
    const batch = end.batches[run.batches.findIndex(b => b[0] >= run.arrived - 1)] ?? end.batches.at(-1)!;
    batch.left = 0;
    batch.landed = end.arrived = F;
    end.waited = x => x < F ? run.delay - 1 : run.delay;
    fly(end, 'queue', 'ready', 0, 'friend', t('your friend’s', 'пост друга'));
    fly(end, 'you', 'ready', F, 'ask', feed);
    fly(end, 'ready', 'you', 2 * F, 'friend', t('it is here', 'пост здесь'), true);
    mine(run).forEach((o, i) => { if (i < at && o[0] < sees[0]) end.cells[i].at = -1; });
    end.cells[at].at = 3 * F;
    step(t(`${w.delay(run.delay)} after the post`, `Через ${w.delay(run.delay)} после поста`), t(`The service made all ${w.number(STAR)} of the celebrity’s copies and only then got to your friend’s. Now the post is in your feed.`,
      `Сервис сделал все ${w.number(STAR)} копий знаменитости и только потом дошёл до друга. Теперь его пост есть в вашей ленте.`), end, ['ready', 'queue']);
    return steps;
  }

  if (run.how === 'open') {
    if (!brief) {
      const s = moment(run, star - 1);
      fly(s, 'star', 'store', 0, 'star', post);
      fly(s, 'friend', 'store', F, 'friend', post);
      s.saved = [F, 2 * F];
      s.arrived = 2 * F;
      step(t('Both of them post', 'Пишут оба'), t('Each post is saved once. There are no copies, so your friend’s post has nothing to wait for. But the store is already busy: people are opening their feeds.',
        'Каждый пост сохранили один раз. Копий никто не делает, и посту друга нечего ждать. Но хранилище уже занято: люди открывают ленты.'), s, ['star', 'friend', 'store']);
    }
    const good = mine(run).find(o => !o[3])!, { s, cell } = before(good), n = authors(run.who);
    const job = run.jobs.find(j => j[3] === n && j[2] !== null && Math.abs(j[2] - good[0] - good[1]) < 12 && j[0] >= good[0])!;
    fly(s, 'you', 'store', 0, 'ask', feed);
    fly(s, 'store', 'you', 2 * F, 'friend', t('it is here', 'пост здесь'), true);
    cell.at = 3 * F;
    step(opens, t(`There is no ready feed, so the store builds one from the posts of ${followed(run.who, false)}. It opened in ${w.within(good[1])}: ${w.open(job[2]! - job[1]!)} was reading, the rest was waiting. Your friend’s post is there.`,
      `Готовой ленты нет. Хранилище собирает её из постов ${followed(run.who, true)}. Лента открылась за ${w.within(good[1])}: ${w.open(job[2]! - job[1]!)} заняло чтение, остальное — ожидание. Пост друга на месте.`), s, ['store']);
    const refused = run.jobs.findIndex(j => j[1] === null && j[0] > good[0] + good[1]), full = moment(run, run.jobs[refused][0] - 1);
    fly(full, 'you', 'store', 0, 'ask', feed);
    fly(full, 'store', 'you', F, 'no', t('refused', 'отказ'), true);
    full.jobs[refused].at = F;
    step(t('Everybody opens feeds', 'Ленты открывают все'), t(`${OPENS} feeds are opened every second. The store collects ${SLOTS} at a time, and ${LINE} more wait. There is no more room, so the next person gets nothing. In this run ${run.failed} of ${ALL} attempts to open a feed failed.`,
      `Каждую секунду открывают ${OPENS} ${plural(OPENS, 'ленту', 'ленты', 'лент')}. Хранилище собирает ${SLOTS} сразу, ещё ${LINE} ждут. Мест больше нет, и следующему отказано. За весь прогон ленту не удалось открыть в ${run.failed} ${plural(run.failed, 'случае', 'случаях', 'случаях')} из ${ALL}.`), full, ['store']);
    return steps;
  }

  if (!brief) {
    const s = moment(run, star - 1);
    fly(s, 'star', 'store', 0, 'star', post);
    s.saved[0] = F;
    step(stars, t(`The celebrity has ${w.number(STAR)} followers, more than ${LIMIT}. So the post is only saved, and nobody gets a copy. The queue stays empty.`,
      `У неё ${w.number(STAR)} подписчиков, больше ${LIMIT}. Поэтому пост только сохранили, а копий делать не стали. Очередь пуста.`), s, ['star', 'store', 'queue']);
  }
  const f = moment(run, friend - 1);
  f.saved[0] = -1;
  fly(f, 'friend', 'store', 0, 'friend', post);
  fly(f, 'friend', 'queue', F, 'friend', count(FRIEND));
  fly(f, 'queue', 'ready', 2 * F, 'friend', count(FRIEND));
  f.saved[1] = F;
  f.queued[1] = 2 * F;
  for (const b of f.batches) Object.assign(b, { left: 2 * F, landed: 3 * F });
  f.arrived = 3 * F;
  f.waited = x => run.delay * Math.max(0, Math.min(1, (x - F) / (2 * F)));
  step(friends, t(`${FRIEND} followers is fewer than ${LIMIT}, so everyone gets a copy. Nobody is ahead in the queue, and ${w.delay(run.delay)} later the post is in the ready feeds.`,
    `${FRIEND} подписчиков меньше ${LIMIT}, поэтому копию получит каждый. В очереди впереди никого, и через ${w.delay(run.delay)} пост уже в готовых лентах.`), f, ['friend', 'store', 'queue', 'ready']);
  const seen = mine(run).find(o => !o[3] && o[6])!, { s, cell } = before(seen), many = run.who === 'many';
  fly(s, 'you', 'ready', 0, 'ask', feed);
  fly(s, 'ready', 'you', F, 'friend', t('your friend’s', 'пост друга'));
  fly(s, 'you', 'store', 2 * F, 'ask', t(many ? 'the 24 celebrities?' : 'the celebrity’s?', many ? 'а эти 24?' : 'а её пост?'));
  fly(s, 'store', 'you', 3 * F, 'star', t(many ? '24 celebrities' : 'celebrity’s post', many ? '24 автора' : 'пост знаменитости'), true);
  cell.at = 4 * F;
  step(opens, many
    ? t(`Your friend’s post is already in the ready feed. But the store also has to look up all 24 celebrities, one after another. The feed opened in ${w.within(seen[1])}.`,
      `Пост друга уже лежит в готовой ленте. Но хранилище ещё ищет посты 24 знаменитостей, одной за другой. Лента открылась за ${w.within(seen[1])}.`)
    : t(`Your friend’s post is already in the ready feed. The celebrity’s post is added from the store, and looking up one author is quick. The feed opened in ${w.within(seen[1])}.`,
      `Пост друга уже лежит в готовой ленте. Пост знаменитости сервис добавляет из хранилища, а найти одного автора недолго. Лента открылась за ${w.within(seen[1])}.`), s, ['ready', 'store']);
  return steps;
}
