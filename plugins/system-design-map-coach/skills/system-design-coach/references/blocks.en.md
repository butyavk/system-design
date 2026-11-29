# Building blocks: if this, draw that

<!-- Generated from the System Design Map site data by scripts/build-coach.mjs. Do not edit by hand. -->

Sixteen blocks. Each one: what calls for it, what to draw, where it goes on the board, its price, a sentence to say, and notes.

## The base design (`base`)

- **If:** Any task, first ten minutes.
- **Draw:** Client → entry → stateless service → database. One request, end to end.
- **Where:** Down the left side of the board, so every later block has room on the right.
- **Price:** Nothing yet. It is the yardstick every addition is measured against.
- **Say:** "This is the simplest design that works. I will add a block only when a number or a failure asks for it."
- **Notes:**
  - Walk one request through it out loud: what the client sends, what the service reads and writes, what comes back.
  - Keep the service stateless: sessions and files live elsewhere, so you can run any number of copies.
  - Do not erase it later. Draw additions next to it and say why each one appeared.
- **Read more:** [How to approach a system design interview](https://butyavk.github.io/system-design/start/interview-framework/) · [Scale a web app from 1 to millions of users](https://butyavk.github.io/system-design/practice/scaling-to-millions/)

## Cache (`cache`)

- **If:** The same data is read again and again; reads are 10× writes or more.
- **Draw:** A cache (Redis) beside the service; cache-aside: read the cache, on a miss read the database and put the value.
- **Where:** Next to the service, not in front of the database: the service decides what to cache.
- **Price:** Stale data. Balances and anything you decide on come from the database, not the cache.
- **Say:** "Reads are a hundred times writes, so I add a cache-aside cache with a TTL. The price is staleness of up to the TTL; writes delete the key."
- **Notes:**
  - TTL from seconds (prices, counters) to minutes (profiles, catalogue).
  - On write, delete the key rather than write the new value into it: this avoids most races between writers, and the TTL bounds the rest.
  - A cold or restarted cache sends every read to the database at once: coalesce requests for the same key and warm the hottest keys.
- **Read more:** [Caching layers](https://butyavk.github.io/system-design/caching/caching-layers/) · [Cache strategies](https://butyavk.github.io/system-design/caching/cache-strategies/)

## Scaling the service (`scale`)

- **If:** More requests than one copy can serve, or traffic jumps at known times.
- **Draw:** N copies of the service behind the entry, an autoscaler with health probes, and a connection pool in front of the database.
- **Where:** Mark "× N" on the service; the autoscaler beside it; the pool between the service and the database.
- **Price:** Database connections grow with every copy; scaling reacts in minutes, so a known peak needs capacity in advance.
- **Say:** "The service is stateless, so I run N copies and scale on load. A startup probe covers slow boots and readiness is separate from liveness, so a busy pod leaves rotation instead of being killed. A pooler keeps database connections flat."
- **Notes:**
  - Count connections: 12 services × 5 copies × pool 10 = 600; triple the copies and you pass a typical max_connections.
  - Scale on the signal that actually saturates (requests per second, queue age, event-loop lag), not only CPU.
  - Probes: startup for slow boot, readiness for "send me traffic", liveness only for "I am stuck".
- **Read more:** [Performance vs scalability](https://butyavk.github.io/system-design/fundamentals/performance-vs-scalability/) · [Load balancers](https://butyavk.github.io/system-design/traffic/load-balancers/) · [Relational databases](https://butyavk.github.io/system-design/data/relational-databases/)

## Read replicas (`replicas`)

- **If:** The database is busy with reads: history, reports, search pages.
- **Draw:** One or more replicas fed from the primary's log; heavy reads go there, writes stay on the primary.
- **Where:** Next to the database, with a dashed line "log copy" from the primary.
- **Price:** Replication lag: a user may not see what they just wrote. Money and "read after my own write" go to the primary.
- **Say:** "Reads dominate, so history and reports move to a replica. It lags by up to seconds, so balances and read-your-own-writes stay on the primary."
- **Notes:**
  - Replicas add read capacity, not write capacity.
  - Show the lag in the interface where it matters: "updated 5 s ago".
  - A replica is also the failover candidate; promoting it loses whatever had not replicated yet.
- **Read more:** [Replication](https://butyavk.github.io/system-design/data/replication/) · [Consistency patterns](https://butyavk.github.io/system-design/fundamentals/consistency-patterns/)

## Shards (`shards`)

- **If:** One database cannot hold the writes or the data, even after caching and replicas.
- **Draw:** Several databases, each owning a slice of keys; a router picks the shard from the key (user_id, chat_id).
- **Where:** Instead of the single database, with the shard key written next to the router.
- **Price:** Queries across shards, rebalancing and transactions between shards. It is the last resort.
- **Say:** "Writes outgrow one database, so I shard by user_id: everything a user touches lives on one shard. Cross-user queries go to a separate read model."
- **Notes:**
  - Choose the key so the common request touches one shard.
  - Hash ranges or consistent hashing make adding a shard move only part of the data.
  - Watch for hot keys: one celebrity can overload one shard.
- **Read more:** [Partitioning and sharding](https://butyavk.github.io/system-design/data/partitioning-and-sharding/) · [SQL or NoSQL](https://butyavk.github.io/system-design/data/sql-or-nosql/)

## Queue and workers (`queue`)

- **If:** The work is slow, can wait, or arrives in bursts: emails, video, reports, calls to partners.
- **Draw:** The service puts a job in a queue and answers at once; workers take jobs, retry, and park failures in a dead-letter queue.
- **Where:** To the right of the service, off the request path.
- **Price:** The result is asynchronous: the user sees a status, not the answer. Jobs may run twice, so workers must be idempotent.
- **Say:** "Encoding takes minutes, so the request only enqueues a job and returns a status. Workers scale with the queue age; a job that keeps failing goes to the DLQ with an alert."
- **Notes:**
  - Alert on the age of the oldest message, not only on queue depth.
  - Delivery is at least once: deduplicate by job or event id.
  - A full queue is back pressure: slow producers down or reject new work.
- **Read more:** [Message queues and back pressure](https://butyavk.github.io/system-design/async/queues-and-back-pressure/) · [Resilience patterns](https://butyavk.github.io/system-design/reliability/resilience-patterns/)

## Outbox (`outbox`)

- **If:** You write to the database and must also tell other systems, without losing or inventing events.
- **Draw:** An outbox table in the same database: the row and its event are written in one transaction; a relay publishes new outbox rows to the broker.
- **Where:** Inside the database box, with a relay and a broker to its right.
- **Price:** Delivery is at least once and slightly delayed, so consumers deduplicate by event id.
- **Say:** "I write the order and its event in one transaction to an outbox table, and a relay publishes it. Without it a crash between the commit and the publish loses the event."
- **Notes:**
  - The relay can poll the table or read the database log (change data capture).
  - Order per entity is kept if the broker partitions by entity id.
  - The alternative, publish then write, can announce something that never committed.
- **Read more:** [Event streaming and logs](https://butyavk.github.io/system-design/async/event-streaming/) · [Message queues and back pressure](https://butyavk.github.io/system-design/async/queues-and-back-pressure/)

## Money (`money`)

- **If:** The system moves money, points or anything that must add up.
- **Draw:** An idempotency key on every money request, a double-entry ledger with balances in one transaction, a conditional debit, and a daily reconciliation with the provider.
- **Where:** Inside the database (ledger, balances); the key in front of the service; reconciliation off to the side.
- **Price:** Every operation is a state machine with statuses, and nothing is edited: mistakes are fixed by reversing entries.
- **Say:** "Each payment carries an idempotency key; entries and the balance change in one transaction with a conditional debit; a timeout means unknown, so I ask the provider for the status instead of retrying blindly; every day I reconcile."
- **Notes:**
  - Conditional debit: UPDATE balances SET amount = amount - x WHERE amount >= x. Zero rows updated means not enough money.
  - Each operation's entries sum to zero; the balance equals the sum of its entries.
  - Never decide on money from a cache or a replica.
- **Read more:** [Resilience patterns](https://butyavk.github.io/system-design/reliability/resilience-patterns/) · [Design a personal finance tracker (Mint.com)](https://butyavk.github.io/system-design/practice/personal-finance-mint/)

## Authentication (`auth`)

- **If:** There are users, sessions, roles, or a second factor.
- **Draw:** An auth service issues a short-lived access token and a refresh token; the entry checks token signatures locally with public keys; sessions live in a table.
- **Where:** Beside the entry: login goes to the auth service, every other request is checked at the entry.
- **Price:** A signed token cannot be revoked before it expires, so access tokens live minutes, refresh tokens rotate, and money actions ask for the second factor again.
- **Say:** "Login goes to the auth service; it issues a ten-minute access token and a rotating refresh token. The gateway checks signatures with cached public keys, so no network call per request. Withdrawals need a step-up second factor."
- **Notes:**
  - Public keys (JWKS) are cached; key rotation keeps two keys published for a while.
  - A refresh token used twice means theft: revoke the whole session.
  - Authorisation (what you may do) is checked in the service, default deny.
- **Read more:** [Security](https://butyavk.github.io/system-design/reliability/security/) · [Reverse proxy and API gateway](https://butyavk.github.io/system-design/traffic/reverse-proxy-and-api-gateway/)

## Rate limits (`limits`)

- **If:** A client, a bot or a partner could take all the capacity; abuse or brute force is possible.
- **Draw:** Token buckets per user, key and IP at the entry, with counters in Redis; over the limit the answer is 429 with Retry-After.
- **Where:** At the entry, before any service is reached.
- **Price:** A shared counter is one more dependency. Decide in advance what happens if it is down: let traffic through, or refuse.
- **Say:** "Limits sit at the gateway: a token bucket per user and per API key in Redis, 429 with Retry-After. If Redis is down we fail open for reads and closed for money."
- **Notes:**
  - Coarse limits at the edge (IP, account), precise ones in the service (per operation).
  - Login needs its own stricter limit and a captcha on spikes.
  - Return remaining quota in headers so good clients can slow down.
- **Read more:** [Rate limiting](https://butyavk.github.io/system-design/reliability/rate-limiting/) · [Reverse proxy and API gateway](https://butyavk.github.io/system-design/traffic/reverse-proxy-and-api-gateway/)

## CDN and file storage (`cdn`)

- **If:** Heavy content: images, video, downloads, static files; users far from your servers.
- **Draw:** Files in object storage; a CDN serves them near users; uploads go straight to storage with a signed URL; processing runs from a queue.
- **Where:** Next to the client: the CDN talks to storage, not to your services.
- **Price:** Cached copies live at the edge until they expire or are purged, so changed files get new names (versioned URLs) instead of being overwritten.
- **Say:** "Bytes never pass through the service: the client uploads to object storage with a signed URL, and the CDN serves from there. The database keeps only metadata."
- **Notes:**
  - A files table holds owner, size, status and the storage key.
  - Signed URLs expire, so private files stay private behind the CDN.
  - Thumbnails and transcoding are triggered by an "uploaded" event.
- **Read more:** [Content delivery networks (CDN)](https://butyavk.github.io/system-design/traffic/cdn/) · [Object storage](https://butyavk.github.io/system-design/data/object-storage/)

## Live connections (`live`)

- **If:** The server must push data the moment it changes: chat, live prices, a driver on the map.
- **Draw:** A WebSocket gateway holds the connections; services publish "new data for user X" to pub/sub; the gateway node holding X's socket pushes it. Offline users get a mobile push.
- **Where:** A separate gateway next to the API: long connections and short requests scale differently.
- **Price:** Pub/sub without storage loses messages for anyone offline, so the truth stays in the database and clients catch up by sequence number after reconnecting.
- **Say:** "Pub/sub is only the online signal; the message is already in the database with a sequence number. A client that missed it asks for everything after its last number."
- **Notes:**
  - Clients reconnect with jittered backoff, or a gateway restart becomes a stampede.
  - Order is per chat or per entity: the service assigns the sequence number.
  - Redis pub/sub is like radio (only listeners now hear it); Kafka is like a podcast (stored, read from any point).
- **Read more:** [API styles beyond REST](https://butyavk.github.io/system-design/communication/api-styles/) · [Design an online chat](https://butyavk.github.io/system-design/ood/online-chat/) · [Event streaming and logs](https://butyavk.github.io/system-design/async/event-streaming/)

## Event stream and read models (`events`)

- **If:** Several systems need the same events: search, feed, analytics, notifications.
- **Draw:** Events go from the outbox into a log (Kafka); each consumer builds its own read model at its own pace.
- **Where:** Below and to the right of the database: the log is the hub, read models hang off it.
- **Price:** Read models lag behind and can be rebuilt; the truth stays in the database.
- **Say:** "Writes go to the database with an outbox; Kafka carries the events; search, feed and analytics each build their own view. They lag by seconds, and any of them can be rebuilt from the log."
- **Notes:**
  - Partition by entity id to keep order per entity.
  - Consumers store the last offset they processed and deduplicate.
  - Retention decides how far back you can replay.
- **Read more:** [Event streaming and logs](https://butyavk.github.io/system-design/async/event-streaming/) · [Denormalisation and SQL tuning](https://butyavk.github.io/system-design/data/denormalization-and-tuning/)

## Special indexes (`indexes`)

- **If:** Search is not by key: "near me", "by words", "by meaning".
- **Draw:** A geo index (H3 cells, Redis GEO), a search index (Elasticsearch) or a vector index (pgvector), filled from database changes.
- **Where:** Next to the database, as a read model the service queries.
- **Price:** One more copy of the data to keep in sync; results may lag behind the database.
- **Say:** "Nearby drivers are a geo query, so I keep the last location of each driver in a geo index in memory, by H3 cell. The trip itself stays in the database."
- **Notes:**
  - Geo: search the cell and its ring of neighbours; widen the ring if too few.
  - Full-text: tokenising, ranking, typos; the index is rebuilt from events.
  - Vector: nearest neighbours by embedding, for "similar" and retrieval for LLMs.
- **Read more:** [NoSQL databases](https://butyavk.github.io/system-design/data/nosql/) · [LLM-powered systems](https://butyavk.github.io/system-design/architecture/llm-applications/)

## Monitoring (`monitoring`)

- **If:** "How will you know it broke?" — in every design, usually near the end.
- **Draw:** Metrics, logs and traces from every block into one collector; SLOs on the user's key paths; alerts with an owner and a runbook go to the on-call engineer.
- **Where:** Dashed lines from every block to one collector on the side.
- **Price:** Noise: an alert nobody acts on trains people to ignore alerts. Alert on symptoms users feel, not on every cause.
- **Say:** "Every block sends metrics, logs and traces to an OpenTelemetry collector. I set SLOs on the paths users feel, alert on error-budget burn, and every alert has an owner and a runbook."
- **Notes:**
  - Example SLO: 99.9% of payouts succeed over 30 days; p99 login under 300 ms.
  - One request id from the entry through every service ties logs and traces together.
  - Synthetic checks catch an outage before users report it.
- **Read more:** [Observability](https://butyavk.github.io/system-design/reliability/observability/) · [Availability numbers](https://butyavk.github.io/system-design/reference/availability-numbers/)

## External provider (`provider`)

- **If:** You depend on someone else's API: payments, SMS, KYC, maps, an LLM.
- **Draw:** An adapter of your own with timeouts, limited retries with jitter and a circuit breaker; a webhook receiver that verifies, stores and acknowledges; polling as a safety net.
- **Where:** Between your service and the provider, on the right edge of the board.
- **Price:** A timeout means "unknown", not "failed": retrying blindly can do the action twice.
- **Say:** "Calls go through our adapter: two-second timeout, a retry budget with jitter, a circuit breaker. If the provider does not answer, I ask for the status by our reference id instead of repeating. Webhooks are verified, stored raw and acknowledged at once."
- **Notes:**
  - Pass your own id (reference, idempotency key) so a status query or retry is safe.
  - A second provider behind the same interface is the fallback; switch with a flag.
  - Webhooks arrive late, twice or never: deduplicate and keep polling as a backstop.
- **Read more:** [Resilience patterns](https://butyavk.github.io/system-design/reliability/resilience-patterns/) · [RPC and REST](https://butyavk.github.io/system-design/communication/rpc-and-rest/)
