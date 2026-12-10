# Builds public/models/bison.glb:
# Cute plush chibi bison matching the cow v9 bubble look: smooth custom-normal shell,
# crisp contour-cut shaggy dark cape & hooves (no extra body texture sample), towering hump,
# curved crescent horns, glossy chibi eyes and soft rounded muzzle.
# Nose toward +Z in Three.js, feet on Y=0.
# Run: blender -b -P art/bison.py -- public/models/bison.glb
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

out = sys.argv[sys.argv.index('--') + 1]

# Blender coords: forward = -Y (glTF exports as +Z), up = +Z (glTF +Y), right = +X

def srgb(h):
    return Vector([(int(h[i:i+2], 16) / 255.0) ** 2.2 for i in (1, 3, 5)])

def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)

def mix(a, b, t):
    return a * (1 - t) + b * t

# Palette: warm cozy plush bison that harmonizes with cute-cow (cream #fbf3e6, caramel #9a5a36, pink #f6a9b4)
CHESTNUT = srgb('#b27649')   # warm golden-chestnut hindquarters & lower legs
CAPE     = srgb('#613e2a')   # rich dark cocoa-chocolate shaggy front cape, hump, head & beard
HOOF     = srgb('#3b251b')   # dark espresso hooves
MUZZLE   = srgb('#dcaea0')   # soft warm rosy-biscuit plush muzzle
NOSE     = srgb('#4b2c20')   # deep warm cocoa nostrils & cute mouth
EAR_IN   = srgb('#e0a296')   # soft warm rosy-tan inner ear
HORN     = srgb('#f3e3bd')   # warm creamy-ivory curved horns
HORN_TIP = srgb('#7d6654')   # gentle warm-slate horn tips
EYE      = srgb('#141112')
WHITE    = srgb('#ffffff')

def toon(rgb, n):
    # Exact same soft two-tone toon light as cute-cow.py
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
            attr.data[li].color = (min(1.0, rgb.x), min(1.0, rgb.y), min(1.0, rgb.z), 1.0)
            uv.data[li].uv = (co.x * 0.7 + co.y * 0.3, co.z * 0.7)

def ellipsoid(loc, size, rot=(0, 0, 0), seg=16, rings=10):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, radius=1.0, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for p in o.data.polygons:
        p.use_smooth = True
    return o

def tube(name, pts, seg=10, cap=True):
    bm = bmesh.new()
    rings = []
    for i, (p, r) in enumerate(pts):
        p = Vector(p)
        d = (Vector(pts[min(i + 1, len(pts) - 1)][0]) - Vector(pts[max(i - 1, 0)][0])).normalized()
        a = d.orthogonal().normalized()
        b = d.cross(a)
        rings.append([bm.verts.new(p + (a * math.cos(t) + b * math.sin(t)) * r)
                      for t in (j / seg * math.tau for j in range(seg))])
    for i in range(len(rings) - 1):
        for j in range(seg):
            k = (j + 1) % seg
            bm.faces.new((rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]))
    if cap:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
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

def ntris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)

def tidy(obj, floor=False):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    if floor:
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        r = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, 0.0), plane_no=(0, 0, 1), clear_inner=True)
        edges = [e for e in r['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
        bmesh.ops.holes_fill(bm, edges=edges)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj

def budget(obj, target):
    for _ in range(3):
        n = ntris(obj)
        if n <= target:
            break
        m = obj.modifiers.new('dec', 'DECIMATE')
        m.ratio = target / n * 0.98
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier='dec')
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj

def blob(name, parts, voxel, smooth_iter=12):
    objs = []
    for p in parts:
        if p[0] == 'leg':
            _, a, b, r_bot, r_top = p
            a, b = Vector(a), Vector(b)
            objs.append(tube('leg', [(a, r_bot), (a.lerp(b, 0.5), (r_bot + r_top) / 2), (b, r_top)], seg=20))
            objs.append(ellipsoid(a, (r_bot, r_bot, r_bot), seg=20, rings=10))
            objs.append(ellipsoid(b, (r_top, r_top, r_top), seg=20, rings=10))
        else:
            objs.append(ellipsoid(Vector(p[0]), p[1], seg=40, rings=24))
    o = join(objs, name)
    m = o.modifiers.new('rm', 'REMESH')
    m.mode = 'VOXEL'
    m.voxel_size = voxel
    sm = o.modifiers.new('sm', 'SMOOTH')
    sm.factor = 0.6
    sm.iterations = smooth_iter
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier='rm')
    bpy.ops.object.modifier_apply(modifier='sm')
    return o

