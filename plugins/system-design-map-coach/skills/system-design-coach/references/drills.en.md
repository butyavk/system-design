# Design drills: build, break, say

<!-- Generated from the System Design Map site data by scripts/build-coach.mjs. Do not edit by hand. -->

Six designs. Build: the user names the block for each slot from its role. Break: one failure at a time, exactly one right fix. Say: the reference answer and the points to check.

## Block catalogue

- `lb` **Load balancer** (route) — spreads requests across identical copies of a service
- `gateway` **API gateway** (route) — checks tokens, applies limits and routes API calls
- `cdn` **CDN** (route) — serves files and video from servers near the user
- `ws` **WebSocket gateway** (route) — holds long-lived connections and pushes data to apps
- `service` **App service** (logic) — stateless business logic that answers requests
- `workers` **Workers** (logic) — take jobs from a queue and do slow work
- `idgen` **ID generator** (logic) — hands out unique numbers in ranges
- `fanout` **Fan-out workers** (logic) — copy one item into many users' lists
- `encoder` **Encoding workers** (logic) — transcode video into several qualities
- `matcher` **Matching service** (logic) — finds nearby candidates and makes offers
- `adapter` **Provider adapter** (logic) — calls an external API with timeouts, retries and our reference id
- `push` **Push sender** (logic) — sends mobile notifications through APNs and FCM
- `db` **Relational database** (store) — the source of truth with transactions
- `kv` **Key-value store** (store) — billions of rows read and written by key, scales out
- `cache` **Cache (Redis)** (store) — keeps hot data in memory for fast reads
- `objstore` **Object storage** (store) — stores files and video cheaply and durably
- `geo` **Geo index** (store) — keeps positions in memory and searches nearby
- `search` **Search index** (store) — finds documents by words
- `ledger` **Ledger + balances** (store) — double-entry records and balances changed in one transaction
- `feedcache` **Feed cache** (store) — a ready list of item ids per user
- `queue` **Queue** (flow) — holds jobs so slow work happens off the request path
- `stream` **Event log (Kafka)** (flow) — keeps events that many consumers read at their own pace
- `pubsub` **Pub/sub** (flow) — an instant signal to whoever is listening right now
- `outbox` **Outbox table** (flow) — an event written in the same transaction as the data

## URL shortener (`url`)

**Task:** Design a URL shortener. 100 million new links a month; redirects are 100 times more frequent than new links; a redirect should take tens of milliseconds.

### Redirect (starts at: Client)

- Slot `lb` — role: Spreads requests across identical servers → answer: **Load balancer**; also accept: API gateway
- Slot `svc` — role: Looks up the code and answers 302 with the long URL → answer: **App service**
- Slot `cache` — role: Answers popular codes in about a millisecond → answer: **Cache (Redis)**
- Slot `store` — role: Code → long URL: billions of rows, read only by key → answer: **Key-value store**; also accept: Relational database

### New link

- Slot `id` — role: Hands out unique numbers to encode in base62, without collisions → answer: **ID generator**

### Analytics

- Slot `log` — role: Takes click events without slowing the redirect → answer: **Event log (Kafka)**; also accept: Queue

Distractor blocks (do not belong): WebSocket gateway, Geo index, Ledger + balances, Fan-out workers

### Failure 1 (`url-bots`): Bots start creating millions of links a minute.

- **RIGHT**: Rate limits per account and IP at the entry — Abuse stops before it reaches the services, and normal users keep their quota.
- wrong: More ID-generator nodes — That only helps the bots create links faster.
- wrong: A bigger cache — The cache speeds up reads; the problem here is writes.
- pinned to slot `lb`: rate limits

### Failure 2 (`url-cold`): The cache restarts empty at peak, and every redirect hits the store.

