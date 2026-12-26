/** Turns the recorded retry storm into scenes: people over time, traffic between the app, the site and the server, the line. */
import data from '../../labs/retry-storm/flow/lab.json';
import { fixed, glue } from './glue';

export type Who = 'both' | 'site' | 'budget';
export type When = 'now' | 'later';
export interface Setup { who: Who; when: When }
type Request = [sent: number, at: number, start: number | null, done: number | null, refused: number];
interface Story { index: number; calls: number[]; requests: Request[] }
export interface Run extends Setup {
  /** The server froze, came back; from `back` on everyone gets an answer. All times are in milliseconds from the start. */
  freeze: number; heal: number; back: number | null;
  sent: number; ok: number;
  /** How long each person waited; negative when it ended with an error. */
  took: number[];
  asked: number[];
  series: number[][];
  stories: Record<'first' | 'served' | 'after', Story> & Partial<Record<'back' | 'single', Story>>;
}
/** The columns of `series`: totals so far, except for the line and the part of it nobody waits for. */
export enum Count { calls, sent, refused, line, stale, useful, wasted }
export type Place = 'app' | 'site' | 'server';
export interface Message { from: Place; to: Place; a: number; b: number; end: number; tone: 'ask' | 'ok' | 'lost' | 'no' | 'full'; label: string }
export interface Scene {
  length: number; tail?: number;
  /** The scene shows the recording between these two moments. */
  from: number; to: number;
  /** Streams of requests; a step about one person shows single messages instead. */
  flow: boolean;
  messages: Message[];
  /** The last people have got their answer or error. */
  over?: boolean;
}
export interface Step { title: string; text: string; scene: Scene }

export const RECORDED = data.recorded;
export const CAME = data.came as number[];
export const PEOPLE = CAME.length;
export const END = data.end;
export const STEP = data.step;
/** Requests a second the server can handle, the places in its line. */
export const SPEED = 20, PLACES = 400;
/** The recording runs this many times faster on the screen. */
export const PACE = 5;
const runs = data.runs as unknown as Run[];
export const find = (s: Setup) => runs.find(r => r.who === s.who && r.when === s.when)!;
export const count = (run: Run, column: Count, t: number) => {
  const x = Math.min(run.series[column].length - 1, Math.max(0, t / data.step)), i = Math.floor(x), all = run.series[column];
  return all[i] + (x > i ? (all[i + 1] - all[i]) * (x - i) : 0);
};
/** Requests a second, retries included, that reach the server once it is back: until the line is gone, or until the end if it never is. */
export const load = (run: Run) => {
  const until = run.back ?? END;
  return Math.round((count(run, Count.sent, until) - count(run, Count.sent, run.heal)) / (until - run.heal) * 1000);
};
export const perPerson = (run: Run) => run.sent / PEOPLE;
export const revival = (run: Run) => run.back === null ? null : Math.round((run.back - run.heal) / 1000);

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    who: { both: t('Both the app and the site', 'И приложение, и сайт'), site: t('Only the site', 'Только сайт'),
      budget: t('Only the site, 1 retry per 10 requests', 'Только сайт, 1 повтор на 10 запросов') } as Record<Who, string>,
    when: { now: t('Right away', 'Сразу'), later: t('With growing pauses', 'С растущими паузами') } as Record<When, string>,
    start: { title: t('Will the service come back on its own?', 'Оживёт ли сервис сам?'), button: t('Freeze the server', 'Подвесить сервер'),
      text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке') },
  };
}

/** What happens to one request, as list items; steps the previous setup did not have are marked. */
export function path({ who, when }: Setup, ru: boolean, before: Setup = { who, when }) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const steps = (s: Setup) => {
    const pause = s.when === 'later' ? t(' after 0.1, 0.2 and 0.4 s', ' через 0,1; 0,2 и 0,4 с') : '';
    return [
      s.who === 'both' ? t(`The app waits 1 s and retries up to 3 times${pause}`, `Приложение ждёт 1 с и повторяет до 3 раз${pause}`) : t('The app waits 1 s and does not retry', 'Приложение ждёт 1 с и не повторяет'),
      s.who === 'budget' ? t(`The site waits 0.5 s and retries up to 3 times${pause}, if the shared stock has retries left`, `Сайт ждёт 0,5 с и повторяет до 3 раз${pause}, если в общем запасе остались повторы`)
        : t(`The site waits 0.5 s and retries up to 3 times${pause}`, `Сайт ждёт 0,5 с и повторяет до 3 раз${pause}`),
      ...s.who === 'budget' ? [t('Shared stock: every 10 requests add 1 retry, and it holds up to 10 at a time', 'Общий запас: каждые 10 запросов добавляют 1 повтор, в запасе помещается до 10')] : [],
    ];
  };
  const known = steps(before);
  return steps({ who, when }).map(text => `<li class="${known.includes(text) ? '' : 'new'}">${text}</li>`).join('');
}

