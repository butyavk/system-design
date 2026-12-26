/**
 * The common part of the labs built around settings: change a setting, run, see what happened and why, compare.
 * A lab adds its own recording, scenes, texts and picture. Everything on the screen must come from the recording.
 */
import { fixed, glue } from './glue';
export interface Scene { length: number;
  /** From here on nothing new happens, so the player may hurry. */
  tail?: number;
  /** The moment the text is about, for readers who switched motion off; otherwise they see the end. */
  still?: number }
export interface Text { title: string; text: string }
/** A number in two runs: name, before, now, and whether more of it is better. */
export type Figure = [name: string, before: string | number, now: string | number, more?: boolean];
export interface Step<S extends Scene = Scene> extends Text { scene: S }

interface Line { text: string; worse: boolean; better: boolean; main: boolean }

/** [with 2 or more, with 1] */
const VERBS = [['ждут', 'ждёт'], ['ждали', 'ждал'], ['открыли', 'открыл'], ['дождались', 'дождался'], ['увидели', 'увидел']];

export abstract class LabShell<Setup extends object, Run extends Setup, S extends Scene> extends HTMLElement {
  protected ru = false;
  /** Every finished run in the order of the reader's clicks; the last one is the result on the screen. */
  protected history: Run[] = [];
  /** Runs whose explanation has been read, so a similar one may skip its start. */
  protected walked: Run[] = [];
  protected scene!: S;
  protected at = 0;
  protected step = -1;
  /** There is room for the wide picture. */
  protected wide = true;
  protected steps: Step<S>[] = [];
  private frame = 0;
  /** The explanation of the current result has been read. */
  private explained = false;
  /** The height the panel keeps while a run or its steps are shown. */
  private tallest = 0;
  /** The same for the steps: there may be less above the picture then, and more room for the text. */
  private walkTallest = 0;
  /** The longest text would push the picture off a phone, so the letters are a little smaller. */
  private tight = false;
  /** Measuring the panel with all the numbers in it. */
  private generous = false;
  /** On a low screen: the reader has gone to the settings from the conclusion. */
  private choosing = false;
  private hurry = false;
  private playing = false;
  private repeat = false;
  private span = innerWidth;
  /** The scene was on the screen before the phone was turned. */
  private seenNow = false;
  /** When the main button last changed its meaning by itself. */
  private switched = -Infinity;
  /** The latest press was not where the one before it was. */
  private apart = false;
  private moved = -Infinity;
  /** The page stands so that the whole picture is visible, but the top of the panel is not. */
  private raised = false;
  /** How much of the panel's reserved height a raised picture takes back, so that the button above it is not cut. */
  private lent = 0;
  private pressed = [0, 0];

  /** Names of the radio groups, which are also the keys of a setup. */
  protected abstract readonly settings: (keyof Setup & string)[];
  protected abstract parse(values: Record<string, string>): Setup;
  /** The recorded run for these settings. */
  protected abstract find(setup: Setup): Run;
  protected abstract whole(run: Run): S;
  /** The system before the start. */
  protected abstract idle(run: Run): S;
  protected abstract walk(run: Run): Step<S>[];
  protected abstract draw(): void;
  /** What one server does under the chosen settings; steps that the previous run did not have are marked. */
  protected abstract path(setup: Setup, before?: Setup): string;

  protected abstract bad(run: Run): boolean;
  /** The result worth ending with: after it the reader can compare the runs and answer the question. */
  protected abstract solved(run: Run): boolean;
  protected abstract option(setting: keyof Setup & string, value: Setup): string;
  /** “From → to” for one changed setting. */
  protected change(setting: keyof Setup & string, from: Setup, to: Setup) { return `${this.option(setting, from)} → ${this.option(setting, to)}`; }
  protected abstract runName(run: Setup): string;
  /** The variant on its own, as a heading; `runName` stands inside a sentence. */
  protected heading(run: Setup) { return this.runName(run); }
  /** Russian: a name in quotes needs a noun before it. */
  /** The variant after a colon: some labs put “the run” into the name itself. */
  private runOf(run: Setup) { return this.runName(run).replace(/^(the run|запуском) /, '').replace(/^[“«]\p{L}/u, s => s.toUpperCase()); }
  protected abstract readonly start: Text & { button: string };
  protected abstract running(run: Run): string;
  protected abstract hurrying(run: Run): Text;
  /** What the reader should wonder about before a run with a changed setting. */
  protected abstract question(): string;
  protected abstract resultTitle(run: Run): string;
  protected abstract outcome(run: Run): string;
  protected abstract again(): string;
  /** Numbers of two runs side by side. */
  protected abstract figures(before: Run, run: Run): Figure[];
  /** Why the numbers differ from the earlier run: it must be true for this very pair. */
  protected abstract reason(before: Run, run: Run): string;
  protected abstract conclusion(run: Run): Text;
  protected abstract cells(run: Run): string;
  protected abstract sceneLabel(run?: Run): string;
  protected abstract reply(choice: string): { right: boolean; html: string };
  protected note(_run?: Run) { return ''; }
  /** The settings worth changing after this run's conclusion; they are highlighted. */
  protected suggest(_run: Run): string[] { return this.settings; }

