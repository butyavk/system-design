// Building blocks for /start/building-blocks/: "if this, draw that".
// Each block has a trigger, what to draw and where on the base design, the price to name
// out loud, a sentence to say, and a small diagram. Diagrams sit on a 3 × 4 grid:
// column 0 is the base design (client → entry → service → database), columns 1–2 hold
// what the block adds. `links` are root-relative page paths from scripts/pages.json.

export interface L {
  en: string;
  ru: string;
}

export interface BrickBox {
  id: string;
  col: 0 | 1 | 2;
  row: 0 | 1 | 2 | 3;
  t: L;
  s?: L;
  /** 'base' = the starting design (grey), 'new' = what this block adds (accent). */
  kind: 'base' | 'new';
  db?: boolean;
}

export interface BrickEdge {
  a: string;
  b: string;
  t?: L;
  dash?: boolean;
  /** Label nudge in px. */
  dx?: number;
  dy?: number;
}

export interface Brick {
  id: string;
  title: L;
  /** "If…" — the number, answer or failure that calls for the block. */
  when: L;
  draw: L;
  where: L;
  price: L;
  say: L;
  notes: L[];
  links: string[];
  /** Base boxes to show; the default is all four. 'svc' etc. can be renamed with `rename`. */
  base?: string[];
  rename?: Record<string, { t?: L; s?: L }>;
  boxes: BrickBox[];
  edges: BrickEdge[];
  /** Base edges to hide (e.g. 'svc-db' when a pool sits between them). */
  hide?: string[];
}

const l = (en: string, ru: string): L => ({ en, ru });

export const BASE: BrickBox[] = [
  { id: 'client', col: 0, row: 0, t: l('Client', 'Клиент'), s: l('app, browser', 'приложение, браузер'), kind: 'base' },
  { id: 'entry', col: 0, row: 1, t: l('Entry', 'Вход'), s: l('load balancer, gateway', 'балансировщик, шлюз'), kind: 'base' },
  { id: 'svc', col: 0, row: 2, t: l('Service', 'Сервис'), s: l('stateless', 'без состояния'), kind: 'base' },
  { id: 'db', col: 0, row: 3, t: l('Database', 'База'), s: l('source of truth', 'источник правды'), kind: 'base', db: true },
];
export const BASE_EDGES: BrickEdge[] = [
  { a: 'client', b: 'entry' },
  { a: 'entry', b: 'svc' },
  { a: 'svc', b: 'db' },
];

