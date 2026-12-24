"""Paints Cuervo's pictures over the packed model, after tools/face_cuervo.py: python3 tools/face_paint.py RAW NEW OUTFOLDER
RAW: the parts as they were packed, NEW: as reshaped. The hair pattern and the hair lengths come from tmp/dog/cuervo_aux.png."""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

import cuervo_coat as C

raw, new, folder = sys.argv[1], sys.argv[2], Path(sys.argv[3])
root = Path(__file__).resolve().parent.parent
tri = np.fromfile(raw + "_coat.tri", np.uint32).reshape(-1, 3).astype(int)
uv = np.fromfile(raw + "_coat.uv", np.float32).reshape(-1, 2).astype(float)
build = lambda f: np.fromfile(f, np.float32).reshape(-1, 3).astype(float)[:, [0, 2, 1]] * [1, -1, 1]
co, no = build(raw + "_coat.pos"), build(raw + "_coat.nor")
hollow = np.load(new + "_hollow.npy")
aux = np.array(Image.open(root / "tmp/dog/cuervo_aux.png").convert("RGB")) / 255
S = aux.shape[0]
own, bary = np.full((S, S), -1), np.zeros((S, S, 3))
for f, t in enumerate(uv[tri] * S):
    x0, y0 = np.maximum(np.floor(t.min(0) - 1).astype(int), 0)
    x1, y1 = np.minimum(np.ceil(t.max(0) + 1).astype(int), S)
    X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
    D = (t[1, 0] - t[0, 0]) * (t[2, 1] - t[0, 1]) - (t[1, 1] - t[0, 1]) * (t[2, 0] - t[0, 0])
    if abs(D) < 1e-9:
        continue
    b1 = ((X - t[0, 0]) * (t[2, 1] - t[0, 1]) - (Y - t[0, 1]) * (t[2, 0] - t[0, 0])) / D
    b2 = ((t[1, 0] - t[0, 0]) * (Y - t[0, 1]) - (t[1, 1] - t[0, 1]) * (X - t[0, 0])) / D
    b0 = 1 - b1 - b2
    ok = (b0 >= -1e-3) & (b1 >= -1e-3) & (b2 >= -1e-3)
    own[y0:y1, x0:x1][ok] = f
    bary[y0:y1, x0:x1][ok] = np.stack([b0, b1, b2], -1)[ok]
on = own >= 0
F, B = own[on], np.clip(bary[on], 0, 1)
B /= B.sum(1, keepdims=True)
blend = lambda v: (v[tri[F]] * (B[..., None] if v.ndim > 1 else B)).sum(1)
P, N, H = blend(co), blend(no), blend(hollow)
N /= np.linalg.norm(N, axis=1, keepdims=True)
eyes = {}
for k, s in (("L", 1), ("R", -1)):
    g = np.array([0.36 * s, -1.0, 0.04])
    g /= np.linalg.norm(g)
    out = np.cross([0, 0, 1.0], g)
    out *= np.sign(out[0] * s) / np.linalg.norm(out)
    up = np.cross(out, g)
    eyes[k] = dict(c=np.array([0.0436 * s, -0.4087, 0.8155]), g=g, out=out, up=up * np.sign(up[2]))
hairs = aux[..., 1][on]
col, mask = C.paint(P, N, eyes, H, hairs)
face = C.ss(-0.36, -0.40, P[:, 1]) * C.ss(0.68, 0.70, P[:, 2])
col = np.clip(col * (1 + 0.42 * (hairs - 0.5) * (1 - mask["bare"]))[:, None], 0, 1)
col *= (1 - 0.45 * face * C.ss(60, 260, H) * (1 - 0.5 * mask["bare"]))[:, None]  # it is darker down in a fold
col = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.clip(col, 1e-9, 1) ** (1 / 2.4) - 0.055)
fur = 0.46 - 0.20 * C.ss(-0.36, -0.42, P[:, 1]) * C.ss(0.68, 0.70, P[:, 2]) - 0.14 * mask["ear"] - 0.18 * C.ss(0.20, 0.08, P[:, 2])
fur = np.clip(fur, 0.12, 1) * (1 - np.clip(mask["bare"] * 1.4, 0, 1)) * C.ss(0.004, 0.012, P[:, 2])
for v in eyes.values():
    fur *= C.ss(0.0178, 0.0258, np.linalg.norm(P - v["c"], axis=1))
shade = np.where(face > 0, np.minimum(aux[..., 0][on], 1 - 0.55 * face * C.ss(50, 300, H)), aux[..., 0][on])


def picture(name, values):
    im = np.zeros((S, S, 3))
    im[on] = values
    have = on.copy()
    for _ in range(12):  # bleed over the seams
        acc, cnt = np.zeros_like(im), np.zeros((S, S))
        for by in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            acc += np.roll(im * have[..., None], by, (0, 1))
            cnt += np.roll(have, by, (0, 1))
        more = ~have & (cnt > 0)
        im[more] = acc[more] / cnt[more][:, None]
        have |= more
    im[~have] = im[on].mean(0)
    Image.fromarray(np.clip(np.rint(im * 255), 0, 255).astype(np.uint8)).save(folder / f"{name}.webp", quality=95, method=6)


folder.mkdir(parents=True, exist_ok=True)
picture("cuervo", col)
picture("cuervo_aux", np.stack([shade, hairs, fur], 1))
print("painted", int(on.sum()), "dots")