  connectedCallback() {
    if (this.dataset.ready) return;
    this.dataset.ready = 'true';
    this.ru = this.lang === 'ru';
    this.querySelector('.setup')!.addEventListener('change', () => {
      this.changed();
      if (this.$('main').getBoundingClientRect().bottom > innerHeight) this.reveal(this.$('main'), 'end');
    });
    this.$('quiz').addEventListener('change', e => this.answer((e.target as HTMLInputElement).value));
    this.$('main').addEventListener('click', () => this.next());
    // The panel may grow under the pointer between the two halves of a double click, and the second one would select a word.
    this.addEventListener('mousedown', e => { if (e.detail > 1 && this.recent) e.preventDefault(); });
    this.$('return').addEventListener('click', () => this.toSetup());
    addEventListener('scroll', () => this.below(), { passive: true });
    this.$('ask').addEventListener('click', () => {
      this.moved = performance.now();
      // At once: a tap on an answer that is still sliding into place would miss it.
      this.$('quiz').scrollIntoView({ behavior: 'instant' });
      this.$('quiz').querySelector('h2')!.focus({ preventScroll: true });
    });
    // The page moves by itself after some buttons: the second half of a double tap must not hit what has come under the finger.
    this.addEventListener('click', e => {
      // A click on a label brings a second one, on its input, at the same point.
      if (e.target instanceof HTMLInputElement) return;
      this.apart = !!e.detail && Math.hypot(e.clientX - this.pressed[0], e.clientY - this.pressed[1]) >= 24;
      if (!e.detail) return;
      if (performance.now() - this.moved < 700 && !this.apart) {
        e.preventDefault();
        e.stopPropagation();
      } else this.pressed = [e.clientX, e.clientY];
    }, true);
    this.addEventListener('keydown', () => { this.dataset.keys = ''; });
    this.addEventListener('pointerdown', () => { delete this.dataset.keys; });
    this.$('back').addEventListener('click', () => {
      if (this.fresh) return;
      if (this.step > 0) this.show(this.step - 1);
      else if (this.explained && !this.above) this.run();
      else if (this.finale && !this.explained) this.toRuns();
      else {
        this.toSetup();
        for (const set of this.querySelectorAll('fieldset')) set.classList.add('invite');
      }
    });
    new ResizeObserver(() => requestAnimationFrame(() => {
      if (this.roomy !== this.wide) { this.wide = this.roomy; this.draw(); }
    })).observe(this.querySelector('.stage')!);
    new IntersectionObserver(([e]) => { if (innerWidth === this.span) this.seenNow = e.intersectionRatio > .3; }, { threshold: [0, .3, .6] }).observe(this.$('scene'));
    // The header with the button that closes the menu may be far above a turned screen.
    matchMedia('(orientation: portrait)').addEventListener('change', () => document.querySelector<HTMLElement>('#starlight__sidebar:popover-open')?.hidePopover());
    addEventListener('resize', () => {
      if (innerWidth === this.span) return;
      this.$('scene').style.maxHeight = '';
      const busy = this.playing || this.step >= 0 || this.settled && !this.explained;
      if (busy) this.reserve();
      else Object.assign(this, { tallest: 0, walkTallest: 0, tight: false });
      this.update();
      if (busy && this.seenNow) this.toStage(true);
      // WebKit keeps the old height of the picture on a turned screen until it is drawn again.
      if (!this.playing) requestAnimationFrame(() => this.draw());
      this.span = innerWidth;
    });
    this.wide = this.roomy;
    this.foldMenu();
    // Browsers may restore the chosen settings after the script has drawn the first picture.
    addEventListener('pageshow', () => { if (!this.playing && this.step < 0) this.changed(); });
    this.reset();
    this.update();
  }

  /** On a phone on its side the site menu opens from its button (lab.css); the theme itself allows that only on narrow screens. */
  private foldMenu() {
    const low = matchMedia('(max-height: 480px) and (min-width: 50rem)'), wide = matchMedia('(min-width: 50em)');
    const fold = () => {
      const pane = document.getElementById('starlight__sidebar');
      if (pane && wide.matches) pane.popover = low.matches ? 'auto' : null;
    };
    // The theme resets the same attribute on its own media event, so ours goes after it.
    const later = () => setTimeout(fold);
    for (const query of [low, wide]) query.addEventListener('change', later);
    void customElements.whenDefined('sl-sidebar-pane').then(fold);
  }

