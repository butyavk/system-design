/** Turns the recorded runs of a queue, its workers and the artist into scenes: where every video is at any moment. */
import data from '../../labs/queues-back-pressure/flow/lab.json';
import { fixed, glue } from './glue';

export type Rule = 'all' | 'limit' | 'drop';
export interface Setup { rule: Rule; workers: number }
type Kind = 'ok' | 'late' | 'dropped' | 'refused';
/** One trip to the artist. All times are in milliseconds from the start of the run. */
export interface Trip { leave: number; at: number; back: number; done: boolean;
  /** Which worker carries the video and, if the artist took it, in which place it is drawn. */
  worker: number; place: number }
export interface Video { came: number; end: number; kind: Kind; trips: Trip[] }
export interface Run extends Setup {
  /** The fewest and the most people served in time over the repeats. */
  range: number[];
  ok: number; late: number; dropped: number; refused: number; longest: number; made: number; busy: number; over: number;
  videos: Video[];
}
/** A part of the recording from one moment to another, stretched or squeezed to `length`. */
export interface Scene {
  length: number; tail?: number;
  run: Run; clock: (v: number) => number;
  /** The video this step is about. */
  focus?: number;
  /** Nothing has come yet. */
  empty?: boolean;
}
export interface Step { title: string; text: string; scene: Scene }

export const RECORDED = data.recorded, PLACES = data.slots, LIMIT = data.limit, PATIENCE = data.patience, REPEATS = data.repeats;

/** The recording says when a worker took a video, but not which one: any free worker will do for the picture. */
function lanes(count: number, busy: [from: number, to: number, set: (lane: number) => void][]) {
  const free = Array(count).fill(-1);
  for (const [from, to, set] of busy.sort((a, b) => a[0] - b[0])) {
    const lane = free.indexOf(Math.min(...free));
    free[lane] = Math.max(from, to);
    set(lane);
  }
}

const runs = data.runs.map(({ queue, people, ...rest }): Run => {
  const videos = (people as unknown as [number, number, Kind, number[][]][]).map(([came, end, kind, trips]): Video => ({ came, end, kind,
    trips: trips.map(([leave, at, back, done]) => ({ leave, at, back, done: !!done, worker: 0, place: 0 })) }));
  const trips = videos.flatMap(x => x.trips);
  lanes(rest.workers, trips.map(x => [x.leave, x.back, n => { x.worker = n; }]));
  lanes(PLACES, trips.filter(x => x.done).map(x => [x.at, x.back, n => { x.place = n; }]));
  return { ...rest, rule: queue as Rule, videos };
});
export const PEOPLE = runs[0].videos.length;
export const find = (s: Setup) => runs.find(r => r.rule === s.rule && r.workers === s.workers)!;
/** People who waited and got nothing in time: the thumbnail came too late or the queue threw the video away. */
export const wasted = (run: Run) => run.late + run.dropped;
/** When the person stops waiting: with a thumbnail, with a refusal, or because the second is over. */
export const leaves = (x: Video) => Math.min(x.end, x.came + PATIENCE);
/** Taken by the queue and not finished yet: this is what the limit counts. */
export const taken = (run: Run, t: number) => run.videos.filter(x => x.kind !== 'refused' && x.came <= t && x.end > t).length;
export const waiting = (x: Video, t: number) => x.kind !== 'refused' && x.came <= t && x.end > t && !x.trips.some(y => y.leave <= t && y.back > t);
export const drawn = (run: Run, t: number) => run.videos.filter(x => (x.kind === 'ok' || x.kind === 'late') && x.end <= t).length;

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    rule: { all: t('Takes everything', 'Берёт всё'), limit: t(`Holds up to ${LIMIT}, refuses the rest`, `Держит до ${LIMIT}, остальным отказ`),
      drop: t(`Up to ${LIMIT}, throws out late ones`, `До ${LIMIT}, опоздавшие выбрасывает`) } as Record<Rule, string>,
    start: { title: t('Who will get a thumbnail in time?', 'Кто получит обложку вовремя?'), button: t('Start the uploads', 'Начать загрузку'),
      text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке') },
  };
}

