# Builds the chibi cow coat: public/models/cute-cow.glb (near), cute-cow-far.glb (one merged mesh)
# and cute-snout.glb (first-person muzzle cut from the same sculpt).
# Round barrel, big head, wide glossy eyes, huge pink muzzle, floppy pink-lined ears, caramel spots.
# Nose toward +Z in Three.js, feet on Y=0.
# Run: blender -b -P art/cute-cow.py -- public/models/cute-cow.glb public/models/cute-cow-far.glb public/models/cute-snout.glb
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

out_near, out_far, out_snout = sys.argv[sys.argv.index('--') + 1:][:3]

# Blender coords: forward = -Y (glTF exports as +Z), up = +Z (glTF +Y), right = +X

def srgb(h):
    return Vector([(int(h[i:i+2], 16) / 255.0) ** 2.2 for i in (1, 3, 5)])

def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)

def mix(a, b, t):
    return a * (1 - t) + b * t

CREAM = srgb('#fbf3e6')
CARAMEL = srgb('#9a5a36')
PINK = srgb('#f6a9b4')
PINK_IN = srgb('#f3a0ad')
ROSE = srgb('#8a4552')
HOOF = srgb('#5a3a28')
HORN = srgb('#f1deb0')
EYE = srgb('#141112')
WHITE = srgb('#ffffff')

def toon(rgb, n):
    # Soft two-tone toon light baked from above-front: warm lit side, rosy-warm shadow.
    lit = smooth(-0.35, 0.15, n.z * 0.8 - n.y * 0.35 + n.x * 0.1)
    shadow = Vector((rgb.x * 0.80, rgb.y * 0.72, rgb.z * 0.70))
    return mix(shadow, rgb * 1.0, 0.25 + 0.75 * lit)

def paint(obj, color_fn, shade=True):
    attr = obj.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    uv = obj.data.uv_layers.new(name='UVMap')
    mw, rot = obj.matrix_world, obj.matrix_world.to_3x3()
    for poly in obj.data.polygons:
        for li in poly.loop_indices:
            v = obj.data.vertices[obj.data.loops[li].vertex_index]
            co = mw @ v.co
            n = (rot @ v.normal).normalized()
            rgb = color_fn(co, n)
            if shade:
                rgb = toon(rgb, n)
            attr.data[li].color = (min(1, rgb.x), min(1, rgb.y), min(1, rgb.z), 1.0)
            uv.data[li].uv = (co.x * 0.7 + co.y * 0.3, co.z * 0.7)

def blob(name, parts, voxel, smooth_iter=12):
    # parts: (center, radii) ellipsoids or ('cap', a, b, r) capsules; unioned by voxel remesh, creases filled by smoothing
    objs = []
    for p in parts:
        if p[0] == 'cap':
            _, a, b, r = p
            a, b = Vector(a), Vector(b)
            bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=r, depth=(b - a).length, location=(a + b) / 2)
            c = bpy.context.object
            c.rotation_euler = (b - a).to_track_quat('Z', 'Y').to_euler()
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
            objs.append(c)
            objs.append(ellipsoid(a, (r, r, r), seg=24, rings=12))
            objs.append(ellipsoid(b, (r, r, r), seg=24, rings=12))
        else:
            objs.append(ellipsoid(Vector(p[0]), p[1], seg=40, rings=24))
    o = join(objs, name)
    m = o.modifiers.new('rm', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = voxel
    sm = o.modifiers.new('sm', 'SMOOTH'); sm.factor = 0.6; sm.iterations = smooth_iter
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier='rm')
    bpy.ops.object.modifier_apply(modifier='sm')
    return o

def ell_surface_y(c, r, x, z, front=-1):
    # y on the front (-Y) side of an axis-aligned ellipsoid at (x, z)
    k = 1 - ((x - c.x) / r[0]) ** 2 - ((z - c.z) / r[2]) ** 2
    return c.y + front * r[1] * math.sqrt(max(0.0, k))

def tidy(obj, ratio=None, floor=False):
    bm = bmesh.new(); bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    if floor:
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        r = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, 0.0), plane_no=(0, 0, 1), clear_inner=True)
        edges = [e for e in r['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
        bmesh.ops.holes_fill(bm, edges=edges)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data); bm.free()
    if ratio:
        m = obj.modifiers.new('dec', 'DECIMATE'); m.ratio = ratio
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier='dec')
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj

