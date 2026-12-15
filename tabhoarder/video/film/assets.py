"""Newsprint props for the film, drawn once with the extension's own fonts (all RGBA numpy arrays)."""
import random
from functools import lru_cache

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from core import PAPER, INK, RED, font, text_img, wrap_lines, to_rgba

DARK_INK = (35, 33, 29)


def _paper(w, h, edge=True, tone=PAPER):
    im = Image.new('RGBA', (w, h), tone + (255,))
    noise = (np.random.default_rng(w * 7 + h).normal(0, 5, (h, w))).astype(np.int16)
    a = np.array(im).astype(np.int16)
    a[..., :3] = np.clip(a[..., :3] + noise[..., None], 0, 255)
    im = Image.fromarray(a.astype(np.uint8))
    if edge:
        ImageDraw.Draw(im).rectangle((0, 0, w - 1, h - 1), outline=INK + (255,), width=3)
    return im


@lru_cache(None)
def masthead(size=170, color=PAPER):
    return to_rgba(text_img('The TabHoarder', font('mast', size), fill=color, pad=10))


@lru_cache(None)
def mono_line(text, size=26, color=PAPER, tracking=4):
    return to_rgba(text_img(text.upper(), font('mono', size), fill=color, tracking=tracking))


@lru_cache(None)
def headline(text, size=84, color=PAPER, width=1500, italic=False, weight=820, align='center'):
    f = font('headi' if italic else 'head', size, weight)
    lines = wrap_lines(text, f, width)
    imgs = [text_img(l, f, fill=color, pad=4) for l in lines]
    w = max(i.width for i in imgs)
    lh = int(size * 1.08)
    im = Image.new('RGBA', (w, lh * len(imgs) + 16), (0, 0, 0, 0))
    for k, l in enumerate(imgs):
        x = (w - l.width) // 2 if align == 'center' else 0
        im.alpha_composite(l, (x, k * lh))
    return to_rgba(im)


@lru_cache(None)
def card(kicker, title, dek='', width=760, title_size=58):
    """A newsprint card: red kicker, Playfair headline, italic dek, ink border, hard shadow drawn separately."""
    fk, ft, fd = font('mono', 22), font('head', title_size, 820), font('bodyi', 28)
    tl = wrap_lines(title, ft, width - 80)
    dl = wrap_lines(dek, fd, width - 80) if dek else []
    h = 40 + 34 + 14 + len(tl) * int(title_size * 1.1) + (16 + len(dl) * 38 if dl else 0) + 40
    im = _paper(width, h)
    d = ImageDraw.Draw(im)
    y = 36
    x = 40
    for ch in kicker.upper():
        d.text((x, y), ch, font=fk, fill=RED)
        x += d.textlength(ch, font=fk) + 4
    y += 34
    d.line((40, y, 40 + 120, y), fill=INK, width=3)
    y += 14
    for l in tl:
        d.text((40, y), l, font=ft, fill=INK)
        y += int(title_size * 1.1)
    if dl:
        y += 16
        for l in dl:
            d.text((40, y), l, font=fd, fill=(93, 88, 78))
            y += 38
    return to_rgba(im)


def shadow_of(img, offset=14):
    """Hard newspaper shadow: an ink-black plate the size of the card."""
    h, w = img.shape[:2]
    s = np.zeros((h, w, 4), np.uint8)
    s[..., :3] = 0
    s[..., 3] = 235
    return s


@lru_cache(None)
def soft_shadow(w, h, blur=60, strength=200):
    pad = blur * 2
    im = Image.new('L', (w + pad * 2, h + pad * 2), 0)
    ImageDraw.Draw(im).rectangle((pad, pad, pad + w, pad + h), fill=strength)
    im = im.filter(ImageFilter.GaussianBlur(blur))
    a = np.zeros((im.height, im.width, 4), np.uint8)
    a[..., 3] = np.array(im)
    return a


