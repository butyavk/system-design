/** The expired page lab: its texts and picture. */
import { PEOPLE, QUEUE, PATIENCE, WORKERS, find, late, refused, path, plural, rush, walk, words, type Run, type Scene, type Setup, type Tone, type Who } from './stampede';
import { LabShell, errorCount, label, type Figure } from './shell';

const COLOUR: Record<Tone, string> = { fresh: 'good', old: 'ask', none: 'none', build: 'wait', page: 'good', no: 'bad', mark: 'wait', ask: 'none' };

class StampedeLab extends LabShell<Setup, Run, Scene> {
  protected readonly settings: ('who' | 'servers')[] = ['who', 'servers'];
  protected parse(v: Record<string, string>) { return { who: v.who as Who, servers: +v.servers }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return rush(run); }
  protected idle(run: Run) {
    const all = rush(run);
    return { ...all, people: [], jobs: [], messages: [], mark: all.mark.slice(0, 1) };
  }
  /** Everyone has seen how a server finds the cache empty, so the way “one per server” may start with the next person. */
  protected walk(run: Run) { return walk(run, this.ru, this.walked.some(r => r.who === 'each' || r.who === 'server')); }
  protected path(setup: Setup, before?: Setup) { return path(setup.who, this.ru, before?.who); }

  protected bad(run: Run) { return run.errors > 0; }
  /** One request for everyone: the number of servers does not matter any more. */
  protected solved(run: Run) { return run.requests === 1; }
  private name(who: Who) { return this.t(`“${this.w.who[who]}”`, `«${this.w.who[who]}»`); }
  protected option(setting: 'who' | 'servers', s: Setup) { return setting === 'who' ? this.name(s.who) : this.w.servers(s.servers); }
  protected runName(r: Setup) { return `${this.option('who', r)}, ${this.option('servers', r)}`; }
  private people(n: number) { return `${n} ${plural(n, 'человек', 'человека', 'человек')}`; }
  /** Nobody waits longer than the server does, so that limit is written the same way everywhere. */
  private wait(ms: number) { return ms < 50 ? this.t('0 s', '0 с') : ms >= PATIENCE ? this.seconds(PATIENCE, 2) : this.seconds(ms); }

