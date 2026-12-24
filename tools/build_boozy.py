"""Boozy Bear, the toy Aussie, as a config for tools/pet.py. +x is his left, -y forward, +z up, in his own units (see boozy_shape.py).
Run: blender -b --factory-startup --python tools/build_boozy.py [-- fast]
then: node tools/pack_pet.mjs boozy && python3 tools/pack_pet_textures.py boozy"""
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import boozy_coat as C
import boozy_shape as S
import cuervo_mesh as M
import pet
import pet_hair
from boozy_shape import BIG, place, settle

ss = pet.ss
CO, TRI = S.make()


def low(*p):
    return tuple(map(float, settle(p)))


def up(*p):
    return tuple(map(float, place(p)))


J = {
    "pelvis": (low(0, 0.320, 0.505), low(0, 0.215, 0.510), None),
    "spine1": (low(0, 0.215, 0.510), low(0, 0.100, 0.510), "pelvis"),
    "spine2": (low(0, 0.100, 0.510), low(0, -0.020, 0.510), "spine1"),
    "chest": (low(0, -0.020, 0.510), low(0, -0.155, 0.560), "spine2"),
    "neck1": (low(0, -0.155, 0.560), low(0, -0.215, 0.645), "chest"),
    "neck2": (low(0, -0.215, 0.645), low(0, -0.262, 0.725), "neck1"),
    "neck3": (low(0, -0.262, 0.725), low(0, -0.300, 0.780), "neck2"),
    "head": (low(0, -0.300, 0.780), up(0, -0.44, 0.790), "neck3"),
    "jaw": (up(0, -0.372, 0.768), up(0, -0.455, 0.748), "head"),
    "tongue1": (up(0, -0.400, 0.7520), up(0, -0.425, 0.7535), "jaw"),
    "tongue2": (up(0, -0.425, 0.7535), up(0, -0.450, 0.7545), "tongue1"),
    "tongue3": (up(0, -0.450, 0.7545), up(0, -0.474, 0.7555), "tongue2"),
    "tail1": (low(0, 0.378, 0.545), low(0, 0.410, 0.550), "pelvis"),
    "tail2": (low(0, 0.410, 0.550), low(0, 0.436, 0.553), "tail1"),
}
for s, k in ((1, "L"), (-1, "R")):
    J |= {
        f"scapula{k}": (low(0.056 * s, -0.115, 0.575), low(0.074 * s, -0.205, 0.420), "chest"),
        f"humerus{k}": (low(0.074 * s, -0.205, 0.420), low(0.082 * s, -0.118, 0.318), f"scapula{k}"),
        f"radius{k}": (low(0.082 * s, -0.118, 0.318), low(0.086 * s, -0.150, 0.115), f"humerus{k}"),
        f"carpus{k}": (low(0.086 * s, -0.150, 0.115), low(0.088 * s, -0.182, 0.032), f"radius{k}"),
        f"toesF{k}": (low(0.088 * s, -0.182, 0.032), low(0.089 * s, -0.240, 0.012), f"carpus{k}"),
        f"thigh{k}": (low(0.060 * s, 0.305, 0.470), low(0.080 * s, 0.262, 0.318), "pelvis"),
        f"shin{k}": (low(0.080 * s, 0.262, 0.318), low(0.082 * s, 0.440, 0.175), f"thigh{k}"),
        f"meta{k}": (low(0.082 * s, 0.440, 0.175), low(0.084 * s, 0.392, 0.036), f"shin{k}"),
        f"toesH{k}": (low(0.084 * s, 0.392, 0.036), low(0.085 * s, 0.335, 0.012), f"meta{k}"),
        f"flew{k}": (up(0.020 * s, -0.448, 0.765), None, "head"),
        f"eye{k}": (None, None, "head"), f"lidU{k}": (None, None, "head"), f"lidD{k}": (None, None, "head"),
        f"ear{k}1": (up(0.050 * s, -0.320, 0.852), None, "head"),
        f"ear{k}2": (up(0.082 * s, -0.311, (0.897 + 0.004 * s)), None, f"ear{k}1"),
    }


def keep(co):
    h = C.head(co)
    face = ss(-0.355, -0.385, h[:, 1]) * ss(0.725, 0.740, h[:, 2])
    ears = ss(0.856, 0.870, h[:, 2])
    return 0.25 + 0.45 * face + 0.2 * ss(0.06, 0.03, co[:, 2]) + 0.25 * ears


def lips():
    """Points on the skin along the line of his mouth, from the right corner round the front to the left."""
    h = C.head(CO)
    half = []
    for y, z in S.LIPS:
        near = (np.abs(h[:, 1] - y) < 0.004) & (np.abs(h[:, 2] - z) < 0.004) & (h[:, 0] > 0)
        q = CO[near]
        half.append(q[np.argmax(q[:, 0])] if y > -0.48 else q[np.argmin(q[:, 1])])
    mid = CO[(np.abs(CO[:, 0]) < 0.003) & (np.abs(h[:, 2] - S.LIPS[-1][1]) < 0.004)]
    mid = mid[np.argmin(mid[:, 1])]
    return [tuple(p * [-1, 1, 1]) for p in half] + [(0.0, float(mid[1]), float(mid[2]))] + [tuple(p) for p in half[::-1]]


