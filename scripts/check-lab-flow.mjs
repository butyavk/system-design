#!/usr/bin/env node
// Run against a static server for dist, including the project's base path.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, webkit } from 'playwright';
import { flowCaption, sampleAt } from '../labs/guide/flow/player.js';
import { mergePanelFlow } from '../labs/guide/flow/panel.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:4321/system-design/' },
    panel: { type: 'string' },
    out: { type: 'string', default: 'flow-screenshots' },
  },
});
const [slug] = positionals;
assert(/^[a-z0-9-]+$/.test(slug) && positionals.length === 1,
  'Usage: node scripts/check-lab-flow.mjs <slug> [--url base] [--panel url] [--out dir]');
const url = value => new URL(value.replace(/\/?$/, '/'));
const base = url(values.url);
const panel = values.panel && url(values.panel);
const data = JSON.parse(await readFile(new URL(`../labs/${slug}/flow/flow.json`, import.meta.url), 'utf8'));
await mkdir(values.out, { recursive: true });

const action = (flow, name) => flow.locator(`[data-action="${name}"]`);
const control = (flow, name) => flow.locator(`[data-control="${name}"]`);
const board = (flow, run) => flow.locator('.lf-board').filter({ visible: true }).and(flow.locator(`[data-run="${run}"]`));
const chooseRun = (flow, id) => control(flow, 'run').selectOption(id);
const clock = flow => flow.getAttribute('data-time');
const snap = (locator, name) => locator.screenshot({ path: join(values.out, `${slug}-${name}.png`), animations: 'disabled' });

async function scrub(flow, t) {
  await flow.locator('.lf-range').evaluate((range, value) => {
    range.value = String(value);
    range.dispatchEvent(new Event('input', { bubbles: true }));
  }, t);
  assert.equal(await clock(flow), String(t));
}

