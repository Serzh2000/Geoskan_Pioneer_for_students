"""Build the Pioneer GNSS accessories in Blender.

blender --background --python tools/build_pioneer_gnss.py -- [--preview-dir DIR] [--blend-source FILE]
Source dimensions are in estimated millimetres. Export uses the existing
Pioneer assets' convention: +Y forward, +Z up, two units per metre.
"""
import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "public/assets/models/pioneer"
EXPORT_SCALE = .002


def material(name, rgb, roughness=.48, metal=0):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb, 1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metal
    return mat


def bevel(obj, width, segments=3):
    if width:
        mod = obj.modifiers.new("Edge radius", "BEVEL")
        mod.width = width
        mod.segments = segments
        mod.profile = .5
        mod.affect = "EDGES"
    return obj


def finish(obj, name, mat):
    obj.name = name
    obj.data.materials.append(mat)
    return obj


def box(name, centre, dimensions, mat, radius=0, segments=3):
    bpy.ops.mesh.primitive_cube_add(size=1, location=centre)
    obj = bpy.context.object
    obj.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return bevel(finish(obj, name, mat), radius, segments)


def cylinder(name, centre, radius, depth, mat, edge=.08):
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=radius, depth=depth, location=centre)
    return bevel(finish(bpy.context.object, name, mat), edge)