def bubble_shell(parts, name, voxel, target, floor=False, smooth_iter=12):
    dense = blob(name + '_dense', parts, 0.022, smooth_iter=smooth_iter)
    o = blob(name, parts, voxel, smooth_iter=4)
    sub = o.modifiers.new('sub', 'SUBSURF')
    sub.levels = sub.render_levels = 2
    sw = o.modifiers.new('sw', 'SHRINKWRAP')
    sw.target = dense
    sw.wrap_method = 'NEAREST_SURFACEPOINT'
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier='sub')
    bpy.ops.object.modifier_apply(modifier='sw')
    if floor:
        tidy(dense, floor=True)
        tidy(o, floor=True)
    budget(o, target)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(o.data)
    bm.free()
    return o, dense

def bubble_normals(obj, dense, remove_dense=True):
    for p in obj.data.polygons:
        p.use_smooth = True
    dt = obj.modifiers.new('dt', 'DATA_TRANSFER')
    dt.object = dense
    dt.use_loop_data = True
    dt.data_types_loops = {'CUSTOM_NORMAL'}
    dt.loop_mapping = 'POLYINTERP_NEAREST'
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier='dt')
    if remove_dense:
        bpy.data.objects.remove(dense)

def contour_cut(obj, field):
    # Marching triangles along field==0 so color borders run as smooth curves with zero stair-stepping
    me = obj.data
    me.calc_loop_triangles()
    verts = [v.co.copy() for v in me.vertices]
    val = [field(v) for v in verts]
    val = [x if abs(x) > 1e-5 else 1e-5 for x in val]
    cut = {}
    def mid(i, j):
        k = (min(i, j), max(i, j))
        if k not in cut:
            t = val[i] / (val[i] - val[j])
            verts.append(verts[i].lerp(verts[j], t))
            val.append(0.0)
            cut[k] = len(verts) - 1
        return cut[k]
    tris = []
    for lt in me.loop_triangles:
        a, b, c = lt.vertices
        sa, sb, sc = val[a] < 0, val[b] < 0, val[c] < 0
        if sa == sb == sc:
            tris.append((a, b, c))
            continue
        if sb != sa and sb != sc:
            a, b, c = b, c, a
        elif sc != sa and sc != sb:
            a, b, c = c, a, b
        ab, ac = mid(a, b), mid(a, c)
        tris += [(a, ab, ac), (ab, b, c), (ab, c, ac)]
    new = bpy.data.meshes.new(me.name)
    new.from_pydata([tuple(v) for v in verts], [], tris)
    new.validate()
    old = obj.data
    obj.data = new
    bpy.data.meshes.remove(old)
    for p in obj.data.polygons:
        p.use_smooth = True

def paint_regions(obj, region_fn):
    # Flat albedo per face (no baked light — runtime matcap shades it smoothly using the transferred bubble normals)
    attr = obj.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    uv = obj.data.uv_layers.new(name='UVMap')
    for poly in obj.data.polygons:
        rgb = region_fn([obj.data.vertices[i].co for i in poly.vertices])
        for li in poly.loop_indices:
            v = obj.data.vertices[obj.data.loops[li].vertex_index]
            attr.data[li].color = (min(1.0, rgb.x), min(1.0, rgb.y), min(1.0, rgb.z), 1.0)
            uv.data[li].uv = (v.co.x * 0.7 + v.co.y * 0.3, v.co.z * 0.7)

def set_origin(obj, pivot):
    obj.data.transform(Matrix.Translation(-pivot))
    obj.location = pivot

# ---------- proportions (world space, Blender coords) ----------
LEGS = [
    (-0.56, -0.74, True),
    ( 0.56, -0.74, True),
    (-0.50,  0.74, False),
    ( 0.50,  0.74, False),
]
LEG_FOOT_R = 0.22
HOOF_Z = 0.13

# Head pivot matches runtime u.head.position.y = 1.15 in main.mjs / multiplayer.mjs
HEAD_PIVOT = Vector((0.0, -1.32, 1.15))
TAIL_PIVOT = Vector((0.0,  1.38, 1.38))

