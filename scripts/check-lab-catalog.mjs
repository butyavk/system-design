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
      const page = await browser.newPage({ hasTouch: touch, viewport: { width, height: 844 },
        colorScheme: touch ? 'dark' : 'light' });
      page.setDefaultTimeout(6000);
      page.on('pageerror', error => errors.push(error.message));
      const requests = [];
      page.on('request', request => {
        if (request.resourceType() === 'media' || request.url().endsWith('.mp4')) requests.push(request.url());
      });
      await page.goto(url.href);
      const cards = page.locator('.catalog li');
      assert.equal(await cards.count(), labs.length);
      const paths = await cards.locator('a').evaluateAll(links => links.map(link => link.href));
      assert.deepEqual(paths.sort(), labs.map(slug => new URL(slug + '/', url).href).sort());
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await cards.first().locator('button').waitFor();
      const names = new Set();
      for (const card of await cards.all()) {
        const title = (await card.locator('a').innerText()).replace(/\s+/g, ' ').trim();
        assert(title && !names.has(title));
        names.add(title);
        assert.equal(await card.getByRole('link', { name: title, exact: true }).count(), 1);
        assert.equal(await card.getByRole('button', { name: title }).count(), 1);
        const poster = card.locator('img');
        await poster.scrollIntoViewIfNeeded();
        await poster.evaluate(img => img.decode());
        assert.equal(await poster.getAttribute('loading'), 'lazy');
        assert(await poster.evaluate(img => img.naturalWidth === 640 && img.naturalHeight === 360));
      }
      await page.waitForTimeout(300);
      assert.deepEqual(requests, [], 'Scrolling or decoding posters fetched a video');
      const requested = new Set();
      for (const card of await cards.all()) {
        const button = card.locator('button');
        const video = card.locator('video');
        requested.add(new URL(await video.getAttribute('data-src'), url).href);
        if (touch) await button.tap();
        else await card.locator('a').hover();
        await video.evaluate(video => {
          if (video.error) throw new Error(video.error.message);
        });
        await card.locator('video.playing').waitFor();
        assert(await video.evaluate(v => v.muted && v.playsInline && v.preload === 'none'
          && Math.abs(v.duration - 6) < 0.1 && !v.paused));
        assert.deepEqual(new Set(requests), requested);
        assert.equal(await button.getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('video.playing').count(), 1);
        if (touch) await button.tap();
        else await page.mouse.move(1, 1);
        await card.locator('video.playing').waitFor({ state: 'detached' });
        assert.equal(await button.getAttribute('aria-pressed'), 'false');
      }
      assert.equal(new Set(requests).size, labs.length);
      const first = cards.first();
      const button = first.locator('button');
      const playing = first.locator('video.playing');
      await first.scrollIntoViewIfNeeded();
      if (touch) {
        await button.tap();
        await playing.waitFor();
        await cards.last().scrollIntoViewIfNeeded();
        await playing.waitFor({ state: 'detached' });
      } else {
        await button.focus();
        await page.keyboard.press('Enter');
        await playing.waitFor();
        await page.keyboard.press('Escape');
        await playing.waitFor({ state: 'detached' });
        // macOS WebKit uses Option-Tab to include links in keyboard navigation.
        const tab = engine === webkit && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
        await page.keyboard.press(tab);
        assert(await first.locator('a').evaluate(a => a.matches(':focus-visible')
          && getComputedStyle(a, '::after').outlineStyle !== 'none'));
      }
      await first.scrollIntoViewIfNeeded();
      await button.evaluate(el => { el.click(); el.click(); el.click(); });
      await playing.waitFor();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await playing.waitFor({ state: 'detached' });
      requests.length = 0;
      await page.reload();
      assert.equal(await cards.locator('button:visible').count(), 0);
      await cards.first().hover();
      await page.waitForTimeout(300);
      assert.deepEqual(requests, []);
      await page.close();
      console.log(engine.name(), lang, width, labs.length, 'previews, 0 unsolicited videos, reduced motion passed');
    }
    const fallback = await browser.newPage({ javaScriptEnabled: false });
    const videos = [];
    fallback.on('request', req => { if (req.url().endsWith('.mp4')) videos.push(req.url()); });
    await fallback.goto(url.href);
    assert.equal(await fallback.locator('.catalog button:visible').count(), 0);
    assert.equal(await fallback.locator('.catalog img:visible').count(), labs.length);
    assert.deepEqual(videos, []);
    await fallback.locator('.catalog a').first().click();
    assert.equal(fallback.url(), new URL(labs[0] + '/', url).href);
    await fallback.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
