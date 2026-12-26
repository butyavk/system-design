/** The rolling update lab: its texts and picture. */
import { OLD, PEOPLE, REPEATS, WARMUP, find, idle, lost, path, plural, walk, whole, words, type Leave, type Run, type Scene, type Setup, type Start, type Tone } from './rollout';
import { LabShell, label, type Figure } from './shell';

const COLOUR: Record<Tone, string> = { ask: 'none', check: 'ask', ok: 'good', cold: 'wait', early: 'bad', lost: 'bad' };
const SIGN: Record<Tone, string> = { ask: '', check: '?', ok: '✓', cold: '…', early: '!', lost: '✕' };

class RolloutLab extends LabShell<Setup, Run, Scene> {
  private spaced?: { scene: Scene; messages: Scene['messages'] };
  protected readonly settings: ('start' | 'leave')[] = ['start', 'leave'];
  protected parse(v: Record<string, string>) { return { start: v.start as Start, leave: v.leave as Leave }; }
  protected find(setup: Setup) { return find(setup); }
  private get w() { return words(this.ru); }
  protected whole(run: Run) { return whole(run); }
  protected idle(run: Run) { return idle(run); }
  protected walk(run: Run) {
    const read = (name: 'start' | 'leave') => !this.fromBase(run, name) && this.walked.some(r => r[name] === run[name]);
    return walk(run, this.ru, { start: read('start'), leave: read('leave') });
  }
  protected path(setup: Setup, before?: Setup) { return path(setup, this.ru, before); }

  protected bad(run: Run) { return run.errors > 0; }
  protected solved(run: Run) { return !run.errors; }
  protected option(setting: 'start' | 'leave', s: Setup) {
    const name = setting === 'start' ? this.w.start[s.start] : this.w.leave[s.leave];
    return this.t(`“${name}”`, `«${name}»`);
  }
  private short(s: Setup) {
    return `${s.start === 'now' ? this.t('new right after start', 'новая сразу после запуска') : this.t('new when ready', 'новая, когда готова')}, ${s.leave === 'kill' ? this.t('old off at once', 'старая уходит сразу') : this.t('old finishes', 'старая доделывает')}`;
  }
  protected runName(r: Setup) { return this.t(`“${this.short(r)}”`, `«${this.short(r)}»`); }
  protected heading(r: Setup) { return this.short(r); }
  private people(n: number) { return this.t(`${n} ${n === 1 ? 'person' : 'people'}`, `${n} ${plural(n, 'человек', 'человека', 'человек')}`); }

  protected get start() { return this.w.go; }
  protected running(run: Run) {
    return this.t('Shown about 2.5× slower. ', 'Замедлено примерно в 2,5 раза. ') + (run.start === 'now' ? this.t('Watch where the dispatcher sends people while the new copies warm up.', 'Следите, куда диспетчер шлёт людей, пока новые копии прогреваются.')
      : run.leave === 'kill' ? this.t('Watch the people an old copy is serving when it is switched off.', 'Следите, что станет с людьми, когда выключат старую копию.')
        : this.t('Watch when an old copy leaves.', 'Следите, когда уходит старая копия.'));
  }
  protected hurrying(run: Run) {
    return { title: this.t('Only new copies are left', 'Остались только новые копии'), text: run.errors ? this.t('They are warm now, and there are no more errors, so we sped this up.', 'Они прогрелись, ошибок больше нет. Показываем быстрее.')
      : this.t('Everything goes on as before, so we sped this up.', 'Дальше всё идёт как обычно. Показываем быстрее.') };
  }
  protected question() { return this.t('How many errors will be left, and how long will the update take?', 'Сколько останется ошибок и сколько продлится обновление?'); }
  protected resultTitle(run: Run) {
    return run.errors ? this.t(`${this.people(run.errors)} got an error`, `${this.people(run.errors)} ${plural(run.errors, 'получил', 'получили', 'получили')} ошибку`) : this.t('Not a single error', 'Ни одной ошибки');
  }
  protected again() { return this.t('The same recording once more.', 'Та же запись ещё раз.'); }

