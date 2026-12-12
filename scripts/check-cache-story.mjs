// Uses an idle local cache lab. Both runs are real and last ~18 seconds each.
import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';

const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const lang = process.env.LANGCODE === 'en' ? 'en' : 'ru';
const url = new URL('?mode=story&lang=' + lang, process.env.PANEL_URL ?? 'http://127.0.0.1:8191/');
const browser = await engine.launch();
try {
  const page = await browser.newPage({ viewport: { width: engine === webkit ? 390 : 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const el = id => page.locator('#' + id);
  const state = name => page.locator(`#lesson[data-state="${name}"]`).waitFor({timeout: 32000});
  await page.goto(url.href);
  const start = el('continue-story');
  await start.click();
  await state('first');
  await start.click();
  await el('sound').click();
  assert.equal(await el('sound').getAttribute('aria-pressed'), 'false');
  await el('sound').click();
  await start.click();
  await state('question');
  assert(await el('guess').isVisible());
  assert(!(await el('lesson').evaluate(box => box.classList.contains('stop'))));
  await (engine === webkit ? start : el('guess')).click();
  await state('second');
  await state('done');
  const results = await el('lesson-stats').locator('strong').allTextContents();
  assert.equal(results.length, 3);
  assert.match(results[0], /^\d+ → 1$/);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({width, height:800});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
  }
  await el('to-analysis').click();
  await el('changes').waitFor();
  assert.deepEqual(await el('changes').locator('b').allTextContents(), results);
  assert.deepEqual(errors, []);
  console.log('PASS', engine.name(), lang, results);
} finally {
  await browser.close();
}