SKULL_C,  SKULL_R  = Vector((0.0, -0.30,  0.16)), (0.70, 0.58, 0.60)
MUZZLE_C, MUZZLE_R = Vector((0.0, -0.76, -0.14)), (0.56, 0.34, 0.33)

def body_parts():
    parts = [
        # Cozy warm hindquarters barrel & soft belly sag
        (Vector((0.0,  0.22, 1.14)), (0.90, 1.12, 0.72)),
        (Vector((0.0,  0.12, 0.72)), (0.84, 1.00, 0.36)),
        (Vector((0.0,  0.76, 1.16)), (0.80, 0.62, 0.64)),

        # Towering plush bison shoulder hump & gentle ridge back
        (Vector((0.0, -0.52, 1.78)), (0.96, 0.82, 0.76)),
        (Vector((0.0,  0.04, 1.56)), (0.84, 0.62, 0.54)),

        # Broad fluffy front cape & chest ruff (soft overlapping pillowy wool clouds)
        (Vector((0.0, -0.68, 1.24)), (1.10, 0.78, 0.74)),
        (Vector((0.0, -1.06, 0.94)), (0.76, 0.44, 0.44)),
        (Vector((-0.84, -0.56, 1.38)), (0.36, 0.48, 0.44)),
        (Vector(( 0.84, -0.56, 1.38)), (0.36, 0.48, 0.44)),
        (Vector((-0.80, -0.06, 1.20)), (0.34, 0.40, 0.44)),
        (Vector(( 0.80, -0.06, 1.20)), (0.34, 0.40, 0.44)),
    ]
    for x, y, front in LEGS:
        top = (x * 0.82, y * 0.90, 0.84)
        parts.append(('leg', (x, y, 0.14), top, LEG_FOOT_R, 0.30 if front else 0.27))
        if front:
            parts.append((Vector((x * 0.94, y - 0.03, 0.68)), (0.35, 0.36, 0.40)))
        else:
            parts.append((Vector((x * 0.92, y + 0.06, 0.66)), (0.29, 0.35, 0.38)))
    return parts

def head_parts():
    return [
        (HEAD_PIVOT + SKULL_C,  SKULL_R),
        (HEAD_PIVOT + MUZZLE_C, MUZZLE_R),
        (HEAD_PIVOT + Vector(( 0.00, -0.40,  0.64)), (0.50, 0.40, 0.30)),
        (HEAD_PIVOT + Vector((-0.34, -0.36,  0.54)), (0.32, 0.34, 0.28)),
        (HEAD_PIVOT + Vector(( 0.34, -0.36,  0.54)), (0.32, 0.34, 0.28)),
        (HEAD_PIVOT + Vector((-0.52, -0.28,  0.00)), (0.34, 0.36, 0.34)),
        (HEAD_PIVOT + Vector(( 0.52, -0.28,  0.00)), (0.34, 0.36, 0.34)),
        (HEAD_PIVOT + Vector(( 0.00, -0.50, -0.46)), (0.34, 0.28, 0.28)),
        (HEAD_PIVOT + Vector(( 0.00,  0.08,  0.00)), (0.48, 0.44, 0.46)),
    ]

# ---------- body coat regions (cut smoothly along exact curves) ----------
def cape_signed(co):
    x, y, z = co.x, co.y, co.z
    hump_reach = 0.26 * max(0.0, min(1.0, (z - 1.15) / 0.85))
    scallops = 0.11 * math.sin(z * 7.2 + 0.4) + 0.05 * math.cos(x * 4.5)
    d_body = y - (0.08 + hump_reach + scallops)
    front_dist = min(math.hypot(x + 0.56, y + 0.74), math.hypot(x - 0.56, y + 0.74))
    if front_dist < 0.36 and y < -0.20 and z < 0.62:
        cuff_z = 0.43 + 0.045 * math.sin(math.atan2(y + 0.74, abs(x) - 0.56) * 5.0)
        return max(d_body, cuff_z - z)
    return d_body

def hoof_signed(co):
    near = min(math.hypot(co.x - x, co.y - y) for x, y, _ in LEGS) < LEG_FOOT_R + 0.09
    return co.z - HOOF_Z if near else 1.0

def body_region(cos):
    if sum(hoof_signed(c) for c in cos) < 0:
        return HOOF
    return CAPE if sum(cape_signed(c) for c in cos) < 0 else CHESTNUT