export const bricks: Brick[] = [
  {
    id: 'base',
    title: l('The base design', 'Каркас'),
    when: l('Any task, first ten minutes.', 'Любая задача, первые десять минут.'),
    draw: l('Client → entry → stateless service → database. One request, end to end.', 'Клиент → вход → сервис без состояния → база. Один запрос от начала до конца.'),
    where: l('Down the left side of the board, so every later block has room on the right.', 'Слева сверху вниз, чтобы всем следующим блокам было место справа.'),
    price: l('Nothing yet. It is the yardstick every addition is measured against.', 'Пока ничего. Это точка отсчёта: каждое добавление меряем от неё.'),
    say: l('"This is the simplest design that works. I will add a block only when a number or a failure asks for it."', '«Это самая простая схема, которая работает. Новый блок добавлю, только когда его потребует цифра или сбой».'),
    notes: [
      l('Walk one request through it out loud: what the client sends, what the service reads and writes, what comes back.', 'Проведите по схеме один запрос вслух: что шлёт клиент, что сервис читает и пишет, что возвращается.'),
      l('Keep the service stateless: sessions and files live elsewhere, so you can run any number of copies.', 'Сервис без состояния: сессии и файлы живут в другом месте, поэтому копий может быть сколько угодно.'),
      l('Do not erase it later. Draw additions next to it and say why each one appeared.', 'Не стирайте каркас. Дорисовывайте рядом и говорите, почему появился каждый блок.'),
    ],
    links: ['start/interview-framework/', 'practice/scaling-to-millions/'],
    boxes: [],
    edges: [],
  },
  {
    id: 'cache',
    title: l('Cache', 'Кэш'),
    when: l('The same data is read again and again; reads are 10× writes or more.', 'Одни и те же данные читают снова и снова; чтений в 10 раз больше записей или ещё больше.'),
    draw: l('A cache (Redis) beside the service; cache-aside: read the cache, on a miss read the database and put the value.', 'Кэш (Redis) сбоку от сервиса; cache-aside: читаем кэш, при промахе читаем базу и кладём значение.'),
    where: l('Next to the service, not in front of the database: the service decides what to cache.', 'Рядом с сервисом, а не перед базой: что кэшировать, решает сервис.'),
    price: l('Stale data. Balances and anything you decide on come from the database, not the cache.', 'Устаревшие данные. Балансы и всё, по чему принимаем решения, читаем из базы, не из кэша.'),
    say: l('"Reads are a hundred times writes, so I add a cache-aside cache with a TTL. The price is staleness of up to the TTL; writes delete the key."', '«Чтений в сто раз больше записей, поэтому ставлю кэш cache-aside с TTL. Цена — данные могут отставать на TTL; при записи удаляю ключ».'),
    notes: [
      l('TTL from seconds (prices, counters) to minutes (profiles, catalogue).', 'TTL от секунд (цены, счётчики) до минут (профили, каталог).'),
      l('On write, delete the key rather than write the new value into it: this avoids most races between writers, and the TTL bounds the rest.', 'При записи удаляйте ключ, а не кладите в него новое значение: так уходит большинство гонок между писателями, а остальное ограничивает TTL.'),
      l('A cold or restarted cache sends every read to the database at once: coalesce requests for the same key and warm the hottest keys.', 'Пустой или перезапущенный кэш разом отправляет все чтения в базу: склеивайте запросы к одному ключу и прогревайте самые горячие.'),
    ],
    links: ['caching/caching-layers/', 'caching/cache-strategies/'],
    boxes: [{ id: 'cache', col: 1, row: 2, t: l('Cache (Redis)', 'Кэш (Redis)'), s: l('TTL 5 s … 10 min', 'TTL 5 с … 10 мин'), kind: 'new' }],
    edges: [
      { a: 'svc', b: 'cache', t: l('1. read', '1. читаем'), dy: -8 },
      { a: 'cache', b: 'db', t: l('2. miss → DB, put', '2. промах → база, кладём'), dash: true, dx: 70, dy: 6 },
    ],
  },
  {
    id: 'scale',
    title: l('Scaling the service', 'Масштабирование сервиса'),
    when: l('More requests than one copy can serve, or traffic jumps at known times.', 'Запросов больше, чем выдерживает одна копия, или нагрузка скачет в известные моменты.'),
    draw: l('N copies of the service behind the entry, an autoscaler with health probes, and a connection pool in front of the database.', 'N копий сервиса за входом, автоскейл с пробами и пул соединений перед базой.'),
    where: l('Mark "× N" on the service; the autoscaler beside it; the pool between the service and the database.', 'На сервисе пишем «× N»; автоскейл рядом; пул — между сервисом и базой.'),
    price: l('Database connections grow with every copy; scaling reacts in minutes, so a known peak needs capacity in advance.', 'Соединения к базе растут с каждой копией; автоскейл реагирует за минуты, поэтому к известному пику мощность добавляют заранее.'),
    say: l('"The service is stateless, so I run N copies and scale on load. A startup probe covers slow boots and readiness is separate from liveness, so a busy pod leaves rotation instead of being killed. A pooler keeps database connections flat."', '«Сервис без состояния, поэтому N копий и автоскейл по нагрузке. Startup-проба прикрывает медленный старт, readiness отдельно от liveness, поэтому занятый под выходит из ротации, а не перезапускается. Пулер держит число соединений к базе ровным».'),
    notes: [
      l('Count connections: 12 services × 5 copies × pool 10 = 600; triple the copies and you pass a typical max_connections.', 'Посчитайте соединения: 12 сервисов × 5 копий × пул 10 = 600; утройте копии — и превысите обычный max_connections.'),
      l('Scale on the signal that actually saturates (requests per second, queue age, event-loop lag), not only CPU.', 'Масштабируйте по тому, что действительно упирается (запросы в секунду, возраст очереди, задержка event loop), а не только по CPU.'),
      l('Probes: startup for slow boot, readiness for "send me traffic", liveness only for "I am stuck".', 'Пробы: startup — на медленный старт, readiness — «можно слать трафик», liveness — только «я завис».'),
    ],
    links: ['fundamentals/performance-vs-scalability/', 'traffic/load-balancers/', 'data/relational-databases/'],
    rename: { svc: { t: l('Service × N', 'Сервис × N'), s: l('copies behind the entry', 'копии за входом') } },
    hide: ['svc-db'],
    boxes: [
      { id: 'hpa', col: 1, row: 1, t: l('Autoscaler + probes', 'Автоскейл + пробы'), s: l('startup, readiness', 'startup, readiness'), kind: 'new' },
      { id: 'pool', col: 1, row: 3, t: l('Connection pool', 'Пул соединений'), s: l('PgBouncer: few connections', 'PgBouncer: мало соединений'), kind: 'new' },
    ],
    edges: [
      { a: 'hpa', b: 'svc', t: l('adds copies', 'добавляет копии'), dash: true, dx: 6, dy: -6 },
      { a: 'svc', b: 'pool' },
      { a: 'pool', b: 'db' },
    ],
  },
  {
    id: 'replicas',
    title: l('Read replicas', 'Реплики чтения'),
    when: l('The database is busy with reads: history, reports, search pages.', 'База занята чтениями: история, отчёты, страницы поиска.'),
    draw: l('One or more replicas fed from the primary\'s log; heavy reads go there, writes stay on the primary.', 'Одна или несколько реплик, которые получают журнал основной базы; тяжёлые чтения идут туда, записи — в основную.'),
    where: l('Next to the database, with a dashed line "log copy" from the primary.', 'Рядом с базой, пунктир «копия журнала» от основной.'),
    price: l('Replication lag: a user may not see what they just wrote. Money and "read after my own write" go to the primary.', 'Отставание реплики: пользователь может не увидеть только что записанное. Деньги и «прочитать своё сразу после записи» — с основной.'),
    say: l('"Reads dominate, so history and reports move to a replica. It lags by up to seconds, so balances and read-your-own-writes stay on the primary."', '«Чтения преобладают, поэтому история и отчёты уходят на реплику. Она отстаёт на секунды, поэтому балансы и чтение своей записи остаются на основной».'),
    notes: [
      l('Replicas add read capacity, not write capacity.', 'Реплики добавляют мощность на чтение, но не на запись.'),
      l('Show the lag in the interface where it matters: "updated 5 s ago".', 'Где это важно, покажите отставание в интерфейсе: «обновлено 5 с назад».'),
      l('A replica is also the failover candidate; promoting it loses whatever had not replicated yet.', 'Реплика — ещё и кандидат на переключение; при повышении теряется то, что не успело реплицироваться.'),
    ],
    links: ['data/replication/', 'fundamentals/consistency-patterns/'],
    rename: { db: { t: l('Primary', 'Основная база'), s: l('all writes', 'все записи') } },
    boxes: [{ id: 'rep', col: 1, row: 3, t: l('Read replica', 'Реплика'), s: l('lags by seconds', 'отстаёт на секунды'), kind: 'new', db: true }],
    edges: [
      { a: 'db', b: 'rep', t: l('log copy', 'копия журнала'), dash: true, dy: -8 },
      { a: 'svc', b: 'rep', t: l('heavy reads', 'тяжёлые чтения'), dx: 30, dy: -10 },
    ],
  },
  {
    id: 'shards',
    title: l('Shards', 'Шарды'),
    when: l('One database cannot hold the writes or the data, even after caching and replicas.', 'Одна база не держит записи или объём, даже с кэшем и репликами.'),
    draw: l('Several databases, each owning a slice of keys; a router picks the shard from the key (user_id, chat_id).', 'Несколько баз, каждая со своей частью ключей; маршрутизатор выбирает шард по ключу (user_id, chat_id).'),
    where: l('Instead of the single database, with the shard key written next to the router.', 'Вместо одной базы, ключ шардирования подписан у маршрутизатора.'),
    price: l('Queries across shards, rebalancing and transactions between shards. It is the last resort.', 'Запросы по всем шардам, перебалансировка и транзакции между шардами. Это крайняя мера.'),
    say: l('"Writes outgrow one database, so I shard by user_id: everything a user touches lives on one shard. Cross-user queries go to a separate read model."', '«Записи не помещаются в одну базу, поэтому шардирую по user_id: всё, что трогает пользователь, живёт на одном шарде. Запросы по многим пользователям — в отдельную модель для чтения».'),
    notes: [
      l('Choose the key so the common request touches one shard.', 'Ключ выбирают так, чтобы частый запрос шёл в один шард.'),
      l('Hash ranges or consistent hashing make adding a shard move only part of the data.', 'Диапазоны хешей или консистентное хеширование позволяют добавить шард, перенеся только часть данных.'),
      l('Watch for hot keys: one celebrity can overload one shard.', 'Следите за горячими ключами: одна знаменитость может перегрузить один шард.'),
    ],
    links: ['data/partitioning-and-sharding/', 'data/sql-or-nosql/'],
    base: ['client', 'entry', 'svc'],
    boxes: [
      { id: 'router', col: 1, row: 2, t: l('Shard router', 'Маршрутизатор'), s: l('key → shard', 'ключ → шард'), kind: 'new' },
      { id: 'sh1', col: 0, row: 3, t: l('Shard 1', 'Шард 1'), s: l('users A…', 'пользователи A…'), kind: 'new', db: true },
      { id: 'sh2', col: 1, row: 3, t: l('Shard 2', 'Шард 2'), s: l('users B…', 'пользователи B…'), kind: 'new', db: true },
      { id: 'sh3', col: 2, row: 3, t: l('Shard N', 'Шард N'), s: l('users …', 'пользователи …'), kind: 'new', db: true },
    ],
    edges: [
      { a: 'svc', b: 'router', t: l('user_id', 'user_id'), dy: -8 },
      { a: 'router', b: 'sh1' },
      { a: 'router', b: 'sh2' },
      { a: 'router', b: 'sh3' },
    ],
  },
  {
    id: 'queue',
    title: l('Queue and workers', 'Очередь и воркеры'),
    when: l('The work is slow, can wait, or arrives in bursts: emails, video, reports, calls to partners.', 'Работа медленная, может подождать или приходит пачками: письма, видео, отчёты, вызовы партнёров.'),
    draw: l('The service puts a job in a queue and answers at once; workers take jobs, retry, and park failures in a dead-letter queue.', 'Сервис кладёт задачу в очередь и сразу отвечает; воркеры берут задачи, повторяют, а неудачные складывают в очередь мёртвых писем.'),
    where: l('To the right of the service, off the request path.', 'Справа от сервиса, вне пути запроса.'),
    price: l('The result is asynchronous: the user sees a status, not the answer. Jobs may run twice, so workers must be idempotent.', 'Результат асинхронный: пользователь видит статус, а не ответ. Задача может выполниться дважды, поэтому воркеры идемпотентны.'),
    say: l('"Encoding takes minutes, so the request only enqueues a job and returns a status. Workers scale with the queue age; a job that keeps failing goes to the DLQ with an alert."', '«Кодирование идёт минутами, поэтому запрос только кладёт задачу и возвращает статус. Воркеры масштабируются по возрасту очереди; задача, которая всё время падает, уходит в DLQ с алертом».'),
    notes: [
      l('Alert on the age of the oldest message, not only on queue depth.', 'Алерт — на возраст самого старого сообщения, а не только на глубину очереди.'),
      l('Delivery is at least once: deduplicate by job or event id.', 'Доставка — хотя бы один раз: дедупликация по id задачи или события.'),
      l('A full queue is back pressure: slow producers down or reject new work.', 'Переполненная очередь — это обратное давление: замедлите производителей или отклоняйте новую работу.'),
    ],
    links: ['async/queues-and-back-pressure/', 'reliability/resilience-patterns/'],
    boxes: [
      { id: 'q', col: 1, row: 2, t: l('Queue', 'Очередь'), s: l('RabbitMQ, SQS', 'RabbitMQ, SQS'), kind: 'new' },
      { id: 'w', col: 2, row: 2, t: l('Workers × N', 'Воркеры × N'), s: l('idempotent', 'идемпотентные'), kind: 'new' },
      { id: 'dlq', col: 2, row: 3, t: l('Dead-letter queue', 'Очередь DLQ'), s: l('+ alert to the owner', '+ алерт владельцу'), kind: 'new' },
    ],
    edges: [
      { a: 'svc', b: 'q', t: l('job', 'задача'), dy: -8 },
      { a: 'q', b: 'w' },
      { a: 'w', b: 'dlq', t: l('after N tries', 'после N попыток'), dash: true, dx: 6 },
    ],
  },
  {
    id: 'outbox',
    title: l('Outbox', 'Outbox'),
    when: l('You write to the database and must also tell other systems, without losing or inventing events.', 'Нужно записать в базу и сообщить другим системам, не потеряв и не выдумав событие.'),
    draw: l('An outbox table in the same database: the row and its event are written in one transaction; a relay publishes new outbox rows to the broker.', 'Таблица outbox в той же базе: строка и её событие пишутся в одной транзакции; ретранслятор публикует новые строки outbox в брокер.'),
    where: l('Inside the database box, with a relay and a broker to its right.', 'Внутри базы, справа от неё — ретранслятор и брокер.'),
    price: l('Delivery is at least once and slightly delayed, so consumers deduplicate by event id.', 'Доставка — хотя бы один раз и с небольшой задержкой, поэтому получатели дедуплицируют по id события.'),
    say: l('"I write the order and its event in one transaction to an outbox table, and a relay publishes it. Without it a crash between the commit and the publish loses the event."', '«Пишу заказ и его событие одной транзакцией в таблицу outbox, а ретранслятор их публикует. Без этого падение между коммитом и отправкой теряет событие».'),
    notes: [
      l('The relay can poll the table or read the database log (change data capture).', 'Ретранслятор может опрашивать таблицу или читать журнал базы (change data capture).'),
      l('Order per entity is kept if the broker partitions by entity id.', 'Порядок по сущности сохраняется, если брокер делит поток по id сущности.'),
      l('The alternative, publish then write, can announce something that never committed.', 'Обратный вариант — опубликовать, потом записать — может объявить то, что не закоммитилось.'),
    ],
    links: ['async/event-streaming/', 'async/queues-and-back-pressure/'],
    rename: { db: { t: l('Database', 'База'), s: l('orders + outbox, one transaction', 'orders + outbox, одна транзакция') } },
    boxes: [
      { id: 'relay', col: 1, row: 3, t: l('Relay', 'Ретранслятор'), s: l('reads new outbox rows', 'читает новые строки'), kind: 'new' },
      { id: 'broker', col: 2, row: 3, t: l('Broker', 'Брокер'), s: l('Kafka, RabbitMQ', 'Kafka, RabbitMQ'), kind: 'new' },
      { id: 'cons', col: 2, row: 2, t: l('Consumers', 'Получатели'), s: l('dedupe by event id', 'дедупликация по id'), kind: 'new' },
    ],
    edges: [
      { a: 'db', b: 'relay' },
      { a: 'relay', b: 'broker' },
      { a: 'broker', b: 'cons' },
    ],
  },
  {
    id: 'money',
    title: l('Money', 'Деньги'),
    when: l('The system moves money, points or anything that must add up.', 'Система двигает деньги, баллы или что-то, что должно сходиться.'),
    draw: l('An idempotency key on every money request, a double-entry ledger with balances in one transaction, a conditional debit, and a daily reconciliation with the provider.', 'Ключ идемпотентности на каждом денежном запросе, журнал с двойной записью и балансы в одной транзакции, условное списание и ежедневная сверка с провайдером.'),
    where: l('Inside the database (ledger, balances); the key in front of the service; reconciliation off to the side.', 'Внутри базы (журнал, балансы); ключ — перед сервисом; сверка — сбоку.'),
    price: l('Every operation is a state machine with statuses, and nothing is edited: mistakes are fixed by reversing entries.', 'Каждая операция — машина состояний со статусами, ничего не правится задним числом: ошибки исправляют сторнирующими проводками.'),
    say: l('"Each payment carries an idempotency key; entries and the balance change in one transaction with a conditional debit; a timeout means unknown, so I ask the provider for the status instead of retrying blindly; every day I reconcile."', '«У каждого платежа ключ идемпотентности; проводки и баланс меняются одной транзакцией с условным списанием; таймаут значит «неизвестно», поэтому спрашиваю статус у провайдера, а не повторяю вслепую; каждый день сверяю».'),
    notes: [
      l('Conditional debit: UPDATE balances SET amount = amount - x WHERE amount >= x. Zero rows updated means not enough money.', 'Условное списание: UPDATE balances SET amount = amount - x WHERE amount >= x. Обновилось ноль строк — денег не хватает.'),
      l('Each operation\'s entries sum to zero; the balance equals the sum of its entries.', 'Сумма проводок операции равна нулю; баланс равен сумме своих проводок.'),
      l('Never decide on money from a cache or a replica.', 'Решения о деньгах — никогда по кэшу или реплике.'),
    ],
    links: ['reliability/resilience-patterns/', 'practice/personal-finance-mint/'],
    rename: { db: { t: l('Ledger + balances', 'Журнал + балансы'), s: l('one transaction', 'одна транзакция') } },
    boxes: [
      { id: 'idem', col: 1, row: 1, t: l('Idempotency keys', 'Ключи идемпотентности'), s: l('key → stored result', 'ключ → сохранённый ответ'), kind: 'new', db: true },
      { id: 'prov', col: 1, row: 2, t: l('Payment provider', 'Платёжный провайдер'), s: l('timeout → ask status', 'таймаут → спросить статус'), kind: 'new' },
      { id: 'recon', col: 2, row: 3, t: l('Reconciliation', 'Сверка'), s: l('daily, alerts on gaps', 'ежедневно, алерт на расхождения'), kind: 'new' },
    ],
    edges: [
      { a: 'svc', b: 'idem', t: l('seen this key?', 'ключ уже был?'), dash: true, dx: -10, dy: -8 },
      { a: 'svc', b: 'prov', t: l('reference id', 'reference id'), dy: -8 },
      { a: 'prov', b: 'recon', dash: true },
      { a: 'db', b: 'recon', t: l('ledger vs statement', 'журнал против выписки'), dash: true, dx: 40, dy: 18 },
    ],
  },
  {
    id: 'auth',
    title: l('Authentication', 'Аутентификация'),
    when: l('There are users, sessions, roles, or a second factor.', 'Есть пользователи, сессии, роли или второй фактор.'),
    draw: l('An auth service issues a short-lived access token and a refresh token; the entry checks token signatures locally with public keys; sessions live in a table.', 'Сервис входа выдаёт короткий access-токен и refresh-токен; вход проверяет подпись токена локально по публичным ключам; сессии — в таблице.'),
    where: l('Beside the entry: login goes to the auth service, every other request is checked at the entry.', 'Рядом со входом: логин идёт в сервис входа, все остальные запросы проверяются на входе.'),
    price: l('A signed token cannot be revoked before it expires, so access tokens live minutes, refresh tokens rotate, and money actions ask for the second factor again.', 'Подписанный токен нельзя отозвать до истечения, поэтому access живёт минуты, refresh ротируется, а денежные действия снова спрашивают второй фактор.'),
    say: l('"Login goes to the auth service; it issues a ten-minute access token and a rotating refresh token. The gateway checks signatures with cached public keys, so no network call per request. Withdrawals need a step-up second factor."', '«Логин идёт в сервис входа: он выдаёт access на десять минут и refresh с ротацией. Шлюз проверяет подпись по закэшированным публичным ключам — без сетевого вызова на каждый запрос. Вывод денег требует повторного второго фактора».'),
    notes: [
      l('Public keys (JWKS) are cached; key rotation keeps two keys published for a while.', 'Публичные ключи (JWKS) кэшируются; при ротации какое-то время опубликованы два ключа.'),
      l('A refresh token used twice means theft: revoke the whole session.', 'Refresh-токен, использованный дважды, — признак кражи: отзываем всю сессию.'),
      l('Authorisation (what you may do) is checked in the service, default deny.', 'Авторизация (что вам можно) проверяется в сервисе, по умолчанию — запрет.'),
    ],
    links: ['reliability/security/', 'traffic/reverse-proxy-and-api-gateway/'],
    rename: { entry: { t: l('Entry / gateway', 'Вход / шлюз'), s: l('checks signatures locally', 'проверяет подпись локально') } },
    boxes: [
      { id: 'auth', col: 1, row: 0, t: l('Auth service', 'Сервис входа'), s: l('login, 2FA, refresh', 'логин, 2FA, refresh'), kind: 'new' },
      { id: 'sess', col: 2, row: 0, t: l('sessions', 'sessions'), s: l('refresh hashes, devices', 'хеши refresh, устройства'), kind: 'new', db: true },
    ],
    edges: [
      { a: 'client', b: 'auth', t: l('login', 'логин'), dy: -8 },
      { a: 'auth', b: 'sess' },
      { a: 'auth', b: 'entry', t: l('public keys', 'публичные ключи'), dash: true, dx: 18, dy: 8 },
    ],
  },
  {
    id: 'limits',
    title: l('Rate limits', 'Лимиты запросов'),
    when: l('A client, a bot or a partner could take all the capacity; abuse or brute force is possible.', 'Один клиент, бот или партнёр может съесть всю мощность; возможны злоупотребления и перебор паролей.'),
    draw: l('Token buckets per user, key and IP at the entry, with counters in Redis; over the limit the answer is 429 with Retry-After.', 'Ведро токенов на пользователя, ключ и IP на входе, счётчики в Redis; сверх лимита ответ — 429 с Retry-After.'),
    where: l('At the entry, before any service is reached.', 'На входе, до того как запрос дойдёт до сервисов.'),
    price: l('A shared counter is one more dependency. Decide in advance what happens if it is down: let traffic through, or refuse.', 'Общий счётчик — ещё одна зависимость. Заранее решите, что будет, если он упал: пропускать трафик или отказывать.'),
    say: l('"Limits sit at the gateway: a token bucket per user and per API key in Redis, 429 with Retry-After. If Redis is down we fail open for reads and closed for money."', '«Лимиты на шлюзе: ведро токенов на пользователя и на API-ключ в Redis, 429 с Retry-After. Если Redis упал — чтение пропускаем, деньги закрываем».'),
    notes: [
      l('Coarse limits at the edge (IP, account), precise ones in the service (per operation).', 'Грубые лимиты на краю (IP, аккаунт), точные — в сервисе (на операцию).'),
      l('Login needs its own stricter limit and a captcha on spikes.', 'Логину нужен свой более строгий лимит и капча при всплеске.'),
      l('Return remaining quota in headers so good clients can slow down.', 'Возвращайте остаток квоты в заголовках, чтобы добросовестные клиенты могли замедлиться.'),
    ],
    links: ['reliability/rate-limiting/', 'traffic/reverse-proxy-and-api-gateway/'],
    boxes: [{ id: 'lim', col: 1, row: 1, t: l('Limiter', 'Лимитер'), s: l('token buckets in Redis', 'вёдра токенов в Redis'), kind: 'new' }],
    edges: [{ a: 'entry', b: 'lim', t: l('over → 429', 'сверх → 429'), dy: -8 }],
  },
  {
    id: 'cdn',
    title: l('CDN and file storage', 'CDN и хранилище файлов'),
    when: l('Heavy content: images, video, downloads, static files; users far from your servers.', 'Тяжёлый контент: картинки, видео, файлы, статика; пользователи далеко от серверов.'),
    draw: l('Files in object storage; a CDN serves them near users; uploads go straight to storage with a signed URL; processing runs from a queue.', 'Файлы — в объектном хранилище; CDN отдаёт их рядом с пользователем; загрузка идёт прямо в хранилище по подписанной ссылке; обработка — через очередь.'),
    where: l('Next to the client: the CDN talks to storage, not to your services.', 'Рядом с клиентом: CDN ходит в хранилище, а не в ваши сервисы.'),
    price: l('Cached copies live at the edge until they expire or are purged, so changed files get new names (versioned URLs) instead of being overwritten.', 'Копии на краю сети живут, пока не истекут или их не сбросят, поэтому изменённые файлы получают новые имена (версии в URL), а не перезаписываются.'),
    say: l('"Bytes never pass through the service: the client uploads to object storage with a signed URL, and the CDN serves from there. The database keeps only metadata."', '«Байты не идут через сервис: клиент загружает в объектное хранилище по подписанной ссылке, а CDN отдаёт оттуда. В базе — только метаданные».'),
    notes: [
      l('A files table holds owner, size, status and the storage key.', 'Таблица files хранит владельца, размер, статус и ключ в хранилище.'),
      l('Signed URLs expire, so private files stay private behind the CDN.', 'Подписанные ссылки истекают, поэтому приватные файлы остаются приватными и за CDN.'),
      l('Thumbnails and transcoding are triggered by an "uploaded" event.', 'Миниатюры и перекодирование запускаются событием «загружено».'),
    ],
    links: ['traffic/cdn/', 'data/object-storage/'],
    boxes: [
      { id: 'cdn', col: 1, row: 0, t: l('CDN', 'CDN'), s: l('near the user', 'рядом с пользователем'), kind: 'new' },
      { id: 'obj', col: 1, row: 1, t: l('Object storage', 'Объектное хранилище'), s: l('S3: originals, versions', 'S3: оригиналы, версии'), kind: 'new', db: true },
      { id: 'proc', col: 2, row: 1, t: l('Processing', 'Обработка'), s: l('queue → workers', 'очередь → воркеры'), kind: 'new' },
    ],
    edges: [
      { a: 'client', b: 'cdn', t: l('download', 'скачать'), dy: -8 },
      { a: 'cdn', b: 'obj', t: l('origin', 'источник'), dx: 8 },
      { a: 'svc', b: 'obj', t: l('signed upload URL', 'ссылка на загрузку'), dash: true, dx: 36, dy: 6 },
      { a: 'obj', b: 'proc', t: l('uploaded', 'загружено'), dy: -8 },
    ],
  },
  {
    id: 'live',
    title: l('Live connections', 'Живые соединения'),
    when: l('The server must push data the moment it changes: chat, live prices, a driver on the map.', 'Сервер должен присылать данные в момент изменения: чат, живые цены, водитель на карте.'),
    draw: l('A WebSocket gateway holds the connections; services publish "new data for user X" to pub/sub; the gateway node holding X\'s socket pushes it. Offline users get a mobile push.', 'WebSocket-шлюз держит соединения; сервисы публикуют «новое для пользователя X» в pub/sub; узел шлюза, где открыт сокет X, отправляет ему. Офлайн-пользователи получают мобильный пуш.'),
    where: l('A separate gateway next to the API: long connections and short requests scale differently.', 'Отдельный шлюз рядом с API: долгие соединения и короткие запросы масштабируются по-разному.'),
    price: l('Pub/sub without storage loses messages for anyone offline, so the truth stays in the database and clients catch up by sequence number after reconnecting.', 'Pub/sub без хранения теряет сообщения для тех, кто офлайн, поэтому правда остаётся в базе, а клиент после переподключения догоняет по номеру.'),
    say: l('"Pub/sub is only the online signal; the message is already in the database with a sequence number. A client that missed it asks for everything after its last number."', '«Pub/sub — только сигнал для тех, кто онлайн; сообщение уже лежит в базе с номером. Клиент, который его пропустил, просит всё после своего последнего номера».'),
    notes: [
      l('Clients reconnect with jittered backoff, or a gateway restart becomes a stampede.', 'Клиенты переподключаются с джиттером, иначе перезапуск шлюза превращается в лавину.'),
      l('Order is per chat or per entity: the service assigns the sequence number.', 'Порядок — внутри чата или сущности: номер выдаёт сервис.'),
      l('Redis pub/sub is like radio (only listeners now hear it); Kafka is like a podcast (stored, read from any point).', 'Redis pub/sub — как радио (слышат только те, кто слушает сейчас); Kafka — как подкаст (хранится, читают с любого места).'),
    ],
    links: ['communication/api-styles/', 'ood/online-chat/', 'async/event-streaming/'],
    boxes: [
      { id: 'ws', col: 1, row: 1, t: l('WebSocket gateway', 'WebSocket-шлюз'), s: l('millions of sockets', 'миллионы сокетов'), kind: 'new' },
      { id: 'ps', col: 1, row: 2, t: l('Pub/sub (Redis)', 'Pub/sub (Redis)'), s: l('channel user:{id}', 'канал user:{id}'), kind: 'new' },
      { id: 'push', col: 2, row: 1, t: l('Mobile push', 'Мобильный пуш'), s: l('APNs, FCM if offline', 'APNs, FCM, если офлайн'), kind: 'new' },
    ],
    edges: [
      { a: 'client', b: 'ws', t: l('socket', 'сокет'), dx: 10, dy: -6 },
      { a: 'svc', b: 'ps', t: l('publish', 'publish'), dy: -8 },
      { a: 'ps', b: 'ws', t: l('subscribe', 'subscribe'), dash: true, dx: 6 },
      { a: 'ps', b: 'push', dash: true },
    ],
  },
  {
    id: 'events',
    title: l('Event stream and read models', 'Поток событий и витрины'),
    when: l('Several systems need the same events: search, feed, analytics, notifications.', 'Одни и те же события нужны нескольким системам: поиску, ленте, аналитике, уведомлениям.'),
    draw: l('Events go from the outbox into a log (Kafka); each consumer builds its own read model at its own pace.', 'События идут из outbox в журнал (Kafka); каждый получатель строит свою витрину в своём темпе.'),
    where: l('Below and to the right of the database: the log is the hub, read models hang off it.', 'Справа от базы: журнал — центр, витрины вокруг него.'),
    price: l('Read models lag behind and can be rebuilt; the truth stays in the database.', 'Витрины отстают и пересобираются; правда остаётся в базе.'),
    say: l('"Writes go to the database with an outbox; Kafka carries the events; search, feed and analytics each build their own view. They lag by seconds, and any of them can be rebuilt from the log."', '«Записи идут в базу с outbox; Kafka несёт события; поиск, лента и аналитика строят каждый свою витрину. Они отстают на секунды, и любую можно пересобрать из журнала».'),
    notes: [
      l('Partition by entity id to keep order per entity.', 'Партиции — по id сущности, чтобы сохранить порядок внутри сущности.'),
      l('Consumers store the last offset they processed and deduplicate.', 'Получатели хранят последнее обработанное смещение и дедуплицируют.'),
      l('Retention decides how far back you can replay.', 'Срок хранения определяет, насколько далеко назад можно перечитать.'),
    ],
    links: ['async/event-streaming/', 'data/denormalization-and-tuning/'],
    rename: { db: { t: l('Database', 'База'), s: l('+ outbox', '+ outbox') } },
    boxes: [
      { id: 'log', col: 1, row: 3, t: l('Event log (Kafka)', 'Журнал событий (Kafka)'), s: l('partitions by id', 'партиции по id'), kind: 'new' },
      { id: 'feed', col: 1, row: 2, t: l('Feed', 'Лента'), s: l('read model', 'витрина'), kind: 'new' },
      { id: 'search', col: 2, row: 2, t: l('Search index', 'Поиск'), s: l('read model', 'витрина'), kind: 'new' },
      { id: 'an', col: 2, row: 3, t: l('Analytics', 'Аналитика'), s: l('ClickHouse', 'ClickHouse'), kind: 'new' },
    ],
    edges: [
      { a: 'db', b: 'log', t: l('outbox', 'outbox'), dy: -8 },
      { a: 'log', b: 'feed' },
      { a: 'log', b: 'search' },
      { a: 'log', b: 'an' },
    ],
  },
  {
    id: 'indexes',
    title: l('Special indexes', 'Особые индексы'),
    when: l('Search is not by key: "near me", "by words", "by meaning".', 'Ищут не по ключу: «рядом со мной», «по словам», «по смыслу».'),
    draw: l('A geo index (H3 cells, Redis GEO), a search index (Elasticsearch) or a vector index (pgvector), filled from database changes.', 'Гео-индекс (ячейки H3, Redis GEO), поисковый индекс (Elasticsearch) или векторный (pgvector), который наполняется из изменений базы.'),
    where: l('Next to the database, as a read model the service queries.', 'Рядом с базой, как витрина, к которой ходит сервис.'),
    price: l('One more copy of the data to keep in sync; results may lag behind the database.', 'Ещё одна копия данных, которую надо синхронизировать; результаты могут отставать от базы.'),
    say: l('"Nearby drivers are a geo query, so I keep the last location of each driver in a geo index in memory, by H3 cell. The trip itself stays in the database."', '«Ближайшие водители — гео-запрос, поэтому последнюю точку каждого водителя держу в гео-индексе в памяти, по ячейкам H3. Сама поездка — в базе».'),
    notes: [
      l('Geo: search the cell and its ring of neighbours; widen the ring if too few.', 'Гео: ищем в ячейке и кольце соседей; мало кандидатов — расширяем кольцо.'),
      l('Full-text: tokenising, ranking, typos; the index is rebuilt from events.', 'Полнотекстовый: токены, ранжирование, опечатки; индекс пересобирается из событий.'),
      l('Vector: nearest neighbours by embedding, for "similar" and retrieval for LLMs.', 'Векторный: ближайшие соседи по эмбеддингу — для «похожего» и поиска контекста для LLM.'),
    ],
    links: ['data/nosql/', 'architecture/llm-applications/'],
    boxes: [
      { id: 'srch', col: 1, row: 1, t: l('Search index', 'Поисковый индекс'), s: l('Elasticsearch', 'Elasticsearch'), kind: 'new' },
      { id: 'geo', col: 1, row: 2, t: l('Geo index', 'Гео-индекс'), s: l('H3 cells, Redis GEO', 'ячейки H3, Redis GEO'), kind: 'new' },
      { id: 'vec', col: 1, row: 3, t: l('Vector index', 'Векторный индекс'), s: l('pgvector', 'pgvector'), kind: 'new' },
    ],
    edges: [
      { a: 'svc', b: 'srch', t: l('by words', 'по словам'), dx: 20, dy: -6 },
      { a: 'svc', b: 'geo', t: l('near me', 'рядом'), dy: -8 },
      { a: 'svc', b: 'vec', t: l('by meaning', 'по смыслу'), dx: 26, dy: 6 },
      { a: 'db', b: 'vec', t: l('changes', 'изменения'), dash: true, dy: -8 },
    ],
  },
  {
    id: 'monitoring',
    title: l('Monitoring', 'Мониторинг'),
    when: l('"How will you know it broke?" — in every design, usually near the end.', '«Как вы узнаете, что сломалось?» — в любом дизайне, обычно ближе к концу.'),
    draw: l('Metrics, logs and traces from every block into one collector; SLOs on the user\'s key paths; alerts with an owner and a runbook go to the on-call engineer.', 'Метрики, логи и трассы со всех блоков в один сборщик; SLO на ключевых путях пользователя; алерты с владельцем и ранбуком — дежурному.'),
    where: l('Dashed lines from every block to one collector on the side.', 'Пунктиры от каждого блока к одному сборщику сбоку.'),
    price: l('Noise: an alert nobody acts on trains people to ignore alerts. Alert on symptoms users feel, not on every cause.', 'Шум: алерт, на который никто не реагирует, приучает игнорировать алерты. Алерты — на симптомы, которые чувствует пользователь, а не на каждую причину.'),
    say: l('"Every block sends metrics, logs and traces to an OpenTelemetry collector. I set SLOs on the paths users feel, alert on error-budget burn, and every alert has an owner and a runbook."', '«Каждый блок шлёт метрики, логи и трассы в сборщик OpenTelemetry. SLO — на путях, которые чувствует пользователь, алерт — на быстрое сгорание бюджета ошибок, у каждого алерта есть владелец и ранбук».'),
    notes: [
      l('Example SLO: 99.9% of payouts succeed over 30 days; p99 login under 300 ms.', 'Пример SLO: 99,9% выводов успешны за 30 дней; p99 входа меньше 300 мс.'),
      l('One request id from the entry through every service ties logs and traces together.', 'Один request id от входа через все сервисы связывает логи и трассы.'),
      l('Synthetic checks catch an outage before users report it.', 'Синтетические проверки ловят сбой раньше, чем о нём сообщат пользователи.'),
    ],
    links: ['reliability/observability/', 'reference/availability-numbers/'],
    boxes: [
      { id: 'col', col: 1, row: 2, t: l('Collector', 'Сборщик'), s: l('OpenTelemetry', 'OpenTelemetry'), kind: 'new' },
      { id: 'slo', col: 2, row: 2, t: l('SLOs and alerts', 'SLO и алерты'), s: l('error budget burn', 'сгорание бюджета'), kind: 'new' },
      { id: 'oc', col: 2, row: 3, t: l('On-call', 'Дежурный'), s: l('owner + runbook', 'владелец + ранбук'), kind: 'new' },
    ],
    edges: [
      { a: 'entry', b: 'col', dash: true },
      { a: 'svc', b: 'col', dash: true },
      { a: 'db', b: 'col', dash: true },
      { a: 'col', b: 'slo' },
      { a: 'slo', b: 'oc', t: l('page', 'будит'), dx: 6 },
    ],
  },
  {
    id: 'provider',
    title: l('External provider', 'Внешний провайдер'),
    when: l('You depend on someone else\'s API: payments, SMS, KYC, maps, an LLM.', 'Вы зависите от чужого API: платежи, SMS, KYC, карты, LLM.'),
    draw: l('An adapter of your own with timeouts, limited retries with jitter and a circuit breaker; a webhook receiver that verifies, stores and acknowledges; polling as a safety net.', 'Свой адаптер с таймаутами, ограниченными повторами с джиттером и предохранителем; приёмник вебхуков, который проверяет, сохраняет и подтверждает; опрос статуса как страховка.'),
    where: l('Between your service and the provider, on the right edge of the board.', 'Между вашим сервисом и провайдером, у правого края доски.'),
    price: l('A timeout means "unknown", not "failed": retrying blindly can do the action twice.', 'Таймаут значит «неизвестно», а не «не прошло»: слепой повтор может выполнить действие дважды.'),
    say: l('"Calls go through our adapter: two-second timeout, a retry budget with jitter, a circuit breaker. If the provider does not answer, I ask for the status by our reference id instead of repeating. Webhooks are verified, stored raw and acknowledged at once."', '«Вызовы идут через наш адаптер: таймаут две секунды, бюджет повторов с джиттером, предохранитель. Если провайдер не ответил, спрашиваю статус по нашему reference id, а не повторяю. Вебхуки проверяем, сохраняем как есть и сразу подтверждаем».'),
    notes: [
      l('Pass your own id (reference, idempotency key) so a status query or retry is safe.', 'Передавайте свой id (reference, ключ идемпотентности), чтобы запрос статуса или повтор был безопасным.'),
      l('A second provider behind the same interface is the fallback; switch with a flag.', 'Второй провайдер за тем же интерфейсом — запасной; переключение флагом.'),
      l('Webhooks arrive late, twice or never: deduplicate and keep polling as a backstop.', 'Вебхуки приходят поздно, дважды или никогда: дедуплицируйте и оставьте опрос как страховку.'),
    ],
    links: ['reliability/resilience-patterns/', 'communication/rpc-and-rest/'],
    boxes: [
      { id: 'ad', col: 1, row: 2, t: l('Adapter', 'Адаптер'), s: l('timeout, retries, breaker', 'таймаут, повторы, предохранитель'), kind: 'new' },
      { id: 'pv', col: 2, row: 2, t: l('Provider', 'Провайдер'), s: l('someone else\'s API', 'чужой API'), kind: 'base' },
      { id: 'wh', col: 1, row: 1, t: l('Webhook receiver', 'Приём вебхуков'), s: l('verify, store, 200', 'проверить, сохранить, 200'), kind: 'new' },
    ],
    edges: [
      { a: 'svc', b: 'ad' },
      { a: 'ad', b: 'pv', t: l('reference id', 'reference id'), dy: -8 },
      { a: 'pv', b: 'wh', t: l('webhook', 'вебхук'), dash: true, dx: 8 },
      { a: 'wh', b: 'svc', dash: true },
    ],
  },
];
