"""Vertical Short (1080x1920, ~40 s) from the same footage and look: tight on the desk, punchier lines.
  python short.py vo       voice the lines (ElevenLabs, cached)   -> build/short_vo/
  python short.py still T  one frame                              -> build/short_still.png
  python short.py          render + soundtrack                    -> build/TabHoarder_short.mp4"""
import json
import math
import subprocess
import sys
import wave
from multiprocessing import Pool
from pathlib import Path

import core
core.W, core.H = 1080, 1920  # everything in core draws to the vertical canvas from here on
import numpy as np
from PIL import Image

from core import Cam, clamp, ease, ease_out, lerp, keyed, place, stage, finish, FPS, PAPER, SOFT_RED
import assets as A
import film as F

BUILD = F.BUILD
VO = BUILD / 'short_vo'
SHOTS = [  # id, clip window (cin, cout) or None, voice line
    ('hook', None, "Forty tabs open, and you still can't find that one paragraph?"),
    ('picture', (10.4, 26.0), "Drag over any chart or screenshot. Gemini reads the picture for you, numbers and all."),
    ('summary', (9.8, 17.4), "Ask for a summary, and watch it write itself."),
    ('compare', (3.8, 12.5), "Compare every open tab in one table, with a verdict."),
    ('morgue', (4.6, 14.6), "And it remembers everything you actually stopped to read."),
    ('end', None, "The TabHoarder. Free on GitHub. Link in bio."),
]
OFFSET, TAIL = 0.35, 0.8
PROG = [(57, 60, 64), (53, 57, 60), (48, 52, 55), (55, 59, 62)]  # Am F C G, same as the film
MIN = {'hook': 4.5, 'picture': 9.5, 'summary': 7.5, 'compare': 7.0, 'morgue': 8.0, 'end': 5.5}
KICK = {'picture': ('Read the picture', 'Charts count.'), 'summary': ('✦ Summarise', 'Written as it arrives.'),
        'compare': ('Compare tabs', 'One table. A verdict.'), 'morgue': ('The Morgue', 'It remembers.')}


def voice():
    sys.argv = ['vo']
    import vo  # noqa: F401  (reuses the key + settings; its own run writes the film lines, already cached)
    VO.mkdir(parents=True, exist_ok=True)
    timing = {}
    for sid, _, line in SHOTS:
        js = VO / f'{sid}.json'
        if not (js.exists() and json.loads(js.read_text()).get('text') == line):
            r = vo.tts(line)
            import base64
            (VO / f'{sid}.mp3').write_bytes(base64.b64decode(r['audio_base64']))
            js.write_text(json.dumps({'text': line, 'alignment': r['alignment']}))
            print('voiced', sid)
        words = vo.words_of(json.loads(js.read_text())['alignment'])
        timing[sid] = {'vo': words[-1][1], 'shot': round(max(OFFSET + words[-1][1] + TAIL, MIN[sid]), 2)}
    (VO / 'timing.json').write_text(json.dumps(timing, indent=1))
    print('total', round(sum(v['shot'] for v in timing.values()), 1))


def schedule():
    t = json.loads((VO / 'timing.json').read_text())
    out, s = [], 0.0
    for sid, win, line in SHOTS:
        out.append({'id': sid, 'start': s, 'dur': t[sid]['shot'], 'win': win})
        s += t[sid]['shot']
    return out, s


def kicker(cv, t, d, kick, cam):
    c = A.card(kick[0], kick[1], '', width=820, title_size=72)
    k = ease_out(clamp((t - 0.35) / 0.6))
    out = clamp((d - t - 0.15) / 0.4)
    y = -700 - (1 - k) * 180
    place(A.shadow_of(c), cv, cam, 12, y + 12, 1, rz=-2, alpha=0.9 * k * out)
    place(c, cv, cam, 0, y, 0, rz=-2, alpha=k * out)