/** What happens to one video, as list items; steps the previous setup did not have are marked. */
export function path(setup: Setup, ru: boolean, before: Setup = setup) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const steps = (s: Setup) => [
    s.rule === 'all' ? [t('Put it at the end of the queue', 'Поставить в конец очереди')]
      : [t(`Fewer than ${LIMIT} videos in all, queued or in progress? Take it. Otherwise refuse`, `В очереди и в работе вместе меньше ${LIMIT} видео? Принять. Иначе отказ`), t(`taken < ${LIMIT}`, `занято < ${LIMIT}`)],
    ...s.rule === 'drop' ? [[t('Too late to make it? Throw it out', 'Уже не успеть? Выбросить'), t('waited >= 0.88 s', 'ждёт >= 0,88 с')]] : [],
    [t('A free worker takes it to the artist', 'Свободный работник несёт его художнику')],
    ...s.workers > PLACES ? [[t('The artist is busy? Back to the queue', 'Художник занят? Назад в очередь')]] : [],
  ];
  const known = steps(before).map(x => x[0]);
  return steps(setup).map(([text, code]) => `<li class="${known.includes(text) ? '' : 'new'}">${text}${code ? `<code>${code.replace('<', '&lt;').replace('>', '&gt;')}</code>` : ''}</li>`).join('');
}

const START = 300, PACE = 3;
/** The whole run, three times slower. */
export function whole(run: Run): Scene {
  const last = run.videos.at(-1)!.came;
  return { run, length: START + run.over * PACE + 500, tail: run.rule === 'all' ? START + last * PACE + 300 : undefined,
    clock: v => (v - START) / PACE };
}

