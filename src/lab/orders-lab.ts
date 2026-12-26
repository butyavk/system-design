/** The sale lab: its texts and picture. */
import { IDLE, LATE, ORDERS, PACE, QUEUES, SALE, SALE_QUEUE, TICK, find, onSale, path, plural, sale, walk, words, type Item, type Route, type Run, type Scene, type Setup } from './orders';
import { LabShell, label, type Figure } from './shell';

const ROUTES = ['store', 'any', 'order'] as const;

class OrdersLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('route' | 'workers')[] = ['route', 'workers'];
  protected parse(v: Record<string, string>) { return { route: v.route as Route, workers: +v.workers }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return sale(run); }
  protected idle(run: Run) { return { ...sale(run), items: [], messages: [] }; }
  /** The start of the store’s walk is the same for four and eight workers. */
  protected walk(run: Run) { return walk(run, this.ru, !this.fromBase(run, 'route') && this.walked.some(r => r.route === 'store' && r.route === run.route && r.workers !== run.workers)); }
  protected path(setup: Setup, before?: Setup) { return path(setup.route, this.ru, before?.route); }

  protected bad(run: Run) { return run.late > 0 || run.mixed > 0; }
  /** Fast and in order, however many workers there are. */
  protected solved(run: Run) { return !this.bad(run); }
  private name(route: Route) { return this.t(`“${this.w.routes[route]}”`, `«${this.w.routes[route]}»`); }
  protected option(setting: 'route' | 'workers', s: Setup) { return setting === 'route' ? this.name(s.route) : this.w.workers(s.workers); }
  protected runName(r: Setup) { return `${this.option('route', r)}, ${this.option('workers', r)}`; }
  private orders(n: number) { return this.t(`${n} orders`, `${n} ${plural(n, 'заказ', 'заказа', 'заказов')}`); }
  private wait(ticks: number) { return this.seconds(ticks * TICK); }
  private idlers(r: Run) { return this.t(`${r.idle} of ${r.workers}`, `${r.idle} из ${r.workers}`); }

  protected get start() { return this.w.start; }
  protected running(run: Run) {
    const faster = (TICK / PACE).toFixed(1);
    return this.t(`Sped up about ${faster}×. `, `Показ ускорен примерно в ${faster.replace('.', ',')} раза. `)
      + (run.route === 'store' ? this.t(`Watch queue ${SALE_QUEUE + 1}.`, `Следите за очередью ${SALE_QUEUE + 1}.`) : this.t('Watch the queues and the order statuses.', 'Следите за очередями и статусами заказов.'));
  }
  protected hurrying() {
    return { title: this.t('No new orders', 'Новых заказов больше нет'), text: this.t(`Worker ${SALE_QUEUE + 1} is still clearing its queue, so we sped this up.`, `Работник ${SALE_QUEUE + 1} ещё разбирает свою очередь, поэтому показываем быстрее.`) };
  }
  protected question() { return this.t('How long will customers wait, and will the statuses be right?', 'Сколько теперь будут ждать и верны ли будут статусы?'); }
  protected resultTitle(run: Run) {
    return run.late ? this.t(`Customers waited up to ${this.wait(run.wait)}`, `Покупатели ждали до ${this.wait(run.wait)}`)
      : run.mixed ? this.t('Fast, but statuses got mixed up', 'Быстро, но статусы перепутаны')
      : this.t('Fast, and every status is right', 'Быстро, и все статусы верны');
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected outcome(run: Run) {
    if (run.route === 'store') return this.t(`The whole sale was in queue ${SALE_QUEUE + 1}. ${this.orders(run.late)} waited more than ${LATE * TICK / 1000} s for a new status, while ${run.idle} of ${run.workers} workers did almost nothing.`,
      `Вся распродажа стояла в очереди ${SALE_QUEUE + 1}. ${this.orders(run.late)} ${plural(run.late, 'ждал', 'ждали', 'ждали')} новый статус дольше ${LATE * TICK / 1000} с, а ${run.idle} из ${run.workers} работников почти ничего не делали.`);
    if (run.route === 'any') return this.t(`The longest wait was ${this.wait(run.wait)}. But for ${run.mixed} orders an old status came after a newer one. ${run.wrong} of them still show the wrong status.`,
      `Дольше всех ждали ${this.wait(run.wait)}. Но у ${run.mixed} ${plural(run.mixed, 'заказа', 'заказов', 'заказов')} старый статус пришёл после нового. У ${run.wrong} из них неверный статус так и остался.`);
    return this.t(`The longest wait was ${this.wait(run.wait)}, and no order had its steps mixed up. The cost: ${this.orders(run.overtaken)} were handled after a newer one from the same store.`,
      `Дольше всех ждали ${this.wait(run.wait)}, и у каждого заказа шаги шли по порядку. Цена: более новые заказы того же магазина обогнали ${this.orders(run.overtaken)}.`);
  }

  protected figures(prev: Run, run: Run): Figure[] {
    const rows: Figure[] = [[this.t('Longest wait', this.wide ? 'Самое долгое ожидание' : 'Макс. ожидание'), this.wait(prev.wait), this.wait(run.wait)],
      [this.t('Mixed-up orders', 'Перепутано заказов'), prev.mixed, run.mixed], [this.t('Almost idle workers', 'Работников почти без дела'), this.idlers(prev), this.idlers(run)]];
    if (prev.overtaken !== run.overtaken) rows.push([this.t('Orders overtaken by a newer one', 'Заказов, обогнанных более новыми'), prev.overtaken, run.overtaken]);
    // Between these two routes the wait hardly changes: the statuses are what the change was about.
    return prev.route !== 'store' && run.route !== 'store' ? [rows[1], rows[0], ...rows.slice(2)] : rows;
  }

  protected reason(prev: Run, run: Run) {
    const more = run.workers > prev.workers;
    if (prev.route === run.route) return more ? this.t(`There are still ${QUEUES} queues, and each already has its one worker. The new ones have nothing to read.`, `Очередей по-прежнему ${QUEUES}, и у каждой уже есть свой единственный работник. Новым читать нечего.`)
      : this.t('Only the workers without a queue are gone, so nothing changed for customers.', 'Ушли только те, кому не досталось очереди, поэтому для покупателей ничего не изменилось.');
    const crew = prev.workers === run.workers ? '' : more ? this.t(' The four extra workers got no queue.', ' Четверым новым работникам очереди не досталось.') : this.t(' The four workers without a queue are gone.', ' Четверых работников без очереди убрали.');
    return this.routing(prev.route, run.route) + crew;
  }
  private routing(from: Route, to: Route) {
    if (to === 'store') return this.t('The whole sale now goes to one queue, and only one worker reads it.', 'Вся распродажа теперь идёт в одну очередь, а читает её один работник.')
      + (from === 'any' ? this.t(' At least the statuses come in order.', ' Зато статусы идут по порядку.') : '');
    if (to === 'any') return from === 'store' ? this.t('The sale is spread over all the queues. But messages about one order go to different workers, and a later one can finish first.', 'Распродажа разошлась по всем очередям. Но сообщения одного заказа берут разные работники, и более новое могут обработать раньше старого.')
      : this.t('Messages about one order now go to different workers, and a later one can finish first.', 'Сообщения одного заказа теперь берут разные работники, и более новое могут обработать раньше старого.');
    return from === 'store' ? this.t('Orders from the sale are spread over all the queues, and messages about one order stay together.', 'Заказы распродажи разошлись по всем очередям, а сообщения одного заказа остались вместе.')
      : this.t('All messages about one order now go through one queue, so they stay in order. But messages about several orders can pile up in one queue, so the longest wait grew slightly.', 'Сообщения одного заказа теперь идут через одну очередь по порядку. Но заказы могут скопиться в одной очереди, и самое долгое ожидание немного выросло.');
  }

  protected conclusion(run: Run) {
    const title = run.route === 'order' ? this.t('In sequence where it matters', 'Порядок там, где он нужен') : run.route === 'any' ? this.t('Fast, but the steps get mixed up', 'Быстро, но порядок потерян') : this.t('Why it happened', 'Почему так вышло');
    return { title, text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    if (run.route === 'store') return run.workers > QUEUES
      ? this.t('A queue has one worker, and there are only four queues. Extra workers have nothing to read, and the whole sale is in one queue.', 'У очереди один работник, а очередей всего четыре. Лишним работникам читать нечего, а вся распродажа стоит в одной очереди.')
      : this.t('Everything from one store goes to one queue, and only one worker reads it. The others cannot help.', 'Всё от одного магазина идёт в одну очередь, а читает её один работник. Остальные помочь не могут.');
    if (run.route === 'any') return this.t('The queues are short, but different workers handle messages about the same order. Whoever finishes last sets the status.', 'Очереди короткие, но сообщения одного заказа разбирают разные работники. Кто закончит последним, того статус и останется.');
    return this.t('Steps of one order go through one queue, and different orders are handled side by side. The cost: a newer order can get ahead of an older one. That is fine for statuses. But the last item in stock may go to the wrong person.',
      'Шаги одного заказа идут через одну очередь, а разные заказы обрабатывают параллельно. Цена: новый заказ может обогнать старый. Для статусов это не страшно, а вот последний товар на складе может достаться не тому.');
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private advice(run: Run) {
    const missed = ROUTES.filter(route => !this.tried({ route })).map(route => this.name(route));
    if (!this.solved(run)) {
      if (this.tried({ route: 'order' })) return missed.length ? this.t(` To compare, try ${missed[0]}.`, ` Для сравнения попробуйте ${missed[0]}.`) : '';
      if (run.route === 'any') return this.t(' Now change how messages are split. How do you keep the steps of one order in sequence?', ' Теперь измените, как делим сообщения. Как сохранить порядок внутри заказа?');
      return this.tried({ route: 'store', workers: 4 }) && this.tried({ route: 'store', workers: 8 }) ? this.t(' Now change how messages are split.', ' Теперь измените, как делим сообщения.')
        : this.t(' Now change one setting. What could help?', ' Теперь измените одну настройку. Что поможет?');
    }
    if (!missed.length && !this.tried({ workers: 8 })) missed.push(this.w.workers(8));
    return missed.length ? this.t(` To compare, try ${missed[0]}.`, ` Для сравнения попробуйте ${missed[0]}.`) : '';
  }
  /** The settings the conclusion talks about. */
  protected suggest(run: Run) {
    const all = ROUTES.every(route => this.tried({ route }));
    if (all) return this.solved(run) && !this.tried({ workers: 8 }) ? ['workers'] : [];
    if (run.route === 'store' && !this.tried({ route: 'order' }) && !(this.tried({ route: 'store', workers: 4 }) && this.tried({ route: 'store', workers: 8 }))) return this.settings;
    return ['route'];
  }

  protected reply(choice: string) {
    return { right: choice === 'talk', html: {
      more: this.t('<b>Not quite.</b> The new agents are free, but all of this customer’s messages still go to one person.', '<b>Не совсем.</b> Новые операторы свободны, но все сообщения клиента по-прежнему идут одному человеку.'),
      all: this.t('<b>Not quite.</b> The customer waits less, but nobody sees a whole conversation. Someone will answer the second message before the first one is dealt with.', '<b>Не совсем.</b> Ждать придётся меньше, но разговор целиком никто не видит. Кто-нибудь ответит на второе сообщение раньше, чем разберутся с первым.'),
      talk: this.t('<b>Yes.</b> Conversations go on side by side, and each one stays in order. The cost: nobody follows all of this customer’s conversations at once.', '<b>Верно.</b> Разговоры идут параллельно, а внутри каждого порядок сохраняется. Цена: никто не следит за всеми разговорами клиента сразу.'),
    }[choice]! + ' ' + this.t('The pattern is always the same: first decide what has to stay in order, then split everything else.', 'Правило везде одно: сначала решите, у чего должен сохраняться порядок, а остальное делите.') };
  }

  protected note(run?: Run) {
    return run?.route === 'any' ? this.t(' With other sets of orders, 3 to 23 of the 80 had a mixed-up status.', ' С другими наборами заказов статусы путались у 3–23 из 80.') : '';
  }
  protected sceneLabel(run?: Run) {
    return run ? this.t(`Stores, queues and workers. Longest wait: ${this.wait(run.wait)}, mixed-up orders: ${run.mixed}, almost idle workers: ${this.idlers(run)}`, `Магазины, очереди и работники. Дольше всех ждали ${this.wait(run.wait)}, перепутано заказов: ${run.mixed}, работников почти без дела: ${this.idlers(run)}`)
      : this.t('Stores, queues and workers', 'Магазины, очереди и работники');
  }
  protected cells(r: Run) {
    return `<td>${this.w.routes[r.route]}, ${this.w.workers(r.workers)}</td><td class="${r.late ? 'bad' : 'good'}">${this.wait(r.wait)}</td><td class="${r.mixed ? 'bad' : 'good'}">${r.mixed}</td>
      <td class="${r.overtaken ? 'slow' : ''}">${r.overtaken}</td><td class="${r.idle ? 'slow' : ''}">${r.idle}/${r.workers}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide, setup: { workers } } = this;
    const gray = 'var(--sl-color-gray-3)', small = wide ? 13.5 : 12.5, name = wide ? 15 : 12.5;
    const extra = workers > QUEUES, walking = !!scene.orders, now = scene.clock(v);
    const W = wide ? 700 : 340, rowH = wide ? 52 : extra ? 44 : 47, gap = wide ? 10 : 6, H = QUEUES * rowH + (QUEUES - 1) * gap;
    const storeW = wide ? 146 : 90, queueX = wide ? 200 : 114, queueW = wide ? 232 : 112, workX = wide ? 484 : 249, workW = wide ? extra ? 104 : 215 : 90;
    const top = (i: number) => i * (rowH + gap), mid = (i: number) => top(i) + rowH / 2, pad = wide ? 12 : 8;
    const out: string[] = [];
    const queued: Item[][] = Array.from({ length: QUEUES }, () => []), holds: (Item | undefined)[] = [], busy = Array(workers).fill(0);
    let placed = 0, others = 0;
    for (const item of scene.items) {
      if (item.come > v) continue;
      if (!item.step) item.sale ? placed++ : others++;
      if (item.take > v) queued[item.queue].push(item);
      else if (item.show > v || item === scene.held) holds[item.queue] = item;
      busy[item.queue] += Math.max(0, Math.min(item.done, now) - item.begun);
    }
    const fade = (i: number) => scene.focus && !scene.focus.includes(i) ? .35 : 1;
    const share = (i: number) => now > 0 ? busy[i] / now : 0;

    const half = (H - gap) / 2;
    [[this.t('Sale', 'Распродажа'), placed, SALE], [this.t('Others', 'Другие'), others, ORDERS - SALE]].forEach(([title, n, all], i) => {
      const y = i * (half + gap), hue = i ? 'ask' : 'mark';
      out.push(`<rect x="1" y="${y + 1}" width="${storeW}" height="${half - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--${hue})" stroke-width="1.5"/>`,
        label(pad, y + (wide ? 25 : 21), String(title), wide ? name : 12.5, undefined, 650), label(pad, y + (wide ? 46 : 39), wide ? this.t(i ? '8 stores' : '1 store', i ? '8 магазинов' : '1 магазин') : this.t('orders:', 'заказов:'), small, gray),
        label(pad, y + (wide ? 71 : 58), wide ? this.t(`orders: ${n} of ${all}`, `заказов: ${n} из ${all}`) : this.t(`${n} of ${all}`, `${n} из ${all}`), small, undefined, 600),
        ...(wide ? [this.t('3 messages each', 'по 3 сообщения')] : [this.t('3 messages', 'по 3'), this.t('each', 'сообщения')]).map((s, j) => label(pad, y + (wide ? 91 : 73 + 14 * j), s, small, gray)));
    });

    for (let i = 0; i < QUEUES; i++) {
      const items = queued[i], y = top(i), long = items.some(x => now - x.made > LATE), slow = scene.items.some(x => x.queue === i && x.done - x.made > LATE);
      const bar = queueW - 2 * pad, cell = Math.min(wide ? 9 : 7, bar / Math.max(1, items.length)), by = y + rowH - (wide ? 19 : 18);
      out.push(`<g opacity="${fade(i)}"><line x1="${queueX + queueW}" x2="${workX}" y1="${mid(i)}" y2="${mid(i)}" stroke="var(--sl-color-gray-4)" stroke-width="2"/>
        <rect x="${queueX}" y="${y + 1}" width="${queueW}" height="${rowH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--${long ? 'bad' : 'sl-color-gray-4'})" stroke-width="${long ? 2 : 1}"/>
        ${label(queueX + pad, y + (wide ? 21 : 19), this.t(`Queue ${i + 1}`, `Очередь ${i + 1}`), name, undefined, 650)}
        ${label(queueX + queueW - pad, y + (wide ? 23 : 20), String(items.length), wide ? 20 : 16, long ? 'var(--bad)' : undefined, 700, 'end')}
        <line x1="${queueX + pad}" x2="${queueX + queueW - pad}" y1="${by + 12}" y2="${by + 12}" stroke="var(--sl-color-gray-5)"/>
        ${items.map((item, n) => {
          // The next message to be taken is on the right, by the worker.
          const x = queueX + queueW - pad - (n + 1) * cell, mine = scene.orders?.includes(item.order);
          return `<rect x="${x}" y="${mine ? by - 3 : by}" width="${Math.max(1, cell - (cell > 4 ? 1.5 : .4))}" height="${mine ? 14 : 11}" fill="var(--${item.sale ? 'mark' : 'ask'})"${mine ? ' stroke="var(--sl-color-white)" stroke-width="1.5"' : ''}/>`;
        }).join('')}
        ${scene.peaks && v >= scene.length ? label(queueX + pad, by + 8, this.t(`Peak: ${scene.peaks[i]}`, `Пик: ${scene.peaks[i]}`), small, slow ? 'var(--bad)' : gray, slow ? 650 : 500) : ''}</g>`);

      const item = holds[i], little = share(i) < IDLE, lazy = little && v >= scene.length, other = walking && item && scene.orders && !scene.orders.includes(item.order), on = walking ? !!item && !other : v >= scene.length && now > 0 && !little;
      const percent = Math.round(share(i) * 100);
      // A message being handled is not a status yet: green comes when the customer sees it.
      const doing = walking && on && item!.show > v, tint = !on ? '' : doing ? 'sl-color-gray-2' : 'good';
      const state = walking || !(now > 0) ? other ? this.t(`order ${item!.order + 1}`, `заказ ${item!.order + 1}`) : item ? (doing && wide && !extra ? this.t('handling ', 'обрабатывает ') : '') + this.t(`“${this.w.steps[item.step]}”`, `«${this.w.steps[item.step]}»`) : this.t('free', 'свободен')
        : wide && !extra ? lazy ? this.t(`almost idle: busy ${percent}%`, `почти без дела: занят ${percent}%`) : this.t(`busy ${percent}% of the time`, `занят ${percent}% времени`) : this.t(`busy ${percent}%`, `занят ${percent}%`);
      out.push(`<g opacity="${fade(i)}"><rect x="${workX}" y="${y + 1}" width="${workW}" height="${rowH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--${tint || 'sl-color-gray-4'})" stroke-width="${on ? 1.75 : 1}"/>
        ${label(workX + pad, y + (wide ? 21 : 19), this.t(`Worker ${i + 1}`, `Работник ${i + 1}`), wide && !extra ? name : 12.5, undefined, 650)}
        ${label(workX + pad, y + (wide ? 40 : 37), state, wide && !extra ? small : 12.5, on ? `var(--${doing ? 'sl-color-gray-1' : 'good'})` : gray, on ? 620 : 500)}</g>`);
    }
    let bottom = H;
    if (extra && wide) for (let i = QUEUES; i < workers; i++) {
      const y = top(i - QUEUES), x = workX + workW + 8;
      out.push(`<g opacity="${scene.focus ? .5 : 1}"><rect x="${x}" y="${y + 1}" width="${W - x - 1}" height="${rowH - 2}" rx="9" fill="none" stroke="var(--sl-color-gray-3)" stroke-dasharray="4 5"/>`,
        label(x + pad, y + 21, this.t(`Worker ${i + 1}`, `Работник ${i + 1}`), 12.5, gray, 650), label(x + pad, y + 40, this.t('no queue', 'нет очереди'), 12.5, gray), '</g>');
    } else if (extra) {
      // One line and no box: with eight workers the picture still has to fit on the screen of a phone.
      out.push(label(W - 2, H + 17, this.t('Workers 5–\u20608: no queue, nothing to do', 'Работники 5–\u20608: очереди нет, без дела'), 12.5, gray, 650, 'end'));
      bottom = H + 19;
    }

    for (const m of scene.messages) {
      if (v < m.a || v > m.end) continue;
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), k = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const colour = `var(--${m.sale ? 'mark' : 'ask'})`, size = wide ? 14 : 12.5, w = m.label ? m.label.length * size * .58 + 16 : 0, h = wide ? 26 : 22;
      // A message with its name on it is wider than the gap: it stays in the middle of it and fades out instead of covering the boxes.
      const named = m.label ? m.toWorker ? (queueX + queueW + workX) / 2 : (storeW + queueX) / 2 : 0, drift = m.label ? wide ? 6 : 3 : 0;
      const [x1, y1, x2] = m.toWorker ? [named ? named - drift : queueX + queueW, mid(m.queue), named ? named + drift : workX + 4] : [named ? named - drift : storeW, (m.sale ? 0 : half + gap) + half / 2, named ? named + drift : queueX + 4];
      const seen = m.label && m.end === m.b ? Math.min(1, p / .15, (1 - p) / .2) : 1;
      // On a phone it would cover the names of the boxes: it keeps to the lower half of the queue it goes to or comes from.
      const near = named && !wide;
      const x = near ? (m.toWorker ? workX - 2 - w / 2 : storeW + 2 + drift + w / 2) - drift + 2 * drift * k : x1 + (x2 - x1) * k, y = near ? mid(m.queue) + 10 : y1 + (mid(m.queue) - y1) * k;
      if (m.label) out.push(`<g opacity="${seen}"><rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${colour}"/>${label(x, y + size * .35, m.label, size, 'var(--sl-color-black)', 620, 'middle')}</g>`);
      else out.push(`<circle cx="${x}" cy="${y}" r="${wide ? 6 : 5}" fill="${colour}" opacity="${walking ? .45 : 1}"/>`);
    }

    out.push(label(2, bottom + 21, this.t(`Time: ${this.seconds(Math.max(0, now) * TICK)}`, `Прошло: ${this.seconds(Math.max(0, now) * TICK)}`), small, gray),
      label(W - 2, bottom + 21, this.t(`Messages in queues: ${queued.flat().length}`, `Сообщений в очередях: ${queued.flat().length}`), small, gray, 500, 'end'));
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${bottom + 28}`);
    svg.innerHTML = out.join('');
    const [one, two] = scene.orders ?? [], own = one === undefined ? '' : `<span><i class="own" style="background:var(--${onSale(one) ? 'mark' : 'ask'})"></i>${two === undefined ? this.t(`outlined: order ${one + 1}`, `в рамке: заказ ${one + 1}`) : this.t(`outlined: orders ${one + 1} and ${two + 1}`, `в рамке: заказы ${one + 1} и ${two + 1}`)}</span>`;
    const html = [['mark', this.t('message from the sale', 'сообщение распродажи')], ['ask', this.t('from other stores', 'из других магазинов')]].map(([colour, text]) => `<span><i style="--c:var(--${colour})"></i>${text}</span>`).join('') + own;
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;
    this.crowd(now, busy);
  }

  /** The customers: a cell per order, three numbers, or the statuses of the orders this step is about. */
  private crowd(now: number, busy: number[]) {
    const { scene, at: v, setup: { workers } } = this;
    const orders = Array.from({ length: ORDERS }, () => ({ came: false, shown: [] as Item[], late: false, waits: false }));
    let longest = 0;
    for (const item of scene.items) {
      if (item.come > v) continue;
      const order = orders[item.order], shown = item.show <= v, waited = shown ? item.done - item.made : Math.min(item.done, now) - item.made;
      order.came = true;
      if (shown) order.shown.push(item);
      longest = Math.max(longest, waited);
      if (waited > LATE) order[shown ? 'late' : 'waits'] = true;
    }
    let mixed = 0;
    const state = orders.map(({ came, shown, late, waits }) => {
      shown.sort((a, b) => a.rank - b.rank);
      if (shown.some((item, i) => i && item.step < Math.max(...shown.slice(0, i).map(x => x.step)))) { mixed++; return 'mixed'; }
      return late ? 'late' : waits ? 'waits' : shown.length === this.w.steps.length ? 'ok' : came ? 'new' : '';
    });
    const cells = this.querySelectorAll<HTMLElement>('[data-cells] i');
    let a = 0, b = SALE;
    state.forEach((name, order) => {
      const cell = cells[onSale(order) ? a++ : b++], look = name + (scene.orders?.includes(order) ? ' mine' : '');
      if (cell.className !== look) cell.className = look;
    });

    const idle = Array.from({ length: workers }, (_, i) => busy[i] / now < IDLE).filter(Boolean).length;
    this.$('wait').textContent = this.wait(Math.max(0, longest));
    this.$('mixed').textContent = String(mixed);
    this.$('word').textContent = this.t(mixed === 1 ? 'mixed-up order' : 'mixed-up orders', plural(mixed, 'заказ перепутан', 'заказа перепутано', 'заказов перепутано'));
    const over = now > 0 && v >= scene.length;
    // A second into the run nobody has worked much yet: this number means something only at the end.
    this.$('idle').textContent = !over ? '–' : this.t(`${idle} of ${workers}`, `${idle} из ${workers}`);
    this.$('wait').parentElement!.classList.toggle('on', longest > LATE);
    this.$('mixed').parentElement!.classList.toggle('on', mixed > 0);
    this.$('idle').parentElement!.classList.toggle('some', over && idle > 0);

    const card = this.$('card');
    this.$('numbers').classList.toggle('off', !!scene.orders);
    card.hidden = !scene.orders;
    // Of two orders the picture must say which one got its status first: in the end both have the same one. The older one is the first of the two.
    const first = scene.orders?.length === 2 ? scene.orders.map(o => Math.min(Infinity, ...orders[o].shown.map(x => x.rank))) : [];
    const html = scene.orders?.map((order, n) => {
      const soon = first[n] < first[1 - n], place = first[n] < Infinity ? `${n ? this.t('came second', 'пришёл вторым') : this.t('came first', 'пришёл первым')}, <b class="${soon ? 'right' : 'past'}">${soon ? this.t('status first', 'статус первым') : this.t('status second', 'статус вторым')}</b>` : '';
      const { shown } = orders[order], top = Math.max(-1, ...shown.map(x => x.step));
      const chips = shown.map((item, i) => {
        const back = item.step < Math.max(-1, ...shown.slice(0, i).map(x => x.step));
        return `<b class="${i < shown.length - 1 ? 'past' : back ? 'wrong' : 'right'}">${i < shown.length - 1 ? '' : back ? '!\u00a0' : '✓\u00a0'}${this.w.steps[item.step]}</b>`;
      }).join(' → ');
      return `<span>${this.t(`Order ${order + 1}: `, `Заказ ${order + 1}: `)}${top < 0 ? this.t('no status yet', 'статуса ещё нет') : place || chips}</span>`;
    }).join('') ?? '';
    if (card.innerHTML !== html) card.innerHTML = html;
    // The legend names only what this run has: it takes less room and has the same height in the run and in the steps.
    const run = this.find(this.setup), legend = this.$('legend');
    legend.classList.toggle('calm', !run.mixed);
    legend.classList.toggle('quick', !run.late);
    // Their place is kept, but a sign comes with the first such order, or it would give the result away.
    const seen = { mixed: mixed > 0, waits: orders.some(o => o.waits || o.late), late: orders.some(o => o.late) };
    for (const [name, on] of Object.entries(seen)) legend.querySelector(`.${name}`)!.parentElement!.style.visibility = on ? '' : 'hidden';
  }
}
customElements.define('orders-lab', OrdersLab);
