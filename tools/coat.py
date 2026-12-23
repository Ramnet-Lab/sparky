"""Paints Sparky's coat from the likeness sheet. Every color is a function of the rest-pose surface position,
so there are no seams and left and right stay independent (+x is his left, -y is forward)."""
import numpy as np

SUMMER = dict(base="A96B22", dark="6F400D", light="C8904A", belly="C0935A", white="F1E6D3",
              skin="5A5355", pink="CFA092", knee="774817")
WINTER = dict(base="CFA468", dark="A97B45", light="DEBE88", belly="D3AF78", white="F0E9DC",
              skin="56504C", pink="CFA092", knee="94693F")


def lin(h):
    c = np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _h(ix, iy, iz, s):
    n = (ix.astype(np.int64) * 374761393 + iy.astype(np.int64) * 668265263 + iz.astype(np.int64) * 2147483647 + s * 1274126177) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFFFF) / 0xFFFFFF


def noise(p, f, seed=0):
    q = p * f
    i = np.floor(q)
    t = q - i
    t = t * t * (3 - 2 * t)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = np.abs(1 - dx - t[..., 0]) * np.abs(1 - dy - t[..., 1]) * np.abs(1 - dz - t[..., 2])
                out = out + w * _h(i[..., 0] + dx, i[..., 1] + dy, i[..., 2] + dz, seed)
    return out


def fbm(p, f, n=4, seed=0):
    return sum(noise(p, f * 2 ** k, seed + k) * 0.5 ** k for k in range(n)) / sum(0.5 ** k for k in range(n))


def cells(p, f, seed=9):
    """Distance to the nearest and second nearest jittered cell center."""
    q = p * f
    i = np.floor(q)
    d1 = np.full(p.shape[:-1], 9.0)
    d2 = d1.copy()
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = i + (dx, dy, dz)
                jit = np.stack([_h(c[..., 0], c[..., 1], c[..., 2], seed + k) for k in range(3)], -1)
                d = np.linalg.norm(c + jit - q, axis=-1)
                d2 = np.minimum(d2, np.maximum(d, d1))
                d1 = np.minimum(d1, d)
    return d1, d2


def mix(a, b, t):
    return a + (b - a) * np.asarray(t)[..., None]


def head_frame(p):
    """t: 0 at the poll, 1 at the nose tip along the face. h: height in front of that line."""
    a, b = np.array([-1.13, 1.72]), np.array([-1.49, 1.42])
    d = (b - a) / np.linalg.norm(b - a)
    q = p[..., 1:] - a
    return q @ d / np.linalg.norm(b - a), q @ np.array([d[1], -d[0]])


