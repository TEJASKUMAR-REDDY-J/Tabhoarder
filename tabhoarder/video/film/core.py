"""2.5D compositor core: a pinhole camera over textured layers on a manta-black stage.
A layer is an RGBA image placed in 3D (centre x, y, z; rotations rx, ry, rz in degrees; scale).
World units are pixels on the z=0 plane, so a layer at z=0 with the camera at rest shows 1:1."""
import json
import math
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, FPS = 1920, 1080, 30
FOCAL = 1700.0
ROOT = Path(__file__).resolve().parents[2]
FONTS = ROOT / 'extension' / 'fonts'
PAPER = (242, 237, 225)
INK = (22, 21, 18)
RED = (179, 38, 30)
SOFT_RED = (232, 131, 111)
MANTA = (5, 5, 6)


# ---------------- easing ----------------
def clamp(v, a=0.0, b=1.0):
    return a if v < a else b if v > b else v


def ease(k):  # smooth in-out (cubic)
    k = clamp(k)
    return 4 * k ** 3 if k < 0.5 else 1 - (-2 * k + 2) ** 3 / 2


def ease_out(k, p=3):
    k = clamp(k)
    return 1 - (1 - k) ** p


def ease_back(k, s=1.4):  # overshoot, for stamps and pops
    k = clamp(k)
    c = s + 1
    return 1 + c * (k - 1) ** 3 + s * (k - 1) ** 2


def lerp(a, b, k):
    return a + (b - a) * k


def keyed(keys, t):
    """keys: [(time, value or tuple)], eased between neighbours."""
    if t <= keys[0][0]:
        return keys[0][1]
    for (t0, v0), (t1, v1) in zip(keys, keys[1:]):
        if t <= t1:
            k = ease((t - t0) / max(1e-6, t1 - t0))
            if isinstance(v0, tuple):
                return tuple(lerp(a, b, k) for a, b in zip(v0, v1))
            return lerp(v0, v1, k)
    return keys[-1][1]


# ---------------- fonts and text ----------------
@lru_cache(None)
def font(name, size, weight=None):
    # film typography: blackletter masthead, Instrument Serif for headlines and body, Geist for labels
    film = Path(__file__).parent / 'fonts'
    path = {'mast': FONTS / 'Masthead.ttf', 'head': film / 'InstrumentSerif-Regular.ttf', 'headi': film / 'InstrumentSerif-Italic.ttf',
            'body': film / 'InstrumentSerif-Regular.ttf', 'bodyi': film / 'InstrumentSerif-Italic.ttf',
            'mono': film / 'Geist.ttf', 'monol': film / 'Geist.ttf', 'glyph': FONTS / 'PlexMono-Medium.ttf'}[name]
    f = ImageFont.truetype(str(path), size)
    if name in ('mono', 'monol'):
        f.set_variation_by_axes([560 if name == 'mono' else 420])
    return f


