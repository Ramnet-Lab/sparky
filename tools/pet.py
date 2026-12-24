"""Builds one animal for the game from a config: sculpt, mouth, rig, painted coat. Runs inside Blender.
Writes tmp/pets/<name>/raw.glb, color.png, aux.png, rigged.npz, budget.json and pet.blend; then
node tools/pack_pet.mjs <name> && python3 tools/pack_pet_textures.py <name>. Pass "-- fast" for a half-size rough run.
Axes: +x the animal's left, -y forward, +z up. In the game that is +x, +z, +y, and every bone rests unturned. No collar here:
the game lays it on at run time from <name>_neck.bin.

build(name, how): how is a SimpleNamespace.
  shape()          -> (co, tri), the uncut sculpt
  eyes()           -> {"L"/"R": dict(c, g, out, up)}, asked after shape() (fitted balls or measured)
  eye_r            eyeball radius; eye_hide: skin within eye_r + eye_hide in front of the ball is cut away
  keep(co)         0..1 per point, how much the thinning leaves alone; thin: decimate ratio
  joints           {name: (head, tail or None, parent)}, or a function of the sculpt's points returning that; eye/lid heads may be None (taken from eyes()). Bones with a tail
                   carry heat weights (jaw and tongue excepted). Any number of tail1..tailN.
  mouth            None (no cut) or dict:
                     stops   points along the lip from the right corner (-x) over the front to the left one
                     depth   how far over the skin the lower jaw reaches
                     inner(L) -> where the two sheets of the inside meet, one point per lip point
                     bow     (palate rise, floor drop); half: half width of the mouth; inset: lip thickness
                     jaw(co) -> 0..1, where the jaw may move skin at all
  teeth            [(center, radii, point (0, 1 or -1), bone)]
  tongue           None or dict(root, length, z, rise, half, thick, groove, groove_w): y from root forward
  weights(m)       hand-made weights over the heat: m.co, tri, x, y, z, W, IX, take(bone, amount), JAWW, below, eyes, joints, blur(v, rounds)
  voxel            remesh voxel of the ten-times shell the heat solver runs on
  flow(co)         -> (n, 3) which way the hair lies, before smoothing
  paint(P, N, eyes, hollow, hairs) -> (linear colors, masks with "bare")
  fur(P, masks)    -> hair length 0..1 before bare skin and eyes are cleared
  grain            (noise frequency 1, noise frequency 2) of the hair pattern
  size             texture size; face(mid) -> which triangles are face; face_share: height of the picture they get
  near, skin       triangle budgets: the light mesh for phones, and the one hands and rays touch
"""
import heapq
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).parent))
import cuervo_coat as C
import cuervo_mesh as M

ss = M.ss
FAST = "fast" in sys.argv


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


def grid(rows, cols, wrap=False):
    t = []
    for r in range(rows - 1):
        for c in range(cols if wrap else cols - 1):
            a, b, d, f = r * cols + c, r * cols + (c + 1) % cols, (r + 1) * cols + c, (r + 1) * cols + (c + 1) % cols
            t += [(a, d, b), (b, d, f)]
    return np.array(t)


def egg(c, r, seg=10, ring=7, point=0):
    """An ellipsoid; point draws its top out to a tooth."""
    th, ph = np.meshgrid(np.linspace(0, np.pi, ring), np.linspace(0, 2 * np.pi, seg, endpoint=False), indexing="ij")
    q = np.stack([np.sin(th) * np.cos(ph), np.sin(th) * np.sin(ph), np.cos(th)], -1).reshape(-1, 3)
    if point:
        k = np.clip(q[:, 2] * point, 0, 1)
        q[:, :2] *= (1 - 0.62 * k)[:, None]
    return np.asarray(c) + q * r, grid(ring, seg, True)


