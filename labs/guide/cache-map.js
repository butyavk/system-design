// The same element moves between the narrated replay and both live dashboards.
// Only service counters determine the routes. Motion illustrates direction.
export function createMap(ui, tr) {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/guide/cache-map.css';
  ui.append(css);
  const map = document.createElement('div');
  map.id = 'flow';
  const icons = {
    people:'<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M16 4a4 4 0 0 1 0 7m2 3q4 1 4 7"/>',
    api:'<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><path d="M6 6h3M6 17h3"/>',
    cache:'<path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
    db:'<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5M3 12a9 3 0 0 0 18 0"/>',
  };
  const node = (id, name, body) => `<button id="map-${id}" aria-controls="inspect" aria-expanded="false">
    <span class="node-title"><svg aria-hidden="true" viewBox="0 0 24 24">${icons[id]}</svg>${name}</span>${body}</button>`;
  const road = name => `<div class="road" id="road-${name}">${['out','back'].map(dir =>
    `<span class="lane ${dir}"><span></span><i aria-hidden="true"></i></span>`).join('')}</div>`;
  const slots = (id,n) => `<span class="slots" id="${id}" aria-hidden="true">${'<i></i>'.repeat(n)}</span>`;
  map.innerHTML = `<div class="network">
    ${node('people',tr('Shoppers','Покупатели'),`
      <span class="buyer" id="phone">${tr('Phone','Смартфон')} <b></b></span>
      <span class="buyer" id="case">${tr('Case','Чехол')} <b></b></span>
      <span id="result-route"></span>`)}
    ${road('users')}
    ${node('api',tr('4 app instances','4 приложения'),`
      <span class="balance">${tr('Round robin','Запросы по кругу')}</span>
      <span class="replicas">${[1,2,3,4].map(i=>`<span>API ${i}<b></b></span>`).join('')}</span>
      <span id="route1"></span>`)}
    ${road('cache')}
    ${node('cache',tr('Shared cache','Общий кэш'),`
      <strong id="copy-state"></strong><span id="lease-state"></span>`)}
    ${road('db')}
    ${node('db',tr('Database','База данных'),`
      <span class="capacity">
        <span>${tr('Queue','Очередь')} <b id="value2"></b>${slots('waiting',12)}</span>
        <span>${tr('Busy','Занято')} <b id="value3"></b>${slots('workers',4)}</span>
      </span><span id="route2"></span>`)}
    </div><div id="inspect" hidden></div>`;
  const el = id => map.querySelector('#' + id);
  const put = (id, text) => { el(id).textContent = text; };
  const apps = map.querySelectorAll('.replicas > span');
  let expanded, latest;
  function lane(path, dir, label, n, kind = '') {
    const line = el('road-' + path).querySelector('.' + dir);
    line.firstElementChild.textContent = label;
    line.className = 'lane ' + dir + (n ? ' used ' + kind : '');
    line.style.setProperty('--stroke', n > 30 ? '4px' : n > 5 ? '3px' : '2px');
  }
  function inspect() {
    el('inspect').hidden = !expanded;
    if (!expanded) return;
    const p = latest;
    const n = key => p?.[key] ?? '—';
    const notes = {
      people: tr('Responses count in the second the request started. A case represents a first-time item read.',
        'Ответ относится к секунде отправки. Чехол — пример товара, который открыли впервые.') +
        tr(' Sent · ',' Отправлено · ') + n('issued') + tr(' · Responses · ',' · Ответов · ') + n('replies'),
      api: tr('The generator distributes requests in turn. The four numbers count database reads attempted for the phone by each app.',
        'Генератор раздаёт запросы по очереди. Под каждым API указано число попыток загрузить смартфон из базы.') +
        tr(' App refused · ',' Отказы приложения · ') + (p ? p.shed || 0 : '—'),
      cache: tr('Each app checks the cache first. A lease lets one app refill it. Other apps check again every 10 ms.',
        'Каждое приложение сначала проверяет кэш. Аренда даёт одному право обновить копию. Остальные проверяют кэш каждые 10 мс.') +
        tr(' Stale responses · ',' Устаревшие ответы · ') + n('servedStale') + tr(' · Early refreshes · ',' · Ранние обновления · ') + n('early'),
      db: tr('A free worker starts immediately. A full queue rejects new requests. Other products time out after 250 ms, but the database finishes accepted work.',
        'Свободный обработчик берёт запрос сразу. При полной очереди база отказывает. Для других товаров приложение ждёт 250 мс, а база всё равно завершает принятую работу.') +
        tr(' Accepted · ',' Принято · ') + n('admitted') + tr(' · Finished · ',' · Завершено · ') + n('done'),
    };
    put('inspect', notes[expanded]);
  }
  for (const name of Object.keys(icons)) {
    const button = el('map-' + name);
    button.onclick = () => {
      if (expanded) el('map-' + expanded).setAttribute('aria-expanded','false');
      expanded = expanded === name ? null : name;
      button.setAttribute('aria-expanded',String(!!expanded));
      inspect();
    };
  }
  function draw(p, run, {moving=false, question=false, example, focusCase=false, preparing=false, hideCase=false} = {}) {
    latest = p;
    const n = key => p?.[key] ?? '—';
    const owner = p?.leases.findIndex(Boolean) ?? -1;
    const duplicates = p?.popular > 1;
    const refused = !question && p?.rejected > 0;
    const limited = p?.shed > 0;
    const timeout = p?.timeouts > 0;
    map.classList.toggle('moving', moving);
    map.classList.toggle('case-focus', focusCase);
    map.classList.toggle('refused', refused);
    map.classList.toggle('duplicate', duplicates);
    map.classList.toggle('limited', limited);
    map.classList.toggle('protected', owner >= 0);
    map.classList.toggle('saturated', p?.queue > 0);
    el('phone').querySelector('b').textContent = p ? p.phoneIssued : tr('On sale','Скидка');
    const item = hideCase ? null : example ?? (p?.t === 0 && run?.trigger === 'hot' ? p.example : null);
    const itemText = {ok:tr('Opened','Открыт'),db_reject:tr('Refused','Отказ БД'),
      timeout:tr('Timed out','Тайм-аут'),shed:tr('App refused','Лимит'),unavailable:tr('Unavailable','Сбой')};
    el('case').querySelector('b').textContent = question ? '?' : item ? itemText[item.status] || '—' : tr('New item','Новый товар');
    el('case').classList.toggle('failed', !question && item && item.status !== 'ok');
    put('result-route', question && item ? tr('Case → API ','Чехол → API ') + item.app : item ? tr('Case · API ','Чехол · API ') + item.app + ' · ' + item.ms + tr(' ms',' мс')
      : p ? tr('Phone OK · ','Смартфон OK · ') + p.phoneOK + ' / ' + p.phoneIssued : tr('Two products','Два товара'));
    apps.forEach((cell,i) => {
      cell.classList.toggle('owner', !!p?.leases[i]);
      cell.classList.toggle('case-app', !!item && item.app === i+1 && focusCase);
      cell.classList.toggle('loader', !!p?.loaders[i]);
      cell.lastElementChild.textContent = p?.loaders[i] ?? '—';
    });
    put('route1', limited ? tr('App refused · ','Отказы приложения · ') + p.shed :
      tr('Phone → DB · ','Смартфон → БД · ') + n('popular'));
    const misses = p?.popular > 0 && !p?.early;
    const status = preparing ? tr('Lease enabled','Аренда включена') :
      owner >= 0 ? tr('Lease · API ','Аренда · API ') + (owner+1) :
      p?.early ? tr('Early refresh','Раннее обновление') : p?.servedStale ? tr('Old copy','Старая копия') :
      misses ? tr('Phone expired','Копия устарела') :
      p?.phoneHits ? tr('Phone cached','Копия есть') : tr('Phone listing','Карточка смартфона');
    put('copy-state',status);
    put('lease-state', p?.phoneWaited ? tr('Got shared copy · ','Дождались копии · ') + p.phoneWaited
      : owner >= 0 && p.phonePending ? tr('No reply yet · ','Ещё без ответа · ') + p.phonePending
      : run?.cfg.lease || preparing ? tr('One loader per key','Один загрузчик на товар')
      : tr('Phone hits · ','Смартфон из кэша · ') + n('phoneHits'));
    for (const [name,key,max,id] of [['waiting','queue',12,'value2'],['workers','concurrent',4,'value3']]) {
      put(id, n(key) + ' / ' + max);
      Array.from(el(name).children).forEach((slot,i)=>slot.classList.toggle('used',i<p?.[key]));
    }
    put('route2', question ? tr('Can it enter?', 'Есть место?') :
      tr('DB refused · ','Отказы БД · ') + n('rejected'));
    lane('users','out',tr('Reads ','Запросы ') + n('issued'),p?.issued);
    lane('users','back',question ? '?' : p?.errors ? tr('Errors ','Ошибки ') + p.errors : tr('Replies ','Ответы ') + n('replies'),
      question ? 0 : p?.replies, p?.errors ? 'bad' : '');
    lane('cache','out',tr('Lookup','Поиск'),p?.issued);
    lane('cache','back',p?.phoneWaited ? tr('Waited ','Ждали ') + p.phoneWaited : tr('Hits ','Из кэша ') + n('hits'),
      p?.phoneWaited || p?.hits);
    lane('db','out',tr('To DB ','В БД ') + n('attempts'),p?.attempts,duplicates ? 'warn' : '');
    lane('db','back',question ? '?' : refused ? tr('Refused ','Отказы ') + p.rejected :
      tr('Done ','Готово ') + n('done'),question ? 0 : refused ? p.rejected : p?.done,refused ? 'bad' : '');
    el('map-api').classList.toggle('timeout',!question && timeout);
    map.querySelector('.balance').textContent = !question && timeout ? tr('Timed out · ','Тайм-ауты · ') + p.timeouts : tr('Round robin','Запросы по кругу');
    inspect();
  }
  return {map,draw};
}
