/** Turns the recorded purchases into scenes: who holds a purchase, what goes to the database, what the buyers get. */
import data from '../../labs/seam-lab/flow/lab.json';
import { glue } from './glue';

export type Rule = 'read' | 'atomic';
export interface Setup { rule: Rule; share: number }
type Reply = 'paid' | 'refused' | 'silent';
/** One purchase; times are in milliseconds from the start of its group, `order` is its place in the database. */
interface Record { n: number; reply: Reply; sent: number; answered: number; read: number | null; saw: number | null; done: number; charged: boolean; order: number }
export interface Run extends Setup {
  paid: number; refused: number; balance: number; silent: number;
  /** Buyers who got an error and whose money was taken all the same. */
  late: number;
  /** How long the new service was frozen. */
  woken: number;
  /** Eight purchases from one account, then eight people with accounts of their own. */
  first: Record[]; second: Record[];
}
export type Home = 'old' | 'service';
/** All times are on the screen. */
export interface Buy {
  n: number; home: Home; kind: Reply | 'extra';
  come: number; moved: number;
  /** The purchase knows the balance. */
  seen: number;
  /** The buyer learns the result or stops waiting. */
  end: number;
  /** The program has finished with the purchase. */
  gone: number;
}
export type Tone = 'ask' | 'answer' | 'write' | 'ok' | 'no' | 'over' | 'hop';
/** `hop` goes between the old program and the service, the rest between a program and the database. */
export interface Message { home: Home; out: boolean; a: number; b: number; end: number; tone: Tone; label: string; sign: string }
export interface Scene {
  length: number;
  buys: Buy[]; messages: Message[];
  balance: [at: number, left: number][];
  /** Other people's accounts that have been charged. */
  others: [at: number, count: number][];
  frozen: [from: number, to: number];
  /** From here on the second group is on the screen. */
  second: number;
  clock: [at: number, ms: number][];
  /** Labels are written out: there is only one message at a time. */
  slow: boolean;
  focus?: number[];
}
export interface Step { title: string; text: string; scene: Scene }

export const COUNT = 8;
export const RECORDED = data.recorded;
export const OPENING = data.opening;
export const PRICE = data.price;
/** How long the store waits for the new service, in seconds. */
export const PATIENCE = 2;
export const FREEZE = 3;
export const SHARES = [0, 25, 100];
const runs = data.runs as Run[];
export const find = (s: Setup) => runs.find(r => r.rule === s.rule && r.share === s.share)!;

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : many;
export const money = (n: number, ru: boolean) => (n < 0 ? '−' : '') + (ru ? `${Math.abs(n)} $` : `$${Math.abs(n)}`);

export function words(ru: boolean) {
  const t = (en: string, russian: string) => glue(ru ? russian : en);
  return {
    rules: { read: t('Check, then charge', 'Проверить, потом списать'), atomic: t('Check and charge in one step', 'Проверить и списать одним действием') },
    shares: { 0: t('None', 'Ни одной'), 25: t('Every fourth', 'Каждая четвёртая'), 100: t('All', 'Все') } as { [share: number]: string },
    start: { title: t('How many purchases will go through?', 'Сколько покупок пройдёт?'), text: t('Run it, then change one setting at a time', 'Запустите и меняйте по одной настройке'), button: t('Run the purchases', 'Запустить покупки') },
  };
}

