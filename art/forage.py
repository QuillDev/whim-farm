# Builds public/models/forage.glb (bush_base, bush_fruit, mush_stem, mush_cap, salt_lick)
# and public/models/brush.glb (Smart Cow Brush steel rig + spinning roller).
# Run: blender -b -P art/forage.py -- public/models/forage.glb public/models/brush.glb
import bpy, bmesh, math, random, sys
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
out_forage, out_brush = args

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

# Earth truffles. Sculpt the rind in unit sphere space so the two levels
# share the same lobes. The youngest one is cut open, facing out of the patch.
for name, segs, bands in (('truffles', 40, 19), ('truffles_far', 11, 7)):
    pieces = []
    for mx, my, r, h, phase, cut in ((.06, .22, .60, .94, .4, -.25),
                                     (.56, -.34, .30, .50, 2.2, False),
                                     (-.50, -.30, .27, .44, 4.3, False)):
        verts, faces, colors = [], [], []
        rng = random.Random(phase)
        cells = []
        for i in range(44):
            z = 1 - (i+.5)/22
            a = i*2.4 + phase + rng.uniform(-.1, .1)
            w = math.sqrt(1-z*z)
            cells.append(Vector((w*math.cos(a), w*math.sin(a), z)))

        # Large soft knobs survive the distance swap; the smaller rind cells
        # catch the light when the cow is close enough to graze.
        knobs = [Vector(p).normalized() for p in ((-.9, -.2, .5), (.57, .16, .88),
                                                 (.28, -.97, .17), (.94, .13, -.13),
                                                 (-.5, .92, .19), (-.14, -.34, 1))]
        def vertex(p, color):
            x, y, z = p
            if cut:
                # Tilt the exposed face; its edge is shared with the rind.
                y, z = .60*y-.80*z, .80*y+.60*z
                x, y = math.cos(cut)*x+math.sin(cut)*y, -math.sin(cut)*x+math.cos(cut)*y
            verts.append((mx + r*x, my + r*y, h*(.43+.57*z)))
            colors.append(color)
            return len(verts)-1

        def join(lo, hi):
            for j in range(segs):
                k = (j+1) % segs
                faces.append((lo[j], lo[k], hi[k], hi[j]))

        def rind(a, lat):
            w, z = math.cos(lat), math.sin(lat)
            x, y = w*math.cos(a), w*math.sin(a)
            p = Vector((x, y, z))
            first, second = sorted((p.dot(c) for c in cells), reverse=True)[:2]
            tile = math.sqrt(min(1, 5*(first-second)))
            lobe = .14*math.sin(4*x+phase)*math.cos(3*y-1.2*z) + .09*math.cos(5*y+phase+2*z)
            if not cut:
                t = a + phase
                axis = Vector((w*math.cos(t), w*math.sin(t), z))
                lobe = .52*lobe + .26*sum(math.exp(12*(axis.dot(k)-1)) for k in knobs) - .09
            radius = 1 + .12*lobe + .13*tile
            p *= radius
            if cut:
                p.z = z
            else:
                p.x += .12*z*math.cos(phase)
                p.y *= .88
            bark = '#7a5038' if phase < 1 else '#82573d' if not cut else '#7a5038'
            col = srgb(bark, .42+.78*tile*tile+.12*max(0, z))
            foot = min(1, max(0, 3*(-.08-p.z+.12*x))) if not cut else 0
            return p, [c+(b-c)*foot for c,b in zip(col,srgb('#2a1912'))]

        veins = set()
        stop = .80 if cut else math.pi/2
        bottom = vertex(*rind(0, -math.pi/2))
        prev = None
        for i in range(1, bands+1 if cut else bands):
            lat = -math.pi/2 + (stop+math.pi/2)*i/bands
            outline = [rind(j*math.tau/segs, lat) for j in range(segs)]
            ring = [vertex(p, col) for p,col in outline]
            if prev:
                join(prev, ring)
            else:
                faces.extend((bottom, ring[(j+1)%segs], ring[j]) for j in range(segs))
            prev = ring

        if cut and segs > 11:
            # Split the flat cross section along the vein edges so the tapered
            # forks stay sharp without a dense grid or a second material.
            from mathutils.geometry import delaunay_2d_cdt
            points = [Vector((p.x*.90, p.y*.90)) for p, _ in outline]
            inside = [vertex((x, y, math.sin(stop)), srgb('#2e1d16')) for x,y in points]
            join(prev, inside)
            boundary = list(range(segs))
            ribbons = []
            def branch(path, width):
                start = len(points)
                path = [Vector(p)*.80 for p in path]
                for i, point in enumerate(path):
                    d = (path[min(i+1,len(path)-1)]-path[max(0,i-1)]).normalized()
                    n = Vector((-d.y, d.x))*width*1.25*(1-.80*i/(len(path)-1))
                    points.extend((point+n, point-n))
                ribbons.append(list(range(start,len(points),2)) + list(range(start+1,len(points),2))[::-1])
            branch([(-.68,-.11),(-.53,-.17),(-.40,-.16),(-.22,-.035),(-.09,.01),
                    (.04,.01),(.16,-.035),(.29,-.045),(.42,.04),(.51,.16),(.66,.20)], .066)
            branch([(-.38,-.15),(-.34,.01),(-.39,.18),(-.37,.32),(-.27,.48),(-.29,.62)], .044)
            branch([(-.39,.17),(-.51,.21),(-.62,.32)], .023)
            branch([(-.13,.00),(-.02,-.14),(-.01,-.32),(-.08,-.49),(-.06,-.69)], .047)
            branch([(-.02,-.30),(-.21,-.38),(-.27,-.51),(-.39,-.55)], .026)
            branch([(.14,-.03),(.19,.11),(.17,.27),(.26,.43),(.41,.52)], .038)
            branch([(.17,.27),(.04,.37),(-.01,.56),(-.09,.69)], .028)
            branch([(.39,.02),(.38,-.13),(.28,-.25),(.27,-.41),(.36,-.55)], .033)
            branch([(-.55,.05),(-.60,-.12),(-.52,-.33),(-.58,-.48)], .022)
            branch([(.55,.18),(.62,.02),(.58,-.18),(.48,-.30)], .022)
            branch([(-.18,.20),(-.05,.24),(.06,.16),(.05,.04)], .018)
            branch([(-.20,-.60),(-.12,-.52),(.05,-.58),(.18,-.66)], .018)
            branch([(.20,.62),(.30,.48),(.48,.38)], .018)
            branch([(-.50,.45),(-.42,.40),(-.32,.48)], .016)
            def inside_ribbon(q, ring):
                hit = False
                for i in range(len(ring)):
                    u, v = points[ring[i]], points[ring[i-1]]
                    if (u.y > q.y) != (v.y > q.y) and q.x < u.x + (q.y-u.y)*(v.x-u.x)/(v.y-u.y):
                        hit = not hit
                return hit
            coords, _, tris, sources, _, regions = delaunay_2d_cdt(points, [], [boundary, *ribbons], 1, 1e-6)
            indices = []
            for co, src in zip(coords, sources):
                rim = next((j for j in src if j < segs), None)
                indices.append(inside[rim] if rim is not None else vertex((*co, math.sin(stop)), srgb('#8a5c40')))
            for tri, region in zip(tris, regions):
                if 0 in region:
                    faces.append(tuple(indices[j] for j in tri))
                    mid = sum((Vector(coords[j]) for j in tri), Vector((0, 0)))/3
                    if any(inside_ribbon(mid, rb) for rb in ribbons): veins.add(len(faces)-1)
        else:
            top = vertex((0, 0, math.sin(stop)), srgb('#6b4231')) if cut else vertex(*rind(0, stop))
            faces.extend((prev[j], prev[(j+1)%segs], top) for j in range(segs))
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], faces)
        me.update()
        tint = me.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
        for poly in me.polygons:
            for li in poly.loop_indices:
                rgb = srgb('#d9bc94') if poly.index in veins else colors[me.loops[li].vertex_index]
                tint.data[li].color = (*rgb, 1)
        o = bpy.data.objects.new(name, me)
        bpy.context.collection.objects.link(o)
        pieces.append(o)
    join_parts(pieces, name, smooth=True)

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

# ========== 2. BRUSH.GLB (Smart Cow Brush industrial steel frame) ==========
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
