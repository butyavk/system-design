## 27 December 2026 · All 16 labs now start from settings

Change a setting, press the button, watch the run and see why the numbers changed. Your runs stay in one table, so you can compare them.

- [We added a server and things got worse](/labs/consistent-hashing/): choose how pages are divided between cache servers and count how many of them move.
- [More workers, same wait](/labs/kafka-partitions/): choose where each new order goes, add workers and see which queue still stands still.
- [There’s a limit, but the bot gets past it](/labs/rate-limiter/): choose how requests are counted and where the count is kept.
- [Eight purchases, the same 10 dollars](/labs/seam-lab/): move traffic from the old service to the new one and see who spends the same money twice.
- [One server is sick, but people keep going there](/labs/load-balancing/): choose how the balancer picks a server when one of them slows down or fails.
- [The order is saved, but shipping never heard about it](/labs/dual-write-outbox/): crash the program between two writes and see which orders never ship.
- [Your friend’s post is stuck](/labs/news-feed-fan-out/): choose who does the work, the author or the reader, and add a celebrity.
- [Both versions work, but the update causes errors](/labs/kubernetes-rollout/): choose when a new copy gets visitors and how an old one leaves.
- [Sent once, seen twice or never](/labs/chat-delivery/): choose what your phone sends and what your friend’s phone asks when it is back online.
- [The server is back, the service is still down](/labs/retry-storm/): choose who repeats a failed request, and when.
- [The queue never says no, so people wait](/labs/queues-back-pressure/): choose what a full queue does and see who waits for nothing.
- [The server is down, but video players keep asking it](/labs/video-premiere-cdn/): choose how long players remember an address and where they go after an error.

## 24 December 2026 · Four labs, rebuilt around settings

- [One order, two couriers](/labs/idempotent-provider/): lose a request or a reply, choose what the shop puts in the repeated request and count the couriers.
- [Saved, but the page shows the old name](/labs/replication-lag/): choose which database the server reads from, slow down one copy and see who gets the old name and who waits in the queue.
- [Everyone wants the same page](/labs/cache-stampede/): choose who goes to the database when a cached page expires and see how 91 identical requests become one.
- [Ticket sales for a concert](/labs/ticket-oversell/) now starts from the settings. Change how a server sells a ticket and how many servers sell, start the sale and see what happens to the hall.
- After each run, follow two real buyers from the recording and see why the number of tickets changed. All your runs stay in one table, so a fix that only half works is easy to spot.

## 13 December 2026 · Request tracing and messaging in the local labs

- Follow a single request through the cache lab, pause at the database, and compare the same request with a lease.
- The chat lab now includes a messenger with four WebSocket connections. Take a phone offline, send a group message and follow delivery on each device.

## 12 December 2026 · Try all 12 labs in your browser

- The local cache lab now shares one diagram across Story, Live analysis and Engineering. Follow four apps, a shared cache and one request for a phone case during a flash sale.
- [Change the conditions](/practice/sandbox/) in seven design exercises. Remove a delivery queue, move a premiere forward or delay payment confirmation and trace the outcome.
- Video links bring the player and its controls into view on phones. Local labs keep your step and completed measurements on reload. In the chat lab, narration and the event replay start together.
- All 12 Russian labs have new narration, updated transcripts and synchronized subtitles. Sound starts on and subtitles start off. Separate controls show both settings. Each film links to recorded experiments and local setup instructions.
- Eleven more labs now have short and full narrated walkthroughs in English and Russian. Jump to a chapter, enable subtitles and compare the recorded runs below the video.
- Move between labs, study steps, design exercises and mock interviews. The trainer can prioritize tasks using your product, role and constraints. Your profile stays separate from progress exports and is only shared for a review when you opt in.
- Explore 30 recorded experiments without installing Python or Docker. Pause the replay, move through the measurements or jump to the result.
- Choose **Play with sound** to start the animation and narration together. Pausing or seeking updates the measurements too. Choose **Without sound** for silent playback.
- Choose **Compare now** to see two outcomes side by side and read what caused the difference.
- Local labs open with a guided walkthrough. Choose **All experiments and settings** to change parameters and take your own measurements.
- On a phone, measurements appear directly below the video. If loading fails, tap **Retry** to reload the video without leaving the page.

## 11 December 2026 · Guided walkthroughs and two new labs

- Follow the steps in English or Russian, with optional narration in both languages.
- In **Chat delivery**, lose an acknowledgement and see how a retry can produce a duplicate message.
- In **Consistent hashing**, add a server and compare how many keys move with different placement strategies.
