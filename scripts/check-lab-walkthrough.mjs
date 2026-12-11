#!/usr/bin/env node
// With Chat Delivery running: node scripts/check-lab-walkthrough.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const panel = process.env.PANEL_URL ?? 'http://127.0.0.1:8200';
const browser = await chromium.launch();

try {
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 375, height: 667 } });
  await page.goto(panel);
  assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
  await page.goto(new URL('/?lang=en', panel).href);
  await page.goto(panel);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.goto(new URL('/?lang=ru', panel).href);
  const full = page.getByRole('button', { name: 'Все опыты и настройки' });
  await full.press('Enter');
  await page.locator('[data-preset="duplicate"]').press('Enter');
  await page.waitForFunction(() => document.activeElement.id === 'results');
  const jump = page.getByRole('button', {name: 'К итогу'});
  await jump.press('Enter');
  assert.equal(await page.locator('#play').innerText(), 'Повторить');
  const guide = page.getByRole('region', { name: 'Режим объяснения' });
  const toggle = guide.getByRole('button', { name: 'Режим объяснения' });
  const run = guide.getByRole('button', { name: 'Запустить эксперимент' });
  const metrics = guide.locator('#metrics');
  const saved = guide.locator('#comparison article');
  const lastEvent = page.locator('#timeline button').last();

  await toggle.press('Enter');
  await guide.getByRole('heading', { name: /^1 \/ 4/ }).waitFor();
  await run.press('Enter');
  await page.getByRole('heading', { name: 'Сервер записал сообщение, но ответ потерялся' }).waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === 'Сервер записал сообщение, но ответ потерялся');
  assert.match(await page.locator('#event').innerText(), /Журнал пуст/);
  await jump.press('Enter');
  await guide.locator('#comparison summary').press('Enter');
  assert.match(await saved.first().innerText(), /Дублей у получателя: 1/);

  await page.getByRole('link', { name: 'К объяснению' }).press('Enter');
  assert.equal(await guide.locator('#step').evaluate(el => el.getRootNode().activeElement === el), true);
  await guide.getByRole('button', { name: 'Дальше' }).press('Enter');
  assert(await metrics.isHidden());
  assert.equal(await metrics.getAttribute('aria-disabled'), 'true');

  const dedup = '**/api/run?preset=dedup';
  await page.route(dedup, route => route.fulfill({ status: 500 }));
  await run.press('Enter');
  await guide.getByRole('status').filter({ hasText: 'Эксперимент не выполнен' }).waitFor();
  assert(await metrics.isHidden());
  assert.equal(await metrics.getAttribute('aria-disabled'), 'true');
  assert.equal(await saved.count(), 1);

  await page.unroute(dedup);
  await run.press('Enter');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#results').dataset.guideRun)[2] === 'trace');
  await lastEvent.click();
  assert.match(await saved.nth(1).innerText(), /Дублей у получателя: 0/);

  await full.press('Enter');
  await toggle.press('Enter');
  assert.match(await guide.locator('#step').innerText(), /^2 \/ 4/);
  assert.equal(await saved.count(), 2);
  console.log('Chat walkthrough: keyboard focus, current-run measurements, error recovery, saved comparisons and resume passed.');
} finally {
  await browser.close();
}
