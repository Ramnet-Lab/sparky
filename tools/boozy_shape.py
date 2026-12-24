"""Sculpts Boozy Bear from nothing: a toy Australian shepherd, black tricolor, long in the coat. +x is his left, -y is forward.
His own units: he is drawn at a boxer's size, so 0.55 of these is a meter on the ground (see src/dog/pets.js).
The form is a distance field of muscle and coat, turned into a skin; the lids are drawn over real balls afterward.
Run: blender -b --factory-startup --python tools/boozy_shape.py"""
import sys
from pathlib import Path

import bpy
import numpy as np
import openvdb

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).parent))
import cuervo_mesh as M
from cuervo_shape import turn

ss = M.ss
EYE_R = 0.0150
EYES = {}
IN = np.interp
LIPS = [(-0.388, 0.7625), (-0.400, 0.7580), (-0.430, 0.7540), (-0.460, 0.7550), (-0.484, 0.7600)]  # corner of his mouth to the front of it: (y, z)
STEP = 0.0024
LOW, HIGH = np.array([-0.175, -0.560, -0.012]), np.array([0.175, 0.500, 0.930])


def settle(p):
    """He stands lower than the boxer whose joints he borrows: shorter below the elbow and stifle, and everything over them let down."""
    p = np.array(p, float)
    p[..., 2] = IN(p[..., 2], [0, 0.05, 0.34, 1.34], [0, 0.05, 0.25, 1.25])
    return p


HEAD, BIG = np.array([0, -0.300, 0.690]), 1.17  # a small dog's head is large for him


class Field:
    """Boxes of the grid are touched only where a part reaches, so many small parts stay cheap."""

    def __init__(self):
        self.n = np.ceil((HIGH - LOW) / STEP).astype(int)
        self.d = np.full(self.n, 0.06, np.float32)
        self.big = 1.0

    def at(self, p):
        p = settle(p)
        return HEAD + (p - HEAD) * self.big

    def box(self, lo, hi, pad):
        a = np.clip(np.floor((np.asarray(lo) - pad - LOW) / STEP).astype(int), 0, self.n)
        b = np.clip(np.ceil((np.asarray(hi) + pad - LOW) / STEP).astype(int), 0, self.n)
        s = tuple(slice(i, j) for i, j in zip(a, b))
        ax = [np.float32(LOW[i] + STEP * np.arange(a[i], b[i])) for i in range(3)]
        return s, np.meshgrid(*ax, indexing="ij", sparse=True)

    def join(self, s, d, k):
        a = self.d[s]
        h = np.clip(0.5 + 0.5 * (a - d) / k, 0, 1)
        self.d[s] = a + (d - a) * h - k * h * (1 - h)

    def cut(self, s, d, k):
        a = self.d[s]
        h = np.clip(0.5 - 0.5 * (a + d) / k, 0, 1)
        self.d[s] = a + (-d - a) * h + k * h * (1 - h)

    def egg(self, c, r, k=0.03, tip=0.0, lean=0.0, cut=False, both=True):
        """An ellipsoid; tip turns it nose up about x, lean turns it about z toward its own side."""
        c, r, k = self.at(c), np.asarray(r, float) * self.big, k * self.big
        for m in (1, -1) if both and abs(c[0]) > 1e-6 else (1,):
            at, r = np.array([c[0] * m, c[1], c[2]]), np.asarray(r, float)
            R = np.full(3, r.max())
            s, (x, y, z) = self.box(at - R, at + R, k + 0.02)
            x, y, z = x - at[0], y - at[1], z - at[2]
            if tip:
                y, z = y * np.cos(tip) + z * np.sin(tip), -y * np.sin(tip) + z * np.cos(tip)
            if lean:
                w = lean * m
                x, y = x * np.cos(w) + y * np.sin(w), -x * np.sin(w) + y * np.cos(w)
            q0 = np.sqrt((x / r[0]) ** 2 + (y / r[1]) ** 2 + (z / r[2]) ** 2)
            q1 = np.sqrt((x / r[0] ** 2) ** 2 + (y / r[1] ** 2) ** 2 + (z / r[2] ** 2) ** 2)
            d = np.where(q0 < 0.08, -r.min(), q0 * (q0 - 1) / np.maximum(q1, 1e-6))
            (self.cut if cut else self.join)(s, d.astype(np.float32), k)

    def bone(self, a, b, ra, rb, k=0.02, flat=1.0, both=True):
        """A round limb between two points, thick ra at one end and rb at the other; flat under 1 makes it thinner across."""
        a, b, ra, rb, k = self.at(a), self.at(b), ra * self.big, rb * self.big, k * self.big
        for m in (1, -1) if both and abs(a[0]) + abs(b[0]) > 1e-6 else (1,):
            p, q = np.array([a[0] * m, a[1], a[2]]), np.array([b[0] * m, b[1], b[2]])
            R = max(ra, rb)
            s, (x, y, z) = self.box(np.minimum(p, q) - R, np.maximum(p, q) + R, k + 0.02)
            v = q - p
            t = np.clip(((x - p[0]) * v[0] + (y - p[1]) * v[1] + (z - p[2]) * v[2]) / (v @ v), 0, 1)
            d = np.sqrt(((x - p[0] - v[0] * t) / flat) ** 2 + (y - p[1] - v[1] * t) ** 2 + (z - p[2] - v[2] * t) ** 2) - (ra + (rb - ra) * t)
            self.join(s, d.astype(np.float32), k)

    def leaf(self, pts, thick, k=0.006):
        """A thin sheet with three corners."""
        a, b, c = (self.at(p) for p in pts)
        s, (x, y, z) = self.box(np.minimum(np.minimum(a, b), c), np.maximum(np.maximum(a, b), c), thick + k + 0.012)
        P = np.stack(np.broadcast_arrays(x, y, z), -1).astype(np.float32)
        n = np.cross(b - a, a - c)
        best = np.full(P.shape[:-1], 9.0, np.float32)
        inside = np.ones(P.shape[:-1], bool)
        for u, v in ((a, b), (b, c), (c, a)):
            e, w = v - u, P - u
            t = np.clip(w @ e / (e @ e), 0, 1)
            best = np.minimum(best, ((w - e * t[..., None]) ** 2).sum(-1))
            inside &= w @ np.cross(e, n) >= 0
        flat = ((P - a) @ n) ** 2 / (n @ n)
        self.join(s, np.sqrt(np.where(inside, flat, best)) - np.float32(thick), k)


