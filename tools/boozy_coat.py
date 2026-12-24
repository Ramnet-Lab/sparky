"""Boozy Bear's coat, from his photographs: black, with a white blaze, muzzle, throat and chest, and copper over his eyes, on his cheeks and down his legs."""
import numpy as np

from boozy_shape import BIG, HEAD, place
from cuervo_coat import blob, fbm, lin, mix, noise, ss

BLACK, BROWN, COPPER, PALE, WHITE = lin("141110"), lin("2B1A12"), lin("96552A"), lin("BE8450"), lin("F1EDE6")
IN = np.interp


def head(p):
    """Back to the head as it was drawn, before it was let down and made larger: the photographs were measured against that."""
    q = (p - HEAD) / BIG + HEAD
    q[:, 2] += 0.09
    return q


def paint(p, n, eyes, hollow=None, hairs=None):
    x, y, z = p.T
    ax = np.abs(x)
    big, mid, fine = fbm(p, 9, 3, 1), fbm(p, 34, 3, 5), fbm(p, 240, 2, 9)
    hair = np.zeros(len(p)) if hairs is None else hairs - 0.5
    rag = 0.42 * mid + 0.30 * fine + 0.75 * hair
    h = head(p)
    hx, hy, hz = np.abs(h[:, 0]), h[:, 1], h[:, 2]
    up = ss(0.615, 0.655, z + 0.02 * rag) * ss(-0.255, -0.285, y)  # what belongs to his head
    c = np.repeat(BLACK[None], len(p), 0)
    c = mix(c, BROWN, 0.22 * np.maximum(big, 0) + 0.10 * ss(-0.2, 0.5, n[:, 2]))
    c *= (1 + 0.12 * mid + 0.14 * fine)[:, None]

    # --- copper: a spot over each eye, his cheeks to the sides of the muzzle, the inside of the ears a little
    tan = np.zeros(len(p))
    brow = np.hypot((hx - 0.0290) / 0.0115, (hz - 0.8295 + 0.20 * (hx - 0.029)) / 0.0092)
    tan = np.maximum(tan, ss(1.25, 0.70, brow + 0.35 * rag) * ss(-0.375, -0.388, hy))
    under = np.hypot((hx - 0.0470) / 0.0170, (hz - 0.7920) / 0.0100)  # and a thinner ring under it
    tan = np.maximum(tan, 0.40 * ss(1.30, 0.45, under + 0.4 * rag) * ss(-0.365, -0.380, hy))
    cheek = np.hypot((hy + 0.3720) / 0.0440, (hz - 0.7650 + 0.10 * (hy + 0.372)) / 0.0215)
    tan = np.maximum(tan, ss(1.42, 0.30, cheek + 0.75 * rag) * ss(0.016, 0.026, hx) * ss(-0.445, -0.425, hy))
    tan *= up

    # --- white: the blaze starts high between the ears, is narrow between the eyes, and opens over the whole muzzle
    top = IN(hz, [0.770, 0.782, 0.793, 0.803, 0.815, 0.830, 0.845, 0.858, 0.868, 0.876], [0.040, 0.034, 0.021, 0.0105, 0.0068, 0.0066, 0.0088, 0.0098, 0.0070, 0.0])
    lean = IN(hz, [0.80, 0.87], [0.0, 0.0022])
    blaze = ss(-0.0024, 0.0024, top - np.abs(h[:, 0] - lean) + 0.0045 * rag) * ss(-0.300, -0.318, hy) * ss(0.768, 0.774, hz)
    back = IN(hz, [0.735, 0.750, 0.762, 0.774, 0.784, 0.793], [-0.402, -0.412, -0.422, -0.428, -0.426, -0.412])  # how far back the white of his muzzle goes
    snout = ss(0.006, -0.006, hy - back + 0.016 * rag) * ss(0.722, 0.730, hz) * ss(0.800, 0.788, hz)
    white = np.maximum(blaze, snout)
    # chin and throat, up behind the copper of the cheek, and down over the whole front of him
    chin = ss(0.006, -0.010, hz - IN(hy, [-0.47, -0.42, -0.36, -0.31, -0.28], [0.752, 0.748, 0.741, 0.735, 0.720]) + 0.016 * rag) * ss(0.66, 0.68, z) * ss(-0.262, -0.292, y)
    white = np.maximum(white, chin * up)
    white *= up
    half = IN(z, [0.215, 0.250, 0.300, 0.360, 0.420, 0.480, 0.540, 0.600, 0.660, 0.700], [0.010, 0.030, 0.046, 0.056, 0.064, 0.070, 0.074, 0.072, 0.068, 0.066])
    bib = ss(-0.012, 0.012, half - ax + 0.050 * rag) * ss(0.05, -0.30, n[:, 1] + 0.25 * rag) * ss(-0.130, -0.175, y) * ss(0.200, 0.235, z) * (1 - up)
    white = np.maximum(white, bib)
    belly = ss(0.050, 0.020, ax + 0.03 * rag) * ss(-0.70, -0.92, n[:, 2]) * (y > -0.16) * (y < 0.16) * (z > 0.2)
    white = np.maximum(white, 0.7 * belly)

    # --- legs: copper from the elbow and the stifle down, black running down the front of the thigh, white feet
    fore, hind = (y < -0.03) & (z < 0.30), (y > 0.12) & (z < 0.42)
    tan = np.maximum(tan, ss(0.012, -0.012, z - 0.232 + 0.075 * rag - 0.05 * ss(-0.2, -0.8, n[:, 0] * np.sign(x)) + 0.02 * n[:, 1]) * fore)
    line = 0.150 + 0.16 * ss(0.0, 0.8, n[:, 1]) + 0.10 * ss(0.0, -0.7, n[:, 0] * np.sign(x))
    tan = np.maximum(tan, ss(0.014, -0.014, z - line + 0.075 * rag) * hind)
    vent = np.hypot(x / 0.045, (z - 0.360) / 0.050)
    tan = np.maximum(tan, 0.8 * ss(1.2, 0.6, vent + 0.4 * rag) * (y > 0.36) * ss(0.2, 0.6, n[:, 1]))
    sock = np.where(y < 0.1, 0.068, 0.056) + np.where(x > 0, 0.006, -0.004)
    feet = ss(0.010, -0.010, z - sock + 0.040 * rag + 0.012 * n[:, 1]) * (z < 0.16)
    white = np.maximum(white, feet)

    shade = mix(np.repeat(COPPER[None], len(p), 0), PALE, np.clip(0.28 + 0.6 * mid + 0.35 * hair + 0.30 * ss(0.2, 0.9, np.abs(n[:, 1])) * (z < 0.32), 0, 1)) * (1 + 0.14 * fine)[:, None]
    c = mix(c, shade, np.clip(tan, 0, 1) * 0.95)
    snow = WHITE[None] * (1 + 0.05 * fine + 0.05 * mid)[:, None]
    c = mix(c, snow, np.clip(white, 0, 1))
    # small dark freckles on the white of his muzzle, close behind the nose
    dots = ss(0.66, 0.78, noise(h * [330, 330, 330], 1, 77) * 0.5 + 0.5) * snout * ss(-0.440, -0.455, hy) * ss(0.765, 0.772, hz)
    c = mix(c, lin("3A302B"), 0.45 * dots)

    # --- bare skin: nose, lips, lids, pads
    nose = ss(1.12, 0.94, np.hypot(np.hypot(hx / 0.0150, (hz - 0.7815) / 0.0125), (hy + 0.4900) / 0.0140)) * (hy < -0.4815)
    c = mix(c, lin("0E0C0C"), nose)
    rim = np.zeros(len(p))
    for v in eyes.values():
        q = p - v["c"]
        r, a, b = np.linalg.norm(q, axis=1), q @ v["out"], q @ v["up"]
        b = b - 0.03 * a
        rim = np.maximum(rim, ss(0.0205, 0.0180, r) * ((q @ v["g"]) > 0) * ss(1.45, 1.20, np.hypot(a / 0.0148, b / 0.0094)))
    c = mix(c, lin("0B0909"), 0.95 * rim)
    lip = np.zeros(len(p))
    if hollow is not None:
        lip = ss(40, 120, hollow) * (hy < -0.385) * ss(0.7680, 0.7640, hz) * ss(0.746, 0.750, hz)
        c = mix(c, lin("17110F"), 0.9 * lip)
    ears = ss(0.848, 0.866, hz) * ss(0.048, 0.060, hx) + ss(0.074, 0.082, hx) * (hz > 0.82)
    bowl = np.clip(ears, 0, 1) * ss(0.2, 0.7, -n[:, 1]) * ss(0.905, 0.885, hz)
    c = mix(c, lin("3A2620"), 0.45 * bowl)
    pads = ss(-0.80, -0.93, n[:, 2]) * ss(0.012, 0.004, z)
    c = mix(c, lin("1C1817"), 0.9 * pads)
    return np.clip(c, 0, 1), dict(bare=np.maximum(np.maximum(nose, rim), 0.9 * pads), nose=nose, rim=rim, white=white, tan=tan, lip=lip, up=up, bib=bib, ears=np.clip(ears, 0, 1))


def preview_eye(co, v):
    q = co - v["c"]
    r = np.linalg.norm(q, axis=1)
    ang = np.arccos(np.clip(q @ v["g"] / r, -1, 1))
    iris = mix(np.repeat(lin("4A2C18")[None], len(co), 0), lin("1A0F0A"), ss(0.62, 0.86, ang))
    return np.where((ang < 0.36)[:, None], [0.003, 0.003, 0.003], iris)
