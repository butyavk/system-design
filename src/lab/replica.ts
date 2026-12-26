/** Turns the recorded profile edits into scenes: saves, their way to the copies, page loads and what people saw. */
import data from '../../labs/replication-lag/flow/lab.json';
import { fixed, glue } from './glue';

export type Rule = 'any' | 'window' | 'primary' | 'caught';
export type Lag = 'usual' | 'late';
export interface Setup { rule: Rule; lag: Lag }
/** One page load, ms from the start. Store 0 is the main database, 1 and 2 are its copies. */
export interface Load { sent: number; store: number; arrived: number; started: number; left: number; opened: number; fresh: boolean;
  /** How far each copy had got when the server asked, if it asked. */
  asked: number[] | null }
export interface Run extends Setup {
  /** People who saw the old name, and those of them who had already seen the new one. */
  old: number; back: number;
  /** Pages with the old name, pages read from the main database, the slowest page. */
  pages: number; primary: number; longest: number;
  /** When save n + 1 reached the main database, and then each copy. */
  saves: number[]; applied: number[][];
  people: Load[][];
}

export const PEOPLE = 12;
export const LOADS = 3;
export const PAGES = PEOPLE * LOADS;
/** A page that opens later than this is marked as slow. */
export const SLOW = 300;
export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;
export const RECORDED = data.recorded;
const runs = data.runs as unknown as Run[];
export const find = (s: Setup) => runs.find(r => r.rule === s.rule && r.lag === s.lag)!;
export const wait = (l: Load) => l.opened - l.sent;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => glue(ru ? russian : en);
  return {
    rules: { any: t('Any copy', 'С любой копии'), window: t('Main database for 1 s, then copies', 'Секунду с главной, потом с копий'),
      primary: t('Main database only', 'Только с главной'), caught: t('A copy that has caught up', 'С копии, которая догнала') } as Record<Rule, string>,
    lags: { usual: t('0.3 s, a normal day', '0,3 с, обычный день'), late: t('One is 3 s behind', 'Одна отстала на 3 с') } as Record<Lag, string>,
    start: { title: t('Who will see the old name?', 'Кто увидит старое имя?'), button: t('Start', 'Запустить'),
      text: t('Start the run, then change the settings one by one and compare', 'Запустите, потом меняйте настройки по одной и сравнивайте') },
  };
}

/** What a server does when somebody reloads the page, as list items; steps the previous rule did not have are marked. */
export function path(rule: Rule, ru: boolean, before: Rule = rule) {
  const t = (en: string, russian: string) => glue(ru ? russian : en);
  const copy = t('Read from the next copy in turn', 'Прочитать с очередной копии');
  const steps: Record<Rule, string[]> = {
    any: [copy],
    window: [t('Check when this person saved the name', 'Посмотреть, когда человек сохранил имя'), t('Less than 1 s ago: read from the main database', 'Меньше 1 с назад: прочитать с главной базы'), t('Otherwise: read from the next copy in turn', 'Иначе: прочитать с очередной копии')],
    primary: [t('Read from the main database', 'Прочитать с главной базы')],
    caught: [t('Recall the number of this person’s last save', 'Вспомнить номер последней записи человека'), t('Ask both copies if they have it', 'Спросить обе копии, есть ли она у них'), t('Read from a copy that has it. If neither does, read from the main database', 'Прочитать с копии, где она есть. Если нигде нет, с главной базы')],
  };
  return steps[rule].map(text => `<li class="${steps[before].includes(text) ? '' : 'new'}">${text}</li>`).join('');
}

export type Tone = 'save' | 'read' | 'ask' | 'fresh' | 'old' | 'none';
/** A pill on the way between the servers and a store: it moves from `a` to `b` and stays until `end`. */
export interface Trip { store: number; out: boolean; a: number; b: number; end: number; label: string; tone: Tone }
/** A saved name on its way from the main database to a copy. */
export interface Log { copy: number; a: number; b: number; label?: string }
export interface Mark { at: number; person: number; load: number; mark: 'wait' | 'fresh' | 'old' | 'slow'; ms: number }
export interface Scene { length: number; still?: number; trips: Trip[]; logs: Log[]; marks: Mark[];
  /** The last save each store has, over time. */
  has: { at: number; store: number; n: number }[];
  saved: { at: number; person: number }[];
  /** Finished reads and reads in line. */
  reads?: { at: number; store: number }[];
  line: { a: number; b: number }[];
  /** What the servers know about the person in the walk. */
  site?: { at: number; lines: string[] }[];
  person?: number;
  clock?: (v: number) => number }
