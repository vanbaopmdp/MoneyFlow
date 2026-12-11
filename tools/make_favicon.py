"""Tạo assets/favicon.png: logo MoneyFlow (đường biểu đồ đi lên + mũi tên) trên nền xanh bo góc.
Chạy:  python tools/make_favicon.py   (cần Pillow)
Trang web app lấy ảnh này qua HtmlOutput.setFaviconUrl (xem FAVICON_URL trong Api.gs)."""
import os
from PIL import Image, ImageDraw

SIZE = 128
SS = 4                       # vẽ gấp 4 lần rồi thu nhỏ để mép mịn
N = SIZE * SS
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'favicon.png')

top, bottom = (37, 125, 224), (15, 74, 150)   # --s1 -> --brand-d trong css.html

# nền chuyển màu dọc
bg = Image.new('RGBA', (N, N))
px = bg.load()
for y in range(N):
    t = y / (N - 1)
    c = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,)
    for x in range(N):
        px[x, y] = c

# bo góc
mask = Image.new('L', (N, N), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, N - 1, N - 1], radius=int(N * 0.22), fill=255)
img = Image.new('RGBA', (N, N), (0, 0, 0, 0))
img.paste(bg, (0, 0), mask)

# logo: viewBox 24x24 của IC.logo, phóng vào vùng giữa icon
d = ImageDraw.Draw(img)
scale = N * 0.62 / 24
off = N * 0.19
def P(x, y): return (off + x * scale, off + y * scale)
w = int(2.6 * scale)
white = (255, 255, 255, 255)

def stroke(points):
    pts = [P(*p) for p in points]
    d.line(pts, fill=white, width=w, joint='curve')
    r = w / 2
    for (x, y) in pts:
        d.ellipse([x - r, y - r, x + r, y + r], fill=white)

stroke([(3, 17), (8, 12), (12, 16), (20, 8)])   # đường đi lên
stroke([(15, 8), (20, 8), (20, 13)])            # mũi tên

os.makedirs(os.path.dirname(OUT), exist_ok=True)
img.resize((SIZE, SIZE), Image.LANCZOS).save(OUT, optimize=True)
print('Đã ghi', os.path.normpath(OUT))
