"""Soundtrack, synthesised here (no stock audio): pads, sub, pulse and plucks that follow the cut, press/whoosh/
paper sound effects on the visual beats, mouse clicks and key ticks taken from the recorded input, and the
ElevenLabs voice-over with the music ducked under it. Then muxed onto build/film_silent.mp4.
  python mix.py   ->  build/soundtrack.wav, build/TabHoarder_film.mp4"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.signal import fftconvolve, butter, sosfilt

sys.path.insert(0, str(Path(__file__).parent))
from film import schedule, BUILD, FFMPEG, ROOT  # noqa: E402

SR = 44100
shots, TOTAL = schedule()
N = int((TOTAL + 1.0) * SR)
rng = np.random.default_rng(11)
at = {s['id']: s['start'] for s in shots}
dur = {s['id']: s['dur'] for s in shots}


def buf():
    return np.zeros((N, 2), np.float32)


def add(dst, sig, t, gain=1.0, pan=0.0):
    i = int(t * SR)
    if i >= N or i < 0:
        return
    s = sig[: N - i]
    if s.ndim == 1:
        l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        dst[i:i + len(s), 0] += s * gain * l * 1.41
        dst[i:i + len(s), 1] += s * gain * r * 1.41
    else:
        dst[i:i + len(s)] += s * gain


def env_adsr(n, a, r, sustain=1.0):
    e = np.full(n, sustain, np.float32)
    na, nr = int(a * SR), int(r * SR)
    e[:na] = np.linspace(0, sustain, na)
    if nr:
        e[-nr:] *= np.linspace(1, 0, nr)
    return e


def lp(x, hz, order=2):
    return sosfilt(butter(order, hz, 'low', fs=SR, output='sos'), x, axis=0).astype(np.float32)


def bp(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], 'band', fs=SR, output='sos'), x, axis=0).astype(np.float32)


def hz(note):  # MIDI -> Hz
    return 440.0 * 2 ** ((note - 69) / 12)


def pad_note(midi, length, bright=1.0):
    t = np.arange(int(length * SR)) / SR
    f = hz(midi)
    s = np.zeros_like(t)
    for det in (-0.12, 0.0, 0.11):  # chorus of three detuned voices with soft harmonics
        ff = f * 2 ** (det / 12)
        s += np.sin(2 * np.pi * ff * t) + 0.35 * bright * np.sin(2 * np.pi * 2 * ff * t) + 0.12 * bright * np.sin(2 * np.pi * 3 * ff * t)
    return (s / 4.5 * env_adsr(len(t), min(1.8, length * 0.4), min(1.6, length * 0.35))).astype(np.float32)


def pluck(midi, length=1.6):
    t = np.arange(int(length * SR)) / SR
    f = hz(midi)
    s = (np.sin(2 * np.pi * f * t) + 0.4 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t * 6) + 0.15 * np.sin(2 * np.pi * 3 * f * t) * np.exp(-t * 9))
    return (s * np.exp(-t * 3.2) * env_adsr(len(t), 0.004, 0.05)).astype(np.float32)


def kick(length=0.5):
    t = np.arange(int(length * SR)) / SR
    f = 42 + 70 * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) * np.exp(-t * 7)).astype(np.float32)


def thud():  # printing-press stamp: low body + papery transient
    t = np.arange(int(0.9 * SR)) / SR
    body = np.sin(2 * np.pi * (48 + 30 * np.exp(-t * 20)) * t) * np.exp(-t * 6)
    n = lp(rng.normal(0, 1, len(t)).astype(np.float32), 2500) * np.exp(-t * 30)
    return (body * 0.9 + n * 0.5).astype(np.float32)


def whoosh(length=0.7, up=True):
    n = rng.normal(0, 1, int(length * SR)).astype(np.float32)
    out = np.zeros_like(n)
    seg = len(n) // 12
    for k in range(12):  # stepped band sweep
        f = 400 * (8 ** ((k if up else 11 - k) / 11))
        out[k * seg:(k + 1) * seg] = bp(n[k * seg:(k + 1) * seg + 0], max(60, f * 0.6), min(16000, f * 1.6))[: seg]
    e = np.sin(np.linspace(0, np.pi, len(n))) ** 1.5
    return lp(out * e, 9000) * 1.6


def paper(length=0.35):
    n = rng.normal(0, 1, int(length * SR)).astype(np.float32)
    crackle = (rng.random(len(n)) > 0.985) * rng.normal(0, 3, len(n))
    s = bp(n * 0.6 + crackle.astype(np.float32), 1800, 9000) * np.exp(-np.linspace(0, 6, len(n)))
    return s.astype(np.float32)


def click():
    t = np.arange(int(0.05 * SR)) / SR
    return (bp(rng.normal(0, 1, len(t)).astype(np.float32), 1500, 6000) * np.exp(-t * 160) * 0.8).astype(np.float32)


def tick():
    t = np.arange(int(0.03 * SR)) / SR
    return (bp(rng.normal(0, 1, len(t)).astype(np.float32), 2500, 8000) * np.exp(-t * 220) * 0.5).astype(np.float32)


def reverb(x, secs=2.8, wet=0.28):
    n = int(secs * SR)
    ir = np.stack([rng.normal(0, 1, n) * np.exp(-np.linspace(0, 7, n)) for _ in range(2)], 1).astype(np.float32)
    ir = lp(ir, 6000)
    ir /= np.sqrt((ir ** 2).sum(0))
    y = np.stack([fftconvolve(x[:, c], ir[:, c])[: len(x)] for c in range(2)], 1).astype(np.float32)
    return x * (1 - wet) + y * wet * 2.2


def main():
    # ---------------- music ----------------
    music = buf()
    BAR = 60 / 72 * 4                      # 72 bpm, 4/4
    PROG = [(57, 60, 64), (53, 57, 60), (48, 52, 55), (55, 59, 62)]   # Am  F  C  G (triads, MIDI)
    groove0, groove1 = at['pick'], at['specs'] + dur['specs']
    # intro: a low drone + air
    drone = pad_note(45, at['meet'] + 1.0, bright=0.4) * 0.9
    add(music, drone, 0.0, 0.5)
    air = lp(rng.normal(0, 1, int(at['meet'] * SR)).astype(np.float32), 900) * np.linspace(0, 1, int(at['meet'] * SR)) ** 2
    add(music, air, 0.0, 0.05)
    # tension in the tab wall: a rising clock tick
    for k in range(int(dur['tabs'] / 0.25)):
        add(music, tick(), at['tabs'] + k * 0.25, 0.15 + 0.5 * k / (dur['tabs'] / 0.25), pan=0.3 if k % 2 else -0.3)
    # chords from "meet" to the end
    t, c = at['meet'], 0
    while t < TOTAL - 0.5:
        length = min(2 * BAR, TOTAL - t + 2.5)
        for k, n in enumerate(PROG[c % 4]):
            add(music, pad_note(n, length + 1.2, bright=0.9), t, 0.28, pan=(k - 1) * 0.45)
        add(music, pad_note(PROG[c % 4][0] - 24, length + 0.8, bright=0.3), t, 0.55)     # sub
        if groove0 <= t < groove1:  # pulse + arpeggio while the product is on screen
            for b in range(8):
                bt = t + b * BAR / 4
                if b % 2 == 0:
                    add(music, kick(), bt, 0.55)
            arp = [PROG[c % 4][i % 3] + 12 * (1 + (i // 3) % 2) for i in range(16)]
            for i, n in enumerate(arp):
                add(music, pluck(n), t + i * BAR / 8, 0.075 if at['specs'] <= t else 0.055, pan=0.5 * np.sin(i))
        t += 2 * BAR
        c += 1
    music = reverb(music, 3.2, 0.35)

    # ---------------- sound effects on the visual beats ----------------
    sfx = buf()
    add(sfx, thud(), at['open'] + 1.1, 0.9)
    add(sfx, thud(), at['tabs'] + 2.2, 0.75)
    add(sfx, thud(), at['tabs'] + 5.2, 0.75)
    add(sfx, thud(), at['end'] + 0.3, 1.0)
    for s in shots[1:]:
        add(sfx, whoosh(0.8, up=True), s['start'] - 0.35, 0.22, pan=-0.2)
    add(sfx, whoosh(1.1, up=False), at['meet'] + 0.1, 0.35)
    for k in range(5):  # pick tiles landing
        pass
    pt = json.loads((BUILD / 'vo' / 'timing.json').read_text())
    for s in shots:  # paper rustle when the caption card flies in
        if s['id'] in ('summary', 'explain', 'translate', 'ask', 'block', 'picture', 'compare', 'theme', 'morgue', 'hoard'):
            add(sfx, paper(), s['start'] + 0.55, 0.35, pan=-0.4)
    for k in range(6):
        add(sfx, paper(0.25), at['specs'] + 0.45 + k * 0.35, 0.25, pan=(k % 3 - 1) * 0.5)
    # mouse clicks and typing from the recording, mapped through each shot's footage timing
    DEMO = {'summary': (0.4, 0.3), 'explain': (0.3, 0.3), 'translate': (0.2, 0.2), 'ask': (0.3, 0.3), 'block': (0.3, 0.3), 'picture': (0.3, 0.3),
            'compare': (0.3, 0.2), 'theme': (0.3, 0.3), 'morgue': (0.3, 0.2), 'hoard': (0.3, 0.2)}
    for sid, (cin, cend) in DEMO.items():
        tl = json.loads((ROOT / 'video' / 'rec' / sid / 'timeline.json').read_text())
        cdur = tl['duration'] / 1000
        cout = cdur - cend
        span = dur[sid] - 0.5 - 0.8
        speed = (cout - cin) / span
        to_shot = lambda ct: 0.5 + (ct - cin) / speed
        for e in tl['events']:
            ct = e['t'] / 1000
            if not (cin <= ct <= cout):
                continue
            if e['k'] in ('click', 'down', 'up'):
                add(sfx, click(), at[sid] + to_shot(ct), 0.5, pan=0.25)
            if e['k'] == 'type':
                for j in range(len(e['text'])):
                    tt = ct + j * (1 / 14 + 0.02)
                    if tt <= cout:
                        add(sfx, tick(), at[sid] + to_shot(tt), 0.35, pan=0.2)
    sfx = reverb(sfx, 1.6, 0.18)

    # ---------------- voice-over ----------------
    vo = buf()
    for s in shots:
        wav = BUILD / 'vo' / f"{s['id']}.wav"
        subprocess.run([FFMPEG, '-y', '-loglevel', 'error', '-i', str(BUILD / 'vo' / f"{s['id']}.mp3"), '-ac', '2', '-ar', str(SR), str(wav)], check=True)
        import wave
        with wave.open(str(wav)) as w:
            a = np.frombuffer(w.readframes(w.getnframes()), np.int16).reshape(-1, 2).astype(np.float32) / 32768
        add(vo, a, s['start'] + pt[s['id']]['offset'], 1.0)
    vo = reverb(vo, 0.9, 0.06)

    # duck the music under the voice
    level = np.abs(vo).max(1)
    win = int(0.25 * SR)
    env = np.convolve(level, np.ones(win) / win, mode='same')
    env = np.clip(env / (env.max() + 1e-9) * 6, 0, 1)
    env = np.convolve(env, np.ones(int(0.4 * SR)) / int(0.4 * SR), mode='same')
    duck = (1 - 0.5 * env)[:, None]

    mix = music * 0.55 * duck + sfx * 0.7 + vo * 1.15
    fade = int(2.5 * SR)
    end = int(TOTAL * SR)
    mix[end - fade:end] *= np.linspace(1, 0, fade)[:, None]
    mix[end:] = 0
    mix = np.tanh(mix * 1.1) / np.tanh(1.1)          # soft limiter
    mix /= np.abs(mix).max() / 0.89                   # about -1 dBFS peak
    mix = mix[: end + int(0.2 * SR)]

    import wave
    out = BUILD / 'soundtrack.wav'
    with wave.open(str(out), 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((mix * 32767).astype(np.int16).tobytes())
    print('soundtrack', round(len(mix) / SR, 1), 's')

    film = BUILD / 'film_silent.mp4'
    if film.exists():
        final = BUILD / 'TabHoarder_film.mp4'
        subprocess.run([FFMPEG, '-y', '-loglevel', 'error', '-i', str(film), '-i', str(out), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k',
                        '-shortest', '-movflags', '+faststart', str(final)], check=True)
        print('wrote', final)


if __name__ == '__main__':
    main()
