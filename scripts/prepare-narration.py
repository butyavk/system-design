"""Prepare an offline Darian recording queue. No API calls, no credentials."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
GUIDE = ROOT / "labs/chat-delivery/panel/messenger/guide.json"
DARIAN = "gOupLcAkjEnguROwi4oS"


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def verify_master(folder, script):
    metadata, audio = folder / "darian.json", folder / "darian.mp3"
    if not metadata.exists() and not audio.exists():
        return False
    if not (metadata.is_file() and audio.is_file()):
        raise ValueError(f"Incomplete master: {folder.name}. Check before spending credits.")
    info = load(metadata)
    alignment = info["alignment"]
    if (info["voice_id"] != DARIAN or info["script"] != script or
            "".join(alignment["characters"]) != script):
        raise ValueError(f"Voice or script changed: {folder.name}")
    duration = float(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "csv=p=0", audio], text=True))
    if abs(duration - alignment["character_end_times_seconds"][-1]) > 1:
        raise ValueError(f"Duration and alignment disagree: {folder.name}")
    return True


def plan(series):
    pending, ready = [], []

    def add(group, name, lang, text):
        if not text.strip():
            raise ValueError(f"Empty text: {name}")
        pending.append(dict(group=group, take=name, language=lang, characters=len(text),
                            sha256=sha256(text.encode()).hexdigest(), text=text))

    steps = load(GUIDE)
    if [s["id"] for s in steps] != ["disconnect", "group", "sync", "read", "retry", "scale"]:
        raise ValueError("Check the six actions against the narration order")
    for lang in ("ru", "en"):
        for step in steps:
            name = f"messenger-{lang}-{step['id']}"
            title, body, _ = step[lang]
            text = title.rstrip(".") + ("" if title.endswith(("?", "!")) else ".") + "\n\n" + body
            recording = step.get("recordings", {}).get(lang)
            if recording:
                if not (GUIDE.parent / recording).is_file():
                    raise ValueError(f"Missing clip: {recording}")
                ready.append(name)
            else:
                add("messenger", name, lang, text)
    for entry in load(series / "series.json"):
        key = entry["slug"]
        if key == "bitly":  # Imported finished cuts have no individual takes here.
            continue
        takes = (series / "scripts" / f"{key}.takes").read_text().split()
        used = {s["take"] for cut in ("short", "full")
                for s in load(series / key / f"{cut}.json")["sections"] if "take" in s}
        if set(takes) != used or len(takes) != len(used):
            raise ValueError(f"Edit and take list disagree: {key}")
        for take in takes:
            script = (series / "scripts" / f"{take}.txt").read_text().strip().replace("\n", "\n\n")
            if verify_master(series / "masters" / take, script):
                ready.append(take)
            else:
                add(key, take, "ru", script)
    return dict(voice_id=DARIAN, model_id="eleven_v3", ready=ready, pending=pending)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("series", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    queue = plan(args.series)
    args.out.mkdir(exist_ok=True, parents=True)
    (args.out / "queue.json").write_text(json.dumps(queue, ensure_ascii=False, indent=2) + "\n")
    rows = queue["pending"]
    for group in dict.fromkeys(r["group"] for r in rows):
        group_rows = [r for r in rows if r["group"] == group]
        print(group, len(group_rows), sum(r["characters"] for r in group_rows))
    print("Already recorded:", len(queue["ready"]), "Pending:", len(rows),
          "Characters:", sum(r["characters"] for r in rows))
