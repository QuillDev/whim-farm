# Builds public/sea-cow.glb: Steller's sea cow, about 9 m long, nose toward +Z in three.js.
# blender -b -P art/sea-cow.py -- public/sea-cow.glb
import bpy, bmesh, math, random, sys
from mathutils import Vector

out = sys.argv[sys.argv.index('--') + 1]
random.seed(1741)
bpy.ops.wm.read_factory_settings(use_empty=True)

# Blender: forward is -Y (glTF export turns that into +Z), up is +Z, the waterline is z=0.
# stations: forward position, half width, half height, centre height
STATIONS = [
    (-4.15, .30, .28, .00), (-3.80, .50, .48, .02), (-3.20, .85, .78, .05), (-2.30, 1.22, 1.05, .05),
    (-1.20, 1.50, 1.22, .02), (0.00, 1.62, 1.30, .00), (1.20, 1.56, 1.25, -.02), (2.20, 1.32, 1.10, -.05),
    (2.90, 0.92, .84, -.02), (3.30, 0.66, .62, .02), (3.70, 0.74, .64, .05), (4.10, 0.66, .56, .00),
    (4.45, 0.52, .44, -.10), (4.66, 0.34, .30, -.16),
]
RING = 28
ALONG = 44

def lerp(a, b, t): return a + (b - a) * t
def station(s):
    # Catmull-Rom through the stations, s in [0, 1] from tail to snout
    f = s * (len(STATIONS) - 1); i = min(int(f), len(STATIONS) - 2); t = f - i
    p = [STATIONS[max(0, min(len(STATIONS) - 1, j))] for j in (i - 1, i, i + 1, i + 2)]
    return [.5 * ((2 * p[1][k]) + (-p[0][k] + p[2][k]) * t + (2 * p[0][k] - 5 * p[1][k] + 4 * p[2][k] - p[3][k]) * t * t
                  + (-p[0][k] + 3 * p[1][k] - 3 * p[2][k] + p[3][k]) * t ** 3) for k in range(4)]

def bark(y, a):
    # long ridged creases plus coarse lumps, like old bark
    return (.018 * math.sin(a * 17 + math.sin(y * 1.3) * 2) + .012 * math.sin(y * 6.1 + a * 5)
            + .008 * random.uniform(-1, 1))

def paint(obj, colour):
    attr = obj.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    for poly in obj.data.polygons:
        c = obj.matrix_world @ poly.center
        rgb = colour(c, poly)
        for li in poly.loop_indices: attr.data[li].color = (*rgb, 1)

def srgb(h, k=1):
    return [((int(h[i:i + 2], 16) / 255 * k) ** 2.2) for i in (1, 3, 5)]

def skin(c, poly):
    # dark brown-grey back, a little paler and browner down the belly, rough per-face variation
    up = max(-1, min(1, c.z / 1.2)); crease = .78 if math.sin(math.atan2(c.z, c.x) * 17 + math.sin(c.y * 1.3) * 2) > .55 else 1
    n = crease * (1 + .07 * math.sin(c.y * 2.3 + c.x * 1.7) + .05 * math.sin(c.y * 7.1 - c.z * 3)) * random.uniform(.97, 1.03)
    base = srgb('#6b6158') if up > -.2 else srgb('#85766a')
    scar = random.random() < .015
    return [v * n * (1.25 if scar else 1) for v in base]

# ---------- body ----------
bm = bmesh.new()
rings = []
for i in range(ALONG + 1):
    s = i / ALONG
    y, w, h, zc = station(s)
    ring = []
    for j in range(RING):
        a = j / RING * math.tau
        r = 1 + bark(y, a)
        # flatter belly, rounder back
        hz = h * (1 if math.sin(a) > 0 else .82)
        ring.append(bm.verts.new((math.cos(a) * w * r, -y, zc + math.sin(a) * hz * r)))
    rings.append(ring)
for i in range(ALONG):
    for j in range(RING):
        k = (j + 1) % RING
        bm.faces.new((rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]))
bm.faces.new(rings[-1])
bm.faces.new(list(reversed(rings[0])))
# deep neck creases
for i, ring in enumerate(rings):
    y = station(i / ALONG)[0]
    if 3.1 < y < 3.5:
        for v in ring: v.co.x *= .97; v.co.z = v.co.z * .97 - .01
