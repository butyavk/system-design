#!/usr/bin/env node
// Pass the base URL of the built site, including /system-design/.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { readFileSync, readdirSync } from 'node:fs';

const recordings = JSON.parse(readFileSync('src/data/lab-recordings.json', 'utf8'));
const base = new URL(process.argv[2]);
const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
const failures = [];
try {
  // These labs have settings and a live scene of their own instead of the shared player.
  const own = ['ticket-oversell.json', 'idempotent-provider.json', 'replication-lag.json', 'consistent-hashing.json', 'kafka-partitions.json', 'rate-limiter.json', 'seam-lab.json', 'load-balancing.json', 'dual-write-outbox.json', 'news-feed-fan-out.json', 'kubernetes-rollout.json', 'chat-delivery.json', 'retry-storm.json', 'queues-back-pressure.json', 'video-premiere-cdn.json'];
  const labs = readdirSync('labs/guide/scenarios').filter(name => name.endsWith('.json') && !own.includes(name));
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
      const lab = page.locator('.quick');
      const replay = lab.locator('lab-replay');
      assert.equal(await page.locator('lab-film, [src*="/lab-films/"], a[href*="/lab-films/"], a[href$="#film"]').count(), 0, slug);
      assert.equal(await page.locator('#quick').count(), 1, slug);
      // This lab has its own scene on top; the video walkthrough and the film are folded below it.
      const cache = slug === 'cache-stampede';
      assert.equal(await lab.getAttribute('id'), recordings[slug]?.flowOnly || cache ? 'experiment' : 'quick', slug);
      if (cache) {
        assert.equal(await page.locator('#quick stampede-lab').count(), 1);
        assert.equal(await page.locator('#film.film').count(), locale === 'ru' ? 1 : 0);
        await page.locator('details:has(.quick) > summary').click();
      }
      if (locale === 'en' && !recordings[slug]?.flowOnly) {
        assert.equal(await replay.locator('a[href="#run-it"]').count(), 1, slug);
        assert.equal(await page.locator('#run-it').count(), 1, slug);
      }
      if (recordings[slug]?.flowOnly) {
        const flow = JSON.parse(readFileSync(`labs/${slug}/flow/flow.json`, 'utf8'));
        assert.equal(await replay.count(), 0);
        await page.locator('#quick lab-flow-view').scrollIntoViewIfNeeded();
        await page.locator('#quick .lab-flow').waitFor();
        await page.locator('details:has(.quick) > summary').click();
        const rows = await lab.locator('#summary tbody tr:visible').evaluateAll(rows =>
          rows.map(row => [...row.cells].slice(1).map(cell => cell.textContent.replace(',', '.'))));
        // Every recorded row must match the flow totals; the table shows the first two runs.
        const {keys, runs} = recordings[slug];
        const totals = id => flow.runs.find(run => run.id === id).totals;
        const expected = id => keys.map(key => totals(id)[key] === undefined ? 'not yet' : String(totals(id)[key]));
        for (const [id, [row]] of Object.entries(runs)) assert.deepEqual(row, expected(id), `${slug} ${id}`);
        const [before, after] = Object.keys(runs);
        assert.deepEqual(rows, keys.map((_, i) => [expected(before)[i], expected(after)[i]]), slug);
        assert(await lab.evaluate(el => el.scrollWidth <= el.clientWidth + 1), slug);
        continue;
      }
      await replay.locator('.play').waitFor();
      if (cache || await lab.getAttribute('id') === 'experiment') await lab.scrollIntoViewIfNeeded();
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
        const { hasAudio, video: path } = await replay.evaluate((el, i) => JSON.parse(el.dataset.steps)[i], i);
        const filePath = 'public/' + path.slice(base.pathname.length);
        const streams = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a',
          '-show_entries', 'stream=index', '-of', 'csv=p=0', filePath], { encoding: 'utf8' });
        assert.equal(hasAudio, Boolean(streams.trim()), filePath);
        const listen = replay.locator('.listen');
        assert.equal(await listen.isVisible(), hasAudio);
        const label = hasAudio ? ['Play with sound', 'Смотреть со звуком'] : ['Play without sound', 'Смотреть без звука'];
        assert.equal(await replay.locator('.play').textContent(), label[Number(locale === 'ru')]);
        await replay.locator('.play').press('Enter');
        await page.waitForFunction(hasAudio => {
          const v = document.querySelector('#narration');
          return v.videoWidth > 0 && !v.paused && v.muted === !hasAudio && v.currentTime > 0;
        }, hasAudio);
        assert.equal(await listen.isVisible(), hasAudio);
        if (hasAudio) {
          await listen.press('Enter');
          assert(await video.evaluate(el => el.muted));
          await listen.press('Enter');
          assert(await video.evaluate(el => !el.muted));
        }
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
  mobile.on('pageerror', error => failures.push(error.message));
  const offlinePlayer = await browser.newPage({ ...phone, javaScriptEnabled: false });
  for (const file of labs) {
    const cache = file === 'cache-stampede.json';
    // A link to a folded section must open it.
    const url = new URL('ru/labs/' + file.slice(0, -5) + (cache ? '/#experiment' : '/#quick'), base).href;
    await mobile.goto(url);
    if (recordings[file.slice(0, -5)]?.flowOnly) {
      await mobile.locator('#quick .lab-flow').waitFor();
      await offlinePlayer.goto(url);
      await offlinePlayer.locator('details:has(.quick) > summary').tap();
      assert(await offlinePlayer.locator('#summary table').isVisible(), file);
      continue;
    }
    const player = mobile.locator('lab-replay');
    await player.locator('.play').tap();
    await mobile.waitForFunction(() => document.querySelector('#narration').currentTime > 0);
    await player.locator('input').press('End');
    await player.locator('.next').waitFor();
    const hasAudio = await player.evaluate(el => JSON.parse(el.dataset.steps)[0].hasAudio);
    assert(await player.locator('video').evaluate((el, audible) => el.paused && el.muted === !audible, hasAudio));
    const box = await player.locator('table').boundingBox();
    assert(box.y >= 0 && box.y + box.height <= phone.viewport.height, file);
    await offlinePlayer.goto(url);
    if (cache && !await offlinePlayer.locator('.quick').isVisible()) await offlinePlayer.locator('details:has(.quick) > summary').tap();
    assert(await offlinePlayer.locator('#summary table').isVisible(), file);
  }
  console.log(labs.length, 'phone layouts and script-free comparisons passed');

  // Replay the mobile case with the second cache experiment. Sample the DOM
  // after presentation callbacks have run, without assuming a timeupdate rate.
  await mobile.setViewportSize({ width: 390, height: 764 });
  await mobile.goto(new URL('ru/labs/cache-stampede/#experiment', base).href);
  const player = mobile.locator('lab-replay');
  await player.locator('.steps summary').tap();
  await player.locator('.choice').selectOption('1');
  await player.evaluate(el => {
    const video = el.querySelector('video');
    const frames = JSON.parse(el.dataset.steps)[1].frames;
    const rows = [...el.querySelectorAll('tbody tr')];
    window.replayCheck = { samples: 0, mismatches: 0 };
    function sample(_, { mediaTime }) {
      const fraction = Math.round(mediaTime * 15) / Math.round(video.duration * 15);
      const expected = frames[Math.min(frames.length - 1, Math.floor(fraction * frames.length))];
      requestAnimationFrame(() => {
        window.replayCheck.samples++;
        if (rows.some((row, i) => row.cells[1].textContent !== expected[i])) {
          window.replayCheck.mismatches++;
        }
      });
      if (!video.ended) video.requestVideoFrameCallback(sample);
    }
    video.requestVideoFrameCallback(sample);
  });
  await player.locator('.play').tap();
  await mobile.waitForFunction(() => {
    const v = document.querySelector('#narration');
    return !v.paused && !v.muted && v.currentTime > 6;
  }, null, { timeout: 15000 });
  const copy = await player.locator('.copy').boundingBox();
  assert(copy.y + copy.height <= mobile.viewportSize().height);
  await player.locator('.next').waitFor({ timeout: 15000 });
  const check = await mobile.evaluate(() => window.replayCheck);
  assert(check.samples > 100);
  assert.equal(check.mismatches, 0);
  console.log('Cache lease playback and measurements stayed in sync for', check.samples, 'frames');
  // Hold the response until the user jumps, then check the actual media position.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await mobile.route('**/*.mp4', async route => {
    await gate;
    await route.continue();
  });
  await mobile.reload({ waitUntil: 'domcontentloaded' });
  await player.locator('.play').tap();
  await player.getByText('Загрузка видео…').waitFor({ timeout: 3000 });
  assert(await player.locator('input').isDisabled());
  await player.locator('.end').tap();
  release();
  await mobile.waitForFunction(() => {
    const v = document.querySelector('#narration');
    return v.paused && v.duration > 0 && Math.abs(v.currentTime - v.duration) < 0.07;
  }, null, { timeout: 8000 });
  console.log('Jump before video metadata arrived passed');
  await mobile.unroute('**/*.mp4');
  await mobile.route('**/*.mp4', route => route.abort('failed'));
  await mobile.reload({ waitUntil: 'domcontentloaded' });
  await player.locator('.listen').tap();
  await player.locator('.problem').waitFor({ timeout: 5000 });
  assert.equal(await player.locator('.play').textContent(), 'Повторить');
  await mobile.unroute('**/*.mp4');
  await player.locator('.play').tap();
  await mobile.waitForFunction(() => {
    const v = document.querySelector('#narration');
    return v.muted && !v.error && !v.paused && v.currentTime > 0;
  }, null, { timeout: 8000 });
  assert(await player.locator('.problem').isHidden());
  assert(await player.locator('input').isEnabled());
  await player.locator('.listen').tap();
  assert(await player.locator('video').evaluate(v => !v.muted && !v.paused));
  console.log('Retry after network failure, silent start and unmute passed');
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
