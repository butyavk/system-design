/** The chat lab on the page: its texts and picture. */
import { LINES, MISSED, REPEATED, TOTAL, find, number, path, text, walk, whole, words, type Line, type Run, type Scene, type Setup } from './chat';
import { LabShell, label, type Figure } from './shell';

type Name = 'number' | 'ask';

class ChatLab extends LabShell<Setup, Run, Scene> {
  /** Measures the texts, so that a bubble fits its message in both languages. */
  private readonly pen = document.createElement('canvas').getContext('2d')!;
  protected readonly settings: Name[] = ['number', 'ask'];
  protected parse(v: Record<string, string>) { return { number: v.number === 'yes', ask: v.ask === 'yes' }; }
  protected find(setup: Setup) { return find(setup, this.ru); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return whole(run, this.w, this.ru); }
  protected idle(run: Run): Scene { return { length: 0, flights: [], states: [this.whole(run).states[0]] }; }
  protected walk(run: Run) {
    const read = (name: Name) => !this.fromBase(run, name) && this.walked.some(r => r[name] === run[name]);
    return walk(run, this.ru, this.w, this.walked.length > 0, read('number'), read('ask'));
  }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  protected bad(run: Run) { return run.copies + run.missing > 0; }
  protected solved(run: Run) { return !this.bad(run); }
  protected option(setting: Name, s: Setup) { return this.t(`“${this.w[setting](s[setting])}”`, `«${this.w[setting](s[setting])}»`); }
  protected runName(s: Setup) { return this.t(`the run “${this.w.short(s)}”`, `запуском «${this.w.short(s)}»`); }
  protected heading(s: Setup) { return this.t(`“${this.w.short(s)}”`, `«${this.w.short(s)}»`); }
  /** The two messages that find the friend offline. */
  private get pair() { return MISSED.map(this.w.quote).join(this.t(' or ', ' и ')); }

