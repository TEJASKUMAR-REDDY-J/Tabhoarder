"""The TabHoarder product film: 16 shots on a manta-black stage, newspaper typography, 2.5D parallax,
real recorded footage in floating windows.
  python film.py --still 12.5            one frame at 12.5 s  -> build/still.png
  python film.py --sheet                 one frame per shot   -> build/sheet.jpg
  python film.py                         render build/film_silent.mp4 (audio is muxed by mix.py)
Shot lengths come from build/vo/timing.json when the voice-over exists, else from the script estimates."""
import argparse
import json
import math
import subprocess
import sys
from functools import lru_cache
from multiprocessing import Pool
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

from core import (W, H, FPS, PAPER, INK, RED, SOFT_RED, Cam, Clip, clamp, ease, ease_out, ease_back, keyed, lerp, place, stage,
                  finish, font, text_img, to_rgba, cursor_sprite, paste_rgba, ROOT)
import assets as A

BUILD = ROOT / 'video' / 'build'
FFMPEG = str(ROOT.parent / 'tools' / 'bin' / 'ffmpeg.exe')

# ---------------- the cut: (id, estimated seconds, voice-over line) ----------------
SHOTS = [
    ('open', 9, "Every day, you read more than a newspaper's worth of the web."),
    ('tabs', 10, "Forty tabs. A dozen half-read articles. And the one thing you needed, buried somewhere in there."),
    ('meet', 8, "Meet The TabHoarder. A newspaper desk, for every page you open."),
    ('pick', 11, "First, pick anything. The words you select. A block. An area. The whole page. Or every tab at once."),
    ('summary', 20, "Ask for the summary, and it's written as it arrives: a headline, the gist, the points that matter. Every answer is checked before you see it."),
    ('explain', 14, "Select a passage, and the desk follows you, live. Explain Simply turns the jargon into plain words, and decodes every term it finds."),
    ('translate', 7, "Any language you like. Here, Hindi, in seconds."),
    ('ask', 15, "Or simply ask, in your own words. It answers from the page, and shows you exactly where it read that, quoted, so you can trust it."),
    ('block', 13, "Click any block on the page. A table, a post, a picture. This one becomes a clean spreadsheet, instantly, and none of it ever leaves your browser."),
    ('picture', 14, "Drag a box over anything. A diagram, a chart, a screenshot. Gemini reads the picture itself, and writes out what it shows, numbers and all."),
    ('compare', 14, "Deep in research? Compare every open tab side by side, in one table, with a verdict at the end."),
    ('theme', 9, "And every site can look the way you like. Dark. Newsprint. Or back to the original, only for the sites you choose."),
    ('morgue', 15, "And everything you stopped to read is kept in the Morgue. Describe it vaguely, the way you remember it, and it finds it, in seconds."),
    ('hoard', 8, "Session done? Hoard the window. Every tab saved, ready to reopen whenever you are."),
    ('specs', 11, "Eleven Gemini tools. Twenty-one instant ones. Streaming, checked, and private by default."),
    ('end', 9, "The TabHoarder. All the news that fits your tabs."),
]
XFADE = 0.45


def load_timing():
    p = BUILD / 'vo' / 'timing.json'
    if p.exists():
        t = json.loads(p.read_text())
        return [(sid, t[sid]['shot'], line) for sid, _, line in SHOTS]
    return SHOTS


def schedule():
    shots, t = [], 0.0
    for sid, dur, line in load_timing():
        shots.append({'id': sid, 'start': t, 'dur': dur, 'line': line})
        t += dur
    return shots, t


# ---------------- shared props ----------------
SHEETS = [(A.sheet(i, dim=0.92), x, y, z, rz) for i, (x, y, z, rz) in enumerate([
    (-1250, -320, 2600, -6), (1300, 260, 2400, 5), (-300, 700, 3200, 3), (900, -760, 3000, -4), (-1500, 650, 2000, 8), (1700, -500, 1800, -7)])]


