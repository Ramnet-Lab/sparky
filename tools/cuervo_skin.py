"""How Cuervo's coat rides his legs. Heat weights hang his chest and belly from his forearms and shins, so the legs'
shares are fitted again: anatomy says which bones may move which skin, and within that the weights are the ones that
stretch the coat least, over poses taken from the game (tools/cuervo_poses.npz: bone, game vertex -> game posed).
Used by build_cuervo.py and build_cuervo_pet.py. Build axes: +x his left, -y forward, +z up; the game's are x, z, -y."""
from pathlib import Path

import numpy as np

POSES = Path(__file__).parent / "cuervo_poses.npz"
GROUPS = ("scapula", "humerus", "fore", "thigh", "shank")
CHAIN = dict(scapula=("scapula",), humerus=("humerus",), fore=("radius", "carpus", "toesF"), thigh=("thigh",), shank=("shin", "meta", "toesH"))
STEPS, RATE, SMOOTH = 700, 0.06, 1.5
FLESH = np.r_[0.0, np.tile([0.3, 0.8, 0.3, 4.0, 1.0], 2)]  # how firmly the trunk, then each leg's five, keep to where anatomy puts them


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def anatomy(co):
    """Which of the eleven movers (trunk, then each leg's five) each point may follow, and a first guess."""
    x, y, z = co.T
    n = len(co)
    may = np.zeros((n, 11), bool)
    guess = np.zeros((n, 11))
    firm = np.tile(FLESH, (n, 1))
    may[:, 0] = True
    hangs = (np.abs(x) < 0.036) & (z > 0.255) & (z < 0.365) & (y > 0.20) & (y < 0.375)  # sheath and what is behind it
    still = hangs | (z > 0.625) | ((np.abs(x) < 0.012) & (y > -0.24) & (y < 0.06) & (z > 0.26) & (z < 0.45))  # breastbone
    still |= (y > 0.045) & (y < 0.085) & (z > 0.26)  # the last ribs
    still |= (np.abs(x) < 0.030) & (z > 0.50) & (y < 0.36)  # withers and back
    for i, s in ((1, 1), (6, -1)):
        side = x * s
        fore = (side > 0.010) & (y > -0.305) & (y < 0.045) & ~still
        may[:, i] = fore & (z > 0.34)
        may[:, i + 1] = fore & (z > 0.21) & (z < 0.53) & (y > -0.27)
        may[:, i + 2] = fore & (z < 0.33) & ((z < 0.285) | (side > 0.075))
        hind = (side > -0.004) & (y > 0.085) & ~still
        may[:, i + 3] = hind & (z > 0.19) & (z < 0.575)
        may[:, i + 4] = hind & (z < 0.375) & (side > 0.014)
        # the free leg is all leg
        low = fore & (side > 0.02) & (z < 0.195 + 0.06 * ss(0.075, 0.115, side))
        may[low, 0] = False
        low = (side > 0.02) & (y > 0.14) & (z < 0.235)
        may[low, 0] = False
        blade = np.exp(-(((y + 0.140) / 0.075) ** 2 + ((z - 0.490) / 0.085) ** 2)) * ss(0.050, 0.100, side)
        arm = np.exp(-(((y + 0.160) / 0.070) ** 2 + ((z - 0.375) / 0.060) ** 2)) * ss(0.050, 0.100, side)
        along = np.clip(((y - 0.320) * -0.052 + (z - 0.455) * -0.165) / (0.052 ** 2 + 0.165 ** 2), 0, 1)  # hip to stifle
        rump = np.exp(-((np.hypot(y - 0.320 + 0.052 * along, z - 0.455 + 0.165 * along) / 0.085) ** 4)) * ss(0.030, 0.085, side)
        leg = ss(0.33, 0.24, z) * (side > 0.02) * (y < 0.045)
        guess[:, i] = 0.8 * blade * (1 - leg)
        guess[:, i + 1] = 0.9 * arm * (1 - leg)
        guess[:, i + 2] = leg
        ham = ss(0.330, 0.385, y) * ss(0.475, 0.405, z) * ss(0.030, 0.065, side)  # the hamstring goes with the thigh, not with the hips
        rump = np.maximum(rump, ham)
        firm[:, i + 3] += 25 * ham
        leg = ss(0.34, 0.26, z) * (side > 0.02) * (y > 0.14)
        guess[:, i + 3] = 0.85 * rump * (1 - leg)
        guess[:, i + 4] = leg
    guess *= may
    guess[:, 0] = np.maximum(1 - guess[:, 1:].sum(1), 0.02) * may[:, 0]
    guess[guess.sum(1) == 0, 0] = 1
    may[may.sum(1) == 0, 0] = True
    guess = np.maximum(guess, 0.02) * may
    return may, guess / guess.sum(1, keepdims=True), firm


