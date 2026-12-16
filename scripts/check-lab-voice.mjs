#!/usr/bin/env node
// Usage: node scripts/check-lab-voice.mjs http://localhost:19800/system-design/
// Requires ffmpeg. The browser receives synthetic MP3s only during this test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';

const base = new URL(process.argv[2]);
const temp = await mkdtemp(join(tmpdir(), 'lab-voice-'));
async function tone(hz, seconds) {
  const file = join(temp, hz + '.mp3');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`, file]);
  return 'data:audio/mpeg;base64,' + (await readFile(file)).toString('base64');
}

async function check(browser, lang, width, clips) {
  const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: 'reduce', locale: lang });
  const errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  const ru = lang === 'ru';
  const shell = page.locator('lab-flow-view');
  const flow = shell.locator('.lab-flow');
  const action = name => flow.locator(`[data-action="${name}"]`);
  const subtitle = flow.locator('.lf-subtitle');
  const seek = time => flow.locator('.lf-range').evaluate((el, time) => {
    el.value = time;
    el.dispatchEvent(new Event('input'));
  }, time);
  const playing = () => page.evaluate(() => window.tracks.filter(a => !a.paused).length);
  const clock = async () => Number(await flow.getAttribute('data-time'));
  const waitForClock = ms => shell.locator(`.lab-flow[data-time="${ms}"]`).waitFor();
  const hear = () => page.waitForFunction(() => window.tracks.some(a => !a.paused && a.currentTime > 0.05));
  const lines = ru ? ['Вступление', 'Результат', 'Вывод'] : ['Introduction', 'Result', 'Conclusion'];
  try {
    await page.addInitScript(() => {
      window.tracks = [];
      window.overlap = false;
      const NativeAudio = Audio;
      window.Audio = function () {
        const track = new NativeAudio();
        window.tracks.push(track);
        track.addEventListener('play', () => {
          if (window.tracks.filter(a => !a.paused).length > 1) window.overlap = true;
        });
        return track;
      };
    });
    // The component reads data-steps after fetching the recording. Substitute
    // short deterministic lines here so copy edits never affect the timing test.
    await page.route('**/lab-flow/rate-limiter.json', async route => {
      await shell.evaluate((el, { lines, clips }) => {
        const steps = JSON.parse(el.dataset.steps);
        if (!steps[0].beats?.length || steps[0].audio) throw Error('expected a narrated step');
        steps[0].beats = lines.map((text, i) => ({ text, t: [1932, 2000, 2600][i], audio: clips[i] }));
        steps[1].beats = lines.map((text, i) => ({ text, t: [1934, 2000, 2600][i], audio: '' }));
        el.dataset.steps = JSON.stringify(steps);
      }, { lines, clips });
      await route.continue();
    });
    await page.goto(new URL((ru ? 'ru/' : '') + 'labs/rate-limiter/', base).href);
    await shell.scrollIntoViewIfNeeded();
    await flow.waitFor();
    assert.equal(await subtitle.getAttribute('aria-live'), 'polite');
    assert.equal(await subtitle.textContent(), lines[0]);
    assert.equal(await flow.getAttribute('data-playing'), 'false');
    assert.ok(await flow.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await seek(2800);
    assert.equal(await clock(), 2000);
    assert.equal(await subtitle.textContent(), lines[0]);
    await seek(1932);
    await flow.getByRole('button', { name: ru ? 'Смотреть со звуком' : 'Play with sound' }).press('Enter');
    await flow.locator('.lf-question').waitFor();
    assert.equal(await playing(), 0);
    assert.equal(await clock(), 2000);
    assert.equal(await subtitle.textContent(), lines[0]);
    assert.ok(await action('sound').isDisabled());
    await flow.locator('[data-choice=yes]').click();
    await hear();
    assert.equal(await subtitle.textContent(), lines[0]);
    assert.equal(await clock(), 2000);
    await action('play').click();
    assert.equal(await playing(), 0);
    const paused = await page.evaluate(() => window.tracks[0].currentTime);
    await action('play').click();
    await page.waitForFunction(old => window.tracks[0].currentTime > old + 0.1, paused);
    await subtitle.filter({ hasText: lines[1] }).waitFor();
    await waitForClock(2600);
    assert.equal(await playing(), 1);
    assert.equal(await subtitle.textContent(), lines[1]);
    await subtitle.filter({ hasText: lines[2] }).waitFor();
    await waitForClock(2942);
    assert.equal(await playing(), 1, 'last clip finishes after the cue stops advancing');
    await shell.locator('.lab-flow[data-playing=false]').waitFor();
    assert.equal(await playing(), 0);
    await seek(2300);
    assert.equal(await subtitle.textContent(), lines[1]);
    await action('play').click();
    await hear();
    await seek(1932);
    assert.equal(await playing(), 0);
    await action('play').click();
    await hear();
    await shell.locator('[data-story-step=sliding]').click();
    assert.equal(await playing(), 0);
    assert.equal(await flow.getAttribute('data-playing'), 'false');
    await action('sound').click();
    await flow.locator('[data-choice=no]').click();
    const start = Date.now();
    await subtitle.filter({ hasText: lines[1] }).waitFor();
    assert.ok(Date.now() - start >= 2200, 'missing file should allow time to read');
    assert.equal(await playing(), 0);
    await shell.locator('[data-story-step=fixed]').click();
    await action('sound').click();
    await hear();
    await action('silent').click();
    assert.equal(await playing(), 0);
    await waitForClock(2000);
    assert.equal(await subtitle.textContent(), lines[0]);
    await action('sound').click();
    await hear();
    await shell.locator('[data-tab=explore]').click();
    assert.equal(await playing(), 0);
    assert.ok(await subtitle.isHidden());
    await shell.locator('[data-tab=story]').click();
    await action('sound').click();
    await hear();
    // A language change replaces the entire localized component.
    await shell.evaluate(el => el.remove());
    assert.equal(await playing(), 0);
    assert.equal(await page.evaluate(() => window.overlap), false);
    assert.deepEqual(errors, []);
    console.log(`PASS voice ${browser.browserType().name()} ${lang} ${width}px`);
  } finally {
    await page.close();
  }
}

try {
  const clips = [await tone(330, 1.5), await tone(440, 3), await tone(550, 1.8)];
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (const lang of ['en', 'ru']) {
        for (const width of [390, 1280]) await check(browser, lang, width, clips);
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
