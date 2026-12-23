"""Skin weights that hold up while he moves. The hand-shaped weights spread each pull over as many as twelve bones, but a graphics card
reads four, and cutting the rest off leaves ledges at breast, flank and rump. So the wanted skin is worked out for real strides first,
smoothed as living skin smooths itself, and the best four bones per point are then solved for. Joints get a helper bone that turns half
as far as the joint does, which keeps the bend round."""
import re

import numpy as np

import gaits
from body import band

JOINTS = [("arm", "shoulder", "upper_arm"), ("elbow", "upper_arm.{}.001", "forearm"), ("knee", "forearm.{}.001", "forefoot"),
          ("hip", "pelvis", "thigh"), ("stifle", "thigh.{}.001", "lower_leg"), ("hock", "lower_leg.{}.001", "hind_foot")]


def helpers():
    """(helper, bone above, bone below) for every joint."""
    full = lambda b, s: "DEF-" + (b.format(s) if "{}" in b else f"{b}.{s}")
    return [(f"DEF-mid_{n}.{s}", full(a, s), full(b, s)) for s in "LR" for n, a, b in JOINTS]


def half(R):
    """The rotation half as far as R."""
    w = np.sqrt(max(0.0, 1 + np.trace(R))) / 2
    q = np.array([w, *(np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]]) / (4 * w))])
    q[0] += 1
    w, x, y, z = q / np.linalg.norm(q)
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def poses(horse, B, per=14):
    """Bone motions (rotation, shift) at even steps of every gait, helpers last."""
    out = []
    for name in gaits.GAITS:
        fr = gaits.cycle(horse, name)
        for k in np.linspace(0, len(fr) - 1, per, endpoint=False).astype(int):
            D, X = fr[k][:2]
            R = [D[b] for b in B.bones]
            t = [X[b] - D[b] @ B.joint[B.ix[b]] for b in B.bones]
            for _, a, b in helpers():
                H = D[a] @ half(D[a].T @ D[b])
                R.append(H)
                t.append(X[b] - H @ B.joint[B.ix[b]])
            out.append((np.array(R), np.array(t)))
    return out


def frames(co, tri):
    """An axis system on every point that follows the surface: normal plus one edge direction."""
    f = np.cross(co[tri[:, 1]] - co[tri[:, 0]], co[tri[:, 2]] - co[tri[:, 0]])
    n = np.zeros_like(co)
    for k in range(3):
        np.add.at(n, tri[:, k], f)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)


def solve(A, prior_, ridge, K, co, R, T, want):
    """The best four bones for every point, picked from its K likeliest, held toward `prior_`."""
    nv = len(co)
    cand = np.argsort(-A, 1)[:, :K]
    on = np.take_along_axis(A, cand, 1) > 0.004
    out, err = np.zeros_like(A), np.zeros(nv)
    for lo in range(0, nv, 4000):
        v = np.arange(lo, min(lo + 4000, nv))
        c, live = cand[v], on[v].copy()
        G = np.einsum("pvkij,vj->vkpi", R[:, c], co[v], optimize=True) + np.moveaxis(T[:, c], 0, 2)
        G = G.reshape(len(v), K, -1)
        y = np.moveaxis(want[:, v], 0, 1).reshape(len(v), -1)
        mid = G[:, :1]
        prior = np.take_along_axis(prior_[v], c, 1)
        M = np.einsum("vkq,vlq->vkl", G - mid, G - mid, optimize=True)
        h = np.einsum("vkq,vq->vk", G - mid, y - mid[:, 0], optimize=True)
        for _ in range(3 * K):
            Q = np.zeros((len(v), K + 1, K + 1))
            Q[:, :K, :K] = M + np.eye(K) * ridge
            Q[:, :K, K] = Q[:, K, :K] = 1.0
            rhs = np.concatenate([h + ridge * prior, np.ones((len(v), 1))], 1)
            i, k = np.nonzero(~live)
            Q[i, k, :] = 0
            Q[i, :, k] = 0
            Q[i, k, k] = 1
            rhs[i, k] = 0
            w = np.linalg.solve(Q, rhs[..., None])[:, :K, 0]
            wl = np.where(live, w, np.inf)
            bad = (wl.min(1) < -1e-6) | (live.sum(1) > 4)
            if not bad.any():
                break
            live[np.nonzero(bad)[0], wl.argmin(1)[bad]] = False
        w = np.clip(w, 0, None)
        w /= w.sum(1, keepdims=True)
        out[v[:, None], c] = w
        err[v] = np.sqrt((((G * w[..., None]).sum(1) - y) ** 2).reshape(len(v), -1, 3).sum(2).max(1))
    return out, err


