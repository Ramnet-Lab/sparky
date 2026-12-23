"""Sparky's gaits, built from equine kinematics instead of borrowed clips.

Hoof paths are prescribed (planted and moving back at ground speed in stance, folded and lifted in swing), the hoof and
pastern angles follow the load, and the upper limb is solved to reach them. Carrying legs keep a straight knee.
Pitch: 0 is straight down, positive swings the lower end forward. Forward is -y."""
import re

import numpy as np

import feet
import forces

N = 48  # frames per stride

# strike: phase at which each hoof lands. The gaits are lined up so that changing from one to the next moves no leg by more than about a quarter of a stride, as in life.
# LF LR = left fore, left hind. duty: share of the stride on the ground.
GAITS = {
    "walk": dict(front=0.36, scap=9, hum=12, fold=42, speed=1.42, T=1.06, duty=(0.61, 0.62), strike=dict(LH=0.26, LF=0.50, RH=0.76, RF=0.00), lift=(0.075, 0.055),
                 knee=62, hock=22, low=0.036, back=0.48, ls=1.0, neck=(4, 4.0, 2), tail=0),
    "trot": dict(scap=9, hum=16, fold=56, speed=3.50, T=0.68, duty=(0.39, 0.40), strike=dict(LH=0.26, RF=0.26, RH=0.76, LF=0.76), lift=(0.17, 0.11),
                 knee=86, hock=38, low=0.050, back=0.47, front=0.32, ls=1.5, neck=(0, 1.2, 2), tail=18),
    "canter": dict(low=0.030, scap=11, hum=20, fold=62, speed=6.00, T=0.55, duty=(0.29, 0.30), strike=dict(RH=0.00, LH=0.25, RF=0.27, LF=0.50), lift=(0.21, 0.15),
                   knee=100, hock=50, front=0.43, ls=4, neck=(8, 5.0, 1), tail=25),
    "gallop": dict(low=0.025, scap=14, hum=26, fold=70, speed=11.5, T=0.42, duty=(0.195, 0.205), strike=dict(RH=0.00, LH=0.13, RF=0.36, LF=0.50), lift=(0.29, 0.22),
                   knee=122, hock=66, ls=8, neck=(24, 6.0, 1), tail=30),
}


def P(a):
    c, s = np.cos(np.radians(a)), np.sin(np.radians(a))
    return np.array([[1, 0, 0], [0, c, s], [0, -s, c]])


def rz(a):
    c, s = np.cos(np.radians(a)), np.sin(np.radians(a))
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def ry(a):
    c, s = np.cos(np.radians(a)), np.sin(np.radians(a))
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# How far each joint may turn in each gait, in degrees from the standing pose (low, high). Taken from measured horses:
# fetlock, carpus, elbow, stifle, hock and hip at walk and trot from 35 Criollo horses (scielo.br/j/cr/a/78nBthf7XrxbTZFn6jjWJVt),
# checked against Hodson 2000/2001; fetlock at racing load 264 degrees on the palmar side, he stands at 216.
# elbow, knee and hock: positive folds. stifle: negative folds. fetlock: positive sinks. coffin: negative tips the toe down.
LIMITS = {
    "walk": dict(scapula=(-9, 9), shoulder=(-8, 8), elbow=(-13, 36), knee=(0, 60), hip=(-13, 13), stifle=(-20, 10), hock=(-9, 30),
                 fetlock=((-49, 13), (-60, 8)), coffin=(-28, 26)),
    "trot": dict(scapula=(-10, 10), shoulder=(-9, 9), elbow=(-13, 40), knee=(0, 74), hip=(-14, 14), stifle=(-28, 8), hock=(-9, 42),
                 fetlock=((-62, 16), (-74, 14)), coffin=(-30, 28)),
    "canter": dict(low=0.030, scapula=(-12, 12), shoulder=(-12, 12), elbow=(-15, 46), knee=(0, 100), hip=(-18, 18), stifle=(-32, 10), hock=(-10, 48),
                   fetlock=((-76, 22), (-82, 20)), coffin=(-32, 30)),
    "gallop": dict(low=0.025, scapula=(-15, 15), shoulder=(-15, 15), elbow=(-18, 58), knee=(0, 122), hip=(-24, 26), stifle=(-46, 12), hock=(-12, 62),
                   fetlock=((-94, 34), (-94, 32)), coffin=(-36, 34)),
}


