"""分享卡片和网站图标（用 Pillow 画图）。

- 分享卡片 assets/card.png（1200×630）：把网站链接发到聊天软件、社交网站时显示的配图。
  左边是名字、英文副标题和状态，右边是年轮星图，和网站首屏、星图开篇是同一套样子。
  每次生成网站都重新画；同样的内容画出来一模一样，内容没变时不会多出一次提交。
- 网站图标 favicon.svg / icon-180.png 是固定的，放在 app/static/site/ 里；改了 favicon.svg 要重新画 PNG：
  .venv/Scripts/python.exe -m app.sharecard

只用 sitegen.page_data() 里的公开内容。
"""
import io
import math
import random
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

from app.config import STATIC_DIR
from app.dates import parse_month

W, H = 1200, 630
SS = 2                                # 先画两倍大再缩小，边缘更平滑
BG, FG, DIM, GOLD = "#0c0c0e", "#efeae0", "#8a8790", "#f2c35b"
FONT = STATIC_DIR / "site" / "fonts" / "BarlowCondensed-Bold.ttf"
# 名字或副标题是中文时用系统自带的中文字体（只画进图片，不随网站发布字体文件）
CN_FONTS = ("C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/msyh.ttc", "/System/Library/Fonts/PingFang.ttc",
            "/System/Library/Fonts/STHeiti Medium.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc")


def _font(text: str, size: float) -> ImageFont.FreeTypeFont | None:
    """英文用网站的窄体粗字，有别的字就换系统中文字体；电脑上没有中文字体时返回 None（那一行不画）。"""
    if all(ord(c) < 0x250 or c in "–—·•‘’“”…" for c in text):
        return ImageFont.truetype(str(FONT), round(size))
    path = next((p for p in CN_FONTS if Path(p).exists()), None)
    return ImageFont.truetype(path, round(size * .82)) if path else None


def _rgba(color: str, alpha: float) -> tuple[int, int, int, int]:
    return *(int(color[i:i + 2], 16) for i in (1, 3, 5)), round(255 * alpha)


def _text(draw, x, y, text, size, color, tracking=0.0, max_w=None) -> float:
    """画一行字（y 是文字基线），返回画完后的 x。太宽就缩小字号。tracking 是字间距，按字号的比例。"""
    font = _font(text, size)
    if not text or font is None:
        return x
    width = sum(draw.textlength(c, font=font) + size * tracking for c in text)
    if max_w and width > max_w:
        return _text(draw, x, y, text, size * max_w / width * .99, color, tracking)
    for c in text:
        draw.text((x, y), c, font=font, fill=color, anchor="ls")
        x += draw.textlength(c, font=font) + size * tracking
    return x


def _glow(img: Image.Image, x: float, y: float, r: float, color: str, alpha: float) -> None:
    """星星周围的一团光：叠加上去（只会变亮）。"""
    size = max(2, round(r * 2))
    mask = ImageChops.invert(Image.radial_gradient("L")).resize((size, size))
    mask = mask.point(lambda v: round(max(0, v - 75) / 180 * 255 * alpha))   # 边缘收到 0，不留方框
    img.paste(Image.new("RGB", (size, size), color), (round(x - r), round(y - r)), mask)


def _chart(img: Image.Image, page: dict, cx: float, cy: float, R: float) -> None:
    """年轮星图：一年一圈（越早越靠里），每种类型一个扇区。排法和 site.js 的“年轮星图的几何”一致。"""
    entries, kinds = page["entries"], [k["key"] for k in page["kinds"]]
    if not entries:
        return
    colors = {k["key"]: k["color"] for k in page["kinds"]}
    now = page["year"]

    def value(text: str) -> float:      # "2024-09" → 2024.67；没填时间的当作今年
        month = parse_month(text)
        return int(month[:4]) + (int(month[5:7] or 1) - 1) / 12 if month else now

    y0 = int(min(now, *(value(e["start"]) for e in entries)))
    y1 = max(now, *(int(value(e["end"] if e["end"] and e["end"] != "now" else e["start"])) for e in entries))
    inner, span, a0 = .17, math.tau / len(kinds), -math.pi / 2

    def radius(v: float) -> float:
        return R * (inner + (v - y0) / (y1 + 1 - y0) * (1 - inner))

    draw = ImageDraw.Draw(img, "RGBA")
    for year in range(y0, y1 + 2):
        r = radius(year)
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), outline=_rgba(FG, .26 if year == y1 + 1 else .15), width=SS)
    for i in range(len(kinds)):
        a = a0 + span * i
        draw.line((cx + math.cos(a) * R * inner, cy + math.sin(a) * R * inner, cx + math.cos(a) * R, cy + math.sin(a) * R),
                  fill=_rgba(FG, .07), width=SS)
    for ki, kind in enumerate(kinds):
        group = sorted((e for e in entries if e["kind"] == kind), key=lambda e: value(e["start"]))
        for i, e in enumerate(group):
            n = len(group)
            f = .5 if n == 1 else .2 + .6 * i / (n - 1) if n <= 6 else .1 + .8 * ((i * .618 + .3) % 1)
            a, r = a0 + span * (ki + f), radius(value(e["start"]))
            x, y = cx + math.cos(a) * r, cy + math.sin(a) * r
            size = (2.6 + e["lv"] * .75) * SS * max(.6, min(1, 6 / n))
            _glow(img, x, y, size * 5, colors[kind], .45)
            draw.ellipse((x - size, y - size, x + size, y + size), fill=FG)
            if e["fx"]:                 # 代表作：一圈淡金细环
                ring = size + 5 * SS
                draw.ellipse((x - ring, y - ring, x + ring, y + ring), outline=_rgba(GOLD, .8), width=SS)
    _glow(img, cx, cy, 26 * SS, GOLD, .7)
    draw.ellipse((cx - 5 * SS, cy - 5 * SS, cx + 5 * SS, cy + 5 * SS), fill="#fff8e8")


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 'S'}"