  disconnectedCallback() { cancelAnimationFrame(this.frame); }

  protected t(en: string, ru: string) { return glue(this.ru ? ru : en); }
  /** In Russian the verb of a counter agrees with its number: “21 ждёт”, “22 ждут”. */
  protected agree(counter: HTMLElement, n: number) {
    if (!this.ru) return;
    const from = n % 10 === 1 && n % 100 !== 11 ? 1 : 0;
    const texts = document.createTreeWalker(counter, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) for (const pair of VERBS) {
      const node = texts.currentNode as globalThis.Text, had = node.data, now = had.replace(new RegExp(`${pair[1 - from]}(?![а-яё])`), pair[from]);
      if (now !== had) node.data = now;
    }
  }
  protected $(name: string) { return this.querySelector<HTMLElement>(`[data-${name}]`)!; }
  protected seconds(ms: number, digits = 1) {
    const s = fixed(ms, digits);
    return this.ru ? `${s.replace('.', ',')}\u00a0с` : `${s}\u00a0s`;
  }
  protected get last() { return this.history.at(-1); }
  protected get setup(): Setup {
    return this.parse(Object.fromEntries(this.settings.map(n => [n, this.querySelector<HTMLInputElement>(`input[name=${n}]:checked`)!.value])));
  }
  protected same(a: Setup, b: Setup) { return this.settings.every(n => a[n] === b[n]); }
  protected tried(part: Partial<Setup>) { return this.history.some(r => (Object.keys(part) as (keyof Setup)[]).every(n => r[n] === part[n])); }
  protected get runs() { return [...new Set(this.history)]; }
  /** The result on the screen belongs to the chosen settings. */
  private get settled() { return !!this.last && this.same(this.last, this.setup); }
  /** The wide picture; an upright screen has the height for the narrow one with larger letters (lab.css has the same limits). */
  private get roomy() { return this.querySelector('.stage')!.clientWidth > (innerHeight > innerWidth ? 42 : 38) * parseFloat(getComputedStyle(document.documentElement).fontSize); }
  private get recent() { return performance.now() - this.switched < 600; }
  /** The buttons have just changed their meaning: the second half of a double click must not hit the new one. A press somewhere else is not a double click. */
  private get fresh() { return this.recent && !this.apart; }
  /** The right result has been compared with something, so the table and the question below are worth a look. */
  private get finale() { return !!this.last && this.solved(this.last) && this.runs.length > 1; }

  /** Something to compare, including a good result. */
  private get complete() { return this.runs.length > 1 && this.runs.some(r => this.solved(r)); }
  /** A phone on its side: the settings and the conclusion do not fit together. */
  protected get low() { return innerHeight <= 480 && innerWidth >= 640; }

  /** The conclusion asks for a new setting, the settings are above the screen, and the main button already leads to the table. */
  private get above() { return this.low && this.complete; }

  private reset() {
    this.scene = this.idle(this.find(this.setup));
    this.at = 0;
    this.draw();
  }

  /** The finished run, as the reader sees it between the walks. */
  private rest() {
    this.scene = this.whole(this.last!);
    this.at = this.scene.length;
    this.draw();
  }

  private changed() {
    cancelAnimationFrame(this.frame);
    this.step = -1;
    this.choosing = false;
    if (this.settled) this.rest();
    else this.reset();
    this.update();
  }

  private next() {
    if (this.fresh) return;
    if (this.playing) return this.finish();
    if (this.step >= 0) return this.step < this.steps.length - 1 ? this.show(this.step + 1) : this.closeWalk();
    if (!this.settled) return this.run();
    if (!this.explained) return this.explain();
    if (this.complete) return this.toRuns();
    this.toSetup();
    this.choosing = true;
    this.update();
  }

  /** The buttons stick to the bottom of the screen while the table is read, and a table cut between two rows looks complete. */
  private below() {
    if (!this.$('log').classList.contains('reading')) return;
    // The empty strip under the last line of a row may be out of sight.
    const edge = this.$('return').parentElement!.getBoundingClientRect().top, n = [...this.querySelectorAll('tbody tr')].filter(row => row.getBoundingClientRect().bottom - parseFloat(getComputedStyle(row.children[0]).paddingBottom) - 3 > edge).length;
    this.$('below').textContent = n ? this.t(`↓ ${n} more below`, `↓ ниже ещё ${n}`) : '';
  }

  private toRuns() {
    this.moved = performance.now();
    // A long table is read from its beginning, and the way to the question stays at the bottom of the screen meanwhile.
    const log = this.$('log');
    log.classList.add('reading');
    this.reveal(log);
    this.below();
    log.querySelector('h2')!.focus({ preventScroll: true });
  }

