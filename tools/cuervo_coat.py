"""Paints Cuervo from the likeness sheet: every color is a function of where on the resting body it is, so there are no
seams, and left and right stay his own (+x is his left, -y is forward)."""
import numpy as np


def lin(h):
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


FAWN, RED, PALE, TAN = lin("A6642B"), lin("85451A"), lin("BF864D"), lin("C48D53")
BLACK, SOOT, WHITE, PINK, SKIN, GRAY = lin("17130F"), lin("33251B"), lin("F0E9DF"), lin("C98C86"), lin("2A201C"), lin("A09A95")
GOLD = lin("BC8444")
COAL, PLUM, EAR = lin("302A27"), lin("40363A"), lin("3A2C23")


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _h(i, j, k, s):
    n = (i.astype(np.int64) * 374761393 + j.astype(np.int64) * 668265263 + k.astype(np.int64) * 2147483647 + s * 1274126177) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def noise(p, f, seed=0):
    q = p * f
    i = np.floor(q)
    t = q - i
    t = t * t * (3 - 2 * t)
    i = i.astype(np.int64)
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                w = (t[:, 0] if a else 1 - t[:, 0]) * (t[:, 1] if b else 1 - t[:, 1]) * (t[:, 2] if c else 1 - t[:, 2])
                out = out + w * _h(i[:, 0] + a, i[:, 1] + b, i[:, 2] + c, seed)
    return out * 2 - 1


def fbm(p, f, n=4, seed=0):
    return sum(noise(p, f * 2 ** k, seed + k) * 0.5 ** k for k in range(n)) / 1.9


def mix(a, b, t):
    return a + (b - a) * np.clip(t, 0, 1)[:, None]


def blob(p, c, r):
    return np.exp(-(((p - np.asarray(c)) / np.asarray(r)) ** 2).sum(1))