def drift_sheets(cv, cam, t, alpha=0.16, spin=1.0):
    for k, (img, x, y, z, rz) in enumerate(SHEETS):
        place(img, cv, cam, x + 40 * math.sin(t * 0.13 + k), y + 30 * math.cos(t * 0.11 + k), z, rz=rz + spin * 2 * math.sin(t * 0.07 + k),
              rx=8 * math.sin(k), ry=10 * math.cos(k), scale=1.0, alpha=alpha, blur=3)


def stamp(cv, cam, img, t, at, x=0, y=0, z=0, scale=1.0, alpha=1.0, dur=0.45):
    """Press stamp: drops from 1.35x with a slight overshoot and a quick ink fade-in."""
    if t < at:
        return
    k = (t - at) / dur
    s = scale * lerp(1.35, 1.0, ease_back(k, 1.2))
    place(img, cv, cam, x, y, z, scale=s, alpha=alpha * clamp(k * 2.2))


def kicker_card(cv, cam, t, dur, kicker, title, dek='', x=-600, y=300, z=0, width=600):
    c = A.card(kicker, title, dek, width=width, title_size=60)
    k = ease_out(clamp((t - 0.5) / 0.7))
    out = clamp((dur - t - 0.2) / 0.5)
    yy = y + (1 - k) * 160
    place(A.shadow_of(c), cv, cam, x + 12, yy + 12, z + 1, rz=-2, alpha=0.9 * k * out)
    place(c, cv, cam, x, yy, z, rz=-2, alpha=k * out)


# ---------------- the browser window built from real footage ----------------
BAR = 46


