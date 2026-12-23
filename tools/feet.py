"""Fetlock, pastern, coronet and hoof, built as clean rings from mid cannon to the sole.

Side profile follows a sound foot: the front of the pastern and the hoof wall share one line at about 50 degrees in front
and 53 behind, the heel runs parallel to the toe, and the heel bulbs sit under the back of the pastern.
Each ring is (front y, front z, back y, back z, half width). -y is forward."""
import numpy as np

SKIN = np.array([
    (-0.644, 0.262, -0.571, 0.262, 0.0290),
    (-0.6425, 0.238, -0.570, 0.238, 0.0295),
    (-0.6430, 0.216, -0.563, 0.211, 0.0330),
    (-0.6455, 0.196, -0.5535, 0.188, 0.0378),
    (-0.6525, 0.176, -0.5545, 0.164, 0.0380),
    (-0.6655, 0.156, -0.573, 0.139, 0.0345),
    (-0.6830, 0.134, -0.599, 0.115, 0.0312),
    (-0.7015, 0.112, -0.620, 0.094, 0.0310),
    (-0.7185, 0.0915, -0.632, 0.075, 0.0350),
    (-0.7310, 0.0760, -0.6345, 0.058, 0.0415),
    (-0.7385, 0.0665, -0.6330, 0.043, 0.0462)])
WALL = np.array([
    (-0.7400, 0.0640, -0.6345, 0.0395, 0.0472),
    (-0.7540, 0.0475, -0.6420, 0.0290, 0.0510),
    (-0.7720, 0.0260, -0.6530, 0.0150, 0.0556),
    (-0.7935, 0.0003, -0.6660, 0.0000, 0.0608)])
# his pasterns stand a little steeper than the textbook 50 degrees
for _t in (SKIN, WALL):
    _k = 1 - np.clip((0.205 - _t[:, 1]) / 0.08, 0, 1) * 0.13
    _kb = 1 - np.clip((0.205 - _t[:, 3]) / 0.08, 0, 1) * 0.13
    _t[:, 0], _t[:, 2] = -0.600 + (_t[:, 0] + 0.600) * _k, -0.600 + (_t[:, 2] + 0.600) * _kb
WALL[:, 2] += np.array([0, 0.001, 0.003, 0.005])
WALL[:, 4] *= np.array([1, 0.99, 0.975, 0.96])
FET_F, FET_H = np.array([-0.600, 0.188]), np.array([0.728, 0.188])
COF = np.array([-0.685, 0.056])
SQ = 0.93                     # the hind foot is a little steeper and narrower
BEND = 0.032                  # the skin turns over the whole fetlock, not along one line


def to_hind(y):
    return FET_H[0] + (y - FET_F[0]) * SQ


