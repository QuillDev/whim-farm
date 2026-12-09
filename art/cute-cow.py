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
        if p[0] == 'leg':
            _, a, b = p
            a, b = Vector(a), Vector(b)
            objs.append(tube('leg', [(a, LEG_FOOT_R), (a.lerp(b, 0.5), (LEG_FOOT_R + LEG_TOP_R) / 2), (b, LEG_TOP_R)], seg=20))
            objs.append(ellipsoid(a, (LEG_FOOT_R, LEG_FOOT_R, LEG_FOOT_R), seg=20, rings=10))
            objs.append(ellipsoid(b, (LEG_TOP_R, LEG_TOP_R, LEG_TOP_R), seg=20, rings=10))
        elif p[0] == 'cap':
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

def grow_head(obj):
    # scale a head part (built at sculpt size) about the neck pivot, keeping its own pivot on the same spot
    piv = obj.location.copy()
    world = [piv + v.co for v in obj.data.vertices]   # parts are only translated (matrix_world may be stale)
    new_piv = HEAD_PIVOT + (piv - HEAD_PIVOT) * HEAD_SCALE
    for v, w in zip(obj.data.vertices, world):
        v.co = HEAD_PIVOT + (w - HEAD_PIVOT) * HEAD_SCALE - new_piv
    obj.location = new_piv
    return obj

def bubble_shell(parts, name, voxel, target, floor=False):
    # near-model surface: coarse voxel cage, level-2 subdivision snapped onto a dense smooth sculpt, then
    # collapse-optimized to `target` triangles; shading uses the dense sculpt's normals so it reads as one bubble
    dense = blob(name + '_dense', parts, 0.02)
    o = blob(name, parts, voxel, smooth_iter=4)
    sub = o.modifiers.new('sub', 'SUBSURF'); sub.levels = sub.render_levels = 2
    sw = o.modifiers.new('sw', 'SHRINKWRAP'); sw.target = dense; sw.wrap_method = 'NEAREST_SURFACEPOINT'
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier='sub')
    bpy.ops.object.modifier_apply(modifier='sw')
    if floor:
        tidy(dense, floor=True)
        tidy(o, floor=True)
    budget(o, target)
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(o.data); bm.free()
    return o, dense

def bubble_normals(obj, dense):
    for p in obj.data.polygons:
        p.use_smooth = True
    dt = obj.modifiers.new('dt', 'DATA_TRANSFER'); dt.object = dense
    dt.use_loop_data = True; dt.data_types_loops = {'CUSTOM_NORMAL'}; dt.loop_mapping = 'POLYINTERP_NEAREST'
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier='dt')
    bpy.data.objects.remove(dense)

# ---------- coat texture (near body): flat albedo baked from the patch outlines ----------
import numpy as np

def _loop_arrays(loop):
    a = np.array([(v.x, v.y) for v in loop]); b = np.roll(a, 1, axis=0)
    return a, b

def _signed_dist_np(loop, q):
    a, b = _loop_arrays(loop)
    ab = b - a                                            # S x 2
    qa = q[:, None, :] - a[None, :, :]                    # N x S x 2
    t = np.clip((qa * ab[None]).sum(-1) / (ab * ab).sum(-1)[None], 0, 1)
    d = np.sqrt(((qa - ab[None] * t[..., None]) ** 2).sum(-1)).min(1)
    ay, by = a[:, 1][None], b[:, 1][None]
    qy, qx = q[:, 1:2], q[:, 0:1]
    with np.errstate(divide='ignore', invalid='ignore'):
        xc = (b[:, 0] - a[:, 0])[None] * (qy - ay) / (by - ay) + a[:, 0][None]
    cross = ((ay > qy) != (by > qy)) & (qx < xc)
    inside = cross.sum(1) % 2 == 1
    return np.where(inside, -d, d)

def coat_signed_np(P):
    z0, z1, p0, p1 = PATCH_Z
    x, y, z = P[:, 0], P[:, 1] * PATCH_Y, p0 + (P[:, 2] - z0) * (p1 - p0) / (z1 - z0)
    best = np.full(len(P), 9.0)
    for loop, view, side in PATCHES:
        if view == 'side':
            d = _signed_dist_np(loop, np.stack([y, z], 1)) + np.maximum(0, 0.25 - x * side) * 2
        else:
            d = _signed_dist_np(loop, np.stack([x, y], 1)) + np.maximum(0, 1.10 - z) * 2
        best = np.minimum(best, d)
    return best

