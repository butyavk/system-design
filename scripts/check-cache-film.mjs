import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = name => JSON.parse(readFileSync(new URL('./cache-film/' + name, import.meta.url)));
const fullDuration = load('chapters.json').duration;
const shortDuration = load('short-duration.json');
const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

const browser = await (
  process.env.BROWSER === 'webkit' ? webkit : chromium
).launch();
try {
  for (const [width, height] of [
    [390, 764],
    [320, 568],
    [1280, 800],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: width < 640,
      hasTouch: true,
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.goto(
      new URL('ru/labs/cache-stampede/#film', process.argv[2]).href,
    );
    const root = page.locator('.film');
    const movie = root.locator('video');
    const chapter = root.locator('select').first();
    assert(await root.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    const shortLabel = await root.locator('.switch').textContent();
    assert.equal(shortLabel, '▶ Кратко ' + clock(shortDuration));
    const sound = root.locator('.sound');
    const cc = root.locator('.captions');
    assert.equal(await sound.getAttribute('aria-checked'), 'true');
    assert.equal(await cc.getAttribute('aria-checked'), 'false');
    for (const selector of ['.sound', '.captions', '.start', '.switch']) {
      const box = await root.locator(selector).boundingBox();
      assert(box.y >= 0 && box.y + box.height <= height, selector);
    }
    await sound.tap();
    assert(await movie.evaluate((v) => v.muted));
    if (width === 320) await chapter.selectOption({ index: 3 });
    else await root.locator('.start').tap();
    await page.waitForFunction(
      () => document.querySelector('.film video').currentTime > 0.15,
    );
    assert(await movie.evaluate((v) => v.muted && !v.paused));
    await sound.tap();
    assert(
      await movie.evaluate(
        (v, duration) => !v.muted && !v.paused && Math.abs(v.duration - duration) < 0.15, fullDuration,
      ),
    );
    assert(
      (await movie.evaluate((v) => v.currentSrc)).endsWith(
        width < 640 ? 'phone.mp4' : 'wide.mp4',
      ),
    );
    assert.equal(await movie.evaluate((v) => v.textTracks[0].mode), 'disabled');
    await movie.evaluate((v) => { v.volume = 0.35; });
    await page.waitForFunction(() => document.querySelector('.film video').volume > 0);
    await movie.evaluate((v) => { v.volume = 0; });
    await root.locator('.sound[aria-checked=false]').waitFor();
    await sound.tap();
    assert(await movie.evaluate((v) => !v.muted && v.volume > 0));
    await cc.tap();
    assert.equal(await cc.getAttribute('aria-checked'), 'true');
    assert.equal(await movie.evaluate((v) => v.textTracks[0].mode), 'showing');
    await page.waitForFunction(
      () =>
        document.querySelector('.film video').textTracks[0].cues?.length > 80,
    );
    await root.locator('select').last().selectOption('1.5');
    assert.equal(await movie.evaluate((v) => v.playbackRate), 1.5);
    for (const index of [9, 8, 7, 6, 5, 3, 2, 1, 0, 4]) {
      await chapter.selectOption({ index });
      await page.waitForFunction(
        (at) => {
          const v = document.querySelector('.film video');
          return (
            !v.seeking &&
            Math.abs(v.currentTime - at) < 1.6 &&
            v.textTracks[0].activeCues.length > 0
          );
        },
        Number(await chapter.inputValue()),
      );
    }
    await root.locator('.switch').tap();
    await page.waitForFunction((duration) => {
      const v = document.querySelector('.film video');
      return (
        Math.abs(v.duration - duration) < 0.15 &&
        v.currentTime > 0.1 &&
        !v.paused &&
        v.textTracks[0].activeCues?.length
      );
    }, shortDuration);
    assert(await chapter.isHidden());
    assert.equal(await cc.getAttribute('aria-checked'), 'true');
    await movie.evaluate((v) => (v.currentTime = v.duration - 0.3));
    await root.locator('.practice').waitFor();
    assert.equal(
      await root.locator('.practice').getAttribute('href'),
      '#experiment',
    );
    assert(
      (await movie.evaluate((v) => v.currentSrc)).endsWith(
        width < 640 ? 'short-phone.mp4' : 'short-wide.mp4',
      ),
    );
    await root.locator('.switch').tap();
    await page.waitForFunction((duration) => {
      const v = document.querySelector('.film video');
      return (
        Math.abs(v.duration - duration) < 0.15 &&
        v.currentTime > 150 &&
        !v.paused &&
        v.textTracks[0].cues?.length > 80
      );
    }, fullDuration);
    assert.equal(await root.locator('.switch').textContent(), shortLabel);
    assert(await root.locator('.practice').isHidden());
    await page.locator('details:has(.quick) > summary').click();
    await page.locator('lab-replay .play').tap();
    await page.waitForFunction(
      () => document.querySelector('#narration').currentTime > 0,
    );
    assert(await movie.evaluate((v) => v.paused));
    await chapter.selectOption({ index: 2 });
    await page.waitForFunction(
      () => document.querySelector('#narration').paused,
    );
    assert.deepEqual(errors, []);
    console.log('OK', width, height);
    await page.close();
  }
} finally {
  await browser.close();
}