async function interactions(page, flow, recording, lang, width, reduced, keyShots) {
  const pair = recording.compare[0];
  const before = recording.runs.find(r => r.id === pair.before);
  const after = recording.runs.find(r => r.id === pair.after);
  await chooseRun(flow, before.id);
  const ranked = [...before.requests].sort((a, b) => a.rank - b.rank);
  const picker = control(flow, 'request');
  assert.deepEqual(await picker.locator('option').evaluateAll(items => items.map(item => item.value)), ['', ...ranked.map(r => r.id)]);
  const first = ranked[0];
  await picker.selectOption(first.id);
  // The story may already have selected this request, before its first event.
  await scrub(flow, first.events[0].t);
  const details = board(flow, before.id).locator('.lf-edge-detail');
  const opened = await details.evaluate(el => el.open);
  await details.locator('summary').press('Space');
  assert.equal(await details.evaluate(el => el.open), !opened);
  assert.equal(await flow.getAttribute('data-playing'), 'false');
  assert.equal(await flow.getAttribute('role'), 'group');
  assert.equal(await flow.locator('.lf-clock').evaluate(el => el.tagName), 'SPAN');
  await action(flow, 'log').first().click();
  await flow.focus();
  await page.keyboard.press('ArrowRight');
  const steps = await flow.evaluate((root, count) => {
    const token = root.querySelector('.lf-board:not([hidden]) .lf-token');
    return Array.from({ length: count - 1 }, (_, i) => {
      if (i) root.querySelector('[data-action=next]').click();
      return [Number(root.dataset.time), token.dataset.at, token.getAttribute('visibility'),
        root.querySelectorAll('[data-action=log]')[i + 1]?.getAttribute('aria-current')];
    });
  }, first.events.length);
  assert.deepEqual(steps, first.events.slice(1).map(e => [e.t, e.at, 'visible', 'step']));
  if (first.outcome === 'late') {
    assert.equal(await action(flow, 'log').last().getAttribute('data-tone'), 'warn');
    assert.equal(await board(flow, before.id).locator('.lf-token').getAttribute('data-tone'), 'warn');
  }
  const last = first.events.at(-1);
  await flow.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  assert.equal(await clock(flow), String(Math.max(0, last.t - 1000)));

  const cause = before.causes.find(c => c.tone === 'bad') || before.causes[0];
  const inside = Math.round((cause.from + cause.to) / 2);
  await scrub(flow, inside);
  const shown = board(flow, before.id);
  if (slug === 'replication-lag') {
    await shown.evaluate(async board => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const cards = [...board.querySelectorAll('.lf-node')].map(node => node.getBoundingClientRect());
      const paths = board.querySelectorAll('.lf-links .lf-wire');
      if (!paths.length) throw Error('missing connections');
      for (const path of paths) {
        if (!path.hasAttribute('d')) throw Error('missing route for ' + path.dataset.edge);
        for (let i = 0; i < path.getTotalLength(); i += 2) {
          const { x, y } = path.getPointAtLength(i).matrixTransform(path.getScreenCTM());
          if (cards.some(r => x > r.left && x < r.right && y > r.top && y < r.bottom))
            throw Error('connection crosses card: ' + path.dataset.edge);
        }
      }
    });
  }
  const call = shown.locator(`[data-cause="${cause.id}"]`);
  assert.ok(await call.isVisible());
  assert.equal(await call.locator('strong').textContent(), cause.title[lang === 'ru' ? 1 : 0]);
  const counters = sampleAt(before.samples, inside);
  const format = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format;
  const expectedCharts = recording.metrics.filter(m => m.chart).map(m => {
    const value = counters?.series?.[m.key];
    return value == null ? '—' : format(value);
  });
  assert.deepEqual(await flow.locator('.lf-chart-head strong').allTextContents(), expectedCharts);
  for (const node of recording.topology.nodes) {
    const expected = (node.gauges || []).map(g => {
      const value = counters?.nodes?.[node.id]?.[g.key];
      return value == null ? '—' : format(value) + (g.max ? '/' + format(g.max) : '');
    });
    const gauges = shown.locator(`[data-node="${node.id}"] > .lf-gauge, [data-replica="${node.id}"] > .lf-gauge`);
    if (expected.length) assert.deepEqual(await gauges.locator('.lf-gauge-value').allTextContents(), expected);
  }
  for (const [id, sample] of Object.entries(counters?.nodes || {})) {
    const node = shown.locator(`[data-node="${id}"], [data-replica="${id}"]`);
    if (sample.state && await node.count()) assert.equal(await node.getAttribute('data-state'), sample.state);
  }
  for (const cursor of await flow.locator('.lf-chart-cursor').all()) assert.equal(await cursor.getAttribute('data-time'), String(inside));
  const at = first.events.findLastIndex(e => e.t <= inside);
  if (at >= 0) assert.equal(await action(flow, 'log').nth(at).getAttribute('aria-current'), 'step');
  if (keyShots && lang === 'ru' && width === 390) await snap(shown, 'phone-ru-callout');
  const outside = cause.from > 0 ? cause.from - 1 : cause.to + 1;
  await scrub(flow, outside);
  assert.equal(await call.count(), 0);
  const plot = flow.locator('.lf-chart svg').first();
  if (await plot.count()) {
    const bounds = await plot.boundingBox();
    await plot.click({ position: { x: bounds.width / 2, y: bounds.height / 2 } });
    const extent = Math.max(...recording.runs.map(r => r.duration));
    assert.ok(Math.abs(Number(await clock(flow)) - extent / 2) < Math.max(75, extent / 100), 'chart click seeks the clock');
  }

  const twin = ranked.find(r => r.pair && after.requests.some(a => a.pair === r.pair));
  if (twin.id !== first.id) await picker.selectOption(twin.id);
  await scrub(flow, inside);
  await action(flow, 'compare').click();
  assert.equal(await flow.locator('.lf-board:visible').count(), width >= 900 ? 2 : 1);
  assert.equal(await flow.locator('.lf-sides').isVisible(), width < 900);
  assert.equal(await flow.locator('.lf-chart-run').textContent(), before.label[lang === 'ru' ? 1 : 0]);
  await scrub(flow, Math.max(...recording.runs.map(r => r.duration)));
  for (const key of pair.metrics) {
    const delta = flow.locator(`[data-metric="${key}"]`);
    assert.equal(await delta.getAttribute('data-before'), String(before.totals[key]));
    assert.equal(await delta.getAttribute('data-after'), String(after.totals[key]));
  }
  await scrub(flow, inside);
  if (keyShots && lang === 'en' && width === 1280) await snap(flow, 'desktop-en-compare');
  if (width < 900) await action(flow, 'after').click();
  else await chooseRun(flow, after.id);
  assert.equal(await flow.getAttribute('data-pair'), twin.pair);
  assert.equal(await clock(flow), String(inside));
  await action(flow, 'compare').click();

  const question = recording.questions.find(q => recording.runs.some(run => run.id === q.run));
  await chooseRun(flow, question.run);
  await scrub(flow, Math.max(0, question.t - 1));
  await flow.focus();
  await page.keyboard.press('Space');
  const quiz = flow.locator('.lf-question');
  await quiz.waitFor({ state: 'visible' });
  assert.equal(await flow.getAttribute('data-playing'), 'false');
  assert.equal(await clock(flow), String(question.t));
  assert.ok(await action(flow, 'play').isDisabled());
  assert.ok(await flow.locator('.lf-request-summary').isHidden());
  const answer = quiz.locator(`[data-choice="${question.answer}"]`);
  await answer.click();
  assert.ok(await action(flow, 'play').isEnabled());
  const run = recording.runs.find(r => r.id === question.run);
  assert.equal(await quiz.locator('.lf-explanation').textContent(), flowCaption(recording, run, question.explain, lang));
  assert.equal(await page.evaluate(({ slug, id }) => JSON.parse(sessionStorage.getItem(`lab-flow-answers:${slug}`))[id],
    { slug, id: question.id }), question.answer);
  if (keyShots && lang === 'en' && width === 1280) await snap(quiz, 'question-reveal');
  if (question.then) {
    await action(quiz, 'then').click();
    assert.equal(await flow.getAttribute('data-run'), question.then.run);
    assert.equal(await clock(flow), String(question.then.t));
  }

  assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), reduced);
  assert.ok(await flow.evaluate(node => node.scrollWidth <= node.clientWidth + 2), 'flow fits the viewport');
}

