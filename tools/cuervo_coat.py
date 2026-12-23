"""Paints Cuervo from the likeness sheet: every color is a function of where on the resting body it is, so there are no
seams, and left and right stay his own (+x is his left, -y is forward)."""
import numpy as np


def lin(h):
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


FAWN, RED, PALE, TAN = lin("A6642B"), lin("85451A"), lin("BF864D"), lin("C48D53")
BLACK, SOOT, WHITE, PINK, SKIN, GRAY = lin("17130F"), lin("33251B"), lin("F0E9DF"), lin("C98C86"), lin("2A201C"), lin("8C8783")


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
    c *= (1 + 0.10 * mid + 0.13 * fine)[:, None]

    # --- dark marks of the brow: a smudge down the middle and a thin line under it
    c = mix(c, SOOT, 0.62 * blob(np.c_[x - 0.002, y, z], (0, -0.385, 0.860), (0.0095, 0.05, 0.012)) * (0.8 + 0.5 * mid))
    c = mix(c, SOOT, 0.55 * blob(np.c_[x, y, z], (0, -0.42, 0.843), (0.0035, 0.05, 0.013)))

    # --- the mask
    edge = -0.4085 + 0.010 * mid + 0.006 * fine + 0.018 * ss(0.80, 0.74, z)
    mask = ss(edge + 0.013, edge - 0.012, y) * ss(0.834, 0.812, z - 0.004 * mid)
    mask *= 1 - 0.45 * ss(0.815, 0.835, z) * ss(0.030, 0.0, ax)
    for v in eyes.values():
        q = p - v["c"]
        a, b = q @ v["out"], q @ v["up"]
        f = q @ v["g"]
        rough = 0.10 * mid + 0.05 * fine
        ring = ss(1.18, 0.80, np.hypot((a + 0.004) / 0.0275, (b + 0.004) / 0.0250) + rough) * (f > -0.03)
        dab = ss(1.25, 0.55, np.hypot((a + 0.0095) / 0.0140, (b - 0.0215) / 0.0125) + 1.6 * rough) * (f > -0.03)  # the black dab over the inner corner
        tear = ss(1.2, 0.7, np.hypot((a + 0.016) / 0.017, (b + 0.021) / 0.020) + rough) * (f > -0.03)  # the black runs from the inner corner down into the muzzle
        ring = np.maximum(ring, tear)
        mask = np.maximum(mask, np.maximum(ring, 0.92 * dab))
    mask *= head
    bridge = blob(np.c_[ax, y, z], (0, -0.435, 0.822), (0.018, 0.03, 0.016))  # brindled fawn showing between the eyes
    black = mix(np.repeat(BLACK[None], len(p), 0), SOOT, 0.18 + 0.35 * mid)
    c = mix(c, black, mask * (1 - 0.42 * bridge * (0.8 + 0.6 * mid)))
    # his ears are nearly black outside, pink in the bowl
    ear = ss(0.834, 0.866, z + 0.010 * mid + 0.20 * (ax - 0.062)) * ss(0.040, 0.050, ax) * ss(-0.385, -0.365, y)
    ear = np.maximum(ear, ss(0.074, 0.084, ax) * ss(0.826, 0.840, z) * ss(-0.385, -0.365, y))
    c = mix(c, SOOT * 0.36, 0.97 * ear * (0.97 + 0.2 * mid))
    # silver hairs in the black of the muzzle
    front = ss(-0.425, -0.445, y) * head
    speck = (ss(0.35, 0.75, noise(p, 700, 21)) if hairs is None else ss(0.60, 0.80, hairs)) * ss(-0.35, 0.45, fbm(p, 60, 2, 25))
    c = mix(c, GRAY, 0.55 * speck * front * mask * ss(0.80, 0.77, z))
    c = mix(c, GRAY, 0.10 * front * mask * ss(0.785, 0.75, z))

    # --- the white crescent on top of his nose, with a tick up the middle
    shell = np.sqrt((x / 0.0365) ** 2 + ((z - 0.7810) / 0.0225) ** 2 + ((y + 0.490) / 0.027) ** 2)
    thick = 0.085 * ss(0.027, 0.004, np.abs(x + 0.001))
    white = 0.90 * ss(thick + 0.035, thick - 0.02, np.abs(shell - 1.20) + 0.05 * mid + 0.035 * fine) * ss(0.028, 0.022, np.abs(x + 0.001)) * ss(0.783, 0.788, z) * (y < -0.44)
    white = np.maximum(white, 0.6 * ss(0.0026, 0.0008, np.abs(x + 0.0015)) * ss(1.52, 1.38, shell) * (shell > 1.2) * (z > 0.785) * (y < -0.44))
    # chin: white bristles under the lip
    chin = blob(np.c_[x, y, z], (0, -0.482, 0.7225), (0.0235, 0.022, 0.0085))
    white = np.maximum(white, 0.92 * ss(0.38, 0.72, chin + 0.34 * mid + 0.22 * fine))

    # --- white chest, throat and stockings, with ragged edges
    rag = 0.010 * mid + 0.006 * fine
    front_ = ss(0.05, -0.35, n[:, 1])
    wide = np.interp(z, [0.36, 0.42, 0.48, 0.56, 0.62, 0.66, 0.69], [0.030, 0.050, 0.060, 0.040, 0.027, 0.026, 0.015])
    chest = ss(wide + 0.007, wide - 0.005, np.abs(x - 0.006) + rag) * ss(0.33, 0.37, z) * ss(0.70, 0.675, z) * ss(-0.13, -0.18, y) * np.maximum(front_, ss(-0.2, -0.6, n[:, 2]))
    throat = blob(p, (0.052, -0.325, 0.690), (0.017, 0.030, 0.030))  # the patch that shows behind his left jowl
    white = np.maximum(white, np.maximum(chest, ss(0.38, 0.62, throat + 0.15 * mid)))
    nape = ss(0.0065, 0.0030, np.abs(x - 0.012 - 0.2 * (y + 0.22)) + 0.4 * rag) * ss(-0.265, -0.250, y) * ss(-0.175, -0.195, y) * ss(0.3, 0.6, n[:, 2])
    white = np.maximum(white, 0.9 * nape)
    fore, hind = y < 0.05, y > 0.15
    sock = np.where(fore, 0.100 + 0.016 * np.sign(x) + 0.05 * np.maximum(-n[:, 1], 0), np.where(hind, 0.050, 0))
    white = np.maximum(white, ss(sock + 0.008, sock - 0.006, z + rag * 1.3) * (z < 0.25))
    belly = ss(-0.55, -0.9, n[:, 2]) * ss(-0.12, -0.05, y) * ss(0.26, 0.20, y) * ss(0.28, 0.32, z) * ss(0.055, 0.03, ax)
    white = np.maximum(white, 0.55 * belly)
    c = mix(c, WHITE * (1 + 0.05 * fine)[:, None], white)
    c = mix(c, PINK, 0.10 * white * ss(0.06, 0.02, z))

    # --- bare skin: nose, lids, lips, pads, claws, inside of the ears
    nose = ss(1.0, 0.86, np.hypot(x / 0.0365, (z - 0.7800) / np.where(z > 0.78, 0.0235, 0.0105))) * ss(-0.473, -0.478, y)
    c = mix(c, lin("14100F"), nose)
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
    # two dark moles on his right cheek
    for at, r, k in (((-0.083, -0.372, 0.808), 0.0030, 0.75), ((-0.080, -0.392, 0.762), 0.0042, 0.9)):
        c = mix(c, lin("2B1A14"), k * ss(r * 1.6, r * 0.7, np.linalg.norm((p - at) * [0.5, 1, 1], axis=1)))
    return np.clip(c, 0, 1), dict(bare=np.maximum(nose, rim), nose=nose, rim=rim, white=white, mask=mask, ear=ear)
