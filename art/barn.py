# Builds public/models/barn.glb:
# Classic storybook gambrel red timber barn matching BARN = { w: 14, d: 11, h: 7 }.
# Front door faces +Z in Three.js (-Y in Blender). Base at Y=0.
# Separate named mesh groups by material slot so Three.js can assign generated textures cleanly:
#   barn_wood (red vertical planks), barn_roof (cedar shingles), barn_trim (warm cream timber),
#   barn_stone (fieldstone plinth), barn_iron (dark hardware + cupola weathervane), barn_hay (loft hay)
# Run: blender -b -P art/barn.py -- public/models/barn.glb
import bpy, bmesh, math, sys
from mathutils import Vector

out = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)

W, D, H = 14.0, 11.0, 7.0
# Blender: X = width, -Y = front (+Z in Three.js), Z = up (+Y in Three.js)

def make_mat(name, rgba):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = rgba
        bsdf.inputs['Roughness'].default_value = 0.85
    return m

mats = {
    'barn_wood':  make_mat('barn_wood',  (0.72, 0.25, 0.18, 1)),
    'barn_roof':  make_mat('barn_roof',  (0.35, 0.20, 0.16, 1)),
    'barn_trim':  make_mat('barn_trim',  (0.97, 0.94, 0.88, 1)),
    'barn_stone': make_mat('barn_stone', (0.55, 0.52, 0.47, 1)),
    'barn_iron':  make_mat('barn_iron',  (0.18, 0.18, 0.20, 1)),
    'barn_hay':   make_mat('barn_hay',   (0.88, 0.72, 0.30, 1)),
    'barn_dark':  make_mat('barn_dark',  (0.14, 0.10, 0.08, 1)),
}

buckets = {k: [] for k in mats}

def add_box(bucket, cx, cy, cz, sx, sy, sz, rot=(0,0,0), uv_scale=0.25):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, cz), rotation=rot)
    o = bpy.context.object
    o.scale = (sx, sy, sz)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    # Assign clean world-scale box UVs so wood planks & shingles line up naturally
    me = o.data
    uv = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        n = poly.normal
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            if abs(n.x) > abs(n.y) and abs(n.x) > abs(n.z):
                uv.data[li].uv = (co.y * uv_scale, co.z * uv_scale)
            elif abs(n.y) > abs(n.z):
                uv.data[li].uv = (co.x * uv_scale, co.z * uv_scale)
            else:
                uv.data[li].uv = (co.x * uv_scale, co.y * uv_scale)
    buckets[bucket].append(o)
    return o

# 1. Fieldstone foundation plinth (0 to 0.58m)
add_box('barn_stone', 0, 0, 0.29, W + 0.16, D + 0.16, 0.58, uv_scale=0.35)
# Subtle corner stone quoins
for sx in (-1, 1):
    for sy in (-1, 1):
        add_box('barn_stone', sx*(W/2 + 0.04), sy*(D/2 + 0.04), 0.32, 0.52, 0.52, 0.64, uv_scale=0.4)

# 2. Main red timber walls (from 0.55 to H=7.0)
wall_h = H - 0.55
add_box('barn_wood', 0, 0, 0.55 + wall_h/2, W, D, wall_h, uv_scale=0.22)