# ---------- head features placed flush on the dense sculpted head surface ----------
def surface_front(dense, x, z, out=0.0):
    origin = HEAD_PIVOT + Vector((x, -2.5, z))
    ok, loc, nor, _ = dense.ray_cast(origin, Vector((0, 1, 0)))
    if ok:
        return loc + nor.normalized() * out
    return HEAD_PIVOT + Vector((x, -0.85 - out, z))

def head_col(co, n):
    p = co - HEAD_PIVOT
    m = Vector(((p.x - MUZZLE_C.x) / MUZZLE_R[0], (p.y - MUZZLE_C.y) / MUZZLE_R[1],
                (p.z - MUZZLE_C.z) / MUZZLE_R[2])).length
    chin_mask = smooth(-0.46, -0.32, p.z)
    t_muzzle = smooth(1.10, 0.95, m) * chin_mask
    return mix(CAPE, MUZZLE, t_muzzle)

def build_eyes(dense):
    parts = []
    for s in (-1, 1):
        c = surface_front(dense, s * 0.28, 0.20, out=0.008)
        e = ellipsoid(c, (0.088, 0.048, 0.116), rot=(0, 0, math.radians(s * 24)), seg=10, rings=6)
        paint(e, lambda co, n: EYE, shade=False)
        parts.append(e)
        g1 = ellipsoid(c + Vector((s * 0.022 + 0.018, -0.042, 0.042)), (0.028, 0.014, 0.034), seg=6, rings=3)
        g2 = ellipsoid(c + Vector((-0.024, -0.046, -0.046)), (0.014, 0.010, 0.016), seg=5, rings=3)
        for g in (g1, g2):
            paint(g, lambda co, n: WHITE, shade=False)
        parts += [g1, g2]
    return parts

def build_nostrils_and_mouth(dense):
    parts = []
    for s in (-1, 1):
        c = surface_front(dense, s * 0.19, -0.08, out=0.004)
        ns = ellipsoid(c, (0.060, 0.036, 0.078), rot=(math.radians(-10), 0, math.radians(s * 26)), seg=8, rings=5)
        paint(ns, lambda co, n: NOSE)
        parts.append(ns)
    pts = []
    for i in range(7):
        x = -0.15 + i * 0.30 / 6
        z = -0.28 + 0.028 * (x / 0.15) ** 2 - 0.015 * math.cos(x / 0.15 * math.pi * 1.5)
        pts.append((surface_front(dense, x, z, out=0.005), 0.016))
    mouth = tube('mouth', pts, seg=5)
    paint(mouth, lambda co, n: NOSE)
    parts.append(mouth)
    return parts

def catmull_rom_4d(pts, steps):
    out = []
    m = len(pts)
    for k in range(steps):
        u = k / (steps - 1) * (m - 1)
        i = min(int(u), m - 2)
        t = u - i
        p0, p1, p2, p3 = (pts[max(0, min(m - 1, j))] for j in (i - 1, i, i + 1, i + 2))
        v = [0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t
                    + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t * t * t) for c in range(4)]
        out.append((Vector(v[:3]), v[3]))
    return out

def build_horns():
    parts = []
    for s in (-1, 1):
        ctrl = [
            (HEAD_PIVOT.x + s * 0.42, HEAD_PIVOT.y - 0.25, HEAD_PIVOT.z + 0.46, 0.118),
            (HEAD_PIVOT.x + s * 0.68, HEAD_PIVOT.y - 0.29, HEAD_PIVOT.z + 0.50, 0.100),
            (HEAD_PIVOT.x + s * 0.88, HEAD_PIVOT.y - 0.35, HEAD_PIVOT.z + 0.62, 0.080),
            (HEAD_PIVOT.x + s * 0.94, HEAD_PIVOT.y - 0.39, HEAD_PIVOT.z + 0.80, 0.060),
            (HEAD_PIVOT.x + s * 0.88, HEAD_PIVOT.y - 0.40, HEAD_PIVOT.z + 0.96, 0.042),
            (HEAD_PIVOT.x + s * 0.77, HEAD_PIVOT.y - 0.39, HEAD_PIVOT.z + 1.07, 0.028),
        ]
        pts = catmull_rom_4d(ctrl, 11)
        h = tube('horn', pts, seg=8, cap=True)
        tip = ellipsoid(pts[-1][0], (0.029, 0.029, 0.029), seg=8, rings=4)
        for o in (h, tip):
            paint(o, lambda co, n: mix(HORN, HORN_TIP, smooth(HEAD_PIVOT.z + 0.84, HEAD_PIVOT.z + 1.08, co.z)))
            parts.append(o)
    return parts

