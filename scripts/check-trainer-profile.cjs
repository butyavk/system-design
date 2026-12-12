const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const file =
  process.cwd() +
  '/plugins/system-design-map-coach/skills/system-design-coach/assets/trainer.html';
console.log(
  'Local HTML SHA256',
  require('node:crypto')
    .createHash('sha256')
    .update(fs.readFileSync(file))
    .digest('hex'),
);
(async () => {
  const browser = await (
    process.env.BROWSER === 'webkit' ? webkit : chromium
  ).launch();
  try {
    for (const [lang, width] of [
      ['ru', 320],
      ['en', 390],
    ]) {
      const p = await browser.newPage({
        viewport: { width, height: 780 },
        isMobile: true,
        hasTouch: true,
      });
      const errors = [],
        requests = [];
      p.on('pageerror', (e) => {
        errors.push(String(e));
        console.error(e);
      });
      p.on('request', (r) => {
        if (!r.url().startsWith('file:')) requests.push(r.url());
      });
      await p.route(/^https?:/, (r) => r.abort());
      p.setDefaultTimeout(3100);
      p.on('dialog', (d) => d.accept());
      await p.goto('file://' + file);
      const l = (s) => p.locator(s),
        click = (s) => l(s).click(),
        act = (a) => click('[data-action="' + a + '"]');
      const layout = async (stage) => {
        const w = await p.evaluate(() => [
          innerWidth,
          document.documentElement.scrollWidth,
        ]);
        if (w[1] > w[0])
          assert.fail(
            [
              'OVERFLOW',
              lang,
              stage,
              w,
              await p.evaluate(() =>
                Array.from(document.querySelectorAll('body *'))
                  .filter(
                    (el) => el.getBoundingClientRect().right > innerWidth + 1,
                  )
                  .map((el) => el.tagName + '.' + el.className)
                  .slice(0, 10),
              ),
            ].join(' '),
          );
      };
      const nav = async (a) => {
        await click('#navigation [data-value="' + a + '"]');
        await layout(a);
      };
      await click('[data-lang="' + lang + '"]');
      await layout('today');
      const open = () => click('#view details.card summary');
      await open();
      await layout('form');
      const facts = {
        company: 'AcmePrivate <b>secret</b>',
        product: 'video',
        stack: 'Redis',
        role: 'Engineer',
        format: 'Design',
        scale: '100K users',
      };
      for (const [k, v] of Object.entries(facts))
        await l('[data-profile="' + k + '"]').fill(v);
      await act('profile-apply');
      await nav('plan');
      for (const id of ['cdn', 'cache-strat'])
        assert.equal(await l('[data-id="' + id + '"] + div strong').count(), 1);
      const step = '[data-change=step][data-id=cdn]';
      await l(step).check();
      await nav('drill');
      assert.equal(await l('[data-change=design]').inputValue(), 'video');
      assert.equal(
        await l('#view a[href*="/labs/video-premiere-cdn/"]').count(),
        1,
      );
      assert.equal(await l('#view b').filter({ hasText: 'secret' }).count(), 0);
      await p.reload();
      await open();
      assert.equal(
        await l('[data-profile=company]').inputValue(),
        facts.company,
      );
      await nav('plan');
      assert(await l(step).isChecked());
      await nav('cards');
      await nav('interview');
      assert.equal(
        await l('[data-change=interview-design]').inputValue(),
        'video',
      );
      console.log(
        lang,
        width,
        'PASS profile, priorities, persistence, lab link, escape, drill, interview selection',
      );
      await p.evaluate(() => {
        window.testPrompts = [];
        window.claude = {
          use: async (cap) => {
            if (cap === 'sample')
              return {
                json: async (prompt) => {
                  window.testPrompts.push(prompt);
                  return {
                    verdict: 'practice',
                    strengths: ['Fixture only'],
                    gaps: ['Synthetic gap'],
                    next: 'Synthetic next',
                  };
                },
              };
          },
        };
      });
      for (const share of [false, true]) {
        await act('interview-start');
        await layout('stage');
        await l('[data-transcript]').fill('Synthetic response XYZ');
        await act('interview-next');
        await act('interview-finish');
        await layout('results');
        const consent = l('[data-share-profile]');
        assert.equal(await consent.isChecked(), false);
        if (share) await consent.check();
        await act('interview-grade');
        await p.getByText('Synthetic next').waitFor();
        const prompt = await p.evaluate(() => window.testPrompts.at(-1));
        assert(prompt.includes('Synthetic response XYZ'));
        const payload = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
        assert.deepEqual(payload.context, share ? facts : undefined);
        assert.equal(prompt.includes('AcmePrivate'), share);
        await act('interview-reset');
      }
      await nav('progress');
      await act('export');
      const raw = await l('[data-transfer]').inputValue();
      assert(
        !raw.includes('AcmePrivate') &&
          !raw.includes('XYZ') &&
          !raw.includes('Redis'),
      );
      assert.equal(JSON.parse(raw).interviews.video, 'practice');
      await nav('today');
      await open();
      await act('profile-off');
      await nav('interview');
      const normal = await l('[data-change=interview-design]').inputValue();
      assert.equal(normal, 'url');
      await nav('today');
      await open();
      await act('profile-clear');
      await p.reload();
      await open();
      assert.equal(await l('[data-profile=company]').inputValue(), '');
      assert.deepEqual(errors, []);
      assert.deepEqual(requests, []);
      console.log(
        lang,
        'PASS synthetic local grading fixture with and without profile, export privacy, clear, zero web requests, no page errors',
      );
      await p.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