const scene = (from: number, to: number, length: number, flow = true): Scene => ({ from, to, length, flow, messages: [] });

export function whole(run: Run): Scene {
  const length = END / PACE;
  return { ...scene(0, END, length), over: true, tail: run.back === null ? (run.heal + 12000) / PACE : undefined };
}

/** The same recording step by step. `seen` says what the reader already knows from the earlier explanations. */
export function walk(run: Run, ru: boolean, seen: { person: boolean; waste: boolean }): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const sec = (ms: number, digits = 1) => { const s = String(+fixed(ms, digits)); return ru ? s.replace('.', ',') : s; };
  const F = 450, steps: Step[] = [], { first, served, after, back, single } = run.stories;
  const step = (title: string, text: string, scene: Scene) => {
    // The numbers at the end of a step must stay on the screen, not the traffic after it.
    scene.length = Math.max(scene.length, ...scene.messages.map(m => m.b + 100));
    steps.push({ title, text: glue(text), scene });
  };
  const fly = (s: Scene, from: Place, to: Place, a: number, tone: Message['tone'], label: string, stay = false, time = F) =>
    s.messages.push({ from, to, a, b: a + time, end: stay ? Infinity : a + time, tone, label });
  const end = (story: Story) => CAME[story.index] + Math.abs(run.took[story.index]);
  const requests = (n: number) => `${n} ${t(n === 1 ? 'request' : 'requests', plural(n, 'запрос', 'запроса', 'запросов'))}`;
  /** All the requests sent for one person, in real time. */
  const chain = (story: Story, extra = 0) => {
    const came = CAME[story.index], last = Math.max(end(story), story.requests.at(-1)![0]) - came;
    // The answers that come at once would hide each other, so the messages get a minimum distance.
    let app = -Infinity, site = -Infinity;
    // The last request may come when the server is about to wake up; the step ends while it is still frozen.
    const until = came < run.heal ? Math.min(came + last, run.heal - 300) : came + last, s = scene(came, until, 0, false);
    story.calls.forEach((at, i) => fly(s, 'app', 'site', app = Math.max(at - came, app + 130), 'ask', String(i + 1), false, 300));
    story.requests.forEach(([at, , , , refused], i) => {
      site = Math.max(at - came + 300, site + 130);
      fly(s, 'site', 'server', site, 'ask', String(i + 1), false, 300);
      if (refused) fly(s, 'server', 'site', site + 300, 'full', '✕', false, 300);
    });
    s.length = Math.max(last, site + 600) + extra;
    return s;
  };
  /** The app itself gives up on the person's request, so the error appears right at it and stays. */
  const failed = (story: Story) => {
    const s = chain(story);
    fly(s, 'site', 'app', Math.max(end(story) - CAME[story.index], run.who === 'both' ? s.length : 0), 'no', '!', true, 1);
    return s;
  };

  const waste = () => {
    const [sent, , start, done] = served.requests.find(r => r[2]! >= run.heal)!, s = scene(start!, done!, F, false);
    fly(s, 'server', 'site', 500, 'lost', '✕', true, 900);
    step(t('The server is back', 'Сервер ожил'), t(`It takes requests from the queue in order. The site sent this one ${sec(done! - sent)} s ago and stopped waiting after 0.5 s. The server does the work, but nobody needs the answer.`,
      `Он берёт запросы из очереди по порядку. Этот запрос сайт отправил ${sec(done! - sent)} с назад, а ответа ждал только 0,5 с. Работа сделана, но ответ уже никому не нужен.`), s);
  };

  if (run.who === 'budget') {
    const lone = chain(single!);
    fly(lone, 'site', 'app', 500, 'no', '!', true);
    step(t('Retries run out', 'Повторы кончились'), t('The server is frozen. The site had 10 retries saved up, and other people have already used them. This person gets no second try: after 0.5 s they see an error.',
      'Сервер завис. У сайта было в запасе 10 повторов, но их уже потратили на других. Этому человеку второй попытки не досталось: через 0,5 с он видит ошибку.'), lone);
    if (!seen.waste) waste();
    const line = Math.round(count(run, Count.line, run.heal));
    step(t('The queue gets shorter', 'Очередь тает'), t(`When the server came back, ${line} requests were in the queue. With retries, ${load(run)} new ones arrive every second on average, and it handles ${SPEED}. So it slowly catches up.`,
      `Когда сервер ожил, в очереди было ${requests(line)}. Новых вместе с повторами приходит в среднем ${load(run)} в секунду, а успевает он ${SPEED}. Поэтому он понемногу догоняет.`), scene(run.heal, run.back! - 1, 3600));
    const good = chain(back!), n = back!.requests.length;
    good.messages.push({ from: 'server', to: 'site', a: good.length, b: good.length + F, end: good.length + F, tone: 'ok', label: '✓' });
    fly(good, 'site', 'app', good.length + F, 'ok', '✓', true);
    step(t(`${revival(run)} s after the server came back`, `Сервер ожил ${revival(run)} с назад`), (n > 1
      ? t(`This person's first request did not make it in 0.5 s, but there was a retry to spare, and it worked. `, 'Первый запрос этого человека не уложился в 0,5 с, но повтор нашёлся, и он успел. ')
      : t('The queue is short again, and this person gets an answer in time. ', 'Очередь снова короткая, и этот человек успевает получить ответ. '))
      + t('From here on, everyone gets an answer.', 'С этого момента отвечают всем.'), good);
    return steps;
  }

  const both = run.who === 'both', n = first.requests.length;
  if (!seen.person) {
    const s = scene(CAME[first.index], first.requests[0][1], 0, false), line = Math.round(count(run, Count.line, first.requests[0][1]));
    fly(s, 'app', 'site', 0, 'ask', '1', false, 800);
    fly(s, 'site', 'server', 800, 'ask', '1', true, 800);
    step(t('One of those waiting', 'Один из тех, кто ждёт'), t(`The server has just frozen. Let’s follow one person: between the boxes are only their requests, in the queue are everyone’s. The first one joins the queue, which now holds ${line}. No answer comes.`,
      `Сервер только что завис. Проследим за одним человеком: между блоками только его запросы, в очереди — запросы всех. Первый встаёт в очередь, теперь в ней ${line}. Ответа нет.`), s);
  }
  const pauses = run.when === 'later' ? t(' Pauses only stretch this out.', ' Паузы это только растянули.') : '';
  const late = first.requests.filter(r => r[0] >= end(first) - 5).length;
  step(both ? t('Retries multiply', 'Повторы множатся') : t(`${n} requests instead of one`, `${requests(n)} вместо одного`), both
    ? t(`The site asks 4 times: the first try and 3 more. The app gives up waiting for the site and tries again, also 4 times in all. After ${sec(end(first) - CAME[first.index])} s the person sees an error. In the end ${n} of their requests reach the server.`,
      `Сайт спрашивает 4 раза: первый раз и 3 повтора. Приложение не дожидается и тоже делает 4 попытки. Через ${sec(end(first) - CAME[first.index])} с человек видит ошибку. Всего до сервера дойдёт ${requests(n)}.`) + pauses
    : t('After 1 s the app shows an error. The site does not know that and keeps asking, up to 4 times in all.', 'Через 1 с приложение показывает ошибку. Сайт этого не знает и спрашивает дальше, всего до 4 раз.')
      + (late ? t(` The last ${late === 1 ? 'request was' : `${late} requests were`} for nobody.`, ` ${late === 1 ? 'Последний запрос уже никому не нужен.' : `Последние ${late} запроса уже никому не нужны.`}`) : ''), failed(first));
  if (!seen.waste) waste();
  if (both) {
    const refused = after.requests.filter(r => r[4]).length, m = after.requests.length, tries = Math.ceil(m / 4);
    step(t('Next person', 'Новый человек'), t(`The server is back, but the queue is full: ${PLACES} requests, 20 s of work. This person’s app will send ${tries} requests, and the site will turn them into ${m}: ${refused === m ? 'all will be refused.' : `${m - refused} will join the queue and ${refused} will be refused.`} New requests take every free spot.`,
      `Сервер ожил, но очередь полна: ${PLACES} запросов, 20 с работы. Приложение пришлёт ${tries} запроса, а сайт из них сделает ${m}: ${refused === m ? 'все получат отказ.' : `${m - refused} ${m - refused === 1 ? 'встанет' : 'встанут'} в очередь, а ${refused} ${refused === 1 ? 'получит' : 'получат'} отказ.`} Свободное место сразу займёт новый запрос.`), failed(after));
  } else {
    const full = Math.min(END, data.step * run.series[Count.line].findIndex((x, i) => x > PLACES - 5 && i * data.step > run.heal) + 1000);
    step(t('Still too many', 'Всё равно слишком много'), t(`14 people a second, up to 4 requests each: about ${load(run)} a second on average. The server handles ${SPEED}. The queue grows to ${PLACES} and stays there.`,
      `14 человек в секунду, до 4 запросов от каждого: в среднем около ${load(run)} в секунду. Сервер успевает ${SPEED}. Очередь растёт до ${PLACES} и там держится.`), scene(run.heal, full, 3600));
  }
  return steps;
}
