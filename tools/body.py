"""Sparky's rest-pose mesh: reshaped body, rebuilt feet, one round of subdivision. Shared by the exporter and the checks."""
import re
from types import SimpleNamespace

import numpy as np

import feet
import gaits
import legs
import sparky_shape as S


def subdivide(co, faces, uv, W, fmat):
    """One Catmull-Clark step. uv is a list of per-corner arrays. Open edges stay on their own curve."""
    F = np.array(faces)
    n, m = len(co), len(F)
    e = np.sort(np.stack([F, np.roll(F, -1, 1)], 2).reshape(-1, 2), axis=1)
    E, inv, cnt = np.unique(e, axis=0, return_inverse=True, return_counts=True)
    inv = inv.reshape(m, 4)
    fp = co[F].mean(1)
    mid = co[E].mean(1)
    fsum = np.zeros_like(mid)
    np.add.at(fsum, inv.ravel(), np.repeat(fp, 4, 0))
    ep = np.where((cnt == 2)[:, None], (mid * 2 + fsum) / 4, mid)
    val = np.bincount(E.ravel(), minlength=n)[:, None].astype(float)
    Q, R = np.zeros_like(co), np.zeros_like(co)
    np.add.at(Q, F.ravel(), np.repeat(fp, 4, 0))
    nf = np.bincount(F.ravel(), minlength=n)[:, None]
    for k in (0, 1):
        np.add.at(R, E[:, k], mid)
    vp = (Q / np.maximum(nf, 1) + 2 * R / np.maximum(val, 1) + (val - 3) * co) / np.maximum(val, 1)
    open_ = cnt != 2
    B, bn = np.zeros_like(co), np.zeros(n)
    for k in (0, 1):
        np.add.at(B, E[open_, k], co[E[open_, 1 - k]])
        np.add.at(bn, E[open_, k], 1)
    vp = np.where((bn == 2)[:, None], 0.75 * co + 0.125 * B, np.where((bn > 0)[:, None], co, vp))
    co2 = np.vstack([vp, ep, fp])
    W2 = np.vstack([W, W[E].mean(1), W[F].mean(1)])
    q, u2, m2 = [], [], []
    U = np.array(uv)
    c = U.mean(1)
    for i in range(4):
        q.append(np.column_stack([F[:, i], n + inv[:, i], n + len(E) + np.arange(m), n + inv[:, i - 1]]))
        u2.append(np.stack([U[:, i], (U[:, i] + U[:, (i + 1) % 4]) / 2, c, (U[:, i - 1] + U[:, i]) / 2], 1))
        m2.append(fmat)
    return co2, list(np.concatenate(q)), list(np.concatenate(u2)), W2, np.concatenate(m2)


def free_rects(uv, w, h, count, G=1024):
    """Finds empty rectangles (w by h, in uv units) in the texture layout."""
    occ = np.zeros((G, G), np.int32)
    for u in uv:
        a, b = np.floor(u.min(0) * G).astype(int) - 2, np.ceil(u.max(0) * G).astype(int) + 2
        occ[max(a[1], 0):b[1] + 1, max(a[0], 0):b[0] + 1] = 1
    out, W_, H_ = [], int(w * G), int(h * G)
    for _ in range(count):
        area = np.pad(occ.cumsum(0).cumsum(1), ((1, 0), (1, 0)))
        s = area[H_:, W_:] - area[:-H_, W_:] - area[H_:, :-W_] + area[:-H_, :-W_]
        s[:2], s[:, :2], s[-3:], s[:, -3:] = 1, 1, 1, 1
        ok = np.argwhere(s == 0)
        if not len(ok):
            return None
        r, c = ok[0]
        out.append((c / G, r / G))
        occ[r:r + H_, c:c + W_] = 1
    return out


def band(x, a, b, c, d):
    """0 outside a to d, 1 from b to c, smooth between."""
    t = np.clip(np.minimum((x - a) / (b - a), (d - x) / (d - c)), 0, 1)
    return t * t * (3 - 2 * t)


