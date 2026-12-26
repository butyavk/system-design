/** The replication lab on the page: its texts and picture. */
import { LOADS, PAGES, PEOPLE, SLOW, find, path, play, plural, walk, words, type Lag, type Rule, type Run, type Scene, type Setup } from './replica';
import { LabShell, label, type Figure } from './shell';

class ReplicationLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('rule' | 'lag')[] = ['rule', 'lag'];
  protected parse(v: Record<string, string>) { return { rule: v.rule as Rule, lag: v.lag as Lag }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return play(run, { yes: this.t('yes', 'да'), no: this.t('no', 'нет') }); }
  protected idle(run: Run): Scene { return { ...this.whole(run), trips: [], logs: [], marks: [], line: [], reads: [], saved: [], has: [0, 1, 2].map(store => ({ at: 0, store, n: 0 })) }; }
  /** The save has been read about once, so it is skipped; with numbers the servers also remember something new. */
  protected walk(run: Run) { return walk(run, this.ru, this.walked.some(r => run.rule !== 'caught' || r.rule === 'caught')); }
  protected path(setup: Setup, before?: Setup) { return path(setup.rule, this.ru, before?.rule); }

  protected bad(run: Run) { return run.old > 0 || run.rule === 'primary'; }
  /** Everyone sees the new name on a bad day too, and nobody waits in line. */
  protected solved(run: Run) { return run.rule === 'caught' && run.lag === 'late'; }
  protected option(setting: 'rule' | 'lag', s: Setup) { return setting === 'rule' ? this.t(`“${this.w.rules[s.rule]}”`, `«${this.w.rules[s.rule]}»`) : this.t(`“${this.w.lags[s.lag]}”`, `«${this.w.lags[s.lag]}»`); }
  private day(s: Setup) { return s.lag === 'usual' ? this.t('a normal day', 'обычный день') : this.t('one copy is 3 s behind', 'одна копия отстала на 3 с'); }
  protected runName(r: Setup) { return `${this.option('rule', r)}, ${this.day(r)}`; }
  private people(n: number) { return this.ru ? `${n} ${n % 10 > 1 && n % 10 < 5 && (n < 10 || n > 20) ? 'человека' : 'человек'}` : `${n} ${n === 1 ? 'person' : 'people'}`; }

  protected get start() { return this.w.start; }
  protected running(run: Run) {
    const slower = Math.round(this.scene.length / this.scene.clock!(Infinity));
    return this.t(`Shown about ${slower}× slower. `, `Замедлено примерно в ${slower} ${slower < 5 ? 'раза' : 'раз'}. `)
      + (run.rule === 'primary' ? this.t('Watch the queue at the main database.', 'Следите за очередью у главной базы.') : this.t('Watch the number of the last save in each database.', 'Следите за номером последней записи в каждой базе.'));
  }
  protected hurrying(run: Run) { return { title: this.runName(run), text: this.running(run) }; }
  protected question() { return this.t('How many people will see the old name now, and how long will a page take?', 'Сколько человек увидит старое имя и долго ли ждать страницу?'); }
  protected resultTitle(run: Run) {
    if (run.old) return this.t(`${run.old} of ${PEOPLE} people saw the old name`, `Старое имя увидели ${run.old} из ${PEOPLE}`);
    return run.rule === 'primary' ? this.t('The name is new, but pages wait in a queue', 'Имя у всех новое, но страницы стоят в очереди') : this.t('Everyone saw the new name', 'Все увидели новое имя');
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected outcome(run: Run) {
    const longest = this.seconds(run.longest);
    if (run.rule === 'any' && run.lag === 'usual') return this.t('They reloaded before the new name reached the copy. The next reload was already fine.', 'Они обновили страницу раньше, чем новое имя дошло до копии. При следующем обновлении всё уже в порядке.');
    if (run.rule === 'any') return this.t(`For ${this.people(run.back)} the old name came back after the new one had already appeared.`, `У ${run.back} из них после нового имени снова появилось старое.`);
    if (run.old) return this.t('Each of them saw the new name first, and then the old one came back.', 'Каждый из них сначала увидел новое имя, а потом снова старое.');
    if (run.rule === 'primary') return this.t(`One database serves all ${PAGES} pages. The slowest took ${longest}. Without the queue, it would have taken ${this.seconds(find({ rule: 'any', lag: run.lag }).longest)}.`, `Все ${PAGES} страниц отдаёт одна база. Самая долгая открывалась ${longest}. Без очереди хватило бы ${this.seconds(find({ rule: 'any', lag: run.lag }).longest)}.`);
    return this.t(`The main database served ${run.primary} of ${PAGES} pages. The slowest took ${longest}.`, `Главная база отдала ${run.primary} из ${PAGES} страниц. Самая долгая открывалась ${longest}.`);
  }

  /** How many times the servers asked the copies for their positions. */
  private checks(r: Run) { return r.people.flat().reduce((n, l) => n + (l.asked?.length ?? 0), 0); }
  protected figures(prev: Run, run: Run): Figure[] {
    const checks: [string, number, number][] = this.checks(prev) || this.checks(run) ? [[this.t('Copy checks', 'Проверок копий'), this.checks(prev), this.checks(run)]] : [];
    return [[this.t('Saw the old name', 'Увидели старое имя'), prev.old, run.old], [this.t('Reads from the main database', 'Чтений с главной базы'), prev.primary, run.primary],
      [this.t('Slowest page', 'Самая долгая страница'), this.seconds(prev.longest), this.seconds(run.longest)], ...checks];
  }

  /** Why the numbers differ from the earlier run: it must be true for this very pair. */
  private slow(run: Run) {
    const n = this.whole(run).marks.filter(m => m.mark === 'slow').length;
    return this.t(`${n} of ${PAGES} pages take ${this.seconds(SLOW)} or more`, `${n} ${plural(n, 'раз', 'раза', 'раз')} из ${PAGES} страницу ждали от ${this.seconds(SLOW)}`);
  }

  protected reason(prev: Run, run: Run) {
    const late = run.lag === 'late', same = prev.rule === run.rule;
    if (run.rule === 'any') {
      if (same) return late ? this.t('Half of the reads go to copy 2, and it is now 3 s behind.', 'Половина чтений идёт на копию 2, а она теперь отстаёт на 3 с.') : this.t('Both copies catch up in 0.3 s again, so only people who reload right after saving see the old name.', 'Обе копии снова догоняют за 0,3 с, и старое имя видят только те, кто обновил страницу сразу.');
      if (!late && prev.rule === 'window' && prev.lag === 'late') return this.t('Both copies catch up in 0.3 s again, so fewer people see the old name. Nobody reads from the main database now, so the queue is gone. But the server does not check the copy, so people who reload right after saving still see it.', 'Обе копии снова догоняют за 0,3 с, поэтому старое имя видит меньше людей. С главной базы больше не читают, и очереди нет. Но копию сервер не проверяет, и те, кто обновил страницу сразу, всё ещё видят старое имя.');
      if (late && prev.rule === 'window' && prev.lag === 'late') return this.t('The main database no longer covers the first second, and half of the reads go to copy 2, which is 3 s behind.', 'В первую секунду отвечает уже не главная база, и половина чтений идёт на копию 2, а она отстаёт на 3 с.');
      if (late && prev.rule === 'caught' && prev.lag === 'late') return this.t('The server no longer asks the copies if they have the save. Half of the reads go to copy 2, which is 3 s behind.', 'Сервер больше не спрашивает копии, есть ли у них запись. Половина чтений идёт на копию 2, а она отстаёт на 3 с.');
      if (!late && prev.rule === 'window') return this.t('The main database no longer covers the first second, so the fastest reloads come before the save has reached the copy.', 'В первую секунду отвечает уже не главная база, и самые быстрые обновления приходят раньше, чем запись дойдёт до копии.');
      const queue = prev.rule === 'primary' ? this.t('The queue is gone, but ', 'Очереди больше нет, но ') : '';
      const why = late ? this.t('half of the reads go to copy 2, and it is 3 s behind.', 'половина чтений идёт на копию 2, а она отстаёт на 3 с.') : this.t('the server does not check if the save has reached the copy.', 'сервер не проверяет, дошла ли запись до копии.');
      return queue ? queue + why : why[0].toUpperCase() + why.slice(1);
    }
    if (run.rule === 'window') {
      if (late) return same ? this.t('The main database covers only the first second, and copy 2 is 3 s behind.', 'Главная база прикрывает только первую секунду, а копия 2 отстаёт на 3 с.')
        : prev.rule === 'any' ? this.t('Right after the save the name is new. But there is now a queue at the main database, and 1 s later the server goes back to the copies, where copy 2 is 3 s behind.', 'Сразу после сохранения имя новое, но у главной базы появилась очередь. Через секунду сервер снова идёт к копиям, но копия 2 отстаёт на 3 с.')
        : prev.rule === 'caught' ? this.t('For the first second only the main database answers, and a queue builds up there. After that the server goes to the copies again, and copy 2 is 3 s behind.', 'Первую секунду теперь отвечает только главная база, и у неё очередь. Потом сервер снова идёт к копиям, но копия 2 отстаёт на 3 с.')
        : this.t('After 1 s the server goes to the copies again, and copy 2 is 3 s behind.', 'Через секунду сервер снова идёт к копиям, а копия 2 отстаёт на 3 с.');
      return same ? this.t('The copies catch up in 0.3 s again, so one second is enough.', 'Копии снова догоняют за 0,3 с, и одной секунды хватает.')
        : prev.rule === 'any' ? this.t('For the first second the main database answers, and by then the copies have caught up. But now there is a queue at the main database.', 'Первую секунду отвечает главная база, а за это время копии догоняют. Но у главной базы появилась очередь.')
        : prev.rule === 'primary' ? this.t('Only the reads of the first second go to the main database, so the queue is shorter.', 'К главной базе идут только чтения первой секунды, поэтому очередь короче.')
        : this.t('Now the main database answers for a whole second, even when a copy already has the save. So a queue builds up there.', 'Теперь главная база отвечает целую секунду, даже если запись уже есть на копии. Поэтому у неё появилась очередь.');
    }
    if (run.rule === 'primary') return same ? this.t('Nobody reads from the copies, so their delay changes nothing.', 'С копий никто не читает, поэтому их отставание ничего не меняет.')
      : prev.rule === 'caught' ? this.t(`Nobody reads from the copies any more, so all reads go to one database, and ${this.slow(run)}.`, `С копий больше никто не читает: все идут в одну базу, и ${this.slow(run)}.`)
      : prev.old ? this.t(`The name is read from the same place it was written to. But now all reads go to one database, and ${this.slow(run)}.`, `Имя читают оттуда же, куда записали. Но теперь все чтения идут в одну базу, и ${this.slow(run)}.`)
      : this.t('Now reads go to the main database all the time, not just for one second, and the queue is longer.', 'Теперь к главной базе идут всё время, а не одну секунду, и очередь длиннее.');
    if (same) return late ? this.t('Copy 2 does not have the new saves yet, so the server skips it. Copy 1 does almost all the work.', 'На копии 2 нужных записей нет, и сервер её обходит. Почти всю работу делает копия 1.') : this.t('Both copies catch up quickly now, so the server uses both again. It goes to the main database only while neither has the save.', 'Теперь быстро догоняют обе копии, и сервер снова читает с обеих. К главной базе он идёт, только пока записи нет ни на одной.');
    return prev.rule === 'primary' ? late ? this.t('Copy 1 serves most of the pages, the server skips copy 2 because it is behind, and the queue is gone.', 'Большую часть страниц отдаёт копия 1, отставшую копию 2 сервер обходит, и очередь исчезла.')
        : this.t('The copies now serve most of the pages, and the queue is gone.', 'Теперь большую часть страниц отдают копии, и очередь исчезла.')
      : prev.rule === 'any' ? this.t('The server first asks both copies if they have the save. If neither has it, the main database answers.', 'Сервер сначала спрашивает обе копии, есть ли у них запись. Если нигде нет, отвечает главная база.')
      : this.t(`The server asks both copies if they have the save.${run.primary ? ` If neither has it, the main database answers: ${run.primary} of ${PAGES} times.` : ''}`, `Сервер спрашивает обе копии, есть ли у них запись.${run.primary ? ` Если нигде нет, отвечает главная база: так было ${run.primary} ${plural(run.primary, 'раз', 'раза', 'раз')} из ${PAGES}.` : ''}`);
  }

  protected conclusion(run: Run) {
    return { title: this.solved(run) ? this.t('New name for everyone, and no queue', 'У всех новое имя, и очереди нет') : run.old || run.rule === 'primary' ? this.t('Why it happened', 'Почему так вышло') : this.t('Why it worked', 'Почему получилось'),
      text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    const late = run.lag === 'late';
    if (run.rule === 'any') return late ? this.t('The server does not know that copy 2 is behind and keeps reading from it. So the name changes back and forth.', 'Сервер не знает, что копия 2 отстала, и продолжает с неё читать. Поэтому имя то новое, то старое.')
      : this.t('A save needs about 0.3 s to reach the copies. Whoever reloads right after saving may get a page without it.', 'Запись доходит до копий примерно за 0,3 с. Кто обновил страницу сразу, мог получить её без нового имени.');
    if (run.rule === 'window') return late ? this.t('One second was enough for a normal day. The copy fell 3 s behind, and the old name came back.', 'Секунды хватало для обычного дня. Копия отстала на 3 с, и старое имя вернулось.')
      : this.t('The copies need 0.3 s, and the server reads from the main database for a whole second. This works while they are less than 1 s behind. The cost: a queue at the main database.', 'Копиям нужно 0,3 с, а сервер целую секунду читает с главной базы. Это работает, пока они отстают меньше чем на секунду. Цена: очередь у главной базы.');
    if (run.rule === 'primary') return this.t(`The main database always has the new name: it was written there. But all ${PAGES} reads go to one database, which serves them one at a time, while both copies sit idle. If the main database were faster, a queue would form only with more people.`, `На главной базе новое имя есть сразу: его туда и записали. Но все ${PAGES} чтений идут в одну базу, она отдаёт их по одному, а копии простаивают. Будь главная база быстрее, очередь появилась бы только при большем числе людей.`);
    return this.t(`The server does not guess how long to wait. It asks the copies. The cost: ${this.checks(run)} quick checks for ${PAGES} pages. And if neither copy has the save yet, the page is read from the main database.`, `Сервер не гадает, сколько ждать, а спрашивает копии. Цена: ${this.checks(run)} быстрые проверки на ${PAGES} страниц. А если записи ещё нет ни на одной копии, страницу читают из главной базы.`);
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private advice(run: Run) {
    const tried = (rule: Rule, lag: Lag = 'late') => this.tried({ rule, lag });
    if (run.lag === 'usual') {
      if (run.rule === 'any') return this.tried({ rule: 'caught' }) ? this.t(' Now change one setting and compare.', ' Теперь измените одну настройку и сравните.') : this.t(' Now change one setting. What could help?', ' Теперь измените одну настройку. Что поможет?');
      if (run.rule === 'primary' && !this.tried({ rule: 'caught' })) return this.t(' Can you avoid the queue?', ' А можно без очереди?');
      if (!tried(run.rule)) return this.t(' Now let one copy fall 3 s behind.', ' Теперь пусть одна копия отстанет на 3 с.');
      return tried('caught') ? '' : this.t(' What would work on a bad day too?', ' А что сработает и в плохой день?');
    }
    if (!tried('caught') && this.tried({ rule: 'caught' })) return this.t(` To compare, try “${this.w.rules.caught}”.`, ` Для сравнения попробуйте «${this.w.rules.caught}».`);
    if (!tried('caught')) return run.rule === 'primary' ? this.t(' Can you avoid the queue?', ' А можно без очереди?') : this.t(' Now change where to read from. What could help?', ' Теперь измените, откуда читать. Что поможет?');
    const missed = (['any', 'window', 'primary'] as Rule[]).filter(rule => !tried(rule)).map(rule => this.t(`“${this.w.rules[rule]}”`, `«${this.w.rules[rule]}»`));
    return missed.length ? this.t(` To compare, try ${missed[0]}.`, ` Для сравнения попробуйте ${missed[0]}.`) : '';
  }

  /** The settings the conclusion talks about. */
  protected suggest(run: Run) {
    const tried = (rule: Rule, lag: Lag = 'late') => this.tried({ rule, lag });
    if (run.lag === 'usual') {
      if (run.rule === 'primary' && !this.tried({ rule: 'caught' })) return ['rule'];
      if (run.rule !== 'any' && !tried(run.rule)) return ['lag'];
      return run.rule !== 'any' && tried('caught') ? [] : this.settings;
    }
    return tried('caught') && tried('any') && tried('window') && tried('primary') ? [] : ['rule'];
  }

  protected reply(choice: string) {
    return { right: choice === 'check', html: {
      wait: this.t('<b>Not quite.</b> It helps while the copy is less than a second behind. When it falls further behind, the comment disappears again, and everyone waits an extra second.', '<b>Не совсем.</b> Поможет, пока копия отстаёт меньше чем на секунду. Отстанет сильнее, и комментарий снова пропадёт. А лишнюю секунду ждут все.'),
      check: this.t('<b>Yes.</b> The site remembers the number of the comment and does not read from a copy that does not have it yet.', '<b>Верно.</b> Сайт помнит номер комментария и не читает с копии, до которой он ещё не дошёл.'),
      more: this.t('<b>Not quite.</b> The new copy also learns about the comment late. There will be more places to read from, and each can be behind.', '<b>Не совсем.</b> Новая копия тоже узнаёт о комментарии с опозданием. Мест для чтения станет больше, и отстать может каждое.'),
    }[choice]! + ' ' + this.t('Such problems always look the same: data was written in one place and read from another that did not have it yet.', 'Такие сбои всегда устроены одинаково: записали в одно место, а прочитали из другого, куда запись ещё не дошла.') };
  }

  protected note(run?: Run) {
    if (run?.rule === 'any' && run.lag === 'usual') return this.t(' If you run the program itself again, a slightly different number of people may see the old name: we got 3 or 4.', ' Если прогнать саму программу заново, старое имя может увидеть чуть другое число людей: у нас выходило 3 или 4.');
    return run?.rule === 'window' && run.lag === 'late' ? this.t(' If you run the program itself again, a slightly different number of people may see the old name: we got 10 or 11.', ' Если прогнать саму программу заново, старое имя может увидеть чуть другое число людей: у нас выходило 10 или 11.') : '';
  }
  protected sceneLabel(run?: Run) {
    return this.t('The site, the main database and its two copies', 'Сайт, главная база и две её копии') + (run ? this.t(`. Saw the old name: ${run.old} of ${PEOPLE}, pages from the main database: ${run.primary} of ${PAGES}`, `. Увидели старое имя: ${run.old} из ${PEOPLE}, страниц с главной базы: ${run.primary} из ${PAGES}`) : '');
  }
  protected cells(r: Run) {
    return `<td>${this.w.rules[r.rule]}, ${r.lag === 'usual' ? this.day(r) : this.t('one copy is 3 s behind', 'одна копия отстала<span class="more"> на 3 с</span>')}</td><td class="${r.old ? 'bad' : 'good'}">${r.old}</td><td>${r.primary}</td><td>${this.checks(r)}</td><td class="${r.longest >= SLOW ? 'slow' : ''}">${this.seconds(r.longest)}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide } = this;
    const small = wide ? 14 : 12.5, grey = 'var(--sl-color-gray-3)';
    const W = wide ? 700 : 340, siteW = wide ? 150 : 76, dbW = wide ? 232 : 128, side = wide ? 50 : 44;
    const rowH = wide ? 70 : 62, gap = wide ? 14 : 10, H = 3 * rowH + 2 * gap;
    const mid = (s: number) => s * (rowH + gap) + rowH / 2;
    const dx = W - side - dbW, x1 = siteW + 3, x2 = dx - 3, right = W - side;
    const now = <T extends { at: number }>(all: T[], test: (x: T) => boolean = () => true) => all.filter(x => x.at <= v && test(x)).at(-1);
    const out: string[] = [];

    const opened = scene.marks.filter(m => m.at <= v && m.mark !== 'wait');
    out.push(`<rect x="1" y="1" width="${siteW}" height="${H - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--sl-color-gray-4)"/>`,
      label(siteW / 2 + 1, 24, wide ? this.t('Site servers', 'Серверы сайта') : this.t('Servers', 'Серверы'), wide ? 15 : 13, undefined, 650, 'middle'));
    const lines = scene.site ? now(scene.site)!.lines : [];
    const middle = (y: number, s: string, size: number, fill?: string, weight?: number) => out.push(label(siteW / 2 + 1, y, s, size, fill, weight, 'middle'));
    lines.forEach((s, i) => middle(H / 2 - 4 + i * 21, s, small, i ? undefined : grey, i ? 650 : 500));
    if (!scene.site) {
      const longest = Math.max(0, ...opened.map(m => m.ms));
      const name = wide ? [this.t('slowest', 'самая долгая'), this.t('page', 'страница')] : this.t('slowest page', 'самая долгая страница').split(' ');
      name.forEach((word, i) => middle(H / 2 - 18 + i * 17, word, small, grey));
      middle(H / 2 + (wide ? 36 : 44), longest ? this.seconds(longest < SLOW ? Math.floor(longest / 100) * 100 : longest) : '–', wide ? 32 : 22, longest >= SLOW ? 'var(--wait)' : undefined, 700);
    }

    // The saves travel to the copies along the right side.
    const track = (copy: number) => right + (copy === 1 ? (wide ? 15 : 13) : wide ? 36 : 32);
    /** Each copy has its own way out, so two saves that leave together do not cover each other. */
    const exit = (copy: number) => mid(0) + (copy === 1 ? 12 : -12);
    const route = (copy: number, p: number) => {
      const x = track(copy), across = x - right, down = mid(copy) - exit(copy), way = p * (2 * across + down);
      return way < across ? [right + way, exit(copy)] : way < across + down ? [x, exit(copy) + way - across] : [x - (way - across - down), mid(copy)];
    };
    for (const copy of [1, 2]) out.push(`<path d="M${right} ${exit(copy)}H${track(copy)}V${mid(copy)}H${right + 3}" fill="none" stroke="var(--sl-color-gray-5)" stroke-width="2"/>`);

    const head = now(scene.has, h => h.store === 0)!.n;
    const names = [this.t('Main database', 'Главная база'), this.t('Copy 1', 'Копия 1'), this.t('Copy 2', 'Копия 2')];
    for (const s of [0, 1, 2]) {
      const y = s * (rowH + gap), n = now(scene.has, h => h.store === s)!.n, behind = head - n, pad = wide ? 12 : 8;
      const line = s ? 0 : scene.line.filter(q => q.a <= v && v < q.b).length;
      const reads = scene.reads?.filter(r => r.store === s && r.at <= v).length;
      const own = scene.person === undefined ? 0 : scene.person + 1, asked = s > 0 && own > 0 && head >= own, there = asked && n >= own;
      const under = asked ? there ? this.t(`has save #${own}`, `запись №${own} есть`) : this.t(`no save #${own}`, `записи №${own} нет`) : line ? own ? this.t(`waiting: ${line}`, `ждут страницу: ${line}`) : this.t(`in the queue: ${line}`, `в очереди: ${line}`) : behind ? this.t(`${behind} ${behind === 1 ? 'save' : 'saves'} missing`, `нет ${behind}\u00a0${behind % 10 === 1 && behind !== 11 ? 'записи' : 'записей'}`) : '';
      out.push(`<line x1="${x1}" x2="${x2}" y1="${mid(s)}" y2="${mid(s)}" stroke="var(--sl-color-gray-5)" stroke-width="2"/>
        <rect x="${dx}" y="${y + 1}" width="${dbW}" height="${rowH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="${under && !there ? 'var(--wait)' : 'var(--sl-color-gray-4)'}" stroke-width="${under && !there ? 2 : 1}"/>`,
        label(dx + pad, y + (wide ? 22 : 18), names[s], wide ? 15 : 12.5, undefined, 650),
        reads === undefined ? '' : label(dx + pad, y + (wide ? 41 : 35), this.t(`reads: ${reads}`, `чтений: ${reads}`), small, undefined, 600),
        under ? label(dx + pad, y + (wide ? 60 : 52), under, small, there ? grey : 'var(--wait)', 600) : '',
        wide ? label(dx + dbW - pad, y + 22, this.t('last save', 'запись'), 13, grey, 500, 'end') : under ? '' : label(dx + dbW - pad, y + 53, this.t('last save', 'последняя запись'), 12, grey, 500, 'end'),
        label(dx + dbW - pad, y + (wide ? 57 : 37), n ? this.t(`#${n}`, `№${n}`) : '–', wide ? 30 : 18, behind && !own ? 'var(--wait)' : undefined, 700, 'end'));
    }

    for (const m of scene.logs) {
      if (v < m.a || v >= m.b) continue;
      const [x, y] = route(m.copy, (v - m.a) / (m.b - m.a));
      out.push(m.label ? `<rect x="${x - 7 - 4 * m.label.length}" y="${y - 9}" width="${14 + 8 * m.label.length}" height="18" rx="4" fill="var(--wait)"/>${label(x, y + 4.5, this.t('#', '№') + m.label, 12.5, 'var(--sl-color-black)', 650, 'middle')}` : `<circle cx="${x}" cy="${y}" r="4" fill="var(--wait)"/>`);
    }

    const colour = { save: 'var(--wait)', read: 'var(--ask)', ask: 'var(--ask)', fresh: 'var(--good)', old: 'var(--bad)', none: 'var(--sl-color-gray-3)' };
    const queue = scene.trips.filter(m => !m.store && m.out && m.tone === 'read' && m.a <= v && v <= m.end).sort((a, b) => a.b - b.b || a.end - b.end);
    const space = wide ? 28 : 22, places = Math.floor((x2 - x1) / space), me = String((scene.person ?? -1) + 1);
    // A long line does not fit: the first ones, how many more, and then whoever came last, or the person in the walk.
    const mine = queue.findIndex(m => m.label === me), last = mine < 0 ? queue.length - 1 : mine, folded = Math.max(0, last - places + 2);
    const more = `+${folded}`, moreW = Math.max(wide ? 26 : 22, more.length * small * .58 + 8), edge = x2 - 4.5 - (places - 2) * space;
    if (folded) out.push(`<rect x="${edge - moreW}" y="${mid(0) - (wide ? 26.5 : 22.5)}" width="${moreW}" height="${wide ? 26 : 22}" rx="6" fill="none"/>${label(edge - moreW / 2, mid(0) - (wide ? 13.5 : 11.5) + small * .35, more, small, 'var(--ask)', 650, 'middle')}`);
    const top = (m: Scene['trips'][number]) => +(m.tone === 'save') + 2 * +(m.label === me);
    for (const m of [...scene.trips].sort((a, b) => top(a) - top(b))) {
      const place = queue.indexOf(m);
      if (v < m.a || v > m.end || folded && place > places - 3 && place !== last || mine >= 0 && place > Math.max(last, places - 1)) continue;
      const size = small, h = wide ? 26 : 22, w = Math.max(h, m.label.length * size * .58 + (scene.site ? 13 : 10));
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const y = mid(m.store) + (m.out ? -1 : 1) * (h / 2 + .5);
      const from = x1 + w / 2 + 2, to = folded && place === last ? edge - moreW - w / 2 : x2 - w / 2 - 2 - Math.max(0, place) * space;
      const x = m.out ? from + (to - from) * ease : x2 - w / 2 - 2 + (from - x2 + w / 2 + 2) * ease;
      const quiet = m.tone === 'read' && !(scene.line.length && m.label === me) || m.tone === 'ask';
      out.push(`<g><rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${quiet ? 'var(--sl-color-black)' : colour[m.tone]}" stroke="${colour[m.tone]}" stroke-width="1.5" ${m.tone === 'ask' ? 'stroke-dasharray="4 3"' : ''}/>
        ${label(x, y + size * .35, m.label, size, quiet ? colour[m.tone] : 'var(--sl-color-black)', 620, 'middle')}</g>`);
    }
    if (scene.clock) {
      out.push(label(2, H + 22, this.t('Clock: ', 'Прошло: ') + this.seconds(scene.clock(v)), small, grey));
      out.push(label(W - 2, H + 22, this.setup.rule === 'caught' ? this.t('Copy checks: ', 'Проверок копий: ') + scene.trips.filter(m => m.out && m.tone === 'ask' && m.b <= v).length
        : this.t(`Pages opened: ${opened.length} of ${PAGES}`, `Открыто страниц: ${opened.length} из ${PAGES}`), small, grey, 500, 'end'));
    }
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + 30}`);
    svg.innerHTML = out.join('');

    const { rule } = this.setup;
    const key: [string, string, string, string?][] = [['✓', 'good', this.t('new name', 'новое имя')]];
    if (rule === 'any' || rule === 'window') key.push(['!', 'bad', this.t('old name', 'старое имя')]);
    if (rule === 'primary' || rule === 'window') key.push([this.t('0.9', '0,9'), 'wait', this.t('new name, but took 0.3 s or more', 'имя новое, но ждали от 0,3 с'), 'line']);
    if (rule === 'primary' || rule === 'window') key.push(['+N', 'ask', this.t('N more in the queue', 'ещё N в очереди'), 'bare']);
    key.push(['…', 'none', this.t('waiting for the page', 'ждёт страницу'), 'line']);
    const numbered = this.scene.logs.some(m => m.label);
    key.push(['5', 'wait', this.t('person 5 saves', 'человек 5 сохраняет')], ['5', 'ask', this.t('person 5 reloads', 'человек 5 обновляет'), 'line'], [numbered ? this.t('#4', '№4') : '', 'wait', numbered ? this.t('save #4 goes to a copy', 'запись №4 идёт на копию') : this.t('a save goes to a copy', 'запись идёт на копию'), numbered ? 'box' : 'dot']);
    if (!wide) key.push([this.t('#4', '№4'), 'none', this.t('last save in a database', 'последняя запись в базе'), 'bare']);
    if (rule === 'caught') key.push(['?', 'ask', this.t('do you have it?', 'запись уже есть?'), 'line']);
    const html = key.map(([sign, c, name, line]) => `<span><i class="${line ?? ''}" style="--c:var(--${c})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;
    this.drawPeople();
  }

  /** What each person saw at each reload. */
  private drawPeople() {
    const { scene, at: v, wide } = this;
    const seen = scene.marks.filter(m => m.at <= v), old = new Set(seen.filter(m => m.mark === 'old').map(m => m.person)).size, slow = scene.marks.some(m => m.mark === 'slow') && `<span class="number">${seen.filter(m => m.mark === 'slow').length}</span>`;
    this.$('people').innerHTML = scene.person !== undefined ? this.t(`What person ${scene.person + 1} sees`, `Что видит человек ${scene.person + 1}`)
      : `<span class="${old ? 'over' : ''}">${this.t(`Saw the old name: ${old} of ${PEOPLE}`, `Увидели старое имя: ${old} из ${PEOPLE}`)}</span>`
        + (slow ? `<span class="${seen.some(m => m.mark === 'slow') ? 'slow' : ''}">${wide ? this.t(`Pages that took ${this.seconds(SLOW)} or more: ${slow}`, `Страниц, где ждали ${this.seconds(SLOW)} и дольше: ${slow}`) : this.t(`Pages that took ${this.seconds(SLOW)} or more: ${slow}`, `Страниц с ожиданием от ${this.seconds(SLOW)}: ${slow}`)}</span>` : '');
    const cells = this.$('grid').children;
    for (let p = 0; p < PEOPLE; p++) {
      const column = cells[p].children, saved = scene.saved.some(s => s.person === p && s.at <= v);
      cells[p].className = scene.person === undefined ? '' : scene.person === p ? 'one' : 'rest';
      column[0].className = saved ? 'saved' : '';
      for (let l = 0; l < LOADS; l++) {
        const m = seen.findLast(x => x.person === p && x.load === l), mark = m?.mark ?? '';
        column[l + 1].className = mark;
        column[l + 1].textContent = !m ? '' : { wait: '…', fresh: '✓', old: '!', slow: this.seconds(m.ms).replace(/\D+$/, '') }[m.mark];
      }
    }
  }
}
customElements.define('replication-lab', ReplicationLab);
