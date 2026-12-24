"""Cuervo's head, reworked from his photographs: larger eyes set wider, a rounder nose with real nostrils, full lips, the deep fold
behind them, and no shelf at the jaw. It moves points that are there already, so every list that counts on their order stays good.
Run by tools/face_cuervo.sh. Build space: +x is his left, -y is forward, +z is up, meters."""
import sys
from pathlib import Path

import numpy as np

EYE = np.array([0.0436, -0.4087, 0.8155])  # where his left eye was
EYE_TO, EYE_BIG = np.array([0.0505, -0.4060, 0.8160]), 1.28


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


class Skin:
    """A surface whose doubled points along the picture's seams count as one."""

    def __init__(self, p, tri):
        _, self.first, self.id = np.unique(np.round(p * 5e4).astype(int), axis=0, return_index=True, return_inverse=True)
        self.id = self.id.ravel()
        self.p, self.t = p[self.first].copy(), self.id[tri]
        e = np.sort(np.concatenate([self.t[:, [0, 1]], self.t[:, [1, 2]], self.t[:, [2, 0]]]), axis=1)
        self.e = np.unique(e[e[:, 0] != e[:, 1]], axis=0)
        self.deg = np.bincount(self.e.ravel(), minlength=len(self.p))

    def mean(self, v):
        out = np.zeros_like(v)
        np.add.at(out, self.e[:, 0], v[self.e[:, 1]])
        np.add.at(out, self.e[:, 1], v[self.e[:, 0]])
        return out / np.maximum(self.deg, 1)[:, None]

    def ease(self, mask, rounds, k=0.5, back=0.0):
        m = mask[:, None]
        for _ in range(rounds):
            self.p += m * k * (self.mean(self.p) - self.p)
            if back:
                self.p -= m * back * (self.mean(self.p) - self.p)

    def normals(self):
        t = self.t
        f = np.cross(self.p[t[:, 1]] - self.p[t[:, 0]], self.p[t[:, 2]] - self.p[t[:, 0]])
        n = np.zeros_like(self.p)
        for k in range(3):
            np.add.at(n, t[:, k], f)
        return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-15)


def near(p, c, r):
    """1 at a place on either side of his face, fading out over r."""
    q = np.c_[np.abs(p[:, 0]), p[:, 1], p[:, 2]]
    return np.exp(-(((q - np.asarray(c)) / np.asarray(r)) ** 2).sum(1))


def eye_move(p):
    """The eyes with their lids, wider apart and larger; the skin around goes along and fades out."""
    side = np.where(p[:, :1] < 0, -1.0, 1.0)
    m = np.c_[side, np.ones((len(p), 2))]
    q = p * m - EYE
    d = np.linalg.norm(q, axis=1)
    w = ss(0.050, 0.019, d) * ss(0.006, 0.020, p[:, 0] * side[:, 0])
    return p + w[:, None] * ((EYE_TO - EYE) + (EYE_BIG - 1) * q) * m