def shot_demo(cv, t, sh, fn):
    c = F.clip(sh['id'])
    cin, cout = sh['win']
    d = sh['dur']
    ct = cin + (cout - cin) * clamp((t - 0.3) / max(0.1, d - 0.9))
    dx = F.desk_x(c)
    if sh['id'] == 'picture':  # page first (the drag), then onto the desk for the answer
        keys = [(0, (F.page_x(c, 0.42), -40, 760, 0, 0)), (0.42, (F.page_x(c, 0.42), -40, 760, 0, 0)), (0.6, (dx, 60, 1010, 2, 0)), (1, (dx, 220, 1010, 1, 0))]
    elif sh['id'] == 'morgue':
        keys = [(0, (F.page_x(c, 0.5) - 120, -120, 900, -2, 0)), (1, (F.page_x(c, 0.5) - 120, -60, 960, 2, 0))]
    else:
        keys = [(0, (dx, -40, 980, -2, 0)), (1, (dx, 200, 1020, 2, 0))]
    cx, cy, cz, yaw, pitch = keyed([(f * d, v) for f, v in keys], t)
    cam = Cam(x=cx, y=cy, z=cz, yaw=yaw, pitch=pitch)
    F.drift_sheets(cv, Cam(x=cx * 0.3, y=cy * 0.3, z=cz * 0.2), t, alpha=0.08)
    sw = (t / d - 0.1) / 0.3
    tex = F.window_tex(c, ct, url='The Morgue' if sh['id'] == 'morgue' else 'en.wikipedia.org', sweep=sw if 0 <= sw <= 1 else None,
                       page_only=sh['id'] == 'morgue')
    enter = ease_out(clamp(t / 0.6), 4)
    F.put_window(cv, cam, tex, y=lerp(80, 20, enter), ry=2 * math.sin(t * 0.3), alpha=enter, reflect=False)
    kicker(cv, t, d, KICK[sh['id']], Cam())


def shot_hook(cv, t, d, fn):
    cam = Cam(z=lerp(0, 700, ease(t / d)), pitch=4)
    for i in range(48):
        col, row = i % 4, i // 4
        appear = 0.05 + i * 0.05
        if t < appear:
            continue
        k = ease_out(clamp((t - appear) / 0.4))
        x, y = (col - 1.5) * 320 + (row % 2) * 90, (row - 5.5) * 150
        z = 500 + (i * 137 % 800) - k * 250
        place(A.tab_pill(F.TAB_TITLES[i % 20], F.TAB_TITLES[i % 20][0], F.TAB_COLORS[i % 8]), cv, cam, x, y, z, ry=6 * math.sin(i), alpha=0.85 * k)
    if t > 0.9:
        cv *= 0.5
    F.stamp(cv, Cam(), A.headline('40 tabs open.', 130, PAPER, width=1000), t, 0.9, y=-180)
    F.stamp(cv, Cam(), A.headline("Can't find it?", 120, SOFT_RED, width=1000, italic=True), t, 2.3, y=0)


def shot_end(cv, t, d, fn):
    cam = Cam(z=lerp(0, 120, t / d))
    F.drift_sheets(cv, cam, t, alpha=0.12)
    F.stamp(cv, cam, A.masthead(128), t, 0.25, y=-200)
    if t > 0.9:
        w = int(980 * ease_out(clamp((t - 0.9) / 0.7)))
        if w > 4:
            place(A.rule(w, 4), cv, cam, 0, -100, 0); place(A.rule(w, 2), cv, cam, 0, -88, 0)
    place(A.headline('All the news that fits your tabs.', 78, PAPER, width=900, italic=True), cv, cam, 0, 40, 0, alpha=ease(clamp((t - 1.3) / 0.7)))
    place(A.mono_line('Free Chrome extension', 30, SOFT_RED), cv, cam, 0, 230, 0, alpha=ease(clamp((t - 2.0) / 0.6)))
    place(A.mono_line('Link in bio', 26, (170, 164, 152)), cv, cam, 0, 290, 0, alpha=ease(clamp((t - 2.5) / 0.6)))
    if t > d - 0.8:
        cv *= clamp((d - t) / 0.8)


def frame(T, shots, fn):
    i = max(k for k, s in enumerate(shots) if s['start'] <= T + 1e-9)
    sh, t = shots[i], T - shots[i]['start']

    def draw(sh, t):
        cv = stage(fn)
        if sh['id'] == 'hook':
            shot_hook(cv, t, sh['dur'], fn)
        elif sh['id'] == 'end':
            shot_end(cv, t, sh['dur'], fn)
        else:
            shot_demo(cv, t, sh, fn)
        return cv
    cv = draw(sh, t)
    if i > 0 and t < 0.3:
        k = ease(t / 0.3)
        cv = draw(shots[i - 1], shots[i - 1]['dur'] + t) * (1 - k) + cv * k
    return finish(cv, fn)


_S = None


def _init():
    global _S
    _S, _ = schedule()


def _work(fn):
    return frame(fn / FPS, _S, fn).tobytes()