export interface Step { title: string; text: string; scene: Scene }

const has = (run: Run, store: number, t: number) => (store ? run.applied[store - 1] : run.saves).filter(x => x <= t).length;

/**
 * The whole run in slow motion. The recording has no visible time for a message to travel, so the clock stops
 * for a moment wherever a server would otherwise act before its previous message arrives. The order never changes.
 */
export function play(run: Run, w: { yes: string; no: string }): Scene {
  const pace = 3, flight = 190, quick = 130;
  const loads = run.people.flatMap((all, person) => all.map((l, load) => ({ ...l, person, load, id: `${person}-${load}` })));
  const events: { t: number; key: string; after?: [string, number][] }[] = [];
  run.saves.forEach((t, p) => events.push({ t, key: `save${p}` }));
  run.applied.forEach((times, c) => times.forEach((t, p) => events.push({ t, key: `copy${c + 1}-${p}` })));
  for (const l of loads) {
    const asking = l.asked ? 2 * quick : 0;
    const after: [string, number][] = [[l.load ? `left${l.person}-${l.load - 1}` : `save${l.person}`, 2 * flight + asking]];
    l.asked?.forEach((n, c) => { if (n > l.person) after.push([`copy${c + 1}-${l.person}`, flight + quick]); });
    events.push({ t: l.arrived, key: `came${l.id}`, after }, { t: l.started, key: `start${l.id}` }, { t: l.left, key: `left${l.id}` });
  }
  const order = ['save', 'copy', 'came', 'left', 'start'];
  const rank = (key: string) => order.findIndex(o => key.startsWith(o));
  events.sort((x, y) => x.t - y.t || rank(x.key) - rank(y.key));
  const v: Record<string, number> = {}, clock: [number, number][] = [[0, 0]];
  let at = flight, before = 0;
  for (const { t, key, after = [] } of events) {
    at = v[key] = Math.max(at + (t - before) * pace, ...after.map(([k, gap]) => v[k] + gap));
    before = t;
    clock.push([at, t]);
  }

  const scene: Scene = { length: 0, trips: [], logs: [], marks: [], has: [0, 1, 2].map(store => ({ at: 0, store, n: 0 })), saved: [], reads: [], line: [] };
  const { trips } = scene;
  // The clock stops when the last page opens, and so does everything else.
  const end = Math.max(...loads.map(l => l.opened));
  run.saves.forEach((_, p) => {
    const t = v[`save${p}`];
    trips.push({ store: 0, out: true, a: t - flight, b: t, end: t, label: String(p + 1), tone: 'save' });
    scene.has.push({ at: t, store: 0, n: p + 1 });
    scene.saved.push({ at: t + flight, person: p });
    for (const copy of [1, 2]) {
      const there = v[`copy${copy}-${p}`];
      scene.logs.push({ copy, a: t, b: there });
      if (run.applied[copy - 1][p] <= end) scene.has.push({ at: there, store: copy, n: p + 1 });
    }
  });
  for (const l of loads) {
    const [came, start, left] = ['came', 'start', 'left'].map(k => v[k + l.id]);
    const sent = came - flight - (l.asked ? 2 * quick : 0);
    l.asked?.forEach((n, c) => trips.push(
      { store: c + 1, out: true, a: sent, b: sent + quick, end: sent + quick, label: '?', tone: 'ask' },
      { store: c + 1, out: false, a: sent + quick, b: sent + 2 * quick, end: sent + 2 * quick, label: n > l.person ? w.yes : w.no, tone: 'ask' }));
    trips.push({ store: l.store, out: true, a: came - flight, b: came, end: l.store ? start : left, label: String(l.person + 1), tone: 'read' },
      { store: l.store, out: false, a: left, b: left + flight, end: left + flight, label: l.fresh ? '✓' : '!', tone: l.fresh ? 'fresh' : 'old' });
    scene.marks.push({ at: sent, person: l.person, load: l.load, mark: 'wait', ms: 0 },
      { at: left + flight, person: l.person, load: l.load, mark: !l.fresh ? 'old' : wait(l) >= SLOW ? 'slow' : 'fresh', ms: wait(l) });
    scene.reads!.push({ at: left, store: l.store });
    if (!l.store) scene.line.push({ a: came, b: start });
    scene.length = Math.max(scene.length, left + flight + 300);
  }
  // Saves that reach a copy later are still on their way in the last frame.
  for (const l of scene.logs) if (l.b > (clock.findLast(c => c[1] <= end)![0])) l.b = Math.max(l.b, scene.length + 1);
  for (const key of ['has', 'marks', 'saved'] as const) scene[key].sort((x: { at: number }, y: { at: number }) => x.at - y.at);
  scene.clock = x => {
    const i = clock.findIndex(c => c[0] >= x);
    if (i < 1) return i ? end : 0;
    const [[x0, t0], [x1, t1]] = [clock[i - 1], clock[i]];
    return Math.min(end, x1 === x0 ? t1 : t0 + (t1 - t0) * (x - x0) / (x1 - x0));
  };
  return scene;
}