def relocate(joint, ix):
    """Moves the shoulder, elbow and stifle pivots to where they sit in a real horse."""
    j = joint.copy()
    for s in "LR":

        def g(b, s=s):
            return ix[f"DEF-{b}.{s}"]

        j[g("upper_arm"), 1:] = (-0.735, 1.035)
        j[g("forearm"), 1:] = (-0.575, 0.855)
        j[g("thigh"), 1:] = (0.440, 1.175)
        j[g("lower_leg"), 1:] = (0.330, 0.850)
        j[g("f_toe"), 1:], j[g("f_hoof"), 1:] = feet.FET_F, feet.COF
        j[g("r_toe"), 1:], j[g("r_hoof"), 1:] = feet.FET_H, (feet.to_hind(feet.COF[0]), feet.COF[1])
        for a, b in (("upper_arm", "forearm"), ("forearm", "forefoot"), ("forefoot", "f_toe"), ("thigh", "lower_leg"),
                     ("lower_leg", "hind_foot"), ("hind_foot", "r_toe")):
            j[ix[f"DEF-{a}.{s}.001"]] = (j[g(a)] + j[g(b)]) / 2
    return j


class Body:
    def __init__(self, joint, meta, order, co, hoof_verts):
        self.j, self.meta, self.order = joint, meta, order
        self.ix = {b: i for i, b in enumerate(meta["bones"])}
        self.tip, self.heel = {}, {}
        for leg, vid in hoof_verts.items():
            v = co[vid]
            sole = v[v[:, 2] < 0.012]
            self.tip[leg] = np.array([sole[:, 0].mean(), sole[:, 1].min() + 0.012, 0.0])
            self.heel[leg] = np.array([sole[:, 0].mean(), sole[:, 1].max(), 0.0])

    def names(self, leg):
        s, fore = leg[0], leg[1] == "F"
        c = ["shoulder", "upper_arm", "forearm", "forefoot", "f_toe", "f_hoof"] if fore else ["pelvis", "thigh", "lower_leg", "hind_foot", "r_toe", "r_hoof"]
        return [f"DEF-{b}.{s}" for b in c]

    def rest_pitch(self, leg):
        q = [self.j[self.ix[b]] for b in self.names(leg)]
        return [np.degrees(np.arctan2(-(b - a)[1], -(b - a)[2])) for a, b in zip(q[1:-1], q[2:])]


def swing_path(s, y0, y1, vel):
    """Hermite blend whose end velocities match the ground, so hooves land without skidding."""
    a, b, c, d = 2 * s**3 - 3 * s**2 + 1, s**3 - 2 * s**2 + s, -2 * s**3 + 3 * s**2, s**3 - s**2
    return a * y0 + b * vel * 0.8 + c * y1 + d * vel * 0.55


def loop_curve(phase, keys, width=0.022):
    """Periodic smooth curve through (phase, value) keys, sampled at the N frames."""
    k = np.array(sorted((q % 1.0, v) for q, v in keys))
    t = np.arange(N * 8) / (N * 8)
    v = np.interp(t, np.r_[k[-1, 0] - 1, k[:, 0], k[0, 0] + 1], np.r_[k[-1, 1], k[:, 1], k[0, 1]])
    d = np.minimum(t, 1 - t)
    w = np.exp(-0.5 * (d / width) ** 2)
    v = np.real(np.fft.ifft(np.fft.fft(v) * np.fft.fft(w / w.sum())))
    return np.interp(phase % 1.0, np.r_[t, 1], np.r_[v, v[0]])


