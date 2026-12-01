"""Bake distance meshes from the same dressed body parts used by the near crowd.

Blender: --background --python tools/bake_people_lod.py
Distances stay in millimetres in the bundle. Each face has one sRGB colour,
transferred from the original vertex-coloured surface after simplification.
"""
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys

import bpy
from mathutils.bvhtree import BVHTree

sys.path.insert(0,str(Path(__file__).resolve().parent))
from bake_portrait_silhouettes import portrait_heads


DIRECTORY = Path(__file__).resolve().parents[1] / "public/assets/models/props"
SOURCE = DIRECTORY / "people-ru-v2.blend"
OUTPUT = DIRECTORY / "people-ru-lod.json"
BUDGET = {
    "head": (106, 49),
    "torso": (108, 48),
    "foot": (28, 14),
    "limb": (61, 22),
}


def srgb_byte(linear):
    channel = max(0.0, min(1.0, linear))
    value = 12.92 * channel if channel < 0.0031308 else 1.055 * channel ** (1 / 2.4) - 0.055
    return round(255 * value)


def shells(mesh):
    """Find connected clothing pieces across the source's duplicate colour-seam vertices."""
    coords = [v.co.copy() for v in mesh.vertices]
    parent = list(range(len(coords)))
    shared = {}

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, point in enumerate(coords):
        parent[i] = shared.setdefault(tuple(point), i)
    for face in mesh.polygons:
        a, b, c = map(root, face.vertices)
        parent[b] = parent[c] = a
    groups = defaultdict(list)
    for face in mesh.polygons:
        groups[root(face.vertices[0])].append(face)
    return sorted(groups.values(), key=lambda faces: -sum(face.area for face in faces))


def face_color(mesh, face):
    # All three source vertices have the same finish. The author splits vertices at colour seams.
    return tuple(mesh.color_attributes["COLOR_0"].data[face.vertices[0]].color[:3])


def packed(rgb):
    r, g, b = map(srgb_byte, rgb)
    return r << 16 | g << 8 | b


def main_bands(mesh, shell):
    """Recognise the horizontal, complete colour bands on a ring-built garment."""
    levels = sorted({mesh.vertices[i].co.z for face in shell for i in face.vertices})
    zones = mesh.attributes["_ZONE"].data
    rows = [[] for _ in levels[:-1]]
    row_index = {z: i for i, z in enumerate(levels)}
    for face in shell:
        zs = [mesh.vertices[v].co.z for v in face.vertices]
        a, b = row_index[min(zs)], row_index[max(zs)]
        if a == b:
            continue
        if b != a + 1:
            return None
        rows[a].append(face)
    if not rows or not rows[0] or len(rows[0]) % 2:
        return None
    sides = len(rows[0]) // 2
    if sides < 5 or any(len(row) != 2 * sides for row in rows):
        return None
    row_zones = [{round(zones[f.vertices[0]].value) for f in row} for row in rows]
    changes = {i for i in range(1, len(rows)) if len(row_zones[i-1]) == len(row_zones[i]) == 1
               and row_zones[i-1] != row_zones[i]}
    if not changes:
        return None
    # Each source loft starts each quad on the lower ring. Its second triangle ends on the upper ring.
    rings = [[mesh.vertices[f.vertices[0]].co.copy() for f in row[::2]] for row in rows]
    rings.append([mesh.vertices[f.vertices[2]].co.copy() for f in rows[-1][1::2]])
    if any(len({tuple(p) for p in ring}) != sides or any(p.z != z for p in ring)
           for ring, z in zip(rings, levels)):
        return None
    return rings, rows, changes


