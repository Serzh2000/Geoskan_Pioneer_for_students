"""Export the editable Housing RU Blender library and photograph example assemblies.

blender -b --factory-startup -P tools/build_housing_ru.py
Arguments after --: --source FILE --out DIR --skip-photos
Mesh coordinates and collision custom properties are local to each asset object.
Move objects freely on the library sheet. Apply rotation and scale before export.
"""
import argparse
from collections import defaultdict
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

NAME = "housing-ru-v1"
STAGING = Path(__file__).resolve().parents[1] / "pioneer-models-staging"
MATERIALS = "wall trim plinth roof door glass_lit glass_dark metal brick_accent tile_accent".split()
EXAMPLES = {"Panel": (9, 2), "Brick": (5, 2), "Modern": (9, 2), "Stalin": (6, 2), "Tower": (14, 1)}
HOUSES = {"Gable": (5.8, 5.2), "Hip": (5.8, 5.4), "TwoStorey": (5.4, 5.2), "Flat": (6, 5.4)}


def mesh_parts(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    parts, tables = {}, defaultdict(dict)
    for tri in mesh.loop_triangles:
        key = mesh.materials[tri.material_index].name
        part = parts.setdefault(key, dict(material=key, position=[], normal=[], index=[]))
        table = tables[key]
        normal = tuple(round(v, 6) for v in tri.normal)
        for i in tri.vertices:
            pos = tuple(round(v, 5) for v in mesh.vertices[i].co)
            vertex = (pos, normal)
            if vertex not in table:
                table[vertex] = len(table)
                part["position"].extend(pos)
                part["normal"].extend(normal)
            part["index"].append(table[vertex])
    return list(parts.values())


def assembly(style, n, sections, meta):
    """Yield one section-local asset name and translation per instance."""
    w, h = meta[style]["sectionW"], meta[style]["floorH"]
    pitched = style in ("Brick", "Stalin")
    for i in range(sections):
        x = (i - sections / 2) * w
        def part(key, z):
            return style + "_" + key, (x, 0, z)
        ends = [k for k, active in (("L", i == 0), ("R", i == sections - 1)) if active]
        yield part("Ground", 0)
        for side in ends:
            yield part("EndGround" + side, 0)
        for level in range(1, n):
            z = .45 + level * h
            setback = level == n - 1 and style in ("Modern", "Tower")
            variant = "ABC"[(level + i + level // 3) % 3]
            yield part("Top" if setback else "Floor" + variant, z)
            for side in ends:
                if not setback:
                    yield part("End" + side, z)
                elif style == "Modern":
                    yield part("EndTop" + side, z)
        z = .45 + n * h
        if pitched:
            roof = {"": "RoofMid", "L": "RoofEndL", "R": "RoofEndR", "LR": "RoofSolo"}["".join(ends)]
            if style == "Stalin" and i == (sections - 1) // 2:
                if roof == "RoofMid":
                    roof = "RoofMidPediment"
                else:
                    yield part("Pediment", z)
            yield part(roof, z)
        else:
            yield part("Roof", z)
            for side in ends:
                yield part("EndRoofBand" + side, z)


def check_asset(obj, parts, boxes, meta):
    style, key = obj.name.split("_")
    house = style in HOUSES
    limit = 2000 if house else 600 if key == "Ground" else 500 if "Roof" in key else 350
    triangles = sum(len(p["index"]) // 3 for p in parts)
    assert 0 < triangles <= limit, (obj.name, triangles, limit)
    assert not obj.modifiers and not obj.data.uv_layers and not any(p.use_smooth for p in obj.data.polygons), obj.name
    assert all(abs(v) < .0001 for v in obj.rotation_euler), obj.name
    assert all(abs(v - 1) < .0001 for v in obj.scale)
    if house:
        w, d = HOUSES[style]
        x0, x1, side = -w/2, w/2, .35
    else:
        w, d, h = (meta[style][a] for a in ("sectionW", "depth", "floorH"))
        x0, x1, side = 0, w, .8 if style in ("Brick", "Stalin") else .5
    points = [v.co[:] for v in obj.data.vertices]
    assert boxes and all(len(b) == 6 and all(b[k] < b[k+3] for k in range(3)) for b in boxes), obj.name
    for x, y, z in points + [tuple(b[k:k+3]) for b in boxes for k in (0, 3)]:
        back = .35 if house else 1.4
        assert x0-side-.0001 <= x <= x1+side+.0001 and -d/2-1.4001 <= y <= d/2+back+.0001, (obj.name, x, y)
        if not house and key in ("Ground", "FloorA", "FloorB", "FloorC", "Top"):
            assert (-.2501 if key=="Ground" else -.0001) <= z <= h+(.4501 if key=="Ground" else .0001), (obj.name, z)
    assert all(p["material"] in MATERIALS for p in parts)
    # Check actual mesh positions, including samples inside each triangle.
    import numpy as np
    bounds = np.asarray(boxes)
    samples = set(points)
    for tri in obj.data.loop_triangles:
        corners = [obj.data.vertices[i].co for i in tri.vertices]
        samples.add(tuple(sum(corners, Vector()) / 3))
        for a, b in zip(corners, corners[1:] + corners[:1]):
            samples.add(tuple((a + b) / 2))
    for p in samples:
        delta = np.maximum(0, np.maximum(bounds[:,:3] - p, p - bounds[:,3:]))
        distance = np.sqrt(np.min(np.sum(delta**2, axis=1)))
        assert distance <= .20001, (obj.name, p, distance)
    return triangles


def check_joins(objects, meta):
    """Compare the actual (Y,Z) edge segments at each internal section joint."""
    def profile(name, x):
        mesh = objects[name].data
        edges = set()
        for polygon in mesh.polygons:
            points = [mesh.vertices[i].co for i in polygon.vertices]
            assert not all(abs(v.x-x) < 1e-5 for v in points), ("internal face", name, x)
            for a, b in zip(points, points[1:]+points[:1]):
                if abs(a.x-x) < 1e-5 and abs(b.x-x) < 1e-5:
                    edges.add(tuple(sorted((tuple(round(v,5) for v in a[1:]),
                                            tuple(round(v,5) for v in b[1:])))))
        return edges

    for style, spec in meta.items():
        if style == "Tower":
            continue
        w = spec["sectionW"]
        def compare(left, right):
            a = profile(style+"_"+left, w)
            b = profile(style+"_"+right, 0)
            assert a and a == b, (style, left, right, a ^ b)
        compare("Ground", "Ground")
        for a in "ABC":
            for b in "ABC":
                compare("Floor"+a, "Floor"+b)
        if style in ("Brick","Stalin"):
            middles = ["RoofMid"] + (["RoofMidPediment"] if style == "Stalin" else [])
            for left in ["RoofEndL"]+middles:
                for right in middles+["RoofEndR"]:
                    compare(left,right)
        else:
            compare("Roof", "Roof")
        if style == "Modern":
            compare("Top", "Top")


def check_assembled_shell(layout, objects, collision):
    """Sample exterior AABB faces against the assembled mesh, including roof slopes."""
    from itertools import product
    from mathutils.bvhtree import BVHTree
    vertices, polygons, solids = [], [], []
    grid, horizontal = defaultdict(list), defaultdict(list)
    for name, offset in layout:
        ob = objects[name]
        base = len(vertices)
        vertices.extend(v.co + Vector(offset) for v in ob.data.vertices)
        polygons.extend(tuple(base+i for i in tri.vertices) for tri in ob.data.loop_triangles)
        # Compare triangles at horizontal interfaces of different storeys.
        for tri in ob.data.loop_triangles:
            pts = [vertices[base+i] for i in tri.vertices]
            if max(p.z for p in pts)-min(p.z for p in pts) < 1e-5:
                horizontal[round(pts[0].z,4)].append((offset[2], [(p.x,p.y) for p in pts], name))
        for local in collision[name]:
            box = tuple(value + offset[i%3] for i,value in enumerate(local))
            solids.append((name, box))
            cells = [range(math.floor(box[i]/2), math.floor(box[i+3]/2)+1) for i in range(3)]
            for cell in product(*cells):
                grid[cell].append(box)
    surface = BVHTree.FromPolygons(vertices, polygons, all_triangles=True)
    def overlap(a, b):
        # Separating axes of convex triangles. Touching edges have zero area.
        for shape in (a,b):
            for p,q in zip(shape,shape[1:]+shape[:1]):
                nx,ny = p[1]-q[1],q[0]-p[0]
                first = [nx*x+ny*y for x,y in a]
                second = [nx*x+ny*y for x,y in b]
                if min(max(first),max(second))-max(min(first),min(second)) <= 1e-6:
                    return False
        return True
    for faces in horizontal.values():
        for i, (z,a,name) in enumerate(faces):
            for other_z,b,other_name in faces[:i]:
                if z != other_z:
                    assert not overlap(a,b), ("overlapping floor joint", name, other_name, z)
    worst = 0
    for name, box in solids:
        for axis, sign in product(range(3), (-1,1)):
            u, v = (axis+1)%3, (axis+2)%3
            for a,b in product((.09,.5,.91), repeat=2):
                p = [0.,0.,0.]
                p[axis] = box[axis if sign == -1 else axis+3]
                p[u] = box[u] + a*(box[u+3]-box[u])
                p[v] = box[v] + b*(box[v+3]-box[v])
                outside = p.copy()
                outside[axis] += sign*.0001
                cell = tuple(math.floor(t/2) for t in outside)
                if any(all(B[i] <= outside[i] <= B[i+3] for i in range(3)) for B in grid[cell]):
                    continue
                distance = surface.find_nearest(Vector(p))[3]
                worst = max(worst, distance)
                assert distance <= .2001, ("collision surface", name, p, distance)
    return worst


def export(source, directory):
    scene = bpy.context.scene
    assets, collision, counts = {}, {}, {}
    meta = json.loads(scene["meta"])
    objects = {ob.name: ob for ob in scene.objects if ob.asset_data and ob.type == "MESH"}
    for name, ob in sorted(objects.items()):
        assets[name] = mesh_parts(ob)
        collision[name] = json.loads(ob["collision"])
        counts[name] = check_asset(ob, assets[name], collision[name], meta)
    check_joins(objects, meta)
    # Compare the first visible surface and the first solid on a horizontal
    # ray through each loggia opening. Alternate enclosed frames also get tested.
    for style, x, side, open_variant in (("Panel",6,1,"A"), ("Tower",1.95,1,"A"), ("Tower",14.05,-1,"C")):
        y = side * (meta[style]["depth"]/2 + .3)
        for variant in "ABC":
            name = style+"_Floor"+variant
            hit, point, _, _ = objects[name].ray_cast((x,y,1.9), (0,-side,0))
            assert hit, name
            distances = [side*(y-(b[4] if side == 1 else b[1])) for b in collision[name]
                         if b[0] <= x <= b[3] and b[2] <= 1.9 <= b[5]]
            solid = min(t for t in distances if t >= 0)
            assert abs(solid - abs(point.y-y)) <= .2, name
            assert (solid > .9) == (variant == open_variant), name
    materials = {k: dict(color=list(bpy.data.materials[k].diffuse_color[:3]),
                         roughness=bpy.data.materials[k].roughness, metalness=bpy.data.materials[k].metallic)
                 for k in MATERIALS}
    limits = {"Panel":(5,9,4), "Brick":(3,6,3), "Modern":(6,12,3), "Stalin":(4,8,3), "Tower":(12,16,1)}
    for style, (lo, hi, max_sections) in limits.items():
        for n in range(lo, hi+1):
            for s in range(1, max_sections+1):
                assert all(name in assets for name, _ in assembly(style, n, s, meta))
    for style, (n,s) in EXAMPLES.items():
        distance = check_assembled_shell(assembly(style,n,s,meta), objects, collision)
        print(f"{style}: max sampled collider-to-mesh distance {distance:.4f} m")
    for style in HOUSES:
        for variant in "AB":
            name = style+"_"+variant
            distance = check_assembled_shell([(name,(0,0,0))], objects, collision)
            print(f"{name}: max sampled collider-to-mesh distance {distance:.4f} m")
    bundle = dict(version=1, coordinates="metres; Z up; entrance -Y", assets=assets,
                  materials=materials, collision=collision, meta=meta)
    (directory / (NAME+".mesh.json")).write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf8")
    target = directory / (NAME+".blend")
    if source != target.resolve():
        bpy.ops.wm.save_as_mainfile(filepath=str(target), copy=True, compress=True)
    positions = {n: ob.location.copy() for n, ob in objects.items()}
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objects.values():
        ob.location = (0,0,0)
        ob.select_set(True)
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(filepath=str(directory/(NAME+".glb")),export_format="GLB",
                              use_selection=True,export_extras=True,export_texcoords=False,export_yup=True)
    for n, ob in objects.items():
        ob.location = positions[n]
    return objects, meta, counts


def render_views(objects, meta, directory):
    from build_town_ru import make_parts, material, scale_person
    studio = bpy.data.scenes.new("Housing photographs")
    bpy.context.window.scene = studio
    studio.render.engine = "CYCLES"
    studio.cycles.samples = 8
    studio.cycles.use_denoising = True
    studio.render.resolution_percentage = 100
    studio.render.image_settings.color_mode = "RGB"
    world = bpy.data.worlds.new("Overcast fill")
    studio.world = world
    world.use_nodes = True
    sky = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    sky.inputs[0].default_value = (.76, .85, 1, 1)
    sky.inputs[1].default_value = .58

    def studio_object(name, data):
        ob = bpy.data.objects.new(name, data)
        studio.collection.objects.link(ob)
        return ob

    ground = bpy.data.meshes.new("Ground")
    ground.from_pydata([(-600,-600,-.015),(600,-600,-.015),(600,600,-.015),(-600,600,-.015)], [], [(0,1,2,3)])
    ground.materials.append(material("Courtyard grey", (.31,.344,.326), .95, 0))
    studio_object("Ground", ground)
    sun = bpy.data.lights.new("Afternoon light", "SUN")
    sun.energy = 2.05
    sun.angle = math.radians(10)
    sunlight = studio_object("Afternoon light", sun)
    camera = bpy.data.cameras.new("Camera")
    camera.sensor_fit = "HORIZONTAL"
    camera.clip_end = 1200
    eye = studio_object("Camera", camera)
    studio.camera = eye
    wall_colors = {"Panel":"c7c6bd", "Brick":"ac6751", "Modern":"d9e0dc", "Stalin":"dec99f", "Tower":"c2c9c7",
                   "Gable_A":"bad1bc","Gable_B":"d8bd9c","Hip_A":"c78f73","Hip_B":"daa789",
                   "TwoStorey_A":"a9c1c5","TwoStorey_B":"cfbe9c","Flat_A":"dacfb7","Flat_B":"c4cebd"}
    roof_colors = {"Panel":"656b67","Brick":"646b70","Modern":"596568","Stalin":"6e5b52","Tower":"646569",
                   "Gable_A":"596965","Gable_B":"846358","Hip_A":"697073","Hip_B":"676766",
                   "TwoStorey_A":"754e48","TwoStorey_B":"546967","Flat_A":"646861","Flat_B":"6c6059"}
    tinted = {}
    for slot, colors in (("wall", wall_colors), ("roof", roof_colors)):
        for key, value in colors.items():
            rgb = [int(value[i:i+2],16)/255 for i in (0,2,4)]
            linear = tuple(((v+.055)/1.055)**2.4 for v in rgb)
            tinted[key,slot] = material(key+" "+slot, linear, .83, 0)

    def instances(layout):
        copies = []
        for name, pos in layout:
            ob = studio_object(name+" photo", objects[name].data)
            ob.location = pos
            style = name.split("_")[0]
            for slot in ob.material_slots:
                key = slot.material.name
                if key in ("wall","roof"):
                    slot.link = "OBJECT"
                    slot.material = tinted[name if style in HOUSES else style,key]
            copies.append(ob)
        return copies

    def shot(filename, copies, aim, direction, size):
        target = Vector(aim)
        eye.location = target + Vector(direction)
        rotation = (-Vector(direction)).to_track_quat("-Z","Y")
        eye.rotation_euler = rotation.to_euler()
        sunlight.rotation_euler = Vector((.60, .69 if direction[1] < 0 else -.69, -1.1)).to_track_quat("-Z","Y").to_euler()
        inv = rotation.inverted()
        points = [inv @ (v.co + ob.location - eye.location) for ob in copies for v in ob.data.vertices]
        xs, ys = zip(*[(p.x/-p.z, p.y/-p.z) for p in points])
        width = max(max(xs)-min(xs), (max(ys)-min(ys))*size[0]/size[1])*1.14
        camera.lens = camera.sensor_width/width
        camera.shift_x = (max(xs)+min(xs))/(2*width)
        camera.shift_y = (max(ys)+min(ys))/(2*width)
        studio.render.resolution_x, studio.render.resolution_y = size
        studio.render.filepath = str(directory / (filename+".png"))
        bpy.ops.render.render(scene=studio.name, write_still=True)

    for style, (floors, sections) in EXAMPLES.items():
        copies = instances(assembly(style, floors, sections, meta))
        h = floors*meta[style]["floorH"]+.45
        aim = (0,0,h*.48)
        for key, vector in (("street",(.48,-1,.12)), ("yard",(-.55,1,.20))):
            shot(style+"-"+key+"-40m", copies, aim, Vector(vector).normalized()*40, (1050,940))
        shot(style+"-above-80m", copies, aim, (16,-21,80-aim[2]), (1050,940))
        for ob in copies:
            bpy.data.objects.remove(ob, do_unlink=True)

    lineup = [s+"_"+v for s in HOUSES for v in "AB"]
    copies = instances((name,((i-3.5)*7.3,0,0)) for i,name in enumerate(lineup))
    scale_colors = {"boots":(.043,.041,.04),"trousers":(.092,.118,.15),"coat":(.33,.12,.061),
                    "skin":(.57,.33,.205),"hair":(.11,.077,.054)}
    figure = make_parts(studio,"1.80 m",scale_person(),{k:material(k,c,.9,0) for k,c in scale_colors.items()})
    for child in figure.children:
        child.location = (-3.25,-4.75,0)
    shot("Houses-scale", copies+list(figure.children), (0,0,2.1), (7,-78,16), (3100,625))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=STAGING/(NAME+".blend"))
    parser.add_argument("--out", type=Path, default=STAGING)
    parser.add_argument("--skip-photos", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    directory = args.out.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.open_mainfile(filepath=str(args.source.resolve()))
    objects, meta, counts = export(args.source.resolve(), directory)
    print("Triangle counts", counts, flush=True)
    if not args.skip_photos:
        photos = directory/(NAME+"-views")
        photos.mkdir(exist_ok=True)
        render_views(objects, meta, photos)


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    main()