def cut_mouth(co, tri, mouth):
    """Splits the skin along the lip. Returns the new skin, the lip, each lip point's twin on the jaw, and what hangs below."""
    hol = M.hollow(co, tri)
    stops = [M.closest(co, p) for p in mouth["stops"]]
    lip = M.path(co, tri, stops, 1 / (1 + 0.05 * np.clip(hol, 0, 400)))
    line = []
    for v in lip:  # a walk out to a stop and back again is cut off, so each point's neighbors on the line are its neighbors on the skin
        if v in line:
            del line[line.index(v) + 1:]
        else:
            line.append(v)
    lip = line
    ends = [set() for _ in co]
    for a, b in M.edges(tri):
        ends[a].add(int(b))
        ends[b].add(int(a))
    print("LIP repeats or gaps", sum(int(b) not in ends[a] for a, b in zip(lip[:-1], lip[1:])), "shortcuts", sum(int(b) in ends[a] for i, a in enumerate(lip) for b in lip[i + 2:]))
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
            # walking right to left as it sees it, the jaw is on one hand and the lip on the other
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
        lower[v] = (len(co) + len(new), side)
        new.append(co[v])
    jaw = 0  # by the winding: with the stops running from its right to its left, side 0 is under the lip (heights lie in a turned-in crease)
    for v, (twin, side) in lower.items():
        for f, s in side.items():
            if s == jaw:
                tri2[f][tri[f] == v] = twin
    tri = tri2
    co = np.concatenate([co, np.array(new)])
    twin = {v: t for v, (t, _) in lower.items()}
    print("LIP", len(lip), "points")
    up_from = reach(co, tri, lip)
    dn_from = reach(co, tri, list(twin.values()))
    below = ss(-0.006, 0.010, up_from - dn_from) * (dn_from < mouth["depth"])
    for v, t in twin.items():
        below[v], below[t] = 0, 1
    return co, tri, lip, twin, below