- **RIGHT**: Coalesce requests for the same code and warm the most popular codes — One store query per hot code instead of thousands, and the hottest keys come back first.
- wrong: Retry every failed request three times — Retries multiply the load on a store that is already struggling.
- wrong: Switch redirects to 301 for now — Browsers would cache future redirects, but today's traffic still hits you, and you lose the click counts.
- pinned to slot `cache`: coalescing + warm-up

### Failure 3 (`url-stale`): A deleted link keeps redirecting for an hour.

- **RIGHT**: Delete the cache key when the link is deleted, and keep a short TTL — The delete removes the key; the TTL bounds any staleness that slips through.
- wrong: Read links from a replica — A replica can be stale too, and it does not touch the cache.
- wrong: Put a queue in front of the store — Nothing here is slow work; the stale value lives in the cache.
- pinned to slot `cache`: delete key + TTL

### Failure 4 (`url-analytics`): The analytics system is down for two hours.

- **RIGHT**: Keep events in the durable log and let analytics catch up later — Redirects never wait for analytics; the log keeps events until the consumer is back.
- wrong: Make each redirect wait until analytics confirms the click — That ties redirect speed and uptime to analytics.
- wrong: Drop click events while analytics is down — You lose two hours of data for no reason.
- pinned to slot `log`: log retention

### Say 1: Why a cache, and what it costs

Reference: Redirects are a hundred times new links and popular codes repeat, so a cache answers most redirects in about a millisecond. The price is staleness: deleting a link deletes its key, and a TTL bounds the rest.

Points: reads far outnumber writes; popular codes repeat; about a millisecond; staleness: delete the key, TTL

### Say 2: How codes stay unique

Reference: Each server leases a range of numbers from a counter and encodes them in base62: no collisions and no coordination per request. Sequential codes are guessable, so I shuffle them or add a few random characters.

Points: ranges from a counter; base62; no coordination per request; guessable codes

### Say 3: 301 or 302

Reference: 302, so every click reaches us: we can count it, change the target or expire the link. A 301 is cached by browsers and saves load, but loses all three.

Points: 302 by default; count clicks; change or expire the link; 301 is cached by browsers

