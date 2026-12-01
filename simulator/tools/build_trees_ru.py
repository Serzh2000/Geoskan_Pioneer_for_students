"""Build six metre-scale Russian trees and shrubs with matching LODs.

blender -b --factory-startup -P tools/build_trees_ru.py
Append -- --out DIRECTORY to choose the destination. The interactive MCP entry
point is build(directory), followed by render_views(scene, roots, directory).
"""
import argparse
import json
import math
import random
import runpy
import subprocess
import sys
import tempfile
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector


NAME = "trees-ru-v2"
DEFAULT_OUT = Path(__file__).resolve().parents[1] / "pioneer-models-staging"
TAU = math.tau
PALETTE = {
    "bark_birch_paper": (.78, .755, .66),
    "bark_birch_scars": (.073, .058, .047),
    "leaf_birch": (.056, .156, .049),
    "leaf_birch_sun": (.132, .304, .081),
    "bark_spruce": (.155, .088, .042),
    "leaf_spruce_deep": (.034, .122, .076),
    "leaf_spruce_needle": (.052, .174, .104),
    "leaf_spruce_tips": (.077, .213, .128),
    "bark_poplar": (.155, .137, .107),
    "leaf_poplar": (.065, .181, .071),
    "leaf_poplar_sun": (.118, .249, .088),
    "bark_pine": (.285, .112, .051),
    "bark_pine_upper": (.525, .236, .103),
    "leaf_pine": (.037, .124, .078),
    "leaf_pine_sun": (.073, .181, .105),
    "bark_maple": (.099, .094, .087),
    "leaf_maple": (.039, .116, .046),
    "leaf_maple_sun": (.079, .190, .061),
    "leaf_shrub": (.061, .158, .068),
    "leaf_shrub_sun": (.113, .242, .096),
}


class Geometry:
    def __init__(self):
        self.points = []
        self.faces = []
        self.keys = []

    def piece(self, points, faces, key):
        offset = len(self.points)
        self.points.extend(points)
        self.faces.extend(tuple(offset + i for i in face) for face in faces)
        self.keys.extend([key] * len(faces))

    def fit_crown(self, diameter, bottom, top):
        ids = {i for f, key in zip(self.faces, self.keys) if PALETTE[key][1] > PALETTE[key][0]
               for i in f}
        bounds = [(min(self.points[i][a] for i in ids), max(self.points[i][a] for i in ids))
                  for a in range(3)]
        # Scale wood in XY as well so branch tips stay inside their leaf clusters.
        sx, sy = (1., 1.) if diameter is None else (diameter / (b - a) for a, b in bounds[:2])
        lo, hi = bounds[2]
        for i, (x, y, z) in enumerate(self.points):
            if i in ids:
                z = bottom + (z - lo) * (top - bottom) / (hi - lo)
            self.points[i] = (x * sx, y * sy, z)
        return sx, sy, lo, hi


def tube(g, stations, sides, key):
    """Stack horizontal sections. The last may collapse to a single endpoint."""
    points, faces, rings = [], [], []
    for x, y, z, radius in stations:
        ring = []
        for j in range(sides if radius else 1):
            a = .19 + TAU * j / sides
            ring.append(len(points))
            points.append((x + radius * math.cos(a), y + radius * math.sin(a), z))
        rings.append(ring)
    faces.append(tuple(reversed(rings[0])))
    for lower, upper in zip(rings, rings[1:]):
        for j in range(sides):
            k = (j + 1) % sides
            faces.append((lower[j], lower[k], upper[0]) if len(upper) == 1
                         else (lower[j], lower[k], upper[k], upper[j]))
    if len(rings[-1]) > 1:
        faces.append(tuple(rings[-1]))
    g.piece(points, faces, key)
    return [[points[i] for i in ring] for ring in rings]