def limbs(co, tri, W, IX):
    """Rewrites the legs' and trunk's shares in W (points x bones) in place."""
    co = np.asarray(co, float)
    n = len(co)
    x, y, z = co.T
    d = np.load(POSES)
    bone = list(d["bones"])
    M = d["m"].astype(float)  # poses x bones x 3 x 4
    at = np.c_[x, z, -y, np.ones(n)]
    legs = [i for b, i in IX.items() if b.startswith(("scapula", "humerus", "radius", "carpus", "toesF", "thigh", "shin", "meta", "toesH"))]

    # ------------------------------------------------------------ the trunk's own share, and each mover's bones
    spine = (("chest", -0.09), ("spine2", 0.04), ("spine1", 0.16), ("pelvis", 0.27))
    by_place = np.zeros_like(W)
    for i, (name, _) in enumerate(spine):
        by_place[:, IX[name]] = np.interp(y, [v for _, v in spine], np.eye(len(spine))[i])
    own = W.copy()
    own[:, legs] = 0
    had = own.sum(1)
    keep = ss(0.10, 0.55, had)
    own = own / np.maximum(had, 1e-9)[:, None] * keep[:, None] + by_place * (1 - keep)[:, None]
    movers = [own]
    for k in "LR":
        for g in GROUPS:
            cols = [IX[f"{b}{k}"] for b in CHAIN[g]]
            part = np.zeros_like(W)
            share = W[:, cols] + np.r_[1e-6, np.zeros(len(cols) - 1)]
            part[:, cols] = share / share.sum(1, keepdims=True)
            movers.append(part)

    # ------------------------------------------------------------ fit: shares that keep every edge near its length
    may, guess, firm = anatomy(co)
    e = np.unique(np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), axis=1), axis=0)
    long = np.linalg.norm(co[e[:, 0]] - co[e[:, 1]], axis=1)
    moved = may[:, 1:].any(1)
    e, long = e[moved[e].any(1)], np.maximum(long[moved[e].any(1)], 0.004)
    used, e = np.unique(e, return_inverse=True)
    e = e.reshape(-1, 2)
    a, b = e.T
    m = len(used)
    cols = [IX[str(name)] for name in bone if str(name) in IX]
    Mx = M[:, [i for i, name in enumerate(bone) if str(name) in IX]]
    # where each mover alone would put each point, in every pose
    X = np.stack([np.stack([(v[used][:, cols] @ Mp.reshape(len(cols), 12)).reshape(m, 3, 4) for v in movers]) for Mp in Mx])
    X = np.einsum("pkvij,vj->pvki", X, at[used]).astype(np.float32)
    may_, w0, firm = may[used], guess[used], firm[used]
    logit = np.where(may_, np.log(w0 + 1e-9), -30.0)
    mean, var = np.zeros_like(logit), np.zeros_like(logit)
    tags = [str(t) for t in d["tags"]]
    heavy = np.array([1.0 / tags.count(t) for t in tags])
    heavy *= np.array([{"bow": 2.0, "gallop": 2.5, "walk": 1.5, "trot": 1.0}.get(t, 0.7) for t in tags])
    heavy /= heavy.sum()
    edges = np.maximum(np.bincount(e.ravel(), minlength=m), 1)[:, None]
    for step in range(STEPS):
        w = np.exp(np.where(may_, logit, -np.inf))
        w /= w.sum(1, keepdims=True)
        pos = np.einsum("pvki,vk->pvi", X, w.astype(np.float32), optimize=True)
        span = pos[:, a] - pos[:, b]
        now = np.sqrt((span ** 2).sum(2)) + 1e-9
        strain = np.log(np.maximum(now / long, 0.05))
        pull = (heavy[:, None] * (2 * strain + 4 * strain ** 3) / now ** 2)[..., None] * span
        back = np.zeros((len(pos), m, 3), np.float32)
        for p in range(len(pos)):
            for c in range(3):
                back[p, :, c] = np.bincount(a, pull[p, :, c], m) - np.bincount(b, pull[p, :, c], m)
        grad = np.einsum("pvi,pvki->vk", back, X, optimize=True)
        off = w[a] - w[b]  # neighbors agree, so there is no crease
        grad += firm * edges * (w - w0)
        for k in range(11):
            grad[:, k] += SMOOTH * 2 * (np.bincount(a, off[:, k], m) - np.bincount(b, off[:, k], m))
        grad = w * (grad - (grad * w).sum(1, keepdims=True)) / edges
        mean = 0.9 * mean + 0.1 * grad
        var = 0.99 * var + 0.01 * grad ** 2
        logit -= RATE * (mean / (1 - 0.9 ** (step + 1))) / (np.sqrt(var / (1 - 0.99 ** (step + 1))) + 1e-4)
        logit = np.clip(logit, -30, 30)
    w = np.where(may_, np.exp(logit), 0)
    w /= w.sum(1, keepdims=True)
    for _ in range(3):
        near = np.stack([np.bincount(a, w[b, k], m) + np.bincount(b, w[a, k], m) for k in range(11)], 1) / edges
        w = np.where(may_, 0.5 * w + 0.5 * near, 0)
        w /= w.sum(1, keepdims=True)
    out = own.copy()  # skin no leg may move goes with the trunk alone
    out[used] = sum(w[:, k, None] * movers[k][used] for k in range(11))
    W[:] = out
    W /= W.sum(1, keepdims=True)
