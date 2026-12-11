"""Canonicalize the vertex and triangle order of Blender's exported GLTF primitives.

BMesh and the GLTF exporter can visit equivalent polygons in a different order
on repeat runs. Canonicalize vertices by their full attribute tuples and rotate
each indexed triangle to the same starting corner while retaining its winding.
"""

import struct


TYPES = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
COMPONENTS = {5121: "B", 5123: "H", 5125: "I", 5126: "f"}


def accessor(model, binary, index):
    info = model["accessors"][index]
    view = model["bufferViews"][info["bufferView"]]
    offset = view.get("byteOffset", 0) + info.get("byteOffset", 0)
    codec = struct.Struct("<" + COMPONENTS[info["componentType"]] * TYPES[info["type"]])
    size = codec.size * info["count"]
    if view.get("byteStride", codec.size) != codec.size or "sparse" in info:
        raise ValueError("Pedestrian mesh export must use dense Blender accessors")
    return info, codec, memoryview(binary)[offset:offset + size]


def stabilize_triangle(indices):
    first = indices.index(min(indices))
    return indices[first:] + indices[:first]


def normalize_mesh(model, binary):
    for mesh in model["meshes"]:
        for primitive in mesh["primitives"]:
            attributes = sorted(primitive["attributes"].items())
            arrays = [accessor(model, binary, index) for name, index in attributes]
            values = []
            for (name, _), (_, codec, section) in zip(attributes, arrays):
                vectors = list(codec.iter_unpack(section))
                if name == "POSITION" or name.startswith("TEXCOORD") or name == "NORMAL":
                    decimals = 6 if name != "NORMAL" else 5
                    vectors = [tuple(round(value, decimals) or 0.0 for value in vector) for vector in vectors]
                if name.startswith("WEIGHTS"):
                    vectors = [tuple(round(value, 6) or 0.0 for value in vector) for vector in vectors]
                values.append(vectors)
            vertices = list(zip(*values))
            reordered = sorted(vertices)
            index_by_vertex = {value: index for index, value in reversed(list(enumerate(reordered)))}
            old_to_new = [index_by_vertex[value] for value in vertices]
            for column, (info, codec, section) in enumerate(arrays):
                for new_index, vertex in enumerate(reordered):
                    codec.pack_into(section, new_index * codec.size, *vertex[column])
                if attributes[column][0] == "POSITION":
                    coords = zip(*(entry[column] for entry in reordered))
                    bounds = [(min(axis), max(axis)) for axis in map(tuple, coords)]
                    info["min"], info["max"] = map(list, zip(*bounds))
            _, codec, section = accessor(model, binary, primitive["indices"])
            indices = [old_to_new[index] for index, in codec.iter_unpack(section)]
            triangles = sorted(stabilize_triangle(indices[i:i + 3]) for i in range(0, len(indices), 3))
            for index, item in enumerate(index for triangle in triangles for index in triangle):
                codec.pack_into(section, index * codec.size, item)
