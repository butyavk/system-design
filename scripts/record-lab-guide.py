#!/usr/bin/env python3
"""Record a walkthrough with ElevenLabs. Run from any directory."""
import argparse
import json
import os
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen


GUIDE = Path(__file__).resolve().parents[1] / "labs" / "guide"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    labs = sorted(path.stem for path in (GUIDE / "scenarios").glob("*.json"))
    parser.add_argument("lab", choices=labs)
    parser.add_argument("--language", choices=("en", "ru"), required=True)
    parser.add_argument("--voice", required=True, help="ElevenLabs voice ID")
    parser.add_argument("--step", help="Record just this step")
    parser.add_argument("--overwrite", action="store_true")
    key_source = parser.add_mutually_exclusive_group()
    key_source.add_argument("--key-file", type=Path, help="Read the API key from a private file")
    key_source.add_argument("--key-stdin", action="store_true", help="Read the API key from stdin")
    args = parser.parse_args()

    if args.key_file:
        key = args.key_file.read_text(encoding="utf-8").strip()
    elif args.key_stdin:
        key = input().strip()
    else:
        key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
    if not key:
        parser.error("Provide ELEVENLABS_API_KEY, --key-file or --key-stdin.")

    data = json.loads((GUIDE / "scenarios" / f"{args.lab}.json").read_text(encoding="utf-8"))
    steps = [step for step in data["steps"] if args.step is None or args.step == step["id"]]
    if not steps:
        parser.error("This walkthrough has no step with that ID.")

    voice = quote(args.voice, safe="")
    destination = GUIDE / "audio" / args.lab / args.language
    destination.mkdir(parents=True, exist_ok=True)
    for step in steps:
        path = destination / f"{step['id']}.mp3"
        if path.exists() and not args.overwrite:
            continue
        words = step[args.language]
        request = Request(
            f"https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_128",
            json.dumps({
                "text": f"{words['title']}. {words['text']}",
                "model_id": "eleven_multilingual_v2",
            }).encode("utf-8"),
            headers={"xi-api-key": key, "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urlopen(request, timeout=45) as response:
                if response.headers.get_content_type() != "audio/mpeg":
                    raise SystemExit("ElevenLabs did not return MP3 audio.")
                audio = response.read()
        except HTTPError as error:
            raise SystemExit(f"ElevenLabs returned HTTP {error.code}.") from None
        if not audio:
            raise SystemExit("ElevenLabs returned an empty recording.")
        path.write_bytes(audio)
        print(path.relative_to(GUIDE))


if __name__ == "__main__":
    main()
