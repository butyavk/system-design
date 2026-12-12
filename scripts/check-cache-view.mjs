// Run against an idle local cache-stampede panel. Both experiments use real traffic.
import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';
import { join } from 'node:path';

const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
const base = process.env.PANEL_URL ?? 'http://127.0.0.1:8191/';
const shots = process.env.SCREENSHOTS;
const checks = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  page.on('pageerror', e => checks.push(e.message));
  page.setDefaultTimeout(6500);
  const el = id => page.locator('#' + id);
  const click = id => el(id).click();
  const capture = async name => {
    if (shots) await page.screenshot({ path: join(shots, name + '.png'), fullPage: true });
  };
  const signature = () => el('tiles').evaluate(node => JSON.parse(node.dataset.guideRun)[1]);
  const waitDone = () => el('feedback').filter({hasText: 'Эксперимент завершён'}).waitFor({timeout: 24000});
  const checkNumbers = async () => {
    await click('metrics');
    await el('numbers').waitFor();
    assert.equal(await el('numbers').locator('dd').count(), 9);
    assert.equal(await el('metrics').getAttribute('aria-expanded'), 'true');
    assert(await el('numbers').evaluate(node => node.matches(':focus')));
    await click('metrics');
    assert(await el('numbers').isHidden());
  };
  await page.goto(new URL('?lang=ru', base).href);
  await el('analysis').waitFor();
  assert.equal(await el('analysis').getAttribute('aria-pressed'), 'true');
  await el('run').press('Enter');
  await el('attempts').locator('rect').first().waitFor();
  const run = await signature();
  assert.equal(await el('next').getAttribute('aria-disabled'), 'true');
  await click('brief');
  assert(await el('plots').isHidden());
  assert(await el('flow').isVisible());
  await click('toggle');
  assert.equal(await page.locator('#charts .card:visible').count(), 7);
  await click('analysis');
  assert.equal(await signature(), run);
  await checkNumbers();
  await page.reload();
  await el('phase').filter({hasText: 'До истечения'}).waitFor();
  assert.equal(await signature(), run);
  await el('phase').filter({hasText: /Срок истёк|После истечения/}).waitFor({timeout: 13000});
  await el('waiting').locator('.used').first().waitFor();
  await el('otherErrors').locator('rect[height]:not([height="2"])').first().waitFor();
  assert.equal(await page.locator('#plots svg:visible').count(), 3);
  assert(await el('plots').evaluate(node => node.getBoundingClientRect().bottom <= innerHeight));
  await capture('live');
  await waitDone();
  const first = await el('value2').innerText();
  assert(Number(first) > 1);
  await checkNumbers();
  await click('comparison-title');
  await click('next');
  assert.equal(await el('comparison').getAttribute('open'), null);
  await page.setViewportSize({width: 390, height: 760});
  await click('run');
  await el('phase').filter({hasText:'До истечения'}).waitFor();
  assert.notEqual(await signature(), run);
  await waitDone();
  assert.equal(await el('value2').innerText(), '1');
  await el('changes').waitFor();
  assert.equal(await el('changes').locator('b').first().textContent(), first + ' → 1');
  await capture('mobile');
  await click('next');
  assert(await el('comparison').locator('article').first().isVisible());
  assert(await el('plots').isVisible());
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({width, height: 760});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
  }
  await page.reload();
  await el('changes').waitFor();
  await page.goto(new URL('?lang=en', base).href);
  await el('analysis').filter({hasText: 'Live analysis'}).waitFor();
  await el('changes').waitFor();
  await click('reset-progress');
  assert(await el('changes').isHidden());
  assert.deepEqual(checks, []);
  console.log('PASS three modes, live charts, measurements, reload, two runs, comparison, RU/EN, responsive layout');
} finally {
  await browser.close();
}
