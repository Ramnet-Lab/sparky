"""Paints a pet again without building it again: python3 tools/repaint_pet.py boozy|mommy
Needs tmp/pets/<name>/rigged.npz and aux.png from its build. Shade and hair pattern in aux stay as they were."""
import importlib
import json
import sys
import types
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
for m in ("bpy", "bmesh", "openvdb"):  # the shape files name them, but no shape is made here
    sys.modules.setdefault(m, types.ModuleType(m))
name = sys.argv[1]
C = importlib.import_module(f"{name}_coat")
ss, HERE = C.ss, ROOT / "tmp/pets" / name

d = np.load(HERE / "rigged.npz", allow_pickle=True)
mats = [str(m) for m in d["mats"]]
skin = d["mat"] == mats.index("coat")
co, tri, uv = d["co"].astype(float), d["tri"][skin], d["uv"].reshape(-1, 3, 2)[skin]
co = co[:tri.max() + 1]
aux = np.asarray(Image.open(HERE / "aux.png").convert("RGB"))[::-1] / 255.0
SIZE = aux.shape[0]


def spread(v, by=None):
    """What the corners of the triangles add up to at every point."""
    out = np.zeros((len(co),) + v.shape[1:])
    for c in range(3):
        np.add.at(out, tri[:, c], v)
    return out


face = np.cross(co[tri[:, 1]] - co[tri[:, 0]], co[tri[:, 2]] - co[tri[:, 0]])
n = spread(face)
# points that lie on each other (a seam) share one normal
_, same = np.unique(np.round(co, 5), axis=0, return_inverse=True)
same = same.ravel()
both = np.zeros((same.max() + 1, 3))
np.add.at(both, same, n)
n = both[same]
n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12


def hollow():
    """How sharply the skin folds inward at a point (1/m), as in the build."""
    e = np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]])
    a, b = same[e[:, 0]], same[e[:, 1]]
    at = co[np.unique(same, return_index=True)[1]]
    nn = both / (np.linalg.norm(both, axis=1, keepdims=True) + 1e-12)
    w = at[b] - at[a]
    k = 2 * (w * nn[a]).sum(1) / ((w ** 2).sum(1) + 1e-12)
    s, c = np.zeros(len(at)), np.zeros(len(at))
    np.add.at(s, a, k)
    np.add.at(c, a, 1)
    return (s / np.maximum(c, 1))[same]


hol = hollow()
info = json.loads((HERE / "eyes.json").read_text())  # which way each eye looks: node extras "eyes" of the packed model
ball = d["co"][np.unique(d["tri"][d["mat"] == mats.index("eye")])].astype(float)
eyes = {}
for i, (k, s) in enumerate((("L", 1), ("R", -1))):
    q = ball[ball[:, 0] * s > 0]
    c = np.linalg.lstsq(np.c_[2 * q, np.ones(len(q))], (q ** 2).sum(1), rcond=None)[0][:3]
    v = np.array(info[i * 9:i * 9 + 9], float).reshape(3, 3)
    v = np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)  # back from the game's axes
    eyes[k] = dict(c=c, g=v[0], out=v[1], up=v[2])
    print("EYE", k, c.round(4), v.round(2).tolist())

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
P, N = blend(co), blend(n)
N /= np.linalg.norm(N, axis=1, keepdims=True)
hairs = aux[..., 1][filled]
col, mask = C.paint(P, N, eyes, blend(hol), hairs)
col = np.clip(col * (1 + 0.42 * (hairs - 0.5) * (1 - mask["bare"]))[:, None], 0, 1)
col = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.clip(col, 1e-9, 1) ** (1 / 2.4) - 0.055)

im = np.zeros((SIZE, SIZE, 3))
im[filled] = col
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
was = np.asarray(Image.open(HERE / "color.png").convert("RGB"))[::-1] / 255.0
print("PAINTED", name, SIZE, "changed by", round(float(np.abs(im - was)[filled].mean()), 4), "hollow", np.percentile(hol, [1, 50, 99]).round(0))
Image.fromarray((np.clip(im[::-1], 0, 1) * 255 + 0.5).astype(np.uint8)).save(HERE / (sys.argv[2] if len(sys.argv) > 2 else "color.png"))

if len(sys.argv) > 3:  # a flat look at the paint: python3 tools/repaint_pet.py boozy t.png front:0,.80,.16 under:0,.5,.5 ...  (view:x,z or y,size)
    shots = []
    for ask in sys.argv[3:]:
        view, rest = ask.split(":")
        u0, v0, size = map(float, rest.split(","))
        x, y, z = P.T
        a = np.radians({"front": 0, "half": 35, "side": 90}.get(view, 0))
        if view == "under":
            u, v, near, shade = x, -y, z, -N[:, 2]
        else:
            u, v, near = x * np.cos(a) + y * np.sin(a), z, y * np.cos(a) - x * np.sin(a)
            shade = -N[:, 1] * np.cos(a) + N[:, 0] * np.sin(a)
        W = 640
        i, j = ((u - u0) / size * W + W / 2).astype(int), (W / 2 - (v - v0) / size * W).astype(int)
        ok = (i >= 0) & (i < W) & (j >= 0) & (j < W) & (shade > 0)
        o = np.argsort(-near[ok])
        pic = np.full((W, W, 3), 0.55)
        pic[j[ok][o], i[ok][o]] = np.clip((col * (0.35 + 0.75 * shade)[:, None])[ok][o] ** 0.85, 0, 1)
        shots.append(pic)
    Image.fromarray((np.concatenate(shots, 1) * 255).astype(np.uint8)).save(ROOT / f"tmp/pets/{name}/look.png")
