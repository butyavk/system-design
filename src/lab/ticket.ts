/** Turns the recorded ticket sales into scenes: messages, server states and database values over time. */
import data from '../../labs/ticket-oversell/flow/lab.json';
import { fixed } from './glue';

export type Rule = 'read' | 'recheck' | 'atomic';
export interface Setup { rule: Rule; servers: number }
type Event = [number, string, number?];
export interface Run extends Setup {
  sold: number; counter: number; refused: number; ms: number; waits: number; waited: number; buyers: Event[][];
}
export type Tone = 'ask' | 'answer' | 'write' | 'ticket' | 'extra' | 'full';
/** A pill moves between a server and the database from `a` to `b`, then stays until `end`. */
export interface Message { server: number; out: boolean; a: number; b: number; end: number; label: string; tone: Tone }
export interface ServerState { at: number; server: number; text: string; left: number }
export interface DbState { at: number; counter: number; tickets: number; refused: number }
/** Every trip to the database in the recorded run. */
export const calls = (run: Run) => run.buyers.flat().filter(e => e[1] === 'read').length + (run.rule === 'atomic' ? run.buyers.length : run.sold);
export interface Scene { length: number; messages: Message[]; servers: ServerState[]; db: DbState[]; clock?: (v: number) => number; dim?: number[]; lanes?: boolean;
  /** From here on there are only refusals, so the player may hurry. */
  tail?: number }
export interface Step { title: string; text: string; scene: Scene }

export const SEATS = data.seats;
export const BUYERS = 60;
export const RECORDED = data.recorded;
const runs = data.runs as unknown as Run[];
export const find = (s: Setup) => runs.find(r => r.rule === s.rule && r.servers === s.servers)!;

export function words(ru: boolean) {
  const t = (en: string, russian: string) => ru ? russian : en;
  return {
    rules: { read: t('Ask, then write', 'Спросить, потом записать'), recheck: t('Ask twice, then write', 'Спросить дважды, потом записать'), atomic: t('One command', 'Одной командой') } as Record<Rule, string>,
    servers: (n: number) => n === 1 ? t('1 server', '1 сервер') : t('4 servers', '4 сервера'),
    start: { title: t('How many tickets will be sold?', 'Сколько билетов продадут?'), button: t('Start the sale', 'Запустить продажу'),
      text: t('Start the sale, then change the settings one by one and compare', 'Запустите продажу, потом меняйте настройки по одной и сравнивайте') },
    ask: t('how many?', 'сколько?'),
    set: (n: number) => t(`set ${n}`, `запиши ${n}`),
    add: t('+1 if < 20', '+1, если < 20'),
    ticket: t('ticket', 'билет'),
    full: t('sold out', 'мест нет'),
    free: t('waiting to start', 'ждёт начала'),
    took: t('got a request', 'принял запрос'),
    asked: t('asked', 'спросил базу'),
    knows: (n: number) => t(`read ${n}`, `помнит ${n}`),
    prepares: (n: number) => t(`preparing, read ${n}`, `готовит, помнит ${n}`),
    working: t('prepares an order', 'готовит заказ'),
    waits: t('waiting its turn', 'ждёт базу'),
    sold: t('issued a ticket', 'выдал билет'),
    sent: t('sent the command', 'послал команду'),
    writes: t('writes the number', 'записывает число'),
    refused: t('refused: sold out', 'отказал: мест нет'),
    done: t('finished', 'закончил'),
  };
}
type Words = ReturnType<typeof words>;

