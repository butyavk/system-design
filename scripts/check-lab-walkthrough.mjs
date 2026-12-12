#!/usr/bin/env node
// Start Chat Delivery and set PANEL_URL. For all labs, set LAB_PANEL_URLS to a JSON file mapping lab IDs to panel URLs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const panels = process.env.LAB_PANEL_URLS
  ? JSON.parse(await readFile(process.env.LAB_PANEL_URLS, 'utf8')) : {};
const chat = panels['chat-delivery'] ?? process.env.PANEL_URL ?? 'http://127.0.0.1:8200';
const browser = await chromium.launch();

async function inPage(url, options, test) {
  const page = await browser.newPage(options);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await test(page, url);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

const guideFor = page => page.getByRole('region', { name: /^(Guided walkthrough|Режим объяснения)$/ });
const runIn = guide => guide.getByRole('button', { name: /^(Run this experiment|Запустить эксперимент)$/ });
const nextIn = guide => guide.getByRole('button', { name: /^(Next|Дальше)$/ });
const resetIn = guide => guide.getByRole('button', { name: /^(Reset walkthrough progress|Сбросить прогресс объяснения)$/ });
const comparisonIn = guide => guide.locator('#comparison summary');
const cardsIn = guide => guide.locator('#comparison article');
const stepIn = (guide, number) => guide.getByRole('heading', { name: new RegExp('^' + number + ' / [234] · ') });
const completeIn = guide => guide.getByRole('status').filter({ hasText: /Experiment complete|Эксперимент завершён/ });
const failureIn = guide => guide.getByRole('status').filter({ hasText: /could not run|Эксперимент не выполнен/ });
const openComparison = async guide => {
  if (await guide.locator('#comparison').getAttribute('open') === null) await comparisonIn(guide).click();
};

async function chatPlayback(page, url) {
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      window.guideAudio = this;
      return play.call(this);
    };
  });
  await page.goto(url);
  assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
  await page.goto(new URL('/?lang=en', url).href);
  await page.goto(url);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.goto(new URL('/?lang=ru', url).href);
  const full = page.getByRole('button', { name: 'Все опыты и настройки' });
  await full.press('Enter');
  await page.locator('[data-preset="duplicate"]').press('Enter');
  await page.waitForFunction(() => document.activeElement.id === 'results');
  const jump = page.getByRole('button', { name: 'К итогу' });
  await jump.press('Enter');
  assert.equal(await page.locator('#play').innerText(), 'Повторить');
  assert.equal(await page.evaluate(() => Boolean(window.guideAudio)), false);

  const guide = guideFor(page);
  const toggle = guide.getByRole('button', { name: 'Режим объяснения', exact: true });
  const metrics = guide.locator('#metrics');
  const playback = page.locator('#play');
  await toggle.press('Enter');
  await stepIn(guide, 1).waitFor();
  let releaseAudio;
  const audioResponse = new Promise(resolve => { releaseAudio = resolve; });
  const recording = '**/ru/duplicate.mp3';
  await page.route(recording, async route => {
    await audioResponse;
    await route.continue();
  });
  const audioRequested = page.waitForRequest(recording);
  try {
    await runIn(guide).press('Enter');
    await audioRequested;
    assert(await page.locator('#results').isHidden());
  } finally {
    releaseAudio();
  }
  const resultHeading = 'Сервер записал сообщение, но ответ потерялся';
  await page.getByRole('heading', { name: resultHeading, exact: true }).waitFor();
  await page.waitForFunction(title => document.activeElement?.textContent === title, resultHeading);
  await page.waitForFunction(() => {
    const audio = window.guideAudio;
    return audio?.src.endsWith('/ru/duplicate.mp3') && !audio.paused && audio.currentTime > 0;
  });
  await page.waitForFunction(() => document.querySelector('#timeline li:nth-child(2) button').ariaCurrent === 'true');
  await playback.press('Enter');
  assert.equal(await playback.innerText(), 'Воспроизвести');
  assert.equal(await page.evaluate(() => window.guideAudio.paused), true);
  await playback.press('Enter');
  await page.waitForFunction(() => !window.guideAudio.paused);
  await jump.press('Enter');
  await completeIn(guide).waitFor();
  assert.equal(await playback.innerText(), 'Повторить');
  await playback.press('Enter');
  await page.waitForFunction(() => {
    const audio = window.guideAudio;
    return !audio.paused && audio.currentTime < 1 && document.querySelector('#timeline button').ariaCurrent === 'true';
  });
  await jump.press('Enter');
  await openComparison(guide);
  assert.match(await cardsIn(guide).first().innerText(), /Дублей у получателя: 1/);

  await page.getByRole('link', { name: 'К объяснению' }).press('Enter');
  assert.equal(await guide.locator('#step').evaluate(el => el.getRootNode().activeElement === el), true);
  await nextIn(guide).press('Enter');
  assert(await metrics.isHidden());
  assert.equal(await metrics.getAttribute('aria-disabled'), 'true');

  const dedup = '**/api/run?preset=dedup';
  await page.route(dedup, route => route.fulfill({ status: 500 }));
  await runIn(guide).press('Enter');
  await failureIn(guide).waitFor();
  assert(await metrics.isHidden());
  assert.equal(await cardsIn(guide).count(), 1);

  await page.unroute(dedup);
  await runIn(guide).press('Enter');
  await jump.press('Enter');
  await completeIn(guide).waitFor();
  assert.match(await cardsIn(guide).nth(1).innerText(), /Дублей у получателя: 0/);

  await full.press('Enter');
  await toggle.press('Enter');
  await stepIn(guide, 2).waitFor();
  assert.equal(await cardsIn(guide).count(), 2);
  await page.goto(new URL('/?lang=en', url).href);
  await stepIn(guide, 2).waitFor();
  await openComparison(guide);
  assert.equal(await cardsIn(guide).count(), 2);
  assert.equal(await cardsIn(guide).first().locator('ul').getAttribute('lang'), 'ru');
  assert(await metrics.isHidden());
  await resetIn(guide).press('Enter');
  await stepIn(guide, 1).waitFor();
  await page.reload();
  await stepIn(guide, 1).waitFor();
  assert.equal(await cardsIn(guide).count(), 0);
  console.log('Chat Delivery: keyboard focus, synchronized audio and playback, pause, replay, API failure, language change, reload and reset passed.');
}