  private explain() {
    this.steps = this.walk(this.last!);
    this.switched = performance.now();
    if (!this.tallest) this.reserve();
    this.toStage();
    this.show(0);
  }

  /**
   * The buttons and the picture must stay in place from the start of a run to its last step, so the panel takes the height
   * of the longest text at once: the result and the steps are known before the show.
   */
  private reserve() {
    const { history, playing, explained, steps, step, scene, at } = this, guide = this.querySelector<HTMLElement>('.guide')!;
    if (!this.settled) this.history = [...history, this.find(this.setup)];
    const whole = this.whole(this.last!), walk = this.walk(this.last!), views = [{ playing: true, step: -1 }, { playing: false, step: -1 }, ...walk.map((_, i) => ({ playing: false, step: i }))];
    // The counters above the picture take the most room at the end, and the room for the text depends on them.
    Object.assign(this, { playing: false, step: -1, scene: whole, at: whole.length });
    this.draw();
    this.fit(() => views.map(view => {
      // The texts may depend on the scene, and a turned phone measures them in the middle of a step.
      Object.assign(this, { explained: false, steps: walk, scene: walk[view.step]?.scene ?? whole, ...view });
      this.update();
      return guide.offsetHeight;
    }));
    let longest = 0, room = Infinity;
    const measure = () => {
      longest = 0, room = Infinity;
      walk.forEach(({ scene }, step) => {
        Object.assign(this, { playing: false, scene, step, at: 0 });
        this.update();
        this.draw();
        const box = guide.getBoundingClientRect();
        longest = Math.max(longest, box.height);
        room = Math.min(room, this.space - (this.$('scene').getBoundingClientRect().bottom - box.bottom));
      });
    };
    this.classList.remove('crowded');
    measure();
    // A lab may hide what its steps do not need above the picture (`crowded` in its styles).
    if (Math.max(longest, this.tallest) - room > 4) {
      this.classList.add('crowded');
      measure();
    }
    // The longest step hides the last lines of the picture anyway. If they are two at most, every step does the same: a picture that jumps is harder to compare.
    this.walkTallest = Math.max(this.tallest, Math.floor(longest - room > 32 ? room : longest));
    Object.assign(this, { history, playing, explained, steps, step, scene, at });
    this.draw();
  }

  /** The height of the window under the header when the guide stands at the top. */
  private get space() { return this.under(this.low ? undefined : this.querySelector('.guide')!); }
  private under(el?: Element) {
    const px = (el: Element, name: 'scrollPaddingTop' | 'scrollMarginTop') => parseFloat(getComputedStyle(el)[name]) || 0;
    return innerHeight - px(document.documentElement, 'scrollPaddingTop') - (el ? px(el, 'scrollMarginTop') : 0);
  }

  private fit(measure: () => number[]) {
    const guide = this.querySelector<HTMLElement>('.guide')!;
    this.tallest = this.walkTallest = 0;
    this.tight = false;
    this.classList.remove('cramped');
    let heights = measure();
    // Not at the cost of the picture: on a small phone it matters more than a steady panel.
    const room = this.space - (this.$('scene').getBoundingClientRect().bottom - guide.getBoundingClientRect().bottom);
    if (Math.max(...heights) > room) {
      this.tight = true;
      heights = measure();
    }
    const cramped = !this.low && Math.max(...heights) > room + 1;
    this.classList.toggle('cramped', cramped);
    if (cramped) heights = measure();
    // The comparison also goes into the panel, as far as the picture stays on the screen.
    this.generous = true;
    const longest = Math.max(...measure(), ...heights);
    this.generous = false;
    this.tallest = Math.min(longest, Math.max(Math.min(...heights), room));
  }

  private run() {
    this.$('log').classList.remove('reading');
    if (document.activeElement === this.$('back')) {
      this.$('main').hidden = false;
      this.$('main').focus({ preventScroll: true });
    }
    this.playing = true;
    this.lent = 0;
    this.hurry = false;
    this.switched = performance.now();
    this.repeat = this.settled;
    this.explained = false;
    this.scene = this.whole(this.find(this.setup));
    this.step = -1;
    this.$('scene').style.maxHeight = '';
    this.reserve();
    this.update();
    // The picture of the run may be taller than the one it replaces.
    if (!this.still) this.at = 0;
    this.draw();
    this.play(() => this.finish(), this.toStage() ? 600 : 0);
  }

