# Chat delivery lab

Compare what the sender, server log and recipient see when a send acknowledgement
is lost and when the recipient disconnects.

Run `./run.sh` with Python 3.11 or later or `docker compose up --build --wait`.
Open [the local panel](http://localhost:8200) and select **Guided walkthrough**.
Choose **Play narration** to hear the current step. The trace waits at the first
event so you can play it or inspect events in order. Press Ctrl+C to stop the
Python run. For Docker, use `docker compose down`.

Each run uses a fresh SQLite log for one chat. The clients, network failures and
live notifications are modeled as deterministic events. The conflict on the
unique idempotency key, commits and ordered history reads use SQLite.

## Re-record the flow

From the repository root run `python3 labs/chat-delivery/record_flow.py`.
It starts the panel on `PANEL_PORT` (default `18200`), runs the four presets
and updates the recording and its public copy. To reuse a running panel, add
`--panel http://127.0.0.1:18200`. The flow follows three modeled devices through
the same connection changes. Counts in the comparison refer to the phone.

## Record the lab on the site

The [interactive lab](https://butyavk.github.io/system-design/labs/chat-delivery/) shows a different run: six messages, one lost reply and a friend who goes offline for two messages.
`python3 labs/chat-delivery/record_lab.py` (Python 3.11+, standard library only) starts `panel/delivery.py`, a small chat server with a SQLite log, as a separate process.
The script plays both phones over real sockets, runs the four combinations of settings in both languages and writes `flow/lab.json`.
The lost reply and the offline messages are set at the top of the script. Add `--repeat 20` to record every combination again and compare.

## Live WebSocket messenger

After launch, open **Live WebSocket messenger** in the panel header. Four devices connect in one tab. Alice sends the messages.

1. In **Story**, take Boris’s phone offline, send to the group and compare his phone, laptop and Vera. Reconnect the phone and follow the history read.
2. In **Live analysis**, choose a message and device. The slider replays its path while the cards show the latest receipts. Read the message on one device, then resend with the same client ID.
3. In **Engineering**, apply three shards. Send nine messages to one chat, then another nine across three chats. The write counts should move from 9 / 0 / 0 to 12 / 3 / 3. Try one gateway and count cross-gateway sends.

Real WebSockets connect to logical gateways and a router within one process. Each shard uses an independent in-memory SQLite database. This demonstrates write distribution without measuring cluster throughput. Messages are ordered per chat. Tabs are isolated. A reset or reload starts an empty session.