def subtract(obj, tool):
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new("Cut", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.object = tool
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(tool, do_unlink=True)


def polygon(name, outline, bottom, top, mat):
    count = len(outline)
    verts = [(x, y, z) for z in (bottom, top) for x, y in outline]
    faces = [tuple(reversed(range(count))), tuple(range(count, 2 * count))]
    faces += [(i, (i+1) % count, (i+1) % count + count, i + count) for i in range(count)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return finish(obj, name, mat)


def text_mesh(name, content, position, size, mat):
    data = bpy.data.curves.new(name, "FONT")
    data.body = content
    data.size = size
    data.align_x = "CENTER"
    font_path = Path("C:/Windows/Fonts/arial.ttf")
    if font_path.exists():
        data.font = bpy.data.fonts.load(str(font_path), check_existing=True)
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = position
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    return finish(bpy.context.object, name, mat)


def combine(label, objects):
    if not objects:
        return
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.convert(target="MESH")
    bpy.ops.object.join()
    bpy.context.object.name = label


def classic():
    mask = material("Charcoal solder mask", (.006, .008, .010))
    laminate = material("FR4 cut edge", (.036, .036, .028))
    ceramic = material("Salmon ceramic substrate", (.58, .19, .16), .40)
    patch = material("White ceramic electrode", (.86, .86, .81), .30)
    ink = material("Silkscreen", (.68, .69, .65), .55)
    socket = material("Connector black polymer", (.023, .022, .021))
    dark = material("Connector recess", (.004, .004, .005))
    gold = material("ENIG pads", (.49, .32, .11), .37, .64)
    steel = material("Satin screw and solder", (.36, .37, .38), .29, .75)
    outline = [(-24,-19), (24,-19), (29,-17), (31,-17), (34,-15), (35,-12), (34,-9), (31,-8),
               (29,-8), (28,-6), (28,6), (29,8), (31,8), (34,9), (35,12), (34,15), (31,17),
               (29,17), (24,19), (-24,19), (-29,17), (-31,17), (-34,15), (-35,12), (-34,9),
               (-31,8), (-29,8), (-28,6), (-28,-6), (-29,-8), (-31,-8), (-34,-9), (-35,-12), (-34,-15), (-31,-17), (-29,-17)]
    board = polygon("classic_pcba", outline, 99.3, 100.9, mask)
    for i, (x, y) in enumerate([(31,12), (-31,12), (31,-12), (-31,-12)]):
        tool = cylinder("hole", (x,y,100), 1.58, 4, laminate, 0)
        subtract(board, tool)
        cylinder(f"classic_standoff_{i}", (x,y,92.0), 2.05, 14.6, socket)
        screw = cylinder(f"classic_screw_{i}", (x,y,101.53), 2.32, 1.15, steel, .17)
        subtract(screw, box("slot", (x,y,102.13), (3.15,.52,.62), dark))
        subtract(screw, box("slot", (x,y,102.13), (.52,3.15,.62), dark))
    bevel(board,.14)
    box("classic_antenna_substrate", (0,0,103.75), (27,27,5.7), ceramic, 1.52, 6)
    electrode = [(-10.6,-10.6),(10.6,-10.6),(10.6,8.0),(8.0,10.6),(-10.6,10.6)]
    bevel(polygon("classic_antenna_electrode",electrode,106.600,106.646,patch),.05)
    contacts, pin_recesses, chips, solder = [], [], [], []
    for side, pins in [(-1,6),(1,5)]:
        x = side*21
        box(f"classic_X{1 if side < 0 else 2}_underboard", (x,0,94.5), (5.5, pins*2.54+1, 9.5), socket,.4)
        box(f"classic_X{1 if side < 0 else 2}_header", (x,0,103.15), (5.5,pins*2.54+1,4.5),socket,.32)
        for column in (-1,1):
            for i in range(pins):
                y = (i - (pins-1)/2)*2.54
                pin_recesses.append(box("Socket keyed recess", (x+column*1.25,y,105.405), (1.14,1.12,.06),dark,.11))
                contacts.append(box("Socket solder foot",(x+column*2.85,y,101.08),(.65,1.05,.31),gold,.08))
        text_mesh(f"X{1 if side < 0 else 2}",f"X{1 if side < 0 else 2}",(x-side*4,8.8,100.91),1.85,ink)
    for i, (x, y) in enumerate([(-9,15),(3,15),(7,15),(11,14),(-12,-14),(-15,11),(16,11),(-18,-11),(-5,15),(13,6),(-15,4),(16,-6)]):
        width = 3.2 if i < 2 else 1.45
        chips.append(box("SMD package", (x,y,101.26), (width, 2.05 if i<2 else .82,.68),socket,.13))
        for dx in (-1,1):
            solder.append(box("SMD termination",(x+dx*width*.47,y,101.15),(.47,.53,.27),steel,.05))
    for x,y in [(-24,-14),(24,-14),(-24,14),(24,14),(-29,13),(29,-13)]:
        contacts.append(cylinder("Test pad",(x,y,100.924),.6,.035,gold,0))
    combine("classic_socket_recesses",pin_recesses)
    combine("classic_smd_packages",chips)
    combine("classic_solder",solder)
    combine("classic_contacts",contacts)
    text_mesh("classic_board_legend","GEOSCAN   МОДУЛЬ GPS",(0,-16.8,100.93),2.05,ink)


def mini():
    shell = material("Pearl white injection moulding", (.78,.80,.81), .34)
    bottom = material("White lower enclosure", (.64,.66,.68), .46)
    joint = material("Cover seam", (.49,.51,.53), .46)
    elastomer = material("Black flexible cable", (.017,.020,.023), .49)
    nickel = material("USB-C satin nickel", (.43,.46,.49), .26, .78)
    body_centre = (-2, -1.5)
    x, y = body_centre
    # Round stepped covers reproduce the mould seam without a prominent black belt.
    box("mini_lego_adapter", (x,y,45.55), (15.8,15.8,1.6), bottom, .65)
    for i, (dx,dy) in enumerate([(-4,-4),(4,-4),(-4,4),(4,4)]):
        cylinder(f"mini_lego_stud_{i}",(x+dx,y+dy,46.55),2.33,1.35,bottom,.22)
    cover = box("mini_gnss_upper_cover", (x,y,51.7), (37.3,31.3,8.8), shell, 3.65, 10)
    norm = cover.modifiers.new("Mould surface normals", "WEIGHTED_NORMAL")
    norm.keep_sharp = True
    for face in cover.data.polygons:
        face.use_smooth = True
    seam = bpy.data.curves.new("Mini mould seam", "CURVE")
    seam.dimensions = "3D"
    seam.bevel_depth = .07
    seam.bevel_resolution = 2
    perimeter = seam.splines.new("POLY")
    outline = []
    for sx, sy, quadrant in [(1,1,0),(-1,1,90),(-1,-1,180),(1,-1,270)]:
        for i in range(13):
            azimuth = math.radians(quadrant + i*7.5)
            outline.append((x + sx*15 + 3.65*math.cos(azimuth), y + sy*12 + 3.65*math.sin(azimuth), 50.85, 1))
    perimeter.points.add(len(outline)-1)
    for point, position in zip(perimeter.points, outline):
        point.co = position
    perimeter.use_cyclic_u = True
    mould_seam = bpy.data.objects.new("mini_mould_seam", seam)
    bpy.context.collection.objects.link(mould_seam)
    finish(mould_seam, "mini_mould_seam", joint)

    # Right-angle black strain relief arcs from the short side of the upper shell
    # down to the right-hand accessory Type-C receptacle on the airframe.
    data = bpy.data.curves.new("Mini cable sweep", "CURVE")
    data.dimensions = "3D"
    data.bevel_depth = 1.08
    data.bevel_resolution = 4
    data.resolution_u = 12
    spline = data.splines.new("BEZIER")
    points = [(15.2,0,51.4),(19.9,0,51.1),(23.1,0,47.0),(23.9,0,36.4),(23.9,0,31.1)]
    spline.bezier_points.add(len(points)-1)
    for point, position in zip(spline.bezier_points, points):
        point.co = position
        point.handle_left_type = "AUTO"
        point.handle_right_type = "AUTO"
    cable = bpy.data.objects.new("mini_cable",data)
    bpy.context.collection.objects.link(cable)
    finish(cable,"mini_cable",elastomer)
    box("mini_plug_strain_relief", (23.9,0,32.4), (2.85,4.0,5.2), elastomer,.46)
    box("mini_usb_c_plug", (23.9,0,27.75), (4.35,9.3,6.6), elastomer,.66,5)
    box("mini_usb_c_metal", (19.8,0,27.7), (4.05,7.9,2.50), nickel,.52,6)
    box("mini_usb_c_tongue", (17.87,0,27.7), (.16,6.65,1.44), elastomer,.065)


def model(kind):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = .001
    (classic if kind == "classic" else mini)()


def export(kind):
    file = ASSETS / f"gnss-{kind}.glb"
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.convert(target="MESH")
    for obj in list(bpy.context.selected_objects):
        obj.matrix_world = Matrix.Scale(EXPORT_SCALE, 4) @ obj.matrix_world
    # glTF uses the existing simulator Z-up convention for these assets.
    bpy.ops.export_scene.gltf(filepath=str(file), export_format="GLB",
                              export_yup=False, use_selection=True, export_animations=False)


def preview(kind, directory):
    model(kind)
    host = ASSETS / ("pioneer-basic.glb" if kind == "classic" else "pioneer-mini2.glb")
    before_import = set(bpy.context.scene.objects)
    bpy.context.scene.unit_settings.scale_length = 1
    bpy.ops.import_scene.gltf(filepath=str(host))
    bpy.context.scene.unit_settings.scale_length = .001
    imported = set(bpy.context.scene.objects) - before_import
    holder = bpy.data.objects.new("Airframe millimetres", None)
    bpy.context.collection.objects.link(holder)
    transform = Matrix.Scale(1/EXPORT_SCALE,4) @ Matrix.Rotation(-math.pi/2,4,"X")
    for obj in imported:
        if obj.parent is None:
            obj.parent = holder
        if obj.name in ("led_module", "esp32_module"):
            for child in obj.children_recursive:
                child.hide_render = True
    holder.matrix_world = transform
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("Slate studio")
    scene.world.color = (.18,.18,.18)
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1100
    scene.render.resolution_y = 760
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    target = Vector((0,0,97 if kind == "classic" else 45))
    for name, pos, energy, size in [
        ("Softbox", (30,50,230), 1400000, 170),
        ("Fill", (-130,-85,170), 850000, 135),
        ("Edge", (100,-120,180), 1100000, 115)
    ]:
        data = bpy.data.lights.new(name,"AREA")
        data.energy, data.shape, data.size = energy, "DISK",size
        light = bpy.data.objects.new(name,data)
        scene.collection.objects.link(light)
        light.location = pos
        light.rotation_euler = (target - light.location).to_track_quat("-Z","Y").to_euler()
    data = bpy.data.cameras.new("Mounting detail")
    data.type, data.ortho_scale, data.clip_end = "ORTHO", (134 if kind=="classic" else 117), 900
    camera = bpy.data.objects.new("Mounting detail",data)
    scene.collection.objects.link(camera)
    camera.location = (90,-120,target.z+130) if kind=="classic" else (104,93,target.z+118)
    camera.rotation_euler = (target-camera.location).to_track_quat("-Z","Y").to_euler()
    scene.camera = camera
    scene.render.filepath = str(directory / f"gnss-{kind}-mounted.png")
    bpy.ops.render.render(write_still=True)


def save_source(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = "Pioneer GNSS Accessories"
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = .001
    scene.unit_settings.length_unit = "MILLIMETERS"
    for creator, label, offset in [
        (classic, "Classic GNSS | X1 / X2", (-61, 0, -84.7)),
        (mini, "Mini 2 GNSS | Upper mount and USB-C", (45, 0, -25))
    ]:
        before = set(scene.objects)
        creator()
        parts = set(scene.objects) - before
        collection = bpy.data.collections.new(label)
        scene.collection.children.link(collection)
        mount = bpy.data.objects.new(label + " · presentation offset", None)
        collection.objects.link(mount)
        mount.empty_display_type = "PLAIN_AXES"
        mount.empty_display_size = 3
        for obj in parts:
            for existing in tuple(obj.users_collection):
                existing.objects.unlink(obj)
            collection.objects.link(obj)
            if obj.parent is None:
                obj.parent = mount
        # Local part positions retain their original simulator mounting coordinates.
        mount.location = offset
    bpy.ops.object.select_all(action="DESELECT")
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.shading.color_type = "MATERIAL"
                space.clip_end = 2000
                space.overlay.show_floor = False
                space.region_3d.view_distance = 185
                space.region_3d.view_location = (0, 0, 11)
                space.region_3d.view_rotation = Vector((.45, -.75, .85)).to_track_quat("Z", "Y")
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path.resolve()), compress=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview-dir", type=Path)
    parser.add_argument("--blend-source", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    for kind in ("classic","mini"):
        model(kind)
        export(kind)
    if args.preview_dir:
        args.preview_dir.mkdir(parents=True, exist_ok=True)
        for kind in ("classic","mini"):
            preview(kind,args.preview_dir)
    if args.blend_source:
        save_source(args.blend_source)
