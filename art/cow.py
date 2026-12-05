# Builds public/models/cow.glb (and optional guide variant):
# Cozy painterly stylized Holstein dairy cow, nose toward +Z in Three.js, feet on Y=0.
# Run: blender -b -P art/cow.py -- public/models/cow.glb
import bpy, bmesh, math, random, sys
from mathutils import Vector, Matrix

out = sys.argv[sys.argv.index('--') + 1]
is_guide = '--guide' in sys.argv
random.seed(101 if not is_guide else 202)
bpy.ops.wm.read_factory_settings(use_empty=True)

# Blender coords: forward = -Y (glTF exports as +Z), up = +Z (glTF +Y), right = +X
def srgb(h, k=1.0):
    return [min(1.0, max(0.0, ((int(h[i:i+2], 16) / 255.0) * k) ** 2.2)) for i in (1, 3, 5)]

def catmull_rom(pts, s):
    f = s * (len(pts) - 1)
    i = min(int(f), len(pts) - 2)
    t = f - i
    p = [pts[max(0, min(len(pts) - 1, j))] for j in (i - 1, i, i + 1, i + 2)]
    return [0.5 * ((2*p[1][k]) + (-p[0][k] + p[2][k])*t +
                   (2*p[0][k] - 5*p[1][k] + 4*p[2][k] - p[3][k])*t*t +
                   (-p[0][k] + 3*p[1][k] - 3*p[2][k] + p[3][k])*t*t*t) for k in range(len(pts[0]))]

