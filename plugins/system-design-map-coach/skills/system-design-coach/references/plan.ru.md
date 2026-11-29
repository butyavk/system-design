# План подготовки

<!-- Сгенерировано из данных сайта «Карта системного дизайна» скриптом scripts/build-coach.mjs. Не править вручную. -->

Три срока и этапы плана. Шаг входит в сроки, перечисленные после него.

- **short** — Короткий, 1–2 недели (7–14 дней). Обзор основных тем. Решить несколько задач от начала до конца.
- **medium** — Средний, 3–6 недель (21–42 дней). Обзор и немного глубины. Решить много задач.
- **long** — Длинный, 2–3 месяца (60–90 дней). Все темы и настоящая глубина. Решить большинство задач.

## Сориентироваться

- Цель (short): Понять формат собеседования и выучить цифры, которые пригодятся в каждом ответе.
- Цель (medium): Понять формат, затем тренировать оценки, пока они не будут занимать две-три минуты.
- Цель (long): Понять формат и превратить оценки в привычку при чтении всех остальных страниц.

1. `intro` Узнать, как устроен этот курс и что проверяют на собеседовании по дизайну — [Введение](https://butyavk.github.io/system-design/ru/start/introduction/) · short, medium, long
1. `framework` Освоить пошаговую схему ответа на задачу по дизайну — [Как проходить собеседование по системному дизайну](https://butyavk.github.io/system-design/ru/start/interview-framework/) · short, medium, long
1. `blocks` Разобрать кирпичики: что требует каждый и чем за него платим — [Кирпичики: если так — рисую это](https://butyavk.github.io/system-design/ru/start/building-blocks/) · short, medium, long
1. `latency` Запомнить задержки (порядки величин, а не точные цифры) — [Задержки, которые должен знать каждый программист](https://butyavk.github.io/system-design/ru/reference/latency-numbers/) · short, medium, long
1. `estimation` Решить оба примера прикидочного расчёта вручную — [Прикидочный расчёт](https://butyavk.github.io/system-design/ru/start/estimation/) · short, medium, long
1. `powers` Выучить ключевые степени двойки и разницу между КиБ и КБ — [Степени двойки](https://butyavk.github.io/system-design/ru/reference/powers-of-two/) · medium, long
1. `nines` Знать, сколько простоя в месяц допускают три, четыре и пять девяток — [Доступность в цифрах](https://butyavk.github.io/system-design/ru/reference/availability-numbers/) · medium, long

## Основы и компромиссы

- Цель (short): Уметь объяснить каждую идею в двух предложениях и с примером.
- Цель (medium): Объяснить каждую идею и назвать компромисс, к которому она вынуждает.
- Цель (long): Объяснить, аргументировать обе стороны и связать каждую идею с реальной системой.

1. `perf-scal` Производительность и масштабируемость — [Производительность и масштабируемость](https://butyavk.github.io/system-design/ru/fundamentals/performance-vs-scalability/) · short, medium, long
1. `lat-thr` Задержка и пропускная способность — [Задержка и пропускная способность](https://butyavk.github.io/system-design/ru/fundamentals/latency-vs-throughput/) · short, medium, long
1. `cap` Теорема CAP и PACELC — [Теорема CAP и PACELC](https://butyavk.github.io/system-design/ru/fundamentals/cap-theorem/) · short, medium, long
1. `consistency` Модели согласованности — [Модели согласованности](https://butyavk.github.io/system-design/ru/fundamentals/consistency-patterns/) · short, medium, long
1. `availability` Паттерны доступности: переключение на резерв и репликация — [Паттерны доступности](https://butyavk.github.io/system-design/ru/fundamentals/availability-patterns/) · short, medium, long
1. `consensus` Консенсус, аренды (leases) и токены изоляции (fencing tokens) — [Консенсус и координация](https://butyavk.github.io/system-design/ru/fundamentals/consensus-and-coordination/) · medium, long

## Строительные блоки

- Цель (short): Знать, зачем нужен каждый блок и когда его применять.
- Цель (medium): Знать, когда применять каждый блок, как он отказывает и чем его заменить.
- Цель (long): Спуститься на уровень ниже: внутреннее устройство, пределы и материалы из раздела «Что почитать».

1. `dns` DNS — [Система доменных имён (DNS)](https://butyavk.github.io/system-design/ru/traffic/dns/) · medium, long
1. `cdn` Сети доставки контента (CDN) — [Сети доставки контента (CDN)](https://butyavk.github.io/system-design/ru/traffic/cdn/) · short, medium, long
1. `lb` Балансировщики нагрузки — [Балансировщики нагрузки](https://butyavk.github.io/system-design/ru/traffic/load-balancers/) · short, medium, long
1. `proxy` Обратные прокси и API-шлюзы — [Обратный прокси и API-шлюз](https://butyavk.github.io/system-design/ru/traffic/reverse-proxy-and-api-gateway/) · medium, long
1. `micro` Монолиты и микросервисы — [Монолит, модульный монолит и микросервисы](https://butyavk.github.io/system-design/ru/architecture/monolith-and-microservices/) · short, medium, long
1. `mesh` Обнаружение сервисов и service mesh — [Обнаружение сервисов и service mesh](https://butyavk.github.io/system-design/ru/architecture/service-discovery-and-mesh/) · long
1. `llm` Системы на базе LLM — [Системы на базе LLM](https://butyavk.github.io/system-design/ru/architecture/llm-applications/) · long
1. `rdbms` Реляционные базы данных — [Реляционные базы данных](https://butyavk.github.io/system-design/ru/data/relational-databases/) · short, medium, long
1. `replication` Репликация — [Репликация](https://butyavk.github.io/system-design/ru/data/replication/) · short, medium, long
1. `sharding` Партиционирование и шардирование — [Партиционирование и шардирование](https://butyavk.github.io/system-design/ru/data/partitioning-and-sharding/) · short, medium, long
1. `denorm` Денормализация и настройка SQL — [Денормализация и оптимизация SQL](https://butyavk.github.io/system-design/ru/data/denormalization-and-tuning/) · medium, long
1. `nosql` Семейства NoSQL — [NoSQL-базы данных](https://butyavk.github.io/system-design/ru/data/nosql/) · short, medium, long
1. `sql-nosql` Выбор между SQL и NoSQL — [SQL или NoSQL](https://butyavk.github.io/system-design/ru/data/sql-or-nosql/) · short, medium, long
1. `objstore` Объектное хранилище — [Объектное хранилище](https://butyavk.github.io/system-design/ru/data/object-storage/) · medium, long
1. `cache-layers` Где кэшировать — [Уровни кэширования](https://butyavk.github.io/system-design/ru/caching/caching-layers/) · short, medium, long
1. `cache-strat` Стратегии обновления кэша — [Стратегии кэширования](https://butyavk.github.io/system-design/ru/caching/cache-strategies/) · short, medium, long
1. `queues` Очереди и обратное давление — [Очереди сообщений и обратное давление](https://butyavk.github.io/system-design/ru/async/queues-and-back-pressure/) · short, medium, long
1. `streams` Потоки событий (журналы в духе Kafka) — [Потоковая передача событий и журналы](https://butyavk.github.io/system-design/ru/async/event-streaming/) · medium, long
1. `http` HTTP/1.1, HTTP/2 и HTTP/3 — [HTTP](https://butyavk.github.io/system-design/ru/communication/http/) · medium, long
1. `tcp` TCP и UDP — [TCP и UDP](https://butyavk.github.io/system-design/ru/communication/tcp-and-udp/) · long
1. `rpc` RPC и REST — [RPC и REST](https://butyavk.github.io/system-design/ru/communication/rpc-and-rest/) · short, medium, long
1. `api` Стили API: GraphQL, SSE, WebSocket, вебхуки — [Стили API помимо REST](https://butyavk.github.io/system-design/ru/communication/api-styles/) · medium, long
1. `ratelimit` Ограничение частоты запросов — [Ограничение частоты запросов](https://butyavk.github.io/system-design/ru/reliability/rate-limiting/) · medium, long
1. `resilience` Тайм-ауты, повторы, предохранители — [Паттерны устойчивости](https://butyavk.github.io/system-design/ru/reliability/resilience-patterns/) · medium, long
1. `observability` Наблюдаемость и SLO — [Наблюдаемость](https://butyavk.github.io/system-design/ru/reliability/observability/) · long
1. `security` Основы безопасности — [Безопасность](https://butyavk.github.io/system-design/ru/reliability/security/) · medium, long

## Решать задачи по системному дизайну

- Цель (short): Решить несколько: каждую сначала 45 минут самостоятельно, потом читать решение.
- Цель (medium): Решить много. Через неделю повторно решить ту, что далась тяжелее всего.
- Цель (long): Решить большинство, вслух, и сравнить свой дизайн с решением шаг за шагом.

1. `p-url` Спроектировать сокращатель ссылок / Pastebin — [Проектируем Pastebin или сокращатель ссылок](https://butyavk.github.io/system-design/ru/practice/url-shortener-pastebin/) · short, medium, long
1. `p-twitter` Спроектировать ленту и поиск Twitter — [Проектируем ленту и поиск Twitter](https://butyavk.github.io/system-design/ru/practice/twitter-timeline/) · short, medium, long
1. `p-scale` Масштабировать систему от одного пользователя до миллионов — [Масштабирование веб-приложения от 1 до миллионов пользователей](https://butyavk.github.io/system-design/ru/practice/scaling-to-millions/) · short, medium, long
1. `p-crawler` Спроектировать поискового робота — [Проектируем веб-краулер](https://butyavk.github.io/system-design/ru/practice/web-crawler/) · medium, long
1. `p-cache` Спроектировать кэш поисковых запросов — [Проектируем key-value-кэш для поисковой системы](https://butyavk.github.io/system-design/ru/practice/search-query-cache/) · medium, long
1. `p-graph` Спроектировать структуры данных социального графа — [Проектируем структуры данных для социального графа](https://butyavk.github.io/system-design/ru/practice/social-graph/) · medium, long
1. `p-rank` Спроектировать рейтинг продаж по категориям — [Рейтинг продаж по категориям (Amazon)](https://butyavk.github.io/system-design/ru/practice/sales-rank/) · long
1. `p-mint` Спроектировать сервис личных финансов — [Проектируем трекер личных финансов (Mint.com)](https://butyavk.github.io/system-design/ru/practice/personal-finance-mint/) · long
1. `p-sandbox` Собирать, ломать и объяснять дизайны в песочнице, пока раунды не пойдут без ошибок — [Песочница](https://butyavk.github.io/system-design/ru/practice/sandbox/) · short, medium, long
1. `p-more` Выбрать дополнительные задачи из списка и решить их на время — [Ещё вопросы для практики](https://butyavk.github.io/system-design/ru/practice/more-questions/) · medium, long

## Решать задачи на ООП-дизайн

- Цель (short): Решить несколько: классы, связи и один-два ключевых метода.
- Цель (medium): Решить много, написав настоящий код ключевых методов.
- Цель (long): Решить большинство и для каждой обсудить расширяемость и конкурентный доступ.

1. `o-lru` LRU-кэш — [Проектируем LRU-кэш](https://butyavk.github.io/system-design/ru/ood/lru-cache/) · short, medium, long
1. `o-parking` Парковка — [Проектируем парковку](https://butyavk.github.io/system-design/ru/ood/parking-lot/) · short, medium, long
1. `o-hashmap` Хеш-таблица — [Проектируем хеш-таблицу](https://butyavk.github.io/system-design/ru/ood/hash-map/) · medium, long
1. `o-callcenter` Колл-центр — [Проектируем колл-центр](https://butyavk.github.io/system-design/ru/ood/call-center/) · medium, long
1. `o-cards` Колода карт — [Проектируем колоду карт](https://butyavk.github.io/system-design/ru/ood/deck-of-cards/) · long
1. `o-chat` Онлайн-чат — [Проектируем онлайн-чат](https://butyavk.github.io/system-design/ru/ood/online-chat/) · long

## Учиться на реальных системах

- Цель (short): Почитать о компаниях, в которые вы идёте на собеседование.
- Цель (medium): Почитать о целевых компаниях и нескольких известных архитектурах.
- Цель (long): Добавить классические статьи: они объясняют, почему современные системы устроены именно так.

1. `r-blogs` Прочитать 2–3 статьи из инженерных блогов целевых компаний — [Инженерные блоги](https://butyavk.github.io/system-design/ru/real-world/engineering-blogs/) · short, medium, long
1. `r-arch` Разобрать несколько реальных архитектур — [Как это устроено у компаний](https://butyavk.github.io/system-design/ru/real-world/company-architectures/) · short, medium, long
1. `r-papers` Прочитать 3–4 основополагающие статьи (Dynamo, Bigtable, Spanner…) — [Ключевые статьи и системы](https://butyavk.github.io/system-design/ru/real-world/foundational-papers/) · long
1. `flashcards` Повторять ключевые факты по карточкам (несколько минут в день) — [Карточки для повторения](https://butyavk.github.io/system-design/ru/reference/flashcards/) · short, medium, long
1. `r-mock` Провести пробное собеседование на время, вслух — с другом или на диктофон — [Как проходить собеседование по системному дизайну](https://butyavk.github.io/system-design/ru/start/interview-framework/) · short, medium, long
