"""Build the narration master and cue sheet from ElevenLabs with-timestamps responses."""
import base64
import json
import re
import subprocess
import sys
import wave
from pathlib import Path

work = Path(sys.argv[1])
out = Path('public/cache-film')
out.mkdir(exist_ok=True)
short = '--short' in sys.argv
lines = Path(__file__).with_name('short.txt' if short else 'story.txt').read_text().splitlines()
fps = 24
rate = 44100
chapters = {0:'Кто сломал магазин?', 2:'Путь запроса', 5:'Исчезает одна запись', 8:'Очередь и отказы', 10:'Первый прогон', 12:'Один загрузчик', 16:'Сравниваем результаты', 19:'Свежесть и ожидание',21:'Много разных ключей',23:'Что проверить самому'}
vtt = ['WEBVTT\n']
scenes = []


def stamp(t):
    s, ms = divmod(round(1000*t), 1000)
    return f'00:{s//60:02}:{s%60:02}.{ms:03}'


with wave.open(str(work/'voice.wav'), 'wb') as master:
    master.setparams((1, 2, rate, 0, 'NONE', 'NONE'))
    frame = 0
    for i, line in enumerate(lines):
        data = json.loads((work/f'{i}.json').read_text())
        a = data['alignment']
        assert ''.join(a['characters']).strip() == line, i
        samples = subprocess.check_output(['ffmpeg','-v','error','-i','pipe:0','-ac','1','-ar',str(rate),'-f','s16le','-'],input=base64.b64decode(data['audio_base64']))
        t = frame/fps
        start = a['character_start_times_seconds']
        end = a['character_end_times_seconds']
        words = list(re.finditer(r'\S+',line))
        # Prefer phrase boundaries and avoid flashing a single word on screen.
        best = {len(words): (0, 0)}
        for left in reversed(range(len(words))):
            costs = []
            for right in range(left+1, len(words)+1):
                length = words[right-1].end()-words[left].start()
                if length > 52:
                    break
                stop = start[words[right].start()] if right < len(words) else end[-1]+.15
                duration = stop-start[words[left].start()]
                last = words[right-1][0]
                penalty = 0 if last[-1] in '.?!' else 1 if last.endswith(',') else 4
                if len(last) <= 2 and last.isalpha():
                    penalty += 6
                cost = penalty + (duration-2.7)**2 + 25*max(0,1.35-duration)**2
                costs.append((cost+best[right][0],right))
            best[left] = min(costs)
        cues = []
        left = 0
        while left < len(words):
            right = best[left][1]
            chunk = words[left:right]
            left = right
            begin = start[chunk[0].start()]
            finish = start[words[right].start()] if right < len(words) else end[-1]+.15
            text = line[chunk[0].start():chunk[-1].end()]
            cues.append([begin, finish, text])
            vtt.append(f'{stamp(t+begin)} --> {stamp(t+finish)}\n{text}\n')
        n = round((len(samples)/2/rate+.38)*fps)
        scenes.append(dict(frame=frame,n=n,cues=cues,words={m[0].lower().strip('.,?!'):start[m.start()] for m in re.finditer(r'\S+',line)}))
        frame += n
        master.writeframes(samples)
        master.writeframes(bytes(2*(round(frame/fps*rate)-master.getnframes())))
(work/'scenes.json').write_text(json.dumps(scenes,ensure_ascii=False))
(out/('short.vtt' if short else 'ru.vtt')).write_text('\n'.join(vtt))
if short:
    Path(__file__).with_name('short-duration.json').write_text(json.dumps(round(frame/fps))+'\n')
else:
    Path(__file__).with_name('chapters.json').write_text(json.dumps(dict(duration=frame/fps,chapters=[[round(scenes[i]['frame']/fps,2),title] for i,title in chapters.items()]),ensure_ascii=False,indent=2)+'\n')
print(frame,frame/fps)
