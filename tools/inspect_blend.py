"""Print the contents of the open .blend. Run: blender -b --disable-autoexec FILE --python tools/inspect_blend.py"""
import bpy

for o in bpy.data.objects:
    line = f"OBJ {o.type:9} {o.name!r} dims={tuple(round(v, 3) for v in o.dimensions)} parent={o.parent.name if o.parent else None}"
    if o.type == "MESH":
        m = o.data
        tris = sum(len(p.vertices) - 2 for p in m.polygons)
        line += (f" verts={len(m.vertices)} tris={tris} uvs={[u.name for u in m.uv_layers]}"
                 f" groups={len(o.vertex_groups)} mods={[(x.type, x.name) for x in o.modifiers]}"
                 f" mats={[s.material.name if s.material else None for s in o.material_slots]}"
                 f" particles={[(p.name, p.settings.count) for p in o.particle_systems]}"
                 f" keys={len(m.shape_keys.key_blocks) if m.shape_keys else 0}")
    if o.type == "ARMATURE":
        line += f" bones={len(o.data.bones)} deform={sum(b.use_deform for b in o.data.bones)}"
    print(line)
for a in bpy.data.actions:
    print(f"ACTION {a.name!r} range={tuple(round(v, 1) for v in a.frame_range)} users={a.users}")
for a in bpy.data.armatures:
    for b in a.bones:
        print(f"BONE {a.name}/{b.name} parent={b.parent.name if b.parent else None} deform={b.use_deform} len={b.length:.3f}")
for i in bpy.data.images:
    print(f"IMG {i.name!r} size={tuple(i.size)} packed={bool(i.packed_file)} path={i.filepath}")
print("FPS", bpy.context.scene.render.fps, "UNIT", bpy.context.scene.unit_settings.scale_length)
print("TEXTS", [t.name for t in bpy.data.texts])
