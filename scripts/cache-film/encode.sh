#!/bin/bash
set -eu -o pipefail
work=$1
layout=$2
size=1280x720
voice="$work/voice.wav"
if [[ $layout == short-* ]]; then voice="$work/short/voice.wav"; fi
if [[ $layout == *phone ]]; then size=720x1080; fi
dest=public/cache-film
if [[ -n ${CAPTIONED:-} ]]; then dest="$CAPTIONED"; fi
node scripts/cache-film/render.cjs "$work" "$layout" | ffmpeg -v error -y \
  -f rawvideo -pix_fmt rgba -s "$size" -r 24 -i - -i "$voice" \
  -c:v libx264 -threads 5 -preset veryfast -crf 18 -pix_fmt yuv420p -g 48 \
  -af loudnorm=I=-17:TP=-1.5:LRA=8 -ar 48000 -c:a aac -b:a 112k \
  -movflags +faststart "$work/$layout${CAPTIONED:+-cc}.mp4"
cp "$work/$layout${CAPTIONED:+-cc}.mp4" "$dest/$layout.mp4"