def paint(p, n, part, ao, winter=False):
    """p, n: (N,3) rest position and normal. part: dict of (N,) region weights. Returns linear rgb, fur length, roughness."""
    C = {k: lin(v) for k, v in (WINTER if winter else SUMMER).items()}
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    big, mid, fine = fbm(p, 3.1, 4, 1), fbm(p, 11, 4, 11), fbm(p, 90, 3, 21)
    col = np.tile(C["base"], (len(p), 1))

    # broad shading of the coat: dark haunch, shoulder and upper legs; pale neck, elbow band and belly
    haunch = np.exp(-(((y - 0.42) / 0.27) ** 2 + ((z - 1.08) / 0.24) ** 2)) * ss(0.05, 0.2, np.abs(x))
    flank = np.exp(-(((y - 0.13) / 0.13) ** 2 + ((z - 0.97) / 0.16) ** 2))
    shoulder = np.exp(-(((y + 0.47) / 0.15) ** 2 + ((z - 1.05) / 0.22) ** 2))
    chest = part["torso"] * ss(-0.52, -0.66, y) * ss(1.25, 1.0, z)
    back = ss(1.3, 1.45, z) * ss(-0.45, -0.3, y)
    col = mix(col, C["dark"], np.clip(0.62 * haunch + 0.50 * flank + 0.46 * shoulder + 0.30 * back + 0.34 * chest, 0, 0.8) * (0.72 + 0.56 * big))
    col = mix(col, C["light"], np.clip(part["neck"] * (0.24 + 0.5 * (big - 0.5)), 0, 1))
    ribs = np.exp(-(((y + 0.17) / 0.17) ** 2 + ((z - 1.05) / 0.2) ** 2))
    col = mix(col, C["light"], ribs * 0.38)
    under = ss(0.25, 0.85, -n[:, 2]) * part["torso"]
    col = mix(col, C["belly"], under * 0.7)
    inner = ss(0.2, 0.8, -np.sign(x) * n[:, 0]) * part["leg"] * ss(0.45, 0.75, z)
    col = mix(col, C["belly"], inner * 0.6)

    # legs: warm and darker at knee and hock, slightly paler cannon
    joint = np.maximum(np.exp(-((z - 0.46) / 0.075) ** 2) * ss(-0.3, -0.45, y), np.exp(-((z - 0.50) / 0.085) ** 2) * ss(0.3, 0.45, y))
    fet = np.exp(-((z - 0.185) / 0.03) ** 2)
    col = mix(col, C["knee"], np.clip(part["leg"] * (0.55 * joint + 0.22 * fet), 0, 1))

    # dapples: pale spots in a darker net, strongest on the haunch and lower barrel
    d1, d2 = cells(p + 0.03 * (np.stack([mid, big, mid], -1) - 0.5), 21)
    spot = 1 - ss(0.12, 0.72, d1)
    area = np.clip(haunch * 1.1 + flank * 0.5 + 0.35 * ribs + 0.25 * shoulder, 0, 1) * (0 if winter else 1)
    col *= (1 + (0.27 * (spot - 0.4) - 0.03 * (1 - ss(0.0, 0.5, d2 - d1))) * area * (0.45 + 1.1 * big))[:, None]
    col *= (1 + 0.34 * (mid - 0.5) + 0.16 * (fine - 0.5))[:, None]
    # cloudy patches of deeper and paler gold, as on his neck and cheek in the barn photo
    cloud = fbm(p + 0.05 * np.stack([mid, big, mid], -1), 6.5, 4, 91)
    col = mix(col, C["dark"], 0.42 * ss(0.52, 0.72, cloud) * (1 - 0.5 * part["head"]))
    col = mix(col, C["light"], 0.42 * ss(0.50, 0.30, cloud))

    # face
    t, h = head_frame(p)
    hd = part["head"]
    front = ss(0.0, 0.45, n[:, 1] * -0.64 + n[:, 2] * 0.77)
    col = mix(col, C["dark"], hd * 0.20 * ss(0.1, 0.5, t) * (0.6 + 0.8 * mid))
    col = mix(col, C["light"], hd * 0.42 * ss(0.05, 0.12, np.abs(x)) * (1 - ss(0.45, 0.7, t)))
    eye = np.sqrt(((np.abs(x) - 0.10) / 1.2) ** 2 + (y + 1.238) ** 2 + (z - 1.615) ** 2)
    lid = np.sqrt(((np.abs(x) - 0.10) / 1.2) ** 2 + (y + 1.246) ** 2 + (z - 1.609) ** 2)  # bare skin reaches further at the inner corner
    col = mix(col, lin("6B5334"), hd * 0.55 * (1 - ss(0.035, 0.080, lid + 0.02 * (mid - 0.5))))
    col = mix(col, lin("2A2422"), hd * 0.95 * (1 - ss(0.027, 0.047, lid + 0.010 * (fine - 0.5))))
    # white hairs scattered through the face and up the throat (sharp in the barn photo)
    roan = ss(0.58, 0.80, noise(np.stack([x * 900, h * 900, t * 45], -1), 1, 77)) * ss(0.35, 0.65, fbm(p, 14, 3, 78))
    col = mix(col, lin("E3C79A"), roan * 0.22 * np.clip(hd + 0.6 * part["neck"] * ss(-0.75, -1.0, y), 0, 1))

    # blaze: star under the forelock, strip drifting to his right, traced from the grazing and porch photos.
    # His left edge is crisp with two gold notches, his right edge breaks up into the coat.
    kt = [0.110, 0.168, 0.208, 0.267, 0.326, 0.386, 0.445, 0.504, 0.545, 0.566, 0.585, 0.613, 0.663, 0.722, 0.781, 0.841, 0.880, 0.910]
    kr = [0.002, -0.020, -0.026, -0.033, -0.033, -0.027, -0.021, -0.017, -0.016, -0.016, -0.016, -0.016, -0.015, -0.016, -0.014, -0.009, -0.003, 0.001]
    kl = [0.010, 0.016, 0.025, 0.020, 0.010, 0.0085, 0.0085, 0.0095, 0.0130, 0.0235, 0.0215, 0.0155, 0.0145, 0.0170, 0.0190, 0.0175, 0.0145, 0.0125]
    along = np.stack([x * 330, t * 9, t * 0], -1)  # strand-shaped noise, long down the face
    hairs = noise(along, 1, 33) - 0.5
    edge = (fbm(p, 38, 3, 31) - 0.5) * 0.010 + hairs * 0.0035
    er, el = np.interp(t, kt, kr), np.interp(t, kt, kl)
    ragR, ragL = 0.0060 + 0.002 * ss(0.5, 0.3, t), 0.0022
    blaze = hd * front * ss(-ragR, ragR * 0.8, x - er + edge * 1.5) * ss(-ragL, ragL, el - x + edge * 0.6) * ss(0.095, 0.165, t + edge * 4) * (1 - ss(0.875, 0.935, t + edge * 2))
    fleck = ss(0.62, 0.74, fbm(p, 60, 2, 41)) * ss(0.45, 0.55, t) * (1 - ss(0.75, 0.85, t))

    for tc, tw, xc, xw, amt in ((0.515, 0.040, 0.021, 0.011, 0.62), (0.655, 0.050, 0.026, 0.012, 0.66), (0.56, 0.13, -0.034, 0.010, 0.42), (0.68, 0.05, -0.029, 0.009, 0.40)):
        g_ = np.exp(-((t - tc) / tw) ** 2 - ((x - xc + edge) / xw) ** 2)
        col = mix(col, lin("8A5414"), hd * front * g_ * amt)

    # muzzle: charcoal with a violet cast, from the corner of the mouth up to just above the nostrils
    ax_ = np.abs(x)
    tan_ = np.exp(-(((ax_ - 0.023) / 0.007) ** 2 + ((t - 0.895) / 0.050) ** 2)) * front * ss(0.6, 0.9, ao)   # golden hair runs down between snip and nostril
    muzzle = hd * ss(0.83, 0.96, t + 0.10 * ss(0.0, -0.10, h) + 0.05 * ss(0.02, 0.05, ax_) - 0.06 * tan_ + 0.07 * (mid - 0.5) + 0.09 * (fine - 0.5)) * (1 - 0.55 * tan_)
    nost = np.exp(-(((ax_ - 0.040) / 0.019) ** 2 + ((t - 0.945) / 0.060) ** 2))
    skin = mix(np.tile(C["skin"], (len(p), 1)), lin("332D30"), np.clip(0.85 * nost + 0.5 * ss(1.0, 1.08, t), 0, 1))
    chin = hd * ss(0.3, 0.8, -n[:, 2]) * ss(0.8, 0.95, t)
    skin = mix(skin, lin("7D6A55"), chin * 0.30)
    skin = mix(skin, lin("171213"), hd * ss(0.72, 0.40, ao) * nost)
    col = mix(col, skin * (0.84 + 0.32 * mid)[:, None], muzzle * 0.95)
    col = mix(col, C["white"], blaze * (1 - 0.25 * fleck))
    # small dark nick inside the blaze just below eye level
    scar = np.hypot((x - 0.001 + (t - 0.356) * 0.05) / 0.0019, (t - 0.356) / 0.017)
    col = mix(col, lin("59452F"), hd * front * (1 - ss(0.6, 1.15, scar + 0.5 * hairs)) * 0.85)

    # snip: pink skin from the end of the blaze to the lip, on his left of the center line, narrow above and wide below, inside a pale halo
    q = np.clip((t - 0.885) / 0.125, 0, 1)
    wob = (fbm(p, 95, 2, 35) - 0.5) * 0.010
    sr = 0.0108 - 0.0115 * q ** 0.8                                           # his right edge falls back to the center line
    sl = 0.0125 + 0.0060 * q ** 0.8 + 0.0011 * np.sin(q * 25)                 # his left edge is scalloped
    halo = hd * front * ss(-0.008, 0.001, x - sr + wob) * ss(-0.007, 0.001, sl - x + wob) * ss(0.86, 0.90, t) * (1 - ss(1.01, 1.05, t))
    col = mix(col, lin("A9A8A8"), halo * 0.60)
    snip = hd * front * ss(-0.0009, 0.0009, x - sr + wob) * ss(-0.0009, 0.0009, sl - x + wob * 1.2) * ss(0.880, 0.900, t + wob * 2) * (1 - ss(1.0, 1.025, t + wob * 3))
    col = mix(col, lin("DDB3A8"), snip * 0.94)
    brim = hd * front * np.exp(-((t - 1.045 + 0.4 * wob) / 0.010) ** 2) * ss(0.034, 0.020, ax_)
    col = mix(col, lin("A7A3A2"), brim * 0.45)
    earin = part["ear"] * ss(0.1, 0.6, -n[:, 1])
    col = mix(col, C["skin"], earin * 0.5)
    rim = part["ear"] * ss(1.79, 1.85, z)
    col = mix(col, C["dark"], rim * 0.4)

    # lower legs: tan fades into off-white at the hoof. Palest on right fore and left hind, only a hint on the other two.
    ragged = (fbm(p, 24, 3, 51) - 0.5) * 0.034 + (noise(np.stack([x * 260, y * 260, z * 14], -1), 1, 52) - 0.5) * 0.026
    pale = (x < 0) == (y < 0)
    top = np.where(pale, 0.215, 0.165)
    fade = part["leg"] * (1 - ss(0.0, 1.0, (z + ragged - 0.082) / (top - 0.082)))
    col = mix(col, lin("DFC9A2"), fade * np.where(pale, 0.62, 0.34))
    col = mix(col, lin("ECE1CC"), fade ** 2.2 * np.where(pale, 0.36, 0.10))
    dot_ = np.linalg.norm(p - np.array([-0.200, -0.640, 0.222]), axis=1)
    col = mix(col, lin("3A2A1C"), (1 - ss(0.003, 0.006, dot_)) * 0.8)

    # small marks: white fleck by the withers (photo 2, his right), dark nick mid-neck (photo 5, his right)
    fl = np.linalg.norm((p - np.array([-0.150, -0.50, 1.315])) * (0.55, 1, 1), axis=1)
    col = mix(col, C["white"], (1 - ss(0.007, 0.012, fl)) * (x < 0))
    nick = np.hypot((y + 0.80) + 0.4 * (z - 1.33), (z - 1.33) * 0.32)
    col = mix(col, C["skin"], (1 - ss(0.003, 0.007, nick)) * (x < -0.04) * part["neck"] * 0.75)

    # dark nicks on the chest: (across, height, half length, slope), from the barn photo
    for cx, cz, ln, sl_ in ((0.165, 1.016, 0.014, -0.35), (-0.075, 0.947, 0.010, 1.6), (-0.070, 0.887, 0.020, -0.25), (-0.036, 0.854, 0.011, -0.3), (0.069, 0.890, 0.007, 0.9)):
        dx, dz = x - cx, z - cz
        ca, sa = 1 / np.hypot(1, sl_), sl_ / np.hypot(1, sl_)
        cut = np.hypot((dx * ca + dz * sa) / ln, (dz * ca - dx * sa + 0.003 * (fine - 0.5)) / 0.0021)
        col = mix(col, lin("4A3420"), (1 - ss(0.6, 1.1, cut)) * ss(-0.55, -0.62, y) * (1 - part["leg"]) * 0.6)

    # clipped bridle path and the root of the mane and tail
    crest = part["neck"] * ss(0.55, 0.9, n[:, 2]) * (1 - ss(0.010, 0.022, ax_)) * ss(-0.40, -0.44, y)
    col = mix(col, lin("DDCBA4"), crest * 0.8)
    col = mix(col, lin("D2B988"), part["tail"] * 0.85)

    # dark skin where hair thins
    thin = np.clip(muzzle + hd * (1 - ss(0.024, 0.036, eye)) + earin * 0.3, 0, 1)
    fur = np.clip(1 - thin * 0.95 - 0.55 * part["leg"] * (z < 0.55) - 0.55 * hd, 0.04, 1) * (1.0 if winter else 0.55)
    rough = 0.62 - 0.12 * thin - 0.06 * big
    col *= (0.55 + 0.45 * ao)[:, None] ** 0.6
    return col, fur, rough