def loft_tube(name, stations, rings_n=16, along_n=18, flat_belly=0.88):
    bm = bmesh.new()
    rings = []
    for i in range(along_n + 1):
        s = i / along_n
        y, rx, rz, zc = catmull_rom(stations, s)
        ring = []
        for j in range(rings_n):
            a = j / rings_n * math.tau
            ca, sa = math.cos(a), math.sin(a)
            # Soft squircle cross-section for plump, charming cow silhouette
            sq = (abs(ca)**2.4 + abs(sa)**2.4) ** (-1/2.4) * 0.94 + 0.06
            zz = rz * (1.0 if sa >= 0 else flat_belly)
            x = ca * rx * sq
            z = zc + sa * zz * sq
            ring.append(bm.verts.new((x, -y, z)))
        rings.append(ring)
    for i in range(along_n):
        for j in range(rings_n):
            k = (j + 1) % rings_n
            bm.faces.new((rings[i][j], rings[i][k], rings[i+1][k], rings[i+1][j]))
    # Rounded end caps
    for end_ring, flip in ((rings[0], True), (rings[-1], False)):
        center = sum((v.co for v in end_ring), Vector()) / len(end_ring)
        cv = bm.verts.new(center)
        for j in range(rings_n):
            k = (j + 1) % rings_n
            if flip:
                bm.faces.new((cv, end_ring[k], end_ring[j]))
            else:
                bm.faces.new((cv, end_ring[j], end_ring[k]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    return obj

def paint_vertices(obj, color_fn):
    attr = obj.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    uv_layer = obj.data.uv_layers.new(name='UVMap')
    for poly in obj.data.polygons:
        for li in poly.loop_indices:
            v = obj.data.vertices[obj.data.loops[li].vertex_index]
            co = obj.matrix_world @ v.co
            n = (obj.matrix_world.to_3x3() @ v.normal).normalized()
            rgb = color_fn(co, n)
            attr.data[li].color = (rgb[0], rgb[1], rgb[2], 1.0)
            # Triplanar-friendly box UV for subtle fur texture
            if abs(n.x) > abs(n.y) and abs(n.x) > abs(n.z):
                uv_layer.data[li].uv = (co.y * 0.7, co.z * 0.7)
            elif abs(n.y) > abs(n.z):
                uv_layer.data[li].uv = (co.x * 0.7, co.z * 0.7)
            else:
                uv_layer.data[li].uv = (co.x * 0.7, co.y * 0.7)

# Holstein spot blobs in Blender world space (x, y=-forward, z=up)
SPOTS = [
    (Vector((0.46, -0.15, 1.28)), 0.44, (1.0, 1.35, 0.9)),
    (Vector((-0.44, 0.25, 1.18)), 0.48, (1.0, 1.2, 0.95)),
    (Vector((0.35, 0.58, 1.32)), 0.36, (1.0, 1.1, 0.85)),
    (Vector((-0.38, -0.58, 1.30)), 0.34, (1.0, 1.1, 0.9)),
    (Vector((0.05, 0.12, 1.56)), 0.30, (1.2, 1.0, 0.8)),
]

def coat_color(co, n):
    # Pure white base when multiplied by warm cream cow-fur.webp (caramel-cream for trail guides)
    base_hex = '#f4d9b4' if is_guide else '#ffffff'
    spot_hex = '#6e4528' if is_guide else '#2a2725'
    shade = 0.90 + 0.12 * max(-0.4, min(1.0, n.z * 0.6 + 0.4))
    in_spot = False
    for c, r, sc in SPOTS:
        d = Vector(((co.x - c.x)/sc[0], (co.y - c.y)/sc[1], (co.z - c.z)/sc[2])).length
        wobble = 0.04 * math.sin(co.y * 7.0 + co.z * 5.0)
        if d + wobble < r:
            in_spot = True
            break
    belly = 0.94 if co.z < 0.82 else 1.0
    return srgb(spot_hex if in_spot else base_hex, shade * belly)

# ---------- TORSO & NECK ----------
# (forward_y, half_width_x, half_height_z, center_z)
TORSO_STATIONS = [
    (-1.05, 0.18, 0.18, 1.18),
    (-0.92, 0.46, 0.40, 1.16),
    (-0.60, 0.56, 0.49, 1.15),
    ( 0.00, 0.59, 0.52, 1.13),
    ( 0.55, 0.56, 0.50, 1.18),
    ( 0.88, 0.48, 0.44, 1.24),
    ( 1.04, 0.32, 0.30, 1.34),
    ( 1.14, 0.24, 0.24, 1.44),
]
torso = loft_tube('torso', TORSO_STATIONS, rings_n=20, along_n=22, flat_belly=0.92)
paint_vertices(torso, coat_color)
body_parts = [torso]

# ---------- LEGS & HOOVES ----------
LEG_SPOTS = [(-0.33, -0.70), (0.33, -0.70), (-0.33, 0.68), (0.33, 0.68)]
for lx, ly in LEG_SPOTS:
    leg_st = [
        (0.00, 0.135, 0.14, 0.00),
        (0.14, 0.125, 0.13, 0.00),
        (0.18, 0.105, 0.11, 0.00),
        (0.45, 0.115, 0.12, 0.00),
        (0.76, 0.165, 0.175, 0.00),
        (0.95, 0.19, 0.20, 0.00),
    ]
    # Build vertical leg along +Z
    bm = bmesh.new()
    rings = []
    for z_val, rx, ry_w, _ in leg_st:
        ring = []
        for j in range(10):
            a = j / 10 * math.tau
            ring.append(bm.verts.new((lx + math.cos(a)*rx, ly + math.sin(a)*ry_w, z_val)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for j in range(10):
            k = (j + 1) % 10
            bm.faces.new((rings[i][j], rings[i][k], rings[i+1][k], rings[i+1][j]))
    bm.faces.new(list(reversed(rings[0])))
    me = bpy.data.meshes.new('leg'); bm.to_mesh(me); bm.free()
    leg = bpy.data.objects.new('leg', me); bpy.context.collection.objects.link(leg)
    def leg_col(co, n):
        if co.z < 0.16:
            return srgb('#272320', 0.92 + 0.1 * n.z)
        return coat_color(co, n)
    paint_vertices(leg, leg_col)
    body_parts.append(leg)

# ---------- UDDER ----------
bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=1.0, location=(0.0, 0.42, 0.67))
udder = bpy.context.object
udder.scale = (0.24, 0.24, 0.15)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
paint_vertices(udder, lambda co, n: srgb('#f2a7b5', 0.9 + 0.12 * n.z))
body_parts.append(udder)

# Optional cute trail bandana for trail guide cows
if is_guide:
    bpy.ops.mesh.primitive_torus_add(major_radius=0.31, minor_radius=0.075, major_segments=14, minor_segments=6,
                                     location=(0.0, -0.96, 1.32), rotation=(math.radians(52), 0, 0))
    scarf = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint_vertices(scarf, lambda co, n: srgb('#d44d3a', 0.92 + 0.12 * n.z))
    body_parts.append(scarf)

bpy.ops.object.select_all(action='DESELECT')
for p in body_parts: p.select_set(True)
bpy.context.view_layer.objects.active = torso
bpy.ops.object.join()
body = torso
body.name = 'body'

# ---------- HEAD (separate animated node, pivoted at neck (0, -1.14, 1.50)) ----------
HEAD_PIVOT = Vector((0.0, -1.14, 1.50))
# Head stations relative to HEAD_PIVOT, forward = -Y
HEAD_ST = [
    (-0.24, 0.22, 0.22,  0.00),
    (-0.10, 0.34, 0.31,  0.03),
    ( 0.10, 0.35, 0.31,  0.02),
    ( 0.28, 0.31, 0.27, -0.04),
    ( 0.44, 0.32, 0.23, -0.10),
    ( 0.56, 0.29, 0.20, -0.13),
    ( 0.62, 0.16, 0.12, -0.14),
]
skull = loft_tube('skull', HEAD_ST, rings_n=18, along_n=12, flat_belly=0.88)
def head_col(co, n):
    # Snout region is forward (-Y < -0.30)
    if co.y < -0.31:
        return srgb('#f4a6b4', 0.92 + 0.1 * n.z)
    # Cute dark patch over left eye/forehead
    d_patch = Vector((co.x + 0.18, co.y + 0.08, co.z - 0.14)).length
    if d_patch < 0.25:
        return srgb('#6e4528' if is_guide else '#2a2725', 0.9 + 0.12 * n.z)
    return srgb('#f4d9b4' if is_guide else '#ffffff', 0.92 + 0.1 * n.z)
paint_vertices(skull, head_col)
head_parts = [skull]

# Nostrils
for side in (-1, 1):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=6, ring_count=4, radius=0.042, location=(side*0.11, -0.58, -0.09))
    ns = bpy.context.object; ns.scale = (0.85, 0.5, 1.1)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint_vertices(ns, lambda co, n: srgb('#543138'))
    head_parts.append(ns)

# Glossy dark eyes + cute catchlight
for side in (-1, 1):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5, radius=0.062, location=(side*0.26, -0.27, 0.07))
    eye = bpy.context.object
    paint_vertices(eye, lambda co, n: srgb('#191716'))
    head_parts.append(eye)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=5, ring_count=3, radius=0.02, location=(side*0.285, -0.32, 0.095))
    glint = bpy.context.object
    paint_vertices(glint, lambda co, n: srgb('#ffffff'))
    head_parts.append(glint)

