"""Build the metre-scale Pioneer town set.

From simulator/: blender -b --factory-startup -P tools/build_town_ru.py
Optional arguments after --: --out DIRECTORY. In Blender MCP call build(out)
in a fresh scene namespace. Portraits can also be rendered from the saved blend.
"""
import argparse
import json
import math
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

import bpy
from mathutils import Vector


NAME = "town-ru-v1"
DEFAULT_OUT = Path(__file__).resolve().parents[1] / "pioneer-models-staging"
# Scene-linear RGB, roughness, metallic.
PALETTE = {
    "church_limewash": ((.79, .71, .56), .89, 0),
    "church_limestone": ((.92, .86, .71), .82, 0),
    "church_granite": ((.245, .255, .24), .93, 0),
    "church_verdigris": ((.048, .211, .132), .72, .12),
    "church_ochre": ((.75, .385, .073), .53, .38),
    "church_oak": ((.13, .063, .036), .85, 0),
    "church_bronze": ((.18, .107, .05), .58, .38),
    "window_glass": ((.024, .054, .068), .32, .08),
    "emu_pearl": ((.69, .724, .704), .57, .16),
    "emu_teal": ((.021, .267, .248), .55, .12),
    "emu_roof": ((.105, .133, .14), .73, .13),
    "emu_frame": ((.036, .045, .049), .82, .19),
    "emu_steel": ((.205, .248, .252), .63, .36),
    "emu_lamp": ((.98, .827, .52), .36, .08),
    "emu_tail": ((.51, .048, .032), .40, .05),
}
WALL, TRIM, STONE = "church_limewash", "church_limestone", "church_granite"
GREEN, GOLD, DOOR, BELL = "church_verdigris", "church_ochre", "church_oak", "church_bronze"
GLASS = "window_glass"
BODY, TEAL, ROOF = "emu_pearl", "emu_teal", "emu_roof"
FRAME, STEEL, LAMP, TAIL = "emu_frame", "emu_steel", "emu_lamp", "emu_tail"
LAYOUT = {"Church": (-16, 5, 0), "EmuHead": (3, -3, 0), "EmuCar": (1, 5, 0)}


class Geometry:
    """Keep editable mesh parts and stable draw groups keyed by material."""
    def __init__(self):
        self.faces = defaultdict(list)

    def face(self, key, vertices):
        self.faces[key].append([tuple(v) for v in vertices])

    def loft(self, key, rings, bottom=True, top=True):
        if bottom:
            self.face(key, reversed(rings[0]))
        for a, b in zip(rings, rings[1:]):
            for j in range(len(a)):
                k = (j + 1) % len(a)
                self.face(key, [a[j], a[k], b[k], b[j]])
        if top:
            self.face(key, rings[-1])


def rect(x, y, z, w, d):
    return [(x+u*w/2, y+v*d/2, z) for u, v in [(-1,-1),(1,-1),(1,1),(-1,1)]]


def box(g, key, x, y, bottom, top, w, d):
    g.loft(key, [rect(x, y, z, w, d) for z in (bottom, top)])


def circle(x, y, z, r, n, phase=0):
    return [(x+r*math.cos(phase+i*math.tau/n), y+r*math.sin(phase+i*math.tau/n), z)
            for i in range(n)]


def turned(g, key, x, y, profile, n, phase=0, bottom=False):
    g.loft(key, [circle(x, y, z, r, n, phase) for z, r in profile], bottom)


def rod(g, key, a, b, radius, sides=6):
    a, b = Vector(a), Vector(b)
    direction = (b-a).normalized()
    reference = Vector((0, 0, 1)) if abs(direction.z) < .95 else Vector((0, 1, 0))
    u = direction.cross(reference).normalized()
    v = direction.cross(u)
    offsets = [radius*(u*math.cos(i*math.tau/sides) + v*math.sin(i*math.tau/sides))
               for i in range(sides)]
    g.loft(key, [[centre+p for p in offsets] for centre in (a, b)])


def facade(cx, cy, nx, ny):
    """Map local horizontal, absolute height and outward relief onto a wall."""
    def point(u, z, relief=0):
        return (cx-ny*u+nx*relief, cy+nx*u+ny*relief, z)
    return point


def panel(g, key, point, outline, depth):
    g.face(key, [point(u, z, depth) for u, z in outline])


def rectangle(left, right, low, high):
    return [(left, low), (right, low), (right, high), (left, high)]


def arch(radius, sill, spring, segments):
    return [(-radius, sill), (radius, sill)] + [
        (radius*math.cos(i*math.pi/segments), spring+radius*math.sin(i*math.pi/segments))
        for i in range(segments+1)]