def limb_cycle(body, leg, g, trunk_D, trunk_X):
    """Solves one leg for the whole stride at once. Every joint is a closed smooth curve, so nothing can jump between frames.

    Joints, all relative to the standing horse: fore = shoulder blade, humerus, elbow, knee, fetlock, coffin;
    hind = femur, stifle, hock, fetlock, coffin."""
    ix, j = body.ix, body.j
    n = body.names(leg)
    q = [j[ix[b]] for b in n]
    fore = leg[1] == "F"
    k = 0 if fore else 1
    duty, L = g["duty"][k], g["speed"] * g["T"]
    m = len(trunk_X)
    ph = np.arange(m) / m
    u = (ph - g["strike"][leg]) % 1.0
    st = u < duty
    s = np.where(st, u / duty, (u - duty) / (1 - duty))
    fr = g.get("front", 0.50) if fore else g.get("back", 0.54)
    sweep = L * duty
    mid = body.tip[leg][1] + (-0.010 if fore else -0.085)
    y_on, y_off = mid - sweep * fr, mid + sweep * (1 - fr)

    def key(*kv):
        return loop_curve(u, [((a * duty) if a <= 1 else duty + (a - 1) * (1 - duty), v) for a, v in kv])


    ty = np.where(st, y_on + (y_off - y_on) * s, swing_path(s, y_off, y_on, (1 - duty) * L))
    tz = np.where(st, 0.0, g["lift"][k] * np.sin(np.pi * s ** 0.80) ** 1.6)
    roll = np.where(st, -40 * ss(0.76, 1.04, s) ** 1.4, 0.0)      # the heel leaves first, the hoof pivots on its toe
    edge = np.where(st, 1.0, np.maximum(1 - s / 0.10, 1 - (1 - s) / 0.10).clip(0, 1))  # how firmly the path is held
    A = g["scap"]
    if g.get("limits"):
        lim = g["limits"]
        fet, cof = lim["fetlock"][k], lim["coffin"]
    else:                                          # standing still
        lim, fet, cof = None, (0, 0), (0, 0)
    # on the ground the fetlock is a tendon spring under the leg's load; stance runs 0 to 1, swing 1 to 2, folding deepest halfway through
    fet_curve = key((0, -4), (1.0, 0.14 * fet[0]), (1.13, 0.68 * fet[0]), (1.28, 0.97 * fet[0]), (1.5, 0.92 * fet[0]), (1.8, 0.28 * fet[0]), (1.96, -5))
    if lim:
        load = g["force"]["load"][leg]
        fet_curve = np.where(st, forces.fetlock(leg, np.interp(ph * forces.M, np.arange(forces.M + 1), np.r_[load, load[0]])), fet_curve)
    cof_curve = key((0, 0), (1.0, 0.3 * cof[0]), (1.35, 0.6 * cof[0]), (1.58, 0.75 * cof[0]), (1.85, 0.2 * cof[0]), (1.97, 0))
    if fore:
        sh, el = (lim["shoulder"], lim["elbow"]) if lim else ((0, 0), (0, 0))
        want = np.stack([
            key((0, A), (0.5, 0.05 * A), (1, -A), (1.35, -0.55 * A), (1.75, 0.8 * A), (1.92, A)),
            key((0, A + 0.5 * sh[1]), (0.5, 0), (0.95, -A + 0.7 * sh[0]), (1.3, -0.4 * A), (1.75, 0.8 * A + 0.6 * sh[1])),
            key((0, 0.22 * el[1]), (0.3, 2), (0.92, 0.8 * el[0]), (1.25, 0.45 * el[1]), (1.58, 0.92 * el[1]), (1.85, 0.4 * el[1])),
            g["knee"] * key((0, 0), (0.88, 0), (1.0, 0.16), (1.2, 0.80), (1.37, 1.04), (1.55, 0.72), (1.84, 0.03), (1.95, 0)),
            fet_curve, cof_curve])
        sig = np.ones((6, m)) * np.array([3, 8, 9, 0, 0, 0])[:, None]
        sig[3] = np.where(st, 1.2, 6)
        ranges = [((0,), (1,), lim["scapula"]), ((1, 0), (1, -1), sh), ((2,), (1,), el), ((3,), (1,), lim["knee"])] if lim else []
    else:
        hip, sti, ho = (lim["hip"], lim["stifle"], lim["hock"]) if lim else ((0, 0), (0, 0), (0, 0))
        want = np.stack([
            key((0, 0.85 * hip[1]), (0.5, 0), (1, 0.9 * hip[0]), (1.4, 0.5 * hip[1]), (1.75, hip[1])),
            key((0, 0.5 * sti[1]), (0.3, -4), (0.95, 0.2 * sti[0]), (1.2, 0.7 * sti[0]), (1.42, 0.95 * sti[0]), (1.75, 0.3 * sti[0]), (1.95, 0.4 * sti[1])),
            key((0, 2), (0.3, 5), (0.92, 0.8 * ho[0]), (1.18, 0.6 * ho[1]), (1.42, 0.95 * ho[1]), (1.75, 0.45 * ho[1]), (1.95, 3)),
            fet_curve, cof_curve])
        sig = np.ones((5, m)) * np.array([6, 8, 8, 0, 0])[:, None]
        ranges = [((0,), (1,), hip), ((1,), (1,), sti), ((2,), (1,), ho)] if lim else []
    nj = 6 if fore else 5
    if lim:
        ranges += [((nj - 2,), (1,), fet), ((nj - 1,), (1,), cof)]
    sig[-2] = np.where(st, 2.5, 7)
    sig[-1] = np.where(st, 40, 9)
    nq = len(want)
    first = 1 if fore else 0                       # index of the first segment whose angle is absolute
    pts = q[1:] + [body.tip[leg]]
    seg = [b - a for a, b in zip(pts[:-1], pts[1:])]   # humerus/femur, radius/tibia, cannon, pastern, hoof
    sgn = np.ones(nq)
    if fore:
        sgn[3] = -1                                # a positive knee folds the cannon back
    x = want.copy()
    rad = np.pi / 180

    def fk(x):
        """Toe position per frame and its change per degree of every joint."""
        tip, J, ab = np.empty((m, 2)), np.zeros((m, 2, nq)), np.empty((m, 5))
        for i in range(m):
            T = trunk_D[i]
            base = trunk_X[i]
            jac = np.zeros((2, nq))
            if fore:
                v = T @ P(x[0, i]) @ (q[1] - q[0])
                base = base + v
                jac[:, 0] = np.array([v[2], -v[1]]) * rad
            else:
                base = base + T @ (q[1] - q[0])
            ang, pos = 0.0, base[1:].copy()
            for k_, sg in enumerate(seg):
                ang += sgn[first + k_] * x[first + k_, i]
                ab[i, k_] = ang
                v = P(ang) @ sg
                pos += v[1:]
                for c in range(k_ + 1):
                    jac[:, first + c] += sgn[first + c] * np.array([v[2], -v[1]]) * rad
            tip[i], J[i] = pos, jac
        return tip, J, ab

    held = set()
    idx = np.arange(nq * m).reshape(nq, m)
    lam = 1 / g.get("smooth", 0.6)
    for it in range(40):
        tip, J, ab = fk(x)
        R, C = [], []

        def add(r, cols, vals, w):
            row = np.zeros(nq * m)
            for c, v in zip(cols, vals):
                row[c] += v * w
            R.append(r * w)
            C.append(row)
        for i in range(m):
            wp = 1 / (0.0010 + 0.05 * (1 - edge[i]) ** 2)
            for d, tgt in ((0, ty[i]), (1, tz[i])):
                add(tip[i, d] - tgt, idx[:, i], J[i, d], wp)
            low = 0.32 * g["lift"][k] * min(1, min(s[i], 1 - s[i]) / 0.18)
            if not st[i] and (i in held or tip[i, 1] < low):      # the toe clears the ground on its way forward
                held.add(i)
                add(tip[i, 1] - low, idx[:, i], J[i, 1], 1 / 0.003)
            chain = idx[first:, i]
            if edge[i] > 0:                        # hoof flat, pastern following the load
                add(ab[i, 4] - roll[i] if st[i] else ab[i, 4] - want[-1, i] * 0 - (-40 if s[i] < 0.5 else 0), chain, sgn[first:], (1 / 0.6 if st[i] else edge[i] / 6))
            for cols, vals, (lo, hi) in ranges:       # no joint turns further than a living horse's
                a = float(np.dot(x[list(cols), i], vals))
                over = a - hi if a > hi else a - lo if a < lo else 0.0
                if over:
                    add(over, idx[list(cols), i], vals, 1 / 0.25)
            for c in range(nq):
                add(x[c, i] - want[c, i], [idx[c, i]], [1], 1 / sig[c, i])
                a, b = (i - 1) % m, (i + 1) % m
                add(x[c, a] - 2 * x[c, i] + x[c, b], [idx[c, a], idx[c, i], idx[c, b]], [1, -2, 1], lam)
            if fore and x[3, i] < 0:
                add(x[3, i], [idx[3, i]], [1], 5)  # a knee never bends backward
        C, R = np.array(C), np.array(R)
        dx = np.linalg.solve(C.T @ C + 1e-5 * np.eye(nq * m), -C.T @ R)
        x += np.clip(dx, -15, 15).reshape(nq, m)
        if np.abs(dx).max() < 0.02:
            break
    tip, _, ab = fk(x)
    out = []
    for i in range(m):
        T = trunk_D[i]
        rot = {n[0]: T @ P(x[0, i]) if fore else T}
        rot |= {n[1 + c]: P(ab[i, c]) for c in range(5)}
        out.append((rot, dict(knee=x[3, i] if fore else x[2, i], fetlock=x[-2, i], hoof=ab[i, 4], tip=tip[i, 0], z=tip[i, 1], stance=bool(st[i]),
                              u=u[i], reach=float(np.hypot(tip[i, 0] - ty[i], tip[i, 1] - tz[i])))))
    return out


