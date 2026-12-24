"""Builds Cuervo for the game: sculpt, mouth, rig, collar, painted coat. Writes public/models/cuervo.glb and his textures.
Run: blender -b --factory-startup --python tools/build_cuervo.py [-- fast]
Here +x is his left, -y forward, +z up. In the game that is +x, +z, +y, and every bone rests unturned."""
import heapq
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).parent))
import cuervo_coat as C
import cuervo_mesh as M
import cuervo_shape as S
import cuervo_skin

ss = M.ss
FAST = "fast" in sys.argv
SIZE = 1024 if FAST else 2048

# ------------------------------------------------------------------ joints: name -> (parent, place, where the bone points)
J = {
    "pelvis": (None, (0, 0.300, 0.500), (0, 0.20, 0.505)),
    "spine1": ("pelvis", (0, 0.200, 0.505), (0, 0.09, 0.510)),
    "spine2": ("spine1", (0, 0.090, 0.510), (0, -0.02, 0.510)),
    "chest": ("spine2", (0, -0.020, 0.510), (0, -0.155, 0.560)),
    "neck1": ("chest", (0, -0.155, 0.560), (0, -0.215, 0.645)),
    "neck2": ("neck1", (0, -0.215, 0.645), (0, -0.262, 0.725)),
    "neck3": ("neck2", (0, -0.262, 0.725), (0, -0.300, 0.780)),
    "head": ("neck3", (0, -0.300, 0.780), (0, -0.44, 0.790)),
    "jaw": ("head", (0, -0.368, 0.752), (0, -0.47, 0.722)),
    "tongue1": ("jaw", (0, -0.405, 0.727), (0, -0.432, 0.729)),
    "tongue2": ("tongue1", (0, -0.432, 0.729), (0, -0.456, 0.731)),
    "tongue3": ("tongue2", (0, -0.456, 0.731), (0, -0.478, 0.732)),
    "tail1": ("pelvis", (0, 0.365, 0.560), (0, 0.395, 0.580)),
    "tail2": ("tail1", (0, 0.395, 0.580), (0, 0.425, 0.595)),
    "tag": ("neck2", (0, -0.33, 0.62), None),
}
for s, k in ((1, "L"), (-1, "R")):
    J |= {
        f"scapula{k}": ("chest", (0.062 * s, -0.115, 0.575), (0.092 * s, -0.215, 0.425)),
        f"humerus{k}": (f"scapula{k}", (0.092 * s, -0.215, 0.425), (0.103 * s, -0.118, 0.318)),
        f"radius{k}": (f"humerus{k}", (0.103 * s, -0.118, 0.318), (0.110 * s, -0.152, 0.110)),
        f"carpus{k}": (f"radius{k}", (0.110 * s, -0.152, 0.110), (0.117 * s, -0.186, 0.030)),
        f"toesF{k}": (f"carpus{k}", (0.117 * s, -0.186, 0.030), (0.120 * s, -0.245, 0.012)),
        f"thigh{k}": ("pelvis", (0.066 * s, 0.305, 0.470), (0.100 * s, 0.262, 0.315)),
        f"shin{k}": (f"thigh{k}", (0.100 * s, 0.262, 0.315), (0.101 * s, 0.445, 0.170)),
        f"meta{k}": (f"shin{k}", (0.101 * s, 0.445, 0.170), (0.110 * s, 0.392, 0.034)),
        f"toesH{k}": (f"meta{k}", (0.110 * s, 0.392, 0.034), (0.118 * s, 0.328, 0.012)),
        f"flew{k}": ("head", (0.045 * s, -0.440, 0.760), None),
        f"eye{k}": ("head", None, None), f"lidU{k}": ("head", None, None), f"lidD{k}": ("head", None, None),
    }
J |= {"earL1": ("head", (0.062, -0.318, 0.848), None), "earL2": ("earL1", (0.068, -0.312, 0.890), None),
      "earR1": ("head", (-0.062, -0.318, 0.848), None), "earR2": ("earR1", (-0.072, -0.310, 0.888), None)}
NAMES = list(J)
IX = {n: i for i, n in enumerate(NAMES)}


def mesh_of(co, tri, name="m"):
    me = bpy.data.meshes.new(name)
    me.from_pydata(np.asarray(co).tolist(), [], np.asarray(tri).tolist())
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def arrays(me):
    me.calc_loop_triangles()
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    tri = np.empty(len(me.loop_triangles) * 3, int)
    me.loop_triangles.foreach_get("vertices", tri)
    return co.reshape(-1, 3), tri.reshape(-1, 3)


def pick(ob):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def reach(co, tri, sources):
    """Shortest walk over the skin from any of the sources."""
    near = [[] for _ in range(len(co))]
    for a, b in M.edges(tri):
        d = float(np.linalg.norm(co[a] - co[b]))
        near[a].append((b, d))
        near[b].append((a, d))
    out = np.full(len(co), 9.0)
    heap = [(0.0, int(s)) for s in sources]
    for _, s in heap:
        out[s] = 0
    while heap:
        d, v = heapq.heappop(heap)
        if d > out[v] or d > 0.2:
            continue
        for u, w in near[v]:
            if d + w < out[u]:
                out[u] = d + w
                heapq.heappush(heap, (d + w, u))
    return out


# ------------------------------------------------------------------ 1. the sculpt, thinned where nothing happens
bpy.ops.wm.read_factory_settings(use_empty=True)
fine, ftri = S.make()
EYES = S.EYES
ob = mesh_of(fine, ftri)
keep = ob.vertex_groups.new(name="keep")
w = ss(-0.33, -0.39, fine[:, 1]) * ss(0.66, 0.70, fine[:, 2])  # the face keeps its shape
paws = ss(0.09, 0.05, fine[:, 2])
ears = ss(0.86, 0.88, fine[:, 2])
for i, v in enumerate(np.clip(0.30 + 0.40 * w + 0.2 * paws + 0.3 * ears, 0, 1)):
    keep.add([i], float(1 - v), "REPLACE")