def arch_window(g, point, radius, sill, spring, border=.1, door=False):
    outer = arch(radius+border, sill-border*.6, spring, 8)
    inner = arch(radius, sill, spring, 8)
    # The bevel rises from the plaster to a lip, then returns to the window.
    for i in range(len(inner)):
        j = (i+1) % len(inner)
        g.face(TRIM, [point(*outer[i], .002), point(*outer[j], .002),
                      point(*inner[j], .077), point(*inner[i], .077)])
        g.face(TRIM, [point(*inner[j], .009), point(*inner[i], .009),
                      point(*inner[i], .077), point(*inner[j], .077)])
    panel(g, DOOR if door else GLASS, point, inner, .009)
    key = BELL if door else STONE
    panel(g, key, point, rectangle(-.028, .028, sill, spring+radius-.013), .017)
    panel(g, key, point, rectangle(-radius, radius, spring-.035, spring+.01), .019)


def small_light(g, point, r, sill, spring):
    panel(g, TRIM, point, arch(r+.07, sill-.07, spring, 6), .015)
    panel(g, GLASS, point, arch(r, sill, spring, 6), .027)


def cross(g, y, base, height):
    # Traditional three-bar profile with a sloping footrest.
    w = height*.065
    box(g, GOLD, 0, y, base, base+height, w, w)
    for h, span in ((.83,.29),(.65,.56)):
        box(g, GOLD, 0, y, base+h*height, base+h*height+w, height*span, w*1.12)
    rod(g, GOLD, (-height*.19,y,base+height*.4), (height*.19,y,base+height*.26),
        w*.62, 4)


def belfry(g, y):
    n, radius = 8, 1.42
    apothem = radius*math.cos(math.pi/n)
    half = radius*math.sin(math.pi/n)
    for i in range(n):
        a = math.tau*i/n
        nx, ny = math.cos(a), math.sin(a)
        point = facade(apothem*nx, y+apothem*ny, nx, ny)
        r, low, spring, top = .371, 10.4, 12.10, 12.76
        curve = arch(r, low, spring, 6)[2:]
        # Outer and inner spandrels, plus the full-depth soffit of the open arch.
        for depth, reverse in ((0, False), (-.145, True)):
            for l, h in ((-half,-r),(r,half)):
                pts = rectangle(l, h, low, top)
                panel(g, WALL, point, pts[::-1] if reverse else pts, depth)
            for right, left in zip(curve, curve[1:]):
                pts = [left, right, (right[0], top), (left[0], top)]
                panel(g, WALL, point, pts[::-1] if reverse else pts, depth)
        edge = [(r, low), *curve, (-r, low)]
        for right, left in zip(edge, edge[1:]):
            g.face(TRIM, [point(*right), point(*left), point(*left,-.145), point(*right,-.145)])
    turned(g, BELL, 0, y, [(10.83,.61),(10.94,.58),(11.16,.39),
                            (11.61,.29),(11.72,.13)], 10, bottom=True)
    rod(g, BELL, (0,y,11.70), (0,y,12.74), .072)