def text_img(text, fnt, fill=PAPER, spacing=1.0, tracking=0, pad=6):
    """RGBA image of a single line (tracking in px between characters)."""
    tmp = ImageDraw.Draw(Image.new('L', (1, 1)))
    if tracking:
        widths = [tmp.textlength(c, font=fnt) + tracking for c in text]
        w = int(sum(widths)) + pad * 2
    else:
        w = int(tmp.textlength(text, font=fnt)) + pad * 2
    asc, desc = fnt.getmetrics()
    h = int((asc + desc) * spacing) + pad * 2
    im = Image.new('RGBA', (max(1, w), h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if tracking:
        x = pad
        for c, cw in zip(text, widths):
            d.text((x, pad), c, font=fnt, fill=fill)
            x += cw
    else:
        d.text((pad, pad), text, font=fnt, fill=fill)
    return im


def wrap_lines(text, fnt, width):
    d = ImageDraw.Draw(Image.new('L', (1, 1)))
    lines, cur = [], ''
    for word in text.split():
        t = f'{cur} {word}'.strip()
        if d.textlength(t, font=fnt) <= width or not cur:
            cur = t
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines


def to_rgba(im):
    a = np.array(im.convert('RGBA'), dtype=np.uint8)
    return a  # RGBA, HxWx4


# ---------------- camera + layers ----------------
class Cam:
    def __init__(self, x=0.0, y=0.0, z=0.0, yaw=0.0, pitch=0.0, roll=0.0):
        self.x, self.y, self.z, self.yaw, self.pitch, self.roll = x, y, z, yaw, pitch, roll


def rot(rx, ry, rz):
    rx, ry, rz = map(math.radians, (rx, ry, rz))
    Rx = np.array([[1, 0, 0], [0, math.cos(rx), -math.sin(rx)], [0, math.sin(rx), math.cos(rx)]])
    Ry = np.array([[math.cos(ry), 0, math.sin(ry)], [0, 1, 0], [-math.sin(ry), 0, math.cos(ry)]])
    Rz = np.array([[math.cos(rz), -math.sin(rz), 0], [math.sin(rz), math.cos(rz), 0], [0, 0, 1]])
    return Rz @ Ry @ Rx


def project(pts, cam):
    """pts Nx3 world -> Nx2 screen, plus depth."""
    p = pts - np.array([cam.x, cam.y, 0.0])
    if cam.yaw or cam.pitch or cam.roll:
        p = p @ rot(cam.pitch, cam.yaw, cam.roll).T
    z = p[:, 2] + FOCAL - cam.z
    z = np.maximum(z, 1.0)
    return np.stack([FOCAL * p[:, 0] / z + W / 2, FOCAL * p[:, 1] / z + H / 2], 1), z


def place(img, canvas, cam, x=0, y=0, z=0, rx=0, ry=0, rz=0, scale=1.0, alpha=1.0, blur=0, add=False):
    """Warp an RGBA uint8 image onto the float32 RGB canvas (0..1)."""
    if alpha <= 0.003 or img is None:
        return
    h, w = img.shape[:2]
    hw, hh = w * scale / 2, h * scale / 2
    corners = np.array([[-hw, -hh, 0], [hw, -hh, 0], [hw, hh, 0], [-hw, hh, 0]], float) @ rot(rx, ry, rz).T + np.array([x, y, z])
    dst, depth = project(corners, cam)
    if (depth < 20).any():
        return
    x0, y0 = np.floor(dst.min(0)).astype(int)
    x1, y1 = np.ceil(dst.max(0)).astype(int)
    X0, Y0, X1, Y1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
    if X1 <= X0 or Y1 <= Y0:
        return
    src = np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32)
    M = cv2.getPerspectiveTransform(src, (dst - [X0, Y0]).astype(np.float32))
    # downscale big textures first when they land small (cleaner and faster)
    out = cv2.warpPerspective(img, M, (X1 - X0, Y1 - Y0), flags=cv2.INTER_AREA if scale * (X1 - X0) < w * 0.6 else cv2.INTER_LINEAR,
                              borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    if blur:
        k = int(blur) * 2 + 1
        out = cv2.GaussianBlur(out, (k, k), 0)
    rgb = out[..., :3].astype(np.float32) / 255.0
    a = out[..., 3:4].astype(np.float32) / 255.0 * alpha
    roi = canvas[Y0:Y1, X0:X1]
    if add:
        roi += rgb * a
    else:
        roi *= (1 - a)
        roi += rgb * a


# ---------------- stage ----------------
def _grain_tiles(n=8, seed=7):
    rng = np.random.default_rng(seed)
    return [cv2.GaussianBlur(rng.normal(0, 1, (H, W)).astype(np.float32), (3, 3), 0) for _ in range(n)]


_GRAIN = None
_VIGNETTE = None


def stage(frame_no, glow=None):
    """Manta black with a faint warm centre glow; grain is added in finish()."""
    global _VIGNETTE
    if _VIGNETTE is None:
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        d = np.sqrt(((xx - W / 2) / (W * 0.62)) ** 2 + ((yy - H / 2) / (H * 0.7)) ** 2)
        _VIGNETTE = np.clip(1.0 - d ** 1.6, 0, 1)[..., None]
    base = np.array(MANTA, np.float32) / 255.0
    c = np.empty((H, W, 3), np.float32)
    c[:] = base
    g = 0.035 if glow is None else glow
    c += _VIGNETTE * np.array([g * 0.9, g * 0.85, g * 0.78], np.float32)
    return c


def finish(canvas, frame_no, grain=0.018):
    global _GRAIN
    if _GRAIN is None:
        _GRAIN = _grain_tiles()
    canvas += _GRAIN[frame_no % len(_GRAIN)][..., None] * grain
    return (np.clip(canvas, 0, 1) * 255).astype(np.uint8)  # RGB


# ---------------- recorded footage ----------------
class Clip:
    """One recorded scene: page + desk frames with timestamps (ms) and the logged input events."""

    def __init__(self, name):
        self.dir = ROOT / 'video' / 'rec' / name
        self.tl = json.loads((self.dir / 'timeline.json').read_text())
        self.duration = self.tl['duration'] / 1000.0
        self.times = {who: np.array([f['t'] for f in self.tl[who]]) / 1000.0 for who in ('page', 'desk')}
        self.moves = {who: [(e['t'] / 1000.0, e['x'], e['y']) for e in self.tl['events'] if e['k'] in ('move', 'click', 'down', 'up') and e['who'] == who] for who in ('page', 'desk')}
        self.clicks = [(e['t'] / 1000.0, e['who'], e['x'], e['y']) for e in self.tl['events'] if e['k'] in ('click', 'down')]
        self._cache = {}
        self.cssw = {'page': 1280, 'desk': 400}  # recorder CSS viewport widths

    def frame(self, who, t):
        ts = self.times[who]
        if not len(ts):
            return None
        i = int(np.searchsorted(ts, t, side='right') - 1)
        i = max(0, min(i, len(ts) - 1))
        key = (who, i)
        if key not in self._cache:
            if len(self._cache) > 24:
                self._cache.pop(next(iter(self._cache)))
            im = cv2.imread(str(self.dir / self.tl[who][i]['f']), cv2.IMREAD_COLOR)
            self._cache[key] = cv2.cvtColor(im, cv2.COLOR_BGR2RGB)
        return self._cache[key]

    def cursor(self, t):
        """(who, x, y) of the most recent pointer position, in CSS px of that viewport."""
        best = None
        for who in ('page', 'desk'):
            for (tt, x, y) in self.moves[who]:
                if tt <= t and (best is None or tt > best[0]):
                    best = (tt, who, x, y)
        return best


@lru_cache(None)
def cursor_sprite(scale=1.0):
    s = int(44 * scale)
    im = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    pts = [(0.08, 0.04), (0.08, 0.80), (0.27, 0.62), (0.40, 0.92), (0.52, 0.87), (0.40, 0.58), (0.66, 0.58)]
    poly = [(x * s, y * s) for x, y in pts]
    sh = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(sh).polygon([(x + 2, y + 3) for x, y in poly], fill=(0, 0, 0, 110))
    sh = sh.filter(ImageFilter.GaussianBlur(2))
    im = Image.alpha_composite(sh, im)
    d = ImageDraw.Draw(im)
    d.polygon(poly, fill=(255, 255, 255, 255), outline=(10, 10, 10, 255))
    d.line(poly + [poly[0]], fill=(10, 10, 10, 255), width=max(1, int(2 * scale)))
    return np.array(im)


def paste_rgba(dst, src, x, y):
    """dst RGB uint8 numpy; src RGBA uint8; top-left at x,y."""
    h, w = src.shape[:2]
    X0, Y0, X1, Y1 = max(0, x), max(0, y), min(dst.shape[1], x + w), min(dst.shape[0], y + h)
    if X1 <= X0 or Y1 <= Y0:
        return
    s = src[Y0 - y:Y1 - y, X0 - x:X1 - x].astype(np.float32)
    a = s[..., 3:4] / 255.0
    roi = dst[Y0:Y1, X0:X1].astype(np.float32)
    dst[Y0:Y1, X0:X1] = (roi * (1 - a) + s[..., :3] * a).astype(np.uint8)
