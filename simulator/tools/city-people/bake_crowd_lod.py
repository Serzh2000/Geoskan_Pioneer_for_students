"""Bake lightweight street silhouettes from the dressed Quaternius GLBs.

blender -b --python-exit-code 1 -P tools/city-people/bake_crowd_lod.py -- INPUT_DIR OUTPUT_DIR
The output is glTF with a rest pose, twelve gait morphs, a city seat pose and vertex colours.
Mesh reduction happens once in bind pose so the sampled poses share topology.
"""
import json
import math
import argparse
import struct
import sys
import tempfile
from array import array
from pathlib import Path

import bpy

PHASES = 6


def reduce_mesh(obj, budget):
    # Output GLBs have their individual face/body shapes applied before export.
    modifier = obj.modifiers.new("Distant silhouette", "DECIMATE")
    modifier.ratio = min(1, budget / max(1, len(obj.data.polygons)))
    bpy.context.view_layer.objects.active = obj
    with bpy.context.temp_override(object=obj):
        bpy.ops.object.modifier_move_to_index(modifier=modifier.name, index=0)
        bpy.ops.object.modifier_apply(modifier=modifier.name)


def read_colours(path):
    """Sample the exported albedo UV set and factor, including hair multiplied by its tint."""
    raw = path.read_bytes()
    meta_len, = struct.unpack_from("<I", raw, 12)
    gltf = json.loads(raw[20:20 + meta_len])
    start = 28 + meta_len
    images, materials = {}, {}
    with tempfile.TemporaryDirectory() as directory:
        for mat in gltf["materials"]:
            pbr = mat["pbrMetallicRoughness"]
            factor = pbr.get("baseColorFactor", [1, 1, 1, 1])[:3]
            ref = pbr.get("baseColorTexture")
            image = None
            if ref:
                texture = gltf["textures"][ref["index"]]
                index = texture.get("source", texture.get("extensions", {}).get("EXT_texture_webp", {}).get("source"))
                if index not in images:
                    definition = gltf["images"][index]
                    view = gltf["bufferViews"][definition["bufferView"]]
                    offset = start + view.get("byteOffset", 0)
                    tmp = Path(directory) / f"image-{index}.{definition['mimeType'].split('/')[-1]}"
                    tmp.write_bytes(raw[offset:offset + view["byteLength"]])
                    decoded = bpy.data.images.load(str(tmp))
                    decoded.colorspace_settings.name = "sRGB"
                    pixels = array("f", [0]) * len(decoded.pixels)
                    decoded.pixels.foreach_get(pixels)
                    images[index] = (*decoded.size, decoded.channels, pixels)
                    bpy.data.images.remove(decoded)
                image = images[index]
            materials[mat["name"]] = (factor, (ref or {}).get("texCoord", 0), image)
    return materials


def material_colour(source, data, corner):
    factor, layer, image = source
    if not image:
        return factor
    w, h, channels, pixels = image
    uv = data.uv_layers[layer].data[corner].uv
    x, y = int((uv.x % 1) * w) % w, int((uv.y % 1) * h) % h
    start = (x + y * w) * channels
    return [f * c for f, c in zip(factor, pixels[start:start + 3])]


def topology(objects, sources):
    vertices, indices, colors, slots, materials = [], [], [], [], []
    for obj in objects:
        data = obj.data
        data.calc_loop_triangles()
        lookup = {}
        for tri in data.loop_triangles:
            mat = obj.material_slots[tri.material_index].material
            if mat.name not in materials:
                materials.append(mat.name)
            slot = materials.index(mat.name)
            for corner, vertex in zip(tri.loops, tri.vertices):
                key = (vertex, slot)
                if key not in lookup:
                    lookup[key] = len(vertices)
                    vertices.append((obj, vertex))
                    slots.append(slot)
                    colors.extend(max(0, min(255, round(255 * v))) for v in material_colour(sources[mat.name], data, corner))
                indices.append(lookup[key])
    return vertices, indices, colors, slots, materials


def sample(rig, vertices, clip, phase):
    track = next(track for track in rig.animation_data.nla_tracks if track.name == clip)
    strip = track.strips[0]
    rig.animation_data.action = strip.action
    rig.animation_data.action_slot = strip.action_slot
    t = strip.action_frame_start + phase * (strip.action_frame_end - strip.action_frame_start)
    bpy.context.scene.frame_set(math.floor(t), subframe=t % 1)
    graph = bpy.context.evaluated_depsgraph_get()
    evaluated = {obj: obj.evaluated_get(graph) for obj in dict(vertices)}
    positions = []
    for obj, index in vertices:
        mesh = evaluated[obj]
        x, y, z = mesh.matrix_world @ mesh.data.vertices[index].co
        positions.extend((x, z, -y))
    return positions


