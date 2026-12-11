# Lab walkthroughs

The lab panel opens the walkthrough in its current language. Each step describes a
hypothesis and the measurements to watch. The Run button starts the same experiment
as the panel's own preset. Learners choose when to move to the next experiment.

Put a new lab's steps in `scenarios/LAB.json`. Each step has a stable ID, a selector
for the lab's existing run button, and an English and Russian title and explanation.
Set `target` to the section that displays the measurements. Include the walkthrough
module in the panel and mount this directory at `/guide`, as the Kafka lab does.

The browser uses a recorded MP3 when available and falls back to its speech synthesizer.
Record or replace a track with the [ElevenLabs speech API](https://elevenlabs.io/docs/api-reference/text-to-speech/convert).
Supply `ELEVENLABS_API_KEY` in the local environment or use `--key-file` with a private file.

```sh
python3 scripts/record-lab-guide.py kafka-partitions --language ru --voice VOICE_ID --step hot
```

The script writes to `audio/LAB/LANGUAGE/STEP.mp3`. It skips existing recordings
unless you pass `--overwrite`. Re-record affected steps when their text changes.