  protected outcome(run: Run) {
    if (run.start === 'now') return run.leave === 'kill'
      ? this.t(`${this.people(run.cold)} came to new copies that had not warmed up. Old copies caused ${lost(run)} more errors: they were switched off while still needed.`, `${this.people(run.cold)} ${plural(run.cold, 'пришёл', 'пришли', 'пришли')} к новым копиям, а те ещё не прогрелись. Ещё ${lost(run)} ${plural(lost(run), 'ошибку', 'ошибки', 'ошибок')} дали старые копии: их выключили, когда они ещё были нужны.`)
      : this.t('The old copies let nobody down. All the errors come from the new ones: people were sent to them before they had warmed up.', 'Старые копии никого не подвели. Все ошибки от новых: людей к ним слали, пока те ещё прогревались.');
    return run.leave === 'kill'
      ? this.t('The new copies had warmed up before anyone came to them. All the errors come from the old ones: they were switched off while still needed.', 'К приходу людей новые копии уже прогрелись. Все ошибки от старых: их выключили, когда они ещё были нужны.')
      : this.t(`All ${PEOPLE} people got an answer. The update reported “done” after ${this.seconds(run.took)}, and at least one extra copy was running all that time.`, `Ответ получили все ${PEOPLE} человек. Отчёт «готово» пришёл через ${this.seconds(run.took)}, и всё это время работала хотя бы одна лишняя копия.`);
  }

  protected figures(prev: Run, run: Run): Figure[] {
    const rows: Figure[] = [[this.t('Errors', 'Ошибки'), prev.errors, run.errors],
      [this.t('From new copies', 'От новых копий'), prev.cold, run.cold], [this.t('From old copies', 'От старых копий'), lost(prev), lost(run)],
      [this.t('Time until “done” is reported', 'Время до отчёта «готово»'), this.seconds(prev.took), this.seconds(run.took)]];
    return rows.filter(([, a, b]) => a !== 0 || b !== 0);
  }

  protected reason(prev: Run, run: Run) {
    const waits = run.start === 'ready', polite = run.leave === 'finish';
    if (prev.leave === run.leave) return waits && !polite
      ? this.t(`Now people come to a new copy only after it has warmed up, but that takes longer. And the old copies are still switched off while serving people.`, `Теперь к новой копии идут, только когда она прогрелась, поэтому обновление длится дольше. А старые по-прежнему выключают, пока они ещё отвечают людям.`) + this.drift(prev, run)
      : waits
      ? this.t('Now people come to a new copy only after it has warmed up, so the update takes longer.', 'Теперь к новой копии идут, только когда она прогрелась, поэтому обновление длится дольше.') + this.drift(prev, run)
      : this.t('The update no longer waits for the new copies to warm up. It is faster, but people come to them too early.', 'Обновление больше не ждёт, пока новые копии прогреются. Это быстрее, но люди приходят к ним слишком рано.') + this.drift(prev, run);
    if (prev.start === run.start) return (polite
      ? this.t('An old copy now stays on until it has answered everyone who came to it.', 'Теперь старая копия выключается, только когда ответит всем, кто к ней пришёл.')
        + (run.start === 'now' ? this.t(` The price: up to ${run.pods.length} copies are on for over a second, because Kubernetes starts the next new copy without waiting for the old ones to leave.`, ` Цена: больше секунды включено до ${run.pods.length} копий, потому что Kubernetes запускает следующую новую, не дожидаясь ухода старых.`) : '')
      : this.t('Now the old copies are switched off while they are still serving people, and the dispatcher keeps sending people to them for another 0.3 s.', 'Теперь старые копии выключают, пока они ещё отвечают людям, а диспетчер ещё 0,3 с шлёт к ним новых.')) + this.drift(prev, run);
    if (waits) return polite ? this.t('Both causes are gone: the new copies warm up first, and the old ones finish their work.', 'Ушли обе причины: новые копии сначала прогреваются, а старые доделывают начатое.')
      : this.t('The new copies now warm up first, but the old ones are switched off while still serving people. One cause has replaced the other.', 'Новые копии теперь сначала прогреваются, но старые выключают, пока они ещё отвечают людям. Одна причина сменила другую.');
    return polite ? this.t('The old copies now finish their work, but people come to the new ones too early. One cause has replaced the other.', 'Старые копии теперь доделывают начатое, но люди приходят к новым слишком рано. Одна причина сменила другую.')
      : this.t('Now both causes are at work: people come to cold copies, and the old ones are switched off while still needed.', 'Теперь действуют обе причины: люди приходят к непрогретым копиям, а старые выключают, когда они ещё нужны.');
  }

