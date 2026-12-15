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
  // The first choice may already be selected. The log is also a seek control.
  await action(flow, 'log').first().click();
  for (const [index, event] of first.events.entries()) {
    assert.equal(await clock(flow), String(event.t));
    const token = board(flow, before.id).locator('.lf-token');
    assert.equal(await token.getAttribute('data-at'), event.at);
    assert.equal(await token.getAttribute('visibility'), 'visible');
    assert.equal(await action(flow, 'log').nth(index).getAttribute('aria-current'), 'step');
    if (first.events[index + 1]) {
      if (index === 0) {
        await flow.focus();
        await page.keyboard.press('ArrowRight');
      } else await action(flow, 'next').click();
    }
  }
  const last = first.events.at(-1);
  await flow.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  assert.equal(await clock(flow), String(Math.max(0, last.t - 1000)));

  const cause = before.causes.find(c => c.tone === 'bad') || before.causes[0];
  const inside = Math.round((cause.from + cause.to) / 2);
  await scrub(flow, inside);
  const shown = board(flow, before.id);
  const call = shown.locator(`[data-cause="${cause.id}"]`);
  assert.ok(await call.isVisible());
  assert.equal(await call.locator('strong').textContent(), flowCaption(recording, before, cause.title, lang, null, cause));
  const counters = sampleAt(before.samples, inside);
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
  for (const key of pair.metrics) {
    const delta = flow.locator(`[data-metric="${key}"]`);
    assert.equal(await delta.getAttribute('data-before'), String(before.totals[key]));
    assert.equal(await delta.getAttribute('data-after'), String(after.totals[key]));
  }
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
  const answer = quiz.locator(`[data-choice="${question.answer}"]`);
  await answer.click();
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

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch();
  try {
    for (const lang of ['en', 'ru']) {
      for (const width of [1280, 390]) {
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