LINE = lips()
HINGE = up(0, -0.380, 0.7640)
MOUTH = dict(
    stops=LINE, depth=0.080, half=0.034, inset=0.0020, bow=(0.005, -0.009),
    inner=lambda L: np.c_[L[:, 0] * 0.6, np.full(len(L), HINGE[1]), HINGE[2] + (L[:, 2] - HINGE[2]) * 0.25],
    jaw=lambda co: ss(HINGE[1] + 0.004, HINGE[1] - 0.045, co[:, 1]) * ss(place([0, 0, 0.706])[2], place([0, 0, 0.726])[2], co[:, 2]),
)

TEETH = []


def tooth(x, y, z, r, point, bone):
    TEETH.append((up(x, y, z), tuple(v * BIG for v in r), point, bone))


for s in (1, -1):
    for i, x in enumerate((0.0015, 0.0045, 0.0074)):
        tooth(x * s, -0.4765 + 26 * x * x, 0.7605, (0.0015, 0.0012, 0.0032), 0, "head")
        tooth(x * s * 0.92, -0.4735 + 26 * x * x, 0.7520, (0.0014, 0.0012, 0.0030), 0, "jaw")
    tooth(0.0118 * s, -0.4700, 0.7580, (0.0021, 0.0024, 0.0078), -1, "head")
    tooth(0.0102 * s, -0.4715, 0.7545, (0.0019, 0.0022, 0.0070), 1, "jaw")
    for i in range(4):
        tooth((0.0148 + 0.0016 * i) * s, -0.458 + 0.0105 * i, 0.7575, (0.0017, 0.0042, 0.0036), -1, "head")
        tooth((0.0128 + 0.0016 * i) * s, -0.455 + 0.0105 * i, 0.7510, (0.0016, 0.0040, 0.0034), 1, "jaw")


def weights(m):
    co, x, y, z, W, IX = m.co, m.x, m.y, m.z, m.W, m.IX
    h = C.head(co)
    hy, hz = h[:, 1], h[:, 2]
    # his coat hangs from his trunk: what lies between the legs, on his chest and along his sides goes with the ribs, not with the legs
    bones = lambda names: [i for n, i in IX.items() if n.startswith(names)]
    side = np.abs(x)
    trunk = np.maximum(ss(0.052, 0.028, side) * ss(0.20, 0.25, z) * ss(0.33, 0.27, y), ss(-0.100, -0.045, y) * ss(0.205, 0.150, y) * ss(0.19, 0.24, z))
    trunk = np.maximum(trunk, 0.75 * ss(0.36, 0.43, z) * ss(0.30, 0.22, y))
    moved = np.zeros(len(co))
    for cols, amount in ((bones(("scapula", "humerus", "radius", "carpus", "toes", "thigh", "shin", "meta")), trunk), (bones(("radius", "carpus", "toes", "shin", "meta")), ss(0.255, 0.310, z))):
        for c in cols:
            off = W[:, c] * amount
            W[:, c] -= off
            moved += off
    spine = (("chest", -0.09), ("spine2", 0.04), ("spine1", 0.16), ("pelvis", 0.27))
    at = [v for _, v in spine]
    for i, (name, _) in enumerate(spine):
        W[:, IX[name]] += moved * np.interp(y, at, np.eye(len(spine))[i])
    soft = ss(0.13, 0.20, z) * ss(-0.26, -0.18, y) * ss(0.42, 0.34, y)
    was = W.copy()
    for c in np.nonzero(was.max(0) > 0.002)[0]:
        W[:, c] += soft * (m.blur(was[:, c], 20) - was[:, c])
    W /= W.sum(1, keepdims=True)
    # the skull is one bone from the back of the jaw forward
    solid = ss(-0.318, -0.352, hy) * ss(0.706, 0.728, hz)
    solid = np.maximum(solid, ss(0.815, 0.842, hz) * ss(-0.268, -0.300, hy))
    W *= (1 - solid)[:, None]
    W[:, IX["head"]] += solid
    m.take("jaw", m.JAWW)
    for s, k in ((1, "L"), (-1, "R")):
        pad = np.exp(-(((h[:, 0] - 0.020 * s) / 0.012) ** 2 + ((hy + 0.455) / 0.026) ** 2 + ((hz - 0.765) / 0.011) ** 2)) * (1 - np.clip(m.below, 0, 1))
        m.take(f"flew{k}", 0.75 * pad)
        ear = m.blur((h[:, 0] * s > 0.026) * ss(0.852, 0.876, hz + 0.75 * np.maximum(h[:, 0] * s - 0.058, 0)) * ss(-0.240, -0.275, hy), 6)
        tip = ss(0.020, 0.052, np.linalg.norm(co - np.array(m.joints[f"ear{k}1"][0]), axis=1))
        m.take(f"ear{k}1", ear)
        move = W[:, IX[f"ear{k}1"]] * tip
        W[:, IX[f"ear{k}1"]] -= move
        W[:, IX[f"ear{k}2"]] += move
        v = m.eyes[k]
        q = co - v["c"]
        a, b, f = q @ v["out"], q @ v["up"], q @ v["g"]
        b2, rad = b - 0.03 * a, np.linalg.norm(q, axis=1)
        edge = np.sqrt(np.clip(1 - (a / 0.0178) ** 2, 0, 1))
        m.take(f"lidU{k}", (b2 > 0) * (f > 0) * ss(0.0265, 0.0178, rad) * ss(0.0165, 0.0098, b2) * edge)
        m.take(f"lidD{k}", (b2 <= 0) * (f > 0) * ss(0.0265, 0.0178, rad) * ss(0.0160, 0.0090, -b2) * edge)


