# Builds public/models/hay-bale.glb (round rolled hay bale) and public/models/hay-stack.glb (tied barn stack).
# Run: blender -b -P art/hay-bale.py -- public/models/hay-bale.glb public/models/hay-stack.glb
import bpy, bmesh, math, random, sys
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
out_round = args[0]
out_stack = args[1]

def make_mat(name, rgba):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = rgba
        bsdf.inputs['Roughness'].default_value = 0.92
    return m

# ---------- 1. ROUND ROLLED HAY BALE (radius ~0.75, length 1.3, centered at origin so placeBale sets y=0.75) ----------
random.seed(77)
bpy.ops.wm.read_factory_settings(use_empty=True)
hay_m = make_mat('hay_straw', (0.90, 0.74, 0.34, 1))
twine_m = make_mat('hay_twine', (0.42, 0.31, 0.18, 1))

# Cylinder along X axis (matching previous rotateZ(PI/2) orientation!)
bm = bmesh.new()
SEG = 18
RINGS = 7
R, L = 0.75, 1.30
ring_verts = []
for i in range(RINGS):
    t = i / (RINGS - 1)
    x = (t - 0.5) * L
    # Slightly barrelled with beveled shoulder ends
    end_taper = 0.91 if (i == 0 or i == RINGS - 1) else (0.985 if (i == 1 or i == RINGS - 2) else 1.0)
    # Subtle twine cinch grooves at t=0.22, 0.5, 0.78
    cinch = 0.965 if i in (2, 4) else 1.0
    ring = []
    for j in range(SEG):
        a = j / SEG * math.tau
        wobble = 1.0 + 0.025 * math.sin(a * 5 + i * 1.7) + 0.015 * math.cos(a * 9 - i)
        r = R * end_taper * cinch * wobble
        ring.append(bm.verts.new((x, math.cos(a) * r, math.sin(a) * r)))
    ring_verts.append(ring)

for i in range(RINGS - 1):
    for j in range(SEG):
        k = (j + 1) % SEG
        bm.faces.new((ring_verts[i][j], ring_verts[i][k], ring_verts[i+1][k], ring_verts[i+1][j]))

# Recessed spiral-look end caps (inner ring + center dimple)
for end_ring, sgn in ((ring_verts[0], -1), (ring_verts[-1], 1)):
    x_outer = sgn * (L * 0.5)
    inner = [bm.verts.new((x_outer - sgn * 0.05, v.co.y * 0.48, v.co.z * 0.48)) for v in end_ring]
    center = bm.verts.new((x_outer - sgn * 0.09, 0, 0))
    for j in range(SEG):
        k = (j + 1) % SEG
        if sgn > 0:
            bm.faces.new((end_ring[j], end_ring[k], inner[k], inner[j]))
            bm.faces.new((inner[j], inner[k], center))
        else:
            bm.faces.new((end_ring[k], end_ring[j], inner[j], inner[k]))
            bm.faces.new((inner[k], inner[j], center))

bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
me = bpy.data.meshes.new('hay_round'); bm.to_mesh(me); bm.free()
bale = bpy.data.objects.new('hay_round', me); bpy.context.collection.objects.link(bale)
uv = me.uv_layers.new(name='UVMap')
for poly in me.polygons:
    n = poly.normal
    for li in poly.loop_indices:
        co = me.vertices[me.loops[li].vertex_index].co
        if abs(n.x) > 0.7:
            # Radial/planar UVs on end caps
            uv.data[li].uv = (co.y * 0.7 + 0.5, co.z * 0.7 + 0.5)
        else:
            ang = math.atan2(co.z, co.y) / math.tau + 0.5
            uv.data[li].uv = (ang * 2.0, (co.x / L + 0.5) * 1.2)
bale.data.materials.append(hay_m)
for p in me.polygons: p.use_smooth = True

# 3 taut hemp twine bands around the barrel
twines = []
for tx in (-0.36, 0.0, 0.36):
    bpy.ops.mesh.primitive_torus_add(major_radius=R * 0.995, minor_radius=0.024, major_segments=20, minor_segments=6,
                                     location=(tx, 0, 0), rotation=(0, math.pi/2, 0))
    tw = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    twines.append(tw)
bpy.ops.object.select_all(action='DESELECT')
for t in twines: t.select_set(True)
bpy.context.view_layer.objects.active = twines[0]
bpy.ops.object.join()
twine = twines[0]; twine.name = 'twine'
twine.data.materials.append(twine_m)

tris = sum(len(p.vertices) - 2 for o in (bale, twine) for p in o.data.polygons)
print('hay-bale triangles:', tris)
bpy.ops.export_scene.gltf(filepath=out_round, export_format='GLB',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)

# ---------- 2. RECTANGULAR TIED BARN HAY STACK (matches 3-bale stack beside barn) ----------
bpy.ops.wm.read_factory_settings(use_empty=True)
hay_m = make_mat('hay_straw', (0.90, 0.74, 0.34, 1))
twine_m = make_mat('hay_twine', (0.42, 0.31, 0.18, 1))

hay_parts, twine_parts = [], []
# Positions relative to stack origin (BARN.x + BARN.w/2 + 1.5, 0, BARN.z + 3)
# Blender coords: (x, -z_three, y_three)
STACK = [
    (0.0,  0.00, 0.45,  0.02),
    (0.0, -1.08, 0.45, -0.03),
    (0.0, -0.54, 1.33,  0.05),
]
for bx, by, bz, rz in STACK:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(bx, by, bz), rotation=(0, 0, rz))
    o = bpy.context.object
    o.scale = (1.76, 0.98, 0.88)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.bevel(offset=0.08, segments=2, affect='EDGES')
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = o.data.uv_layers.new(name='UVMap')
    for poly in o.data.polygons:
        n = poly.normal
        for li in poly.loop_indices:
            co = o.data.vertices[o.data.loops[li].vertex_index].co
            if abs(n.x) > 0.6: uv.data[li].uv = (co.y * 0.8, co.z * 0.8)
            elif abs(n.y) > 0.6: uv.data[li].uv = (co.x * 0.8, co.z * 0.8)
            else: uv.data[li].uv = (co.x * 0.8, co.y * 0.8)
    hay_parts.append(o)
    for tx in (-0.42, 0.42):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(bx + tx, by, bz), rotation=(0, 0, rz))
        st = bpy.context.object
        st.scale = (0.045, 1.02, 0.92)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        twine_parts.append(st)

def join_with_mat(parts, name, mat):
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts: p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    o = parts[0]; o.name = name
    o.data.materials.append(mat)
    return o

hs = join_with_mat(hay_parts, 'hay_stack', hay_m)
ts = join_with_mat(twine_parts, 'hay_twine', twine_m)
bpy.ops.export_scene.gltf(filepath=out_stack, export_format='GLB',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)
print('hay-stack exported')
