"""Builds public/models/sparky.glb and the coat textures.
Run: blender -b --factory-startup --python tools/build_sparky.py [-- --tex 2048]"""
import os
import re
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).parent))
import body
import coat
import forces
import gaits
import skin as flesh
import sparky_shape as S

TEX = int(sys.argv[sys.argv.index("--tex") + 1]) if "--tex" in sys.argv else 2048
OUT = S.ROOT / "public/models"
OUT.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(1420)

B = body.make("--rough" not in sys.argv)
z, meta, scale, bones, ix = B.z, B.meta, B.scale, B.bones, B.ix
co, faces, uvs, fmat, W, joint, relax, region = B.co, B.faces, B.uv, B.fmat, B.W, B.joint, B.relax, B.region
parents, nv = meta["parents"], len(co)
torso = region(r"spine|chest|breast|pelvis")

tri = np.concatenate([np.stack([np.full(len(f) - 2, f[0]), f[1:-1], f[2:]], 1) for f in faces])
fn = np.cross(co[tri[:, 1]] - co[tri[:, 0]], co[tri[:, 2]] - co[tri[:, 0]])
nrm = np.zeros_like(co)
for k in range(3):
    np.add.at(nrm, tri[:, k], fn)
nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12
bvh = BVHTree.FromPolygons(co.tolist(), [f.tolist() for f in faces])

# --- ambient occlusion per vertex
d = rng.normal(size=(40, 3))
d /= np.linalg.norm(d, axis=1, keepdims=True)
ao = np.ones(nv)
for i in range(nv):
    dirs = np.where((d @ nrm[i] > 0)[:, None], d, -d)
    o = Vector(co[i] + nrm[i] * 0.004)
    ao[i] = np.mean([bvh.ray_cast(o, Vector(v), 0.45)[0] is None for v in dirs])
ao = relax(ao[:, None], 2)[:, 0]

# --- coat flow: hair direction, carried in the tangent slot so skinning rotates it
FLOW = {r"spine|chest|breast|pelvis": (0, 1, -0.25), r"neck": (0, 0.75, -0.8), r"head|skull|eye|nose|jaw": (0, -0.75, -0.65),
        r"DEF-ear": (0, 0, 1), r"shoulder|upper_arm|thigh": (0, 0.45, -0.9), r"forearm|forefoot|lower_leg|hind_foot|toe|hoof": (0, 0.1, -1),
        r"tail": (0, 0.6, -0.8), r"mane": (0, 0.5, -0.8)}
fd = np.zeros((len(bones), 3))
for b, i in ix.items():
    fd[i] = next(v for k, v in FLOW.items() if re.search(k, b))
flow = relax(W @ fd, 20)
# the hair on his forehead turns outward from a whorl inside the star
ht, _ = coat.head_frame(co)
wx, wt = co[:, 0] - 0.010, (ht - 0.19) * 0.469
wd = np.hypot(wx, wt)
ww_ = (coat.ss(0.085, 0.03, wd) * region(r"head|skull|eye|nose|jaw") * (nrm[:, 1] < 0.2))[:, None]
swirl = np.stack([wx + 0.55 * wt, wt - 0.55 * wx], 1) / (wd[:, None] + 1e-6)
flow = flow * (1 - ww_) + ww_ * (swirl[:, :1] * np.array([1.0, 0, 0]) + swirl[:, 1:] * np.array([0, -0.75, -0.65]))
flow -= (flow * nrm).sum(1, keepdims=True) * nrm
flow /= np.linalg.norm(flow, axis=1, keepdims=True) + 1e-9

# --- rasterize the UV layout and paint
part_v = {"head": region(r"head|skull|eye|nose|jaw"), "ear": region(r"DEF-ear"), "neck": region(r"neck|mane|spine\.006"),
          "torso": torso, "tail": region(r"tail"), "leg": region(r"forearm|forefoot|lower_leg|hind_foot|toe|hoof")}
