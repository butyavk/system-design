// Start both local labs. Uses real WebSocket clients and both recorded cache presets.
import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';
import { join } from 'node:path';

const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
const chat = process.env.CHAT_URL ?? 'http://127.0.0.1:8200';
const cache = process.env.CACHE_URL ?? 'http://127.0.0.1:8191';
try {
  for (const [lang, width] of [['ru', 390], ['en', 1280]]) {
    const page = await browser.newPage({viewport:{width,height:850}});
    page.setDefaultTimeout(6500);
    const errors = [], packets = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('websocket', ws => ws.on('framereceived', e => packets.push(JSON.parse(e.payload))));
    page.on('dialog', d => d.accept());
    const el = id => page.locator('#'+id);
    const click = id => el(id).click();
    const wait = (id, s) => page.waitForFunction(([id,s]) =>
      document.getElementById(id).textContent.includes(s), [id,s]);
    const screen = async name => {
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth), name);
      if(process.env.SCREENSHOTS) await page.screenshot({
        path:join(process.env.SCREENSHOTS,[engine.name(),lang,name].join('-')+'.png'),fullPage:true
      });
    };
    await page.goto(cache+'/?lang='+lang);
    await click('trace-link');
    await el('choice').waitFor();
    assert(await el('choice').locator('option').count() >= 4);
    assert((await el('choice').boundingBox()).height >= 43);
    await screen('trace');
    await click('play');
    await click('play');
    await click('next');
    await click('prev');
    assert.equal(await el('seek').inputValue(),'0');
    const choose = async text => {
      const option = el('choice').locator('option').filter({hasText:text}).first();
      await el('choice').selectOption(await option.getAttribute('value'));
    };
    await choose(lang==='ru'?'Чехол · тайм-аут':'Case · timeout');
    await el('seek').press('End');
    await wait('caption',lang==='ru'?'впустую':'too late');
    await click('lease');
    await el('seek').press('End');
    await wait('caption',lang==='ru'?'получил карточку':'received');
    await choose(lang==='ru'?'Смартфон · отказ → общая копия':'Phone · refused → shared copy');
    await el('seek').press('End');
    await click('prev');
    await wait('caption',lang==='ru'?'дождались':'shared copy');
    await screen('shared');
    await page.goto(chat+'/?lang='+lang);
    await click('messenger');
    await wait('connected','4 / 4');
    assert((await el('chat').boundingBox()).height >= 43);
    await click('story');
    assert.equal(await el('voice').count(), 0);
    const guide = await (await page.request.get(chat + '/messenger/guide.json')).json();
    assert.equal(await el('narrate').isVisible(), !!guide[0].recordings?.[lang]);
    assert((await el('hint').innerText()).trim().length > 0);
    await click('action');
    await wait('connected','3 / 4');
    await click('action');
    await wait('count','1');
    await page.waitForFunction(()=>!document.querySelector('#action').disabled);
    await el('position').press('End');
    await screen('offline');
    await click('action');
    await wait('connected','4 / 4');
    await click('action');
    await click('action');
    await wait('warn','#1');
    await click('action');
    await screen('engineering');
    assert.equal(packets.filter(p=>p.kind==='stored').length,1);
    assert.deepEqual(packets.filter(p=>p.kind==='delivered').map(p=>p.device).sort(),['laptop','phone','vera']);
    for(const kind of ['read','duplicate','sync','offline']) assert(packets.some(p=>p.kind===kind),kind);
    await click('analysis');
    await click('toggle-phone');
    await wait('connected','3 / 4');
    for(const text of ['<b>one</b>', 'two']){
      await el('body').fill(text);
      await click('send');
    }
    await wait('count','3');
    await click('toggle-phone');
    await wait('connected','4 / 4');
    await page.waitForFunction(()=>!document.querySelector('#read-phone').disabled);
    assert.deepEqual(packets.filter(p=>p.kind==='sync'&&p.chat==='direct').map(p=>p.seq),[1,2]);
    await el('messages').selectOption('direct/1');
    await click('retry');
    await wait('warn','#1');
    assert.equal(await el('messages').locator('option').count(),3);
    await click('pick-laptop');
    await click('replay');await click('replay');
    await el('position').press('End');
    await screen('live');
    await click('engineering');
    await el('gateways').selectOption('1');
    await el('shards').selectOption('3');
    await click('apply');
    await wait('connected','4 / 4');
    await click('hot');
    await wait('count','9');
    const loads=()=>el('load').locator('meter').evaluateAll(ms=>ms.map(m=>m.value));
    assert.deepEqual(await loads(),[9,0,0]);
    await click('mixed');
    await wait('count','18');
    assert.deepEqual(await loads(),[12,3,3]);
    assert.match(await el('forward').innerText(),/0$/);
    await page.setViewportSize({width:320,height:680});
    await screen('narrow');
    // Rehearse playback with a real clip from the original lab, only in this
    // intercepted page. No placeholder recordings are installed in the guide.
    await page.route('**/messenger/guide.json', route => {
      const sample = structuredClone(guide);
      sample[0].recordings = {[lang]: '/guide/audio/chat-delivery/'+lang+'/duplicate.mp3'};
      sample[1].recordings = {[lang]: '/missing-voice.mp3'};
      return route.fulfill({json:sample});
    });
    await page.route('**/missing-voice.mp3', route=>route.fulfill({status:404}));
    await page.goto(chat+'/messenger/?lang='+lang+'&mode=story');
    await wait('connected','4 / 4');
    await click('narrate');
    await wait('narrate',lang==='ru'?'Пауза':'Pause');
    await click('action');
    await wait('connected','3 / 4');
    await wait('narrate',lang==='ru'?'Послушать':'Listen');
    await click('narrate');
    await wait('warn',lang==='ru'?'недоступна':'unavailable');
    await click('action');
    await wait('count','1');
    assert.deepEqual(errors,[]);
    console.log('PASS',engine.name(),lang,'paired requests, offline replay, 3 recipients, dedup, read, 3 shards');
    await page.close();
  }
} finally {
  await browser.close();
}
