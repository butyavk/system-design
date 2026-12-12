# Cache stampede case film

The Russian page uses H.264/AAC files, WebVTT captions and JPEG posters in
`public/cache-film`. No rendering or speech service runs during a site build.
The shop is fictional. Queue sizes and timeouts come from
`labs/cache-stampede/lab/config.py`. The charts use the two recorded runs in
`src/data/lab-recordings.json`. Packet motion illustrates the mechanism and
does not represent individually traced requests.

## Russian narration

The published cuts use Darian (ElevenLabs v3) with pauses adjusted in the
final mix. The site serves the audio inside each MP4 and a separate WebVTT
track. Keep the transcript, caption cues, chapter offsets and short duration
in sync with the final edit. The source voice takes are outside Git.

## Rendering a new recording

From the repository root, use Node, Python 3.11+, FFmpeg with libx264, and a
machine with Helvetica Neue or Arial. Use a private working directory outside
the checkout. Each line of story.txt is one narration take. short.txt is a
separate single take. Put ElevenLabs with-timestamps JSON responses containing
audio_base64 and alignment in 0.json through 23.json under the working
directory and the short take in short/0.json. The original voice was Adam
(pNInz6obpgDQGcFmaJgB), eleven_multilingual_v2, stability 0.52, similarity
0.78, speed 1.0 for the full film and 1.05 for the short cut. Regenerating narration consumes subscription credits.
Keep the original punctuation to align the captions. If recordings change,
review the word cues, the cuts in render.cjs and the displayed durations.

Set WORK to the absolute path of that directory. Run the following in Bash.

```bash
npm install --prefix "$WORK" @napi-rs/canvas@1.2.1
export NODE_PATH="$WORK/node_modules"
python3 scripts/cache-film/prepare.py "$WORK"
python3 scripts/cache-film/prepare.py "$WORK/short" --short
for layout in wide phone short-wide short-phone; do
  bash scripts/cache-film/encode.sh "$WORK" "$layout"
done
ffmpeg -y -ss 9 -i public/cache-film/wide.mp4 -frames:v 1 -q:v 2 public/cache-film/cover.jpg
ffmpeg -y -ss 9 -i public/cache-film/phone.mp4 -frames:v 1 -q:v 2 public/cache-film/cover-phone.jpg
```

To create standalone copies with open captions, set CAPTIONED to an existing
absolute output directory outside the repository when running encode.sh.
The site starts with sound on and WebVTT captions off. Both outputs use the same timestamped narration and cue sheet.

Serve the built site with HTTP byte ranges enabled. Run
`node scripts/check-cache-film.mjs "$BASE"` and
`node scripts/check-lab-quick.mjs "$BASE"` with the full site base URL
including /system-design/. Repeat with BROWSER=webkit.
Run `python3 scripts/cache-film/check.py` to validate the MP4 streams, caption timings, transcript and space for native video controls on every frame of the four site files.
