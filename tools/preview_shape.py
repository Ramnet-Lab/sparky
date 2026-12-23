"""Clay preview of Sparky's reshaped body. Run: blender -b --factory-startup --python tools/preview_shape.py"""
import os
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).parent))
import sparky_shape as S

z, meta, co, new, s = S.build()
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
faces, k = [], 0
for c in z["counts"]:
    faces.append(z["loops"][k:k + c].tolist())
    k += c
me = bpy.data.meshes.new("sparky")
me.from_pydata(co.tolist(), [], faces)
me.shade_smooth()
ob = bpy.data.objects.new("sparky", me)
sc = bpy.context.scene
sc.collection.objects.link(ob)
ix = {b: i for i, b in enumerate(meta["bones"])}
trunk = np.abs(co[:, 1] - new[ix["DEF-spine.004"], 1]) < 0.12
legs = z["W"][:, [i for b, i in ix.items() if any(k in b for k in ("arm", "foot", "toe", "hoof", "leg"))]].sum(1) > 0.4
girth = co[~legs & (np.abs(co[:, 1] - new[ix["DEF-upper_arm.L"], 1] - 0.22) < 0.05)]
print("chest depth/height", round((girth[:, 2].max() - girth[:, 2].min()) / S.WITHERS, 3),
      "barrel width", round(np.ptp(co[trunk & ~legs, 0]), 3), "length", np.round(np.ptp(co, axis=0), 3))
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c"))
sc.collection.objects.link(cam)
sc.camera = cam
cam.data.type = "ORTHO"
cam.data.ortho_scale = 2.75
sc.render.engine = "BLENDER_WORKBENCH"
sh = sc.display.shading
sh.light, sh.color_type, sh.single_color, sh.show_cavity = "STUDIO", "SINGLE", (0.72, 0.6, 0.42), True
sc.render.resolution_x, sc.render.resolution_y = 1000, 800
mid = Vector((0, float(co[:, 1].min() + co[:, 1].max()) / 2, 0.98))
for name, d in {"side": (1, 0, 0), "front": (0, -1, 0), "tq": (0.7, -0.8, 0.25), "rear_tq": (-0.75, 0.6, 0.12)}.items():
    v = Vector(d).normalized()
    cam.location = mid + v * 10
    cam.rotation_euler = (-v).to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = str(S.ROOT / f"tmp/shape_{name}.png")
    bpy.ops.render.render(write_still=True)
sys.stdout.flush()
os._exit(0)
