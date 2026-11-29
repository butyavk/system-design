# Study plan

<!-- Generated from the System Design Map site data by scripts/build-coach.mjs. Do not edit by hand. -->

Three timelines and the phases of the plan. A step belongs to the timelines listed after it.

- **short** — Short, 1–2 weeks (7–14 days). Breadth across the core topics. Solve a few questions end to end.
- **medium** — Medium, 3–6 weeks (21–42 days). Breadth plus some depth. Solve many questions.
- **long** — Long, 2–3 months (60–90 days). Every topic, with real depth. Solve most questions.

## Get oriented

- Aim (short): Learn the interview format and the numbers you will use in every answer.
- Aim (medium): Learn the format, then practise estimates until they take two or three minutes.
- Aim (long): Learn the format and make estimation a habit you use while reading every other page.

1. `intro` Read how this guide is organised and what a design interview tests — [Introduction](https://butyavk.github.io/system-design/start/introduction/) · short, medium, long
1. `framework` Learn the step-by-step framework for answering a design question — [How to approach a system design interview](https://butyavk.github.io/system-design/start/interview-framework/) · short, medium, long
1. `blocks` Learn the building blocks: what calls for each one and what it costs — [Building blocks: if this, draw that](https://butyavk.github.io/system-design/start/building-blocks/) · short, medium, long
1. `latency` Memorise the latency numbers (orders of magnitude, not digits) — [Latency numbers every programmer should know](https://butyavk.github.io/system-design/reference/latency-numbers/) · short, medium, long
1. `estimation` Work through both estimation examples by hand — [Back-of-the-envelope estimation](https://butyavk.github.io/system-design/start/estimation/) · short, medium, long
1. `powers` Learn the key powers of two and KiB vs KB — [Powers of two](https://butyavk.github.io/system-design/reference/powers-of-two/) · medium, long
1. `nines` Know what three, four and five nines allow per month — [Availability numbers](https://butyavk.github.io/system-design/reference/availability-numbers/) · medium, long

## Fundamentals and trade-offs

- Aim (short): Be able to explain each idea in two sentences with an example.
- Aim (medium): Explain each idea and name the trade-off it forces.
- Aim (long): Explain, argue both sides, and connect each idea to a real system.

1. `perf-scal` Performance vs scalability — [Performance vs scalability](https://butyavk.github.io/system-design/fundamentals/performance-vs-scalability/) · short, medium, long
1. `lat-thr` Latency vs throughput — [Latency vs throughput](https://butyavk.github.io/system-design/fundamentals/latency-vs-throughput/) · short, medium, long
1. `cap` CAP theorem and PACELC — [CAP theorem and PACELC](https://butyavk.github.io/system-design/fundamentals/cap-theorem/) · short, medium, long
1. `consistency` Consistency patterns — [Consistency patterns](https://butyavk.github.io/system-design/fundamentals/consistency-patterns/) · short, medium, long
1. `availability` Availability patterns: failover and replication — [Availability patterns](https://butyavk.github.io/system-design/fundamentals/availability-patterns/) · short, medium, long
1. `consensus` Consensus, leases and fencing tokens — [Consensus and coordination](https://butyavk.github.io/system-design/fundamentals/consensus-and-coordination/) · medium, long

## Building blocks

- Aim (short): Know what each block is for and when to reach for it.
- Aim (medium): Know when to use each block, its failure modes and its main alternatives.
- Aim (long): Go one level down: internals, limits, and the further reading on each page.

1. `dns` DNS — [Domain Name System (DNS)](https://butyavk.github.io/system-design/traffic/dns/) · medium, long
1. `cdn` Content delivery networks — [Content delivery networks (CDN)](https://butyavk.github.io/system-design/traffic/cdn/) · short, medium, long
1. `lb` Load balancers — [Load balancers](https://butyavk.github.io/system-design/traffic/load-balancers/) · short, medium, long
1. `proxy` Reverse proxies and API gateways — [Reverse proxy and API gateway](https://butyavk.github.io/system-design/traffic/reverse-proxy-and-api-gateway/) · medium, long
1. `micro` Monoliths and microservices — [Monolith, modular monolith and microservices](https://butyavk.github.io/system-design/architecture/monolith-and-microservices/) · short, medium, long
1. `mesh` Service discovery and service mesh — [Service discovery and service mesh](https://butyavk.github.io/system-design/architecture/service-discovery-and-mesh/) · long
1. `llm` LLM-powered systems — [LLM-powered systems](https://butyavk.github.io/system-design/architecture/llm-applications/) · long
1. `rdbms` Relational databases — [Relational databases](https://butyavk.github.io/system-design/data/relational-databases/) · short, medium, long
1. `replication` Replication — [Replication](https://butyavk.github.io/system-design/data/replication/) · short, medium, long
1. `sharding` Partitioning and sharding — [Partitioning and sharding](https://butyavk.github.io/system-design/data/partitioning-and-sharding/) · short, medium, long
1. `denorm` Denormalisation and SQL tuning — [Denormalisation and SQL tuning](https://butyavk.github.io/system-design/data/denormalization-and-tuning/) · medium, long
1. `nosql` NoSQL families — [NoSQL databases](https://butyavk.github.io/system-design/data/nosql/) · short, medium, long
1. `sql-nosql` Choosing SQL or NoSQL — [SQL or NoSQL](https://butyavk.github.io/system-design/data/sql-or-nosql/) · short, medium, long
1. `objstore` Object storage — [Object storage](https://butyavk.github.io/system-design/data/object-storage/) · medium, long
1. `cache-layers` Where to cache — [Caching layers](https://butyavk.github.io/system-design/caching/caching-layers/) · short, medium, long
1. `cache-strat` Cache update strategies — [Cache strategies](https://butyavk.github.io/system-design/caching/cache-strategies/) · short, medium, long
1. `queues` Queues and back pressure — [Message queues and back pressure](https://butyavk.github.io/system-design/async/queues-and-back-pressure/) · short, medium, long
1. `streams` Event streaming (Kafka-style logs) — [Event streaming and logs](https://butyavk.github.io/system-design/async/event-streaming/) · medium, long
1. `http` HTTP/1.1, HTTP/2 and HTTP/3 — [HTTP](https://butyavk.github.io/system-design/communication/http/) · medium, long
1. `tcp` TCP and UDP — [TCP and UDP](https://butyavk.github.io/system-design/communication/tcp-and-udp/) · long
1. `rpc` RPC and REST — [RPC and REST](https://butyavk.github.io/system-design/communication/rpc-and-rest/) · short, medium, long
1. `api` API styles: GraphQL, SSE, WebSockets, webhooks — [API styles beyond REST](https://butyavk.github.io/system-design/communication/api-styles/) · medium, long
1. `ratelimit` Rate limiting — [Rate limiting](https://butyavk.github.io/system-design/reliability/rate-limiting/) · medium, long
1. `resilience` Timeouts, retries, circuit breakers — [Resilience patterns](https://butyavk.github.io/system-design/reliability/resilience-patterns/) · medium, long
1. `observability` Observability and SLOs — [Observability](https://butyavk.github.io/system-design/reliability/observability/) · long
1. `security` Security basics — [Security](https://butyavk.github.io/system-design/reliability/security/) · medium, long

## Practise system design questions

- Aim (short): Solve some: attempt each one yourself for 45 minutes before reading the solution.
- Aim (medium): Solve many. Redo one you struggled with a week later.
- Aim (long): Solve most, out loud, and compare your design with the solution step by step.

1. `p-url` Design a URL shortener / Pastebin — [Design Pastebin or a URL shortener](https://butyavk.github.io/system-design/practice/url-shortener-pastebin/) · short, medium, long
1. `p-twitter` Design the Twitter timeline and search — [Design the Twitter timeline and search](https://butyavk.github.io/system-design/practice/twitter-timeline/) · short, medium, long
1. `p-scale` Scale a system from one user to millions — [Scale a web app from 1 to millions of users](https://butyavk.github.io/system-design/practice/scaling-to-millions/) · short, medium, long
1. `p-crawler` Design a web crawler — [Design a web crawler](https://butyavk.github.io/system-design/practice/web-crawler/) · medium, long
1. `p-cache` Design a cache for search queries — [Design a key-value cache for a search engine](https://butyavk.github.io/system-design/practice/search-query-cache/) · medium, long
1. `p-graph` Design social graph data structures — [Design the data structures for a social graph](https://butyavk.github.io/system-design/practice/social-graph/) · medium, long
1. `p-rank` Design sales rank by category — [Design sales rank by category (Amazon)](https://butyavk.github.io/system-design/practice/sales-rank/) · long
1. `p-mint` Design a personal finance service — [Design a personal finance tracker (Mint.com)](https://butyavk.github.io/system-design/practice/personal-finance-mint/) · long
1. `p-sandbox` Build, break and explain designs in the sandbox until every round is clean — [Design sandbox](https://butyavk.github.io/system-design/practice/sandbox/) · short, medium, long
1. `p-more` Pick extra questions from the list and solve them timed — [More interview questions](https://butyavk.github.io/system-design/practice/more-questions/) · medium, long

## Practise object-oriented design

- Aim (short): Solve some: classes, relationships and one or two key methods.
- Aim (medium): Solve many, writing real code for the core methods.
- Aim (long): Solve most and discuss extensibility and concurrency for each.

1. `o-lru` LRU cache — [Design an LRU cache](https://butyavk.github.io/system-design/ood/lru-cache/) · short, medium, long
1. `o-parking` Parking lot — [Design a parking lot](https://butyavk.github.io/system-design/ood/parking-lot/) · short, medium, long
1. `o-hashmap` Hash map — [Design a hash map](https://butyavk.github.io/system-design/ood/hash-map/) · medium, long
1. `o-callcenter` Call center — [Design a call center](https://butyavk.github.io/system-design/ood/call-center/) · medium, long
1. `o-cards` Deck of cards — [Design a deck of cards](https://butyavk.github.io/system-design/ood/deck-of-cards/) · long
1. `o-chat` Online chat — [Design an online chat](https://butyavk.github.io/system-design/ood/online-chat/) · long

## Learn from real systems

- Aim (short): Read about the companies you are interviewing with.
- Aim (medium): Read about your target companies and a few well-known architectures.
- Aim (long): Add the classic papers: they explain why today’s systems look the way they do.

1. `r-blogs` Read 2–3 engineering-blog posts from your target companies — [Engineering blogs](https://butyavk.github.io/system-design/real-world/engineering-blogs/) · short, medium, long
1. `r-arch` Read a few real-world architectures — [How companies built it](https://butyavk.github.io/system-design/real-world/company-architectures/) · short, medium, long
1. `r-papers` Read 3–4 foundational papers (Dynamo, Bigtable, Spanner…) — [Foundational papers and systems](https://butyavk.github.io/system-design/real-world/foundational-papers/) · long
1. `flashcards` Review the key facts with the flashcards (a few minutes a day) — [Flashcards](https://butyavk.github.io/system-design/reference/flashcards/) · short, medium, long
1. `r-mock` Do a timed mock interview out loud with a friend or a recorder — [How to approach a system design interview](https://butyavk.github.io/system-design/start/interview-framework/) · short, medium, long