# Floppy sculpted ears
for side in (-1, 1):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5, radius=1.0)
    ear = bpy.context.object
    ear.scale = (0.21, 0.09, 0.075)
    ear.rotation_euler = (math.radians(15), math.radians(side * 18), math.radians(-side * 15))
    ear.location = (side * 0.44, -0.02, 0.15)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    ear_hex = '#6e472b' if (is_guide and side < 0) else ('#2c2927' if side < 0 else ('#f5e1be' if is_guide else '#fbf7ee'))
    paint_vertices(ear, lambda co, n, h=ear_hex: srgb('#f2b0bc' if co.y < -0.03 and co.z < 0.14 else h, 0.92 + 0.1 * n.z))
    head_parts.append(ear)

# Curved warm cream horns
for side in (-1, 1):
    bm = bmesh.new()
    h_pts = [
        (side*0.18, 0.02, 0.25, 0.065),
        (side*0.26, 0.03, 0.34, 0.050),
        (side*0.29, -0.01, 0.44, 0.032),
        (side*0.24, -0.04, 0.51, 0.012),
    ]
    hrings = []
    for x, y, z, r in h_pts:
        ring = []
        for j in range(6):
            a = j / 6 * math.tau
            ring.append(bm.verts.new((x + math.cos(a)*r, y + math.sin(a)*r, z)))
        hrings.append(ring)
    for i in range(len(hrings) - 1):
        for j in range(6):
            k = (j + 1) % 6
            bm.faces.new((hrings[i][j], hrings[i][k], hrings[i+1][k], hrings[i+1][j]))
    bm.faces.new(hrings[-1])
    me = bpy.data.meshes.new('horn'); bm.to_mesh(me); bm.free()
    hr = bpy.data.objects.new('horn', me); bpy.context.collection.objects.link(hr)
    paint_vertices(hr, lambda co, n: srgb('#ebd8b0', 0.92 + 0.1 * n.z))
    head_parts.append(hr)

# Bright golden ear tag on right ear
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.56, -0.04, 0.06))
tag = bpy.context.object
tag.scale = (0.04, 0.14, 0.16)
tag.rotation_euler = (0, math.radians(-18), 0)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
paint_vertices(tag, lambda co, n: srgb('#f4c842'))
head_parts.append(tag)

bpy.ops.object.select_all(action='DESELECT')
for p in head_parts: p.select_set(True)
bpy.context.view_layer.objects.active = skull
bpy.ops.object.join()
head = skull
head.name = 'head'
head.location = HEAD_PIVOT

# ---------- TAIL (separate animated node, pivoted at rump (0, 1.00, 1.24)) ----------
TAIL_PIVOT = Vector((0.0, 1.00, 1.24))
bm = bmesh.new()
t_pts = [
    (0.0, 0.00,  0.00, 0.048),
    (0.0, 0.07, -0.18, 0.036),
    (0.0, 0.11, -0.42, 0.028),
    (0.0, 0.13, -0.58, 0.068),
    (0.0, 0.14, -0.74, 0.020),
]
trings = []
for x, y, z, r in t_pts:
    ring = []
    for j in range(6):
        a = j / 6 * math.tau
        ring.append(bm.verts.new((x + math.cos(a)*r, y + math.sin(a)*r, z)))
    trings.append(ring)
for i in range(len(trings) - 1):
    for j in range(6):
        k = (j + 1) % 6
        bm.faces.new((trings[i][j], trings[i][k], trings[i+1][k], trings[i+1][j]))
bm.faces.new(trings[-1])
me = bpy.data.meshes.new('tail'); bm.to_mesh(me); bm.free()
tail = bpy.data.objects.new('tail', me); bpy.context.collection.objects.link(tail)
paint_vertices(tail, lambda co, n: srgb('#2c2927' if co.z < -0.45 else ('#f5e1be' if is_guide else '#fbf7ee')))
tail.location = TAIL_PIVOT

# Smooth shading for cozy sculpted look + material
for o in (body, head, tail):
    for poly in o.data.polygons:
        poly.use_smooth = True
    mat = bpy.data.materials.new(o.name)
    o.data.materials.append(mat)

tris = sum(len(p.vertices) - 2 for o in (body, head, tail) for p in o.data.polygons)
print('cow triangles:', tris, 'guide:', is_guide)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_vertex_color='ACTIVE',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)