def church():
    g = Geometry()
    y, tower = .91, -5.17
    box(g, STONE, 0,y,0,.50,7.12,6.90)
    box(g, WALL, 0,y,.49,7.04,6.92,6.72)
    for x in (-3.40,3.40):
        for cy in (y-3.25,y+3.25):
            box(g, TRIM, x,cy,.50,6.82,.38,.40)
    for z, h, w, d in [(6.63, .15, 7.22,7.00),(6.95,.23,7.32,7.10)]:
        box(g, TRIM, 0,y,z,z+h,w,d)
    g.loft(GREEN, [rect(0,y,7.18,7.50,7.30), rect(0,y,7.31,7.50,7.30),
                   rect(0,y,8.70,2.34,2.34)])
    for side in (-1,1):
        for offset in (-2.00,0,2.00):
            arch_window(g, facade(side*3.46,y+offset,side,0), .49, 2.05, 4.69)

    # Half-round sanctuary and its low radial roof.
    def half_ring(z, r):
        return [(r*math.cos(i*math.pi/10), 3.94+r*math.sin(i*math.pi/10), z)
                for i in range(11)]
    for key, levels in [(STONE,[(0,2.32),(.50,2.32)]),
                        (WALL,[(.50,2.23),(4.70,2.23)]),
                        (TRIM,[(4.67,2.30),(4.85,2.32)]),
                        (GREEN,[(4.85,2.36),(4.97,2.36),(5.88,.29)])]:
        g.loft(key, [half_ring(z,r) for z,r in levels], bottom=key==GREEN, top=key!=WALL)
    for j in (1,4,8):
        a = (j+.5)*math.pi/10
        nx, ny = math.cos(a), math.sin(a)
        ap = 2.23*math.cos(math.pi/20)
        small_light(g, facade(ap*nx,3.94+ap*ny,nx,ny), .24,1.61,3.10)

    box(g, STONE, 0,-3.01,0,.50,4.0,2.40)
    box(g, WALL, 0,-3.01,.50,4.56,3.87,2.44)
    g.loft(GREEN, [rect(0,-3.01,4.56,4.25,2.58),rect(0,-3.01,5.46,.80,2.48)])
    for side in (-1,1):
        small_light(g, facade(side*1.935,-3.26,side,0), .26,1.73,3.21)

    box(g, STONE, 0,tower,0,.52,3.46,3.02)
    box(g, WALL, 0,tower,.50,8.51,3.18,2.92)
    for x in (-1.52,1.52):
        box(g, TRIM, x,tower-1.42,.51,8.36,.27,.23)
    box(g, TRIM, 0,tower,5.33,5.50,3.38,3.12)
    box(g, TRIM, 0,tower,8.37,8.63,3.50,3.22)
    g.loft(GREEN, [rect(0,tower,8.63,3.60,3.34),rect(0,tower,9.09,2.54,2.45)])
    phase = math.pi/8
    turned(g, WALL, 0,tower,[(8.83,1.40),(10.40,1.40)],8,phase)
    turned(g, TRIM, 0,tower,[(10.20,1.49),(10.40,1.49)],8,phase)
    belfry(g,tower)
    turned(g, TRIM, 0,tower,[(12.75,1.48),(12.97,1.55)],8,phase)
    turned(g, GREEN, 0,tower,[(12.97,1.65),(13.14,1.65),(13.48,1.23),
                              (15.64,.27),(15.78,.25)],8,phase)
    turned(g, GOLD, 0,tower,[(15.74,.24),(15.96,.24),(16.12,.43),(16.35,.48),
                             (16.76,.17),(16.95,.065)],12)
    cross(g,tower,16.91,1.59)
    front = tower-1.46
    arch_window(g,facade(0,front,0,-1), .73,.49,2.59,.19,True)
    for x in (-.38,.38):
        for z in (.88,1.77):
            panel(g, BELL, facade(x,front,0,-1), rectangle(-.235,.235,z,z+.50), .022)
    small_light(g,facade(0,front,0,-1),.35,6.01,7.14)
    for side in (-1,1):
        small_light(g,facade(side*1.59,tower,side,0),.31,6.01,7.14)
    for i in range(3):
        near = -7.40+.23*i
        box(g,STONE,0,(near+front+.04)/2,0,.17*(i+1),2.34-.12*i,front+.04-near)

    turned(g, TRIM, 0,y,[(8.54,1.52),(8.78,1.52)],12, math.pi/12)
    turned(g, WALL, 0,y,[(8.78,1.36),(10.95,1.36)],12, math.pi/12)
    for i in range(0,12,2):
        a = math.tau*i/12
        nx, ny = math.cos(a), math.sin(a)
        ap = 1.36*math.cos(math.pi/12)
        small_light(g,facade(ap*nx,y+ap*ny,nx,ny), .195,9.08,10.37)
    turned(g, TRIM, 0,y,[(10.84,1.43),(11.06,1.49)],12,math.pi/12)
    turned(g, GREEN, 0,y,[(11.06,1.54),(11.24,1.10)],12)
    turned(g, GOLD, 0,y,[(11.21,1.00),(11.85,1.43),(12.29,1.56),
                         (12.66,1.47),(13.04,1.18),(13.47,.65),(13.78,.29),
                         (14.14,.115)],12)
    cross(g,y,14.14,1.50)
    return g


def clipped_rect(x, z, w, h, cut):
    l, r, b, t = x-w/2, x+w/2, z-h/2, z+h/2
    return [(l+cut,b),(r-cut,b),(r,b+cut),(r,t-cut),(r-cut,t),
            (l+cut,t),(l,t-cut),(l,b+cut)]