/** What a server does for one buyer, as list items; steps the previous rule did not have are marked. */
export function path(rule: Rule, ru: boolean, before: Rule = rule) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const ask = [t('Ask how many are sold', 'Спросить, сколько продано'), 'SELECT sold'];
  const work = [t('Prepare the order, 0.1 s', 'Подготовить заказ, 0,1 с')];
  const write = [t('If fewer than 20 are sold, write the answer plus 1 and issue a ticket', 'Если продано меньше 20, записать ответ плюс 1 и выдать билет'), t('UPDATE … SET sold = answer + 1', 'UPDATE … SET sold = ответ + 1')];
  const steps: Record<Rule, string[][]> = { read: [ask, work, write], recheck: [ask, work, [t('Ask again', 'Спросить ещё раз'), 'SELECT sold'], write],
    atomic: [work, [t('In one command: add 1 if fewer than 20 are sold. If it worked, issue a ticket', 'Одной командой: прибавить 1, если продано меньше 20. Если получилось, выдать билет'), 'UPDATE … SET sold = sold + 1 WHERE sold < 20']] };
  const old = steps[before].map(x => x[0]);
  return steps[rule].map(([text, code]) => `<li class="${old.includes(text) ? '' : 'new'}">${text}${code ? `<code>${code.replace('<', '&lt;')}</code>` : ''}</li>`).join('');
}

interface Sale { buyer: number; server: number; at: number; wrote: number; counter: number; tickets: number; value?: number; waited: number }

/** Replays the commits in recorded order, so every counter value on screen comes from the run. */
function commits(run: Run): Sale[] {
  let counter = 0, tickets = 0;
  return run.buyers.map((events, i) => {
    const sold = events.find(e => e[1] === 'sold');
    const busy = events.find(e => e[1] === 'busy');
    const reads = events.filter(e => e[1] === 'read');
    return sold && {
      buyer: i, server: i % run.servers, at: sold[0], wrote: busy ? busy[0] : sold[0] - 7,
      value: reads.at(-1)?.[2], waited: events.find(e => e[1] === 'acquired')?.[2] ?? 0,
    };
  }).filter((s): s is Exclude<typeof s, undefined> => !!s).sort((a, b) => a.at - b.at).map(s => {
    counter = run.rule === 'atomic' ? counter + 1 : s.value! + 1;
    return { ...s, counter, tickets: ++tickets };
  });
}

/** Average time from the last answer to the saved write: how long the answer had to get old. */
export function gap(run: Run) {
  const all = commits(run).map(c => c.at - run.buyers[c.buyer].filter(e => e[1] === 'read').at(-1)![0]);
  return Math.round(all.reduce((x, y) => x + y, 0) / all.length);
}

/**
 * The whole sale, slowed down. Messages need a visible time to travel, which the recording does not have,
 * so events are laid out in the order the database handled them: an answer always leaves with the counter
 * the database shows at that moment, and a server never acts before its previous message arrives.
 */