def bark_scars(g, rings):
    rng = random.Random(723)
    # Spacing is organized by facet, so the breaks read from either side of the tree.
    for section, count in enumerate((6, 5, 1)):
        lower, upper = rings[section:section + 2]
        for j in range(count):
            side = (2*j + section + 2) % len(lower)
            other = (side + 1) % len(lower)
            t = (j + rng.uniform(.30, .65)) / count
            def surface(u, h):
                a = Vector(lower[side]).lerp(Vector(upper[side]), h)
                b = Vector(lower[other]).lerp(Vector(upper[other]), h)
                n = (b - a).cross(Vector(upper[side]) - Vector(lower[side])).normalized()
                return tuple(a.lerp(b, u) + .0011*n)
            h = rng.uniform(.010, .026) / (upper[0][2] - lower[0][2])
            left, right = rng.uniform(.02, .20), rng.uniform(.78, 1.)
            g.piece([surface(left, t + .1*h), surface(right, t),
                     surface(right-.09, t + .64*h), surface(left+.17, t + h)],
                    [(0, 1, 2, 3)], "bark_birch_scars")


# Stagger the lower pendants and the middle, overlapping sprays in azimuth.
BIRCH_CLUSTERS = [
    # Centre x, y, z and local radii x, y, z.
    (-.220, -.084, .91, .135, .145, .103),
    (.134, .176, 1.04, .141, .143, .109),
    (-.224, .069, 1.150, .192, .176, .137),
    (.215, -.087, 1.227, .191, .174, .134),
    (-.097, -.176, 1.202, .182, .169, .129),
    (-.027, .181, 1.307, .189, .175, .142),
    (-.195, -.132, 1.380, .192, .170, .135),
    (.199, .115, 1.412, .193, .180, .136),
    (.064, -.154, 1.451, .183, .176, .132),
    (-.118, .091, 1.574, .187, .173, .142),
    (.081, -.013, 1.673, .164, .152, .131),
    (-.019, -.039, 1.814, .121, .118, .111),
]
# Branch insertion heights. A bend above the first few clusters lets their tips droop.
BIRCH_BRANCHES = [
    (.70, .26), (.81, .245), (.89, .13), (.91, .14), (.96, None), (1.02, .09),
    (1.12, .095), (1.15, .09), (1.21, None), (1.34, .055), (1.47, None), (1.64, None),
]
# Each distant cluster covers a small group of adjacent sprays in the main crown.
BIRCH_LOD_CLUSTERS = {
    0: (-.154, -.074, 1.008, .183, .181, .153),
    3: (.151, -.114, 1.230, .232, .223, .181),
    6: (-.145, -.131, 1.359, .226, .215, .177),
    7: (.141, .117, 1.442, .228, .217, .191),
    11: (-.009, .021, 1.705, .170, .171, .193),
}


def leaf_cloud(g, index, lod):
    x, y, z, rx, ry, rz = BIRCH_LOD_CLUSTERS[index] if lod else BIRCH_CLUSTERS[index]
    rng = random.Random(813 + 59*index)
    phase = rng.uniform(0, TAU)
    sides = 4 if lod else 6
    # The uneven rim and two offset poles give the cloud visible thickness
    # and several distinct planes both from above and in profile.
    points = [(x-.31*rx*math.cos(phase), y-.36*ry*math.sin(phase), z+rz),
              (x+.26*rx*math.cos(phase), y+.26*ry*math.sin(phase), z-.87*rz)]
    for j in range(sides):
        angle = phase + TAU*j/sides + rng.uniform(-.15, .15)
        radius = rng.uniform(.84, 1.09)
        z_offset = rz*rng.uniform(-.29, .31)
        points.append((x+rx*radius*math.cos(angle), y+ry*radius*math.sin(angle), z+z_offset))
    hull = bmesh.new()
    try:
        verts = [hull.verts.new(point) for point in points]
        hull.verts.index_update()
        bmesh.ops.convex_hull(hull, input=verts)
        hull.normal_update()
        faces = [tuple(v.index for v in face.verts) for face in hull.faces]
        shades = [face.normal.z < -.27 or
                  (face.normal.z < .32 and face.normal.x > .25 and face.normal.y > .38)
                  for face in hull.faces]
    finally:
        hull.free()
    g.piece(points, faces, "leaf_birch_sun")
    g.keys[-len(faces):] = ["leaf_birch" if shade else "leaf_birch_sun" for shade in shades]
    # The average of all hull vertices is strictly inside the cluster.
    return tuple(sum(axis)/len(points) for axis in zip(*points))


