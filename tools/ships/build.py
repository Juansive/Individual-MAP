"""把飞船模型打包成星图用的 app/static/vendor/ships.js（星图彩蛋“飞船”）。

模型来自 Quaternius 的 Ultimate Spaceships（CC0，可自由使用和修改，不必署名）：
https://opengameart.org/content/lowpoly-spaceships-pack

用法：python tools/ships/build.py <下载的 zip>        （需要 numpy 和 Pillow，应用本身不需要）
做的改动：换成星图的配色、贴图缩小、把光照直接算进顶点亮度（星图里没有灯光）。
"""
import base64
import colorsys
import io
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = "Ultimate Spaceships - May 2021/"
OUT = Path(__file__).resolve().parents[2] / "app" / "static" / "vendor" / "ships.js"
# 每艘船：点缀色、在天上的长度、引擎 [x, y, z, 半径]、舷窗灯 [x, y, z]。模型的船头朝 +z，上方是 +y
SHIPS = {
    "Zenith": {
        "accent": "#4f9dff", "length": 92,
        "engines": [[-1.2, -0.8, -3.5, 0.8], [1.2, -0.8, -3.5, 0.8]],
        "lights": [[s * 0.95, -0.25, 2.2 + i * 0.9] for s in (-1, 1) for i in range(5)],
    },
    "Imperial": {
        "accent": "#c98a3a", "length": 118,
        "engines": [[-3, 0.3, -6.7, 1.3], [0, 0.2, -6, 1.2], [3, 0.3, -6.7, 1.3]],
        "lights": [[s * 2.75, 0.35, 1.5 + i * 1.0] for s in (-1, 1) for i in range(7)],
    },
    "Executioner": {
        "accent": "#9a6bff", "length": 62,
        "engines": [[-0.93, -0.15, -3.1, 0.6], [0.93, -0.15, -3.1, 0.6], [-4.4, 0.1, -2.6, 0.6], [4.4, 0.1, -2.6, 0.6]],
        "lights": [],
    },
}


def load_obj(text):
    """读 obj，返回 [(三个顶点坐标, 三个贴图坐标)]"""
    v, vt, tris = [], [], []
    for line in text.splitlines():
        a = line.split()
        if not a:
            continue
        if a[0] == "v":
            v.append([float(x) for x in a[1:4]])
        elif a[0] == "vt":
            vt.append([float(x) for x in a[1:3]])
        elif a[0] == "f":
            c = [[int(n or 0) for n in x.split("/")] for x in a[1:]]
            for i in range(1, len(c) - 1):
                k = (c[0], c[i], c[i + 1])
                tris.append(([v[p[0] - 1] for p in k], [vt[p[1] - 1] for p in k]))
    return tris


def shade(normal):
    """头顶一盏主光，船头方向一点补光，其余留一层暗部"""
    top = max(0.0, normal @ np.array([0.0, 0.9, 0.44]))
    side = abs(normal[0]) * 0.22
    return min(1.0, 0.26 + 0.74 * top + side)


def recolor(img, accent):
    """鲜艳的部分换成点缀色，灰色的部分偏冷一点"""
    px = np.asarray(img.convert("RGB"), float) / 255
    hi, lo = px.max(-1), px.min(-1)
    sat = np.where(hi > 0, (hi - lo) / np.maximum(hi, 1e-6), 0)
    mask = np.clip((sat - 0.25) / 0.25, 0, 1)[..., None]
    rgb = np.array([int(accent[i:i + 2], 16) for i in (1, 3, 5)]) / 255
    rgb = rgb / colorsys.rgb_to_hsv(*rgb)[2]
    grey = hi[..., None] * np.array([0.88, 0.96, 1.1])
    return Image.fromarray((np.clip(grey * (1 - mask) + hi[..., None] * rgb * 1.15 * mask, 0, 1) * 255).astype("uint8"))


def b64(array):
    return base64.b64encode(array.tobytes()).decode()


def build(z, name, cfg):
    tris = load_obj(z.read(f"{ROOT}{name}/OBJ/{name}.obj").decode())
    pts = np.array([t[0] for t in tris]).reshape(-1, 3)
    span = np.abs(pts).max()
    index, table, rows = [], {}, []
    for p, uv in tris:
        p = np.array(p)
        n = np.cross(p[1] - p[0], p[2] - p[0])
        size = np.linalg.norm(n)
        if size < 1e-9:
            continue
        light = round(shade(n / size) * 255)
        for a, b in zip(p, uv):
            key = (*np.round(a / span * 32767).astype(int), *(round((x % 1.0 if x > 1 else max(0, x)) * 65535) for x in b), light)
            if key not in table:
                table[key] = len(rows)
                rows.append(key)
            index.append(table[key])
    rows = np.array(rows)
    texture = next(f for f in z.namelist() if f.startswith(f"{ROOT}{name}/") and f.lower().endswith(".png"))
    buf = io.BytesIO()
    recolor(Image.open(io.BytesIO(z.read(texture))).resize((512, 512), Image.LANCZOS), cfg["accent"]).save(buf, "WEBP", quality=72)
    return {
        **{k: cfg[k] for k in ("accent", "engines", "lights")},
        "scale": cfg["length"] / np.ptp(pts[:, 2]), "span": span,
        "position": b64(rows[:, :3].astype("<i2")), "uv": b64(rows[:, 3:5].astype("<u2")),
        "light": b64(rows[:, 5].astype("u1")), "index": b64(np.array(index, "<u2")),
        "texture": "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode(),
    }


def main():
    with zipfile.ZipFile(sys.argv[1]) as z:
        ships = {name: build(z, name, cfg) for name, cfg in SHIPS.items()}
    OUT.write_text("// 由 tools/ships/build.py 生成，不要手改。飞船模型：Quaternius「Ultimate Spaceships」（CC0）\n"
                   "window.IMAP_SHIPS = " + json.dumps(ships) + ";\n", encoding="utf-8")
    print({k: len(json.dumps(v)) // 1024 for k, v in ships.items()}, "KB")


if __name__ == "__main__":
    main()
