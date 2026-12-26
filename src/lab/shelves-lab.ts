/** The lab about a fifth cache server: its texts and picture. */
import { DB_RATE, HOT, PAGES, PEOPLE, QUEUE, REPEATS, SCALES, SERVER_RATE, WORKERS, busiest, find, path, peak, plural, rush, totals, walk, words, type How, type Kind, type Run, type Scene, type Setup, type What } from './shelves';
import { LabShell, errorCount, label, type Figure } from './shell';

const HOWS: How[] = ['rest', 'one', 'many'];

type Slot = { server: number; col: number; row: number };

class ShelvesLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('how' | 'what')[] = ['how', 'what'];
  protected parse(v: Record<string, string>) { return { how: v.how as How, what: v.what as What }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return rush(run); }
  protected idle(run: Run) { return { ...rush(run), people: [], jobs: [], messages: [] }; }
  protected walk(run: Run) { return walk(run, this.ru, !this.fromBase(run, 'how') && this.walked.some(r => r.how === run.how && r !== run)); }
  protected path(setup: Setup, before?: Setup) { return path(setup.how, this.ru, before?.how); }

  protected bad(run: Run) { return totals(run).errors > 0; }
  /** A popular page overloads one server whichever way the pages are split, so only this run ends well. */
  protected solved(run: Run) { return !this.bad(run); }
  private name(how: How) { return this.t(`“${this.w.how[how]}”`, `«${this.w.how[how]}»`); }
  private lower(what: What) { const s = this.w.what[what]; return s[0].toLowerCase() + s.slice(1); }
  protected option(setting: 'how' | 'what', s: Setup) { return setting === 'how' ? this.name(s.how) : this.t(`“${this.w.what[s.what]}”`, `«${this.w.what[s.what]}»`); }
  protected runName(r: Setup) { return `${this.name(r.how)}, ${this.lower(r.what)}`; }
  private people(n: number) { return `${n} ${plural(n, 'человек', 'человека', 'человек')}`; }
  private pages(n: number) { return this.t(`${n} ${n === 1 ? 'page' : 'pages'}`, `${n} ${plural(n, 'страница', 'страницы', 'страниц')}`); }
  private requests(n: number) { return `${n} ${plural(n, 'запрос', 'запроса', 'запросов')}`; }

  protected get start() { return this.w.start; }
  protected running() {
    return this.t('Shown about 4× slower. Watch the queues at the servers and at the database.', 'Замедлено примерно в 4 раза. Следите за очередями у серверов и у базы.');
  }
  protected hurrying() {
    return { title: this.t('All copies are in place again', 'Все копии снова на местах'), text: this.t('Nobody needs the database any more, so we sped this up.', 'В базу больше никто не ходит. Показываем быстрее.') };
  }
  protected question() { return this.t('How many pages will change servers, and who will be overloaded?', 'У скольких страниц сменится сервер и кто окажется перегружен?'); }
  protected resultTitle(run: Run) {
    const { errors } = totals(run);
    return errors ? this.t(`${errors} people got an error`, `${this.people(errors)} ${plural(errors, 'получил', 'получили', 'получили')} ошибку`) : this.t('No errors', 'Ошибок нет');
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected note(run?: Run) {
    if (!run || run.spread[0] === run.spread[1]) return '';
    const [from, to] = run.spread, near = to === from + 1;
    return this.t(` We made this run ${REPEATS + 1} times and got ${near ? `${from} or ${to}` : `from ${from} to ${to}`} errors.`, ` Этот прогон мы сделали ${REPEATS + 1} раз, ошибок было ${near ? `${from} или ${to}` : `от ${from} до ${to}`}.`);
  }

  private crowd(run: Run) {
    const { server, share } = totals(run);
    return this.t(`Server ${server} gets ${share} people in 100 and can handle ${SERVER_RATE}.`, `К серверу ${server} идут ${this.people(share)} из 100, а успевает он ${SERVER_RATE}.`);
  }
  protected outcome(run: Run) {
    const { peak, waited, full, refused } = totals(run);
    const moved = this.t(`${run.moved} of ${PAGES} pages changed servers.`, `Сервер сменился у ${run.moved} страниц из ${PAGES}.`);
    if (run.how === 'rest') return run.what === 'all'
      ? `${moved} ${this.t(`The new places are empty, so at the peak the database got ${peak} requests a second. It can handle ${DB_RATE}.`, `Копий на новых местах нет, и на пике в базу шёл ${this.requests(peak)} в секунду, а успевает она ${DB_RATE}.`)}`
      : `${moved} ${this.t(`The database could not keep up and refused ${refused} people. ${full} more were refused by server ${totals(run).server}, where the popular page is.`, `База не справилась и отказала ${refused} людям. Ещё ${full} ${plural(full, 'человеку', 'людям', 'людям')} отказал сервер ${totals(run).server}, где лежит популярная страница.`)}`;
    if (!this.bad(run)) return `${moved} ${this.t(`At the peak the database got ${peak} requests a second and handled them. ${waited} people waited.`, `На пике в базу шло ${this.requests(peak)} в секунду, и она успела. ${waited} ${plural(waited, 'человек подождал', 'человека подождали', 'человек подождали')}.`)}`;
    return `${moved} ${this.t('The database is fine.', 'У базы всё спокойно.')} ${this.t('But server', 'Но к серверу')} ${this.crowd(run).replace(/^(Server|К серверу) /, '')}`;
  }

  protected figures(prev: Run, run: Run): Figure[] {
    const [a, b] = [totals(prev), totals(run)], share = this.t(`${b.share} people in 100`, `${this.people(b.share)} из 100`);
    return [[this.t('Errors', 'Ошибки'), a.errors, b.errors], [this.t('Pages that changed servers', 'Страниц сменило сервер'), prev.moved, run.moved],
      [this.t('Database requests a second, peak', 'Запросов к базе в секунду, пик'), a.peak, b.peak],
      // While no server was overloaded, a few people more or fewer mean nothing and would only look like a price.
      ...(a.full || b.full ? [[this.t('Busiest server', 'Самый занятый сервер'), a.share === b.share ? share : a.share, share] as Figure] : [])];
  }

  protected reason(prev: Run, run: Run) {
    const gone = prev.how !== run.how && prev.what === 'same' && run.what === 'all';
    return (gone ? this.t('There is no popular page any more. ', 'Популярной страницы больше нет. ') : '') + this.cause(prev, run);
  }
  private cause(prev: Run, run: Run) {
    const { how, what } = run, { server, share } = totals(run), held = run.after.filter(s => s === server).length;
    if (prev.how === how) {
      if (what === 'same') return how === 'rest'
        ? this.t(`The database is still overloaded, although it gets fewer requests: the other pages are opened less often. And now server ${server}, with the popular page, cannot keep up either.`, `База по-прежнему перегружена, хотя запросов меньше: остальные страницы открывают реже. А теперь не справляется ещё и сервер ${server} с популярной страницей.`)
        : how === 'one' ? this.t('The pages are split the same way, and the popular one is on the server with the biggest piece.', 'Страницы поделены так же, и популярная лежит как раз на сервере с самым большим куском.')
        : this.t(`The pages are split the same way, but everyone who wants the popular one goes to server ${server}, and it cannot keep up.`, `Страницы поделены так же, но за популярной все идут на сервер ${server}, и он не справляется.`);
      return how === 'rest' ? this.t('People are now spread almost evenly over the servers. But in the first second they open a wider range of pages, so more requests go to the database at once.', 'Теперь люди идут на все серверы примерно поровну. Но за первую секунду они открывают больше разных страниц, и в базу разом идёт больше запросов.')
        : how === 'one' ? this.t(`There is no popular page any more. But server ${server} still has ${held} of the ${PAGES} pages, and in this run ${share} people in 100 went there.`, `Популярной страницы больше нет. Но у сервера ${server} по-прежнему ${held} ${plural(held, 'страница', 'страницы', 'страниц')} из ${PAGES}, и в этом прогоне туда шли ${share} ${plural(share, 'человек', 'человека', 'человек')} из 100.`)
        : this.t('All pages are equally popular now, and the pieces are small, so no server is overloaded.', 'Теперь все страницы открывают одинаково часто, а куски мелкие, и ни один сервер не перегружен.');
    }
    if (how === 'rest') return what === 'all'
      ? this.t('The number of servers changed, and so did the remainders. Most pages now belong to another server, which has no copy of them yet, and the database cannot keep up.', 'Остаток зависит от числа серверов. Оно изменилось, сервер сменился у большинства страниц, и база не справляется.')
      : prev.how === 'one' && prev.what === 'same' ? this.t(`The popular page is no longer on the server with the biggest piece, so there are fewer errors. But now two things are overloaded: server ${server} with that page, and the database, because most pages changed servers.`,
        `Популярная страница ушла с самого большого куска, и ошибок меньше. Но перегружены и сервер ${server} с этой страницей, и база: сервер сменился у большинства страниц.`)
      : this.t(`Now two things are overloaded: the database, because most pages changed servers, and server ${server} with the popular page.`, `Теперь перегружены и база, потому что сервер сменился у большинства страниц, и сервер ${server} с популярной страницей.`);
    if (how === 'one') return what === 'all'
      ? prev.how === 'rest' ? this.t(`The new server took a piece from one server only, so hardly any requests go to the database. But server ${server} has more than half of the pages, and now it is the one that cannot keep up.`, `Новый сервер отрезал кусок только у одного, и запросов в базу почти нет. Но у сервера ${server} больше половины страниц, и теперь не справляется он.`)
        : this.t(`Each server has a single piece, and its size is a matter of chance. Server ${server} got more than half of the pages.`, `Кусок у каждого один, и его размер — дело случая. Серверу ${server} досталось больше половины страниц.`)
      : this.t(`The popular page is on the server with the biggest piece. ${share} people in 100 go there.`, `Популярная страница попала на сервер с самым большим куском. Туда идут ${this.people(share)} из 100.`);
    if (what === 'same' && prev.what === 'all') return prev.how === 'rest'
      ? this.t(`The database keeps up now. But 40 people in 100 open the same page. They all go to server ${server}, and it cannot keep up.`, `База теперь справляется. Но 40 человек из 100 открывают одну страницу. Все они идут на сервер ${server}, и он не успевает.`)
      : this.t(`Nobody has a big piece any more. But now 40 people in 100 open the same page. They all go to server ${server}, and it cannot keep up.`, `Большого куска ни у кого нет. Но теперь 40 человек из 100 открывают одну страницу. Все они идут на сервер ${server}, и он не успевает.`);
    return what === 'all'
      ? prev.how === 'rest' ? this.t('The new server took a little from each of the others. The rest of the copies stayed where they were, so the database keeps up.', 'Новый сервер взял понемногу у каждого. Остальные копии остались на местах, и база справляется.')
        : this.t('More pages changed servers, but the database keeps up. And nobody has a big piece any more.', 'Сервер сменился у большего числа страниц, но база справляется. А большого куска больше нет ни у кого.')
      : prev.how === 'rest' ? this.t(`The database keeps up now. But everyone who wants the popular page still goes to one server, now server ${server}, and it cannot keep up.`, `База теперь справляется. Но за популярной страницей все по-прежнему идут на один сервер, теперь это сервер ${server}, и он не успевает.`)
        : this.t(`Nobody has a big piece any more. But everyone who wants the popular page still goes to one server, now server ${server}, and it cannot keep up.`, `Большого куска ни у кого нет. Но за популярной страницей все по-прежнему идут на один сервер, теперь это сервер ${server}, и он не успевает.`);
  }

  protected conclusion(run: Run) {
    const title = run.what === 'same' ? this.t('No way of splitting pages helps here', 'Как ни дели, страница одна')
      : run.how === 'rest' ? this.t('Why it happened', 'Почему так вышло') : run.how === 'one' ? this.t('Easy on the database, not on people', 'Базе легко, а людям нет') : this.t(`${run.moved} of ${PAGES} pages changed servers, and nobody is overloaded`, `Сервер сменился у ${run.moved} страниц из ${PAGES}, и никто не перегружен`);
    return { title, text: `${this.lesson(run)} ${this.advice(run)}`.trim() };
  }

  private lesson(run: Run) {
    const { server, share, waited } = totals(run);
    if (run.what === 'same') return this.t(`Everyone who wants a page goes to the same server, and 40 people in 100 want this one. What helps is to keep copies of this page on several servers.${run.how === 'rest' ? ' And dividing by the number of servers overloads the database as well.' : run.how === 'one' ? ` Here server ${server} also has the biggest piece.` : ''}`,
      `За одной страницей все идут на один сервер, а нужна она 40 людям из 100. Помогут её копии на нескольких серверах.${run.how === 'rest' ? ' А деление на число серверов перегружает ещё и базу.' : run.how === 'one' ? ` А здесь у сервера ${server} ещё и самый большой кусок.` : ''}`);
    if (run.how === 'rest') return this.t('The rule divides by the number of servers. The number changed, so most pages changed servers, and the database had to build those pages again almost all at once. After 1.5 s, half of the copies are back, the database keeps up again, and the errors stop.',
      'Правило делит на число серверов. Число изменилось, и сервер сменился у большинства страниц. Базе пришлось собирать их заново почти разом. Через полторы секунды собрана половина копий, база снова успевает, и ошибки прекращаются.');
    if (run.how === 'one') return this.t(`The size of a piece is a matter of chance. The fifth server took ${this.pages(run.moved)} and did nothing for server ${server}, which gets ${share} people in 100. This will not go away on its own: the errors go on as long as people come.`,
      `Размер куска — дело случая. Пятый сервер забрал ${this.pages(run.moved)} и ничем не помог серверу ${server}, куда идут ${this.people(share)} из 100. Само это не пройдёт: ошибки идут, пока приходят люди.`);
    return this.t(`The busiest server gets ${share} people in 100 and can handle ${SERVER_RATE}. The cost: the new server starts empty. ${waited} people waited, almost all of them for its first copies.`,
      `К самому занятому серверу идут ${this.people(share)} из 100, а успевает он ${SERVER_RATE}. Цена: новый сервер начинает пустым. ${waited} ${plural(waited, 'человек ждал', 'человека ждали', 'человек ждали')}, почти все — пока он собирал первые копии.`);
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private get untried() { return HOWS.filter(how => !this.tried({ how })); }
  private advice(run: Run) {
    if (run.what === 'same') return this.tried({ how: 'many', what: 'all' }) ? this.untried.length ? this.t(`To compare, try ${this.name(this.untried[0])}.`, `Для сравнения попробуйте ${this.name(this.untried[0])}.`) : ''
      : this.t('Now switch back to “Different pages”.', 'Теперь верните настройку «Разные страницы».');
    if (run.how === 'one' && !this.tried({ how: 'many', what: 'all' })) return this.t(`Now try ${this.name('many')}.`, `Теперь попробуйте ${this.name('many')}.`);
    if (!this.tried({ how: 'many', what: 'all' })) return this.t('Now change how the pages are split. What could help?', 'Теперь измените, как делим страницы. Что поможет?');
    if (this.untried.length) return this.t(`To compare, try ${this.name(this.untried[0])}.`, `Для сравнения попробуйте ${this.name(this.untried[0])}.`);
    return this.tried({ what: 'same' }) ? '' : this.t('Now let 40 people in 100 open the same page.', 'А теперь пусть 40 человек из 100 открывают одну и ту же страницу.');
  }
  /** The settings the conclusion talks about. */
  protected suggest(run: Run) {
    const done = this.tried({ how: 'many', what: 'all' });
    if (run.what === 'same') return done ? this.untried.length ? ['how'] : [] : ['what'];
    if (!done || this.untried.length) return ['how'];
    return this.tried({ what: 'same' }) ? [] : ['what'];
  }

  protected reply(choice: string) {
    return { right: choice === 'share', html: {
      six: this.t('<b>Not quite.</b> The remainder will change for 80 of the 100 possible endings, so almost all the parcels will have to change hands.', '<b>Не совсем.</b> Остаток сменится у 80 из 100 возможных окончаний, и почти все посылки придётся перекладывать.'),
      share: this.t('<b>Yes.</b> Only the parcels that go to the new courier change hands, about one in six. The cost: somebody has to keep the list and make sure that everyone uses the same version.', '<b>Верно.</b> Переложить придётся только то, что достанется новичку, примерно каждую шестую посылку. Цена: список надо хранить и следить, чтобы у всех он был один и тот же.'),
      night: this.t('<b>Not quite.</b> There will be less of a rush, but almost all the parcels will still have to change hands.', '<b>Не совсем.</b> Спешки будет меньше, но перекладывать всё равно придётся почти всё.'),
    }[choice]! + ' ' + this.t('The warning sign is always the same: the rule contains the number of servers or couriers, and when it changes, almost everything has to move.', 'Примета этой ошибки везде одна: в правило входит число серверов или курьеров, и когда оно меняется, переезжает почти всё.') };
  }

  protected sceneLabel(run?: Run) {
    const names = this.t('Five cache servers with copies of pages and the database', 'Пять серверов с копиями страниц и база данных');
    if (!run) return names;
    const { peak, errors, share, server } = totals(run);
    return `${names}. ${this.t(`Pages that changed servers: ${run.moved}, peak at the database: ${peak} requests a second, server ${server} gets ${share} people in 100, errors: ${errors}`, `Страниц сменило сервер: ${run.moved}, пик в базе: ${this.requests(peak)} в секунду, к серверу ${server} идут ${this.people(share)} из 100, ошибок: ${errors}`)}`;
  }
  protected cells(r: Run) {
    const { peak, share, errors } = totals(r);
    return `<td>${this.w.how[r.how]}, ${this.lower(r.what)}</td><td class="${r.moved > PAGES / 2 ? 'slow' : ''}">${r.moved}</td><td class="${peak > DB_RATE ? 'bad' : ''}">${peak}</td>
      <td class="${share > SERVER_RATE ? 'bad' : ''}">${share}</td><td class="${errors ? 'bad' : 'good'}">${errors}</td>`;
  }

  /** Where every page stands on the shelf of its server: large ones first, then those that stay, then those that move. */
  private slots(owners: number[], run: Run, big: number[], cols: number, side: number, fresh?: Slot[]) {
    const slots: Slot[] = [];
    for (let server = 1; server <= 5; server++) {
      const own = owners.map((s, i) => s === server ? i + 1 : 0).filter(Boolean), large = big.filter(p => own.includes(p));
      const moves = (p: number) => +(run.before[p - 1] !== run.after[p - 1]);
      large.forEach((p, i) => { slots[p] = { server, col: i * side, row: 0 }; });
      let col = large.length * side, row = 0;
      for (const p of own.filter(p => !large.includes(p)).sort((a, b) => moves(a) - moves(b) || a - b)) {
        if (col === cols) { row++; col = row < side ? large.length * side : 0; }
        slots[p] = { server, col: col++, row };
      }
      // The pages this server gets stand after the copies that stay on it, old ones included.
      if (!fresh) continue;
      const got = run.after.map((s, i) => s === server && run.before[i] !== server ? i + 1 : 0).filter(Boolean), huge = own.length ? undefined : got.find(p => big.includes(p));
      if (huge) { fresh[huge] = { server, col: 0, row: 0 }; col = side; }
      for (const p of got) if (p !== huge) {
        if (col >= cols) { row++; col = row < side ? (large.length + +!!huge) * side : 0; }
        fresh[p] = { server, col: col++, row };
      }
    }
    return slots;
  }

  protected draw() {
    const { scene, at: v, wide, setup } = this, run = this.find(setup);
    const gray = 'var(--sl-color-gray-3)', small = wide ? 14 : 12.5;
    const W = wide ? 700 : 340, left = wide ? 412 : 194, right = wide ? 184 : 108, x2 = W - right;
    const cols = wide ? 32 : 24, side = wide ? 2 : 3, pad = wide ? 10 : 7, pitch = (left - 2 * pad) / cols;
    const top = wide ? 25 : 19, boxH = top + (wide ? 2 : 3) * pitch + (wide ? 6 : 4), gap = wide ? 5 : 4, H = 5 * boxH + 4 * gap;
    const shelf = (s: number) => (s - 1) * (boxH + gap);
    const out: string[] = [];

    const here = scene.people.filter(p => p.come <= v), joined = v >= scene.join;
    const jobs = scene.jobs.filter(j => j.at <= v), working = jobs.filter(j => j.start <= v && j.done > v).length, queued = jobs.filter(j => !j.refused && j.start > v).length;
    const turned = jobs.filter(j => j.refused).length, most = peak(jobs.map(j => j.came));
    const dim = (s: number) => scene.focus && !scene.focus.includes(s) ? .35 : 1;

    // A dashed line shows who waits for the database.
    for (let s = 1; s <= 5; s++) if (scene.jobs.some(j => j.server === s && j.at <= v && !j.refused && j.done > v))
      out.push(`<line x1="${left}" y1="${shelf(s) + boxH / 2}" x2="${x2}" y2="${shelf(s) + boxH / 2}" stroke="var(--wait)" stroke-width="1.5" stroke-dasharray="4 5" opacity="${.65 * dim(s)}"/>`);

    for (let s = 1; s <= 5; s++) {
      const y = shelf(s), on = s < 5 || joined, name = this.t(`Server ${s}`, `Сервер ${s}`), size = wide ? 15 : 13;
      const line = here.filter(p => p.server === s && !p.full && p.turn > v).length, errors = here.filter(p => p.server === s && p.full && p.end <= v).length;
      const stroke = errors ? 'bad' : line > QUEUE / 2 ? 'wait' : 'sl-color-gray-4';
      out.push(`<g opacity="${dim(s)}"><rect x="1" y="${y + 1}" width="${left - 2}" height="${boxH - 2}" rx="8" fill="var(--sl-color-gray-7)" stroke="var(--${stroke})" stroke-width="${errors || line > QUEUE / 2 ? 1.75 : 1}" ${on ? '' : 'stroke-dasharray="5 5" opacity=".6"'}/>`);
      if (on) {
        out.push(label(pad, y + (wide ? 18 : 14), name, size, undefined, 650));
        // The label says what is drawn: when the step is about one page only, the old split.
        const own = (joined && scene.only === undefined ? run.after : run.before).filter(x => x === s).length;
        if (wide) out.push(label(pad + 76, y + 18, this.pages(own), 13.5, gray));
        const refused = errors ? this.t(`refused: ${errors}`, `отказов: ${errors}`) : '', wait = line ? this.t(`queue: ${line}`, `${wide ? 'в очереди' : 'ждут'}: ${line}`) : '';
        const end = left - pad;
        if (refused) out.push(wide || !line ? label(end, y + (wide ? 18 : 14), refused, small, 'var(--bad)', 650, 'end') : errorCount(end, y + 14, errors, small, 'end'));
        if (wait) out.push(label(end - (refused ? wide ? 104 : 23 + 8 * String(errors).length : 0), y + (wide ? 18 : 14), wait, small, line > QUEUE / 2 ? 'var(--wait)' : gray, 600, 'end'));
      } else out.push(label(pad, y + (wide ? 18 : 14), wide ? `${name}: ${this.t('not connected yet', 'ещё не подключён')}` : `${name}: ${this.t('not yet', 'пока нет')}`, wide ? 14 : 12.5, gray));
      out.push('</g>');
    }

    // The copies: nobody carries them. When the fifth server joins, an empty place appears on the new server and the old copy turns grey.
    // In the steps old copies stay in sight and nothing changes its place.
    const stay = this.step >= 0 && scene.join >= 0, only = scene.only, still = stay && only === undefined, fresh: Slot[] = [];
    const was = this.slots(run.before, run, scene.big, cols, side, fresh), now = still ? was.map((slot, p) => fresh[p] ?? slot) : this.slots(run.after, run, scene.big, cols, side);
    const room = only === undefined ? was : this.slots(run.before.map((s, i) => i === only - 1 ? run.after[i] : s), run, scene.big, cols, side);
    const go = Math.max(0, Math.min(1, (v - scene.join) / 1200)), k = scene.join < 0 ? 1 : go < .5 ? 2 * go * go : 1 - (2 - 2 * go) ** 2 / 2;
    const landed = new Set(scene.jobs.filter(j => !j.refused && j.back <= v).map(j => j.page)), asked = new Set(scene.jobs.filter(j => j.at <= v && j.back > v).map(j => j.page));
    const flash = new Map(here.filter(p => !p.full && p.served >= 0 && p.served <= v && p.served > v - 220).map(p => [p.page, p.server]));
    const cell = (page: number, x: number, y: number, look: 'full' | 'empty' | 'asked' | 'left', opacity: number) => {
      const large = scene.big.includes(page), size = (large ? side : 1) * pitch - (wide ? 2 : 1.5), colour = look === 'full' ? 'good' : look === 'left' ? 'none' : 'wait';
      const lit = look !== 'left' && flash.has(page), grow = lit && !large ? 1.5 : 0;
      out.push(`<g opacity="${opacity}"><rect x="${x - grow}" y="${y - grow}" width="${size + 2 * grow}" height="${size + 2 * grow}" rx="${large ? 4 : 2}" fill="${look === 'left' && large ? 'var(--sl-color-gray-6)' : look === 'full' || look === 'left' ? `var(--${colour})` : look === 'asked' ? 'color-mix(in srgb, var(--wait) 45%, transparent)' : 'none'}" stroke="var(--${lit ? 'sl-color-white' : colour})" stroke-width="${lit ? 1.75 : 1}" ${look === 'empty' && (wide || large) ? 'stroke-dasharray="2.5 2"' : ''}/>
        ${large ? label(x + size / 2, y + size / 2 + 4.5, String(page), page > 99 ? 11 : 13, look === 'full' ? 'var(--sl-color-black)' : 'var(--sl-color-gray-1)', 700, 'middle') : ''}</g>`);
    };
    for (let page = 1; page <= PAGES; page++) {
      const a = was[page], b = now[page], moved = a.server !== b.server;
      const place = (p: typeof a) => [pad + p.col * pitch, shelf(p.server) + top + p.row * pitch];
      const [ax, ay] = place(a), [bx, by] = place(b), aside = only !== undefined && page !== only;
      const faint = aside || scene.focus && !scene.focus.includes(joined ? b.server : a.server) && !(scene.only === page) ? .3 : 1;
      const [rx, ry] = joined && aside && a.server === now[only!].server ? place(room[page]) : [ax, ay];
      if (!joined || aside) cell(page, ax + (rx - ax) * k, ay + (ry - ay) * k, 'full', faint);
      else if (!moved) cell(page, ax + (bx - ax) * k, ay + (by - ay) * k, 'full', faint);
      else {
        // In the step about a single page its address travels.
        const one = only === page;
        if (stay || k < 1) cell(page, ax, ay, 'left', one ? 1 : still ? 1 - .45 * k : 1 - k);
        cell(page, one ? ax + (bx - ax) * k : bx, one ? ay + (by - ay) * k : by, landed.has(page) ? 'full' : asked.has(page) ? 'asked' : 'empty', one ? faint : faint * k);
      }
    }

    // In the first second there is no “a second” yet: a step counts the time that has passed, and so does the limit.
    const passed = Math.round(Math.max(0, ...jobs.map(j => j.came)) / 100) / 10, early = this.step >= 0 && passed >= .2 && passed < 1;
    const limit = early ? Math.round(DB_RATE * passed) : DB_RATE, hot = most > limit, bx = x2 + (wide ? 14 : 8);
    out.push(`<rect x="${x2}" y="1" width="${right - 1}" height="${H - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--${hot ? 'bad' : 'sl-color-gray-4'})" stroke-width="${hot ? 2 : 1}"/>`,
      label(bx, wide ? 25 : 20, this.t('Database', 'База данных'), wide ? 15 : 13, undefined, 650),
      label(bx, wide ? 72 : 60, String(most), wide ? 42 : 36, hot ? 'var(--bad)' : undefined, 700));
    const per = [this.t(most === 1 ? 'request' : 'requests', plural(most, 'запрос', 'запроса', 'запросов')), early ? this.t(`in ${passed} s`, `за ${String(passed).replace('.', ',')} с`) : this.t('a second', 'в секунду')];
    // In the steps the number is still growing, although the result has already named the final one.
    const first = early ? wide ? this.t('limit for', 'предел') : this.t(`limit: ${limit}`, `предел: ${limit}`) : this.step >= 0 ? this.t('peak so far', wide ? 'пик к этому моменту' : 'пик пока что') : this.t('at the peak', 'на пике');
    const bound = early ? !wide ? '' : this.t(`this time: ${limit}`, `за это время: ${limit}`) : this.t(`limit: ${limit}`, `предел: ${limit}`);
    if (wide) out.push(label(bx + String(most).length * 25 + 8, 55, per[0], 14), label(bx + String(most).length * 25 + 8, 72, per[1], 14), label(bx, 95, first, 13.5, gray), label(bx, 113, bound, 13.5, gray));
    else out.push(label(bx, 77, per[0], 12.5), label(bx, 92, per[1], 12.5), label(bx, 109, first, 12.5, gray), label(bx, 123, bound, 12.5, gray));
    const box = wide ? 15 : 14.5, slot = (x: number, y: number, on: boolean) => out.push(`<rect x="${x}" y="${y}" width="${box - 2}" height="${box - 2}" rx="2.5" stroke="var(--${on ? 'wait' : 'sl-color-gray-4'})" fill="${on ? 'var(--wait)' : 'none'}"/>`);
    const y1 = wide ? 137 : 140, y2 = wide ? 184 : 174;
    out.push(label(bx, y1, this.t('in progress', 'в работе'), wide ? 13.5 : 12.5, gray), label(bx, y2, this.t('queue', 'в очереди'), wide ? 13.5 : 12.5, gray));
    for (let i = 0; i < WORKERS; i++) slot(bx + i * box, y1 + 6, i < working);
    for (let i = 0; i < QUEUE; i++) slot(bx + i % 6 * box, y2 + 6 + Math.floor(i / 6) * box, i < queued);
    if (turned) out.push(label(bx, H - (wide ? 14 : 8), this.t(`refused: ${turned}`, `отказов: ${turned}`), wide ? 14 : 12.5, 'var(--bad)', 650));

    // Every server has its own road to the database. Requests, pages and refusals keep to three lanes, and signs of one lane that would cover each other go as one with a number.
    const lanes = scene.messages.length > 6, r = wide ? 9 : 7.5, signs: { x: number; y: number; tone: string; n: number }[] = [];
    for (const m of scene.messages) {
      if (v < m.a || v > m.end) continue;
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2, way = m.out ? ease : 1 - ease;
      // On a phone the word would cover the last copies of a full server, and the server already counts its errors with this sign.
      const words = m.label && !wide && m.tone === 'no' ? '!' : m.label;
      const size = wide ? 14 : 12.5, h = wide ? 26 : 22, w = words ? Math.max(h, words.length * size * .58 + 16) : 0, sy = shelf(m.server) + boxH / 2, mid = (left + x2) / 2;
      const colour = m.tone === 'page' ? 'good' : m.tone === 'no' ? 'bad' : 'wait';
      let x, y;
      if (m.to === 'db') {
        const from = left + 12, to = x2 - (m.label ? w / 2 - 14 : 12);
        x = m.label ? mid + (m.out ? 1 : -1) * (ease - .5) * (wide ? 40 : 16) : from + (to - from) * way;
        y = sy + (lanes ? (m.tone === 'ask' ? -1 : m.tone === 'no' ? 1 : 0) * (2 * r + .5) : 0);
      } else {
        // People are above the picture: their requests come down between the servers and the database.
        // On a phone the label is wider than the gap, so it leans on the servers and keeps the database readable.
        // There it also stays off the first line of the server, where the numbers are.
        const low = wide ? sy : sy + 11;
        x = words === '!' ? mid : Math.min(mid, x2 - 3 - w / 2);
        y = 14 + (low - 14) * (m.out ? 1 - ease : ease);
        // An answer that stays on the screen stays next to the server that gave it.
        if (m.end > m.b) { x += (ease - 1) * (wide ? 40 : words === '!' ? 4 : 16); y = low; }
      }
      if (words) out.push(`<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="var(--${colour})" stroke="var(--sl-color-bg)" stroke-width="1.5"/>`, label(x, y + size * .35, words, size, 'var(--sl-color-black)', 620, 'middle'));
      else signs.push({ x, y, tone: m.tone, n: 1 });
    }
    const width = (n: number) => n > 1 ? 13 + 7.5 * (1.5 + String(n).length) : 2 * r;
    const place = ({ x, n }: { x: number; n: number }) => Math.max(left + width(n) / 2 + 1, Math.min(x2 - width(n) / 2 - 1, x));
    for (let i = 0; i < signs.length; i++) for (let j = 0; j < i; j++) {
      const a = signs[j], b = signs[i];
      if (a.tone !== b.tone || Math.abs(a.y - b.y) > 1 || Math.abs(place(a) - place(b)) > (width(a.n) + width(b.n)) / 2) continue;
      signs[j] = { ...a, x: (a.x * a.n + b.x * b.n) / (a.n + b.n), n: a.n + b.n };
      signs.splice(i, 1);
      // The new sign is wider and may cover one that was clear before.
      i = -1;
      break;
    }
    for (const s of signs) {
      const w = width(s.n), x = place(s), sign = s.tone === 'no' ? '!' : s.tone === 'page' ? '✓' : '?';
      out.push(`<rect x="${x - w / 2}" y="${s.y - r}" width="${w}" height="${2 * r}" rx="${r}" fill="var(--${s.tone === 'page' ? 'good' : s.tone === 'no' ? 'bad' : 'wait'})"/>`, label(x, s.y + 4.5, s.n > 1 ? `${sign}\u2009×${s.n}` : sign, 12.5, 'var(--sl-color-black)', 700, 'middle'));
    }

    // The totals and the scale stand above the servers, where they stay on the screen of a phone.
    const foot = wide ? 56 : 48, F = -foot - (wide ? 0 : 2);
    if (scene.scale && run.how !== 'rest') out.push(this.scale(run.how, k * +joined, W, F, wide));
    else {
      // Counted from the moment the fifth server joins and in steps: shares of a few people mean nothing and flicker.
      const since = here.filter(p => p.came >= 0), seen = since.slice(0, Math.floor(since.length / 50) * 50);
      const top = this.step >= 0 && joined ? totals(run) : seen.length >= 100 ? busiest(seen.map(p => p.server)) : undefined, over = !!top && top.share > SERVER_RATE;
      out.push(label(2, F + 20, this.t('Changed servers', 'Сменило сервер'), small, gray), label(2, F + (wide ? 42 : 38), this.t(`${joined ? run.moved : 0} of ${PAGES} pages`, `${joined ? run.moved : 0} из ${PAGES} страниц`), wide ? 17 : 14, undefined, 680),
        label(W - 2, F + 20, wide ? this.t(`Busiest server (limit: ${SERVER_RATE} people in 100)`, `Самый занятый сервер (предел: ${SERVER_RATE} человек из 100)`) : this.t(`Busiest server (limit: ${SERVER_RATE})`, `Самый занятый (предел: ${SERVER_RATE})`), small, gray, 500, 'end'),
        label(W - 2, F + (wide ? 42 : 38), top ? this.t(`server ${top.server}: ${top.share} people in 100`, `сервер ${top.server}: ${top.share} чел. из 100`) : '—', wide ? 17 : 14, over ? 'var(--bad)' : undefined, 680, 'end'));
    }
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 ${-foot} ${W} ${H + foot}`);
    svg.innerHTML = out.join('');

    const key: [string, string, string, string?][] = [['', 'good', this.t('copy', 'копия'), 'cell'], ['', 'wait', this.t('no copy yet', 'копии ещё нет'), `cell empty ${wide ? '' : 'small'}`],
      ['?', 'wait', this.t('request to the database', 'запрос в базу')], ['✓', 'good', this.t('page', 'страница')], ['!', 'bad', this.t('refused', 'отказ')]];
    key.splice(2, 0, ['', 'wait', this.t('being fetched', 'страницу берут из базы'), 'cell asked'], ['', 'good', this.t('being opened', 'страницу открывают'), 'cell lit']);
    if (scene.only !== undefined || stay) key.splice(2, 2, ['', 'none', this.t('old copy', 'старая копия'), scene.only !== undefined ? 'cell old' : 'cell past']);
    else if (scene.join >= 0 && v < scene.length) key.splice(1, 0, ['', 'none', this.t('old copy, nobody looks for it now', 'старая копия, её больше не ищут'), 'cell past']);
    key.push(['', 'wait', this.t('people still waiting', 'люди ещё ждут'), 'still']);
    if (setup.what === 'same') key.unshift([String(HOT), 'good', this.t('popular page', 'популярная страница'), 'cell large']);
    const html = key.map(([sign, colour, name, shape]) => `<span><i class="${shape ?? ''}" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;

    const ended = here.filter(p => p.end <= v), count = (kind: Kind) => ended.filter(p => p.kind === kind).length;
    for (const [name, n] of Object.entries({ now: count('now'), waited: count('waited'), wrong: count('wrong'), wait: here.length - ended.length })) {
      this.querySelector<HTMLElement>(`[data-bar] .${name}`)!.style.width = `${100 * n / PEOPLE}%`;
      const number = this.querySelector<HTMLElement>(`[data-counts] .${name}`);
      if (number) { number.querySelector('b')!.textContent = String(n); number.classList.toggle('zero', !n); this.agree(number, n); }
    }
    this.$('came').textContent = this.t(`People so far: ${here.length} of ${PEOPLE}`, `Пришло людей: ${here.length} из ${PEOPLE}`);
  }

  /** The scale with its pieces; the fifth server's are highlighted. */
  private scale(how: 'one' | 'many', k: number, W: number, H: number, wide: boolean) {
    const y = H + (wide ? 24 : 22), h = wide ? 24 : 22, last = SCALES[how].filter(p => p[1] < 5).at(-1)![0], out: string[] = [], X = (p: number) => 1 + p / 10_000 * (W - 2);
    // The ends of the scale are joined. With one piece for each server the picture starts at a cut, so no piece is torn in two.
    const points = how === 'many' ? SCALES[how] : SCALES[how].map(([end, server]) => [(end - last + 9_999) % 10_000 + 1, server] as [number, number]).sort((a, b) => a[0] - b[0]);
    const pieces = (list: typeof points) => [...list, [10_000, list[0][1]] as [number, number]].map(([end, server], i) => ({ from: i ? list[i - 1][0] : 0, end, server }));
    out.push(label(2, H + 16, this.t('The scale: whose piece is where', 'Шкала: где чей кусок'), wide ? 14 : 12.5, 'var(--sl-color-gray-3)'),
      `<rect x="1" y="${y}" width="${W - 2}" height="${h}" rx="4" fill="var(--sl-color-gray-6)" stroke="var(--sl-color-gray-3)"/>`);
    const old = pieces(points.filter(p => p[1] < 5)), fresh = pieces(points).filter(p => p.server === 5);
    out.push(`<path d="${old.slice(0, -1).map(p => `M${X(p.end).toFixed(1)} ${y}v${h}`).join('')}" stroke="var(--sl-color-gray-3)" stroke-width="${how === 'one' ? 2 : .6}" fill="none"/>`);
    if (how === 'one') for (const p of old) if (X(p.end) - X(p.from) > 14) out.push(label((X(p.from) + X(p.end)) / 2, y + h / 2 + 5, X(p.end) - X(p.from) > 90 ? this.t(`server ${p.server}`, `сервер ${p.server}`) : String(p.server), wide ? 14 : 12.5, undefined, 620, 'middle'));
    if (k > 0) {
      out.push(`<path d="${fresh.map(p => `M${X(p.from).toFixed(1)} ${y}h${(X(p.end) - X(p.from)).toFixed(1)}v${h}H${X(p.from).toFixed(1)}z`).join('')}" fill="var(--sl-color-accent)" opacity="${k}"/>`,
        label(W - 2, H + 16, this.t('■ server 5', '■ сервер 5'), wide ? 14 : 12.5, 'var(--sl-color-accent)', 650, 'end'));
    }
    return out.join('');
  }
}
customElements.define('shelves-lab', ShelvesLab);