def hoof_signed_np(P):
    near = np.min([np.hypot(P[:, 0] - x, P[:, 1] - y) for x, y in LEGS], axis=0) < LEG_FOOT_R + 0.08
    return np.where(near, P[:, 2] - HOOF_Z, 1.0)

def hexrgb(h):
    return np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)])

def bake_coat(obj, size=512, path='/tmp/cute-cow-coat.png'):
    # UV-unwrap, then rasterize every UV triangle and color each texel from its 3D point on the body,
    # so the patch curves are smooth at any triangle count and normals stay continuous across them
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action='DESELECT'); obj.select_set(True)
    for u in list(obj.data.uv_layers):
        obj.data.uv_layers.remove(u)
    obj.data.uv_layers.new(name='UVMap')
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.02)
    bpy.ops.object.mode_set(mode='OBJECT')
    me = obj.data; me.calc_loop_triangles()
    uvs = me.uv_layers[0].data
    pos = np.zeros((size, size, 3)); hit = np.zeros((size, size), bool)
    for lt in me.loop_triangles:
        U = np.array([uvs[l].uv[:] for l in lt.loops]) * size - 0.5
        V = np.array([me.vertices[i].co[:] for i in lt.vertices])
        x0, y0 = np.floor(U.min(0)).astype(int) - 1; x1, y1 = np.ceil(U.max(0)).astype(int) + 1
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size - 1), min(y1, size - 1)
        if x1 < x0 or y1 < y0: continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        q = np.stack([gx.ravel(), gy.ravel()], 1).astype(float)
        (ax, ay), (bx, by), (cx, cy) = U
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(den) < 1e-12: continue
        w0 = ((by - cy) * (q[:, 0] - cx) + (cx - bx) * (q[:, 1] - cy)) / den
        w1 = ((cy - ay) * (q[:, 0] - cx) + (ax - cx) * (q[:, 1] - cy)) / den
        w2 = 1 - w0 - w1
        m = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        W = np.stack([w0, w1, w2], 1)[m]
        px, py = gx.ravel()[m], gy.ravel()[m]
        pos[py, px] = W @ V; hit[py, px] = True
    P = pos[hit]
    cs, hs = coat_signed_np(P), hoof_signed_np(P)
    aa = 0.006                                              # antialias width in world units (about a texel)
    tc = np.clip(0.5 + cs / aa, 0, 1)[:, None]
    th = np.clip(0.5 - hs / aa, 0, 1)[:, None]
    col = hexrgb('#9a5a36') * (1 - tc) + hexrgb('#fbf3e6') * tc
    col = col * (1 - th) + hexrgb('#5a3a28') * th
    img = np.zeros((size, size, 3)); img[hit] = col
    for _ in range(6):                                      # bleed past UV island edges so filtering never sees black
        grown = hit.copy(); acc = np.zeros_like(img); cnt = np.zeros((size, size))
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            sh = np.roll(np.roll(hit, dy, 0), dx, 1); si = np.roll(np.roll(img, dy, 0), dx, 1)
            acc += si * sh[..., None]; cnt += sh
        new = (~hit) & (cnt > 0)
        img[new] = acc[new] / cnt[new][:, None]; hit = hit | new
    im = bpy.data.images.new('cute-cow-coat', size, size, alpha=False)
    im.colorspace_settings.name = 'sRGB'
    rgba = np.concatenate([img, np.ones((size, size, 1))], 2)
    im.pixels.foreach_set(rgba.astype(np.float32).ravel())
    im.filepath_raw = path; im.file_format = 'PNG'; im.save()
    # white vertex colors (multiplied by the texture at runtime), material with the coat as base color
    attr = me.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    for d in attr.data:
        d.color = (1, 1, 1, 1)
    mat = bpy.data.materials.new('body'); mat.use_nodes = True
    nt = mat.node_tree; tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = im
    nt.links.new(tex.outputs['Color'], nt.nodes['Principled BSDF'].inputs['Base Color'])
    me.materials.clear(); me.materials.append(mat)
    return im