me = bpy.data.meshes.new('body'); bm.to_mesh(me); bm.free()
body = bpy.data.objects.new('body', me); bpy.context.collection.objects.link(body)

def snout_pad(c, poly):
    return srgb('#9a8c7e') if c.y < -4.4 and c.z < .0 else skin(c, poly)
paint(body, snout_pad)

parts = [body]

# ---------- flippers: short, stubby, angled down and back ----------
for side in (-1, 1):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=1)
    f = bpy.context.object
    f.scale = (.62, .30, .12)
    f.rotation_euler = (math.radians(10), math.radians(-side * 32), math.radians(side * 25))
    f.location = (side * 1.55, -2.35, -.55)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint(f, lambda c, p: srgb('#564d45'))
    parts.append(f)

# ---------- eyes ----------
for side in (-1, 1):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=6, ring_count=4, radius=.07, location=(side * .66, -3.85, .28))
    e = bpy.context.object; paint(e, lambda c, p: srgb('#141210')); parts.append(e)

# ---------- bristles round the snout ----------
bm = bmesh.new()
for _ in range(46):
    a = random.uniform(math.radians(200), math.radians(340)) if random.random() < .7 else random.uniform(0, math.tau)
    yy = random.uniform(4.45, 4.62)
    _, w, h, zc = station((yy - STATIONS[0][0]) / (STATIONS[-1][0] - STATIONS[0][0]))
    root = Vector((math.cos(a) * w, -yy, zc + math.sin(a) * h))
    out_dir = Vector((math.cos(a), -.6, math.sin(a))).normalized()
    tip = root + out_dir * random.uniform(.10, .18)
    side = out_dir.cross(Vector((0, 0, 1))).normalized() * .012
    v = [bm.verts.new(root + side), bm.verts.new(root - side), bm.verts.new(tip)]
    bm.faces.new(v)
me = bpy.data.meshes.new('bristles'); bm.to_mesh(me); bm.free()
br = bpy.data.objects.new('bristles', me); bpy.context.collection.objects.link(br)
paint(br, lambda c, p: srgb('#d8cdb8')); parts.append(br)

bpy.ops.object.select_all(action='DESELECT')
for p in parts: p.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
body.name = 'seacow'

# ---------- fluke: wide, horizontal, forked; its own node so the game can beat it ----------
half = [(0, .05), (.22, -.02), (.55, -.30), (1.15, -.78), (1.85, -1.22), (2.15, -1.42),
        (1.95, -1.50), (1.35, -1.36), (.75, -1.15), (.28, -.98), (0, -.80)]
outline = half + [(-x, y) for x, y in reversed(half[1:-1])]
bm = bmesh.new()
top = [bm.verts.new((x, -y, .07 * (1 - abs(x) / 2.3))) for x, y in outline]
bot = [bm.verts.new((x, -y, -.07 * (1 - abs(x) / 2.3))) for x, y in outline]
bm.faces.new(top); bm.faces.new(list(reversed(bot)))
n = len(outline)
for i in range(n):
    k = (i + 1) % n
    bm.faces.new((top[i], bot[i], bot[k], top[k]))
bmesh.ops.triangulate(bm, faces=bm.faces[:])
me = bpy.data.meshes.new('fluke'); bm.to_mesh(me); bm.free()
fluke = bpy.data.objects.new('fluke', me); bpy.context.collection.objects.link(fluke)
fluke.location = (0, 4.05, 0)   # pivot at the tail stock
paint(fluke, lambda c, p: srgb('#564d45', random.uniform(.9, 1.08)))
fluke.parent = body

# Flat shading carries the bark: no smooth normals.
for o in (body, fluke):
    for poly in o.data.polygons: poly.use_smooth = False
    mat = bpy.data.materials.new(o.name); o.data.materials.append(mat)

tris = sum(len(p.vertices) - 2 for o in (body, fluke) for p in o.data.polygons)
print('triangles', tris)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_vertex_color='ACTIVE',
                          export_normals=True, export_materials='EXPORT', use_selection=False,
                          export_apply=True, export_yup=True)