export function sale(run: Run, w: Words): Scene {
  const one = run.servers === 1;
  const pace = one ? 3 : 6, flight = one ? 70 : 120;
  const v = (t: number) => t * pace + flight;
  const messages: Message[] = [], servers: ServerState[] = [], db: DbState[] = [{ at: 0, counter: 0, tickets: 0, refused: 0 }];
  const lines = Array.from({ length: run.servers }, (_, s) => run.buyers.filter((_, i) => i % run.servers === s).length);
  lines.forEach((n, s) => servers.push({ at: 0, server: s, text: w.free, left: n }));

  const saved = commits(run);
  const value = (k: number) => k ? saved[k - 1].counter : 0;
  /** The stretch of commits during which the counter held the value that a read returned. */
  const heldAt = (t: number, read: number): [number, number] => {
    let best = 0, distance = Infinity;
    for (let k = 0; k <= saved.length; k++) {
      if (value(k) !== read) continue;
      const d = Math.max((k ? saved[k - 1].at : 0) - t, t - (saved[k]?.at ?? Infinity), 0);
      if (d <= distance) [best, distance] = [k, d];
    }
    let from = best, to = best;
    while (from && value(from - 1) === read) from--;
    while (to < saved.length && value(to + 1) === read) to++;
    return [from, to];
  };
  interface Act { slot: number; from: number; t: number; buyer: number; kind: 'read' | 'sold' | 'full'; value: number; sale?: Sale }
  const acts: Act[] = saved.map((c, k) => ({ slot: k + 1, from: k + 1, t: -1, buyer: c.buyer, kind: 'sold', value: 0, sale: c }));
  run.buyers.forEach((events, buyer) => {
    let from = saved.length, slot = saved.length;
    for (const [t, type, read] of events) {
      if (type === 'read') {
        [from, slot] = heldAt(t, read!);
        acts.push({ slot, from, t, buyer, kind: 'read', value: read! });
      }
      if (type === 'full') acts.push({ slot, from, t, buyer, kind: 'full', value: 0 });
    }
  });
  acts.sort((a, b) => a.slot - b.slot || a.t - b.t || a.buyer - b.buyer);

  let lastRead = 0, lastWrite = 0;
  const asked = new Set<number>();
  const written = [0], ready = lines.map(() => 0), clock: [number, number][] = [[0, 0]];
  for (const act of acts) {
    const server = act.buyer % run.servers, left = lines[server] - Math.floor(act.buyer / run.servers) - 1;
    const say = (at: number, text: string) => servers.push({ at, server, text, left });
    const send = (out: boolean, a: number, label: string, tone: Tone, end = a + flight) =>
      messages.push({ server, out, a, b: a + flight, end, label, tone });
    const busy = run.buyers[act.buyer].find(e => e[1] === 'busy')?.[0];
    const t = act.sale?.at ?? act.t;
    if (act.kind === 'full' && run.rule !== 'atomic') {
      const at = ready[server] = Math.max(v(t), ready[server]);
      db.push({ at, counter: -1, tickets: -1, refused: 1 });
      say(at, w.refused);
      continue;
    }
    if (act.kind === 'read') {
      const at = Math.max(v(t), ready[server] + flight, written[act.from] + 1);
      lastRead = Math.max(lastRead, at);
      clock.push([at, t]);
      say(at - flight, w.asked);
      send(true, at - flight, '?', 'ask');
      send(false, at, String(act.value), 'answer');
      const second = asked.has(act.buyer);
      asked.add(act.buyer);
      say(ready[server] = at + flight, second ? w.knows(act.value) : w.prepares(act.value));
    } else {
      const arrive = Math.max(v(act.sale?.wrote ?? busy ?? t - 1), ready[server] + flight);
      const at = lastWrite = Math.max(lastWrite + 1, lastRead + flight * .75, v(t), arrive);
      clock.push([at, t]);
      if (run.rule === 'atomic') say(ready[server], w.working);
      send(true, arrive - flight, run.rule === 'atomic' ? '+1' : String(act.sale!.value! + 1), 'write', at);
      say(arrive - flight, run.rule === 'atomic' ? w.sent : w.writes);
      if (busy) say(arrive, w.waits);
      if (act.sale) {
        written[act.slot] = at;
        const extra = act.sale.tickets > SEATS;
        db.push({ at, counter: act.sale.counter, tickets: act.sale.tickets, refused: 0 });
        send(false, at, extra ? '!' : '✓', extra ? 'extra' : 'ticket');
      } else {
        db.push({ at, counter: -1, tickets: -1, refused: 1 });
        send(false, at, '–', 'full');
      }
      say(ready[server] = at + flight, act.sale ? w.sold : w.refused);
    }
  }
  db.sort((a, b) => a.at - b.at);
  for (let i = 1; i < db.length; i++) {
    db[i].refused += db[i - 1].refused;
    if (db[i].tickets < 0) Object.assign(db[i], { counter: db[i - 1].counter, tickets: db[i - 1].tickets });
  }
  const length = Math.max(...ready) + 300;
  clock.push([length, run.ms]);
  clock.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < clock.length; i++) clock[i][1] = Math.max(clock[i][1], clock[i - 1][1]);
  for (let s = 0; s < run.servers; s++) servers.push({ at: length - 1, server: s, text: w.done, left: 0 });
  servers.sort((a, b) => a.at - b.at);
  const tail = db.filter(d => d.tickets === run.sold)[0].at + 700;
  return { length, messages, servers, db, lanes: true, tail, clock: x => {
    const i = clock.findIndex(c => c[0] >= x);
    if (i < 1) return i ? run.ms : 0;
    const [[x0, t0], [x1, t1]] = [clock[i - 1], clock[i]];
    return x1 === x0 ? t1 : t0 + (t1 - t0) * (x - x0) / (x1 - x0);
  } };
}

