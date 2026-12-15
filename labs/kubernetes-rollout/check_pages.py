#!/usr/bin/env python3
"""Check that the Deployment YAML on the EN and RU pages is what lab.manifest generates."""
from pathlib import Path
import re
import sys

from lab import config as c
from lab.flow import PRESET_IDS
from lab.manifest import deployment

ROOT = Path(__file__).resolve().parents[2]
PAGES = [ROOT / "src/content/docs/labs/kubernetes-rollout.mdx",
         ROOT / "src/content/docs/ru/labs/kubernetes-rollout.mdx"]


def main():
    expected = [deployment(c.settings(c.PRESETS[preset])) for preset in PRESET_IDS]
    failed = False
    for page in PAGES:
        blocks = re.findall(r"^```yaml\n(.*?)^```$", page.read_text(encoding="utf-8"), re.M | re.S)
        if blocks != expected:
            failed = True
            print(f"FAIL {page.relative_to(ROOT)}: {len(blocks)} YAML blocks, expected {len(expected)} "
                  "equal to `python3 -m lab.manifest <preset>` in the order " + ", ".join(PRESET_IDS))
        else:
            print(f"PASS {page.relative_to(ROOT)}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