  private finish() {
    cancelAnimationFrame(this.frame);
    this.playing = false;
    this.$('scene').style.maxHeight = '';
    this.switched = performance.now();
    this.at = this.scene.length;
    if (!this.settled) this.history.push(this.find(this.setup));
    this.draw();
    this.update();
    // The comparison makes the panel taller; whoever is watching the picture must not lose its lower half.
    const top = this.querySelector('.guide')!.getBoundingClientRect().top;
    if (this.raised || top >= 0 && top < innerHeight / 2 && this.$('scene').getBoundingClientRect().bottom > innerHeight) this.toStage(this.raised);
    this.raised = false;
  }

  private show(step: number) {
    const fromBack = document.activeElement === this.$('back');
    // A double click must not jump over a step.
    this.switched = performance.now() - 250;
    this.step = step;
    this.scene = this.steps[step].scene;
    this.update();
    if (!step && fromBack) {
      this.switched = performance.now();
      this.$('main').focus({ preventScroll: true });
    }
    if (this.$('scene').getBoundingClientRect().bottom > innerHeight || this.querySelector('.guide')!.getBoundingClientRect().top < 0) this.toStage(true);
    this.play();
  }

  private closeWalk() {
    cancelAnimationFrame(this.frame);
    this.explained = true;
    this.choosing = false;
    this.switched = performance.now();
    this.walked.push(this.last!);
    this.step = -1;
    this.rest();
    this.update();
    if (this.low) return this.toStage(true);
    const guide = this.querySelector('.guide')!, { top, bottom } = guide.getBoundingClientRect();
    this.toSetup();
    // The settings to change are above the conclusion. When both do not fit, the conclusion wins: it has not been read yet.
    if (bottom - this.form.getBoundingClientRect().top > this.space) this.reveal(guide, bottom - top > this.space ? 'start' : 'end');
  }

  private play(done?: () => void, delay = 0) {
    cancelAnimationFrame(this.frame);
    if (this.still) {
      this.at = this.scene.still ?? this.scene.length;
      this.draw();
      return done?.();
    }
    // Counting frames, not the clock, pauses the scene while the tab is hidden or frozen.
    let before = performance.now(), wait = delay;
    this.at = 0;
    const tick = (now: number) => {
      const passed = Math.max(0, Math.min(100, now - before));
      before = now;
      // The open menu covers the picture.
      if (document.querySelector('#starlight__sidebar:popover-open')) return this.frame = requestAnimationFrame(tick);
      if (wait > 0) wait -= passed;
      else this.at = Math.min(this.scene.length, this.at + passed * (this.hurry ? 3 : 1));
      if (!this.hurry && this.playing && this.at > (this.scene.tail ?? Infinity) && this.scene.length - this.at > 1500) {
        this.hurry = true;
        this.update();
      }
      this.draw();
      if (this.at < this.scene.length) this.frame = requestAnimationFrame(tick);
      else done?.();
    };
    this.frame = requestAnimationFrame(tick);
  }

  /** The reader asked for no motion: only the last frame is seen. */
  protected get still() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
  private reveal(el: Element, block: ScrollLogicalPosition = 'start') { el.scrollIntoView({ block, behavior: this.still ? 'auto' : 'smooth' }); }

  /** Brings the guide and the stage into view, with the settings if they fit too; says whether the page had to move. */
  private toStage(force = false) {
    const setup = this.form, bottom = this.$('scene').getBoundingClientRect().bottom, legend = Math.max(bottom, this.$('key').getBoundingClientRect().bottom);
    const hidden = force || this.querySelector('.stage')!.getBoundingClientRect().bottom > innerHeight;
    const { space } = this, scene = this.$('scene').getBoundingClientRect();
    // On the smallest phones and with the largest letters a run needs its picture more than the text above it.
    this.raised = this.playing && !this.low && bottom - this.querySelector('.guide')!.getBoundingClientRect().top > space && scene.height < space;
    if (this.raised) {
      const guide = this.querySelector<HTMLElement>('.guide')!;
      this.lent = Math.ceil(bottom - guide.getBoundingClientRect().top - space);
      guide.style.minHeight = `${this.tallest - this.lent}px`;
      // When that is not enough, the picture gets a little smaller, and then loses a strip at the bottom: a cut button is worse.
      const over = () => this.$('scene').getBoundingClientRect().bottom - guide.getBoundingClientRect().top - space;
      if (over() > 0) this.$('scene').style.maxHeight = `${Math.floor(Math.max(scene.height * .85, scene.height - over()))}px`;
      if (over() > 1 && over() < 60) this.reveal(guide);
      // WebKit misses the edge of an SVG by up to 23 px in scrollIntoView.
      else scrollTo({ top: scrollY + this.$('scene').getBoundingClientRect().bottom - innerHeight, behavior: this.still ? 'auto' : 'smooth' });
    }
    else if (hidden) this.reveal(legend - setup.getBoundingClientRect().top <= this.under(setup) ? setup : this.querySelector(this.low ? '.duo' : '.guide')!);
    return hidden;
  }

