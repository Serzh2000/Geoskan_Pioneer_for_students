"""Pack the base-colour textures into a shared atlas while retaining recolourable materials."""

import bpy
import numpy as np


def base_color_texture(material):
    graph = material.node_tree
    role = material.name.split(".")[0]
    for shader in graph.nodes:
        if shader.type != "BSDF_PRINCIPLED":
            continue
        inputs = shader.inputs["Base Color"]
        if inputs.links and inputs.links[0].from_node.type == "TEX_IMAGE":
            return inputs.links[0].from_node
        for node in graph.nodes:
            if node.type != "TEX_IMAGE" or not node.image:
                continue
            name = node.image.name
            color = (role == "Skin" and ("_Light" in name or "_Ligh" in name or "_Dark" in name)
                     or role == "Eyes" and "Eye_Brown" in name
                     or role in {"Eyebrows", "Hair", "Beard"} and "_BaseColor" in name and "Hair" in name)
            if color:
                graph.links.new(node.outputs["Color"], inputs)
                return node
    return None


def build_albedo_atlas(meshes):
    material_textures = {}
    for mesh in meshes:
        for material in mesh.data.materials:
            if material not in material_textures and material.use_nodes:
                texture = base_color_texture(material)
                if texture and texture.image and texture.image.has_data:
                    material_textures[material] = texture
    originals = sorted({texture.image for texture in material_textures.values()}, key=lambda image: image.name)
    if not originals:
        return
    if len(originals) > 4:
        raise ValueError("Pedestrian albedo pack is limited to four distinct source textures")

    stride, border = 512, 8
    dimension = stride * 2
    buffer = np.ones((dimension, dimension, 4), dtype=np.float32)
    rectangles = {}
    for index, source in enumerate(originals):
        w, h = source.size
        if max(w, h) > stride - 2 * border:
            ratio = (stride - 2 * border) / max(w, h)
            source.scale(round(w * ratio), round(h * ratio))
            w, h = source.size
        x, y = stride * (index % 2), stride * (index // 2)
        values = np.empty(w * h * 4, dtype=np.float32)
        source.pixels.foreach_get(values)
        tile = np.pad(values.reshape(h, w, 4), ((border, border), (border, border), (0, 0)), mode="edge")
        buffer[y:y + h + border * 2, x:x + w + border * 2] = tile
        rectangles[source] = (x + border, y + border, w, h)

    atlas = bpy.data.images.new("Pedestrian_Albedo_Atlas", width=dimension, height=dimension, alpha=True)
    atlas.pixels.foreach_set(buffer.ravel())
    atlas.update()
    atlas.pack()
    for mesh in meshes:
        # The source GLTF references TEXCOORD_0 for normal and roughness. Some source
        # meshes also carry unused lightmap/paint UVs that exceed Three.js's UV slots.
        for layer in list(mesh.data.uv_layers)[1:]:
            mesh.data.uv_layers.remove(layer)
        for layer in list(mesh.data.color_attributes):
            mesh.data.color_attributes.remove(layer)
        uv = mesh.data.uv_layers.new(name="AlbedoAtlas", do_init=True)
        atlas_materials = {i: material_textures[mat] for i, mat in enumerate(mesh.data.materials) if mat in material_textures}
        for polygon in mesh.data.polygons:
            texture = atlas_materials.get(polygon.material_index)
            if texture is None:
                continue
            x, y, w, h = rectangles[texture.image]
            for index in polygon.loop_indices:
                point = uv.uv[index].vector
                point[:] = ((x + point.x * w) / dimension, (y + point.y * h) / dimension)
    for material, texture in material_textures.items():
        graph = material.node_tree
        uv = graph.nodes.new("ShaderNodeUVMap")
        uv.uv_map = "AlbedoAtlas"
        graph.links.new(uv.outputs["UV"], texture.inputs["Vector"])
        texture.image = atlas
