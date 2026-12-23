"""Clay renders of the horse body: left, front, three-quarter, rear.
Run: blender -b --disable-autoexec FILE --python tools/render_views.py -- OUT_DIR [ACTION FRAME]"""
import sys
from pathlib import Path

import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:]
out = Path(args[0]).resolve()
out.mkdir(parents=True, exist_ok=True)
scene = bpy.context.scene
horse = bpy.data.objects["horse"]
rig = bpy.data.objects["horse.rig"]

for o in scene.objects:
    o.hide_render = o is not horse
for m in horse.modifiers:
    if m.type in {"PARTICLE_SYSTEM", "COLLISION", "SUBSURF"}:
        m.show_render = m.show_viewport = False

if rig.animation_data:
    for t in rig.animation_data.nla_tracks:
        t.mute = True
    rig.animation_data.action = None
if len(args) > 2:
    rig.data.pose_position = "POSE"
    rig.animation_data.action = bpy.data.actions[args[1]]
    scene.frame_set(int(args[2]))
else:
    rig.data.pose_position = "REST"
bpy.context.view_layer.update()

ev = horse.evaluated_get(bpy.context.evaluated_depsgraph_get())
pts = [ev.matrix_world @ v.co for v in ev.data.vertices]
lo = Vector([min(p[i] for p in pts) for i in range(3)])
hi = Vector([max(p[i] for p in pts) for i in range(3)])
mid = (lo + hi) / 2
print("BOUNDS", tuple(round(v, 3) for v in lo), tuple(round(v, 3) for v in hi))

cam = bpy.data.objects.new("view_cam", bpy.data.cameras.new("view_cam"))
scene.collection.objects.link(cam)
cam.data.type = "ORTHO"
cam.data.ortho_scale = max(hi - lo) * 1.12
scene.camera = cam
scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "SINGLE"
scene.display.shading.single_color = (0.72, 0.6, 0.42)
scene.display.shading.show_cavity = True
scene.render.resolution_x = 1000
scene.render.resolution_y = 800
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
for name, d in {"side_a": (1, 0, 0), "front": (0, -1, 0), "three_quarter": (0.7, -0.8, 0.25), "rear": (0, 1, 0)}.items():
    v = Vector(d).normalized()
    cam.location = mid + v * 10
    cam.rotation_euler = (-v).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = str(out / f"{name}.png")
    bpy.ops.render.render(write_still=True)
