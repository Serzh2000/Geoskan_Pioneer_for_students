"""Bake six Quaternius UBC pedestrian variants in Blender 5.2.

From simulator/ with the three Standard archives unpacked under SOURCE_ROOT:
    blender -b -t 4 --python-exit-code 1 -P tools/pack_city_people.py -- SOURCE_ROOT OUTPUT_DIR

See public/assets/models/people/sources.json for original downloads.
"""

import argparse
import hashlib
import json
from pathlib import Path
import struct
import sys

import bmesh
import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent / "city-people"))
from figures import FIGURES, age_shape, make_younger_chest, make_younger_face, transform_body
from atlas import build_albedo_atlas
from canonical_glb import normalize_mesh

PERSONAS = (
    dict(name="UBC_Female_01", sex="Female", ageGroup="child", age=8, height=1.30, build="medium", wardrobe=4, hair="Hair_Buns", tint=(.145, .071, .035), light=True),
    dict(name="UBC_Female_02", sex="Female", ageGroup="adult", age=30, height=1.64, build="full", wardrobe=1, hair="Hair_Long", tint=(.067, .035, .023), light=True),
    dict(name="UBC_Female_03", sex="Female", ageGroup="elder", age=72, height=1.57, build="medium", wardrobe=2, hair="Hair_BuzzedFemale", tint=(.62, .58, .55), light=True),
    dict(name="UBC_Male_01", sex="Male", ageGroup="teen", age=15, height=1.67, build="slim", wardrobe=0, hair="Hair_SimpleParted", tint=(.089, .045, .024), light=True),
    dict(name="UBC_Male_02", sex="Male", ageGroup="adult", age=25, height=1.85, build="athletic", wardrobe=3, hair="Hair_Buzzed", tint=(.29, .20, .096), light=True),
    dict(name="UBC_Male_03", sex="Male", ageGroup="adult", age=52, height=1.72, build="stocky", wardrobe=5, hair="Hair_SimpleParted", beard=True, tint=(.205, .168, .133), light=False),
)
LIBRARY_1 = {"Idle": "Idle_Loop", "Walk": "Walk_Loop", "Run": "Sprint_Loop",
             "Sit": "Sitting_Idle_Loop", "Talk": "Idle_Talking_Loop"}
LIBRARY_2 = {"Wait": "Idle_FoldArms_Loop", "Phone": "Idle_TalkingPhone_Loop"}
CLIPS = LIBRARY_1 | LIBRARY_2
UPSTREAM = {
    "Universal Base Characters Standard": {
        "download": "https://quaternius.itch.io/universal-base-characters",
        "archiveSha256": "fdbf1804c90dfc1ea03e992bff7da2dfd1a79318e13270a660180f9308455f40",
        "licenseFile": "Universal Base Characters[Standard]/License_Standard.txt",
    },
    "Universal Animation Library Standard": {
        "download": "https://quaternius.itch.io/universal-animation-library",
        "archiveSha256": "cc73fc4e495b82958207316596317a3f40b9fa38065bde1027937452da537724",
        "licenseFile": "Universal Animation Library[Standard]/License.txt",
        "inPlaceSource": "Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb",
    },
    "Universal Animation Library 2 Standard": {
        "download": "https://quaternius.itch.io/universal-animation-library-2",
        "archiveSha256": "4008ea208a604773a2b2177d965f0f5d3195498b5bf838c3f5785d68e95f2a68",
        "licenseFile": "Universal Animation Library 2[Standard]/License.txt",
        "inPlaceSource": "Universal Animation Library 2[Standard]/Unreal-Godot/UAL2_Standard.glb",
    },
}