async function browserPage(browser, lang, width, reduced, test) {
  const context = await browser.newContext({
    viewport: { width, height: 960 },
    colorScheme: width === 390 ? 'dark' : 'light',
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    locale: lang,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  try {
    await test(page);
    assert.deepEqual(errors, [], 'browser console errors');
  } finally {
    await context.close();
  }
}

async function siteCase(browser, lang, width, reduced, keyShots) {
  await browserPage(browser, lang, width, reduced, async page => {
    const path = `${lang === 'ru' ? 'ru/' : ''}labs/${slug}/`;
    const response = await page.goto(new URL(path, base).href);
    assert.ok(response.ok(), `site page: HTTP ${response.status()}`);
    const shell = page.locator('lab-flow-view');
    const flow = shell.locator('.lab-flow');
    await shell.scrollIntoViewIfNeeded();
    await flow.waitFor();
    assert.equal(await flow.getAttribute('lang'), lang);

    const story = shell.locator('[data-panel=story]');
    if (data.story?.length) {
      assert.equal(await flow.getAttribute('data-playing'), 'false', 'initial page stays paused');
      for (const cue of data.story) {
        await story.locator(`[data-story-step="${cue.step}"]`).click();
        assert.equal(await flow.getAttribute('data-step'), cue.step);
        assert.equal(await flow.getAttribute('data-run'), cue.run);
        assert.equal(await flow.getAttribute('data-request'), cue.select || '');
        assert.ok(Number(await clock(flow)) >= cue.t && Number(await clock(flow)) <= (cue.until ?? cue.t));
        if (reduced) {
          assert.equal(await flow.getAttribute('data-playing'), 'false', 'reduced motion keeps cue paused');
          assert.equal(await clock(flow), String(cue.t));
        } else if (cue.until > cue.t && !data.questions.some(q => q.run === cue.run && q.t === cue.t)) {
          assert.equal(await flow.getAttribute('data-playing'), 'true', 'cue starts automatically');
        }
        const audio = story.locator('audio');
        if (await audio.count()) {
          const src = await audio.evaluate(audio => audio.src);
          const head = await page.request.head(src);
          assert.ok(head.ok(), `Narration HTTP ${head.status()}: ${src}`);
        }
      }
      if (keyShots && lang === 'en' && width === 1280) {
        const run = data.runs.find(run => run.id === data.story.at(-1).run);
        const cause = run.causes.find(c => c.tone === 'good') || run.causes[0];
        if (cause) await scrub(flow, Math.round((cause.from + cause.to) / 2));
        await snap(story, 'story-step');
      }
    }

    await shell.locator('[data-tab=explore]').click();
    await interactions(page, flow, data, lang, width, reduced, keyShots);
    await shell.locator('[data-tab=engineering]').click();
    const engineering = shell.locator('[data-panel=engineering]');
    const selected = await engineering.locator('select').inputValue();
    const run = data.runs.find(run => run.id === selected);
    assert.equal(await engineering.locator('table').first().locator('tbody tr').count(),
      run.requests.reduce((sum, req) => sum + req.events.length, 0));
    assert.equal(await engineering.locator('table').last().locator('tbody tr').count(), run.samples.length);
    assert.deepEqual(JSON.parse(await engineering.locator('pre').textContent()), run.config);
    if (keyShots && lang === 'en' && width === 1280) await snap(engineering, 'engineering-tab');
  });
}

async function panelCase(browser, lang, width, reduced, keyShots) {
  await browserPage(browser, lang, width, reduced, async page => {
    const [liveResponse, recordingResponse] = await Promise.all([
      page.request.get(new URL('api/flow', panel).href),
      page.request.get(new URL('flow/recording.json', panel).href),
    ]);
    assert.ok(liveResponse.ok(), `panel API: HTTP ${liveResponse.status()}`);
    const live = await liveResponse.json();
    const recording = recordingResponse.ok() ? await recordingResponse.json() : data;
    const merged = mergePanelFlow(recording, live);
    assert.ok(recordingResponse.ok(), `panel recording: HTTP ${recordingResponse.status()}`);
    assert.deepEqual(recording, data, 'panel serves the canonical recording');
    assert.ok(!merged.runs.some(run => run.live ?? run.active), 'wait for the panel run to finish before testing replay');
    const response = await page.goto(new URL(`trace?lang=${lang}`, panel).href);
    assert.ok(response.ok(), `Trace page: HTTP ${response.status()}`);
    const flow = page.locator('.lab-flow');
    await flow.waitFor();
    assert.equal(await flow.getAttribute('lang'), lang);
    await interactions(page, flow, merged, lang, width, reduced, false);
    for (const liveRun of live.runs) {
      const run = merged.runs.find(run => run.id === liveRun.id);
      assert.equal(run.source, liveRun.source ?? 'panel');
      await chooseRun(flow, run.id);
      const label = run.source === 'recording'
        ? (lang === 'ru' ? 'Запись' : 'Recording')
        : (lang === 'ru' ? 'Запуск в панели' : 'Panel run');
      assert.equal(await board(flow, run.id).locator('.lf-source').textContent(), label);
    }
    if (keyShots && lang === 'en' && width === 1280) {
      await chooseRun(flow, merged.compare[0].before);
      const run = merged.runs.find(r => r.id === merged.compare[0].before);
      await scrub(flow, (run.causes.find(c => c.tone === 'bad') || run.causes[0]).from);
      await action(flow, 'compare').click();
      await snap(page.locator('main'), 'panel-trace');
    }
  });
}

// Load the unbundled panel module on a controlled origin. No running lab or traffic required.
async function playerCases(browser) {
  await browserPage(browser, 'en', 1280, true, async page => {
    const origin = 'http://flow.test/';
    await page.route(origin + '**', async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (!file) return route.fulfill({ contentType: 'text/html', body: '<html lang="en"><main></main></html>' });
      assert.ok(['player.css', 'player.js', 'panel.js'].includes(file));
      await route.fulfill({ path: new URL('../labs/guide/flow/' + file, import.meta.url).pathname });
    });
    await page.goto(origin);
    await page.evaluate(async data => {
      const { createFlow, flowCaption } = await import('./player.js');
      const { mountPanelFlow } = await import('./panel.js');
      const root = document.querySelector('main');
      const check = (value, message) => { if (!value) throw Error(message); };
      const one = selector => root.querySelector(selector);
      const all = selector => [...root.querySelectorAll(selector)];
      const click = action => one(`[data-action="${action}"]`).click();
      const player = createFlow(root, { data });
      const extent = Math.max(...data.runs.map(r => r.duration));
      const [first, second] = data.runs;
      const format = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
      check(flowCaption(data, { totals: { n: 10000, v: 8.2 } }, ['', '{n} · {v}'], 'ru')
        === format.format(10000) + ' · 8,2', 'localized numbers');
      for (const q of data.questions) {
        const run = data.runs.find(r => r.id === q.run);
        player.setRun(run.id);
        const request = run.requests.find(r => r.events.at(-1).t > q.t) || run.requests[0];
        player.select(request.id);
        for (const time of [Math.max(0, q.t - 1), q.t]) {
          player.seek(time);
          const points = all('.lf-series').flatMap(line => [...line.points].map(p => p.x));
          check(points.every(x => x <= time / extent * 200 + .001), 'future chart at ' + q.id);
          check(all('.lf-window').length === run.causes.filter(c => c.from <= time).length, 'future cause');
          check(all('[data-action=log]').length === request.events.filter(e => e.t <= time).length, 'future event');
          check(!one('.lf-request-summary').textContent, 'outcome summary');
          check(one('[data-control=request]').selectedOptions[0].text === request.label[0], 'picker summary');
        }
        one(`[data-question="${q.id}"]`).click();
        one(`[data-choice="${q.answer}"]`).click();
        check(one('.lf-explanation').dataset.correct === 'true', 'answer ' + q.id);
      }
      check(!one('.lf-request-summary').hidden, 'reveal request after last answer');
      for (const pair of data.compare) {
        player.setRun(pair.before);
        player.compare(true);
        player.setRun(pair.after);
        check(all('.lf-board:not([hidden])').some(el => el.dataset.run === pair.after), 'comparison lost selection');
      }
      const missing = { ...second, id: 'no-twin', requests: [] };
      player.setData({ ...data, runs: [...data.runs, missing] });
      player.setRun(first.id);
      const paired = first.requests.find(r => r.pair);
      player.select(paired.id);
      player.compare(true);
      player.setRun(missing.id);
      check(!player.position().select && one('.lf-board').dataset.run === missing.id, 'unpaired run');
      check(one('[data-action=compare]').getAttribute('aria-pressed') === 'false', 'compare remained active');
      player.setRun(first.id);
      check(player.position().select === paired.id, 'missing twin on return');

      // Advance a real cue past its stop using a deterministic animation clock.
      const cue = data.story?.find(c => c.until > c.t + 1 && c.until < extent);
      if (cue) {
        player.applyCue(cue.step, { autoplay: false });
        player.seek(cue.t + 1);
        const original = window.requestAnimationFrame;
        let tick;
        window.requestAnimationFrame = fn => { tick = fn; return 0; };
        player.play();
        tick(0);
        tick(extent);
        window.requestAnimationFrame = original;
        check(player.position().t === extent, 'stale cue stop');
      }
      player.destroy();
      check(!root.childElementCount, 'destroy');
      sessionStorage.clear();

      // Simulate changing API responses, including an unchanged event at a shared timestamp.
      const q = data.questions[0];
      const source = data.runs.find(r => r.id === q.run);
      const live = { ...data.runs.find(r => r.id !== q.run), source: 'panel', live: true, now: 25 };
      const request = structuredClone(live.requests[0]);
      request.events.splice(1, 0, structuredClone(request.events[0]));
      live.requests = [request];
      let payload = { runs: [{ ...source, source: 'recording' }] };
      const originalFetch = window.fetch;
      const originalTimeout = window.setTimeout;
      let refresh;
      window.fetch = async url => new Response(JSON.stringify(url.includes('recording') ? data : payload));
      window.setTimeout = (fn, delay, ...args) => {
        if (delay === 1500 || delay === 350) { refresh = fn; return 0; }
        return originalTimeout(fn, delay, ...args);
      };
      const panel = mountPanelFlow(root);
      for (let i = 0; !refresh && i < 100; i++) await new Promise(resolve => originalTimeout(resolve, 5));
      const picker = one('[data-control=run]');
      picker.value = q.run;
      picker.dispatchEvent(new Event('change'));
      check(one('.lf-source').textContent === 'Recording', 'recording in panel');
      one(`[data-question="${q.id}"]`).click();
      check(!one('.lf-question').hidden, 'question opened');
      payload = { runs: [live] };
      await refresh();
      check(root.dataset.run === live.id && root.dataset.time === '25', 'follow new live run');
      check(one('.lf-question').hidden && !one('[data-action=play]').disabled, 'stale live question');
      const requests = one('[data-control=request]');
      requests.value = request.id;
      requests.dispatchEvent(new Event('change'));
      live.now++;
      await refresh();
      check(one('[data-action=log]').hasAttribute('aria-current'), 'poll reset equal-time event');
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      click('live');
      live.now++;
      await refresh();
      check(root.dataset.time === String(live.now), 'resume after page restore');
      panel.destroy();
      window.fetch = originalFetch;
      window.setTimeout = originalTimeout;
    }, data);
  });
}

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch();
  try {
    await playerCases(browser);
    console.log(`PASS player and panel transitions ${engine.name()}`);
    for (const lang of ['en', 'ru']) {
      for (const width of [1280, 390, 360]) {
        for (const reduced of [true, false]) {
          const label = `${engine.name()} ${lang} ${width}px ${reduced ? 'reduced motion' : 'motion'}`;
          const keyShots = engine === chromium && reduced;
          await siteCase(browser, lang, width, reduced, keyShots);
          console.log(`PASS site ${label}`);
          if (panel) {
            await panelCase(browser, lang, width, reduced, keyShots);
            console.log(`PASS panel ${label}`);
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
}
console.log(`Screenshots: ${values.out}`);