  protected get start() { return this.w.start; }
  protected running(run: Run) {
    return run.old ? this.t('Shown about 5× slower. Watch what people get when the copy expires.', 'Замедлено примерно в 5 раз. Следите, что увидят люди, когда копия устареет.')
      : this.t('Shown about 5× slower. Watch the database when the copy expires.', 'Замедлено примерно в 5 раз. Следите за базой, когда копия устареет.');
  }
  protected hurrying() {
    return { title: this.t('The database is doing useless work', 'База работает впустую'), text: this.t('It is still building pages nobody needs, so we sped this up.', 'Она всё ещё собирает страницы, которых никто не ждёт. Показываем быстрее.') };
  }
  protected question() { return this.t('How many requests will reach the database, and what will people see?', 'Сколько запросов придёт в базу и что увидят люди?'); }
  protected resultTitle(run: Run) {
    if (run.errors) return this.t(`${run.errors} people got an error`, `${this.people(run.errors)} ${plural(run.errors, 'получил', 'получили', 'получили')} ошибку`);
    return run.old ? this.t('No errors, and nobody waited', 'Ошибок нет, и никто не ждал') : this.t('No errors, but people had to wait', 'Ошибок нет, но пришлось подождать');
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected outcome(run: Run) {
    if (run.who === 'each') return this.t(`${run.requests} requests hit the database for the same page. It can only handle ${WORKERS} at a time. It refused ${refused(run)} at once, and ${late(run)} more ran out of time: first the queue, then ${this.wait(900)} to build the page, and a server waits ${this.wait(PATIENCE)} at most.`,
      `За одной страницей в базу пришёл ${run.requests} запрос, а выполняет она только ${WORKERS} одновременно. ${refused(run)} отклонила сразу, ещё ${late(run)} не успела: сначала очередь, потом ${this.wait(900)} на сборку, а сервер ждёт не дольше ${this.wait(PATIENCE)}.`);
    if (run.who === 'server') return run.errors
      ? this.t(`${run.servers} servers sent ${run.requests} identical requests. The database handles ${WORKERS} at a time, and the other ${run.requests - WORKERS} got no answer within ${this.wait(PATIENCE)}.`, `${run.servers} серверов прислали ${run.requests} одинаковых запросов. База выполняет ${WORKERS} одновременно, остальные ${run.requests - WORKERS} не успела за ${this.wait(PATIENCE)}.`)
      : this.t(`${run.servers} servers sent ${run.requests} identical requests, and the database handled them all at the same time. The longest wait was ${this.wait(run.longest)}.`,
        `${run.servers} сервера прислали ${run.requests} одинаковых запроса, и база выполнила их одновременно. Дольше всех ждали ${this.wait(run.longest)}.`);
    return run.old ? this.t(`One request went to the database. While it was running, ${run.old} people saw the old page.`, `В базу ушёл один запрос. Пока она собирала новую страницу, старую увидел ${this.people(run.old)}.`)
      : this.t(`One request went to the database. ${run.waited} people waited for the page, the longest for ${this.wait(run.longest)}.`, `В базу ушёл один запрос. Страницу ждал ${this.people(run.waited)}, дольше всего ${this.wait(run.longest)}.`);
  }

  protected figures(prev: Run, run: Run): Figure[] {
    const rows: Figure[] = [[this.t('Errors', 'Ошибки'), prev.errors, run.errors],
      [this.t('Requests to the database', 'Запросы к базе'), prev.requests, run.requests], [this.t('Longest wait', 'Самое долгое ожидание'), this.wait(prev.longest), this.wait(run.longest)]];
    if (prev.old || run.old) rows.push([this.t('Saw the old page', 'Увидели старую страницу'), prev.old, run.old]);
    return rows;
  }

  protected reason(prev: Run, run: Run) {
    const more = run.servers > prev.servers;
    if (run.who === 'each') return prev.who === 'each' ? this.t('Every person without a page sends a request, so the number of servers changes nothing.', 'Запрос шлёт каждый, кому не досталось страницы, поэтому от числа серверов ничего не зависит.')
      : prev.errors ? this.t('Now everyone who finds no fresh copy sends a request. The database’s queue overflows, and even more people get an error.', 'Теперь запрос шлёт каждый, кто не нашёл свежей копии. Очередь базы переполняется, и ошибок становится ещё больше.')
      : this.t('Now everyone who finds no fresh copy sends a request, and the database cannot keep up.', 'Теперь запрос шлёт каждый, кто не нашёл свежей копии, и база не справляется.');
    if (run.who === 'server' && run.errors) return prev.who === 'server' ? this.t(`More servers, more identical requests. The database works on ${WORKERS}, and the other ${run.requests - WORKERS} wait too long.`, `Больше серверов — больше одинаковых запросов. База выполняет ${WORKERS}, остальные ${run.requests - WORKERS} ждут слишком долго.`)
      : prev.who === 'each' ? this.t(`Far fewer requests, but still too many: the database works on ${WORKERS}, and the other ${run.requests - WORKERS} wait too long.`, `Запросов намного меньше, но и это много: база выполняет ${WORKERS}, остальные ${run.requests - WORKERS} ждут слишком долго.`)
      : this.t(`The servers no longer coordinate. Each sends its own request, and ${run.requests - WORKERS} servers out of ${run.requests} never got the page.`, `Серверы больше не договариваются между собой. Каждый шлёт свой запрос, и ${run.requests - WORKERS} серверов из ${run.requests} не дождались страницы.`);
    if (run.who === 'server') return prev.who === 'server' || prev.who === 'each' ? this.t(`Each server sends one request, and the database can build exactly ${WORKERS} pages at once.`, `Каждый сервер шлёт один запрос, а база как раз может собирать ${WORKERS} страницы одновременно.`)
      : prev.who === 'one' ? this.t('People see no difference, but the database does the same work four times.', 'Люди разницы не заметят, но база делает одну и ту же работу четыре раза.')
      : this.t('The old copy is no longer shown, so people wait. And each server sends its own request.', 'Старую копию больше не показывают, и люди ждут. А каждый сервер шлёт свой запрос.');
    if (prev.who === run.who) return this.t(`There are ${more ? 'more' : 'fewer'} servers, but still one request: they all see the same flag in the cache.`, `Серверов ${more ? 'больше' : 'меньше'}, а запрос по-прежнему один: все видят одну метку в кэше.`);
    if (run.who === 'one') return prev.who === 'old' ? this.t('The old copy is no longer shown, so people wait for the new one.', 'Старую копию больше не показывают, и люди ждут новую.')
      : prev.errors ? this.t('Only the server that set the flag first goes to the database. The others wait for its page.', 'В базу идёт только тот сервер, который первым поставил метку. Остальные ждут его страницу.')
      : this.t('People see no difference, but the database does the work once and is free for other pages.', 'Люди разницы не заметят, зато база делает работу один раз и свободна для других страниц.');
    return prev.who === 'one' ? this.t('Still one request, but nobody waits for it: people get the old copy.', 'Запрос по-прежнему один, но его никто не ждёт: людям показывают старую копию.')
      : this.t('One server fetches the new page, and meanwhile everyone sees the old copy.', 'За новой страницей идёт один сервер, а всем пока показывают старую копию.');
  }

  protected conclusion(run: Run) {
    const title = run.errors ? this.t('Why it happened', 'Почему так вышло') : run.who === 'server' ? this.t('The database copes, for now', 'Пока база справляется')
      : run.old ? this.t('One request, and nobody waits', 'Один запрос, и никто не ждёт') : this.t('One request for everyone', 'Один запрос на всех');
    return { title, text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    if (run.who === 'each') return this.t(`Building the page takes a while, and until it is ready everyone who comes asks for it again. ${run.requests} requests instead of one.`,
      `Страница собирается долго, и пока она не готова, её заново просит каждый, кто пришёл. ${run.requests} запрос вместо одного.`);
    if (run.who === 'server') return run.errors ? this.t('People on one server share a request, but the servers know nothing about each other. The more servers, the more identical requests.',
      'На одном сервере люди ждут общий запрос, но серверы друг о друге не знают. Чем больше серверов, тем больше одинаковых запросов.')
      : this.t('There are 4 servers, and the database can build exactly 4 pages at once. With more servers this would not be enough.', 'Серверов 4, и база собирает как раз 4 страницы одновременно. Будь серверов больше, этого не хватило бы.');
    return run.old ? this.t(`The catch: for ${this.wait(run.filled)} people saw the old page. That is fine for a product description. For a price or the number left in stock, it is risky.`,
      `Минус: ${this.wait(run.filled)} люди видели старую страницу. Описание товара так показывать не страшно, а цену и остаток на складе рискованно.`)
      : this.t(`All servers see the flag in the cache, so the database gets one request however many servers there are. The cost: people wait until the page is ready, up to ${this.wait(run.longest)}.`,
        `Метку в кэше видят все серверы, поэтому запрос к базе один, сколько бы серверов ни было. Цена: пока страница не готова, люди ждут, до ${this.wait(run.longest)}.`);
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private advice(run: Run) {
    const tried = (who: Who) => this.tried({ who });
    if (run.who === 'server' && !this.tried({ who: 'server', servers: 16 })) return this.t(' Now try 16 servers.', ' Теперь включите 16 серверов.');
    if (run.who === 'one' && !tried('old')) return this.t(` Now try ${this.name('old')}.`, ` Теперь попробуйте ${this.name('old')}.`);
    if (!this.solved(run) && !(tried('one') && tried('old'))) return this.bothSizes(run) ? !run.errors ? this.t(' Now change who goes to the database and compare.', ' Теперь измените, кто идёт в базу, и сравните.') : this.t(' Now change who goes to the database. What could help?', ' Теперь измените, кто идёт в базу. Что поможет?')
      : this.t(' Now change one setting. What could help?', ' Теперь измените одну настройку. Что поможет?');
    const missed = (['each', 'server', 'one', 'old'] as const).filter(who => !tried(who)).map(who => this.name(who));
    if (!missed.length && !this.tried({ servers: 16 })) missed.push(this.w.servers(16));
    return missed.length ? this.t(` To compare, try ${missed[0]}.`, ` Для сравнения попробуйте ${missed[0]}.`) : '';
  }

  private bothSizes({ who }: Run) { return this.tried({ who, servers: 4 }) && this.tried({ who, servers: 16 }); }
  /** The settings the conclusion talks about. */
  protected suggest(run: Run) {
    const tried = (who: Who) => this.tried({ who });
    if (run.who === 'server' && !this.tried({ who: 'server', servers: 16 })) return ['servers'];
    if (run.who === 'one' && !tried('old')) return ['who'];
    if (!this.solved(run) && !(tried('one') && tried('old'))) return this.bothSizes(run) ? ['who'] : this.settings;
    return !(['each', 'server', 'one', 'old'] as const).every(tried) ? ['who'] : this.tried({ servers: 16 }) ? [] : ['servers'];
  }

  protected reply(choice: string) {
    return { right: choice === 'spread', html: {
      longer: this.t('<b>Not quite.</b> The list will be updated less often, but it still expires on all the phones at the same moment, and they all come together.', '<b>Не совсем.</b> Список будет обновляться реже, но устареет он по-прежнему у всех разом, и придут все вместе.'),
      spread: this.t('<b>Yes.</b> Each phone has its own copy, so the requests can spread out over time, and the server builds the list once instead of a million times. The cost: some people see yesterday’s list a little longer.', '<b>Верно.</b> У каждого телефона своя копия, поэтому запросы можно растянуть по времени, а список сервер соберёт один раз, а не миллион. Цена: кто-то чуть дольше будет видеть вчерашний список.'),
      retry: this.t('<b>Not quite.</b> The server is already overloaded, and retries only add requests.', '<b>Не совсем.</b> Сервер и так перегружен, а повторы только добавят запросов.'),
    }[choice]! + ' ' + this.t('Such problems always look the same: everyone needed the same work done at the same moment.', 'Такие сбои всегда устроены одинаково: одна и та же работа понадобилась всем в один момент.') };
  }

  protected sceneLabel(run?: Run) {
    return run ? this.t(`Servers, the cache and the database. Requests to the database: ${run.requests}, errors: ${run.errors}`, `Серверы, кэш и база данных. Запросов к базе: ${run.requests}, ошибок: ${run.errors}`)
      : this.t('Servers, the cache and the database', 'Серверы, кэш и база данных');
  }
  protected cells(r: Run) {
    return `<td>${this.w.who[r.who]}, ${this.w.servers(r.servers)}</td><td class="${r.requests > WORKERS ? 'bad' : ''}">${r.requests}</td>
      <td class="${r.errors ? 'bad' : 'good'}">${r.errors}</td><td class="${r.longest > 500 ? 'slow' : ''}">${this.wait(r.longest)}</td><td class="${r.old ? 'slow' : ''}">${r.old}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide, setup: { servers, who } } = this;
    const gray = 'var(--sl-color-gray-3)', small = wide ? 14 : 12.5;
    const W = wide ? 700 : 340, left = wide ? 236 : 126, right = wide ? 236 : 148, H = wide ? 262 : 246;
    const many = servers > 4, gap = many ? wide ? 7 : 4 : wide ? 10 : 7;
    const cols = many ? 4 : 1, boxW = (left - gap * (cols - 1)) / cols, boxH = (H - 3 * gap) / 4;
    const corner = (s: number) => [many ? s % 4 * (boxW + gap) : 0, (many ? Math.floor(s / 4) : s) * (boxH + gap)];
    const x2 = W - right, cacheH = wide ? 76 : 70, dbY = cacheH + (wide ? 12 : 9), dbH = H - dbY;
    const out: string[] = [];

    const here = scene.people.filter(p => p.come <= v), waiting = here.filter(p => p.end > v && p.kind !== 'now' && p.kind !== 'old');
    const copy = scene.copy.findLast(c => c[0] <= v)![1], mark = scene.mark.findLast(m => m[0] <= v)![1];
    const working = scene.jobs.filter(j => j.start <= v && j.done > v), queued = scene.jobs.filter(j => j.at <= v && !j.refused && j.start > v);
    const came = scene.jobs.filter(j => j.at <= v).length, turned = scene.jobs.filter(j => j.at <= v && j.refused).length;
    const useless = scene.jobs.filter(j => !j.refused && j.at <= v && j.left <= v).length;

    // A dashed line shows whose answer a server is waiting for. It starts where the cards end: under another card it would look like that server's line.
    // With 16 servers the line leaves its own card and goes between the rows, and so does the message.
    const between = many;
    const rows = new Map<string, { y: number; to: number; xs: number[]; lit: boolean }>();
    for (let s = 0; s < servers; s++) {
      const [x, y] = corner(s), db = scene.jobs.some(j => j.server === s && j.at <= v && j.done > v && j.left > v && !j.refused);
      if (!db && !(who === 'one' && mark >= 0 && mark !== s && waiting.some(p => p.server === s))) continue;
      const lit = !scene.focus || scene.focus.includes(s), to = db ? dbY + dbH / 2 : cacheH / 2;
      if (between) {
        // One line for the row: four dashed lines on top of each other look solid.
        const row = rows.get(`${y} ${to}`) ?? { y: y + boxH + gap / 2, to, xs: [], lit: false };
        rows.set(`${y} ${to}`, row);
        row.xs.push(x + boxW / 2);
        row.lit ||= lit;
        continue;
      }
      const way = `M${left} ${y + boxH / 2}`;
      out.push(`<path d="${way}L${x2} ${to}" fill="none" stroke="var(--wait)" stroke-width="1.5" stroke-dasharray="4 5" opacity="${lit ? .65 : .3}"/>`);
    }
    // A copy that stays on its way from the cache gets a line of its own; a neighbour's line to the database would lead it to the wrong place.
    const shown = scene.messages.filter(m => m.to === 'cache' && m.end === Infinity && v >= m.a && ['old', 'fresh'].includes(m.tone));
    const height = (s: number) => corner(s)[1] + (between ? boxH + gap / 2 : boxH / 2);
    for (const m of shown) out.push(`<path d="${between ? `M${corner(m.server)[0] + boxW / 2} ${height(m.server) - gap / 2}V${height(m.server)}H${left}` : `M${left} ${height(m.server)}`}L${x2} ${cacheH / 2}" fill="none" stroke="var(--${COLOUR[m.tone]})" stroke-width="1.5" opacity=".6"/>`);
    for (const { y, to, xs, lit } of rows.values()) if (lit || !shown.some(m => height(m.server) === y)) out.push(`<path d="${xs.map(x => `M${x} ${y - gap / 2 - 1}V${y}`).join('')}M${Math.min(...xs)} ${y}H${left}L${x2} ${to}" fill="none" stroke="var(--wait)" stroke-width="1.5" stroke-dasharray="4 5" opacity="${lit ? .65 : .3}"/>`);

    for (let s = 0; s < servers; s++) {
      const [x, y] = corner(s), wait = waiting.filter(p => p.server === s).length;
      const wrong = here.filter(p => p.server === s && p.end <= v && (p.kind === 'late' || p.kind === 'refused')).length;
      const stroke = wait ? 'var(--wait)' : wrong ? 'var(--bad)' : 'var(--sl-color-gray-4)', fade = scene.focus && !scene.focus.includes(s) ? .6 : 1;
      const box = `<rect x="${x + 1}" y="${y + 1}" width="${boxW - 2}" height="${boxH - 2}" rx="${many ? 7 : 9}" fill="var(--sl-color-gray-7)" stroke="${stroke}" stroke-width="${who === 'one' && s === mark ? 3.5 : wait || wrong ? 1.75 : 1}"/>`;
      if (many) {
        const latest = here.findLast(p => p.server === s && p.end <= v), stale = latest?.kind === 'old', text = wait ? String(wait) : wrong ? '' : latest ? stale ? '↺' : '✓' : '', both = wait > 0 && wrong > 0;
        out.push(`<g opacity="${fade}">${box}${wide ? label(x + 7, y + 16, String(s + 1), 12.5, gray) : label(x + boxW / 2, y + 14, String(s + 1), 11, gray, 500, 'middle')}
          ${both ? wide ? errorCount(x + boxW - 7, y + 16, wrong, 13, 'end') : errorCount(x + boxW / 2, y + 48, wrong, 13, 'middle') : wrong ? errorCount(x + boxW / 2, y + boxH / 2 + (wide ? 12 : 13), wrong, wide ? 18 : 14, 'middle') : ''}
          ${label(x + boxW / 2, y + (both && !wide ? 31 : boxH / 2 + (wide ? 12 : 13)), text, wide ? 19 : 14, wait ? 'var(--wait)' : stale ? 'var(--ask)' : 'var(--good)', 680, 'middle')}</g>`);
      } else {
        const pad = wide ? 13 : 9, errors = this.t(`errors: ${wrong}`, `ошибок: ${wrong}`);
        out.push(`<g opacity="${fade}">${box}${label(x + pad, y + (wide ? 23 : 18), this.t(`Server ${s + 1}`, `Сервер ${s + 1}`), wide ? 15 : 13, undefined, 650)}
          ${label(x + pad, y + (wide ? 44 : 34), wait ? this.t(`waiting: ${wait}`, `ждут: ${wait}`) : this.t('waiting: 0', 'никто не ждёт'), small, wait ? 'var(--wait)' : gray, wait ? 650 : 500)}
          ${wrong ? wide ? label(x + boxW - 10, y + 23, errors, small, 'var(--bad)', 650, 'end') : label(x + pad, y + 49, errors, small, 'var(--bad)', 650) : ''}</g>`);
      }
    }

    const pad = wide ? 14 : 9, bx = x2 + pad;
    const copyText = { fresh: this.t('✓ fresh copy', '✓ копия свежая'), none: this.t('no copy', 'копии нет'), old: this.t('↺ old copy', '↺ копия старая') }[copy];
    out.push(`<rect x="${x2}" y="1" width="${right - 1}" height="${cacheH - 2}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--${copy === 'fresh' ? 'good' : copy === 'old' ? 'ask' : 'bad'})" stroke-width="1.75"/>`,
      label(bx, wide ? 24 : 19, this.t('Cache', 'Кэш'), wide ? 15 : 13, undefined, 650),
      label(bx, wide ? 45 : 37, copyText, small, `var(--${copy === 'fresh' ? 'good' : copy === 'old' ? 'ask' : 'bad'})`, 620));
    if (mark >= 0) out.push(label(bx, wide ? 65 : 56, wide ? this.t(`flag: server ${mark + 1} is on it`, `метка: собирает сервер ${mark + 1}`) : this.t(`flag: server ${mark + 1}`, `метка: сервер ${mark + 1}`), wide ? 13 : 12.5, 'var(--wait)', 620));

    // Too many requests are a warning; red is for those that got nothing out of it.
    const hot = came > WORKERS, alarm = turned || useless ? 'bad' : 'wait', y = dbY;
    out.push(`<rect x="${x2}" y="${y}" width="${right - 1}" height="${dbH - 1}" rx="9" fill="var(--sl-color-gray-7)" stroke="var(--${hot ? alarm : 'sl-color-gray-4'})" stroke-width="${hot ? 2 : 1}"/>`,
      label(bx, y + (wide ? 24 : 19), this.t('Database', 'База данных'), wide ? 15 : 13, undefined, 650),
      label(bx, y + (wide ? 66 : 56), String(came), wide ? 40 : 34, hot ? `var(--${alarm})` : undefined, 700));
    const nx = bx + String(came).length * (wide ? 24 : 20) + (wide ? 8 : 6), [n1, n2] = [this.t(came === 1 ? 'request' : 'requests', plural(came, 'запрос', 'запроса', 'запросов')), this.t('for one page', wide ? 'за одной страницей' : 'за страницей')];
    out.push(label(nx, y + (wide ? 50 : 42), n1, small), label(nx, y + (wide ? 66 : 57), n2, wide ? 13.5 : 12.5));
    const cell = wide ? 15 : 10, sx = bx + (wide ? 82 : 68), row1 = y + (wide ? 84 : 70), row2 = row1 + cell + (wide ? 11 : 10);
    const slot = (i: number, x: number, y: number, on: boolean, idle: boolean, colour: string) => out.push(`<rect x="${x}" y="${y}" width="${cell - 2}" height="${cell - 2}" rx="2.5" stroke="var(--${on ? idle ? 'bad' : colour : 'sl-color-gray-4'})" fill="${on ? idle ? 'none' : `var(--${colour})` : 'none'}"/>`
      + (on && idle ? `<path d="M${x + 2} ${y + 2}l${cell - 6} ${cell - 6}m0 ${6 - cell}l${6 - cell} ${cell - 6}" stroke="var(--bad)" stroke-width="1.5"/>` : ''));
    out.push(label(bx, row1 + cell - 3, this.t('running', 'в работе'), wide ? 13.5 : 12.5, gray), label(bx, row2 + cell - 3, this.t('queue', 'в очереди'), wide ? 13.5 : 12.5, gray));
    for (let i = 0; i < WORKERS; i++) slot(i, sx + i * cell, row1, i < working.length, (working[i]?.left ?? Infinity) <= v, 'wait');
    for (let i = 0; i < QUEUE; i++) slot(i, sx + i % 6 * cell, row2 + Math.floor(i / 6) * cell, i < queued.length, (queued[i]?.left ?? Infinity) <= v, 'wait');
    const foot = [turned && this.t(`turned away: ${turned}`, `отказов: ${turned}`), useless && this.t(`useless: ${useless}`, `впустую: ${useless}`)].filter(Boolean) as string[];
    (wide ? [foot.join(', ')] : foot.toReversed()).forEach((s, i) => out.push(label(bx, y + dbH - (wide ? 12 : 9) - i * 17, s, wide ? 13.5 : 12.5, 'var(--bad)', 620)));

    // Requests and answers keep to two roads, and those that would cover each other go as one sign with a number.
    const lanes = scene.messages.length > 12, r = wide ? 10 : 8.5, signs: { x: number; y: number; colour: string; sign: string; n: number }[] = [];
    for (const m of scene.messages) {
      if (v < m.a || v > m.end) continue;
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const cy = corner(m.server)[1], ty = m.to === 'cache' ? cacheH / 2 : dbY + dbH / 2;
      const colour = `var(--${COLOUR[m.tone]})`, size = wide ? 14 : 12.5, h = wide ? 26 : 22;
      const w = m.label ? Math.max(h, m.label.length * size * .58 + 16) : 0;
      const from = left + (m.label ? w / 2 + 3 : wide ? 13 : 11), to = x2 - w / 2 - 3, sy = cy + (between ? boxH + gap / 2 : boxH / 2) + (lanes ? m.out ? -r - 1 : r + 1 : 0);
      const k = m.out ? ease : 1 - ease, x = from + (to - from) * k, y = sy + (ty + (lanes ? (m.out ? -1 : 1) * (m.to === 'db' ? 2.8 * r : 9) : 0) - sy) * k;
      const quiet = m.tone === 'ask' || m.tone === 'none' || m.tone === 'old';
      if (m.label) out.push(`<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${quiet ? 'var(--sl-color-black)' : colour}" stroke="${colour}" stroke-width="1.5"/>`,
        label(x, y + size * .35, m.label, size, quiet ? colour : 'var(--sl-color-black)', 620, 'middle'));
      else if (m.to === 'cache' && m.tone !== 'page') out.push(`<circle cx="${x}" cy="${y}" r="${wide ? 5 : 4}" fill="${m.tone === 'fresh' ? colour : 'var(--sl-color-bg)'}" stroke="${colour}" stroke-width="2"/>`);
      else {
        const sign = m.tone === 'no' ? '!' : m.tone === 'page' ? '✓' : '?';
        // A phone has no room for two streams at once. The refusals are counted in the cards and in the database, so only the requests fly.
        if (wide || !lanes || sign !== '!') signs.push({ x, y, colour, sign, n: 1 });
      }
    }
    const width = (n: number) => n > 1 ? 13 + 7.5 * (1.5 + String(n).length) : 2 * r;
    // A wide sign stays between the cards.
    const place = ({ x, n }: { x: number; n: number }) => Math.max(left + width(n) / 2 + 1, Math.min(x2 - width(n) / 2 - 1, x));
    if (lanes) for (let i = 0; i < signs.length; i++) for (let j = 0; j < i; j++) {
      const a = signs[j], b = signs[i];
      if (a.sign !== b.sign || Math.abs(a.y - b.y) > 2 * r || Math.abs(place(a) - place(b)) > (width(a.n) + width(b.n)) / 2) continue;
      signs[j] = { ...a, x: (a.x * a.n + b.x * b.n) / (a.n + b.n), y: (a.y * a.n + b.y * b.n) / (a.n + b.n), n: a.n + b.n };
      signs.splice(i, 1);
      // The new sign is wider and may cover one that was clear before.
      i = -1;
      break;
    }
    for (const { x, y, colour, sign, n } of signs) {
      const text = n > 1 ? `${sign}\u2009×${n}` : sign, w = width(n);
      const at = place({ x, n });
      out.push(`<rect x="${at - w / 2}" y="${y - r}" width="${w}" height="${2 * r}" rx="${r}" fill="${colour}"/>`, label(at, y + 4.5, text, 13, 'var(--sl-color-black)', 700, 'middle'));
    }

    const now = scene.clock(v), longest = Math.max(0, ...here.map(p => p.end <= v ? p.took : Math.min(p.took, now - p.came)));
    // A fresh copy is already in the cache: the clock still counts from the moment the previous one expired.
    const replaced = copy === 'fresh' && now >= 0, ago = this.seconds(now);
    out.push(label(2, H + 21, replaced ? wide ? this.t(`The previous copy expired ${ago} ago`, `Прежняя копия устарела ${ago} назад`) : this.t(`Old copy expired ${ago} ago`, `Прежняя устарела ${ago} назад`) : now < 0 ? this.t(`Expires in ${this.seconds(-now)}`, `Устареет через ${this.seconds(-now)}`) : now < 50 ? this.t('Has just expired', 'Только что устарела') : this.t(`Expired ${this.seconds(now)} ago`, `Устарела ${this.seconds(now)} назад`), small, gray),
      label(W - 2, H + 21, waiting.length && longest < 50 ? this.t('Waiting for under 0.1 s', 'Ждут меньше 0,1 с') : this.t(`Longest wait: ${this.wait(longest)}`, wide ? `Самое долгое ожидание: ${this.wait(longest)}` : longest < 50 ? 'Никто не ждал' : `Ждали до ${this.wait(longest)}`), small, gray, 500, 'end'));
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + 28}`);
    svg.innerHTML = out.join('');

    const key: [string, string, string, string?][] = [];
    if (many && who !== 'old') key.push(['3', 'wait', this.t('waiting', 'ждут'), 'line']);
    if (many && (who === 'each' || who === 'server')) key.push(['!', 'bad', this.t('errors', 'ошибки')]);
    if (many && who === 'old') key.push(['↺', 'ask', wide ? this.t('the server shows the old page', 'сервер показывает старую страницу') : this.t('shows the old page', 'показал старую страницу'), 'line']);
    if (many) key.push(['✓', 'good', wide ? this.t('the server has shown the page', 'сервер показал страницу') : this.t('has shown it', 'показал'), 'line']);
    key.push(['?', 'wait', wide ? this.t('build the page', 'собери страницу') : this.t('build', 'собери')]);
    key.push(['✓', 'good', wide ? this.t('the page is ready', 'страница готова') : this.t('ready', 'готово')]);
    if (who === 'each' && !many) key.push(['!', 'bad', this.t('error', 'ошибка')]);
    if (who === 'each' || who === 'server' && many) key.push(['✕', 'bad', wide ? this.t('useless work', 'сборка впустую') : this.t('useless', 'впустую'), 'line']);
    key.push(['', 'good', this.t('from the cache', 'из кэша'), 'dot']);
    key.push(who === 'old' ? ['', 'ask', this.t('old copy', 'старая копия'), 'dot line'] : ['', 'none', this.t('cache is empty', 'кэш пуст'), 'dot line'],
      ['', 'wait', this.t('no answer yet', 'ждёт ответа'), 'dash']);
    const html = key.map(([sign, colour, name, line]) => `<span><i class="${line ?? ''}" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;

    const count = (...kinds: string[]) => here.filter(p => p.end <= v && kinds.includes(p.kind)).length;
    const groups = { now: count('now'), waited: count('waited'), old: count('old'), wrong: count('late', 'refused'), wait: waiting.length };
    for (const [name, n] of Object.entries(groups)) {
      this.querySelector<HTMLElement>(`[data-bar] .${name}`)!.style.width = `${100 * n / PEOPLE}%`;
      const number = this.querySelector<HTMLElement>(`[data-counts] .${name}`);
      if (number) { number.querySelector('b')!.textContent = String(n); number.classList.toggle('zero', !n); this.agree(number, n); }
    }
    const still = waiting.length ? this.t(`, waiting: ${waiting.length}`, `, ждут: ${waiting.length}`) : '';
    this.$('came').textContent = this.t(`People so far: ${here.length} of ${PEOPLE}`, `Пришло людей: ${here.length} из ${PEOPLE}`) + still;
  }
}
customElements.define('stampede-lab', StampedeLab);