async function chatWithoutAudio(page, url) {
  const reduced = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  let releaseAudio;
  const audioResponse = new Promise(resolve => { releaseAudio = resolve; });
  await page.route('**/*.mp3', async route => {
    if (!reduced) await audioResponse;
    await route.abort('failed');
  });
  await page.goto(url);
  const guide = guideFor(page);
  const results = page.locator('#results');
  await runIn(guide).press('Enter');
  try {
    await guide.getByRole('status').filter({ hasText: 'Narration is unavailable' }).waitFor({timeout: 5000});
  } finally {
    releaseAudio();
  }
  if (!reduced) {
    await completeIn(guide).waitFor({timeout: 25_000});
    assert.equal(await cardsIn(guide).count(), 1);
    console.log('Chat Delivery: a stalled recording timed out and the trace played to completion.');
    return;
  }
  await page.waitForFunction(() => JSON.parse(document.querySelector('#results').dataset.guideRun)[2] === 'trace');
  assert.equal(await results.getByRole('button', { name: 'Play', exact: true }).count(), 1);
  await page.waitForTimeout(1650);
  assert.equal(await page.locator('#timeline button').first().getAttribute('aria-current'), 'true');
  await results.getByRole('button', { name: 'Next event' }).press('Enter');
  assert.equal(await page.locator('#timeline button').nth(1).getAttribute('aria-current'), 'true');
  await results.getByRole('button', { name: 'Jump to result' }).press('Enter');
  await completeIn(guide).waitFor();
  console.log('Chat Delivery: reduced motion and failed audio still allow keyboard navigation and complete measurements.');
}

async function storedData(page, url) {
  await page.goto(url);
  const key = 'lab-walkthrough:v1:chat-delivery';
  await page.evaluate(key => {
    localStorage.setItem('lab-walkthrough:v1:another-lab', 'separate');
    localStorage.setItem(key, JSON.stringify({
      version: 1, step: 'unknown',
      results: [
        null,
        {step: 'unknown', lang: 'en', lines: ['unknown result']},
        {step: 'dedup', lang: 'en', lines: ['x'.repeat(321)]},
        {step: 'live-only', lang: 'unknown', lines: ['bad locale']},
        {step: 'duplicate', lang: 'en', lines: ['<img src=x onerror="window.injected = true">']},
      ],
    }));
  }, key);
  await page.reload();
  const guide = guideFor(page);
  await stepIn(guide, 1).waitFor();
  await openComparison(guide);
  assert.equal(await cardsIn(guide).count(), 1);
  assert.match(await cardsIn(guide).first().innerText(), /<img src=x/);
  assert.equal(await cardsIn(guide).locator('img').count(), 0);
  assert.equal(await page.evaluate(() => Boolean(window.injected)), false);
  await resetIn(guide).press('Enter');
  assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('lab-walkthrough:v1:another-lab')), 'separate');
  for (const invalid of ['{', JSON.stringify({version: 2, step: 'dedup', results: []}), ' '.repeat(65_537)]) {
    await page.evaluate(({key, invalid}) => localStorage.setItem(key, invalid), {key, invalid});
    await page.reload();
    await stepIn(guide, 1).waitFor();
    assert.equal(await cardsIn(guide).count(), 0);
  }
  console.log('Stored data: unknown steps, invalid metrics, versions, malformed JSON, size limits, literal text and lab isolation passed.');
}