  /** Where the settings begin; the form itself may have no box of its own (lab.css). */
  private get form() { return this.querySelector('fieldset')!; }

  private toSetup() {
    this.moved = performance.now();
    this.$('log').classList.remove('reading');
    this.reveal(this.form);
    (this.querySelector<HTMLInputElement>('.invite input:checked') ?? this.querySelector<HTMLInputElement>('input:checked')!).focus({ preventScroll: true });
  }

  private differs(a: Setup, b: Setup) { return this.settings.filter(n => a[n] !== b[n]); }
  /** The latest run that differs from this setup in one setting only; otherwise simply the latest one. */
  private base(setup: Setup, runs = this.history) { return runs.findLast(r => this.differs(r, setup).length === 1) ?? runs.at(-1)!; }

  /** The run this one is compared with. */
  protected compared(run: Run): Run | undefined {
    const earlier = this.history.slice(0, -1).filter(r => !this.same(r, run));
    return earlier.length ? this.base(run, earlier) : undefined;
  }
  /** The setting differs from the run this one is compared with, so its steps are shown again, even if they have been read before. */
  protected fromBase(run: Run, name: keyof Setup) {
    const prev = this.compared(run);
    return !!prev && prev[name] !== run[name];
  }

  /** What changed since an earlier run: the reason in a sentence or two, then the numbers one by one. */
  private compare(run: Run): [text: string, figures: Line[]] {
    const earlier = this.history.slice(0, -1).filter(r => !this.same(r, run)), prev = this.base(run, earlier);
    const parts = [];
    // Without this line “as before” would be read as the latest run.
    if (prev !== earlier.at(-1)) parts.push(this.wide ? this.t(`Compared with your earlier run: ${this.runOf(prev)}.`, `Сравниваем с вашим запуском: ${this.runOf(prev)}.`) : this.t(`Compared with ${this.runOf(prev)}.`, `Сравнение: ${this.runOf(prev)}.`));
    else if (this.differs(prev, run).length > 1) parts.push(this.t('You changed two settings at once.', 'Изменили сразу две настройки.'));
    parts.push(this.reason(prev, run));
    // The numbers stay on one line. Names are left to wrap: a glued line wider than a phone would break inside a word.
    // What changed goes first: a phone may have room for one line only.
    const figures = this.figures(prev, run).sort((a, b) => +(a[1] === a[2]) - +(b[1] === b[2]));
    // “No” stands for something that never happened.
    const size = (v: string | number) => /^(no|нет)$/.test(String(v)) ? Infinity : parseFloat(String(v).replace(/[^\d.,−-]/g, '').replace(this.ru ? '' : /,(?=\d{3}(?!\d))/g, '').replace('−', '-').replace(',', '.')) || 0;
    const [main, ...others] = figures.map(([name, before, now, more], i) => ({
      text: `${name}: ${before === now ? this.t(`still ${now}`, `${now}, как и\u00a0было`) : `${before} → ${now}`.replaceAll(' ', '\u00a0')}`,
      worse: more ? size(now) < size(before) : size(now) > size(before),
      better: before !== now && (more ? size(now) > size(before) : size(now) < size(before)),
      main: !i, same: before === now, grew: size(now) / size(before),
    }));
    // Then the biggest price: a smaller one may have to give way.
    others.sort((a, b) => +a.same - +b.same || +b.worse - +a.worse || (a.worse ? b.grew - a.grew || 0 : 0));
    return [parts.join(' '), main ? [main, ...others] : []];
  }

  private answer(choice: string) {
    const { right, html } = this.reply(choice), reply = this.$('reply');
    this.$('quiz').dataset.quiz = right ? 'right' : 'wrong';
    reply.innerHTML = html;
    if (reply.getBoundingClientRect().bottom > innerHeight) this.reveal(reply, 'end');
  }

  private say({ title, text }: Text, main: string, figures: Line[] = []) {
    this.$('title').textContent = title;
    this.$('text').textContent = text;
    this.$('text').hidden = false;
    for (const place of this.querySelectorAll<HTMLElement>('[data-figures]')) {
      place.replaceChildren(...figures.map(({ text, worse, better, main }) => Object.assign(document.createElement('span'), { textContent: text, className: [worse && 'worse', better && 'better', main && 'chief'].filter(Boolean).join(' ') })));
      place.hidden = !figures.length;
      place.classList.remove('lead');
    }
    const button = this.$('main') as HTMLButtonElement;
    button.hidden = !main;
    button.textContent = main;
  }