  /** A small difference the reader may wonder about. */
  private drift(prev: Run, run: Run) {
    if (prev.leave === run.leave && lost(run) && lost(prev) > lost(run)) return this.t(' The old copies were serving fewer people this time, so they caused slightly fewer errors.', ' Старые копии на этот раз отвечали меньшему числу людей, и ошибок от них чуть меньше.');
    if (prev.leave === run.leave && lost(prev) && lost(prev) < lost(run)) return this.t(' The old copies were serving more people this time, so they caused slightly more errors.', ' Старые копии на этот раз отвечали большему числу людей, и ошибок от них чуть больше.');
    if (prev.start === run.start && this.seconds(prev.took) !== this.seconds(run.took)) return this.t(' The small difference in time is due to chance.', ' Небольшая разница во времени случайна.');
    return '';
  }

  protected conclusion(run: Run) {
    const title = run.start === 'now' && run.leave === 'kill' ? this.t('Two causes, not one', 'Причин две, а не одна') : run.errors ? this.t('Half the job', 'Половина дела') : this.t('No errors, but it takes longer', 'Ошибок нет, но это дольше');
    return { title, text: `${this.lesson(run)} ${this.advice(run)}`.trim() };
  }

  private lesson(run: Run) {
    if (run.start === 'now' && run.leave === 'kill') return this.t('Both versions work fine. The errors come from the swap itself: people are sent to a new copy too early, and an old one is switched off too early.',
      'Обе версии исправны. Ошибки даёт сама замена: к новой копии людей пускают слишком рано, а старую слишком рано выключают.');
    if (run.start === 'now') return this.t('The old copies leave properly. But a program that has started is not yet a program that can answer.', 'Старые копии уходят аккуратно. Но «запустилась» ещё не значит «может отвечать».');
    if (run.leave === 'kill') return this.t('The new copies start work on time. But an old one is still serving people, and more are on the way.', 'Новые копии вступают в работу вовремя. Но старая копия ещё отвечает людям, и к ней идут новые.');
    const fast = find({ start: 'now', leave: run.leave }).took;
    return this.t(`The price is time: the report “done” comes after ${this.seconds(run.took)}, and without waiting for readiness after ${this.seconds(fast)}. The three new copies warm up one after another, ${this.seconds(WARMUP)} each, and there has to be room for extra copies.`,
      `Цена — время: отчёт «готово» приходит через ${this.seconds(run.took)}, а без ожидания готовности — через ${this.seconds(fast)}. Три новые копии прогреваются по очереди, каждая ${this.seconds(WARMUP)}, и всё это время нужно место для лишних копий.`);
  }

  /** One change at a time from the current setup, so that the reader can tell what made the difference. */
  private advice(run: Run) {
    if (run.start === 'now' && run.leave === 'kill') return this.t('Change one setting. Which errors will go away?', 'Измените одну настройку. Какие ошибки уйдут?');
    if (run.errors) {
      const setting = run.start === 'now' ? 'start' : 'leave', next = this.flip(run, setting), name = this.option(setting, next);
      return this.tried(next) ? this.t(`Change this back to ${name}.`, `Верните ${name}.`) : this.t(`Now choose ${name}.`, `Теперь выберите ${name}.`);
    }
    const missed = this.missed(run);
    return missed ? this.t(`To compare, choose ${this.option(missed, this.flip(run, missed))}.`, `Для сравнения выберите ${this.option(missed, this.flip(run, missed))}.`) : '';
  }
  private flip(run: Setup, setting: 'start' | 'leave'): Setup {
    return setting === 'start' ? { start: run.start === 'now' ? 'ready' : 'now', leave: run.leave } : { start: run.start, leave: run.leave === 'kill' ? 'finish' : 'kill' };
  }
  /** A setting whose single change from here has not been tried. */
  private missed(run: Run) { return this.settings.find(s => !this.tried(this.flip(run, s))); }
  protected suggest(run: Run): string[] {
    if (!run.errors) return [this.missed(run)].filter(x => x !== undefined);
    if (run.start === 'now' && run.leave === 'kill') return this.settings;
    return [run.start === 'now' ? 'start' : 'leave'];
  }

