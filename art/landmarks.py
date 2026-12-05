# Builds public/models/landmarks.glb containing 4 instanced landmark prototypes:
#   woods (alpine spruce tree, trunk r=0.45 at 0,0)
#   bog   (twin fairytale toadstools, matching collision disks (0,0,0.36) & (1.4,0,0.73))
#   ridge (chiseled granite peak + companion boulder, matching (0,0,2.8) & (2,0.5,1.6))
#   salt  (clustered hexagonal halite spires, matching (0,0,1.3), (1,0,0.85), (-0.8,0,0.65))
# Note: Blender -Y becomes +Z in Three.js! Collision footprints use (x, z_three) => Blender (x, -z_three).
# Run: blender -b -P art/landmarks.py -- public/models/landmarks.glb
import bpy, bmesh, math, random, sys
from mathutils import Vector

out = sys.argv[sys.argv.index('--') + 1]
random.seed(420)
bpy.ops.wm.read_factory_settings(use_empty=True)

def srgb(h, k=1.0):
    return [min(1.0, max(0.0, ((int(h[i:i+2], 16) / 255.0) * k) ** 2.2)) for i in (1, 3, 5)]

def paint_obj(obj, color_fn, uv_scale=0.35):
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
            uv.data[li].uv = (co.x * uv_scale + co.y * uv_scale, co.z * uv_scale)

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

# ---------- 1. WOODS: Sculpted multi-tiered storybook pine tree ----------
woods_parts = []
# Tapered trunk with flared roots (footprint r=0.45)
bm = bmesh.new()
t_rings = [(0.0, 0.46), (0.35, 0.36), (1.4, 0.28), (3.2, 0.20), (5.0, 0.10)]
verts = []
for z, r in t_rings:
    ring = []
    for j in range(7):
        a = j / 7 * math.tau
        fl = 1.0 + (0.18 * math.sin(a * 4) if z == 0.0 else 0.0)
        ring.append(bm.verts.new((math.cos(a)*r*fl, math.sin(a)*r*fl, z)))
    verts.append(ring)
for i in range(len(verts)-1):
    for j in range(7):
        k = (j+1)%7
        bm.faces.new((verts[i][j], verts[i][k], verts[i+1][k], verts[i+1][j]))
me = bpy.data.meshes.new('trunk'); bm.to_mesh(me); bm.free()
trunk = bpy.data.objects.new('trunk', me); bpy.context.collection.objects.link(trunk)
paint_obj(trunk, lambda c, n: srgb('#644734', 0.85 + 0.22 * max(0, n.z + 0.4)))
woods_parts.append(trunk)

# 4 scalloped organic bough tiers
TIERS = [
    (1.85, 2.45, 2.35, '#255642', '#357253'),
    (3.20, 1.98, 2.15, '#2c634a', '#3f815d'),
    (4.45, 1.45, 1.85, '#347153', '#4b9267'),
    (5.55, 0.92, 1.50, '#3e7f5c', '#5ca372'),
]
for idx, (z0, rad, h, dark_c, light_c) in enumerate(TIERS):
    bm = bmesh.new()
    segs = 10
    base_ring = []
    mid_ring = []
    for j in range(segs):
        a = j / segs * math.tau + idx * 0.35
        # Scalloped bough branches sticking out and slightly drooping
        scallop = 1.0 + 0.16 * (1 if j % 2 == 0 else -0.6)
        dz = -0.18 if j % 2 == 0 else 0.06
        r_out = rad * scallop
        base_ring.append(bm.verts.new((math.cos(a)*r_out, math.sin(a)*r_out, z0 + dz)))
        mid_ring.append(bm.verts.new((math.cos(a)*r_out*0.56, math.sin(a)*r_out*0.56, z0 + h*0.52)))
    tip = bm.verts.new((0, 0, z0 + h))
    under = bm.verts.new((0, 0, z0 + 0.25))
    for j in range(segs):
        k = (j+1)%segs
        bm.faces.new((base_ring[j], base_ring[k], mid_ring[k], mid_ring[j]))
        bm.faces.new((mid_ring[j], mid_ring[k], tip))
        bm.faces.new((base_ring[k], base_ring[j], under))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(f'tier_{idx}'); bm.to_mesh(me); bm.free()
    tier = bpy.data.objects.new(f'tier_{idx}', me); bpy.context.collection.objects.link(tier)
    paint_obj(tier, lambda c, n, dc=dark_c, lc=light_c, tz=z0, th=h: srgb(lc if (n.z > 0.22 or c.z > tz + th*0.55) else dc, 0.88 + 0.18 * max(0, n.z + 0.3)))
    woods_parts.append(tier)