def twig(g, stations, sides, key):
    # Turn each section to follow the branch, including where it curves down.
    path = [Vector(station[:3]) for station in stations]
    offset = path[-1] - path[0]
    transverse = Vector((-offset.y, offset.x, 0)).normalized()
    points, faces = [], []
    for i, origin in enumerate(path[:-1]):
        tangent = (path[i+1] - path[max(0, i-1)]).normalized()
        up = tangent.cross(transverse).normalized()
        side = up.cross(tangent)
        for j in range(sides):
            angle = .19 + TAU*j/sides
            radial = side*math.cos(angle) + up*math.sin(angle)
            points.append(tuple(origin + stations[i][3]*radial))
    points.append(tuple(path[-1]))
    tip = len(points)-1
    for ring in range(len(path)-1):
        base = sides*ring
        for j in range(sides):
            k = (j+1)%sides
            if base+sides == tip:
                faces.append((base+j, base+k, tip))
            else:
                faces.append((base+j, base+k, base+sides+k, base+sides+j))
    g.piece(points, faces, key)


def birch(lod):
    g = Geometry()
    stations = [(0, 0, 0, .038), (.005, -.004, .125, .034),
                (.015, -.014, .64, .025), (-.033, .013, 1.15, .019),
                (.022, .032, 1.57, .011), (-.012, .058, 1.90, 0)]
    if lod:
        stations = [stations[0], stations[1], stations[-1]]
    sides = 3 if lod else 5
    rings = tube(g, stations, sides, "bark_birch_paper")
    g.keys[:sides+1] = ["bark_birch_scars"] * (sides+1)
    # Raise individual points of the dark collar along the next trunk facet.
    for j in range(sides):
        p = Vector(rings[1][j])
        high = Vector(rings[2][0 if lod else j])
        rise = (0, .042, .008, .034, .015)[j]
        g.points[sides+j] = tuple(p.lerp(high, rise/(high.z-p.z)))
    if not lod:
        bark_scars(g, rings[1:-1])
    clusters = BIRCH_LOD_CLUSTERS if lod else range(len(BIRCH_CLUSTERS))
    centres = [leaf_cloud(g, index, lod) for index in clusters]
    bottom, top = .72, 2.
    sx, sy, lo, hi = g.fit_crown(.92, bottom, top)
    for index, (x, y, z) in zip(clusters, centres):
        tip = Vector((x*sx, y*sy, bottom + (z-lo)*(top-bottom)/(hi-lo)))
        insert, lift = BIRCH_BRANCHES[index]
        lower, upper = next((a, b) for a, b in zip(stations, stations[1:]) if a[2] <= insert <= b[2])
        fraction = (insert-lower[2])/(upper[2]-lower[2])
        x, y, z = Vector(lower[:3]).lerp(Vector(upper[:3]), fraction)
        start = Vector((x*sx, y*sy, z))
        trunk_radius = math.fsum((lower[3]*(1-fraction), upper[3]*fraction))
        path = [(*start, min(.010, .53*trunk_radius))]
        if not lod and lift is not None:
            bend = start.lerp(tip, .72)
            bend.z = tip.z + lift
            path.append((*bend, .0046))
        path.append((*tip, 0.))
        twig(g, path, 4 if lod else 3, "bark_birch_paper")
    return g


