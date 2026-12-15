# blender -b -P art/mission.py -- public/models/mission.glb [535.blend]
# Coordinates in pasture metres (x, z, height). The entrance corner is (-x, +z).
import math
import random
import sys
import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = random.Random(535)
H = 378 * .3048
LOBBY, WAIST, ROOF = 8.5, 27, H - 5.6


def linear(hexcode):
    return Vector(tuple((int(hexcode[i:i+2], 16) / 255) ** 2.2 for i in (0, 2, 4)))


class Mesh:
    def __init__(self, name):
        self.name = name
        self.points, self.faces, self.colors = [], [], []

    def face(self, points, color):
        first = len(self.points)
        self.points.extend((x, -z, y) for x, z, y in points)
        self.faces.append(tuple(range(first, len(self.points))))
        self.colors.extend(color if isinstance(color, list) else [color] * len(points))

    def box(self, x, z, y, w, d, h, color):
        xy = [(x + a*w/2, z + b*d/2) for a, b in [(-1, 1), (1, 1), (1, -1), (-1, -1)]]
        low = [(a, b, y-h/2) for a, b in xy]
        high = [(a, b, y+h/2) for a, b in xy]
        self.face(low[::-1], color)
        self.face(high, color)
        for i in range(4):
            self.face([low[i-1], low[i], high[i], high[i-1]], color)

    def build(self, glow=False):
        data = bpy.data.meshes.new(self.name)
        data.from_pydata(self.points, [], self.faces)
        data.update()
        colors = data.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
        for item, rgb in zip(colors.data, self.colors):
            item.color = (*rgb, 1)
        material = bpy.data.materials.new(self.name)
        material.use_nodes = True
        tree = material.node_tree
        shader = tree.nodes.get('Principled BSDF')
        attr = tree.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Color'
        tree.links.new(attr.outputs[0], shader.inputs['Base Color'])
        shader.inputs['Roughness'].default_value = .22 if self.name == 'Glass' else .65
        if glow:
            shader.inputs['Emission Color'].default_value = (1, .65, .32, 1)
            shader.inputs['Emission Strength'].default_value = .36
        data.materials.append(material)
        bpy.context.collection.objects.link(bpy.data.objects.new(self.name, data))


glass, lobby, light = Mesh('Glass'), Mesh('Arcade'), Mesh('Lights')
stone, frame, silver = map(linear, ('e4ded2', '253e50', 'b5c6ca'))
cream, wood, slate = map(linear, ('ffe4ac', 'ebd3af', '495963'))


# Both HOK street views show the corner closing to a point several floors
# above the entrance, then opening again. Keep the USGS crown profile.
def ring(y, inset=0):
    x, z = 19.5-inset, 13.5-inset
    cut = 7.15*(WAIST-y)/(WAIST-LOBBY) if y < WAIST else 7.5*(y-WAIST)/(H-WAIST)
    c = cut - (2-math.sqrt(2))*inset
    return [(-x,z-c,y), (-x+c,z,y), (x-c,z,y), (x,z-c,y),
            (x,c-z,y), (x-c,-z,y), (c-x,-z,y), (-x,c-z,y)]


sky = [(LOBBY,'395872'), (20,'addaff'), (47,'689fee'), (87,'4182d2'), (H,'397ac8')]


def tint(y):
    for (lo, a), (hi, b) in zip(sky, sky[1:]):
        if y <= hi:
            return linear(a).lerp(linear(b), (y-lo)/(hi-lo))


# Partition each pane on a fixed grid, clipping the ends to the sloping seams.
def wall(y0, y1, shade):
    bottom, top = ring(y0), ring(y1)
    for i in range(8):
        j = (i+1) % 8
        a, b, c, d = bottom[i], bottom[j], top[j], top[i]
        axis = Vector(b)-Vector(a) if a != b else Vector(c)-Vector(d)
        axis.normalize()
        origin = Vector(a)
        u0, u1, u2, u3 = [axis.dot(Vector(p)) for p in (a,b,c,d)]
        origin -= axis * u0
        normal = Vector((-axis.y, axis.x, 0))
        def pt(u, y, offset=0):
            x, z, _ = origin + axis*u + normal*(offset + (y-y0)/(y1-y0)*normal.dot(Vector(d)-Vector(a)))
            return x, z, y
        k = [1.01, 1, .88, .87, .92, 1.08, 1.05, 1.42][i] * shade
        col0, col1 = tint(y0)*k, tint(y1)*k
        points = [a,b,c,d]
        colors = [col0,col0,col1,col1]
        if a == b:
            points, colors = points[1:], colors[1:]
        if c == d:
            points, colors = points[:-1], colors[:-1]
        glass.face(points, colors)
        if shade != 1:
            continue
        for n in range(-13,14):
            u = n*1.5
            if not (max(u0,u3)+.04 < u < min(u1,u2)-.04):
                continue
            glass.face([pt(u-.021,y0,.012), pt(u+.021,y0,.012),
                        pt(u+.021,y1,.012), pt(u-.021,y1,.012)],
                       [col0*.53,col0*.53,col1*.53,col1*.53])
        if i % 2 and rng.random() < .32 and y0 < 101:
            u = 1.5 * rng.randint(-3, 1)
            light.face([pt(u+.05,y0+.2,.018), pt(u+2.95,y0+.2,.018),
                        pt(u+2.95,y1-.4,.018), pt(u+.05,y1-.4,.018)], col0*.82)


levels = [LOBBY+(WAIST-LOBBY)*i/5 for i in range(5)] + [WAIST+(ROOF-WAIST)*i/20 for i in range(21)]
for lo, hi in zip(levels, levels[1:]):
    wall(lo, hi-.38, 1)
    wall(hi-.38, hi-.055, .77)
    wall(hi-.055, hi, 1.16)