def ntris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)

def budget(obj, target):
    # collapse-decimate to about `target` triangles; smooth normals carry the soft contour
    for _ in range(3):
        n = ntris(obj)
        if n <= target:
            break
        m = obj.modifiers.new('dec', 'DECIMATE'); m.ratio = target / n * 0.98
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier='dec')
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj

def ellipsoid(loc, size, rot=(0, 0, 0), seg=16, rings=10):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, radius=1.0, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for p in o.data.polygons:
        p.use_smooth = True
    return o

def tube(name, pts, seg=8, cap=True):
    bm = bmesh.new(); rings = []
    for i, (p, r) in enumerate(pts):
        p = Vector(p)
        d = (Vector(pts[min(i + 1, len(pts) - 1)][0]) - Vector(pts[max(i - 1, 0)][0])).normalized()
        a = d.orthogonal().normalized(); b = d.cross(a)
        rings.append([bm.verts.new(p + (a * math.cos(t) + b * math.sin(t)) * r)
                      for t in (j / seg * math.tau for j in range(seg))])
    for i in range(len(rings) - 1):
        for j in range(seg):
            k = (j + 1) % seg
            bm.faces.new((rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]))
    if cap:
        bm.faces.new(list(reversed(rings[0]))); bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o)
    for p in o.data.polygons:
        p.use_smooth = True
    return o

def join(parts, name):
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = o.data.name = name
    return o

def set_origin(obj, pivot):
    obj.data.transform(Matrix.Translation(-pivot))
    obj.location = pivot

# ---------- shape (world space, Blender coords) ----------
BODY_C, BODY_R = Vector((0.0, 0.04, 0.94)), (0.92, 0.90, 0.56)
BELLY_C, BELLY_R = Vector((0.0, 0.06, 0.64)), (0.84, 0.80, 0.30)   # sag that hangs near the hooves
LEGS = [(-0.47, -0.44), (0.47, -0.44), (-0.47, 0.50), (0.47, 0.50)]
HEAD_PIVOT = Vector((0.0, -0.78, 1.26))   # neck: head nods/turns around here
TAIL_PIVOT = Vector((0.0, 0.90, 1.12))
# Head sculpt, relative to HEAD_PIVOT
SKULL_C, SKULL_R = Vector((0.0, -0.27, 0.20)), (0.52, 0.46, 0.48)
MUZZLE_C, MUZZLE_R = Vector((0.0, -0.60, -0.12)), (0.50, 0.30, 0.31)
EYE_X, EYE_Z = 0.20, 0.26

LEG_R, LEG_TOP = 0.20, 0.40           # stubby legs: only the part below the haunch shows
HAUNCH_R, HAUNCH_Z = (0.25, 0.25, 0.20), 0.50
ROOT_Z = HAUNCH_Z - HAUNCH_R[2] + 0.02  # where the leg disappears under the barrel
HOOF_Z = 0.11

def body_parts():
    parts = [(BODY_C, BODY_R), (BELLY_C, BELLY_R)]
    for x, y in LEGS:
        # the barrel bulges down over each leg root; the leg is a short post tucked up inside it
        parts.append((Vector((x * 0.86, y * 0.90, HAUNCH_Z)), HAUNCH_R))
        parts.append(('cap', (x, y, 0.14), (x, y, LEG_TOP), LEG_R))
    return parts

def tuck_leg_roots(obj):
    # soft inset crease where each leg meets the haunch, so the barrel reads as overhanging the leg
    for v in obj.data.vertices:
        for x, y in LEGS:
            d = math.hypot(v.co.x - x, v.co.y - y)
            if d < LEG_R + 0.10 and v.co.z < HAUNCH_Z:
                k = math.exp(-((v.co.z - ROOT_Z) / 0.035) ** 2) * smooth(LEG_R + 0.10, LEG_R - 0.02, d)
                if k > 1e-3 and d > 1e-4:
                    pull = 0.035 * k
                    v.co.x -= (v.co.x - x) / d * pull
                    v.co.y -= (v.co.y - y) / d * pull
                    v.co.z += 0.015 * k

def head_parts():
    return [(HEAD_PIVOT + SKULL_C, SKULL_R), (HEAD_PIVOT + MUZZLE_C, MUZZLE_R),
            (HEAD_PIVOT + Vector((0, 0.02, -0.08)), (0.30, 0.30, 0.30))]