def write_glb(path, vertices, indices, colors, slots, materials, poses, bind, compact=False, seat=None):
    blob = bytearray()
    views, accessors = [], []

    def attribute(values, fmt, component, size, normalized=False):
        while len(blob) % 4:
            blob.append(0)
        offset = len(blob)
        # Vertex attributes must start on a four-byte boundary, even packed VEC3 bytes.
        packed = values
        pad_vector = fmt == "b" and size == 3
        if pad_vector:
            packed = [n for i in range(0, len(values), 3) for n in (*values[i:i+3], 0)]
        blob.extend(struct.pack(f"<{len(packed)}{fmt}", *packed))
        views.append(dict(buffer=0, byteOffset=offset, byteLength=len(blob) - offset))
        if pad_vector:
            views[-1]["byteStride"] = 4
        a = dict(bufferView=len(views) - 1, componentType=component, count=len(values)//size,
                 type={1: "SCALAR", 3: "VEC3", 4: "VEC4"}[size])
        if normalized:
            a["normalized"] = True
        if size == 3:
            a.update(min=[min(values[i::3]) for i in range(3)], max=[max(values[i::3]) for i in range(3)])
        accessors.append(a)
        return len(accessors) - 1

    base, *targets = poses
    rgba = [channel for i in range(len(vertices)) for channel in (*colors[3*i:3*i+3], 255)]
    def motion(frame):
        delta = [v - r for v, r in zip(frame, base)]
        if compact and max(map(abs, delta)) <= 1:
            return dict(POSITION=attribute([round(v * 127) for v in delta], "b", 5120, 3, True))
        return dict(POSITION=attribute(delta, "f", 5126, 3))

    primitive = dict(attributes=dict(POSITION=attribute(base, "f", 5126, 3),
                                     COLOR_0=attribute(rgba, "B", 5121, 4, True),
                                     _SLOT=attribute(slots, "f", 5126, 1)),
                     indices=attribute(indices, "H", 5123, 1),
                     targets=[motion(frame) for frame in targets])
    names = [f"{mode}{i}" for mode in ("Walk", "Run") for i in range(PHASES)]
    mesh = dict(primitives=[primitive], extras=dict(targetNames=names, materialNames=materials, bindHeight=bind[1]-bind[0], bindFloor=bind[0]))
    if seat is not None:
        names.append("Sit")
        mesh["extras"]["seatHeight"] = seat
    gltf = dict(asset=dict(version="2.0", generator="Pioneer pedestrian LOD baker"), meshes=[mesh],
                nodes=[dict(mesh=0)], scenes=[dict(nodes=[0])], scene=0, accessors=accessors, bufferViews=views,
                buffers=[dict(byteLength=len(blob))])
    if compact:
        gltf["extensionsUsed"] = gltf["extensionsRequired"] = ["KHR_mesh_quantization"]
    meta = json.dumps(gltf, separators=(",", ":")).encode()
    meta += b" " * (-len(meta) % 4)
    blob.extend(bytes(-len(blob) % 4))
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(meta) + len(blob)) +
                     struct.pack("<I4s", len(meta), b"JSON") + meta +
                     struct.pack("<I4s", len(blob), b"BIN\0") + blob)


def bake(path, output, tier, triangle_budget, compact=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    rig = next(obj for obj in bpy.context.scene.objects if obj.type == "ARMATURE")
    objects = sorted((obj for obj in bpy.context.scene.objects if obj.type == "MESH" and obj.find_armature() == rig),
                     key=lambda obj: obj.name)
    rig.animation_data.use_nla = False
    rig.animation_data.action = None
    for bone in rig.pose.bones:
        bone.matrix_basis.identity()
    bpy.context.view_layer.update()
    z = [(obj.matrix_world @ v.co).z for obj in objects for v in obj.data.vertices]
    count = sum(len(obj.data.polygons) for obj in objects)
    for obj in objects:
        reduce_mesh(obj, max(8, triangle_budget * len(obj.data.polygons) / count))
    vertices, indices, colors, slots, materials = topology(objects, read_colours(path))
    poses = [sample(rig, vertices, "Idle", 0)]
    poses.extend(sample(rig, vertices, mode, i / PHASES) for mode in ("Walk", "Run") for i in range(PHASES))
    if compact:
        poses.append(sample(rig, vertices, "Sit", .5))
    bind_floor = min(z)
    for pose in poses:
        correction = max(0, bind_floor - min(pose[1::3]))
        if correction:
            pose[1::3] = [height + correction for height in pose[1::3]]
    seat = None
    if compact:
        # Locate the underside of the seated pelvis rather than aligning the shoes to the bench.
        pelvis = rig.matrix_world @ rig.pose.bones["pelvis"].head
        seated = poses[-1]
        forward = -pelvis.y
        support = [seated[3*i+1] for i, slot in enumerate(slots)
                   if materials[slot].endswith((" / trousers", " / top", " / lining"))
                   and forward - .17 < seated[3*i+2] < forward + .055
                   and pelvis.z - .16 < seated[3*i+1] < pelvis.z + .04]
        seat = min(support, default=pelvis.z - .085) - bind_floor
    write_glb(output / f"{path.stem}_{tier}.glb", vertices, indices, colors, slots, materials, poses, (bind_floor, max(z)), compact, seat)


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path)
parser.add_argument("destination", type=Path)
parser.add_argument("--city", action="store_true", help="Bake compact crowd VATs from raw city character GLBs")
parser.add_argument("--ids", nargs="+", help="Only rebuild these model stems")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
args.destination.mkdir(parents=True, exist_ok=True)
models = ([args.source / (name + ".glb") for name in args.ids] if args.ids else
          sorted(args.source.glob("C[0-9][0-9][0-9].glb" if args.city else "UBC_*.glb")))
if not models:
    parser.error("No matching source GLBs")
for model in models:
    for tier, budget in (("mid", 900), ("far", 220)):
        bake(model, args.destination, tier, budget, args.city)