part_v = {k: relax(v[:, None], 4)[:, 0] for k, v in part_v.items()}
attr = np.column_stack([co, nrm, ao, *part_v.values()])
HOOF = meta["mats"].index("horse_hooves")
buf = np.zeros((TEX, TEX, attr.shape[1]), np.float32)
own = np.zeros((TEX, TEX), np.uint8)
fuv = np.zeros((TEX, TEX, 2), np.float32)
for fi, f in enumerate(faces):
    m = fmat[fi]
    if m > HOOF:
        continue
    uv = uvs[fi] * TEX - 0.5
    for a, b, c in [(0, k, k + 1) for k in range(1, len(f) - 1)]:
        P = uv[[a, b, c]]
        lo, hi = np.floor(P.min(0)).astype(int) - 1, np.ceil(P.max(0)).astype(int) + 1
        lo, hi = np.maximum(lo, 0), np.minimum(hi, TEX - 1)
        e1, e2 = P[1] - P[0], P[2] - P[0]
        det = e1[0] * e2[1] - e1[1] * e2[0]
        if abs(det) < 1e-9:
            continue
        gx, gy = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        qx, qy = gx - P[0, 0], gy - P[0, 1]
        l1, l2 = (qx * e2[1] - qy * e2[0]) / det, (qy * e1[0] - qx * e1[1]) / det
        l0 = 1 - l1 - l2
        pad = 0.75 / max(np.sqrt(abs(det)), 1)
        ok = (l0 > -pad) & (l1 > -pad) & (l2 > -pad)
        L = np.stack([l0[ok], l1[ok], l2[ok]], 1)
        buf[gy[ok], gx[ok]] = L @ attr[f[[a, b, c]]]
        own[gy[ok], gx[ok]] = m + 1
        ids = f[[a, b, c]]
        q1, q2 = co[ids[1]] - co[ids[0]], co[ids[2]] - co[ids[0]]
        g = np.linalg.lstsq(np.stack([q1, q2], 1), flow[ids].mean(0), rcond=None)[0]
        fuv[gy[ok], gx[ok]] = g[0] * e1 + g[1] * e2


def streaks():
    ln = np.linalg.norm(fuv, axis=2, keepdims=True)
    dirs = fuv / (ln + 1e-9)
    seed = rng.random((TEX, TEX)).astype(np.float32)
    gy, gx = np.mgrid[0:TEX, 0:TEX].astype(np.float32)
    acc, tot = np.zeros((TEX, TEX), np.float32), 0
    for sgn in (1, -1):
        x, y = gx.copy(), gy.copy()
        for k in range(11):
            xi, yi = np.clip(np.round(x), 0, TEX - 1).astype(int), np.clip(np.round(y), 0, TEX - 1).astype(int)
            w = 1 - k / 11
            acc += seed[yi, xi] * w
            tot += w
            x += dirs[yi, xi, 0] * sgn
            y += dirs[yi, xi, 1] * sgn
    v = acc / tot
    in_ = own > 0
    return np.clip(0.5 + (v - v[in_].mean()) / (v[in_].std() * 5), 0, 1)


hairline = streaks()


def save(name, rgba, color):
    img = bpy.data.images.new(name, TEX, TEX, alpha=False, float_buffer=False)
    img.colorspace_settings.name = "sRGB" if color else "Non-Color"
    img.pixels.foreach_set(rgba.astype(np.float32).ravel())
    img.filepath_raw = str(S.ROOT / f"public/textures/{name}.png")
    img.file_format = "PNG"
    img.save()