dec = ob.modifiers.new("d", "DECIMATE")
dec.ratio, dec.vertex_group, dec.vertex_group_factor = 0.60, "keep", 1.0
pick(ob)
bpy.ops.object.modifier_apply(modifier="d")
co, tri = arrays(ob.data)
print("THIN", len(co), len(tri))

# ------------------------------------------------------------------ 2. openings: eyes and mouth
drop = np.zeros(len(tri), bool)
for v in EYES.values():
    q = co - v["c"]
    a, b, f = q @ v["out"], q @ v["up"], q @ v["g"]
    hidden = (np.linalg.norm(q, axis=1) < S.EYE_R + 0.0002) & (f > 0)
    drop |= hidden[tri].all(1)
tri = tri[~drop]
hol = M.hollow(co, tri)
stops = [M.closest(co, p) for p in [(-0.038, -0.395, 0.708), (-0.036, -0.430, 0.698), (-0.035, -0.463, 0.702), (-0.030, -0.476, 0.715), (-0.020, -0.4845, 0.731), (-0.010, -0.490, 0.738),
         (0.010, -0.490, 0.738), (0.020, -0.4845, 0.731), (0.030, -0.476, 0.715), (0.035, -0.463, 0.702), (0.036, -0.430, 0.698), (0.038, -0.395, 0.708)]]
lip = M.path(co, tri, stops, 1 / (1 + 0.05 * np.clip(hol, 0, 400)))
lip = list(dict.fromkeys(lip))
for _ in range(12):  # one smooth line, not a walk from corner to corner
    q = co[lip]
    q[1:-1] += 0.5 * ((q[:-2] + q[2:]) / 2 - q[1:-1])
    co[lip] = q
ring = np.zeros(len(co))
ring[lip] = 1
e0 = M.edges(tri)
for _ in range(3):
    ring = np.maximum(ring, (M.spread(e0, ring[:, None], len(co))[:, 0] > 0) * 0.6)
ring[lip] = 0
co = M.relax(co, e0, ring, 3, 0.5)
at = {v: i for i, v in enumerate(lip)}
fans = [[] for _ in lip]
for f, t in enumerate(tri):
    for v in t:
        if v in at:
            fans[at[v]].append(f)
lower = {}  # vertex on the lip -> its twin on the jaw side
tri2, new = tri.copy(), []
for i in range(1, len(lip) - 1):
    v, prev, nxt = lip[i], lip[i - 1], lip[i + 1]
    fan = fans[i]
    side = {}
    for f in fan:
        t = list(tri[f])
        k = t.index(v)
        a, b = t[(k + 1) % 3], t[(k + 2) % 3]
        # walking right to left as he sees it, the jaw is on one hand and the lip on the other
        if a == nxt or b == prev:
            side[f] = 1
        if b == nxt or a == prev:
            side[f] = 0
    grow = True
    while grow and len(side) < len(fan):
        grow = False
        for f in fan:
            if f in side:
                continue
            for g in list(side):
                both = (set(tri[f]) & set(tri[g])) - {v}
                if both and not both & {prev, nxt}:
                    side[f] = side[g]
                    grow = True
                    break
    jaw = None
    zs = [np.mean([co[tri[f]].mean(0)[2] for f in fan if side.get(f) == s] or [0]) for s in (0, 1)]
    lower[v] = (len(co) + len(new), side)
    new.append(co[v])
# which hand is the jaw: the lower one at the middle of the lip
mid = lip[int(np.argmin(np.abs(co[lip][:, 0]) + (co[lip][:, 1] > -0.47)))]
zs = [np.mean([co[tri[f]].mean(0)[2] for f, s in lower[mid][1].items() if s == k]) for k in (0, 1)]
JAW = int(np.argmin(zs))
for v, (twin, side) in lower.items():
    for f, s in side.items():
        if s == JAW:
            tri2[f][tri[f] == v] = twin
tri = tri2
co = np.concatenate([co, np.array(new)])
twin = {v: t for v, (t, _) in lower.items()}
print("LIP", len(lip), "points, jaw side", JAW, [round(float(z), 4) for z in zs])

e = M.edges(tri)
up_from = reach(co, tri, [v for v in lip])
dn_from = reach(co, tri, list(twin.values()))
below = ss(-0.006, 0.010, up_from - dn_from) * (dn_from < 0.19)
for v, t in twin.items():
    below[v], below[t] = 0, 1
JAWW = below * ss(-0.372, -0.425, co[:, 1]) * ss(0.655, 0.69, co[:, 2])
hard = np.zeros(len(co))
hard[lip] = hard[list(twin.values())] = 1
hard[[lip[0], lip[-1]]] = 0
for _ in range(14):
    JAWW += 0.5 * (1 - hard) * (M.spread(e, JAWW[:, None], len(co))[:, 0] - JAWW)
n = M.normals(co, tri)

parts = []  # (name, co, tri, {bone: weights}, normals or None)


def add(name, p, t, weights, uv=None):
    parts.append((name, np.asarray(p, float), np.asarray(t, int), weights, np.zeros((len(p), 2)) if uv is None else uv))


def grid(rows, cols, wrap=False):
    t = []
    for r in range(rows - 1):
        for c in range(cols if wrap else cols - 1):
            a, b, d, f = r * cols + c, r * cols + (c + 1) % cols, (r + 1) * cols + c, (r + 1) * cols + (c + 1) % cols
            t += [(a, d, b), (b, d, f)]
    return np.array(t)