def trunk_pose(body, g, ph, still=False):
    """World rotation (D) and position (X) of the trunk, neck, head and tail at stride phase ph."""
    ix, j, par = body.ix, body.j, body.meta["parents"]
    w = 2 * np.pi * ph
    th = ls = roll = yaw = 0.0
    shift = np.zeros(3)
    if not still:                                        # gravity and hoof forces move him (forces.py); his back muscles bend the loin
        f, at = g["force"], ph * forces.M
        def now(key):
            return float(np.interp(at, np.arange(forces.M + 1), np.r_[f[key], f[key][0]]))
        th = now("rock")
        shift = np.array([now("sway"), now("surge"), now("rise") - g["low"]])
        if g["neck"][2] == 2:                            # walk, trot: the pelvis tips and turns with the hind legs
            v = w - 2 * np.pi * g["strike"]["LH"]
            ls = g["ls"] * np.sin(2 * v + 0.6)
            roll, yaw = (1.6 if g["duty"][0] > 0.5 else 0.7) * np.sin(v), (1.8 if g["duty"][0] > 0.5 else 0.8) * np.cos(v)
        else:
            ls = g["ls"] * np.cos(w - 2 * np.pi * (g["strike"]["RH"] - 0.10))
        th += 0.5 * ls
    c4 = j[ix["DEF-spine.004"]]
    T0, T1 = P(th) @ ry(roll), P(th - ls) @ ry(roll) @ rz(yaw)
    D, X = {}, {}
    amp = g["neck"]
    cyc = np.sin(amp[2] * (w - 2 * np.pi * (g["strike"]["LF"] + 0.08))) if not still else 0
    neck = -(amp[0] + amp[1] * cyc)                      # negative lowers and stretches the neck forward

    def trunk(b):
        return T1 if re.search(r"spine\.00[12]|pelvis|tail", b) else P(th - ls * 0.5) @ ry(roll) if "spine.003" in b else T0

    for b in body.order:
        if b == body.order[0]:
            D[b] = trunk(b)
            continue
        if re.search(r"neck\.00(\d)", b):
            i = int(b[-1])
            D[b] = T0 @ P(neck * (0.35 + 0.22 * i))
        elif re.search(r"head|skull|eye|nose|jaw|DEF-ear", b):
            D[b] = T0 @ P(neck * 0.55)
        elif "mane" in b:
            D[b] = D[par[b]]
        elif "tail" in b:
            i = int(b[-1])
            D[b] = P((th - ls) * (1 - 0.18 * i)) @ ry(roll) @ rz(yaw) @ P(-g["tail"] * (0.65 + 0.12 * i) + (3 * np.sin(w * amp[2] + i * 0.5) if not still else 0)) @ rz(0 if still else 3 * np.sin(w + i * 0.4))
        elif re.search(r"spine|chest|breast|pelvis|shoulder", b):
            D[b] = trunk(b)
    X[body.order[0]] = np.zeros(3)

    def fk():
        for b in body.order:
            if par[b] is not None and b in D and par[b] in X:
                X[b] = X[par[b]] + D[par[b]] @ (j[ix[b]] - j[ix[par[b]]])
    fk()
    X[body.order[0]] = forces.COM + P(th - 0.5 * ls) @ (c4 - forces.COM) + shift - X["DEF-spine.004"]      # he turns about his center of mass
    fk()
    return D, X


