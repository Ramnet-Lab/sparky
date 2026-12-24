"""Paints the thin-haired skin of what tools/male.mjs shaped into the coat pictures, and remakes their half-size copies.
Run right after it: python3 tools/male_skin.py <sparky|cuervo|boozy> [folder with the unpainted pictures]"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

name = sys.argv[1]
folder = Path(__file__).parent.parent / "public/textures"
source = Path(sys.argv[2]) if len(sys.argv) > 2 else folder
raw = f"tmp/male/{name}_new"
uv = np.fromfile(raw + ".uv", np.float32).reshape(-1, 2)
tri = np.fromfile(raw + ".tri", np.uint32).reshape(-1, 3)
skin = np.fromfile(raw + ".skin", np.float32)
# color of the skin there, how far the coat's paint turns to it, and what is left of the hair: thin hair (skin 1), nearly bare (1.5), the opening (2)
LOOK = {
    "sparky": ((104, 78, 62), (0.26, 0.38, 0.62), (0.45, 0.35, 0.12)),
    "cuervo": ((112, 80, 66), (0.10, 0.74, 0.80), (0.60, 0.16, 0.05)),
    "boozy": ((92, 72, 68), (0.12, 0.62, 0.80), (0.60, 0.25, 0.05)),
}[name]


def area(size):
    """The value of `skin` over the picture, with the paint carried a few dots past every edge."""
    w, h = size
    out = np.zeros((h, w))
    for t in tri[skin[tri].max(1) > 0]:
        a, b, c = uv[t] * [w, h] - 0.5
        lo = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)).astype(int) - 1, 0)
        hi = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 1, [w - 1, h - 1])
        x, y = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-9 or not x.size:
            continue
        p = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d
        q = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d
        edge = 1.2 / max(np.sqrt(abs(d)), 1)
        inside = (p > -edge) & (q > -edge) & (1 - p - q > -edge)
        v = np.clip(p * skin[t[0]] + q * skin[t[1]] + (1 - p - q) * skin[t[2]], 0, 2)
        cut = out[lo[1]:hi[1] + 1, lo[0]:hi[0] + 1]
        cut[inside] = np.maximum(cut[inside], v[inside])
    return out


rng = np.random.default_rng(7)


def paint(file, how, aux):
    picture = Image.open(source / f"{file}.webp")
    a = np.array(picture).astype(float)
    s = area(picture.size)
    ways = lambda v: np.interp(s, [0, 1, 1.5, 2], [1 if aux else 0, *v])
    if aux:
        a[..., 2] *= ways(LOOK[2])
        a[..., 0] *= np.interp(s, [0, 1.5, 2], [1, 0.94, 0.45])
    else:
        coarse = np.array(Image.fromarray(rng.uniform(0, 255, (picture.height // 6, picture.width // 6)).astype(np.uint8)).resize(picture.size, Image.Resampling.BICUBIC)) / 255
        tone = np.array(LOOK[0]) * (0.86 + 0.28 * coarse)[..., None]
        k = ways(LOOK[1])[..., None]
        a[..., :3] = a[..., :3] * (1 - k) + tone * k
        a[..., :3] *= np.interp(s, [0, 1.6, 2], [1, 1, 0.62])[..., None]
    Image.fromarray(np.clip(np.rint(a), 0, 255).astype(np.uint8)).save(folder / f"{file}.webp", method=6, exact=True, **how)
    print(file, picture.size, "painted dots", int((s > 0).sum()))


def half(file, how):
    picture = Image.open(folder / f"{file}.webp")
    picture.resize((picture.width // 2, picture.height // 2), Image.Resampling.BOX).save(folder / f"{file}_half.webp", method=6, exact=True, **how)


exact = {"lossless": True, "quality": 100}
if name == "sparky":
    for file in ("coat_summer", "coat_winter"):
        paint(file, {"quality": 94}, False)
        paint(file + "_aux", exact, True)
    half("coat_summer_aux", exact)
else:
    paint(name, {"quality": 94}, False)
    paint(name + "_aux", {"quality": 92}, True)
    half(name, {"quality": 92})
    half(name + "_aux", {"quality": 90})