def banded_garment(mesh, bands, limit):
    rings, rows, changes = bands
    keep = sorted({0, len(rings)-1, *changes})
    if (limit + 4) // (2 * len(keep)) < 3:
        return None
    sides = min(8, len(rings[0]), (limit + 4) // (2 * len(keep)))
    count = min(len(rings), (limit + 4) // (2 * sides))
    # Keep waist, hem and shoulder breaks that depart most from the interpolated silhouette.
    while len(keep) < count:
        errors = []
        for low, high in zip(keep, keep[1:]):
            a, b = rings[low], rings[high]
            for idx in range(low + 1, high):
                ring = rings[idx]
                t = (ring[0].z - a[0].z) / (b[0].z - a[0].z)
                errors.append((max((p - u.lerp(v, t)).length for p,u,v in zip(ring, a, b)), idx))
        keep.append(max(errors)[1])
        keep.sort()
    columns = [round(i * len(rings[0]) / sides) for i in range(sides)]
    points = [rings[i][j] for i in keep for j in columns]
    part = {"xyz": [round(c * 1000) for p in points for c in p], "index": [], "color": []}

    def triangle(a, b, c, face):
        part["index"].extend((a, b, c))
        part["color"].append(packed(face_color(mesh, face)))

    for k, (low, high) in enumerate(zip(keep, keep[1:])):
        for j, column in enumerate(columns):
            a, b = k * sides + j, k * sides + (j + 1) % sides
            face = rows[(low + high - 1) // 2][2 * column]
            triangle(a, b, b + sides, face)
            triangle(a, b + sides, a + sides, face)
    top = (len(keep) - 1) * sides
    for j in range(1, sides - 1):
        triangle(0, j+1, j, rows[0][0])
        triangle(top, top+j, top+j+1, rows[-1][0])
    return part


def joined(a, b):
    offset = len(a["xyz"]) // 3
    return {"xyz": a["xyz"] + b["xyz"], "index": a["index"] + [i + offset for i in b["index"]],
            "color": a["color"] + b["color"]}


def bake_level(obj, modifier, source_triangles, limit, surface, facial_details):
    modifier.ratio = min(1.0, limit / source_triangles)
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh()
    try:
        tree, colours, zones = surface
        mesh.calc_loop_triangles()
        points = [v.co for v in mesh.vertices]
        positions = [round(axis * 1000) for xyz in points for axis in xyz]
        indices, palette = [], []
        for face in mesh.loop_triangles:
            a, b, c = (points[i] for i in face.vertices)
            centre = (a + b + c) / 3
            probes = [(centre + v) * .5 for v in (a, b, c)]
            if not facial_details:
                probes.extend([centre, (a+b+centre)/3, (b+c+centre)/3, (c+a+centre)/3])
            samples = [tree.find_nearest(p)[2] for p in probes]
            zone = Counter(zones[i] for i in samples).most_common(1)[0][0]
            tones = [colours[i] for i in samples if facial_details or zones[i] == zone]
            indices.extend(face.vertices)
            palette.append(packed([sorted(s[k] for s in tones)[len(tones)//2] for k in range(3)]))
        if not palette or len(palette) > limit + 2:
            raise ValueError(f"{obj.name}: requested {limit} triangles, got {len(palette)}")
        return {"xyz": positions, "index": indices, "color": palette}
    finally:
        evaluated.to_mesh_clear()


def bake_part(source, limits):
    groups = shells(source)
    total_area = sum(f.area for group in groups for f in group)
    facial_details = source.name.endswith("_head")
    # Tiny isolated pocket seams, laces or zipper rods otherwise survive as collapsed slivers.
    if facial_details:
        groups = [list(source.polygons)]
    else:
        minimum = .015 if "_foreArm_" in source.name else .033
        groups = [group for group in groups if sum(f.area for f in group) >= minimum * total_area]
    bands = main_bands(source, groups[0]) if source.name.endswith("_torso") else None
    garments = [banded_garment(source, bands, round(n * .76)) for n in limits] if bands else []
    if garments and all(garments):
        groups = groups[1:]
    else:
        garments = [None, None]
    points, faces, remap, colours, zones = [], [], {}, [], []
    for group in groups:
        for polygon in group:
            face = []
            for idx in polygon.vertices:
                pos = tuple(source.vertices[idx].co)
                if pos not in remap:
                    remap[pos] = len(points)
                    points.append(pos)
                face.append(remap[pos])
            faces.append(face)
            colours.append(face_color(source, polygon))
            zones.append(source.attributes["_ZONE"].data[polygon.vertices[0]].value)
    if not faces:
        return garments
    surface = BVHTree.FromPolygons(points, faces, all_triangles=True), colours, zones
    base = bpy.data.meshes.new("crowd-lod-bake")
    base.from_pydata(points, [], faces)
    base.update()
    obj = bpy.data.objects.new("crowd-lod-bake", base)
    bpy.context.scene.collection.objects.link(obj)
    try:
        base.calc_loop_triangles()
        modifier = obj.modifiers.new("Distance simplification", "DECIMATE")
        modifier.use_collapse_triangulate = True
        levels = []
        for limit, garment in zip(limits, garments):
            remaining = limit - (len(garment["color"]) if garment else 0)
            detail = bake_level(obj, modifier, len(base.loop_triangles), remaining, surface, facial_details)
            levels.append(joined(garment, detail) if garment else detail)
        return levels
    finally:
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(base)


def bake(source=SOURCE, target=OUTPUT):
    kit = json.loads(source.with_suffix(".mesh.json").read_text("utf-8"))
    keys = sorted(key for key in kit["assets"] if not key.endswith("_head") and
                  (key.rsplit("_", 1)[0] in kit["meta"]["outfits"] or key.rsplit("_", 2)[0] in kit["meta"]["outfits"]))
    with bpy.data.libraries.load(str(source), link=False) as (available, loaded):
        if not set(keys).issubset(available.meshes):
            raise ValueError("Body-part names disagree between the Blender library and the web kit")
        loaded.meshes = list(keys)
    parts = portrait_heads(kit,DIRECTORY)
    try:
        for key, mesh in zip(keys, loaded.meshes):
            part = key.split("_")[2]
            parts[key] = bake_part(mesh, BUDGET.get(part, BUDGET["limb"]))
    finally:
        for mesh in loaded.meshes:
            bpy.data.meshes.remove(mesh)
    target.write_text(json.dumps(parts, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    print(f"Baked {len(parts)} body parts into {target.name} ({target.stat().st_size} bytes)")


if __name__ == "__main__":
    bake()
