# Lab walkthroughs

The local panel starts in the guided walkthrough. Use **All experiments and
settings** to see the full panel. The original controls and measurements stay
mounted so switching views preserves the current run. Direct Seam Lab links to
a module keep that module visible.
Each step describes a
hypothesis and the measurements to watch. The Run button starts the same experiment
as the panel's own preset. Learners choose when to move to the next experiment.
The guide opens the current run's measurements after it starts and keeps one
summary per completed step for comparison. The selected step and completed
measurements are saved by this browser for the lab at this panel address.
Each measurement keeps its original language. Use **Reset walkthrough
progress** to clear them and return to the first step. When persistent storage
is blocked, progress is kept in the tab or in the open page.

Narration can be played, paused and restarted on each step. In Chat Delivery,
**Run this experiment** starts the recording and the trace together. With
reduced motion enabled, use the event controls to advance the trace.

Put a new lab's steps in `scenarios/LAB.json`. Each step has a stable ID, a selector
for the lab's existing run button, and an English and Russian title and explanation.
Set `preset` to the preset key and `target` to the element that displays the
measurements. When the panel renders the run, set the target's `data-guide-run`
to a JSON array with the preset key, a unique run ID and the phase (`idle`,
`active`, `trace` for a ready time line the learner advances, `complete` or
`error`). A reset or a new run must change the ID. Update the measurements in
the same render so the guide can save the values when the run completes. A target
can contain metric tiles with `.n` and `.l` for the value and label, respectively.

Include the walkthrough module in the panel and mount this directory at
`/guide`, as the Kafka lab does. To verify focus, stale results and comparison
after changing the shared guide, start Chat Delivery and run
`node scripts/check-lab-walkthrough.mjs` from the repository root.

The browser uses a recorded MP3 when available. The text stays available if the
recording cannot play.
Record or replace a track with the [ElevenLabs speech API](https://elevenlabs.io/docs/api-reference/text-to-speech/convert).
Supply `ELEVENLABS_API_KEY` in the local environment or use `--key-file` with a private file.

```sh
python3 scripts/record-lab-guide.py kafka-partitions --language ru --voice VOICE_ID --step hot
```

The script writes to `audio/LAB/LANGUAGE/STEP.mp3`. It skips existing recordings
unless you pass `--overwrite`. Re-record affected steps when their text changes.

## Browser preview

Load `/guide/language.js` before the panel scripts. An explicit `?lang=en` or
`?lang=ru` sets the preference for that origin. Otherwise the panel uses the
saved preference or the browser language.

The static site uses the same step IDs, text and recordings. For the one-click
comparison, set a question, two short column names and a takeaway in
`src/data/lab-intros.ts`. The metric and alternative run indices are zero-based.
The default comparison uses the first and second recordings.
To refresh
`src/data/lab-recordings.json`, run each guided preset in English. Keep samples
from that run ID only, ending with the completed measurement. Each row follows
the metric labels in order. Use an em dash for unavailable readings. For Chat
Delivery keep every event and its description in both languages. Timing and
queue depths can vary across machines. The samples illustrate one run.
Check the built site with `node scripts/check-lab-quick.mjs http://localhost:4321/system-design/`
using the actual base URL of the local server.

### Narrated walkthrough videos

The browser player uses one MP4 timeline for the animation, narration and
measurement samples. Local panels still read the MP3 files. When narration or
recordings change, update the corresponding entry in `scripts/lab-scenes.json`
and run `python3 scripts/render-lab-videos.py cache-stampede` from the project
root, replacing the slug as needed. Omit the slug to render every video.
Commit the MP4s under `public/lab-video/` with the source changes.

Use Python with Pillow, ffmpeg (libx264 and AAC) and ffprobe. Outside macOS
set `LAB_FONT` to a bold TrueType font with Cyrillic glyphs. A scene specifies
the animation type, a zero-based metric index, two captions and a short metric
label. Text pairs are English and Russian separated by a vertical bar. Packets
illustrate the mechanism. The numeric readout comes from the recorded run.

### Cache story

Open [the example](http://localhost:8191/?lang=ru&mode=story) with an idle local
cache panel. Story, Live analysis and Engineering use one diagram.
The regular panel opens in Live analysis. The story runs the unprotected
and shared-lease presets and saves their measured results in the normal guide.
Pausing freezes the narration and illustration while the experiment continues.
The case represents one synthetic first-time item from second zero.
We choose a rejected read if there is one, then a timed-out read, then the
first item. Both runs use the same key. Total other-item errors cover all
non-phone keys. The dots illustrate the request path and the counts come from the runs.
Use `node scripts/check-cache-story.mjs` to check both runs, the prediction
and the transition back to the charts. Set `LANGCODE=en` for English or
`BROWSER=webkit` for the narrow layout and alternate prediction.

### Recorded narration for the WebSocket messenger

The messenger has a separate six-step script in
`labs/chat-delivery/panel/messenger/guide.json`. Each language has a title, an
explanation and an action. Record the title and explanation only. The queue
builder adds a paragraph break for the pause between them. To enable a reviewed
clip, put it under the messenger's static directory and set the step's
`recordings` map to a relative URL for that language, for example
`{"ru":"audio/ru/sync.mp3"}`. Without a matching entry the step stays text-only.
There is no browser speech synthesis fallback. Changing steps stops the audio.

For the local Russian case series, these checks run offline and never submit
text to a speech service. Supply the unpacked series and a separate output
directory. The queue omits verified Darian masters and the imported Bitly cuts.
Rerun it after recording each batch. A mismatched or partial master requires
inspection before retrying.

```sh
python3 scripts/prepare-narration.py "$SERIES" "$OUTPUT"
python3 scripts/check-case-media.py "$SERIES"
```

The media check expects FFmpeg and FFprobe. It compares the time and text of
embedded and external cues, chapter titles and times, audio/video lengths and
catalog durations. Use `--metadata-only` to skip the full decode. Run
`scripts/check-request-paths.mjs` with both panels running to exercise optional
audio with an intercepted fixture and to verify the missing-file fallback.