  /** The numbers take the free lines of the panel. The rest go under the picture on a phone, and on a wide screen they are in the table of the runs. */
  private raiseFigures(guide: HTMLElement) {
    const [panel, stage] = [...this.querySelectorAll<HTMLElement>('[data-figures]')];
    if (!this.tallest && !this.generous || panel.hidden) return;
    // There may be room for one line only, and what got worse is the price the reader must not miss.
    // What it was paid for comes next, the main number if that is the one: without it an improvement with a price looks like a plain loss.
    for (const place of [panel, stage]) {
      const [price, ...others] = place.querySelectorAll('.worse'), main = place.querySelector('.chief'), gain = place.querySelector('.chief.better') ?? place.querySelector('.better');
      place.prepend(...new Set([price, gain, main, ...others].filter(line => !!line)));
    }
    const show = (n: number) => {
      [...panel.children].forEach((line, i) => { (line as HTMLElement).hidden = i >= n; });
      [...stage.children].forEach((line, i) => { (line as HTMLElement).hidden = i < n; });
      panel.classList.toggle('lead', n > 0);
      stage.hidden = n === stage.children.length;
    };
    // One line of the price goes up even when it does not fit, and so does one line of what got better.
    let n = panel.children.length;
    const run = this.last, others = this.history.slice(0, -1).filter(r => run && !this.same(r, run));
    // On a phone the name of the run it is compared with takes the place of the second line, and the smallest phones have room for one anyway.
    const least = Math.min(this.classList.contains('cramped') || !this.wide && run && others.length && this.base(run, others) !== others.at(-1) ? 1 : 2, +!!panel.querySelector('.worse') + +!!panel.querySelector('.better'));
    for (show(n); !this.generous && n > least && guide.offsetHeight > this.tallest + 1;) show(--n);
    // The lines that must stay may be one too many for the picture: smaller letters make up for it.
    if (!this.generous && guide.offsetHeight > this.tallest + 1) guide.classList.add('tight');
    if (n > 1) for (const place of [panel, stage]) place.prepend(...place.querySelectorAll('.chief'));
  }

  private update() {
    const run = this.last, setup = this.setup, walking = this.step >= 0, { settled } = this;
    const result = settled && !this.playing && !walking;
    const invited = result && this.explained ? this.suggest(run!) : [];
    const guide = this.querySelector<HTMLElement>('.guide')!;
    guide.classList.toggle('fresh', !run || this.playing);
    this.classList.remove('long');
    this.classList.toggle('start', !run && !this.playing);
    // The reader is at the settings: on a small phone the button stands right under them.
    this.classList.toggle('choose', !this.playing && !walking && (!settled || this.explained));
    // On a low screen, too, but only once something has changed: the conclusion stands next to the picture.
    this.classList.toggle('pick', this.low && !!run && !this.playing && !walking && !settled);
    guide.classList.toggle('bad', result && !this.explained && this.bad(run!));
    for (const input of this.querySelectorAll<HTMLInputElement>('.setup input')) input.disabled = this.playing;
    for (const set of this.querySelectorAll<HTMLElement>('fieldset')) set.classList.toggle('invite', invited.includes(set.dataset.group!));
    const back = this.$('back');
    back.hidden = walking ? this.step === 0 : !settled || this.playing;
    back.textContent = walking ? this.t('Back', 'Назад') : result && this.explained && !this.above ? this.still ? this.t('Show the result', 'Показать итог') : this.t('Replay the same run', 'Повторить тот же показ') : this.finale && !this.explained ? this.t('Compare', 'Сравнить') : this.t('Back to settings', 'К настройкам');
    const { complete } = this;
    // New steps are marked against the same run the text compares with.
    this.classList.toggle('walking', walking);
    this.$('path').innerHTML = this.path(setup, run && !settled ? this.base(setup) : run);
    this.$('quiz').hidden = this.$('ask').hidden = !complete;
    this.$('scene').setAttribute('aria-label', this.sceneLabel(result ? run : undefined));
    this.$('note').textContent = this.note(settled && !this.playing ? run : undefined);
    this.log();

    // The picture must not jump while it moves: the panel keeps its height when its text gets shorter.
    const kept = this.playing || walking || result && !this.explained;
    guide.classList.toggle('tight', kept && this.tight);
    guide.style.minHeight = kept && this.tallest ? `${walking ? this.walkTallest : this.tallest - (this.playing ? this.lent : 0)}px` : '';
    const { button } = this.start, skip = this.t('Skip to the result', 'Сразу к итогу');
    if (this.playing) {
      // The settings are above the screen by now, so the title names what is running.
      const now = this.find(setup), name = this.heading(now);
      this.say(this.hurry ? this.hurrying(now) : { title: name.replace(/\p{L}/u, c => c.toUpperCase()), text: this.running(now) }, skip);
      // On a small phone the hint must not push the picture down: it stays only where the panel has free lines.
      const hint = this.$('text'), over = () => !this.tallest || guide.offsetHeight > this.tallest + 1;
      hint.hidden = false;
      if (this.classList.contains('cramped') && over()) {
        // The last sentence says where to look, and it may still fit on its own.
        // If it does not, the first one is shorter: it says how the time runs.
        const whole = hint.textContent!;
        for (const part of [/[^.]+\.$/, /^.*?\.(?=\s)/]) if (over()) hint.textContent = whole.match(part)?.[0].trim() ?? '';
        hint.hidden = over();
      }
    }
    else if (walking) {
      const { title, text } = this.steps[this.step];
      this.say({ title: this.steps.length < 2 ? title : title + this.t(`, step\u00a0${this.step + 1}\u00a0of\u00a0${this.steps.length}`, `, шаг\u00a0${this.step + 1}\u00a0из\u00a0${this.steps.length}`), text },
        this.step === this.steps.length - 1 ? this.t('Conclusion', 'К выводу') : this.t('Next step', 'Дальше'));
    } else if (!run) this.say(this.start, button);
    else if (!settled) {
      const base = this.base(setup), parts = this.differs(base, setup).map(n => this.change(n, base, setup));
      const you = this.t('You changed: ', 'Вы изменили: ') + parts.join('; ');
      if (parts.length > 1) this.say({ title: you, text: this.t('Two settings at once. It will be harder to tell which one made the difference.', 'Сразу две настройки. Так труднее понять, какая из них повлияла.') }, button);
      else if (base === run) this.say({ title: you, text: this.t('Everything else stays the same. ', 'Всё остальное как было. ') + this.question() }, button);
      else this.say({ title: this.t(`This run will be compared with ${this.runOf(base)}`, `Сравним с запуском: ${this.runOf(base)}`), text: this.t(`One difference: ${parts}. `, `Отличие одно: ${parts}. `) + this.question() }, button);
    } else if (!this.explained) {
      const first = !this.history.some(r => !this.same(r, run));
      const [text, figures] = this.repeat ? [`${this.again()} ${this.outcome(run)}`] : first ? [this.outcome(run)] : this.compare(run);
      this.say({ title: this.resultTitle(run), text }, this.bad(run) ? this.t('Show why', 'Показать почему') : this.t('How it works', 'Как это работает'), figures);
      this.raiseFigures(guide);
    } else this.say(this.conclusion(run), complete ? this.t('Compare and answer', 'Сравнить и ответить') : this.low && !this.choosing ? this.t('Back to settings', 'К настройкам') : '');
    // Below the settings a long conclusion in large letters may push its own buttons off the screen: then they go above it.
    if (settled && !this.playing && !walking && this.explained) this.classList.toggle('long', guide.getBoundingClientRect().bottom - this.form.getBoundingClientRect().top > this.space);
  }