def form():
    f = Field()
    # --- trunk: a deep narrow chest and a level back, with the coat lying over them
    f.egg((0, -0.060, 0.500), (0.112, 0.200, 0.140), 0.03)
    f.egg((0, 0.120, 0.495), (0.098, 0.210, 0.112), 0.05)
    f.egg((0, 0.275, 0.490), (0.106, 0.140, 0.122), 0.05)
    f.egg((0, 0.060, 0.415), (0.082, 0.260, 0.090), 0.06)  # the long hair under him
    f.egg((0, -0.205, 0.480), (0.096, 0.095, 0.150), 0.05)  # the apron on his chest
    f.egg((0, -0.250, 0.545), (0.070, 0.070, 0.120), 0.04)
    # --- neck, and the ruff standing round it
    f.bone((0, -0.150, 0.590), (0, -0.290, 0.760), 0.115, 0.076, 0.05)
    f.egg((0, -0.285, 0.650), (0.082, 0.078, 0.095), 0.04, tip=0.5)
    f.egg((0.056, -0.262, 0.705), (0.046, 0.052, 0.085), 0.035)
    f.big = BIG
    # --- head: a small rounded skull, a clear stop, a fine muzzle that tapers
    f.egg((0, -0.335, 0.813), (0.066, 0.076, 0.062), 0.025)
    f.egg((0.034, -0.352, 0.782), (0.038, 0.056, 0.040), 0.025)  # cheeks
    f.egg((0.030, -0.383, 0.832), (0.024, 0.024, 0.015), 0.014)  # brows
    f.bone((0, -0.392, 0.788), (0, -0.476, 0.7725), 0.0350, 0.0225, 0.022)
    f.egg((0.0130, -0.462, 0.7640), (0.0170, 0.030, 0.0165), 0.010)  # lips
    f.bone((0, -0.352, 0.757), (0, -0.454, 0.7480), 0.031, 0.0155, 0.012)  # the lower jaw
    f.egg((0, -0.4890, 0.7815), (0.0138, 0.0125, 0.0112), 0.004)  # the nose
    f.egg((0.0062, -0.5005, 0.7815), (0.0030, 0.0050, 0.0036), 0.002, lean=-0.4, cut=True)
    f.egg((0.0118, -0.4960, 0.7785), (0.0030, 0.0060, 0.0014), 0.002, cut=True)
    f.egg((0, -0.322, 0.704), (0.052, 0.062, 0.058), 0.035)  # the ruff comes right up under his jaw
    # --- ears: set high and wide, half standing. His left breaks over near the tip, his right falls further
    for s, up, tip in ((1, 0.006, (0.121, -0.354, 0.889)), (-1, -0.006, (0.122, -0.358, 0.858))):
        w = np.array([s, 1, 1])
        a, b, back = np.array((0.026, -0.330, 0.862)), np.array((0.069, -0.326, 0.826)), np.array((0.056, -0.292, 0.842))
        fo, wi = np.array((0.066, -0.318, 0.912 + up)), np.array((0.101, -0.304, 0.882 + up))
        for t, thick in (((a, b, fo), 0.0060), ((b, fo, wi), 0.0056), ((a, back, fo), 0.0060), ((back, fo, wi), 0.0056), ((fo, wi, np.array(tip)), 0.0048)):
            f.leaf([p * w for p in t], thick, 0.012)
    f.big = 1.0
    # --- forelegs, feathered down the back
    f.egg((0.066, -0.150, 0.455), (0.050, 0.085, 0.125), 0.035)
    f.bone((0.082, -0.180, 0.400), (0.084, -0.122, 0.318), 0.052, 0.042, 0.03)
    f.bone((0.084, -0.124, 0.318), (0.086, -0.150, 0.120), 0.040, 0.0255, 0.02)
    f.egg((0.084, -0.092, 0.250), (0.016, 0.030, 0.090), 0.025, tip=-0.12)
    f.bone((0.086, -0.150, 0.120), (0.088, -0.180, 0.040), 0.0255, 0.0245, 0.015)
    f.egg((0.089, -0.202, 0.027), (0.032, 0.046, 0.026), 0.014)
    for i, x in enumerate((-0.0215, -0.0075, 0.0075, 0.0215)):
        f.egg((0.089 + x, -0.229 - (0.008 if i in (1, 2) else 0), 0.0165), (0.0092, 0.020, 0.0150), 0.004)
    # --- hind legs in long breeches
    f.egg((0.070, 0.290, 0.410), (0.052, 0.098, 0.130), 0.04)
    f.bone((0.080, 0.262, 0.320), (0.082, 0.430, 0.185), 0.046, 0.026, 0.03)
    f.egg((0.062, 0.375, 0.360), (0.038, 0.050, 0.115), 0.035, tip=0.15)
    f.bone((0.082, 0.440, 0.172), (0.084, 0.394, 0.045), 0.0255, 0.0235, 0.015)
    f.egg((0.085, 0.366, 0.026), (0.030, 0.044, 0.025), 0.014)
    for i, x in enumerate((-0.0205, -0.0070, 0.0070, 0.0205)):
        f.egg((0.085 + x, 0.341 - (0.007 if i in (1, 2) else 0), 0.0160), (0.0088, 0.019, 0.0145), 0.004)
    f.egg((0, 0.395, 0.545), (0.036, 0.044, 0.034), 0.03)  # the stub of a tail in its tuft
    return f