# the inside of the mouth: a palate that stays with the head and a floor that goes with the jaw
L = co[lip]
R = 9
for up in (True, False):
    rows, share = [], []
    for r in range(R + 1):
        k = r / R
        goal = np.c_[L[:, 0] * 0.62, np.full(len(L), -0.388), 0.738 + (L[:, 2] - 0.735) * 0.25]
        inn = n[lip] if up else n[[twin.get(v, v) for v in lip]]
        p = L + (goal - L) * (k ** 1.15)
        p -= inn * 0.0030 * np.sin(min(1, k * 3) * np.pi / 2) * (1 - k)
        bow = np.sin(np.pi * min(1, k * 1.05)) * np.clip(1 - (np.abs(L[:, 0]) / 0.045) ** 2, 0.1, 1)
        p[:, 2] += bow * (0.009 if up else -0.013) * ss(0, 7, np.minimum(np.arange(len(L)), np.arange(len(L))[::-1]))
        if r == 0:
            p = L.copy()
        rows.append(p)
        far = np.arange(len(L))
        shut = np.maximum(ss(0.6, 1, k), ss(9, 0, np.minimum(far, far[::-1])))  # the two sheets meet at the throat and at both corners
        j = (1 - shut) * (0.0 if up else 1.0) + 0.5 * shut
        e0 = np.array([JAWW[v if up else twin.get(v, v)] for v in lip])
        share.append(e0 * (1 - ss(0, 0.35, k)) + j * ss(0, 0.35, k))
    j = np.concatenate(share)
    t = grid(R + 1, len(L))
    add("mouth", np.concatenate(rows), t if up else t[:, ::-1], {"jaw": j, "head": 1 - j}, np.stack(np.meshgrid(np.linspace(0, 1, len(L)), np.linspace(0, 1, R + 1)), -1).reshape(-1, 2))


def egg(c, r, seg=10, ring=7, point=None):
    """An ellipsoid; point draws its top out to a tooth."""
    th, ph = np.meshgrid(np.linspace(0, np.pi, ring), np.linspace(0, 2 * np.pi, seg, endpoint=False), indexing="ij")
    q = np.stack([np.sin(th) * np.cos(ph), np.sin(th) * np.sin(ph), np.cos(th)], -1).reshape(-1, 3)
    if point:
        k = np.clip(q[:, 2] * point, 0, 1)
        q[:, :2] *= (1 - 0.62 * k)[:, None]
    return np.asarray(c) + q * r, grid(ring, seg, True)


teeth, tb = [], []
for s in (1, -1):
    for i, x in enumerate((0.0021, 0.0063, 0.0104)):
        teeth.append(egg((x * s, -0.4785 + 6 * x * x * 4, 0.7315 - 0.0004 * i), (0.0020, 0.0016, 0.0052))), tb.append("jaw")
        teeth.append(egg((x * s * 0.95, -0.4715 + 6 * x * x * 4, 0.7445), (0.0019, 0.0016, 0.0040))), tb.append("head")
    teeth.append(egg((0.0152 * s, -0.4735, 0.7315), (0.0032, 0.0034, 0.0105), point=1)), tb.append("jaw")
    teeth.append(egg((0.0205 * s, -0.4640, 0.7400), (0.0034, 0.0038, 0.0120), point=-1)), tb.append("head")
    for i in range(4):
        teeth.append(egg((0.0225 * s, -0.453 + 0.011 * i, 0.7265), (0.0026, 0.0052, 0.0050))), tb.append("jaw")
        teeth.append(egg((0.0245 * s, -0.448 + 0.011 * i, 0.7415), (0.0026, 0.0052, 0.0050))), tb.append("head")
for (p, t), b in zip(teeth, tb):
    add("teeth", p, t, {b: np.ones(len(p))})

# tongue: a soft flat strap with a groove, three joints long
sec, seg = 13, 12
rows, tw = [], []
for i in range(sec):
    k = i / (sec - 1)
    y, z = -0.400 - 0.080 * k, 0.7270 + 0.0060 * k
    half = 0.0165 * np.sqrt(max(1 - max(0, (k - 0.62) / 0.40) ** 2, 0.004)) * (0.8 + 0.2 * k)
    a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    thick = 0.0042 * np.sqrt(max(1 - max(0, (k - 0.8) / 0.21) ** 2, 0.02))
    zz = z + thick * np.sin(a) - 0.0016 * np.exp(-(np.cos(a) * half / 0.004) ** 2) * (np.sin(a) > 0) * (thick / 0.0042)
    rows.append(np.c_[half * np.cos(a), np.full(seg, y), zz])
    tw += [k] * seg
tw = np.array(tw)
t1, t2 = ss(0.22, 0.52, tw), ss(0.55, 0.85, tw)
add("tongue", np.concatenate(rows), np.concatenate([grid(sec, seg, True), [(0, i, i + 1) for i in range(1, seg - 1)], [((sec - 1) * seg, (sec - 1) * seg + i + 1, (sec - 1) * seg + i) for i in range(1, seg - 1)]]),
    {"tongue1": 1 - t1, "tongue2": t1 * (1 - t2), "tongue3": t1 * t2}, np.c_[np.tile(np.linspace(0, 1, seg), sec), tw])