woods = join_parts(woods_parts, 'woods', smooth=False)

# ---------- 2. BOG: Fairytale twin toadstools (at (0,0) and (1.4,0)) ----------
bog_parts = []
for mx, my, h, cap_r, lean_x in ((0.0, 0.0, 2.55, 1.55, -0.18), (1.4, 0.0, 1.25, 0.82, 0.14)):
    # Curved organic stem
    bm = bmesh.new()
    segs = 8
    st_levels = [(0.0, 0.34 if h > 2 else 0.22, 0.0),
                 (h*0.35, 0.24 if h > 2 else 0.16, lean_x*0.5),
                 (h*0.72, 0.20 if h > 2 else 0.14, lean_x*0.9),
                 (h*0.95, 0.28 if h > 2 else 0.18, lean_x)]
    srings = []
    for sz, sr, ox in st_levels:
        srings.append([bm.verts.new((mx + ox + math.cos(j/segs*math.tau)*sr, my + math.sin(j/segs*math.tau)*sr, sz)) for j in range(segs)])
    for i in range(len(srings)-1):
        for j in range(segs):
            k = (j+1)%segs
            bm.faces.new((srings[i][j], srings[i][k], srings[i+1][k], srings[i+1][j]))
    me = bpy.data.meshes.new('stem'); bm.to_mesh(me); bm.free()
    stem = bpy.data.objects.new('stem', me); bpy.context.collection.objects.link(stem)
    paint_obj(stem, lambda c, n: srgb('#efe0c6', 0.86 + 0.16 * max(0, n.z + 0.5)))
    bog_parts.append(stem)

    # Domed storybook cap with warm gills underneath
    bm = bmesh.new()
    csegs = 12
    cx, cy, cz = mx + lean_x, my, h * 0.92
    cap_rings = [
        (0.00, cap_r * 1.00),
        (0.24 * cap_r, cap_r * 0.94),
        (0.50 * cap_r, cap_r * 0.68),
        (0.68 * cap_r, cap_r * 0.32),
    ]
    crings = []
    for dz, r in cap_rings:
        ring = []
        for j in range(csegs):
            a = j / csegs * math.tau
            wob = 1.0 + 0.05 * math.sin(a * 3 + mx)
            ring.append(bm.verts.new((cx + math.cos(a)*r*wob, cy + math.sin(a)*r*wob, cz + dz)))
        crings.append(ring)
    top_v = bm.verts.new((cx, cy, cz + 0.76 * cap_r))
    gill_v = bm.verts.new((cx, cy, cz + 0.08))
    for i in range(len(crings)-1):
        for j in range(csegs):
            k = (j+1)%csegs
            bm.faces.new((crings[i][j], crings[i][k], crings[i+1][k], crings[i+1][j]))
    for j in range(csegs):
        k = (j+1)%csegs
        bm.faces.new((crings[-1][j], crings[-1][k], top_v))
        bm.faces.new((crings[0][k], crings[0][j], gill_v))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new('cap'); bm.to_mesh(me); bm.free()
    cap = bpy.data.objects.new('cap', me); bpy.context.collection.objects.link(cap)
    def cap_col(c, n, ccx=cx, ccy=cy, ccz=cz):
        if n.z < -0.25:
            return srgb('#e3c9a6', 0.85)  # gills
        # Cream fairytale spots on cap
        ang = math.atan2(c.y - ccy, c.x - ccx)
        if math.sin(ang * 5.0 + c.z * 6.0) > 0.72 and n.z > 0.15:
            return srgb('#fbf0d9', 0.96)
        return srgb('#9d4e6f' if c.z > ccz + 0.3 else '#7f3c5a', 0.88 + 0.18 * max(0, n.z))
    paint_obj(cap, cap_col)
    bog_parts.append(cap)

bog = join_parts(bog_parts, 'bog', smooth=False)

