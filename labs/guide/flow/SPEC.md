# Flow recordings and the flow player

One format and one player for every lab. A learner can watch the system work and
pause it. They can scrub the timeline and follow one request. They can see on the
diagram why something failed, predict the next step, and compare the run before
and after the fix. This works in the local panel with live data and on the static
site with a recording, with no installation.

## Principles

1. **The diagram tells the story on its own.** With the sound off and the text
   collapsed, a learner must still see where the work piles up and where it fails.
   They must also see what the fix changed.
2. **Every number comes from a run.** Captions, callouts, questions and deltas
   quote values from `totals`, `samples` or request events through placeholders.
   A hand-written number in prose is allowed only for a configuration constant
   that also appears in `config`, such as "queue of 12".
3. **One clock.** The diagram, charts, event log, selected request, callouts and
   question markers all read one position `t` in milliseconds from the run start.
   Seeking changes all of them in the same frame.
4. **Motion illustrates direction. Counts are measured.** Dots on edges are decoration. The
   gauges, edge counters and callouts are read from the run.
5. **Short text.** One sentence per caption, at most two per callout. Use plain words for
   an ordinary engineer. Each English text has a Russian pair with the same meaning.

## File locations

| What | Where |
|---|---|
| Canonical recording | `labs/<slug>/flow/flow.json` |
| Copy served by the site | `public/lab-flow/<slug>.json`, identical bytes, made by `node scripts/sync-flows.mjs` |
| Recorder | `labs/<slug>/record_flow.py`, runs the lab headless and writes the canonical file |
| Live data in the panel | `GET /api/flow` on the lab's panel, the same schema, built from the runs made in this panel since start |
| Player | `labs/guide/flow/player.js` and `player.css`, ES module, no build step, no absolute URLs |
| Static component | `src/components/LabFlow.astro`, `<LabFlow slug="..." />` |
| Validator | `node scripts/check-flows.mjs` checks every `labs/*/flow/flow.json` and its public copy |

Size budget: at most 400 KB per `flow.json` with no indentation. Keep the notable requests
and down-sample `samples` to at most 400 per run.

## Schema, version 1

Texts are pairs `["English", "Русский"]`. Times are integers in milliseconds from the
start of the run (`t = 0` at the start of traffic, not at the trigger).

