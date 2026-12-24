// Pass the built site base (including /system-design/). SCREENSHOTS is optional.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';

const base = new URL(process.argv[2]);
const shots = process.env.SCREENSHOTS;

async function check(browser, lang, width) {
  const ru = lang === 'ru';
  const page = await browser.newPage({locale: lang, viewport: {width, height: 900},
    hasTouch: width === 360, colorScheme: width === 360 ? 'dark' : 'light', reducedMotion: 'reduce'});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8000);
  const url = new URL((ru ? 'ru/' : '') + 'labs/cache-stampede/', base);
  const root = page.locator('#simulator');
  const warning = root.locator('[data-saturation]');
  const run = root.locator('button[type=submit]');
  const player = root.locator('[data-player]');
  const waitForRun = mode => root.locator(`.lab-flow[data-run=${mode}]`).waitFor();
  const stat = key => root.locator('dd[data-stat=' + key + ']').textContent();
  const noOverflow = async () => {
    assert(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  };

  const unfold = name => page.locator(`details:has(${name}) > summary`).first().click();
  await page.goto(url.href, {waitUntil: 'domcontentloaded'});
  assert(await run.isHidden());
  await unfold('#simulator');
  await run.waitFor();
  // The player must be styled on its first frame, also on a slow connection.
  assert(await page.evaluate(async () => {
    const sheets = [...document.head.querySelectorAll('link[rel=stylesheet]')];
    const css = await Promise.all(sheets.map(link => fetch(link.href).then(r => r.text())));
    return css.some(text => text.includes('.lf-toolbar'));
  }));
  assert.equal(await run.textContent(), ru ? 'Запустить' : 'Run');
  assert(await root.locator('.hints').evaluate(el => el.open));
  const target = await root.locator('.headline a').getAttribute('href');
  assert.equal(await page.locator(target + ' lab-replay').count(), 1);
  assert.equal(await player.getAttribute('role'), 'group');
  assert.equal(await root.locator('#sim-workers').getAttribute('aria-describedby'), 'sim-workers-help');
  for (const input of await root.locator('input[type=range]').all()) {
    assert(await input.evaluate(el => el.labels[0].innerText && el.getAttribute('aria-valuetext').includes(el.value)));
  }
  await run.press('Enter');
  await root.locator('.lab-flow[data-run=naive] .lf-chart').first().waitFor();
  assert.equal(await warning.count(), 1);
  assert(await warning.isHidden());
  assert.equal(await stat('attempts'), '49');
  assert.equal(await stat('errors'), '55');
  assert.match(await stat('hot_p99'), /^1500 /);
  assert.match(await root.locator('[role=status]').textContent(), /55/);
  await root.locator('.result summary').click();
  for (const row of await root.locator('.result tbody tr').all()) {
    const [model, naive] = await row.locator('td').allTextContents();
    assert.equal(model, naive);
  }
  await noOverflow();
  await root.locator('.result summary').click();
  const picker = player.locator('[data-control=request]');
  assert.equal(await picker.locator('option').count(), 40);
  await picker.selectOption('2922');
  await player.locator('[data-action=next]').click();
  assert.equal(await player.getAttribute('data-request'), '2922');
  await player.locator('.lf-range').press('End');
  assert(Number(await player.getAttribute('data-time')) >= 18000);
  await player.locator('.lf-range').evaluate(el => {
    el.value = '10320';
    el.dispatchEvent(new Event('input'));
  });
  if (shots && browser.browserType() === chromium) {
    await page.evaluate(async () => {
      await document.fonts.ready;
      document.activeElement.blur();
    });
    await root.screenshot({path: join(shots, lang + '-' + width + '.png'), animations: 'disabled',
      style: 'header.header, .sl-menu-button, mobile-starlight-toc {visibility:hidden!important} .lf-log ol {max-height:none!important}'});
  }

  await root.locator('[name=servers]').press('End');
  await root.locator('[name=workers]').press('Home');
  await root.locator('[name=mode]:checked').press('ArrowRight');
  await run.click();
  await root.locator('.lab-flow[data-run=single]').waitFor();
  assert.equal(await player.locator('.lf-replica').count(), 32);
  await noOverflow();

  // Observe the busy state before the first result, even on a fast browser.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const status = document.querySelector('#simulator [role=status]');
      if (!status?.textContent) return;
      window.firstStatus = status.textContent;
      observer.disconnect();
    });
    observer.observe(document, {subtree: true, childList: true});
  });
  url.search = '?rate=800&mode=lease';
  await page.goto(url.href, {waitUntil: 'domcontentloaded'});
  await waitForRun('lease');
  assert(await warning.isVisible());
  assert.match(await warning.textContent(), ru ? /до 1,6 раза больше/ : /up to 1\.6× more errors/);
  await noOverflow();
  if (shots && ru && width === 1280 && browser.browserType() === chromium) {
    await page.evaluate(() => document.fonts.ready);
    await root.screenshot({path: join(shots, 'ru-800-warning.png'), animations: 'disabled',
      style: 'header.header, .sl-menu-button, mobile-starlight-toc {visibility:hidden!important}'});
  }
  assert.equal(await page.evaluate(() => window.firstStatus), ru ? 'Считаю…' : 'Calculating…');
  assert.equal(await root.locator('.why strong').textContent(),
    ru ? 'Тайм-ауты по другим товарам' : 'Other items time out');
  url.search = '?rate=800&db=1300&servers=16&workers=4&mode=lease';
  await page.goto(url.href, {waitUntil: 'domcontentloaded'});
  await root.locator('.lab-flow[data-run=lease]').waitFor();
  assert(Number(await stat('hot_errors')) > 0);
  assert.equal(await stat('reuse'), '0');
  assert.equal(new URL(await root.locator('[data-link]').getAttribute('href')).search, url.search);
  for (const [key, value] of url.searchParams) {
    assert.equal(await root.locator('[name=' + key + ']' + (key === 'mode' ? ':checked' : '')).inputValue(), value);
  }
  await root.locator('button[type=reset]').click();
  await root.locator('.lab-flow[data-run=naive]').waitFor();
  assert(await warning.isHidden());
  await root.locator('[name=mode][value=lease] + span').click();
  await run.click();
  await waitForRun('lease');
  assert.equal(await stat('reuse'), '48');
  assert.match(await stat('hot_p99'), /^886 /);
  await root.locator('[name=mode][value=swr] + span').click();
  await run.click();
  await waitForRun('swr');
  assert.equal(await stat('stale'), '49');
  assert.match(await stat('hot_p99'), /^0[.,]4 /);
  await noOverflow();
  const replay = page.locator('lab-flow-view');
  await unfold('lab-flow-view');
  await replay.scrollIntoViewIfNeeded();
  await replay.locator('[data-panel=story] .lab-flow').waitFor();
  await replay.locator('[data-tab=explore]').click();
  await replay.locator('[data-panel=explore] .lab-flow').waitFor();
  assert.equal(await player.getAttribute('data-run'), 'swr');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(browser.browserType().name(), lang, width, 'OK');
}

const engines = process.env.BROWSER ? [({chromium, webkit})[process.env.BROWSER]] : [chromium, webkit];
for (const engine of engines) {
  const browser = await engine.launch();
  try {
    for (const lang of ['en', 'ru']) for (const width of [1280, 360]) await check(browser, lang, width);
  } finally { await browser.close(); }
}