# ---------- 3. RIDGE: Rugged asymmetric alpine granite spire + shoulder crag + boulder ----------
# Footprint: (0, 0, r=2.8) and (2, z_three=0.5 => y_blender=-0.5, r=1.6)
ridge_parts = []
def make_crag(cx, cy, rad, height, seed_off, skew_x=0.35, skew_y=-0.2):
    bm = bmesh.new()
    segs = 7
    levels = [
        (0.0,           rad * 1.00, 0.0,         0.0),
        (height * 0.28, rad * 0.84, skew_x*0.25, skew_y*0.25),
        (height * 0.56, rad * 0.54, skew_x*0.60, skew_y*0.55),
        (height * 0.82, rad * 0.24, skew_x*0.90, skew_y*0.85),
    ]
    rings = []
    for li, (z, r, ox, oy) in enumerate(levels):
        ring = []
        for j in range(segs):
            a = j / segs * math.tau + li * 0.32 + seed_off
            jag = 0.72 + 0.44 * ((math.sin(a * 2.0 + li * 1.9 + seed_off) + 1) * 0.5)
            dz = (0.28 * math.sin(a * 3.0 + seed_off)) if 0 < li < 3 else 0.0
            ring.append(bm.verts.new((cx + ox + math.cos(a)*r*jag, cy + oy + math.sin(a)*r*jag, max(0.0, z + dz))))
        rings.append(ring)
    apex = bm.verts.new((cx + skew_x * 1.15, cy + skew_y * 1.1, height))
    for i in range(len(rings)-1):
        for j in range(segs):
            k = (j+1)%segs
            bm.faces.new((rings[i][j], rings[i][k], rings[i+1][k], rings[i+1][j]))
    for j in range(segs):
        k = (j+1)%segs
        bm.faces.new((rings[-1][j], rings[-1][k], apex))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new('crag'); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('crag', me); bpy.context.collection.objects.link(o)
    def rock_col(c, n, h=height):
        if c.z > h * 0.62 or (c.z > h * 0.30 and n.z > 0.58):
            return srgb('#f2f9fc', 0.94 + 0.06 * max(0, n.z))
        return srgb('#7992a3' if n.z > 0.18 else '#576c7d', 0.86 + 0.18 * max(0, n.z + 0.3))
    paint_obj(o, rock_col)
    return o

ridge_parts.append(make_crag(0.0, 0.0, 2.45, 5.4, 0.2, 0.45, -0.30))
ridge_parts.append(make_crag(-1.1, 0.7, 1.35, 3.2, 3.1, -0.35, 0.25))
ridge_parts.append(make_crag(2.0, -0.5, 1.55, 2.8, 1.9, 0.28, -0.15))
ridge = join_parts(ridge_parts, 'ridge', smooth=False)

# ---------- 4. SALT: Gleaming hexagonal halite crystal spires ----------
# Footprint: (0,0,r=1.3), (1,0,r=0.85), (-0.8,0,r=0.65)
salt_parts = []
def make_crystal(cx, cy, r, h, tilt_x, tilt_y, tint):
    bm = bmesh.new()
    segs = 6
    b_ring = [bm.verts.new((math.cos(j/segs*math.tau)*r, math.sin(j/segs*math.tau)*r, 0.0)) for j in range(segs)]
    m_ring = [bm.verts.new((math.cos(j/segs*math.tau)*r*0.86, math.sin(j/segs*math.tau)*r*0.86, h*0.76)) for j in range(segs)]
    tip = bm.verts.new((0.0, 0.0, h))
    for j in range(segs):
        k = (j+1)%segs
        bm.faces.new((b_ring[j], b_ring[k], m_ring[k], m_ring[j]))
        bm.faces.new((m_ring[j], m_ring[k], tip))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new('crystal'); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('crystal', me); bpy.context.collection.objects.link(o)
    o.rotation_euler = (tilt_x, tilt_y, 0.3)
    o.location = (cx, cy, -0.15)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint_obj(o, lambda c, n, t=tint, hh=h: srgb('#fff8ef' if c.z > hh*0.6 else t, 0.90 + 0.14 * max(0, n.z + 0.4)))
    return o

salt_parts.append(make_crystal( 0.0,  0.0, 0.82, 3.3,  0.08,  0.14, '#f5decb'))
salt_parts.append(make_crystal( 0.35, 0.25, 0.55, 2.3, -0.20,  0.22, '#f0ccb8'))
salt_parts.append(make_crystal( 1.0,  0.0, 0.62, 2.2,  0.10, -0.34, '#f8e6d6'))
salt_parts.append(make_crystal(-0.8,  0.0, 0.50, 1.7, -0.14,  0.38, '#edd2c1'))
salt_parts.append(make_crystal(-0.25,-0.45, 0.42, 1.4, -0.32, -0.12, '#f9ebdc'))
salt = join_parts(salt_parts, 'salt', smooth=False)

for o in (woods, bog, ridge, salt):
    t = sum(len(p.vertices) - 2 for p in o.data.polygons)
    print(f'landmark {o.name}: {t} tris')

bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_vertex_color='ACTIVE',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)