/** One person from the same recording, one message at a time. `brief` skips the save, which the reader has already followed. */
export function walk(run: Run, ru: boolean, brief = false): Step[] {
  const t = (en: string, russian: string) => glue(ru ? russian : en);
  const sec = (ms: number) => ru ? `${fixed(ms).replace('.', ',')} с` : `${fixed(ms)} s`;
  const F = 900, stay = Infinity, { rule } = run, late = run.lag === 'late';
  const yes = t('yes', 'да'), no = t('no', 'нет');
  const steps: Step[] = [];
  const first = (test: (l: Load[]) => boolean) => run.people.findIndex(test);
  const person = rule === 'any' ? first(late ? l => l[0].fresh && !l[1].fresh : l => !l[0].fresh && l[1].fresh)
    : rule === 'window' ? first(l => !l[0].store && l[1].store > 0 && l[1].fresh === !late)
    : rule === 'caught' ? run.people.findIndex((l, p) => !l[0].store && l[1].store > 0 && l[1].asked!.filter(got => got > p).length === (late ? 1 : 2)) : 0;
  const n = person + 1, loads = run.people[person], save = run.saves[person];
  const seen = (l: Load) => !l.fresh ? 'old' : wait(l) >= SLOW ? 'slow' : 'fresh';
  /** What the servers keep in mind about this person. */
  const memory = (at: number) => rule === 'caught' ? [t('remember', 'помнят'), t(`save #${n}`, `запись №${n}`)]
    : rule === 'window' ? [t('saved', 'сохранил'), t(`${sec(at - save)} ago`, `${sec(at - save)} назад`)] : [];
  const step = (text: string, when: number, act: (s: Scene) => void, who = person) => {
    const scene: Scene = { length: 0, trips: [], logs: [], line: [], person: who, site: [{ at: 0, lines: who === person && when > save ? memory(when) : [] }],
      has: [0, 1, 2].map(store => ({ at: 0, store, n: has(run, store, when) })),
      saved: when > save || who !== person ? [{ at: 0, person: who }] : [],
      marks: run.people[who].flatMap((l, load) => l.opened <= when ? [{ at: 0, person: who, load, mark: seen(l), ms: wait(l) }] : []) };
    act(scene);
    scene.length = Math.max(scene.length, ...scene.trips.map(m => m.b), ...scene.marks.map(m => m.at)) + 100;
    steps.push({ title: t(`Person ${who + 1} of ${PEOPLE}`, `Человек ${who + 1} из ${PEOPLE}`), text, scene });
  };
  /** The saved name is still on its way: it crawls, but does not arrive within the step. */
  const crawl = (s: Scene, when: number) => {
    for (const copy of [1, 2]) {
      const there = run.applied[copy - 1][person], long = Math.max(12000, (there - save) * 9), share = (when - save) / (there - save);
      if (share < 1) s.logs.push({ copy, a: -share * long, b: (1 - share) * long, label: String(n) });
    }
  };
  const ask = (s: Scene, l: Load, until = stay) => l.asked!.forEach((got, c) => s.trips.push(
    { store: c + 1, out: true, a: 0, b: F, end: F, label: t(`has #${n}?`, `есть №${n}?`), tone: 'ask' },
    { store: c + 1, out: false, a: F, b: 2 * F, end: c + 1 === l.store ? until : stay, label: got >= n ? yes : no, tone: 'ask' }));
  const read = (s: Scene, i: number, from = 0) => {
    const l = loads[i];
    s.marks.push({ at: 0, person, load: i, mark: 'wait', ms: 0 }, { at: from + 2 * F, person, load: i, mark: seen(l), ms: wait(l) });
    s.trips.push({ store: l.store, out: true, a: from, b: from + F, end: from + F, label: t('page', 'страница'), tone: 'read' },
      { store: l.store, out: false, a: from + F, b: from + 2 * F, end: stay, label: l.fresh ? t('new name', 'новое имя') : t('old name', 'старое имя'), tone: l.fresh ? 'fresh' : 'old' });
  };
  const open = (i: number, text: string) => step(text, loads[i].left, s => {
    crawl(s, loads[i].left);
    read(s, i);
    s.site![0].lines = memory(loads[i].sent);
  });
  const age = (i: number) => sec(loads[i].sent - save);
  const copy = (i: number) => loads[i].store;
  const mine = t(`This person’s save is #${n}. `, `Запись этого человека — №${n}. `);
  const reload = brief ? mine + t(`They reload the page ${age(0)} after the save.`, `Через ${age(0)} после сохранения он обновляет страницу.`) : t(`After ${age(0)} the person reloads the page.`, `Через ${age(0)} человек обновляет страницу.`);

  if (!brief) step(t(`This person saves a new name. The main database stores it as save #${n} and answers “saved”. The copies do not have it yet.`,
    `Человек сохраняет новое имя. Главная база записывает его под номером ${n} и отвечает «сохранено». У копий этой записи ещё нет.`)
    + (rule === 'caught' ? t(` The servers remember #${n}.`, ` Серверы запоминают №${n}.`) : rule === 'window' ? t(' The servers remember the time.', ' Серверы запоминают время.') : ''), save - 1, s => {
    s.trips.push({ store: 0, out: true, a: 0, b: F, end: F, label: t('new name', 'новое имя'), tone: 'save' },
      { store: 0, out: false, a: F, b: 2 * F, end: stay, label: t('saved', 'сохранено'), tone: 'none' });
    s.has.push({ at: F, store: 0, n });
    s.saved.push({ at: 2 * F, person });
    for (const c of [1, 2]) s.logs.push({ copy: c, a: F, b: F + 14000, label: String(n) });
    if (rule === 'caught') s.site!.push({ at: 2 * F, lines: memory(save) });
    if (rule === 'window') s.site!.push({ at: 2 * F, lines: [t('remember', 'помнят'), t('the time', 'время')] });
  });

  if (rule === 'any') {
    if (late) {
      open(0, reload
        + t(` The server reads from copy ${copy(0)}. It already has save #${n}, so the name is new.`, ` Сервер читает с копии ${copy(0)}. Запись №${n} до неё уже дошла, и имя новое.`));
      open(1, t(`The next reload goes to copy ${copy(1)}. It is 3 s behind and does not have save #${n}. The person has just seen the new name, and now the old one is back.`,
        `Следующее обновление уходит на копию ${copy(1)}. Она отстаёт на 3 с, и записи №${n} в ней нет. Человек только что видел новое имя, а теперь снова старое.`));
    } else {
      open(0, reload
        + t(` The server reads from copy ${copy(0)}, but save #${n} is still on its way there. The page shows the old name.`, ` Сервер читает с копии ${copy(0)}, а запись №${n} до неё ещё не дошла. На странице старое имя.`));
      open(1, t(`The save reached both copies in about 0.3 s. The next reload goes to copy ${copy(1)}, and the name is new.`,
        `Примерно за 0,3 с запись дошла до обеих копий. Следующее обновление уходит на копию ${copy(1)}, и имя уже новое.`));
    }
  }

  if (rule === 'window') {
    open(0, reload
      + t(' That is less than 1 s, so the server reads from the main database. The new name is there.', ' Это меньше 1 с, поэтому сервер читает с главной базы. Новое имя там есть.'));
    open(1, late ? t(`The next reload comes ${age(1)} after the save. One second has passed, so the server goes to copy ${copy(1)}. That copy is 3 s behind, so the old name is back.`,
      `Следующее обновление приходит через ${age(1)} после сохранения. Секунда прошла, и сервер идёт на копию ${copy(1)}. Она отстаёт на 3 с, и вернулось старое имя.`)
      : t(`The next reload comes ${age(1)} after the save. One second has passed, so the server goes to copy ${copy(1)}. The save is already there, so the name is new.`,
        `Следующее обновление приходит через ${age(1)} после сохранения. Секунда прошла, и сервер идёт на копию ${copy(1)}. Запись туда уже дошла, и имя новое.`));
  }

  if (rule === 'caught') {
    const l = loads[1], [ok, bad] = l.asked![0] >= n ? [1, 2] : [2, 1];
    if (!brief) {
      step(reload + t(` First the server asks both copies if they have save #${n}. Both say no.`,
        ` Сначала сервер спрашивает обе копии, есть ли у них запись №${n}. Обе отвечают «нет».`), loads[0].sent, s => { crawl(s, loads[0].sent); ask(s, loads[0]); s.marks.push({ at: 0, person, load: 0, mark: 'wait', ms: 0 }); });
      open(0, t('So the server reads from the main database. The name is new.', 'Значит, сервер читает с главной базы. Имя новое.'));
      step(late ? t(`On the next reload, copy ${ok} already has save #${n}, and copy ${bad} does not. The server reads from copy ${ok}, and the name is still new.`,
        `Следующее обновление. У копии ${ok} запись №${n} уже есть, у копии ${bad} ещё нет. Сервер читает с копии ${ok}, и имя по-прежнему новое.`)
        : t(`On the next reload, both copies have save #${n}. The server reads from copy ${l.store} and leaves the main database alone.`,
          `Следующее обновление. Теперь запись №${n} есть у обеих копий. Сервер читает с копии ${l.store} и не трогает главную базу.`),
      l.left, s => { crawl(s, l.left); ask(s, l, 2.6 * F); read(s, 1, 2.6 * F); });
    } else {
      step(mine + (late ? t(`On the second reload, copy ${ok} already has it. Copy ${bad} is behind and says no.`, `При втором обновлении у копии ${ok} эта запись уже есть, а копия ${bad} отстала и отвечает «нет».`)
        : t('On the second reload, both copies answer that they already have it.', 'При втором обновлении обе копии отвечают, что эта запись у них уже есть.')), l.sent, s => { crawl(s, l.sent); ask(s, l); s.marks.push({ at: 0, person, load: 1, mark: 'wait', ms: 0 }); });
      open(1, late ? t(`The server reads from copy ${ok}, and the name is new. It skips the slow copy.`, `Сервер читает с копии ${ok}, и имя новое. Отставшую копию он обходит.`)
        : t(`The server can read from either of them. It reads from copy ${l.store}, and the name is new.`, `Читать можно с любой. Сервер читает с копии ${l.store}, и имя новое.`));
    }
  }

  if (rule === 'primary') {
    open(0, reload
      + t(` The server reads from the main database, where the name was saved. The name is new.`,
      ` Сервер читает с главной базы, куда имя и записали. Имя новое.`));
    const all = run.people.flat(), slow = all.reduce((a, b) => wait(b) > wait(a) ? b : a), who = run.people.findIndex(l => l.includes(slow)), load = run.people[who].indexOf(slow);
    const ahead = all.filter(l => l !== slow && l.arrived <= slow.arrived && l.left > slow.arrived).length;
    const behind = all.filter(l => l.arrived > slow.arrived && l.arrived <= slow.left).length;
    step(t(`Everyone else reads there too, and the main database serves pages one at a time. When person ${who + 1} reloads for the ${['first', 'second', 'third'][load]} time, ${ahead} others are ahead. The page takes ${sec(wait(slow))} to open, and in that time ${behind} more join the queue behind them.`,
      `Но туда же идут и все остальные, а главная база отдаёт страницы по одной. Когда человек ${who + 1} обновил страницу в ${['первый', 'второй', 'третий'][load]} раз, перед ним было ${ahead} других. Страница открывается ${sec(wait(slow))}, а за это время за ним встают ещё ${behind}.`), slow.arrived, s => {
      // The picture waits while the reader compares it with the number in the text, and at the end it stops with this person's answer.
      const x = (time: number) => F + (time > slow.arrived ? 1500 + (time - slow.arrived) * 4 : (time - slow.arrived) * 4), past = (time: number) => time > slow.left ? stay : x(time);
      for (const l of all) if (l.left > slow.arrived && l.arrived <= slow.left) {
        const came = x(l.arrived), mine = l === slow;
        s.trips.push({ store: 0, out: true, a: mine || came > F ? came - F : came - F - 1, b: mine || came > F ? came : came - F, end: past(l.left), label: String(run.people.findIndex(p => p.includes(l)) + 1), tone: 'read' });
        s.line.push({ a: mine || came > F ? came : -1, b: past(l.left) });
      }
      s.trips.push({ store: 0, out: false, a: x(slow.left), b: x(slow.left) + F, end: stay, label: t('new name', 'новое имя'), tone: 'fresh' });
      s.marks.push({ at: 0, person: who, load, mark: 'wait', ms: 0 }, { at: x(slow.left) + F, person: who, load, mark: 'slow', ms: wait(slow) });
      run.saves.forEach((time, i) => { if (time > slow.arrived && time <= slow.left) s.has.push({ at: x(time), store: 0, n: i + 1 }); });
      run.applied.forEach((times, c) => times.forEach((time, i) => { if (time > slow.arrived && time <= slow.left) s.has.push({ at: x(time), store: c + 1, n: i + 1 }); }));
    }, who);
  }
  return steps;
}