def load_model(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    imported = set(bpy.data.objects) - before
    return next(obj for obj in imported if obj.type == "ARMATURE"), imported


def load_motion(path, clips):
    scene = bpy.context.scene
    scene.render.fps = 30
    rig, objects = load_model(path)
    data = rig.animation_data
    data.use_nla = False
    available = {track.name: track.strips[0] for track in data.nla_tracks}
    motions = {}
    for name, source in clips.items():
        strip = available[source]
        data.action = strip.action
        data.action_slot = strip.action_slot
        poses = []
        for frame in range(round(strip.action_frame_start), round(strip.action_frame_end) + 1):
            scene.frame_set(frame)
            rotation = {bone.name: bone.matrix.to_quaternion().copy() for bone in rig.pose.bones}
            poses.append((rotation, rig.pose.bones["pelvis"].head.z))
        motions[name] = poses
    for obj in objects:
        bpy.data.objects.remove(obj, do_unlink=True)
    return motions


def animate(rig, motions, stride_scale):
    data = rig.animation_data_create()
    bones = rig.pose.bones
    pelvis = bones["pelvis"]
    inverse_pelvis = pelvis.bone.matrix_local.to_3x3().inverted()
    rest_rotations = {bone.name: bone.bone.matrix_local.to_quaternion() for bone in bones}
    for name, poses in motions.items():
        data.action = bpy.data.actions.new(name)
        action = data.action
        initial_height = motions["Idle"][0][1] if name == "Sit" else poses[0][1]
        for frame, (rotation, height) in enumerate(poses, 1):
            for bone in bones:
                if bone.name not in rotation:
                    continue
                rest = rest_rotations[bone.name]
                if bone.parent and bone.parent.name in rotation:
                    parent = bone.parent.name
                    rest = rotation[parent] @ rest_rotations[parent].inverted() @ rest
                bone.rotation_mode = "QUATERNION"
                bone.rotation_quaternion = rest.inverted() @ rotation[bone.name]
                bone.keyframe_insert("rotation_quaternion", frame=frame, group=bone.name)
            pelvis.location = inverse_pelvis @ Vector((0, 0, (height - initial_height) * stride_scale))
            pelvis.keyframe_insert("location", frame=frame, group=pelvis.name)
        track = data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 1, action)
        track.mute = True
        data.action = None
    for track in data.nla_tracks:
        track.mute = False


def add_hair(rig, source):
    source_rig, imported = load_model(source)
    bpy.context.view_layer.update()
    meshes = [
        obj for obj in imported
        if obj.type == "MESH" and any(m.type == "ARMATURE" and m.object == source_rig for m in obj.modifiers)
    ]
    for mesh in meshes:
        world = mesh.matrix_world.copy()
        for modifier in mesh.modifiers:
            if modifier.type == "ARMATURE":
                modifier.object = rig
        mesh.parent = rig
        mesh.matrix_world = world
        mesh.name = source.stem
        set_material_name(mesh, "Beard" if source.stem == "Hair_Beard" else "Hair")
    for obj in imported.difference(meshes):
        bpy.data.objects.remove(obj, do_unlink=True)
    return meshes


def keep_moustache(mesh, rig):
    # The source beard includes the upper lip: keep that part of the original
    # skinned geometry and discard the jawline and sideburn pieces.
    bpy.context.view_layer.update()
    head_z = (rig.matrix_world @ rig.data.bones["Head"].head_local).z
    editable = bmesh.new()
    editable.from_mesh(mesh.data)
    detached = []
    for face in editable.faces:
        position = mesh.matrix_world @ face.calc_center_median()
        if abs(position.x) > .041 or position.y > -.060 or not .033 < position.z - head_z < .068:
            detached.append(face)
    bmesh.ops.delete(editable, geom=detached, context="FACES")
    unused = [vertex for vertex in editable.verts if not vertex.link_faces]
    bmesh.ops.delete(editable, geom=unused, context="VERTS")
    if not editable.faces:
        raise RuntimeError("The original beard did not contain an upper-lip mesh")
    editable.to_mesh(mesh.data)
    editable.free()
    mesh.data.update()


def set_material_name(mesh, name):
    for material in mesh.data.materials:
        material.name = name


def prepare_images(model_root, body, persona):
    aliases = {"T_Hair_1_Normal_png.png": "T_Hair_1_Normal.png", "T_Eye_Normal_png.png": "T_Eye_Normal.png"}
    for image in list(bpy.data.images):
        source = Path(image.filepath)
        if source.name in aliases:
            resolved = model_root / aliases[source.name]
            image.filepath = str(resolved)
            image.name = resolved.stem
            image.reload()
    if persona["light"]:
        source = "T_Superhero_Female_Light_BaseColor.png" if persona["sex"] == "Female" else "T_Superhero_Male_Ligh.png"
        light = bpy.data.images.load(str(model_root.parent / "Textures" / source))
        material = body.data.materials[0]
        for node in material.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image and "_Dark" in node.image.name:
                node.image = light
    for image in list(bpy.data.images):
        if image.users == 0:
            continue
        width, height = image.size
        maximum = 384 if "Normal" in image.name or "Roughness" in image.name else 512
        if max(width, height) > maximum:
            scale = maximum / max(width, height)
            image.scale(round(width * scale), round(height * scale))
        if width and height:
            image.pack()