def set_origin(obj, pivot):
    obj.data.transform(Matrix.Translation(-pivot))
    obj.location = pivot

# ---------- shape (world space, Blender coords) ----------
BODY_C, BODY_R = Vector((0.0, 0.04, 1.04)), (0.92, 1.04, 0.72)   # long round barrel, about 1.4x as long as tall
BELLY_C, BELLY_R = Vector((0.0, 0.06, 0.62)), (0.84, 0.92, 0.32)   # sag that hangs near the hooves
LEGS = [(-0.47, -0.52), (0.47, -0.52), (-0.47, 0.58), (0.47, 0.58)]
HEAD_PIVOT = Vector((0.0, -1.02, 1.22))
HEAD_SCALE = 1.32   # big chibi head: skull+muzzle about as tall as the barrel   # neck: head nods/turns around here
TAIL_PIVOT = Vector((0.0, 1.06, 1.36))
# Head sculpt, relative to HEAD_PIVOT
SKULL_C, SKULL_R = Vector((0.0, -0.27, 0.20)), (0.52, 0.46, 0.48)
MUZZLE_C, MUZZLE_R = Vector((0.0, -0.60, -0.12)), (0.50, 0.30, 0.31)
EYE_X, EYE_Z = 0.20, 0.26

LEG_FOOT_R, LEG_TOP_R = 0.20, 0.27   # thick legs that flare up into the barrel like the ref, no ledge
HOOF_Z = 0.11

def body_parts():
    parts = [(BODY_C, BODY_R), (BELLY_C, BELLY_R)]
    for x, y in LEGS:
        front = y < 0
        top = (x * 0.80, y * 0.88, 0.74)
        parts.append(('leg', (x, y, 0.13), top))
        # shoulder (front) and haunch (rear) volumes run from the barrel down the outer, leading side of each
        # leg as one tall soft mass, so the leg reads as continuing the body rather than plugged into it
        if front:
            parts.append((Vector((x * 0.90, y - 0.04, 0.56)), (0.25, 0.26, 0.32)))
        else:
            parts.append((Vector((x * 0.90, y + 0.05, 0.58)), (0.26, 0.31, 0.33)))
    return parts

def head_parts():
    return [(HEAD_PIVOT + SKULL_C, SKULL_R), (HEAD_PIVOT + MUZZLE_C, MUZZLE_R),
            (HEAD_PIVOT + Vector((0, 0.02, -0.08)), (0.30, 0.30, 0.30))]

# Caramel patches, drawn as hand-shaped outlines on a projection of the surface.
# side outlines are (y, z) seen from +x or -x; top outlines are (x, y) seen from above.
FLANK_R = [  # big shoulder-to-flank blotch on the right side: flat-ish top, two lower lobes, a rear bay, tapered front
    (-0.74, 1.18), (-0.60, 1.33), (-0.40, 1.44), (-0.12, 1.47), (0.14, 1.44), (0.30, 1.34),
    (0.26, 1.20), (0.15, 1.13), (0.20, 1.00), (0.33, 0.92), (0.30, 0.78), (0.14, 0.70),
    (-0.06, 0.75), (-0.14, 0.86), (-0.24, 0.74), (-0.42, 0.72), (-0.52, 0.86), (-0.50, 1.02),
]
HIP_L = [    # smaller kidney on the left hip, tapering toward the belly
    (0.08, 1.06), (0.22, 1.16), (0.42, 1.14), (0.60, 1.04), (0.66, 0.90), (0.56, 0.84),
    (0.44, 0.92), (0.33, 0.86), (0.24, 0.72), (0.14, 0.78), (0.12, 0.92),
]
SADDLE = [   # rump saddle cresting over the back, lopsided toward the left
    (-0.52, 0.42), (-0.30, 0.32), (-0.06, 0.40), (0.10, 0.34), (0.30, 0.42), (0.40, 0.58),
    (0.26, 0.72), (0.04, 0.70), (-0.12, 0.82), (-0.36, 0.78), (-0.56, 0.62),
]

