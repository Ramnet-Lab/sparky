"""Grows an animal's long coat: locks of hair that leave the skin along the way the coat lies, stay outside the body, and follow the bones they lie over.
Used by a build script after pet.build: grow(name, length), or alone, without Blender: python3 tools/pet_hair.py boozy. Writes public/models/<name>_hair.bin, read by src/dog/silk.js.
The locks are in random order, so any first part of them is an even, thinner coat for a phone."""
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
POINTS = 6
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def finder(points, names):
    """The name of the point nearest to each of many places."""
    try:
        from scipy.spatial import cKDTree
        tree = cKDTree(points)
        return lambda P: names[tree.query(P)[1]]
    except ImportError:  # Blender's own Python
        from mathutils import Vector
        from mathutils.kdtree import KDTree
        tree = KDTree(len(names))
        for p, v in zip(points, names):
            tree.insert(Vector(p), int(v))
        tree.balance()
        return lambda P: np.array([tree.find(Vector(p))[1] for p in P])


def grow(name, length, count=9000, seed=5, shortest=0.018, lie=None, lift=None):
    """length(P), lie(P, flow) and lift(P): how long the hair is at a place, which way it falls there if not as the skin's own, and how far it stands off (1 is usual)."""
    d = np.load(ROOT / "tmp/pets" / name / "rigged.npz")
    rng = np.random.default_rng(seed)
    co, coat = d["co"], d["mat"] == list(d["mats"]).index("coat")
    flow = d["flow"] if lie is None else lie(co, d["flow"])
    tri, uv = d["tri"][coat], d["uv"][coat]
    a, b, c = (co[tri[:, k]] for k in range(3))
    face = np.cross(b - a, c - a)
    nor = np.zeros_like(co)
    for k in range(3):
        np.add.at(nor, tri[:, k], face)
    nor = unit(nor)
    used = np.unique(tri)
    near = finder(co[used], used)

    area = np.linalg.norm(face, axis=1) / 2
    long = length(co[tri].mean(1))
    # shorter hair covers less, so it grows closer together
    want = area * (long > shortest) / np.clip(long, 0.03, 0.10) ** 0.7
    pick = rng.choice(len(tri), count, p=want / want.sum())
    r = np.sqrt(rng.random(count)); s = rng.random(count)
    bary = np.stack([1 - r, r * (1 - s), r * s], 1)
    mixed = lambda v: (v * bary[:, :, None]).sum(1)
    root, n = mixed(co[tri[pick]]), unit(mixed(nor[tri[pick]]))
    at = mixed(uv[pick])
    down = unit(mixed(flow[tri[pick]]))
    L = length(root) * rng.uniform(0.70, 1.20, count)
    layer, side = rng.random(count), rng.normal(0, 0.16, count)
    wave, phase = rng.uniform(0.03, 0.10, count), rng.random(count) * 6.3
    across = np.cross(n, down)
    high = np.ones(count) if lift is None else lift(root)
    dirs = unit(down + n * (high * (0.35 + 0.30 * layer))[:, None] + across * side[:, None])
    loft = ((0.05 + 0.17 * layer) * L + 0.009) * high
    P, idx = [root - n * 0.003], [near(root)]
    for k in range(1, POINTS):
        t = k / (POINTS - 1)
        here = idx[-1]
        on = unit(flow[here] + 1e-6)
        dirs = unit(dirs * 0.62 + on * 0.38 + across * (np.sin(phase + 5.0 * t) * wave)[:, None])
        p = P[-1] + dirs * (L / (POINTS - 1))[:, None]
        for _ in range(2):  # never through the skin
            v = near(p)
            h = ((p - co[v]) * nor[v]).sum(1)
            least = loft * np.sin(np.pi * min(1, 0.25 + 0.62 * t))
            p = p + nor[v] * np.maximum(least - h, 0)[:, None]
            # nor standing off it like quills
            p = p - nor[v] * np.maximum(h - least * 2.2 - 0.010 * high, 0)[:, None] * 0.55
        P.append(p); idx.append(v)
    P, idx = np.stack(P, 1), np.stack(idx, 1)
    N = unit(nor[idx] * 0.65 + n[:, None] * 0.35)
    w, b4 = d["w"][idx], d["i"][idx]
    two = np.argsort(-w, axis=2)[:, :, :2]
    w2, b2 = np.take_along_axis(w, two, 2), np.take_along_axis(b4, two, 2)
    w2 = w2[:, :, 0] / np.maximum(w2.sum(2), 1e-6)
    game = lambda v: np.stack([v[..., 0], v[..., 2], -v[..., 1]], -1)  # his front is +z in the game
    out = ROOT / f"public/models/{name}_hair.bin"
    names = [str(x) for x in d["names"]]
    said = ",".join(names).encode()
    said += b" " * (-len(said) % 4)
    with open(out, "wb") as f:
        f.write(np.array([count, POINTS, len(said)], "<u4").tobytes()); f.write(said)
        f.write(np.round(game(P) * 20000).astype("<i2").tobytes())
        f.write(np.round(np.stack([at[:, 0], 1 - at[:, 1]], 1) * 65535).clip(0, 65535).astype("<u2").tobytes())
        f.write(np.round(game(N) * 127).astype("i1").tobytes())
        f.write(b2.astype("u1").tobytes()); f.write(np.round(w2 * 255).astype("u1").tobytes())
    print("HAIR", count, "locks", round(out.stat().st_size / 1e6, 2), "MB, longest", round(float(L.max()), 3))


if __name__ == "__main__":
    import importlib
    import sys
    import types

    sys.path.insert(0, str(Path(__file__).resolve().parent))
    for m in ("bpy", "bmesh", "openvdb"):  # the shape files name them, but no shape is made here
        sys.modules.setdefault(m, types.ModuleType(m))
    coat = importlib.import_module(f"{sys.argv[1]}_coat")
    grow(sys.argv[1], coat.locks, lie=getattr(coat, "lie", None), lift=getattr(coat, "lift", None))