  protected reply(choice: string) {
    return { right: choice === 'both', html: {
      wait: this.t('<b>Only half of it.</b> The new barista will be ready, but the unfinished order is still left behind, along with the guest who was waiting for it.', '<b>Только половина.</b> Новый бариста встретит гостей готовым, но недоделанный заказ всё равно бросят, и гость останется без кофе.'),
      both: this.t('<b>Yes.</b> Guests go to the new barista only when the machine is hot, and the old one leaves after the last order. The price: for a while you pay for two.', '<b>Верно.</b> К новому гости идут, когда машина уже горячая, а старый уходит после последнего заказа. Цена: какое-то время платите двоим.'),
      night: this.t('<b>Not quite.</b> Fewer guests will notice, but each of those who come at that moment will still be left without coffee.', '<b>Не совсем.</b> Пострадает меньше гостей, но те, кто придёт в эту минуту, всё равно останутся без кофе.'),
    }[choice]! + ' ' + this.t('When one replaces another, check both ends: is the new one ready, and has the old one finished?', 'Когда один сменяет другого, проверяйте оба конца: готов ли новый и закончил ли старый.') };
  }

  protected note(run?: Run) {
    if (!run?.errors) return '';
    const [from, to] = run.spread.errors;
    return from === to ? '' : this.t(` The number of errors changes a little from one run to the next: in ${REPEATS} runs we got ${from} to ${to}.`, ` От прогона к прогону число ошибок немного меняется: за ${REPEATS} прогонов выходило от ${from} до ${to}.`);
  }
  protected sceneLabel(run?: Run) {
    return run ? this.t(`The dispatcher, three old copies and three new ones. Errors from new copies: ${run.cold}, from old copies: ${lost(run)}, the update took ${this.seconds(run.took)}`,
      `Диспетчер, три старые копии и три новые. Ошибок от новых копий: ${run.cold}, от старых: ${lost(run)}, обновление заняло ${this.seconds(run.took)}`)
      : this.t('The dispatcher, three old copies and three new ones', 'Диспетчер, три старые копии и три новые');
  }
  protected cells(r: Run) {
    const name = this.short(r), cell = (n: number) => `<td class="${n ? 'bad' : 'good'}">${n}</td>`;
    return `<td>${name[0].toUpperCase()}${name.slice(1)}</td>${cell(r.errors)}${cell(r.cold)}${cell(lost(r))}<td class="${r.took > 1000 ? 'slow' : ''}">${this.seconds(r.took)}</td>`;
  }

  private readonly sideways = matchMedia('(max-height: 480px) and (min-width: 672px)');

  /** The end is shown faster, and there people would merge into a column. The ones who would cover the previous one on the same road are left out. */
  private thinned(scene: Scene) {
    if (this.spaced?.scene === scene) return this.spaced.messages;
    const last = new Map<string, number>();
    const messages = [...scene.messages].sort((a, b) => a.a - b.a).filter(m => {
      const road = `${m.copy} ${m.out}`;
      if (m.label || m.tone === 'check') return true;
      if (m.a - (last.get(road) ?? -Infinity) < (m.b - m.a) * (m.out ? .36 : .56)) return false;
      last.set(road, m.a);
      return true;
    });
    this.spaced = { scene, messages };
    return messages;
  }

