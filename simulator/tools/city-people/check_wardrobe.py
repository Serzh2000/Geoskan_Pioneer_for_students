"""Headless asset check. Invoke Blender with --python-exit-code 1 -P this file -- UBC_ARCHIVES."""

from collections import defaultdict
from pathlib import Path
import sys

import bpy
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
from pack_city_people import PERSONAS, animate, load_model, load_motion
from figures import FIGURES, age_shape, make_younger_chest, transform_body
from library_profiles import library_personas
from wardrobe import Fit, WARDROBE_STYLES, add_wardrobe
from wardrobe_styles import select_outfit, wardrobe_metadata

archives = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
bpy.ops.wm.read_factory_settings(use_empty=True)
motions = load_motion(archives / "Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb",
                      {"Walk": "Walk_Loop", "Run": "Sprint_Loop"})


def evaluate_box(obj):
    graph = bpy.context.evaluated_depsgraph_get()
    proxy = obj.evaluated_get(graph)
    points = [proxy.matrix_world @ v.co for v in proxy.data.vertices]
    return tuple((min(v[i] for v in points), max(v[i] for v in points)) for i in range(3))


def check_short_sleeve(fit):
    mesh = fit.mesh
    labels = defaultdict(set)
    for face in mesh.polygons:
        material = "skin" if face.material_index == 0 else mesh.materials[face.material_index].name.rsplit(" / ", 1)[-1]
        for edge in face.edge_keys:
            labels[edge].add(material)
    arm_edges = {-1: 0, 1: 0}
    collar_edges = 0
    for (a, b), materials in labels.items():
        if len(materials) < 2 or "skin" not in materials:
            continue
        va, vb = mesh.vertices[a].co, mesh.vertices[b].co
        if min(abs(va.x), abs(vb.x)) > fit.shoulder + .035 * fit.scale:
            assert materials == {"skin", "top"}, materials
            assert all(abs(abs(v.x) - fit.sleeve) < .00015 for v in (va, vb))
            arm_edges[1 if va.x > 0 else -1] += 1
        if (max(abs(va.x), abs(vb.x)) < .85 * fit.collar_width and
                min(va.z, vb.z) > fit.collar_height - .073 * fit.scale and
                max(va.z, vb.z) < fit.neck_top - .005 * fit.scale):
            assert all(abs(v.z - fit.neckline(v)) < .0002 for v in (va, vb))
            collar_edges += 1
    assert all(count > 5 for count in arm_edges.values()), arm_edges
    assert collar_edges > 3, collar_edges


for style in WARDROBE_STYLES:
    parameters = [{"wardrobeStyle": style, "wardrobeVariant": variant} for variant in range(12)]
    assert all(wardrobe_metadata(p)["style"] == style for p in parameters)
    assert len({select_outfit(p) for p in parameters}) == 12, style

seasonal_and_roles = (
    ("puffer", "winter", "Вязаная шапка"),
    ("rain", "shoulder", "Опущенный капюшон"),
    ("business", "shoulder", None),
    ("courier", "summer", "Детали одежды"),
    ("construction", "summer", "Строительная каска"),
    ("security", "summer", "Кепка"),
)
adult = next(p for p in PERSONAS if p["name"] == "UBC_Male_03")
city_tee = next(p for p in library_personas() if p["name"] == "C103")
samples = [*PERSONAS, city_tee, *(dict(adult, wardrobeStyle=style, season=season, wardrobeVariant=0,
                           expectedAccessory=accessory) for style, season, accessory in seasonal_and_roles)]
