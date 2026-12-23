"""Pull the body mesh, skin weights, clean deform skeleton and sampled clips out of the rigged .blend.
Run: blender -b --disable-autoexec "models/Horse Rigged All Gaits.blend" --python tools/extract_base.py
Writes tmp/base.npz (arrays) and tmp/base.json (names, hierarchy, clip ranges)."""
import json
import os
import re
import sys
from pathlib import Path

import bpy
import numpy as np

root = Path(__file__).resolve().parent.parent
scene = bpy.context.scene
horse, rig = bpy.data.objects["horse"], bpy.data.objects["horse.rig"]

rig.data.pose_position = "REST"
me = horse.data
n = len(me.vertices)
co = np.empty(n * 3)
me.vertices.foreach_get("co", co)
M = np.array(horse.matrix_world)
co = co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]

faces = [list(p.vertices) for p in me.polygons]
face_uv = [[list(me.uv_layers["UVMap"].data[i].uv) for i in p.loop_indices] for p in me.polygons]
face_mat = [p.material_index for p in me.polygons]
mats = [s.material.name for s in horse.material_slots]

deform = [b.name for b in rig.data.bones if b.use_deform]
idx = {b: i for i, b in enumerate(deform)}
W = np.zeros((n, len(deform)), dtype=np.float32)
gname = {g.index: g.name for g in horse.vertex_groups}
for v in me.vertices:
    for g in v.groups:
        j = idx.get(gname[g.group])
        if j is not None:
            W[v.index, j] = g.weight
print("UNWEIGHTED", int((W.sum(1) < 1e-4).sum()), "MAX_INFL", int((W > 0.01).sum(1).max()))


def deform_parent(b):
    """Nearest deform ancestor, following the control rig's ORG/MCH twins and .00N segments."""
    p = b.parent
    seen = 0
    while p and seen < 60:
        if p.name in idx and p.name != b.name:
            return p.name
        twin = re.sub(r"^(ORG|MCH|CTRL)-", "DEF-", p.name)
        if twin in idx and twin != b.name:
            return twin
        p = p.parent
        seen += 1
    return None


R = np.array(rig.matrix_world)
parents = {b: deform_parent(rig.data.bones[b]) for b in deform}
rest = np.stack([R @ np.array(rig.data.bones[b].matrix_local) for b in deform])
tails = np.stack([(R @ np.append(np.array(rig.data.bones[b].tail_local), 1))[:3] for b in deform])

for o in list(bpy.data.objects):
    if o is not rig:
        bpy.data.objects.remove(o, do_unlink=True)
for t in rig.animation_data.nla_tracks:
    t.mute = True
rig.data.pose_position = "POSE"

clips, arrays = {}, {}
for a in bpy.data.actions:
    if not a.name.startswith("horse.") or a.name == "horse.rigAction":
        continue
    for pb in rig.pose.bones:
        pb.matrix_basis.identity()
    rig.animation_data.action = a
    f0, f1 = (int(round(v)) for v in a.frame_range)
    out = []
    for f in range(f0, f1 + 1):
        scene.frame_set(f)
        out.append(np.stack([R @ np.array(rig.pose.bones[b].matrix) for b in deform]))
    key = a.name.replace("horse.", "").replace(".", "_")
    arrays["clip_" + key] = np.stack(out).astype(np.float32)
    clips[key] = f1 - f0 + 1

flat = np.array([v for f in faces for v in f], dtype=np.int32)
fuv = np.array([u for f in face_uv for u in f], dtype=np.float32)
np.savez(root / "tmp/base.npz", co=co, W=W, rest=rest, tails=tails, loops=flat, loop_uv=fuv,
         counts=np.array([len(f) for f in faces], dtype=np.int32), face_mat=np.array(face_mat), **arrays)
json.dump({"bones": deform, "parents": parents, "mats": mats, "clips": clips, "fps": scene.render.fps},
          open(root / "tmp/base.json", "w"), indent=1)
print("CLIPS", clips)
for b in deform:
    print("P", b, "<-", parents[b], "head", np.round(rest[idx[b]][:3, 3], 3))
uv = np.array([np.mean(f, axis=0) for f in face_uv])
cx = np.array([co[f, 0].mean() for f in faces])
print("UV range", uv.min(0), uv.max(0), "left mean", uv[cx > 0.02].mean(0), "right mean", uv[cx < -0.02].mean(0))
grid = {}
for i, (u, v) in enumerate(uv):
    grid.setdefault((int(u * 400), int(v * 400)), set()).add(cx[i] > 0)
print("CELLS", len(grid), "SHARED BY BOTH SIDES", sum(len(s) == 2 for s in grid.values()))
sys.stdout.flush()
os._exit(0)