@lru_cache(None)
def sheet(seed=0, w=900, h=1200, dim=1.0):
    """An abstract newspaper page: masthead, rules, headline bars and grey column lines (no fake words)."""
    rnd = random.Random(seed)
    im = _paper(w, h, edge=False, tone=tuple(int(c * dim) for c in PAPER))
    d = ImageDraw.Draw(im)
    m = text_img('The TabHoarder', font('mast', 70), fill=INK)
    im.alpha_composite(m, ((w - m.width) // 2, 30))
    d.line((40, 128, w - 40, 128), fill=INK, width=3)
    d.line((40, 140, w - 40, 140), fill=INK, width=2)
    y = 170
    ncol = 3
    cw = (w - 80 - (ncol - 1) * 24) // ncol
    # a big headline bar block
    for k in range(2):
        d.rectangle((40, y, 40 + rnd.randint(int(w * 0.5), w - 80), y + 34), fill=(58, 55, 49))
        y += 50
    y += 10
    for c in range(ncol):
        x = 40 + c * (cw + 24)
        yy = y
        while yy < h - 50:
            if rnd.random() < 0.08:  # a sub-headline or a picture box
                if rnd.random() < 0.5:
                    bh = rnd.randint(110, 220)
                    d.rectangle((x, yy, x + cw, yy + bh), fill=(196, 189, 174))
                    yy += bh + 14
                else:
                    d.rectangle((x, yy, x + int(cw * 0.8), yy + 18), fill=(70, 66, 60))
                    yy += 30
            ln = cw if rnd.random() > 0.15 else int(cw * rnd.uniform(0.4, 0.9))
            d.rectangle((x, yy, x + ln, yy + 7), fill=(150, 144, 132))
            yy += 16
        if c < ncol - 1:
            d.line((x + cw + 12, y, x + cw + 12, h - 50), fill=(120, 114, 104), width=1)
    return to_rgba(im)


@lru_cache(None)
def tab_pill(title, letter, color):
    w, h = 300, 54
    im = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, w - 1, h - 1), radius=12, fill=(30, 29, 27, 255), outline=(70, 67, 61, 255), width=2)
    d.ellipse((14, 13, 42, 41), fill=color + (255,))
    fl = font('mono', 18)
    d.text((28, 27), letter, font=fl, fill=(250, 248, 242), anchor='mm')
    ft = font('body', 22, 500)
    t = title
    while d.textlength(t, font=ft) > w - 90 and len(t) > 4:
        t = t[:-2]
    if t != title:
        t = t.rstrip() + '…'
    d.text((54, 14), t, font=ft, fill=(225, 220, 208))
    d.text((w - 26, 26), '×', font=font('body', 22), fill=(140, 134, 122), anchor='mm')
    return to_rgba(im)


@lru_cache(None)
def pick_tile(glyph, name, line):
    w, h = 300, 330
    im = _paper(w, h)
    d = ImageDraw.Draw(im)
    d.text((28, 28), glyph, font=font('glyph', 30), fill=INK)
    d.line((28, 82, w - 28, 82), fill=(150, 144, 132), width=1)
    d.text((28, 110), name, font=font('head', 44, 820), fill=INK)
    y = 176
    for l in wrap_lines(line, font('bodyi', 25), w - 56):
        d.text((28, y), l, font=font('bodyi', 25), fill=(93, 88, 78))
        y += 34
    return to_rgba(im)


@lru_cache(None)
def spec_card(number, label, sub, w=520, h=300):
    im = _paper(w, h)
    d = ImageDraw.Draw(im)
    d.text((36, 26), label.upper(), font=font('mono', 22), fill=RED)
    d.line((36, 62, 156, 62), fill=INK, width=3)
    d.text((36, 74), number, font=font('head', 120, 860), fill=INK)
    d.text((36, h - 62), sub, font=font('bodyi', 28), fill=(93, 88, 78))
    return to_rgba(im)


def number_card(value, label, sub, w=520, h=300):
    """spec card with a live number (for count-ups); not cached."""
    return spec_card(value, label, sub, w, h)


@lru_cache(None)
def rule(w, thick=3, color=PAPER):
    a = np.zeros((thick, w, 4), np.uint8)
    a[..., :3] = color
    a[..., 3] = 255
    return a


@lru_cache(None)
def ink_mask_noise(seed=3):
    rng = np.random.default_rng(seed)
    n = rng.random((68, 120)).astype(np.float32)
    n = cv2.resize(n, (1920, 1080), interpolation=cv2.INTER_CUBIC)
    n2 = cv2.resize(rng.random((17, 30)).astype(np.float32), (1920, 1080), interpolation=cv2.INTER_CUBIC)
    m = 0.6 * n2 + 0.4 * n
    m = (m - m.min()) / (m.max() - m.min())
    return m