def finish_materials(payload_path, hair_tint, skin_tint=None, skin_normal_scale=None):
    # glTF export omits Blender's default metallic socket in some FBX/glTF graphs.
    # Explicit factors keep human fabrics, skin and hair diffuse in a scene without an env map.
    payload = payload_path.read_bytes()
    json_length, _ = struct.unpack_from("<II", payload, 12)
    content = json.loads(payload[20:20 + json_length])
    for material in content["materials"]:
        factors = material.setdefault("pbrMetallicRoughness", {})
        factors["metallicFactor"] = 0.0
        if material.get("name", "").split(".")[0] in {"Hair", "Beard", "Eyebrows"}:
            factors["baseColorFactor"] = [*hair_tint, 1.0]
        if material.get("name") == "Skin":
            if skin_tint is not None:
                factors["baseColorFactor"] = [*skin_tint, 1.0]
            if skin_normal_scale is not None and "normalTexture" in material:
                material["normalTexture"]["scale"] = skin_normal_scale
    binary = bytearray(payload[28 + json_length:])
    normalize_mesh(content, binary)
    encoded = json.dumps(content, separators=(",", ":"), ensure_ascii=False).encode()
    encoded += b" " * (-len(encoded) % 4)
    remaining = struct.pack("<II", len(binary), 0x004E4942) + binary
    header = struct.pack("<4sIIII", b"glTF", 2, 20 + len(encoded) + len(remaining), len(encoded), 0x4E4F534A)
    payload_path.write_bytes(header + encoded + remaining)


def merge_wardrobe(body, accessories):
    # The wardrobe details share the same skin and can share the body's draw calls.
    if not accessories:
        return
    bpy.ops.object.select_all(action="DESELECT")
    for mesh in [body, *accessories]:
        mesh.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()


def limit_triangles(body, meshes, preserve_seams=False):
    def count(mesh):
        return sum(len(poly.vertices) - 2 for poly in mesh.data.polygons)

    budget = 12_900
    extras = sum(count(mesh) for mesh in meshes if mesh != body)
    if extras + count(body) <= budget:
        return
    # Hair, eyes and brows retain their authored topology; simplify the largest textile surface.
    # Leave enough budget for the glTF triangulator at UV and material seams.
    bpy.context.view_layer.objects.active = body
    simplify = body.modifiers.new("Pedestrian triangle budget", "DECIMATE")
    simplify.ratio = (budget - extras) / count(body)
    collapse_group = None
    if preserve_seams:
        # Keep the already-cut collar, hem and reflective fabric boundaries in place.
        material_sets = [set() for _ in body.data.vertices]
        for polygon in body.data.polygons:
            for vertex in polygon.vertices:
                material_sets[vertex].add(polygon.material_index)
        collapsible = body.vertex_groups.new(name="Garment interiors")
        collapsible.add([index for index, materials in enumerate(material_sets) if len(materials) < 2],
                        1.0, "REPLACE")
        collapse_group = collapsible.name
        simplify.vertex_group = collapse_group
    bpy.ops.object.modifier_move_up(modifier=simplify.name)
    bpy.ops.object.modifier_apply(modifier=simplify.name)
    if collapse_group is not None and collapse_group in body.vertex_groups:
        body.vertex_groups.remove(body.vertex_groups[collapse_group])
    if sum(count(mesh) for mesh in meshes) > 13_000:
        raise RuntimeError("Pedestrian exceeds the 13,000 triangle budget")


def build_persona(persona, root, output, motions, wardrobe):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    model_root = root / "Universal Base Characters[Standard]/Base Characters/Godot - UE"
    hair_root = root / "Universal Base Characters[Standard]/Hairstyles/Rigged to Head Bone/glTF (Godot -Unreal)"
    rig, objects = load_model(model_root / f"Superhero_{persona['sex']}_FullBody.gltf")
    meshes = [obj for obj in objects if obj.type == "MESH"]
    body = max(meshes, key=lambda obj: len(obj.data.vertices))
    eyebrows = [obj for obj in meshes if obj.name == "Eyebrows"]
    for obj in meshes:
        set_material_name(obj, "Skin" if obj == body else obj.name)
    bpy.context.view_layer.update()
    figure = persona["figure"] if "figure" in persona else FIGURES[persona["name"]]
    transform_body(body, eyebrows, rig, figure)
    if persona["ageGroup"] == "child":
        make_younger_chest(body, rig)
        if persona.get("wardrobeStyle"):
            make_younger_face(body, eyebrows, rig, persona["age"])
    hair = add_hair(rig, hair_root / f"{persona['hair']}.gltf") if persona["hair"] else []
    if persona.get("beard") or persona.get("facialHair", "none") != "none":
        facial_hair = add_hair(rig, hair_root / "Hair_Beard.gltf")
        if persona.get("facialHair") == "moustache":
            for mesh in facial_hair:
                keep_moustache(mesh, rig)
        hair.extend(facial_hair)
    objects.update(hair)
    stride_scale = age_shape(body, meshes + hair, rig, persona)
    if wardrobe is not None:
        merge_wardrobe(body, wardrobe(body, rig, persona))
    limit_triangles(body, meshes + hair, preserve_seams=wardrobe is not None)
    prepare_images(model_root, body, persona)
    build_albedo_atlas(meshes + hair)
    animate(rig, motions, stride_scale)
    for obj in bpy.context.scene.objects:
        obj.select_set(obj in objects)
    result = output / f"{persona['name']}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(result), export_format="GLB", use_selection=True,
        export_animation_mode="NLA_TRACKS", export_image_format="WEBP", export_jpeg_quality=87,
    )
    city_child = persona["ageGroup"] == "child" and persona.get("wardrobeStyle")
    finish_materials(result, persona["tint"], persona.get("skinTint"), skin_normal_scale=.70 if city_child else None)
    return result


