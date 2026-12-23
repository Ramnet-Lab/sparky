"""Reads the boxer sculpt (CC BY 4.0, see CREDITS.md) into plain arrays: meters, facing -y, up +z, middle at x = 0, feet at z = 0.
Run: blender -b --factory-startup --python tools/dog_base.py"""
from pathlib import Path

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
WITHERS = 0.605  # a tall male boxer

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(ROOT / "models/cuervo/boxer.glb"))
o = next(o for o in bpy.data.objects if o.type == "MESH" and len(o.data.vertices) > 9000)
co = np.array([o.matrix_world @ v.co for v in o.data.vertices])
tri = []
for p in o.data.polygons:
    v = list(p.vertices)
    tri += [[v[0], v[k], v[k + 1]] for k in range(1, len(v) - 1)]
tri = np.array(tri)
# weld the seams the texture left
_, first, back = np.unique(np.round(co, 5), axis=0, return_index=True, return_inverse=True)
back = back.ravel()
co, tri = co[first], back[tri]
tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]
co[:, 0] -= (co[:, 0].min() + co[:, 0].max()) / 2
co[:, 2] -= co[:, 2].min()
y = co[:, 1]
print("raw size", np.ptp(co, axis=0), len(co), len(tri))
with_z = 4.22  # read off a side view of the sculpt
s = WITHERS / with_z
co *= s
co[:, 1] -= (co[:, 1].min() + co[:, 1].max()) / 2
print("size m", np.ptp(co, axis=0), co.min(0), co.max(0))
np.savez(ROOT / "tmp/dog/base.npz", co=co, tri=tri)