def carbody(g, head, end):
    # Level bands on the side continue across the tapered cheeks and raked nose.
    # X setback, half-width and end half-width are specified at each height.
    profile = [
        (1.18,1.40,1.08,.20,FRAME), (1.37,1.59,1.19,.04,ROOF),
        (1.48,1.64,1.22,0,BODY), (1.61,1.68,1.25,0,BODY),
        (2.15,1.68,1.25,.17,TEAL), (2.35,1.68,1.25,.24,TEAL),
        (3.56,1.68,1.25,.6635,TEAL), (3.69,1.68,1.25,.709, BODY),
        (3.80,1.63,1.22,.76,ROOF), (4.10,1.42,1.06,.96,ROOF),
        (4.25,1.08,.86,1.10,ROOF)]
    rings = []
    for z, width, narrow, inset, key in profile:
        rear, nose = -end, end-inset if head else end
        cheek = end-1.78 if head else end-.18
        tip_width = narrow if head else width-.12
        rings.append([(rear,-width+.12,z),(rear+.18,-width,z),(cheek,-width,z),
                      (nose,-tip_width,z),(nose,tip_width,z),(cheek,width,z),
                      (rear+.18,width,z),(rear,width-.12,z)])
    for (lower, upper), level in zip(zip(rings,rings[1:]), profile):
        for j in range(8):
            k = (j+1)%8
            corners = [lower[j],lower[k],upper[k],upper[j]]
            if head and j in (2,4) and level[0] == 2.35:
                # Inlay the quarter light in the taper, sharing its boundary
                # with the painted shell even across the nonplanar cab cheek.
                a,b,c,d = map(Vector,corners)
                for key, inset, low, high in ((TEAL,.085,.12,.956),(FRAME,.13,.17,.905)):
                    inner = [tuple(a.lerp(b,u).lerp(d.lerp(c,u),v))
                             for u,v in rectangle(inset,1-inset,low,high)]
                    for n in range(4):
                        other = (n+1)%4
                        g.face(key,[corners[n],corners[other],inner[other],inner[n]])
                    corners = inner
                g.face(GLASS,corners)
            else:
                g.face(level[-1], corners)
    g.face(FRAME, reversed(rings[0]))
    g.face(ROOF, rings[-1])


def passenger_side(g, side, door_positions, head, end):
    def wall(x):
        return facade(x,side*1.68,0,side)

    left, right = door_positions
    for x in door_positions:
        p = wall(x)
        panel(g, FRAME, p, clipped_rect(0,2.52,1.59,2.06,.05), .004)
        for u in (-.379,.379):
            panel(g, BODY, p, rectangle(u-.366,u+.366,1.505,3.509), .009)
            panel(g, GLASS, p, clipped_rect(u,2.917,.475,.825,.072), .015)
            panel(g, STEEL, p, rectangle(u-.27,u+.27,1.63,1.66), .017)
        box(g, STEEL, x,side*1.61,1.38,1.45,1.66,.18)
    # Four groups of two, with a wider pier between seating bays.
    start, stop = left+1.08, right-1.08
    pitch = (stop-start)/4
    width = (pitch-.37)/2
    for i in range(4):
        centre = start+(i+.5)*pitch
        for x in (centre-width/2-.045,centre+width/2+.045):
            p = wall(x)
            panel(g, FRAME, p, clipped_rect(0,2.96,width,1.03,.078), .005)
            panel(g, GLASS, p, clipped_rect(0,2.96,width-.091,.936,.055), .012)
            panel(g, STEEL, p, rectangle(-width/2+.065,width/2-.065,3.211,3.238), .017)
    if head:
        # Cab side glazing and a recessed handle for the crew door.
        p = wall((right+.89 + end-1.80)/2)
        w = end-1.80-(right+.89)
        panel(g, FRAME, p, clipped_rect(0,2.92,w,1.72,.05), .006)
        panel(g, BODY, p, clipped_rect(0,2.92,w-.07,1.65,.04), .010)
        panel(g, GLASS, p, clipped_rect(0,3.15,w-.16,.78,.07), .014)
        panel(g, STEEL, p, rectangle(-.13,.13,2.57,2.61), .019)


def running_gear(g, end, bogie_spacing):
    box(g, FRAME, 0,0,.91,1.28,end*2-.40,2.46)
    for centre in (-bogie_spacing,bogie_spacing):
        box(g, FRAME,centre,0,.49,.89,3.29,1.40)
        for x in (centre-1.16,centre+1.16):
            rod(g, FRAME, (x,-.74,.46),(x,.74,.46),.12,8)
            for side in (-1,1):
                rod(g, STEEL,(x,side*.681,.46),(x,side*.839,.46),.46,12)
                rod(g, FRAME,(x,side*.843,.46),(x,side*.97,.46),.29,8)
                box(g, ROOF,x,side*1.08,.35,.62,.39,.32)
        for side in (-1,1):
            box(g, FRAME,centre,side*1.08,.60,.80,3.18,.26)
            # Graduated leaves and the spring saddle under the bolster.
            for i in range(3):
                box(g, STEEL,centre,side*1.19,.45+.049*i,.487+.049*i,.69+.25*i,.18)
            box(g, FRAME,centre,side*1.20,.42,.61,.22,.21)
    for x, w, low in ((-2.9,1.75,.48),(-.79,1.82,.55),(1.44,2.04,.50),(3.09,.84,.62)):
        box(g, ROOF,x,0,low,1.11,w,2.35)
        for side in (-1,1):
            p = facade(x,side*1.175,0,side)
            for u in (-.26,0,.26):
                panel(g, FRAME,p,rectangle(u-.034,u+.034,low+.11,.88),.003)


