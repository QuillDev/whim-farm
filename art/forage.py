# Builds public/models/forage.glb (bush_base, bush_fruit, mush_stem, mush_cap, salt_lick)
# and public/models/snout.glb (sculpted cozy first-person cow snout)
# and public/models/brush.glb (Smart Cow Brush steel rig + spinning roller).
# Run: blender -b -P art/forage.py -- public/models/forage.glb public/models/snout.glb public/models/brush.glb
import bpy, bmesh, math, random, sys
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
out_forage, out_snout, out_brush = args[0], args[1], args[2]

def srgb(h, k=1.0):
    return [min(1.0, max(0.0, ((int(h[i:i+2], 16) / 255.0) * k) ** 2.2)) for i in (1, 3, 5)]

def paint_obj(obj, color_fn):
    attr = obj.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    uv = obj.data.uv_layers.new(name='UVMap')
    for poly in obj.data.polygons:
        c = obj.matrix_world @ poly.center
        fn = (obj.matrix_world.to_3x3() @ poly.normal).normalized()
        rgb = color_fn(c, fn)
        for li in poly.loop_indices:
            v = obj.data.vertices[obj.data.loops[li].vertex_index]
            co = obj.matrix_world @ v.co
            attr.data[li].color = (rgb[0], rgb[1], rgb[2], 1.0)
            uv.data[li].uv = (co.x * 0.8, co.z * 0.8)

def join_parts(parts, name, smooth=False):
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts: p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    for p in o.data.polygons: p.use_smooth = smooth
    mat = bpy.data.materials.new(name)
    o.data.materials.append(mat)
    return o

# ========== 1. FORAGE.GLB ==========
bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(99)

# 1a. Lush berry/clover bush foliage (leaf clusters) + tintable blossoms/berries
leaf_parts = []
for lx, ly, lz, r in ((0, 0, 0.52, 0.64), (0.42, 0.22, 0.42, 0.46), (-0.42, 0.18, 0.40, 0.44),
                       (0.10, -0.42, 0.44, 0.46), (-0.18, -0.32, 0.72, 0.42), (0.20, 0.10, 0.78, 0.38)):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=r, location=(lx, ly, lz))
    o = bpy.context.object
    o.scale = (1.05, 1.0, 0.82)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint_obj(o, lambda c, n: srgb('#4f8449' if c.z > 0.55 else '#356139', 0.88 + 0.16 * max(0, n.z + 0.3)))
    leaf_parts.append(o)
join_parts(leaf_parts, 'bush_foliage', smooth=False)

fruit_parts = []
for i in range(11):
    a = i * 2.399
    rad = 0.25 + (i % 3) * 0.22
    fz = 0.72 + (i % 4) * 0.11
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.145, location=(math.cos(a)*rad, math.sin(a)*rad, fz))
    o = bpy.context.object
    paint_obj(o, lambda c, n: srgb('#ffffff', 0.90 + 0.12 * max(0, n.z)))
    fruit_parts.append(o)
join_parts(fruit_parts, 'bush_fruit', smooth=False)

# 1b. Forage mushroom cluster (3 curved stems + 3 white-vertex caps tinted per zone)
m_stems, m_caps = [], []
for mx, my, h, cr in ((0.0, 0.0, 0.88, 0.52), (0.50, -0.32, 0.58, 0.36), (-0.42, -0.36, 0.68, 0.40)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=7, radius=cr*0.24, depth=h, location=(mx, my, h/2))
    st = bpy.context.object
    paint_obj(st, lambda c, n: srgb('#fff1d4', 0.9 + 0.1*n.z))
    m_stems.append(st)
    bm = bmesh.new()
    segs = 9
    r0 = [bm.verts.new((mx + math.cos(j/segs*math.tau)*cr, my + math.sin(j/segs*math.tau)*cr, h*0.92)) for j in range(segs)]
    r1 = [bm.verts.new((mx + math.cos(j/segs*math.tau)*cr*0.62, my + math.sin(j/segs*math.tau)*cr*0.62, h*0.92 + cr*0.42)) for j in range(segs)]
    top = bm.verts.new((mx, my, h*0.92 + cr*0.60))
    bot = bm.verts.new((mx, my, h*0.90))
    for j in range(segs):
        k = (j+1)%segs
        bm.faces.new((r0[j], r0[k], r1[k], r1[j]))
        bm.faces.new((r1[j], r1[k], top))
        bm.faces.new((r0[k], r0[j], bot))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new('mcap'); bm.to_mesh(me); bm.free()
    cp = bpy.data.objects.new('mcap', me); bpy.context.collection.objects.link(cp)
    paint_obj(cp, lambda c, n: srgb('#ffffff', 0.88 + 0.16 * max(0, n.z)))
    m_caps.append(cp)
