const fs = require("node:fs"),
  path = require("node:path"),
  { spawn } = require("node:child_process");
const { createCanvas } = require("@napi-rs/canvas");
const recordings = require("../../src/data/lab-recordings.json");
const work = process.argv[2],
  manifest = {},
  jobs = [],
  links = {
    "cache-stampede": {
      design: "url",
      step: "cache-strat",
      ru: "Лавина запросов к БД",
      en: "Cache stampede",
    },
  };
for (const line of fs
  .readFileSync("scripts/lab-films/cases.txt", "utf8")
  .split("\n")
  .filter((_, i) => i % 7 === 0 && _)) {
  const [slug, design, step, ru, en] = line.split("|");
  links[slug] = { design, step, ru, en };
  for (const lang of ["ru", "en"]) {
    const id = slug + "/" + lang;
    manifest[id] = JSON.parse(
      fs.readFileSync(path.join(work, id, "ready.json")),
    );
    for (const cut of ["short", "full"])
      for (const mobile of [true, false])
        if (process.argv.length === 3 || process.argv.slice(3).includes(slug))
          jobs.push({ slug, lang, id, cut, mobile });
  }
}
for (const [name, data] of Object.entries({
  "lab-films": manifest,
  "lab-links": links,
}))
  fs.writeFileSync(
    "src/data/" + name + ".json",
    JSON.stringify(data, null, 2) + "\n",
  );