/** The same recording step by step. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const sec = (ms: number, digits = 2) => { const s = fixed(ms, digits); return ru ? `${s.replace('.', ',')} с` : `${s} s`; };
  const { videos } = run, steps: Step[] = [];
  const step = (title: string, text: string, focus: number | undefined, from: number, to: number, length = 2400) => {
    // The end of a step stays on the screen for a moment before the reader is offered the next one.
    const clock = (v: number) => from + (to - from) * Math.min(1, v / length);
    steps.push({ title, text: glue(text), scene: { run, focus, length: length + 200, clock } });
  };
  const line = (at: number) => videos.filter(x => waiting(x, at)).length;
  const pick = (test: (x: Video, i: number) => boolean) => videos.findIndex(test);
  const times = (n: number) => t(n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`, `${n} ${plural(n, 'раз', 'раза', 'раз')}`);

  if (run.rule === 'all' && run.workers === PLACES) {
    const first = pick(x => x.trips[0].leave - x.came < 20), a = videos[first];
    step(t('At first the queue is short', 'Сначала очередь короткая'), t(`A worker takes the video to the artist right away, and the thumbnail is ready in ${sec(a.end - a.came)}.`,
      `Работник сразу несёт видео художнику, и через ${sec(a.end - a.came)} обложка готова.`), first, a.came - 5, a.end + 12);
    const p = pick(x => x.came > 1200), b = videos[p];
    step(t('A later video', 'Другое видео'), t(`It came ${sec(b.came, 1)} after the start, with ${line(b.came - 1)} videos already ahead of it. The queue takes it too, and the person waits.`,
      `Оно пришло через ${sec(b.came, 1)} после начала, и перед ним в очереди уже ${line(b.came - 1)}. Очередь берёт и его, а человек остаётся ждать.`), p, b.came - 5, b.came + 12, 1200);
    const gone = b.came + PATIENCE + 30, ahead = videos.filter((x, i) => i < p && waiting(x, gone)).length;
    step(t('The person’s second runs out', 'Секунда человека кончается'), t(`When the second is over, ${ahead} videos will still be ahead of this one. The person will leave, but the video will stay in the queue.`,
      `К концу секунды перед его видео останется ещё ${ahead}. Человек уйдёт, а видео останется в очереди.`), p, b.came + 12, gone, 3000);
    step(t('A thumbnail for nobody', 'Обложка ни для кого'), t(`It is ready after ${sec(b.end - b.came)}, and nobody is waiting for it. By the end of the run that happened with ${run.late} videos out of ${PEOPLE}.`,
      `Обложка готова через ${sec(b.end - b.came)}, но её уже никто не ждёт. К концу показа так вышло с ${run.late} видео из ${PEOPLE}.`), p, b.trips[0].leave - 5, b.end + 12);
    return steps;
  }

  /** The artist refuses a video and it goes back: true for any run with too many workers. */
  const refuse = (i: number, ending: string, opening: string) => {
    const [x] = videos[i].trips, there = x.leave + 42;
    step(t('Nine workers, three places', 'Девять работников, три места'), opening, i, x.leave - 5, there, 1700);
    step(t('Back to the queue', 'Назад в очередь'), ending, i, there, x.back + 30, 1900);
  };

  const drawing = videos.flatMap(x => x.trips.filter(y => y.done));
  /** A video that leaves the queue now will find all three places taken, with their videos already there and not on the way. */
  const steady = (leave: number) => drawing.filter(y => y.leave <= leave && y.back > leave + 42).length === PLACES;

  if (run.rule === 'all') {
    const i = pick(x => x.came > 300 && !x.trips[0].done && x.trips.length === 2 && steady(x.trips[0].leave)), x = videos[i].trips[0], few = find({ rule: 'all', workers: PLACES }), end = 3000;
    refuse(i, t(`The worker learned that only after ${sec(x.back - x.at)} and brought the video back. By the end of the run there were ${run.busy} such trips for nothing.`,
      `Работник узнал об этом только через ${sec(x.back - x.at)} и вернул видео. К концу показа таких пустых походов набралось ${run.busy}.`),
      t('The artist draws only three thumbnails at a time. The other workers hear “busy”.', 'Художник рисует только три обложки сразу. Остальным работникам он отвечает «занято».'));
    step(t('No more thumbnails than with three', 'Обложек не больше, чем с тремя'), t(`In the first 3 seconds the artist drew ${drawn(run, end)} thumbnails. With three workers it is ${drawn(run, end) === drawn(few, end) ? 'exactly the same' : drawn(few, end)}.`,
      `За первые 3 секунды художник нарисовал ${drawn(run, end)} ${plural(drawn(run, end), 'обложку', 'обложки', 'обложек')}. С тремя работниками выходит ${drawn(run, end) === drawn(few, end) ? 'ровно столько же' : drawn(few, end)}.`), undefined, end - 900, end);
    return steps;
  }

  if (run.workers > PLACES) {
    const gone = (x: Video) => x.kind === 'dropped' && x.end - x.came > PATIENCE, clear = pick(x => gone(x) && steady(x.trips[0].leave));
    const unlucky = run.rule === 'drop' ? clear < 0 ? pick(gone) : clear : videos.reduce((best, x, i) => x.end - x.came > videos[best].end - videos[best].came ? i : best, 0);
    const i = unlucky < 0 ? pick(x => x.kind === 'dropped') : unlucky, x = videos[i], last = x.trips.at(-1)!, misses = x.trips.filter(y => !y.done).length;
    const first = x.trips[0], there = first.leave + 42;
    step(t('Nine workers, three places', 'Девять работников, три места'), t(`The queue is short: most of the ${LIMIT} spots are taken by videos with the workers and the artist. The artist draws only three at a time and says “busy” to this one.`,
      `Очередь короткая: большую часть из ${LIMIT} мест заняли видео у работников и художника. Рисует он только три сразу и этому видео отвечает «занято».`), i, first.leave - 5, there, 1700);
    if (run.rule === 'limit') {
      step(t('Unlucky again and again', 'Снова и снова не везёт'), t(`This video came back to the queue ${times(misses)}. All that time it held one of the ${LIMIT} spots, and new people were refused.`,
        `Это видео возвращалось в очередь ${times(misses)}. Всё это время оно занимало одно из ${LIMIT} мест, а новым отказывали.`), i, there, last.leave - 5, 4200);
      step(t('Too late', 'Слишком поздно'), t(`The thumbnail is ready after ${sec(x.end - x.came)}, and the person has already left. By the end of the run ${run.late} people had waited for nothing like this.`,
        `Обложка готова через ${sec(x.end - x.came)}, а человек уже ушёл. К концу показа так зря ${plural(run.late, 'прождал', 'прождали', 'прождали')} ${run.late} ${plural(run.late, 'человек', 'человека', 'человек')}.`), i, last.leave - 5, last.back + 12);
    } else {
      step(t('Unlucky again and again', 'Снова и снова не везёт'), t(`This video came back to the queue ${times(misses)}. ${x.end - 15 - x.came > PATIENCE ? 'The person’s one second is over, and they have left.' : 'The person waited all that time.'}`,
        `Это видео возвращалось в очередь ${times(misses)}. ${x.end - 15 - x.came > PATIENCE ? 'Секунда прошла, и человек ушёл.' : 'Всё это время человек ждал.'}`), i, there, x.end - 15, 4200);
      step(t('Out of the queue', 'Выброшено из очереди'), t(`The video has waited for ${sec(x.end - x.came)}: too late to draw. The queue throws the video out, and the artist does not waste time on it. But the person still got nothing. By the end of the run there are ${run.dropped} like that.`,
        `Видео ждёт уже ${sec(x.end - x.came)}, рисовать поздно. Очередь выбрасывает его и бережёт время художника. Но человек остался без обложки. К концу показа таких будет ${run.dropped}.`), i, x.end - 15, x.end + 60, 1500);
    }
    return steps;
  }

  // The queue stays full for the whole step about the refusal.
  const taker = pick((x, i) => x.came > 800 && x.kind === 'ok' && taken(run, x.came - 1) === LIMIT - 1 && videos[i + 1]?.kind === 'refused' && taken(run, videos[i + 1].came + 60) === LIMIT), a = videos[taker], b = videos[taker + 1];
  if (!brief) step(t('The last spot', 'Последнее место'), t(`${LIMIT - 1} of the ${LIMIT} spots are taken: some videos are waiting, others are already with the artist. This video gets the last one.`,
    `Занято ${LIMIT - 1} мест из ${LIMIT}: кто-то ждёт, кто-то уже у художника. Это видео занимает последнее.`), taker, a.came - 5, Math.min(a.came + 60, b.came - 4), 1500);
  step(t('No room', 'Мест нет'), brief ? t(`All ${LIMIT} spots are taken, so this video is refused at once. The person does not wait and can try again later.`,
    `Все ${LIMIT} мест заняты, и это видео сразу получает отказ. Человек не ждёт и может попробовать позже.`) : t(`The next one comes ${sec(b.came - a.came)} later and is refused at once. The person does not wait and can try again later.`,
    `Следующее пришло через ${sec(b.came - a.came)} и сразу получило отказ. Человек не ждёт и может попробовать позже.`), taker + 1, b.came - 5, Math.min(b.came + 60, videos[taker + 2].came - 1), 1500);
  if (run.rule === 'limit') step(t('The one that got in', 'Видео, которое взяли'), t(`Its thumbnail is ready ${sec(a.end - a.came)} after the upload. The queue is short, so it moves fast.`,
    `Обложка для него готова через ${sec(a.end - a.came)} после загрузки. Очередь короткая и проходит быстро.`), taker, a.trips[0].leave - 60, a.end + 12);
  else {
    const slow = videos.reduce((best, x, i) => x.kind === 'ok' && x.trips[0].leave - x.came > videos[best].trips[0].leave - videos[best].came ? i : best, taker), x = videos[slow];
    step(t('The queue checks the time', 'Очередь смотрит на время'), t(`Before giving a video to a worker, the queue checks its age. This one waited the longest, ${sec(x.trips[0].leave - x.came)}, and with the drawing its thumbnail took ${sec(x.end - x.came)}. There was nothing to throw out.`,
      `Прежде чем отдать видео работнику, очередь смотрит, сколько оно ждало. Это ждало дольше всех, ${sec(x.trips[0].leave - x.came)}, а вместе с рисованием вышло ${sec(x.end - x.came)}. Выбрасывать оказалось нечего.`), slow, x.trips[0].leave - 60, x.end + 12);
  }
  return steps;
}
