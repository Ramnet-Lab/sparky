"""Cuervo written as a config for tools/pet.py. Only a check that the general path still makes the same animal (tools/test_pet.py);
the game's Cuervo comes from build_cuervo.py. Writes tmp/pets/cuervo_test/, never public/.
Run: blender -b --factory-startup --python tools/build_cuervo_pet.py"""
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cuervo_coat as C
import cuervo_shape as S
import cuervo_skin
import pet

ss = pet.ss

# name: (head, where the bone points, parent)
J = {
    "pelvis": ((0, 0.300, 0.500), (0, 0.20, 0.505), None),
    "spine1": ((0, 0.200, 0.505), (0, 0.09, 0.510), "pelvis"),
    "spine2": ((0, 0.090, 0.510), (0, -0.02, 0.510), "spine1"),
    "chest": ((0, -0.020, 0.510), (0, -0.155, 0.560), "spine2"),
    "neck1": ((0, -0.155, 0.560), (0, -0.215, 0.645), "chest"),
    "neck2": ((0, -0.215, 0.645), (0, -0.262, 0.725), "neck1"),
    "neck3": ((0, -0.262, 0.725), (0, -0.300, 0.780), "neck2"),
    "head": ((0, -0.300, 0.780), (0, -0.44, 0.790), "neck3"),
    "jaw": ((0, -0.368, 0.752), (0, -0.47, 0.722), "head"),
    "tongue1": ((0, -0.405, 0.727), (0, -0.432, 0.729), "jaw"),
    "tongue2": ((0, -0.432, 0.729), (0, -0.456, 0.731), "tongue1"),
    "tongue3": ((0, -0.456, 0.731), (0, -0.478, 0.732), "tongue2"),
    "tail1": ((0, 0.365, 0.560), (0, 0.395, 0.580), "pelvis"),
    "tail2": ((0, 0.395, 0.580), (0, 0.425, 0.595), "tail1"),
}
for s, k in ((1, "L"), (-1, "R")):
    J |= {
        f"scapula{k}": ((0.062 * s, -0.115, 0.575), (0.092 * s, -0.215, 0.425), "chest"),
        f"humerus{k}": ((0.092 * s, -0.215, 0.425), (0.103 * s, -0.118, 0.318), f"scapula{k}"),
        f"radius{k}": ((0.103 * s, -0.118, 0.318), (0.110 * s, -0.152, 0.110), f"humerus{k}"),
        f"carpus{k}": ((0.110 * s, -0.152, 0.110), (0.117 * s, -0.186, 0.030), f"radius{k}"),
        f"toesF{k}": ((0.117 * s, -0.186, 0.030), (0.120 * s, -0.245, 0.012), f"carpus{k}"),
        f"thigh{k}": ((0.066 * s, 0.305, 0.470), (0.100 * s, 0.262, 0.315), "pelvis"),
        f"shin{k}": ((0.100 * s, 0.262, 0.315), (0.101 * s, 0.445, 0.170), f"thigh{k}"),
        f"meta{k}": ((0.101 * s, 0.445, 0.170), (0.110 * s, 0.392, 0.034), f"shin{k}"),
        f"toesH{k}": ((0.110 * s, 0.392, 0.034), (0.118 * s, 0.328, 0.012), f"meta{k}"),
        f"flew{k}": ((0.045 * s, -0.440, 0.760), None, "head"),
        f"eye{k}": (None, None, "head"), f"lidU{k}": (None, None, "head"), f"lidD{k}": (None, None, "head"),
    }
J |= {"earL1": ((0.062, -0.318, 0.848), None, "head"), "earL2": ((0.068, -0.312, 0.890), None, "earL1"),
      "earR1": ((-0.062, -0.318, 0.848), None, "head"), "earR2": ((-0.072, -0.310, 0.888), None, "earR1")}


def keep(co):
    w = ss(-0.33, -0.39, co[:, 1]) * ss(0.66, 0.70, co[:, 2])  # the face keeps its shape
    paws = ss(0.09, 0.05, co[:, 2])
    ears = ss(0.86, 0.88, co[:, 2])
    return 0.30 + 0.40 * w + 0.2 * paws + 0.3 * ears


MOUTH = dict(
    stops=[(-0.038, -0.395, 0.708), (-0.036, -0.430, 0.698), (-0.035, -0.463, 0.702), (-0.030, -0.476, 0.715), (-0.020, -0.4845, 0.731), (-0.010, -0.490, 0.738),
           (0.010, -0.490, 0.738), (0.020, -0.4845, 0.731), (0.030, -0.476, 0.715), (0.035, -0.463, 0.702), (0.036, -0.430, 0.698), (0.038, -0.395, 0.708)],
    depth=0.19, half=0.045, inset=0.0030, bow=(0.009, -0.013),
    inner=lambda L: np.c_[L[:, 0] * 0.62, np.full(len(L), -0.388), 0.738 + (L[:, 2] - 0.735) * 0.25],
    jaw=lambda co: ss(-0.372, -0.425, co[:, 1]) * ss(0.655, 0.69, co[:, 2]),
)