  protected get start() { return this.w.start; }
  protected running(run: Run) {
    const times = Math.round(this.scene.length / run.ms);
    return this.t(`Shown about ${times}× slower. Watch where the connection breaks and what your friend gets.`, `Замедлено примерно в ${times} раз. Следите, где рвётся связь и что получает друг.`);
  }
  protected hurrying(run: Run) { return { title: this.heading(run), text: this.running(run) }; }
  protected question() { return this.t('What will your friend see now?', 'Что друг увидит теперь?'); }
  protected resultTitle(run: Run) {
    if (run.copies && run.missing) return this.t('One message came twice, two never came', 'Одно сообщение пришло дважды, два не пришли');
    if (run.copies) return this.t('Nothing is missing, but one message came twice', 'Пришли все, но одно дважды');
    if (run.missing) return this.t('No extra copies, but two messages never came', 'Лишних копий нет, но два сообщения не пришли');
    return this.t('All six came, each exactly once', 'Пришли все шесть, каждое ровно один раз');
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected outcome(run: Run) {
    const twice = this.w.quote(REPEATED);
    if (run.copies && run.missing) return this.t(`Your friend sees ${twice} twice and never sees ${this.pair}. You have a check mark on every message.`, `${twice} друг видит два раза, а ${this.pair} не видит совсем. При этом у вас галочки на всех сообщениях.`);
    if (run.copies) return this.t(`Your friend sees ${twice} twice. Their phone asked for what it missed while offline and got it.`, `${twice} друг видит два раза. Сообщения, пропущенные без сети, он получил: телефон сам о них спросил.`);
    if (run.missing) return this.t(`Your friend never sees ${this.pair}. You have check marks on both.`, `${this.pair} друг не видит, а у вас на обоих галочки.`);
    return this.t('Your friend sees what you sent, in the same order, although one reply was lost and they were offline for a while.', 'Друг видит всё, что вы отправили, и в том же порядке, хотя один ответ потерялся, а сам друг какое-то время был без сети.');
  }

  protected figures(prev: Run, run: Run): Figure[] {
    return [[this.t('Extra copies', 'Лишних копий'), prev.copies, run.copies], [this.t('Missing', 'Не дошло'), prev.missing, run.missing], [this.t('Sends and history requests', 'Отправок и запросов истории'), prev.requests, run.requests]];
  }

  protected reason(prev: Run, run: Run) {
    const parts = [];
    if (run.number !== prev.number) parts.push(run.number ? this.t('The server recognised the repeated message by its number and did not save it again.', 'Сервер узнал повтор по номеру и второй раз сообщение не сохранил.')
      : this.t('Without a number the server did not recognise the repeated message and saved it again.', 'Без номера сервер не узнал повтор и сохранил сообщение ещё раз.'));
    if (run.ask !== prev.ask) parts.push(run.ask ? this.t('Your friend’s phone asked what it had missed and got both messages. That is one more request.', 'Телефон друга спросил, что пропустил, и получил оба сообщения. Это ещё один запрос.')
      : this.t('Your friend’s phone did not ask what it had missed: one request fewer, but two messages stayed on the server.', 'Телефон друга не спросил о пропущенном: одним запросом меньше, но два сообщения остались на сервере.'));
    if (run.ask === prev.ask && !run.ask) parts.push(this.t('The two messages your friend missed while offline are still missing: the number has nothing to do with them.', 'Двух сообщений, которые друг пропустил без сети, у него по-прежнему нет: номер на это не влияет.'));
    if (run.number === prev.number && !run.number) parts.push(this.t('The extra copy is still there: it appeared because your phone sent the message twice.', 'Лишняя копия осталась: она появилась, потому что ваш телефон отправил сообщение дважды.'));
    return parts.join(' ');
  }

  protected conclusion(run: Run) {
    return { title: this.solved(run) ? this.t('Exactly once, in order', 'Ровно по одному и по порядку') : this.t('Why it happened', 'Почему так вышло'), text: this.lesson(run) + this.advice(run) };
  }

  private lesson(run: Run) {
    if (this.solved(run)) return this.t(`The number let the server recognise the repeat, and asking brought back what was missed. The cost: the server stores message numbers and history, and your friend’s phone makes one more request each time it reconnects.`,
      'По номеру сервер узнал повтор, а запрос вернул пропущенное. Цена: сервер хранит номера и переписку, а телефон друга при каждом возвращении в сеть делает ещё один запрос.');
    if (run.number) return this.t('The number only helps to recognise a repeat. The two missed messages are safe on the server, but nobody has asked for them.', 'Номер помогает только узнать повтор. Два пропущенных сообщения лежат на сервере целыми, но их никто не запросил.');
    if (run.ask) return this.t('Your friend’s phone asked and got what it had missed, but one message came twice: for the server these are two different messages.', 'Телефон друга запросил и получил пропущенное, но одно сообщение пришло дважды: для сервера это два разных.');
    return this.t('These are two separate failures. The reply got lost, and the repeat became a second copy. Your friend was offline, and two messages stayed on the server.', 'Это два разных сбоя. Потерялся ответ, и повтор стал второй копией. Друг был без сети, и два сообщения остались на сервере.');
  }

  private get fixed() { return this.tried({ number: true, ask: true }); }
  private flip(run: Setup, name: Name): Setup { return { number: run.number, ask: run.ask, [name]: !run[name] }; }

  /** One change at a time, so that the reader can tell what each setting fixes. */
  private advice(run: Run) {
    if (!this.fixed) {
      if (run.number) return this.t(' Now change what your friend’s phone does.', ' Теперь измените, что делает телефон друга.');
      if (run.ask) return this.t(' Now change what your phone sends.', ' Теперь измените, что шлёт ваш телефон.');
      const half = this.tried({ number: true }) || this.tried({ ask: true });
      return half ? this.t(' Each setting fixes one of them. What if you change both?', ' Каждая настройка исправляет один из них. А если изменить обе?') : this.t(' Change one setting. Which failure will it fix?', ' Измените одну настройку. Какой сбой она исправит?');
    }
    const near = this.settings.find(n => !this.tried(this.flip(run, n))), next = near ? this.flip(run, near) : { number: !run.number, ask: !run.ask };
    const change = this.settings.filter(n => next[n] !== run[n]).map(n => this.option(n, next)).join(this.t(' and ', ' и '));
    return near || !this.tried(next) ? this.t(` To compare, choose ${change}.`, ` Для сравнения выберите ${change}.`) : '';
  }

  protected suggest(run: Run): Name[] {
    if (!this.fixed) return this.settings.filter(n => !run[n]);
    const near = this.settings.filter(n => !this.tried(this.flip(run, n)));
    // Only the setting the advice names.
    return near.length || this.runs.length === 4 ? near.slice(0, 1) : this.settings;
  }

  protected reply(choice: string) {
    return { right: choice === 'after', html: {
      new: this.t('<b>Not quite.</b> Emails that came while you were away stay on the server, like the two missed messages here.', '<b>Не совсем.</b> Письма, пришедшие за время похода, останутся на сервере, как два пропущенных сообщения здесь.'),
      all: this.t('<b>Not quite.</b> Nothing gets lost, but every email you already had will appear twice.', '<b>Не совсем.</b> Ничего не пропадёт, но все письма, которые уже были на телефоне, появятся второй раз.'),
      after: this.t('<b>Yes.</b> Asking this way brings back what you missed, and the numbers show which emails you already have.', '<b>Верно.</b> Такой запрос вернёт пропущенное, а по номерам видно, какие письма уже есть.'),
    }[choice]! + ' ' + this.t('Such problems always look the same: when a connection breaks, one thing may come twice and another may not come at all. These are two problems, and each needs its own fix.', 'Такие сбои всегда устроены одинаково: когда рвётся связь, одно может прийти дважды, а другое не прийти совсем. Это две разные беды, и лечить их надо по отдельности.') };
  }

  protected sceneLabel(run?: Run) {
    const name = this.t('Your phone, the server and your friend’s phone', 'Ваш телефон, сервер и телефон друга');
    return run ? name + this.t(`. Your friend got ${TOTAL - run.missing} of ${TOTAL} messages. Extra copies: ${run.copies}, missing: ${run.missing}. Sends and history requests: ${run.requests}`,
      `. Друг получил сообщений: ${TOTAL - run.missing} из ${TOTAL}. Лишних копий: ${run.copies}, не дошло: ${run.missing}. Отправок и запросов истории: ${run.requests}`) : name;
  }
  protected cells(r: Run) {
    const name = this.w.short(r);
    return `<td>${name[0].toUpperCase() + name.slice(1)}</td><td class="${r.copies ? 'bad' : 'good'}">${r.copies}</td><td class="${r.missing ? 'bad' : 'good'}">${r.missing}</td><td>${r.requests}</td>`;
  }

  protected draw() {
    const { scene, at: v, wide, w } = this;
    const s = scene.states.filter(x => x.at <= v).at(-1)!, blind = !!scene.mine;
    const W = wide ? 700 : 340, rowH = wide ? 27 : 25, top = wide ? 50 : 48, H = top + LINES * rowH + 26;
    const cols = wide ? [[1, 208], [247, 206], [491, 208]] : [[1, 126], [135, 98], [241, 98]];
    const size = wide ? 14 : 12.5, grey = 'var(--sl-color-gray-3)', dark = 'var(--sl-color-gray-1)', out: string[] = [];
    const mid = (c: number) => cols[c][0] + cols[c][1] / 2, y = (slot: number) => top + slot * rowH + rowH / 2;
    const gap = (c: number) => (cols[c][0] + cols[c][1] + cols[c + 1][0]) / 2;
    const base = (slot: number) => y(slot) + size * .35;
    const faded = (slot: number) => scene.focus && !scene.focus.includes(slot) ? .3 : 1;
    const box = (x: number, cy: number, width: number, fill: string, stroke: string, dash = false) =>
      `<rect x="${x}" y="${cy - rowH / 2 + 2}" width="${width}" height="${rowH - 4}" rx="${wide ? 10 : 8}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"${dash ? ' stroke-dasharray="4 3"' : ''}/>`;
    const { pen } = this;
    pen.font = `650 ${size}px ${getComputedStyle(this).fontFamily}`;
    const chars = (x: string) => pen.measureText(x).width, code = (m: number) => wide ? w.hash(m) : String(number(m));
    const pad = wide ? 11 : 5;

    const heads: [string, string, boolean][] = [[this.t('Your phone', 'Ваш телефон'), s.me, s.me === w.silent], [this.t('Server', 'Сервер'), s.server, s.server === w.nobody],
      [this.t(wide ? 'Your friend’s phone' : 'Friend', wide ? 'Телефон друга' : 'Друг'), s.friend, !s.online]];
    heads.forEach(([name, status, bad], c) => {
      const [x, width] = cols[c], off = c === 2 && !s.online;
      out.push(`<g opacity="${blind && c ? .2 : 1}"><rect x="${x}" y="1" width="${width}" height="${H - 2}" rx="${c === 1 ? 8 : 16}" fill="var(--sl-color-gray-7)" stroke="${off ? 'var(--bad)' : 'var(--sl-color-gray-4)'}"${off ? ' stroke-width="2" stroke-dasharray="6 4"' : ''}/>`,
        label(mid(c), 20, name, wide ? 15 : 13, undefined, 650, 'middle'), label(mid(c), wide ? 38 : 36, status, size, bad ? 'var(--bad)' : grey, bad ? 600 : 500, 'middle'), '</g>');
    });

    const mine = (l: Line, i: number) => {
      const [x0, width] = cols[0], right = x0 + width - (wide ? 8 : 5), numbered = this.setup.number;
      if (l.again) return label(right - pad, base(i), `↻ ${this.t('again', 'ещё раз')}${numbered ? `, ${code(l.message)}` : ''}`, size, 'var(--wait)', 600, 'end');
      const [sign, colour] = { ok: ['✓', 'var(--good)'], silent: ['?', 'var(--bad)'], wait: ['…', grey], '': ['', grey] }[l.mine];
      const badge = numbered ? chars(code(l.message)) + (wide ? 10 : 7) : 0, body = text(l.message, this.ru);
      const width2 = Math.min(width - (wide ? 16 : 10), chars(body) + badge + pad * 2 + (wide ? 24 : 19)), x = right - width2;
      return box(x, y(i), width2, 'var(--sl-color-accent-low)', 'none') + (numbered ? label(x + pad, base(i), code(l.message), size, 'var(--ask)', 700) : '')
        + label(x + pad + badge, base(i), body, size, 'var(--sl-color-white)') + label(right - pad, base(i), sign, size + 1, colour, 750, 'end');
    };
    const stored = (l: Line, i: number) => {
      const [x0] = cols[1], x = x0 + (wide ? 14 : 9);
      if (l.server === 'known') return label(x, base(i), this.t(`${code(l.message)} ${wide ? 'is already here' : 'is here'}`, `${code(l.message)} уже есть`), size, 'var(--ask)', 650);
      if (l.server !== 'saved') return '';
      const numbered = this.setup.number, twin = numbered && s.lines.some((o, k) => k > i && o.message === l.message && o.server === 'known');
      return (numbered ? label(x, base(i), code(l.message), size, 'var(--ask)', 700) : '') + label(x + (numbered ? chars(code(l.message)) + (wide ? 10 : 6) : 0), base(i), text(l.message, this.ru), size, dark)
        + (twin ? `<rect x="${x - (wide ? 5 : 3)}" y="${y(i) - rowH / 2 + 3}" width="${chars(code(l.message)) + (wide ? 10 : 6)}" height="${rowH - 6}" rx="5" fill="none" stroke="var(--ask)" stroke-width="1.5"/>` : '');
    };
    const theirs = (l: Line, i: number) => {
      if (!l.friend) return '';
      const [x0, width] = cols[2], x = x0 + (wide ? 8 : 4), body = text(l.message, this.ru);
      const [sign, colour, word] = { shown: ['', '', ''], copy: ['×2', 'var(--bad)', this.t('copy', 'копия')], held: ['…', grey, this.t('waiting', 'ждёт')], missed: ['✕', 'var(--bad)', this.t('missing', 'не дошло')],
        late: ['↓', 'var(--ask)', this.t('later', 'позже')] }[l.friend];
      const away = l.friend === 'missed' || l.friend === 'held', extra = sign ? chars(sign) + (wide ? 8 : 4) : 0, width2 = Math.min(width - (wide ? 16 : 8), chars(body) + pad * 2 + extra);
      return box(x, y(i), width2, away ? 'none' : 'var(--sl-color-gray-6)', colour || 'var(--sl-color-gray-5)', away)
        + label(x + pad, base(i), body, size, away ? colour : 'var(--sl-color-white)') + (sign ? label(x + width2 - pad, base(i), sign, size, colour, 750, 'end') : '')
        + (sign && wide ? label(x + width2 + 8, base(i), word, size, colour, 600) : '');
    };
    /** A break that no longer matters, because the message got through later, is faint. */
    const cut = (x: number, slot: number, past: boolean) => `<g opacity="${past ? .45 : 1}"><circle cx="${x}" cy="${y(slot)}" r="${wide ? 9 : 8}" fill="var(--sl-color-black)" stroke="var(--bad)" stroke-width="1.5"/>` + label(x, y(slot) + 4.5, '✕', 12.5, 'var(--bad)', 700, 'middle') + '</g>';
    s.lines.forEach((l, i) => {
      const o = faded(i);
      out.push(`<g opacity="${o}">${mine(l, i)}</g><g opacity="${blind ? .2 : o}">${stored(l, i)}${theirs(l, i)}${l.lost ? cut(gap(0), i, s.lines.some(o => o.message === l.message && o.mine === 'ok')) : ''}${l.friend === 'held' || l.friend === 'missed' || l.friend === 'late' ? cut(gap(1) - (wide || this.setup.number ? 0 : 4), i, l.friend === 'late') : ''}</g>`);
    });
    out.push(`<g opacity="${blind ? .2 : 1}">${label(mid(1), H - 11, this.t(`requests: ${s.requests}`, `запросов: ${s.requests}`), size, grey, 500, 'middle')}</g>`);

    for (const f of scene.flights) {
      if (v < f.a || v > f.end || v === scene.length) continue;
      const p = Math.min(1, (v - f.a) / (f.b - f.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const said = wide ? f.text.replace(/^(?=\d)/, this.t('#', '№ ')) : f.text;
      const width = f.kind === 'reply' ? 26 : chars(said) + 20, half = width / 2;
      // The reply leaves from the edge of the server and is lost on the road, not inside a phone.
      const from = f.kind === 'reply' ? cols[1][0] + half : f.kind === 'ask' ? Math.min(mid(2), W - half - 2) : mid(f.from);
      const to = f.lost ? gap(0) : f.kind === 'reply' ? cols[0][0] + cols[0][1] - half : mid(f.to);
      const x = f.lost ? from + (to - from) * p : from + (to - from) * ease, colour = f.kind === 'reply' ? 'var(--good)' : 'var(--ask)';
      out.push(`<rect x="${x - half}" y="${y(f.slot) - 12}" width="${width}" height="24" rx="12" fill="${colour}"/>`, label(x, base(f.slot), said, size, 'var(--sl-color-black)', 620, 'middle'));
    }
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = out.join('');

    const has = s.lines.filter(l => l.friend === 'shown' || l.friend === 'late').length, copies = s.lines.filter(l => l.friend === 'copy').length, missing = s.lines.filter(l => l.friend === 'missed').length, held = s.lines.filter(l => l.friend === 'held').length;
    const count = (n: number, name: string, colour: string) => `<span class="${n ? colour : ''}"><b>${n}</b> ${name}</span>`;
    const tally = blind ? '' : `<span>${this.t(wide ? 'Your friend has' : 'Friend has', 'У друга')}</span><span class="${has ? 'good' : ''}"><b>${has}</b> ${this.t(`of ${TOTAL}`, `из ${TOTAL}`)}</span>`
      + count(copies, copies === 1 ? this.t('extra copy', 'лишняя копия') : this.t('extra copies', 'лишних копий'), 'bad') + (held ? count(held, this.t('waiting', held === 1 ? 'ждёт' : 'ждут'), '') : count(missing, this.t('missing', 'не дошло'), 'bad'));
    if (this.$('tally').innerHTML !== tally) this.$('tally').innerHTML = tally;

    const key: [string, string, string][] = [['✓', 'good', wide ? this.t('the server has it', 'сервер сохранил') : this.t('on server', 'на сервере')], ...(this.setup.number ? [] : [['×2', 'bad', wide ? this.t('extra copy', 'лишняя копия') : this.t('copy', 'копия')] as [string, string, string]]),
      ['✕', 'bad', wide ? this.t('connection broke', 'связь прервалась') : this.t('cut off', 'обрыв')], ['…', 'sl-color-gray-3', wide ? this.t('waiting on the server', 'ждёт на сервере') : this.t('waiting', 'ждёт')],
      ...(this.setup.ask ? [['↓', 'ask', wide ? this.t('arrived later', 'дошло позже') : this.t('later', 'позже')] as [string, string, string]] : [])];
    const html = key.map(([sign, colour, name]) => `<span><i class="line" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;
  }
}
customElements.define('chat-lab', ChatLab);