def spline_loop(pts, n=10):
    out = []
    m = len(pts)
    for i in range(m):
        p0, p1, p2, p3 = (Vector(pts[(i + k) % m]) for k in (-1, 0, 1, 2))
        for j in range(n):
            t = j / n
            out.append(0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t))
    return out

def signed_dist(loop, q):
    # negative inside the closed outline
    best, inside = 9.0, False
    for i in range(len(loop)):
        a, b = loop[i], loop[i - 1]
        ab = b - a
        t = max(0.0, min(1.0, (q - a).dot(ab) / ab.length_squared))
        best = min(best, (a + ab * t - q).length)
        if (a.y > q.y) != (b.y > q.y) and q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x:
            inside = not inside
    return -best if inside else best

PATCHES = [(spline_loop(FLANK_R), 'side', 1), (spline_loop(HIP_L), 'side', -1), (spline_loop(SADDLE), 'top', 0)]

# patch outlines were drawn on the v6 barrel (belly 0.34, back 1.50); map the taller barrel back onto it
PATCH_Z = (0.30, 1.76, 0.34, 1.50)
PATCH_Y = 0.90 / 1.04

def spot_field(co):
    z0, z1, p0, p1 = PATCH_Z
    co = Vector((co.x, co.y * PATCH_Y, p0 + (co.z - z0) * (p1 - p0) / (z1 - z0)))
    best = 9.0
    for loop, view, side in PATCHES:
        if view == 'side':
            d = signed_dist(loop, Vector((co.y, co.z)))
            d += max(0.0, 0.25 - co.x * side) * 2.0       # stay on its own side
        else:
            d = signed_dist(loop, Vector((co.x, co.y)))
            d += max(0.0, 1.10 - co.z) * 2.0              # only over the top of the back
        best = min(best, d)
    return best

def coat_signed(co):
    # < 0 inside a caramel patch, > 0 on cream
    return spot_field(co)

def hoof_signed(co):
    # < 0 on a hoof
    near = min(math.hypot(co.x - x, co.y - y) for x, y in LEGS) < LEG_FOOT_R + 0.08
    return co.z - HOOF_Z if near else 1.0

def coat(co, n):
    # per-vertex blend, for the far model where there are too few vertices to cut contours
    base = mix(CARAMEL, CREAM, smooth(-0.04, 0.04, coat_signed(co)))
    return mix(base, HOOF, smooth(0.02, -0.02, hoof_signed(co)))

def coat_region(cos):
    # decide by the face's corners, not its center: after the contour cut every corner sits on the face's
    # own side or on the line, so the mean picks the right side even where the field bends inside a sliver
    if sum(hoof_signed(c) for c in cos) < 0:
        return HOOF
    return CARAMEL if sum(coat_signed(c) for c in cos) < 0 else CREAM

def refine_border(obj, field, rounds=1, band=0.02):
    # split the faces the patch border crosses (smoothly, so the barrel keeps its curve) so the cut line
    # is drawn from short segments instead of long sawtooth slivers left by decimation
    for _ in range(rounds):
        bm = bmesh.new(); bm.from_mesh(obj.data)
        val = {v: field(v.co) for v in bm.verts}
        edges = set()
        for f in bm.faces:
            vs = [val[v] for v in f.verts]
            if min(vs) < band and max(vs) > -band and (min(vs) < 0 < max(vs) or min(abs(x) for x in vs) < band):
                edges.update(f.edges)
        bmesh.ops.subdivide_edges(bm, edges=list(edges), cuts=1, smooth=1.0, use_grid_fill=True)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
        bm.to_mesh(obj.data); bm.free()

def contour_cut(obj, field):
    # marching triangles: split every triangle the zero line of `field` crosses, with one shared vertex per
    # crossed edge, so patch borders run as a clean curve across the faces instead of stair-stepping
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
            verts.append(verts[i].lerp(verts[j], t)); val.append(0.0)
            cut[k] = len(verts) - 1
        return cut[k]
    tris = []
    for lt in me.loop_triangles:
        a, b, c = lt.vertices
        sa, sb, sc = val[a] < 0, val[b] < 0, val[c] < 0
        if sa == sb == sc:
            tris.append((a, b, c)); continue
        # rotate so `a` is the lone vertex on its side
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