def place(p):
    """A spot on the head as drawn above, where it really is."""
    return HEAD + (settle(p) - HEAD) * BIG


def skin(f):
    g = openvdb.FloatGrid(0.06)
    g.copyFromArray(np.clip(f.d, -0.06, 0.06), tolerance=0)
    pts, quads = g.convertToQuads(0.0)
    co = np.asarray(pts, float) * STEP + LOW
    tri = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]]).astype(int)
    n = np.cross(co[tri[:, 1]] - co[tri[:, 0]], co[tri[:, 2]] - co[tri[:, 0]])
    if (n * (co[tri[:, 0]] - [0, 0, 0.45])).sum() < 0:
        tri = tri[:, ::-1]
    # thinner where he is plain, whole where his face and feet are
    me = bpy.data.meshes.new("b")
    me.from_pydata(co.tolist(), [], tri.tolist())
    ob = bpy.data.objects.new("b", me)
    bpy.context.scene.collection.objects.link(ob)
    vg = ob.vertex_groups.new(name="k")
    face = ss(-0.33, -0.38, co[:, 1]) * ss(0.60, 0.64, co[:, 2])
    ears = ss(0.780, 0.800, co[:, 2]) * ss(0.050, 0.066, np.abs(co[:, 0]))
    w = np.maximum(np.maximum(face, 0.7 * ears), 0.5 * ss(0.06, 0.03, co[:, 2]))
    for lv in range(11):
        at = np.nonzero(np.round(w * 10) == lv)[0]
        vg.add(at.tolist(), lv / 10, "REPLACE")
    d = ob.modifiers.new("d", "DECIMATE")
    d.ratio, d.vertex_group, d.invert_vertex_group, d.vertex_group_factor = 0.26, "k", True, 6.0
    me = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    me.calc_loop_triangles()
    co, tri = np.empty(len(me.vertices) * 3), np.empty(len(me.loop_triangles) * 3, int)
    me.vertices.foreach_get("co", co), me.loop_triangles.foreach_get("vertices", tri)
    bpy.data.objects.remove(ob)
    return co.reshape(-1, 3), tri.reshape(-1, 3)