def upper_legs(co, W, region, relax):
    """Joins the legs to the body as muscle and loose skin do: no ledge at elbow or stifle, and every pull shared over a wide area."""
    x, y, h = np.abs(co[:, 0]), co[:, 1], co[:, 2]
    off_tail = np.clip(1 - region(r"tail") * 8, 0, 1)
    fore = band(y, -1.02, -0.86, -0.44, -0.24) * band(h, 0.60, 0.74, 1.10, 1.34) * np.clip(1 - region(r"head|skull|jaw") * 8, 0, 1)
    hind = band(y, 0.02, 0.18, 0.66, 0.80) * band(h, 0.58, 0.72, 1.20, 1.60) * off_tail
    W = relax(W, 220, 0.5, np.maximum(fore, hind)[:, None])
    W /= W.sum(1, keepdims=True)
    W = breast_weights(co, W, region.ix, relax)
    # the forearm and gaskin carry their muscle right up into shoulder and thigh
    arm, shin = W_sum(W, region.ix, r"DEF-forearm"), W_sum(W, region.ix, r"DEF-lower_leg")
    side = np.sign(co[:, 0])
    out = np.clip((x - 0.15) / 0.05, -1, 1)
    co = co.copy()
    co[:, 0] += side * out * (0.024 * arm * np.exp(-(((h - 0.735) / 0.085) ** 2)) * (y < 0) + 0.024 * shin * np.exp(-(((h - 0.70) / 0.085) ** 2)) * (y > 0))
    co[:, 1] += 0.016 * np.clip((y + 0.63) / 0.07, -1, 1) * arm * np.exp(-(((h - 0.72) / 0.08) ** 2)) * (y < 0)
    seam = np.maximum(band(y, -0.92, -0.80, -0.48, -0.36) * band(h, 0.62, 0.74, 0.90, 1.02) * np.clip((x - 0.02) / 0.06, 0, 1),
                      band(y, 0.16, 0.28, 0.66, 0.76) * band(h, 0.60, 0.72, 0.90, 1.02) * np.clip((x - 0.02) / 0.06, 0, 1) * off_tail)
    return chest(relax(co, 45, 0.5, seam[:, None]), region, relax), W


def breast_weights(co, W, ix, relax):
    """The front of the shoulder is muscle on the humerus, not on the ribs, and hands over to the forearm along a hand's length and more."""
    x, y, h = np.abs(co[:, 0]), co[:, 1], co[:, 2]
    ramp = np.clip((0.93 - h) / 0.38, 0, 1)
    fa = ramp * ramp * (3 - 2 * ramp)
    here = band(y, -1.04, -0.92, -0.64, -0.50) * band(x, 0.03, 0.12, 0.40, 0.50) * band(h, 0.54, 0.62, 1.00, 1.16)
    out = W.copy()
    for side in "LR":
        on = here * ((co[:, 0] > 0) == (side == "L"))
        want = np.zeros_like(W)
        want[:, ix[f"DEF-forearm.{side}"]] = fa
        want[:, ix[f"DEF-upper_arm.{side}"]] = (1 - fa) * 0.72
        body_ = W * np.array([bool(re.search(r"spine|chest|breast|shoulder", b)) for b, _ in sorted(ix.items(), key=lambda t: t[1])])[None, : W.shape[1]]
        n = body_.sum(1)
        want += np.where(n > 1e-6, (1 - fa) * 0.28 / np.maximum(n, 1e-6), 0)[:, None] * body_
        want[:, ix[f"DEF-upper_arm.{side}"]] += np.where(n > 1e-6, 0, (1 - fa) * 0.28)
        out += on[:, None] * (want - out)
    out = relax(out, 30, 0.5, np.clip(band(y, -1.08, -0.98, -0.60, -0.40) * band(h, 0.52, 0.60, 1.08, 1.24), 0, 1)[:, None])
    return out / out.sum(1, keepdims=True)