def soundtrack(shots, total):
    import mix as M
    N = int((total + 0.5) * M.SR)
    music, sfx, vo = (np.zeros((N, 2), np.float32) for _ in range(3))

    def add(dst, sig, t, g=1.0, pan=0.0):
        i = int(t * M.SR)
        s = sig[: max(0, N - i)]
        if s.ndim == 1:
            l, r = np.cos((pan + 1) * np.pi / 4) * 1.41, np.sin((pan + 1) * np.pi / 4) * 1.41
            dst[i:i + len(s), 0] += s * g * l; dst[i:i + len(s), 1] += s * g * r
        else:
            dst[i:i + len(s)] += s * g
    bar = 60 / 84 * 4  # a touch faster for the short
    t, c = 0.0, 0
    while t < total:
        for k, n in enumerate(PROG[c % 4]):
            add(music, M.pad_note(n, 2 * bar + 1.0), t, 0.26, pan=(k - 1) * 0.45)
        add(music, M.pad_note(PROG[c % 4][0] - 24, 2 * bar + 0.6, 0.3), t, 0.5)
        if t > shots[0]['dur'] - 0.2:
            for b in range(8):
                if b % 2 == 0:
                    add(music, M.kick(), t + b * bar / 4, 0.6)
            for i in range(16):
                add(music, M.pluck(PROG[c % 4][i % 3] + 24), t + i * bar / 8, 0.06, pan=0.5 * math.sin(i))
        t += 2 * bar
        c += 1
    music = M.reverb(music, 2.6, 0.3)
    add(sfx, M.thud(), 0.9, 0.8); add(sfx, M.thud(), 2.3, 0.8); add(sfx, M.thud(), shots[-1]['start'] + 0.25, 1.0)
    for s in shots[1:]:
        add(sfx, M.whoosh(0.7), s['start'] - 0.3, 0.25)
        if s['id'] in KICK:
            add(sfx, M.paper(), s['start'] + 0.4, 0.3)
    for s in shots:
        src = VO / f"{s['id']}.mp3"
        wav = VO / f"{s['id']}.wav"
        subprocess.run([F.FFMPEG, '-y', '-loglevel', 'error', '-i', str(src), '-ac', '2', '-ar', str(M.SR), str(wav)], check=True)
        with wave.open(str(wav)) as w:
            a = np.frombuffer(w.readframes(w.getnframes()), np.int16).reshape(-1, 2).astype(np.float32) / 32768
        add(vo, a, s['start'] + OFFSET)
    env = np.convolve(np.abs(vo).max(1), np.ones(11025) / 11025, mode='same')
    env = np.clip(env / (env.max() + 1e-9) * 6, 0, 1)
    mixd = music * 0.55 * (1 - 0.5 * env)[:, None] + sfx * 0.7 + vo * 1.15
    end = int(total * M.SR)
    mixd[end - int(1.0 * M.SR):end] *= np.linspace(1, 0, int(1.0 * M.SR))[:, None]
    mixd = np.tanh(mixd[:end] * 1.1) / np.tanh(1.1)
    mixd /= np.abs(mixd).max() / 0.89
    out = BUILD / 'short_sound.wav'
    with wave.open(str(out), 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(M.SR); w.writeframes((mixd * 32767).astype(np.int16).tobytes())
    return out


def main():
    if len(sys.argv) > 1 and sys.argv[1] == 'vo':
        return voice()
    shots, total = schedule()
    if len(sys.argv) > 2 and sys.argv[1] == 'still':
        T = float(sys.argv[2])
        Image.fromarray(frame(T, shots, int(T * FPS))).save(BUILD / 'short_still.png')
        return print('still', T)
    silent = BUILD / 'short_silent.mp4'
    if len(sys.argv) > 1 and sys.argv[1] == 'sound':  # audio + mux only, video already rendered
        return mux(silent, soundtrack(shots, total), total)
    ff = subprocess.Popen([F.FFMPEG, '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '1080x1920', '-r', str(FPS), '-i', '-',
                           '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', str(silent)], stdin=subprocess.PIPE)
    with Pool(7, initializer=_init) as pool:
        for k, b in enumerate(pool.imap(_work, range(int(total * FPS)), chunksize=4)):
            ff.stdin.write(b)
            if k % 150 == 0:
                print(f'{k / FPS:5.1f}s / {total:.1f}s', flush=True)
    ff.stdin.close(); ff.wait()
    mux(silent, soundtrack(shots, total), total)


def mux(silent, snd, total):
    final = BUILD / 'TabHoarder_short.mp4'
    subprocess.run([F.FFMPEG, '-y', '-loglevel', 'error', '-i', str(silent), '-i', str(snd), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k',
                    '-shortest', '-movflags', '+faststart', str(final)], check=True)
    print('wrote', final, round(total, 1), 's')


if __name__ == '__main__':
    main()
