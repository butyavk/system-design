/** Turns the recorded update into scenes: people, the dispatcher's list and what every copy is doing. */
import data from '../../labs/kubernetes-rollout/flow/lab.json';
import { fixed, glue } from './glue';

export type Start = 'now' | 'ready';
export type Leave = 'kill' | 'finish';
export interface Setup { start: Start; leave: Leave }
type Kind = 'ok' | 'cold' | 'dropped' | 'refused';
/** One replica in the recording: 0–2 are old, 3–5 are new. All times are in milliseconds from the start of the update. */
interface Pod { created: number | null; started: number | null; warm: number | null; added: number | null; removed: number | null; stop: number | null; dead: number | null; busy: number }
type Count = 'errors' | 'cold' | 'dropped' | 'refused' | 'took';
export interface Run extends Setup {
  errors: number; cold: number; dropped: number; refused: number;
  /** When all three old copies had been told to stop and all three new ones counted as ready. */
  took: number;
  people: [came: number, took: number, kind: Kind, copy: number][];
  pods: Pod[];
  spread: Record<Count, [number, number]>;
}
/** All times below are on the screen. */
export interface Person { copy: number; kind: Kind; come: number; there: number; left: number; end: number }
export interface Copy { from: number; warm: number; added: number; removed: number; stop: number; dead: number }
export type Tone = 'ask' | 'ok' | 'cold' | 'early' | 'lost' | 'check';
export interface Message { copy: number; out: boolean; a: number; b: number; end: number; tone: Tone; label?: string }
export interface Scene {
  length: number; tail?: number;
  people: Person[]; copies: Copy[]; messages: Message[];
  /** When the update is reported as done. */
  report: number;
  clock: (v: number) => number;
  /** The copies this step is about. */
  focus?: number[];
}
export interface Step { title: string; text: string; scene: Scene }

export const OLD = 3;
export const RECORDED = data.recorded;
export const REPEATS = data.repeats;
export const WARMUP = data.warmup;
/** How long the dispatcher keeps sending people to a copy that is already leaving. */
export const DELAY = data.delay;
const runs = data.runs as unknown as Run[];
export const PEOPLE = runs[0].people.length;
export const find = (s: Setup) => runs.find(r => r.start === s.start && r.leave === s.leave)!;
export const lost = (run: Run) => run.dropped + run.refused;

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => glue(ru ? russian : en);
  return {
    start: { now: t('Right after it starts', 'Сразу после запуска'), ready: t('Once it says it is ready', 'Когда ответит, что готова') } as Record<Start, string>,
    leave: { kill: t('Switch it off at once', 'Выключаем сразу'), finish: t('Let it finish its work', 'Даём закончить начатое') } as Record<Leave, string>,
    go: { title: t('Will people notice the update?', 'Заметят ли люди обновление?'), text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке'), button: t('Start the update', 'Начать обновление') },
  };
}

/** How one old copy is replaced, as list items; steps the previous setup did not have are marked. */
export function path(setup: Setup, ru: boolean, before: Setup = setup) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const steps = ({ start, leave }: Setup): string[][] => [
    [t('Start a new copy', 'Запустить новую копию')],
    ...start === 'ready' ? [[t('Keep asking “ready?” until it says yes', 'Спрашивать «готова?», пока не ответит «да»'), 'readinessProbe']] : [],
    // An old copy is switched off at once, and the dispatcher hears about both copies later.
    ...leave === 'finish' ? [
      [t('Announce that the old copy is leaving', 'Сообщить, что старая уходит')],
      [t('Send people to the new copy', 'Слать людей новой копии')],
      [t('Wait 1 s, let the old copy finish and switch it off', 'Подождать 1 с, дать старой закончить и выключить'), 'preStop: sleep, SIGTERM'],
    ] : [[t('Switch an old copy off', 'Выключить старую'), 'SIGTERM'], [t('Send people to the new copy', 'Слать людей новой копии')]],
  ];
  const known = steps(before).map(x => x[0]);
  return steps(setup).map(([text, code]) => `<li class="${known.includes(text) ? '' : 'new'}">${glue(text)}${code ? `<code>${code}</code>` : ''}</li>`).join('');
}

const never = 1e9;
const TONE: Record<Kind, Tone> = { ok: 'ok', cold: 'early', dropped: 'lost', refused: 'lost' };

