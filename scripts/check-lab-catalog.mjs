// Pass the built site's base, including /system-design/. Use BROWSER=webkit for Safari's engine.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import pages from './pages.json' with { type: 'json' };

const { labs } = pages;
const base = new URL(process.argv[2]);
const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
const errors = [];
try {
  for (const lang of ['en', 'ru']) {
    const url = new URL(lang === 'en' ? 'labs/' : 'ru/labs/', base);
    for (const touch of [false, true]) {
      const width = touch ? 390 : 1280;
      const page = await browser.newPage({ hasTouch: touch, viewport: { width, height: 844 } });
      page.setDefaultTimeout(6000);
      page.on('pageerror', error => errors.push(error.message));
      const requests = [];
      page.on('request', request => {
        if (request.url().endsWith('.mp4')) requests.push(request.url());
      });
      await page.goto(url.href);
      const cards = page.locator('.catalog li');
      assert.equal(await cards.count(), labs.length);
      const paths = await cards.locator('a').evaluateAll(links => links.map(link => link.href));
      assert.deepEqual(paths.sort(), labs.map(slug => new URL(slug + '/', url).href).sort());
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await cards.first().locator('button').waitFor();
      assert.deepEqual(requests, []);
      for (const card of await cards.all()) {
        const poster = card.locator('img');
        await poster.scrollIntoViewIfNeeded();
        await poster.evaluate(img => img.decode());
        assert.equal(await poster.getAttribute('loading'), 'lazy');
        const button = card.locator('button');
        if (touch) await button.tap();
        else await card.locator('a').hover();
        const video = card.locator('video');
        await video.evaluate(video => {
          if (video.error) throw new Error(video.error.message);
        });
        await card.locator('video.playing').waitFor();
        assert(await video.evaluate(v => v.muted && v.playsInline && v.preload === 'none'
          && v.duration >= 5 && v.duration <= 6.1 && !v.paused));
        assert.equal(await page.locator('video.playing').count(), 1);
        if (touch) await button.tap();
        else await page.mouse.move(1, 1);
        await card.locator('video.playing').waitFor({ state: 'detached' });
      }
      assert.equal(new Set(requests).size, labs.length);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.reload();
      requests.length = 0;
      assert.equal(await cards.locator('button:visible').count(), 0);
      await cards.first().hover();
      await page.waitForTimeout(300);
      assert.deepEqual(requests, []);
      await page.close();
      console.log(engine.name(), lang, width, labs.length, 'previews and reduced motion passed');
    }
    const fallback = await browser.newPage({ javaScriptEnabled: false });
    await fallback.goto(url.href);
    assert.equal(await fallback.locator('.catalog button:visible').count(), 0);
    assert.equal(await fallback.locator('.catalog img:visible').count(), labs.length);
    await fallback.locator('.catalog a').first().click();
    assert.equal(fallback.url(), new URL(labs[0] + '/', url).href);
    await fallback.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