def draw_card(page: dict) -> bytes:
    """画分享卡片，返回 PNG 内容。page 是 sitegen.page_data() 的结果。"""
    p = page["profile"]
    img = Image.new("RGB", (W * SS, H * SS), BG)
    draw = ImageDraw.Draw(img, "RGBA")
    rnd = random.Random(7)              # 固定的随机数：背景星每次都一样
    for _ in range(170):
        x, y, r = rnd.random() * W * SS, rnd.random() * H * SS, rnd.uniform(.5, 1.3) * SS
        draw.ellipse((x - r, y - r, x + r, y + r), fill=_rgba(FG, rnd.uniform(.1, .4)))
    _chart(img, page, 892 * SS, 315 * SS, 252 * SS)

    # 名字：最后一个词当作姓，淡金描边；只有一个词时整个实心
    left, width = 64 * SS, 530 * SS
    words = (p["nameEn"] or "PORTFOLIO").upper().split()
    lines = [" ".join(words[:-1]), words[-1]] if len(words) > 1 else words
    size = 200 * SS
    fonts = [_font(line, size) for line in lines]
    if None in fonts:                   # 中文名，但电脑上没有中文字体
        lines, fonts = ["PORTFOLIO"], [_font("PORTFOLIO", size)]
    size *= min(1, width / max(draw.textlength(line, font=f) for line, f in zip(lines, fonts)))
    step = size * .88
    y = H * SS / 2 - step * len(lines) / 2 + size * .80
    top = y - size * .72
    for i, line in enumerate(lines):
        font = _font(line, size)
        if i and i == len(lines) - 1:   # 先描一圈粗边，再用底色填字，只留外轮廓
            draw.text((left, y), line, font=font, fill=BG, stroke_width=round(1.6 * SS), stroke_fill=GOLD, anchor="ls")
        else:
            draw.text((left, y), line, font=font, fill=FG, anchor="ls")
        y += step
    bottom = y - step
    _text(draw, left, top - 30 * SS, p["headlineEn"].upper(), 23 * SS, DIM, .1, width)
    if p["status"]:
        r, cy = 5 * SS, bottom + 47 * SS
        draw.ellipse((left, cy - r, left + 2 * r, cy + r), fill=GOLD)
        _text(draw, left + 24 * SS, bottom + 56 * SS, p["status"], 26 * SS, GOLD, .1, width - 24 * SS)
    if page["entries"]:
        stats = page["stats"]
        parts = [_plural(len(page["entries"]), "EXPERIENCE"), _plural(stats["years"], "YEAR")]
        if stats["skills"]:
            parts.append(_plural(stats["skills"], "SKILL"))
        _text(draw, left, (H - 44) * SS, "  ·  ".join(parts), 20 * SS, DIM, .1, width)

    out = io.BytesIO()
    img.resize((W, H), Image.LANCZOS).save(out, "PNG", optimize=True)
    return out.getvalue()


def draw_icon(size: int = 180) -> bytes:
    """手机主屏幕用的 PNG 图标，和 favicon.svg 同一个图案：深色底，一颗淡金流星往左下落。"""
    s = size * 4 / 64                   # SVG 的画布是 64×64
    img = Image.new("RGB", (size * 4, size * 4), BG)
    draw = ImageDraw.Draw(img, "RGBA")
    (hx, hy), (tx, ty) = (23, 41), (54, 10)
    steps = 160
    for i in range(steps):              # 尾巴：越靠近星头越宽越亮
        k = i / steps
        x, y, r = (tx + (hx - tx) * k) * s, (ty + (hy - ty) * k) * s, (.4 + 3.6 * k) * s
        color = tuple(round(a + (b - a) * k ** 1.3) for a, b in zip(_rgba(BG, 1)[:3], _rgba(GOLD, 1)[:3]))
        draw.ellipse((x - r, y - r, x + r, y + r), fill=color)
    _glow(img, hx * s, hy * s, 17 * s, GOLD, .55)
    draw.ellipse(((hx - 7.5) * s, (hy - 7.5) * s, (hx + 7.5) * s, (hy + 7.5) * s), fill="#fff8e8")
    out = io.BytesIO()
    img.resize((size, size), Image.LANCZOS).save(out, "PNG", optimize=True)
    return out.getvalue()


if __name__ == "__main__":
    (STATIC_DIR / "site" / "icon-180.png").write_bytes(draw_icon())
    print("已更新 icon-180.png")
