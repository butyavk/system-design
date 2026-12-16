#!/usr/bin/env node
// Usage: node scripts/check-lab-voice.mjs http://localhost:19800/system-design/
// BROWSER=chromium or BROWSER=webkit selects one engine. Requires ffmpeg. The browser receives synthetic MP3s only during this test.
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
  const story = shell.locator('[data-panel=story]');
  const copy = story.locator(':scope > p');
  const oldAudio = story.locator('audio');
  const question = flow.locator('.lf-question');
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
      window.calls = [];
      const NativeAudio = Audio;
      window.Audio = function () {
        const track = new NativeAudio();
        window.tracks.push(track);
        const play = track.play.bind(track);
        const pause = track.pause.bind(track);
        track.play = () => {
          window.calls.push('play');
          return window.stall ? new Promise(() => {}) : play();
        };
        track.pause = () => {
          window.calls.push('pause');
          pause();
        };
        return track;
      };
    });
    // Override only this page's localized inputs before mount. The component
    // still chooses the mode, including when only some clips are available.
    let legacy = true;
    await page.route('**/lab-flow/rate-limiter.json', async route => {
      await shell.evaluate((el, { lines, clips, legacy }) => {
        const [fixed, sliding] = JSON.parse(el.dataset.steps);
        const beats = lines.map((text, i) => ({ text, t: [1932, 2000, 2600][i], audio: clips[i] }));
        const partial = beats.map((beat, i) => ({ ...beat, audio: i === 1 ? '' : beat.audio }));
        fixed.audio = clips[2];
        fixed.beats = legacy ? partial : beats;
        sliding.audio = '';
        sliding.beats = legacy ? undefined : partial;
        if (sliding.beats) sliding.beats[0].t = 1934;
        el.dataset.steps = JSON.stringify([fixed, sliding]);
      }, { lines, clips, legacy });
      await route.continue();
    });
    const load = async () => {
      await page.goto(new URL((ru ? 'ru/' : '') + 'labs/rate-limiter/', base).href);
      await shell.scrollIntoViewIfNeeded();
      await flow.waitFor();
    };
    await load();
    const texts = await shell.evaluate(el => JSON.parse(el.dataset.steps).map(step => step.text));
    // (b) Keep the step recording if even one clip is missing.
    assert.ok(await copy.isVisible());
    assert.equal(await copy.textContent(), texts[0]);
    assert.ok(await oldAudio.isVisible());
    assert.ok(await oldAudio.evaluate((el, src) => el.controls && el.src === src, clips[2]));
    assert.ok(await subtitle.isHidden());
    // (d) No clips, no recording, no beats.
    await shell.locator('[data-story-step=sliding]').click();
    assert.equal(await copy.textContent(), texts[1]);
    assert.ok(await copy.isVisible());
    assert.equal(await oldAudio.count(), 0);
    assert.ok(await action('sound').isHidden());

    // (a) A complete set of clips wins over the old recording.
    legacy = false;
    await load();
    assert.ok(await copy.isHidden());
    assert.equal(await oldAudio.count(), 0);
    assert.equal(await subtitle.getAttribute('aria-live'), 'polite');
    assert.equal(await subtitle.textContent(), lines[0]);
    assert.equal(await flow.getAttribute('data-playing'), 'false');
    assert.ok(await flow.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await seek(2800);
    assert.equal(await clock(), 2000);
    assert.equal(await subtitle.textContent(), lines[0]);
    await seek(1932);
    await flow.getByRole('button', { name: ru ? 'Смотреть со звуком' : 'Play with sound' }).press('Enter');
    await hear();
    await waitForClock(2000);
    assert.deepEqual(await page.evaluate(() => window.calls.slice(-3)), ['play', 'pause', 'play']);
    assert.ok(await question.isHidden(), 'finish the introduction before asking');
    assert.equal(await subtitle.textContent(), lines[0]);
    await action('play').click();
    assert.equal(await playing(), 0);
    const paused = await page.evaluate(() => window.tracks[0].currentTime);
    await action('play').click();
    await page.waitForFunction(old => window.tracks[0].currentTime > old + 0.1, paused);
    await question.waitFor();
    assert.equal(await playing(), 0);
    assert.ok(await page.evaluate(() => window.tracks[0].ended));
    assert.equal(await clock(), 2000);
    assert.equal(await subtitle.textContent(), lines[0]);
    assert.ok(await action('sound').isDisabled());
    await flow.locator('[data-choice=yes]').click();
    await subtitle.filter({ hasText: lines[1] }).waitFor();
    await hear();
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
    // (c) No step recording and an incomplete set: captions throughout.
    await shell.locator('[data-story-step=sliding]').click();
    assert.equal(await playing(), 0);
    assert.ok(await page.evaluate(() => window.tracks[0].onerror === null));
    assert.equal(await flow.getAttribute('data-playing'), 'false');
    const start = Date.now();
    await action('sound').click();
    await waitForClock(2000);
    assert.ok(await question.isHidden());
    assert.equal(await playing(), 0);
    await question.waitFor();
    assert.ok(Date.now() - start >= 2200, 'allow time to read before asking');
    await flow.locator('[data-choice=no]').click();
    await subtitle.filter({ hasText: lines[1] }).waitFor();
    assert.equal(await playing(), 0);
    // The diagram can still resize above the button until the next boundary.
    await waitForClock(2600);
    await action('then').click();
    assert.equal(await flow.getAttribute('data-run'), 'fixed');
    assert.ok(await copy.isVisible());
    assert.equal(await copy.textContent(), texts[1]);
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
    assert.equal(await page.evaluate(() => window.tracks.length), 1, 'reuse the unlocked element');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await shell.locator('[data-story-step=sliding]').click();
    assert.equal(await flow.getAttribute('data-playing'), 'true');
    await waitForClock(2000);
    assert.equal(await subtitle.textContent(), lines[0]);
    assert.equal(await playing(), 0);
    if (width === 390 && !ru) {
      await shell.locator('[data-story-step=fixed]').click();
      await page.evaluate(() => { window.stall = true; });
      const stalled = Date.now();
      await action('sound').click();
      await flow.locator('.lf-beat').filter({ hasText: 'Captions only' }).waitFor();
      assert.ok(Date.now() - stalled >= 3800);
      await page.evaluate(() => { window.stall = false; });
      await subtitle.filter({ hasText: lines[1] }).waitFor();
      assert.ok(Date.now() - stalled >= 6200, 'fallback gives the full reading time');
      await hear();
    } else {
      await shell.locator('[data-story-step=fixed]').click();
      await action('sound').click();
      await hear();
    }
    // A language change replaces the entire localized component.
    await shell.evaluate(el => el.remove());
    assert.equal(await playing(), 0);
    assert.deepEqual(errors, []);
    console.log(`PASS voice ${browser.browserType().name()} ${lang} ${width}px`);
  } finally {
    await page.close();
  }
}

try {
  const clips = [await tone(330, 1.5), await tone(440, 3), await tone(550, 1.8)];
  const engines = [chromium, webkit].filter(engine => !process.env.BROWSER || engine.name() === process.env.BROWSER);
  assert.ok(engines.length, 'Expected BROWSER=chromium or webkit');
  for (const engine of engines) {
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
