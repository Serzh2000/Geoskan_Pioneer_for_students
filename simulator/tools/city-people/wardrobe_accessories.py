"""Procedural hats, hoods and bags for the UBC wardrobe, fitted to its rest bones."""
from math import cos, sin, tau

import bpy


def _attach(fit, name, vertices, faces, materials, bone, segments=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    body = fit.body
    obj = bpy.data.objects.new(name, mesh)
    body.users_collection[0].objects.link(obj)
    obj.parent = body.parent
    obj.matrix_world = body.matrix_world.copy()
    for material in materials:
        mesh.materials.append(material)
    group = obj.vertex_groups.new(name=bone)
    group.add(list(range(len(vertices))), 1, "REPLACE")
    for face in mesh.polygons:
        if segments is not None and 0 < face.index <= segments:
            face.material_index = min(1, len(materials) - 1)
        face.use_smooth = segments is not None
    skin = obj.modifiers.new("UBC clothing rig", "ARMATURE")
    skin.object = fit.rig
    return obj


def _profile_mesh(rings, count=16):
    verts = [tuple(profile(tau * i / count)) for profile in rings for i in range(count)]
    faces = [tuple(reversed(range(count)))]
    for row in range(len(rings) - 1):
        for i in range(count):
            a, b = row * count + i, row * count + (i + 1) % count
            faces.append((a, b, b + count, a + count))
    faces.append(tuple(range(len(verts) - count, len(verts))))
    return verts, faces


def _hat(fit, materials, kind):
    head = fit.rig.data.bones["Head"].head_local
    scalp = [vertex for vertex in fit.original if vertex.z > head.z + .032 * fit.scale]
    top = max(p.z for p in scalp)
    x = (min(p.x for p in scalp) + max(p.x for p in scalp)) / 2
    y = (min(p.y for p in scalp) + max(p.y for p in scalp)) / 2
    width = max(abs(p.x - x) for p in scalp) + .013 * fit.scale
    depth = max(abs(p.y - y) for p in scalp) + .012 * fit.scale
    cap = kind == "security"
    helmet = kind == "construction"
    band = top - (.047 if helmet else .051 if cap else .059) * fit.scale
    roof = top + (.053 if helmet else .023 if cap else .018) * fit.scale
    profile = [
        (band, 1.12 if helmet else 1.035),
        (band + .012 * fit.scale, 1.15 if helmet else 1.05),
        (band + (roof - band) * .50, .98 if helmet else 1.00 if cap else .89),
        (band + (roof - band) * .79, .79 if helmet else .85 if cap else .66),
        (roof - .009 * fit.scale, .55 if helmet else .72 if cap else .38),
        (roof, .24 if helmet else .43 if cap else .10),
    ]
    rings = [lambda a, z=z, scale=scale: (x + width * scale * cos(a), y + depth * scale * sin(a), z)
             for z, scale in profile]
    vertices, faces = _profile_mesh(rings, 20)
    title = "Строительная каска" if helmet else "Кепка" if cap else "Вязаная шапка"
    objects = [_attach(fit, title, vertices, faces, (materials["top"], materials["cuff"]), "Head", 20)]
    if cap or helmet:
        # The inner rear edge sits beneath the band. Hard hats have a short, broad brim.
        widths = [-.86, -.58, -.30, 0, .30, .58, .86]
        upper = []
        for t in widths:
            upper.append((x + t * width, y - depth * .76, band + .008))
        peak = 1.31 if helmet else 1.48
        for t in reversed(widths):
            upper.append((x + t * width, y - depth * (peak - .30 * t * t), band - .008))
        size = len(upper)
        lower = [(a, b, c - .004 * fit.scale) for a, b, c in upper]
        edge = [(i, (i + 1) % size, (i + 1) % size + size, i + size) for i in range(size)]
        objects.append(_attach(fit, "Поля каски" if helmet else "Козырёк", upper + lower,
                               [tuple(range(size)), tuple(reversed(range(size, 2 * size))), *edge],
                               (materials["cuff"],), "Head"))
    return objects


def _hood(fit, materials):
    z = fit.neck - .095 * fit.scale
    back = [v.co.y for v in fit.mesh.vertices
            if abs(v.co.x) < fit.shoulder * .62 and abs(v.co.z - z) < .045 * fit.scale]
    y = max(back, default=fit.front + .12 * fit.scale) + .011 * fit.scale

    def ring(width, depth, height):
        return lambda a: (fit.shoulder * width * cos(a), y + fit.scale * depth * sin(a),
                          z + fit.scale * (height + .020 * sin(a)))

    # The final two rings tuck inside the rim, so the lowered hood has a recessed lining.
    profiles = [(.22, .028, -.081), (.53, .056, -.056), (.66, .065, -.023),
                (.59, .045, .017), (.48, .034, .014), (.30, .024, -.036)]
    vertices, faces = _profile_mesh([ring(*profile) for profile in profiles])
    hood = _attach(fit, "Опущенный капюшон", vertices, faces,
                   (materials["top"], materials["cuff"]), "spine_03", 16)
    for face in hood.data.polygons:
        face.material_index = int(face.index > 3 * 16)
    return hood


def _school_bag(fit, materials):
    # Use a solid, round-cornered parcel envelope with an overlapping top flap.
    scale = fit.scale
    z = (fit.waist + fit.neck) / 2 - .042 * scale
    rear = max(p.y for p in fit.original if abs(p.x) < fit.shoulder * .65 and abs(p.z - z) < .085 * scale)
    width = fit.shoulder * .77
    half_height = .145 * scale
    depth = .072 * scale
    section = [(-.76,-1),(.76,-1),(1,-.76),(1,.76),(.76,1),(-.76,1),(-1,.76),(-1,-.76)]
    verts = [(w * width, rear + scale * .009 + y, z + h * half_height)
             for y in (0, depth) for w, h in section]
    faces = [tuple(reversed(range(8))), tuple(range(8,16))]
    faces += [(i, (i+1)%8, 8+(i+1)%8,8+i) for i in range(8)]
    bag = _attach(fit, "Школьный рюкзак", verts, faces,
                  (materials["pocket"], materials["cuff"]), "spine_03")
    bag.data.polygons[1].material_index = 1
    # The pack has one stable attachment in the upper spine and no loose props.
    return bag


def build_role_accessories(fit, materials, persona):
    kind = fit.outfit.cut
    variant = persona.get("wardrobeVariant")
    if variant is None and persona.get("wardrobeStyle") is None:
        return []
    season = persona.get("season")
    result = []
    if kind in {"construction", "security"}:
        result.extend(_hat(fit, materials, kind))
    if (kind == "puffer" or season == "winter" and kind in {"coat", "sweater"}) and variant is not None and variant % 3 != 1:
        result.extend(_hat(fit, materials, "winter"))
    if kind == "rain":
        result.append(_hood(fit, materials))
    if kind == "sweater" and variant is not None and variant % 2 == 0:
        result.append(_school_bag(fit, materials))
    return result