```jsonc
{
  "schema": 1,
  "slug": "cache-stampede",
  "recorded": "2026-12-15",            // date of the recording
  "source": "record_flow.py",          // or "panel" for live data
  "topology": {
    "nodes": [
      {
        "id": "db",                     // [a-z0-9-]+, unique
        "kind": "database",             // clients|gateway|service|cache|database|queue|broker|worker|cdn|dns|store|device|provider|ledger
        "label": ["Database", "База данных"],
        "col": 3, "row": 0,             // grid position; the player lays out a grid of at most 4 columns
        "group": "api",                 // optional: nodes with one group are drawn as replicas in one box
        "gauges": [                     // optional: values come from samples[].nodes.<id>.<key>
          { "key": "queue", "label": ["Queue", "Очередь"], "max": 12, "style": "slots" },   // slots|bar|number
          { "key": "busy",  "label": ["Busy", "Занято"],   "max": 4,  "style": "slots" }
        ]
      }
    ],
    "edges": [
      { "id": "api-db", "from": "api", "to": "db", "label": ["Reads", "Чтения"] }
    ]
  },
  "vocab": {                            // captions for request event types; {placeholders} below
    "query":    { "text": ["The app asks the database to read the item.", "Приложение просит базу прочитать товар."] },
    "refused":  { "text": ["The queue is full ({queue}/12). The database refuses the read.", "Очередь полна ({queue}/12). База отказывает."], "tone": "bad" }
  },
  "metrics": [                          // totals compared before → after, and chart series
    { "key": "attempts", "label": ["Phone loads from the DB", "Загрузки смартфона из БД"], "better": "lower", "chart": true, "max": 50 }
  ],
  "runs": [
    {
      "id": "naive",                    // matches the scenario preset where one exists
      "label": ["Unprotected", "Без защиты"],
      "role": "before",                 // before|after|other
      "config": { "lease": false, "queue": 12, "workers": 4 },
      "duration": 3000,
      "trigger": { "t": 1000, "label": ["The phone copy expires", "Копия смартфона устарела"] },   // optional marker on the timeline
      "samples": [                      // ascending t, ideally every 50-100 ms
        {
          "t": 1100,
          "nodes": { "db": { "queue": 12, "busy": 4, "state": "bad" } },   // state: ok|warn|bad|idle
          "edges": { "api-db": { "out": 49, "back": 3, "state": "warn" } }, // counts since the run start
          "series": { "attempts": 12 }                                       // values for chart metrics at t
        }
      ],
      "requests": [
        {
          "id": "2960",                 // unique within the run
          "pair": "case-1",             // same pair in another run means the same logical request; optional
          "label": ["Case, first view", "Чехол, первый просмотр"],
          "outcome": "error",           // ok|error|timeout|dropped|duplicate|stale|late
          "summary": ["Refused at the DB queue after 14 ms", "Отказ на входе в очередь БД через 14 мс"],
          "rank": 0,                    // 0 is the most instructive; the picker sorts by rank
          "events": [
            { "t": 1012, "type": "send",    "at": "users", "to": "api", "via": "api-3" },
            { "t": 1019, "type": "lookup",  "at": "api",   "to": "cache" },
            { "t": 1026, "type": "query",   "at": "api",   "to": "db" },
            { "t": 1026, "type": "refused", "at": "db",    "to": "api", "data": { "queue": 12 } },
            { "t": 1027, "type": "db_reject", "at": "api", "to": "users", "end": true }
          ]
        }
      ],
      "causes": [                       // what the diagram should explain, pinned to a node or an edge
        {
          "id": "queue-full",
          "from": 1040, "to": 1900,
          "node": "db",                 // or "edge": "api-db"
          "tone": "bad",                // bad|warn|good
          "title": ["Queue full", "Очередь полна"],
          "text": ["{attempts} loads of the same phone took all 12 places. Other items are refused.",
                   "{attempts} загрузок одного смартфона заняли все 12 мест. Другим товарам отказано."],
          "evidence": { "series": "attempts", "at": 1100 }   // placeholders resolve from this sample, then from totals
        }
      ],
      "totals": { "attempts": 50, "queue": 12, "errors": 56 }
    }
  ],
  "compare": [ { "before": "naive", "after": "lease", "metrics": ["attempts", "queue", "errors"] } ],
  "questions": [
    {
      "id": "who-loads",
      "run": "naive", "t": 1005,        // the player pauses here before revealing
      "prompt": ["The copy just expired. How many app instances will load the phone from the DB?",
                 "Копия только что устарела. Сколько приложений пойдут за смартфоном в базу?"],
      "choices": [
        { "id": "one",  "label": ["One, the others wait", "Одно, остальные ждут"] },
        { "id": "many", "label": ["Almost every request", "Почти каждый запрос"] }
      ],
      "answer": "many",
      "check": { "run": "naive", "metric": "attempts", "op": ">=", "value": 10 },   // the validator proves the answer from totals
      "explain": ["{attempts} loads started before the first one finished.", "До первого ответа началось {attempts} загрузок."],
      "then": { "run": "lease", "t": 1005 }   // optional: "see the fixed run at the same moment"
    }
  ],
  "story": [                            // optional cues that sync the walkthrough steps with the player
    { "step": "expiry", "run": "naive", "t": 1000, "select": "2960", "until": 1900 }
  ]
}
```

### Narrated story steps

A step in `labs/guide/scenarios/<slug>.json` may add a nonempty `beats` array.
Keep its existing localized titles and text. For example, the following lines
belong to the `fixed` step in the rate limiter.

```json
{
  "beats": [
    { "id": "intro", "t": 1932, "en": "Watch the counter at the window boundary.", "ru": "Следите за счётчиком на границе окна." },
    { "id": "result", "t": 2000, "revealedBy": "cross-boundary", "en": "The counter resets.", "ru": "Счётчик обнуляется." }
  ]
}
```

- `t` is an integer in milliseconds from the **run** start. Use nondecreasing
  times from the story cue's `t` through `until` (or the run's end), inclusive.
  Ties play in array order. Supply both `en` and `ru` as plain caption strings.
- Use unique IDs within the step (letters A–Z, a–z, digits, underscores and
  hyphens). An optional recording lives at
  `labs/guide/audio/<slug>/<lang>/<step>-<id>.mp3`.
- Mark a line that gives away a prediction with `revealedBy` set to its
  question ID. The validator checks that the question belongs to the same
  run and occurs within the cue at or before the line. It cannot infer
  spoilers from prose. At the question time, put introductory lines before
  any marked results. Playback finishes those introductions before asking.