for persona in samples:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    models = archives / "Universal Base Characters[Standard]/Base Characters/Godot - UE"
    rig, objects = load_model(models / f"Superhero_{persona['sex']}_FullBody.gltf")
    body = max((o for o in objects if o.type == "MESH"), key=lambda obj: len(obj.data.vertices))
    eyebrows = [o for o in objects if o.type == "MESH" and "brow" in o.name.lower()]
    transform_body(body, eyebrows, rig, persona.get("figure") or FIGURES[persona["name"]])
    if persona["ageGroup"] == "child":
        make_younger_chest(body, rig)
    stride = age_shape(body, [o for o in objects if o.type == "MESH"], rig, persona)
    bounds = evaluate_box(body)
    outfit = select_outfit(persona)
    sleeve_fit = Fit(body, rig, outfit, persona) if outfit.cut in {"tee", "cargo"} else None
    accessories = add_wardrobe(body, rig, persona)
    if sleeve_fit:
        check_short_sleeve(sleeve_fit)
    expected = persona.get("expectedAccessory")
    if expected:
        assert any(obj.name.startswith(expected) for obj in accessories), (persona["wardrobeStyle"], expected)
    if persona.get("wardrobeStyle") == "business":
        assert any(body.data.materials[p.material_index].name.endswith(" / reflective") for p in body.data.polygons)
    if persona.get("wardrobeStyle") == "courier":
        assert not any("сумка" in obj.name.lower() for obj in accessories)
        assert any(body.data.materials[p.material_index].name.endswith(" / reflective") for p in body.data.polygons)
    shoes = [o for o in accessories if o.name.startswith("Обувь ")]
    assert len(shoes) == 2 and all(len(o.data.polygons) == 102 for o in shoes)
    assert all(any(m.type == "ARMATURE" and m.object == rig for m in o.modifiers) for o in accessories)
    assert all(abs(evaluate_box(o)[2][0] - bounds[2][0]) < .001 for o in shoes)
    pelvis = rig.data.bones["pelvis"].head_local.z
    assert not any(f.material_index == 0 and f.center.z < pelvis for f in body.data.polygons)
    covered = sum(1 for f in body.data.polygons if f.material_index > 0)
    neck = rig.data.bones["neck_01"].head_local.z
    torso = [f for f in body.data.polygons if pelvis < f.center.z < neck-.08 and abs(f.center.x) < .10]
    assert torso and all(f.material_index > 0 for f in torso)
    if not persona.get("wardrobeStyle") and persona["name"] in {"UBC_Female_02", "UBC_Male_03"}:
        # The jacket and work shirt have a central fastening. Broad detached
        # chest and waist patches produce visible triangular clipping in motion.
        details = [obj for obj in accessories if obj not in shoes]
        assert len(details) == 1 and details[0].data.polygons
        front = evaluate_box(details[0])
        assert max(abs(front[0][0]), abs(front[0][1])) < .012
        assert front[2][0] > pelvis + .07
        for polygon in details[0].data.polygons:
            elevations = [details[0].data.vertices[i].co.z for i in polygon.vertices]
            assert max(elevations) - min(elevations) < .027
        assert not any(
            body.data.materials[face.material_index].name.endswith(" / cuff")
            for face in body.data.polygons
            if pelvis - .012 < face.center.z < pelvis + .16
        )

    # The footwear stays attached during the same walk and sprint used by the packer.
    animate(rig, motions, stride)
    animated = rig.animation_data
    animated.use_nla = False
    for track in animated.nla_tracks:
        strip = track.strips[0]
        animated.action = strip.action
        animated.action_slot = strip.action_slot
        start, end = round(strip.action_frame_start), round(strip.action_frame_end)
        samples = []
        for frame in range(start, end + 1, max(1, (end-start)//6)):
            bpy.context.scene.frame_set(frame)
            samples.append([evaluate_box(shoe) for shoe in shoes])
        for shoe in (0, 1):
            assert max(pose[shoe][1][0] for pose in samples) - min(pose[shoe][1][0] for pose in samples) > .15
            assert max(pose[shoe][2][1] for pose in samples) - min(pose[shoe][2][1] for pose in samples) > .02
    print(f"{persona['name']}: {body['city_wardrobe']} / {covered} garment faces / {len(accessories)} attached meshes")