def build(name, how):
    out = ROOT / "tmp/pets" / name
    out.mkdir(parents=True, exist_ok=True)
    size = how.size // 2 if FAST else how.size
    # -------------------------------------------------------------- 1. the sculpt, thinned where nothing happens
    bpy.ops.wm.read_factory_settings(use_empty=True)
    fine, ftri = how.shape()
    EYES, EYE_R = how.eyes(), how.eye_r
    J = dict(how.joints(fine) if callable(how.joints) else how.joints)  # may be measured off the sculpt
    NAMES = list(J)
    IX = {n: i for i, n in enumerate(NAMES)}
    ob = mesh_of(fine, ftri)
    keep = ob.vertex_groups.new(name="keep")
    for i, v in enumerate(np.clip(how.keep(fine), 0, 1)):
        keep.add([i], float(1 - v), "REPLACE")
    dec = ob.modifiers.new("d", "DECIMATE")
    dec.ratio, dec.vertex_group, dec.vertex_group_factor = how.thin, "keep", 1.0
    pick(ob)
    bpy.ops.object.modifier_apply(modifier="d")
    co, tri = arrays(ob.data)
    print("THIN", len(co), len(tri))

    # -------------------------------------------------------------- 2. openings: eyes and mouth
    drop = np.zeros(len(tri), bool)
    for v in EYES.values():
        q = co - v["c"]
        hidden = (np.linalg.norm(q, axis=1) < EYE_R + how.eye_hide) & (q @ v["g"] > 0)
        drop |= hidden[tri].all(1)
    tri = tri[~drop]
    mouth = how.mouth
    if mouth:
        co, tri, lip, twin, below = cut_mouth(co, tri, mouth)
    else:
        lip, twin, below = [], {}, np.zeros(len(co))
    e = M.edges(tri)
    JAWW = below * mouth["jaw"](co) if mouth else np.zeros(len(co))
    if mouth:
        hard = np.zeros(len(co))
        hard[lip] = hard[list(twin.values())] = 1
        hard[[lip[0], lip[-1]]] = 0
        for _ in range(14):
            JAWW += 0.5 * (1 - hard) * (M.spread(e, JAWW[:, None], len(co))[:, 0] - JAWW)
    n = M.normals(co, tri)

    parts = []  # (name, co, tri, {bone: weights}, uv)

    def add(nm, p, t, weights, uv=None):
        parts.append((nm, np.asarray(p, float), np.asarray(t, int), weights, np.zeros((len(p), 2)) if uv is None else uv))

    # the inside of the mouth: a palate that stays with the head and a floor that goes with the jaw
    if mouth:
        L = co[lip]
        R = 9
        for up in (True, False):
            rows, share = [], []
            for r in range(R + 1):
                k = r / R
                goal = mouth["inner"](L)
                inn = n[lip] if up else n[[twin.get(v, v) for v in lip]]
                p = L + (goal - L) * (k ** 1.15)
                p -= inn * mouth["inset"] * np.sin(min(1, k * 3) * np.pi / 2) * (1 - k)
                bow = np.sin(np.pi * min(1, k * 1.05)) * np.clip(1 - (np.abs(L[:, 0]) / mouth["half"]) ** 2, 0.1, 1)
                p[:, 2] += bow * mouth["bow"][0 if up else 1] * ss(0, 7, np.minimum(np.arange(len(L)), np.arange(len(L))[::-1]))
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

    for c, r, point, bone in how.teeth:
        p, t = egg(c, r, point=point)
        add("teeth", p, t, {bone: np.ones(len(p))})

    # tongue: a soft flat strap with a groove, three joints long
    if how.tongue:
        g = how.tongue
        sec, seg = 13, 12
        rows, tw = [], []
        for i in range(sec):
            k = i / (sec - 1)
            y, z = g["root"] - g["length"] * k, g["z"] + g["rise"] * k
            half = g["half"] * np.sqrt(max(1 - max(0, (k - 0.62) / 0.40) ** 2, 0.004)) * (0.8 + 0.2 * k)
            a = np.linspace(0, 2 * np.pi, seg, endpoint=False)
            thick = g["thick"] * np.sqrt(max(1 - max(0, (k - 0.8) / 0.21) ** 2, 0.02))
            zz = z + thick * np.sin(a) - g["groove"] * np.exp(-(np.cos(a) * half / g["groove_w"]) ** 2) * (np.sin(a) > 0) * (thick / g["thick"])
            rows.append(np.c_[half * np.cos(a), np.full(seg, y), zz])
            tw += [k] * seg
        tw = np.array(tw)
        t1, t2 = ss(0.22, 0.52, tw), ss(0.55, 0.85, tw)
        add("tongue", np.concatenate(rows), np.concatenate([grid(sec, seg, True), [(0, i, i + 1) for i in range(1, seg - 1)], [((sec - 1) * seg, (sec - 1) * seg + i + 1, (sec - 1) * seg + i) for i in range(1, seg - 1)]]),
            {"tongue1": 1 - t1, "tongue2": t1 * (1 - t2), "tongue3": t1 * t2}, np.c_[np.tile(np.linspace(0, 1, seg), sec), tw])

    # eyes: balls with a clear bulge in front
    for k, v in EYES.items():
        for nm in (f"eye{k}", f"lidU{k}", f"lidD{k}"):
            J[nm] = (tuple(v["c"]), None, J[nm][2])
        m, s2 = 22, 32
        th, ph = np.meshgrid(np.linspace(0, np.pi * 0.62, m), np.linspace(0, 2 * np.pi, s2, endpoint=False), indexing="ij")
        r = EYE_R * (1 + 0.035 * ss(0.95, 0.55, th))
        p = v["c"] + (r * np.sin(th) * np.cos(ph))[..., None] * v["out"] + (r * np.sin(th) * np.sin(ph))[..., None] * v["up"] + (r * np.cos(th))[..., None] * v["g"]
        p = p.reshape(-1, 3)
        t = grid(m, s2, True)
        if np.cross(p[t[200][1]] - p[t[200][0]], p[t[200][2]] - p[t[200][0]]) @ (p[t[200][0]] - v["c"]) < 0:
            t = t[:, ::-1]
        add("eye", p, t, {f"eye{k}": np.ones(len(p))})

    # -------------------------------------------------------------- 3. weights: heat along real bones, then the face by hand
    arm = bpy.data.armatures.new("a")
    heat = bpy.data.objects.new("a", arm)
    bpy.context.scene.collection.objects.link(heat)
    pick(heat)
    bpy.ops.object.mode_set(mode="EDIT")
    for b in NAMES:
        if J[b][1] is not None and not b.startswith(("tongue", "jaw")):
            eb = arm.edit_bones.new(b)
            eb.head, eb.tail = J[b][0], J[b][1]
    bpy.ops.object.mode_set(mode="OBJECT")
    shell = mesh_of(fine * 10, ftri, "shell")  # the uncut sculpt, ten times its size: the heat solver fails on small meshes
    rm = shell.modifiers.new("r", "REMESH")  # and one closed skin
    rm.mode, rm.voxel_size = "VOXEL", how.voxel
    pick(shell)
    bpy.ops.object.modifier_apply(modifier="r")
    heat.scale = (10, 10, 10)
    pick(heat)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    sculpt_co, sculpt_tri = fine, ftri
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

    W = np.zeros((len(co), len(NAMES)))
    for i, q in enumerate(co):
        hit, _, f, _ = bvh_f.find_nearest(Vector(q))
        t = ftri[f]
        d = 1 / (np.linalg.norm(fine[t] - np.array(hit), axis=1) + 1e-6)
        W[i] = (Wf[t] * (d / d.sum())[:, None]).sum(0)
    W /= W.sum(1, keepdims=True)

    def take(bone, amount):
        amount = np.clip(amount, 0, 1)
        W[:] *= (1 - amount)[:, None]
        W[:, IX[bone]] += amount

    def blur(v, rounds):
        v = np.array(v, float)
        for _ in range(rounds):
            v += 0.5 * (M.spread(e, v[:, None], len(co))[:, 0] - v)
        return v

    x, y, z = co.T
    how.weights(SimpleNamespace(co=co, tri=tri, x=x, y=y, z=z, W=W, IX=IX, take=take, blur=blur, JAWW=JAWW, below=below, eyes=EYES, joints=J))

    # -------------------------------------------------------------- 5. which way the hair lies
    flow = how.flow(co)
    flow /= np.linalg.norm(flow, axis=1, keepdims=True) + 1e-9
    for _ in range(25):
        flow = M.spread(e, flow, len(co))
    flow -= (flow * n).sum(1, keepdims=True) * n
    flow /= np.linalg.norm(flow, axis=1, keepdims=True) + 1e-9

    # -------------------------------------------------------------- 6. shade in the folds, seen from every point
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

    # -------------------------------------------------------------- 7. a flat map of the skin: the face gets its own share of the picture
    skin = mesh_of(co, tri, "skin")
    face = how.face(co[tri].mean(1))
    skin.data.uv_layers.new(name="UVMap")
    pick(skin)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_mode(type="FACE")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.25, island_margin=0.0, area_weight=0.6)
    bpy.ops.object.mode_set(mode="OBJECT")
    raw = np.empty(len(tri) * 6)
    skin.data.uv_layers[0].data.foreach_get("uv", raw)
    raw = raw.reshape(-1, 3, 2)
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
        total = np.bincount(inv, areas)
        small = {ids[i] for i in range(len(ids)) if total[i] < (0.00035 if face[ids[i]] else 0.0012)}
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
        c1 = min(border, key=lambda c: total[np.searchsorted(ids, c)])
        chart[chart == c1] = max(border[c1], key=border[c1].get)
    print("CHARTS face", len(np.unique(chart[face])), "body", len(np.unique(chart[~face])))
    for ed in skin.data.edges:
        v = edge.get((min(ed.vertices), max(ed.vertices)), [])
        ed.use_seam = bool(len(v) != 2 or chart[v[0][0]] != chart[v[1][0]])
    UV = np.zeros((len(tri), 3, 2))
    seam = {tuple(sorted(ed.vertices)) for ed in skin.data.edges if ed.use_seam}
    share = how.face_share
    for which, box, tall in ((face, 0.0, share), (~face, share, 1 - share)):  # each part is packed as a mesh of its own
        half = mesh_of(co, tri[which], "half")
        half.data.uv_layers.new(name="UVMap")
        for ed in half.data.edges:
            ed.use_seam = tuple(sorted(ed.vertices)) in seam
        pick(half)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_mode(type="FACE")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.unwrap(method="ANGLE_BASED", fill_holes=True, margin=0.0)
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.minimize_stretch(iterations=60)
        bpy.ops.uv.average_islands_scale()
        bpy.ops.uv.pack_islands(rotate=True, margin_method="FRACTION", margin=0.0035, shape_method="CONCAVE", scale=True)
        bpy.ops.object.mode_set(mode="OBJECT")
        q = np.empty(int(which.sum()) * 6)
        half.data.uv_layers[0].data.foreach_get("uv", q)
        q = q.reshape(-1, 3, 2)
        lo, hi = q.reshape(-1, 2).min(0), q.reshape(-1, 2).max(0)
        q = (q - lo) / (hi - lo).max()
        UV[which] = np.stack([q[..., 0] * 0.99 + 0.005, box + 0.004 + q[..., 1] * (tall - 0.008)], -1)
    a3 = lambda p: np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1).sum() / 2
    a2 = lambda p: np.abs((p[:, 1, 0] - p[:, 0, 0]) * (p[:, 2, 1] - p[:, 0, 1]) - (p[:, 1, 1] - p[:, 0, 1]) * (p[:, 2, 0] - p[:, 0, 0])).sum() / 2
    for nm, which in (("face", face), ("body", ~face)):
        print("UV", nm, "texels per mm", round(float(np.sqrt(a2(UV[which]) * size ** 2 / (a3(co[tri[which]]) * 1e6))), 2))

    # -------------------------------------------------------------- 8. paint every texel from its place on the body
    hol = M.hollow(co, tri)
    own = np.full((size, size), -1)
    bary = np.zeros((size, size, 3), np.float32)
    for f, t in enumerate(UV * size):
        x0, y0 = np.floor(t.min(0) - 1).astype(int)
        x1, y1 = np.ceil(t.max(0) + 1).astype(int)
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size), min(y1, size)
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
    for s in np.linspace(-0.0032, 0.0032, 5 if FAST else 11):
        hairs += C.noise(P + Fl * s, how.grain[0], 31) + 0.6 * C.noise(P + Fl * s, how.grain[1], 37)
    hairs = np.clip(0.5 + hairs / hairs.std() * 0.19, 0, 1)
    col, mask = how.paint(P, Nn, EYES, blend(hol), hairs)
    AO = np.clip(0.18 + 0.98 * blend(ao), 0, 1)
    fur = np.clip(how.fur(P, mask), 0.12, 1) * (1 - np.clip(mask["bare"] * 1.4, 0, 1)) * ss(0.004, 0.012, P[:, 2])
    for v in EYES.values():
        fur *= ss(EYE_R + 0.004, EYE_R + 0.012, np.linalg.norm(P - v["c"], axis=1))
    col = col * (1 + 0.42 * (hairs - 0.5) * (1 - mask["bare"]))[:, None]
    col = np.clip(col, 0, 1)
    col = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.clip(col, 1e-9, 1) ** (1 / 2.4) - 0.055)

    def picture(nm, values):
        im = np.zeros((size, size, 3))
        im[filled] = values
        have = filled.copy()
        for _ in range(12):  # bleed over the seams
            acc, cnt = np.zeros_like(im), np.zeros((size, size))
            for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                acc += np.roll(im * have[..., None], (dy, dx), (0, 1))
                cnt += np.roll(have, (dy, dx), (0, 1))
            new_ = ~have & (cnt > 0)
            im[new_] = acc[new_] / cnt[new_][:, None]
            have |= new_
        im[~have] = im[filled].mean(0)
        img = bpy.data.images.new(nm, size, size, alpha=False)
        img.colorspace_settings.name = "Non-Color"
        img.pixels.foreach_set(np.concatenate([im, np.ones((size, size, 1))], -1).astype(np.float32).ravel())
        img.filepath_raw = str(out / f"{nm}.png")
        img.file_format = "PNG"
        img.save()

    picture("color", col)
    picture("aux", np.stack([AO, hairs, fur], 1))

    # -------------------------------------------------------------- 9. one mesh, one set of bones, out to the game
    mats = ["coat"] + sorted({p[0] for p in parts})
    allco, alltri, allmat, allw = [co], [tri], [np.zeros(len(tri), int)], [W]
    base = len(co)
    for nm, p, t, wt, _ in parts:
        allco.append(p)
        alltri.append(t + base)
        allmat.append(np.full(len(t), mats.index(nm)))
        ww = np.zeros((len(p), len(NAMES)))
        for b, v in wt.items():
            ww[:, IX[b]] = v
        allw.append(ww)
        base += len(p)
    P, T, G, WW = np.concatenate(allco), np.concatenate(alltri), np.concatenate(allmat), np.concatenate(allw)
    order = np.argsort(-WW, axis=1)[:, :4]
    top = np.take_along_axis(WW, order, 1)
    top[top < 0.004] = 0
    top /= top.sum(1, keepdims=True)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    arm = bpy.data.armatures.new(name)
    rig = bpy.data.objects.new(name, arm)
    bpy.context.scene.collection.objects.link(rig)
    pick(rig)
    bpy.ops.object.mode_set(mode="EDIT")
    for b in NAMES:
        eb = arm.edit_bones.new(b)
        eb.head = J[b][0]
        eb.tail = Vector(J[b][0]) + Vector((0, 0, 0.02))
        eb.roll = 0
        if J[b][2]:
            eb.parent = arm.edit_bones[J[b][2]]
    bpy.ops.object.mode_set(mode="OBJECT")
    body = mesh_of(P, T, "body")
    for m in mats:
        body.data.materials.append(bpy.data.materials.new(m))
    body.data.polygons.foreach_set("material_index", G)
    body.data.shade_smooth()
    uv = body.data.uv_layers.new(name="UVMap")
    allUV = np.zeros((len(T), 3, 2))
    allUV[:len(tri)] = UV
    if parts:
        allUV[len(tri):] = np.concatenate([u[t] for _, _, t, _, u in parts])
    uv.data.foreach_set("uv", allUV.ravel())
    fa = body.data.attributes.new("_FLOW", "FLOAT_VECTOR", "POINT")
    allflow = np.zeros((len(P), 3))
    allflow[:, 1] = 1
    allflow[:len(co)] = flow
    gflow = np.stack([allflow[:, 0], allflow[:, 2], -allflow[:, 1]], 1)  # attributes are not turned by the exporter
    fa.data.foreach_set("vector", gflow.astype(np.float32).ravel())
    # the lips are cut, but their shading is not
    nv = M.normals(P, T)
    nv[:len(co)] = n
    body.data.normals_split_custom_set_from_vertices([tuple(v) for v in nv])
    for i, b in enumerate(NAMES):
        g = body.vertex_groups.new(name=b)
        vi, ci = np.nonzero((order == i) & (top > 0))
        for v, c in zip(vi, ci):
            g.add([int(v)], float(top[v, c]), "REPLACE")
    body.parent = rig
    md = body.modifiers.new("rig", "ARMATURE")
    md.object = rig
    rig["eyes"] = [float(v) for k in "LR" for key in ("g", "out", "up") for v in (EYES[k][key][0], EYES[k][key][2], -EYES[k][key][1])]
    rig["eyeR"] = EYE_R
    bpy.ops.export_scene.gltf(filepath=str(out / "raw.glb"), export_format="GLB", export_yup=True, export_attributes=True, export_animations=False, export_materials="EXPORT",
                              export_image_format="NONE", export_normals=True, export_tangents=False, export_def_bones=False, export_extras=True)
    np.savez(out / "rigged.npz", co=P, tri=T, mat=G, mats=np.array(mats), w=top, i=order, names=np.array(NAMES), parents=np.array([J[b][2] or "" for b in NAMES]),
             joints=np.array([J[b][0] for b in NAMES]), uv=allUV, flow=allflow)
    (out / "budget.json").write_text(json.dumps({"near": how.near, "skin": how.skin}))
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "pet.blend"), compress=True)
    print("DONE verts", len(P), "tris", len(T), "bones", len(NAMES), mats)