def chest(co, region, relax):
    """His breast as in the photos: two full lobes with a groove between, running down and out into thick forearms, an arch between the legs."""
    x, y, h = np.abs(co[:, 0]), co[:, 1], co[:, 2]
    bell = lambda v, c, w: np.exp(-(((v - c) / w) ** 2))
    front = band(y, -1.10, -1.0, -0.72, -0.60) * np.clip(1 - region(r"head|skull|jaw|mane") * 8, 0, 1)
    fore = band(y, -0.95, -0.85, -0.66, -0.56) * region(r"arm|shoulder|chest|breast|spine")
    out = co.copy()
    # the lower edge of each lobe climbs outward to the point of the shoulder; below it the forearm's own muscle starts
    edge = 0.80 + 0.55 * np.clip(x - 0.07, 0, 0.2)
    out[:, 1] -= front * 0.030 * bell(x, 0.095, 0.060) * bell(h, edge + 0.115, 0.095)          # lobe
    out[:, 1] += front * 0.026 * bell(x, 0.0, 0.024) * band(h, 0.74, 0.82, 0.98, 1.10)           # groove between them
    out[:, 1] -= fore * 0.030 * band(x, 0.07, 0.13, 0.20, 0.27) * band(h, 0.50, 0.68, 0.77, 0.90)  # forearm muscle reaches forward to meet the chest
    out[:, 0] -= np.sign(co[:, 0]) * fore * 0.022 * bell(x, 0.095, 0.03) * band(h, 0.52, 0.66, 0.72, 0.80)  # and inward
    out[:, 2] += band(y, -1.0, -0.86, -0.62, -0.45) * 0.045 * np.clip(1 - (x / 0.10) ** 2, 0, 1) * band(h, 0.62, 0.72, 0.76, 0.86)  # arch between the legs
    moved = np.linalg.norm(out - co, axis=1)
    out = relax(out, 6, 0.5, np.clip(moved / 0.01, 0, 1)[:, None])
    out = relax(out, 40, 0.5, (band(y, -1.0, -0.9, -0.68, -0.56) * band(x, 0.06, 0.12, 0.24, 0.30) * band(h, 0.68, 0.76, 0.84, 0.94))[:, None])  # leg and breast run into each other
    return fill_front(out, relax)


def fill_front(co, relax):
    """Skin is drawn from the breast to the forearm over the biceps, so seen from the side there is no notch between them."""
    x, y, h = np.abs(co[:, 0]), co[:, 1], co[:, 2]
    zone = (y < -0.55) & (h > 0.46) & (h < 1.06) & (x < 0.32)
    xs, hs = np.arange(0.05, 0.27, 0.01), np.arange(0.48, 1.02, 0.01)
    gap, front = np.zeros((len(xs), len(hs))), np.zeros((len(xs), len(hs)))
    for i, c in enumerate(xs):
        near = zone & (np.abs(x - c) < 0.014)
        p = np.array([(-y[near & (np.abs(h - q) < 0.012)]).max(initial=0.0) for q in hs])
        ok = p > 0
        if ok.sum() < 6:
            continue
        p = np.interp(hs, hs[ok], p[ok])
        hull = p.copy()
        for a in range(len(hs)):
            for b in range(a + 2, len(hs)):
                line = p[a] + (p[b] - p[a]) * (hs[a:b + 1] - hs[a]) / (hs[b] - hs[a])
                hull[a:b + 1] = np.maximum(hull[a:b + 1], line)
        gap[i], front[i] = hull - p, p
    fi, fh = np.clip((x - xs[0]) / 0.01, 0, len(xs) - 1.001), np.clip((h - hs[0]) / 0.01, 0, len(hs) - 1.001)
    i, k = fi.astype(int), fh.astype(int)
    u, v = fi - i, fh - k
    at = lambda g: (1 - u) * ((1 - v) * g[i, k] + v * g[i, k + 1]) + u * ((1 - v) * g[i + 1, k] + v * g[i + 1, k + 1])
    skin = np.clip(1 - (at(front) + y) / 0.09, 0, 1) * zone * band(x, 0.03, 0.08, 0.24, 0.31)   # only the front of him, not the armpit
    push = relax((0.95 * at(gap) * skin)[:, None], 8)
    print(f"front of the shoulder filled by up to {push.max() * 1000:.0f} mm")
    out = co.copy()
    out[:, 1] -= push[:, 0]
    return out


def W_sum(W, ix, pat):
    return W[:, [i for b, i in ix.items() if re.search(pat, b)]].sum(1)


