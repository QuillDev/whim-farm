# Builds public/models/old-cow-far.glb: the original coat (public/models/cow.glb, from art/cow.py)
# merged into one mesh with modestly reduced geometry for distant cows.
# Run: blender -b -P art/old-cow-far.py -- public/models/cow.glb public/models/old-cow-far.glb
import bpy, sys

src, out = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
parts = [o for o in bpy.context.scene.objects if o.type == 'MESH']
bpy.ops.object.select_all(action='DESELECT')
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.join()
cow = bpy.context.view_layer.objects.active
cow.name = cow.data.name = 'cow'
for o in [o for o in bpy.context.scene.objects if o is not cow]:
    bpy.data.objects.remove(o)
before = sum(len(p.vertices) - 2 for p in cow.data.polygons)
m = cow.modifiers.new('dec', 'DECIMATE'); m.ratio = 0.5
bpy.ops.object.modifier_apply(modifier='dec')
for p in cow.data.polygons:
    p.use_smooth = True
mats = list(cow.data.materials)
cow.data.materials.clear(); cow.data.materials.append(mats[0])
print('old-cow-far triangles:', before, '->', sum(len(p.vertices) - 2 for p in cow.data.polygons))
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_vertex_color='ACTIVE',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)