def spline(tab, t):
    """Natural cubic through the rows of tab at t in [0, 1], spaced by the length of the profile."""
    d = np.linalg.norm(np.diff((tab[:, :2] + tab[:, 2:4]) / 2, axis=0), axis=1)
    k = np.r_[0, np.cumsum(d)] / d.sum()
    n, h = len(k), np.diff(k)
    A, B = np.eye(n), np.zeros((n, tab.shape[1]))
    for i in range(1, n - 1):
        A[i, i - 1:i + 2] = h[i - 1], 2 * (h[i - 1] + h[i]), h[i]
        B[i] = 6 * ((tab[i + 1] - tab[i]) / h[i] - (tab[i] - tab[i - 1]) / h[i - 1])
    M = np.linalg.solve(A, B)
    i = np.clip(np.searchsorted(k, t) - 1, 0, n - 2)
    a, b, H = (k[i + 1] - t)[:, None], (t - k[i])[:, None], h[i][:, None]
    return (M[i] * a**3 + M[i + 1] * b**3) / (6 * H) + (tab[i] / H - M[i] * H / 6) * a + (tab[i + 1] / H - M[i + 1] * H / 6) * b


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def section(th, z_mid, hoof):
    """Outline of one ring: a runs -1 (front) to 1 (back), l is sideways. hoof: 0 leg, 1 horn."""
    c, s = np.cos(th), np.sin(th)
    f = np.minimum(th, 2 * np.pi - th)             # 0 at the front, pi at the back, same on both sides

    def bump(at, w):
        return np.exp(-((f - at) / w) ** 2)

    cannon = ss(0.200, 0.235, z_mid)
    fet = np.exp(-((z_mid - 0.183) / 0.026) ** 2)
    past = np.exp(-((z_mid - 0.115) / 0.030) ** 2)
    a = -c - fet * 0.045 * bump(np.pi, 0.30) - past * 0.10 * bump(np.pi, 0.45)
    lat = s * (1 - cannon * 0.13 * bump(1.85, 0.26) + fet * 0.05 * bump(2.2, 0.35) - past * 0.05 * bump(2.0, 0.4))
    back = ss(np.pi / 2, np.pi, f)
    ah = np.where(c > 0, -c, np.abs(c) ** 0.80) - 0.15 * bump(np.pi, 0.20)
    lh = np.sign(s) * np.where(c > 0, np.abs(s) ** 0.92, np.abs(s) ** (0.92 - 0.50 * back))
    w = hoof
    return a * (1 - w) + ah * w, lat * (1 - w) + lh * w


def build(ring, hind, side):
    """ring: (M,3) points of the cut edge, ordered from the front. Returns rows of points, material per row, and row heights."""
    M = len(ring)
    th = 2 * np.pi * np.arange(M) / M
    cx = (ring[:, 0].min() + ring[:, 0].max()) / 2
    sgn = np.sign(ring[M // 4, 0] - cx)            # which way the ring runs around the leg
    rows, mat = [], []

    def lay(r, w, extra=0.0):
        fy, fz, by, bz, hw = r
        a, lat = section(th, (fz + bz) / 2, w)
        f, b = np.array([fy, fz]), np.array([by, bz])
        mid, half = (f + b) / 2, (b - f) / 2
        yz = mid + a[:, None] * half
        return np.column_stack([cx + sgn * lat * (hw * (0.97 if hind else 1) + extra), to_hind(yz[:, 0]) if hind else yz[:, 0], yz[:, 1]])

    t = np.linspace(0, 1, 40)
    S = spline(SKIN, t)
    off = ring - lay(S[0], 0.0)
    for k, r in enumerate(S[1:], 1):
        rows.append(lay(r, ss(0.80, 1.0, t[k])) + off * (1 - ss(0.0, 0.42, t[k])))
        mat.append(0)
    tw = np.linspace(0, 1, 13)
    for k, r in enumerate(spline(WALL, tw)):
        rows.append(lay(r, 1.0))
        mat.append(1)
    ground = rows[-1]
    mid = ground.mean(0)
    for shrink, z in ((0.93, 0.0), (0.88, 0.004), (0.66, 0.008), (0.40, 0.007), (0.18, 0.005)):
        q = mid + (ground - mid) * shrink
        q[:, 2] = z
        rows.append(q)
        mat.append(1)
    return np.array(rows), np.array(mat), np.append(mid[:2], 0.005)


def weights(p, hind):
    """How far each point has passed the fetlock and the coffin joint."""
    y = FET_F[0] + (p[:, 1] - FET_H[0]) / SQ if hind else p[:, 1]
    q = np.column_stack([y, p[:, 2]])
    ax = COF - FET_F
    ax /= np.linalg.norm(ax)
    half = ax + np.array([0, -1.0])                 # the crease splits the joint angle evenly
    half /= np.linalg.norm(half)
    toe = ss(-BEND * 1.5, BEND * 1.5, (q - FET_F) @ half)
    # full hoof weight at the coronet, easing out up the pastern
    cor = np.interp(q[:, 0], [-0.7205, -0.629], [0.0665, 0.043])
    hoof = 1 - ss(0.0, 0.034, q[:, 1] - cor)
    return toe, hoof