function between(points: [number, number][]) {
  return (x: number) => {
    const i = points.findIndex(p => p[0] >= x);
    if (i < 1) return points.at(i)![1];
    const [[x0, t0], [x1, t1]] = [points[i - 1], points[i]];
    return x1 === x0 ? t1 : t0 + (t1 - t0) * (x - x0) / (x1 - x0);
  };
}

/** What had happened by the moment `t`: everything is in its place, nothing is on the way. */
function moment(run: Run, t: number): Scene {
  const at = (x: number | null) => x !== null && x <= t ? -1 : never;
  return {
    length: 0, messages: [], report: at(run.took), clock: () => t,
    people: run.people.map(([came, took, kind, copy]) => ({ copy, kind, come: at(came), there: at(came), left: at(came + took), end: at(came + took) })),
    copies: run.pods.map((p, i) => ({ from: i < OLD ? -1 : at(p.created), warm: i < OLD ? -1 : at(p.warm), added: i < OLD ? -1 : at(p.added),
      removed: at(p.removed), stop: at(p.stop), dead: at(p.dead) })),
  };
}

/**
 * A stretch of the recording, slowed down. A message really takes about a millisecond, so on the screen its way is stretched,
 * and everything inside the copies is shown later by the length of that way: causes stay before effects.
 */
function film(run: Run, from: number, to: number, pace: number, F: number, quick = to): Scene {
  const start = 200, scene = moment(run, from);
  // After `quick` nothing new happens, so the rest of the recording goes much faster.
  const v = (t: number) => start + (Math.min(t, quick) - from) * pace + Math.max(0, t - quick) * .6;
  const later = (t: number | null, way: number) => t === null || t > to ? never : t <= from ? -1 : v(t) + way;
  scene.people = run.people.map(([came, took, kind, copy]) => {
    const come = later(came, 0), left = later(came + took, F), known = come < never && left < never;
    if (come > 0 && come < never) scene.messages.push({ copy, out: true, a: come, b: come + F, end: come + F, tone: 'ask' });
    if (known && left > 0) scene.messages.push({ copy, out: false, a: left, b: left + F, end: left + F, tone: TONE[kind] });
    return { copy, kind, come, there: come > 0 && come < never ? come + F : come, left, end: known && left > 0 ? left + F : left };
  });
  scene.copies = scene.copies.map((copy, i) => {
    const p = run.pods[i];
    return i < OLD ? { ...copy, removed: later(p.removed, 0), stop: later(p.stop, F), dead: later(p.dead, F) }
      : { ...copy, from: later(p.created, F), warm: later(p.warm, F), added: later(p.added, 0) };
  });
  scene.report = later(run.took, F);
  scene.length = Math.max(v(to), ...scene.people.map(p => p.end < never ? p.end : 0)) + 300;
  scene.clock = between([[0, from], [start, from], [v(quick), quick], [Math.max(v(to), v(quick) + 1), to], [never, to]]);
  return scene;
}

const PACE = 2.5;
const LAST = Math.max(...runs[0].people.map(p => p[0]));
/** The moment after which every copy only does its usual work. */
const calm = (run: Run) => Math.max(...run.pods.map(p => Math.max(p.warm ?? 0, p.added ?? 0, p.removed ?? 0, p.dead ?? 0))) + 100;

export function whole(run: Run): Scene {
  const quick = Math.min(calm(run), LAST), scene = film(run, run.people[0][0], LAST + 1600, PACE, 260, quick);
  // The people of the last second still get their answers.
  const calmed = 200 + (quick - run.people[0][0]) * PACE;
  if (scene.length - calmed > 1500) scene.tail = calmed;
  return scene;
}

/** Before the start: three old copies and nobody on the way. */
export const idle = (run: Run): Scene => ({ ...moment(run, run.people[0][0] - 1), clock: () => run.people[0][0] });