def flow(co):
    """Back from his nose, down off his spine and out behind, down his chest, and back off the legs."""
    x, y, z = co.T
    h = C.head(co)
    hx, hy, hz = h.T
    on = (hy < -0.325) & (hz > 0.735)
    out = np.zeros_like(co)
    out[on] = (h - np.array([0, -0.500, 0.785]))[on]
    cape = ~on & (y < -0.12) & (z > 0.42)
    out[cape] = np.stack([0.35 * np.sign(x) * ss(0.02, 0.08, np.abs(x)), 0.35 + 0 * x, -0.95 + 0 * x], 1)[cape]
    rest = ~on & ~cape
    out[rest] = np.stack([0.25 * np.sign(x) * ss(0.02, 0.08, np.abs(x)) * (z > 0.30), np.interp(z, [0.06, 0.20, 0.36, 0.52], [0.10, 0.65, 0.75, 1.0]), np.interp(z, [0.06, 0.20, 0.36, 0.52], [-1, -0.8, -0.65, -0.22])], 1)[rest]
    ear = (hz > 0.858) & (np.abs(hx) > 0.036)
    out[ear] = np.stack([np.sign(x), 0.15 + 0 * x, 0.55 + 0 * x], 1)[ear]
    return out


def fur(P, mask):
    """1 is the longest hair he has: the ruff, the chest, the breeches. His face, ears and the fronts of his legs are short."""
    x, y, z = P.T
    h = C.head(P)
    hy, hz = h[:, 1], h[:, 2]
    long = 0.62 + 0.38 * np.maximum(ss(-0.10, -0.20, y) * ss(0.24, 0.34, z), ss(0.24, 0.34, y) * ss(0.16, 0.24, z))
    long = np.maximum(long, 0.85 * ss(0.36, 0.28, z) * ss(0.20, 0.25, z))
    legs = ss(0.235, 0.175, z)
    behind = np.where(y < 0.1, ss(-0.140, -0.100, y), ss(0.36, 0.42, y) * ss(0.08, 0.13, z))
    long = long * (1 - legs) + legs * (0.16 + 0.62 * behind * ss(0.05, 0.10, z))
    face = ss(-0.300, -0.372, hy) * ss(0.722, 0.745, hz)
    long = long * (1 - face) + face * (0.17 - 0.09 * ss(-0.42, -0.47, hy))
    crown = ss(0.815, 0.845, hz) * (1 - face)
    long = long * (1 - 0.45 * crown)
    return long * (1 - mask["ears"]) + mask["ears"] * 0.30


HOW = SimpleNamespace(
    shape=lambda: (CO, TRI), eyes=lambda: S.EYES, eye_r=S.EYE_R, eye_hide=0.0002, keep=keep, thin=0.24, joints=J, mouth=MOUTH, teeth=TEETH,
    tongue=dict(root=up(0, -0.396, 0)[1], length=0.078 * BIG, z=up(0, 0, 0.7525)[2], rise=0.0030, half=0.0118, thick=0.0030, groove=0.0011, groove_w=0.0030),
    weights=weights, voxel=0.07, flow=flow, paint=C.paint, fur=fur, grain=(1300, 620),
    size=2048, face=lambda mid: (mid[:, 1] < -0.315) & (mid[:, 2] > 0.60), face_share=0.45, near=17000, skin=4200,
)


def locks(P):
    """How long his hair hangs, in m of his own size: the ruff, chest and breeches longest, a fringe on his ears, almost none on his face and the fronts of his legs."""
    hx, hy, hz = C.head(P).T
    ears = (hz > 0.858) & (np.abs(hx) > 0.036)
    long = 0.120 * fur(P, dict(ears=0 * hx)) ** 1.25
    face = ss(-0.300, -0.365, hy) * ss(0.706, 0.728, hz)
    long = long * (1 - face)
    # his ears are velvet with a fringe down the back edge, longest where they join his head
    return np.where(ears, 0.046 * ss(0.900, 0.862, hz) * ss(-0.306, -0.290, hy), long)


if __name__ == "__main__":
    if "hair" not in sys.argv:
        pet.build("boozy", HOW)
    pet_hair.grow("boozy", locks, count=9000)
