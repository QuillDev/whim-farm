# Builds public/models/bison.glb:
# Imposing shaggy storybook bison (BISON1), nose toward +Z in Three.js, feet on Y=0.
# Run: blender -b -P art/bison.py -- public/models/bison.glb
import bpy, bmesh, math, random, sys
from mathutils import Vector

out = sys.argv[sys.argv.index('--') + 1]
random.seed(1889)
bpy.ops.wm.read_factory_settings(use_empty=True)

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

def loft_shaggy(name, stations, rings_n=14, along_n=16, shag_fn=None):
    bm = bmesh.new()
    rings = []
    for i in range(along_n + 1):
        s = i / along_n
        y, rx, rz, zc = catmull_rom(stations, s)
        ring = []
        for j in range(rings_n):
            a = j / rings_n * math.tau
            ca, sa = math.cos(a), math.sin(a)
            shag = shag_fn(y, a, s) if shag_fn else 1.0
            x = ca * rx * shag
            z = zc + sa * rz * shag
            ring.append(bm.verts.new((x, -y, z)))
        rings.append(ring)
    for i in range(along_n):
        for j in range(rings_n):
            k = (j + 1) % rings_n
            bm.faces.new((rings[i][j], rings[i][k], rings[i+1][k], rings[i+1][j]))
    for end_ring, flip in ((rings[0], True), (rings[-1], False)):
        center = sum((v.co for v in end_ring), Vector()) / len(end_ring)
        cv = bm.verts.new(center)
        for j in range(rings_n):
            k = (j + 1) % rings_n
            bm.faces.new((cv, end_ring[k], end_ring[j]) if flip else (cv, end_ring[j], end_ring[k]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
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
            if abs(n.x) > abs(n.y) and abs(n.x) > abs(n.z):
                uv_layer.data[li].uv = (co.y * 0.55, co.z * 0.55)
            elif abs(n.y) > abs(n.z):
                uv_layer.data[li].uv = (co.x * 0.55, co.z * 0.55)
            else:
                uv_layer.data[li].uv = (co.x * 0.55, co.y * 0.55)

# ---------- MASSIVE BISON TORSO WITH SHAGGY SHOULDER HUMP ----------
BISON_TORSO = [
    (-1.52, 0.24, 0.24, 1.38),
    (-1.32, 0.62, 0.54, 1.36),
    (-0.85, 0.72, 0.62, 1.36),
    (-0.20, 0.78, 0.72, 1.46),
    ( 0.40, 0.96, 0.94, 1.66),  # towering shaggy hump
    ( 0.85, 1.02, 0.96, 1.62),  # massive cape & shoulders
    ( 1.25, 0.84, 0.76, 1.42),
    ( 1.50, 0.52, 0.48, 1.24),
]
def torso_shag(y, a, s):
    # Extra woolly tuft lumps across the front cape/hump (y > 0)
    if y > -0.1:
        return 1.0 + 0.055 * math.sin(a * 7 + y * 5.0) + 0.03 * math.cos(a * 11 - y * 3.0)
    return 1.0 + 0.02 * math.sin(a * 5 + y * 4.0)

torso = loft_shaggy('torso', BISON_TORSO, rings_n=14, along_n=16, shag_fn=torso_shag)
def bison_fur(co, n):
    # Vertex colors act as bright tint multipliers over bison-fur.webp so wool texture shines clearly!
    shade = 0.88 + 0.14 * max(-0.3, min(1.0, n.z * 0.6 + 0.4))
    tuft = 0.94 + 0.08 * math.sin(co.y * 9.0 + co.x * 6.0 + co.z * 7.0)
    if co.y < -0.15:  # front cape & hump (warm golden-chestnut top, deeper mane lower)
        hex_c = '#ffe0b8' if co.z > 1.55 else '#c49d7e'
    else:
        hex_c = '#e6be98'
    return srgb(hex_c, shade * tuft)
paint_vertices(torso, bison_fur)
body_parts = [torso]

# ---------- SHAGGY FRONT CHAPS & LEGS ----------
for lx, ly, front in ((-0.52, -0.95, True), (0.52, -0.95, True), (-0.48, 1.05, False), (0.48, 1.05, False)):
    leg_st = [
        (0.00, 0.17, 0.18),
        (0.18, 0.16, 0.17),
        (0.24, 0.135, 0.14),
        (0.55, 0.24 if front else 0.155, 0.25 if front else 0.165),
        (0.88, 0.32 if front else 0.22, 0.34 if front else 0.23),
        (1.18, 0.34 if front else 0.25, 0.36 if front else 0.26),
    ]
    bm = bmesh.new(); rings = []
    for z_val, rx, ry_w in leg_st:
        ring = []
        for j in range(10):
            a = j / 10 * math.tau
            sh = 1.0 + (0.08 * math.sin(a * 5 + z_val * 6) if front and z_val > 0.45 else 0.0)
            ring.append(bm.verts.new((lx + math.cos(a)*rx*sh, ly + math.sin(a)*ry_w*sh, z_val)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for j in range(10):
            k = (j + 1) % 10
            bm.faces.new((rings[i][j], rings[i][k], rings[i+1][k], rings[i+1][j]))
    bm.faces.new(list(reversed(rings[0])))
    me = bpy.data.meshes.new('leg'); bm.to_mesh(me); bm.free()
    leg = bpy.data.objects.new('leg', me); bpy.context.collection.objects.link(leg)
    paint_vertices(leg, lambda co, n, f=front: srgb('#54463e' if co.z < 0.20 else ('#b89274' if f and co.z > 0.45 else '#d9b28e'), 0.92 + 0.1*n.z))
    body_parts.append(leg)

bpy.ops.object.select_all(action='DESELECT')
for p in body_parts: p.select_set(True)
bpy.context.view_layer.objects.active = torso
bpy.ops.object.join()
body = torso
body.name = 'body'

# ---------- HEAVY SHAGGY HEAD (pivoted at (0, -1.52, 1.24)) ----------
HEAD_PIVOT = Vector((0.0, -1.52, 1.24))
HEAD_ST = [
    (-0.28, 0.38, 0.38,  0.05),
    (-0.04, 0.56, 0.54,  0.06),  # massive woolly brow
    ( 0.22, 0.54, 0.50,  0.00),
    ( 0.44, 0.44, 0.38, -0.14),
    ( 0.62, 0.34, 0.26, -0.24),  # dark muzzle
    ( 0.72, 0.18, 0.15, -0.27),
]
skull = loft_shaggy('skull', HEAD_ST, rings_n=12, along_n=10,
                    shag_fn=lambda y, a, s: 1.0 + (0.07 * math.sin(a * 7 + y * 8) if y < 0.38 else 0.0))
def skull_col(co, n):
    if co.y < -0.48:
        return srgb('#786358', 0.92 + 0.1 * n.z)
    return srgb('#c29c7e' if co.z > -0.05 else '#d9b290', 0.90 + 0.12 * n.z)
paint_vertices(skull, skull_col)
head_parts = [skull]

# Thick shaggy chin beard
BEARD_ST = [
    (0.0, 0.28, 0.20, 0.0),
    (0.22, 0.24, 0.18, 0.0),
    (0.45, 0.15, 0.12, 0.0),
    (0.62, 0.05, 0.04, 0.0),
]
bm = bmesh.new(); brings = []
for z_off, rx, ry_w, _ in BEARD_ST:
    ring = []
    for j in range(8):
        a = j / 8 * math.tau
        ring.append(bm.verts.new((math.cos(a)*rx, -0.26 + math.sin(a)*ry_w, -0.26 - z_off)))
    brings.append(ring)
for i in range(len(brings)-1):
    for j in range(8):
        k = (j+1)%8
        bm.faces.new((brings[i][j], brings[i][k], brings[i+1][k], brings[i+1][j]))
bm.faces.new(brings[-1])
me = bpy.data.meshes.new('beard'); bm.to_mesh(me); bm.free()
beard = bpy.data.objects.new('beard', me); bpy.context.collection.objects.link(beard)
paint_vertices(beard, lambda co, n: srgb('#ad876a', 0.92 + 0.1*n.z))
head_parts.append(beard)

# Fierce eyes
for side in (-1, 1):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=7, ring_count=4, radius=0.068, location=(side*0.40, -0.35, -0.02))
    eye = bpy.context.object
    paint_vertices(eye, lambda co, n: srgb('#140d0a'))
    head_parts.append(eye)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=5, ring_count=3, radius=0.024, location=(side*0.44, -0.40, 0.005))
    gl = bpy.context.object
    paint_vertices(gl, lambda co, n: srgb('#ffcf87'))
    head_parts.append(gl)

# Curved crescent horns
for side in (-1, 1):
    bm = bmesh.new()
    h_pts = [
        (side*0.40, -0.10, 0.24, 0.095),
        (side*0.64, -0.14, 0.28, 0.080),
        (side*0.78, -0.20, 0.44, 0.056),
        (side*0.74, -0.24, 0.64, 0.032),
        (side*0.62, -0.24, 0.76, 0.012),
    ]
    hrings = []
    for x, y, z, r in h_pts:
        ring = []
        for j in range(7):
            a = j / 7 * math.tau
            ring.append(bm.verts.new((x + math.cos(a)*r, y + math.sin(a)*r, z)))
        hrings.append(ring)
    for i in range(len(hrings) - 1):
        for j in range(7):
            k = (j + 1) % 7
            bm.faces.new((hrings[i][j], hrings[i][k], hrings[i+1][k], hrings[i+1][j]))
    bm.faces.new(hrings[-1])
    me = bpy.data.meshes.new('horn'); bm.to_mesh(me); bm.free()
    hr = bpy.data.objects.new('horn', me); bpy.context.collection.objects.link(hr)
    paint_vertices(hr, lambda co, n: srgb('#d9c9b2' if co.z > 0.58 else '#ffffff', 1.0))
    head_parts.append(hr)

bpy.ops.object.select_all(action='DESELECT')
for p in head_parts: p.select_set(True)
bpy.context.view_layer.objects.active = skull
bpy.ops.object.join()
head = skull
head.name = 'head'
head.location = HEAD_PIVOT

# ---------- TAIL (pivoted at (0, 1.44, 1.46)) ----------
bm = bmesh.new()
t_pts = [(0,0,0,0.055), (0,0.10,-0.20,0.040), (0,0.16,-0.45,0.032), (0,0.18,-0.62,0.085), (0,0.19,-0.78,0.025)]
trings = []
for x, y, z, r in t_pts:
    ring = [bm.verts.new((x + math.cos(j/6*math.tau)*r, y + math.sin(j/6*math.tau)*r, z)) for j in range(6)]
    trings.append(ring)
for i in range(len(trings)-1):
    for j in range(6):
        k = (j+1)%6
        bm.faces.new((trings[i][j], trings[i][k], trings[i+1][k], trings[i+1][j]))
bm.faces.new(trings[-1])
me = bpy.data.meshes.new('tail'); bm.to_mesh(me); bm.free()
tail = bpy.data.objects.new('tail', me); bpy.context.collection.objects.link(tail)
paint_vertices(tail, lambda co, n: srgb('#997458' if co.z < -0.48 else '#d9b28e'))
tail.location = Vector((0.0, 1.44, 1.46))

for o in (body, head, tail):
    for poly in o.data.polygons:
        poly.use_smooth = False  # slight painterly faceted wool look!
    mat = bpy.data.materials.new(o.name)
    o.data.materials.append(mat)

tris = sum(len(p.vertices) - 2 for o in (body, head, tail) for p in o.data.polygons)
print('bison triangles:', tris)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_vertex_color='ACTIVE',
                          export_normals=True, export_texcoords=True, export_materials='EXPORT',
                          use_selection=False, export_apply=True, export_yup=True)
