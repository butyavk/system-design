/** The courier lab on the page: its texts and picture. */
import { HOMES, find, path, plural, walk, whole, words, type Key, type Run, type Scene, type Setup } from './courier';
import { LabShell, label, type Figure } from './shell';

class CourierLab extends LabShell<Setup, Run, Scene> {
  /** What the row of houses shows now, so that it is not redrawn in every frame. */
  private look = '';
  protected readonly settings: ('retry' | 'key')[] = ['retry', 'key'];
  protected parse(v: Record<string, string>) { return { retry: v.retry === 'yes', key: v.key as Key }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return whole(run, this.w); }
  protected idle(run: Run): Scene {
    const [first] = this.whole(run).states;
    return { length: 0, messages: [], states: [{ ...first, desk: this.w.idle }] };
  }
  protected walk(run: Run) { return walk(run, this.ru, this.w, this.walked.some(r => run.retry || !r.retry)); }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  protected bad(run: Run) { return run.none + run.two > 0; }
  protected solved(run: Run) { return !this.bad(run); }
  protected option(setting: 'retry' | 'key', s: Setup) {
    const name = setting === 'retry' ? this.w.retry(s.retry) : this.w.keys[s.key];
    return this.t(`“${name}”`, `«${name}»`);
  }
  protected runName(s: Setup) { return this.t(`the run “${this.w.short(s)}”`, `запуском «${this.w.short(s)}»`); }
  private homes(n: number) { return this.ru ? plural(n, 'дом', 'дома', 'домов') : n === 1 ? '1 house' : `${n} houses`; }

  protected get start() { return this.w.start; }
  protected running() {
    return this.t('Shown at a little over half speed. Watch what gets lost: the request or the reply.', 'Показываем почти вдвое медленнее. Следите, что теряется в пути: заявка или ответ.');
  }
  protected heading(s: Setup) { return this.t(`“${this.w.short(s)}”`, `«${this.w.short(s)}»`); }
  protected hurrying(run: Run) { return { title: this.heading(run), text: this.running() }; }
  protected question() { return this.t('How many couriers will leave now, and will every house get one?', 'Сколько курьеров выедет теперь и в каждый ли дом?'); }
  protected resultTitle(run: Run) { return this.t(`${run.couriers} couriers for ${HOMES} orders`, `${plural(run.couriers, 'курьер', 'курьера', 'курьеров')} на ${HOMES} заказов`); }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected outcome(run: Run) {
    const silent = HOMES - run.replies;
    if (run.none) return this.t(`${this.homes(run.none)} ${run.none === 1 ? 'has' : 'have'} no courier on the way. The shop has no reply for ${silent} orders and does not know which of them have a courier.`,
      `В ${this.homes(run.none)} никто не едет. Ответа нет по ${silent} заказам, и магазин не знает, по каким из них курьер всё-таки выехал.`);
    if (run.two) return this.t(`Two couriers are going to each of ${this.homes(run.two)}. ${run.couriers} have left, and the shop knows about ${run.replies}.`,
      `В ${this.homes(run.two)} едет по два курьера. Всего выехало ${run.couriers}, а магазин знает о ${run.replies}.`);
    return this.t(`One courier for every house, although ${run.requests - HOMES} requests had to be sent again.`, `В каждый дом едет один курьер, хотя ${plural(run.requests - HOMES, 'заявку', 'заявки', 'заявок')} пришлось отправить ещё раз.`);
  }

  protected figures(prev: Run, run: Run): Figure[] {
    return [[this.t('Couriers', 'Курьеров'), prev.couriers, run.couriers], [this.t('Houses with no courier', 'Без курьера'), prev.none, run.none], [this.t('Requests', 'Заявок'), prev.requests, run.requests]];
  }