(S.ROOT / "public/textures").mkdir(parents=True, exist_ok=True)
for season in ("summer", "winter"):
    rgb, aux = np.zeros((TEX, TEX, 3)), np.zeros((TEX, TEX, 3))
    for m in (1, 2):
        s = own == m
        q = buf[s]
        n = q[:, 3:6] / (np.linalg.norm(q[:, 3:6], axis=1, keepdims=True) + 1e-9)
        if m == 1:
            bits = [coat.paint(r[:, :3], n_, {k: r[:, 7 + i] for i, k in enumerate(part_v)}, r[:, 6], season == "winter")
                    for r, n_ in zip(np.array_split(q, len(q) // 400000 + 1), np.array_split(n, len(q) // 400000 + 1))]
            c, fur, ro = (np.concatenate([b_[i] for b_ in bits]) for i in range(3))
        else:
            c, fur, ro = coat.paint_hoof(q[:, :3], q[:, 6])
        rgb[s] = coat.srgb(c)
        aux[s] = np.stack([q[:, 6], hairline[s] if m == 1 else ro, fur], 1)
    have = own > 0
    for _ in range(12):  # bleed colors past the island edges
        for ax, st in ((0, 1), (0, -1), (1, 1), (1, -1)):
            r = np.roll(have, st, ax) & ~have
            rgb[r], aux[r] = np.roll(rgb, st, ax)[r], np.roll(aux, st, ax)[r]
            have |= r
    one = np.ones((TEX, TEX, 1))
    save(f"coat_{season}", np.concatenate([rgb, one], 2), True)
    save(f"coat_{season}_aux", np.concatenate([aux, one], 2), False)

# --- hair: ribbons that follow guide strands, one bone per guide node
hv, hf, huv, hcol, hw, guide_bones, hn = [], [], [], [], [], [], []
LAT = np.array([1.0, 0, 0])
skin_faces = [f.tolist() for f, m in zip(faces, fmat) if m <= HOOF]
not_ear = region(r"DEF-ear") < 0.3
skin = BVHTree.FromPolygons(co.tolist(), skin_faces)
tailw = region(r"tail")
rump = BVHTree.FromPolygons(co.tolist(), [f for f in skin_faces if (tailw[f] < 0.3).all()])
bald = BVHTree.FromPolygons(co.tolist(), [f for f in skin_faces if not_ear[f].all()])


def drape(p, v, length, n, gap, stiff, swirl=(0, 0, 0), tree=None, sub=4):
    """Lets a strand fall from p with initial direction v, sliding over the body at distance gap."""
    p, v = np.array(p, float), np.array(v, float) / np.linalg.norm(v)
    st = length / ((n - 1) * sub)
    pts = [p.copy()]
    for k in range((n - 1) * sub):
        t = k / ((n - 1) * sub)
        v = v + (np.array([0, 0, -1.0]) + np.array(swirl) * np.sin(t * 5)) * st * stiff
        v /= np.linalg.norm(v)
        p = p + v * st
        loc, nr, _, _ = (tree or skin).find_nearest(Vector(p))
        loc, nr = np.array(loc), np.array(nr)
        g = gap * min(1, (k + 1) / (sub * 1.5))
        d = (p - loc) @ nr
        if d < g and np.linalg.norm(p - loc) < 0.12:
            q = loc + nr * g
            v = v + (q - p) / st * 0.35
            v /= np.linalg.norm(v)
            p = q
        if (k + 1) % sub == 0:
            pts.append(p.copy())
    return np.array(pts)


def crest_point(y):
    h = bald.ray_cast(Vector((0, y, 2.2)), Vector((0, 0, -1)), 1.5)
    return np.array(h[0])


YS = np.linspace(-1.035, -0.41, 40)  # starts behind the clipped bridle path


def mane_path(u, side, length, lift, gap, drift, n):
    root = crest_point(np.interp(u, [0, 1], [YS[0], YS[-1]])) - np.array([0, 0, 0.004])
    return drape(root, (side * 1.0, drift, 0.02 + lift * 6), length, n, gap, 42, tree=bald)


def forelock_path(a, length, gap, n):
    root = crest_point(-1.128 - 0.012 * (1 - abs(a))) + np.array([a * 0.022, 0, -0.004])
    return drape(root, (a * 0.95, -0.85, 0.30), length, n, gap, 13, (np.sign(a) * 0.12, 0, 0), bald)


DOCK = np.stack([joint[ix[f"DEF-tail.00{k}"]] for k in range(1, 6)])
DOCK = np.vstack([DOCK, DOCK[-1] + (DOCK[-1] - DOCK[-2]) * 0.8])


def tail_path(u, ang, length, spread, n):
    k = u * (len(DOCK) - 1)
    i = min(int(k), len(DOCK) - 2)
    p0 = DOCK[i] + (DOCK[i + 1] - DOCK[i]) * (k - i)
    ax = DOCK[i + 1] - DOCK[i]
    ax /= np.linalg.norm(ax)
    out = np.cos(ang) * np.cross(ax, LAT) * -1 + np.sin(ang) * LAT
    if out[2] < -0.2:
        out[2] *= 0.4
    q = drape(p0 + out * 0.012, ax * 0.9 + out * (0.30 + spread), length, n, 0.014, 6.0, tree=rump)
    # one body of hair: it leaves the dock together, fills out over the buttocks and narrows to the end
    fall = np.linalg.norm(q - p0, axis=1) + u * 0.30
    room = np.interp(fall, [0, 0.10, 0.35, 0.70, 1.00, 1.30], [0.030, 0.052, 0.098, 0.104, 0.066, 0.030])
    q[:, 0] = room * np.tanh(q[:, 0] / room)
    for i in range(1, n):
        loc, nr, _, _ = rump.find_nearest(Vector(q[i]))
        gap = (np.array(q[i]) - np.array(loc)) @ np.array(nr)
        if gap < 0.014 and np.linalg.norm(q[i] - np.array(loc)) < 0.25:
            q[i, 1] += (0.014 - gap) / max(abs(nr[1]), 0.35)
    return q


def add_guide(name, path, parent):
    ids = []
    for k in range(len(path) - 1):
        guide_bones.append((f"{name}.{k}", path[k], path[k + 1], parent if k == 0 else f"{name}.{k - 1}"))
        ids.append(len(guide_bones) - 1)
    return ids


def add_card(path, width, normal_out, shade, guides, tile, reach=1.0, thin=0.55):
    n = len(path)
    tan = np.gradient(path, axis=0)
    tan /= np.linalg.norm(tan, axis=1, keepdims=True) + 1e-9
    b0 = len(hv)
    tw = rng.normal(0, 0.35)
    for k in range(n):
        t = k / (n - 1)
        o = normal_out(path[k])
        side = np.cross(tan[k], o)
        side /= np.linalg.norm(side) + 1e-9
        side = side * np.cos(tw * t) + np.cross(side, tan[k]) * np.sin(tw * t)
        w = width * (0.75 + 0.6 * np.sin(np.pi * min(t * 1.25, 1) * 0.8)) * (1 - thin * t ** 2.2)
        axis = np.interp(path[k][2], [0.2, 0.9], [0.62, 0.62])
        if path[k][1] > 0.2:
            out = np.array([path[k][0] * 2.2, path[k][1] - axis, 0.10])
        else:
            loc, nr, _, _ = bald.find_nearest(Vector(path[k]))
            out = np.array(nr) + 0.25 * np.array(normal_out(path[k]), float)
        out = out / (np.linalg.norm(out) + 1e-9)
        for e in (-1, 1):
            m_ = out + side * 0.45 * e
            hn.append(m_ / np.linalg.norm(m_))
            hv.append(path[k] + side * w * 0.5 * e)
            huv.append(((tile + 0.5 + 0.5 * e * 0.96) / 4, 1 - t))
            hcol.append((shade, t, tile / 4, 1))
            ww = {}
            for ids, g in guides:
                q = min(t * reach, 1) * (len(ids) - 1)  # a short lock only follows the part of the strand beside it
                i = min(int(q), len(ids) - 2)
                ww[ids[i]] = ww.get(ids[i], 0) + g * (1 - q + i)
                ww[ids[i + 1]] = ww.get(ids[i + 1], 0) + g * (q - i)
            hw.append(ww)
    for k in range(n - 1):
        a = b0 + k * 2
        hf.append((a, a + 1, a + 3, a + 2))


def pair(count, u):
    q = np.clip(u, 0, 1) * (count - 1)
    i = min(int(q), count - 2)
    return i, q - i


def neck_bone(u):
    y = np.interp(u, [0, 1], [YS[0], YS[-1]])
    names = ["DEF-neck.004", "DEF-neck.003", "DEF-neck.002", "DEF-neck.001", "DEF-spine.006"]
    return min(names, key=lambda b: abs(joint[ix[b], 1] - 0.05 - y))


def mane_len(u):
    return np.interp(u, [0, 0.12, 0.35, 0.6, 0.85, 1], [0.42, 0.50, 0.55, 0.52, 0.43, 0.25])


def wave(p, k, amp):
    """Loose natural waviness, growing toward the tip."""
    t = np.linspace(0, 1, len(p))
    p[:, 1] += t ** 1.3 * amp * np.sin(t * 6.5 + k * 1.7)
    p[:, 0] += t ** 1.3 * amp * 0.5 * np.sin(t * 5.3 + k * 2.9)
    return p


NM, NT, NF = 14, 8, 6
FORE = [-0.95, -0.7, -0.45, 0.45, 0.7, 0.95]
gm = [add_guide(f"mane.{i:02}", mane_path(i / (NM - 1), 1, mane_len(i / (NM - 1)), 0.014, 0.018, 0.1, 6), neck_bone(i / (NM - 1))) for i in range(NM)]
gt = [add_guide(f"tail.{i:02}", tail_path(0.45, 2 * np.pi * i / NT, 1.18, 0.05, 9), "DEF-tail.003") for i in range(NT)]
gf = [add_guide(f"fore.{i:02}", forelock_path(a, 0.27, 0.012, 5), "DEF-head") for i, a in enumerate(FORE)]

for layer, cnt, gap in ((0, 130, 0.003), (1, 150, 0.007), (2, 150, 0.012), (3, 90, 0.017)):
    for k in range(cnt):
        u = np.clip((k + rng.uniform(-0.8, 0.8)) / (cnt - 1), 0, 1)
        lock = np.sin(u * 61 + layer * 1.7)
        L = 1.10 * mane_len(u) * (rng.uniform(0.70, 1.15) if rng.random() < 0.72 else rng.uniform(0.40, 0.8)) * (1 + 0.10 * lock)
        p = wave(mane_path(u, 1, L, 0.003 + 0.002 * layer, gap, 0.10 + 0.05 * lock + rng.normal(0, 0.035), 13), k, 0.005)
        i, f = pair(NM, u)
        add_card(p, rng.uniform(0.022, 0.040), lambda q: np.array([1, 0, 0.35]), np.clip(0.62 + 0.22 * lock + rng.normal(0, 0.14), 0.1, 1),
                 [(gm[i], 1 - f), (gm[i + 1], f)], int(rng.integers(4)))
# the tail draws its own numbers, so changing it leaves the forelock and the strand picture as they were approved
own, rng = rng, np.random.default_rng(620)
own.bit_generator.state = {"bit_generator": "PCG64", "state": {"state": 84845212299452094940502101347662786153, "inc": 174817149422081325756427561972435260893}, "has_uint32": 0, "uinteger": 3750098063}
for k in range(600):
    u, ang = rng.beta(1.0, 1.3) * 0.97, rng.uniform(0, 2 * np.pi)
    if u < 0.2:
        ang = rng.normal(0, 0.75)
    long = 0.40 + 0.62 * rng.beta(2.0, 1.25)  # hairs of every age: most are long, few reach the very end
    L = (1.26 - 0.22 * u) * long
    p = tail_path(u, ang, L, rng.uniform(-0.14, 0.04), 17)
    t, clump = np.linspace(0, 1, 17) * long, int(((ang + 0.5) % (2 * np.pi)) / (2 * np.pi) * 13)
    for ax, a1, a2 in ((0, 0.020, 0.009), (1, 0.026, 0.010)):  # locks wave together, single hairs stray a little
        p[:, ax] += t ** 1.3 * (a1 * np.sin(t * 7.0 + clump * 2.4 + ax) + a2 * np.sin(t * 11 + k * 1.7 + ax * 2))
    p[:, 2] = np.maximum(p[:, 2], 0.07)
    q = (ang % (2 * np.pi)) / (2 * np.pi) * NT
    i = int(q) % NT
    top = abs(((ang + np.pi) % (2 * np.pi)) - np.pi) < 1.4
    lock = 0.16 * np.sin(clump * 1.9)
    add_card(p, rng.uniform(0.018, 0.040), lambda q_, a=ang: np.array([np.sin(a), np.cos(a) + 0.3, 0.1]),
             np.clip((rng.uniform(0.5, 1.0) if top else rng.uniform(0.3, 0.8)) + lock, 0.1, 1),
             [(gt[i], 1 - (q - int(q))), (gt[(i + 1) % NT], q - int(q))], int(rng.integers(4)), min(L / 1.18, 1), 0.80)
rng = own
for k in range(78):
    left = rng.random() < 0.58
    thin = k >= 46  # a few short wisps over the star
    a = (rng.uniform(0.02, 0.45) if thin else np.clip(rng.normal(0.84, 0.20), 0.46, 1.15)) * (1 if left else -1)
    p = wave(forelock_path(a, rng.uniform(0.10, 0.20) if thin else rng.uniform(0.15, 0.36), 0.003 + 0.010 * rng.random(), 12), k, 0.004)
    i = int(np.clip(np.searchsorted(FORE, a) - 1, 0, NF - 2))
    f = float(np.clip((a - FORE[i]) / (FORE[i + 1] - FORE[i]), 0, 1))
    if i == 2:
        i, f = (3, 0.0) if a > 0 else (1, 1.0)
    add_card(p, rng.uniform(0.010, 0.021), lambda q: np.array([0.0, -1, 0.5]), rng.uniform(0.45, 1.0), [(gf[i], 1 - f), (gf[i + 1], f)], int(rng.integers(4)))

# --- every root moves with the exact patch of skin it grows from, and hands over to the strand within the first links
tree_v = __import__("mathutils").kdtree.KDTree(nv)
for i in range(nv):
    tree_v.insert(Vector(co[i]), i)
tree_v.balance()
first = 0
for vi, w in enumerate(hw):
    if hcol[vi][1] == 0:
        first = vi - vi % 2
    k = (vi - first) // 2
    if k > 2:
        continue
    j = tree_v.find(Vector(hv[first + vi % 2]))[1]
    grip = (1.0, 0.6, 0.25)[k]
    under = sorted(((W[j, b], b) for b in np.nonzero(W[j])[0]), reverse=True)[:4 if k == 0 else 2]
    over = sorted(((v, b) for b, v in w.items()), reverse=True)[:2]
    s1, s2 = sum(v for v, _ in under), sum(v for v, _ in over)
    hw[vi] = {bones[b]: grip * v / s1 for v, b in under} | ({guide_bones[b][0]: (1 - grip) * v / s2 for v, b in over} if k else {})

# --- strand texture: r brightness, g depth, a coverage; four tiles across
HW, HH = 1024, 1024
tex = np.zeros((HH, HW, 4), np.float32)
yy = np.arange(HH)
for tile in range(4):
    for s in range(340):
        x0, dep = rng.uniform(0.04, 0.96), rng.random()
        end = HH * (1 - rng.beta(0.8, 4.0))
        cx = (x0 + (rng.normal(0, 0.05) * (yy / HH) ** 1.5) + 0.012 * np.sin(yy / HH * rng.uniform(3, 9) + rng.uniform(0, 6))) * HW / 4
        cx = np.clip(cx, 3, HW / 4 - 4)
        half = rng.uniform(0.7, 1.5) * np.clip((end - yy) / (HH * 0.40), 0, 1) ** 0.6
        br = 0.45 + 0.55 * rng.random()
        for off in range(-3, 4):
            xi = np.floor(cx).astype(int) + off
            cov = np.clip(half + 0.5 - np.abs(xi + 0.5 - cx), 0, 1)
            g = tile * HW // 4 + xi
            old = tex[yy, g]
            put = (cov > 0.02) & ((old[:, 3] < 0.05) | (dep > old[:, 1]))
            tex[yy[put], g[put], 0] = br * (0.8 + 0.2 * cov[put])
            tex[yy[put], g[put], 1] = dep
            tex[yy[put], g[put], 3] = np.maximum(old[put, 3], cov[put])
gap = tex[..., 3] < 0.5  # gaps carry hair color, so filtering never pulls strand edges toward black
fill, wt = tex[..., :2] * ~gap[..., None], (~gap).astype(np.float32)
for r in (1, 2, 4, 8, 16):
    fill = sum(np.roll(fill, k, 1) for k in (-r, 0, r))
    wt = sum(np.roll(wt, k, 1) for k in (-r, 0, r))
tex[gap, :2] = (fill / np.maximum(wt, 1e-3)[..., None])[gap]
tex[wt < 1e-3, :2] = 0.6
img = bpy.data.images.new("hair", HW, HH, alpha=True)
img.colorspace_settings.name = "Non-Color"
img.alpha_mode = "CHANNEL_PACKED"
img.pixels.foreach_set(tex[::-1].ravel())
img.filepath_raw = str(S.ROOT / "public/textures/hair.png")
img.file_format = "PNG"
img.save()

# --- scene: armature, body, hair
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
sc = bpy.context.scene
sc.render.fps = meta["fps"]
arm = bpy.data.armatures.new("sparky_rig")
rig = bpy.data.objects.new("sparky_rig", arm)
sc.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode="EDIT")
RR = z["rest"][:, :3, :3].copy()
RR /= np.linalg.norm(RR, axis=1, keepdims=True)
for b in S.order(meta):
    e = arm.edit_bones.new(b)
    i = ix[b]
    m = np.eye(4)
    m[:3, :3], m[:3, 3] = RR[i], joint[i]
    e.head, e.tail = (0, 0, 0), (0, max(np.linalg.norm(z["tails"][i] - z["rest"][i, :3, 3]) * scale, 0.02), 0)
    e.matrix = Matrix(m.tolist())
    e.parent = arm.edit_bones[parents[b]] if parents[b] else None
for name, above, below in flesh.helpers():
    e, like = arm.edit_bones.new(name), arm.edit_bones[below]
    e.head, e.tail = like.head, like.tail
    e.matrix = like.matrix.copy()
    e.parent = arm.edit_bones[above]
for name, a, c, par in guide_bones:
    e = arm.edit_bones.new(name)
    e.head, e.tail = Vector(a), Vector(c)
    e.parent = arm.edit_bones[par]
bpy.ops.object.mode_set(mode="OBJECT")

NAMES = {"horse.body.pattern": "coat", "horse_hooves": "hoof", "horse_gums": "gums", "horse_teeth": "teeth", "horse.eyes": "eye", "horse_cornea": "cornea"}


def mesh(name, verts, fcs, uvs, mats, fmat, weights):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [list(map(int, f)) for f in fcs])
    me.uv_layers.new(name="UVMap").data.foreach_set("uv", np.asarray(uvs, np.float32).ravel())
    for mn in mats:
        me.materials.append(bpy.data.materials.get(mn) or bpy.data.materials.new(mn))
    me.polygons.foreach_set("material_index", np.asarray(fmat, np.int32))
    me.shade_smooth()
    ob = bpy.data.objects.new(name, me)
    sc.collection.objects.link(ob)
    ob.parent = rig
    ob.modifiers.new("rig", "ARMATURE").object = rig
    gs = {}
    for vi, ww in enumerate(weights):
        top = sorted(ww.items(), key=lambda kv: -kv[1])[:4]
        tot = sum(v for _, v in top)
        for bn, v in top:
            if v / tot > 0.004:
                gs.setdefault(bn, ob.vertex_groups.new(name=bn) if bn not in gs else gs[bn]).add([vi], v / tot, "REPLACE")
    return ob


horse, _ = body.rig(B)
SW, _ = flesh.fit(B, horse)
all_bones = list(bones) + [h[0] for h in flesh.helpers()]
skin_ob = mesh("body", co, faces, np.concatenate(uvs), [NAMES.get(m, "coat") for m in meta["mats"]][:6], fmat,
            [{all_bones[j]: SW[i, j] for j in np.nonzero(SW[i])[0]} for i in range(nv)])
at = skin_ob.data.attributes.new("_FLOW", "FLOAT_VECTOR", "POINT")
yup = np.stack([flow[:, 0], flow[:, 2], -flow[:, 1]], 1)
at.data.foreach_set("vector", yup.astype(np.float32).ravel())
gb = [g[0] for g in guide_bones]
hair = mesh("hair", hv, hf, [huv[v] for f in hf for v in f], ["hair"], [0] * len(hf), [{k if isinstance(k, str) else gb[k]: v for k, v in w.items()} for w in hw])
hair.data.normals_split_custom_set_from_vertices([tuple(map(float, v)) for v in hn])
ha = hair.data.attributes.new("_HAIR", "FLOAT_VECTOR", "POINT")
ha.data.foreach_set("vector", np.asarray([c[:3] for c in hcol], np.float32).ravel())

# --- clips
rig.animation_data_create()
order = S.order(meta)
info = {}


def bake(name, poses):
    act = bpy.data.actions.new(name)
    rig.animation_data.action = act
    last = {}
    for f, (D, X) in enumerate(poses):
        for b in order:
            i, p = ix[b], parents[b]
            Dp = D[p] if p else np.eye(3)
            pb = rig.pose.bones[b]
            pb.rotation_mode = "QUATERNION"
            qn = Matrix((RR[i].T @ Dp.T @ D[b] @ RR[i]).tolist()).to_quaternion()
            if b in last and last[b].dot(qn) < 0:
                qn.negate()
            last[b] = qn
            pb.rotation_quaternion = qn
            pb.keyframe_insert("rotation_quaternion", frame=f)
            if p is None:
                pb.location = Vector(RR[i].T @ (X[b] - joint[i]))
                pb.keyframe_insert("location", frame=f)
    tr = rig.animation_data.nla_tracks.new()
    tr.name = name
    tr.strips.new(name, 0, act)
    rig.animation_data.action = None


for name, g in gaits.GAITS.items():
    frames = gaits.cycle(horse, name)
    bake(name, [(D, X) for D, X, _ in frames])
    rep = [r for _, _, r in frames]
    er = max(r[k]["reach"] for r in rep for k in r if r[k]["stance"])
    print(f"GAIT {name}: planted hoof off target {er * 1000:.1f} mm, knee fold {max(r[k]['knee'] for r in rep for k in ('LF', 'RF')):.0f}, fetlock {min(r['LF']['fetlock'] for r in rep):.0f} to {max(r['LF']['fetlock'] for r in rep):.0f}")
    f = forces.solve(horse, g)
    info[name] = {k: g[k] for k in ("speed", "T", "duty", "strike")} | dict(
        front=[g.get("front", 0.50), g.get("back", 0.54)], size=[round(float(v), 4) for v in f["size"]], hump=0.35 if g["duty"][0] > 0.5 else 0,
        rise=[round(float(v), 5) for v in f["rise"][::10]], rock=[round(float(np.radians(v)), 5) for v in f["rock"][::10]])
D, X = gaits.stand(horse)
bake("stand", [(D, X), (D, X)])
info["limits"] = gaits.LIMITS["gallop"]
info["body"] = dict(mass=forces.MASS, com=[0, float(forces.COM[2]), float(-forces.COM[1])], gyration=forces.GYRATION, tendon=[forces.TENDON["F"], forces.TENDON["H"]])
json_ = __import__("json")
json_.dump(info, open(OUT / "gaits.json", "w"), indent=1)

bpy.ops.export_scene.gltf(filepath=str(OUT / "sparky.glb"), export_format="GLB", export_yup=True, export_attributes=True,
                          export_animation_mode="NLA_TRACKS", export_force_sampling=False, export_materials="EXPORT", export_image_format="NONE",
                          export_normals=True, export_tangents=False, export_def_bones=False)
print("DONE verts", nv, "hair cards", len(hf), "bones", len(arm.bones), "glb MB", round((OUT / "sparky.glb").stat().st_size / 1e6, 2))
sys.stdout.flush()
os._exit(0)