def finish(body, D, X, rots):
    """Adds the solved legs and places every bone."""
    ix, j, par = body.ix, body.j, body.meta["parents"]
    D, X = dict(D), dict(X)
    for r in rots:
        D.update(r)
    for b in body.order:
        if b.endswith(".001") and b[:-4] in D and re.search(r"arm|leg|foot|thigh", b):
            D[b] = D[b[:-4]]
    for b in body.order:
        if par[b] is not None and b in D and par[b] in X:
            X[b] = X[par[b]] + D[par[b]] @ (j[ix[b]] - j[ix[par[b]]])
    return D, X


def cycle(body, name):
    g = GAITS[name] | dict(limits=LIMITS[name])
    g["force"] = forces.solve(body, g)
    T = [trunk_pose(body, g, i / N) for i in range(N)]
    legs = {}
    for leg in ("LF", "RF", "LH", "RH"):
        b0 = body.names(leg)[0]
        legs[leg] = limb_cycle(body, leg, g, [t[0][b0] for t in T], [t[1][b0] for t in T])
    out = []
    for i in range(N):
        D, X = finish(body, *T[i], [v[i][0] for v in legs.values()])
        out.append((D, X, {k: v[i][1] for k, v in legs.items()}))
    return out + [out[0]]


def stand(body):
    D, X = trunk_pose(body, STAND, 0.0, still=True)
    return finish(body, D, X, [{b: np.eye(3) for b in body.names(leg)} for leg in ("LF", "RF", "LH", "RH")])


STAND = dict(low=0, speed=0.001, T=1, duty=(0.999, 0.999), strike=dict(LF=0.5, RF=0.5, LH=0.5, RH=0.5), lift=(0, 0), knee=0, hock=0, 
             ls=0, neck=(0, 0, 1), tail=0)