@lru_cache(None)
def window_chrome(pw, dw, h, url):
    im = Image.new('RGBA', (pw + dw, h + BAR), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, pw + dw - 1, h + BAR - 1), radius=18, fill=(26, 25, 23, 255))
    for i, c in enumerate([(236, 95, 88), (244, 190, 80), (98, 196, 98)]):
        d.ellipse((22 + i * 26, 16, 36 + i * 26, 30), fill=c + (255,))
    d.rounded_rectangle((pw // 2 - 330, 9, pw // 2 + 330, 37), radius=14, fill=(40, 38, 35, 255))
    d.text((pw // 2, 23), url, font=font('monol', 17), fill=(196, 190, 178), anchor='mm')
    d.text((pw + dw // 2, 23), 'THE DESK', font=font('mono', 15), fill=(196, 190, 178), anchor='mm')
    return np.array(im)


def corner_mask(h, w, r=18):
    m = np.full((h, w), 255, np.uint8)
    for (cx, cy) in [(r, r), (w - r - 1, r), (r, h - r - 1), (w - r - 1, h - r - 1)]:
        pass
    yy, xx = np.ogrid[:h, :w]
    for cx, cy in [(r, h - r - 1), (w - r - 1, h - r - 1)]:
        sel = ((xx - cx) ** 2 + (yy - cy) ** 2 > r * r) & (np.abs(xx - cx) <= r) & (np.abs(yy - cy) <= r)
        sel &= ((xx < r) | (xx > w - r - 1)) & (yy > h - r - 1)
        m[sel] = 0
    return m


_MASKS = {}


def window_tex(clip, ct, url='en.wikipedia.org', sweep=None, page_only=False, cursor=True):
    page, desk = clip.frame('page', ct), clip.frame('desk', ct)
    ph, pw = page.shape[:2]
    dh, dw = (desk.shape[:2] if desk is not None and not page_only else (ph, 0))
    base = window_chrome(pw, dw, ph, url).copy()
    base[BAR:BAR + ph, :pw, :3] = page
    base[BAR:BAR + ph, :pw, 3] = 255
    if dw:
        base[BAR:BAR + dh, pw:pw + dw, :3] = desk[:ph]
        base[BAR:BAR + dh, pw:pw + dw, 3] = 255
        base[BAR:, pw:pw + 2, :3] = (60, 57, 52)
    key = base.shape[:2]
    if key not in _MASKS:
        _MASKS[key] = corner_mask(*key)
    base[..., 3] = np.minimum(base[..., 3], _MASKS[key])
    rgb = np.ascontiguousarray(base[..., :3])
    # click ripples + cursor, in footage pixels
    if cursor:
        sc = pw / clip.cssw['page']
        for (tc, who, x, y) in clip.clicks:
            if 0 <= ct - tc < 0.45:
                k = (ct - tc) / 0.45
                cx = int(x * sc + (pw if who == 'desk' else 0)); cy = int(y * sc) + BAR
                cv2.circle(rgb, (cx, cy), int(10 + 46 * ease_out(k)), (179, 38, 30), max(1, int(5 * (1 - k))), cv2.LINE_AA)
        cur = clip.cursor(ct)
        if cur:
            _, who, x, y = cur
            if not (page_only and who == 'desk'):
                spr = cursor_sprite(1.25)
                paste_rgba(rgb, spr, int(x * sc + (pw if who == 'desk' else 0)) - 3, int(y * sc) + BAR - 2)
    base[..., :3] = rgb
    if sweep is not None and 0 <= sweep <= 1:  # a soft diagonal light sweep across the glass
        h, w = rgb.shape[:2]
        xx = np.arange(w, dtype=np.float32)[None, :] + np.arange(h, dtype=np.float32)[:, None] * 0.5
        pos = lerp(-0.3 * w, 1.5 * w, sweep)
        band = np.exp(-((xx - pos) / (w * 0.06)) ** 2)[..., None] * 0.22
        base[..., :3] = np.clip(rgb.astype(np.float32) + band * 255, 0, 255).astype(np.uint8)
    return base


WIN_SCALE = 0.72  # window world size: 2100 px footage -> ~1510 px


def put_window(cv, cam, tex, x=0, y=30, z=0, rx=0, ry=0, rz=0, alpha=1.0, scale=WIN_SCALE, reflect=True):
    h, w = tex.shape[:2]
    sh = A.soft_shadow(int(w * scale), int(h * scale), blur=70, strength=230)
    place(sh, cv, cam, x, y + 40, z + 30, rx=rx, ry=ry, rz=rz, alpha=0.85 * alpha)
    if reflect:  # floor reflection: flipped, faded, below the window
        ref = tex[::-1][: h // 3].copy()
        fade = np.linspace(0.20, 0, ref.shape[0], dtype=np.float32)[:, None]
        ref[..., 3] = (ref[..., 3] * fade).astype(np.uint8)
        place(ref, cv, cam, x, y + h * scale / 2 + ref.shape[0] * scale / 2 + 18, z, rx=rx, ry=ry, rz=rz, scale=scale, alpha=alpha)
    place(tex, cv, cam, x, y, z, rx=rx, ry=ry, rz=rz, scale=scale, alpha=alpha)


# desk centre relative to the window centre (world px) for push-ins
def desk_x(clip):
    pw = clip.frame('page', 0).shape[1]
    dw = clip.frame('desk', 0).shape[1]
    return ((pw + dw / 2) - (pw + dw) / 2) * WIN_SCALE


def page_x(clip, frac=0.5):
    pw = clip.frame('page', 0).shape[1]
    dw = clip.frame('desk', 0).shape[1]
    return (pw * frac - (pw + dw) / 2) * WIN_SCALE


# footage time inside a shot: hold the first frame for `lead`, play [cin, cout] across the shot, hold the end
def ftime(t, dur, cin, cout, lead=0.5, tail=0.8):
    span = max(0.1, dur - lead - tail)
    return cin + (cout - cin) * clamp((t - lead) / span)


# ---------------- shots ----------------
CLIPS = {}


def clip(name):
    if name not in CLIPS:
        CLIPS[name] = Clip(name)
    return CLIPS[name]


def shot_open(cv, t, d, fn):
    cam = Cam(z=lerp(-200, 120, t / d), x=40 * math.sin(t * 0.2))
    drift_sheets(cv, cam, t, alpha=0.22 * ease(t / 2.0))
    m = A.masthead(190)
    if t > 1.1:
        k = clamp((t - 1.1) / 0.5)
        stamp(cv, cam, m, t, 1.1, y=-60)
        w = int(m.shape[1] * 0.9 * ease_out(clamp((t - 1.7) / 0.8)))
        if w > 4:
            place(A.rule(w, 4), cv, cam, 0, 70, 0)
            place(A.rule(w, 2), cv, cam, 0, 82, 0)
        if t > 2.3:
            place(A.mono_line('Vol. II  ·  The desk edition  ·  December 2026', 24), cv, cam, 0, 120, 0, alpha=ease(clamp((t - 2.3) / 0.8)))
    out = clamp((d - t) / 0.6)
    cv *= 0.25 + 0.75 * out if t > d - 0.6 else 1


TAB_TITLES = ['James Webb Space Telescope', 'How row locks work', 'Q3 planning doc', 'Best laptops 2026', 'Flight to Bengaluru', 'Thread: database locks',
              'Hubble Space Telescope', 'Recipe: filter coffee', 'Pull request #412', 'React docs', 'Rust ownership', 'Monsoon update', 'Inbox (124)',
              'Sneaker sale', 'Weekend plans', 'Pixel 9 review', 'arXiv: attention', 'Budget sheet', 'Kubernetes ingress', 'Spitzer telescope']
TAB_COLORS = [(75, 111, 181), (226, 114, 91), (14, 138, 163), (217, 165, 63), (194, 88, 143), (94, 143, 62), (124, 107, 214), (154, 149, 138)]


def shot_tabs(cv, t, d, fn):
    cam = Cam(z=lerp(0, 900, ease(t / d)), yaw=lerp(-8, 6, t / d), pitch=4)
    drift_sheets(cv, cam, t, alpha=0.12)
    n = 64
    for i in range(n):
        col, row = i % 8, i // 8
        appear = 0.15 + i * 0.07
        if t < appear:
            continue
        k = ease_out(clamp((t - appear) / 0.5))
        x = (col - 3.5) * 330 + (row % 2) * 110
        y = (row - 3.5) * 92
        z = 600 + (i * 137 % 900) - k * 300
        place(A.tab_pill(TAB_TITLES[i % len(TAB_TITLES)], TAB_TITLES[i % len(TAB_TITLES)][0], TAB_COLORS[i % 8]), cv, cam, x, y, z,
              ry=6 * math.sin(i), alpha=0.85 * k)
    cv *= 0.55 if t > 2.2 else 1  # dim the wall under the headlines
    count = min(47, int(max(0, t - 0.4) * 22))
    stamp(cv, cam := Cam(), A.headline(f'{count} tabs open.', 120, PAPER), t, 2.2, y=-60)
    stamp(cv, cam, A.headline('Read it. Lost it.', 120, SOFT_RED, italic=True), t, 5.2, y=90)


def shot_meet(cv, t, d, fn):
    cam = Cam(z=lerp(-260, 60, ease(t / d)), x=lerp(-60, 60, t / d))
    drift_sheets(cv, cam, t, alpha=0.16)
    pw, ph = 1320, 757
    k = ease_out(clamp(t / 1.1), 4)
    ry = lerp(-75, -6, k) + 2 * math.sin(t * 0.6)
    front = front_page()
    place(A.soft_shadow(pw, ph, 80, 230), cv, cam, 0, 40, 40, ry=ry, rx=4, alpha=k)
    place(front, cv, cam, 0, 0, 0, ry=ry, rx=4, scale=pw / front.shape[1], alpha=k)


@lru_cache(None)
def front_page():
    w, h = 1500, 860
    im = A._paper(w, h)
    d = ImageDraw.Draw(im)
    m = text_img('The TabHoarder', font('mast', 120), fill=INK)
    im.alpha_composite(m, ((w - m.width) // 2, 28))
    d.line((60, 196, w - 60, 196), fill=INK, width=3)
    for i, s in enumerate(['VOL. II · CHROME EXTENSION', 'FREE · RUNS IN YOUR BROWSER', 'PRIVATE BY DEFAULT']):
        d.text(([70, w // 2, w - 70][i], 214), s, font=font('mono', 20), fill=INK, anchor=['lm', 'mm', 'rm'][i])
    d.line((60, 232, w - 60, 232), fill=INK, width=3)
    d.line((60, 240, w - 60, 240), fill=INK, width=2)
    d.text((70, 280), 'EXTRA! EXTRA!', font=font('mono', 24), fill=RED)
    y = 320
    for l in ['A newspaper desk', 'for every web page.']:
        d.text((66, y), l, font=font('head', 96, 860), fill=INK)
        y += 106
    d.text((70, y + 16), 'Pick anything on a page. Pick a tool. Read the answer, right beside it.', font=font('bodyi', 34), fill=(93, 88, 78))
    # three abstract columns below
    for c in range(3):
        x = 70 + c * 460
        for r in range(9):
            d.rectangle((x, 640 + r * 20, x + 420 - (r == 8) * 140, 647 + r * 20), fill=(160, 153, 140))
    return A.to_rgba(im)


@lru_cache(None)
def vo_cues(sid, keys, fallback):
    """Times (in the shot) when the voice says each key word, so motion lands on the word."""
    p = BUILD / 'vo' / 'timing.json'
    if not p.exists():
        return fallback
    t = json.loads(p.read_text())[sid]
    out, i = [], 0
    for k in keys:
        hit = next((w for w in t['words'][i:] if w[2].lower().strip('.,?!') == k), None)
        out.append(t['offset'] + hit[0] if hit else fallback[len(out)])
        if hit:
            i = t['words'].index(hit) + 1
    return out


PICKS = [('¶', 'Selection', 'The words you select. The desk follows live.'), ('▣', 'Block', 'Click a paragraph, table, picture or post.'),
         ('⌗', 'Area', 'Drag a box over anything, charts too.'), ('▤', 'Page', 'The whole page: text, tables, links.'), ('⧉', 'Tabs', 'Every tab in the window.')]


def shot_pick(cv, t, d, fn):
    cam = Cam(z=lerp(-80, 140, ease(t / d)), yaw=lerp(-5, 5, t / d))
    drift_sheets(cv, cam, t, alpha=0.12)
    place(A.mono_line('Chapter I', 24, SOFT_RED), cv, cam, 0, -400, 0, alpha=ease(clamp(t / 0.6)))
    place(A.headline('Pick anything.', 96, PAPER, italic=True), cv, cam, 0, -320, 0, alpha=ease(clamp((t - 0.2) / 0.6)))
    word_times = vo_cues('pick', ('words', 'block', 'area', 'whole', 'every'), (1.8, 3.4, 4.4, 5.4, 6.8))
    for i, (g, n, l) in enumerate(PICKS):
        at = word_times[i] - 0.5
        if t < at:
            continue
        k = ease_out(clamp((t - at) / 0.7), 4)
        x = (i - 2) * 340
        z = lerp(900, 0, k) + 30 * abs(i - 2)
        lift = -26 if abs(t - word_times[i] - 0.4) < 0.9 else 0
        tile = A.pick_tile(g, n, l)
        place(A.shadow_of(tile), cv, cam, x + 10, 120 + 10 + lift, z + 1, ry=(i - 2) * -7, alpha=0.9 * k)
        place(tile, cv, cam, x, 120 + lift, z, ry=(i - 2) * -7, rx=lerp(40, 0, k), alpha=k)


def demo(cv, t, d, fn, name, keys, cin, cout, kick=None, url='en.wikipedia.org', page_only=False, ry0=-14, sweep_at=0.15):
    """A real-footage shot. keys: [(time_frac, (camx, camy, camz, yaw, pitch))] eased."""
    c = clip(name)
    ct = ftime(t, d, cin, cout)
    cx, cy, cz, yaw, pitch = keyed([(f * d, v) for f, v in keys], t)
    cam = Cam(x=cx, y=cy, z=cz, yaw=yaw, pitch=pitch)
    drift_sheets(cv, Cam(x=cx * 0.3, y=cy * 0.3, z=cz * 0.2, yaw=yaw), t, alpha=0.10)
    enter = ease_out(clamp(t / 0.9), 4)
    sw = (t / d - sweep_at) / 0.25
    tex = window_tex(c, ct, url=url, sweep=sw if 0 <= sw <= 1 else None, page_only=page_only)
    put_window(cv, cam, tex, y=lerp(120, 20, enter), ry=ry0 * (1 - enter) + 3 * math.sin(t * 0.25), rx=2, alpha=enter)
    if kick:  # caption card floats in front of the window (screen-locked, with a hint of parallax)
        kicker_card(cv, Cam(x=cx * 0.04, y=cy * 0.04, yaw=yaw * 0.3), t, d, *kick)


def shot_summary(cv, t, d, fn):
    c = clip('summary')
    dx = desk_x(c)
    demo(cv, t, d, fn, 'summary', [(0, (0, 0, -120, -4, 2)), (0.28, (0, 0, 0, 0, 0)), (0.42, (dx, -40, 520, 3, 0)), (0.85, (dx, 140, 600, 2, 0)), (1, (dx, 160, 560, 2, 0))],
         0.4, c.duration - 0.3, kick=('✦ Summarise', 'Written as it arrives.', 'Headline, gist, the points that matter.'))


def shot_explain(cv, t, d, fn):
    c = clip('explain')
    demo(cv, t, d, fn, 'explain', [(0, (page_x(c, 0.45), 0, 420, -3, 0)), (0.45, (page_x(c, 0.5), 0, 420, -2, 0)), (0.6, (desk_x(c), 60, 520, 3, 0)), (1, (desk_x(c), 170, 560, 2, 0))],
         0.3, c.duration - 0.3, kick=('Selection', 'The desk follows you.', 'Explain Simply decodes the jargon.'))


def shot_translate(cv, t, d, fn):
    c = clip('translate')
    demo(cv, t, d, fn, 'translate', [(0, (desk_x(c), 40, 560, 2, 0)), (1, (desk_x(c), 120, 640, -1, 0))], 0.2, c.duration - 0.2,
         kick=('Translate', 'Any language.', 'Here, Hindi.'))


def shot_ask(cv, t, d, fn):
    c = clip('ask')
    demo(cv, t, d, fn, 'ask', [(0, (0, 0, 0, -3, 0)), (0.2, (desk_x(c), -60, 520, 2, 0)), (0.7, (desk_x(c), 80, 600, 2, 0)), (1, (desk_x(c), 200, 600, 1, 0))],
         0.3, c.duration - 0.3, kick=('Ask about it', 'Answers, with evidence.', 'Quoted straight from the page.'))


def shot_block(cv, t, d, fn):
    c = clip('block')
    demo(cv, t, d, fn, 'block', [(0, (0, 0, -60, -4, 0)), (0.25, (page_x(c, 0.62), 0, 380, -2, 0)), (0.55, (page_x(c, 0.62), 0, 380, -2, 0)), (0.7, (desk_x(c), 60, 520, 3, 0)), (1, (desk_x(c), 120, 540, 2, 0))],
         0.3, c.duration - 0.3, kick=('Chapter II · Instant tools', 'Table to spreadsheet.', 'Nothing leaves your browser.'))


def shot_picture(cv, t, d, fn):
    c = clip('picture')
    demo(cv, t, d, fn, 'picture', [(0, (page_x(c, 0.5), 0, 300, -3, 0)), (0.45, (page_x(c, 0.5), 0, 360, -2, 0)), (0.6, (desk_x(c), 40, 520, 3, 0)), (1, (desk_x(c), 140, 560, 2, 0))],
         0.3, c.duration - 0.3, kick=('Read the picture', 'Charts and screenshots count.', 'Text and numbers, read from pixels.'))


def shot_compare(cv, t, d, fn):
    c = clip('compare')
    demo(cv, t, d, fn, 'compare', [(0, (0, 0, -100, -5, 0)), (0.25, (desk_x(c), 0, 500, 3, 0)), (1, (desk_x(c), 160, 580, 2, 0))],
         0.3, c.duration - 0.2, kick=('Compare tabs', 'Every tab, side by side.', 'With a verdict.'))


def shot_theme(cv, t, d, fn):
    c = clip('theme')
    demo(cv, t, d, fn, 'theme', [(0, (0, 0, -80, -4, 0)), (0.5, (page_x(c, 0.5), 0, 160, -2, 0)), (1, (0, 0, 40, 3, 0))],
         0.3, c.duration - 0.3, kick=('Page theme', 'Your sites, your look.', 'Dark, light or newsprint. One site at a time.'))


def shot_morgue(cv, t, d, fn):
    c = clip('morgue')
    demo(cv, t, d, fn, 'morgue', [(0, (0, 0, -100, -4, 0)), (0.3, (page_x(c, 0.5) + 60, -80, 380, -1, 0)), (1, (page_x(c, 0.5) + 60, -40, 460, 1, 0))],
         0.3, c.duration - 0.2, kick=('Chapter III · The Morgue', 'It remembers what you read.', 'Ask vaguely. It finds it.'), url='The Morgue', page_only=True)


def shot_hoard(cv, t, d, fn):
    c = clip('hoard')
    demo(cv, t, d, fn, 'hoard', [(0, (desk_x(c), 0, 380, 2, 0)), (1, (desk_x(c), 80, 520, -2, 0))], 0.3, c.duration - 0.2,
         kick=('Hoard this window', 'Every tab, saved.', 'Reopen the whole session later.'))


SPECS = [('11', 'Gemini desk', 'tools that stream in'), ('21', 'Quick tools', 'instant, never sent'), ('5', 'Ways to pick', 'selection to tabs'),
         ('1', 'Retry, max', 'every reply validated'), ('3', 'Backup models', 'when one is busy'), ('0', 'Calls', 'while you browse')]


def shot_specs(cv, t, d, fn):
    cam = Cam(z=lerp(-120, 160, ease(t / d)), yaw=lerp(-6, 6, t / d), pitch=lerp(3, -2, t / d))
    drift_sheets(cv, cam, t, alpha=0.12)
    place(A.headline('Everything fits.', 84, PAPER, italic=True), cv, cam, 0, -420, 0, alpha=ease(clamp(t / 0.6)))
    for i, (num, label, sub) in enumerate(SPECS):
        at = 0.4 + i * 0.35
        if t < at:
            continue
        k = ease_out(clamp((t - at) / 0.7), 4)
        val = int(round(int(num) * ease_out(clamp((t - at) / 1.2))))
        cardimg = A.number_card(str(val), label, sub)
        col, row = i % 3, i // 3
        x, y = (col - 1) * 570, -80 + row * 340
        z = lerp(700, 0, k) + 60 * row
        place(A.shadow_of(cardimg), cv, cam, x + 12, y + 12, z + 1, ry=(col - 1) * -6, alpha=0.9 * k)
        place(cardimg, cv, cam, x, y, z, ry=(col - 1) * -6, rx=lerp(30, 0, k), alpha=k)


def shot_end(cv, t, d, fn):
    cam = Cam(z=lerp(0, 100, t / d))
    drift_sheets(cv, cam, t, alpha=0.14 * clamp((d - t) / 1.5))
    m = A.masthead(200)
    stamp(cv, cam, m, t, 0.3, y=-110)
    if t > 1.0:
        w = int(m.shape[1] * 0.95 * ease_out(clamp((t - 1.0) / 0.8)))
        if w > 4:
            place(A.rule(w, 4), cv, cam, 0, 10, 0); place(A.rule(w, 2), cv, cam, 0, 22, 0)
    place(A.headline('All the news that fits your tabs.', 64, PAPER, italic=True), cv, cam, 0, 100, 0, alpha=ease(clamp((t - 1.6) / 0.8)))
    place(A.mono_line('github.com/TEJASKUMAR-REDDY-J/Tabhoarder', 24, SOFT_RED), cv, cam, 0, 210, 0, alpha=ease(clamp((t - 2.6) / 0.8)))
    place(A.mono_line('Free · Chrome · Open the desk with Alt+K', 20, (170, 164, 152)), cv, cam, 0, 260, 0, alpha=ease(clamp((t - 3.2) / 0.8)))
    if t > d - 1.2:
        cv *= clamp((d - t) / 1.2)


RENDER = {'open': shot_open, 'tabs': shot_tabs, 'meet': shot_meet, 'pick': shot_pick, 'summary': shot_summary, 'explain': shot_explain,
          'translate': shot_translate, 'ask': shot_ask, 'block': shot_block, 'picture': shot_picture, 'compare': shot_compare,
          'theme': shot_theme, 'morgue': shot_morgue, 'hoard': shot_hoard, 'specs': shot_specs, 'end': shot_end}


def render_shot(sh, t, fn):
    cv = stage(fn)
    RENDER[sh['id']](cv, t, sh['dur'], fn)
    return cv


def frame_at(T, shots, fn):
    i = max(k for k, s in enumerate(shots) if s['start'] <= T + 1e-9)
    sh = shots[i]
    t = T - sh['start']
    cv = render_shot(sh, t, fn)
    # cross-dissolve from the previous shot (except into/out of title cards that cut on the beat)
    if i > 0 and t < XFADE and sh['id'] not in ('tabs', 'meet'):
        prev = shots[i - 1]
        pv = render_shot(prev, prev['dur'] + t, fn)
        k = ease(t / XFADE)
        cv = pv * (1 - k) + cv * k
    return finish(cv, fn)


# ---------------- render ----------------
_SHOTS = None


def _init():
    global _SHOTS
    _SHOTS, _ = schedule()


def _work(fn):
    return frame_at(fn / FPS, _SHOTS, fn).tobytes()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--still', type=float)
    ap.add_argument('--sheet', action='store_true')
    ap.add_argument('--from', dest='t0', type=float, default=0)
    ap.add_argument('--to', dest='t1', type=float)
    ap.add_argument('--jobs', type=int, default=6)
    ap.add_argument('--out', default=str(BUILD / 'film_silent.mp4'))
    a = ap.parse_args()
    BUILD.mkdir(parents=True, exist_ok=True)
    shots, total = schedule()
    if a.still is not None:
        Image.fromarray(frame_at(a.still, shots, int(a.still * FPS))).save(BUILD / 'still.png')
        return print('still', a.still)
    if a.sheet:
        ims = []
        for s in shots:
            T = s['start'] + s['dur'] * 0.6
            ims.append(Image.fromarray(frame_at(T, shots, int(T * FPS))).resize((480, 270)))
        sheet = Image.new('RGB', (480 * 4, 270 * 4))
        for k, im in enumerate(ims):
            sheet.paste(im, ((k % 4) * 480, (k // 4) * 270))
        sheet.save(BUILD / 'sheet.jpg', quality=85)
        return print('sheet', total)
    f0, f1 = int(a.t0 * FPS), int((a.t1 or total) * FPS)
    ff = subprocess.Popen([FFMPEG, '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                           '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', a.out], stdin=subprocess.PIPE)
    with Pool(a.jobs, initializer=_init) as pool:
        for k, b in enumerate(pool.imap(_work, range(f0, f1), chunksize=4)):
            ff.stdin.write(b)
            if k % 150 == 0:
                print(f'{(f0 + k) / FPS:6.1f}s / {f1 / FPS:.1f}s', flush=True)
    ff.stdin.close()
    ff.wait()
    print('wrote', a.out, f'{(f1 - f0) / FPS:.1f}s')


if __name__ == '__main__':
    main()