def build_ears():
    parts = []
    for s in (-1, 1):
        root = HEAD_PIVOT + Vector((s * 0.58, -0.20, 0.26))
        ear = ellipsoid(Vector((0.18, 0, 0)), (0.20, 0.12, 0.055), rot=(math.pi / 2, 0, 0), seg=10, rings=6)
        for v in ear.data.vertices:
            t = v.co.x / 0.38
            if v.co.y < 0:
                v.co.y += 0.032 * max(0.0, 1 - ((v.co.x - 0.19) / 0.15) ** 2 - (v.co.z / 0.09) ** 2)
            v.co.z -= 0.06 * t * t
        def ear_col(co, n):
            r = math.sqrt(((co.x - 0.18) / 0.145) ** 2 + (co.z / 0.085) ** 2)
            t = smooth(1.15, 0.78, r) * smooth(0.012, -0.012, co.y)
            return mix(CAPE, EAR_IN, t)
        paint(ear, ear_col)
        ear.data.transform(Matrix.Rotation(math.radians(-18), 4, 'Y') @ Matrix.Rotation(math.radians(-18), 4, 'Z'))
        if s < 0:
            ear.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
            ear.data.flip_normals()
        ear.data.transform(Matrix.Translation(root))
        parts.append(ear)
    return parts

def build_tail():
    p0 = TAIL_PIVOT
    pts = [
        (p0 + Vector((0, -0.08,  0.02)), 0.056),
        (p0 + Vector((0,  0.12, -0.08)), 0.044),
        (p0 + Vector((0,  0.22, -0.28)), 0.035),
        (p0 + Vector((0,  0.25, -0.48)), 0.032),
        (p0 + Vector((0,  0.24, -0.58)), 0.086),
        (p0 + Vector((0,  0.22, -0.70)), 0.062),
        (p0 + Vector((0,  0.21, -0.78)), 0.022),
    ]
    t = tube('tail', pts, seg=6)
    paint(t, lambda co, n: mix(CAPE, CHESTNUT, smooth(p0.z - 0.56, p0.z - 0.44, co.z)))
    set_origin(t, p0)
    return t

def add_material(o):
    mat = bpy.data.materials.new(o.name)
    o.data.materials.clear()
    o.data.materials.append(mat)

# ---------- assemble (lean ~2.5k tris, smooth dense-sculpt custom normals, zero extra body texture!) ----------
NEAR_BODY_TRIS, NEAR_HEAD_TRIS = 1100, 820
bpy.ops.wm.read_factory_settings(use_empty=True)

body, body_dense = bubble_shell(body_parts(), 'body', 0.095, NEAR_BODY_TRIS, floor=True, smooth_iter=12)
contour_cut(body, cape_signed)
contour_cut(body, hoof_signed)
bubble_normals(body, body_dense)
paint_regions(body, body_region)
body.name = body.data.name = 'body'
add_material(body)

head_shell, head_dense = bubble_shell(head_parts(), 'head', 0.075, NEAR_HEAD_TRIS, floor=False, smooth_iter=12)
bubble_normals(head_shell, head_dense, remove_dense=False)
paint(head_shell, head_col, shade=True)
eyes = build_eyes(head_dense)
nm = build_nostrils_and_mouth(head_dense)
horns = build_horns()
ears = build_ears()
bpy.data.objects.remove(head_dense)
head = join([head_shell] + eyes + nm + horns + ears, 'head')
set_origin(head, HEAD_PIVOT)
add_material(head)

tail = build_tail()
add_material(tail)

objs = [body, head, tail]
print('cute-bison triangles:', sum(ntris(o) for o in objs), {o.name: ntris(o) for o in objs})
bpy.ops.object.select_all(action='DESELECT')
for o in objs:
    o.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=out,
    export_format='GLB',
    export_vertex_color='ACTIVE',
    export_normals=True,
    export_texcoords=True,
    export_materials='EXPORT',
    use_selection=True,
    export_apply=True,
    export_yup=True,
)
