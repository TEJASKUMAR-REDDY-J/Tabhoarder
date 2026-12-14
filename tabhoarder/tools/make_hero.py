"""Render the newspaper-style README banner (assets/hero.png) with the extension's own fonts.
Run from the repo root:  python tabhoarder/tools/make_hero.py"""
from PIL import Image, ImageDraw, ImageFont

F = 'tabhoarder/extension/fonts/'
W, H, M = 1600, 800, 64
PAPER, INK, RED, MUTED, DOT = (242, 237, 225), (22, 21, 18), (179, 38, 30), (93, 88, 78), (232, 226, 212)

im = Image.new('RGB', (W, H), PAPER)
d = ImageDraw.Draw(im)
for y in range(0, H, 4):  # newsprint dots
    for x in range((y // 4) % 2 * 2, W, 4):
        d.point((x, y), fill=DOT)

mast = ImageFont.truetype(F + 'Masthead.ttf', 118)
mono = ImageFont.truetype(F + 'PlexMono-Medium.ttf', 19)
head = ImageFont.truetype(F + 'Playfair.ttf', 60)
head.set_variation_by_axes([850])
dek = ImageFont.truetype(F + 'SourceSerif-Italic.ttf', 27)
body = ImageFont.truetype(F + 'SourceSerif.ttf', 23)

t = 'The TabHoarder'
d.text(((W - d.textlength(t, font=mast)) / 2, 28), t, font=mast, fill=INK)
y = 172
d.line((M, y, W - M, y), fill=INK, width=2)
for txt, x, anchor in [('VOL. II · CHROME EXTENSION', M + 4, 'lm'), ('FREE · RUNS IN YOUR BROWSER · GEMINI-POWERED', W / 2, 'mm'), ('PRIVATE BY DEFAULT', W - M - 4, 'rm')]:
    d.text((x, y + 20), txt, font=mono, fill=INK, anchor=anchor)
d.line((M, y + 40, W - M, y + 40), fill=INK, width=2)
d.line((M, y + 46, W - M, y + 46), fill=INK, width=2)

ly = y + 86
d.text((M, ly), 'EXTRA! EXTRA!', font=mono, fill=RED)
ly += 36
for line in ['A newspaper desk', 'for every web page.']:
    d.text((M, ly), line, font=head, fill=INK)
    ly += 70
ly += 12
for line in ['Pick text, a block, an area, the page or your tabs.', 'Then summarise, explain, translate, tabulate or compare.']:
    d.text((M, ly), line, font=dek, fill=MUTED)
    ly += 38
ly += 18
d.line((M, ly, M + 800, ly), fill=INK, width=2)
ly += 18
for k, v in [('PICK', 'Selection · Block · Area · Page · Tabs'), ('TOOLS', '11 Gemini tools · 21 instant private tools'), ('ARCHIVE', 'Searchable reading memory · teleport back')]:
    d.text((M, ly), k, font=mono, fill=RED)
    d.text((M + 130, ly - 3), v, font=body, fill=INK)
    ly += 40

shot = Image.open('tabhoarder/docs/screenshots/15-desk.png').convert('RGB').crop((0, 0, 440, 690))
shot = shot.resize((int(440 * 0.72), int(690 * 0.72)))
bx, by = W - M - shot.width - 10, 248
d.rectangle((bx + 8, by + 8, bx + shot.width + 8, by + shot.height + 8), fill=INK)  # hard offset shadow
im.paste(shot, (bx, by))
d.rectangle((bx, by, bx + shot.width, by + shot.height), outline=INK, width=2)

d.line((M, H - 40, W - M, H - 40), fill=INK, width=2)
d.text((M + 4, H - 20), 'ALL THE NEWS THAT FITS YOUR TABS', font=mono, fill=INK, anchor='lm')
d.text((W - M - 4, H - 20), 'ALT+K OPENS THE DESK', font=mono, fill=INK, anchor='rm')
im.save('assets/hero.png', optimize=True)
