"""Mesh helpers for Cuervo, on plain arrays: co (n, 3) and tri (m, 3)."""
import heapq

import bmesh
import bpy
import numpy as np


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def normals(co, tri):
    f = np.cross(co[tri[:, 1]] - co[tri[:, 0]], co[tri[:, 2]] - co[tri[:, 0]])
    n = np.zeros_like(co)
    for k in range(3):
        np.add.at(n, tri[:, k], f)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-15)


def edges(tri):
    e = np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), axis=1)
    return np.unique(e, axis=0)


def spread(e, v, n):
    """Mean over each vertex's neighbors."""
    out = np.zeros((n, v.shape[1]))
    w = np.zeros(n)
    for a, b in ((0, 1), (1, 0)):
        np.add.at(out, e[:, a], v[e[:, b]])
        np.add.at(w, e[:, a], 1)
    return out / np.maximum(w, 1)[:, None]


def relax(co, e, mask, rounds, k=0.5, back=0.0):
    """Smooths where mask is set; back > 0 undoes the shrinking (Taubin)."""
    co = co.copy()
    m = np.asarray(mask, float)[:, None]
    for _ in range(rounds):
        co += m * k * (spread(e, co, len(co)) - co)
        if back:
            co -= m * back * (spread(e, co, len(co)) - co)
    return co


def hollow(co, tri):
    """How creased the skin is at each vertex: positive in a fold, negative on a ridge (1/m)."""
    n, e = normals(co, tri), edges(tri)
    out, w = np.zeros(len(co)), np.zeros(len(co))
    for a, b in ((0, 1), (1, 0)):
        v = co[e[:, b]] - co[e[:, a]]
        np.add.at(out, e[:, a], 2 * (v * n[e[:, a]]).sum(1) / (v * v).sum(1))
        np.add.at(w, e[:, a], 1)
    return out / np.maximum(w, 1)


def split(co, tri, want, extra=None):
    """Cuts every edge longer than want(midpoints) in half, once, keeping a clean triangle mesh."""
    me = bpy.data.meshes.new("t")
    me.from_pydata(co.tolist(), [], tri.tolist())
    bm = bmesh.new()
    bm.from_mesh(me)
    ends = np.array([[v.index for v in e.verts] for e in bm.edges])
    mid, long = (co[ends[:, 0]] + co[ends[:, 1]]) / 2, np.linalg.norm(co[ends[:, 0]] - co[ends[:, 1]], axis=1)
    pick = long > want(mid)
    bm.edges.ensure_lookup_table()
    bmesh.ops.subdivide_edges(bm, edges=[bm.edges[i] for i in np.nonzero(pick)[0]], cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=bm.faces[:], quad_method="SHORT_EDGE")
    bm.verts.index_update()
    co2 = np.array([v.co for v in bm.verts])
    tri2 = np.array([[v.index for v in f.verts] for f in bm.faces])
    bm.free()
    bpy.data.meshes.remove(me)
    return co2, tri2


def warp(co, src, dst, reach):
    """Moves landmarks src to dst and carries the skin near them along; each move fades out over its own reach."""
    src, dst = np.asarray(src, float), np.asarray(dst, float)
    r = np.broadcast_to(np.asarray(reach, float), (len(src),))
    phi = lambda p: np.exp(-(np.linalg.norm(p[:, None] - src[None], axis=2) / r) ** 2)
    w = np.linalg.solve(phi(src) + 1e-6 * np.eye(len(src)), dst - src)
    return co + phi(co) @ w


def path(co, tri, stops, cost):
    """Cheapest walk along edges through the stops (vertex numbers)."""
    e = edges(tri)
    near = [[] for _ in range(len(co))]
    for a, b in e:
        near[a].append(b)
        near[b].append(a)
    out = [stops[0]]
    for s, t in zip(stops[:-1], stops[1:]):
        best, came, heap = {s: 0.0}, {}, [(0.0, s)]
        while heap:
            d, v = heapq.heappop(heap)
            if v == t:
                break
            if d > best[v]:
                continue
            for u in near[v]:
                nd = d + np.linalg.norm(co[u] - co[v]) * (cost[u] + cost[v]) / 2
                if nd < best.get(u, 1e9):
                    best[u] = nd
                    came[u] = v
                    heapq.heappush(heap, (nd, u))
        leg = [t]
        while leg[-1] != s:
            leg.append(came[leg[-1]])
        out += leg[::-1][1:]
    return out


def closest(co, p):
    return int(np.argmin(np.linalg.norm(co - np.asarray(p), axis=1)))