# eyes: balls with a clear bulge in front
for k, v in EYES.items():
    J[f"eye{k}"] = J[f"lidU{k}"] = J[f"lidD{k}"] = ("head", tuple(v["c"]), None)
    m, s2 = 22, 32
    th, ph = np.meshgrid(np.linspace(0, np.pi * 0.62, m), np.linspace(0, 2 * np.pi, s2, endpoint=False), indexing="ij")
    r = S.EYE_R * (1 + 0.035 * ss(0.95, 0.55, th))
    p = v["c"] + (r * np.sin(th) * np.cos(ph))[..., None] * v["out"] + (r * np.sin(th) * np.sin(ph))[..., None] * v["up"] + (r * np.cos(th))[..., None] * v["g"]
    p = p.reshape(-1, 3)
    t = grid(m, s2, True)
    if np.cross(p[t[200][1]] - p[t[200][0]], p[t[200][2]] - p[t[200][0]]) @ (p[t[200][0]] - v["c"]) < 0:
        t = t[:, ::-1]
    add("eye", p, t, {f"eye{k}": np.ones(len(p))})

# ------------------------------------------------------------------ 3. weights: heat along real bones, then the face by hand
arm = bpy.data.armatures.new("a")
heat = bpy.data.objects.new("a", arm)
bpy.context.scene.collection.objects.link(heat)
pick(heat)
bpy.ops.object.mode_set(mode="EDIT")
SOLID = [b for b in NAMES if J[b][2] is not None and not b.startswith(("tongue", "jaw"))]
for b in SOLID:
    eb = arm.edit_bones.new(b)
    eb.head, eb.tail = J[b][1], J[b][2]
bpy.ops.object.mode_set(mode="OBJECT")
shell = mesh_of(fine * 10, ftri, "shell")  # the uncut sculpt, ten times his size: the heat solver fails on small meshes
rm = shell.modifiers.new("r", "REMESH")  # and one closed skin
rm.mode, rm.voxel_size = "VOXEL", 0.07
pick(shell)
bpy.ops.object.modifier_apply(modifier="r")
heat.scale = (10, 10, 10)
pick(heat)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
sculpt, sculpt_tri = fine, ftri
fine, ftri = arrays(shell.data)
fine = fine / 10
bpy.ops.object.select_all(action="DESELECT")
shell.select_set(True)
heat.select_set(True)
bpy.context.view_layer.objects.active = heat
bpy.ops.object.parent_set(type="ARMATURE_AUTO")
Wf = np.zeros((len(fine), len(NAMES)))
gi = {g.index: IX[g.name] for g in shell.vertex_groups if g.name in IX}
for v in shell.data.vertices:
    for g in v.groups:
        if g.group in gi:
            Wf[v.index, gi[g.group]] = g.weight
bald = Wf.sum(1) < 0.2
print("HEAT unweighted", int(bald.sum()), "of", len(fine))
fe = M.edges(ftri)
if bald.any():
    known = np.nonzero(~bald)[0]
    from mathutils.kdtree import KDTree
    kd = KDTree(len(known))
    for i, k in enumerate(known):
        kd.insert(fine[k], i)
    kd.balance()
    for i in np.nonzero(bald)[0]:
        Wf[i] = Wf[known[kd.find(fine[i])[1]]]
Wf /= Wf.sum(1, keepdims=True)
for _ in range(10):
    Wf += 0.5 * (M.spread(fe, Wf, len(fine)) - Wf)
bvh_f = BVHTree.FromPolygons([tuple(p) for p in fine], ftri.tolist())
bvh_s = BVHTree.FromPolygons([tuple(p) for p in sculpt], sculpt_tri.tolist())


def from_skin(p):
    out = np.zeros((len(p), len(NAMES)))
    for i, q in enumerate(p):
        hit, _, f, _ = bvh_f.find_nearest(Vector(q))
        t = ftri[f]
        d = 1 / (np.linalg.norm(fine[t] - np.array(hit), axis=1) + 1e-6)
        out[i] = (Wf[t] * (d / d.sum())[:, None]).sum(0)
    return out / out.sum(1, keepdims=True)


W = from_skin(co)
cuervo_skin.limbs(co, tri, W, IX)  # which skin goes with the legs: see tools/cuervo_skin.py
x, y, z = co.T
ax = np.abs(x)
# the skull is one bone from the back of the jaw forward
solid = ss(-0.325, -0.365, y) * ss(0.690, 0.715, z)
solid = np.maximum(solid, ss(-0.375, -0.40, y))
solid = np.maximum(solid, ss(0.800, 0.835, z) * ss(-0.265, -0.300, y))
W *= (1 - solid)[:, None]
W[:, IX["head"]] += solid


def take(name, amount):
    amount = np.clip(amount, 0, 1)
    W[:] *= (1 - amount)[:, None]
    W[:, IX[name]] += amount


take("jaw", JAWW)
for s, k in ((1, "L"), (-1, "R")):
    flew = np.exp(-(((x - 0.056 * s) / 0.020) ** 2 + ((y + 0.440) / 0.045) ** 2 + ((z - 0.708) / 0.030) ** 2)) * (1 - np.clip(below, 0, 1))
    take(f"flew{k}", 0.85 * flew)
    root = np.array(J[f"ear{k}1"][1])
    h = z - 0.858 + 0.0 * x
    ear = (x * s > 0.036) * (y > -0.372) * ss(0.846, 0.880, z if k == "L" else np.maximum(z, 0.846 + 0.6 * np.maximum(ax - 0.080, 0)))
    if k == "R":
        ear = np.maximum(ear, (x < -0.036) * (y > -0.372) * ss(0.086, 0.094, ax) * ss(0.80, 0.815, z))
    ear = ear * ss(-0.375, -0.360, y) * ss(0.79, 0.81, z)  # nothing below his jaw hangs from an ear
    ear = np.clip(ear, 0, 1)
    for _ in range(5):
        ear += 0.5 * (M.spread(e, ear[:, None], len(co))[:, 0] - ear)
    tip = ss(0.022, 0.062, np.linalg.norm(co - root, axis=1))
    take(f"ear{k}1", ear)
    move = W[:, IX[f"ear{k}1"]] * tip
    W[:, IX[f"ear{k}1"]] -= move
    W[:, IX[f"ear{k}2"]] += move
    v = EYES[k]
    q = co - v["c"]
    a, b, f = q @ v["out"], q @ v["up"], q @ v["g"]
    b2, rad = b + 0.16 * a, np.linalg.norm(q, axis=1)
    side = np.sqrt(np.clip(1 - (a / 0.0165) ** 2, 0, 1))
    take(f"lidU{k}", (b2 > 0) * (f > 0) * ss(0.0245, 0.0165, rad) * ss(0.0150, 0.0080, b2) * side)
    take(f"lidD{k}", (b2 <= 0) * (f > 0) * ss(0.0245, 0.0165, rad) * ss(0.0165, 0.0105, -b2) * side)

