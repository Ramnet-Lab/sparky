"""Builds Cuervo through tools/pet.py into tmp/pets/cuervo_test/ and compares him with what build_cuervo.py made (tmp/dog/).
Collar, tags and their bone are left out: pet.py makes none. Run: python3 tools/test_pet.py [--no-build]"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BLENDER = "/Applications/Blender.app/Contents/MacOS/Blender"
if "--no-build" not in sys.argv:
    run = subprocess.run([BLENDER, "-b", "--factory-startup", "--python-exit-code", "1", "--python", str(ROOT / "tools/build_cuervo_pet.py")], capture_output=True, text=True)
    if run.returncode or "DONE" not in run.stdout:
        sys.exit(run.stdout[-3000:] + run.stderr[-3000:])

old, new = np.load(ROOT / "tmp/dog/rigged.npz"), np.load(ROOT / "tmp/pets/cuervo_test/rigged.npz")
bad = []


def check(what, value, limit):
    print(f"{what}: {value:.3g} (limit {limit:g})")
    if not value <= limit:
        bad.append(what)


def part(d, kind):
    """Points of one material, with their weights by bone name."""
    mats, names = list(d["mats"]), list(d["names"])
    ids = np.unique(d["tri"][d["mat"] == mats.index(kind)])
    w = np.zeros((len(ids), len(names)))
    np.put_along_axis(w, d["i"][ids], d["w"][ids], 1)
    return d["co"][ids], {n: w[:, k] for k, n in enumerate(names)}


for kind in ("coat", "eye", "mouth", "teeth", "tongue"):
    (pa, wa), (pb, wb) = part(old, kind), part(new, kind)
    print(kind, "points", len(pa), "->", len(pb))
    check(f"{kind} point count difference", abs(len(pa) - len(pb)), 0)
    # match by position; points doubled at the lip share a place, so among equals take the closest weights
    bones = sorted(set(wa) & set(wb))
    A, B = np.stack([wa[b] for b in bones], 1), np.stack([wb[b] for b in bones], 1)
    far, off = 0.0, 0.0
    for i in range(0, len(pa), 1000):
        d = np.linalg.norm(pa[i:i + 1000, None] - pb[None], axis=2)
        best = d.min(1)
        far = max(far, float(best.max()))
        for j in range(len(best)):
            same = np.nonzero(d[j] <= best[j] + 1e-6)[0]
            off = max(off, float(np.abs(B[same] - A[i + j]).max(1).min()))
    check(f"{kind} points, farthest from a match (m)", far, 1e-5)
    check(f"{kind} weights, largest difference", off, 1e-3)

ja, jb = dict(zip(old["names"], old["joints"])), dict(zip(new["names"], new["joints"]))
check("bones missing or extra (tag aside)", len((set(ja) - {"tag"}) ^ set(jb)), 0)
check("bones, farthest (m)", max(float(np.linalg.norm(ja[b] - jb[b])) for b in jb), 1e-4)

for made, was in (("color", "cuervo"), ("aux", "cuervo_aux")):
    a = np.asarray(Image.open(ROOT / f"tmp/dog/{was}.png").convert("RGB"), float)
    b = np.asarray(Image.open(ROOT / f"tmp/pets/cuervo_test/{made}.png").convert("RGB"), float)
    d = np.abs(a - b)
    print(f"{made} map: share of texels off by more than 2/255: {(d.max(2) > 2).mean():.5f}")
    check(f"{made} map, mean difference (of 255)", float(d.mean()), 1.0)

sys.exit("FAILED: " + ", ".join(bad) if bad else 0)