/** Two neighbouring purchases from the same recording, one message at a time. `brief` skips what the reader has already seen. */
export function walk(run: Run, ru: boolean, w: Words, brief = false): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en;
  const [a, b] = commits(run);
  const A = a.server, B = b.server, one = run.servers === 1;
  const name = (s: number) => t(`Server ${s + 1}`, `Сервер ${s + 1}`);
  let dim = [0, 1, 2, 3].filter(s => s !== A && s !== B);
  const F = 900;
  const small = (s: number) => t(`server ${s + 1}`, `сервер ${s + 1}`);
  const state: Record<number, string> = { [A]: run.rule === 'atomic' ? w.working : w.took, [B]: run.rule === 'atomic' ? w.working : w.took };
  let db = { counter: 0, tickets: 0 };
  const steps: Step[] = [];
  let second = false, lefts = 1;
  const left = (s: number) => run.buyers.filter((_, i) => i % run.servers === s).length - (one && second ? 2 : lefts);
  const step = (text: string, act: (add: (m: Omit<Message, 'a' | 'b' | 'end'> & { a?: number; end?: number }) => void,
    say: (s: number, x: string, at?: number) => void, write: (x: typeof db, at: number) => void) => void) => {
    const messages: Message[] = [];
    const servers: ServerState[] = Object.keys(state).map(Number).map(s => ({ at: 0, server: s, text: state[s], left: left(s) }));
    const states: DbState[] = [{ at: 0, ...db, refused: 0 }];
    let length = 0;
    act(m => {
      const start = m.a ?? 0;
      messages.push({ ...m, a: start, b: start + F, end: m.end ?? start + F });
      length = Math.max(length, start + F);
    }, (s, x, at = F) => { state[s] = x; servers.push({ at, server: s, text: x, left: left(s) }); },
    (x, at) => { db = x; states.push({ at, ...x, refused: 0 }); });
    steps.push({ title: t('Two of the 60 buyers', 'Два покупателя из 60'), text, scene: { length: length + 100, messages, servers, db: states, dim } });
  };
  const stay = Infinity;
  const read = (s: number, value: number, text: string) => step(text, (add, say) => {
    add({ server: s, out: true, label: w.ask, tone: 'ask' });
    say(s, w.asked, 0);
    add({ server: s, out: false, a: F, label: String(value), tone: 'answer', end: stay });
    say(s, w.knows(value), 2 * F);
  });
  const write = (c: Sale, text: string) => step(text, (add, say, set) => {
    add({ server: c.server, out: true, label: run.rule === 'atomic' ? w.add : w.set(c.value! + 1), tone: 'write' });
    set({ counter: c.counter, tickets: c.tickets }, F);
    add({ server: c.server, out: false, a: F, label: w.ticket, tone: 'ticket', end: stay });
    say(c.server, run.rule === 'atomic' ? w.sent : w.writes, 0);
    say(c.server, w.sold, 2 * F);
  });

  if (run.rule === 'atomic') {
    if (one) {
      write(a, t(`The server sends one command: add 1 if fewer than 20 are sold. The database checks and writes at once: 0 becomes 1.`,
        `Сервер посылает одну команду: прибавь 1, если продано меньше 20. База сама проверяет и сразу записывает: было 0, стало 1.`));
      second = true;
      write(b, t(`Then the next buyer, same command: 1 becomes 2. All 60 people joined one queue: two have tickets, 58 are waiting.`,
        `Потом следующий покупатель и та же команда: было 1, стало 2. Все 60 человек встали в одну очередь: двое уже с билетами, 58 ждут.`));
      return steps;
    }
    step(t(`${name(A)} and ${small(B)} send the same command almost together: add 1 if fewer than 20 are sold. Nobody asks for the number first.`,
      `${name(A)} и ${small(B)} почти одновременно посылают одну и ту же команду: прибавь 1, если продано меньше 20. Число заранее никто не спрашивает.`),
    (add, say) => {
      for (const s of [A, B]) { add({ server: s, out: true, label: w.add, tone: 'write', end: stay }); say(s, w.sent, 0); }
      say(B, w.waits);
    });
    step(t(`The database runs these commands one at a time. ${name(A)} goes first: 0 sold is less than 20, so the database writes 1. ${name(B)} waits ${fixed(b.waited, 2)} s.`,
      `Такие команды база выполняет по очереди. Первой идёт команда сервера ${A + 1}: продано 0, это меньше 20, база записывает 1. ${name(B)} ждёт ${fixed(b.waited, 2).replace('.', ',')} с.`),
    (add, say, set) => {
      add({ server: B, out: true, a: -F, label: w.add, tone: 'write', end: stay });
      set({ counter: 1, tickets: 1 }, 300);
      add({ server: A, out: false, a: 300, label: w.ticket, tone: 'ticket', end: stay });
      say(A, w.sold, 300 + F);
    });
    step(t(`Now ${small(B)}. The database checks the current number, 1, and writes 2. Nobody can get in between the check and the write. Two tickets, and the counter says two.`,
      `Теперь команда сервера ${B + 1}. База проверяет свежее число 1 и записывает 2. Между проверкой и записью никто не вклинится. Билетов два, и в счётчике два.`),
    (add, say, set) => {
      set({ counter: 2, tickets: 2 }, 300);
      add({ server: B, out: false, a: 300, label: w.ticket, tone: 'ticket', end: stay });
      say(B, w.sold, 300 + F);
    });
    return steps;
  }

  const twice = run.rule === 'recheck';
  if (one) {
    read(0, a.value!, t(`The server asks how many tickets are sold. The database answers 0.`,
      `Сервер спрашивает базу, сколько продано. Ответ: 0.`));
    if (twice) read(0, a.value!, t(`The order is ready, and the server asks again. Still 0: nobody else sells.`,
      `Заказ готов, и сервер спрашивает ещё раз. Ответ снова 0: больше никто не продаёт.`));
    write(a, t(`The server adds one and writes 1. Nobody else could change the number in the meantime.`,
      `Сервер прибавляет 1 и записывает 1. Больше никто число не менял.`));
    second = true;
    step(t(`Only now does the next buyer get a turn. The server asks${twice ? ' twice' : ''} and gets the fresh number: 1.`,
      `Только теперь очередь следующего покупателя. Сервер ${twice ? 'дважды спрашивает и оба раза' : 'снова спрашивает и'} получает свежее число: 1.`), (add, say) => {
      for (let n = 0; n < (twice ? 2 : 1); n++) {
        add({ server: 0, out: true, a: 2 * n * F, label: w.ask, tone: 'ask' });
        say(0, w.asked, 2 * n * F);
        add({ server: 0, out: false, a: (2 * n + 1) * F, label: String(b.value), tone: 'answer', end: twice && !n ? 2 * F : stay });
        say(0, w.knows(b.value!), (2 * n + 2) * F);
      }
    });
    write(b, t(`The server writes 2. There is no mistake, but there is one queue for everyone: two people have tickets, the other 58 are waiting.`,
      `Сервер записывает 2. Ошибки нет, но очередь одна на всех: двое уже с билетами, остальные 58 ждут.`));
    return steps;
  }
  if (brief) state[A] = state[B] = w.knows(a.value!);
  else {
    read(A, a.value!, t(`${name(A)} asks the database how many tickets are sold. The answer is ${a.value}.`,
      `${name(A)} спрашивает базу, сколько билетов продано. Ответ: ${a.value}.`));
    read(B, b.value!, t(`${name(B)} asks the same thing at the same moment. The answer is also ${b.value}, because nobody has written anything yet.`,
      `${name(B)} в тот же момент спрашивает то же самое. Ответ тоже ${b.value}: никто ещё ничего не записал.`));
  }
  if (twice) step(t(`${brief ? `${name(A)} and ${small(B)} already got ${a.value}. ` : ''}Just before writing both ask again, and both get ${a.value}: neither has written yet.`,
    `${brief ? `${name(A)} и ${small(B)} уже получили ${a.value}. ` : ''}Перед самой записью оба спрашивают ещё раз и снова получают ${a.value}: никто из них ещё не записал.`), (add, say) => {
    for (const [s, value] of [[A, a.value!], [B, b.value!]]) {
      add({ server: s, out: true, label: w.ask, tone: 'ask' });
      say(s, w.asked, 0);
      add({ server: s, out: false, a: F, label: String(value), tone: 'answer', end: stay });
      say(s, w.knows(value), 2 * F);
    }
  });
  if (brief) step(t(`Both add 1 and write ${a.value! + 1}. Two tickets are out, but the counter says one. The second question did not help here.`,
    `Оба прибавляют 1 и записывают ${a.value! + 1}. Билетов два, а в счётчике один. Здесь второй вопрос не помог.`), (add, say, set) => {
    for (const [i, c] of [a, b].entries()) {
      const at = i * F * .7;
      add({ server: c.server, out: true, a: at, label: w.set(c.value! + 1), tone: 'write' });
      say(c.server, w.writes, at);
      set({ counter: c.counter, tickets: c.tickets }, at + F);
      add({ server: c.server, out: false, a: at + F, label: w.ticket, tone: 'ticket', end: stay });
      say(c.server, w.sold, at + 2 * F);
    }
  });
  else {
    write(a, t(`${name(A)} got ${a.value}, adds 1 and writes ${a.value! + 1}. The first ticket is out.`,
      `${name(A)} получил ${a.value}, прибавляет 1 и записывает ${a.value! + 1}. Первый билет выдан.`));
    write(b, t(`${name(B)} does not know about it: it remembers ${b.value} and also writes ${b.value! + 1}. Two tickets are out, but the counter says one.`,
      `${name(B)} об этом не знает: он помнит ${b.value} и тоже записывает ${b.value! + 1}. Билетов уже два, а в счётчике один.`));
  }
  if (twice) {
    // The first buyer whose second answer differed: the case where asking again did help.
    const helped = commits(run).find(c => run.buyers[c.buyer].find(e => e[1] === 'read')![2] !== c.value)!;
    const first = run.buyers[helped.buyer].find(e => e[1] === 'read')![2]!;
    const s = helped.server;
    dim = [0, 1, 2, 3].filter(x => x !== s);
    db = { counter: helped.value!, tickets: helped.tickets - 1 };
    state[s] = w.knows(first);
    lefts = Math.floor(helped.buyer / run.servers) + 1;
    step(t(`Later: just before writing, ${small(s)} learned that the number was already ${helped.value}, and wrote ${helped.counter}. But the earlier mistakes remain: ${helped.tickets} tickets are out, and the counter says ${helped.counter}.`,
      `Позже: перед записью ${small(s)} узнал, что число уже ${helped.value}, и записал ${helped.counter}. Но прежние ошибки остались: билетов уже ${helped.tickets}, а в счётчике ${helped.counter}.`),
    (add, say, set) => {
      add({ server: s, out: true, label: w.ask, tone: 'ask' });
      add({ server: s, out: false, a: F, label: String(helped.value), tone: 'answer', end: 2 * F });
      say(s, w.writes, 2 * F);
      add({ server: s, out: true, a: 2 * F, label: w.set(helped.value! + 1), tone: 'write' });
      set({ counter: helped.counter, tickets: helped.tickets }, 3 * F);
      add({ server: s, out: false, a: 3 * F, label: w.ticket, tone: 'ticket', end: stay });
      say(s, w.sold, 4 * F);
    });
    steps.at(-1)!.title = t('The second question helped', 'Второй вопрос помог');
  }
  return steps;
}