# ------------------------------------------------------------------ 4. collar and tags
c0, axis = np.array([0, -0.262, 0.700]), np.array([0, -0.45, 0.893])
axis /= np.linalg.norm(axis)
u1, u2 = np.array([1.0, 0, 0]), np.cross(axis, [1.0, 0, 0])
N = 72
ang = np.linspace(0, 2 * np.pi, N, endpoint=False)
rad = np.zeros((3, N))
for r, h in enumerate((-0.0105, 0, 0.0105)):
    for i, a in enumerate(ang):
        d = np.cos(a) * u1 + np.sin(a) * u2
        o = c0 + h * axis
        hit = bvh_s.ray_cast(Vector(o + d * 0.30), Vector(-d), 0.3)[0]
        rad[r, i] = np.linalg.norm(np.array(hit) - o) if hit else 0.08
full = rad.max(0)
for _ in range(6):  # drawn tight, it bridges the hollows
    full = np.maximum(full, (np.roll(full, 1) + np.roll(full, -1)) / 2)
base = np.array([full + 0.0010 + 0.15 * (r - full) for r in rad])
rings = []
for h, o in ((-0.0110, 0.0002), (-0.0105, 0.0026), (0.0, 0.0030), (0.0105, 0.0026), (0.0110, 0.0002), (0.0, -0.0006)):
    b = base[0] if h < -0.001 else base[2] if h > 0.001 else base[1]
    rings.append(c0 + h * axis + (np.cos(ang)[:, None] * u1 + np.sin(ang)[:, None] * u2) * (b + o)[:, None])
rings.append(rings[0])
band = np.concatenate(rings)
add("collar", band, grid(7, N, True)[:, ::-1], from_skin(band))
low = int(np.argmin((np.concatenate([rings[2]]) @ np.array([0, 0.35, 1]))))
ring_at = rings[2][low]
print("COLLAR radius", full.min().round(3), full.max().round(3), "tag at", ring_at.round(3), "angle", round(float(ang[low]), 2))
J["tag"] = ("neck2", tuple(ring_at), None)
tagw = lambda p: {"tag": np.ones(len(p))}


def torus(c, ex, ey, r, t, a=24, b=8, square=0.0):
    ez = np.cross(ex, ey)
    out = []
    for th in np.linspace(0, 2 * np.pi, a, endpoint=False):
        q = 1 / (np.abs(np.cos(th)) ** (2 + 8 * square) + np.abs(np.sin(th)) ** (2 + 8 * square)) ** (1 / (2 + 8 * square))
        d = np.cos(th) * ex * r[0] * q + np.sin(th) * ey * r[1] * q
        dn = np.cos(th) * ex + np.sin(th) * ey
        for f in np.linspace(0, 2 * np.pi, b, endpoint=False):
            out.append(c + d + t * (np.cos(f) * dn + np.sin(f) * ez))
    tr = []
    for i in range(a):
        for j in range(b):
            p, q_, r_, s_ = i * b + j, i * b + (j + 1) % b, ((i + 1) % a) * b + j, ((i + 1) % a) * b + (j + 1) % b
            tr += [(p, r_, q_), (q_, r_, s_)]
    return np.array(out), np.array(tr)


def plate(c, ex, ey, outline, thick):
    ez = np.cross(ex, ey)
    m = len(outline)
    p = [c + ez * s * thick for s in (1, -1)]
    for s in (1, -1):
        p += [c + ex * a + ey * b + ez * s * thick for a, b in outline]
    t = []
    for i in range(m):
        j = (i + 1) % m
        t += [(0, 2 + i, 2 + j), (1, 2 + m + j, 2 + m + i), (2 + i, 2 + m + i, 2 + j), (2 + j, 2 + m + i, 2 + m + j)]
    return np.array(p), np.array(t)


Xa, Ya, Za = np.eye(3)
fwd = np.array([0, -1.0, 0])
p, t = torus(ring_at + [0, -0.002, -0.004], Xa, Za, (0.0065, 0.0065), 0.0011)
add("metal", p, t, tagw(p))
oval = [(0.0105 * np.cos(a), 0.0145 * np.sin(a)) for a in np.linspace(0, 2 * np.pi, 28, endpoint=False)]
tilt = np.array([0.93, -0.36, 0.0])
p, t = plate(ring_at + [-0.004, -0.003, -0.0235], tilt, Za, oval, 0.0007)
add("metal", p, t, tagw(p))
house = [(-0.0105, -0.013), (0.0105, -0.013), (0.0125, 0.002), (0.0075, 0.0105), (0.0, 0.0135), (-0.0075, 0.0105), (-0.0125, 0.002)]
p, t = plate(ring_at + [0.006, -0.0055, -0.0235], np.array([0.97, 0.24, 0]), Za, house, 0.0008)
add("green", p, t, tagw(p))
dot = [(0.0065 * np.cos(a), 0.0065 * np.sin(a)) for a in np.linspace(0, 2 * np.pi, 16, endpoint=False)]
p, t = plate(ring_at + [0.013, -0.001, -0.014], np.array([0.80, 0.60, 0]), Za, dot, 0.0012)
add("yellow", p, t, tagw(p))


