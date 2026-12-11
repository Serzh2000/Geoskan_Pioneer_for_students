"""Everyday layered wardrobes for the Quaternius Universal Base Characters.

The draped surfaces reuse the body's skinning and UVs. Material changes replace
the covered skin, rather than drawing an extra body under the same surface.
Cuffs, seams, pocket flaps and fasteners follow the nearest body triangles.
"""
from math import cos, exp, sin, sqrt, tau
from statistics import median

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


from wardrobe_styles import OUTFITS, WARDROBE_STYLES, select_outfit, wardrobe_metadata
from wardrobe_accessories import build_role_accessories


def _rgb(value):
    return tuple((int(value[i:i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4))


def _material(name, color, roughness=.88):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*color, 1)
    material.use_nodes = True
    tree = material.node_tree
    tree.nodes.clear()
    shader = tree.nodes.new("ShaderNodeBsdfPrincipled")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = roughness
    output = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(shader.outputs["BSDF"], output.inputs["Surface"])
    return material


def _blend(a, b, t):
    return a + (b - a) * t


def _ease(x):
    x = max(0, min(1, x))
    return x * x * (3 - 2 * x)


class Fit:
    def __init__(self, body, rig, outfit, persona):
        self.body, self.rig, self.outfit = body, rig, outfit
        self.city = bool(persona.get("wardrobeStyle"))
        self.age = persona.get("ageGroup", "adult")
        self.build = persona["build"]
        self.mesh = body.data
        self.original = [v.co.copy() for v in self.mesh.vertices]
        self.floor = min(v.z for v in self.original)
        self.scale = (max(v.z for v in self.original) - self.floor) / 1.78
        bones = rig.data.bones
        self.waist = bones["pelvis"].head_local.z
        self.neck = bones["neck_01"].head_local.z
        self.shoulder = abs(bones["upperarm_l"].head_local.x)
        self.wrist = abs(bones["hand_l"].head_local.x)
        self.hip_x = abs(bones["thigh_l"].head_local.x)
        self.knee = bones["calf_l"].head_local.z
        self.front = median([v.y for v in self.original
                             if abs(v.x) < self.shoulder and self.waist + .03 < v.z < self.neck - .05])
        # Derive the sleeve cut in the fitted body instead of assuming the sex-specific arm length.
        hand = body.vertex_groups.get("hand_l")
        knuckle = [v.co.x for v in self.mesh.vertices if hand and
                   any(g.group == hand.index and g.weight > .6 for g in v.groups)]
        if knuckle:
            self.wrist = min(knuckle)
        self.sleeve = _blend(self.shoulder, self.wrist, outfit.sleeve)
        self.sleeve_band = .022 * self.scale if outfit.sleeve > .8 else 0
        self.hem = self.waist + max(-.035, outfit.hem) * self.scale
        self.shoe_top = self.floor + outfit.shoe_top * self.scale
        self.collar_width = min(.115 * self.scale, self.shoulder * .73)
        self.collar_slope = .16 if self.city else .30
        self.collar_height = self.neck + (.010 if self.city else -.010) * self.scale
        self.collar_band = (.009 if self.city else .018) * self.scale
        self.neck_top = self.neck + .035 * self.scale
        self.arms = sorted(
            [tuple(bones[name + "_" + side].head_local.copy() for name in ("upperarm", "lowerarm", "hand"))
             for side in ("l", "r")],
            key=lambda arm: arm[0].x,
        ) if self.city else []
        self.footprints = {}
        for side in (-1, 1):
            foot = [v for v in self.original if v.x * side > 0 and v.z < self.floor + .042 * self.scale]
            self.footprints[side] = tuple((min(v[i] for v in foot), max(v[i] for v in foot)) for i in (0, 1))

    def neckline(self, point):
        # A slightly lowered front with a geometrically cut edge, at the base
        # of the neck. The cut follows the same plane on both sides of the mesh.
        return self.collar_height + (point.y - self.front) * self.collar_slope

    def section(self, point):
        x, y, z = point
        outfit = self.outfit
        if z < self.shoe_top:
            return "sole" if z < self.floor + .024 * self.scale else "shoe"
        if z >= self.neck_top:
            return "skin"
        if z < self.hem - .012:
            return "trousers"
        if abs(x) > self.sleeve or (abs(x) < self.collar_width and z > self.neckline(point)):
            return "skin"
        if self.sleeve_band and abs(x) > self.sleeve - self.sleeve_band:
            return "cuff"
        if abs(x) < self.collar_width and z > self.neckline(point) - self.collar_band:
            return "cuff"
        if z < self.hem + .012 and outfit.cut == "sweater":
            return "cuff"
        if outfit.cut in {"coat", "rain"} and y < self.front and abs(x) < .028 + .064 * _ease((z - self.waist) / .38):
            return "lining"
        if outfit.cut == "courier":
            arm = _blend(self.shoulder, self.sleeve, .57)
            if arm < abs(x) < arm + .024 * self.scale:
                return "reflective"
        if outfit.cut == "construction":
            if abs(x) > self.shoulder * .88:
                return "lining"
            if self.waist + .17 * self.scale < z < self.waist + .22 * self.scale:
                return "reflective"
        if outfit.cut == "business" and y < self.front - .035:
            lapel_bottom = self.neck - .227 * self.scale
            opening = .013 * self.scale + (z-lapel_bottom) * .31
            if z > lapel_bottom and abs(x) < opening:
                return "cuff" if abs(x) < .0085 * self.scale else "reflective"
        if outfit.cut == "track" and y < self.front - .038 and abs(x) < .011:
            return "cuff"
        return "top"

    def sleeve_displacement(self, point, puffed):
        x, y, z = point
        start, elbow, wrist = self.arms[x > 0]
        a, b = (start, elbow) if abs(x) < abs(elbow.x) else (elbow, wrist)
        fraction = max(0, min(1, (abs(x) - abs(a.x)) / max(.001, abs(b.x - a.x))))
        center = a.lerp(b, fraction)
        radial = Vector((0, y - center.y, z - center.z))
        cuff = _ease((self.sleeve - abs(x)) / (.035 * self.scale))
        padding = self.outfit.volume * self.scale * .70
        if self.outfit.sleeve > .8:
            taper = _ease((abs(x) - self.shoulder) / (self.sleeve - self.shoulder))
            radius = self.scale * _blend(.075, .048, taper)
            padding = max(padding, min(.034 * self.scale, (radius - radial.length) * .66))
        if puffed:
            along = max(0, abs(x) - self.shoulder)
            chamber = .5 - .5 * cos(tau * along / (.085 * self.scale))
            padding += .013 * self.scale * chamber
        return radial.normalized() * (padding * cuff)

    def reshape(self, sections):
        for v, p, section in zip(self.mesh.vertices, self.original, sections):
            if section == "skin":
                continue
            x, y, z = p
            outfit = self.outfit
            if section in {"sole", "shoe"}:
                taper = _ease((self.shoe_top - z) / .054)
                width = .013 if outfit.cut in {"track", "sweater"} else .009
                center = self.hip_x if x > 0 else -self.hip_x
                v.co.x = x + (x - center) * (width * 15) * taper
                v.co.y = y + (y - .04) * .18 * taper
                # The outsole grows up from the lowest original sole vertex.
                # It never pushes the contact plane down.
                rise = _ease((z - self.floor) / .030) * taper
                v.co.z = z + .006 * rise
                continue
            if section == "trousers":
                center_x = self.hip_x if x > 0 else -self.hip_x
                center_y = _blend(.08, .033, _ease(z / self.knee))
                radial = Vector((x - center_x, y - center_y, 0))
                volume = outfit.leg_volume * self.scale * _ease((z - self.shoe_top) / .075)
                relaxed = outfit.cut in {"cargo", "sweater", "track"}
                if relaxed:
                    volume *= 1.1 + .22 * sin(z * 9)
                inner_hip = _ease((z - (self.waist - .29 * self.scale)) / .21)
                if y > self.front and abs(x) < self.hip_x * 1.7:
                    # Relax the rear seam without building out the profile of a fitted pair of trousers.
                    neutral = self.front + (.083 if self.age == "child" else .114) * self.scale
                    v.co.y += min(0, neutral - y) * inner_hip * .58 * (1-_ease(abs(x)/(self.hip_x*1.7)))
                # Leg ease starts below the pelvis. Only a small seam allowance belongs at the seat.
                seat = _ease((z - self.waist + .235 * self.scale) / (.18 * self.scale))
                volume *= 1 - .66 * seat
                if radial.length > .001 and z < self.waist - .23:
                    # An unbroken fabric tube rounds off the calf and the space behind the knee.
                    ankle = self.shoe_top + .025
                    ankle_to_knee = _ease((z - ankle) / max(.08, self.knee - ankle))
                    r_x = self.scale * _blend(.053 if relaxed else .043, .082 if relaxed else .074, ankle_to_knee)
                    r_y = self.scale * _blend(.055 if relaxed else .047, .091 if relaxed else .083, ankle_to_knee)
                    angle = radial.normalized()
                    cloth = 1 / sqrt((angle.x / r_x) ** 2 + (angle.y / r_y) ** 2)
                    volume = max(volume, (cloth - radial.length) * .82)

            elif not self.city and abs(x) > self.shoulder + .03:
                radial = Vector((0, y - .062, z - (self.neck - .067)))
                volume = outfit.volume * self.scale * _ease((self.sleeve - abs(x)) / .025)
                if outfit.sleeve > .8 and radial.length > .001:
                    taper = _ease((abs(x) - self.shoulder) / (self.sleeve - self.shoulder))
                    textile_radius = self.scale * _blend(.108 if outfit.cut in {"coat", "sweater"} else .097, .055, taper)
                    volume = max(volume, (textile_radius - radial.length) * .8)
            else:
                radial = Vector((x, y - self.front, 0))
                volume = outfit.volume * self.scale * _ease((self.neckline(p) - z) / .036)
                volume += .019 * (1 - _ease((z - self.hem) / .29)) if outfit.cut in {"coat", "rain"} else 0
                if outfit.cut == "sweater":
                    volume += .009 * exp(-((z - self.hem - .08) / .08) ** 2)
                if abs(x) < self.shoulder * .95 and self.waist + .043 < z < self.neck - .065:
                    # Keep the underlying width distinction, but give cloth a smooth front
                    # and back envelope instead of tracing individual pectoral or ab folds.
                    side = min(.99, abs(x) / (self.shoulder * 1.22))
                    chest = _ease((z - self.waist - .10) / .23)
                    fuller = .018 if self.build in {"fuller", "stocky"} else 0
                    upper = .091 if self.age == "child" else .128 + fuller
                    lower = .080 if self.age == "child" else .102 + fuller
                    depth = self.scale * _blend(lower, upper, chest) * sqrt(1 - side * side)
                    original = abs(y - self.front)
                    top_edge = _ease((self.neck - .065 - z) / .10)
                    bottom_edge = _ease((z - self.waist - .043) / .11)
                    side_edge = 1 - _ease((abs(x) / self.shoulder - .78) / .17)
                    textile = .89 if self.age == "child" or outfit.cut in {"coat", "sweater"} else .71
                    v.co.y += (-1 if y < self.front else 1) * (depth - original) * textile * top_edge * bottom_edge * side_edge

            puffed = outfit.cut == "puffer" and section in {"top", "cuff"}
            if self.city and section != "trousers":
                if puffed:
                    chamber = .5 - .5 * cos(tau * (z - self.hem) / (.103 * self.scale))
                    collar = _ease((self.collar_height - z) / (.065 * self.scale))
                    volume += .016 * self.scale * chamber * collar
                shoulder = _ease((abs(x) - self.shoulder + .018 * self.scale) / (.065 * self.scale))
                displacement = radial.normalized() * volume
                if shoulder:
                    displacement = displacement.lerp(self.sleeve_displacement(p, puffed), shoulder)
                v.co += displacement
            elif radial.length > .0001:
                if puffed and z < self.neck - .033:
                    expanded = abs(x) > self.shoulder + .025
                    along = (abs(x) - self.shoulder) if expanded else (z - self.hem)
                    chamber = .5 - .5 * cos(tau * along / ((.077 if expanded else .103) * self.scale))
                    end = _ease((self.sleeve - abs(x)) / .045) if expanded else _ease((self.neck - .033 - z) / .05)
                    volume += .019 * self.scale * chamber ** .68 * end
                v.co += radial.normalized() * volume
            if self.city and section == "trousers" and outfit.cut in {"coat", "rain"}:
                hem = self.waist + outfit.hem * self.scale
                covered = _ease((z - hem - .022 * self.scale) / (.11 * self.scale))
                outer = max(0, abs(v.co.x) - self.hip_x)
                v.co.x -= (1 if v.co.x > 0 else -1) * .31 * outer * covered
            if outfit.cut in {"coat", "rain"} and abs(x) < self.hip_x * 1.91 and y > self.front + .035:
                # This layer is hidden by the articulated coat. Give it clearance through
                # the full stride so the original body profile cannot emerge through the back.
                high = 1 - _ease((z - self.waist - .033 * self.scale) / (.090 * self.scale))
                low = _ease((z - self.waist + .209 * self.scale) / (.073 * self.scale))
                depth = max(0, v.co.y - self.front - .032 * self.scale)
                v.co.y -= depth * high * low * .96


def _cut_garment_edges(fit):
    # Split actual body faces at the sleeve, lower hem and neckline.
    # The interpolation also maintains UVs and skin weights along each edge.
    mesh = bmesh.new()
    mesh.from_mesh(fit.mesh)
    planes = [((0, 0, fit.hem + offset),(0, 0, 1)) for offset in (-.012, .012)]
    planes += [((fit.sleeve * side, 0, 0),(1, 0, 0)) for side in (-1,1)]
    if fit.sleeve_band:
        planes += [(((fit.sleeve - fit.sleeve_band) * side, 0, 0), (1, 0, 0)) for side in (-1, 1)]
    planes += [((0, fit.front, fit.collar_height + offset), (0, -fit.collar_slope, 1)) for offset in (0, -fit.collar_band)]
    planes.append(((0, 0, fit.neck_top), (0, 0, 1)))
    if fit.outfit.cut == "construction":
        planes += [((0, 0, fit.waist + offset * fit.scale), (0, 0, 1)) for offset in (.17, .22)]
        planes += [((side * fit.shoulder * .88, 0, 0), (1, 0, 0)) for side in (-1, 1)]
    if fit.outfit.cut == "courier":
        arm = _blend(fit.shoulder, fit.sleeve, .57)
        planes += [((side * (arm + edge * fit.scale), 0, 0), (1, 0, 0))
                   for side in (-1,1) for edge in (0, .024)]
    if fit.outfit.cut == "business":
        bottom = fit.neck - .227 * fit.scale
        planes += [((side * .013 * fit.scale, 0, bottom), (side, 0, -.31)) for side in (-1, 1)]
        planes += [((side * .0085 * fit.scale, 0, 0), (1, 0, 0)) for side in (-1, 1)]
        planes.append(((0, 0, bottom), (0, 0, 1)))
    for at, normal in planes:
        bmesh.ops.bisect_plane(mesh, geom=[*mesh.verts,*mesh.edges,*mesh.faces],
                             dist=.000015, plane_co=at, plane_no=normal)
    # The band stops at the collar sides. Cut those material borders only in its height band.
    for side in (-1, 1):
        collar_faces = [face for face in mesh.faces if
                        min(v.co.z for v in face.verts) < fit.neck_top + .005 * fit.scale and
                        max(v.co.z for v in face.verts) > fit.collar_height - .09 * fit.scale and
                        min(v.co.x * side for v in face.verts) < fit.collar_width + .002 * fit.scale and
                        max(v.co.x * side for v in face.verts) > fit.collar_width - .002 * fit.scale]
        if collar_faces:
            edges = dict.fromkeys(edge for face in collar_faces for edge in face.edges)
            vertices = dict.fromkeys(vertex for edge in edges for vertex in edge.verts)
            bmesh.ops.bisect_plane(mesh, geom=[*vertices, *edges, *collar_faces], dist=.000015,
                                 plane_co=(side * fit.collar_width, 0, 0), plane_no=(1, 0, 0))
    mesh.to_mesh(fit.mesh)
    mesh.free()
    fit.mesh.update()


def _material_slots(fit):
    mesh, outfit = fit.mesh, fit.outfit
    top = _rgb(outfit.top)
    trousers = _rgb(outfit.trousers)
    trim = _rgb(outfit.trim)
    sole = _rgb(outfit.sole)
    dark = tuple(value * .46 for value in trousers)
    values = {
        "top": top, "trousers": trousers, "sole": sole,
        "shoe": dark, "cuff": tuple(value * .57 for value in top),
        "lining": tuple(_blend(value, .15, .24) for value in top),
        "seam": tuple(_blend(value, .72, .15) for value in top), "button": trim,
        "pocket": tuple(value * .80 for value in top),
    }
    if outfit.cut == "construction":
        values["lining"] = _rgb("596365")
    if outfit.cut in {"construction", "business", "courier"}:
        values["reflective"] = _rgb("d1c9a6" if outfit.cut != "business" else "aaa6a0")
    slots = {"skin": 0}
    materials = {}
    for label, color in values.items():
        mat = _material(f"{outfit.cut} / {label}", color, .70 if label in {"sole", "shoe", "button"} else .88)
        if label not in {"seam", "button", "lace", "pocket"}:
            slots[label] = len(mesh.materials)
            mesh.materials.append(mat)
        materials[label] = mat
    return slots, materials


class SurfaceDetails:
    def __init__(self, fit):
        self.fit = fit
        fit.mesh.calc_loop_triangles()
        self.triangles = [tuple(tri.vertices) for tri in fit.mesh.loop_triangles]
        self.surface = BVHTree.FromPolygons([v.co for v in fit.mesh.vertices], self.triangles, all_triangles=True)

    def vertex_at(self, point, distance):
        co, normal, index, _ = self.surface.find_nearest(point, distance)
        if index is None:
            return None
        mesh = self.fit.mesh
        vertices = [mesh.vertices[i] for i in self.triangles[index]]
        a, b, c = [v.co for v in vertices]
        u, v, q = b - a, c - a, co - a
        d00, d01, d11 = u.dot(u), u.dot(v), v.dot(v)
        det = d00 * d11 - d01 * d01
        if det < 1.e-16:
            return None
        weight_b = (d11 * q.dot(u) - d01 * q.dot(v)) / det
        weight_c = (d00 * q.dot(v) - d01 * q.dot(u)) / det
        return co + normal * .0038, (vertices, (1 - weight_b - weight_c, weight_b, weight_c))

    def front_panel(self, name, corners, material):
        """Attach a small polygon via barycentric transfer of the native weights."""
        points, weights = [], []
        for x, y, z in corners:
            origin = Vector((x, -1, z))
            look = Vector((0, 1, 0))
            location, _, _, _ = self.surface.ray_cast(origin, look, 1.5)
            if location is None:
                return None
            vertex = self.vertex_at(location, .006)
            if vertex is None:
                return None
            point, weight = vertex
            points.append(point)
            weights.append(weight)
        body = self.fit.body
        data = bpy.data.meshes.new(name)
        data.from_pydata(points, [], [tuple(range(len(points)))])
        data.update()
        obj = bpy.data.objects.new(name, data)
        body.users_collection[0].objects.link(obj)
        obj.parent = body.parent
        obj.matrix_world = body.matrix_world.copy()
        data.materials.append(material)
        groups = [obj.vertex_groups.new(name=group.name) for group in body.vertex_groups]
        for i, (vertices, factors) in enumerate(weights):
            totals = {}
            for vertex, factor in zip(vertices, factors):
                for group in vertex.groups:
                    totals[group.group] = totals.get(group.group, 0) + group.weight * factor
            for group, value in totals.items():
                if value > .0001:
                    groups[group].add([i], value, "REPLACE")
        skin = obj.modifiers.new("Attached to UBC rig", "ARMATURE")
        skin.object = self.fit.rig
        return obj


def _details(fit, materials):
    surface = SurfaceDetails(fit)
    outfit = fit.outfit
    objects = []

    def panel(name, material, xz):
        obj = surface.front_panel(name, [(x, 0, z) for x, z in xz], materials[material])
        if obj is not None:
            objects.append(obj)

    def rectangle(name, material, left, right, base, top):
        panel(name, material, [(left, base), (right, base), (right, top), (left, top)])

    if outfit.cut in {"jacket", "track", "puffer", "rain", "courier"}:
        bottom = max(fit.hem + .031, fit.waist + .08)
        top = fit.neck - .075
        # Split the zipper into short ribbons so it hugs the curved torso.
        z = bottom
        while z < top:
            rectangle("Застёжка", "seam", -.0045, .0045, z, min(z + .012, top))
            z += .012
        rectangle("Бегунок", "button", -.007, .007, top - .018, top + .004)
    if outfit.cut in {"coat", "rain"}:
        z = fit.neck - .12
        for side in (-1, 1):
            lapel = [(.030, z - .068), (.077, z - .010), (.088, z + .058), (.055, z + .074)]
            panel("Отворот воротника", "seam", [(x * side, at) for x, at in lapel[::side]])
        button_levels = (.10, .174, .248)
        for level in button_levels:
            x, z = .066, fit.waist + level
            panel("Пуговица", "button", [(x-.007,z),(x,z-.008),(x+.007,z),(x,z+.008)])
    if outfit.cut == "cargo":
        for level in (.114, .181, .248, .315):
            z = fit.waist + level
            panel("Пуговица рубашки", "seam", [(-.005,z),(0,z-.005),(.005,z),(0,z+.005)])
    if outfit.cut in {"sweater", "coat"}:
        z = fit.waist + (.112 if outfit.cut in {"jacket", "sweater"} else -.044)
        for side in (-1, 1):
            x = side * (fit.hip_x * .92)
            rectangle("Клапан кармана", "pocket", x - .026, x + .026, z, z + .014)
    if outfit.cut == "track":
        for side in (-1, 1):
            x = side * fit.hip_x * 1.34
            z = fit.knee + .045
            while z < fit.waist - .024:
                rectangle("Кант бокового шва", "button", x-.007, x+.007, z, z+.025)
                z += .025
    if len(objects) < 2:
        return objects
    # Keep all these details in one skinned mesh. Repeated fasteners should not
    # cost one draw call per fastener for every adult in a group.
    previous = bpy.context.view_layer.objects.active
    selected = tuple(bpy.context.selected_objects)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    active = objects[0]
    bpy.context.view_layer.objects.active = active
    bpy.ops.object.join()
    active.name = "Детали одежды"
    active.select_set(False)
    for obj in selected:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = previous
    return [active]


def _shoes(fit, materials):
    """Build closed leather/cloth shoe shells with geometric sole and native ankle/toe articulation."""
    body, outfit = fit.body, fit.outfit
    result = []
    steps = 20
    for side, suffix in ((-1, "r"), (1, "l")):
        (left, right), (front, heel) = fit.footprints[side]
        size = fit.scale
        widen = size * (.017 if outfit.cut in {"track", "sweater"} else .011)
        center_x = (left + right) / 2
        width = (right - left) / 2 + widen
        front -= .024 * size
        heel += .013 * size
        center_y = (front + heel) / 2
        length = (heel - front) / 2
        ankle_x = side * fit.hip_x
        ankle_y = fit.rig.data.bones["foot_" + suffix].head_local.y
        collar = fit.shoe_top
        rings = [
            (center_x, center_y, width * .96, length * .97, fit.floor),
            (center_x, center_y, width, length, fit.floor + .012 * size),
            (center_x, center_y, width * .97, length * .99, fit.floor + .029 * size),
            (center_x, center_y+.004, width*.91, length*.95, fit.floor + .045 * size),
            (_blend(center_x, ankle_x, .53), _blend(center_y, ankle_y, .50), width*.70, length*.58, fit.floor+.067 * size),
            (ankle_x, ankle_y, max(.038 * size,width*.63), max(.041 * size,length*.26), collar),
        ]
        vertices = []
        for n, (x, y, w, depth, at) in enumerate(rings):
            for k in range(steps):
                a = tau * k / steps
                # The toe box is round with a broad toe and a narrower heel.
                toes = min(0, sin(a))
                heel_narrowing = 1 - .18 * max(0, sin(a)) + .055 * abs(toes)
                z = at - (.004 if n == 2 else .012 if n in {3, 4} else 0) * abs(toes)
                vertices.append((x + w * cos(a) * heel_narrowing, y + depth * sin(a), z))
        faces = [tuple(reversed(range(steps)))]
        for n in range(len(rings)-1):
            for k in range(steps):
                a, b = n*steps+k, n*steps+(k+1)%steps
                faces.append((a,b,b+steps,a+steps))
        faces.append(tuple(range((len(rings)-1)*steps, len(rings)*steps)))
        name = "Обувь " + suffix.upper()
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(vertices, [], faces)
        mesh.update()
        shoe = bpy.data.objects.new(name, mesh)
        body.users_collection[0].objects.link(shoe)
        shoe.parent = body.parent
        shoe.matrix_world = body.matrix_world.copy()
        for key in ("sole","shoe","cuff"):
            mesh.materials.append(materials[key])
        for face in mesh.polygons:
            row = (face.index-1)//steps
            face.material_index = 0 if row < 2 else 2 if row >= 4 else 1
            face.use_smooth = row in {2,3,4}
        foot = shoe.vertex_groups.new(name="foot_"+suffix)
        toe = shoe.vertex_groups.new(name="ball_"+suffix)
        ankle = shoe.vertex_groups.new(name="calf_"+suffix)
        for v in mesh.vertices:
            row = v.index // steps
            tip = .85 * _ease((center_y - v.co.y) / (length*.52)) if row < 4 else 0
            cuff = .1 if row == len(rings)-1 else 0
            foot.add([v.index], 1-tip-cuff, "REPLACE")
            if tip:
                toe.add([v.index], tip, "REPLACE")
            if cuff:
                ankle.add([v.index], cuff, "REPLACE")
        skin = shoe.modifiers.new("UBC foot and toe", "ARMATURE")
        skin.object = fit.rig
        result.append(shoe)
    return result


def _remove_covered_toes(fit):
    # Delete the foot surfaces inside the shoe. The remaining trouser legs overlap the shoe collars.
    mesh = bmesh.new()
    mesh.from_mesh(fit.mesh)
    faces = [face for face in mesh.faces if max(v.co.z for v in face.verts) < fit.floor + .049 * fit.scale]
    bmesh.ops.delete(mesh, geom=faces, context="FACES")
    mesh.to_mesh(fit.mesh)
    mesh.free()


def _coat_tails(fit, material):
    """Two articulated cloth panels, with a front opening and rear vent."""
    body = fit.body
    objects = []
    surface = SurfaceDetails(fit)
    waist = fit.waist + (.070 if fit.city else .118) * fit.scale
    for side, suffix in ((-1, "r"), (1, "l")):
        samples = 22
        verts = []
        rows = (0, .22, .53, .79, 1)
        for along in rows:
            at = _blend(waist, fit.waist + fit.outfit.hem * fit.scale, along)
            for i in range(samples + 1):
                # One arc around the half-body with open front and a center back vent.
                angle = _blend(-1.38, _blend(1.60, 1.48, _ease((along-.60)/.4)), i/samples)
                radius = _blend(fit.hip_x * 1.94, fit.hip_x * 2.12, along)
                rear = max(0, sin(angle))
                x = side * (radius * cos(angle) + along * .011 * (1-rear))
                allowance = .155 + .081 * _ease(along/.43) + rear * .035 * _ease(along/.25)
                y = fit.front + fit.scale * allowance * sin(angle)
                z = at + (.019 * (1-abs(sin(angle))) if along == 1 else 0)
                direction = Vector((side * cos(angle), sin(angle), 0))
                if fit.city and along < 1:
                    # Start the panels at the fitted jacket surface. Moving toward
                    # the hem releases the cloth to leave room for either thigh.
                    origin = Vector((0, fit.front, waist)) + direction * (.48 * fit.scale)
                    contact, _, _, _ = surface.surface.ray_cast(origin, -direction, .50 * fit.scale)
                    if contact is not None:
                        contact += direction * (.005 * fit.scale)
                        flare = _ease(along)
                        x = _blend(contact.x, x, flare)
                        y = _blend(contact.y, y, flare)
                point = Vector((x, y, z))
                if fit.city and fit.outfit.cut == "rain":
                    # The coat flares from the waist, but the upper thigh can
                    # be wider at this height, especially at the sides.
                    center = Vector((0, fit.front, z))
                    direction = (point - center).normalized()
                    origin = center + direction * (.48 * fit.scale)
                    contact, _, _, _ = surface.surface.ray_cast(origin, -direction, .50 * fit.scale)
                    if contact is not None:
                        ease = (.005 + .036 * _ease(along / .50)) * fit.scale
                        point += direction * max(0, (contact - point).dot(direction) + ease)
                verts.append(point)
        width = samples + 1
        faces = []
        for j in range(len(rows)-1):
            for i in range(samples):
                a = j*width+i
                face = (a,a+1,a+width+1,a+width)
                faces.append(face if side > 0 else tuple(reversed(face)))
        name = 'Полы пальто ' + suffix.upper()
        data = bpy.data.meshes.new(name)
        data.from_pydata(verts, [], faces)
        data.update()
        obj = bpy.data.objects.new(name,data)
        body.users_collection[0].objects.link(obj)
        obj.parent = body.parent
        obj.matrix_world = body.matrix_world.copy()
        data.materials.append(material)
        for polygon in data.polygons:
            polygon.use_smooth = True
        groups = [obj.vertex_groups.new(name=group.name) for group in body.vertex_groups]
        for v in data.vertices:
            along = rows[v.index // width]
            hit = surface.vertex_at(v.co, .22 * fit.scale)
            if hit is None:
                follow = _ease(along / .65) * .90
                groups[body.vertex_groups["pelvis"].index].add([v.index],1-follow,"REPLACE")
                if follow:
                    groups[body.vertex_groups["thigh_"+suffix].index].add([v.index],follow,"REPLACE")
                continue
            _, (source, factors) = hit
            weights = {}
            for vertex, factor in zip(source, factors):
                for group in vertex.groups:
                    weights[group.group] = weights.get(group.group, 0) + factor * group.weight
            if fit.city and fit.outfit.cut == "rain":
                # Keep the waist sewn to the jacket and let each panel bend
                # with the leg it covers. The two panels separate at the vent.
                follow = .78 * _ease((along - .24) / .76)
                weights = {group: weight * (1 - follow) for group, weight in weights.items()}
                thigh = body.vertex_groups["thigh_" + suffix].index
                weights[thigh] = weights.get(thigh, 0) + follow
            for group, weight in weights.items():
                if weight > .0001:
                    groups[group].add([v.index],weight,"REPLACE")
        solidify = obj.modifiers.new('Кромка ткани','SOLIDIFY')
        solidify.thickness = .004
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=solidify.name)
        mod = obj.modifiers.new('UBC coat','ARMATURE')
        mod.object = fit.rig
        objects.append(obj)
    return objects


def add_wardrobe(body, rig, persona):
    """Fit and skin one of six wardrobes. Returns accessory objects to export."""
    outfit = select_outfit(persona)
    fit = Fit(body, rig, outfit, persona)
    _cut_garment_edges(fit)
    fit.original = [vertex.co.copy() for vertex in fit.mesh.vertices]
    slots, materials = _material_slots(fit)
    sections = [fit.section(v) for v in fit.original]
    for polygon in fit.mesh.polygons:
        center = sum((fit.original[i] for i in polygon.vertices), Vector()) / len(polygon.vertices)
        polygon.material_index = slots[fit.section(center)]
    fit.reshape(sections)
    fit.mesh.update()
    body["city_wardrobe"] = outfit.cut
    body["city_wardrobe_title"] = outfit.title
    details = _details(fit, materials)
    shoes = _shoes(fit, materials)
    tails = _coat_tails(fit, materials["top"]) if outfit.cut in {"coat", "rain"} else []
    extras = build_role_accessories(fit, materials, persona)
    _remove_covered_toes(fit)
    return [*shoes, *tails, *details, *extras]