# Organic caramel spots: (center, radii) in world space
SPOTS = [
    (Vector((0.92, -0.06, 1.00)), Vector((0.40, 0.50, 0.38))),   # big flank patch (right)
    (Vector((-0.92, 0.34, 0.98)), Vector((0.40, 0.42, 0.36))),   # left flank patch
    (Vector((0.18, 0.70, 1.42)), Vector((0.42, 0.30, 0.22))),   # rump saddle
]

def spot_field(co):
    best = 9.0
    for c, r in SPOTS:
        d = Vector(((co.x - c.x) / r.x, (co.y - c.y) / r.y, (co.z - c.z) / r.z)).length
        d += 0.08 * math.sin(co.y * 4.5 + co.z * 3.0 + c.x) + 0.05 * math.sin(co.z * 6.0 - co.y * 3.5)
        best = min(best, d)
    return best

def coat_signed(co):
    # < 0 inside a caramel patch, > 0 on cream
    return spot_field(co) - 1.0

def hoof_signed(co):
    # < 0 on a hoof
    near = min(math.hypot(co.x - x, co.y - y) for x, y in LEGS) < LEG_R + 0.08
    return co.z - HOOF_Z if near else 1.0

def coat(co, n):
    # per-vertex blend, for the far model where there are too few vertices to cut contours
    base = mix(CARAMEL, CREAM, smooth(-0.04, 0.04, coat_signed(co)))
    return mix(base, HOOF, smooth(0.02, -0.02, hoof_signed(co)))

def coat_region(co):
    if hoof_signed(co) < 0:
        return HOOF
    return CARAMEL if coat_signed(co) < 0 else CREAM

def contour_cut(obj, field):
    # insert vertices where `field` crosses zero and split faces along them, so patch borders follow a
    # clean curve instead of zigzagging along whatever edges the decimated mesh happens to have
    bm = bmesh.new(); bm.from_mesh(obj.data)
    val = {v: field(v.co) for v in bm.verts}
    for v in bm.verts:     # nudge values off zero so every crossing is a real split
        if abs(val[v]) < 1e-4:
            val[v] = 1e-4
    new = set()
    for e in [e for e in bm.edges if (val[e.verts[0]] < 0) != (val[e.verts[1]] < 0)]:
        a, b = e.verts
        if a in new or b in new:   # an end already sits on the contour
            continue
        t = val[a] / (val[a] - val[b])
        if t < 0.12:
            a.co = a.co.lerp(b.co, t); val[a] = 0.0; new.add(a); continue
        if t > 0.88:
            b.co = b.co.lerp(a.co, 1 - t); val[b] = 0.0; new.add(b); continue
        _, nv = bmesh.utils.edge_split(e, a, t)
        val[nv] = 0.0; new.add(nv)
    for f in list(bm.faces):
        on = [v for v in f.verts if v in new]
        if len(on) == 2 and not any(e for e in f.edges if on[0] in e.verts and on[1] in e.verts):
            bmesh.utils.face_split(f, on[0], on[1])
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(obj.data); bm.free()
    for p in obj.data.polygons:
        p.use_smooth = True

def paint_regions(obj, region_fn):
    # flat color per face (so cut contours stay crisp), toon light per corner from the smooth normal
    attr = obj.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    uv = obj.data.uv_layers.new(name='UVMap')
    for poly in obj.data.polygons:
        base = region_fn(poly.center)
        for li in poly.loop_indices:
            v = obj.data.vertices[obj.data.loops[li].vertex_index]
            rgb = toon(base, v.normal.normalized())
            attr.data[li].color = (min(1, rgb.x), min(1, rgb.y), min(1, rgb.z), 1.0)
            uv.data[li].uv = (v.co.x * 0.7 + v.co.y * 0.3, v.co.z * 0.7)

def head_col(co, n):
    p = co - HEAD_PIVOT
    m = Vector(((p.x - MUZZLE_C.x) / MUZZLE_R[0], (p.y - MUZZLE_C.y) / MUZZLE_R[1],
                (p.z - MUZZLE_C.z) / MUZZLE_R[2])).length
    return mix(PINK, CREAM, smooth(1.00, 1.08, m))

