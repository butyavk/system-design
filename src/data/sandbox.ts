// Design sandbox for /practice/sandbox/: build a design from blocks, break it with
// failures, then say the key decisions out loud and check yourself point by point.
// Every design uses blocks from one catalogue; a slot accepts its `answer` and any
// block in `accept`. Failures attach a guard to a slot on the board once solved.

export interface L {
  en: string;
  ru: string;
}

export type BlockKind = 'route' | 'logic' | 'store' | 'flow';

export interface Block {
  id: string;
  kind: BlockKind;
  name: L;
  /** What the block is for, shown when it is placed in the wrong slot. */
  what: L;
}

export interface Slot {
  id: string;
  /** Hint shown in the slot: the role the block plays here. */
  role: L;
  answer: string;
  accept?: string[];
}

export interface Lane {
  title: L;
  /** Label of a fixed first box (e.g. the client), drawn but not filled. */
  start?: L;
  slots: Slot[];
}

export interface Option {
  t: L;
  ok?: boolean;
  why: L;
}

export interface Failure {
  id: string;
  title: L;
  slot: string;
  guard: L;
  reading?: string;
  options: Option[];
}

export interface SayItem {
  what: L;
  ref: L;
  points: L[];
}

export interface Design {
  id: string;
  title: L;
  prompt: L;
  lanes: Lane[];
  /** Extra blocks in the tray that do not belong to this design. */
  distractors: string[];
  failures: Failure[];
  say: SayItem[];
  links: string[];
}

const l = (en: string, ru: string): L => ({ en, ru });

export const blocks: Block[] = [
  // Entry and edge
  { id: 'lb', kind: 'route', name: l('Load balancer', 'Балансировщик'), what: l('spreads requests across identical copies of a service', 'распределяет запросы по одинаковым копиям сервиса') },
  { id: 'gateway', kind: 'route', name: l('API gateway', 'API-шлюз'), what: l('checks tokens, applies limits and routes API calls', 'проверяет токены, применяет лимиты и маршрутизирует вызовы API') },
  { id: 'cdn', kind: 'route', name: l('CDN', 'CDN'), what: l('serves files and video from servers near the user', 'отдаёт файлы и видео с серверов рядом с пользователем') },
  { id: 'ws', kind: 'route', name: l('WebSocket gateway', 'WebSocket-шлюз'), what: l('holds long-lived connections and pushes data to apps', 'держит долгие соединения и присылает данные в приложения') },
  // Logic
  { id: 'service', kind: 'logic', name: l('App service', 'Сервис'), what: l('stateless business logic that answers requests', 'бизнес-логика без состояния, отвечает на запросы') },
  { id: 'workers', kind: 'logic', name: l('Workers', 'Воркеры'), what: l('take jobs from a queue and do slow work', 'берут задачи из очереди и делают медленную работу') },
  { id: 'idgen', kind: 'logic', name: l('ID generator', 'Генератор id'), what: l('hands out unique numbers in ranges', 'выдаёт уникальные номера диапазонами') },
  { id: 'fanout', kind: 'logic', name: l('Fan-out workers', 'Воркеры раскладки'), what: l('copy one item into many users\' lists', 'копируют один элемент в списки многих пользователей') },
  { id: 'encoder', kind: 'logic', name: l('Encoding workers', 'Воркеры кодирования'), what: l('transcode video into several qualities', 'перекодируют видео в несколько качеств') },
  { id: 'matcher', kind: 'logic', name: l('Matching service', 'Сервис подбора'), what: l('finds nearby candidates and makes offers', 'находит ближайших кандидатов и делает им предложения') },
  { id: 'adapter', kind: 'logic', name: l('Provider adapter', 'Адаптер провайдера'), what: l('calls an external API with timeouts, retries and our reference id', 'вызывает внешний API с таймаутами, повторами и нашим reference id') },
  { id: 'push', kind: 'logic', name: l('Push sender', 'Отправка пушей'), what: l('sends mobile notifications through APNs and FCM', 'шлёт мобильные уведомления через APNs и FCM') },
  // Storage
  { id: 'db', kind: 'store', name: l('Relational database', 'Реляционная база'), what: l('the source of truth with transactions', 'источник правды с транзакциями') },
  { id: 'kv', kind: 'store', name: l('Key-value store', 'Key-value хранилище'), what: l('billions of rows read and written by key, scales out', 'миллиарды строк по ключу, масштабируется горизонтально') },
  { id: 'cache', kind: 'store', name: l('Cache (Redis)', 'Кэш (Redis)'), what: l('keeps hot data in memory for fast reads', 'держит горячие данные в памяти для быстрых чтений') },
  { id: 'objstore', kind: 'store', name: l('Object storage', 'Объектное хранилище'), what: l('stores files and video cheaply and durably', 'дёшево и надёжно хранит файлы и видео') },
  { id: 'geo', kind: 'store', name: l('Geo index', 'Гео-индекс'), what: l('keeps positions in memory and searches nearby', 'держит координаты в памяти и ищет ближайшее') },
  { id: 'search', kind: 'store', name: l('Search index', 'Поисковый индекс'), what: l('finds documents by words', 'находит документы по словам') },
  { id: 'ledger', kind: 'store', name: l('Ledger + balances', 'Журнал + балансы'), what: l('double-entry records and balances changed in one transaction', 'проводки с двойной записью и балансы, которые меняются одной транзакцией') },
  { id: 'feedcache', kind: 'store', name: l('Feed cache', 'Кэш лент'), what: l('a ready list of item ids per user', 'готовый список id для каждого пользователя') },
  // Async
  { id: 'queue', kind: 'flow', name: l('Queue', 'Очередь'), what: l('holds jobs so slow work happens off the request path', 'хранит задачи, чтобы медленная работа шла вне пути запроса') },
  { id: 'stream', kind: 'flow', name: l('Event log (Kafka)', 'Журнал событий (Kafka)'), what: l('keeps events that many consumers read at their own pace', 'хранит события, которые многие получатели читают в своём темпе') },
  { id: 'pubsub', kind: 'flow', name: l('Pub/sub', 'Pub/sub'), what: l('an instant signal to whoever is listening right now', 'мгновенный сигнал тем, кто слушает прямо сейчас') },
  { id: 'outbox', kind: 'flow', name: l('Outbox table', 'Таблица outbox'), what: l('an event written in the same transaction as the data', 'событие, записанное в той же транзакции, что и данные') },
];