TEETH = []
for s in (1, -1):
    for i, x in enumerate((0.0021, 0.0063, 0.0104)):
        TEETH.append(((x * s, -0.4785 + 6 * x * x * 4, 0.7315 - 0.0004 * i), (0.0020, 0.0016, 0.0052), 0, "jaw"))
        TEETH.append(((x * s * 0.95, -0.4715 + 6 * x * x * 4, 0.7445), (0.0019, 0.0016, 0.0040), 0, "head"))
    TEETH.append(((0.0152 * s, -0.4735, 0.7315), (0.0032, 0.0034, 0.0105), 1, "jaw"))
    TEETH.append(((0.0205 * s, -0.4640, 0.7400), (0.0034, 0.0038, 0.0120), -1, "head"))
    for i in range(4):
        TEETH.append(((0.0225 * s, -0.453 + 0.011 * i, 0.7265), (0.0026, 0.0052, 0.0050), 0, "jaw"))
        TEETH.append(((0.0245 * s, -0.448 + 0.011 * i, 0.7415), (0.0026, 0.0052, 0.0050), 0, "head"))


def weights(m):
    co, x, y, z, W, IX = m.co, m.x, m.y, m.z, m.W, m.IX
    ax = np.abs(x)
    cuervo_skin.limbs(co, m.tri, W, IX)
    # the skull is one bone from the back of the jaw forward
    solid = ss(-0.325, -0.365, y) * ss(0.690, 0.715, z)
    solid = np.maximum(solid, ss(-0.375, -0.40, y))
    solid = np.maximum(solid, ss(0.800, 0.835, z) * ss(-0.265, -0.300, y))
    W *= (1 - solid)[:, None]
    W[:, IX["head"]] += solid
    m.take("jaw", m.JAWW)
    for s, k in ((1, "L"), (-1, "R")):
        flew = np.exp(-(((x - 0.056 * s) / 0.020) ** 2 + ((y + 0.440) / 0.045) ** 2 + ((z - 0.708) / 0.030) ** 2)) * (1 - np.clip(m.below, 0, 1))
        m.take(f"flew{k}", 0.85 * flew)
        root = np.array(m.joints[f"ear{k}1"][0])
        ear = (x * s > 0.036) * (y > -0.372) * ss(0.846, 0.880, z if k == "L" else np.maximum(z, 0.846 + 0.6 * np.maximum(ax - 0.080, 0)))
        if k == "R":
            ear = np.maximum(ear, (x < -0.036) * (y > -0.372) * ss(0.086, 0.094, ax) * ss(0.80, 0.815, z))
        ear = ear * ss(-0.375, -0.360, y) * ss(0.79, 0.81, z)  # nothing below his jaw hangs from an ear
        ear = m.blur(np.clip(ear, 0, 1), 5)
        tip = ss(0.022, 0.062, np.linalg.norm(co - root, axis=1))
        m.take(f"ear{k}1", ear)
        move = W[:, IX[f"ear{k}1"]] * tip
        W[:, IX[f"ear{k}1"]] -= move
        W[:, IX[f"ear{k}2"]] += move
        v = m.eyes[k]
        q = co - v["c"]
        a, b, f = q @ v["out"], q @ v["up"], q @ v["g"]
        b2, rad = b + 0.16 * a, np.linalg.norm(q, axis=1)
        side = np.sqrt(np.clip(1 - (a / 0.0165) ** 2, 0, 1))
        m.take(f"lidU{k}", (b2 > 0) * (f > 0) * ss(0.0245, 0.0165, rad) * ss(0.0150, 0.0080, b2) * side)
        m.take(f"lidD{k}", (b2 <= 0) * (f > 0) * ss(0.0245, 0.0165, rad) * ss(0.0165, 0.0105, -b2) * side)


def flow(co):
    x, y, z = co.T
    ax = np.abs(x)
    out = np.where((y < -0.335)[:, None] & (z > 0.68)[:, None], co - np.array([0, -0.50, 0.785]), 0)
    neckish = (y < -0.17) & (z > 0.56) & ~((y < -0.335) & (z > 0.68))
    out[neckish] = [0, 0.62, -0.78]
    trunk = (out == 0).all(1)
    out[trunk] = np.stack([0 * z, np.interp(z, [0.1, 0.30, 0.45, 0.6], [0.05, 0.35, 0.8, 1.0]), np.interp(z, [0.1, 0.30, 0.45, 0.6], [-1, -0.8, -0.5, -0.12])], 1)[trunk]
    out[(z > 0.86) & (ax > 0.045)] = [0, 0.25, 1.0]
    return out


def fur(P, mask):
    return 0.46 - 0.20 * ss(-0.36, -0.42, P[:, 1]) * ss(0.68, 0.70, P[:, 2]) - 0.14 * mask["ear"] - 0.18 * ss(0.20, 0.08, P[:, 2])


HOW = SimpleNamespace(
    shape=S.make, eyes=lambda: S.EYES, eye_r=S.EYE_R, eye_hide=0.0002, keep=keep, thin=0.60, joints=J, mouth=MOUTH, teeth=TEETH,
    tongue=dict(root=-0.400, length=0.080, z=0.7270, rise=0.0060, half=0.0165, thick=0.0042, groove=0.0016, groove_w=0.004),
    weights=weights, voxel=0.07, flow=flow, paint=C.paint, fur=fur, grain=(1500, 760),
    size=2048, face=lambda mid: (mid[:, 1] < -0.315) & (mid[:, 2] > 0.69), face_share=0.5, near=17000, skin=4200,
)

pet.build("cuervo_test", HOW)