/** What happens to every purchase, as list items; steps the previous setup did not have are marked. */
export function path(setup: Setup, ru: boolean, before: Setup = setup) {
  const t = (en: string, russian: string) => ru ? russian : en;
  const steps = ({ rule, share }: Setup): string[][] => [
    ...share === 100 ? [[t('The old program passes it to the new service', 'Старая программа передаёт её новой службе')]]
      : share ? [[t('The old program passes every fourth one to the new service', 'Каждую четвёртую старая программа передаёт новой службе')]] : [],
    ...rule === 'read' ? [
      [t('Ask for the balance', 'Спросить остаток'), 'SELECT balance'],
      [t('If there is enough, prepare the charge, 0.5 s', 'Если хватает, подготовить списание, 0,5 с')],
      [t('Take $7', 'Списать 7 $'), 'SET balance = balance - 7'],
    ] : [
      [t('In one step: take $7 if the account has it', 'Одним действием: списать 7 $, если они есть на счёте'), 'SET balance = balance - 7 WHERE balance >= 7'],
      [t('Not enough: decline', 'Не хватило: отказать')],
    ],
  ];
  const known = steps(before).map(x => x[0]);
  return steps(setup).map(([text, code]) => `<li class="${known.includes(text) ? '' : 'new'}">${text.replace('7 $', '7 $')}${code ? `<code>${code.replace('>', '&gt;')}</code>` : ''}</li>`).join('');
}

const never = 1e9;
const homeOf = (n: number, share: number): Home => share === 100 || share === 25 && n % 4 === 0 ? 'service' : 'old';
const byOrder = (a: Record, b: Record) => a.order - b.order;
const byRead = (a: Record, b: Record) => a.read! - b.read!;

/** A scene in the making: every method starts something at a given moment and returns the moment it is over. */
class Stage {
  scene: Scene;
  constructor(private run: Run, private F: number, slow: boolean, private ru: boolean) {
    const covered = run.first.find(p => p.order === 0)!.n;
    this.scene = {
      length: 0, messages: [], balance: [[-1, OPENING]], others: [[-1, 0]], frozen: [never, never], second: never, clock: [[0, 0]], slow,
      buys: [...run.first, ...run.second].map(p => ({
        n: p.n, home: homeOf(p.n, run.share), kind: p.reply === 'paid' && p.n <= COUNT && p.n !== covered ? 'extra' : p.reply,
        come: never, moved: never, seen: never, end: never, gone: never,
      })),
    };
  }
  buy(n: number) { return this.scene.buys[n - 1]; }
  private send(home: Home, out: boolean, a: number, tone: Tone, label: string, sign = label) {
    const b = a + this.F * (tone === 'hop' ? .7 : 1);
    this.scene.messages.push({ home, out, a, b, end: b, tone, label, sign });
    return b;
  }
  /** Purchases reach the old program, and it passes some of them on. */
  arrive(list: Record[], at: number) {
    let end = at;
    for (const { n } of list) {
      const buy = this.buy(n);
      buy.come = at;
      buy.moved = buy.home === 'service' ? this.send('service', true, at + 250, 'hop', String(n)) : at;
      end = Math.max(end, buy.moved);
    }
    return end;
  }
  /** Purchases that are already in their places when the scene begins. */
  settle(list: Record[], seen = false) {
    for (const { n } of list) Object.assign(this.buy(n), { come: -1, moved: -1, ...seen && { seen: -1 } });
  }
  /** Everything about these purchases is over when the scene begins. */
  finish(list: Record[], known = true) {
    for (const p of [...list].sort(byOrder)) {
      Object.assign(this.buy(p.n), { come: -1, moved: -1, seen: -1, end: known ? -1 : never, gone: -1 });
      if (p.charged) this.charged(p, -1);
    }
  }
  private charged(p: Record, at: number) {
    const { balance, others } = this.scene;
    if (p.n <= COUNT) balance.push([at, balance.at(-1)![1] - PRICE]);
    else others.push([at, others.at(-1)![1] + 1]);
  }
  ask(p: Record, at: number) {
    const buy = this.buy(p.n), db = this.send(buy.home, true, at, 'ask', this.ru ? 'остаток?' : 'balance?', '$?');
    this.time(db, p.read!);
    return buy.seen = this.send(buy.home, false, db, 'answer', money(p.saw!, this.ru), money(p.saw!, this.ru));
  }
  charge(p: Record, at: number) {
    const buy = this.buy(p.n), wish = this.run.rule === 'atomic' ? this.ru ? '−7 $, если есть' : '$7 if possible' : money(-PRICE, this.ru);
    const db = this.send(buy.home, true, at, 'write', wish, `−${PRICE}`);
    if (p.charged) this.charged(p, db);
    this.time(db, p.done);
    // Taking money the account does not have is no success, even though the database agreed.
    const over = p.charged && p.n <= COUNT && this.scene.balance.at(-1)![1] < 0;
    let back = this.send(buy.home, false, db, over ? 'over' : p.charged ? 'ok' : 'no', p.charged ? this.ru ? 'списано' : 'done' : this.ru ? 'не хватает' : 'too little', over ? '!' : p.charged ? '✓' : '–');
    buy.gone = back;
    if (p.reply === 'silent') return back;
    if (buy.home === 'service') back = this.send('service', false, back, 'hop', String(p.n));
    return buy.end = back;
  }
  /** Keeps the clock on the screen in step with the recording. */
  time(at: number, ms: number) {
    const [last, was] = this.scene.clock.at(-1)!;
    this.scene.clock.push([Math.max(at, last), Math.max(ms, was)]);
  }
  /** All of these purchases, with the gaps between them stretched and their order kept. */
  work(list: Record[], at: number, gap: number, read = this.run.rule === 'read') {
    let end = at;
    if (read) {
      [...list].sort(byRead).forEach((p, i) => { end = this.ask(p, at + i * gap); });
      at = end + 350;
    }
    [...list].sort(byOrder).forEach((p, i) => { end = Math.max(end, this.charge(p, at + i * gap * 1.25)); });
    return end;
  }
  /** The service freezes, and eight other people pay. */
  freeze(at: number, gap: number) {
    const { second, share } = this.run, silent = second.filter(p => p.reply === 'silent');
    this.scene.second = this.scene.frozen[0] = at;
    this.scene.clock.push([at, this.scene.clock.at(-1)![1]], [at, 0]);
    const start = this.arrive(second, at + 700);
    this.scene.clock.push([at + 700, 0]);
    const quick = second.filter(p => p.reply !== 'silent');
    const over = quick.length ? this.work(quick, share ? start : at + 900, gap) : start;
    if (!share) return over;
    const up = Math.max(over + 300, start + 1500);
    for (const p of silent) this.buy(p.n).end = up;
    this.time(up, Math.max(...silent.map(p => p.answered)));
    return up;
  }
  wake(at: number) {
    this.scene.frozen[1] = at;
    this.time(at, this.run.woken);
    return at;
  }
  late(at: number, gap: number) { return this.work(this.run.second.filter(p => p.reply === 'silent'), at, gap); }
  done(at: number) { this.scene.length = at; return this.scene; }
}