/** The same recording step by step. The reader may have seen how a copy warms up unattended and how an old one leaves. */
export function walk(run: Run, ru: boolean, seen: { start: boolean; leave: boolean }): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const F = 900, steps: Step[] = [], { people, pods } = run;
  const sec = (ms: number, digits = 1) => { const s = fixed(ms, digits); return ru ? `${s.replace('.', ',')} с` : `${s} s`; };
  const step = (title: string, text: string, scene: Scene, focus?: number[]) => { scene.focus = focus; steps.push({ title, text: glue(text), scene }); };
  const fly = (s: Scene, copy: number, out: boolean, a: number, tone: Tone, label: string, stay = false) => {
    s.messages.push({ copy, out, a, b: a + F, end: stay ? never : a + F, tone, label });
    s.length = Math.max(s.length, a + F + 100);
    return a + F;
  };
  const visitor = t('person', 'человек'), ok = t('done', 'ответ'), cold = t('not ready', 'не готова'), gone = t('error', 'ошибка');
  /** One person comes to a copy and gets the recorded answer. */
  const visit = (index: number, a = 200) => {
    const [came, , kind, copy] = people[index], s = moment(run, came - 1), p = s.people[index];
    p.come = a;
    p.there = p.left = fly(s, copy, true, a, 'ask', visitor);
    p.end = fly(s, copy, false, p.left, TONE[kind], kind === 'ok' ? ok : kind === 'cold' ? cold : gone, kind !== 'ok');
    s.clock = () => came;
    return s;
  };
  const first = (kind: Kind, copy?: number) => people.findIndex(p => p[2] === kind && (copy === undefined || p[3] === copy));
  /** The old copy is switched off together with the people inside. */
  const cut = (settle = false) => {
    const old = pods[0], s = moment(run, old.stop! - 1), inside = people.flatMap((p, i) => p[3] === 0 && p[2] === 'dropped' ? [i] : []);
    // The copy that made this possible has just reported that it is ready.
    if (settle) s.copies[OLD].warm = -1;
    const a = 700;
    s.copies[0].stop = s.copies[0].dead = a;
    const back = fly(s, 0, false, a, 'lost', t(`errors: ${inside.length}`, `ошибок: ${inside.length}`), true);
    for (const i of inside) Object.assign(s.people[i], { come: -1, there: -1, left: a, end: back });
    s.clock = between([[0, old.stop!], [never, old.stop!]]);
    return { scene: s, count: inside.length };
  };
  const news = sec(DELAY);
  /** The new copy is asked whether it is ready while people go to the old ones. */
  const warming = () => {
    const asked = pods[OLD].started! + 400, s = moment(run, asked), index = people.findIndex(p => p[0] > asked && p[2] === 'ok');
    const a = fly(s, OLD, true, 200, 'check', t('ready?', 'готова?')), b = fly(s, OLD, false, a, 'cold', t('not yet', 'ещё нет'));
    const [, , , copy] = people[index], p = s.people[index];
    p.come = b;
    p.there = p.left = fly(s, copy, true, b, 'ask', visitor);
    p.end = fly(s, copy, false, p.left, 'ok', ok);
    s.clock = () => asked;
    step(t('A new copy warms up', 'Новая копия прогревается'), t(`The dispatcher asks the new copy whether it is ready. It says “not yet”, so people still go to the old copies. All three keep working.`,
      `Диспетчер спрашивает новую копию, готова ли она. Та отвечает: «Ещё нет», и людей он пока шлёт только к старым. Все три работают.`), s, [0, 1, 2, OLD]);
  };
  const those = (n: number) => `${n} ${plural(n, 'человек', 'человека', 'человек')}`;
  /** A person who comes to a leaving copy before the dispatcher has crossed it off. */
  const late = (copy = 0) => people.findIndex(p => p[3] === copy && p[0] > pods[copy].stop! + 5 && (run.leave === 'kill' ? p[2] === 'refused' : p[2] === 'ok' && p[1] < 500));

  if (run.start === 'now' && run.leave === 'kill') {
    const { scene, count } = cut();
    if (!seen.leave) {
      step(t('The old copy is switched off', 'Старую копию выключают'), t(`The new copy has started, and that counts as ready. So old copy 1 is switched off right away, and the ${count} people it was serving get an error.`,
        `Новая копия запустилась, и этого хватило, чтобы считать её готовой. Старую копию 1 тут же выключают, и ${those(count)}, которым она отвечала, получают ошибку.`), scene, [0, OLD]);
      step(t('The dispatcher does not know yet', 'Диспетчер ещё не знает'), t(`The news reaches the dispatcher in ${news}. Until then it keeps sending people to a copy that no longer exists.`,
        `Новость доходит до диспетчера за ${news}. Всё это время он шлёт людей к копии, которой уже нет.`), visit(late()), [0]);
    }
    if (!seen.start) step(t('The new copy is not ready', 'Новая копия не готова'), t(`Now the dispatcher sends people to the new copy too. But it needs ${sec(WARMUP)} to warm up, and until then everyone gets an error.`,
      `Теперь диспетчер шлёт людей и к новой копии. Но ей нужно ${sec(WARMUP)}, чтобы прогреться, и до тех пор каждый получает ошибку.`), visit(first('cold')), [OLD]);
    step(t('Reported as done', '«Обновление завершено»'), t(`All three were replaced in ${sec(run.took)}, and Kubernetes, which replaces them, reported success. But the new ones took over a second more to warm up, and until then nobody could answer. By the end that makes ${run.errors} errors: ${run.cold} from the new copies, ${lost(run)} from the old ones.`,
      `Все три копии заменили за ${sec(run.took)}, и Kubernetes, который их меняет, отчитался об успехе. А новые прогрелись только через секунду с лишним, и до тех пор отвечать было некому. К концу выйдет ${run.errors} ${plural(run.errors, 'ошибка', 'ошибки', 'ошибок')}: ${run.cold} от новых копий, ${lost(run)} от старых.`), film(run, 330, 1900, 2.5, 260));
    return steps;
  }

  if (run.start === 'now') {
    if (!seen.leave) step(t('The old copy gets to finish', 'Старая копия доделывает'), t(`Old copy 1 is leaving, but it stays on for another second. The dispatcher still sends people to it for ${news}, and they all get an answer.`,
      `Старая копия 1 уходит, но ещё секунду остаётся включённой. Диспетчер по старой памяти шлёт к ней людей ещё ${news}, и все получают ответ.`), visit(late()), [0]);
    step(t('The new copy is not ready', 'Новая копия не готова'), t(`The dispatcher already sends people to the new copy, but it needs ${sec(WARMUP)} to warm up. Until then everyone who comes to it gets an error.`,
      `Диспетчер уже шлёт людей к новой копии, а ей нужно ${sec(WARMUP)}, чтобы прогреться. До тех пор каждый, кто к ней пришёл, получает ошибку.`), visit(first('cold')), [OLD]);
    step(t('For over a second, no copy could take new people', 'Больше секунды новых людей не принимал никто'), t(`The old copies finish what they started, and no new people are sent to them. Everyone else went to the new ones, which needed ${sec(WARMUP)} to warm up. That made ${run.cold} errors. Now the new copies answer.`,
      `Старые копии доделывают начатое, новых людей к ним уже не шлют. Все пошли к новым, а тем нужно было ${sec(WARMUP)}, чтобы прогреться. Отсюда ${run.cold} ${plural(run.cold, 'ошибка', 'ошибки', 'ошибок')}. Теперь новые отвечают.`), film(run, 330, 1900, 2.5, 260));
    return steps;
  }

  if (!seen.start) warming();
  if (run.leave === 'kill') {
    const { scene, count } = cut(true);
    step(t('The new copy is ready', 'Новая копия готова'), t(`It has warmed up and said so. Old copy 1 is switched off right away, and the ${count} people it was serving get an error.`,
      `Она прогрелась и сообщила об этом. Старую копию 1 тут же выключают, и ${those(count)}, которым она отвечала, получают ошибку.`), scene, [0, OLD]);
    step(t('The dispatcher does not know yet', 'Диспетчер ещё не знает'), t(`For another ${news} it keeps sending people to the copy that is off. The same will happen with old copies 2 and 3. By the end of the update that makes ${run.errors} errors.`,
      `Ещё ${news} он шлёт людей к выключенной копии. С копиями 2 и 3 выйдет то же самое, и к концу обновления наберётся ${run.errors} ${plural(run.errors, 'ошибка', 'ошибки', 'ошибок')}.`), visit(late()), [0]);
    return steps;
  }
  step(t('The old copy gets to finish', 'Старая копия доделывает'), t(`The new copy is ready, so old copy 1 may leave. The dispatcher still sends people to it for ${news}. The copy stays on for another second, so they get an answer.`,
    `Новая копия готова, и старая 1 может уходить. Диспетчер по старой памяти шлёт к ней людей ещё ${news}. Но секунду она остаётся включённой, и ответ получают все.`), visit(late()), [0, OLD]);
  step(t('The same with the other two', 'Так же с остальными'), t(`Each new copy warms up first, and only then does an old one leave. Nobody got an error, but the report “done” came only after ${sec(run.took)}, and at least one extra copy was running all that time. The old ones finish and switch off, and that leaves three copies again.`,
    `Сначала прогревается новая копия, и только потом уходит старая. Ошибок нет, но отчёт «готово» пришёл только через ${sec(run.took)}, и всё это время работала хотя бы одна лишняя копия. Старые доделывают и выключаются, и копий снова три.`), film(run, pods[0].stop! + 400, calm(run), 1.6, 220));
  return steps;
}