def make():
    co, tri = skin(form())
    e = M.edges(tri)
    co = M.relax(co, e, np.ones(len(co)) * (1 - 0.65 * ss(-0.36, -0.42, co[:, 1]) * ss(0.60, 0.63, co[:, 2])), 6, 0.5)
    spots = [place([0.0375 * s, -0.3835, 0.8085]) for s in (1, -1)]  # a finer skin where the lids will be
    for _ in range(3):
        co, tri = M.split(co, tri, lambda p: np.where(np.minimum(*(np.linalg.norm(p - c, axis=1) for c in spots)) < 0.032, 0.0017, 1))
    e = M.edges(tri)
    # --- eyes: round and dark, lids snug over real balls, arched above
    for s in (1, -1):
        g = np.array([0.52 * s, -1.0, 0.06])
        g /= np.linalg.norm(g)
        out = np.cross(g, [0, 0, 1.0])
        out = out if out[0] * s > 0 else -out
        out /= np.linalg.norm(out)
        up = np.cross(out, g)
        up = up if up[2] > 0 else -up
        c = place([0.0375 * s, -0.3835, 0.8085])
        q = co - c
        a, b, f = q @ out, q @ up, q @ g
        r = np.hypot(a, b)
        front = (f > -0.004) & (r < 0.034)
        ball = np.sqrt(np.maximum(EYE_R ** 2 - r ** 2, 0))
        # an almond, tipped
        b2 = b - 0.03 * a
        half = np.where(b2 > 0, 0.0100, 0.0086) * np.sqrt(np.clip(1 - (a / 0.0148) ** 2, 0, 1))
        inside = np.abs(b2) - half
        lid = np.sqrt(np.maximum((EYE_R + 0.0024) ** 2 - r ** 2, 0))
        near = ss(0.0330, 0.0165, r)
        f2 = f + (np.maximum(lid, f * 0.0) - f) * near
        f2 -= 0.0016 * np.exp(-((b2 - 0.0150) / 0.0026) ** 2) * ss(0.018, 0.008, np.abs(a))
        f2 = np.where(inside < 0, np.minimum(f2, ball - 0.0060), f2)
        co[front] += ((f2 - f)[:, None] * g)[front]
        EYES["L" if s > 0 else "R"] = dict(c=c, g=g, out=out, up=up)
    lids = sum(np.exp(-((np.linalg.norm(co - v["c"], axis=1) - 0.027) / 0.008) ** 2) for v in EYES.values())
    co = M.relax(co, e, np.clip(lids, 0, 1) * 0.6, 6, 0.5)
    # the line of his lips, and the groove under his nose
    n, ax = M.normals(co, tri), np.abs(co[:, 0])
    P = np.array([place([0, a, b]) for a, b in LIPS])[::-1]
    line = IN(co[:, 1], P[:, 1], P[:, 2])
    lip = np.exp(-((co[:, 2] - line) / 0.0022) ** 2) * ss(P[-1, 1] + 0.004, P[-1, 1] - 0.008, co[:, 1])
    co -= (0.0022 * lip)[:, None] * n
    a, b = place([0, -0.484, 0.7620])[2], place([0, -0.484, 0.7760])[2]
    co -= (0.0013 * np.exp(-(ax / 0.0014) ** 2) * ss(a - 0.001, a + 0.001, co[:, 2]) * ss(b, b - 0.003, co[:, 2]) * ss(-0.500, -0.508, co[:, 1]))[:, None] * n
    return co, tri


if __name__ == "__main__":
    co, tri = make()
    print("SHAPE", len(co), len(tri), co.min(0).round(3), co.max(0).round(3))
    try:
        import boozy_coat as C
        col, _ = C.paint(co, M.normals(co, tri), EYES, M.hollow(co, tri))
    except ImportError:
        col = np.full((len(co), 3), 0.35)
    from cuervo_eye import ball

    cs, ts, ks, at = [co], [tri], [col], len(co)
    for v in EYES.values():
        bc, bt, bk = ball(v, EYE_R)
        cs.append(bc), ts.append(bt + at), ks.append(bk)
        at += len(bc)
    np.savez(ROOT / "tmp/pets/boozy/painted.npz", co=np.concatenate(cs), tri=np.concatenate(ts), col=np.concatenate(ks))