  protected draw() {
    const { scene, at: v, wide } = this, out: string[] = [];
    const gray = 'var(--sl-color-gray-3)', line = 'var(--sl-color-gray-4)', small = wide ? 14 : 12.5;
    const W = wide ? 700 : 340, gap = wide ? 16 : 7, boxW = (W - 2 * gap) / 3, boxH = wide ? 74 : 61, tight = this.sideways.matches, lane = tight ? 27 : wide ? 46 : 37, deskH = wide ? 38 : tight ? 26 : 31;
    const deskY = boxH + lane, newY = deskY + deskH + lane, H = newY + boxH, pad = wide ? 13 : 8;
    const inside = (i: number) => scene.people.filter(p => p.copy === i && p.there <= v && p.left > v).length;
    const wrong = (i: number) => scene.people.filter(p => p.copy === i && p.kind !== 'ok' && p.left <= v).length;
    const now = scene.clock(v), listed = scene.copies.filter(c => c.added <= v && c.removed > v).length;

    scene.copies.forEach((copy, i) => {
      const old = i < OLD, x = i % OLD * (boxW + gap), y = old ? 0 : newY, cx = x + boxW / 2;
      const there = copy.from <= v, dead = copy.dead <= v, cold = there && copy.warm > v, leaving = copy.stop <= v && !dead;
      const sends = copy.added <= v && copy.removed > v, wasted = sends && (dead || cold);
      const colour = dead ? sends ? 'bad' : 'none' : cold || leaving ? 'wait' : there ? 'good' : 'none';
      const fade = scene.focus && !scene.focus.includes(i) ? .4 : 1, y1 = old ? deskY : deskY + deskH, y2 = old ? boxH : newY;
      if (sends) {
        const tip = old ? 7 : -7, c = wasted ? 'var(--bad)' : line;
        out.push(`<g opacity="${fade}" stroke="${c}" fill="none" stroke-width="${wasted ? 2 : 1.5}"><path d="M${cx} ${y1}V${y2 + tip / 3.5}" ${wasted ? 'stroke-dasharray="4 4"' : ''}/><path d="M${cx - 5} ${y2 + tip}L${cx} ${y2 + tip / 7}L${cx + 5} ${y2 + tip}"/></g>`);
      }
      const n = inside(i), errors = wrong(i), number = i % OLD + 1;
      const name = old ? this.t(`Old copy ${number}`, `Старая ${number}`) : this.t(`New copy ${number}`, `Новая ${number}`);
      const state = !there ? this.t('not started', 'не запущена') : dead ? this.t('✕ switched off', '✕ выключена')
        : cold ? this.t('warming up', 'прогревается') : leaving && !n ? this.t('leaving', 'уходит') : leaving ? this.t(wide ? `leaving, finishing: ${n}` : `finishing: ${n}`, wide ? `уходит, доделывает: ${n}` : `доделывает: ${n}`)
          : !sends && !old ? this.t('✓ ready', '✓ готова') : n ? this.t(`✓ serving: ${n}`, `✓ отвечает: ${n}`) : this.t('✓ free', '✓ свободна');
      // Copies outside the story step back, but a reader still has to see what they are busy with.
      out.push(`<g><rect opacity="${fade}" x="${x + 1}" y="${y + 1}" width="${boxW - 2}" height="${boxH - 2}" rx="9" fill="${there && !dead ? 'var(--sl-color-gray-7)' : 'none'}" stroke="var(--${colour === 'none' ? 'sl-color-gray-4' : colour})" stroke-width="${there ? 1.75 : 1}" ${there && !dead ? '' : 'stroke-dasharray="5 4"'}/>`,
        label(x + pad, y + (wide ? 24 : 19), name, wide ? 15 : 13, there && !dead && fade === 1 ? undefined : gray, 650),
        label(x + pad, y + (wide ? 43 : 35), state, small, `var(--${colour === 'none' ? 'sl-color-gray-3' : colour})`, 600));
      if (errors) out.push(label(x + pad, y + (wide ? 61 : 50), this.t(`errors: ${errors}`, `ошибок: ${errors}`), small, 'var(--bad)', 680));
      if (cold) {
        const k = Math.max(0, Math.min(1, (now - (this.pod(i)?.started ?? 0)) / WARMUP)), w = boxW - 2 * pad, by = y + boxH - (wide ? 8 : 6);
        out.push(`<rect x="${x + pad}" y="${by}" width="${w}" height="3" rx="1.5" fill="var(--sl-color-gray-5)"/><rect x="${x + pad}" y="${by}" width="${w * k}" height="3" rx="1.5" fill="var(--wait)"/>`);
      }
      out.push('</g>');
    });

    const total = scene.copies.filter(c => c.from <= v && c.dead > v).length;
    out.push(`<rect x="1" y="${deskY}" width="${W - 2}" height="${deskH}" rx="9" fill="var(--sl-color-gray-7)" stroke="${line}"/>`,
      label(pad, deskY + deskH / 2 + 5, this.t('Dispatcher', 'Диспетчер'), wide ? 15 : 13, undefined, 650),
      label(W - pad, deskY + deskH / 2 + 5, this.t(`sends people to ${listed} ${listed === 1 ? 'copy' : 'copies'}`, `шлёт людей к ${listed} ${plural(listed, 'копии', 'копиям', 'копиям')}`), small, gray, 500, 'end'));

    for (const m of this.thinned(scene)) {
      if (v < m.a || v > m.end) continue;
      const p = Math.min(1, (v - m.a) / (m.b - m.a)), ease = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2, k = m.out ? ease : 1 - ease;
      const old = m.copy < OLD, colour = `var(--${COLOUR[m.tone]})`, size = wide ? 14 : 12.5, h = wide ? 24 : 21;
      const cx = m.copy % OLD * (boxW + gap) + boxW / 2, room = m.label ? h / 2 + 1 : wide ? 8 : 7;
      const y1 = old ? deskY - room : deskY + deskH + room, y2 = old ? boxH + room : newY - room, y = y1 + (y2 - y1) * k;
      const quiet = m.tone === 'ask' || m.tone === 'check';
      if (m.label) {
        const w = Math.max(h, m.label.length * size * .58 + 16);
        out.push(`<rect x="${cx - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${quiet ? 'var(--sl-color-black)' : colour}" stroke="${colour}" stroke-width="1.5"/>`,
          label(cx, y + size * .35, m.label, size, quiet ? 'var(--sl-color-white)' : 'var(--sl-color-black)', 620, 'middle'));
        continue;
      }
      const x = cx + (m.out ? -1 : 1) * (wide ? 17 : 15);
      out.push(m.out ? `<circle cx="${x}" cy="${y}" r="${wide ? 5 : 4.5}" fill="var(--sl-color-gray-2)"/>`
        : `<circle cx="${x}" cy="${y}" r="${wide ? 8 : 7.5}" fill="${colour}"/>${label(x, y + 4, SIGN[m.tone], 11.5, 'var(--sl-color-black)', 750, 'middle')}`);
    }

    const done = scene.report <= v, before = now < 0;
    // The report may come long before the update is really over.
    // Kubernetes reports success after a run with errors too, and there the picture must not praise it.
    const settled = done && !this.shown.errors && scene.copies.every((c, i) => i < OLD ? c.dead <= v : c.from <= v && c.warm <= v) ? '✓ ' : '';
    out.push(label(2, H + 21, before ? this.t(`The update starts in ${this.seconds(-now)}`, `До обновления ${this.seconds(-now)}`) : done && this.step >= 0 ? this.t(`${this.seconds(now)} passed. Reported “done” at ${this.seconds(this.took)}`, `Прошло ${this.seconds(now)}. Отчёт «готово» был на ${this.seconds(this.took)}`) : done ? this.t(`${settled}Reported “done” in ${this.seconds(this.took)}`, `${settled}Отчёт «готово» через ${this.seconds(this.took)}`)
      : this.t(`Updating for ${this.seconds(Math.min(now, this.took))}`, `Обновляется ${this.seconds(Math.min(now, this.took))}`), small, settled ? 'var(--good)' : gray, done ? 620 : 500),
    label(W - 2, H + 21, this.step >= 0 && !wide ? this.t(`Copies on: ${total}`, `Копий: ${total}`) : this.t(`Copies switched on: ${total}`, `Копий включено: ${total}`), small, total > OLD ? 'var(--wait)' : gray, total > OLD ? 620 : 500, 'end'));
    const svg = this.$('scene');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + 28}`);
    svg.innerHTML = out.join('');

    // The replies have the same signs as the counters above the picture.
    const key: [string, string, string, string?][] = [['', 'none', this.t('people on the way', 'люди в пути'), 'dot'], ['', 'bad', this.t('sent in vain', 'отправлен зря'), 'dash']];
    const html = key.map(([sign, colour, name, kind]) => `<span><i class="${kind ?? ''}" style="--c:var(--${colour})">${sign}</i>${name}</span>`).join('');
    if (this.$('key').innerHTML !== html) this.$('key').innerHTML = html;

    const here = scene.people.filter(p => p.come <= v), ended = here.filter(p => p.end <= v), failed = here.filter(p => p.kind !== 'ok' && p.left <= v); // At the same moment as on the card of the copy.
    const groups = { ok: ended.filter(p => p.kind === 'ok').length, cold: failed.filter(p => p.kind === 'cold').length, lost: failed.filter(p => p.kind !== 'cold').length };
    for (const [name, n] of Object.entries(groups)) {
      this.querySelector<HTMLElement>(`[data-bar] .${name}`)!.style.width = `${100 * n / PEOPLE}%`;
      const number = this.querySelector<HTMLElement>(`[data-counts] .${name}`)!;
      number.querySelector('b')!.textContent = String(n);
      number.classList.toggle('zero', !n);
    }
    this.$('came').textContent = this.t(`People so far: ${here.length} of ${PEOPLE}`, `Пришло людей: ${here.length} из ${PEOPLE}`);
  }
  private get took() { return this.shown.took; }
  private pod(i: number) { return this.shown.pods[i]; }
  /** The run whose scene is on the screen. */
  private get shown() { return find(this.setup); }
}
customElements.define('rollout-lab', RolloutLab);
