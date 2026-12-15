"""Read the panel's literal experiment settings without running its scripts."""
import json
from pathlib import Path
import re


def panel_settings():
    page = (Path(__file__).resolve().parents[1] / "panel" / "index.html").read_text(encoding="utf-8")
    definitions = page.split("const EXPERIMENTS = [", 1)[1].split("];", 1)[0]
    # The panel uses unquoted JS property names and a trailing array comma.
    objects = re.sub(r'([{,]\s*)(\w+)\s*:', r'\1"\2":', definitions.strip().rstrip(","))
    return {item["id"]: item["set"] for item in json.loads("[" + objects + "]")}


EXPERIMENTS = panel_settings()