def coupling(g, side, half_length, gangway):
    x = side*(half_length-.35)
    box(g, FRAME,x,0,.78,1.06,.70,.24)
    box(g, STEEL,side*(half_length-.094),0,.74,1.03,.188,.42)
    if gangway:
        for offset, w, low, high in ((.65,1.32,1.30,3.54),(.54,1.39,1.31,3.59),
                                     (.43,1.29,1.32,3.53),(.35,1.37,1.32,3.58)):
            box(g, FRAME,side*(half_length-offset),0,low,high,.14,w)
        p = facade(side*(half_length-.28),0,side,0)
        panel(g,ROOF,p,rectangle(-.46,.46,1.44,3.34),.005)
        panel(g,GLASS,p,clipped_rect(0,2.84,.63,.62,.055),.014)
        box(g, STEEL,side*(half_length-.39),0,1.24,1.32,.40,1.55)


def cab(g, end):
    def screen(u, z, depth):
        return (end-.24-.35*(z-2.35)+depth, u, z)
    # Two windscreen panes share one shaped gasket on the inclined front face.
    outline = [(-1.16,2.57),(-1.09,2.48),(1.09,2.48),(1.16,2.57),
               (1.08,3.47),(.98,3.55),(-.98,3.55),(-1.08,3.47)]
    panel(g,FRAME,screen,outline,.014)
    for side in (-1,1):
        pane = [(.045,2.545),(1.065,2.545),(1.093,2.604),
                (1.019,3.441),(.957,3.489),(.045,3.489)]
        pts = [(side*u,z) for u,z in pane]
        panel(g,GLASS,screen,pts if side>0 else pts[::-1],.022)
        rod(g, FRAME,screen(side*.17,2.57,.034),screen(side*.89,2.80,.034),.016,4)
    # Headlamps and markers follow the lower rake.
    def lower(u,z,depth):
        return (end-(z-1.61)*.17/.54+depth,u,z)
    for side in (-1,1):
        panel(g,FRAME,lower,clipped_rect(side*.88,2.045,.53,.18,.052),.025)
        panel(g,LAMP,lower,clipped_rect(side*.817,2.051,.24,.104,.025),.034)
        panel(g,TAIL,lower,clipped_rect(side*1.058,2.051,.10,.105,.022),.034)
    panel(g,FRAME,screen,clipped_rect(0,3.627,.52,.13,.035),.019)
    panel(g,LAMP,screen,clipped_rect(0,3.627,.38,.075,.019),.031)
    # Split pilot leaves a physical central opening for the coupling shank.
    for side in (-1,1):
        rings = []
        for z, ax, w in ((.40,end-.15,1.20),(.64,end+.08,1.42),(1.34,end,1.38)):
            lo, hi = sorted([side*.29,side*w])
            rings.append([(ax-.34,lo,z),(ax,lo,z),(ax,hi,z),(ax-.34,hi,z)])
        g.loft(ROOF,rings)


def pantograph(g):
    # Collapsed single-arm linkage. The shoe runs transversely to the track.
    for x in (-6.38,-4.64):
        for y in (-.46,.46):
            turned(g, BODY,x,y,[(4.25,.12),(4.34,.14),(4.39,.09)],8)
    box(g, FRAME,-5.51,0,4.39,4.47,2.09,1.12)
    for side in (-1,1):
        y = side*.34
        rod(g,STEEL,(-6.29,y,4.46),(-4.48,y,4.63),.066,6)
        rod(g,FRAME,(-4.48,y,4.63),(-5.79,side*.24,4.81),.046,6)
    rod(g,STEEL,(-4.48,-.43,4.63),(-4.48,.43,4.63),.066,8)
    box(g,FRAME,-5.79,0,4.80,4.87,.16,1.78)
    for side in (-1,1):
        rod(g, STEEL,(-5.79,side*.86,4.835),(-5.79,side*1.04,4.75),.034,6)
    for x,w in ((2.97,2.16),(5.50,1.42)):
        box(g,ROOF,x,0,4.25,4.53,w,1.42)
        for i in range(5):
            box(g, STEEL,x+(i-2)*w/6,0,4.53,4.555,.074,1.18)


def train(head):
    g = Geometry()
    length = 21 if head else 20
    end = length/2-.66
    carbody(g,head,end)
    doors = (-7.68,5.99) if head else (-7.36,7.36)
    for side in (-1,1):
        passenger_side(g,side,doors,head,end)
        coupling(g,side,length/2,side<0 or not head)
    running_gear(g,end,6.19 if head else 5.96)
    if head:
        cab(g,end)
    else:
        pantograph(g)
    return g


def material(key, rgb, roughness, metalness):
    mat = bpy.data.materials.new(key)
    mat.diffuse_color = (*rgb, 1)
    mat.roughness, mat.metallic = roughness, metalness
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    for slot, value in (("Base Color", (*rgb,1)), ("Roughness",roughness), ("Metallic",metalness)):
        bsdf.inputs[slot].default_value = value
    return mat