def on_band(a, off):
    i = a / (2 * np.pi) * N % N
    i0, k = int(i), i % 1
    q = rings[2][i0] * (1 - k) + rings[2][(i0 + 1) % N] * k
    out = q - c0
    out /= np.linalg.norm(out)
    return q + out * off, np.cross(axis, out), out


front = ang[low]
turn = -1 if np.cos(front + 0.5) * 1 > np.cos(front - 0.5) else 1  # toward his right
for i in range(9):  # punched holes with metal lips, and the buckle on his right
    p0, along, out = on_band(front + turn * (0.62 + 0.16 * i), 0.0002)
    if i in (4, 5):
        continue
    p, t = plate(p0, along, axis, [(0.0016 * np.cos(a), 0.0016 * np.sin(a)) for a in np.linspace(0, 2 * np.pi, 10, endpoint=False)], 0.0003)
    add("dark", p, t, from_skin(p))
p0, along, out = on_band(front + turn * 1.33, 0.0012)
p, t = torus(p0, along, axis, (0.0115, 0.0135), 0.0015, 28, 8, 1.0)
add("metal", p, t, from_skin(p))
p, t = plate(p0 + out * 0.001 - along * turn * 0.001, along, axis, [(-0.0125, -0.0011), (0.0125, -0.0011), (0.0125, 0.0011), (-0.0125, 0.0011)], 0.0009)
add("metal", p, t, from_skin(p))

# ------------------------------------------------------------------ 5. which way the hair lies
flow = np.where((y < -0.335)[:, None] & (z > 0.68)[:, None], co - np.array([0, -0.50, 0.785]), 0)
neckish = (y < -0.17) & (z > 0.56) & ~((y < -0.335) & (z > 0.68))
flow[neckish] = [0, 0.62, -0.78]
trunk = (flow == 0).all(1)
flow[trunk] = np.stack([0 * z, np.interp(z, [0.1, 0.30, 0.45, 0.6], [0.05, 0.35, 0.8, 1.0]), np.interp(z, [0.1, 0.30, 0.45, 0.6], [-1, -0.8, -0.5, -0.12])], 1)[trunk]
flow[(z > 0.86) & (ax > 0.045)] = [0, 0.25, 1.0]
flow /= np.linalg.norm(flow, axis=1, keepdims=True) + 1e-9
for _ in range(25):
    flow = M.spread(e, flow, len(co))
flow -= (flow * n).sum(1, keepdims=True) * n
flow /= np.linalg.norm(flow, axis=1, keepdims=True) + 1e-9

# ------------------------------------------------------------------ 6. shade in the folds, seen from every point
bvh = BVHTree.FromPolygons([tuple(p) for p in co], tri.tolist())
rng = np.random.default_rng(3)
k = 24 if FAST else 64
dirs = rng.normal(size=(k, 3))
dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
ao = np.zeros(len(co))
for i in range(len(co)):
    d = dirs * np.sign(dirs @ n[i])[:, None]
    ws, o = np.abs(dirs @ n[i]), Vector(co[i] + n[i] * 0.0012)
    ao[i] = sum(wj for dj, wj in zip(d, ws) if bvh.ray_cast(o, Vector(dj), 0.09)[0] is None) / max(ws.sum(), 1e-9)
for _ in range(2):
    ao += 0.5 * (M.spread(e, ao[:, None], len(co))[:, 0] - ao)

# ------------------------------------------------------------------ 7. a flat map of the skin: the face gets half of the picture
skin = mesh_of(co, tri, "skin")
mid = co[tri].mean(1)
face = (mid[:, 1] < -0.315) & (mid[:, 2] > 0.69)
skin.data.uv_layers.new(name="UVMap")
pick(skin)


def flat_map(op):
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_mode(type="FACE")
    op()
    bpy.ops.object.mode_set(mode="OBJECT")
    raw = np.empty(len(tri) * 6)
    skin.data.uv_layers[0].data.foreach_get("uv", raw)
    return raw.reshape(-1, 3, 2)


def first():
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.25, island_margin=0.0, area_weight=0.6)


raw = flat_map(first)
# the charts it found, with every scrap given to the neighbor it shares the longest border with
edge = {}
for f, t in enumerate(tri):
    for k in range(3):
        a, b = int(t[k]), int(t[(k + 1) % 3])
        ua, ub = raw[f][k], raw[f][(k + 1) % 3]
        edge.setdefault((min(a, b), max(a, b)), []).append((f, (ua, ub) if a < b else (ub, ua)))
root_of = np.arange(len(tri))


def root(i):
    while root_of[i] != i:
        root_of[i] = root_of[root_of[i]]
        i = root_of[i]
    return i


for v in edge.values():
    if len(v) == 2 and face[v[0][0]] == face[v[1][0]] and np.allclose(v[0][1][0], v[1][1][0], atol=1e-6) and np.allclose(v[0][1][1], v[1][1][1], atol=1e-6):
        root_of[root(v[0][0])] = root(v[1][0])
chart = np.array([root(i) for i in range(len(tri))])
areas = np.linalg.norm(np.cross(co[tri[:, 1]] - co[tri[:, 0]], co[tri[:, 2]] - co[tri[:, 0]]), axis=1) / 2
while True:
    ids, inv = np.unique(chart, return_inverse=True)
    size = np.bincount(inv, areas)
    small = {ids[i] for i in range(len(ids)) if size[i] < (0.00035 if face[ids[i]] else 0.0012)}
    border = {}
    for (a, b), v in edge.items():
        if len(v) == 2 and chart[v[0][0]] != chart[v[1][0]] and face[v[0][0]] == face[v[1][0]]:
            l = np.linalg.norm(co[a] - co[b])
            for p, q in ((0, 1), (1, 0)):
                c1, c2 = chart[v[p][0]], chart[v[q][0]]
                if c1 in small:
                    border.setdefault(c1, {}).setdefault(c2, 0)
                    border[c1][c2] += l
    if not border:
        break
    c1 = min(border, key=lambda c: size[np.searchsorted(ids, c)])
    chart[chart == c1] = max(border[c1], key=border[c1].get)
