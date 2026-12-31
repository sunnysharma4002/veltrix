"""Generate the bundled Veltrix 4K wallpapers (3840x2160).

Clean Synergy-style diagonal gradient mesh with a single centered VELTRIX
wordmark. Smooth float-computed light fields on a low-res canvas, then
upsampled and lightly dithered to avoid banding.

Dark: near-black indigo top-left, violet bottom-left, electric blue right.
Light: periwinkle top-left, saturated blue-violet lower-left, sky blue right.

Only visible text is the "VELTRIX" wordmark. Requires Pillow.
"""
import math
import os

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

W, H = 3840, 2160
LOW_W, LOW_H = 480, 270
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "src", "assets")
os.makedirs(OUT, exist_ok=True)

FONT_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"
WORD = "VELTRIX"
WORD_SIZE = 252
WORD_TRACKING = 12

STYLES = {
    "dark": {
        "corners": {
            "tl": (4, 1, 44),
            "tr": (1, 54, 132),
            "bl": (38, 0, 207),
            "br": (0, 104, 219),
        },
        # (cx, cy, rx, ry, strength, color) as blends over the base.
        "fields": [
            (0.80, 0.70, 0.62, 0.58, 0.55, (0, 104, 230)),
            (0.08, 0.92, 0.48, 0.52, 0.62, (46, 0, 222)),
            (0.32, 0.02, 0.55, 0.38, 0.30, (30, 10, 128)),
            (0.50, 0.50, 0.55, 0.48, 0.16, (4, 10, 48)),
            (0.97, 0.04, 0.34, 0.40, 0.24, (18, 96, 214)),
        ],
        "shadow_alpha": 0.38,
    },
    "light": {
        "corners": {
            "tl": (155, 166, 255),
            "tr": (106, 186, 255),
            "bl": (95, 98, 255),
            "br": (109, 181, 255),
        },
        "fields": [
            (0.34, 0.72, 0.58, 0.56, 0.62, (82, 92, 255)),
            (0.08, 0.96, 0.42, 0.46, 0.40, (82, 72, 255)),
            (0.94, 0.30, 0.48, 0.62, 0.30, (118, 196, 255)),
            (0.16, 0.06, 0.46, 0.40, 0.22, (186, 178, 255)),
            (0.55, 0.98, 0.52, 0.40, 0.26, (88, 96, 255)),
        ],
        "shadow_alpha": 0.22,
    },
}


def clamp(value):
    return 0.0 if value < 0.0 else 255.0 if value > 255.0 else value


def build_mesh(mode):
    style = STYLES[mode]
    tl, tr = style["corners"]["tl"], style["corners"]["tr"]
    bl, br = style["corners"]["bl"], style["corners"]["br"]
    fields = style["fields"]
    data = bytearray(LOW_W * LOW_H * 3)
    i = 0
    for y in range(LOW_H):
        v = y / (LOW_H - 1)
        # Smooth easing keeps the diagonal transition free of hard breaks.
        v = v * v * (3.0 - 2.0 * v) * 0.35 + v * 0.65
        for x in range(LOW_W):
            u = x / (LOW_W - 1)
            u = u * u * (3.0 - 2.0 * u) * 0.20 + u * 0.80
            top = [tl[k] + (tr[k] - tl[k]) * u for k in range(3)]
            bot = [bl[k] + (br[k] - bl[k]) * u for k in range(3)]
            c = [top[k] + (bot[k] - top[k]) * v for k in range(3)]
            for cx, cy, rx, ry, strength, color in fields:
                dx = (x / (LOW_W - 1) - cx) / rx
                dy = (y / (LOW_H - 1) - cy) / ry
                d = dx * dx + dy * dy
                if d > 6.0:
                    continue
                w = strength * math.exp(-d * 2.4)
                if w > 0.96:
                    w = 0.96
                c[0] += (color[0] - c[0]) * w
                c[1] += (color[1] - c[1]) * w
                c[2] += (color[2] - c[2]) * w
            data[i] = int(clamp(c[0]) + 0.5)
            data[i + 1] = int(clamp(c[1]) + 0.5)
            data[i + 2] = int(clamp(c[2]) + 0.5)
            i += 3
    low = Image.frombytes("RGB", (LOW_W, LOW_H), bytes(data))
    return low.resize((W, H), Image.Resampling.BICUBIC)


def draw_tracked(draw, text, font, tracking, fill, y_center):
    widths = [font.getlength(ch) for ch in text]
    total = sum(widths) + tracking * (len(text) - 1)
    bbox = font.getbbox(text, anchor="ls")
    ink_top, ink_bottom = bbox[1], bbox[3]
    baseline = y_center - (ink_top + ink_bottom) / 2.0
    x = (W - total) / 2.0
    for ch, cw in zip(text, widths):
        draw.text((x, baseline), ch, font=font, fill=fill, anchor="ls")
        x += cw + tracking
    return total


def add_wordmark(canvas, mode):
    style = STYLES[mode]
    font = ImageFont.truetype(FONT_BOLD, WORD_SIZE)

    text = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw_tracked(ImageDraw.Draw(text), WORD, font, WORD_TRACKING, (255, 255, 255, 255), H / 2.0 + 94)

    # Soft drop shadow for depth and legibility on both themes.
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw_tracked(
        ImageDraw.Draw(shadow),
        WORD,
        font,
        WORD_TRACKING,
        (4, 8, 28, int(255 * style["shadow_alpha"])),
        H / 2.0 + 94 + 10,
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(22))

    # Faint outer glow around the wordmark.
    glow = text.filter(ImageFilter.GaussianBlur(34))
    glow.putalpha(glow.getchannel("A").point(lambda a: int(a * 0.26)))

    out = Image.alpha_composite(canvas.convert("RGBA"), glow)
    out = Image.alpha_composite(out, shadow)
    out = Image.alpha_composite(out, text)
    return out.convert("RGB")


def add_dither(canvas):
    noise = Image.effect_noise((W, H), 7).convert("RGB")
    noisy = ImageChops.add(canvas, noise, scale=1.0, offset=-128)
    return Image.blend(canvas, noisy, 0.035)


def main():
    for mode in ("dark", "light"):
        canvas = build_mesh(mode)
        canvas = add_wordmark(canvas, mode)
        canvas = add_dither(canvas)
        path = os.path.join(OUT, f"wallpaper-veltrix-{mode}.png")
        canvas.save(path, "PNG", optimize=True)
        print(path, os.path.getsize(path))


if __name__ == "__main__":
    main()
