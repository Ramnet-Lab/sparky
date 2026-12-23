"""Sparky's proportions. Each deform bone gets a length scale and two girth scales; joints follow the
hierarchy and vertices follow their skin weights, so the change stays smooth across joints."""
import json
import re
from pathlib import Path

import numpy as np

WITHERS = 1.473  # 14.2 hands, meters
ROOT = Path(__file__).resolve().parent.parent

# pattern: (length, lateral girth, sagittal girth)
SHAPE = [
    (r"spine\.00[12]", (1.00, 1.16, 1.12)),
    (r"spine\.003", (0.98, 1.14, 1.17)),
    (r"spine\.004", (0.98, 1.14, 1.20)),
    (r"spine\.00[56]", (0.98, 1.16, 1.20)),
    (r"chest", (1.00, 1.18, 1.14)),
    (r"breast", (1.00, 1.18, 1.10)),
    (r"neck\.001", (0.94, 1.24, 1.16)),
    (r"neck\.00[23]", (0.93, 1.24, 1.14)),
    (r"neck\.004", (0.93, 1.18, 1.08)),
    (r"head|skull|eye|nose|jaw", (0.97, 1.08, 1.05)),
    (r"DEF-ear", (0.86, 0.98, 0.98)),
    (r"mane", (0.95, 1.10, 1.00)),
    (r"tail", (0.95, 1.10, 1.10)),
    (r"pelvis", (1.00, 1.14, 1.10)),
    (r"thigh", (0.98, 1.20, 1.14)),
    (r"lower_leg", (0.92, 1.18, 1.16)),
    (r"hind_foot", (0.86, 1.10, 1.08)),
    (r"r_toe|f_toe", (0.92, 1.08, 1.06)),
    (r"r_hoof|f_hoof", (1.00, 1.06, 1.02)),
    (r"shoulder", (1.02, 1.16, 1.12)),
    (r"upper_arm", (0.98, 1.18, 1.14)),
    (r"forearm", (0.90, 1.20, 1.18)),
    (r"forefoot", (0.84, 1.10, 1.08)),
]


def params(name):
    for pat, v in SHAPE:
        if re.search(pat, name):
            return v
    raise KeyError(name)


def load():
    z = dict(np.load(ROOT / "tmp/base.npz"))
    meta = json.load(open(ROOT / "tmp/base.json"))
    for b in meta["bones"]:
        if re.search(r"DEF-(eye|nose|ear\.[LR]$|skull\.)", b):
            meta["parents"][b] = "DEF-head"
    meta["parents"]["DEF-skull"] = "DEF-head"
    return z, meta


def order(meta):
    done, out = set(), []
    while len(out) < len(meta["bones"]):
        for b in meta["bones"]:
            if b not in done and (meta["parents"][b] is None or meta["parents"][b] in done):
                done.add(b)
                out.append(b)
    return out


def warp(z, meta, hind_k):
    bones = meta["bones"]
    ix = {b: i for i, b in enumerate(bones)}
    head, tail = z["rest"][:, :3, 3], z["tails"]
    A = np.zeros((len(bones), 3, 3))
    for i, b in enumerate(bones):
        length, gx, gs = params(b)
        if re.search(r"lower_leg|hind_foot", b):
            length *= hind_k
        u = tail[i] - head[i]
        u /= np.linalg.norm(u)
        lat = np.array([1.0, 0, 0]) - u[0] * u
        if np.linalg.norm(lat) < 0.35:
            lat = np.array([0, 0, 1.0]) - u[2] * u
        lat /= np.linalg.norm(lat)
        B = np.stack([u, lat, np.cross(u, lat)], axis=1)
        A[i] = B @ np.diag([length, gx, gs]) @ B.T
    new = np.zeros_like(head)
    for b in order(meta):
        i, p = ix[b], meta["parents"][b]
        new[i] = head[i] if p is None else new[ix[p]] + A[ix[p]] @ (head[i] - head[ix[p]])
    W = z["W"].astype(float)
    W /= W.sum(1, keepdims=True)
    co = z["co"]
    out = np.zeros_like(co)
    for i in range(len(bones)):
        m = W[:, i] > 0
        out[m] += W[m, i:i + 1] * (new[i] + (co[m] - head[i]) @ A[i].T)
    return out, new


def withers_height(co, z, meta):
    """Top line directly above the shoulder blades."""
    ix = {b: i for i, b in enumerate(meta["bones"])}
    y = z["rest"][ix["DEF-shoulder.L"], 1, 3]
    m = (np.abs(z["co"][:, 1] - y) < 0.05) & (np.abs(z["co"][:, 0]) < 0.05)
    return co[m, 2].max()


def build():
    z, meta = load()
    ix = {b: i for i, b in enumerate(meta["bones"])}
    fore = z["W"][:, [ix["DEF-f_hoof.L"], ix["DEF-f_hoof.R"]]].sum(1) > 0.5
    hind = z["W"][:, [ix["DEF-r_hoof.L"], ix["DEF-r_hoof.R"]]].sum(1) > 0.5
    lo, hi = 0.6, 1.5
    for _ in range(40):
        k = (lo + hi) / 2
        co, new = warp(z, meta, k)
        if co[hind, 2].min() > co[fore, 2].min():
            lo = k
        else:
            hi = k
    ground = co[fore, 2].min()
    s = WITHERS / (withers_height(co, z, meta) - ground)
    mid = np.array([0.0, (co[fore, 1].mean() + co[hind, 1].mean()) / 2, ground])
    # small lateral offset in the source rig is removed so Sparky is centered
    mid[0] = (new[ix["DEF-shoulder.L"], 0] + new[ix["DEF-shoulder.R"], 0]) / 2
    co, new = (co - mid) * s, (new - mid) * s
    print(f"hind_k={k:.3f} scale={s:.3f} withers={withers_height(co, z, meta):.3f}")
    return z, meta, co, new, s