def paint_regions(obj, region_fn, shade=True):
    # flat color per face (so cut contours stay crisp), toon light per corner from the smooth normal
    attr = obj.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    uv = obj.data.uv_layers.new(name='UVMap')
    for poly in obj.data.polygons:
        base = region_fn([obj.data.vertices[i].co for i in poly.vertices])
        for li in poly.loop_indices:
            v = obj.data.vertices[obj.data.loops[li].vertex_index]
            rgb = toon(base, v.normal.normalized()) if shade else base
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
            parts.append(ellipsoid(base + Vector((s * 0.06, 0, 0.23)), (0.032, 0.032, 0.03), seg=14, rings=7))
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
    # poles face front/back so the mesh rings run concentric with the pink lining (no zigzag at its rim)
    ear = ellipsoid(Vector((0.20, 0, 0)), (0.22, 0.125, 0.05), rot=(math.pi / 2, 0, 0),
                    seg=20 if detail else 6, rings=12 if detail else 3)
    for v in ear.data.vertices:
        t = v.co.x / 0.42
        if v.co.y < 0:   # cup the pink front
            v.co.y += 0.035 * max(0.0, 1 - ((v.co.x - 0.22) / 0.18) ** 2 - (v.co.z / 0.10) ** 2)
        v.co.z -= 0.08 * t * t   # floppy droop
    def ear_col(co, n):
        # soft pink lining fading into a caramel rim, so the edge reads round instead of stair-stepped
        r = math.sqrt(((co.x - 0.20) / 0.17) ** 2 + (co.z / 0.095) ** 2)
        t = smooth(1.15, 0.80, r) * smooth(0.012, -0.012, co.y)   # front (cupped) face only, by position not normal
        return mix(CARAMEL, PINK_IN, t)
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
    shell, dense = bubble_shell(head_parts(), 'head', 0.07, NEAR_HEAD_TRIS)
    bubble_normals(shell, dense)
    paint(shell, head_col)
    nm = nostrils_and_mouth(seg=12)
    for o in nm:
        paint(o, lambda co, n: ROSE)
    hn = horns(seg=14)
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

# ---------- near: subdivided smooth bubble, six animated nodes ----------
NEAR_BODY_TRIS, NEAR_HEAD_TRIS = 3600, 1500
bpy.ops.wm.read_factory_settings(use_empty=True)
body, body_dense = bubble_shell(body_parts(), 'body', 0.09, NEAR_BODY_TRIS, floor=True)
bubble_normals(body, body_dense)
bake_coat(body)
body.name = body.data.name = 'body'
head = grow_head(build_head(None, None))
eyes = grow_head(build_eyes())
earL, earR = grow_head(build_ear(1)), grow_head(build_ear(-1))
tail = build_tail()
near = [body, head, eyes, earL, earR, tail]
for o in near[1:]:
    add_material(o)
print('cute-cow triangles:', tris(near), {o.name: ntris(o) for o in near})
export(out_near, near)

# ---------- far: one merged mesh under 500 triangles ----------
FAR_BODY_TRIS, FAR_HEAD_TRIS = 140, 90   # body count is before the patch outlines are cut in
bpy.ops.wm.read_factory_settings(use_empty=True)
# body: the near texture's patch outlines cut into the mesh, flat cream/caramel/hoof per face and no baked light
# (the matcap shades it, like the near body), so the coat doesn't jump or turn pink at the near/far switch
fb = budget(build_body(0.08), FAR_BODY_TRIS)
contour_cut(fb, coat_signed)   # hooves stay per-face: a hoof cut costs ~60 tris that don't read at this distance
paint_regions(fb, coat_region, shade=False)
fh = budget(build_head_shell(0.07), FAR_HEAD_TRIS); paint(fh, head_col)
fparts = [fb, grow_head(fh), grow_head(build_eyes(detail=False)), grow_head(build_ear(1, False)),
          grow_head(build_ear(-1, False)), build_tail(False)]
for o in horns(seg=4, tip=False):
    paint(o, lambda co, n: HORN); fparts.append(grow_head(o))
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