def make_parts(scene, name, geometry, materials):
    root = bpy.data.objects.new(name, None)
    scene.collection.objects.link(root)
    root.empty_display_size = .3
    for key, faces in geometry.faces.items():
        lookup = {}
        polygons = [[lookup.setdefault(point,len(lookup)) for point in f] for f in faces]
        mesh = bpy.data.meshes.new(name+"."+key)
        mesh.from_pydata(list(lookup), [], polygons)
        mesh.update()
        mesh.materials.append(materials[key])
        obj = bpy.data.objects.new(mesh.name, mesh)
        scene.collection.objects.link(obj)
        obj.parent = root
    return root


def json_parts(root):
    # Same root-relative coordinates, per-corner normals and indexed buffers
    # as build_trees_ru.json_parts, with one editable child per draw material.
    parts = []
    for obj in sorted(root.children, key=lambda child: child.name):
        mesh = obj.data
        mesh.calc_loop_triangles()
        matrix = root.matrix_world.inverted() @ obj.matrix_world
        normal_matrix = matrix.to_3x3().inverted().transposed()
        part = dict(material=mesh.materials[0].name, position=[], normal=[], index=[])
        table = {}
        for tri in mesh.loop_triangles:
            for i, loop in zip(tri.vertices, tri.loops):
                pos = tuple(round(v, 6) for v in matrix @ mesh.vertices[i].co)
                norm = tuple(round(v, 6) for v in
                             (normal_matrix @ mesh.corner_normals[loop].vector).normalized())
                if (pos, norm) not in table:
                    table[pos, norm] = len(table)
                    part["position"].extend(pos)
                    part["normal"].extend(norm)
                part["index"].append(table[pos, norm])
        parts.append(part)
    return parts


