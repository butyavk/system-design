"""Read-only media check for the local Russian design series, including Bitly."""
import argparse
import json
import re
import subprocess
from pathlib import Path


def run(*args):
    return subprocess.check_output(args, text=True)


def seconds(code):
    h, m, s = ("0:" + code).split(":")[-3:]
    return 3600 * int(h) + 60 * int(m) + float(s)


def captions(text):
    return " ".join(line for line in text.splitlines()
                    if "-->" not in line and line != "WEBVTT").split()


def check(folder, key, cut, label, decode):
    media = folder / key / (cut + ".mp4")
    if key == "bitly":
        data = json.loads((media.parent / "chapters.json").read_text())[cut]
    else:
        data = json.loads(media.with_suffix(".json").read_text())
    info = json.loads(run("ffprobe", "-v", "error", "-show_streams", "-show_chapters",
                          "-of", "json", media))
    video, audio, subs, *_ = info["streams"]
    assert [s["codec_name"] for s in (video, audio, subs)] == ["h264", "aac", "mov_text"]
    assert not subs["disposition"]["default"]
    duration = float(video["duration"])
    assert abs(duration - float(audio["duration"])) < .15
    assert abs(duration - data["duration"]) < .13
    assert "%d:%02d" % divmod(int(duration + .5), 60) == label
    for (at, title), chapter in zip(data.get("chapters", []), info["chapters"], strict=True):
        assert abs(at - float(chapter["start_time"])) < .01
        assert title.strip() == chapter["tags"]["title"].strip(), title
    text = media.with_suffix(".vtt").read_text()
    embedded = run("ffmpeg", "-v", "error", "-i", media, "-map", "0:s", "-f", "webvtt", "-")
    assert captions(text) == captions(embedded), "external and embedded text differ"
    assert captions(text) == " ".join(s["text"] for s in data["sections"]).split(), "script mismatch"
    end = 0
    cues = re.findall(r"^([\d:.]+) --> ([\d:.]+)", text, re.M)
    assert cues
    internal = re.findall(r"^([\d:.]+) --> ([\d:.]+)", embedded, re.M)
    for (start, finish), (on, off) in zip(cues, internal, strict=True):
        a, b = seconds(start), seconds(finish)
        assert abs(a - seconds(on)) <= .001 and abs(b - seconds(off)) <= .001, (start, on)
        assert end <= a < b <= duration + .001, (end, a, b)
        end = b
    if decode:
        subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-threads", "2", "-i", media,
                        "-map", "0:v", "-map", "0:a", "-f", "null", "-"], check=True)
    print("PASS", key, cut, label, len(cues), "cues", len(info["chapters"]), "chapters", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("series", type=Path)
    parser.add_argument("--metadata-only", action="store_true", help="Skip decoding picture and sound")
    args = parser.parse_args()
    root = args.series
    catalog = json.loads((root / "series.json").read_text())
    assert len({item["slug"] for item in catalog}) == len(catalog) == 7
    failed = []
    for item in catalog:
        for version in ("short", "full"):
            try:
                check(root, item["slug"], version, item[version], not args.metadata_only)
            except (AssertionError, ValueError, subprocess.CalledProcessError) as error:
                failed.append((item["slug"], version, str(error)))
                print("FAIL", failed[-1], flush=True)
    if failed:
        raise SystemExit(f"{len(failed)} checks failed")
