// Uses an idle local cache lab. Both runs are real and last ~18 seconds each.
import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';
import { join } from 'node:path';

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
  const capture = async name => {
    if (process.env.SCREENSHOTS) await page.screenshot({path:join(process.env.SCREENSHOTS,name+'.png'),fullPage:true});
  };
  const stats = async () => (await page.request.get(new URL('/api/stats', url).href)).json();
  const replicaCounts = async () => (await page.locator('#flow .replicas b').allTextContents()).map(Number);
  await page.goto(url.href);
  await el('lesson').waitFor();
  await capture('intro');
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
  const first = await stats();
  assert.equal(await el('case').locator('b').textContent(), '?');
  assert.equal((await replicaCounts()).reduce((a,b)=>a+b), first.db[0].popular);
  assert.equal(await el('value2').textContent(), '12 / 12');
  await capture('question');
  await (engine === webkit ? start : el('guess')).click();
  await state('second');
  await el('flow').locator('.owner').waitFor({timeout:16000});
  await el('lease-state').filter({hasText:/Дождались копии|Got shared copy/}).waitFor({timeout:5000});
  const second = await stats();
  const loader = [0,1,2,3].find(i => second.db[0]['lease_app'+i]);
  assert.notEqual(loader,undefined);
  assert.deepEqual(await replicaCounts(), [0,1,2,3].map(i=>Number(i===loader)));
  assert.equal(await page.locator('.replicas .owner').count(),1);
  assert.match(await el('copy-state').textContent(), new RegExp('API ' + (loader+1)));
  await capture('lease');
  await state('done');
  const final = await stats();
  assert(final.users[0].phone_reuse > 0);
  assert.equal((await el('lease-state').textContent()).split(' · ').at(-1), String(final.users[0].phone_reuse));
  await capture('done');
  const results = await el('lesson-stats').locator('strong').allTextContents();
  assert.equal(results.length, 3);
  assert.match(results[0], /^\d+ → 1$/);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({width, height:800});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
  }
  await el('to-analysis').click();
  await el('changes').waitFor();
  assert.equal(await el('flow').count(), 1);
  assert(await el('flow').isVisible());
  assert.deepEqual(await el('changes').locator('b').allTextContents(), results);
  assert.deepEqual(errors, []);
  console.log('PASS', engine.name(), lang, results);
} finally {
  await browser.close();
}