def archive_receipt(root, output):
    from wardrobe import OUTFITS
    entries = {}
    for p in PERSONAS:
        result = output / f"{p['name']}.glb"
        style = p["hair"]
        hairs = [style, "Hair_Beard"] if p.get("beard") else [style]
        payload = result.read_bytes()
        length, = struct.unpack_from("<I", payload, 12)
        model = json.loads(payload[20:20 + length])
        triangles = sum(model["accessors"][primitive["indices"]]["count"] // 3
                        for mesh in model["meshes"] for primitive in mesh["primitives"])
        entries[result.name] = {
            "sha256": hashlib.sha256(payload).hexdigest(),
            "triangles": triangles,
            "bytes": result.stat().st_size,
            "body": f"Superhero_{p['sex']}_FullBody.gltf",
            "hair": [name + ".gltf" for name in hairs],
            "ageGroup": p["ageGroup"],
            "age": p["age"],
            "height": p["height"],
            "build": p["build"],
            "wardrobe": OUTFITS[p["wardrobe"]].title,
            "wardrobeIndex": p["wardrobe"],
        }
    receipt = {
        "author": "Quaternius",
        "license": "CC0-1.0",
        "upstream": UPSTREAM,
        "converter": "tools/pack_city_people.py",
        "localChanges": "Body and face sculpted geometrically. Clothing and shoes created for this simulator. In-place animations retargeted to the original body skeleton.",
        "animationMapping": CLIPS,
        "files": entries,
    }
    (output / "sources.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    licenses = [title + "\n\n" + (root / data["licenseFile"]).read_text(encoding="utf-8-sig")
                for title, data in UPSTREAM.items()]
    (output / "LICENSE.txt").write_text("\n\n".join(licenses), encoding="utf-8")
    links = [f"- [{title}]({data['download']}): CC0 1.0"
             for title, data in UPSTREAM.items()]
    notes = ("# Pedestrian asset licenses\n\n"
             "The baked avatars use the following Quaternius Standard editions. The original notices are in LICENSE.txt.\n\n"
             + "\n".join(links)
             + "\n\nBody and face adjustments, original everyday clothing and shoe meshes, and retargeting were made for this simulator. The baked assets in this directory, including these additions, are distributed under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).\n"
             "The level-of-detail meshes and textures are derivatives of these same baked avatars.\n"
             "See sources.json for archive and baked file hashes.\n")
    (output / "LICENSES.md").write_text(notes, encoding="utf-8")


def prepare_motion_library(root):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path1 = UPSTREAM["Universal Animation Library Standard"]["inPlaceSource"]
    path2 = UPSTREAM["Universal Animation Library 2 Standard"]["inPlaceSource"]
    motions = load_motion(root / path1, LIBRARY_1)
    motions.update(load_motion(root / path2, LIBRARY_2))
    return motions


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--body-preview", action="store_true", help="Export inspection meshes without finished clothes")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    args.output.mkdir(parents=True, exist_ok=True)
    wardrobe = None
    if not args.body_preview:
        from wardrobe import add_wardrobe
        wardrobe = add_wardrobe
    motions = prepare_motion_library(args.archives)
    for persona in PERSONAS:
        build_persona(persona, args.archives, args.output, motions, wardrobe)
    if wardrobe is not None:
        archive_receipt(args.archives, args.output)


if __name__ == "__main__":
    main()