  protected reason(prev: Run, run: Run) {
    if (!run.retry && prev.two) return this.t('The shop does not send anything twice: no second couriers, but the lost requests never got through either.', 'Магазин ничего не шлёт повторно: вторые курьеры не выезжают, но и потерянные заявки так и не дошли.');
    if (!run.retry) return prev.retry ? this.t('The shop does not send anything twice, so the lost requests never got through.', 'Магазин ничего не шлёт повторно, и потерянные заявки так и не дошли.')
      : run.key === 'attempt' ? this.t('The shop did not send again, so the number changed nothing. A repeat would get a new request number.', 'Магазин не повторял заявок, и номер ничего не изменил. Да и у повтора был бы новый номер.')
      : this.t('An order number helps to recognise a repeated request, and nothing is repeated here.', 'По номеру заказа узнают повторную заявку, а здесь ничего не повторяют.');
    if (run.key === 'order') return prev.retry ? this.t('The service recognises the repeated request by the order number and does not send a second courier.', 'Служба узнаёт повторную заявку по номеру заказа и второго курьера не отправляет.')
      : this.t('The lost requests got through on the second try, and the service recognised the other repeats by the order number.', 'Потерянные заявки дошли со второго раза, а остальные повторы служба узнала по номеру заказа.');
    if (!prev.retry) return this.t(`The lost requests got through on the second try. But for the ${this.homes(run.two)} where only the reply was lost, a second courier left for each.`, `Потерянные заявки дошли со второго раза. Но в ${this.homes(run.two)}, где терялся только ответ, выехало по второму курьеру.`);
    if (run.key === 'attempt') return prev.key === 'order' ? this.t('Every request has a new number, so the service does not recognise the repeated one.', 'У каждой заявки новый номер, и повторную служба не узнаёт.')
      : this.t('There is a number now, but the repeated request has a different one, so the service treats it as a new order.', 'Номер появился, но у повторной заявки он другой, и служба считает её новым заказом.');
    return prev.key === 'order' ? this.t('Without a number the service cannot recognise the repeated request.', 'Без номера служба не узнаёт повторную заявку.')
      : this.t('There is no number now, but it did not help before either: every request had a new one.', 'Номера больше нет, но он и раньше не помогал: у каждой заявки был новый.');
  }