Read more: [Design Pastebin or a URL shortener](https://butyavk.github.io/system-design/practice/url-shortener-pastebin/) · [Cache strategies](https://butyavk.github.io/system-design/caching/cache-strategies/)

## Chat (`chat`)

**Task:** Design a chat app with one-to-one and group chats. 50 million daily users; a message arrives in under a second; history is available on every device.

### Sending (starts at: Apps)

- Slot `ws` — role: Keeps millions of open connections to the apps → answer: **WebSocket gateway**
- Slot `svc` — role: Gives the message the next number in its chat, saves it, then announces it → answer: **App service**
- Slot `store` — role: Messages by (chat, number): the source of truth → answer: **Key-value store**; also accept: Relational database

### Delivery

- Slot `ps` — role: Tells the gateway node with the recipient's socket that a message is waiting → answer: **Pub/sub**
- Slot `push` — role: Notifies a recipient whose app is closed → answer: **Push sender**

### Large groups

- Slot `q` — role: Spreads one message to thousands of members off the request path → answer: **Queue**; also accept: Event log (Kafka)

Distractor blocks (do not belong): CDN, ID generator, Geo index, Ledger + balances

### Failure 1 (`chat-offline`): A phone loses network for two minutes and misses messages.

- **RIGHT**: On reconnect the app asks for everything after its last message number — The messages are already in the database; the number says exactly what was missed.
- wrong: Pub/sub keeps messages until the phone is back — Plain pub/sub keeps nothing for listeners that are gone.
- wrong: Resend the whole last day to the phone — Wasteful, and the app has to remove duplicates anyway.
- pinned to slot `ps`: catch-up by number

### Failure 2 (`chat-dup`): On a bad network the app sends the same message twice.

- **RIGHT**: The app attaches its own message id; the service ignores a repeat — It is an idempotency key: the second copy is recognised and not saved again.
- wrong: Rate-limit the sender — It slows normal typing and does not remove the duplicate.
- wrong: Turn off retries in the app — Then messages get lost instead of duplicated.
- pinned to slot `svc`: client message id

### Failure 3 (`chat-node`): A gateway node holding 200,000 connections crashes.

- **RIGHT**: Apps reconnect to other nodes after a short random delay — Spread over time, the reconnects do not overload the remaining nodes.
- wrong: All apps reconnect immediately — A thundering herd that can take down the next node too.
- wrong: Keep an idle standby for every node — Expensive, and the switch is still a herd.
- pinned to slot `ws`: jittered reconnect

### Failure 4 (`chat-group`): A group of 100,000 members gets a message every second.

- **RIGHT**: Fan out from the queue in batches: online members get a signal, others fetch when they open the chat — The sender does not wait, and offline members cost nothing until they come back.
- wrong: Deliver to all members inside the send request — The sender waits for 100,000 deliveries.
- wrong: Store a copy of the message for each member — 100,000 writes per message for data that is the same for everyone.
- pinned to slot `q`: batched fan-out

### Say 1: Why pub/sub is enough, even though it can lose messages

Reference: Pub/sub is only the online signal. The message is already in the database with its number, so a client that missed the signal asks for everything after its last number.

Points: pub/sub is only a signal; the truth is in the database; a number per chat; catch up after reconnecting

### Say 2: How ordering works

Reference: Order is per chat: the service gives each message the next number in its chat, and apps sort by it. A global order is not needed and would not scale.

Points: order per chat; the service assigns the number; apps sort by it; no global order

Read more: [Design an online chat](https://butyavk.github.io/system-design/ood/online-chat/) · [API styles beyond REST](https://butyavk.github.io/system-design/communication/api-styles/)

## News feed (`feed`)

**Task:** Design a news feed. 300 million users; the feed opens in under 200 ms; some authors have 50 million followers.

### Opening the feed (starts at: Client)

- Slot `gw` — role: Checks the token, applies limits, routes the request → answer: **API gateway**; also accept: Load balancer
- Slot `svc` — role: Takes the ready feed and mixes in posts of very popular authors → answer: **App service**
- Slot `fc` — role: A ready list of post ids for each user → answer: **Feed cache**; also accept: Cache (Redis)
- Slot `db` — role: Posts and follows: the source of truth → answer: **Relational database**; also accept: Key-value store

### Publishing a post

- Slot `log` — role: Carries "post created" to everyone who needs it → answer: **Event log (Kafka)**; also accept: Queue
- Slot `fan` — role: Adds the post id to each follower's ready feed → answer: **Fan-out workers**; also accept: Workers

### Media

- Slot `cdn` — role: Serves photos and video near the reader → answer: **CDN**

Distractor blocks (do not belong): WebSocket gateway, Geo index, Ledger + balances, ID generator

### Failure 1 (`feed-celeb`): An author with 50 million followers publishes a post.

- **RIGHT**: Do not fan out big authors: mix their posts in when a feed is read — Fifty million feed writes per post are too slow; mixing at read time costs a few extra lookups.
- wrong: Add more fan-out workers — Still 50 million writes per post; they only finish a little sooner.
- wrong: Move to a bigger database — The problem is the number of writes, not the size of the data.
- pinned to slot `fan`: pull for big authors

### Failure 2 (`feed-lost`): A feed-cache node is lost.

- **RIGHT**: Rebuild missing feeds on demand from follows and recent posts — The feed cache is a read model; the truth is in posts and follows.
- wrong: Show those users an empty feed — Users see an empty app although all the data exists.
- wrong: Restore the node from yesterday's backup — Slow, and the feeds would be a day old.
- pinned to slot `fc`: rebuild from the source

### Failure 3 (`feed-inactive`): Half the users open the app once a month.

- **RIGHT**: Fan out only to recently active users; build the others' feeds when they return — Most writes would otherwise go to feeds nobody reads.
- wrong: Fan out to everyone anyway — Half of that work is wasted.
- wrong: Delete accounts inactive for a month — A product decision you do not get to make, and it does not fix the design.
- pinned to slot `fan`: active users only

### Failure 4 (`feed-viral`): A viral post: millions open the same image.

- **RIGHT**: Serve it from the CDN with a long cache time and a versioned URL — The edge answers almost every request; a new version gets a new URL, so nothing needs purging.
- wrong: Serve images through the feed service — Every byte passes through your servers.
- wrong: Store images in the database — Expensive storage, and it still does not bring bytes closer to readers.
- pinned to slot `cdn`: long cache, versioned URL

### Say 1: Push or pull

Reference: For most authors I push: the post id goes into followers' ready feeds, so opening a feed is one lookup. For authors with millions of followers I pull at read time and merge. Reads stay fast and writes stay bounded.

Points: push for most authors; pull for big authors; merge at read time; fast reads, bounded writes

### Say 2: What the feed cache is

Reference: It is a read model, not the truth: lists of post ids built from posts and follows. If it is lost or wrong, I rebuild it from the source.

Points: a read model; only post ids; the truth is posts and follows; can be rebuilt

Read more: [Design the Twitter timeline and search](https://butyavk.github.io/system-design/practice/twitter-timeline/) · [Event streaming and logs](https://butyavk.github.io/system-design/async/event-streaming/)

## Ride-hailing (`ride`)

**Task:** Design ride-hailing. One million drivers online send their location every 4 seconds; a rider gets a driver within seconds; a driver never gets two rides at once.

### Finding a driver (starts at: Rider and driver apps)

- Slot `ws` — role: Keeps a live connection to every rider and driver → answer: **WebSocket gateway**
- Slot `match` — role: Finds nearby free drivers and offers them the ride → answer: **Matching service**
- Slot `geo` — role: The last location of each driver, searched by area → answer: **Geo index**

### The trip

- Slot `svc` — role: Trip service: the trip moves through statuses → answer: **App service**
- Slot `db` — role: Trips and payments: the source of truth → answer: **Relational database**

### History

- Slot `log` — role: Location tracks for disputes and analytics → answer: **Event log (Kafka)**

Distractor blocks (do not belong): CDN, Feed cache, ID generator, Search index

### Failure 1 (`ride-double`): Two ride requests pick the same driver at the same moment.

- **RIGHT**: Assign with conditional updates in one transaction: the trip is still searching and the driver is still free — The second assignment finds the driver busy and changes nothing; that rider gets the next driver.
- wrong: Lock every driver in the area while matching — Everyone nearby waits for one request.
- wrong: Allow both rides and cancel one later — A driver and a rider get a broken experience.
- pinned to slot `svc`: conditional update

### Failure 2 (`ride-volume`): 250,000 location updates a second overload storage.

- **RIGHT**: Keep only the last point in memory, split by city; send full tracks to the log — Matching needs only the latest position; the history goes to the log.
- wrong: Write every point to the trips database — The money database drowns in data that loses value in seconds.
- wrong: Ask drivers to send less often at peak times — Matching gets worse exactly when it matters most.
- pinned to slot `geo`: memory, split by city

### Failure 3 (`ride-silent`): A driver's app stops sending its location.

- **RIGHT**: After 30 seconds without a point, the driver drops out of matching — Nobody gets offered to a driver who may be gone.
- wrong: Keep showing the last known position — Riders are matched to a ghost.
- wrong: Have support call the driver — Does not scale to a million drivers.
- pinned to slot `geo`: 30 s expiry

### Failure 4 (`ride-offline`): A driver loses network in the middle of a trip.

- **RIGHT**: The trip lives on the server; the app sends buffered points when it is back — The ride continues; the agreed price and the trip status are not lost.
- wrong: Cancel the trip automatically — The rider is in the car; cancelling helps nobody.
- wrong: Restart matching for the rider — A second driver comes for someone already riding.
- pinned to slot `svc`: server owns the trip

### Say 1: Two different flows

Reference: Locations are huge in volume but cheap to lose, so I keep only the last point in memory. The trip is small but involves money, so it lives in the database as a state machine.

Points: locations: volume, last point, memory; trip: money, database; a state machine

### Say 2: No double assignment

Reference: Assignment is one transaction with conditional updates: the trip must still be searching and the driver still free. If either check fails, nothing changes and we offer the next driver.

Points: one transaction; conditional updates; nothing changes on failure; offer the next driver

Read more: [NoSQL databases](https://butyavk.github.io/system-design/data/nosql/) · [Consistency patterns](https://butyavk.github.io/system-design/fundamentals/consistency-patterns/)

## Video streaming (`video`)

**Task:** Design a video streaming service. Millions of viewers at the evening peak; playback starts within two seconds; creators upload long videos.

### Watching (starts at: Player)

- Slot `cdn` — role: Serves video segments from servers near the viewer → answer: **CDN**
- Slot `gw` — role: Checks the token and routes API calls → answer: **API gateway**; also accept: Load balancer
- Slot `svc` — role: Catalogue and playback API: picks formats, returns signed links → answer: **App service**
- Slot `db` — role: Catalogue, rights, watch history → answer: **Relational database**

### Upload

- Slot `obj` — role: Originals and encoded segments → answer: **Object storage**
- Slot `q` — role: Encoding jobs waiting for a worker → answer: **Queue**
- Slot `enc` — role: Turn each video into many qualities → answer: **Encoding workers**; also accept: Workers

### Viewing data

- Slot `log` — role: Play, pause and quality events for recommendations and analytics → answer: **Event log (Kafka)**

Distractor blocks (do not belong): WebSocket gateway, Ledger + balances, Geo index, Feed cache

### Failure 1 (`video-premiere`): A premiere: 5 million people press play at 20:00.

- **RIGHT**: Push the first segments to the CDN in advance — The edge already has the bytes, so the origin is not hit all at once.
- wrong: Add more API servers — The bytes come from the CDN; the API is not the bottleneck.
- wrong: Play the premiere at the lowest quality for everyone — Viewers notice, and it does not help a cold CDN.
- pinned to slot `cdn`: pre-warm

### Failure 2 (`video-worker`): An encoding worker crashes halfway through a video.

- **RIGHT**: The job returns to the queue and another worker redoes it; output names are fixed by video and quality — Redoing is safe: writing the same file again gives the same result.
- wrong: Mark the video as failed — One crash should not lose a creator's upload.
- wrong: Ask the creator to upload again — The original is already safe in storage.
- pinned to slot `enc`: retry, same output

### Failure 3 (`video-bandwidth`): A viewer's bandwidth drops on a train.

- **RIGHT**: The player switches to a lower quality for the next segments — Each segment is a few seconds long and exists in several qualities, so the player adapts without stopping.
- wrong: Pause until the bandwidth returns — The viewer stares at a spinner.
- wrong: Re-encode the video for this viewer — Far too slow and costly per viewer.
- pinned to slot `cdn`: adaptive bitrate

### Failure 4 (`video-cdn`): One CDN provider has an outage in a region.

- **RIGHT**: Send players to a second CDN or straight to the origin shield — The playback API hands out links to a healthy CDN.
- wrong: Serve video from the database — The database was never built for bytes at this scale.
- wrong: Show an error page until it recovers — Every viewer in the region is lost.
- pinned to slot `cdn`: second CDN

### Say 1: Where the bytes go

Reference: Video bytes never pass through our services: uploads go straight to object storage, encoding runs from a queue, and viewers get segments from the CDN. The API only returns signed links.

Points: bytes bypass the services; upload to object storage; encoding from a queue; viewers read from the CDN

### Say 2: Why many qualities

Reference: Adaptive bitrate: the player picks the quality of each few-second segment by bandwidth, so playback starts fast and does not stop. The price is storage: every video is kept several times.

Points: adaptive bitrate; segments of a few seconds; fast start, no stalls; price: storage

Read more: [Content delivery networks (CDN)](https://butyavk.github.io/system-design/traffic/cdn/) · [Object storage](https://butyavk.github.io/system-design/data/object-storage/)

## Payouts (`payout`)

**Task:** Design payouts: users withdraw money from their balance to a bank account through a payment provider. No payout may happen twice, and the balances must always reconcile.

### Request (starts at: App)

- Slot `gw` — role: Checks the token, asks for the second factor, applies limits → answer: **API gateway**
- Slot `svc` — role: Payout service: reserves the amount and records the payout in one transaction → answer: **App service**
- Slot `led` — role: Double-entry records and balances → answer: **Ledger + balances**; also accept: Relational database

### Sending

- Slot `out` — role: The "payout created" event, written in the same transaction → answer: **Outbox table**
- Slot `q` — role: Payout jobs, retried safely → answer: **Queue**
- Slot `ad` — role: Talks to the payment provider with timeouts and our reference id → answer: **Provider adapter**

Distractor blocks (do not belong): Cache (Redis), CDN, WebSocket gateway, Feed cache

### Failure 1 (`pay-double`): The user taps "Withdraw" twice.

- **RIGHT**: The app sends an idempotency key; the second request gets the first result — The same key means the same payout, however many times it arrives.
- wrong: Disable the button for two seconds — Helps a little, but networks and proxies retry too.
- wrong: Allow one payout per minute — Blocks honest users and still lets a retried request through.
- pinned to slot `svc`: idempotency key

### Failure 2 (`pay-race`): Two payouts at once try to spend the same balance.

- **RIGHT**: Conditional debit: subtract only where balance ≥ amount — The database checks and subtracts in one step; the second payout updates zero rows and is refused.
- wrong: Read the balance first, then subtract — Both reads can pass before either subtracts.
- wrong: Check the balance in the cache — A cache can be stale; money decisions use the database.
- pinned to slot `led`: conditional debit

### Failure 3 (`pay-timeout`): The provider times out: nobody knows whether the money was sent.

- **RIGHT**: Mark the payout unknown and ask the provider for its status by our reference id — The money stays reserved until the real outcome is known.
- wrong: Retry the payout right away — If the first one went through, the money is sent twice.
- wrong: Mark it failed and return the money to the balance — If it went through, the user gets the money twice.
- pinned to slot `ad`: status by reference

### Failure 4 (`pay-recon`): At month end the ledger and the provider's statement differ by 0.3%.

- **RIGHT**: Reconcile every day, payout by payout, with an alert to the owner — Gaps are found within a day while they are still easy to explain.
- wrong: Adjust the balances to match the statement — That hides the cause and breaks the ledger's history.
- wrong: Ignore differences under 1% — With money, a small gap is still someone's money.
- pinned to slot `led`: daily reconciliation

### Say 1: Why the outbox

Reference: The payout, its ledger entries and the event are written in one transaction, and a relay publishes the event. A crash cannot leave a payout without its job, or a job without its payout.

Points: one transaction; payout + entries + event; a relay publishes; no lost or phantom jobs

### Say 2: A timeout is "unknown"

Reference: A timeout from the provider means unknown, not failed. I keep the money reserved, ask for the status by our reference id, and only then complete or return it.

Points: unknown, not failed; money stays reserved; status by our reference id; no blind retry

Read more: [Resilience patterns](https://butyavk.github.io/system-design/reliability/resilience-patterns/) · [Design a personal finance tracker (Mint.com)](https://butyavk.github.io/system-design/practice/personal-finance-mint/)