  private log() {
    this.$('log').hidden = !this.history.length;
    this.$('return').hidden = this.runs.length < 2;
    // The table opens at its end, so the heading that stays in sight says how many runs there are.
    if (this.runs.length > 1) this.querySelector('thead th')!.textContent = this.t(`What you ran, ${this.runs.length}\u00a0in\u00a0all`, `Что запускали, всего\u00a0${this.runs.length}`);
    this.querySelector('tbody')!.innerHTML = this.runs.map(r => `<tr class="${r === this.last ? 'last' : ''}">${this.cells(r)}</tr>`).join('');
    // With large letters on a phone every number stands under the name of the run, next to the name of its column.
    const names = [...this.querySelectorAll('thead th')].map(th => (th.querySelector('.less') ? th.querySelector('.more')! : th).textContent!.trim());
    for (const row of this.querySelectorAll('tbody tr')) [...row.children].forEach((cell, i) => i && cell.setAttribute('data-name', names[i]));
  }
}

/** SVG text for the pictures. */
/** A number of errors with the sign from the legend. A bare “!6” reads as 16. */
export const errorCount = (x: number, y: number, n: number, size: number, anchor: 'start' | 'middle' | 'end') => {
  const r = size * .46, width = r * 2 + size * (.16 + .6 * String(n).length), left = x - (anchor === 'end' ? width : anchor === 'middle' ? width / 2 : 0);
  return `<circle cx="${left + r}" cy="${y - size * .35}" r="${r}" fill="var(--bad)"/>${label(left + r, y - size * .35 + size * .27, '!', size * .76, 'var(--sl-color-black)', 750, 'middle')}`
    + label(left + width, y, String(n), size, 'var(--bad)', 680, 'end');
};

export const label = (x: number, y: number, s: string, size: number, fill = 'var(--sl-color-gray-1)', weight = 500, anchor = 'start') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}">${s.replace('<', '&lt;')}</text>`;