export const designs: Design[] = [
  {
    id: 'url',
    title: l('URL shortener', 'Сокращатель ссылок'),
    prompt: l(
      'Design a URL shortener. 100 million new links a month; redirects are 100 times more frequent than new links; a redirect should take tens of milliseconds.',
      'Спроектируйте сокращатель ссылок. 100 миллионов новых ссылок в месяц; переходов в 100 раз больше, чем новых ссылок; переход должен занимать десятки миллисекунд.',
    ),
    lanes: [
      {
        title: l('Redirect', 'Переход'),
        start: l('Client', 'Клиент'),
        slots: [
          { id: 'lb', role: l('Spreads requests across identical servers', 'Распределяет запросы по одинаковым серверам'), answer: 'lb', accept: ['gateway'] },
          { id: 'svc', role: l('Looks up the code and answers 302 with the long URL', 'Ищет код и отвечает 302 с длинной ссылкой'), answer: 'service' },
          { id: 'cache', role: l('Answers popular codes in about a millisecond', 'Отвечает на популярные коды примерно за миллисекунду'), answer: 'cache' },
          { id: 'store', role: l('Code → long URL: billions of rows, read only by key', 'Код → длинная ссылка: миллиарды строк, чтение только по ключу'), answer: 'kv', accept: ['db'] },
        ],
      },
      {
        title: l('New link', 'Новая ссылка'),
        slots: [{ id: 'id', role: l('Hands out unique numbers to encode in base62, without collisions', 'Выдаёт уникальные номера для кодирования в base62, без коллизий'), answer: 'idgen' }],
      },
      {
        title: l('Analytics', 'Аналитика'),
        slots: [{ id: 'log', role: l('Takes click events without slowing the redirect', 'Принимает клики, не замедляя переход'), answer: 'stream', accept: ['queue'] }],
      },
    ],
    distractors: ['ws', 'geo', 'ledger', 'fanout'],
    failures: [
      {
        id: 'url-bots',
        reading: 'labs/rate-limiter/',
        title: l('Bots start creating millions of links a minute.', 'Боты начинают создавать миллионы ссылок в минуту.'),
        slot: 'lb',
        guard: l('rate limits', 'лимиты'),
        options: [
          { t: l('Rate limits per account and IP at the entry', 'Лимиты на аккаунт и IP на входе'), ok: true, why: l('Abuse stops before it reaches the services, and normal users keep their quota.', 'Злоупотребление останавливается до сервисов, а обычные пользователи сохраняют свою квоту.') },
          { t: l('More ID-generator nodes', 'Больше узлов генератора id'), why: l('That only helps the bots create links faster.', 'Это только поможет ботам создавать ссылки быстрее.') },
          { t: l('A bigger cache', 'Кэш побольше'), why: l('The cache speeds up reads; the problem here is writes.', 'Кэш ускоряет чтение, а проблема здесь в записях.') },
        ],
      },
      {
        id: 'url-cold',
        title: l('The cache restarts empty at peak, and every redirect hits the store.', 'Кэш перезапускается пустым в пик, и каждый переход идёт в хранилище.'),
        slot: 'cache',
        guard: l('coalescing + warm-up', 'склейка + прогрев'),
        options: [
          { t: l('Coalesce requests for the same code and warm the most popular codes', 'Склеивать запросы к одному коду и прогреть самые популярные'), ok: true, why: l('One store query per hot code instead of thousands, and the hottest keys come back first.', 'Один запрос в хранилище на горячий код вместо тысяч, и самые горячие ключи возвращаются первыми.') },
          { t: l('Retry every failed request three times', 'Повторять каждый неудачный запрос трижды'), why: l('Retries multiply the load on a store that is already struggling.', 'Повторы умножают нагрузку на хранилище, которому и так тяжело.') },
          { t: l('Switch redirects to 301 for now', 'Временно перейти на 301'), why: l('Browsers would cache future redirects, but today\'s traffic still hits you, and you lose the click counts.', 'Браузеры закэшируют будущие переходы, но сегодняшний трафик всё равно придёт к вам, и вы потеряете счётчики кликов.') },
        ],
      },
      {
        id: 'url-stale',
        title: l('A deleted link keeps redirecting for an hour.', 'Удалённая ссылка ещё час продолжает работать.'),
        slot: 'cache',
        guard: l('delete key + TTL', 'удалить ключ + TTL'),
        options: [
          { t: l('Delete the cache key when the link is deleted, and keep a short TTL', 'При удалении ссылки удалять ключ в кэше и держать короткий TTL'), ok: true, why: l('The delete removes the key; the TTL bounds any staleness that slips through.', 'Удаление убирает ключ, а TTL ограничивает устаревание, если что-то проскочит.') },
          { t: l('Read links from a replica', 'Читать ссылки с реплики'), why: l('A replica can be stale too, and it does not touch the cache.', 'Реплика тоже может отставать и никак не влияет на кэш.') },
          { t: l('Put a queue in front of the store', 'Поставить очередь перед хранилищем'), why: l('Nothing here is slow work; the stale value lives in the cache.', 'Здесь нет медленной работы; устаревшее значение живёт в кэше.') },
        ],
      },
      {
        id: 'url-analytics',
        title: l('The analytics system is down for two hours.', 'Система аналитики лежит два часа.'),
        slot: 'log',
        guard: l('log retention', 'хранение в журнале'),
        options: [
          { t: l('Keep events in the durable log and let analytics catch up later', 'Держать события в журнале, аналитика догонит позже'), ok: true, why: l('Redirects never wait for analytics; the log keeps events until the consumer is back.', 'Переходы не ждут аналитику; журнал хранит события, пока получатель не вернётся.') },
          { t: l('Make each redirect wait until analytics confirms the click', 'Каждый переход ждёт, пока аналитика подтвердит клик'), why: l('That ties redirect speed and uptime to analytics.', 'Так скорость и доступность переходов зависят от аналитики.') },
          { t: l('Drop click events while analytics is down', 'Выбрасывать клики, пока аналитика лежит'), why: l('You lose two hours of data for no reason.', 'Вы зря теряете данные за два часа.') },
        ],
      },
    ],
    say: [
      {
        what: l('Why a cache, and what it costs', 'Зачем кэш и чем за него платим'),
        ref: l('Redirects are a hundred times new links and popular codes repeat, so a cache answers most redirects in about a millisecond. The price is staleness: deleting a link deletes its key, and a TTL bounds the rest.', 'Переходов в сто раз больше, чем новых ссылок, и популярные коды повторяются, поэтому кэш отвечает на большинство переходов примерно за миллисекунду. Цена — устаревание: при удалении ссылки удаляем ключ, остальное ограничивает TTL.'),
        points: [l('reads far outnumber writes', 'чтений намного больше записей'), l('popular codes repeat', 'популярные коды повторяются'), l('about a millisecond', 'около миллисекунды'), l('staleness: delete the key, TTL', 'устаревание: удалить ключ, TTL')],
      },
      {
        what: l('How codes stay unique', 'Как коды остаются уникальными'),
        ref: l('Each server leases a range of numbers from a counter and encodes them in base62: no collisions and no coordination per request. Sequential codes are guessable, so I shuffle them or add a few random characters.', 'Каждый сервер берёт у счётчика диапазон номеров и кодирует их в base62: коллизий нет, координации на каждый запрос нет. Последовательные коды легко угадать, поэтому перемешиваю их или добавляю несколько случайных символов.'),
        points: [l('ranges from a counter', 'диапазоны у счётчика'), l('base62', 'base62'), l('no coordination per request', 'без координации на каждый запрос'), l('guessable codes', 'коды легко угадать')],
      },
      {
        what: l('301 or 302', '301 или 302'),
        ref: l('302, so every click reaches us: we can count it, change the target or expire the link. A 301 is cached by browsers and saves load, but loses all three.', '302, чтобы каждый клик доходил до нас: можно посчитать, поменять адрес или отключить ссылку. 301 браузеры кэшируют — это экономит нагрузку, но теряет все три возможности.'),
        points: [l('302 by default', '302 по умолчанию'), l('count clicks', 'считаем клики'), l('change or expire the link', 'можно поменять или отключить ссылку'), l('301 is cached by browsers', '301 кэшируется браузером')],
      },
    ],
    links: ['practice/url-shortener-pastebin/', 'caching/cache-strategies/', 'labs/cache-stampede/', 'labs/replication-lag/', 'labs/rate-limiter/', 'labs/load-balancing/'],
  },
  {
    id: 'chat',
    title: l('Chat', 'Чат'),
    prompt: l(
      'Design a chat app with one-to-one and group chats. 50 million daily users; a message arrives in under a second; history is available on every device.',
      'Спроектируйте чат с личными и групповыми переписками. 50 миллионов пользователей в день; сообщение доходит меньше чем за секунду; история доступна на всех устройствах.',
    ),
    lanes: [
      {
        title: l('Sending', 'Отправка'),
        start: l('Apps', 'Приложения'),
        slots: [
          { id: 'ws', role: l('Keeps millions of open connections to the apps', 'Держит миллионы открытых соединений с приложениями'), answer: 'ws' },
          { id: 'svc', role: l('Gives the message the next number in its chat, saves it, then announces it', 'Даёт сообщению следующий номер в чате, сохраняет и объявляет'), answer: 'service' },
          { id: 'store', role: l('Messages by (chat, number): the source of truth', 'Сообщения по (чат, номер): источник правды'), answer: 'kv', accept: ['db'] },
        ],
      },
      {
        title: l('Delivery', 'Доставка'),
        slots: [
          { id: 'ps', role: l('Tells the gateway node with the recipient\'s socket that a message is waiting', 'Сообщает узлу шлюза, где открыт сокет получателя, что есть новое сообщение'), answer: 'pubsub' },
          { id: 'push', role: l('Notifies a recipient whose app is closed', 'Уведомляет получателя, у которого приложение закрыто'), answer: 'push' },
        ],
      },
      {
        title: l('Large groups', 'Большие группы'),
        slots: [{ id: 'q', role: l('Spreads one message to thousands of members off the request path', 'Раскладывает одно сообщение тысячам участников вне пути запроса'), answer: 'queue', accept: ['stream'] }],
      },
    ],
    distractors: ['cdn', 'idgen', 'geo', 'ledger'],
    failures: [
      {
        id: 'chat-offline',
        reading: 'labs/chat-delivery/',
        title: l('A phone loses network for two minutes and misses messages.', 'Телефон на две минуты теряет сеть и пропускает сообщения.'),
        slot: 'ps',
        guard: l('catch-up by number', 'догон по номеру'),
        options: [
          { t: l('On reconnect the app asks for everything after its last message number', 'После переподключения приложение просит всё после последнего номера'), ok: true, why: l('The messages are already in the database; the number says exactly what was missed.', 'Сообщения уже лежат в базе; номер точно говорит, что пропущено.') },
          { t: l('Pub/sub keeps messages until the phone is back', 'Pub/sub хранит сообщения, пока телефон не вернётся'), why: l('Plain pub/sub keeps nothing for listeners that are gone.', 'Обычный pub/sub ничего не хранит для тех, кто отключился.') },
          { t: l('Resend the whole last day to the phone', 'Переслать телефону весь последний день'), why: l('Wasteful, and the app has to remove duplicates anyway.', 'Расточительно, и приложению всё равно придётся убирать дубли.') },
        ],
      },
      {
        id: 'chat-dup',
        reading: 'labs/chat-delivery/',
        title: l('On a bad network the app sends the same message twice.', 'На плохой сети приложение отправляет одно сообщение дважды.'),
        slot: 'svc',
        guard: l('client message id', 'id сообщения от клиента'),
        options: [
          { t: l('The app attaches its own message id; the service ignores a repeat', 'Приложение отправляет свой id сообщения; сервис игнорирует повтор'), ok: true, why: l('It is an idempotency key: the second copy is recognised and not saved again.', 'Это ключ идемпотентности: вторую копию узнают и не сохраняют повторно.') },
          { t: l('Rate-limit the sender', 'Ограничить отправителя лимитом'), why: l('It slows normal typing and does not remove the duplicate.', 'Это мешает обычной переписке и не убирает дубль.') },
          { t: l('Turn off retries in the app', 'Отключить повторы в приложении'), why: l('Then messages get lost instead of duplicated.', 'Тогда сообщения будут теряться вместо того, чтобы дублироваться.') },
        ],
      },
      {
        id: 'chat-node',
        title: l('A gateway node holding 200,000 connections crashes.', 'Падает узел шлюза, который держал 200 000 соединений.'),
        slot: 'ws',
        guard: l('jittered reconnect', 'переподключение с джиттером'),
        options: [
          { t: l('Apps reconnect to other nodes after a short random delay', 'Приложения переподключаются к другим узлам после короткой случайной паузы'), ok: true, why: l('Spread over time, the reconnects do not overload the remaining nodes.', 'Растянутые во времени переподключения не перегружают оставшиеся узлы.') },
          { t: l('All apps reconnect immediately', 'Все приложения сразу переподключаются'), why: l('A thundering herd that can take down the next node too.', 'Лавина, которая может уронить и следующий узел.') },
          { t: l('Keep an idle standby for every node', 'Держать простаивающий запасной узел на каждый'), why: l('Expensive, and the switch is still a herd.', 'Дорого, а переключение всё равно будет лавиной.') },
        ],
      },
      {
        id: 'chat-group',
        title: l('A group of 100,000 members gets a message every second.', 'В группу из 100 000 участников каждую секунду приходит сообщение.'),
        slot: 'q',
        guard: l('batched fan-out', 'раскладка пачками'),
        options: [
          { t: l('Fan out from the queue in batches: online members get a signal, others fetch when they open the chat', 'Раскладывать из очереди пачками: онлайн-участники получают сигнал, остальные подтягивают при открытии'), ok: true, why: l('The sender does not wait, and offline members cost nothing until they come back.', 'Отправитель не ждёт, а офлайн-участники ничего не стоят, пока не вернутся.') },
          { t: l('Deliver to all members inside the send request', 'Доставлять всем участникам прямо в запросе отправки'), why: l('The sender waits for 100,000 deliveries.', 'Отправитель ждёт 100 000 доставок.') },
          { t: l('Store a copy of the message for each member', 'Хранить копию сообщения для каждого участника'), why: l('100,000 writes per message for data that is the same for everyone.', '100 000 записей на сообщение ради одинаковых данных.') },
        ],
      },
    ],
    say: [
      {
        what: l('Why pub/sub is enough, even though it can lose messages', 'Почему хватает pub/sub, хотя он может терять сообщения'),
        ref: l('Pub/sub is only the online signal. The message is already in the database with its number, so a client that missed the signal asks for everything after its last number.', 'Pub/sub — только сигнал для тех, кто онлайн. Сообщение уже лежит в базе со своим номером, поэтому клиент, который пропустил сигнал, просит всё после последнего номера.'),
        points: [l('pub/sub is only a signal', 'pub/sub — только сигнал'), l('the truth is in the database', 'правда в базе'), l('a number per chat', 'номер внутри чата'), l('catch up after reconnecting', 'догон после переподключения')],
      },
      {
        what: l('How ordering works', 'Как устроен порядок'),
        ref: l('Order is per chat: the service gives each message the next number in its chat, and apps sort by it. A global order is not needed and would not scale.', 'Порядок — внутри чата: сервис даёт каждому сообщению следующий номер в чате, а приложения сортируют по нему. Глобальный порядок не нужен и не масштабируется.'),
        points: [l('order per chat', 'порядок внутри чата'), l('the service assigns the number', 'номер выдаёт сервис'), l('apps sort by it', 'приложения сортируют по нему'), l('no global order', 'без глобального порядка')],
      },
    ],
    links: ['ood/online-chat/', 'communication/api-styles/', 'labs/chat-delivery/', 'labs/queues-back-pressure/'],
  },
  {
    id: 'feed',
    title: l('News feed', 'Лента новостей'),
    prompt: l(
      'Design a news feed. 300 million users; the feed opens in under 200 ms; some authors have 50 million followers.',
      'Спроектируйте ленту новостей. 300 миллионов пользователей; лента открывается быстрее 200 мс; у некоторых авторов 50 миллионов подписчиков.',
    ),
    lanes: [
      {
        title: l('Opening the feed', 'Открыть ленту'),
        start: l('Client', 'Клиент'),
        slots: [
          { id: 'gw', role: l('Checks the token, applies limits, routes the request', 'Проверяет токен, применяет лимиты, маршрутизирует запрос'), answer: 'gateway', accept: ['lb'] },
          { id: 'svc', role: l('Takes the ready feed and mixes in posts of very popular authors', 'Берёт готовую ленту и подмешивает посты очень популярных авторов'), answer: 'service' },
          { id: 'fc', role: l('A ready list of post ids for each user', 'Готовый список id постов для каждого пользователя'), answer: 'feedcache', accept: ['cache'] },
          { id: 'db', role: l('Posts and follows: the source of truth', 'Посты и подписки: источник правды'), answer: 'db', accept: ['kv'] },
        ],
      },
      {
        title: l('Publishing a post', 'Публикация поста'),
        slots: [
          { id: 'log', role: l('Carries "post created" to everyone who needs it', 'Доносит «пост создан» до всех, кому это нужно'), answer: 'stream', accept: ['queue'] },
          { id: 'fan', role: l('Adds the post id to each follower\'s ready feed', 'Добавляет id поста в готовую ленту каждого подписчика'), answer: 'fanout', accept: ['workers'] },
        ],
      },
      {
        title: l('Media', 'Медиа'),
        slots: [{ id: 'cdn', role: l('Serves photos and video near the reader', 'Отдаёт фото и видео рядом с читателем'), answer: 'cdn' }],
      },
    ],
    distractors: ['ws', 'geo', 'ledger', 'idgen'],
    failures: [
      {
        id: 'feed-celeb',
        title: l('An author with 50 million followers publishes a post.', 'Автор с 50 миллионами подписчиков публикует пост.'),
        slot: 'fan',
        guard: l('pull for big authors', 'большие авторы — при чтении'),
        options: [
          { t: l('Do not fan out big authors: mix their posts in when a feed is read', 'Не раскладывать посты больших авторов, а подмешивать их при чтении ленты'), ok: true, why: l('Fifty million feed writes per post are too slow; mixing at read time costs a few extra lookups.', 'Пятьдесят миллионов записей на пост — слишком медленно; подмешивание при чтении стоит нескольких лишних запросов.') },
          { t: l('Add more fan-out workers', 'Добавить воркеров раскладки'), why: l('Still 50 million writes per post; they only finish a little sooner.', 'Это всё те же 50 миллионов записей на пост, просто чуть быстрее.') },
          { t: l('Move to a bigger database', 'Взять базу побольше'), why: l('The problem is the number of writes, not the size of the data.', 'Проблема в количестве записей, а не в объёме данных.') },
        ],
      },
      {
        id: 'feed-lost',
        title: l('A feed-cache node is lost.', 'Пропадает узел кэша лент.'),
        slot: 'fc',
        guard: l('rebuild from the source', 'пересборка из источника'),
        options: [
          { t: l('Rebuild missing feeds on demand from follows and recent posts', 'Пересобирать недостающие ленты по запросу из подписок и свежих постов'), ok: true, why: l('The feed cache is a read model; the truth is in posts and follows.', 'Кэш лент — витрина; правда в постах и подписках.') },
          { t: l('Show those users an empty feed', 'Показать этим пользователям пустую ленту'), why: l('Users see an empty app although all the data exists.', 'Пользователи видят пустое приложение, хотя все данные на месте.') },
          { t: l('Restore the node from yesterday\'s backup', 'Восстановить узел из вчерашнего бэкапа'), why: l('Slow, and the feeds would be a day old.', 'Медленно, и ленты будут вчерашними.') },
        ],
      },
      {
        id: 'feed-inactive',
        title: l('Half the users open the app once a month.', 'Половина пользователей открывает приложение раз в месяц.'),
        slot: 'fan',
        guard: l('active users only', 'только активным'),
        options: [
          { t: l('Fan out only to recently active users; build the others\' feeds when they return', 'Раскладывать только недавно активным; остальным собирать ленту, когда вернутся'), ok: true, why: l('Most writes would otherwise go to feeds nobody reads.', 'Иначе большинство записей уходит в ленты, которые никто не читает.') },
          { t: l('Fan out to everyone anyway', 'Всё равно раскладывать всем'), why: l('Half of that work is wasted.', 'Половина этой работы — впустую.') },
          { t: l('Delete accounts inactive for a month', 'Удалять аккаунты, неактивные месяц'), why: l('A product decision you do not get to make, and it does not fix the design.', 'Это продуктовое решение не ваше, и оно не чинит дизайн.') },
        ],
      },
      {
        id: 'feed-viral',
        title: l('A viral post: millions open the same image.', 'Вирусный пост: миллионы открывают одну картинку.'),
        slot: 'cdn',
        guard: l('long cache, versioned URL', 'долгий кэш, версия в URL'),
        options: [
          { t: l('Serve it from the CDN with a long cache time and a versioned URL', 'Отдавать с CDN с долгим кэшем и версией в URL'), ok: true, why: l('The edge answers almost every request; a new version gets a new URL, so nothing needs purging.', 'Почти все запросы отдаёт край сети; новая версия получает новый URL, сбрасывать ничего не нужно.') },
          { t: l('Serve images through the feed service', 'Отдавать картинки через сервис ленты'), why: l('Every byte passes through your servers.', 'Каждый байт идёт через ваши серверы.') },
          { t: l('Store images in the database', 'Хранить картинки в базе'), why: l('Expensive storage, and it still does not bring bytes closer to readers.', 'Дорогое хранение, и байты всё равно не становятся ближе к читателю.') },
        ],
      },
    ],
    say: [
      {
        what: l('Push or pull', 'Раскладывать или собирать при чтении'),
        ref: l('For most authors I push: the post id goes into followers\' ready feeds, so opening a feed is one lookup. For authors with millions of followers I pull at read time and merge. Reads stay fast and writes stay bounded.', 'Для большинства авторов раскладываю: id поста попадает в готовые ленты подписчиков, и открыть ленту — один запрос. Для авторов с миллионами подписчиков собираю при чтении и смешиваю. Чтение остаётся быстрым, а число записей — ограниченным.'),
        points: [l('push for most authors', 'большинству — раскладка'), l('pull for big authors', 'большим авторам — при чтении'), l('merge at read time', 'смешиваем при чтении'), l('fast reads, bounded writes', 'быстрое чтение, ограниченные записи')],
      },
      {
        what: l('What the feed cache is', 'Что такое кэш лент'),
        ref: l('It is a read model, not the truth: lists of post ids built from posts and follows. If it is lost or wrong, I rebuild it from the source.', 'Это витрина, а не правда: списки id постов, собранные из постов и подписок. Если она потеряна или неверна, пересобираю из источника.'),
        points: [l('a read model', 'витрина'), l('only post ids', 'только id постов'), l('the truth is posts and follows', 'правда — посты и подписки'), l('can be rebuilt', 'можно пересобрать')],
      },
    ],
    links: ['practice/twitter-timeline/', 'async/event-streaming/', 'labs/kafka-partitions/', 'labs/queues-back-pressure/', 'labs/news-feed-fan-out/'],
  },
  {
    id: 'ride',
    title: l('Ride-hailing', 'Такси'),
    prompt: l(
      'Design ride-hailing. One million drivers online send their location every 4 seconds; a rider gets a driver within seconds; a driver never gets two rides at once.',
      'Спроектируйте такси. Миллион водителей онлайн присылают координаты каждые 4 секунды; пассажир получает водителя за секунды; у водителя никогда не бывает двух поездок сразу.',
    ),
    lanes: [
      {
        title: l('Finding a driver', 'Подбор водителя'),
        start: l('Rider and driver apps', 'Приложения пассажира и водителя'),
        slots: [
          { id: 'ws', role: l('Keeps a live connection to every rider and driver', 'Держит живое соединение с каждым пассажиром и водителем'), answer: 'ws' },
          { id: 'match', role: l('Finds nearby free drivers and offers them the ride', 'Находит ближайших свободных водителей и предлагает им поездку'), answer: 'matcher' },
          { id: 'geo', role: l('The last location of each driver, searched by area', 'Последняя точка каждого водителя, поиск по области'), answer: 'geo' },
        ],
      },
      {
        title: l('The trip', 'Поездка'),
        slots: [
          { id: 'svc', role: l('Trip service: the trip moves through statuses', 'Сервис поездок: поездка проходит по статусам'), answer: 'service' },
          { id: 'db', role: l('Trips and payments: the source of truth', 'Поездки и оплаты: источник правды'), answer: 'db' },
        ],
      },
      {
        title: l('History', 'История'),
        slots: [{ id: 'log', role: l('Location tracks for disputes and analytics', 'Треки поездок для споров и аналитики'), answer: 'stream' }],
      },
    ],
    distractors: ['cdn', 'feedcache', 'idgen', 'search'],
    failures: [
      {
        id: 'ride-double',
        title: l('Two ride requests pick the same driver at the same moment.', 'Два заказа в один момент выбирают одного и того же водителя.'),
        slot: 'svc',
        guard: l('conditional update', 'условное обновление'),
        options: [
          { t: l('Assign with conditional updates in one transaction: the trip is still searching and the driver is still free', 'Назначать условными обновлениями в одной транзакции: поездка ещё в поиске, водитель ещё свободен'), ok: true, why: l('The second assignment finds the driver busy and changes nothing; that rider gets the next driver.', 'Второе назначение видит, что водитель занят, и ничего не меняет; этот пассажир получает следующего водителя.') },
          { t: l('Lock every driver in the area while matching', 'Блокировать всех водителей района на время подбора'), why: l('Everyone nearby waits for one request.', 'Все соседние заказы ждут один.') },
          { t: l('Allow both rides and cancel one later', 'Разрешить обе поездки и отменить одну потом'), why: l('A driver and a rider get a broken experience.', 'Водитель и пассажир получают сломанный опыт.') },
        ],
      },
      {
        id: 'ride-volume',
        title: l('250,000 location updates a second overload storage.', '250 000 обновлений координат в секунду перегружают хранилище.'),
        slot: 'geo',
        guard: l('memory, split by city', 'в памяти, по городам'),
        options: [
          { t: l('Keep only the last point in memory, split by city; send full tracks to the log', 'Держать в памяти только последнюю точку, по городам; полные треки — в журнал'), ok: true, why: l('Matching needs only the latest position; the history goes to the log.', 'Для подбора нужна только последняя точка; история уходит в журнал.') },
          { t: l('Write every point to the trips database', 'Писать каждую точку в базу поездок'), why: l('The money database drowns in data that loses value in seconds.', 'База с деньгами тонет в данных, которые теряют ценность за секунды.') },
          { t: l('Ask drivers to send less often at peak times', 'Просить водителей присылать реже в часы пик'), why: l('Matching gets worse exactly when it matters most.', 'Подбор ухудшается как раз тогда, когда он важнее всего.') },
        ],
      },
      {
        id: 'ride-silent',
        title: l('A driver\'s app stops sending its location.', 'Приложение водителя перестаёт присылать координаты.'),
        slot: 'geo',
        guard: l('30 s expiry', 'истекает через 30 с'),
        options: [
          { t: l('After 30 seconds without a point, the driver drops out of matching', 'Через 30 секунд без точки водитель выпадает из подбора'), ok: true, why: l('Nobody gets offered to a driver who may be gone.', 'Никому не предложат водителя, который, возможно, уже уехал.') },
          { t: l('Keep showing the last known position', 'Продолжать показывать последнюю известную точку'), why: l('Riders are matched to a ghost.', 'Пассажирам подбирают призрака.') },
          { t: l('Have support call the driver', 'Пусть поддержка звонит водителю'), why: l('Does not scale to a million drivers.', 'Не масштабируется на миллион водителей.') },
        ],
      },
      {
        id: 'ride-offline',
        title: l('A driver loses network in the middle of a trip.', 'Водитель теряет сеть посреди поездки.'),
        slot: 'svc',
        guard: l('server owns the trip', 'поездка живёт на сервере'),
        options: [
          { t: l('The trip lives on the server; the app sends buffered points when it is back', 'Поездка живёт на сервере; приложение досылает накопленные точки, когда вернётся'), ok: true, why: l('The ride continues; the agreed price and the trip status are not lost.', 'Поездка продолжается; согласованная цена и статус не теряются.') },
          { t: l('Cancel the trip automatically', 'Автоматически отменить поездку'), why: l('The rider is in the car; cancelling helps nobody.', 'Пассажир уже в машине; отмена никому не помогает.') },
          { t: l('Restart matching for the rider', 'Заново начать подбор для пассажира'), why: l('A second driver comes for someone already riding.', 'Второй водитель едет за тем, кто уже в пути.') },
        ],
      },
    ],
    say: [
      {
        what: l('Two different flows', 'Два разных потока'),
        ref: l('Locations are huge in volume but cheap to lose, so I keep only the last point in memory. The trip is small but involves money, so it lives in the database as a state machine.', 'Координат огромный объём, но потерять их не страшно, поэтому в памяти держу только последнюю точку. Поездка маленькая, но связана с деньгами, поэтому живёт в базе как машина состояний.'),
        points: [l('locations: volume, last point, memory', 'координаты: объём, последняя точка, память'), l('trip: money, database', 'поездка: деньги, база'), l('a state machine', 'машина состояний')],
      },
      {
        what: l('No double assignment', 'Без двойного назначения'),
        ref: l('Assignment is one transaction with conditional updates: the trip must still be searching and the driver still free. If either check fails, nothing changes and we offer the next driver.', 'Назначение — одна транзакция с условными обновлениями: поездка ещё в поиске, водитель ещё свободен. Если хоть одна проверка не прошла, ничего не меняется, и мы предлагаем следующего водителя.'),
        points: [l('one transaction', 'одна транзакция'), l('conditional updates', 'условные обновления'), l('nothing changes on failure', 'при неудаче ничего не меняется'), l('offer the next driver', 'предлагаем следующего')],
      },
    ],
    links: ['data/nosql/', 'fundamentals/consistency-patterns/', 'labs/replication-lag/'],
  },
  {
    id: 'video',
    title: l('Video streaming', 'Видеосервис'),
    prompt: l(
      'Design a video streaming service. Millions of viewers at the evening peak; playback starts within two seconds; creators upload long videos.',
      'Спроектируйте видеосервис. Миллионы зрителей в вечерний пик; воспроизведение начинается за две секунды; авторы загружают длинные видео.',
    ),
    lanes: [
      {
        title: l('Watching', 'Просмотр'),
        start: l('Player', 'Плеер'),
        slots: [
          { id: 'cdn', role: l('Serves video segments from servers near the viewer', 'Отдаёт фрагменты видео с серверов рядом со зрителем'), answer: 'cdn' },
          { id: 'gw', role: l('Checks the token and routes API calls', 'Проверяет токен и маршрутизирует вызовы API'), answer: 'gateway', accept: ['lb'] },
          { id: 'svc', role: l('Catalogue and playback API: picks formats, returns signed links', 'API каталога и просмотра: выбирает форматы, выдаёт подписанные ссылки'), answer: 'service' },
          { id: 'db', role: l('Catalogue, rights, watch history', 'Каталог, права, история просмотров'), answer: 'db' },
        ],
      },
      {
        title: l('Upload', 'Загрузка'),
        slots: [
          { id: 'obj', role: l('Originals and encoded segments', 'Оригиналы и закодированные фрагменты'), answer: 'objstore' },
          { id: 'q', role: l('Encoding jobs waiting for a worker', 'Задачи на кодирование ждут воркера'), answer: 'queue' },
          { id: 'enc', role: l('Turn each video into many qualities', 'Превращают каждое видео в несколько качеств'), answer: 'encoder', accept: ['workers'] },
        ],
      },
      {
        title: l('Viewing data', 'Данные о просмотрах'),
        slots: [{ id: 'log', role: l('Play, pause and quality events for recommendations and analytics', 'События «старт», «пауза», «качество» для рекомендаций и аналитики'), answer: 'stream' }],
      },
    ],
    distractors: ['ws', 'ledger', 'geo', 'feedcache'],
    failures: [
      {
        id: 'video-premiere',
        reading: 'labs/video-premiere-cdn/',
        title: l('A premiere: 5 million people press play at 20:00.', 'Премьера: 5 миллионов человек нажимают «play» в 20:00.'),
        slot: 'cdn',
        guard: l('pre-warm', 'прогрев'),
        options: [
          { t: l('Push the first segments to the CDN in advance', 'Заранее разложить первые фрагменты по CDN'), ok: true, why: l('The edge already has the bytes, so the origin is not hit all at once.', 'У края сети байты уже есть, и источник не получает весь удар сразу.') },
          { t: l('Add more API servers', 'Добавить серверов API'), why: l('The bytes come from the CDN; the API is not the bottleneck.', 'Байты идут с CDN; API — не узкое место.') },
          { t: l('Play the premiere at the lowest quality for everyone', 'Показывать премьеру всем в худшем качестве'), why: l('Viewers notice, and it does not help a cold CDN.', 'Зрители заметят, а холодному CDN это не поможет.') },
        ],
      },
      {
        id: 'video-worker',
        title: l('An encoding worker crashes halfway through a video.', 'Воркер кодирования падает на середине видео.'),
        slot: 'enc',
        guard: l('retry, same output', 'повтор, тот же результат'),
        options: [
          { t: l('The job returns to the queue and another worker redoes it; output names are fixed by video and quality', 'Задача возвращается в очередь, её переделывает другой воркер; имена файлов заданы видео и качеством'), ok: true, why: l('Redoing is safe: writing the same file again gives the same result.', 'Переделать безопасно: повторная запись того же файла даёт тот же результат.') },
          { t: l('Mark the video as failed', 'Пометить видео как неудачное'), why: l('One crash should not lose a creator\'s upload.', 'Одно падение не должно стоить автору загрузки.') },
          { t: l('Ask the creator to upload again', 'Попросить автора загрузить заново'), why: l('The original is already safe in storage.', 'Оригинал и так уже лежит в хранилище.') },
        ],
      },
      {
        id: 'video-bandwidth',
        title: l('A viewer\'s bandwidth drops on a train.', 'У зрителя в поезде падает скорость интернета.'),
        slot: 'cdn',
        guard: l('adaptive bitrate', 'адаптивный битрейт'),
        options: [
          { t: l('The player switches to a lower quality for the next segments', 'Плеер переключается на качество пониже для следующих фрагментов'), ok: true, why: l('Each segment is a few seconds long and exists in several qualities, so the player adapts without stopping.', 'Каждый фрагмент длится несколько секунд и есть в нескольких качествах, поэтому плеер подстраивается без остановки.') },
          { t: l('Pause until the bandwidth returns', 'Ставить на паузу, пока скорость не вернётся'), why: l('The viewer stares at a spinner.', 'Зритель смотрит на крутилку.') },
          { t: l('Re-encode the video for this viewer', 'Перекодировать видео под этого зрителя'), why: l('Far too slow and costly per viewer.', 'Слишком медленно и дорого на одного зрителя.') },
        ],
      },
      {
        id: 'video-cdn',
        title: l('One CDN provider has an outage in a region.', 'У одного CDN-провайдера авария в регионе.'),
        slot: 'cdn',
        guard: l('second CDN', 'второй CDN'),
        options: [
          { t: l('Send players to a second CDN or straight to the origin shield', 'Переключить плееры на второй CDN или на щит перед источником'), ok: true, why: l('The playback API hands out links to a healthy CDN.', 'API просмотра выдаёт ссылки на исправный CDN.') },
          { t: l('Serve video from the database', 'Отдавать видео из базы'), why: l('The database was never built for bytes at this scale.', 'База не рассчитана на такие объёмы байтов.') },
          { t: l('Show an error page until it recovers', 'Показывать страницу ошибки, пока не починят'), why: l('Every viewer in the region is lost.', 'Все зрители региона потеряны.') },
        ],
      },
    ],
    say: [
      {
        what: l('Where the bytes go', 'Куда идут байты'),
        ref: l('Video bytes never pass through our services: uploads go straight to object storage, encoding runs from a queue, and viewers get segments from the CDN. The API only returns signed links.', 'Байты видео не идут через наши сервисы: загрузка — прямо в объектное хранилище, кодирование — через очередь, зрители получают фрагменты с CDN. API только выдаёт подписанные ссылки.'),
        points: [l('bytes bypass the services', 'байты в обход сервисов'), l('upload to object storage', 'загрузка в объектное хранилище'), l('encoding from a queue', 'кодирование через очередь'), l('viewers read from the CDN', 'зрители читают с CDN')],
      },
      {
        what: l('Why many qualities', 'Зачем несколько качеств'),
        ref: l('Adaptive bitrate: the player picks the quality of each few-second segment by bandwidth, so playback starts fast and does not stop. The price is storage: every video is kept several times.', 'Адаптивный битрейт: плеер выбирает качество каждого фрагмента в несколько секунд по скорости сети, поэтому воспроизведение начинается быстро и не прерывается. Цена — хранение: каждое видео лежит в нескольких экземплярах.'),
        points: [l('adaptive bitrate', 'адаптивный битрейт'), l('segments of a few seconds', 'фрагменты по несколько секунд'), l('fast start, no stalls', 'быстрый старт, без остановок'), l('price: storage', 'цена: хранение')],
      },
    ],
    links: ['traffic/cdn/', 'data/object-storage/', 'labs/queues-back-pressure/', 'labs/video-premiere-cdn/'],
  },
  {
    id: 'payout',
    title: l('Payouts', 'Вывод денег'),
    prompt: l(
      'Design payouts: users withdraw money from their balance to a bank account through a payment provider. No payout may happen twice, and the balances must always reconcile.',
      'Спроектируйте вывод денег: пользователи выводят деньги с баланса на банковский счёт через платёжного провайдера. Ни один вывод не должен пройти дважды, а балансы всегда должны сходиться.',
    ),
    lanes: [
      {
        title: l('Request', 'Запрос'),
        start: l('App', 'Приложение'),
        slots: [
          { id: 'gw', role: l('Checks the token, asks for the second factor, applies limits', 'Проверяет токен, спрашивает второй фактор, применяет лимиты'), answer: 'gateway' },
          { id: 'svc', role: l('Payout service: reserves the amount and records the payout in one transaction', 'Сервис выводов: резервирует сумму и записывает вывод одной транзакцией'), answer: 'service' },
          { id: 'led', role: l('Double-entry records and balances', 'Проводки с двойной записью и балансы'), answer: 'ledger', accept: ['db'] },
        ],
      },
      {
        title: l('Sending', 'Отправка'),
        slots: [
          { id: 'out', role: l('The "payout created" event, written in the same transaction', 'Событие «вывод создан», записанное в той же транзакции'), answer: 'outbox' },
          { id: 'q', role: l('Payout jobs, retried safely', 'Задачи на вывод, которые безопасно повторять'), answer: 'queue' },
          { id: 'ad', role: l('Talks to the payment provider with timeouts and our reference id', 'Общается с платёжным провайдером с таймаутами и нашим reference id'), answer: 'adapter' },
        ],
      },
    ],
    distractors: ['cache', 'cdn', 'ws', 'feedcache'],
    failures: [
      {
        id: 'pay-double',
        title: l('The user taps "Withdraw" twice.', 'Пользователь дважды нажимает «Вывести».'),
        slot: 'svc',
        guard: l('idempotency key', 'ключ идемпотентности'),
        options: [
          { t: l('The app sends an idempotency key; the second request gets the first result', 'Приложение шлёт ключ идемпотентности; второй запрос получает результат первого'), ok: true, why: l('The same key means the same payout, however many times it arrives.', 'Один ключ — один вывод, сколько бы раз запрос ни пришёл.') },
          { t: l('Disable the button for two seconds', 'Блокировать кнопку на две секунды'), why: l('Helps a little, but networks and proxies retry too.', 'Немного помогает, но сети и прокси тоже повторяют запросы.') },
          { t: l('Allow one payout per minute', 'Разрешать один вывод в минуту'), why: l('Blocks honest users and still lets a retried request through.', 'Мешает честным пользователям и всё равно пропускает повтор.') },
        ],
      },
      {
        id: 'pay-race',
        title: l('Two payouts at once try to spend the same balance.', 'Два одновременных вывода пытаются потратить один и тот же баланс.'),
        slot: 'led',
        guard: l('conditional debit', 'условное списание'),
        options: [
          { t: l('Conditional debit: subtract only where balance ≥ amount', 'Условное списание: вычитать, только если баланс ≥ суммы'), ok: true, why: l('The database checks and subtracts in one step; the second payout updates zero rows and is refused.', 'База проверяет и вычитает за один шаг; второй вывод обновляет ноль строк и получает отказ.') },
          { t: l('Read the balance first, then subtract', 'Сначала прочитать баланс, потом вычесть'), why: l('Both reads can pass before either subtracts.', 'Оба чтения могут пройти раньше, чем кто-то вычтет.') },
          { t: l('Check the balance in the cache', 'Проверять баланс в кэше'), why: l('A cache can be stale; money decisions use the database.', 'Кэш может отставать; решения о деньгах — только по базе.') },
        ],
      },
      {
        id: 'pay-timeout',
        title: l('The provider times out: nobody knows whether the money was sent.', 'Провайдер не ответил за таймаут: неизвестно, ушли ли деньги.'),
        slot: 'ad',
        guard: l('status by reference', 'статус по reference'),
        options: [
          { t: l('Mark the payout unknown and ask the provider for its status by our reference id', 'Пометить вывод как «неизвестно» и спросить у провайдера статус по нашему reference id'), ok: true, why: l('The money stays reserved until the real outcome is known.', 'Деньги остаются в резерве, пока не станет известен настоящий исход.') },
          { t: l('Retry the payout right away', 'Сразу повторить вывод'), why: l('If the first one went through, the money is sent twice.', 'Если первый прошёл, деньги уйдут дважды.') },
          { t: l('Mark it failed and return the money to the balance', 'Пометить как неудачный и вернуть деньги на баланс'), why: l('If it went through, the user gets the money twice.', 'Если вывод прошёл, пользователь получит деньги дважды.') },
        ],
      },
      {
        id: 'pay-recon',
        title: l('At month end the ledger and the provider\'s statement differ by 0.3%.', 'В конце месяца журнал и выписка провайдера расходятся на 0,3%.'),
        slot: 'led',
        guard: l('daily reconciliation', 'ежедневная сверка'),
        options: [
          { t: l('Reconcile every day, payout by payout, with an alert to the owner', 'Сверять каждый день по каждому выводу, с алертом владельцу'), ok: true, why: l('Gaps are found within a day while they are still easy to explain.', 'Расхождения находятся в течение дня, пока их ещё легко объяснить.') },
          { t: l('Adjust the balances to match the statement', 'Подогнать балансы под выписку'), why: l('That hides the cause and breaks the ledger\'s history.', 'Это прячет причину и ломает историю журнала.') },
          { t: l('Ignore differences under 1%', 'Не обращать внимания на расхождения меньше 1%'), why: l('With money, a small gap is still someone\'s money.', 'В деньгах маленькое расхождение — всё равно чьи-то деньги.') },
        ],
      },
    ],
    say: [
      {
        what: l('Why the outbox', 'Зачем outbox'),
        ref: l('The payout, its ledger entries and the event are written in one transaction, and a relay publishes the event. A crash cannot leave a payout without its job, or a job without its payout.', 'Вывод, его проводки и событие пишутся одной транзакцией, а ретранслятор публикует событие. Падение не оставит вывод без задачи или задачу без вывода.'),
        points: [l('one transaction', 'одна транзакция'), l('payout + entries + event', 'вывод + проводки + событие'), l('a relay publishes', 'публикует ретранслятор'), l('no lost or phantom jobs', 'нет потерянных и лишних задач')],
      },
      {
        what: l('A timeout is "unknown"', 'Таймаут — это «неизвестно»'),
        ref: l('A timeout from the provider means unknown, not failed. I keep the money reserved, ask for the status by our reference id, and only then complete or return it.', 'Таймаут от провайдера значит «неизвестно», а не «не прошло». Держу деньги в резерве, спрашиваю статус по нашему reference id и только потом завершаю или возвращаю.'),
        points: [l('unknown, not failed', '«неизвестно», а не «не прошло»'), l('money stays reserved', 'деньги в резерве'), l('status by our reference id', 'статус по нашему reference id'), l('no blind retry', 'без слепого повтора')],
      },
    ],
    links: ['reliability/resilience-patterns/', 'practice/personal-finance-mint/', 'labs/seam-lab/', 'labs/dual-write-outbox/', 'labs/idempotent-provider/', 'labs/queues-back-pressure/'],
  },
  {
    id: 'booking',
    title: l('Booking through a partner', 'Бронирование у партнёра'),
    prompt: l(
      'Design apartment booking inside a fintech app, in partnership with an external booking provider. 10 million monthly users, up to 2,000 searches a second at peak, 20,000 bookings a day. The provider\'s API answers in 1–3 seconds and allows at most 200 requests a second. Users pay from their in-app balance; no booking may be paid twice, and no money may be lost.',
      'Спроектируйте бронирование жилья внутри финтех-приложения, в партнёрстве с внешним провайдером бронирований. 10 миллионов пользователей в месяц, до 2 000 поисков в секунду в пик, 20 000 бронирований в день. API провайдера отвечает за 1–3 секунды и пускает не больше 200 запросов в секунду. Платят с баланса в приложении; ни одно бронирование не должно оплатиться дважды, деньги не должны теряться.',
    ),
    lanes: [
      {
        title: l('Search', 'Поиск'),
        start: l('App', 'Приложение'),
        slots: [
          { id: 'gw', role: l('Checks the token and limits each user, so one client cannot spend the provider\'s quota', 'Проверяет токен и ограничивает каждого пользователя, чтобы один клиент не съел квоту провайдера'), answer: 'gateway' },
          { id: 'cat', role: l('Our copy of the provider\'s catalogue: apartments by city, dates and filters, synced daily', 'Наша копия каталога провайдера: жильё по городу, датам и фильтрам, обновляется раз в сутки'), answer: 'search' },
          { id: 'avail', role: l('Prices and availability from the provider, kept for a few minutes', 'Цены и наличие от провайдера, хранятся несколько минут'), answer: 'cache' },
        ],
      },
      {
        title: l('Booking', 'Бронирование'),
        slots: [
          { id: 'svc', role: l('Booking service: records the booking with our reference id before calling the provider, then moves it through statuses', 'Сервис бронирований: записывает бронь с нашим reference id до вызова провайдера и ведёт её по статусам'), answer: 'service' },
          { id: 'led', role: l('Holds and debits on the balance, double-entry', 'Холд и списание с баланса, двойная запись'), answer: 'ledger', accept: ['db'] },
          { id: 'ad', role: l('Calls the provider to hold, confirm and cancel, with timeouts, a rate limit and our reference id', 'Зовёт провайдера: холд, подтверждение, отмена — с таймаутами, лимитом частоты и нашим reference id'), answer: 'adapter' },
        ],
      },
      {
        title: l('After booking', 'После брони'),
        slots: [
          { id: 'hook', role: l('Provider webhooks and status checks, off the request path and retried safely', 'Вебхуки провайдера и проверки статуса — вне пути запроса, с безопасными повторами'), answer: 'queue', accept: ['stream'] },
          { id: 'rec', role: l('Finds bookings stuck in "unknown", asks the provider by reference id, reconciles daily', 'Находит брони в статусе «неизвестно», спрашивает провайдера по reference id и раз в сутки сверяет'), answer: 'workers' },
        ],
      },
    ],
    distractors: ['ws', 'fanout', 'encoder', 'feedcache'],
    failures: [
      {
        id: 'book-price',
        title: l('Between search and Pay, the nightly price went from €120 to €135.', 'Между поиском и «Оплатить» цена за ночь выросла со 120 до 135 €.'),
        slot: 'svc',
        guard: l('re-quote', 'перепроверка цены'),
        options: [
          { t: l('Re-check price and availability with the provider when the booking starts; if they changed, show the new price and ask', 'При старте бронирования перепроверить цену и наличие у провайдера; если изменилось — показать новую цену и спросить согласия'), ok: true, why: l('Money is taken at the price the provider confirmed, and the user sees it before paying.', 'Деньги списываются по цене, которую подтвердил провайдер, а пользователь видит её до оплаты.') },
          { t: l('Charge the search price and absorb the difference', 'Списать цену из поиска, разницу покрыть самим'), why: l('At 20,000 bookings a day that is a steady loss, and the apartment may already be gone.', 'При 20 000 бронях в день это постоянный убыток, а жильё могли уже занять.') },
          { t: l('Drop the cache and always ask the provider live', 'Убрать кэш и всегда спрашивать провайдера вживую'), why: l('2,000 searches a second against a limit of 200: the provider starts refusing everyone.', '2 000 поисков в секунду против лимита 200 — провайдер начнёт отказывать всем.') },
        ],
      },
      {
        id: 'book-limit',
        title: l('A sale starts: 5,000 searches a second, and the provider answers 429.', 'Распродажа: 5 000 поисков в секунду, провайдер отвечает 429.'),
        slot: 'avail',
        guard: l('budget for bookings', 'бюджет на брони'),
        options: [
          { t: l('Serve search from the catalogue and the cache, coalesce identical requests, and keep the provider quota for bookings', 'Отдавать поиск из каталога и кэша, склеивать одинаковые запросы, а квоту провайдера беречь для бронирований'), ok: true, why: l('Bookings are money; their quota must not be spent on search.', 'Брони — это деньги, их квота не должна уходить на поиск.') },
          { t: l('Retry every 429 right away', 'Сразу повторять каждый 429'), why: l('Retries multiply the load, and the provider blocks you for longer.', 'Повторы множат нагрузку, и провайдер блокирует дольше.') },
          { t: l('Wait for the provider to raise the limit', 'Ждать, пока провайдер поднимет лимит'), why: l('The sale is happening now.', 'Распродажа идёт сейчас.') },
        ],
      },
      {
        id: 'book-double',
        title: l('On a bad network the user taps Pay twice.', 'На плохой сети пользователь дважды нажимает «Оплатить».'),
        slot: 'svc',
        guard: l('idempotency key', 'ключ идемпотентности'),
        options: [
          { t: l('The app sends one key per booking attempt; the service returns the first result and passes the provider the same reference id', 'Приложение шлёт один ключ на попытку бронирования; сервис возвращает первый результат и передаёт провайдеру тот же reference id'), ok: true, why: l('One key means one booking and one debit, however many requests arrive.', 'Один ключ — одна бронь и одно списание, сколько бы запросов ни пришло.') },
          { t: l('Disable the button for two seconds', 'Блокировать кнопку на 2 секунды'), why: l('Helps a little, but networks and proxies retry too.', 'Немного помогает, но повторяют и сети, и прокси.') },
          { t: l('Look for a booking with the same apartment and dates', 'Искать бронь с тем же жильём и датами'), why: l('Two checks at the same moment both find nothing.', 'Две одновременные проверки обе ничего не найдут.') },
        ],
      },
      {
        id: 'book-timeout',
        title: l('The confirm call times out: nobody knows whether the apartment is booked.', 'Подтверждение у провайдера ушло в таймаут: неизвестно, забронировано ли жильё.'),
        slot: 'ad',
        guard: l('status by reference', 'статус по reference'),
        options: [
          { t: l('Mark the booking unknown, keep the money on hold and ask the provider for the status by our reference id', 'Пометить бронь «неизвестно», держать деньги в холде и спросить провайдера о статусе по нашему reference id'), ok: true, why: l('The money stays reserved until the real outcome is known.', 'Деньги в резерве, пока не станет известен настоящий исход.') },
          { t: l('Send a new confirm request', 'Отправить новое подтверждение с новым запросом'), why: l('If the first one went through, the apartment is booked twice.', 'Если первое прошло, жильё забронировано дважды.') },
          { t: l('Mark it failed and return the money', 'Пометить как неудачу и вернуть деньги'), why: l('If the booking went through, the guest stays for free and we pay the provider.', 'Если бронь прошла, гость живёт бесплатно, а платим провайдеру мы.') },
        ],
      },
      {
        id: 'book-lost',
        title: l('The provider confirmed, but our write failed: the user sees an error, the host expects a guest.', 'Провайдер подтвердил, а наша запись упала: пользователь видит ошибку, хозяин ждёт гостя.'),
        slot: 'rec',
        guard: l('pending first + reconciliation', 'сначала pending + сверка'),
        options: [
          { t: l('The booking was stored as pending with its reference id; the webhook or the reconciliation worker finds it and completes it', 'Бронь уже лежит как pending с reference id; вебхук провайдера или воркер сверки находит её и завершает'), ok: true, why: l('No provider call happens without our record of it, so every booking can be found.', 'Ни одного вызова провайдера без нашей записи о нём, поэтому всё находится.') },
          { t: l('Wrap the provider call and our write in one transaction', 'Завернуть вызов провайдера и нашу запись в одну транзакцию'), why: l('Our database transaction does not reach someone else\'s API.', 'Транзакции нашей базы не распространяются на чужой API.') },
          { t: l('Book again at the provider', 'Забронировать у провайдера заново'), why: l('That makes two bookings and possibly two debits.', 'Будет две брони и, возможно, два списания.') },
        ],
      },
      {
        id: 'book-cancel',
        title: l('The host cancels three days before arrival, and the webhook arrives twice.', 'Хозяин отменяет бронь за три дня до заезда, вебхук приходит дважды.'),
        slot: 'hook',
        guard: l('dedupe + reversal', 'дедуп + сторно'),
        options: [
          { t: l('Verify the signature, store each webhook by its event id, skip repeats, and refund with a reversing ledger entry', 'Проверять подпись, хранить вебхук по id события, повторы пропускать, а деньги возвращать обратной проводкой'), ok: true, why: l('One refund, and the ledger keeps its history.', 'Один возврат, и история журнала цела.') },
          { t: l('Refund on every webhook', 'Возвращать деньги на каждый вебхук'), why: l('The user gets the money back twice.', 'Пользователь получит деньги дважды.') },
          { t: l('Edit the original debit to zero', 'Исправить исходное списание на ноль'), why: l('That breaks the ledger\'s history, and reconciliation with the provider stops adding up.', 'Ломается история журнала, и сверка с провайдером перестаёт сходиться.') },
        ],
      },
    ],
    say: [
      {
        what: l('Booking is two steps, and money follows the provider', 'Бронь — два шага, деньги идут за провайдером'),
        ref: l('I store the booking as pending with our reference id, put the money on hold, then confirm with the provider using that id. Confirmed: the hold becomes a debit. Refused: the hold is released. Timeout: the money stays on hold until the status by reference says otherwise.', 'Записываю бронь как pending с нашим reference id, ставлю деньги в холд и подтверждаю у провайдера с тем же id. Подтвердил — холд становится списанием. Отказал — холд снимается. Таймаут — деньги остаются в холде, пока статус по reference не скажет иначе.'),
        points: [l('pending with a reference id before the call', 'pending с reference id до вызова'), l('a hold, not a debit', 'холд, а не списание'), l('debit only after confirmation', 'списание только после подтверждения'), l('unknown keeps the hold', 'при «неизвестно» холд держим')],
      },
      {
        what: l('Why a catalogue and a cache in front of the provider', 'Зачем каталог и кэш перед провайдером'),
        ref: l('2,000 searches a second against a limit of 200 and answers in 1–3 seconds: search reads our catalogue copy and a minutes-long availability cache, and only booking goes to the provider live. The price is staleness, so I re-quote before taking money.', '2 000 поисков в секунду против лимита 200 и ответов за 1–3 секунды. Поиск читает нашу копию каталога и кэш наличия на минуты, а вживую к провайдеру ходит только бронирование. Цена — устаревание, поэтому перед списанием перепроверяю цену.'),
        points: [l('the provider is slow and rate-limited', 'провайдер медленный и с лимитом'), l('catalogue copied, availability cached for minutes', 'каталог копируем, наличие кэшируем на минуты'), l('provider quota goes to bookings', 'квота провайдера — бронированиям'), l('re-quote before paying', 'перепроверка цены перед оплатой')],
      },
      {
        what: l('Reconciliation with the provider', 'Сверка с провайдером'),
        ref: l('Every day I match our bookings and ledger with the provider\'s report by reference id, both ways: confirmed there but not here, or the other way round, goes to a worker and an alert. Webhooks speed this up, but I don\'t trust them alone: they can be late, repeated or lost.', 'Каждый день сверяю наши брони и журнал с отчётом провайдера по reference id в обе стороны: «у них подтверждено, у нас нет» и наоборот уходит воркеру и в алерт. Вебхуки ускоряют, но одним им не верю: они опаздывают, повторяются и теряются.'),
        points: [l('daily, by reference id', 'ежедневно по reference id'), l('both ways', 'в обе стороны'), l('webhooks deduplicated by event id', 'вебхуки с дедупом по id события'), l('an alert to the owner', 'алерт владельцу')],
      },
    ],
    links: ['reliability/resilience-patterns/', 'caching/cache-strategies/', 'reliability/rate-limiting/', 'labs/seam-lab/', 'labs/retry-storm/', 'labs/cache-stampede/', 'labs/queues-back-pressure/', 'labs/rate-limiter/', 'labs/ticket-oversell/', 'labs/idempotent-provider/'],
  },
];