export function whole(run: Run, ru: boolean): Scene {
  const s = new Stage(run, 480, false, ru);
  let v = s.arrive(run.first, 200) + 250;
  v = s.work(run.first, v, 210) + 900;
  v = s.wake(s.freeze(v, 190) + 900);
  if (run.silent) v = s.late(v + 350, 190);
  return s.done(v + 300);
}

/** Before the start: nobody has come yet. */
export const idle = (run: Run, ru: boolean) => new Stage(run, 1, false, ru).done(0);

/** The recorded run in a few steps. The reader has seen: the same way to charge; a frozen service with purchases inside. */
export function walk(run: Run, ru: boolean, seen: { rule: boolean; freeze: boolean }): Step[] {
  const t = (en: string, russian: string) => ru ? russian : en, $ = (n: number) => money(n, ru);
  const steps: Step[] = [], { first, second, rule, share } = run;
  const step = (title: string, text: string, scene: Scene) => steps.push({ title, text: glue(text), scene });
  const stage = (F: number, slow = true) => new Stage(run, F, slow, ru);
  const place = (n: number) => homeOf(n, share) === 'old' ? t('the old program', 'старую программу') : t('the new service', 'новую службу');
  const order = [...first].sort(byOrder), title = t('One account', 'Один счёт');

  if (rule === 'read') {
    const reads = [...first].sort(byRead), a = reads[0];
    const b = share === 25 ? reads.find(p => homeOf(p.n, share) !== homeOf(a.n, share))! : reads[1];
    if (!seen.rule) {
      const s = stage(900);
      s.settle(first);
      s.scene.focus = [a.n, b.n];
      const v = s.ask(b, s.ask(a, 300) + 300);
      step(title, share === 25
        ? t(`Purchase ${a.n} goes through ${place(a.n)} and sees ${$(a.saw!)}. Purchase ${b.n} goes through ${place(b.n)}, but the account is the same: it sees ${$(b.saw!)} too, because nobody has charged anything yet.`,
          `Покупка ${a.n} идёт через ${place(a.n)} и видит ${$(a.saw!)}. Покупка ${b.n} идёт через ${place(b.n)}, но счёт тот же. Она тоже видит ${$(b.saw!)}: никто ещё ничего не списал.`)
        : t(`Purchase ${a.n} asks for the balance and sees ${$(a.saw!)}. That is enough. The money has not been taken yet, so purchase ${b.n} sees ${$(b.saw!)} too.`,
          `Покупка ${a.n} спрашивает остаток и видит ${$(a.saw!)}. Хватает. Но деньги ещё не списаны, поэтому покупка ${b.n} тоже видит ${$(b.saw!)}.`), s.done(v + 200));
    }
    const s = stage(520, false);
    s.settle(first, !seen.rule);
    const v = s.work(first, 300, seen.rule ? 210 : 280, seen.rule);
    const all = t('All eight', 'Все восемь'), lucky = order[0].n;
    if (!seen.rule) step(all, t(`All eight have seen ${$(OPENING)}, and nobody checks again. Purchase ${lucky} is charged first, and there is enough money for it. The other seven push the balance below zero, to ${$(run.balance)}.`,
      `Остаток ${$(OPENING)} увидели все восемь, и второй раз никто не проверяет. Первой списывает покупка ${lucky}, на неё денег хватило. Остальные семь уводят счёт в минус, до ${$(run.balance)}.`), s.done(v + 300));
    else step(all, share === 100
      ? t(`The new service does everything the same way: eight purchases see ${$(OPENING)}, then each takes ${$(PRICE)}. A new place, the same mistake.`, `Новая служба делает всё точно так же: восемь покупок видят ${$(OPENING)}, потом каждая списывает ${$(PRICE)}. Место новое, ошибка та же.`)
      : share ? t(`Six purchases go through the old program and two through the new service. The account is the same: all eight see ${$(OPENING)}, then each takes ${$(PRICE)}.`, `Шесть покупок идут через старую программу, две через новую службу. Счёт один: все восемь видят ${$(OPENING)}, потом каждая списывает ${$(PRICE)}.`)
      : t(`The old program does everything the same way: eight purchases see ${$(OPENING)}, then each takes ${$(PRICE)}.`, `Старая программа делает всё точно так же: восемь покупок видят ${$(OPENING)}, потом каждая списывает ${$(PRICE)}.`), s.done(v + 300));
  } else {
    const [lucky, ...rest] = order;
    if (!seen.rule) {
      const s = stage(1000);
      s.settle(first);
      s.scene.focus = [lucky.n];
      const v = s.charge(lucky, 300);
      step(title, t(`Purchase ${lucky.n} gets to the database first. It does not ask for the balance: it says “take ${$(PRICE)} if it is there”. The database checks and takes the money in one step.`,
        `Первой до базы доходит покупка ${lucky.n}. Остаток она не спрашивает, а сразу просит: спиши ${$(PRICE)}, если они есть. База проверяет и списывает одним действием.`), s.done(v + 200));
      const others = stage(520, false);
      others.settle(rest);
      others.finish([lucky]);
      const end = others.work(rest, 300, 230);
      step(t('The other seven', 'Остальные семь'), t(`They ask for the same thing, but only ${$(run.balance)} is left. All seven are declined, and the balance stays above zero.`,
        `Они просят то же самое, но на счёте уже ${$(run.balance)}. Все семь получают отказ, и минуса нет.`), others.done(end + 300));
    } else {
      const s = stage(520, false);
      s.settle(first);
      const v = s.work(first, 300, 230);
      step(t('All eight', 'Все восемь'), share === 100
        ? t('Now the new service sends the requests, but the database still checks and charges in one step. One purchase goes through, seven are declined.', 'Теперь просьбы шлёт новая служба, но проверяет и списывает по-прежнему база, одним действием. Прошла одна покупка, семь получили отказ.')
        : share ? t('Both the old program and the new service send the same request. The database checks every one of them, so only one purchase goes through.', 'И старая программа, и новая служба просят базу об одном и том же. Каждую просьбу проверяет сама база, поэтому прошла только одна покупка.')
        : t('The old program sends the requests, and the database checks and charges in one step. One purchase goes through, seven are declined.', 'Просьбы шлёт старая программа, а база проверяет и списывает одним действием. Прошла одна покупка, семь получили отказ.'), s.done(v + 300));
    }
  }

  const s = stage(520, false);
  s.finish(first);
  const up = s.freeze(100, 190);
  const silent = second.filter(p => p.reply === 'silent').map(p => p.n);
  const frozen = t('The service freezes', 'Служба зависла'), who = silent.length === COUNT ? t('All eight buyers', 'Все восемь покупателей') : t(`Buyers ${silent.join(' and ')}`, `Покупатели ${silent.join(' и ')}`);
  if (!run.silent) {
    step(frozen, t('Later the new service freezes for 3 s, and eight more people pay, each from their own account. Nothing goes through the service, so nobody notices.',
      'Позже новая служба зависает на 3 с, и платят ещё восемь человек, каждый со своего счёта. Через службу ничего не идёт, поэтому никто ничего не заметил.'), s.done(up + 400));
  } else if (seen.freeze) {
    const v = s.late(s.wake(up + 900) + 350, 190);
    step(frozen, t(`${silent.length === COUNT ? 'The next eight buyers' : who} got an error after ${PATIENCE} s. After ${FREEZE} s the service came back and took the money from ${run.late === COUNT ? 'all eight' : 'both'} anyway.`,
      `${silent.length === COUNT ? 'Следующие восемь покупателей' : who} через ${PATIENCE} с получили ошибку. Через ${FREEZE} с служба очнулась и всё равно списала деньги у ${run.late === COUNT ? 'всех восьми' : 'обоих'}.`), s.done(v + 300));
  } else {
    step(frozen, t(`Later eight more people pay, each from their own account, and the new service freezes. The old program waits for ${PATIENCE} s and gives up. ${who} get an error.`,
      `Позже платят ещё восемь человек, каждый со своего счёта, а новая служба зависает. Старая программа ждёт её ${PATIENCE} с и сдаётся. ${who} получили ошибку.`), s.done(up + 700));
    const end = stage(700, false);
    end.finish(first);
    end.finish(second.filter(p => p.reply !== 'silent'));
    end.settle(second.filter(p => p.reply === 'silent'));
    for (const n of silent) end.buy(n).end = -1;
    Object.assign(end.scene, { second: -1, frozen: [-1, 0], clock: [[0, PATIENCE * 1000]] });
    const v = end.late(end.wake(900) + 400, 200);
    step(t(`${FREEZE} s after the freeze began`, `Через ${FREEZE} с после зависания`), t(`The service comes back, finds the purchases it was given and takes the money. The old program has stopped waiting, so nobody hears about it. An error does not mean “not charged”.`,
      'Служба очнулась, нашла переданные ей покупки и списала деньги. Старая программа её уже не ждёт, и об этом никто не узнал. Ошибка не значит, что деньги не списали.'), end.done(v + 300));
  }
  return steps;
}