def on_head(rel_c, r, x, z, out=0.0):
    # point on the front of a head ellipsoid at (x, z), pushed `out` along -Y
    return HEAD_PIVOT + Vector((x, ell_surface_y(rel_c, r, x, z) - out, z))

def build_body(voxel):
    b = blob('body', body_parts(), voxel)
    tuck_leg_roots(b)
    tidy(b, floor=True)
    return b

def build_head_shell(voxel):
    return blob('head', head_parts(), voxel)

def nostrils_and_mouth(seg=10):
    parts = []
    for s in (-1, 1):
        c = on_head(MUZZLE_C, MUZZLE_R, s * 0.16, -0.06, -0.012)
        parts.append(ellipsoid(c, (0.05, 0.03, 0.07), rot=(math.radians(-10), 0, math.radians(s * 25)), seg=seg, rings=seg // 2 + 1))
    pts = []
    for i in range(7):
        x = -0.13 + i * 0.13 / 3
        z = -0.27 + 0.10 * (x / 0.13) ** 2 * 0.25 - 0.012 * math.cos(x / 0.13 * math.pi * 1.5)
        pts.append((on_head(MUZZLE_C, MUZZLE_R, x, z, -0.006), 0.013))
    parts.append(tube('mouth', pts[::2] if seg < 10 else pts, seg=4))
    return parts

def horns(seg=8, tip=True):
    parts = []
    for s in (-1, 1):
        base = HEAD_PIVOT + Vector((s * 0.22, -0.25, 0.58))
        parts.append(tube('horn', [(base, 0.085), (base + Vector((s * 0.02, 0, 0.10)), 0.075),
                                   (base + Vector((s * 0.045, 0, 0.18)), 0.055),
                                   (base + Vector((s * 0.06, 0, 0.23)), 0.03)], seg=seg))
        if tip:
            parts.append(ellipsoid(base + Vector((s * 0.06, 0, 0.23)), (0.032, 0.032, 0.026), seg=8, rings=4))
    return parts

def build_eyes(detail=True):
    parts = []
    for s in (-1, 1):
        c = on_head(SKULL_C, SKULL_R, s * EYE_X, EYE_Z, -0.005)
        e = ellipsoid(c, (0.068, 0.035, 0.092), rot=(0, 0, math.radians(s * 28)),
                      seg=12 if detail else 6, rings=7 if detail else 4)
        paint(e, lambda co, n: EYE, shade=False)
        parts.append(e)
        if detail:
            g = ellipsoid(c + Vector((s * 0.018 + 0.016, -0.030, 0.034)), (0.022, 0.010, 0.026), seg=6, rings=4)
            g2 = ellipsoid(c + Vector((-0.020, -0.034, -0.038)), (0.011, 0.008, 0.012), seg=5, rings=3)
            for o in (g, g2):
                paint(o, lambda co, n: WHITE, shade=False)
            parts += [g, g2]
    eyes = join(parts, 'eyes')
    set_origin(eyes, HEAD_PIVOT + Vector((0, ell_surface_y(SKULL_C, SKULL_R, 0, EYE_Z), EYE_Z)))
    return eyes

def build_ear(s, detail=True):
    root = HEAD_PIVOT + Vector((s * 0.42, -0.24, 0.40))
    ear = ellipsoid(Vector((0.20, 0, 0)), (0.22, 0.05, 0.125), seg=12 if detail else 6, rings=7 if detail else 3)
    for v in ear.data.vertices:
        t = v.co.x / 0.42
        if v.co.y < 0:   # cup the pink front
            v.co.y += 0.035 * max(0.0, 1 - ((v.co.x - 0.22) / 0.18) ** 2 - (v.co.z / 0.10) ** 2)
        v.co.z -= 0.08 * t * t   # floppy droop
    def ear_col(co, n):
        inner = n.y < -0.2 and ((co.x - 0.22) / 0.17) ** 2 + (co.z / 0.085) ** 2 < 1
        return PINK_IN if inner else CARAMEL
    paint(ear, ear_col)
    ear.data.transform(Matrix.Rotation(math.radians(-22), 4, 'Y') @ Matrix.Rotation(math.radians(-15), 4, 'Z'))
    if s < 0:
        ear.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
        ear.data.flip_normals()
    ear.data.transform(Matrix.Translation(root))
    ear.name = ear.data.name = 'earL' if s > 0 else 'earR'
    set_origin(ear, root)
    return ear

def build_tail(detail=True):
    p0 = TAIL_PIVOT
    pts = [(p0 + Vector(d), r) for d, r in (((0, -0.05, 0.02), 0.05), ((0, 0.06, -0.06), 0.042), ((0, 0.13, -0.25), 0.034),
                                            ((0, 0.15, -0.45), 0.03), ((0, 0.14, -0.55), 0.07), ((0, 0.12, -0.67), 0.02))]
    t = tube('tail', pts if detail else pts[::2] + [pts[-1]], seg=6 if detail else 4)
    paint(t, lambda co, n: CARAMEL if co.z < p0.z - 0.47 else CREAM)
    set_origin(t, p0)
    return t

def build_head(voxel, target):
    shell = budget(build_head_shell(voxel), target)
    paint(shell, head_col)
    nm = nostrils_and_mouth()
    for o in nm:
        paint(o, lambda co, n: ROSE)
    hn = horns()
    for o in hn:
        paint(o, lambda co, n: HORN)
    head = join([shell] + nm + hn, 'head')
    set_origin(head, HEAD_PIVOT)
    return head

def add_material(o):
    mat = bpy.data.materials.new(o.name)
    o.data.materials.clear(); o.data.materials.append(mat)

def export(path, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_vertex_color='ACTIVE',
                              export_normals=True, export_texcoords=True, export_materials='EXPORT',
                              use_selection=True, export_apply=True, export_yup=True)

def tris(objs):
    return sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons)

# ---------- near: ~3k triangles, six animated nodes ----------
bpy.ops.wm.read_factory_settings(use_empty=True)
body = budget(build_body(0.05), 1550)
contour_cut(body, coat_signed); contour_cut(body, hoof_signed)
paint_regions(body, coat_region)
head = build_head(0.04, 900)
eyes = build_eyes()
earL, earR = build_ear(1), build_ear(-1)
tail = build_tail()
near = [body, head, eyes, earL, earR, tail]
for o in near:
    add_material(o)
print('cute-cow triangles:', tris(near), {o.name: ntris(o) for o in near})
export(out_near, near)

# ---------- far: one merged mesh under 500 triangles ----------
bpy.ops.wm.read_factory_settings(use_empty=True)
fb = budget(build_body(0.08), 190); paint(fb, coat)
fh = budget(build_head_shell(0.07), 110); paint(fh, head_col)
fparts = [fb, fh, build_eyes(detail=False), build_ear(1, False), build_ear(-1, False), build_tail(False)]
for o in horns(seg=4, tip=False):
    paint(o, lambda co, n: HORN); fparts.append(o)
bpy.ops.object.select_all(action='DESELECT')
for o in fparts:
    o.select_set(True)
bpy.context.view_layer.objects.active = fparts[0]
bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
far = join(fparts, 'cow')
add_material(far)
print('cute-cow-far triangles:', tris([far]))
export(out_far, [far])

# ---------- first-person snout: the muzzle cut from the same head sculpt, under 500 triangles ----------
bpy.ops.wm.read_factory_settings(use_empty=True)
shell = build_head_shell(0.035)
bm = bmesh.new(); bm.from_mesh(shell.data)
cut_y = HEAD_PIVOT.y - 0.52          # keep everything in front of the muzzle root
geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, cut_y, 0), plane_no=(0, 1, 0), clear_outer=True)
bm.to_mesh(shell.data); bm.free()
budget(shell, 330)
paint(shell, head_col)
nm = nostrils_and_mouth(seg=8)
for o in nm:
    paint(o, lambda co, n: ROSE)
sn = join([shell] + nm, 'snout')
# Camera space: muzzle centered on the camera's forward axis, front away from the camera (Blender +Y = Three -Z),
# nostrils up toward the view, about as wide as snout.glb.
m_center = HEAD_PIVOT + MUZZLE_C
sn.data.transform(Matrix.Translation(-m_center))
sn.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))          # cow forward (-Y) -> camera forward (+Y)
sn.data.transform(Matrix.Rotation(math.radians(-28), 4, 'X'))  # tip the top toward the eye
sn.data.transform(Matrix.Scale(0.78, 4))
for p in sn.data.polygons:
    p.use_smooth = True
add_material(sn)
print('cute-snout triangles:', tris([sn]))
export(out_snout, [sn])
