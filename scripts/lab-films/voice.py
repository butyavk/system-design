"""Build timed bilingual narration offline. Run at repo root, pass a private work directory."""

import json
import re
import sys
import wave
from pathlib import Path
from piper_tts import PiperVoice, SynthesisConfig
from concurrent.futures import ProcessPoolExecutor

work = Path(sys.argv[1])
data = Path("scripts/lab-films")
lines = (data / "cases.txt").read_text().strip().splitlines()
assert len(lines) == 11 * 7
cases = [lines[i : i + 7] for i in range(0, len(lines), 7)]
scenes = json.loads(Path("scripts/lab-scenes.json").read_text())


def stamp(seconds):
    ms = round(seconds * 1000)
    return f"00:{ms // 60000:02}:{ms // 1000 % 60:02}.{ms % 1000:03}"


def record(lang):
    ru = lang == "ru"
    ix = 0 if ru else 1

    def tr(a, b):
        return a if ru else b

    def local(s):
        return s.split("|")[ix]

    synth = PiperVoice.load(work / (lang + ".onnx"))
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    synth.session = ort.InferenceSession(
        str(work / (lang + ".onnx")), sess_options=options
    )
    rate = synth.config.sample_rate
    for case in cases:
        slug, design, step, *titles = case[0].split("|")
        if sys.argv[2:] and slug not in sys.argv[2:]:
            continue
        title = titles[ix]
        script = [local(s) for s in case[1:]]
        guide = json.loads(Path(f"labs/guide/scenarios/{slug}.json").read_text())[
            "steps"
        ]
        meta = {
            "title": title,
            "nodes": [n.split("|")[-1 if ru else 0] for n in scenes[slug]["nodes"]],
        }
        out = work / slug / lang
        out.mkdir(exist_ok=True, parents=True)
        dest = Path("public/lab-films") / slug / lang
        dest.mkdir(exist_ok=True, parents=True)
        cache = {}

        def speak(s):
            if s not in cache:
                words = s
                if ru:
                    for token, word in {
                        "LSN": "позиция журнала",
                        "ID": "идентификатор",
                        "p99": "девяносто девятый процентиль",
                        "Kafka": "Кафка",
                        "CDN": "сеть доставки",
                        "API": "интерфейс",
                        "БД": "база данных",
                        "outbox": "таблица исходящих событий",
                    }.items():
                        words = words.replace(token, word)
                chunks = synth.synthesize(
                    words, syn_config=SynthesisConfig(length_scale=1.03)
                )
                cache[s] = b"".join(c.audio_int16_bytes for c in chunks)
            return cache[s]

        for brief in [True, False]:
            cut = "short" if brief else "full"
            sections = []

            def section(name, kind, *parts):
                sections.append((name, kind, parts))

            section(tr("Ситуация", "The incident"), "intro", script[0], script[1])
            if not brief:
                section(
                    tr("Путь запроса", "Request path"),
                    "path",
                    tr(
                        "Проследите путь на схеме. Где возникает задержка или повторная работа?",
                        "Trace the path on the diagram. Where can a delay or repeated work appear?",
                    ),
                    script[4],
                    tr(
                        "Перед первым запуском попробуйте предсказать результат. Какой показатель выдаст проблему?",
                        "Before the first run, make a prediction. Which measurement would reveal the problem?",
                    ),
                )
                for j, g in enumerate(guide):
                    s = g[lang]
                    section(
                        s["title"],
                        g["id"],
                        s["text"],
                        tr(
                            "Посмотрите, как меняются показания в этой записи. Что изменится, если повторить опыт?",
                            "Follow the measurements in this run. What might change if you repeated it?",
                        )
                        if not j
                        else tr(
                            "Сравните результат с предыдущим запуском. Какие условия изменились?",
                            "Compare this with the previous run. Which conditions changed?",
                        ),
                    )
            section(
                tr("Два варианта", "Two approaches"), "change", script[2], script[3]
            )
            section(
                tr("Компромисс", "Trade-off"), "cost", script[4] if brief else script[5]
            )
            section(
                tr("Ваш ход", "Your turn"),
                "practice",
                tr("Сравните опыты под видео.", "Compare the experiments below.")
                if brief
                else tr(
                    "Под видео выберите первый опыт. Остановитесь перед изменением показателей. Затем запустите следующий вариант и сравните итоговые числа. В конструкторе найдите компонент, который принимает это решение. На интервью объясните, что вы измерили, что изменили и какую цену заплатили.",
                    "Choose the first experiment below. Pause before the readings change. Run the next variant and compare the final numbers. Find the component responsible in the design lab. In the interview, explain what you measured, what you changed and what it cost.",
                ),
            )
            captions = ["WEBVTT\n"]
            timeline = []
            with wave.open(str(out / (cut + ".wav")), "wb") as wav:
                wav.setparams((1, 2, rate, 0, "NONE", "NONE"))
                for name, kind, parts in sections:
                    begin = wav.getnframes() / rate
                    timeline.append(
                        {
                            "at": round(begin, 3),
                            "title": name,
                            "kind": kind,
                            "text": " ".join(parts),
                        }
                    )
                    for text in parts:
                        for phrase in re.split(r"(?<=[.?!])\s+", text.strip()):
                            audio = speak(phrase)
                            t = wav.getnframes() / rate
                            wav.writeframes(audio)
                            span = wav.getnframes() / rate - t
                            words = phrase.split()
                            groups = max(1, (len(phrase) + 44) // 45)
                            start = 0
                            for j in range(groups):
                                end = (
                                    len(words)
                                    if j == groups - 1
                                    else min(
                                        range(start + 1, len(words)),
                                        key=lambda k: abs(
                                            len(" ".join(words[:k]))
                                            - (j + 1) * len(phrase) / groups
                                        ),
                                    )
                                )
                                first = t + span * len(" ".join(words[:start])) / len(
                                    phrase
                                )
                                last = t + span * len(" ".join(words[:end])) / len(
                                    phrase
                                )
                                captions.append(
                                    f"{stamp(first)} --> {stamp(last)}\n{' '.join(words[start:end])}\n"
                                )
                                start = end
                            wav.writeframes(bytes(2 * int(rate * 0.16)))
                    wav.writeframes(bytes(2 * int(rate * 0.28)))
                duration = wav.getnframes() / rate
            meta[cut] = {"sections": timeline, "duration": round(duration, 3)}
            (dest / (cut + ".vtt")).write_text("\n".join(captions))
        (out / "ready.json").write_text(json.dumps(meta, ensure_ascii=False))
        print(
            lang, slug, meta["short"]["duration"], meta["full"]["duration"], flush=True
        )


if __name__ == "__main__":
    with ProcessPoolExecutor(2) as pool:
        list(pool.map(record, ["ru", "en"]))
