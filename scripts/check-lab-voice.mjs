#!/usr/bin/env node
// Usage: node scripts/check-lab-voice.mjs http://localhost:19800/system-design/
// BROWSER=chromium or BROWSER=webkit selects one engine. Requires ffmpeg. The browser receives synthetic MP3s only during this test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';

const base = new URL(process.argv[2]);
const temp = await mkdtemp(join(tmpdir(), 'lab-voice-'));
async function tone(hz, seconds, bitrate = '64k') {
  const file = join(temp, hz + '.mp3');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`, '-b:a', bitrate, file]);
  return 'data:audio/mpeg;base64,' + (await readFile(file)).toString('base64');
}

// Answer the metadata probe, then stop delivering bytes partway through
// playback. Keep the connection open so neither error nor ended rescues it.
async function interruptedClip() {
  const data = Buffer.from((await tone(660, 4, '320k')).split(',')[1], 'base64');
  const server = createServer((req, res) => {
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = range ? Number(range[1]) : 0;
    const end = Math.min(Number(range?.[2] || data.length - 1), data.length - 1);
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${data.length}` }),
    });
    const cutoff = Math.floor(data.length / 2);
    if (end < cutoff) res.end(data.subarray(start, end + 1));
    else res.write(data.subarray(start, cutoff));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/interrupted.mp3`,
    close() { server.close(); server.closeAllConnections(); },
  };
}

async function check(browser, lang, width, clips, interrupted) {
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
  const hide = () => page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
  });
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
    let mode = 'partial';
    let atStart = false;
    let interrupt = false;
    await page.route('**/lab-flow/rate-limiter.json', async route => {
      await shell.evaluate((el, { lines, clips, mode, atStart, interrupt }) => {
        const [fixed, sliding] = JSON.parse(el.dataset.steps);
        const beats = lines.map((text, i) => ({ text, t: [1932, 2000, 2600][i], audio: clips[i] }));
        beats[1].revealedBy = 'cross-boundary';
        if (interrupt) beats[0].audio = interrupt;
        if (atStart) {
          beats[1].t = beats[0].t;
          beats.splice(1, 0, { ...beats[0], text: lines[0] + ' 2' });
        }
        const partial = beats.map((beat, i) => ({ ...beat, audio: i === 1 ? '' : beat.audio }));
        fixed.audio = clips[2];
        fixed.beats = mode === 'partial' ? partial : mode === 'none'
          ? beats.map(beat => ({ ...beat, audio: '' })) : mode === 'legacy' ? undefined : beats;
        sliding.audio = '';
        sliding.beats = mode === 'full' ? partial : undefined;
        if (sliding.beats) sliding.beats[0].t = 1934;
        el.dataset.steps = JSON.stringify([fixed, sliding]);
      }, { lines, clips, mode, atStart, interrupt });
      if (atStart) {
        const response = await route.fetch();
        const json = await response.json();
        json.questions.find(q => q.run === 'fixed').t = 1932;
        return route.fulfill({ response, json });
      }
      await route.continue();
    });
    const load = async () => {
      await page.goto(new URL((ru ? 'ru/' : '') + 'labs/rate-limiter/', base).href);
      // The player lives in a folded section below the lab.
      await page.locator('details:has(lab-flow-view)').evaluate(el => { el.open = true; });
      await shell.scrollIntoViewIfNeeded();
      await flow.waitFor();
    };
    await load();
    const texts = await shell.evaluate(el => JSON.parse(el.dataset.steps).map(step => step.text));
    const labels = story.locator('[data-story-step]');
    const titles = await shell.evaluate(el => JSON.parse(el.dataset.steps).map(step => step.title));
    const neutral = ru ? ['Шаг 1', 'Шаг 2'] : ['Step 1', 'Step 2'];
    for (const set of ['partial', 'none']) {
      mode = set;
      if (set === 'none') await load();
      assert.deepEqual(await labels.allTextContents(), neutral);
      assert.ok(await copy.isHidden());
      assert.equal(await oldAudio.count(), 0);
      assert.equal(await subtitle.textContent(), lines[0]);
      await action('sound').click();
      await waitForClock(2000);
      assert.equal(await playing(), 0);
      assert.deepEqual(await page.evaluate(() => window.calls.filter(call => call === 'play')), []);
    }
    // Only steps without beats may show a standalone recording.
    mode = 'legacy';
    await load();
    assert.ok(await copy.isVisible());
    assert.equal(await copy.textContent(), texts[0]);
    assert.ok(await oldAudio.isVisible());
    assert.ok(await oldAudio.evaluate((el, src) => el.controls && el.src === src, clips[2]));
    await oldAudio.evaluate(el => el.play());
    await hide();
    assert.ok(await oldAudio.evaluate(el => !el.paused), 'step recording continues in the background');
    assert.ok(await subtitle.isHidden());
    // (d) No clips, no recording, no beats.
    await shell.locator('[data-story-step=sliding]').click();
    assert.equal(await copy.textContent(), texts[1]);
    assert.ok(await copy.isVisible());
    assert.equal(await oldAudio.count(), 0);
    assert.ok(await action('sound').isHidden());

    // (a) A complete set of clips wins over the old recording.
    mode = 'full';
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
    await hide();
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
    assert.deepEqual(await labels.allTextContents(), neutral);
    await flow.locator('[data-choice=yes]').click();
    assert.deepEqual(await labels.allTextContents(), [titles[0], neutral[1]]);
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
    assert.ok(await copy.isHidden());
    assert.equal(await oldAudio.count(), 0);
    assert.deepEqual(await labels.allTextContents(), titles);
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

    // Two introductions and the prediction share the first timestamp.
    atStart = true;
    await page.evaluate(() => sessionStorage.clear());
    await load();
    const spoken = width === 390;
    assert.ok(await question.isHidden());
    await action(spoken ? 'sound' : 'silent').click();
    if (spoken) await hear();
    assert.equal(await subtitle.textContent(), lines[0]);
    assert.ok(await question.isHidden());
    await subtitle.filter({ hasText: lines[0] + ' 2' }).waitFor();
    assert.ok(await question.isHidden());
    await question.waitFor();
    assert.equal(await clock(), 1932);
    assert.equal(await subtitle.textContent(), lines[0] + ' 2');
    assert.equal(await playing(), 0);
    await flow.locator('[data-choice=yes]').click();
    await subtitle.filter({ hasText: lines[1] }).waitFor();
    await waitForClock(2600);
    if (spoken) await hear();
    assert.equal(await playing(), Number(spoken));
    await action('then').click();
    assert.ok(await copy.isHidden());
    assert.equal(await oldAudio.count(), 0);

    if (!ru && width === 390) {
      atStart = false;
      interrupt = interrupted.url;
      await load();
      await page.unrouteAll();
      await page.evaluate(() => {
        const audio = window.tracks[0];
        audio.addEventListener('playing', () => {
          const record = () => { window.interruption ??= performance.now(); };
          audio.addEventListener('waiting', record);
          audio.addEventListener('stalled', record);
        }, { once: true });
      });
      await action('sound').click();
      await flow.locator('.lf-beat').filter({ hasText: 'Captions only' }).waitFor({ timeout: 12000 });
      const fallback = Date.now();
      const { heard, waited } = await page.evaluate(() => ({
        heard: window.tracks[0].currentTime,
        waited: performance.now() - window.interruption,
      }));
      assert.ok(waited >= 3800 && waited < 5000, `waited ${waited}ms after playback stalled`);
      // WebKit can fire playing and stalled without advancing the media clock.
      if (browser.browserType() === 'chromium') assert.ok(heard > 0.5 && heard < 2.5, `interrupted after ${heard}s`);
      assert.equal(await subtitle.textContent(), lines[0]);
      await subtitle.filter({ hasText: lines[1] }).waitFor();
      assert.ok(Math.abs(Date.now() - fallback - (2500 - heard * 1000)) < 600, 'only unread time remains');
      await hear();
    }
    assert.deepEqual(errors, []);
    console.log(`PASS voice ${browser.browserType().name()} ${lang} ${width}px`);
  } finally {
    await page.close();
  }
}

let interrupted;
try {
  interrupted = await interruptedClip();
  const clips = [await tone(330, 1.5), await tone(440, 3), await tone(550, 1.8)];
  const engines = [chromium, webkit].filter(engine => !process.env.BROWSER || engine.name() === process.env.BROWSER);
  assert.ok(engines.length, 'Expected BROWSER=chromium or webkit');
  for (const engine of engines) {
    const browser = await engine.launch();
    try {
      for (const lang of ['en', 'ru']) {
        for (const width of [390, 1280]) await check(browser, lang, width, clips, interrupted);
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  interrupted?.close();
  await rm(temp, { recursive: true, force: true });
}