async function render({ slug, lang, id, cut, mobile }) {
  const meta = manifest[id],
    { duration, sections } = meta[cut],
    { runs, labels } = recordings[slug],
    ru = lang === "ru";
  const w = mobile ? 540 : 960,
    h = mobile ? 810 : 540,
    fps = 8,
    canvas = createCanvas(w, h),
    c = canvas.getContext("2d");
  const out =
    "public/lab-films/" + id + "/" + cut + "-" + (mobile ? "phone" : "wide");
  const video = spawn(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      w + "x" + h,
      "-r",
      String(fps),
      "-i",
      "-",
      "-i",
      path.join(work, id, cut + ".wav"),
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-preset",
      "veryfast",
      "-crf",
      "21",
      "-pix_fmt",
      "yuv420p",
      "-g",
      "24",
      "-af",
      "loudnorm=I=-17:TP=-5:LRA=8,apad=pad_dur=1",
      "-ar",
      "44100",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-movflags",
      "+faststart",
      "-shortest",
      out + ".mp4",
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const done = new Promise((ok, fail) =>
    video.on("close", (code) => (code ? fail(Error(out)) : ok())),
  );
  const mint = "#62e8cf",
    gold = "#ffce76",
    white = "#f3f8ff",
    dim = "#bfd2e5";
  function box(x, y, width, height, color, r = 14) {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, width, height, r);
    c.fill();
  }
  function type(str, x, y, size, max, color = white, align = "center") {
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = "middle";
    do {
      c.font = "bold " + size-- + "px Arial";
    } while (c.measureText(str).width > max && size > 10);
    c.fillText(str, x, y);
  }
  function lines(str, x, y, size, max, color = white) {
    c.font = "bold " + size + "px Arial";
    if (c.measureText(str).width < max || !str.includes(" "))
      return type(str, x, y, size, max, color);
    const split = str
      .split(" ")
      .slice(1)
      .map(
        (_, i) =>
          str
            .split(" ")
            .slice(0, i + 1)
            .join(" ").length,
      )
      .sort(
        (a, b) => Math.abs(a - str.length / 2) - Math.abs(b - str.length / 2),
      )[0];
    type(str.slice(0, split), x, y - size * 0.54, size, max, color);
    type(str.slice(split + 1), x, y + size * 0.54, size, max, color);
  }
  const variants = meta.full.sections.slice(2, -3),
    alt = ["consistent-hashing", "dual-write-outbox"].includes(slug) ? 2 : 1;
  const metrics = {
    "chat-delivery": [1, 2, 3],
    "queues-back-pressure": [0, 2, 3],
    "dual-write-outbox": [0, 1, 3],
    "video-premiere-cdn": [0, 2, 3],
  }[slug] || [0, 1, 2];
  const unit = (v) =>
    ru
      ? v
          .replaceAll(" ms", " мс")
          .replaceAll(" s", " с")
          .replaceAll(".", ",")
          .replace("not yet", "ещё нет")
      : v;
  for (let f = 0; f < Math.ceil(duration * fps); f++) {
    const t = f / fps,
      i = sections.findLastIndex((s) => s.at <= t),
      s = sections[i],
      p = (t - s.at) / ((sections[i + 1]?.at ?? duration) - s.at);
    const run = runs[s.kind],
      compare = ["change", "cost"].includes(s.kind);
    box(0, 0, w, h, "#0a1c30", 0);
    type(meta.title, 26, 30, 23, w - 135, mint, "left");
    type(i + 1 + " / " + sections.length, w - 26, 30, 21, 90, dim, "right");
    lines(s.title, w / 2, mobile ? 100 : 76, mobile ? 32 : 30, w - 42);
    const cy = mobile ? 214 : 147,
      bw = mobile ? 148 : 242,
      bh = mobile ? 88 : 66;
    for (let j = 0; j < 3; j++) {
      const x = w / 2 + ((j - 1) * (w - bw - 40)) / 2;
      if (j < 2) {
        const from = x + bw / 2,
          len = (w - bw - 40) / 2 - bw;
        box(from, cy - 2, len, 4, "#3b607b", 1);
        c.fillStyle = gold;
        c.beginPath();
        c.arc(from + len * ((t * 0.75 + j * 0.5) % 1), cy, 6, 0, Math.PI * 2);
        c.fill();
      }
      box(
        x - bw / 2,
        cy - bh / 2,
        bw,
        bh,
        Math.floor(t * 1.5) % 3 === j ? "#265777" : "#193c55",
      );
      if (run) {
        const span = (bw - 24) * Math.min(1, p * 1.4);
        box(
          x - bw / 2 + 12,
          cy + bh / 2 - 6,
          span,
          4,
          j === 1 ? gold : mint,
          2,
        );
      }
      lines(
        meta.nodes[j],
        x,
        cy,
        mobile ? 22 : 25,
        bw - 12,
        j === 1 ? gold : white,
      );
    }
    if (run || compare) {
      let idx = metrics;
      if (compare) {
        idx = {
          "kafka-partitions": [0, 2, 3],
          "video-premiere-cdn": [0, 1, 2],
          "retry-storm": [0, 1, 3],
          "chat-delivery": [0, 1, 2],
        }[slug] || metrics;
      }
      if (slug === "kafka-partitions" && run && s.kind !== "hot")
        idx = s.kind === "salt" ? [0, 2, 3] : [0, 1, 4];
      const pos = run
        ? Math.min(run.length - 1, Math.floor(p * run.length * 1.4))
        : 0;
      const header = mobile ? 302 : 205;
      if (run)
        type(
          (ru ? "Замер " : "Sample ") + (pos + 1) + " / " + run.length,
          w / 2,
          header,
          23,
          w - 60,
          dim,
        );
      else
        type(
          ru
            ? "Первый опыт   →   Изменённые условия"
            : "First run   →   Changed conditions",
          w / 2,
          header,
          23,
          w - 40,
          dim,
        );
      idx.forEach((m, j) => {
        const y = header + (mobile ? 66 : 41) + j * (mobile ? 90 : 55);
        box(20, y - (mobile ? 41 : 24), w - 40, mobile ? 82 : 48, "#132e46");
        const label = labels[m][+ru];
        type(
          label,
          mobile ? w / 2 : 38,
          mobile ? y - 18 : y,
          24,
          mobile ? w - 58 : 430,
          dim,
          mobile ? "center" : "left",
        );
        const v = (k) => unit(runs[variants[k].kind].at(-1)[m]);
        const yy = mobile ? y + 17 : y;
        if (run)
          type(unit(run[pos][m]), mobile ? w / 2 : 714, yy, 31, 390, mint);
        else {
          type(v(0), mobile ? 136 : 589, yy, 28, 213, gold);
          type("→", mobile ? 270 : 710, yy, 28, 42);
          type(v(alt), mobile ? 404 : 831, yy, 28, 210, mint);
        }
      });
    } else {
      const practice = s.kind === "practice",
        y = mobile ? 418 : 294;
      box(20, y - (mobile ? 125 : 98), w - 40, mobile ? 250 : 196, "#132e46");
      if (practice) {
        lines(
          ru ? "Сравните опыты под видео" : "Compare the runs below",
          w / 2,
          y - 30,
          32,
          w - 88,
          mint,
        );
        type("↓", w / 2, y + 58, 56, 80, gold);
      } else {
        const j = s.kind === "path" ? alt : 0;
        type(
          (ru ? "Опыт " : "Run ") + (j + 1),
          w / 2,
          y - 60,
          24,
          w - 90,
          gold,
        );
        lines(variants[j].title, w / 2, y + 14, 30, w - 88);
      }
    }
    if (!f) fs.writeFileSync(out + ".jpg", canvas.toBuffer("image/jpeg", 85));
    if (!video.stdin.write(canvas.data()))
      await require("events").once(video.stdin, "drain");
  }
  video.stdin.end();
  await done;
  console.log(out);
}
async function worker() {
  while (jobs.length) await render(jobs.shift());
}
Promise.all(Array.from({ length: 4 }, worker)).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