  protected conclusion(run: Run) {
    return { title: this.solved(run) ? this.t(`Exactly ${HOMES} couriers`, `Ровно ${HOMES} курьеров`) : this.t('Why it happened', 'Почему так вышло'), text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    if (!run.retry) return this.t('No reply does not mean no courier: either the request or the reply was lost, and the shop cannot tell which.', 'Если ответа нет, это ещё не значит, что нет и курьера. Потеряться могла и заявка, и только ответ на неё, а магазину этого не видно.')
      + (run.key === 'none' ? '' : run.key === 'attempt' ? this.t(' The number changed nothing: the shop sent each order once.', ' Номер ничего не изменил: каждый заказ магазин отправил один раз.')
        : this.t(' The number does not help here: it is for recognising a repeat, and the shop repeated nothing.', ' Номер здесь не помогает: по нему узнают повтор, а магазин ничего не повторял.'));
    if (run.key === 'none') return this.t('The retry saved the orders whose request was lost. But from the address alone, the service cannot tell a retry from a new order.', 'Повтор спас заказы, где потерялась заявка. Но по одному адресу служба не отличит повтор от нового заказа.');
    if (run.key === 'attempt') return this.t(`The number marks a request, not an order. The service remembers ${run.couriers} numbers, and none of them ever came twice.`,
      `Номер здесь у заявки, а не у заказа. Служба запомнила ${plural(run.couriers, 'номер', 'номера', 'номеров')}, и ни один не пришёл дважды.`);
    return this.t(`With the order number, the shop can safely send the request again: no second courier leaves as long as the service remembers the number. The cost: ${run.requests} requests instead of ${HOMES}, and the numbers have to be stored.`,
      `С номером заказа заявку можно повторять: пока служба помнит номер, второй курьер не выедет. Цена: ${run.requests} заявок вместо ${HOMES}, и номера надо хранить.`);
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private advice(run: Run) {
    if (!run.retry && !this.tried({ retry: true })) return this.t(' Now let the shop send the request again.', ' Теперь пусть магазин отправит заявку ещё раз.');
    if (!this.tried({ retry: true, key: 'order' })) return !run.retry ? this.t(' Now choose “Retry”.', ' Теперь выберите «Отправить ещё раз».')
      : this.t(' Now change what the shop puts in the request. What could help?', ' Теперь измените, что магазин пишет в заявке. Что поможет?');
    const next = this.untried(run);
    const change = next && this.settings.filter(n => next[n] !== run[n]).map(n => this.option(n, next)).join(this.t(' and ', ' и '));
    return change ? this.t(` To compare, choose ${change}.`, ` Для сравнения выберите ${change}.`) : '';
  }
  /** The nearest setup nobody has run yet: a single change from the current one, where there is such. */
  private untried(run: Run) {
    const keys: Setup['key'][] = [run.key, 'none', 'attempt'], next = keys.map(key => ({ retry: true, key })).find(s => !this.tried(s));
    return next ?? (this.tried({ retry: false }) ? undefined : { retry: false, key: run.key });
  }

  protected suggest(run: Run) {
    if (!run.retry && !this.tried({ retry: true })) return ['retry'];
    if (!this.tried({ retry: true, key: 'order' })) return [run.retry ? 'key' : 'retry'];
    const next = this.untried(run);
    return next ? this.settings.filter(n => next[n] !== run[n]) : [];
  }

  protected reply(choice: string) {
    return { right: choice === 'purchase', html: {
      press: this.t('<b>Not quite.</b> The second press looks like a new purchase, just as a request with a new number looked like a new order. If only the reply was lost the first time, the customer is charged twice.', '<b>Не совсем.</b> Второе нажатие выглядит новой покупкой, как заявка с новым номером выглядела новым заказом. Если в первый раз потерялся только ответ, деньги спишут дважды.'),
      purchase: this.t('<b>Yes,</b> if the bank recognises repeats by this number. When the first payment has gone through, it returns the same reply and does not charge again. If the request never arrived, the bank processes it now.', '<b>Верно,</b> если банк узнаёт повтор по этому номеру. Когда первый платёж прошёл, он вернёт прежний ответ и второй раз не спишет. Если запрос не дошёл, банк проведёт его сейчас.'),
      minute: this.t('<b>Not quite.</b> A minute later, it is still unknown whether the first payment went through, so the second press is just as risky.', '<b>Не совсем.</b> Через минуту всё так же неизвестно, прошёл ли первый платёж, и второе нажатие так же опасно.'),
    }[choice]! + ' ' + this.t('Such problems always look the same: there is no reply, and the sender cannot tell whether the job was done. So the receiver must be able to recognise a repeated request.', 'Такие сбои всегда устроены одинаково: ответа нет, и отправитель не знает, сделано ли дело. Поэтому повтор нужно сделать узнаваемым.') };
  }

  protected sceneLabel(run?: Run) {
    const name = this.t('The shop and the delivery service', 'Магазин и служба доставки');
    return run ? name + this.t(`. Couriers sent: ${run.couriers}, the shop knows about ${run.replies}. Requests: ${run.requests}. Houses with no courier: ${run.none}, with two couriers: ${run.two}`,
      `. Выехало курьеров: ${run.couriers}, магазин знает о ${run.replies}. Заявок: ${run.requests}. Домов без курьера: ${run.none}, с двумя курьерами: ${run.two}`) : name;
  }
  protected cells(r: Run) {
    const name = this.w.short(r);
    return `<td>${name[0].toUpperCase() + name.slice(1)}</td><td class="${r.couriers === HOMES ? 'good' : 'bad'}">${r.couriers}</td>
      <td class="${r.none ? 'bad' : 'good'}">${r.none}</td><td class="${r.requests > HOMES ? 'slow' : ''}">${r.requests}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide, w } = this;
    const s = scene.states.filter(x => x.at <= v).at(-1)!;
    const keyed = this.setup.key !== 'none', blind = !!scene.shopView;
    const W = wide ? 700 : 340, H = wide ? 216 : 242, shopW = wide ? 196 : 118, deskW = wide ? 224 : 122;
    const small = wide ? 14 : 12.5, grey = 'var(--sl-color-gray-3)', dx = W - deskW - 1;
    const x1 = shopW + 4, x2 = dx - 3, mx = (x1 + x2) / 2, up = wide ? 84 : 88, down = wide ? 132 : 148;
    const out: string[] = [];
    const box = (x: number, width: number, wrong: boolean) => `<rect x="${x}" y="1" width="${width}" height="${H - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="${wrong ? 'var(--bad)' : 'var(--sl-color-gray-4)'}" stroke-width="${wrong ? 2 : 1}"/>`;
    const lines = (c: number, y: number, text: string, fill = grey, weight = 500) => text.split('|').map((part, i) => label(c, y + i * 15, part, small, fill, weight, 'middle')).join('');
    const fit = (en: string, ru: string) => wide ? this.t(en, ru).replace('|', ' ') : this.t(en, ru);

    const sc = 1 + shopW / 2, dc = dx + deskW / 2, numberY = wide ? 109 : 114, labelY = wide ? 72 : 61;
    out.push(box(1, shopW, blind), label(sc, 23, this.t('Shop', 'Магазин'), wide ? 15 : 13, undefined, 650, 'middle'),
      blind ? '' : label(sc, wide ? 43 : 38, s.house && s.shop ? wide ? `${w.house(s.house)}: ${s.shop}` : s.shop : s.shop, wide ? 14 : 12.5, s.shop === w.silent ? 'var(--bad)' : undefined, 500, 'middle'),
      lines(sc, labelY, fit('Couriers it|knows about', 'Знает|о курьерах')), label(sc, numberY, String(s.known.length), 38, undefined, 700, 'middle'));
    if (blind) out.push(...scene.shopView!.map((line, i) => label(sc, (wide ? 144 : 146) + i * (wide ? 24 : 22), line, small, 'var(--bad)', 600, 'middle')));
    else if (s.unanswered) out.push(lines(sc, wide ? 131 : 133, fit(`no reply:|${s.unanswered} ${s.unanswered === 1 ? 'order' : 'orders'}`, `без ответа:|${plural(s.unanswered, 'заказ', 'заказа', 'заказов')}`), 'var(--bad)', 600));

    const wrong = s.missed.length > 0;
    out.push(`<g opacity="${blind ? .22 : 1}">`, box(dx, deskW, wrong && !blind), label(dc, 23, this.t('Delivery service', 'Служба доставки'), wide ? 15 : 12.5, undefined, 650, 'middle'),
      label(dc, wide ? 43 : 38, s.desk, wide ? 14 : 12.5, undefined, 500, 'middle'),
      lines(dc, labelY, fit('Couriers|sent', 'Выехало|курьеров')), label(dc, numberY, String(s.couriers), 38, wrong ? 'var(--bad)' : undefined, 700, 'middle'));
    if (wrong) out.push(lines(dc, wide ? 131 : 133, fit(`unknown to|the shop: ${s.missed.length}`, `неизвестно|магазину: ${s.missed.length}`), 'var(--bad)', 600));
    const listY = wide ? 154 : 170, cols = wide ? 6 : 4, cw = (deskW - 8) / cols, rh = wide ? 17 : 16;
    if (!keyed) out.push(lines(dc, listY + 12, this.t(wide ? 'The requests have|no numbers' : 'No numbers in|the requests', wide ? 'Номеров|в заявках нет' : 'Номеров|в заявках нет')));
    else {
      out.push(label(dc, listY, (wide ? this.t('Numbers on the list: ', 'Номеров в списке: ') : this.t('On the list: ', 'В списке: ')) + s.numbers.length, wide ? 13.5 : 12.5, grey, 500, 'middle'));
      s.numbers.forEach((n, i) => {
        const x = dx + 4 + cw * (i % cols + .5), y = listY + rh * (Math.floor(i / cols) + 1), hit = n === s.key;
        if (hit) out.push(`<rect x="${x - cw / 2 + 1}" y="${y - 12.5}" width="${cw - 2}" height="16" rx="4" fill="none" stroke="var(--ask)" stroke-width="1.5"/>`);
        out.push(label(x, y, n, wide ? 13 : 12.5, hit ? 'var(--ask)' : undefined, hit ? 700 : 500, 'middle'));
      });
    }
    out.push('</g>');

    out.push(`<g opacity="${blind ? .22 : 1}">`);
    for (const [y, right] of [[up, true], [down, false]] as const) {
      const [tip, back] = right ? [x2, -7] : [x1, 7];
      out.push(`<path d="M${x1} ${y}H${x2}M${tip + back} ${y - 5}L${tip} ${y}L${tip + back} ${y + 5}" fill="none" stroke="var(--sl-color-gray-4)" stroke-width="1.5"/>`);
    }
    const tally = (y: number, name: string, lost: string, n: number) => n
      ? wide ? `<text x="${mx}" y="${y}" font-size="14" text-anchor="middle" fill="${grey}">${name}, <tspan fill="var(--bad)" font-weight="600">${lost}</tspan></text>`
        : label(mx, y - 8, name, 12.5, grey, 500, 'middle') + label(mx, y + 7, lost, 12.5, 'var(--bad)', 600, 'middle') : label(mx, y, name, small, grey, 500, 'middle');
    out.push(tally(wide ? 50 : 48, this.t(`Requests: ${s.requests}`, `Заявок: ${s.requests}`), this.t(`lost: ${s.lostRequests}`, `потерялось: ${s.lostRequests}`), s.lostRequests),
      tally(wide ? 174 : 196, this.t(`Replies: ${s.replies}`, `Ответов: ${s.replies}`), this.t(`lost: ${s.lostReplies}`, `потерялось: ${s.lostReplies}`), s.lostReplies), '</g>');

    for (const m of scene.messages) {
      if (v < m.a || v > m.end) continue;
      const gone = m.lost && v >= m.b;
      const text = gone ? m.out ? this.t('✕ request|lost', '✕ заявка|потерялась') : this.t('✕ reply|lost', '✕ ответ|потерялся') : m.label.join('|');
      const parts = wide ? [text.replace('|', gone || !m.out ? ' ' : ', ')] : gone ? text.split('|') : [m.short];
      const size = wide ? 14 : 12.5, h = parts.length > 1 ? 36 : 26, width = Math.max(26, Math.max(...parts.map(p => p.length)) * size * .56 + 14);
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const from = m.out ? x1 + width / 2 : x2 - width / 2, to = m.lost ? mx : m.out ? x2 - width / 2 - 3 : x1 + width / 2 + 3;
      const x = from + (to - from) * ease, y = m.out ? up : down, colour = gone ? 'var(--bad)' : m.out ? 'var(--ask)' : 'var(--good)';
      out.push(`<rect x="${x - width / 2}" y="${y - h / 2}" width="${width}" height="${h}" rx="${Math.min(13, h / 2)}" fill="${gone ? 'var(--sl-color-black)' : colour}" stroke="${colour}" stroke-width="1.5"${gone ? ' stroke-dasharray="4 3"' : ''}/>`,
        ...parts.map((part, i) => label(x, y + size * .35 + (i - (parts.length - 1) / 2) * 15, part, size, gone ? 'var(--bad)' : 'var(--sl-color-black)', 620, 'middle')));
    }
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = out.join('');

    const one = s.homes.filter(Boolean).length, two = s.homes.filter(n => n > 1).length, none = s.homes.filter((n, i) => !n && s.done[i]).length;
    const text = (wide ? this.t(`Houses with a courier on the way: ${one} of ${HOMES}`, `Домов, куда едет курьер: ${one} из ${HOMES}`) : this.t(`With a courier: ${one} of ${HOMES}`, `С курьером: ${one} из ${HOMES}`))
      + (two ? `. <span class="over">${this.t(wide ? `Two couriers: ${this.homes(two)}` : `Two at ${this.homes(two)}`, `Два курьера: ${this.homes(two)}`)}</span>` : '')
      + (none ? `. <span class="over">${wide ? this.t(`No courier: ${this.homes(none)}`, `Без курьера: ${this.homes(none)}`) : this.t(`No courier:\u00a0${none}`, `Без курьера:\u00a0${none}`)}</span>` : '');
    if (this.$('street').innerHTML !== text) this.$('street').innerHTML = text;
    const look = [wide, s.homes, s.done, scene.focus, s.house].join();
    if (this.look !== look) {
      this.look = look;
      this.$('homes').innerHTML = this.houses(s.homes, s.done, scene.focus ?? (s.house ? [s.house] : []), !!scene.focus);
    }

    const key: [string, string, string, string?][] = [['✓', 'good', this.t('one courier', 'едет один')], ['×2', 'bad', this.t('two couriers', 'едут двое')], ['–', 'bad', this.t('no courier', 'никто не едет'), 'line'], ['', 'ask', this.t('this order', 'этот заказ'), 'line'],
      // Here a repeated request gets a number of its own, so the frame is not about the order.
      ...(this.setup.key === 'attempt' ? [[this.t('#', '№'), 'ask', this.t('number of this request', 'номер этой заявки'), 'line'] as [string, string, string, string]] : [])];
    const html = key.map(([sign, colour, name, line]) => `<span><i class="${line ?? ''}" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;
  }

  private houses(homes: number[], done: boolean[], focus: number[], fade: boolean) {
    const W = this.wide ? 700 : 340, cell = W / HOMES, half = this.wide ? 20 : 12.5, size = this.wide ? 17 : 13;
    return `<svg viewBox="0 0 ${W} 52">${homes.map((n, i) => {
      const c = cell * (i + .5), here = focus.includes(i + 1), none = !n && done[i];
      const colour = n > 1 || none ? 'var(--bad)' : n ? 'var(--good)' : here ? 'var(--ask)' : 'var(--sl-color-gray-4)';
      return `<g opacity="${fade && !here ? .35 : 1}"><path d="M${c - half} 34V15L${c} 2L${c + half} 15V34Z" fill="${n ? colour : 'none'}" stroke="${colour}" stroke-width="${here ? 2.5 : 1.5}" stroke-linejoin="round"${none ? ' stroke-dasharray="4 3"' : ''}/>
        ${label(c, 28, n > 1 ? '×2' : n ? '✓' : none ? '–' : '', size, n ? 'var(--sl-color-black)' : 'var(--bad)', 700, 'middle')}
        ${label(c, 49, String(i + 1), 12.5, here ? undefined : 'var(--sl-color-gray-3)', here ? 700 : 500, 'middle')}</g>`;
    }).join('')}</svg>`;
  }
}
customElements.define('courier-lab', CourierLab);
