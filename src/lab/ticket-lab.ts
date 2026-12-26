/** The ticket lab on the page: its texts and picture. */
import { SEATS, calls, find, gap, path, sale, walk, words, type Rule, type Run, type Scene, type Setup } from './ticket';
import { LabShell, label, type Figure } from './shell';

class TicketLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('rule' | 'servers')[] = ['rule', 'servers'];
  protected parse(v: Record<string, string>) { return { rule: v.rule as Rule, servers: +v.servers }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return sale(run, this.w); }
  protected idle(run: Run) {
    const first = this.whole(run);
    return { ...first, messages: [], servers: first.servers.slice(0, run.servers), db: first.db.slice(0, 1) };
  }
  /** The walk through four servers that ask once has been read, so the next one may skip its start. */
  protected walk(run: Run) { return walk(run, this.ru, this.w, run.rule === 'recheck' && this.walked.some(r => r.rule === 'read' && r.servers === 4)); }
  protected path(setup: Setup, before?: Setup) { return path(setup.rule, this.ru, before?.rule); }

  protected bad(run: Run) { return run.sold > SEATS; }
  /** The right number of tickets without a longer sale. */
  protected solved(run: Run) { return run.rule === 'atomic' && run.servers === 4; }
  protected option(setting: 'rule' | 'servers', s: Setup) { return setting === 'rule' ? this.t(`“${this.ruleName(s.rule)}”`, `«${this.ruleName(s.rule)}»`) : this.w.servers(s.servers); }
  private ruleName(rule: Rule) { return this.w.rules[rule]; }
  protected runName(r: Setup) { return `${this.option('rule', r)}, ${this.option('servers', r)}`; }

  protected get start() { return this.w.start; }
  protected running(run: Run) {
    const slower = Math.round(this.scene.length / run.ms);
    return this.t(`Shown about ${slower}× slower. Compare the counter with the number of tickets.`, `Замедлено примерно в ${slower} ${slower < 5 ? 'раза' : 'раз'}. Сравнивайте счётчик и число билетов.`)
      + (run.servers === 1 && this.tried({ servers: 4 }) ? this.t(' One server is shown twice as fast as four.', ' Один сервер показываем вдвое быстрее, чем четыре.') : '');
  }
  protected hurrying() { return { title: this.t('No seats left', 'Мест больше нет'), text: this.t('Only refusals from here on, so we show them faster.', 'Дальше только отказы, поэтому показываем быстрее.') }; }
  protected question() { return this.t('How many tickets will be sold now, and how fast?', 'Сколько билетов продадут теперь и за какое время?'); }
  protected resultTitle(run: Run) { return this.t(`${run.sold} tickets for 20 seats`, `${run.sold} билетов на 20 мест`); }
  protected again() { return this.t('A repeat of the same sale.', 'Повтор той же продажи.'); }

  /** Who was left without a seat and why nobody stopped it, or why everything adds up. */
  protected outcome(run: Run) {
    const extra = run.sold - SEATS;
    if (!extra) return this.t(`${run.refused} people were refused. The counter and the tickets agree.`, `${run.refused} человек получили отказ. Счётчик и билеты сходятся.`);
    return this.t(`${extra} people have a ticket but no seat.`, `${extra} человек с билетом останутся без места.`) + (run.counter < SEATS
      ? this.t(` The counter only got to ${run.counter}, so the servers saw free seats and refused nobody.`, ` Счётчик дошёл только до ${run.counter}, поэтому серверы видели свободные места и никому не отказали.`)
      : this.t(` The counter says ${run.counter}, but ${run.sold} tickets are out.`, ` В счётчике ${run.counter}, а билетов ${run.sold}.`));
  }

  protected figures(prev: Run, run: Run): Figure[] {
    return [[this.t('Tickets', 'Билеты'), prev.sold, run.sold], [this.t('Counter reads and writes', 'Обращений к счётчику'), calls(prev), calls(run)], [this.t('Time', 'Время'), this.seconds(prev.ms), this.seconds(run.ms)]];
  }

  /** Why the numbers differ from the earlier run: it must be true for this very pair. */
  protected reason(prev: Run, run: Run) {
    const extra = run.sold - SEATS;
    if (run.servers === 1) return prev.servers === 1 ? this.t('This one server serves people strictly one at a time, so here every way of selling gives 20 tickets. Servers usually handle several orders at once.', 'Здесь единственный сервер обслуживает строго по одному, поэтому любой способ даёт 20 билетов. Обычно сервер ведёт несколько заказов сразу.')
      : prev.sold > SEATS && run.rule === 'atomic' ? this.t(`The single command alone would have kept the count right. One server only made the sale longer: ${this.seconds(run.ms)} instead of ${this.seconds(prev.ms)}.`, `Для верного счёта хватило бы и одной команды. Один сервер только растянул продажу: ${this.seconds(run.ms)} вместо ${this.seconds(prev.ms)}.`)
      : prev.sold > SEATS ? this.t(`One server serves all 60 people one at a time, so nobody changes the number between its question and its write. But the sale is longer: ${this.seconds(run.ms)} instead of ${this.seconds(prev.ms)}.`, `Один сервер обслуживает всех 60 по очереди, и между вопросом и записью число никто не меняет. Но продажа дольше: ${this.seconds(run.ms)} вместо ${this.seconds(prev.ms)}.`)
      : this.t(`One server serves all 60 people one at a time: ${this.seconds(run.ms)} instead of ${this.seconds(prev.ms)}.`, `Один сервер обслуживает всех 60 по очереди: ${this.seconds(run.ms)} вместо ${this.seconds(prev.ms)}.`);
    if (run.rule === 'atomic') return prev.rule === 'atomic' ? this.t('Four servers prepare orders at the same time, and the count stays right.', 'Четыре сервера готовят заказы одновременно, а счёт остаётся верным.')
      : prev.servers === 1 ? this.t('It is faster because of four servers, and the count is right because of one command.', 'Четыре сервера ускорили продажу, а счёт верен благодаря одной команде.')
      : this.t('The database checks and writes in one command, so the number cannot go out of date.', 'База проверяет и записывает одной командой, и число не успевает устареть.');
    if (run.rule === 'recheck') return prev.rule === 'read' && prev.servers === 4 ? this.t(`The gap between the answer and the write is shorter but still there: ${extra} people have a ticket but no seat.`, `Промежуток между ответом и записью стал короче, но не исчез: ${extra} человек с билетом останутся без места.`)
      : this.t(`Another server still sells tickets between the second answer and the write: ${extra} people have a ticket but no seat.`, `Между вторым ответом и записью успевает продать другой сервер: ${extra} человек с билетом останутся без места.`);
    return prev.rule === 'recheck' && prev.servers === 4 ? this.t('There is no second question any more, and the answer goes out of date more often.', 'Второго вопроса больше нет, и ответ чаще успевает устареть.')
      : this.t('While a server prepares the order, others sell, and the answer it got goes out of date.', 'Пока сервер готовит заказ, другие продают, и полученный ответ устаревает.');
  }

  protected conclusion(run: Run) {
    return { title: run.sold === SEATS && run.servers === 1 ? this.t('Why the count is right', 'Почему счёт сошёлся') : !this.solved(run) ? this.t('Why it happened', 'Почему так вышло') : this.compared(run)?.servers !== 4 ? this.t('Exactly 20 tickets', 'Ровно 20 билетов') : this.t('Exactly 20 tickets, and just as fast', 'Ровно 20 билетов, и так же быстро'),
      text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    const once = find({ rule: 'read', servers: 4 });
    if (run.servers === 1) {
      const four = find({ rule: run.rule, servers: 4 }), [slow, fast] = [this.seconds(run.ms), this.seconds(four.ms)];
      if (run.rule === 'atomic') return this.t(`One command keeps the count right with four servers too. One server only makes the sale longer: ${slow}. Four servers using the same command need ${fast}.`,
        `С одной командой счёт верен и при четырёх серверах. Один сервер только растягивает продажу: ${slow}. Четырём серверам с той же командой хватает ${fast}.`);
      return this.t(`This server takes buyers strictly one by one, so nobody else changes the number. The cost: ${slow}. Four servers selling the same way need only ${fast} but sell ${four.sold - SEATS} tickets too many. A real server handles many orders at once, and there the mistake is possible.`,
        `Этот сервер берёт покупателей строго по одному, и никто другой число не меняет. Цена: ${slow}. Четыре сервера, которые продают так же, справляются за ${fast}, но лишних билетов у них ${four.sold - SEATS}. Обычный сервер ведёт много заказов сразу, и там ошибка возможна.`);
    }
    if (run.rule === 'atomic') return this.t('Do not rely on a number you read earlier: it may be out of date. Let the database check and write in one command.',
      'Не решайте по числу, прочитанному раньше: оно могло устареть. Пусть база проверит и запишет одной командой.');
    const short = (r: Run) => this.seconds(gap(r), 2);
    return run.rule === 'read'
      ? this.t(`About ${short(run)} passes between the answer and the write. Other servers sell in the meantime, and the answer goes out of date.`, `Между ответом и записью проходит около ${short(run)}. За это время продают другие серверы, и ответ устаревает.`)
      : this.t(`On average, ${short(run)} passes between the last answer and the write, not ${short(once)} as with one question. There are fewer extra tickets. But another server sometimes still sells one in between.`,
        `От последнего ответа до записи в среднем ${short(run)}, а не ${short(once)}, как с одним вопросом. Лишних билетов меньше. Но другой сервер иногда успевает продать и за это время.`);
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private advice(run: Run) {
    const tried = (rule: Rule, servers = 4) => this.tried({ rule, servers });
    if (run.servers === 1) {
      if (tried('read') && tried('recheck') && tried('atomic')) return '';
      if (tried(run.rule)) return this.t(' Now go back to 4 servers and choose another way to sell.', ' Теперь верните 4 сервера и выберите другой способ.');
      return this.tried({ servers: 4 }) ? this.t(' Now go back to 4 servers.', ' Теперь верните 4 сервера.') : this.t(' Now switch to 4 servers.', ' Теперь включите 4 сервера.');
    }
    if (!tried('read')) return this.t(` Now try “${this.ruleName('read')}” and compare.`, ` Теперь попробуйте «${this.ruleName('read')}» и сравните.`);
    if (!tried('atomic')) return this.t(' Now change one setting. What could help?', ' Теперь измените одну настройку. Что поможет?');
    const missed = [!tried('recheck') && this.t(`“${this.ruleName('recheck')}”`, `«${this.ruleName('recheck')}»`), !this.tried({ servers: 1 }) && this.w.servers(1)].filter(Boolean);
    return missed.length ? this.t(missed[1] ? ` Also worth trying, one at a time: ${missed.join(', then ')}.` : ` Also worth trying: ${missed[0]}.`, missed[1] ? ` Попробуйте ещё, по одной настройке: ${missed.join(', потом ')}.` : ` Попробуйте ещё: ${missed[0]}.`) : '';
  }

  protected suggest(run: Run): string[] {
    const four = (rule: Rule) => this.tried({ rule, servers: 4 });
    if (four('read') && four('recheck') && four('atomic') && this.tried({ servers: 1 })) return [];
    if (run.servers === 1) return ['servers'];
    if (!four('read') || this.tried({ servers: 1 })) return ['rule'];
    return four('recheck') && four('atomic') ? ['servers'] : this.settings;
  }

  protected reply(choice: string) {
    const recheck = find({ rule: 'recheck', servers: 4 }).sold;
    return { right: choice === 'command', html: {
      again: this.t(`<b>Not quite.</b> The gap gets shorter but does not disappear, and sometimes both get booked. With “Ask twice, then write” there are ${recheck} tickets instead of 20.`, `<b>Не совсем.</b> Промежуток станет короче, но не исчезнет, и иногда запишутся оба. В варианте «Спросить дважды, потом записать» выходит ${recheck} билетов вместо 20.`),
      command: this.t('<b>Yes.</b> The database checks and writes by itself, and the second person is refused. If each booking is stored as a separate record, the database must also forbid two bookings for the same time.', '<b>Верно.</b> База сама проверит и запишет, а второй получит отказ. Если каждая запись к врачу хранится отдельно, базе нужен ещё запрет на две записи к нему на одно время.'),
      single: this.t('<b>Not quite.</b> It helps only while the server takes people strictly one by one, and then everybody waits in one queue.', '<b>Не совсем.</b> Поможет, только пока сервер берёт людей строго по одному, а тогда все ждут в одной очереди.'),
    }[choice]! + ' ' + this.t('Such mistakes always look the same: the program reads, thinks, then writes, and someone else gets in between.', 'Такие ошибки всегда устроены одинаково: программа прочитала, подумала, записала, а в промежутке успел другой.') };
  }

  protected note(run?: Run) {
    return run?.rule === 'recheck' && run.sold > SEATS ? this.t(' If you run the program itself again, the number of extra tickets may differ: we got from 3 to 12.', ' Если прогнать саму программу заново, лишних билетов может выйти другое число: у нас было от 3 до 12.') : '';
  }
  protected sceneLabel(run?: Run) {
    return run ? this.t(`Servers and the database. Tickets issued: ${run.sold}, the counter says ${run.counter}`, `Серверы и база данных. Выдано билетов: ${run.sold}, в счётчике ${run.counter}`) : this.t('Servers and the database', 'Серверы и база данных');
  }
  protected cells(r: Run) {
    return `<td>${this.ruleName(r.rule).replace(/, .*/, '<span class="more">$&</span>')}, ${this.w.servers(r.servers).replace(' ', '\u00a0')}</td>
      <td class="${r.sold > SEATS ? 'bad' : 'good'}">${r.sold}</td><td>${calls(r)}</td><td class="${r.ms > 3000 ? 'slow' : ''}">${this.seconds(r.ms)}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide } = this;
    const servers = new Set(scene.servers.map(s => s.server));
    const count = this.setup.servers;
    const W = wide ? 700 : 340, boxW = wide ? 224 : 124, dbW = wide ? 196 : 108;
    const rowH = wide ? 58 : 56, gap = wide ? 10 : 7, H = 4 * rowH + 3 * gap;
    const top = (s: number) => s * (rowH + gap);
    const mid = (s: number) => top(s) + rowH / 2;
    const x1 = boxW + 3, x2 = W - dbW - 3;
    const db = scene.db.filter(d => d.at <= v).at(-1)!;
    const wrong = db.counter !== db.tickets;
    const out: string[] = [];
    for (let s = 0; s < 4; s++) {
      const off = s >= count;
      if (off) {
        out.push(`<g><rect x="1" y="${top(s) + 1}" width="${boxW}" height="${rowH - 2}" rx="9" fill="none" stroke="var(--sl-color-gray-4)" stroke-dasharray="4 5"/>
          ${label(wide ? 13 : 9, top(s) + (wide ? 25 : 23), this.t(`Server ${s + 1}`, `Сервер ${s + 1}`), wide ? 14 : 12.5, 'var(--sl-color-gray-3)')}
          ${label(wide ? 13 : 9, top(s) + (wide ? 44 : 41), this.t('off', 'выключен'), wide ? 14 : 12.5, 'var(--sl-color-gray-3)')}</g>`);
        continue;
      }
      const state = scene.servers.filter(e => e.server === s && e.at <= v).at(-1);
      const faded = scene.dim?.includes(s) || !servers.has(s);
      const pad = wide ? 12 : 8;
      out.push(`<g opacity="${faded ? .28 : 1}"><line x1="${x1}" x2="${x2}" y1="${mid(s)}" y2="${mid(s)}" stroke="var(--sl-color-gray-5)" stroke-width="2"/>
        <rect x="1" y="${top(s) + 1}" width="${boxW}" height="${rowH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--sl-color-gray-4)"/>
        ${label(1 + pad, top(s) + (wide ? 22 : 17), this.t(`Server ${s + 1}`, `Сервер ${s + 1}`), wide ? 15 : 13, undefined, 650)}
        ${faded || !state || !state.left && state.text === this.w.done ? '' : wide ? label(boxW - 8, top(s) + 22, this.t(`queue: ${state.left}`, `в очереди: ${state.left}`), 13, 'var(--sl-color-gray-3)', 500, 'end') : label(1 + pad, top(s) + 48, this.t(`queue: ${state.left}`, `в очереди: ${state.left}`), 12.5, 'var(--sl-color-gray-3)')}
        ${faded || !state ? '' : label(1 + pad, top(s) + (wide ? 44 : 33), wide ? state.text : state.text.replace('готовит, ', ''), wide ? 14 : 12.5, state.text === this.w.waits ? 'var(--wait)' : undefined)}</g>`);
    }
    const dx = W - dbW, c = dx + dbW / 2 - 1;
    out.push(`<rect x="${dx - 1}" y="1" width="${dbW}" height="${H - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="${wrong ? 'var(--bad)' : 'var(--sl-color-gray-4)'}" stroke-width="${wrong ? 2 : 1}"/>`,
      label(c, 26, this.t('Database', 'База данных'), wide ? 15 : 12.5, undefined, 650, 'middle'),
      label(c, H * .27, wide ? this.t('Counter: sold', 'Счётчик: продано') : this.t('Counter', 'В счётчике'), wide ? 13.5 : 12.5, 'var(--sl-color-gray-3)', 500, 'middle'),
      label(c, H * .27 + 42, String(db.counter), 40, undefined, 700, 'middle'),
      label(c, H * .62, this.t(wide ? 'Tickets issued' : 'Tickets', wide ? 'Выдано билетов' : 'Билетов'), wide ? 13.5 : 12.5, 'var(--sl-color-gray-3)', 500, 'middle'),
      label(c, H * .62 + 42, String(db.tickets), 40, wrong ? 'var(--bad)' : undefined, 700, 'middle'));
    if (wrong) out.push(label(c, H - 12, this.t(wide ? 'numbers do not match' : 'mismatch', wide ? 'числа не сходятся' : 'не сходится'), wide ? 13 : 12.5, 'var(--bad)', 600, 'middle'));
    const colour = { ask: 'var(--ask)', answer: 'var(--ask)', write: 'var(--wait)', ticket: 'var(--good)', extra: 'var(--bad)', full: 'var(--sl-color-gray-3)' };
    for (const m of scene.messages) {
      if (v < m.a || v > m.end) continue;
      const size = wide ? 14 : m.label.length > 10 ? 11.5 : 12, h = wide ? 26 : 22, w = Math.max(h, m.label.length * size * .58 + (scene.lanes || m.label.length > 10 ? 10 : 16));
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const y = mid(m.server) + (scene.lanes ? (m.out ? -1 : 1) * (h / 2 + .5) : 0);
      const from = x1 + w / 2 + 2, to = x2 - w / 2 - 2;
      const x = m.out ? from + (to - from) * ease : to + (from - to) * ease;
      const quiet = m.tone === 'ask' || m.tone === 'answer';
      out.push(`<g><rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${quiet ? 'var(--sl-color-black)' : colour[m.tone]}" stroke="${colour[m.tone]}" stroke-width="1.5"/>
        ${label(x, y + size * .35, m.label, size, quiet ? colour[m.tone] : 'var(--sl-color-black)', 620, 'middle')}</g>`);
    }
    const sent = scene.messages.filter(m => m.out && m.b <= v).length;
    if (scene.clock) out.push(label(2, H + 22, this.t('Sale clock: ', 'Прошло: ') + this.seconds(scene.clock(v)), wide ? 14 : 12.5, 'var(--sl-color-gray-3)'),
      label(W - 2, H + 22, this.t(`Counter reads and writes: ${sent}`, `Обращений к счётчику: ${sent}`), wide ? 14 : 12.5, 'var(--sl-color-gray-3)', 500, 'end'));
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + 30}`);
    svg.innerHTML = out.join('');

    const atomic = this.setup.rule === 'atomic';
    const key: [string, string, string, string?][] = [['✓', 'good', this.t('ticket', 'билет')]];
    if (!atomic) key.push(['!', 'bad', this.t('extra ticket', 'лишний билет')]);
    if (atomic) key.push(['–', 'none', this.t('sold out', 'мест нет')], ['+1', 'wait', this.t('add one if seats are left', 'прибавь один, если есть места')]);
    else {
      key.push(['?', 'ask', this.t('how many are sold?', 'сколько продано?'), 'line'], ['5', 'ask', this.t('answer', 'ответ'), 'line'], ['6', 'wait', this.t('write the new number', 'запиши новое число')]);
    }
    const html = key.map(([sign, colour, name, line]) => `<span><i class="${line ?? ''}" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;

    const over = Math.max(0, db.tickets - SEATS);
    const taken = Math.min(SEATS, db.tickets);
    this.$('hall').innerHTML = (wide ? this.t(`Hall: ${taken} of 20 seats taken`, `Зал: занято ${taken} из 20 мест`) : this.t(`Seats taken: ${taken} of 20`, `Занято ${taken} из 20`))
      + (over ? `. <span class="over">${wide ? this.t(`Ticket but no seat: ${over}`, `С билетом, но без места: ${over}`) : this.t(`Extra tickets: ${over}`, `Лишних билетов: ${over}`)}</span>` : '')
      + (db.refused ? wide ? this.t(`. Refused:\u00a0${db.refused}`, `. Отказов:\u00a0${db.refused}`) : `<span class="dot">. </span><span class="refused">${this.t(`Refused:\u00a0${db.refused}`, `Отказов:\u00a0${db.refused}`)}</span>` : '');
    this.$('seats').querySelectorAll('i').forEach((el, i) => {
      el.className = i < SEATS ? `seat${i < db.tickets ? ' on' : ''}` : i < db.tickets ? 'extra' : '';
    });
  }
}
customElements.define('ticket-lab', TicketLab);
