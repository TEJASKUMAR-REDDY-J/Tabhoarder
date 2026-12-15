"""Thumbnails: YouTube (1920x1080, upload as-is) and the Short cover (1080x1920), same stage and props as the film.
  python thumbs.py  ->  build/thumbnail.png, build/short_thumbnail.png"""
import core
import numpy as np
from PIL import Image

import assets as A


def render(w, h, layout):
    core.W, core.H = w, h
    core._VIGNETTE = None
    core._GRAIN = None
    import film as F  # props + footage helpers
    cv = core.stage(0, glow=0.06)
    layout(cv, F)
    return Image.fromarray(core.finish(cv, 0, grain=0.012))


def youtube(cv, F):
    cam = core.Cam()
    F.drift_sheets(cv, core.Cam(z=-200), 3.0, alpha=0.2)
    c = F.clip('summary')
    tex = F.window_tex(c, c.duration - 0.5, cursor=False)
    F.put_window(cv, cam, tex, x=420, y=30, z=0, ry=-22, rx=3, scale=0.5, reflect=False)
    core.place(A.mono_line('The TabHoarder', 34, core.SOFT_RED, tracking=8), cv, cam, -590, -400, 0)
    for k, (txt, it) in enumerate([('Chrome,', False), ('but a', False), ('newspaper.', True)]):
        img = A.headline(txt, 168, core.PAPER, width=1400, italic=it, align='left')
        core.place(img, cv, cam, -900 + img.shape[1] / 2, -255 + k * 172, 0)
    badge = A.card('Gemini inside', 'Reads charts. Compares tabs.', width=620, title_size=48)
    core.place(A.shadow_of(badge), cv, cam, -600 + 12, 360 + 12, 1, rz=-3)
    core.place(badge, cv, cam, -600, 360, 0, rz=-3)


def short(cv, F):
    cam = core.Cam()
    F.drift_sheets(cv, core.Cam(z=-300), 5.0, alpha=0.22)
    core.place(A.masthead(120), cv, cam, 0, -800, 0)
    core.place(A.rule(900, 4), cv, cam, 0, -720, 0)
    for k, (txt, it) in enumerate([('Chrome,', False), ('but a', False), ('newspaper.', True)]):
        core.place(A.headline(txt, 190, core.PAPER, width=1000, italic=it), cv, cam, 0, -560 + k * 190, 0)
    c = F.clip('compare')
    tex = F.window_tex(c, c.duration - 0.4, cursor=False)
    sc = 1.25
    F.put_window(cv, cam, tex, x=-F.desk_x(c) * sc / F.WIN_SCALE, y=640, ry=-5, rx=3, scale=sc, reflect=False)
    badge = A.card('Free Chrome extension', 'Gemini inside.', width=700, title_size=64)
    core.place(A.shadow_of(badge), cv, cam, 12, 830 + 12, 1, rz=-3)
    core.place(badge, cv, cam, 0, 830, 0, rz=-3)


if __name__ == '__main__':
    import film
    out = film.BUILD
    render(1920, 1080, youtube).save(out / 'thumbnail.png')
    render(1080, 1920, short).save(out / 'short_thumbnail.png')
    print('wrote thumbnails')
