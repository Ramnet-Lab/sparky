"""Paints Cuervo again without building him again: blender -b --factory-startup --python tools/repaint_cuervo.py
Needs tmp/dog/rigged.npz and tmp/dog/cuervo_aux.png from build_cuervo.py. The hair lengths in cuervo_aux stay as they were."""
import sys
from pathlib import Path

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import cuervo_coat as C  # noqa: E402
import cuervo_mesh as M  # noqa: E402

d = np.load(ROOT / "tmp/dog/rigged.npz", allow_pickle=True)
skin = d["mat"] == list(d["mats"]).index("coat")
co, tri, uv = d["co"].astype(float), d["tri"][skin], d["uv"].reshape(-1, 3, 2)[skin]
used = tri.max() + 1
co = co[:used]
im = bpy.data.images.load(str(ROOT / "tmp/dog/cuervo_aux.png"))
im.colorspace_settings.name = "Non-Color"
SIZE = im.size[0]
aux = np.array(im.pixels[:], np.float32).reshape(SIZE, SIZE, 4)

# where his eyes are: a ball through the points of each
eyes = {}
ball = d["co"][np.unique(d["tri"][d["mat"] == list(d["mats"]).index("eye")])].astype(float)
for k, s in (("L", 1), ("R", -1)):
    q = ball[ball[:, 0] * s > 0]
    c = np.linalg.lstsq(np.c_[2 * q, np.ones(len(q))], (q ** 2).sum(1), rcond=None)[0][:3]
    g = np.array([0.36 * s, -1.0, 0.04])
    g /= np.linalg.norm(g)
    out = np.cross([0, 0, 1.0], g)
    out *= np.sign(out[0] * s) / np.linalg.norm(out)
    up = np.cross(out, g)
    eyes[k] = dict(c=c, g=g, out=out, up=up * np.sign(up[2]))
    print("EYE", k, c.round(4))

own, bary = np.full((SIZE, SIZE), -1), np.zeros((SIZE, SIZE, 3), np.float32)
for f, t in enumerate(uv * SIZE):
    x0, y0 = np.maximum(np.floor(t.min(0) - 1).astype(int), 0)
    x1, y1 = np.minimum(np.ceil(t.max(0) + 1).astype(int), SIZE)
    X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
    D = (t[1, 0] - t[0, 0]) * (t[2, 1] - t[0, 1]) - (t[1, 1] - t[0, 1]) * (t[2, 0] - t[0, 0])
    if abs(D) < 1e-9:
        continue
    b1 = ((X - t[0, 0]) * (t[2, 1] - t[0, 1]) - (Y - t[0, 1]) * (t[2, 0] - t[0, 0])) / D
    b2 = ((t[1, 0] - t[0, 0]) * (Y - t[0, 1]) - (t[1, 1] - t[0, 1]) * (X - t[0, 0])) / D
    b0 = 1 - b1 - b2
    ok = (b0 >= -1e-4) & (b1 >= -1e-4) & (b2 >= -1e-4)
    own[y0:y1, x0:x1][ok] = f
    bary[y0:y1, x0:x1][ok] = np.stack([b0, b1, b2], -1)[ok]
filled = own >= 0
F, B = own[filled], np.clip(bary[filled].astype(float), 0, 1)
B /= B.sum(1, keepdims=True)
blend = lambda v: (v[tri[F]] * B[..., None]).sum(1) if v.ndim > 1 else (v[tri[F]] * B).sum(1)
P, N = blend(co), blend(M.normals(co, tri))
N /= np.linalg.norm(N, axis=1, keepdims=True)
hairs = aux[..., 1][filled].astype(float)
col, mask = C.paint(P, N, eyes, blend(M.hollow(co, tri)), hairs)
col = np.clip(col * (1 + 0.42 * (hairs - 0.5) * (1 - mask["bare"]))[:, None], 0, 1)
col = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.clip(col, 1e-9, 1) ** (1 / 2.4) - 0.055)
fur = 0.46 - 0.20 * C.ss(-0.36, -0.42, P[:, 1]) * C.ss(0.68, 0.70, P[:, 2]) - 0.14 * mask["ear"] - 0.18 * C.ss(0.20, 0.08, P[:, 2])
fur = np.clip(fur, 0.12, 1) * (1 - np.clip(mask["bare"] * 1.4, 0, 1)) * C.ss(0.004, 0.012, P[:, 2])
for v in eyes.values():
    fur *= C.ss(0.0178, 0.0258, np.linalg.norm(P - v["c"], axis=1))


def picture(name, values):
    im = np.zeros((SIZE, SIZE, 3))
    im[filled] = values
    have = filled.copy()
    for _ in range(12):  # bleed over the seams
        acc, cnt = np.zeros_like(im), np.zeros((SIZE, SIZE))
        for by in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            acc += np.roll(im * have[..., None], by, (0, 1))
            cnt += np.roll(have, by, (0, 1))
        new = ~have & (cnt > 0)
        im[new] = acc[new] / cnt[new][:, None]
        have |= new
    im[~have] = im[filled].mean(0)
    img = bpy.data.images.new(name, SIZE, SIZE, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.concatenate([im, np.ones((SIZE, SIZE, 1))], -1).astype(np.float32).ravel())
    img.filepath_raw = str(ROOT / f"tmp/dog/{name}.png")
    img.file_format = "PNG"
    img.save()


picture("cuervo", col)
picture("cuervo_aux", np.stack([aux[..., 0][filled], hairs, fur], 1))
print("PAINTED")