async function storageFallback(page, url, blockSession) {
  await page.addInitScript(blockSession => {
    const local = window.localStorage;
    const session = window.sessionStorage;
    for (const name of ['getItem', 'setItem']) {
      const original = Storage.prototype[name];
      Storage.prototype[name] = function (...args) {
        if (this === local || (this === session && blockSession)) throw new DOMException('Storage disabled', 'SecurityError');
        return original.apply(this, args);
      };
    }
  }, blockSession);
  await page.goto(url);
  const guide = guideFor(page);
  await runIn(guide).press('Enter');
  await page.getByRole('button', { name: 'Jump to result' }).press('Enter');
  await completeIn(guide).waitFor();
  await nextIn(guide).press('Enter');
  await stepIn(guide, 2).waitFor();
  assert.equal(await cardsIn(guide).count(), 1);
  assert.match(await guide.locator('#privacy').innerText(), blockSession ? /while this page is open/ : /for this tab/);
  await page.reload();
  await stepIn(guide, blockSession ? 1 : 2).waitFor();
  assert.equal(await cardsIn(guide).count(), blockSession ? 0 : 1);
  console.log(`Storage fallback: ${blockSession ? 'page memory' : 'session storage'} passed.`);
}

async function liveComparison(page, url, lab) {
  const english = new URL('/?lang=en', url).href;
  await page.goto(english);
  const guide = guideFor(page);
  await stepIn(guide, 1).waitFor();

  if (lab === 'retry-storm') {
    await page.route('**/api/reset', route => route.fulfill({status: 500}));
    await runIn(guide).press('Enter');
    await failureIn(guide).waitFor();
    assert.equal(await nextIn(guide).getAttribute('aria-disabled'), 'false');
    await page.unroute('**/api/reset');
  }
  const savedLines = [];
  for (const step of [1, 2]) {
    await runIn(guide).press('Enter');
    if (lab === 'retry-storm') {
      const next = nextIn(guide);
      if (step === 1) {
        assert.equal(await next.getAttribute('aria-disabled'), 'true');
        await next.press('Enter');
        await stepIn(guide, 1).waitFor();
      }
      await guide.getByRole('status').filter({hasText: 'Experiment running'}).waitFor();
      assert.equal(await runIn(guide).getAttribute('aria-disabled'), 'true');
      if (step === 1) {
        await next.press('Space');
        await stepIn(guide, 1).waitFor();
      }
    }
    if (lab === 'seam-lab') {
      assert.equal(new URL(page.url()).hash, '');
      await page.locator('#billing-burst-result').waitFor();
    }
    await completeIn(guide).waitFor({timeout: 72_000});
    await openComparison(guide);
    const card = cardsIn(guide).nth(step - 1);
    await card.waitFor();
    savedLines.push(await card.locator('li').allTextContents());
    assert(savedLines[step - 1].length > 0);
    if (lab === 'cache-stampede') {
      const live = await page.locator('#tiles .tile').filter({hasText: 'Peak concurrent DB queries'}).locator('.n').textContent();
      assert(savedLines[step - 1].includes(`Peak concurrent DB queries: ${live}`));
    }
    if (step === 1) {
      await nextIn(guide).press('Enter');
      await stepIn(guide, 2).waitFor();
      await page.reload();
      await stepIn(guide, 2).waitFor();
      assert.equal(await cardsIn(guide).count(), 1);
    }
  }
  await page.reload();
  await stepIn(guide, 2).waitFor();
  await openComparison(guide);
  assert.equal(await cardsIn(guide).count(), 2);
  for (const [index, lines] of savedLines.entries()) {
    assert.deepEqual(await cardsIn(guide).nth(index).locator('li').allTextContents(), lines);
  }
  if (lab === 'seam-lab') {
    await guide.getByRole('button', {name: 'All experiments and settings'}).press('Enter');
    assert(await page.locator('#users-panel').isVisible());
    await page.goto(new URL('/?lang=en#billing', url).href);
    assert(await page.locator('#billing-panel').isVisible());
    assert(await page.locator('#users-panel').isHidden());
    await guide.getByRole('button', {name: 'Guided walkthrough', exact: true}).press('Enter');
    await stepIn(guide, 2).waitFor();
  }
  const detail = lab === 'cache-stampede'
    ? ' ' + savedLines.map(lines => lines.find(line => line.startsWith('Peak concurrent DB queries:'))).join(' → ')
    : '';
  console.log(`${lab}: two real results and step 2 survived reload.${detail}`);
}

try {
  await inPage(chat, {locale: 'ru-RU', viewport: {width: 375, height: 667}}, chatPlayback);
  await inPage(chat, {locale: 'en-US', reducedMotion: 'reduce'}, chatWithoutAudio);
  await inPage(chat, {locale: 'en-US', reducedMotion: 'no-preference'}, chatWithoutAudio);
  await inPage(chat, {locale: 'en-US'}, storedData);
  for (const blocked of [false, true]) {
    await inPage(chat, {locale: 'en-US', reducedMotion: 'reduce'}, (page, url) => storageFallback(page, url, blocked));
  }
  const outcomes = await Promise.allSettled(
    Object.entries(panels).filter(([lab]) => lab !== 'chat-delivery').map(async ([lab, url]) => {
      try {
        await inPage(url, {locale: 'en-US'}, (page, panelUrl) => liveComparison(page, panelUrl, lab));
      } catch (error) {
        throw new Error(lab + ': ' + error.message, {cause: error});
      }
    }),
  );
  const failures = outcomes.filter(outcome => outcome.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map(failure => failure.reason), 'Live walkthrough checks failed');
} finally {
  await browser.close();
}
