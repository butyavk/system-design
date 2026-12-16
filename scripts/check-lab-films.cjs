const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const base = process.argv[2],
  log = process.env.SCREENSHOTS;
(async () => {
  const browser = await (
    process.env.BROWSER === 'webkit' ? webkit : chromium
  ).launch();
  const failures = [];
  try {
    for (const lang of ['ru', 'en'])
      for (const w of [320, 1280]) {
        const root = base + (lang === 'ru' ? 'ru/' : '');
        const page = await browser.newPage({
          locale: lang,
          viewport: { width: w, height: 720 },
        });
        page.setDefaultTimeout(5500);
        page.on('pageerror', (err) => failures.push(err.message));
        await page.route(/^https?:/, (route) =>
          route.request().url().startsWith(base)
            ? route.continue()
            : route.abort(),
        );
        const find = (s) => page.locator(s);
        async function checkWidth(label) {
          const px = await page.evaluate(
            () => document.documentElement.scrollWidth,
          );
          assert(px <= w, label + ' overflow ' + px);
        }
        const url = root + 'labs/chat-delivery/#quick';
        try {
          await page.goto(url);
          if (lang === 'en') {
            assert.equal(await find('lab-film').count(), 0);
            await find('#quick lab-replay .play').waitFor();
            await checkWidth('lab');
            await find('#quick a[href="#run-it"]').click();
            assert(page.url().endsWith('#run-it'));
            await find('#run-it').waitFor();
          } else {
            await page.waitForFunction(
              () => customElements.get('lab-film') != null,
            );
            await checkWidth('lab');
            const video = find('lab-film video:visible'),
              panel = find('lab-film [data-version]:visible');
            const play = async () => {
              await video.evaluate((v) => v.play());
              await page.waitForFunction(() =>
                Array.from(document.querySelectorAll('lab-film video')).some(
                  (v) =>
                    !v.paused &&
                    v.currentTime > 0.25 &&
                    v.textTracks[0].cues?.length,
                ),
              );
              assert(
                (await video.evaluate((v) => v.currentSrc)).endsWith(
                  w === 320 ? 'phone.mp4' : 'wide.mp4',
                ),
              );
            };
            const cc = panel.locator('.captions');
            const sound = panel.locator('.sound');
            assert.equal(await cc.getAttribute('aria-checked'), 'false');
            assert.equal(await video.evaluate(v => v.textTracks[0].mode), 'disabled');
            await cc.click();
            await play();
            await sound.click();
            assert(await video.evaluate(v => v.muted));
            await panel.locator('select').nth(1).selectOption('1.5');
            await panel.locator('select').first().selectOption({ index: 1 });
            await page.waitForFunction(
              () =>
                document.querySelector('lab-film [data-version=short] video')
                  .currentTime > 5,
            );
            await find('lab-film [data-cut=full]').click();
            assert(
              await find('lab-film [data-version=short] video').evaluate(
                (v) => v.paused,
              ),
            );
            assert.equal(await video.evaluate((v) => v.playbackRate), 1.5);
            await panel.locator('.sound[aria-checked=false]').waitFor();
            await panel.locator('.captions[aria-checked=true]').waitFor();
            await sound.click();
            await play();
            await panel.locator('select').first().selectOption({ index: 2 });
            await video.evaluate((v) => (v.currentTime += 3));
            await page.waitForTimeout(350);
            if (log)
              await video.screenshot({ path: log + '/nav-' + lang + w + '.png' });
            await find('lab-film a[href="#experiment"]').click();
            assert(page.url().endsWith('#experiment'));
            await find('lab-replay .play').click();
            await page.waitForFunction(
              () =>
                !document.querySelector('#narration').paused &&
                document.querySelector('#narration').currentTime > 0.3,
            );
            assert(await video.evaluate((v) => v.paused));
            await play();
            assert(await find('#narration').evaluate((v) => v.paused));
            console.log('PASS playback', lang, w);
          }
        } catch (e) {
          failures.push(['playback', lang, w, e.message]);
          console.log(failures.at(-1));
        }
        for (const type of ['plan', 'sandbox', 'interview']) {
          try {
            // Reuse the page reached by the previous return link. Reloading it
            // immediately can abort the pending navigation and its modules.
            if (page.url() !== url) await page.goto(url);
            if (type === 'plan') {
              await find('aside a[href*="?step=queues"]').click();
              const row = find('.sp-step[data-step=queues]');
              await row.waitFor();
              const cb = row.locator('input');
              assert(!(await cb.isChecked()));
              await cb.check();
              await page.reload();
              assert(await cb.isChecked());
              await checkWidth(type);
              await row.locator('a[href*="chat-delivery"]').click();
              await page.waitForURL(url, { timeout: 5000 });
              assert.equal(page.url(), url);
            } else if (type === 'sandbox') {
              await find('aside a[href*="?design=chat"]').click();
              await find('[data-design=chat][aria-pressed=true]').waitFor();
              await checkWidth(type);
              await find(
                '[data-related=chat] a[href*="chat-delivery"]',
              ).click();
              await page.waitForURL(url, { timeout: 5000 });
              assert.equal(page.url(), url);
            } else {
              await find('aside a[href$="#lab-interview"]').click();
              await find('#lab-interview').waitFor({ state: 'attached' });
              assert(page.url().endsWith('#lab-interview'));
              await checkWidth(type);
              await find('main a[href*="chat-delivery/#quick"]')
                .first()
                .click();
              await page.waitForURL(url, { timeout: 5000 });
              assert.equal(page.url(), url);
            }
            await page.waitForLoadState('load');
            await find(lang === 'ru' ? 'lab-film [data-version=short] film-options' : '#quick lab-replay .play').waitFor();
            await checkWidth('return from ' + type);
            console.log('PASS', type, lang, w);
          } catch (e) {
            failures.push([type, lang, w, e.message]);
            console.log(failures.at(-1));
          }
        }
        await page.close();
      }
  } finally {
    await browser.close();
  }
  assert.deepEqual(failures, []);
})();
