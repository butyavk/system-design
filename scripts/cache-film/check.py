"""Check published assets, not just the captioned screening copies. Requires FFmpeg."""
import json
import subprocess
from pathlib import Path

source = Path(__file__).resolve().parent
media = source.parents[1] / 'public/cache-film'


def seconds(timestamp):
    h, m, s = timestamp.split(':')
    return int(h)*3600 + int(m)*60 + float(s)


for short in (False, True):
    text = (source / ('short.txt' if short else 'story.txt')).read_text()
    vtt = (media / ('short.vtt' if short else 'ru.vtt')).read_text()
    header, *cues = vtt.strip().split('\n\n')
    assert header == 'WEBVTT'
    lines = []
    end = 0
    for cue in cues:
        timing, caption = cue.split('\n', 1)
        start, stop = map(seconds, timing.split(' --> '))
        assert end <= start < stop, timing
        end = stop
        lines.append(caption)
    assert ' '.join(lines).split() == text.split()
    expected = (json.loads((source/'short-duration.json').read_text()) if short
                else json.loads((source/'chapters.json').read_text())['duration'])
    for layout in ('phone', 'wide'):
        path = media / (('short-' if short else '') + layout + '.mp4')
        info = json.loads(subprocess.check_output([
            'ffprobe', '-v', 'error', '-show_streams', '-of', 'json', path]))
        video, audio = info['streams']
        assert video['codec_name'] == 'h264' and audio['codec_name'] == 'aac'
        duration = float(video['duration'])
        assert end <= duration and abs(duration - expected) <= .5, path
        assert abs(duration - float(audio['duration'])) < .15, path

        # Native captions move up when the playback controls appear. A title,
        # progress line or metric in this band collides with the browser UI.
        top = 780 if layout == 'phone' else 570
        height = video['height'] - top
        band = f'crop=iw:{height}:0:{top},scale=320:60,format=gray'
        with subprocess.Popen([
            'ffmpeg', '-v', 'error', '-xerror', '-i', path, '-an',
            '-vf', band, '-f', 'rawvideo', '-'], stdout=subprocess.PIPE) as proc:
            count = 0
            peak = 0
            while chunk := proc.stdout.read(1024*1024):
                count += len(chunk)
                peak = max(peak, max(chunk))
            assert proc.wait() == 0 and count == int(video['nb_frames'])*320*60, path
            assert peak < 120, f'{path}: unexpected content behind captions'
        print(path.name, video['nb_frames'], 'frames,', len(cues), 'cues OK')