def verify(assets):
    limits = {"Church": (1400,2200), "EmuHead": (1,2500), "EmuCar": (1,2500)}
    for name, parts in assets.items():
        count = sum(len(p["index"])//3 for p in parts)
        low, high = limits[name]
        assert low <= count <= high, (name, count)
        bounds = [(min(min(p["position"][k::3]) for p in parts),
                   max(max(p["position"][k::3]) for p in parts)) for k in range(3)]
        print(name, count, "triangles; XYZ bounds", bounds)
        expected = {"Church":[(-3.75,3.75),(-7.4,6.3),(0,18.5)],
                    "EmuHead":[(-10.5,10.5),(-1.7,1.7),(0,4.25)],
                    "EmuCar":[(-10,10),(-1.7,1.7),(0,4.87)]}[name]
        assert all(abs(a-b)<1e-4 for pair, ref in zip(bounds,expected)
                   for a,b in zip(pair,ref)), (name,bounds)
        for part in parts:
            assert part["material"] in PALETTE
            indices = part["index"]
            vertices = [Vector(p) for p in zip(*[iter(part["position"])]*3)]
            for i in range(0,len(indices),3):
                a,b,c = (vertices[j] for j in indices[i:i+3])
                assert (b-a).cross(c-a).length > .0000001, (name,part["material"], a,b,c)


def frame_scene():
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            view = area.spaces.active
            view.region_3d.view_location = (-4,1,5)
            view.region_3d.view_distance = 49
            view.region_3d.view_rotation = Vector((-.42,1,-.46)).to_track_quat("-Z","Y")
            view.shading.color_type = "MATERIAL"
            view.overlay.show_overlays = False


def build(directory):
    directory = Path(directory).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    if any(n in bpy.data.objects for n in LAYOUT) or any(k in bpy.data.materials for k in PALETTE):
        raise RuntimeError("Town names already exist. Use a fresh Blender scene for this build.")
    scene = bpy.data.scenes.new(NAME)
    bpy.context.window.scene = scene
    scene.unit_settings.system = "METRIC"
    mats = {k: material(k,*spec) for k,spec in PALETTE.items()}
    roots = {name: make_parts(scene,name,geometry,mats) for name,geometry in
             [("Church",church()),("EmuHead",train(True)),("EmuCar",train(False))]}
    bpy.context.view_layer.update()
    assets = {name:json_parts(root) for name,root in roots.items()}
    verify(assets)
    bundle = dict(version=1, coordinates="metres; Z up; ground or railhead at zero",
                  assets=assets, materials={k:dict(color=c,roughness=r,metalness=m)
                                             for k,(c,r,m) in PALETTE.items()})
    (directory/(NAME+".mesh.json")).write_text(json.dumps(bundle,separators=(",",":")),encoding="utf8")
    for name in ("EmuHead","EmuCar"):
        roots[name]["roofZ"] = 4.25
    # Export the three unshifted roots, using the standard glTF axis conversion
    # used by the trees. Blender and the custom JSON use the native Z-up frame.
    bpy.ops.export_scene.gltf(filepath=str(directory/(NAME+".glb")), export_format="GLB",
                              use_active_scene=True, export_texcoords=False, export_extras=True)
    for name, position in LAYOUT.items():
        roots[name].location = position
    bpy.context.view_layer.update()
    frame_scene()
    # Write only this scene and its dependencies, including when run over MCP
    # in a file that already contains other work.
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        isolated = Path(temp)/"town.blend"
        bpy.data.libraries.write(str(isolated), {scene}, compress=True)
        subprocess.run([bpy.app.binary_path,"-b",str(isolated),"--python-exit-code","1",
                        "-P",str(Path(__file__).resolve()),"--","--save-scene",
                        "--out",str(directory)], check=True)
    return scene, roots


def scale_person():
    g = Geometry()
    for s in (-1,1):
        x = s*.105
        g.loft("boots",[rect(x,-.045,.002,.141,.282),rect(x,-.045,.095,.138,.275),
                        rect(x,0,.14,.127,.175)])
        g.loft("trousers",[rect(x,0,.10,.12,.17),rect(x,-.014,.51,.144,.18),
                           rect(x*.79,0,.96,.174,.226)])
    g.loft("coat",[rect(0,0,.86,.38,.25),rect(0,0,1.07,.345,.228),
                   rect(0,0,1.38,.45,.263),rect(0,0,1.49,.29,.215)])
    for s in (-1,1):
        rod(g,"coat",(s*.202,0,1.38),(s*.27,.012,1.13),.085,7)
        rod(g,"coat",(s*.27,.012,1.14),(s*.26,-.04,.937),.070,7)
        rod(g,"skin",(s*.26,-.04,.95),(s*.262,-.06,.868),.048,7)
    turned(g,"skin",0,0,[(1.455,.070),(1.535,.067),(1.56,.095),
                          (1.685,.116),(1.75,.100)],10,bottom=True)
    turned(g,"hair",0,0,[(1.69,.118),(1.762,.11),(1.80,.052)],10)
    return g


def render_views(scene, roots, directory):
    """Use a separate photo studio. Model and camera displacements are in metres."""
    from mathutils import Quaternion
    import numpy as np

    studio = bpy.data.scenes.new("Town portraits")
    bpy.context.window.scene = studio
    studio.render.engine = "CYCLES"
    studio.cycles.samples = 12
    studio.cycles.use_denoising = True
    studio.render.resolution_percentage = 100
    studio.render.image_settings.file_format = "PNG"
    studio.render.image_settings.color_mode = "RGB"
    sky = bpy.data.worlds.new("Town daylight")
    studio.world = sky
    sky.use_nodes = True
    bg = next(n for n in sky.node_tree.nodes if n.type=="BACKGROUND")
    bg.inputs[0].default_value = (.78,.856,.96,1)
    bg.inputs[1].default_value = .52

    def prop(name,data):
        ob = bpy.data.objects.new(name,data)
        studio.collection.objects.link(ob)
        return ob

    floor_mat = material("Studio ground",(.285,.321,.319),.97,0)
    floor = bpy.data.meshes.new("Studio plane")
    floor.from_pydata(rect(0,0,-.004,4000,4000),[],[(0,1,2,3)])
    floor.materials.append(floor_mat)
    prop("Studio plane",floor)
    sun = bpy.data.lights.new("Late morning","SUN")
    sun.energy, sun.angle = 2.25, math.radians(10)
    light = prop("Late morning",sun)
    light.rotation_euler = Vector((-.52,.74,-1.18)).to_track_quat("-Z","Y").to_euler()
    camera = bpy.data.cameras.new("Survey camera")
    cam = prop("Survey camera",camera)
    studio.camera = cam
    camera.sensor_fit = "HORIZONTAL"
    camera.clip_end = 3000
    groups = {name:[prop(child.name+" portrait",child.data) for child in root.children]
              for name,root in roots.items()}
    portrait_palette = {"boots":(.043,.041,.04),"trousers":(.092,.118,.15),
                        "coat":(.31,.105,.049),"skin":(.57,.33,.205),"hair":(.11,.077,.054)}
    figure = make_parts(studio,"Scale figure",scale_person(),
                        {k:material(k,c,.88,0) for k,c in portrait_palette.items()})
    rail_mats = {"rail":material("Running rail",(.215,.221,.219),.63,.3),
                 "tie":material("Concrete tie",(.19,.196,.176),.95,0)}

    def track(name,length):
        g = Geometry()
        for side in (-1,1):
            box(g,"rail",0,side*.76,.052,.148,length,.083)
            box(g,"rail",0,side*.76,.148,.18,length,.074)
        for i in range(int(length/.67)):
            box(g,"tie",(i+.5)*.67-length/2,0,0,.064,.20,2.36)
        root = make_parts(studio,name,g,rail_mats)
        return list(root.children)

    tracks = {n:track(n+" portrait track",l) for n,l in (("EmuHead",21),("EmuCar",20))}

    def place(layout,people=()):
        visible_points = []
        for name, objects in groups.items():
            for ob in objects + tracks.get(name,[]):
                ob.hide_render = name not in layout
                if ob.hide_render:
                    continue
                ob.location = layout[name]
                if ob in objects:
                    if name in tracks:
                        ob.location.z += .18
                    visible_points.extend(ob.location+v.co for v in ob.data.vertices)
        for child in figure.children:
            child.hide_render = True
        for pos in people:
            for child in figure.children:
                copy = prop("Person at scale",child.data)
                copy.location = pos
                visible_points.extend(copy.location+v.co for v in copy.data.vertices)
        return visible_points

    def shot(path, eye, aim, size, points, margin=1.11, ortho=False):
        cam.location = eye
        rotation = (Vector(aim)-Vector(eye)).to_track_quat("-Z","Y")
        cam.rotation_euler = rotation.to_euler()
        inverse = Quaternion(rotation).inverted()
        coordinates = [inverse @ (p-cam.location) for p in points]
        xy = [(v.x,v.y) if ortho else (v.x/-v.z,v.y/-v.z) for v in coordinates]
        xs, ys = zip(*xy)
        w = max(max(xs)-min(xs),(max(ys)-min(ys))*size[0]/size[1])*margin
        camera.type = "ORTHO" if ortho else "PERSP"
        if ortho:
            camera.ortho_scale = w
        else:
            camera.lens = camera.sensor_width/w
        camera.shift_x = (max(xs)+min(xs))/(2*w)
        camera.shift_y = (max(ys)+min(ys))/(2*w)
        studio.render.resolution_x, studio.render.resolution_y = size
        studio.render.filepath = str(path)
        bpy.ops.render.render(scene=studio.name, write_still=True)

    directory = Path(directory)
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        temp = Path(temp)
        portraits = [("Church",(13,-22,1.72),(0,0,8),(760,1000)),
                     ("EmuHead",(27,-19,1.72),(1,0,2.15),(1320,495)),
                     ("EmuCar",(-12,-27,1.72),(0,0,2.36),(1320,495))]
        for name,eye,aim,size in portraits:
            shot(temp/(name+".png"),eye,aim,size,place({name:(0,0,0)}))
        # Assemble the three unlabelled eye-level portraits without rescaling.
        sheet = np.ones((1000,2090,4),dtype=np.float32)*.91
        sheet[:,:,3] = 1
        for name,x,y in (("Church",0,0),("EmuHead",770,505),("EmuCar",770,0)):
            img = bpy.data.images.load(str(temp/(name+".png")),check_existing=False)
            w,h = img.size
            pixels = np.empty(w*h*4,dtype=np.float32)
            img.pixels.foreach_get(pixels)
            sheet[y:y+h,x:x+w,:] = pixels.reshape(h,w,4)
            bpy.data.images.remove(img)
        image = bpy.data.images.new("Eye-level portraits",2090,1000,alpha=False,float_buffer=False)
        image.pixels.foreach_set(sheet.ravel())
        image.filepath_raw = str(directory/(NAME+"-eye.png"))
        image.file_format = "PNG"
        image.save()
        bpy.data.images.remove(image)
    # A train made up at its couplers and a detached church share one physical camera.
    layout = {"Church":(-16,9,0),"EmuCar":(-8.5,-3,0),"EmuHead":(12,-3,0)}
    points = place(layout)
    shot(directory/(NAME+"-drone.png"),(21,-39,60),(-1,0,4),(1680,1060),points,1.17)
    layout = {"Church":(-19,0,0),"EmuCar":(-4.8,0,0),"EmuHead":(15.7,0,0)}
    points = place(layout,[(-16.6,-5.45,0),(-11.8,-2.3,0),(21.7,-2.3,0)])
    shot(directory/(NAME+"-scale.png"),(8,-81,8),(0,0,7),(2100,930),points,1.10,True)
    bpy.context.window.scene = scene


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out",type=Path,default=DEFAULT_OUT)
    parser.add_argument("--save-scene",action="store_true",help=argparse.SUPPRESS)
    parser.add_argument("--portraits",action="store_true",help=argparse.SUPPRESS)
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    if args.save_scene:
        assert bpy.context.scene.name == NAME
        frame_scene()
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(args.out/(NAME+".blend")),compress=True)
    else:
        if args.portraits:
            scene = bpy.context.scene
            assert scene.name == NAME
            roots = {n:scene.objects[n] for n in LAYOUT}
        else:
            scene,roots = build(args.out)
        render_views(scene,roots,args.out)