def paint_hoof(p, ao):
    """Horn: dark on left fore and right hind, brown on right fore, pale on left hind. Fine tubules run from coronet to
    ground, faint growth rings follow the coronet, and the sole shows bars and frog."""
    import feet
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    fore = y < 0
    yy = np.where(fore, y, feet.FET_F[0] + (y - feet.FET_H[0]) / feet.SQ)     # hind feet measured on the fore profile
    cor = np.interp(yy, [-0.722, -0.630], [0.0645, 0.0395])
    v = np.clip(z / cor, 0, 1)                                               # 1 at the coronet, 0 on the ground
    cx = np.where(fore, 0.1716, 0.1927) * np.sign(x)
    ang = np.arctan2(x - cx, -(yy + 0.685 + 0.030 * (1 - v)))
    g = np.stack([ang * 1.0, v * 0, x * 0 + np.where(fore, 3, 7) + (x > 0) * 11], -1)
    grain = noise(g + v[:, None] * (0, 0.10, 0), 46, 71) * 0.6 + noise(g + v[:, None] * (0, 0.16, 0), 120, 72) * 0.4
    band = fbm(g + v[:, None] * (0, 0.12, 0), 3.2, 2, 73)
    ring = noise(np.stack([v * 13 + 0.7 * fbm(p, 16, 2, 61), x * 0, y * 0], -1), 1, 62)
    pale, dark = lin("B0905C"), lin("4A3621")
    k = np.where(x > 0, np.where(fore, 0.88, 0.20), np.where(fore, 0.62, 0.76))
    col = mix(np.tile(pale, (len(p), 1)), dark, np.clip(k + (band - 0.5) * 0.55 + (grain - 0.5) * 0.20, 0, 1))
    col *= (0.93 + 0.14 * ring)[:, None]
    col = mix(col, lin("C9AE84"), ss(0.84, 1.0, v + (grain - 0.5) * 0.10) * 0.30)          # soft pale rim under the hair
    dust = ss(0.42, 0.0, v) * (0.35 + 0.5 * fbm(p, 60, 3, 66))
    col = mix(col, lin("8C7657"), dust * 0.55)                                               # dried earth near the ground
    sole = (z < 0.012) & (np.hypot((x - cx) / 0.055, (yy + 0.706) / 0.052) < 0.88)
    frog = ss(0.012, 0.006, np.abs(x - cx) - np.interp(yy, [-0.720, -0.655], [0.0, 0.020])) * (yy > -0.727)
    col = np.where(sole[:, None], mix(np.tile(lin("8D7C64"), (len(p), 1)), lin("4A4038"), frog), col)
    return col * (0.5 + 0.5 * ao)[:, None], np.zeros(len(p)), 0.66 + 0.14 * ring + 0.12 * dust
