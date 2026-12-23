"""Reshapes the boxer sculpt into Cuervo, from his likeness sheet. +x is his left, -y is forward, meters.
Run: blender -b --factory-startup --python tools/cuervo_shape.py"""
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).parent))
import cuervo_mesh as M

ss = M.ss
EYE_R = 0.0138
EYES = {}  # side -> center, gaze, out, up


def bump(p, c, r):
    return np.exp(-(np.linalg.norm((p - np.asarray(c)) / np.asarray(r), axis=1) ** 2))


def make():
    d = np.load(ROOT / "tmp/dog/base.npz")
    co, tri = d["co"], d["tri"]
    head = lambda p: ss(-0.27, -0.33, p[:, 1]) * ss(0.66, 0.70, p[:, 2])
    for _ in range(2):
        eye = lambda p: np.linalg.norm((np.abs(p[:, [0]]) * [1, 0, 0] + p * [0, 1, 1]) - [0.044, -0.425, 0.815], axis=1)
        co, tri = M.split(co, tri, lambda p: np.where(eye(p) < 0.035, 0.0022, np.where(head(p) > 0.5, 0.0042, 1)))
    e = M.edges(tri)
    ax = np.abs(co[:, 0])

    # --- his skin is smooth over the skull and flews, where the sculpt has wrinkles and pits
    y, z = co[:, 1], co[:, 2]
    old_eye = bump(np.c_[ax, y, z], (0.034, -0.425, 0.822), (0.034, 0.05, 0.030))
    brow = bump(np.c_[ax, y, z], (0.0, -0.40, 0.862), (0.075, 0.06, 0.032)) * (ax < 0.055)
    flew = bump(np.c_[ax, y, z], (0.055, -0.44, 0.745), (0.022, 0.05, 0.030)) * ss(0.030, 0.042, ax)
    fold = bump(np.c_[ax, y, z], (0.03, -0.44, 0.800), (0.03, 0.016, 0.014))
    ribs = ss(-0.14, -0.10, y) * ss(0.16, 0.12, y) * ss(0.30, 0.36, z)
    nose = ss(1.25, 0.95, np.hypot(ax / 0.030, (z - 0.781) / 0.019)) * ss(-0.452, -0.460, y)
    under = ss(0.05, 0.03, ax) * ss(0.16, 0.20, y) * ss(0.36, 0.33, y) * ss(0.31, 0.33, z) * ss(0.47, 0.44, z)
    smooth = np.clip(2.2 * old_eye + 1.8 * brow + 1.6 * flew + 0.5 * fold + 0.35 * ribs + under, 0, 1) * (1 - nose)
    co = M.relax(co, e, smooth, 60, 0.6, 0.0)
    co = M.relax(co, e, head(co) * 0.5 * (1 - nose), 4, 0.5, 0.52)
    co += (nose * 0.05)[:, None] * (co - [0, -0.462, 0.778]) * [1, 0.7, 1]  # a big black nose

    # --- proportions: a broad round skull, eyes wide apart, a longer square muzzle held up at the nose
    src, dst, reach = [], [], []

    def pull(a, b, r):
        for s in (1, -1) if a[0] else (1,):
            src.append((a[0] * s, *a[1:]))
            dst.append((b[0] * s, *b[1:]))
            reach.append(r)

    pull((0, -0.484, 0.780), (0, -0.499, 0.784), 0.050)  # nose forward and up
    pull((0.026, -0.476, 0.780), (0.0315, -0.489, 0.784), 0.024)  # and broad
    pull((0.045, -0.462, 0.735), (0.049, -0.476, 0.732), 0.045)  # full flews
    pull((0, -0.468, 0.715), (0, -0.476, 0.713), 0.040)  # chin
    pull((0.075, -0.365, 0.790), (0.0835, -0.365, 0.785), 0.055)  # cheeks
    pull((0.050, -0.375, 0.860), (0.0640, -0.372, 0.860), 0.055)  # sides of the skull
    pull((0, -0.452, 0.7935), (0, -0.462, 0.8015), 0.022)  # the top of the muzzle, level with the nose
    pull((0.044, -0.418, 0.818), (0.050, -0.421, 0.818), 0.034)  # room for wide-set eyes
    co = M.warp(co, src, dst, np.array(reach))

    # the muzzle is narrower beside the nose and fills out down into the flews
    m = ss(-0.405, -0.440, co[:, 1])
    co[:, 0] *= 1 + m * np.interp(co[:, 2], [0.70, 0.725, 0.755, 0.785, 0.805, 0.83], [0.02, 0.05, 0.0, -0.13, -0.10, 0.0]) * ss(0.028, 0.045, np.abs(co[:, 0]))
    # his skull is low and broad: hardly higher over the eye than two fingers
    low = ss(-0.255, -0.310, co[:, 1]) * ss(-0.445, -0.425, co[:, 1])
    z = co[:, 2]
    co[:, 2] -= low * 0.42 * (np.clip(z, 0.832, 0.885) - 0.832)
    co[:, 2] += 0.021 * low * bump(co, (0, -0.345, 0.86), (0.056, 0.05, 0.05))

    # --- eyes: lids drawn over a real ball, the lower one hanging a little
    n = M.normals(co, tri)
    for s in (1, -1):
        g = np.array([0.36 * s, -1.0, 0.04])
        g /= np.linalg.norm(g)
        out = np.cross([0, 0, 1.0], g) * -1 * s
        out = out if out[0] * s > 0 else -out
        out /= np.linalg.norm(out)
        up = np.cross(out, g)
        up = up if up[2] > 0 else -up
        near = (np.abs(co[:, 0] - 0.0465 * s) < 0.004) & (np.abs(co[:, 2] - 0.816) < 0.004) & (co[:, 1] < -0.36)
        face = co[near].mean(0)
        c = face - g * EYE_R * 0.62
        EYES["L" if s > 0 else "R"] = dict(c=c, g=g, out=out, up=up)
        q = co - c
        a, b, f = q @ out, q @ up, q @ g
        rho = np.hypot(a, b)
        front = (f > -0.012) & (rho < 0.045)
        # the opening: a round almond, tipped so the outer corner sits lower
        b2 = b + 0.16 * a
        hw, hu, hd = 0.0126, 0.0058, 0.0092
        t = np.clip(np.abs(a) / hw, 0, 1)
        lid_up, lid_dn = hu * (1 - t ** 2.2) ** 0.8, hd * (1 - t ** 2.0) ** 0.9
        inside = np.where(b2 > 0, b2 - lid_up, -b2 - lid_dn)  # below zero in the opening
        inside = np.where(np.abs(a) > hw, np.maximum(inside, np.abs(a) - hw), inside)
        R = EYE_R + 0.0020
        ball = np.sqrt(np.maximum(R * R - np.minimum(rho, R * 0.985) ** 2, 0))
        want = np.maximum(ball + 0.0008 * np.exp(-((inside - 0.0024) / 0.0026) ** 2), f - 0.03)
        k = ss(0.030, 0.0135, rho)
        f2 = f + k * (np.maximum(want, np.minimum(f, want + 0.004)) - f)
        # a crease over the upper lid and a bag under the lower one
        f2 -= 0.0026 * np.exp(-((b2 - 0.0135) / 0.0028) ** 2) * ss(0.018, 0.010, np.abs(a))
        f2 += 0.0022 * np.exp(-((b2 + 0.0165) / 0.0040) ** 2) * ss(0.020, 0.010, np.abs(a))
        f2 = np.where(inside < 0, np.minimum(f2, ball - 0.0062), f2)
        co[front] += ((f2 - f)[:, None] * g)[front]
    lids = sum(np.exp(-((np.linalg.norm(co - v["c"], axis=1) - 0.024) / 0.010) ** 2) for v in EYES.values())
    co = M.relax(co, e, np.clip(lids, 0, 1) * 0.6, 6, 0.5)

    # --- ears: cropped long; his left stands, his right breaks over half way up and falls out and back
    n = M.normals(co, tri)
    for s in (1, -1):
        root, axis = np.array([0.062 * s, -0.318, 0.842]), np.array([0.10 * s, 0.10, 1.0])
        axis /= np.linalg.norm(axis)
        q = co - root
        h = q @ axis
        ear = ss(-0.004, 0.016, h) * ss(0.055, 0.040, np.linalg.norm(q - h[:, None] * axis, axis=1)) * (co[:, 0] * s > 0.028) * (co[:, 1] > -0.38)
        co += (ear * np.maximum(h, 0) * (0.62 if s > 0 else 0.55))[:, None] * axis
        h = (co - root) @ axis
        thin = ear * (0.45 * ss(0.0, 0.030, h) + 0.55 * ss(0.03, 0.10, h)) * 1.25  # drawn to a point
        mid = root + ((co - root) @ axis)[:, None] * axis
        co += (thin * -0.42)[:, None] * (co - mid)
        if s > 0:  # upright, turned a little out
            co = turn(co, root, np.array([0, 1.0, 0]), 0.10 * ear)
        else:
            h = (co - root) @ axis
            hinge = root + axis * 0.040
            bend = ss(0.026, 0.056, h) * ear
            co = turn(co, hinge, np.array([-0.45, -0.80, 0.0]), 1.75 * bend)
            co = turn(co, root, np.array([1.0, 0, 0]), -0.22 * ear)
            co = turn(co, root, np.array([0, 1.0, 0]), -0.20 * ear)
    ears = ss(0.848, 0.862, co[:, 2]) * ss(0.045, 0.052, np.abs(co[:, 0]))
    co = M.relax(co, e, ears * 0.7, 5, 0.5)

    # the sculpt's throat is torn into loose folds under the jaw; his is one smooth line
    loose = ss(-0.40, -0.375, co[:, 1]) * ss(-0.215, -0.235, co[:, 1]) * ss(0.565, 0.60, co[:, 2]) * ss(0.735, 0.715, co[:, 2])
    co = M.relax(co, e, loose, 90, 0.6)

    # --- a heavier neck under the collar, as he has
    neck = ss(-0.20, -0.25, co[:, 1]) * ss(-0.40, -0.33, co[:, 1]) * ss(0.60, 0.66, co[:, 2]) * ss(0.80, 0.74, co[:, 2])
    co[:, 0] *= 1 + 0.16 * neck
    # the skin fold that runs from the inner corner of the eye down behind each flew
    n = M.normals(co, tri)
    ax, y, z = np.abs(co[:, 0]), co[:, 1], co[:, 2]
    line = np.interp(z, [0.70, 0.72, 0.74, 0.76, 0.78, 0.795, 0.808], [-0.398, -0.404, -0.4105, -0.4165, -0.4225, -0.430, -0.440])
    deep = np.exp(-((y - line) / 0.0045) ** 2) * ss(0.030, 0.040, ax) * ss(0.70, 0.72, z) * ss(0.808, 0.795, z)
    roll = np.exp(-((y - line - 0.013) / 0.007) ** 2) * ss(0.030, 0.040, ax) * ss(0.70, 0.72, z) * ss(0.80, 0.785, z)
    # and the shorter wrinkles in front of it
    more = 0
    for d, lo, hi, k in ((-0.012, 0.752, 0.800, 0.0012), (-0.022, 0.765, 0.797, 0.0008), (0.016, 0.735, 0.775, 0.0009)):
        more = more - k * np.exp(-((y - line - d - 0.10 * (z - 0.77)) / 0.0030) ** 2) * ss(lo, lo + 0.012, z) * ss(hi, hi - 0.012, z) * ss(0.030, 0.038, ax)
    co += ((0.0024 * roll - 0.0032 * deep + more)[:, None]) * n
    # the groove under his nose is one clean line
    g = ss(0.016, 0.009, ax) * ss(0.7460, 0.7490, z) * ss(0.7690, 0.7640, z) * ss(-0.455, -0.465, y)
    co = M.relax(co, e, g, 60, 0.6)
    n = M.normals(co, tri)
    co -= (0.0016 * g * np.exp(-(ax / 0.0016) ** 2))[:, None] * n
    return co, tri