join_parts(m_stems, 'mush_stem', smooth=False)
join_parts(m_caps, 'mush_cap', smooth=False)

# 1c. Forage salt lick crystal cluster (white vertex colors tinted by foodColor)
s_parts = []
for sx, sy, sr, sh, rx, ry in ((0, 0, 0.48, 1.25, 0.08, 0.12), (0.45, 0.15, 0.34, 0.92, -0.22, -0.25), (-0.40, -0.20, 0.32, 0.85, 0.24, 0.28)):
    bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=sr, radius2=0.05, depth=sh, location=(sx, sy, sh*0.45), rotation=(rx, ry, 0.4))
    o = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint_obj(o, lambda c, n: srgb('#ffffff', 0.90 + 0.15 * max(0, n.z + 0.3)))
    s_parts.append(o)
join_parts(s_parts, 'salt_lick', smooth=False)

bpy.ops.export_scene.gltf(filepath=out_forage, export_format='GLB', export_vertex_color='ACTIVE',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)
print('forage.glb exported')

# ========== 2. SNOUT.GLB (First-person sculpted cow muzzle) ==========
bpy.ops.wm.read_factory_settings(use_empty=True)
# Positioned at camera local (0, -0.5, -0.62) in Three.js, facing away from camera (-Z in Three.js = +Y in Blender)
bm = bmesh.new()
# Sculpted soft rounded pillowy cow muzzle with gentle bridge behind it
st = [
    (-0.28, 0.26, 0.10, -0.02),
    (-0.14, 0.34, 0.13,  0.00),
    ( 0.02, 0.36, 0.135, 0.01),
    ( 0.16, 0.31, 0.12, -0.01),
    ( 0.25, 0.18, 0.08, -0.03),
]
rings = []
SEG = 18
for y_v, rx, rz, zc in st:
    ring = []
    for j in range(SEG):
        a = j / SEG * math.tau
        ca, sa = math.cos(a), math.sin(a)
        sq = (abs(ca)**2.3 + abs(sa)**2.3) ** (-1/2.3) * 0.92 + 0.08
        # Slight central dip between nostrils on top front
        dip = -0.012 * math.exp(-((ca * 3.0)**2)) if (sa > 0.3 and y_v > 0.0) else 0.0
        ring.append(bm.verts.new((ca * rx * sq, y_v, zc + sa * rz * sq + dip)))
    rings.append(ring)
for i in range(len(rings)-1):
    for j in range(SEG):
        k = (j+1)%SEG
        bm.faces.new((rings[i][j], rings[i][k], rings[i+1][k], rings[i+1][j]))
