#!/usr/bin/env node
// Pass the base URL of the built site, including /system-design/.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { readdirSync } from 'node:fs';

const base = new URL(process.argv[2]);
const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
const failures = [];
try {
  const labs = readdirSync('labs/guide/scenarios').filter(name => name.endsWith('.json'));
  for (const locale of ['ru', 'en']) {
    const page = await browser.newPage({
      locale, viewport: { width: locale === 'ru' ? 320 : 1280, height: 720 },
    });
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => failures.push(error.message));
    page.on('request', request => {
      assert(!new URL(request.url()).pathname.startsWith('/api/'));
    });
    const prefix = locale === 'ru' ? 'ru/labs/' : 'labs/';
    for (const file of labs) {
      const slug = file.slice(0, -5);
      await page.goto(new URL(prefix + slug + '/', base).href, {waitUntil: 'domcontentloaded'});
      const lab = page.locator('#quick');
      const replay = lab.locator('lab-replay');
      await replay.locator('.play').waitFor();
      const position = await replay.locator('.play').boundingBox();
      assert(position.y + position.height <= page.viewportSize().height, slug);
      const link = lab.getByRole('link');
      assert(await link.evaluate(a => document.getElementById(decodeURIComponent(a.hash.slice(1))) !== null));
      await lab.locator('.mode').press('Enter');
      assert(await replay.locator('.play').isHidden());
      const rows = await lab.locator('#summary tbody tr:visible').count();
      assert(rows >= 2 && rows <= 3);
      assert(await lab.evaluate(el => el.scrollWidth <= el.clientWidth + 1), slug);
      await lab.locator('.mode').press('Enter');
      const steps = await lab.locator('.choice option').count();
      assert(steps > 1);
      for (let i = 0; i < steps; i++) {
        assert.equal(await lab.locator('.choice').inputValue(), String(i));
        const video = replay.locator('video');
        await replay.locator('.play').press('Enter');
        await page.waitForFunction(() => {
          const v = document.querySelector('#narration');
          return v.videoWidth > 0 && !v.paused && !v.muted && v.currentTime > 0;
        });
        await replay.locator('.listen').press('Enter');
        assert(await video.evaluate(el => el.muted));
        await replay.locator('.listen').press('Enter');
        assert(await video.evaluate(el => !el.muted));
        await replay.locator('.play').press('Enter');
        assert(await video.evaluate(el => el.paused));
        await replay.locator('input').press('Home');
        await replay.locator('.end').press('Enter');
        await replay.locator('.next').waitFor();
        assert.equal(await replay.locator('thead th:visible').count(), i ? 3 : 2);
        assert(await replay.locator('tbody tr:visible').count() > 1);
        assert(await lab.evaluate(el => el.scrollWidth <= el.clientWidth + 1), slug);
        await lab.locator('.next').press('Enter');
        assert(await replay.locator('.play').evaluate(el => el === document.activeElement));
      }
      assert.equal(await lab.locator('.choice').inputValue(), '0');
      console.log(locale, slug, steps, 'passed', Math.round(position.y + position.height));
    }
    await page.close();
  }
  const phone = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true };
  const mobile = await browser.newPage(phone);
  const offlinePlayer = await browser.newPage({ ...phone, javaScriptEnabled: false });
  for (const file of labs) {
    const url = new URL('ru/labs/' + file.slice(0, -5) + '/#quick', base).href;
    await mobile.goto(url);
    const player = mobile.locator('lab-replay');
    await player.locator('.play').tap();
    await mobile.waitForFunction(() => document.querySelector('video').currentTime > 0);
    await player.locator('input').press('End');
    await player.locator('.next').waitFor();
    assert(await player.locator('video').evaluate(el => el.paused && !el.muted));
    const box = await player.locator('table').boundingBox();
    assert(box.y >= 0 && box.y + box.height <= phone.viewport.height, file);
    await offlinePlayer.goto(url);
    assert(await offlinePlayer.locator('#summary table').isVisible(), file);
  }
  console.log(labs.length, 'phone layouts and script-free comparisons passed');
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