def turn(co, at, axis, angle):
    """Turns each point about an axis through at, by its own angle."""
    axis = axis / np.linalg.norm(axis)
    q, c, s = co - at, np.cos(angle)[:, None], np.sin(angle)[:, None]
    return at + q * c + np.cross(axis, q) * s + axis * (q @ axis)[:, None] * (1 - c)


if __name__ == "__main__":
    import cuervo_coat as C

    co, tri = make()
    n = M.normals(co, tri)
    print("SHAPE", len(co), len(tri), {k: v["c"].round(4).tolist() for k, v in EYES.items()})
    np.savez(ROOT / "tmp/dog/shape.npz", co=co, tri=tri, eyes=np.array([EYES["L"]["c"], EYES["R"]["c"]]), gaze=np.array([EYES["L"]["g"], EYES["R"]["g"]]))
    col, _ = C.paint(co, n, EYES, M.hollow(co, tri))
    # stand-in eyeballs for the preview
    from cuervo_eye import ball

    cs, ts, ks = [co], [tri], [col]
    at = len(co)
    for v in EYES.values():
        bc, bt, bk = ball(v, EYE_R)
        cs.append(bc), ts.append(bt + at), ks.append(bk)
        at += len(bc)
    np.savez(ROOT / "tmp/dog/painted.npz", co=np.concatenate(cs), tri=np.concatenate(ts), col=np.concatenate(ks))