for er, flip in ((rings[0], True), (rings[-1], False)):
    c = sum((v.co for v in er), Vector()) / len(er)
    cv = bm.verts.new(c)
    for j in range(SEG):
        k = (j+1)%SEG
        bm.faces.new((cv, er[k], er[j]) if flip else (cv, er[j], er[k]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
me = bpy.data.meshes.new('muzzle'); bm.to_mesh(me); bm.free()
muzzle = bpy.data.objects.new('muzzle', me); bpy.context.collection.objects.link(muzzle)
def snout_col(co, n):
    # Soft cream fur bridge near camera (-Y), rosy warm velvet pink toward muzzle (+Y)
    if co.y < -0.15:
        return srgb('#faf4e8', 0.95)
    t = max(0.0, min(1.0, (co.y + 0.15) / 0.18))
    c1, c2 = srgb('#faf4e8'), srgb('#f2a5b4')
    return [c1[i]*(1-t) + c2[i]*t for i in range(3)]
paint_obj(muzzle, snout_col)
snout_parts = [muzzle]

# Soft sculpted nostrils tilted naturally outward
for side in (-1, 1):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=1.0,
                                         location=(side * 0.125, 0.12, 0.095),
                                         rotation=(math.radians(-18), math.radians(side * 12), math.radians(-side * 22)))
    n_o = bpy.context.object
    n_o.scale = (0.044, 0.062, 0.022)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint_obj(n_o, lambda co, n: srgb('#5a323b'))
    snout_parts.append(n_o)

join_parts(snout_parts, 'snout', smooth=True)
bpy.ops.export_scene.gltf(filepath=out_snout, export_format='GLB', export_vertex_color='ACTIVE',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)
print('snout.glb exported')

# ========== 3. BRUSH.GLB (Smart Cow Brush industrial steel frame) ==========
# Local origin at (BRUSH.x, 0, BRUSH.z); post sits at x = -1.5, arm at z_blender = 3.2
bpy.ops.wm.read_factory_settings(use_empty=True)
steel_parts, motor_parts = [], []
def add_steel(cx, cy, cz, sx, sy, sz, rot=(0,0,0), col='#3f464d', bucket=steel_parts):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, cz), rotation=rot)
    o = bpy.context.object; o.scale = (sx, sy, sz)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint_obj(o, lambda c, n, h=col: srgb(h, 0.88 + 0.15 * max(0, n.z + 0.3)))
    bucket.append(o)

# Bolted baseplate + corner bolts at x = -1.5
add_steel(-1.5, 0, 0.04, 0.88, 0.88, 0.08, col='#363c42')
for bx in (-0.32, 0.32):
    for by in (-0.32, 0.32):
        add_steel(-1.5 + bx, by, 0.10, 0.08, 0.08, 0.06, col='#8a929a')
# Main steel post + post cap + cantilever arm + diagonal brace
add_steel(-1.5, 0, 1.72, 0.28, 0.28, 3.44, col='#3f464d')
add_steel(-1.5, 0, 3.47, 0.34, 0.34, 0.08, col='#2d3238')
add_steel(-0.50, 0, 3.22, 2.15, 0.22, 0.24, col='#474f57')
add_steel(-1.02, 0, 2.48, 0.10, 0.12, 1.75, rot=(0, math.radians(-34), 0), col='#3a4046')
# Gearbox & ribbed motor housing over brush (x=0)
add_steel(0.0, 0, 3.52, 0.44, 0.46, 0.38, col='#6e7780', bucket=motor_parts)
bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.22, depth=0.72, location=(-0.54, 0, 3.54), rotation=(0, math.pi/2, 0))
mot = bpy.context.object
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
paint_obj(mot, lambda c, n: srgb('#7c858f', 0.88 + 0.16 * max(0, n.z + 0.2)))
motor_parts.append(mot)
# Cooling fins on motor
for fx in (-0.32, -0.44, -0.56, -0.68, -0.80):
    bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.255, depth=0.035, location=(fx, 0, 3.54), rotation=(0, math.pi/2, 0))
    fin = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint_obj(fin, lambda c, n: srgb('#545c64', 0.9 + 0.1*n.z))
    motor_parts.append(fin)

join_parts(steel_parts + motor_parts, 'brush_rig', smooth=False)
bpy.ops.export_scene.gltf(filepath=out_brush, export_format='GLB', export_vertex_color='ACTIVE',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)
print('brush.glb exported')