def sculpt(p, tri):
    s = Skin(p, tri)
    q = s.p
    # --- what was hard or torn is eased first
    shelf = near(q, (0.080, -0.345, 0.745), (0.030, 0.050, 0.036)) + near(q, (0.070, -0.33, 0.715), (0.030, 0.045, 0.030))
    s.ease(np.clip(1.5 * shelf, 0, 1) * ss(-0.415, -0.395, q[:, 1]), 22, 0.5)
    beside = near(s.p, (0.044, -0.432, 0.775), (0.018, 0.030, 0.026)) * ss(0.026, 0.034, np.abs(s.p[:, 0]))
    s.ease(np.clip(1.6 * beside, 0, 1), 40, 0.5, 0.2)
    lash = near(s.p, (0.046, -0.415, 0.8395), (0.026, 0.030, 0.008))
    s.ease(np.clip(1.5 * lash, 0, 1), 25, 0.5)
    s.p = eye_move(s.p)

    def out(field, amount):
        s.p += (np.asarray(field) * amount)[:, None] * s.normals()

    P = lambda: (np.abs(s.p[:, 0]), s.p[:, 0], s.p[:, 1], s.p[:, 2])
    # --- broad cheeks, and the corner of the jaw round under them
    out(near(s.p, (0.080, -0.352, 0.782), (0.034, 0.050, 0.036)), 0.0065)
    out(near(s.p, (0.066, -0.342, 0.742), (0.030, 0.045, 0.022)), 0.0040)
    # --- the brow: a soft heavy ridge over each eye, and one furrow down the middle
    out(near(s.p, (0.050, -0.398, 0.8475), (0.026, 0.030, 0.0085)), 0.0042)
    ax, x, y, z = P()
    out(np.exp(-(ax / 0.0045) ** 2) * ss(0.828, 0.838, z) * ss(0.878, 0.858, z) * ss(-0.33, -0.36, y), -0.0024)
    out(near(s.p, (0.015, -0.41, 0.846), (0.009, 0.04, 0.014)), 0.0016)
    # --- the nose: taller, with a rounded pad
    ax, x, y, z = P()
    nose = ss(1.35, 0.85, np.hypot(ax / 0.036, (z - 0.7815) / 0.021)) * ss(-0.462, -0.474, y)
    s.p[:, 2] += nose * 0.17 * (z - 0.7775)
    s.p[:, 1] -= nose * 0.0025
    # --- full pads either side of the groove under it, and lips that hang lower than his chin
    out(near(s.p, (0.0255, -0.482, 0.7510), (0.0150, 0.030, 0.0165)), 0.0052)
    out(near(s.p, (0.050, -0.450, 0.742), (0.016, 0.034, 0.026)), 0.0034)
    lip = near(s.p, (0.046, -0.452, 0.700), (0.018, 0.034, 0.020))
    s.p[:, 2] -= lip * 0.0085
    s.p[:, 0] += np.sign(s.p[:, 0]) * lip * 0.0015
    # --- the groove
    ax, x, y, z = P()
    out(np.exp(-(ax / 0.0017) ** 2) * ss(0.741, 0.747, z) * ss(0.7705, 0.766, z) * ss(-0.455, -0.465, y), -0.0022)
    # --- nostrils: a round hollow in front that runs out and back round the wing as a slit
    ax, x, y, z = P()
    front = ss(-0.470, -0.482, y)
    hole = np.exp(-(np.hypot((ax - 0.0125) / 0.0050, (z - 0.7765) / 0.0046) ** 3)) * front
    slit = 0
    for u in np.linspace(0, 1, 9):
        c = np.array([0.0135 + 0.0165 * u, -0.500 + 0.022 * u * u, 0.7755 - 0.0050 * np.sin(u * 2.2)])
        slit = np.maximum(slit, np.exp(-((np.linalg.norm((np.c_[ax, y, z] - c) * [1, 0.6, 1], axis=1) / 0.0030) ** 2)) * (1 - 0.35 * u))
    s.p[:, 1] += 0.0085 * hole
    out(slit, -0.0036)
    out(near(s.p, (0.0245, -0.492, 0.7845), (0.0085, 0.02, 0.0065)), 0.0022)  # the wing over it
    # --- the fold from under the eye down behind the lips, a roll behind it, and the shorter ones
    ax, x, y, z = P()
    n = s.normals()
    line = np.interp(z, [0.695, 0.715, 0.735, 0.755, 0.775, 0.790, 0.803], [-0.392, -0.398, -0.4045, -0.4110, -0.4175, -0.4245, -0.434])
    band = lambda d, w, lo, hi: np.exp(-(((y - line - d) / w) ** 2)) * ss(0.030, 0.040, ax) * ss(lo - 0.006, lo + 0.008, z) * ss(hi + 0.004, hi - 0.010, z)
    f = -0.0046 * band(0, 0.0036, 0.712, 0.803) + 0.0034 * band(0.0105, 0.0062, 0.712, 0.800) + 0.0016 * band(-0.0095, 0.0055, 0.712, 0.790)
    f += -0.0020 * band(0.0225, 0.0032, 0.722, 0.778) + 0.0012 * band(0.030, 0.0045, 0.722, 0.774)
    f += -0.0013 * band(-0.0175, 0.0028, 0.758, 0.798)
    s.p += f[:, None] * n
    s.ease(np.clip(np.abs(f) * 500, 0, 1), 3, 0.5)
    # --- bags under the eyes, following the lower lid
    c = np.abs(s.p) * [1, 0, 0] + s.p * [0, 1, 1] - EYE_TO
    r, low = np.linalg.norm(c, axis=1), ss(0.10, -0.55, c[:, 2] / (np.linalg.norm(c, axis=1) + 1e-9))
    out(low * (np.exp(-(((r - 0.0262) / 0.0022) ** 2)) * -0.0011 + np.exp(-(((r - 0.0300) / 0.0030) ** 2)) * 0.0010), 1)
    s.ease(np.clip(near(s.p, (0.03, -0.45, 0.76), (0.06, 0.07, 0.09)), 0, 1) * 0.5, 2, 0.4, 0.42)
    return s


def hollow(s):
    """How creased the skin is: positive in a fold (1/m)."""
    n, out, w = s.normals(), np.zeros(len(s.p)), np.zeros(len(s.p))
    for a, b in ((0, 1), (1, 0)):
        v = s.p[s.e[:, b]] - s.p[s.e[:, a]]
        np.add.at(out, s.e[:, a], 2 * (v * n[s.e[:, a]]).sum(1) / (v * v).sum(1))
        np.add.at(w, s.e[:, a], 1)
    return out / np.maximum(w, 1)


if __name__ == "__main__":
    pre, new = sys.argv[1], sys.argv[2]
    T = np.fromfile(pre + "_coat.tri", np.uint32).reshape(-1, 3).astype(int)
    space = lambda k: np.fromfile(f"{pre}_{k}.pos", np.float32).reshape(-1, 3).astype(float)[:, [0, 2, 1]] * [1, -1, 1]
    was = space("coat")
    s = sculpt(was, T)
    s.n = s.normals()
    to = lambda v: (v[:, [0, 2, 1]] * [1, 1, -1]).astype(np.float32)
    to(s.p[s.id]).tofile(new + "_coat.pos")
    to(s.n[s.id]).tofile(new + "_coat.nor")
    to(eye_move(space("eye"))).tofile(new + "_eye.pos")
    np.save(new + '_hollow.npy', hollow(s)[s.id])
    moved = np.linalg.norm(s.p[s.id] - was, axis=1)
    print("moved", int((moved > 1e-4).sum()), "points, at most", round(moved.max() * 1000, 1), "mm")
