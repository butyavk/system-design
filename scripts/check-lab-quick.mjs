#!/usr/bin/env node
// Pass the base URL of the built site, including /system-design/.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readdirSync } from 'node:fs';

const base = new URL(process.argv[2]);
const browser = await chromium.launch();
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
      await lab.locator('summary').press('Enter');
      const steps = await lab.locator('.choice option').count();
      assert(steps > 1);
      for (let i = 0; i < steps; i++) {
        assert.equal(await lab.locator('.choice').inputValue(), String(i));
        const audio = lab.locator('audio');
        await audio.evaluate(async el => { el.muted = true; await el.play(); el.pause(); });
        await lab.locator('.play').press('Enter');
        await lab.locator('table').waitFor();
        if (await lab.locator('.end').isVisible()) {
          await lab.locator('.play').press('Enter');
          await lab.locator('input').press('Home');
          await lab.locator('.end').press('Enter');
        }
        assert.equal(await lab.locator('thead th:visible').count(), i ? 3 : 2);
        assert(await lab.locator('tbody tr:visible').count() > 1);
        assert(await lab.evaluate(el => el.scrollWidth <= el.clientWidth + 1), slug);
        await lab.locator('.next').press('Enter');
        assert(await lab.locator('h3').evaluate(el => el === document.activeElement));
      }
      assert.equal(await lab.locator('.choice').inputValue(), '0');
      console.log(locale, slug, steps, 'passed');
    }
    await page.close();
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