print("CHARTS face", len(np.unique(chart[face])), "body", len(np.unique(chart[~face])))
for ed in skin.data.edges:
    v = edge.get((min(ed.vertices), max(ed.vertices)), [])
    ed.use_seam = bool(len(v) != 2 or chart[v[0][0]] != chart[v[1][0]])
UV = np.zeros((len(tri), 3, 2))


def second():
    bpy.ops.uv.unwrap(method="ANGLE_BASED", fill_holes=True, margin=0.0)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.minimize_stretch(iterations=60)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, margin_method="FRACTION", margin=0.0035, shape_method="CONCAVE", scale=True)


seam = {tuple(sorted(ed.vertices)) for ed in skin.data.edges if ed.use_seam}
for which, box in ((face, 0.0), (~face, 0.5)):  # each half is packed as a mesh of its own
    half = mesh_of(co, tri[which], "half")
    half.data.uv_layers.new(name="UVMap")
    for ed in half.data.edges:
        ed.use_seam = tuple(sorted(ed.vertices)) in seam
    pick(half)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_mode(type="FACE")
    bpy.ops.mesh.select_all(action="SELECT")
    second()
    bpy.ops.object.mode_set(mode="OBJECT")
    q = np.empty(int(which.sum()) * 6)
    half.data.uv_layers[0].data.foreach_get("uv", q)
    q = q.reshape(-1, 3, 2)
    lo, hi = q.reshape(-1, 2).min(0), q.reshape(-1, 2).max(0)
    q = (q - lo) / (hi - lo).max()
    UV[which] = np.stack([q[..., 0] * 0.99 + 0.005, box + 0.004 + q[..., 1] * 0.492], -1)
a3 = lambda p: np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1).sum() / 2
a2 = lambda p: np.abs((p[:, 1, 0] - p[:, 0, 0]) * (p[:, 2, 1] - p[:, 0, 1]) - (p[:, 1, 1] - p[:, 0, 1]) * (p[:, 2, 0] - p[:, 0, 0])).sum() / 2
for nm, which in (("face", face), ("body", ~face)):
    print("UV", nm, "texels per mm", round(float(np.sqrt(a2(UV[which]) * SIZE ** 2 / (a3(co[tri[which]]) * 1e6))), 2))

# ------------------------------------------------------------------ 8. paint every texel from its place on the body
hol = M.hollow(co, tri)
own = np.full((SIZE, SIZE), -1)
bary = np.zeros((SIZE, SIZE, 3), np.float32)
for f, t in enumerate(UV * SIZE):
    x0, y0 = np.floor(t.min(0) - 1).astype(int)
    x1, y1 = np.ceil(t.max(0) + 1).astype(int)
    x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, SIZE), min(y1, SIZE)
    X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
    d = (t[1, 0] - t[0, 0]) * (t[2, 1] - t[0, 1]) - (t[1, 1] - t[0, 1]) * (t[2, 0] - t[0, 0])
    if abs(d) < 1e-9:
        continue
    b1 = ((X - t[0, 0]) * (t[2, 1] - t[0, 1]) - (Y - t[0, 1]) * (t[2, 0] - t[0, 0])) / d
    b2 = ((t[1, 0] - t[0, 0]) * (Y - t[0, 1]) - (t[1, 1] - t[0, 1]) * (X - t[0, 0])) / d
    b0 = 1 - b1 - b2
    ok = (b0 >= -1e-4) & (b1 >= -1e-4) & (b2 >= -1e-4)
    own[y0:y1, x0:x1][ok] = f
    bary[y0:y1, x0:x1][ok] = np.stack([b0, b1, b2], -1)[ok]
filled = own >= 0
F, B = own[filled], bary[filled].astype(float)
B = np.clip(B, 0, 1)
B /= B.sum(1, keepdims=True)
blend = lambda v: (v[tri[F]] * B[..., None]).sum(1) if v.ndim > 1 else (v[tri[F]] * B).sum(1)
P, Nn, Fl = blend(co), blend(n), blend(flow)
Nn /= np.linalg.norm(Nn, axis=1, keepdims=True)
Fl /= np.linalg.norm(Fl, axis=1, keepdims=True) + 1e-9
hairs = np.zeros(len(P))
steps = 5 if FAST else 11
for s in np.linspace(-0.0032, 0.0032, steps):
    hairs += C.noise(P + Fl * s, 1500, 31) + 0.6 * C.noise(P + Fl * s, 760, 37)
hairs = np.clip(0.5 + hairs / hairs.std() * 0.19, 0, 1)
col, mask = C.paint(P, Nn, EYES, blend(hol), hairs)
AO = blend(ao)
AO = np.clip(0.18 + 0.98 * AO, 0, 1)
fur = 0.46 - 0.20 * ss(-0.36, -0.42, P[:, 1]) * ss(0.68, 0.70, P[:, 2]) - 0.14 * mask["ear"] - 0.18 * ss(0.20, 0.08, P[:, 2])
fur = np.clip(fur, 0.12, 1) * (1 - np.clip(mask["bare"] * 1.4, 0, 1)) * ss(0.004, 0.012, P[:, 2])
for v in EYES.values():
    fur *= ss(S.EYE_R + 0.004, S.EYE_R + 0.012, np.linalg.norm(P - v["c"], axis=1))