- Only the fields above are allowed. The validator rejects placeholder copy.
- For each language, use synchronized audio if every beat has a recording.
  If any clip is missing, use captions for every beat with empty audio URLs.
  Only steps without beats may show the original text and independent
  `<step>.mp3` controls, including after a prediction switches runs.
  Pass localized `{ t, text, audio, revealedBy? }` entries to `applyCue`.
- Label steps “Step N” / “Шаг N” until all questions in their cue have answers.
  Show the original title immediately for a step with no questions.

The run plays at 1× and waits at each next beat and at the cue end until the
current line finishes. Without sound or with a missing clip, allow 14 characters
per second with a minimum of 2.5 seconds. A step change defaults to captions.
Sound requires a button press. If playback fails or takes over four seconds
to start or resume after a stall, use the remaining caption time. Pause preserves
the current line's position. Hiding the page pauses synchronized playback only.
Seeking pauses and restarts the line at the destination on resume. Seeking past
an unanswered prediction stops at that question. During playback the run waits
at the prediction time for the current line to finish before showing the choices.
Answering resumes playback with the next line. Closing it without answering
does not unlock the result. Leaving the run or Story stops narration.

Test with `node scripts/check-lab-voice.mjs http://localhost:19800/system-design/`
against a built preview. This uses Playwright and ffmpeg to generate temporary
tones and supplies them only to the test pages.

### Placeholders

`{key}` resolves in this order: the event's `data`, the cause's `evidence`
sample (series first, then a node only if exactly one node has the key), the run's `totals`.
Numeric values use the current locale, up to two fractional digits and
`useGrouping: 'min2'` so four-digit IDs stay together. `{after.key}` reads the `after` run of the first `compare` pair and
`{before.key}` reads its `before` run. An unresolved placeholder fails validation.

### Request events

- `at` is the node where the event happens. `to`, when present, means the request moves
  along an edge from `at` to `to`. That edge or its reverse must exist.
- `via` names a replica inside a grouped node, for example `api-3`.
- The last event has `"end": true`. Its `type` and the request's `outcome` agree.
- Times rise monotonically. Equal times keep the file's order.
- Keep 6-40 requests per run. Include the ones a learner should see: the failure, the one
  that slipped through, a normal one, and the twin of each in the other run (`pair`).

## Player behaviour

`createFlow(root, { data, lang, mode, base })` returns
`{ seek(t), play(), pause(), select(id), setRun(id), compare(on), on(event, fn), destroy() }`.

- **Diagram:** nodes on the grid with gauges, replicas and a state colour.
  Edges show counters, with thickness by volume.
  Active `causes` appear as a callout anchored to their node or edge.
  The selected request is drawn as one highlighted token that moves hop by hop.
- **Timeline:** play/pause, speed 0.25×–2×, step to the previous or next event of the selected request,
  a scrubber with markers for the trigger, causes (coloured) and questions.
  Keys: space, ←/→, Shift+←/→.
- **Charts:** one small chart per `metrics[].chart`, with a cursor at `t`.
  Clicking a chart seeks.
- **Event log:** events of the selected request with their captions, or all
  causes when nothing is selected. Clicking a row seeks. The log is an `aria-live` region.
- **Request picker:** sorted by `rank`, shows `label · summary`. Switching runs keeps the
  same `pair` selected and the same `t`. Remember the pair across runs without a twin.
- **Before / after:** with `compare(true)` two diagrams share one clock on wide
  screens. On narrow screens it is an A/B switch. A delta row shows `before → after` for the pair's
  metrics, coloured by `better`. Label charts with the selected run and mark live totals
  as partial. Selecting a run outside all pairs exits comparison.
- **Questions:** playing past a question's `t` pauses and shows the choices. After the
  answer, the player reveals `explain` and, with `then`, offers to jump to the other run.
  Answers are stored in `sessionStorage` per slug. For the next unanswered question `q`
  at or after the cursor, freeze the displayed data at `min(t, q.t - 1)` milliseconds.
  Keep the timeline clock at `t`. Apply the cutoff to gauges, connection counts, charts,
  request state and the event log. At `q.t = 0` there is no preceding sample or event.
  Omit causes from the diagram, markers and log if they start after the cutoff, end at
  or after `q.t`, or need an evidence sample or run total later than the cutoff.
  Use the actual sample time, which may be later than `evidence.at`.
  Hide summaries and use neutral request names in rank order (“Request 1”, “Запрос 1”)
  until the pending questions are answered or passed. Keep Play disabled while an
  unanswered question is open. Closing it lets playback continue. Comparison, including
  the second board, A/B switch and deltas, requires answers to all questions in both
  runs regardless of which side is selected.
