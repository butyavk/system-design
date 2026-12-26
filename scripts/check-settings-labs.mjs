#!/usr/bin/env node
// Goes through every ordered pair of settings in the labs built on SettingsLab. Pass the base URL of the built site.
// DUMP=file writes every state (texts, table, picture) for a before/after comparison; ONLY=slug limits the run.
import { chromium, webkit } from 'playwright';
import { writeFileSync } from 'node:fs';

const LABS = ['ticket-oversell', 'idempotent-provider', 'replication-lag', 'cache-stampede', 'consistent-hashing', 'kafka-partitions', 'rate-limiter', 'seam-lab', 'load-balancing', 'dual-write-outbox', 'news-feed-fan-out', 'kubernetes-rollout', 'chat-delivery', 'retry-storm', 'queues-back-pressure', 'video-premiere-cdn'];
const base = process.argv[2];
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
const problems = [], states = [];
for (const slug of LABS.filter(s => !process.env.ONLY || s === process.env.ONLY)) for (const lang of ['', 'ru/']) for (const width of [1366, 390]) {
  const name = `${lang || 'en/'}${slug} ${width}`;
  const page = await browser.newPage({ viewport: { width, height: 740 }, reducedMotion: 'reduce' });
  // WebKit reports the site search as failed when the check leaves the page before it has loaded.
  page.on('pageerror', e => e.message.includes('Importing a module script failed') || problems.push(`${name}: ${e.message}`));
  // The lab ignores a second click for a moment; the check moves the clock instead of waiting.
  await page.addInitScript(() => {
    const now = performance.now.bind(performance);
    let extra = 0;
    performance.now = () => now() + extra;
    window.skip = () => { extra += 1300; };
  });
  const url = `${base}${lang}labs/${slug}/`;
  await page.goto(url);
  const setups = await page.evaluate(() => [...document.querySelectorAll('.setup fieldset')]
    .map(f => [...f.querySelectorAll('input')].map(i => [i.name, i.value])).reduce((all, group) => all.flatMap(a => group.map(o => [...a, o])), [[]]));
  const look = async state => {
    const seen = await page.evaluate(() => {
      const q = s => document.querySelector(`.settings-lab ${s}`);
      return { say: q('.say').innerText, buttons: [...document.querySelectorAll('.guide button')].filter(b => !b.hidden).map(b => b.textContent),
        note: q('[data-note]').textContent, path: q('[data-path]').innerHTML, rows: q('tbody').innerText, stage: q('.stage').innerHTML,
        quiz: !q('[data-quiz]').hidden, wide: document.documentElement.scrollWidth - innerWidth };
    });
    if (/undefined|NaN|Infinity|null/.test(JSON.stringify(seen))) problems.push(`${name} ${state}: a hole in the text`);
    if (seen.wide > 0) problems.push(`${name} ${state}: the page is ${seen.wide}px too wide`);
    states.push(`${name} ${state} ${JSON.stringify(seen)}`);
    return seen;
  };
  const click = () => page.evaluate(() => { window.skip(); document.querySelector('[data-main]').click(); });
  const run = async (setup, state) => {
    for (const [group, value] of setup) await page.evaluate(([g, v]) => {
      const input = document.querySelector(`.setup input[name="${g}"][value="${v}"]`);
      if (!input.checked) input.click();
    }, [group, value]);
    await look(`${state} set`);
    await click();
    await look(`${state} result`);
    await click();
    for (let step = 1; ; step++) {
      const { buttons } = await look(`${state} step ${step}`);
      await click();
      if (/[Cc]onclusion|выводу/.test(buttons[0])) break;
      if (step > 9) { problems.push(`${name} ${state}: the walk does not end`); break; }
    }
    return look(`${state} conclusion`);
  };
  const id = setup => setup.map(o => o[1]).join(',');
  for (const first of setups) for (const second of setups) if (first !== second) {
    await page.goto(url);
    await run(first, `${id(first)} > ${id(second)} (1)`);
    await run(second, `${id(first)} > ${id(second)} (2)`);
  }
  await page.goto(url);
  let end;
  for (const setup of setups) end = await run(setup, `all, ${id(setup)}`);
  if (!end.quiz) problems.push(`${name}: no question after all the runs`);
  if (await page.locator('.settings-lab tbody tr').count() !== setups.length) problems.push(`${name}: a run is missing from the table`);
  let right = 0;
  for (const value of await page.locator('.quiz input').evaluateAll(all => all.map(i => i.value))) {
    await page.evaluate(v => document.querySelector(`.quiz input[value="${v}"]`).click(), value);
    if (await page.locator('.quiz').getAttribute('data-quiz') === 'right') right++;
    states.push(`${name} answer ${value} ${await page.locator('[data-reply]').innerHTML()}`);
  }
  if (right !== 1) problems.push(`${name}: ${right} right answers`);
  await page.close();
}
await browser.close();
if (process.env.DUMP) writeFileSync(process.env.DUMP, states.join('\n') + '\n');
for (const p of [...new Set(problems)].slice(0, 20)) console.error(p);
console.log(`${states.length} states of the settings labs, ${problems.length} problems`);
process.exitCode = problems.length ? 1 : 0;