col = col * (1 + 0.42 * (hairs - 0.5) * (1 - mask["bare"]))[:, None]
srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 1e-9, 1) ** (1 / 2.4) - 0.055)


def picture(name, values):
    im = np.zeros((SIZE, SIZE, 3))
    im[filled] = values
    have = filled.copy()
    for _ in range(12):  # bleed over the seams
        acc, cnt = np.zeros_like(im), np.zeros((SIZE, SIZE))
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            acc += np.roll(im * have[..., None], (dy, dx), (0, 1))
            cnt += np.roll(have, (dy, dx), (0, 1))
        new_ = ~have & (cnt > 0)
        im[new_] = acc[new_] / cnt[new_][:, None]
        have |= new_
    im[~have] = im[filled].mean(0)
    img = bpy.data.images.new(name, SIZE, SIZE, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.concatenate([im, np.ones((SIZE, SIZE, 1))], -1).astype(np.float32).ravel())
    img.filepath_raw = str(ROOT / f"tmp/dog/{name}.png")
    img.file_format = "PNG"
    img.save()


picture("cuervo", srgb(np.clip(col, 0, 1)))
picture("cuervo_aux", np.stack([AO, hairs, fur], 1))

# ------------------------------------------------------------------ 9. one mesh, one set of bones, out to the game
mats = ["coat"] + sorted({p[0] for p in parts})
allco, alltri, allmat, allw = [co], [tri], [np.zeros(len(tri), int)], [W]
base = len(co)
for nm, p, t, wt, _ in parts:
    allco.append(p)
    alltri.append(t + base)
    allmat.append(np.full(len(t), mats.index(nm)))
    if isinstance(wt, dict):
        ww = np.zeros((len(p), len(NAMES)))
        for b, v in wt.items():
            ww[:, IX[b]] = v
        wt = ww
    allw.append(wt)
    base += len(p)
P, T, G, WW = np.concatenate(allco), np.concatenate(alltri), np.concatenate(allmat), np.concatenate(allw)
order = np.argsort(-WW, axis=1)[:, :4]
top = np.take_along_axis(WW, order, 1)
top[top < 0.004] = 0
top /= top.sum(1, keepdims=True)
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
arm = bpy.data.armatures.new("cuervo")
rig = bpy.data.objects.new("cuervo", arm)
bpy.context.scene.collection.objects.link(rig)
pick(rig)
bpy.ops.object.mode_set(mode="EDIT")
for b in NAMES:
    eb = arm.edit_bones.new(b)
    eb.head = J[b][1]
    eb.tail = Vector(J[b][1]) + Vector((0, 0, 0.02))
    eb.roll = 0
    if J[b][0]:
        eb.parent = arm.edit_bones[J[b][0]]
bpy.ops.object.mode_set(mode="OBJECT")
dog = mesh_of(P, T, "dog")
for m in mats:
    dog.data.materials.append(bpy.data.materials.new(m))
dog.data.polygons.foreach_set("material_index", G)
dog.data.shade_smooth()
flat = np.isin(G, [mats.index(m) for m in ("metal", "green", "yellow", "dark")])
uv = dog.data.uv_layers.new(name="UVMap")
allUV = np.zeros((len(T), 3, 2))
allUV[:len(tri)] = UV
allUV[len(tri):] = np.concatenate([u[t] for _, _, t, _, u in parts])
uv.data.foreach_set("uv", allUV.ravel())
fa = dog.data.attributes.new("_FLOW", "FLOAT_VECTOR", "POINT")
allflow = np.zeros((len(P), 3))
allflow[:, 1] = 1
allflow[:len(co)] = flow
gflow = np.stack([allflow[:, 0], allflow[:, 2], -allflow[:, 1]], 1)  # attributes are not turned by the exporter
fa.data.foreach_set("vector", gflow.astype(np.float32).ravel())
# the lips are cut, but their shading is not
nv = np.zeros((len(P), 3))
nv[:] = M.normals(P, T)
nv[:len(co)] = n
join = M.normals(np.where(np.arange(len(P))[:, None] >= 0, P, P), T)
for v, t in twin.items():
    s = n[v] + n[t]
dog.data.normals_split_custom_set_from_vertices([tuple(v) for v in nv])
for i, b in enumerate(NAMES):
    g = dog.vertex_groups.new(name=b)
    hit = order == i
    vi, ci = np.nonzero(hit & (top > 0))
    for v, c in zip(vi, ci):
        g.add([int(v)], float(top[v, c]), "REPLACE")
dog.parent = rig
md = dog.modifiers.new("rig", "ARMATURE")
md.object = rig
rig["eyes"] = [float(v) for k in "LR" for key in ("g", "out", "up") for v in (EYES[k][key][0], EYES[k][key][2], -EYES[k][key][1])]
rig["eyeR"] = S.EYE_R
bpy.ops.export_scene.gltf(filepath=str(ROOT / "tmp/dog/cuervo_raw.glb"), export_format="GLB", export_yup=True, export_attributes=True, export_animations=False, export_materials="EXPORT",
                          export_image_format="NONE", export_normals=True, export_tangents=False, export_def_bones=False, export_extras=True)
np.savez(ROOT / "tmp/dog/rigged.npz", co=P, tri=T, mat=G, mats=np.array(mats), w=top, i=order, names=np.array(NAMES), joints=np.array([J[b][1] for b in NAMES]), uv=allUV)
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "tmp/dog/cuervo.blend"))
np.save(ROOT / "tmp/dog/parents.npy", {b: J[b][0] for b in NAMES})
print("DONE verts", len(P), "tris", len(T), "bones", len(NAMES), mats)