# 3. Gambrel gable ends (classic 2-slope barn roof silhouette!)
# Profile points in (x, z) from left eave to peak to right eave:
# eave (-7.0, 6.9), knee (-4.9, 9.6), peak (0.0, 11.4), knee (4.9, 9.6), eave (7.0, 6.9)
GABLE_PTS = [(-W/2, H - 0.05), (-4.9, 9.55), (0.0, 11.35), (4.9, 9.55), (W/2, H - 0.05)]
bm = bmesh.new()
front_v = [bm.verts.new((x, -D/2, z)) for x, z in GABLE_PTS]
back_v  = [bm.verts.new((x,  D/2, z)) for x, z in GABLE_PTS]
bm.faces.new(front_v)
bm.faces.new(list(reversed(back_v)))
for i in range(len(GABLE_PTS)):
    j = (i + 1) % len(GABLE_PTS)
    bm.faces.new((front_v[i], back_v[i], back_v[j], front_v[j]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
me = bpy.data.meshes.new('gable'); bm.to_mesh(me); bm.free()
gable = bpy.data.objects.new('gable', me); bpy.context.collection.objects.link(gable)
uv = me.uv_layers.new(name='UVMap')
for poly in me.polygons:
    for li in poly.loop_indices:
        co = me.vertices[me.loops[li].vertex_index].co
        uv.data[li].uv = (co.x * 0.22, co.z * 0.22)
buckets['barn_wood'].append(gable)

# 4. Gambrel shingled roof slopes (with generous cozy overhang!)
OVER_Y = D + 1.35
def add_roof_slab(p1, p2, overhang_start=0.0, overhang_end=0.0, thickness=0.28):
    dx, dz = p2[0] - p1[0], p2[1] - p1[1]
    length = math.hypot(dx, dz)
    ux, uz = dx / length, dz / length
    # normal pointing up-outward
    nx, nz = -uz, ux
    if nz < 0: nx, nz = -nx, -nz
    ax = p1[0] - ux * overhang_start
    az = p1[1] - uz * overhang_start
    bx = p2[0] + ux * overhang_end
    bz = p2[1] + uz * overhang_end
    mx, mz = (ax + bx) / 2 + nx * (thickness / 2), (az + bz) / 2 + nz * (thickness / 2)
    ang = math.atan2(dz, dx)
    slab_len = math.hypot(bx - ax, bz - az)
    # Build manually so UVs follow roof slope cleanly (shingles run horizontally along Y!)
    bm = bmesh.new()
    hw, hy, ht = slab_len / 2, OVER_Y / 2, thickness / 2
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        lx, ly, lz = v.co.x * slab_len, v.co.y * OVER_Y, v.co.z * thickness
        rx = lx * math.cos(ang) - lz * math.sin(ang) + mx
        rz = lx * math.sin(ang) + lz * math.cos(ang) + mz
        v.co = Vector((rx, ly, rz))
    me = bpy.data.meshes.new('roof_slab'); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('roof_slab', me); bpy.context.collection.objects.link(o)
    uv = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            # Project onto slope direction for V, Y for U
            s_along = (co.x - mx) * ux + (co.z - mz) * uz
            uv.data[li].uv = (co.y * 0.32, s_along * 0.38)
    buckets['barn_roof'].append(o)

# Left lower, left upper, right upper, right lower
add_roof_slab((-W/2, H - 0.05), (-4.9, 9.55), overhang_start=0.72, overhang_end=0.14)
add_roof_slab((-4.9, 9.55), (0.0, 11.35), overhang_start=0.18, overhang_end=0.12)
add_roof_slab((0.0, 11.35), (4.9, 9.55), overhang_start=0.12, overhang_end=0.18)
add_roof_slab((4.9, 9.55), (W/2, H - 0.05), overhang_start=0.14, overhang_end=0.72)

# Ridge cap + white fascia trim along gambrel front & back edges
add_box('barn_trim', 0, 0, 11.54, 0.36, OVER_Y + 0.08, 0.24)
for sy in (-1, 1):
    # Corner pilasters
    for sx in (-1, 1):
        add_box('barn_trim', sx*(W/2 + 0.02), sy*(D/2 + 0.02), 0.55 + wall_h/2, 0.36, 0.36, wall_h + 0.1)
    # Horizontal sill trim above stone plinth
    add_box('barn_trim', 0, sy*(D/2 + 0.05), 0.60, W + 0.22, 0.12, 0.16)
# Side eave trim boards
for sx in (-1, 1):
    add_box('barn_trim', sx*(W/2 + 0.05), 0, 0.60, 0.12, D + 0.22, 0.16)

# 5. Recessed double barn doors on front (-Y = -D/2)
FY = -D/2
# Outer white door surround frame
add_box('barn_trim', -2.65, FY - 0.08, 2.65, 0.28, 0.22, 5.2)
add_box('barn_trim',  2.65, FY - 0.08, 2.65, 0.28, 0.22, 5.2)
add_box('barn_trim',  0.00, FY - 0.08, 5.22, 5.58, 0.24, 0.28)
# Sliding track bar above doors
add_box('barn_iron',  0.00, FY - 0.22, 5.45, 7.6, 0.09, 0.10)
# Left and right red door panels
for side in (-1, 1):
    dx = side * 1.24
    add_box('barn_wood', dx, FY - 0.05, 2.55, 2.42, 0.14, 4.95, uv_scale=0.25)
    # White perimeter framing + X-bracing on each door leaf
    add_box('barn_trim', dx, FY - 0.12, 4.94, 2.42, 0.08, 0.18)
    add_box('barn_trim', dx, FY - 0.12, 0.16, 2.42, 0.08, 0.18)
    add_box('barn_trim', dx, FY - 0.12, 2.55, 2.42, 0.08, 0.18)
    add_box('barn_trim', dx - 1.12, FY - 0.12, 2.55, 0.18, 0.08, 4.95)
    add_box('barn_trim', dx + 1.12, FY - 0.12, 2.55, 0.18, 0.08, 4.95)
    for diag in (-1, 1):
        add_box('barn_trim', dx, FY - 0.13, 1.35, 0.14, 0.07, 2.95, rot=(0, diag * 0.72, 0))
        add_box('barn_trim', dx, FY - 0.13, 3.75, 0.14, 0.07, 2.95, rot=(0, diag * 0.72, 0))
    # Iron handle & strap hinges
    add_box('barn_iron', dx - side * 0.90, FY - 0.20, 2.45, 0.08, 0.14, 0.42)
    for hz in (1.1, 4.0):
        add_box('barn_iron', dx + side * 0.85, FY - 0.17, hz, 0.65, 0.06, 0.12)

# 6. Hay-loft window + protruding hay hoist beam + peeking golden hay!
add_box('barn_dark', 0, FY - 0.03, 8.35, 2.1, 0.14, 1.85)
add_box('barn_hay',  0, FY - 0.12, 7.72, 1.8, 0.45, 0.55, uv_scale=0.5)
add_box('barn_trim', 0, FY - 0.10, 9.32, 2.45, 0.16, 0.20)
add_box('barn_trim', 0, FY - 0.10, 7.38, 2.55, 0.20, 0.20)
for sx in (-1, 1):
    add_box('barn_trim', sx * 1.14, FY - 0.10, 8.35, 0.20, 0.16, 2.05)
    # Open wooden loft shutters angled back
    add_box('barn_trim', sx * 1.72, FY - 0.14, 8.35, 0.92, 0.10, 1.82)
    add_box('barn_wood', sx * 1.72, FY - 0.18, 8.35, 0.72, 0.08, 1.62)
# Projecting peak hay-hoist beam + pulley wheel
add_box('barn_trim', 0, FY - 0.95, 10.65, 0.26, 2.0, 0.28)
add_box('barn_iron', 0, FY - 1.75, 10.35, 0.14, 0.28, 0.36)

# 7. Side windows with white muntins (3 along each side wall)
for sx in (-1, 1):
    for wy in (-3.2, 0.0, 3.2):
        wx = sx * (W/2 + 0.04)
        add_box('barn_dark', wx, wy, 4.1, 0.10, 1.35, 1.45)
        add_box('barn_trim', wx + sx*0.03, wy, 4.86, 0.14, 1.62, 0.16)
        add_box('barn_trim', wx + sx*0.03, wy, 3.34, 0.16, 1.70, 0.18)
        add_box('barn_trim', wx + sx*0.03, wy - 0.74, 4.1, 0.14, 0.16, 1.60)
        add_box('barn_trim', wx + sx*0.03, wy + 0.74, 4.1, 0.14, 0.16, 1.60)
        add_box('barn_trim', wx + sx*0.04, wy, 4.1, 0.10, 1.38, 0.09)
        add_box('barn_trim', wx + sx*0.04, wy, 4.1, 0.10, 0.09, 1.48)

# 8. Charming roof ridge cupola + iron weathervane
add_box('barn_wood', 0, 0, 11.85, 2.2, 2.2, 1.15)
add_box('barn_trim', 0, 0, 12.60, 2.35, 2.35, 0.20)
add_box('barn_trim', 0, 0, 13.15, 1.9, 1.9, 1.1)
add_box('barn_dark', 0, 0, 13.15, 1.96, 1.3, 0.72)
add_box('barn_dark', 0, 0, 13.15, 1.3, 1.96, 0.72)
# Pyramid cupola roof
bm = bmesh.new()
bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=4, radius1=1.85, radius2=0.05, depth=1.25)
for v in bm.verts:
    # rotate 45 deg so square aligns with axes
    rx = v.co.x * math.cos(math.pi/4) - v.co.y * math.sin(math.pi/4)
    ry = v.co.x * math.sin(math.pi/4) + v.co.y * math.cos(math.pi/4)
    v.co = Vector((rx, ry, v.co.z + 14.32))
me = bpy.data.meshes.new('cupola_roof'); bm.to_mesh(me); bm.free()
cr = bpy.data.objects.new('cupola_roof', me); bpy.context.collection.objects.link(cr)
uv = me.uv_layers.new(name='UVMap')
for poly in me.polygons:
    for li in poly.loop_indices:
        co = me.vertices[me.loops[li].vertex_index].co
        uv.data[li].uv = ((co.x + co.y) * 0.4, co.z * 0.4)
buckets['barn_roof'].append(cr)
# Weathervane spire + arrow
add_box('barn_iron', 0, 0, 15.55, 0.08, 0.08, 1.4)
add_box('barn_iron', 0, 0, 15.85, 1.3, 0.06, 0.08)
add_box('barn_hay',  0, 0, 16.08, 0.58, 0.06, 0.34)  # golden cow weathervane silhouette!

# Join each bucket into a single named mesh object so draw calls stay ultra low (7 draws total!)
final_objs = []
for name, objs in buckets.items():
    if not objs: continue
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.materials.clear()
    obj.data.materials.append(mats[name])
    for poly in obj.data.polygons:
        poly.use_smooth = False
    final_objs.append(obj)

tris = sum(len(p.vertices) - 2 for o in final_objs for p in o.data.polygons)
print('barn triangles:', tris, 'meshes:', len(final_objs))
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)
