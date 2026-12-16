# Narrated lab cases

Only Russian labs have narrated short and full films. English lab links target the experiment player at `#quick`. The site serves committed MP4, JPEG and WebVTT files. The ordinary Astro build needs no speech engine. The Russian cache case has its own longer production in ../cache-film.

Each seven-line block of cases.txt starts with the lab slug, sandbox design, study step and localized titles. Six bilingual lines cover the incident, cause, intervention, result, cost and follow-up. Full cuts insert the experiments in labs/guide/scenarios order. The renderer uses scripts/lab-scenes.json and src/data/lab-recordings.json. Dots illustrate the request path. Sample values are recorded observations, retimed for narration. They do not indicate real-time playback. Caption times follow synthesized sentences, with proportional breaks within a sentence.

## Catalog previews

Run `node scripts/lab-previews.mjs` from the repository root with Playwright Chromium and FFmpeg (libx264). The script creates six-second silent clips and WebP posters in `public/lab-previews/` for both languages. Pass lab slugs to update a subset. The default cut uses two three-second beats per lab. The poster is its opening frame. Short labels come from the preview script, Russian films and bilingual scene data. The renderer uses the site's Onest font and a fixed clock.

After replacing the short films and updating their chapter times, run `node scripts/lab-previews.mjs --redrawn`. This takes the first six seconds starting 250 ms into the intro of each replacement film, including Seam Lab. Keep the opening free of answers, small tables and fades. Labs without a matching film retain the illustrated preview. Check the built site with `node scripts/check-lab-catalog.mjs http://localhost:19600/system-design/` and repeat with `BROWSER=webkit`.

## Published Russian films

The Russian films use Darian (ElevenLabs v3). The final transcripts and
chapter times are in `src/data/lab-films.json`. Each cut has one WebVTT file
shared by both layouts. Keep the H.264 and AAC streams in the site MP4s and
serve captions separately so the player offers one caption track.

## Generate alternate offline recordings

The following commands synthesize new voices and replace the published
assets and timelines. Run them in a scratch copy to preserve the edited
Russian narration.

Use Python 3.12 with piper-tts 1.9.1, Node with @napi-rs/canvas 1.2.1, FFmpeg with libx264 and AAC, and Arial. Keep work files outside the repository. Download the ONNX and ONNX JSON files for [Russian Denis medium](https://huggingface.co/rhasspy/piper-voices/tree/main/ru/ru_RU/denis/medium) into WORK as ru.onnx and ru.onnx.json. Model weights stay outside Git. Synthesis runs locally.

```sh
python scripts/lab-films/voice.py "$WORK"
node scripts/lab-films/render.cjs "$WORK"
node scripts/build-coach.mjs
npm run build
npm run check:links
node scripts/check-trainer-profile.cjs
node scripts/check-lab-films.cjs http://localhost:4321/system-design/
```

The last command expects a running local preview of the build. Use BROWSER=webkit for WebKit. The trainer test uses a local fixture for the grading API and blocks network requests. For incremental generation, pass slugs after WORK to both generators, retaining all ready.json files from the complete run. Check the before/after indices and metric selections when changing a scenario. The renderer writes Russian cuts only to src/data/lab-films.json and retains both languages in src/data/lab-links.json. Rebuild the trainer when mappings change.
