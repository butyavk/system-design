"""Render the bilingual MP4s from recorded measurements and guide narration.
Requires Python 3.11+, Pillow, ffmpeg with libx264, ffprobe and a Cyrillic TTF.
Run from the project root. An optional lab slug limits regeneration.
"""
import json
import math
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

SCENES = json.loads(Path("scripts/lab-scenes.json").read_text())
DATA = json.loads(Path("src/data/lab-recordings.json").read_text())
FONT = os.getenv("LAB_FONT", "/System/Library/Fonts/Supplemental/Arial Bold.ttf")
W, H, FPS = 768, 416, 15
BG, CARD, WHITE = "#102435", "#1d3b4e", "#f2f8fa"
GREEN, GOLD, RED, LINE = "#61e4c7", "#ffd278", "#ff987c", "#527486"


@lru_cache(None)
def font(size):
    return ImageFont.truetype(FONT, size)


def paint(draw, x, y, label, size=32, width=710, color=WHITE):
    while draw.textlength(label, font=font(size)) > width:
        size -= 1
    draw.text((x, y), label, font=font(size), fill=color, anchor="mm")


def dot(draw, x, y, r, color):
    draw.ellipse((x-r, y-r, x+r, y+r), fill=color)


def flow(draw, kind, t, nodes):
    # Packets indicate direction and relative load. Only the footer is a measurement.
    y = 174
    progress = min(1, max(0, (t-.15)/.6))
    congested = kind in ("queue", "burst", "repeat")
    for side in (0, 1):
        left = 155 + side*274
        right = left + 182
        lanes = 4 if kind == "split" else 1
        for lane in range(lanes):
            yy = y + (lane-(lanes-1)/2)*23
            draw.line((left, yy, right, yy), fill=LINE, width=4)
            draw.polygon([(right, yy), (right-14, yy-8), (right-14, yy+8)], fill=LINE)
            blocked = side and (kind == "gap" or (kind == "recover" and t < .45))
            count = 1 if lanes > 1 else (6 if not side or congested and kind != "queue" else 1)
            if kind in ("gap", "recover", "repeat") and not side:
                count = 2
            for i in range(count):
                f = (t*6 + i/count + lane*.23 - side*.4) % 1
                if side and t < .12 or blocked and f > .5:
                    continue
                dot(draw, left + f*158, yy, 8, GOLD if not side else RED if congested else GREEN)
            if blocked:
                x = (left+right)/2
                for delta in (-13, 13):
                    draw.line((x-13, yy+delta, x+13, yy-delta), fill=RED, width=6)
    for i, x in enumerate((110, 384, 658)):
        draw.rounded_rectangle((x-49, y-51, x+49, y+51), 17, fill=CARD, outline=LINE, width=2)
        if i == 1 and kind in ("limit", "queue", "merge"):
            n = int(1 + progress*8) if kind == "queue" else 1 if kind == "merge" else 3
            for j in range(9):
                dot(draw, x-23+(j%3)*23, y+23-(j//3)*23, 8, GOLD if j<n else LINE)
        else:
            for j in range(3):
                yy = y - 23 + j*23
                draw.rounded_rectangle((x-32, yy-8, x+32, yy+8), 5, fill=LINE)
                color = GOLD if i == 0 else RED if i == 2 and congested else GREEN
                dot(draw, x-20, yy, 5, color if int(t*18+i)%3 == j else WHITE)
        paint(draw, x, 263, nodes[i], 31, 206)
    if kind == "limit":
        for i in range(3):
            f = (t*4+i/3)%1
            dot(draw, 315, y+f*84, 7, RED)


def placement(draw, kind, t):
    # Schematic ownership before and after adding the fifth node.
    for group in range(2):
        x = 201 + group*366
        y = 197
        colors = [GREEN, GOLD, "#a69cff", "#8bc7ff", RED]
        for j in range(48):
            a = j*math.tau/48
            new = group and j/48 < min(1, t*1.8)
            owner = j%4
            if new:
                if kind == "modulo":
                    owner = j%5
                elif kind == "sparse":
                    owner = 0 if j<28 else min(4, 1+(j-28)//5)
                elif j%5 == 0:
                    owner = 4
            dot(draw, x+93*math.cos(a), y+93*math.sin(a), 5, colors[owner])
        paint(draw, x, y, "4" if not group else "5", 54)
        if kind == "hot" and group:
            dot(draw, x+93, y, 11+5*math.sin(t*48), GOLD)
    paint(draw, 384, 196, "→", 58, 100, WHITE)


def render(job):
    slug, step, lang = job
    scene = SCENES[slug]
    kind, metric, first, second, label = scene[step]
    series = DATA[slug]["runs"][step]
    def local(text):
        return text.split("|")[-1 if lang == "ru" else 0]
    nodes = list(map(local, scene["nodes"]))
    source = Path(f"labs/guide/audio/{slug}/{lang}/{step}.mp3")
    out = Path(f"public/lab-video/{slug}/{lang}/{step}.mp4")
    out.parent.mkdir(exist_ok=True, parents=True)
    silent = DATA[slug].get("silentFrames", {}).get(step)
    if silent is not None:
        frames = silent[lang]
        audio = ["-an"]
    else:
        seconds = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
            "format=duration", "-of", "csv=p=0", str(source)]))
        frames = math.ceil(seconds*FPS)
        audio = ["-i", str(source), "-c:a", "aac", "-b:a", "96k"]
    args = ["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", *audio,
            "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "21",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out)]
    with subprocess.Popen(args, stdin=subprocess.PIPE) as proc:
        for frame in range(frames):
            t = frame/frames
            im = Image.new("RGB", (W,H), BG)
            draw = ImageDraw.Draw(im)
            paint(draw, W/2, 50, local(first if t < .44 else second), 39)
            if slug == "consistent-hashing":
                placement(draw, kind, t)
            else:
                flow(draw, kind, t, nodes)
            draw.rounded_rectangle((21, 315, W-21, 397), 17, fill=CARD)
            paint(draw, 263, 355, local(label), 32, 448)
            value = series[int(t*len(series))][metric]
            if lang == "ru":
                value = value.replace(".", ",")
            paint(draw, 615, 355, value, 47, 217, GREEN)
            draw.rectangle((0, H-5, t*W, H), fill=GREEN)
            proc.stdin.write(im.tobytes())
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError(str(out))
    print(out, flush=True)


if __name__ == "__main__":
    jobs = [(slug, step, lang) for slug in sys.argv[1:] or DATA
            for step in DATA[slug]["runs"] for lang in ("ru", "en")]
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(render, jobs))
