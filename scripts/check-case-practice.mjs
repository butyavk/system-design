// Run against a built site. Optionally pass the unpacked offline series as argv[3].
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';

const base = new URL(process.argv[2]);
const folder = process.argv[3];
const recordings = JSON.parse(readFileSync(new URL('../src/data/lab-recordings.json', import.meta.url)));
const labs = Object.keys(JSON.parse(readFileSync(new URL('../src/data/lab-links.json', import.meta.url))));
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
const scenarios = {
  url: [[1, 0], /отклонено|rejected/i],
  chat: [[1, 2], /100 (с|s)/],
  video: [[1, 0, 1], /360p/],
  feed: [[100, 0], /110 (мс|ms)/],
  ride: [[1, 1], /остался свободен|stays available/],
  booking: [[1, 1, 1], /13:05.*(Снимаем резерв|Release)/],
  payout: [[1, 1, 0], /Утро|Morning/],
};
const errors = [];
async function exercise(page, id) {
  const [inputs, expected] = scenarios[id];
  const group = page.locator('.case-practice');
  const results = group.locator('ol');
  const original = await results.innerText();
  const controls = group.locator('select, input');
  assert.equal(await controls.count(), inputs.length);
  for (const [i, n] of inputs.entries()) {
    const input = controls.nth(i);
    if (await input.getAttribute('type') === 'range') await input.press('End');
    else await input.selectOption(String(n));
  }
  assert.match(await results.innerText(), expected);
  if (id === 'feed') {
    await controls.last().selectOption('1');
    assert.match(await results.locator('li').nth(1).innerText(), /· 10 (мс|ms)/);
  }
  if (id === 'ride') {
    await controls.last().selectOption('0');
    assert.match(await results.innerText(), /освобождаем|release/);
  }
  if (id === 'booking') {
    await controls.last().selectOption('0');
    assert.doesNotMatch(await results.innerText(), /Снимаем резерв|Release/);
  }
  if (id === 'video') {
    await controls.nth(1).selectOption('1');
    assert.match(await results.innerText(), /Можно начинать|All three checks pass/);
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), id);
  await group.locator('button').click();
  assert.equal(await results.innerText(), original);
}

try {
  for (const [width, height] of [[320, 568], [390, 760]]) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    for (const lang of ['ru/', '']) {
      for (const id of Object.keys(scenarios)) {
        await page.goto(new URL(lang + 'practice/sandbox/?design=' + id, base).href);
        await page.locator('[data-design="' + id + '"][aria-pressed=true]').waitFor();
        await page.evaluate(() => document.fonts.ready);
        const slot = page.locator('[data-slot]').first();
        const box = await slot.boundingBox();
        assert(box.y >= 0 && box.y + 40 <= height, [lang, width, id, box.y].join(' '));
        assert(await slot.evaluate(el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left + 24, r.top + 20));
        }), 'Slot covered ' + id);
        await page.locator('#case-practice summary').click();
        await exercise(page, id);
      }
      for (const slug of labs) {
        const anchor = slug === 'cache-stampede' ? '#experiment' : '#quick';
        await page.goto(new URL(lang + 'labs/' + slug + '/' + anchor, base).href);
        await page.evaluate(() => document.fonts.ready);
        // The labs rebuilt around settings open with their own button; the old player lives in a folded section.
        if (await page.locator('.settings-lab').count()) {
          await page.locator('.settings-lab [data-main]').waitFor();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), slug);
          continue;
        }
        if (recordings[slug]?.flowOnly) {
          const flow = page.locator('lab-flow-view');
          await flow.scrollIntoViewIfNeeded();
          await flow.locator('.lab-flow').waitFor();
          assert(await flow.evaluate(el => el.scrollWidth <= el.clientWidth + 2), slug);
          assert.equal(await page.locator('#quick video').count(), 0);
          continue;
        }
        await page.locator(anchor + ' lab-replay .play').waitFor();
        assert.equal(await page.locator('lab-film').count(), 0, slug);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), slug);
      }
      console.log('PASS', width, lang || 'en', '7 exercises, first slots and lab replays');
    }
    if (folder && width === 390) {
      for (const id of Object.keys(scenarios)) {
        const url = pathToFileURL(resolve(folder, id === 'url' ? 'bitly' : id, 'index.html'));
        await page.goto(url.href);
        await page.waitForFunction(() => document.querySelector('video').duration < 61);
        await page.locator('#cc').click();
        await page.locator('#sound').click();
        const end = async () => {
          await page.locator('video').evaluate(v => { v.currentTime = v.duration - .35; return v.play(); });
          await page.locator('#next').waitFor();
          await page.locator('#next').click();
        };
        await end();
        await page.waitForFunction(() => {
          const v = document.querySelector('video');
          return v.duration > 880 && !v.paused && v.muted &&
            [...v.textTracks].filter(t => t.mode === 'showing' && t.cues?.length > 200).length === 1;
        });
        await end();
        assert(await page.locator('#task').evaluate(el => el === document.activeElement));
        await exercise(page, id);
        console.log('PASS offline', id, 'short → full → practice');
      }
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
