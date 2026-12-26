/** The sick server lab: its texts and picture. */
import { PEOPLE, find, lost, path, plural, received, tie, walk, whole, words, type Ill, type Rule, type Run, type Scene, type Setup, type Tone } from './balance';
import { LabShell, label, type Figure } from './shell';

const COLOUR: Record<Tone, string> = { go: 'ask', quick: 'good', waited: 'wait', wrong: 'bad' };
const SIGN: Record<Tone, string> = { go: '', quick: '✓', waited: '…', wrong: '!' };
const SICK = 3, SLOTS = 2;
/** From here on the page says that a person waited. */
const LONG = 300;

class BalanceLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('rule' | 'ill')[] = ['rule', 'ill'];
  protected parse(v: Record<string, string>) { return { rule: v.rule as Rule, ill: v.ill as Ill }; }
  protected find(setup: Setup) { return find(setup); }
  protected t(en: string, ru: string) { return tie(super.t(en, ru)); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return whole(run); }
  protected idle(run: Run) { return { ...whole(run), people: [], messages: [], ill: Infinity, skipped: Infinity }; }
  /** How the dispatcher counts people is the same with and without skipping. */
  protected walk(run: Run) { return walk(run, this.ru, run.rule === 'skip' && this.walked.some(r => r.rule !== 'turn' && r.ill === run.ill)); }
  protected path(setup: Setup, before?: Setup) { return path(setup.rule, this.ru, before?.rule); }

  protected bad(run: Run) { return lost(run) > 0 && run.rule !== 'skip'; }
  /** Without a broken server the last rule has nothing to show. */
  protected solved(run: Run) { return run.rule === 'skip' && run.ill === 'fail'; }
  private name(rule: Rule) { return this.t(`“${this.w.rule[rule]}”`, `«${this.w.rule[rule]}»`); }
  private state(ill: Ill) { return ill === 'slow' ? this.t('slow', 'медленный') : this.t('broken', 'сломанный'); }
  protected option(setting: 'rule' | 'ill', s: Setup) { return setting === 'rule' ? this.name(s.rule) : this.t(`${this.state(s.ill)} server 3`, `${this.state(s.ill)} сервер 3`); }
  protected runName(r: Setup) { return `${this.name(r.rule)} ${r.ill === 'slow' ? this.t('when server 3 is slow', 'при медленном сервере 3') : this.t('when server 3 is broken', 'при сломанном сервере 3')}`; }
  private people(n: number) { return this.t(n === 1 ? '1 person' : `${n} people`, `${n} ${plural(n, 'человек', 'человека', 'человек')}`); }

  protected get start() { return this.w.start; }
  protected running() { return this.t('Shown 3× slower. Watch where people go and what happens to them at server 3.', 'Замедлено в 3 раза. Следите, куда идут люди и что с ними на сервере 3.'); }
  protected hurrying() { return { title: this.t('Nobody new is coming', 'Новых людей больше нет'), text: this.t('The last ones are still waiting for their page, so we sped this up.', 'Последние ещё ждут свою страницу. Показываем быстрее.') }; }
  protected question() { return this.t('How many people will go to server 3, and how many will leave without the page?', 'Сколько людей уйдёт к серверу 3 и сколько останется без страницы?'); }
  protected resultTitle(run: Run) {
    const n = lost(run);
    if (run.late) return this.t(`${n} people never got the page`, `${this.people(n)} не ${plural(n, 'дождался', 'дождались', 'дождались')} страницы`);
    if (n) return this.t(`${n} people got an error`, `${this.people(n)} ${plural(n, 'получил', 'получили', 'получили')} ошибку`);
    return this.t(`Everyone got the page, but ${run.waited} waited longer than ${this.seconds(LONG)}`, `Страницу получили все, но ${this.people(run.waited)} ${plural(run.waited, 'ждал', 'ждали', 'ждали')} дольше ${this.seconds(LONG)}`);
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected outcome(run: Run) {
    const sent = this.t(`Server 3 got ${run.sick} people out of ${PEOPLE}${run.ill === 'fail' && run.rule !== 'turn' ? `, and only the first ${run.sick - run.errors} got the page` : ''}.`, `Серверу 3 ${plural(run.sick, 'достался', 'достались', 'досталось')} ${this.people(run.sick)} из ${PEOPLE}${run.ill === 'fail' && run.rule !== 'turn' ? `, страницу получили только первые ${run.sick - run.errors}` : ''}.`);
    return `${sent} ${this.why(run, this.t('It', 'Он'))}`;
  }

  /** What happened in this run, without comparing it with another one. */
  private why(run: Run, it = this.t('Server 3', 'Сервер 3')) {
    if (run.rule === 'turn') return run.ill === 'slow'
      ? this.t(`${it} gets every third person but answers five times slower than usual and cannot keep up.`, `${it} получает каждого третьего, но отвечает в пять раз медленнее обычного и не успевает.`)
      : this.t(`${it} gets every third person. The first ${run.sick - lost(run)} got the page before it broke, and all the others got an error.`, `${it} получает каждого третьего. Первые ${run.sick - lost(run)} успели до поломки, а все остальные увидели ошибку.`);
    if (run.ill === 'slow') return run.rule === 'fewest'
      ? this.t('People pile up at the slow server, so the dispatcher sends new ones there less often.', 'У медленного сервера люди скапливаются, и диспетчер реже отправляет туда новых.')
      : this.t('People pile up at the slow server, so the dispatcher sends new ones there less often. But it does not skip server 3: a slow answer is not an error.', 'У медленного сервера люди скапливаются, и диспетчер реже отправляет туда новых. Но не исключает его: медленный ответ — не ошибка.');
    return run.rule === 'fewest'
      ? this.t(`${it} lets people go at once with an error, so it almost always looks free, and the dispatcher keeps sending more.`, `${it} сразу отпускает людей с ошибкой, почти всегда выглядит свободным, и диспетчер шлёт ещё.`)
      : this.t('After five errors in a row the dispatcher stopped sending people to the broken server.', 'После пяти ошибок подряд диспетчер перестал отправлять людей к сломанному серверу.');
  }

  protected figures(prev: Run, run: Run): Figure[] {
    return [[this.t('Left without the page', 'Без страницы'), lost(prev), lost(run)], [this.t('Sent to server 3', 'Отправлены к серверу 3'), prev.sick, run.sick],
      [this.t('Longest wait', 'Самое долгое ожидание'), this.seconds(prev.longest), this.seconds(run.longest)]];
  }

  /** Why the numbers differ from the earlier run. */
  protected reason(prev: Run, run: Run) {
    if (prev.rule !== run.rule && prev.ill !== run.ill) return this.why(run);
    if (prev.rule === run.rule) {
      const broke = run.ill === 'fail';
      if (run.rule === 'turn') return broke
        ? this.t('Server 3 still gets every third person. But now nobody waits there: once it breaks, the error comes right away.', 'К серверу 3 по-прежнему идёт каждый третий. Но теперь там никто не ждёт: ошибку выдают сразу.')
        : this.t('Server 3 still gets every third person. Now it does answer, but slowly: some people get the page, the rest wait for 2 s and leave.', 'К серверу 3 по-прежнему идёт каждый третий. Теперь он отвечает, но медленно: кто-то дожидается, остальные через 2 с уходят ни с чем.');
      if (run.rule === 'fewest') return broke
        ? this.t('People pile up at a slow server, and it looks busy. A broken one lets them go at once and looks free.', 'У медленного сервера люди скапливаются, и он выглядит занятым. Сломанный отпускает их сразу и выглядит свободным.')
        : this.t('The broken server let people go at once and looked free. At the slow one they pile up, and the dispatcher sends fewer people there.', 'Сломанный сервер отпускал людей сразу и выглядел свободным. У медленного они скапливаются, и диспетчер шлёт туда меньше людей.');
      return broke ? this.t(`Now server 3 returns errors, and after five in a row the dispatcher skips it. Without this rule there would be ${find({ rule: 'fewest', ill: 'fail' }).errors} errors instead of ${run.errors}.`, `Теперь сервер 3 выдаёт ошибки, и после пятой подряд диспетчер его исключает. Без этого правила было бы ${find({ rule: 'fewest', ill: 'fail' }).errors} ошибок вместо ${run.errors}.`)
        : this.t('Slow answers are not errors, so the dispatcher does not skip server 3. It only sends fewer people there than to the others.', 'Медленный ответ — не ошибка, поэтому сервер 3 не исключают. Просто людей туда идёт меньше, чем к другим.');
    }
    if (run.ill === 'slow') {
      if (run.rule === 'turn') return this.t('The dispatcher no longer looks at how many people are waiting. Every third person goes to the slow server, and the queue there only grows.', 'Диспетчер больше не смотрит, сколько людей где ждёт. К медленному идёт каждый третий, и очередь там только растёт.');
      if (prev.rule === 'turn') return this.why(run);
      return run.rule === 'skip' ? this.t('Skipping changed nothing: server 3 is slow, but it returns no errors, and the dispatcher skips a server only because of errors.', 'Новое правило ничего не изменило: сервер 3 медленный, но ошибок не выдаёт, а диспетчер исключает сервер только из-за ошибок.')
        : this.t('Without skipping it is the same: a slow server returns no errors, so there was no reason to skip it.', 'Без этого правила то же самое: медленный сервер ошибок не выдаёт, и исключать его было незачем.');
    }
    if (run.rule === 'turn') return prev.rule === 'fewest'
      ? this.t('Fewer errors, but only because the dispatcher no longer looks for a free server. It still does nothing about the errors.', 'Ошибок меньше, но лишь потому, что диспетчер больше не ищет, где свободно. На ошибки он по-прежнему не реагирует.')
      : this.t('The dispatcher no longer counts errors, and every third person goes to the broken server.', 'Диспетчер больше не считает ошибки, и на сломанный сервер идёт каждый третий.');
    if (run.rule === 'fewest') return prev.rule === 'turn'
      ? this.t('It got worse. A broken server lets people go at once, so it almost always looks free, and the dispatcher sends even more people there.', 'Стало хуже. Сломанный сервер сразу отпускает людей, почти всегда выглядит свободным, и диспетчер шлёт туда ещё больше.')
      : this.t('The dispatcher no longer counts errors. The broken server almost always looks free and gets more people than the other two together.', 'Диспетчер больше не считает ошибки. Сломанный сервер почти всегда выглядит свободным и получает больше людей, чем два других вместе.');
    return this.t('After five errors in a row the dispatcher stopped sending people to server 3. The other two do the work of three, so the wait there is longer.', 'После пяти ошибок подряд диспетчер перестал слать людей к серверу 3. Два других работают за троих, и ждать приходится дольше.');
  }

  protected conclusion(run: Run) {
    const title = this.bad(run) ? this.t('Why it happened', 'Почему так вышло') : run.ill === 'slow' ? this.t('Everyone got the page, but server 3 is still slow', 'Страницу получили все, но сервер 3 всё ещё медленный')
      : this.t('Few errors, but not zero', 'Ошибок мало, но не ноль');
    return { title, text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    if (run.rule === 'turn') return run.ill === 'slow'
      ? this.t(`Taking turns is fair, but the dispatcher does not see that server 3 has fallen behind. And a typical page still took ${this.seconds(run.median)}, so the usual numbers show no trouble.`,
        `По очереди — это честно, но диспетчер не видит, что сервер 3 отстал. А большинство страниц по-прежнему открывались за ${this.seconds(run.median)}, и по ним беду не заметишь.`)
      : this.t('Taking turns is fair, but the dispatcher does not look at what people get. So every third person goes to the broken server.', 'По очереди — это честно, но диспетчер не смотрит, что люди получают. Поэтому каждый третий идёт на сломанный сервер.');
    if (run.ill === 'slow') return run.rule === 'fewest'
      ? this.t(`A slow server gives itself away: people pile up there. But it did not get any faster, and some people waited for up to ${this.seconds(run.longest)}.`, `Медленный сервер выдаёт себя сам: у него скапливаются люди. Но быстрее он не стал, и кто-то ждал до ${this.seconds(run.longest)}.`)
      : this.t(`The dispatcher skips a server only because of errors. Server 3 is slow but works, so people still go there and wait for up to ${this.seconds(run.longest)}.`, `Диспетчер исключает сервер только из-за ошибок. Сервер 3 медленный, но работает, поэтому люди туда попадают и ждут до ${this.seconds(run.longest)}.`);
    return run.rule === 'fewest' ? this.t('A server can look free because it is failing. This one is empty because everyone leaves it at once with an error.', 'Мало людей — ещё не значит, что там работают. Здесь пусто, потому что все сразу уходят с ошибкой.')
      : this.t(`The first ${run.errors} people sent to the broken server still got an error: that is how the dispatcher found out. And with two servers instead of three someone waited ${this.seconds(run.longest)}. If one more breaks, the last one will not keep up.`,
        `Первые ${this.people(run.errors)}, которых послали к сломанному серверу, всё равно получили ошибку: по ним диспетчер и узнал о поломке. А на двух серверах вместо трёх кто-то ждал ${this.seconds(run.longest)}. Сломается ещё один — последний не справится.`);
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private advice(run: Run) {
    const tried = (rule: Rule, ill = run.ill) => this.tried({ rule, ill });
    if (run.rule === 'turn') return tried('fewest') ? tried('skip') ? this.other(run) : this.t(` Now try ${this.name('skip')}.`, ` Теперь попробуйте ${this.name('skip')}.`)
      : this.t(' Now change where the next person goes. What could help?', ' Теперь измените, куда отправлять следующего. Что поможет?');
    if (run.ill === 'slow') return tried(run.rule, 'fail') ? this.missing() : this.t(' What if server 3 breaks completely? Change the second setting.', ' А если сервер 3 сломается совсем? Измените вторую настройку.');
    if (run.rule === 'fewest' && !tried('skip')) return this.t(` Now try ${this.name('skip')}.`, ` Теперь попробуйте ${this.name('skip')}.`);
    return this.missing();
  }
  private other(run: Run) { return this.tried({ rule: run.rule, ill: run.ill === 'slow' ? 'fail' : 'slow' }) ? this.missing() : this.t(` To compare, make server 3 ${run.ill === 'slow' ? 'broken' : 'slow'}.`, ` Для сравнения сделайте сервер 3 ${run.ill === 'slow' ? 'сломанным' : 'медленным'}.`); }
  /** The first run the reader has not seen yet, close to the current one if possible. */
  private get unseen(): Setup | undefined {
    const all = (['turn', 'fewest', 'skip'] as const).flatMap(rule => (['fail', 'slow'] as const).map(ill => ({ rule, ill }))).filter(s => !this.tried(s));
    return all.find(s => s.ill === this.last!.ill) ?? all.find(s => s.rule === this.last!.rule) ?? all[0];
  }
  private missing() {
    const next = this.unseen;
    return next ? this.t(` To compare, try ${this.runName(next)}.`, ` Для сравнения попробуйте ${this.runName(next)}.`) : '';
  }
  /** The settings the conclusion talks about. */
  protected suggest(run: Run) {
    const tried = (rule: Rule, ill = run.ill) => this.tried({ rule, ill }), opposite = run.ill === 'slow' ? 'fail' : 'slow';
    if (run.rule === 'turn' && !(tried('fewest') && tried('skip'))) return ['rule'];
    if (run.rule === 'turn' && !tried('turn', opposite)) return ['ill'];
    if (run.rule !== 'turn' && run.ill === 'slow' && !tried(run.rule, 'fail')) return ['ill'];
    if (run.rule === 'fewest' && run.ill === 'fail' && !tried('skip')) return ['rule'];
    const next = this.unseen;
    return next ? this.settings.filter(n => next[n] !== run[n]) : [];
  }
  protected note(run?: Run) {
    return run?.rule === 'fewest' && run.ill === 'fail' ? ' ' + this.t('In this run the number of errors depends on milliseconds: in 12 repeats it ranged from 82 to 86.', 'В этом запуске число ошибок зависит от миллисекунд: в 12 повторах выходило от 82 до 86.') : '';
  }

  protected reply(choice: string) {
    return { right: choice === 'errors', html: {
      turn: this.t('<b>Not quite.</b> Fewer people will go there, but every fourth one still will, and will leave with nothing.', '<b>Не совсем.</b> Туда пойдёт меньше людей, но всё равно каждый четвёртый, и уйдёт он ни с чем.'),
      errors: this.t('<b>Yes.</b> The error count shows what the short queue hides. The cost: the first few people still get an error, and the queues at the other checkouts get longer.', '<b>Верно.</b> Счёт ошибок показывает то, что скрывает короткая очередь. Цена: первые несколько человек всё же получат ошибку, а у других касс очереди вырастут.'),
      fast: this.t('<b>Not quite.</b> The broken checkout lets people go faster than any other, so even more of them will be sent there.', '<b>Не совсем.</b> Сломанная касса отпускает людей быстрее всех, и туда отправят ещё больше.'),
    }[choice]! + ' ' + this.t('The lesson is the same: a short queue does not mean the work is getting done.', 'Вывод тот же: короткая очередь не значит, что там работают.') };
  }

  protected sceneLabel(run?: Run) {
    return run ? this.t(`The dispatcher and three servers. People sent to each server over the whole run: ${[1, 2, 3].map(s => received(run, s)).join(', ')}. Left without the page: ${lost(run)}`,
      `Диспетчер и три сервера. Сколько людей пришло на каждый за весь прогон: ${[1, 2, 3].map(s => received(run, s)).join(', ')}. Остались без страницы: ${lost(run)}`)
      : this.t('The dispatcher and three servers', 'Диспетчер и три сервера');
  }
  protected cells(r: Run) {
    return `<td>${this.w.rule[r.rule]} · ${this.t(`server 3 is ${this.state(r.ill)}`, `сервер 3 ${this.state(r.ill)}`)}</td><td class="${lost(r) ? 'bad' : 'good'}">${lost(r)}</td>
      <td class="${r.sick > PEOPLE / 3 ? 'bad' : ''}">${r.sick}</td><td class="${r.longest > LONG ? 'slow' : ''}">${this.seconds(r.longest)}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide, setup: { rule, ill } } = this;
    const gray = 'var(--sl-color-gray-3)', small = wide ? 14 : 12.5;
    const W = wide ? 700 : 340, left = wide ? 172 : 80, right = wide ? 384 : 206, x2 = W - right;
    const gap = wide ? 10 : 6, boxH = wide ? 84 : 67, H = 3 * boxH + 2 * gap, top = (s: number) => (s - 1) * (boxH + gap), mid = (s: number) => top(s) + boxH / 2;
    const out: string[] = [], now = scene.clock(v);
    const here = scene.people.filter(p => p.send <= v), sick = scene.ill <= v, skipped = scene.skipped <= v;

    for (let s = 1; s <= 3; s++) out.push(`<line x1="${left}" y1="${mid(s)}" x2="${x2}" y2="${mid(s)}" stroke="var(--sl-color-gray-${s === SICK && skipped ? 5 : 4})" stroke-width="1.5" ${s === SICK && skipped ? 'stroke-dasharray="3 6"' : ''}/>`);

    out.push(`<rect x="1" y="1" width="${left - 1}" height="${H - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--sl-color-gray-4)"/>`,
      label(wide ? 13 : 7, wide ? 24 : 19, this.t('Dispatcher', 'Диспетчер'), wide ? 15 : 13, undefined, 650));
    // In a step the pointer stays with the person who is on the way: the text is about that turn, not the one after it.
    const going = this.step >= 0 ? scene.messages.findLast(m => m.out && m.a <= v) : undefined;
    const nx = left - (wide ? 14 : 10), next = going?.server ?? here.length % 3 + 1;
    for (let s = 1; s <= 3; s++) {
      const y = mid(s) + (wide ? 8 : 9);
      if (s === SICK && skipped) out.push(wide ? label(nx, y - 1, this.t('✕ skip', '✕ не шлём'), small, 'var(--bad)', 650, 'end') : label(nx, y - 2, this.t('✕ skip', '✕ стоп'), small, 'var(--bad)', 650, 'end'));
      else if (rule === 'turn') {
        if (s === next && here.length < PEOPLE) out.push(label(nx, y - 2, going ? this.t('here →', 'сюда →') : wide ? this.t('next →', 'следующий →') : this.t('next →', 'далее →'), small, 'var(--ask)', 650, 'end'));
      } else {
        // In a step the text gives the count before the choice, so whoever is still on the way is not in it yet.
        const n = here.filter(p => p.server === s && p.known > v && (this.step < 0 || p.at <= v)).length;
        // After the step the count from the text is still there, with the newcomer next to it.
        const more = this.step < 0 ? 0 : scene.messages.filter(m => m.out && m.server === s && m.b <= v).length, sum = more && more < n ? `${n - more} + ${more}` : String(n);
        out.push(label(nx, y + (!wide && s === 1 && sum.length > 2 ? 13 : 0), sum, wide ? 24 : sum.length > 5 ? 18 : 22, undefined, 680, 'end'));
        if (wide) out.push(label(nx - (sum.length > 5 ? 82 : sum.length > 2 ? 68 : 32), y - 1, this.t('people there', 'людей там'), 13.5, gray, 500, 'end'));
      }
    }
    if (rule !== 'turn' && !wide) out.push(label(7, 34, this.t('people:', 'людей:'), 12.5, gray));

    for (let s = 1; s <= 3; s++) {
      const x = x2, y = top(s), pad = wide ? 14 : 9, mine = here.filter(p => p.server === s), bad = s === SICK && sick;
      const inside = mine.filter(p => p.at <= v && p.leave > v), line = inside.filter(p => p.start > v);
      const busy = mine.filter(p => p.start <= v && p.free > v), gone = mine.filter(p => p.back <= v && (p.kind === 'late' || p.kind === 'error')).length;
      const tint = `var(--${ill === 'fail' ? 'bad' : 'wait'})`;
      out.push(`<rect x="${x}" y="${y + 1}" width="${right - 1}" height="${boxH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="${bad ? tint : 'var(--sl-color-gray-4)'}" stroke-width="${bad ? 2 : 1}"/>`,
        label(x + pad, y + (wide ? 23 : 18), this.t(`Server ${s}`, `Сервер ${s}`), wide ? 15 : 13, undefined, 650),
        label(x + pad + (wide ? 74 : 62), y + (wide ? 23 : 18), bad ? ill === 'fail' ? this.t('! broken', '! сломан') : this.t('! slow', '! медленный') : this.t('✓ healthy', '✓ работает'), small, bad ? tint : 'var(--good)', 620),
        label(x + right - pad, y + (wide ? 44 : 40), String(mine.filter(p => p.at <= v).length), wide ? 34 : 27, bad ? tint : undefined, 700, 'end'),
        label(x + right - pad, y + (wide ? 63 : 56), this.t('arrived', 'пришло'), wide ? 13.5 : 12.5, gray, 500, 'end'));

      const cell = wide ? 16 : 14, step = wide ? 11.5 : 7.8, r = wide ? 4.6 : 3.3;
      const sx = wide ? x + pad + 74 : x + pad, sy = y + (wide ? 33 : 26), lx = wide ? sx + 4 : sx + 2 * cell + 10, ly = wide ? y + 60 : y + 30;
      const late = (p: { came: number }) => now - p.came > LONG;
      if (wide) out.push(label(x + pad, sy + 12, this.t('serving', 'в работе'), 13.5, gray), label(x + pad, y + 70, this.t('queue', 'в очереди'), 13.5, gray));
      for (let i = 0; i < SLOTS; i++) {
        const p = busy[i], useless = p && p.leave <= v, colour = p ? useless ? 'var(--bad)' : late(p) ? 'var(--wait)' : 'var(--ask)' : 'var(--sl-color-gray-4)';
        const cx = sx + i * cell;
        out.push(`<rect x="${cx}" y="${sy}" width="${cell - 2}" height="${cell - 2}" rx="3" fill="${p && !useless ? colour : 'none'}" stroke="${colour}"/>`);
        if (useless) out.push(`<path d="M${cx + 3} ${sy + 3}l${cell - 8} ${cell - 8}m0 ${8 - cell}l${8 - cell} ${cell - 8}" stroke="var(--bad)" stroke-width="1.5"/>`);
      }
      const across = wide ? 18 : 14;
      line.forEach((p, i) => out.push(`<circle cx="${lx + i % across * step}" cy="${ly + Math.floor(i / across) * (step + .5)}" r="${r}" fill="${late(p) ? 'var(--wait)' : 'var(--ask)'}"/>`));
      if (gone) out.push(label(wide ? sx + 2 * cell + 16 : x + pad, wide ? y + 45 : y + boxH - 7, ill === 'fail' ? this.t(`${mine.filter(p => p.back <= v).length - gone} served, ${gone} ${gone === 1 ? 'error' : 'errors'}`, `${mine.filter(p => p.back <= v).length - gone} успели, ошибок: ${gone}`) : this.t(`timed out: ${gone}`, `не дождались: ${gone}`), small, 'var(--bad)', 650));
    }

    for (const m of scene.messages) {
      if (v < m.a || v > m.end) continue;
      const p = m.b > m.a ? Math.min(1, (v - m.a) / (m.b - m.a)) : 1, ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const colour = `var(--${COLOUR[m.tone]})`, big = !!m.label, y = mid(m.server) + (big ? 0 : m.out ? -7 : 7);
      const text = wide ? m.label : undefined, size = 14, w = text ? text.length * size * .58 + 18 : big ? 22 : 15;
      const a = left + w / 2 + 3, b = x2 - w / 2 - 3, k = m.still ? 0 : m.out ? ease : 1 - ease, x = a + (b - a) * k;
      if (text) out.push(`<rect x="${x - w / 2}" y="${y - 13}" width="${w}" height="26" rx="13" fill="${colour}"/>`, label(x, y + 5, text, size, 'var(--sl-color-black)', 620, 'middle'));
      else {
        const r = big ? 11 : m.tone === 'go' ? 5.5 : 7.5;
        out.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${colour}"/>`);
        if (SIGN[m.tone]) out.push(label(x, y + (big ? 5 : 4), SIGN[m.tone], big ? 14 : 12, 'var(--sl-color-black)', 750, 'middle'));
      }
    }

    const longest = Math.max(0, ...here.map(p => p.known <= v ? p.took : Math.min(p.took, now - p.came)));
    out.push(label(2, H + 21, this.t(`${this.seconds(now)} from the start`, `Прошло ${this.seconds(now)}`), small, gray),
      label(W - 2, H + 21, this.step >= 0 ? this.t(`Longest wait so far: ${this.seconds(longest)}`, `Пока ждали не дольше ${this.seconds(longest)}`) : this.t(`Longest wait: ${this.seconds(longest)}`, `Дольше всех ждали: ${this.seconds(longest)}`), small, gray, 500, 'end'));
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + 28}`);
    svg.innerHTML = out.join('');

    const key: [string, string, string, string?][] = [...(wide ? [['', 'ask', this.t('a person', 'человек'), 'dot']] : [['', 'ask', this.t('being served', 'в работе'), 'box'], ['', 'ask', this.t('on the way or in the queue', 'в пути или в очереди'), 'dot']]) as [string, string, string, string][], ['', 'wait', this.t('waiting for over 0.3 s', 'ждёт дольше 0,3 с'), 'dot'],
      ['', 'ask', wide ? this.t('no page yet', 'пока без ответа') : this.t('no page yet', 'пока ждут'), 'dash']];
    if (wide) key.push(['✓', 'good', this.t('got the page', 'получил страницу')]);
    if (wide) key.push(['!', 'bad', this.t('no page', 'без страницы')]);
    if (rule === 'turn' && ill === 'slow') key.push(['✕', 'bad', wide ? this.t('work for someone who left', 'работа для того, кто ушёл') : this.t('left', 'ушёл'), 'line']);
    const html = key.map(([sign, colour, name, line]) => `<span><i class="${line ?? ''}" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;

    const count = (...kinds: string[]) => here.filter(p => p.back <= v && kinds.includes(p.kind)).length;
    const groups = { now: count('quick'), waited: count('waited'), wrong: count('late', 'error'), wait: here.filter(p => p.back > v).length };
    for (const [name, n] of Object.entries(groups)) {
      this.querySelector<HTMLElement>(`[data-bar] .${name}`)!.style.width = `${100 * n / PEOPLE}%`;
      const number = this.querySelector<HTMLElement>(`[data-counts] .${name}`);
      if (number) { number.querySelector('b')!.textContent = String(n); number.classList.toggle('zero', !n); this.agree(number, n); }
    }
    this.$('came').textContent = this.t(`People so far: ${here.length} of ${PEOPLE}`, `Пришло людей: ${here.length} из ${PEOPLE}`);
  }
}
customElements.define('balance-lab', BalanceLab);