def fit(B, horse, soft=70):
    co, W, relax = B.co, B.W, B.relax
    nv, nb = W.shape
    tri = np.concatenate([np.stack([np.full(len(f) - 2, f[0]), f[1:-1], f[2:]], 1) for f in B.faces])
    P = poses(horse, B)
    R, T = np.array([p[0] for p in P]), np.array([p[1] for p in P])   # pose, bone
    keep = np.maximum(np.clip(B.region(r"head|skull|eye|nose|jaw|ear|hoof|toe|mane") * 2, 0, 1), np.clip(B.region(r"tail") * 4 - 2, 0, 1))
    m = (relax(1 - keep[:, None], 6) * (1 - keep[:, None]))
    m *= np.clip((co[:, 2:3] - 0.12) / 0.2, 0.0, 1)
    # breast and flank are loose skin: there the smoothing reaches a hand's breadth farther
    x, y, h = np.abs(co[:, 0]), co[:, 1], co[:, 2]
    loose = np.maximum(band(y, -0.05, 0.10, 0.34, 0.50) * band(h, 0.62, 0.74, 0.98, 1.12), band(y, -1.0, -0.88, -0.70, -0.60) * band(h, 0.55, 0.64, 0.80, 0.92))
    some = np.nonzero(loose > 0.01)[0]
    deg = np.bincount(B.edges.ravel(), minlength=nv)
    table, fill = np.repeat(np.arange(nv)[:, None], deg.max(), 1), np.zeros(nv, int)
    for a, b in B.edges:
        table[a, fill[a]], table[b, fill[b]] = b, a
        fill[a] += 1
        fill[b] += 1
    has, wide = (np.arange(deg.max())[None] < deg[some, None])[..., None] / deg[some, None, None], (0.5 * loose[some] * m[some, 0])[:, None]

    def smooth(v):
        v = relax(v, soft, 0.5, m)
        for _ in range(260):
            v[some] += wide * ((v[table[some]] * has).sum(1) - v[some])
        return v

    # which neighbor gives the edge direction
    near = np.zeros(nv, int)
    near[B.edges[:, 0]], near[B.edges[:, 1]] = B.edges[:, 1], B.edges[:, 0]

    def basis(s):
        n = frames(s, tri)
        e = s[near] - s
        e -= (e * n).sum(1, keepdims=True) * n
        e /= np.linalg.norm(e, axis=1, keepdims=True) + 1e-12
        return np.stack([n, e, np.cross(n, e)], 2)

    s0 = smooth(co)
    own = np.einsum("vji,vj->vi", basis(s0), co - s0)
    want = []
    for r, t in zip(R[:, :nb], T[:, :nb]):
        p = np.einsum("vb,bij,vj->vi", W, r, co, optimize=True) + W @ t
        s = smooth(p)
        want.append(s + np.einsum("vij,vj->vi", basis(s), own))
    want = np.array(want)                                              # pose, point, xyz

    # candidates: what already moves the point, plus the helpers of those bones
    near_h = np.zeros((nb, len(helpers())), bool)
    for k, (_, a, b) in enumerate(helpers()):
        near_h[[B.ix[a], B.ix[b]], k] = True
    out, err = solve(np.hstack([W, (W @ near_h) * 0.9]), np.hstack([W, np.zeros((nv, len(helpers())))]), 2e-3, 12, co, R, T, want)
    for pull in (0.01, 0.03, 0.06):                                    # neighbors must agree on their bones, or the skin tears into teeth
        even = relax(out, 12)
        out, err = solve(even, even, pull, 10, co, R, T, want)
    top = np.argsort(-W, 1)[:, :4]
    cut = np.zeros_like(W)
    np.put_along_axis(cut, top, np.take_along_axis(W, top, 1), 1)
    cut /= cut.sum(1, keepdims=True)
    k = keep > 0.99
    out[k] = 0
    out[k, :nb] = cut[k]
    was = max(np.linalg.norm(np.einsum("vb,bij,vj->vi", cut, r, co, optimize=True) + cut @ t - w_, axis=1)[~k].max() for r, t, w_ in zip(R[:, :nb], T[:, :nb], want))
    e = err[~k]
    print(f"SKIN off the wanted surface: mean {e.mean() * 1000:.1f} mm, 99% under {np.percentile(e, 99) * 1000:.1f}, worst {e.max() * 1000:.1f} (cut-off weights: worst {was * 1000:.0f})")
    a, b = B.edges.T
    ok = ~(k[a] | k[b])
    torn = lambda w: np.percentile(np.max([np.linalg.norm(q[a] - q[b], axis=1)[ok] for q in (np.einsum("vb,bij,vj->vi", w, r, co, optimize=True) + w @ t - z for r, t, z in zip(R, T, want))], 0), [99, 99.9, 100]) * 1000
    print("SKIN steps between neighbors (mm; 99%, 99.9%, worst): fitted", torn(out).round(1), " cut-off", torn(np.hstack([cut, np.zeros((nv, len(helpers())))])).round(1))
    return out, want