def make(sub=True):
    z, meta, co, joint, scale = S.build()
    bones = meta["bones"]
    ix = {b: i for i, b in enumerate(bones)}
    starts = np.concatenate([[0], np.cumsum(z["counts"])])
    faces = [z["loops"][starts[i]:starts[i + 1]] for i in range(len(z["counts"]))]
    uv = [z["loop_uv"][starts[i]:starts[i + 1]] for i in range(len(faces))]
    fmat = np.array(z["face_mat"])
    W = z["W"].astype(float)
    W /= W.sum(1, keepdims=True)
    ns = SimpleNamespace()

    def links():
        ns.edges = np.unique(np.sort(np.concatenate([np.stack([f, np.roll(f, -1)], 1) for f in faces]), axis=1), axis=0)
        ns.deg = np.maximum(np.bincount(ns.edges.ravel(), minlength=len(co)), 1)[:, None]

    def relax(f, it, lam=0.5, mask=1.0):
        for _ in range(it):
            s = np.zeros_like(f)
            np.add.at(s, ns.edges[:, 0], f[ns.edges[:, 1]])
            np.add.at(s, ns.edges[:, 1], f[ns.edges[:, 0]])
            f = f + lam * mask * (s / ns.deg - f)
        return f

    def region(pat):
        return W[:, [i for b, i in ix.items() if re.search(pat, b)]].sum(1)

    region.ix = ix
    links()
    # smooth the change in shape (not the shape), which removes kinks at the belly and tail root
    base = z["co"] * scale
    headw = region(r"head|skull|eye|nose|jaw|DEF-ear")
    keep = (1 - headw)[:, None]
    co = base + (co - base) * (1 - keep) + relax(co - base, 30) * keep
    legw = region(r'forearm|forefoot|lower_leg|hind_foot|toe')[:, None]
    co = base + relax(co - base, 90, 0.5, np.clip(legw * 1.5, 0, 1))
    knee = (np.exp(-((co[:, 2] - 0.47) / 0.07) ** 2) * (co[:, 1] < -0.4) * (region(r'fore|upper_arm') > 0.5))[:, None]
    co = relax(co, 10, 0.5, knee * 0.8)
    chest = (region(r"breast|chest") * (co[:, 1] < -0.45))[:, None]
    co = relax(co, 8, 0.5, np.clip(chest * 1.4, 0, 1))
    co[:, 2] -= co[region(r"f_hoof") > 0.5, 2].min()
    co = legs.shape(co, [(region(rf"({pat})\.{sd}") > 0.5, tab, sd) for pat, tab in
                         (("forearm|forefoot|f_toe|f_hoof", legs.FORE), ("lower_leg|hind_foot|r_toe|r_hoof", legs.HIND)) for sd in "LR"], relax)
    sheath = ((np.abs(co[:, 0]) < 0.075) & (co[:, 1] > 0.0) & (co[:, 1] < 0.45) & (co[:, 2] < 0.86))[:, None] * 0.6
    co = relax(co, 30, 1.0, sheath)
    inner = {i for i, m in enumerate(meta["mats"]) if re.search("gums|teeth", m)}
    inside = np.unique(np.concatenate([f for f, m in zip(faces, fmat) if m in inner]))
    co[inside, 0] *= 0.80  # keeps gums and teeth behind the narrower lips and cheeks

    # cut the old feet off at mid cannon
    cut, tails = np.zeros(len(faces), bool), region(r"tail")
    for i, f in enumerate(faces):
        p = co[f]
        cut[i] = (p[:, 2] < 0.24).any() and (p[:, 2] < 0.45).all() and tails[f].max() < 0.1
    faces = [f for f, c in zip(faces, cut) if not c]
    uv = [u for u, c in zip(uv, cut) if not c]
    fmat = fmat[~cut]
    used = np.unique(np.concatenate(faces))
    new = np.full(len(co), -1)
    new[used] = np.arange(len(used))
    co, W, faces = co[used], W[used], [new[f] for f in faces]
    if sub:  # teeth, gums and eyes are fine as they are
        out = fmat <= meta["mats"].index("horse_hooves")
        rest = [(faces[i], uv[i], fmat[i]) for i in np.where(~out)[0]]
        keepv = np.unique(np.concatenate([r[0] for r in rest]))
        c0, w0, back = co[keepv], W[keepv], np.full(len(co), -1)
        body_v = np.unique(np.concatenate([faces[i] for i in np.where(out)[0]]))
        fwd = np.full(len(co), -1)
        fwd[body_v] = np.arange(len(body_v))
        co, faces, uv, W, fmat = subdivide(co[body_v], [fwd[faces[i]] for i in np.where(out)[0]], [uv[i] for i in np.where(out)[0]], W[body_v], fmat[out])
        back[keepv] = len(co) + np.arange(len(keepv))
        co, W = np.vstack([co, c0]), np.vstack([W, w0])
        faces, uv, fmat = faces + [back[r[0]] for r in rest], uv + [r[1] for r in rest], np.r_[fmat, [r[2] for r in rest]]

    # grow the new ones from the cut edge
    HOOF = meta["mats"].index("horse_hooves")
    size = next((w, h, r) for w, h in ((0.17, 0.20), (0.15, 0.18), (0.13, 0.16), (0.11, 0.15), (0.09, 0.12), (0.07, 0.10)) if (r := free_rects(uv, w, h, 4)))
    dirs = {}
    for f in faces:
        for a, b in zip(f, np.roll(f, -1)):
            dirs[(a, b)] = 1
    nxt = {b: a for a, b in dirs if (b, a) not in dirs and co[a, 2] < 0.45}   # walks the open edge so new faces continue the winding
    joint = gaits.relocate(joint, ix)
    ns.foot = np.zeros(len(co), int)
    for k, (hind, side) in enumerate(((0, "L"), (0, "R"), (1, "L"), (1, "R"))):
        sg = 1 if side == "L" else -1
        mine = [v for v in nxt if co[v, 0] * sg > 0 and (co[v, 1] > 0) == bool(hind)]
        loop = [min(mine, key=lambda v: co[v, 1])]
        while nxt[loop[-1]] != loop[0]:
            loop.append(nxt[loop[-1]])
        assert len(loop) == len(mine), "cut edge is not one loop"
        rows, mat, tip = feet.build(co[loop], hind, side)
        R, M = rows.shape[:2]
        b0 = len(co)
        P = np.vstack([rows.reshape(-1, 3), tip])
        toe, hf = feet.weights(P, hind)
        names = [f"DEF-{b}.{side}" for b in (("hind_foot", "r_toe", "r_hoof") if hind else ("forefoot", "f_toe", "f_hoof"))]
        w = np.zeros((len(P), W.shape[1]))
        hf = np.where(np.r_[np.repeat(mat, M), 1] > 0, 1, hf)
        w[:, ix[names[0]]], w[:, ix[names[1]]], w[:, ix[names[2]]] = (1 - toe) * (1 - hf), toe * (1 - hf), hf
        co, W = np.vstack([co, P]), np.vstack([W, w])
        ns.foot = np.r_[ns.foot, np.full(len(P), k + 1)]
        idx = np.vstack([loop, b0 + np.arange(R * M).reshape(R, M)])
        ln = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.vstack([co[loop][None], rows]), axis=0), axis=2).mean(1))]
        ln /= ln[-1] + 0.01
        (u0, v0), (sw, sh) = size[2][k], size[:2]

        def at(r, c, u0=u0, v0=v0, M=M):
            return u0 + sw * (0.02 + 0.96 * c / M), v0 + sh * (0.02 + 0.96 * r)

        fs, us, ms = [], [], []
        for r in range(R):
            for c in range(M):
                d = (c + 1) % M
                fs.append(np.array([idx[r, c], idx[r, d], idx[r + 1, d], idx[r + 1, c]]))
                us.append(np.array([at(ln[r], c), at(ln[r], c + 1), at(ln[r + 1], c + 1), at(ln[r + 1], c)]))
                ms.append(HOOF if mat[r] else 0)
        for c in range(M):
            fs.append(np.array([idx[R, c], idx[R, (c + 1) % M], b0 + R * M]))
            us.append(np.array([at(ln[-1], c), at(ln[-1], c + 1), at(1, c + 0.5)]))
            ms.append(HOOF)
        faces, uv, fmat = faces + fs, uv + us, np.r_[fmat, ms]
    links()
    seam = np.zeros(len(co))
    seam[list(nxt)] = 1.0
    seam = relax(seam[:, None], 3) > 0.01
    co = relax(co, 4, 0.5, seam * 0.8)
    co, W = upper_legs(co, W, region, relax)
    ns.z, ns.meta, ns.scale, ns.bones, ns.ix, ns.uvsize = z, meta, scale, bones, ix, size
    ns.co, ns.faces, ns.uv, ns.fmat, ns.W, ns.joint = co, faces, uv, fmat.astype(int), W, joint
    ns.relax, ns.region = relax, region
    return ns


def rig(b):
    """The body the gait solver works on."""
    hv = {s + e: np.where(b.region(rf"DEF-{h}_hoof\.{s}") > 0.95)[0] for h, e in (("f", "F"), ("r", "H")) for s in "LR"}
    return gaits.Body(b.joint, b.meta, S.order(b.meta), b.co, hv), hv
