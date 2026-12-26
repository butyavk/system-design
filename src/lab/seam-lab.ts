/** The payment move lab: its texts and picture. */
import { COUNT, FREEZE, OPENING, PRICE, SHARES, find, idle, money, path, plural, walk, whole, words, type Buy, type Home, type Rule, type Run, type Scene, type Setup, type Tone } from './seam';
import { LabShell, label, type Figure } from './shell';

const COLOUR: Record<Tone, string> = { ask: 'ask', answer: 'ask', write: 'wait', ok: 'good', no: 'none', over: 'bad', hop: 'none' };

class SeamLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('rule' | 'share')[] = ['rule', 'share'];
  protected parse(v: Record<string, string>) { return { rule: v.rule as Rule, share: +v.share }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return whole(run, this.ru); }
  protected idle(run: Run) { return idle(run, this.ru); }
  protected walk(run: Run) { return walk(run, this.ru, { rule: !this.fromBase(run, 'rule') && this.walked.some(r => r.rule === run.rule), freeze: this.walked.some(r => r.silent) }); }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  protected bad(run: Run) { return run.balance < 0 || run.silent > 0; }
  protected solved(run: Run) { return run.rule === 'atomic'; }
  private ruleName(rule: Rule) { return this.w.rules[rule]; }
  private shareName(share: number) { return share === 100 ? this.t('all through the new service', 'все через новую службу') : share ? this.t('every fourth through the new service', 'каждая четвёртая через новую службу') : this.t('none through the new service', 'ни одной через новую службу'); }
  /** On the narrowest phone long words would take a second line in the middle of the run and move the picture. */
  private either(long: string, slim: string) { return `<span class="long">${long}</span><span class="slim">${slim}</span>`; }
  private quoted(name: string) { return this.t(`“${name}”`, `«${name}»`); }
  protected option(setting: 'rule' | 'share', s: Setup) { return setting === 'rule' ? this.quoted(this.ruleName(s.rule)) : this.t(`through the new service ${this.quoted(this.w.shares[s.share])}`, `через новую службу ${this.quoted(this.w.shares[s.share])}`); }
  protected change(setting: 'rule' | 'share', from: Setup, to: Setup) {
    return setting === 'share' ? `${this.option('share', from)} → ${this.quoted(this.w.shares[to.share])}` : super.change(setting, from, to);
  }
  protected runName(r: Setup) { return `${this.option('rule', r)}, ${this.shareName(r.share)}`; }
  private money(n: number) { return money(n, this.ru); }
  private people(n: number) { return this.t(`${n} people`, `${n} ${plural(n, 'человек', 'человека', 'человек')}`); }

  protected get start() { return this.w.start; }
  protected running(run: Run) {
    return this.t('Shown in slow motion. ', 'Время растянуто. ')
      + (run.share ? this.t('Watch the balance first, then the new service.', 'Следите за остатком, потом за новой службой.') : this.t('Watch the balance.', 'Следите за остатком на счёте.'));
  }
  protected hurrying(run: Run) { return { title: this.runName(run), text: this.running(run) }; }
  protected question() { return this.t('How many purchases will go through, and who will get an error?', 'Сколько покупок пройдёт и кто получит ошибку?'); }
  protected resultTitle(run: Run) {
    if (run.balance < 0) return this.t(`All ${run.paid} purchases went through, and the balance is ${this.money(run.balance)}`, `Прошли все ${run.paid} покупок, на счёте ${this.money(run.balance)}`);
    return run.silent ? this.t(`The balance is fine, but ${run.silent} other people got an error`, `Минуса нет, но ошибку получили ${run.silent} ${plural(run.silent, 'другой человек', 'других человека', 'других людей')}`)
      : this.t(`One purchase went through, and ${this.money(run.balance)} is left`, `Прошла одна покупка, на счёте ${this.money(run.balance)}`);
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected outcome(run: Run) {
    const first = run.balance < 0 ? this.t(`There was only enough money for one. The other ${run.paid - 1}, marked “!”, took the balance below zero.`, `Денег хватало только на одну. Остальные ${run.paid - 1}, с пометкой «!», увели счёт в минус.`)
      : run.silent ? this.t(`One purchase of eight went through, and ${this.money(run.balance)} is left.`, `Из восьми покупок прошла одна, на счёте ${this.money(run.balance)}.`)
      : this.t('The other seven were declined.', 'Остальные семь получили отказ.');
    return `${first} ` + (!run.silent ? this.t('The new service froze later, but nobody was paying through it.', 'Новая служба позже зависла, но через неё никто не платил.')
      : run.silent === COUNT ? this.t(`Then the service froze. The next ${COUNT} buyers all got an error, yet every one of them was charged.`, `Потом служба зависла. Все ${COUNT} следующих покупателей получили ошибку, хотя деньги у них списались.`)
      : this.t(`Then the service froze. ${run.silent} of the next ${COUNT} buyers got an error, yet both were charged.`, `Потом служба зависла. ${run.silent} из ${COUNT} следующих покупателей получили ошибку, хотя деньги у них списались.`));
  }

  protected figures(prev: Run, run: Run): Figure[] {
    return [[this.t('Went through', 'Прошло покупок'), prev.paid, run.paid], [this.t('Balance', 'Остаток'), this.money(prev.balance), this.money(run.balance), true],
      [this.t(`Errors for buyers ${COUNT + 1}\u2060–\u2060${2 * COUNT}`, `Ошибок у покупателей ${COUNT + 1}\u2060–\u2060${2 * COUNT}`), prev.silent, run.silent]];
  }

  protected reason(prev: Run, run: Run) {
    const parts = [];
    if (prev.rule !== run.rule) parts.push(run.rule === 'atomic' ? this.t('Now the database checks and charges in one step, so after the first charge there is not enough left for the others.', 'Теперь база проверяет и списывает разом, и после первого списания остальным не хватает.')
      : this.t('Now there is a gap between the check and the charge, and all eight see the same money.', 'Теперь между проверкой и списанием есть пауза, и все восемь видят одни и те же деньги.'));
    else if (run.rule === 'read') parts.push(this.t('Wherever the code runs, the account in the database and the mistake are the same.', 'Где бы ни работал код, счёт в базе и ошибка те же.'));
    else parts.push(this.t('The database does the check, so the balance stays right whichever way a purchase comes.', 'Остаток проверяет сама база, поэтому минуса нет, каким бы путём ни пришла покупка.'));
    if (prev.share !== run.share) parts.push(!run.share ? this.t('Nobody pays through the new service, so its freeze hurts nobody.', 'Через новую службу никто не платит, и её зависание никому не мешает.')
      : run.share > prev.share ? prev.share ? run.rule === 'atomic' ? this.t('But more purchases go through the new service, so its freeze hurts more people.', 'Но через новую службу идёт больше покупок, и её зависание задело больше людей.')
          : this.t('More purchases go through the new service, so its freeze hurts more people.', 'Через новую службу идёт больше покупок, и её зависание задело больше людей.')
        : `${run.rule === 'atomic' ? prev.rule !== run.rule ? this.t('But', 'Но') : this.t('But now', 'Но теперь') : prev.rule !== run.rule ? this.t('And', 'А') : this.t('Now', 'Теперь')} ${run.share === 100 ? this.t('all purchases go', 'все покупки идут') : this.t('some purchases go', 'часть покупок идёт')} ${this.t(`through the new service. It froze: ${run.silent} buyers saw an error although they were charged.`, `через новую службу. Она зависла: ${run.silent} покупателям показали ошибку, хотя деньги списали.`)}`
      : this.t('Fewer purchases go through the new service, so its freeze hurts fewer people.', 'Через новую службу идёт меньше покупок, и её зависание задело меньше людей.'));
    else if (run.silent && run.rule === 'atomic') parts.push(run.silent === COUNT ? this.t('But the service still froze: the next eight buyers were all charged, and all saw an error.', 'Но служба всё равно зависла: у следующих восьми покупателей деньги списали, а показали всем ошибку.')
      : this.t(`But the service still froze: the next eight buyers were all charged, yet ${run.silent} of them saw an error.`, `Но служба всё равно зависла: деньги списали у всех следующих восьми покупателей, но ${run.silent} из них увидели ошибку.`));
    return parts.join(' ');
  }

  protected conclusion(run: Run) {
    const title = run.rule === 'read' ? this.t('Why it happened', 'Почему так вышло') : !run.share ? this.t('The balance is safe', 'Минуса нет')
      : run.share === 100 ? this.t('The balance is safe, but everyone is at risk', 'Минуса нет, но рискуют все') : this.tried({ share: 100 }) ? this.t(`The balance is safe, and the freeze hit only ${run.silent} of ${COUNT}`, `Минуса нет, а зависание задело только ${run.silent} из ${COUNT}`) : this.t('The balance is safe, but there is a new risk', 'Минуса нет, но появился риск');
    return { title, text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    if (run.rule === 'read') return run.share
      ? this.t(`The new service takes money from the same account in the same way, so the move did not fix the balance. It did add a risk: when the service froze, ${this.people(run.silent)} got an error.`,
        `Новая служба списывает с того же счёта и так же, как старая программа, поэтому перенос минус не убрал. Но добавил риск: служба зависла, и ${this.people(run.silent)} ${plural(run.silent, 'получил', 'получили', 'получили')} ошибку.`)
      : this.t('Each purchase checks the balance first and takes the money later. In between, the others check it too.', 'Каждая покупка сначала проверяет остаток, а списывает позже. За это время его успевают проверить и остальные.');
    if (!run.share) return this.t('The database checks the money at the very moment it takes it. The freeze hurt nobody, because no one here pays through the new service.', 'База проверяет деньги в тот же момент, когда их списывает. Зависание никого не задело: через новую службу здесь никто не платит.');
    const all = this.tried({ share: 100 });
    return run.share === 100
      ? this.t(`Checking and charging in one step protects the balance wherever the code runs. But when everything runs through the new service, its freeze hits all ${COUNT} buyers. That is why a move starts with a small share.`,
        `Проверка и списание одним действием не дают уйти в минус, где бы ни работал код. Но когда через новую службу идёт всё, её зависание бьёт по всем: ${run.silent} из ${COUNT}. Поэтому перенос начинают с малой доли.`)
      : this.t(`Checking and charging in one step protects the balance wherever the code runs. ${all ? `When every purchase went through the new service, the freeze hit all ${COUNT} buyers.` : `The freeze hit ${run.silent} of the ${COUNT} buyers, and with everything on the new service it would have hit them all.`} That is why a move starts with a small share, and the share grows while all goes well.`,
        `Проверка и списание одним действием не дают уйти в минус, где бы ни работал код. ${all ? `Когда через новую службу шли все покупки, зависание задело всех ${COUNT}.` : `Зависание задело ${run.silent} из ${COUNT}, а если бы через новую службу шло всё, задело бы всех.`} Поэтому перенос начинают с малой доли и увеличивают её, пока всё идёт хорошо.`);
  }

  /** What is worth trying next: the settings to change and the words for it. One change at a time. */
  private plan(run: Run): [string[], string] {
    const tried = (rule: Rule, share: number) => this.tried({ rule, share });
    if (run.rule === 'read') {
      if (!this.tried({ rule: 'atomic' })) return run.share ? [['rule'], this.t(' Now change how the money is taken.', ' Теперь измените способ списания.')]
        : [this.tried({ share: 25 }) || this.tried({ share: 100 }) ? ['rule'] : this.settings, this.t(' Now change one setting. What could help?', ' Теперь измените одну настройку. Что поможет?')];
      return SHARES.every(share => tried('atomic', share)) ? [[], ''] : [['rule'], this.t(` Now go back to “${this.w.rules.atomic}”.`, ` Теперь вернитесь к «${this.w.rules.atomic}».`)];
    }
    const share = [25, 100, 0].find(share => !tried('atomic', share));
    if (share !== undefined) return [['share'], share === 25 ? this.t(' Now send every fourth purchase to the new service.', ' Теперь пустите через новую службу каждую четвёртую покупку.')
      : share ? this.t(' Now send all the purchases through the new service and compare.', ' Теперь пустите через новую службу все покупки и сравните.')
      : this.t(' To compare, choose “None”.', ' Для сравнения выберите «Ни одной».')];
    return this.tried({ rule: 'read' }) ? [[], ''] : [['rule'], this.t(` To compare, try “${this.ruleName('read')}”.`, ` Для сравнения попробуйте «${this.ruleName('read')}».`)];
  }
  private advice(run: Run) { return this.plan(run)[1]; }
  protected suggest(run: Run) { return this.plan(run)[0]; }

  protected reply(choice: string) {
    return { right: choice === 'one', html: {
      twice: this.t('<b>Not quite.</b> The gap gets shorter, but it is still there: the other payment can slip in after the second check.', '<b>Не совсем.</b> Промежуток станет короче, но останется: второй платёж может проскочить и после второй проверки.'),
      move: this.t('<b>Not quite.</b> The check moves to another machine, but the gap between the check and the charge stays.', '<b>Не совсем.</b> Проверка переедет на другую машину, а промежуток между проверкой и списанием останется.'),
      one: this.t('<b>Yes.</b> The first payment goes through. By the time the second one arrives, there is not enough money left, and the bank declines it.', '<b>Верно.</b> Первый платёж пройдёт, а на второй денег уже не хватит, и банк его отклонит.'),
    }[choice]! + ' ' + (choice === 'move' ? this.t('Moving code changes where a mistake happens, not whether it happens.', 'Перенос меняет место, где живёт ошибка, но саму ошибку не исправляет.')
      : this.t('Check and charge in one step, wherever the code runs.', 'Проверка и списание должны быть одним действием, где бы ни работал код.')) };
  }

  protected sceneLabel(run?: Run) {
    const what = this.t('The old program, the new service and their database', 'Старая программа, новая служба и их общая база данных');
    return run ? what + this.t(`. Balance: ${this.money(run.balance)}, buyers who got an error: ${run.silent}`, `. Остаток: ${this.money(run.balance)}, ошибок: ${run.silent}`) : what;
  }
  protected cells(r: Run) {
    return `<td>${this.ruleName(r.rule)}; ${this.t(`${this.w.shares[r.share].toLowerCase()} through the <span class="more">new </span>service`, `через <span class="more">новую </span>службу ${this.w.shares[r.share].toLowerCase()}`)}</td><td class="${r.paid > 1 ? 'bad' : 'good'}">${r.paid}</td>
      <td class="${r.balance < 0 ? 'bad' : 'good'}">${this.money(r.balance)}</td><td class="${r.silent ? 'slow' : ''}">${r.silent}</td>`;
  }

  private clock(v: number) {
    const points = this.scene.clock, i = points.findIndex(p => p[0] > v);
    if (i < 1) return points.at(i)![1];
    const [[x0, t0], [x1, t1]] = [points[i - 1], points[i]];
    return t0 + (t1 - t0) * (v - x0) / (x1 - x0);
  }

  protected draw() {
    const { scene, at: v, wide, setup } = this, gray = 'var(--sl-color-gray-3)', small = wide ? 14 : 12.5;
    const W = wide ? 700 : 340, boxW = wide ? 262 : 146, dbW = wide ? 196 : 112, boxH = wide ? 104 : 88, gap = wide ? 34 : 27, H = 2 * boxH + gap;
    const x2 = W - dbW, pad = wide ? 13 : 9, top = (home: Home) => home === 'old' ? 0 : boxH + gap;
    const lane = (home: Home) => top(home) + boxH / 2;
    const frozen = v >= scene.frozen[0] && v < scene.frozen[1], later = v >= scene.second;
    const out: string[] = [];
    const here = scene.buys.filter(b => b.come <= v), at = (home: Home) => here.filter(b => b.home === home && b.moved <= v && b.gone > v);

    const box = (home: Home, name: string, state: string, colour: string, held: Buy[]) => {
      const y = top(home), hung = home === 'service' && frozen, r = wide ? 11.5 : 9, step = wide ? 29 : 24;
      out.push(`<line x1="${boxW}" x2="${x2}" y1="${lane(home)}" y2="${lane(home)}" stroke="var(--sl-color-gray-5)" stroke-width="2"${hung ? ' stroke-dasharray="4 6"' : ''}/>
        <rect x="1" y="${y + 1}" width="${boxW}" height="${boxH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="${hung ? 'var(--bad)' : 'var(--sl-color-gray-4)'}" stroke-width="${hung ? 2 : 1}"${hung ? ' stroke-dasharray="7 5"' : ''}/>`,
        label(1 + pad, y + (wide ? 25 : 20), name, wide ? 15 : 13, undefined, 650), label(1 + pad, y + (wide ? 46 : 35), state, small, colour, colour === gray ? 500 : 650));
      if (hung) out.push(`<path d="M${boxW - pad - 9} ${y + 12}v13m6 -13v13" stroke="var(--bad)" stroke-width="3.5"/>`);
      held.forEach((b, i) => {
        const col = wide ? i : i % 4, x = 1 + pad + r + col * step, cy = y + (wide ? 74 : 51 + Math.floor(i / 4) * 22);
        const known = b.seen <= v, tint = known ? 'var(--ask)' : hung ? 'var(--bad)' : 'var(--sl-color-gray-3)', dim = scene.focus && !scene.focus.includes(b.n) ? .3 : 1;
        out.push(`<g opacity="${dim}"><circle cx="${x}" cy="${cy}" r="${r}" fill="${known ? tint : 'var(--sl-color-bg)'}" stroke="${tint}" stroke-width="1.5"/>${label(x, cy + 4.5, String(b.n), 12.5, known ? 'var(--sl-color-black)' : 'var(--sl-color-gray-1)', 650, 'middle')}</g>`);
      });
    };

    const own = at('old'), taken = at('service'), waits = here.filter(b => b.home === 'service' && b.end > v).length;
    const none = this.t('no purchases', 'покупок нет'), inside = (n: number) => this.t(`purchases: ${n}`, `покупок: ${n}`);
    const passed = here.filter(b => b.home === 'service' && b.moved <= v).length;
    const dealt = (home: Home) => here.filter(b => b.home === home && b.gone <= v).length, done = (n: number) => this.t(`handled: ${n}`, `обработала: ${n}`), away = dealt('service');
    box('old', this.t('Old program', 'Старая программа'), own.length ? inside(own.length) : waits ? this.t(`awaiting reply: ${waits}`, `ждёт службу: ${waits}`) : dealt('old') ? done(dealt('old')) : passed ? this.t(`passed on: ${passed}`, `передала: ${passed}`) : none, waits && !own.length ? 'var(--wait)' : gray, own);
    const tardy = here.filter(b => b.kind === 'silent' && b.gone <= v).length;
    box('service', this.t('New service', 'Новая служба'), frozen ? taken.length ? this.t(`frozen, holds ${taken.length}`, wide ? `зависла, держит покупок: ${taken.length}` : `зависла, держит ${taken.length}`) : this.t('frozen', 'зависла')
      : taken.length ? inside(taken.length) : tardy ? wide ? this.t(`charged late: ${tardy}`, `списала с опозданием: ${tardy}`) : this.t(`charged late: ${tardy}`, `с опозданием: ${tardy}`) : away ? done(away) : none, frozen || tardy && !taken.length ? 'var(--bad)' : gray, taken);

    const ax = wide ? 34 : 22, busy = setup.share > 0, ink = busy ? 'var(--sl-color-gray-3)' : 'var(--sl-color-gray-4)';
    out.push(`<path d="M${ax} ${boxH + 2}v${gap - 5}m-5 -6l5 6l5 -6" fill="none" stroke="${ink}" stroke-width="1.75"${busy ? '' : ' stroke-dasharray="3 4"'}/>`,
      label(ax + 14, boxH + gap / 2 + 5, busy ? setup.share === 100 ? this.t(wide ? 'every purchase' : 'all of them', 'все покупки') : this.t(wide ? 'every fourth one' : 'every 4th', wide ? 'каждая четвёртая' : 'каждая 4-я') : this.t('nothing is sent', 'ничего не идёт'), small, gray));

    const left = scene.balance.findLast(b => b[0] <= v)![1], others = scene.others.findLast(o => o[0] <= v)![1], c = x2 + dbW / 2, minus = left < 0;
    out.push(`<rect x="${x2}" y="1" width="${dbW - 1}" height="${H - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--${minus ? 'bad' : 'sl-color-gray-4'})" stroke-width="${minus ? 2 : 1}"/>`,
      label(c, 26, this.t('Database', 'База данных'), wide ? 15 : 13, undefined, 650, 'middle'),
      label(c, wide ? 62 : 52, this.t('In the account', 'На счёте'), small, gray, 500, 'middle'),
      label(c, wide ? 104 : 86, this.money(left), wide ? 40 : 32, minus ? 'var(--bad)' : undefined, 700, 'middle'));
    if (minus) out.push(label(c, wide ? 126 : 105, this.t('below zero', 'меньше нуля'), small, 'var(--bad)', 620, 'middle'));
    if (later) out.push(`<line x1="${x2 + 12}" x2="${W - 13}" y1="${H - (wide ? 86 : 72)}" y2="${H - (wide ? 86 : 72)}" stroke="var(--sl-color-gray-5)"/>`,
      label(c, H - (wide ? 64 : 54), this.t(wide ? 'Eight other accounts' : 'Other accounts', wide ? 'Восемь других счетов' : 'Другие счета'), small, gray, 500, 'middle'),
      label(c, H - (wide ? 45 : 38), this.t(`had ${this.money(OPENING)} each`, wide ? `на каждом было ${this.money(OPENING)}` : `было по ${this.money(OPENING)}`), small, gray, 500, 'middle'),
      label(c, H - (wide ? 19 : 16), this.t(`charged: ${others} of ${COUNT}`, wide ? `списано у ${others} из ${COUNT}` : `списано ${others} из ${COUNT}`), wide ? 17 : 13, undefined, 680, 'middle'));

    const shown = new Map<string, number>();
    for (const m of [...scene.messages].sort((one, two) => one.a - two.a)) {
      if (!scene.slow && m.tone !== 'hop') {
        // Messages of one kind on one road would cover each other where they slow down: the ones too close behind are left out.
        const road = `${m.home} ${m.out}`, width = Math.max(wide ? 24 : 21, m.sign.length * 7.4 + 8), way = x2 - boxW - width - 6;
        if (m.a - (shown.get(road) ?? -Infinity) < (m.b - m.a) * Math.min(1, Math.sqrt((width + 1) / (2 * way)))) continue;
        shown.set(road, m.a);
      }
      if (v < m.a || v > m.end) continue;
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2, k = m.out ? ease : 1 - ease;
      const colour = `var(--${COLOUR[m.tone]})`, quiet = m.tone === 'ask' || m.tone === 'answer' || m.tone === 'hop', r = wide ? 12 : 10.5;
      if (m.tone === 'hop') {
        const x = wide ? boxW - 28 : boxW - 14, y = boxH - 14 + (gap + 28) * k;
        out.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="var(--sl-color-bg)" stroke="${colour}" stroke-width="1.75"/>`, label(x, y + 4.5, m.label, 12.5, undefined, 650, 'middle'));
        continue;
      }
      const text = scene.slow ? m.label : m.sign, size = scene.slow ? wide ? 14 : 12.5 : 12.5, h = scene.slow ? wide ? 28 : 24 : 2 * r;
      const w = scene.slow ? Math.max(h, text.length * size * .56 + 16) : Math.max(h, text.length * 7.4 + 8);
      const from = boxW + 3 + w / 2, to = x2 - w / 2 - 3, x = to < from ? (boxW + x2) / 2 : from + (to - from) * k, y = lane(m.home) + (scene.slow ? 0 : m.out ? -r - 1 : r + 1);
      out.push(`<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${quiet ? 'var(--sl-color-black)' : colour}" stroke="${colour}" stroke-width="1.5"/>`,
        label(x, y + size * .35, text, size, quiet ? colour : 'var(--sl-color-black)', 650, 'middle'));
    }

    const now = this.clock(v), time = this.seconds(now, later ? 1 : 2);
    if (here.length) out.push(label(2, H + 21, later ? v >= scene.frozen[1] ? this.t(`Frozen for ${FREEZE} s, back to work`, `Служба висела ${FREEZE} с и очнулась`) : now < 50 ? this.t('Service frozen', 'Служба зависла') : this.t(`Service frozen for ${time}`, `Служба висит ${time}`) : this.t(`Time passed: ${time}`, `Время: ${time}`), small, gray));
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + 28}`);
    svg.innerHTML = out.join('');
    this.buyers(here, v, left, later);
  }

  /** The buyers above the picture and the legend below it. */
  private buyers(here: Buy[], v: number, left: number, later: boolean) {
    const { scene, wide, setup } = this;
    const sign = { paid: '✓', extra: '!', refused: '–', silent: '?' };
    this.querySelectorAll<HTMLElement>('[data-buy]').forEach((el, i) => {
      const b = scene.buys[i], state = b.end <= v ? b.kind : b.come <= v ? 'busy' : 'none';
      el.className = state;
      el.querySelector('b')!.textContent = b.end <= v ? sign[b.kind] : '';
    });
    const ended = here.filter(b => b.end <= v), through = (OPENING - left) / PRICE, silent = ended.filter(b => b.kind === 'silent').length;
    this.$('through').innerHTML = this.t(`${wide ? 'Eight purchases, one account. Went through' : this.either('One account, went through', 'Went through')}: <b>${through}</b>`, `${wide ? 'Восемь покупок с одного счёта. Прошло' : this.either('С одного счёта прошло', 'Прошло')}: <b>${through}</b>`);
    this.$('left').innerHTML = this.t(`Balance: <b>${this.money(left)}</b>`, `Остаток: <b>${this.money(left)}</b>`);
    this.$('left').classList.toggle('bad', left < 0);
    // With large letters the picture with this count may be under the edge.
    const others = scene.others.findLast(o => o[0] <= v)![1], charged = this.t(`Charged: ${others} of ${COUNT}`, `Списано: ${others} из ${COUNT}`);
    this.$('later').innerHTML = wide ? this.t('Later the service freezes while eight other people pay', 'Позже служба зависает, а платят восемь других людей')
      : v >= scene.frozen[1] ? this.either(this.t('What buyers 9–16 saw', 'Что увидели покупатели 9–16'), charged)
      : later ? this.either(this.t('Service frozen, 8 others pay', 'Служба зависла, платят другие'), charged) : this.either(this.t('Later 8 other people pay', 'Позже платят другие люди'), this.t('8 other people', 'Другие люди'));
    this.$('later').classList.toggle('off', !later);
    this.$('silent').innerHTML = this.t(`Errors: <b>${silent}</b>`, `Ошибок: <b>${silent}</b>`);
    this.$('silent').classList.toggle('slow', silent > 0);

    const read = setup.rule === 'read';
    const key: [string, string, string, string?][] = [['', 'wait', this.t('waiting for an answer', 'ждёт ответа'), 'line dash'], ['✓', 'good', this.t('went through', 'прошла')]];
    // Every outcome is always there: a legend that depends on the settings would give the result away.
    key.push(['!', 'bad', this.t('went over the balance', 'прошла сверх остатка')], ['–', 'none', this.t('declined', 'отказ')], ['?', 'wait', this.t('error', 'ошибка')]);
    if (read) key.push(['3', 'ask', this.t(`purchase saw ${this.money(OPENING)}`, `покупка видела ${this.money(OPENING)}`)], ['$?', 'ask', this.t('balance?', 'остаток?'), 'line'], ['−7', 'wait', this.t('take $7', 'спиши 7 $')]);
    else key.push(['−7', 'wait', this.t('take $7 if it is there', 'спиши 7 $, если они есть')]);
    const html = key.map(([text, colour, name, line]) => `<span><i class="${line ?? ''}" style="--c:var(--${colour})">${text}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;
  }
}
customElements.define('seam-lab', SeamLab);