edge, deck = ring(ROOF), ring(ROOF,.42)
drop = [0, 0, 1.7, 2.1, 3.6, 3.6, 1.7, 1.4]
rim = [ring(H-h)[i] for i,h in enumerate(drop)]
inside = [ring(H-h,.42)[i] for i,h in enumerate(drop)]
glass.face(deck, slate)
for i in range(1,8):
    j = (i+1) % 8
    glass.face([edge[i],edge[j],rim[j],rim[i]], tint(H) * (1.42 if i == 7 else 1))
    glass.face([deck[j],deck[i],inside[i],inside[j]], frame)
    glass.face([rim[i],rim[j],inside[j],inside[i]], silver)
glass.face([edge[0],edge[1],deck[1],deck[0]], silver)
glass.face([edge[0],deck[0],inside[0],rim[0]], silver)
glass.face([deck[1],edge[1],rim[1],inside[1]], silver)
glass.box(1,-1,ROOF+.66,22,12,1.35,silver)
for i in range(-2,3):
    glass.box(1+i*4,-3,ROOF+1.7,3.1,4,.75,slate)

# Inset double-height lobby, pale square piers and the covered walk along Shaw Alley.
soffit = ring(LOBBY)
lobby.face(soffit[::-1], wood)
for a, b in zip(soffit, soffit[1:]+soffit[:1]):
    lobby.face([(a[0],a[1],LOBBY-.19),(b[0],b[1],LOBBY-.19),b,a],silver)
lobby.box(0,0,.035,39,27,.07,stone)
for x,z in [(-17,1),(-17,-8),(-7.5,11),(1.5,11),(10.5,11)]:
    lobby.box(x,z,4.25,.91,.91,8.5,stone)
    lobby.box(x,z,.22,.96,.96,.44,slate)
    lobby.box(x,z,8.32,.94,.94,.36,silver)
for x in range(-11,17,3):
    light.box(x,10,8.45,2.6,.13,.08,cream)
for z in range(-9,6,3):
    light.box(-16,z,8.45,.13,2.6,.08,cream)

# Each wall is drawn in local coordinates, from left to right as seen outside.
def storefront(side, x, z, dx, dz, width, entry=False):
    panes = Mesh('Windows' + side)

    def pane(u, v, w, low, high, color):
        panes.face([(x+dx*a-dz*v, z+dz*a+dx*v, y) for a,y in
                    [(u-w/2,low),(u+w/2,low),(u+w/2,high),(u-w/2,high)]], color)

    def box(mesh, u, v, y, w, d, h, color):
        mesh.box(x+dx*u-dz*v, z+dz*u+dx*v, y, w if dx else d, d if dx else w, h, color)
    count = round(width/1.5)
    pitch = width/count
    box(lobby,0,-.1,4.25,width,.18,8.5,frame)
    for i in range(count):
        u = (i+.5)*pitch - width/2
        tone = rng.uniform(.86,1.11)
        for lo,hi,color in [(0,3.15,'53778a'),(3.15,5.85,'7998a2'),(5.85,8.5,'456475')]:
            pane(u,.03,pitch-.045,lo+.03,hi-.03,linear(color)*tone)
        box(lobby,u-pitch/2,.05,4.25,.06,.11,8.5,silver)
    for y in (.18,3.15,5.85):
        box(lobby,0,.06,y,width,.1,.07,silver)
    if entry:
        box(lobby,0,.15,3.72,7,.22,1.1,frame)
        box(lobby,0,.93,4.32,8,2.1,.15,silver)
        box(light,0,1.8,4.21,7.75,.065,.055,cream)
        for i in range(4):
            u = (i-1.5)*1.34
            box(lobby,u,.14,1.6,1.33,.16,3.16,silver)
            pane(u,.265,1.21,.115,3.085,linear('27485a'))
            box(lobby,u+(.52 if i%2==0 else -.52),.32,1.45,.045,.075,.85,cream)
    panes.build()


storefront('South',3.75,8.25,1,0,31.5,True)
storefront('West',-12,-2.625,0,1,21.75,True)
storefront('East',19.5,-2.625,0,-1,21.75)
storefront('North',3.75,-13.5,-1,0,31.5)
for obj in (glass,lobby,light):
    obj.build(obj is light)

# Convert the address to outlines so the exported model needs no fonts.
for location,angle in [((3.75,-8.53,3.72),0),((-12.28,2.625,3.72),-math.pi/2)]:
    bpy.ops.object.text_add(location=location, rotation=(math.pi/2,0,angle))
    text = bpy.context.object
    text.data.body = '535'
    text.data.align_x = text.data.align_y = 'CENTER'
    text.data.size = 1.08
    text.data.extrude = .012
    text.data.resolution_u = 4
    text.data.materials.append(bpy.data.materials['Lights'])
    bpy.ops.object.convert(target='MESH')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    text.data.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='POINT')
    for item in text.data.color_attributes['Color'].data:
        item.color = (*cream,1)
    bpy.data.objects['Lights'].select_set(True)
    bpy.context.view_layer.objects.active = bpy.data.objects['Lights']
    bpy.ops.object.join()
    bpy.ops.object.select_all(action='DESELECT')

bpy.ops.export_scene.gltf(filepath=args[0], export_format='GLB', export_yup=True,
                          export_vertex_color='ACTIVE', export_materials='EXPORT')
if len(args) > 1:
    bpy.ops.wm.save_as_mainfile(filepath=args[1])