def paint(p, n, eyes, hollow=None, hairs=None):
    """Colors (linear) and a dict of masks: bare (no hair), wet, white. hairs is a 0 to 1 pattern drawn out along the coat."""
    x, y, z = p.T
    ax = np.abs(x)
    big, mid, fine = fbm(p, 9, 3, 1), fbm(p, 34, 3, 5), fbm(p, 260, 2, 9)
    head = ss(-0.285, -0.335, y) * ss(0.655, 0.70, z)
    # --- the red fawn: deep along the back and over the skull, pale under the belly and behind the thighs
    c = np.repeat(FAWN[None], len(p), 0)
    c = mix(c, RED, 0.55 * ss(0.2, 0.95, n[:, 2]) * ss(0.45, 0.56, z) + 0.22 * big)
    c = mix(c, PALE, 0.55 * ss(0.1, -0.7, n[:, 2]) * ss(0.62, 0.45, z))
    c = mix(c, PALE, 0.42 * blob(np.c_[ax, y, z], (0.12, 0.10, 0.40), (0.08, 0.12, 0.08)))
    c = mix(c, PALE, 0.45 * ss(0.38, 0.45, y) * ss(0.55, 0.40, z))
    c = mix(c, RED, 0.75 * blob(np.c_[ax, y, z], (0.0, -0.36, 0.874), (0.07, 0.07, 0.020)))
    c = mix(c, TAN, 0.50 * blob(np.c_[ax, y, z], (0.070, -0.385, 0.775), (0.03, 0.035, 0.035)))  # cheeks
    c = mix(c, TAN, 0.66 * blob(np.c_[ax, y, z], (0.034, -0.410, 0.8445), (0.022, 0.05, 0.0095)))  # the pale spots over his eyes
    c = mix(c, GOLD, np.maximum(0.30, 0.45 * head * ss(0.875, 0.845, z) * ss(-0.30, -0.36, y)))  # his face is more golden than his back
    c *= (1 + 0.10 * mid + 0.13 * fine)[:, None]

    # --- dark marks of the brow: a gray smudge down the middle and a thin line under it
    c = mix(c, SOOT, 0.50 * blob(np.c_[x - 0.002, y, z], (0, -0.385, 0.860), (0.0085, 0.05, 0.012)) * (0.7 + 0.7 * mid))
    c = mix(c, SOOT, 0.50 * blob(np.c_[x, y, z], (0, -0.42, 0.843), (0.0030, 0.05, 0.013)))
    lay = 0.5 + 0.5 * fine if hairs is None else hairs  # single hairs, light and dark
    fleck = ss(0.60, 0.84, lay) * ss(0.00, 0.45, noise(p, 900, 33))  # short ones

    # --- the mask: charcoal, not black, and it turns to gold hair by hair
    edge = -0.4045 + 0.007 * mid + 0.004 * fine + 0.016 * ss(0.80, 0.74, z)
    soft = lambda a, b, v: ss(a, b, v + (lay - 0.5) * 1.1 * (b - a))
    mask = soft(edge + 0.017, edge - 0.016, y) * ss(0.838, 0.808, z - 0.005 * mid)
    mask *= 1 - 0.50 * ss(0.812, 0.836, z) * ss(0.032, 0.0, ax)
    lids = np.zeros(len(p))
    for v in eyes.values():
        q = p - v["c"]
        a, b = q @ v["out"], q @ v["up"]
        f = q @ v["g"]
        rough = 0.10 * mid + 0.05 * fine + 0.22 * (lay - 0.5)
        ring = ss(1.22, 0.78, np.hypot((a + 0.003) / 0.0222, (b + 0.003) / 0.0192) + rough) * (f > -0.03)
        # over the inner corner the black runs up and in, and thins out
        up = np.clip((b - 0.008) / 0.020, 0, 1)
        dab = ss(1.2, 0.35, np.abs(a + 0.0085 + 0.0060 * up) / (0.0115 - 0.0060 * up) + 1.5 * rough) * ss(0.030, 0.016, b + 0.004 * mid) * ss(0.000, 0.008, b) * (f > -0.03)
        tear = ss(1.2, 0.7, np.hypot((a + 0.016) / 0.017, (b + 0.021) / 0.020) + rough) * (f > -0.03)  # the black runs from the inner corner down into the muzzle
        ring = np.maximum(ring, tear)
        lids = np.maximum(lids, ss(0.034, 0.018, np.linalg.norm(q, axis=1)) * (f > -0.02))
        mask = np.maximum(mask, np.maximum(ring, 0.80 * dab))
    mask *= head
    bridge = blob(np.c_[ax, y, z], (0, -0.435, 0.822), (0.018, 0.03, 0.016))  # brindled fawn showing between the eyes
    fold = np.exp(-(((y + 0.4175 - 0.45 * (z - 0.775)) / 0.0050) ** 2)) * ss(0.030, 0.038, ax) * ss(0.725, 0.745, z) * ss(0.802, 0.790, z)  # and in the fold beside his muzzle
    muzzle = ss(-0.415, -0.445, y)
    coal = mix(np.repeat(COAL[None], len(p), 0), PLUM, 0.75 * muzzle * ss(0.035, 0.015, ax) * ss(0.782, 0.765, z))
    coal = mix(coal, BLACK * 1.5, 0.70 * lids)
    coal *= (1 + 0.16 * mid + 0.10 * fine + 0.35 * (lay - 0.5))[:, None]
    shown = mask * (1 - np.clip(0.60 * bridge * (0.35 + 1.1 * lay) + 0.55 * fold * ss(0.35, 0.75, lay + 0.2 * mid), 0, 0.8))
    c = mix(c, coal, shown)
    # his ears: gray-brown hair over fawn, darker to the edge, pink in the bowl
    ear = ss(0.834, 0.866, z + 0.010 * mid + 0.20 * (ax - 0.062)) * ss(0.040, 0.050, ax) * ss(-0.385, -0.365, y)
    ear = np.maximum(ear, ss(0.074, 0.084, ax) * ss(0.826, 0.840, z) * ss(-0.385, -0.365, y))
    c = mix(c, mix(np.repeat(EAR[None], len(p), 0), FAWN * 0.75, 0.75 * ss(0.50, 0.85, lay + 0.25 * mid) * ss(0.905, 0.862, z)), 0.94 * ear)
    # silver in the black of the muzzle: thick along the lips, thin round the nose
    front = ss(-0.420, -0.440, y) * head
    old = 0.35 * ss(0.012, 0.040, ax) * ss(0.800, 0.770, z) + 0.75 * ss(0.750, 0.722, z)
    c = mix(c, GRAY, np.clip(0.62 * fleck * old + 0.15 * old, 0, 0.6) * front * mask)
    c = mix(c, GRAY, 0.30 * fleck * mask * ss(-0.44, -0.40, y) * lids * 0.6)

    # --- the white crescent on top of his nose, with a tick up the middle
    shell = np.sqrt((x / 0.0365) ** 2 + ((z - 0.7810) / 0.0225) ** 2 + ((y + 0.490) / 0.027) ** 2)
    thick = 0.080 * ss(0.030, 0.004, np.abs(x + 0.001))
    white = 0.80 * ss(thick + 0.055, thick - 0.03, np.abs(shell - 1.20) + 0.06 * mid + 0.05 * fine + 0.07 * (lay - 0.5)) * ss(0.030, 0.020, np.abs(x + 0.001)) * ss(0.783, 0.788, z) * (y < -0.44)
    white = np.maximum(white, 0.45 * ss(0.0030, 0.0006, np.abs(x + 0.0015) + 0.0008 * mid) * ss(1.60, 1.35, shell) * (shell > 1.2) * (z > 0.785) * (y < -0.44))
    # chin: white bristles under the lip, the skin pink behind them
    chin = blob(np.c_[x, y, z], (0, -0.482, 0.7225), (0.0255, 0.022, 0.0085))
    pink_chin = ss(0.45, 0.85, chin) * ss(0.7225, 0.7275, z)
    white = np.maximum(white, 0.92 * ss(0.34, 0.70, chin + 0.30 * mid + 0.22 * fine + 0.25 * (lay - 0.5)))

    # --- white chest, throat and stockings, with ragged edges
    rag = 0.010 * mid + 0.006 * fine
    front_ = ss(0.05, -0.35, n[:, 1])
    wide = np.interp(z, [0.36, 0.42, 0.48, 0.56, 0.62, 0.66, 0.69], [0.030, 0.050, 0.060, 0.040, 0.027, 0.026, 0.015])
    chest = ss(wide + 0.007, wide - 0.005, np.abs(x - 0.006) + rag) * ss(0.33, 0.37, z) * ss(0.70, 0.675, z) * ss(-0.13, -0.18, y) * np.maximum(front_, ss(-0.2, -0.6, n[:, 2]))
    throat = blob(p, (0.034, -0.325, 0.672), (0.026, 0.034, 0.036)) * ss(0.70, 0.688, z)  # it reaches up to the left, where it shows behind his jowl
    white = np.maximum(white, np.maximum(chest, ss(0.38, 0.62, throat + 0.15 * mid)))
    nape = ss(0.0045, 0.0015, np.abs(x - 0.012 - 0.35 * (y + 0.235)) + 0.4 * rag) * ss(-0.262, -0.250, y) * ss(-0.205, -0.222, y) * ss(0.3, 0.6, n[:, 2])
    white = np.maximum(white, 0.6 * nape)
    fore, hind = y < 0.05, y > 0.15
    sock = np.where(fore, 0.100 + 0.016 * np.sign(x) + 0.05 * np.maximum(-n[:, 1], 0), np.where(hind, 0.050, 0))
    white = np.maximum(white, ss(sock + 0.008, sock - 0.006, z + rag * 1.3) * (z < 0.25))
    belly = ss(-0.55, -0.9, n[:, 2]) * ss(-0.12, -0.05, y) * ss(0.26, 0.20, y) * ss(0.28, 0.32, z) * ss(0.055, 0.03, ax)
    white = np.maximum(white, 0.55 * belly)
    c = mix(c, WHITE * (1 + 0.05 * fine)[:, None], white)
    c = mix(c, PINK, 0.10 * white * ss(0.06, 0.02, z))

    # --- bare skin: nose, lids, lips, pads, claws, inside of the ears
    nose = ss(1.0, 0.86, np.hypot(x / 0.0365, (z - 0.7800) / np.where(z > 0.78, 0.0235, 0.0105))) * ss(-0.473, -0.478, y)
    middle = ss(0.0115, 0.0050, ax) * ss(0.7900, 0.7830, z)  # brown between the nostrils
    c = mix(c, mix(np.repeat(lin("2B2829")[None], len(p), 0), lin("4A382B"), 0.75 * middle), nose)
    hole = np.exp(-(np.hypot((ax - 0.0125) / 0.0056, (z - 0.7765) / 0.0050) ** 3)) * ss(-0.470, -0.480, y)
    for u in np.linspace(0, 0.8, 21):
        hole = np.maximum(hole, np.exp(-((np.linalg.norm((np.c_[ax, y, z] - [0.0135 + 0.0165 * u, -0.500 + 0.022 * u * u, 0.7755 - 0.0050 * np.sin(u * 2.2)]) * [1, 0.6, 1], axis=1) / 0.0026) ** 2)))
    c = mix(c, lin("070505"), 0.92 * hole)
    c = mix(c, lin("120E0E"), 0.8 * ss(0.0030, 0.0010, ax) * ss(-0.470, -0.480, y) * ss(0.741, 0.745, z) * ss(0.7700, 0.7670, z))  # the line from his nose to his lip
    c = mix(c, lin("B5807C"), 0.55 * pink_chin * ss(0.7, 0.3, lay))
    rim = np.zeros(len(p))
    for v in eyes.values():
        q = p - v["c"]
        r = np.linalg.norm(q, axis=1)
        rim = np.maximum(rim, ss(0.0215, 0.0165, r) * ((q @ v["g"]) > 0))
        haw = np.exp(-(((q @ v["out"]) + 0.0120) / 0.0028) ** 2 - (((q @ v["up"]) + 0.002) / 0.0035) ** 2) * ((q @ v["g"]) > 0.004)
        c = mix(c, lin("7E3D37"), 0.8 * haw)
    c = mix(c, lin("120D0B"), 0.85 * rim)
    if hollow is not None:
        lip = ss(40, 130, hollow) * ss(-0.43, -0.45, y) * ss(0.748, 0.742, z)
        c = mix(c, lin("120E0D"), 0.7 * lip)
        bowl = ss(0.842, 0.856, z) * ss(0.892, 0.875, z) * ss(0.055, 0.062, ax) * ss(0.080, 0.073, ax) * ss(-0.345, -0.330, y) * ss(-0.295, -0.305, y)
        c = mix(c, PINK * 0.55, 0.6 * bowl)
    # on his right cheek: a whorl with a line running back from it, and a mole near the corner of his mouth
    at = lambda q: np.hypot(y - q[1], z - q[2]) + (x > -0.04)
    whorl = at((-0.083, -0.368, 0.800))
    c = mix(c, lin("5E3A1E"), 0.42 * np.exp(-(((whorl - 0.0036) / 0.0013) ** 2)))
    tail = np.clip((y + 0.366) / 0.024, 0, 1)
    c = mix(c, lin("5E3A1E"), 0.40 * (x < 0) * ss(0.0014, 0.0004, np.abs(z - (0.7985 - 0.014 * tail))) * ss(0.0, 0.1, tail) * ss(1.0, 0.7, tail) * ss(0.055, 0.065, ax))
    c = mix(c, lin("2E1D1C"), 0.92 * ss(0.0050, 0.0026, at((-0.080, -0.386, 0.7600))))
    return np.clip(c, 0, 1), dict(bare=np.maximum(nose, rim), nose=nose, rim=rim, white=white, mask=mask, ear=ear)
