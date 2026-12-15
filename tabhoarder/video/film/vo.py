"""Voice-over: one ElevenLabs call per shot line (with character timings), cached in build/vo/.
Writes build/vo/<shot>.mp3 and build/vo/timing.json = {shot: {offset, vo, shot, words:[[t0,t1,word]]}}.
The key is read from video/.env (ELEVENLABS_API_KEY) and never written anywhere else."""
import base64
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from film import SHOTS, BUILD  # noqa: E402

VOICE = 'nPczCjzI2devNBz1zQrb'  # Brian: deep, resonant, calm
MODEL = 'eleven_multilingual_v2'
SETTINGS = {'stability': 0.58, 'similarity_boost': 0.8, 'style': 0.12, 'use_speaker_boost': True, 'speed': 0.94}
OFFSET = {'open': 2.3, 'tabs': 0.5, 'meet': 0.9}          # where the voice starts inside its shot (default 0.45 s)
# demo shots get enough time to play their footage at <= ~1.6x
MIN_SHOT = {'open': 7.5, 'tabs': 9, 'meet': 7, 'pick': 9.5, 'specs': 8.5, 'end': 8, 'summary': 13, 'explain': 13, 'translate': 7,
            'ask': 12, 'block': 15, 'picture': 15.5, 'compare': 10, 'theme': 13, 'morgue': 11, 'hoard': 8.5}
TAIL = 1.0

env = Path(__file__).resolve().parents[1] / '.env'
KEY = next(l.split('=', 1)[1] for l in env.read_text().splitlines() if l.startswith('ELEVENLABS_API_KEY=')).strip().strip('"\'').strip()
OUT = BUILD / 'vo'
OUT.mkdir(parents=True, exist_ok=True)


def tts(text):
    body = json.dumps({'text': text, 'model_id': MODEL, 'voice_settings': SETTINGS}).encode()
    req = urllib.request.Request(f'https://api.elevenlabs.io/v1/text-to-speech/{VOICE}/with-timestamps?output_format=mp3_44100_128',
                                 data=body, headers={'xi-api-key': KEY, 'content-type': 'application/json'})
    try:
        return json.load(urllib.request.urlopen(req, timeout=120))
    except urllib.error.HTTPError as e:
        raise SystemExit(f'ElevenLabs {e.code}: {e.read()[:300]}')


def words_of(al):
    chars, t0s, t1s = al['characters'], al['character_start_times_seconds'], al['character_end_times_seconds']
    out, cur, start = [], '', None
    for c, a, b in zip(chars, t0s, t1s):
        if c.isspace():
            if cur:
                out.append([start, last, cur])
            cur, start = '', None
            continue
        if start is None:
            start = a
        cur += c
        last = b
    if cur:
        out.append([start, last, cur])
    return out


timing = {}
for sid, est, line in SHOTS:
    mp3, js = OUT / f'{sid}.mp3', OUT / f'{sid}.json'
    if not (mp3.exists() and js.exists() and json.loads(js.read_text()).get('text') == line):
        r = tts(line)
        mp3.write_bytes(base64.b64decode(r['audio_base64']))
        js.write_text(json.dumps({'text': line, 'alignment': r['alignment']}))
        print('voiced', sid)
    al = json.loads(js.read_text())['alignment']
    words = words_of(al)
    vo = words[-1][1]
    off = OFFSET.get(sid, 0.45)
    timing[sid] = {'offset': off, 'vo': vo, 'shot': round(max(off + vo + TAIL, MIN_SHOT.get(sid, 0)), 2), 'words': words}
(OUT / 'timing.json').write_text(json.dumps(timing, indent=1))
print('total', round(sum(v['shot'] for v in timing.values()), 1), 's')
