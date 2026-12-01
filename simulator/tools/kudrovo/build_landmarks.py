"""Build the OSM retail facade set in Blender, Z up, local metres. Run from the simulator."""
import json
import math
import struct
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parents[2]
STAGE = ROOT / "pioneer-models-staging"
NAME = "kudrovo-retail-v1"
IDS = {"w27601418", "w375626493", "w388220528", "r12431834"}
PALETTE = {"glass": (0.13, 0.22, 0.24), "fascia": (0.53, 0.56, 0.55), "trim": (0.69, 0.70, 0.68)}


def make_skin(house, parts, snapshot, civic=False):
    points = [p for ring in house["rings"] for p in ring]
    ox = (min(p[0] for p in points) + max(p[0] for p in points)) / 2
    oy = (min(p[1] for p in points) + max(p[1] for p in points)) / 2
    vertices, faces, slots = [], [], []
    def panel(a, b, lower, upper, offset, material):
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dy)
        if length < 0.3 or upper <= lower:
            return
        nx, ny = offset * dy / length, -offset * dx / length
        first = len(vertices)
        vertices.extend((p[0] - ox + nx, p[1] - oy + ny, z) for p, z in ((a, lower), (b, lower), (b, upper), (a, upper)))
        faces.append((first, first + 1, first + 2, first + 3))
        slots.append(material)
    # Outlines and measured vertical sections come from the dated OSM snapshot.
    pieces = [(house.get("base", house["rings"]), house)]
    pieces.extend((s["rings"], parts[s["part"]]) for s in house.get("sections", []))
    for rings, tags in pieces:
        top = tags.get("height") or 3 * (tags.get("levels") or house.get("levels") or 1)
        bottom = tags.get("minHeight", 0)
        for ring in rings:
            if civic and tags.get("roofShape") == "onion":
                x0, x1 = min(p[0] for p in ring), max(p[0] for p in ring)
                y0, y1 = min(p[1] for p in ring), max(p[1] for p in ring)
                rx, ry = (x1-x0)/2, (y1-y0)/2
                cx, cy = (x0+x1)/2-ox, (y0+y1)/2-oy
                rise = tags.get("roofHeight") or min(rx, ry) * 1.4
                first = len(vertices)
                profile = ((.78,0), (1,.22), (.93,.46), (.56,.7), (.18,.9), (.02,1))
                steps = 16
                for radius, height in profile:
                    for i in range(steps):
                        theta = 2*math.pi*i/steps
                        vertices.append((cx+rx*radius*math.cos(theta), cy+ry*radius*math.sin(theta), top+height*rise))
                for j in range(len(profile)-1):
                    for i in range(steps):
                        a = first+j*steps+i
                        b = first+j*steps+(i+1)%steps
                        faces.append((a,b,b+steps,a+steps))
                        slots.append(2)
            for a, b in zip(ring, ring[1:]):
                panel(a, b, max(bottom, top - 0.65), top, 0.08, 1)
                panel(a, b, max(bottom, top - 0.73), top - 0.66, 0.09, 2)
                if civic:
                    if house["kind"] in ("school", "kindergarten"):
                        for level in range(1, math.ceil(top/3)):
                            panel(a, b, max(bottom,level*3-.18), min(top,level*3), .085, 2)
                    continue
                if bottom or top < 2:
                    continue
                # Generic retail glazing. Its spacing is illustrative.
                bays = max(1, int(math.dist(a, b) / 4.5))
                for i in range(bays):
                    def point(t):
                        return (a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t)
                    panel(point((i+.12)/bays), point((i+.88)/bays), .48, min(3.1, top-.8), .06, 0)
    mesh = bpy.data.meshes.new(house["id"])
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(house["name"], mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = (ox, oy, 0)
    obj["osm_id"], obj["osm_snapshot"] = house["id"], snapshot
    for material in PALETTE:
        mesh.materials.append(bpy.data.materials[material])
    for face, slot in zip(mesh.polygons, slots):
        face.material_index = slot
    mesh.calc_loop_triangles()
    return {"id": house["id"], "name": house["name"], "origin": [ox, oy],
            "position": [round(v, 3) for vert in mesh.vertices for v in vert.co],
            "index": [v for face in mesh.loop_triangles for v in face.vertices],
            "material": [face.material_index for face in mesh.loop_triangles]}


def build(civic):
    plan = json.loads((ROOT / "public/assets/maps/kudrovo/kudrovo-plan.json").read_text(encoding="utf8"))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    for key, rgb in PALETTE.items():
        mat = bpy.data.materials.new(key)
        mat.diffuse_color = (*rgb, 1)
    parts = {b["id"]: b for b in plan["parts"]}
    selected = [b for b in plan["buildings"] if b["id"] in IDS]
    if civic:
        selected = [b for b in plan["buildings"] if b["kind"] in ("school","kindergarten") and b["levels"]
                    or b["kind"] == "church" and b.get("sections")]
    assets = []
    for house in selected:
        label = house.get("name") or {"school":"Школа", "kindergarten":"Детский сад"}.get(house["kind"],house["id"])
        assets.append(make_skin(dict(house,name=label), parts, plan["snapshot"], civic))
    if not civic and {b["id"] for b in assets} != IDS:
        raise ValueError("Retail footprints changed; review selected OSM objects")
    STAGE.mkdir(exist_ok=True)
    result = {"snapshot": plan["snapshot"], "credit": "© участники OpenStreetMap, ODbL 1.0",
              "colors": list(PALETTE.values()), "assets": assets}
    path = STAGE / ("kudrovo-civic-v1" if civic else NAME)
    path.with_suffix(".mesh.json").write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path.with_suffix(".blend")), compress=True)
    bpy.ops.export_scene.gltf(filepath=str(path.with_suffix(".glb")), export_format="GLB", export_extras=True)
    data = path.with_suffix(".glb").read_bytes()
    if struct.unpack("<4sII", data[:12]) != (b"glTF", 2, len(data)):
        raise ValueError("Invalid exported GLB")
    print(path.name, len(assets), "triangles:", sum(len(b["index"]) // 3 for b in assets))


if __name__ == "__main__":
    build(False)
    build(True)