def spruce(lod):
    g = Geometry()
    tube(g, [(0,0,0,.048), (.006,.003,1.34,.020)], 3 if lod else 6, "bark_spruce")
    rng = random.Random(441)
    # Lower boughs sweep out from high insertions; the tips sag, then turn slightly up.
    tiers = [(.65,.52,.51,6), (.88,.46,.46,5), (1.11,.368,.40,4),
             (1.33,.275,.36,4), (1.53,.197,.32,3)]
    for tier, (z, radius, rise, count) in enumerate(tiers):
        phase = tier*1.73 + .14
        if lod:
            if tier == 4:
                continue
            if tier == 3:
                z, radius = 1.48, .23
            sides = (8,7,6,6)[tier]
            points = [(0,0,z+.08), (0,0,z+rise*1.40)]
            for j in range(sides):
                a = phase + TAU*j/sides
                r = radius * (rng.uniform(.91,1.03) if j%2 == 0 else rng.uniform(.56,.77))
                points.append((r*math.cos(a), r*math.sin(a), z + (.095 if j%2 else rng.uniform(0,.04))))
            faces = []
            for j in range(sides):
                k = (j+1) % sides
                faces.extend([(0, 2+k, 2+j), (1, 2+j, 2+k)])
            g.piece(points, faces, "leaf_spruce_needle" if tier != 2 else "leaf_spruce_deep")
            continue
        for j in range(count):
            a = phase + TAU*j/count + rng.uniform(-.12,.12)
            ca, sa = math.cos(a), math.sin(a)
            r = radius*rng.uniform(.87,1.06)
            w = r*math.sin(math.pi/count)*rng.uniform(.94,1.13)
            base = z + rng.uniform(-.024,.034)
            def point(u,v,h):
                return (r*u*ca-w*v*sa, r*u*sa+w*v*ca, base+rise*h)
            # Two sharp ends separated by a bite in the lip of the bough.
            pts = [point(-.04,0,.99), point(.49,-.95,.36), point(.96,-.41,.10),
                   point(.80,.03,.17), point(1.02,.28,0), point(.56,.88,.28),
                   point(.46,-.04,.61), point(.42,.05,.21)]
            faces = [(6,jj,(jj+1)%6) for jj in range(6)]
            faces.extend((7,(jj+1)%6,jj) for jj in range(6))
            key = ("leaf_spruce_deep","leaf_spruce_needle","leaf_spruce_needle","leaf_spruce_tips")[(tier + j//2)%4]
            g.piece(pts, faces, key)
    # Slim terminal shoot joins the top whorl.
    sides = 4 if lod else 7
    shoot = [(0,0,1.81), (.017,-.008,2.10)]
    for j in range(sides):
        a = TAU*j/sides + .35
        r = .112 if j%2 == 0 else .078
        shoot.append((r*math.cos(a),r*math.sin(a),1.748+.078*(j%2)))
    faces = []
    for j in range(sides):
        k = (j+1)%sides
        faces.extend([(0,2+k,2+j), (1,2+j,2+k)])
    g.piece(shoot, faces, "leaf_spruce_tips")
    g.fit_crown(1., .64, 2.10)
    return g


def leaf_facets(g, pts, faces, leaf):
    g.piece(pts, faces, leaf)
    for i, (a,b,c) in enumerate(faces):
        normal = (Vector(pts[b])-Vector(pts[a])).cross(Vector(pts[c])-Vector(pts[a])).normalized()
        if normal.z + .23*normal.x - .18*normal.y > .18:
            g.keys[-len(faces)+i] = leaf + "_sun"


def spray(g, centre, radii, sides, lod, seed, leaf):
    """A closed tuft. Staggered, scalloped shoulders break up its outline in plan."""
    rng = random.Random(seed)
    phase = rng.uniform(0, TAU)
    points = [(-.16, .10, -.91), (.21, -.13, 1.)]
    faces = []
    levels = [(0, 1.)] if lod else [(-.42, .85), (.32, .98)]
    for level, (height, width) in enumerate(levels):
        for j in range(sides):
            a = phase + TAU*(j + .39*level + rng.uniform(-.09, .09))/sides
            r = width * rng.uniform(.84, 1.13)
            points.append((r*math.cos(a), r*math.sin(a), height + rng.uniform(-.20, .20)))
    for j in range(sides):
        a, b = 2+j, 2+(j+1)%sides
        faces.append((0, b, a))
        if not lod:
            faces.extend([(a,b,a+sides), (b,b+sides,a+sides)])
            a, b = a+sides, b+sides
        faces.append((1,a,b))
    if lod:
        # Tip the sparse hull before stretching it to the proportions of a spray.
        # This distributes its corners across the upper and lower canopy.
        tilt = rng.choice((-1,1)) * rng.uniform(.55,.85)
        co, si = math.cos(tilt), math.sin(tilt)
        points = [(co*x+si*z, y, -si*x+co*z) for x,y,z in points]
    pts = [tuple(c + v*r for c,v,r in zip(centre, p, radii)) for p in points]
    leaf_facets(g, pts, faces, leaf)


def crown_whorl(g, count, radius, height, angle, radii, sides, lod, seed, leaf):
    """Overlap sprays along a broken spiral, at slightly different heights."""
    for j in range(count):
        a = angle + TAU*j/count
        centre = (radius*math.cos(a), radius*math.sin(a),
                  height + .29*radii[2]*math.sin(2*a + .6*j))
        spray(g, centre, radii, sides, lod, seed + 71*j, leaf)


def poplar(lod):
    g = Geometry()
    tube(g, [(0,0,0,.045), (.009,-.004,.43,.035), (-.014,.007,2.61,0)],
         4 if lod else 6, "bark_poplar")
    # Ascending, close-set sprays taper to a single upright leader.
    leaf = "leaf_poplar"
    if lod:
        # Trace the whole column so that distant sprays cannot open a gap at the waist.
        rings = [(.64,.195), (1.07,.32), (1.58,.34), (2.04,.263), (2.45,.155)]
        pts = [(-.015,-.028,.30), (.015,.012,2.8)]
        faces = []
        for row, (z, radius) in enumerate(rings):
            for j in range(6):
                a = TAU*j/6 + .22*row
                r = radius*(1+.12*math.sin(2*a+1.1*row))
                pts.append((r*math.cos(a)+.018*math.sin(row), r*math.sin(a),
                            z+.16*math.cos(3*a+.7*row)))
                i, k = 2+6*row+j, 2+6*row+(j+1)%6
                if row == 0:
                    faces.append((0,k,i))
                else:
                    faces.extend([(i-6,k-6,i), (k-6,k,i)])
                if row == len(rings)-1:
                    faces.append((1,i,k))
        leaf_facets(g, pts, faces, leaf)
    else:
        crown_whorl(g, 4, .104, .95, .27, (.19,.185,.61), 5, lod, 234, leaf)
        crown_whorl(g, 4, .123, 1.56, 2.15, (.216,.208,.61), 5, lod, 556, leaf)
        crown_whorl(g, 3, .080, 2.11, .74, (.158,.167,.45), 5, lod, 697, leaf)
        spray(g, (.008,-.02,2.48), (.123,.138,.35), 5, lod, 788, leaf)
    g.fit_crown(.70, .30, 2.80)
    return g


def pine(lod):
    g = Geometry()
    sides = 3 if lod else 7
    stations = [(0,0,0,.067), (.013,.009,.56,.053), (-.026,.013,1.20,.039),
                (.010,.032,1.64,.030), (.084,.023,2.09,0)]
    if lod:
        stations.pop(1)
    tube(g, stations, sides, "bark_pine")
    # Colour the continuous trunk above the 1.20 m ring without duplicating caps.
    upper_start = 1 + sides*(len(stations)-3)
    g.keys[upper_start:] = ["bark_pine_upper"]*(len(g.keys)-upper_start)
    # Scots pine scaffold limbs sweep out, then turn up into broad terminal pads.
    pads = [(-.33,-.13,1.78,.32,.25,.136), (.33,.015,1.86,.34,.26,.15),
            (.018,.29,1.92,.37,.28,.156), (.095,-.23,2.015,.36,.25,.141),
            (-.093,.025,2.066,.39,.31,.134)]
    for j, (x,y,z,rx,ry,rz) in enumerate(pads):
        spray(g, (x,y,z), (rx,ry,rz), 4 if lod else 7, lod, 167+41*j, "leaf_pine")
        path = [(-.004,.023,1.32+.10*j,.031-.003*j)]
        if not lod:
            path.append((.68*x,.70*y,z-.18,.018))
        path.append((x,y,z,0))
        twig(g, path, 3 if lod else 4, "bark_pine_upper")
    if lod:
        g.fit_crown(None, 1.656, 2.20)
    return g


def maple(lod):
    g = Geometry()
    tube(g, [(0,0,0,.063), (-.015,.012,.66,.049), (.016,.003,1.60,0)],
         4 if lod else 6, "bark_maple")
    leaf = "leaf_maple"
    for j in range(3):
        a = .45 + TAU*j/3
        path = [(-.01,.01,.46+.055*j,.030), (.32*math.cos(a),.32*math.sin(a),1.03,0)]
        twig(g, path, 3 if lod else 5, "bark_maple")
    crown_whorl(g, 3 if lod else 5, .35, 1.00, .45, (.355,.338,.307), 4 if lod else 5, lod, 925, leaf)
    crown_whorl(g, 2 if lod else 4, .265, 1.31, 1.27, (.362,.341,.324), 4 if lod else 5, lod, 682, leaf)
    spray(g, (-.062,.031,1.52), (.398,.384,.290), 4 if lod else 6, lod, 709, leaf)
    g.fit_crown(1.4,.67,1.80)
    return g


def shrub(lod):
    g = Geometry()
    leaf = "leaf_shrub"
    crown_whorl(g, 4 if lod else 6, .239, .214, .17, (.232,.212,.233), 5, lod, 481, leaf)
    crown_whorl(g, 2 if lod else 3, .164, .352, 1.63, (.224,.197,.218), 5, lod, 363, leaf)
    spray(g, (-.072,.059,.408), (.216,.202,.201), 5, lod, 526, leaf)
    g.fit_crown(.90,0,.60)
    # Near-ground sprays splay across the soil while the upper shoots stand free.
    g.points = [(x,y,.25*z if z < .14 else .035+(z-.14)*.565/.46) for x,y,z in g.points]
    return g


SPECIES = {"Birch": birch, "Spruce": spruce, "Poplar": poplar,
           "Pine": pine, "Maple": maple, "Shrub": shrub}


def make_materials():
    materials = {}
    for key, rgb in PALETTE.items():
        mat = bpy.data.materials.new(key)
        mat.diffuse_color = (*rgb, 1)
        mat.roughness = .91
        mat.use_nodes = True
        shader = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        shader.inputs["Base Color"].default_value = (*rgb, 1)
        shader.inputs["Roughness"].default_value = .91
        shader.inputs["Metallic"].default_value = 0.
        materials[key] = mat
    return materials


def make_tree(scene, name, g, x, materials):
    root = bpy.data.objects.new(name, None)
    scene.collection.objects.link(root)
    root.empty_display_size = .07
    root.location.x = x
    mesh = bpy.data.meshes.new(name + "_mesh")
    mesh.from_pydata(g.points, [], g.faces)
    mesh.update()
    obj = bpy.data.objects.new(name + "_geometry", mesh)
    scene.collection.objects.link(obj)
    obj.parent = root
    keys = list(dict.fromkeys(g.keys))
    for key in keys:
        mesh.materials.append(materials[key])
    for face, key in zip(mesh.polygons, g.keys):
        face.material_index = keys.index(key)
        face.use_smooth = key.startswith("leaf_") and not name.startswith("Spruce")
    if not name.startswith("Spruce"):
        facet = .40 if name.startswith("Birch") else .57
        normals = [(0, 0, 0)] * len(mesh.loops)
        corner_normals = mesh.corner_normals
        for face in mesh.polygons:
            if face.use_smooth:
                for i in face.loop_indices:
                    normals[i] = corner_normals[i].vector.lerp(face.normal, facet).normalized()
        mesh.normals_split_custom_set(normals)
    return root, keys


def json_parts(root, keys):
    obj, = root.children
    mesh = obj.data
    mesh.calc_loop_triangles()
    matrix = root.matrix_world.inverted() @ obj.matrix_world
    normal_matrix = matrix.to_3x3().inverted().transposed()
    parts = [dict(material=k, position=[], normal=[], index=[]) for k in keys]
    tables = [{} for k in keys]
    for tri in mesh.loop_triangles:
        part, table = parts[tri.material_index], tables[tri.material_index]
        for i, loop in zip(tri.vertices, tri.loops):
            pos = tuple(round(v, 6) for v in matrix @ mesh.vertices[i].co)
            norm = tuple(round(v, 6) for v in (normal_matrix @ mesh.corner_normals[loop].vector).normalized())
            if (pos, norm) not in table:
                table[pos, norm] = len(table)
                part["position"].extend(pos)
                part["normal"].extend(norm)
            part["index"].append(table[pos, norm])
    return parts


def frame_lineup():
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            space = area.spaces.active
            space.region_3d.view_distance = 14.
            space.region_3d.view_location = (0,1.5,1.15)
            space.region_3d.view_rotation = Vector((-.12,1.,-.55)).to_track_quat("-Z","Y")
            space.shading.color_type = "MATERIAL"
            space.overlay.show_overlays = False


def save_model_scene(scene, directory):
    # Save a regular, framed project without bringing along other open user scenes.
    with tempfile.TemporaryDirectory(dir=directory) as scratch:
        isolated = Path(scratch) / "scene.blend"
        bpy.data.libraries.write(str(isolated), {scene}, compress=True)
        subprocess.run([bpy.app.binary_path, "-b", "--factory-startup", str(isolated),
                        "--python-exit-code", "1", "-P", str(Path(__file__).resolve()), "--",
                        "--save-scene", "--out", str(directory.resolve())], check=True)


def build(directory):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    if any(name+suffix in bpy.data.objects for name in SPECIES for suffix in ("", "_LOD1")):
        raise ValueError("Tree root names already in use. Rebuild in a fresh Blender file.")
    scene = bpy.data.scenes.new(NAME)
    bpy.context.window.scene = scene
    scene.unit_settings.system = "METRIC"
    materials = make_materials()
    roots, material_keys = {}, {}
    for lod in (False, True):
        for column, (species, generate) in enumerate(SPECIES.items()):
            name = species + ("_LOD1" if lod else "")
            root, keys = make_tree(scene, name, generate(lod), 2.*column-5., materials)
            root.location.y = 3.5 if lod else 0.
            roots[name], material_keys[name] = root, keys
    bpy.context.view_layer.update()
    assets = {k: json_parts(root, material_keys[k]) for k, root in roots.items()}
    bundle = dict(version=1, coordinates="metres; Z up; origin at trunk base, ground level",
                  materials={k: dict(color=v, roughness=.91, metalness=0) for k,v in PALETTE.items()},
                  assets=assets)
    report = ["# Деревья trees-ru-v2", "",
              "Метры, Z вверх. Границы заданы в локальных координатах относительно основания.",
              "На снимках деревья увеличены в 5 раз, рост фигуры 1,8 м. На снимке lod показаны модели LOD1.",
              "", "| Ассет | Треугольники | Bbox min (X, Y, Z), м | Bbox max (X, Y, Z), м | Материалы |",
              "|---|---:|---|---|---|"]
    for species in SPECIES:
        for name in (species, species+"_LOD1"):
            parts = assets[name]
            count = sum(len(p["index"]) for p in parts)//3
            lo, hi = (60, 80) if name.endswith("LOD1") else (200, 350)
            assert lo <= count <= hi, (name, count)
            points = [p["position"][i:i+3] for p in parts for i in range(0,len(p["position"]),3)]
            axes = list(zip(*points))
            bounds = [", ".join(f"{op(axis):.6f}" for axis in axes) for op in (min, max)]
            keys = material_keys[name]
            for key in keys:
                r, green, _ = PALETTE[key]
                assert key.startswith("leaf_" if green > r else "bark_"), key
            report.append(f"| {name} | {count} | {bounds[0]} | {bounds[1]} | {', '.join(keys)} |")
    (directory / (NAME+"-report.md")).write_text("\n".join(report)+"\n", encoding="utf8")
    (directory / (NAME+".mesh.json")).write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf8")
    # The inspection lineup is a Blender scene choice. All GLB nodes start at their own origins.
    placement = {name: root.location.copy() for name,root in roots.items()}
    try:
        for root in roots.values():
            root.location = (0,0,0)
        bpy.context.view_layer.update()
        bpy.ops.export_scene.gltf(filepath=str(directory / (NAME+".glb")), export_format="GLB",
                                  use_active_scene=True, export_texcoords=False)
    finally:
        for name, location in placement.items():
            roots[name].location = location
        bpy.context.view_layer.update()
    frame_lineup()
    save_model_scene(scene, directory)
    return scene, roots


def render_views(scene, roots, directory):
    # A separate temporary studio keeps lights, sweep and cameras out of all model files.
    studio = bpy.data.scenes.new("Tree portraits")
    studio.render.engine = "CYCLES"
    studio.cycles.samples = 12
    studio.cycles.use_denoising = True
    studio.render.resolution_percentage = 100
    studio.render.image_settings.file_format = "PNG"
    world = bpy.data.worlds.new("Soft skylight")
    studio.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (.78,.85,1.,1)
    bg.inputs[1].default_value = .68
    blocks = []
    floor_material = bpy.data.materials.new("Warm grey sweep")
    floor_material.diffuse_color = (.41,.398,.35,1)
    def prop(name, data):
        ob = bpy.data.objects.new(name, data)
        studio.collection.objects.link(ob)
        blocks.append(ob)
        return ob
    floor = bpy.data.meshes.new("Studio sweep")
    sweep = [(-110,0), (20,0)]
    for j in range(1, 13):
        angle = .5*math.pi*j/12
        sweep.append((20+18*math.sin(angle), 18*(1-math.cos(angle))))
    sweep.append((38,80))
    floor.from_pydata([(x,y,z) for y,z in sweep for x in (-110,110)], [],
                      [(2*i,2*i+1,2*i+3,2*i+2) for i in range(len(sweep)-1)])
    for poly in floor.polygons:
        poly.use_smooth = True
    floor.materials.append(floor_material)
    prop("Sweep", floor).location.z = -.001
    camera = bpy.data.cameras.new("Portrait lens")
    camera.type = "ORTHO"
    cam = prop("Portrait camera", camera)
    studio.camera = cam
    lamp = bpy.data.lights.new("Softbox", "AREA")
    light = prop("Afternoon light", lamp)
    light.location = (-15,-24,38)
    light.rotation_euler = (-light.location).to_track_quat("-Z","Y").to_euler()
    lamp.energy, lamp.shape, lamp.size = 22500, "DISK", 16.
    # Use the same 1.8 m scale figure as the railway and church portraits.
    town = runpy.run_path(str(Path(__file__).with_name("build_town_ru.py")))
    clothes = {"boots":(.043,.041,.04), "trousers":(.092,.118,.15), "coat":(.31,.105,.049),
               "skin":(.57,.33,.205), "hair":(.11,.077,.054)}
    figure_mats = {k:town["material"](k,c,.88,0) for k,c in clothes.items()}
    figure = town["make_parts"](studio,"Scale figure",town["scale_person"](),figure_mats)
    figure.location = (-12.85,-.80,0)
    figure.rotation_euler.z = -.23
    figure_meshes = [ob.data for ob in figure.children]
    blocks.extend([*figure.children, figure])
    meshes = {}
    for species, x in zip(SPECIES, (-16.,-9.8,-4.,2.1,10.45,17.4)):
        for suffix in ("", "_LOD1"):
            name = species+suffix
            ob = prop(name+" portrait", roots[name].children[0].data)
            ob.location.x = x
            ob.scale = (5.,5.,5.)
            meshes[name] = ob
    try:
        for label, eye, aim in [
            ("eye", (.7,-76,1.70), (.7,0,6.85)),
            ("drone", (4,-52,49), (.7,0,6.0)),
            ("lod", (.7,-76,1.70), (.7,0,6.85)),
        ]:
            for name, ob in meshes.items():
                ob.hide_render = name.endswith("_LOD1") != (label == "lod")
            camera.type = "ORTHO" if label == "drone" else "PERSP"
            cam.location = eye
            cam.rotation_euler = (Vector(aim)-Vector(eye)).to_track_quat("-Z","Y").to_euler()
            camera.ortho_scale = 42
            camera.lens = 65
            camera.clip_end = 250
            studio.render.resolution_x, studio.render.resolution_y = 1920, 800
            studio.render.filepath = str(Path(directory) / (NAME+"-"+label+".png"))
            bpy.ops.render.render(scene=studio.name, write_still=True)
    finally:
        for ob in blocks:
            bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.scenes.remove(studio)
        bpy.data.meshes.remove(floor)
        for mesh in figure_meshes:
            bpy.data.meshes.remove(mesh)
        for mat in figure_mats.values():
            bpy.data.materials.remove(mat)
        bpy.data.materials.remove(floor_material)
        bpy.data.cameras.remove(camera)
        bpy.data.lights.remove(lamp)
        bpy.data.worlds.remove(world)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--save-scene", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    if args.save_scene:
        assert bpy.context.scene.name == NAME
        frame_lineup()
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(args.out / (NAME+".blend")), compress=True)
    else:
        built_scene, built_roots = build(args.out)
        render_views(built_scene, built_roots, args.out)