- **Story cues:** when the walkthrough step changes, the player applies its cue
  (`run`, `t`, `select`) and plays until `until`. Without audio the cue still runs.
  For steps without beats, seeking, selecting a request or leaving Story cancels that stop.
- Respect `prefers-reduced-motion`: no moving dots and no auto-play. Stepping still works.
- Works from 360 px wide, in light and dark themes, in Chromium and WebKit, and with keyboard
  only.

## Panel integration

Mount `labs/guide` at `/guide`. Serve completed and in-progress runs at
`GET /api/flow` and the canonical recording at `GET /flow/recording.json`.
The endpoints can also be passed as `api` and `recording` options. The
example assumes the Trace page is at `/trace`.

```html
<script src="./guide/language.js"></script>
<div id="trace"></div>
<script type="module">
  import { mountPanelFlow } from './guide/flow/panel.js';
  mountPanelFlow(document.querySelector('#trace'));
</script>
```

The helper replaces a recorded run by ID with its panel counterpart and
follows new active runs. Seeking or selecting a request holds the position.
The learner can resume following with **Follow live**. During recording,
a live run can have fewer samples and traced requests than a completed run.
The helper listens for `lab-guide-step` with `detail: { slug, step }`, which
the guided walkthrough dispatches on step changes. Call
`player.applyCue(stepId, { autoplay: false })` to apply a cue without starting
it. `player.position()` exposes the current run, time and selection.

## Additions

- `runs[].source` is optional and takes `"panel"` or `"recording"`. It identifies
  the origin of each run when recorded and local runs share a player.
- A run still being sampled carries `"live": true` and `"now"` (see the additions below). The
  player also accepts the older `"active": true`. The latest sample is the current live position.

## Lab checklist

1. Instrument the lab to record per-request events and samples without changing its
   behaviour or numbers. Tracing applies to a bounded sample of requests.
2. Write `record_flow.py`. It runs the before and after presets of the guided walkthrough
   and the other experiments that have a clear before/after. It detects causes from measured
   thresholds, not from fixed times, and writes `flow/flow.json`.
3. Serve `GET /api/flow` in the panel and add a **Trace** view that mounts the player with live
   runs, falling back to the recording.
4. Write at least three questions and at least one cause per before run and one `good` cause
   per after run. Add story cues for every walkthrough step.
5. Add `<LabFlow slug="..." />` to both language pages with a short **Trace a request**
   section.
6. Run `node scripts/check-flows.mjs`, `node scripts/check-lab-flow.mjs <slug>`
   (Playwright, both languages, Chromium and WebKit, 360 px, 390 px and 1280 px) and the site's CI steps.

## Additions after the pilots (chat-delivery, rate-limiter, kafka-partitions)

- **Size budget is 600 KB** per `flow.json`. Sample densely, every 50-100 ms, around the trigger,
  causes and traced events. Use 300-600 ms steps where nothing changes.
- **Node-scoped placeholders:** `{p4.lag}` reads gauge `lag` of node `p4` from the evidence
  sample. Use them when several nodes share a gauge key.
- **Plurals:** `{n|заказ|заказа|заказов}` in Russian and `{n|order|orders}` in English. The player
  picks the form by the number. Prefer them to the stilted "Заказов: 3".
- **Partial live runs** served by `/api/flow` while a run is active carry `"live": true` and
  `"now": <ms>`, the latest model time. Do not use other `x-` names for this.
- **Group ids:** replicas in one box share a `group`. If the group id is also a node id, that node
  is the box and edges attach to it (`"api"` with replicas `api-1`…`api-4`). Otherwise the box takes
  its label from the first member, or from `topology.groups`:
  `"groups": {"gateways": ["4 gateways", "4 шлюза"]}`.
- **Optional per-sample node fields** beyond gauges are allowed, for example
  `"owner": "c2"` on a partition. The player shows them in the node's tooltip.
- **`GET /api/flow?run=<id>`** may return a document with only that run, which keeps polling
  light.
