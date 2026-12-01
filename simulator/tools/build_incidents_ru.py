"""Build the three Z-up window incidents and photograph them on the apartment facade.

From simulator/: blender -b --factory-startup --python-exit-code 1 -P tools/build_incidents_ru.py
Uses Blender 5.2 with its bundled NumPy and OpenVDB.
"""
import json
import math
import random
import tempfile
from pathlib import Path

import bmesh
import bpy
import numpy as np
import openvdb
from mathutils import Vector
from mathutils.bvhtree import BVHTree


SIM = Path(__file__).resolve().parents[1]
OUT = SIM / "pioneer-models-staging"
NAME = "incidents-ru-v1"
SCALE = 3 / .72
TAU = math.tau
# Linear RGB, roughness and emission strength. All surfaces are dielectric.
PALETTE = {
    "Cinder": ((.85, .043, .002), .76, .58),
    "Tangerine": ((1, .155, .003), .70, 1.12),
    "Marigold": ((1, .40, .009), .63, 1.48),
    "Incandescent": ((1, .79, .20), .60, 2.25),
    "SootDust": ((.24, .205, .177), 1, 0),
    "SootAsh": ((.126, .104, .091), 1, 0),
    "Carbon": ((.055, .047, .045), 1, 0),
    "SmokeBase": ((.048, .045, .044), 1, 0),
    "SmokeDense": ((.064, .063, .064), 1, 0),
    "SmokeRoll": ((.084, .086, .089), 1, 0),
    "SmokeRim": ((.109, .113, .118), 1, 0),
    "WaxedJacket": ((.064, .088, .098), .86, 0),
    "Denim": ((.046, .054, .067), .96, 0),
    "BlackKnit": ((.024, .027, .032), .98, 0),
    "Leather": ((.032, .025, .023), .72, 0),
    "Canvas": ((.215, .119, .057), .98, 0),
    "Webbing": ((.099, .059, .035), .96, 0),
    "Hemp": ((.48, .324, .148), .98, 0),
    "Skin": ((.48, .263, .161), .84, 0),
}


def material(key, color, rough, emission):
    mat = bpy.data.materials.new(key)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    shader = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = rough
    shader.inputs["Emission Color"].default_value = (*color, 1)
    shader.inputs["Emission Strength"].default_value = emission
    return mat


class Surface:
    """Collect indexed surfaces in slot coordinates. Each loft keeps its own normals."""

    def __init__(self):
        self.vertices = []
        self.faces = []
        self.styles = []

    def face(self, indices, key, smooth=True):
        self.faces.append(tuple(indices))
        self.styles.append((key, smooth))

    def add_points(self, points):
        start = len(self.vertices)
        self.vertices.extend(tuple(p) for p in points)
        return list(range(start, len(self.vertices)))

    def loft(self, rings, key, style=None, smooth=True):
        rows = [self.add_points(r) for r in rings]
        self.face(reversed(rows[0]), key, False)
        for j, (a, b) in enumerate(zip(rows, rows[1:])):
            for i in range(len(a)):
                k = (i + 1) % len(a)
                self.face((a[i], a[k], b[k], b[i]), style(j, i) if style else key, smooth)
        self.face(rows[-1], key, False)

    def oval(self, stations, key, sides=8, phase=0, style=None):
        rings = [[(x + rx * math.cos(phase + TAU*i/sides),
                   y + ry * math.sin(phase + TAU*i/sides), z) for i in range(sides)]
                 for x, y, z, rx, ry in stations]
        self.loft(rings, key, style)

    def tube(self, stations, key, sides=6):
        # Parallel transport the cross-section through elbows, cuffs and rope bends.
        centers = [Vector(s[:3]) for s in stations]
        u = Vector((1, 0, 0))
        rings = []
        for i, (center, station) in enumerate(zip(centers, stations)):
            axis = (centers[min(i+1, len(centers)-1)] - centers[max(0, i-1)]).normalized()
            if abs(u.dot(axis)) > .98:
                u = Vector((0, 1, 0))
            u = (u - axis * u.dot(axis)).normalized()
            v = axis.cross(u)
            rings.append([center + station[3]*(u*math.cos(TAU*k/sides) + v*math.sin(TAU*k/sides))
                          for k in range(sides)])
        self.loft(rings, key)

    def object(self, name, materials):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.vertices, [], self.faces)
        keys = list(dict.fromkeys(key for key, _ in self.styles))
        for key in keys:
            mesh.materials.append(materials[key])
        for poly, (key, smooth) in zip(mesh.polygons, self.styles):
            poly.material_index = keys.index(key)
            poly.use_smooth = smooth
        mesh.update()
        if mesh.validate():
            raise ValueError(f"Invalid geometry in {name}")
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def scorch(g):
    # Rivulets of carbon on the lintel. A single tessellated sheet faces +Y.
    rng = random.Random(43)
    xs = [-.31 + .62*i/36 for i in range(37)]
    rows = []
    for i, x in enumerate(xs):
        envelope = max(0, 1-(x/.32)**2)
        lower = .224 + .019*math.sin(i*1.46)
        height = envelope*(.145 + .052*math.sin(i*.55) + .043*math.cos(i*1.6)
                           + rng.uniform(-.032, .042))
        rows.append(g.add_points([(x + .045*t*t*envelope, .005, lower + height*t)
                                  for t in (0, .36, .72, 1)]))
    for i, (a, b) in enumerate(zip(rows, rows[1:])):
        for j, key in enumerate(("Carbon", "SootAsh", "SootDust")):
            g.face((a[j], a[j+1], b[j+1], b[j]), key, False)


def fire():
    g = Surface()
    scorch(g)
    # Each cross-section describes a fold in a flame sheet. The exit jet bows out
    # below the next balcony, then folds back toward the facade at its crest.
    def flame(path, key, phase, sides):
        rings = []
        for j, (x, y, z, w, d) in enumerate(path):
            row = []
            for i in range(sides):
                a = TAU*i/sides + phase + .16*math.sin(j*1.6+phase)
                ripple = 1 + .13*math.sin(3*a+j*.8)
                row.append((x+w*ripple*math.cos(a), y+d*math.sin(a) + w*.27*math.sin(2*a),
                            z+w*.17*math.sin(a+phase)))
            rings.append(row)
        g.loft(rings, key)

    # Offset crests and alternating folds leave open bites of sky between tips.
    paths = [
        [(-.15,.10,-.12,.13,.047),(-.17,.19,.035,.145,.08),(-.21,.25,.16,.105,.063),
         (-.245,.29,.26,.042,.039),(-.22,.30,.33,.036,.023),(-.256,.28,.42,.002,.002)],
        [(-.055,.10,-.13,.15,.049),(-.08,.19,.07,.138,.088),(-.115,.26,.24,.091,.070),
         (-.047,.34,.356,.076,.05),(-.012,.404,.438,.048,.032),(-.059,.376,.545,.034,.026),
         (-.072,.31,.615,.022,.016),(-.024,.248,.741,.002,.002)],
        [(.085,.09,-.135,.146,.047),(.09,.185,.044,.153,.087),(.10,.265,.17,.107,.066),
         (.168,.32,.266,.069,.045),(.125,.377,.37,.045,.033),(.154,.402,.453,.028,.018),
         (.211,.376,.526,.002,.002)],
        [(.205,.12,-.091,.081,.05),(.211,.219,.055,.10,.065),(.253,.255,.139,.055,.041),
         (.234,.282,.205,.032,.023),(.266,.258,.279,.002,.002)],
    ]
    for i, path in enumerate(paths):
        flame(path, "Cinder", .5*i, 7)
        # A forward-facing fold with its own shorter crest and lateral drift.
        root_z = path[0][2]
        inner = [(x + .016*math.sin(j+i), y+d*.70+.012, root_z+(z-root_z)*.79,
                  w*.81, d*.58) for j,(x,y,z,w,d) in enumerate(path)]
        flame(inner, "Tangerine", .5*i+.2, 6)
        gold = [(x-.012*math.sin(j), y+d*.86+.015, root_z+(z-root_z)*.65,
                 w*.79, d*.53) for j,(x,y,z,w,d) in enumerate(inner)]
        flame(gold, "Marigold", .5*i+.35, 5)
    flame([(.008,.19,-.133,.13,.030),(-.007,.254,-.091,.177,.044),
           (.012,.31,-.018,.143,.039),(-.008,.332,.066,.082,.031),
           (-.052,.345,.124,.041,.021),(-.031,.352,.211,.002,.002)], "Incandescent", .23, 8)
    # Keep the front fold just outside the balcony lip.
    g.vertices = [(x, y-.46*max(0, y-.35), z) for x,y,z in g.vertices]
    return g


def smoke(materials):
    # The zero level of a smooth union makes one skin over the rolling column.
    # Smaller eddies distort that skin before polygon reduction.
    rng = random.Random(316)
    step = .022
    origin = np.array([-.58, -.31, -.38])
    x, y, z = np.ogrid[:58, :68, :98]
    x, y, z = x*step+origin[0], y*step+origin[1], z*step+origin[2]
    density = np.full((58, 68, 98), 4.)
    eddies = []

    def lobe(center, radii):
        nonlocal density
        eddies.append((center, radii))
        field = (np.sqrt(sum(((c-v)/r)**2 for c,v,r in zip((x,y,z), center, radii)))-1)*min(radii)
        blend = np.maximum(.025 - np.abs(field-density), 0)
        density = np.minimum(field, density) - blend**2 / (.025*4)

    for i,(cx,cy,cz,r) in enumerate([
        (-.03,.17,-.060,.106),(-.07,.23,.078,.128),(-.012,.32,.205,.14),
        (.03,.40,.349,.154),(-.017,.472,.487,.185),(.033,.50,.65,.187),
        (.109,.545,.793,.205),(.076,.56,.963,.235),(.136,.565,1.125,.234),
    ]):
        lobe((cx,cy,cz), (r*.92, r*.84, r*1.01))
        for k in range(6):
            a = TAU*k/6 + i*1.83 + rng.uniform(-.22,.22)
            size = r*rng.uniform(.48,.75)
            reach = r*rng.uniform(.87,1.23)
            crest = np.array((cx + reach*math.cos(a), cy + reach*.90*math.sin(a),
                              cz + rng.uniform(-.05,.09)))
            lobe(crest, (size*1.07, size*.94, size*rng.uniform(.81,1.14)))
            # Rolling edges split into smaller curls on the upwind side.
            tip = crest + size*np.array((.46*math.cos(a+.5),.46*math.sin(a+.5),.70))
            lobe(tip, (size*.59,size*.61,size*.65))
    for crest, radii in [((.06,.58,1.28),(.13,.15,.15)),
                         ((.16,.62,1.29),(.12,.12,.105)),
                         ((-.03,.56,1.25),(.12,.12,.095))]:
        lobe(crest, radii)
    density += .012*np.sin(22*x+9*z)*np.cos(20*y-13*z) + .007*np.sin(33*z-20*x+9*y)
    grid = openvdb.FloatGrid(1.)
    grid.copyFromArray(density.astype('float32'))
    points, tris, quads = grid.convertToPolygons()
    g = Surface()
    points = points*step + origin
    points[:,1] -= .21*np.maximum(0, points[:,1]-.48)
    g.add_points(points)
    for face in [*tris, *quads]:
        g.face(face, "SmokeRoll")
    obj = g.object("Smoke", materials)
    mesh = obj.data
    mesh.calc_loop_triangles()
    reduce = obj.modifiers.new("Preserve billow contours", "DECIMATE")
    reduce.ratio = 1140 / len(mesh.loop_triangles)
    reduce.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=reduce.name)
    mesh = obj.data
    # An isolated curl can collapse to two coincident triangles. Keep the single
    # connected plume so the JSON, GLB exporter and native Blender mesh agree.
    bm = bmesh.new()
    bm.from_mesh(mesh)
    pending = [max(bm.verts, key=lambda v: v.co.z)]
    column = set(pending)
    while pending:
        vertex = pending.pop()
        for edge in vertex.link_edges:
            adjacent = edge.other_vert(vertex)
            if adjacent not in column:
                column.add(adjacent)
                pending.append(adjacent)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v not in column], context="VERTS")
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    keys = ["SmokeBase", "SmokeDense", "SmokeRoll", "SmokeRim"]
    mesh.materials.clear()
    for key in keys:
        mesh.materials.append(materials[key])
    centers, radii = (np.array(a) for a in zip(*eddies))
    for face in mesh.polygons:
        distance = (np.linalg.norm((np.array(face.center)-centers)/radii, axis=1)-1)*radii.min(axis=1)
        px, py, pz = centers[np.argmin(distance)]
        # Tonal changes track the folds between eddies, including at the crown.
        value = pz + .13*math.sin(14*px+7*pz) + .11*math.sin(9*py)
        face.material_index = sum(value > t for t in (.17,.55,1.04))
        face.use_smooth = True
    return obj


def thief():
    g = Surface()
    # A staggered foothold against the glass and on the sill. The pelvis is
    # pulled away from the facade while the two elbows frame the head.
    g.oval([(.039,.241,-.095,.044,.051),(.045,.251,-.061,.062,.069),
            (.040,.256,-.026,.055,.064)], "Denim", 7)
    g.oval([(.037,.254,-.056,.054,.067),(.039,.254,-.036,.062,.074),
            (.017,.253,.032,.056,.069),(-.006,.245,.082,.062,.079),
            (-.011,.246,.104,.044,.063),(-.010,.246,.113,.033,.035)], "WaxedJacket", 8)
    g.oval([(-.011,.248,.091,.041,.047),(-.014,.249,.116,.037,.042)], "BlackKnit", 6)
    # Knit hood in profile, with an eye opening following the head surface.
    yaw = math.radians(151)
    head = [(-.012,.252,.110,.028,.028),(-.019,.252,.123,.042,.035),
            (-.024,.252,.146,.049,.042),(-.025,.252,.160,.051,.043),
            (-.024,.251,.173,.050,.044),(-.018,.249,.193,.045,.041),
            (-.014,.248,.206,.029,.030),(-.013,.248,.210,.013,.016)]
    g.oval(head, "BlackKnit", 10, yaw-TAU/5,
           lambda j,i: "Skin" if j == 3 and i in (0,1,2,3) else "BlackKnit")
    # The nose bridge divides the aperture; slivers of dark lashes read in profile.
    for angle in (yaw-.46, yaw+.46):
        cx, cy = -.025+.050*math.cos(angle), .252+.043*math.sin(angle)
        g.oval([(cx,cy,.164,.0035,.003), (cx,cy,.168,.004,.004),
                (cx,cy,.169,.003,.002)], "Leather", 4)
    g.oval([(-.061,.270,.147,.010,.007),(-.070,.275,.157,.011,.008),
            (-.066,.273,.165,.007,.006)], "BlackKnit", 5)

    # Sleeve and trouser widths change at the joints. Gloves close around the
    # same rope at two different heights, with a cuff and a thumb on each fist.
    arms = [
        [(-.002,.190,.076,.042),(-.109,.207,.143,.032),(-.123,.222,.156,.029),
         (-.141,.310,.292,.024),(-.144,.317,.302,.022)],
        [(.006,.310,.077,.038),(.086,.347,.193,.030),(.075,.350,.213,.027),
         (-.123,.328,.252,.022),(-.131,.325,.255,.020)],
    ]
    for arm, z in zip(arms, (.319,.263)):
        g.tube(arm, "WaxedJacket", 6)
        x = -.145
        g.oval([(x,.322,z-.023,.018,.018),(x,.322,z-.010,.025,.023),
                (x-.002,.322,z+.011,.025,.022),(x,.321,z+.022,.017,.016)],
               "Leather", 6)
        g.tube([(x+.015,.332,z+.010,.010),(x+.006,.343,z+.002,.009),
                (x-.004,.342,z-.004,.006)], "Leather", 4)

    legs = [
        [(.018,.211,-.063,.047),(-.106,.156,.010,.040),(-.139,.139,.018,.037),
         (-.148,.121,-.008,.034),(-.150,.112,-.081,.023)],
        [(.073,.282,-.070,.047),(.155,.233,-.105,.041),(.173,.201,-.123,.036),
         (.173,.178,-.144,.031),(.145,.128,-.202,.024)],
    ]
    for leg in legs:
        g.tube(leg, "Denim", 7)
    for x, base, toe in [(-.150,-.120,.048),(.144,-.237,.057)]:
        g.oval([(x,(toe+.151)/2,base,.029,(.151-toe)/2),
                (x,(toe+.154)/2,base+.012,.032,(.154-toe)/2),
                (x,.105,base+.030,.030,.050),(x,.124,base+.044,.026,.031),
                (x,.126,base+.061,.024,.026)], "Leather", 7)

    # A gathered ochre canvas sack behind the right shoulder. A separate neck,
    # tied mouth and diagonal carrying strap let it read against the coat.
    g.oval([(.091,.305,-.063,.026,.030),(.106,.318,-.052,.052,.051),
            (.110,.319,-.020,.059,.063),(.099,.314,.036,.057,.060),
            (.101,.318,.076,.044,.046),(.103,.318,.096,.020,.022),
            (.105,.319,.107,.016,.017),(.113,.320,.125,.030,.023),
            (.118,.322,.133,.029,.018)], "Canvas", 8, .3)
    g.oval([(.104,.318,.099,.021,.023),(.105,.319,.108,.020,.021)], "Hemp", 6)
    g.tube([(.104,.334,.102,.005),(.119,.359,.093,.005),(.129,.365,.072,.003)],
           "Hemp", 4)
    g.tube([(.074,.295,.09,.009),(.016,.298,.111,.010),(-.030,.297,.088,.010),
            (-.035,.287,.063,.011),(.044,.318,-.041,.011),(.104,.347,-.042,.010)],
           "Webbing", 4)
    g.tube([(-.117,.380,-.620,.007),(-.140,.370,-.330,.007),(-.149,.359,-.058,.007),
            (-.145,.322,.248,.007),(-.145,.322,.319,.007),(-.147,.366,.385,.007),
            (-.148,.367,.461,.007),(-.156,.312,.91,.007)], "Hemp", 6)
    return g


def parts_for_engine(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    parts = [dict(material=mat.name, position=[], normal=[], index=[]) for mat in mesh.materials]
    lookups = [{} for _ in parts]
    for tri in mesh.loop_triangles:
        batch = parts[tri.material_index]
        lookup = lookups[tri.material_index]
        for loop in tri.loops:
            pos = mesh.vertices[mesh.loops[loop].vertex_index].co
            normal = mesh.corner_normals[loop].vector
            values = tuple(round(v, 6) for v in (*pos, *normal))
            if values not in lookup:
                lookup[values] = len(lookup)
                batch["position"].extend(values[:3])
                batch["normal"].extend(values[3:])
            batch["index"].append(lookup[values])
    return parts


def export_assets(objects):
    configs = {key: dict(color=list(color), roughness=rough, metalness=0, emission=emission)
               for key, (color, rough, emission) in PALETTE.items()}
    bundle = dict(version=1, coordinates="Z up, incident +Y outward, window slot origin",
                  materials=configs, assets={obj.name: parts_for_engine(obj) for obj in objects})
    for name, parts in bundle["assets"].items():
        count = sum(len(p["index"])//3 for p in parts)
        print(name, count, "triangles", flush=True)
        if count > 1200 or any(not p["index"] for p in parts):
            raise ValueError(f"{name}: budget or empty material batch")
    (OUT / (NAME+".mesh.json")).write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    bpy.ops.export_scene.gltf(filepath=str(OUT / (NAME+".glb")), export_format="GLB",
                              use_active_scene=True, export_yup=False, export_animations=False)
    # Each asset has a slot-local origin. Use collections for solo editing in the blend.
    for obj in objects:
        col = bpy.data.collections.new(obj.name)
        bpy.context.scene.collection.children.link(col)
        col.objects.link(obj)
        bpy.context.scene.collection.objects.unlink(obj)
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            space = area.spaces.active
            space.region_3d.view_rotation = Vector((-.20,-1,-.05)).to_track_quat("-Z","Y")
            space.region_3d.view_distance = 2.55
            space.region_3d.view_location = (0,.25,.30)
            space.overlay.show_overlays = False
            space.shading.color_type = "MATERIAL"
    # Present the first collection by default in the editor, keep all three renderable.
    for obj in objects[1:]:
        obj.hide_set(True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / (NAME+".blend")), compress=True)
    return bundle


def facade(studio):
    source = SIM / "public/assets/models/props/training-props-v2.blend"
    with bpy.data.libraries.load(str(source)) as (src, dst):
        dst.scenes = src.scenes
    original = next(scene for scene in dst.scenes if "V2_WindowModule" in scene.objects)
    templates = {}
    for name in ("WindowModule", "BuildingFloor", "BuildingRoof"):
        collection = bpy.data.collections.new("Preview " + name)
        for part in original.objects["V2_"+name].children:
            clone = bpy.data.objects.new(part.name + " instance", part.data)
            clone.matrix_world = part.matrix_parent_inverse @ part.matrix_basis
            collection.objects.link(clone)
        templates[name] = collection

    def instance(name, location):
        obj = bpy.data.objects.new(name, None)
        studio.collection.objects.link(obj)
        obj.instance_type = "COLLECTION"
        obj.instance_collection = templates[name]
        obj.location = Vector(location)*SCALE
        obj.scale = (SCALE,)*3

    for floor in range(-4, 5):
        z = .72*floor
        instance("BuildingFloor", (0, -1.85, z-.45))
        for x in (-1.3, 0, 1.3):
            instance("WindowModule", (x, 0, z))
    instance("BuildingRoof", (0, -1.85, 5*.72-.45))


def render_views(objects):
    studio = bpy.data.scenes.new("Window camera")
    bpy.context.window.scene = studio
    studio.render.engine = "CYCLES"
    studio.cycles.samples = 8
    studio.cycles.use_denoising = True
    studio.render.resolution_x, studio.render.resolution_y = 1600, 900
    studio.render.resolution_percentage = 100
    studio.render.image_settings.color_mode = "RGB"
    studio.world = bpy.data.worlds.new("Daylight")
    studio.world.use_nodes = True
    bg = next(n for n in studio.world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (.63,.75,.90,1)
    bg.inputs[1].default_value = .76

    def prop(name, data):
        obj = bpy.data.objects.new(name, data)
        studio.collection.objects.link(obj)
        return obj

    facade(studio)
    sun = prop("Low afternoon sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy, sun.data.angle = 2.6, math.radians(12)
    sun.rotation_euler = Vector((.64,-1,-.83)).to_track_quat("-Z","Y").to_euler()
    camera = prop("FPV", bpy.data.cameras.new("FPV 80 degrees vertical"))
    camera.data.sensor_fit = "VERTICAL"
    camera.data.lens = camera.data.sensor_height/(2*math.tan(math.radians(40)))
    studio.camera = camera
    ground = Surface()
    ground.face(ground.add_points([(-200,-200,-14),(200,-200,-14),(200,200,-14),(-200,200,-14)]),
                "Ground", False)
    ground.object("Ground", {"Ground": material("Ground", (.15,.168,.135), .98, 0)})
    instances = {o.name: prop(o.name+" portrait", o.data) for o in objects}
    for obj in instances.values():
        obj.scale = (SCALE,)*3
    child = prop("Secondary smoke", instances["Smoke"].data)
    child.parent = instances["Fire"]
    child.scale = (.65,)*3
    child.location = (0,.05,.35)
    glow = prop("Fire glow", bpy.data.lights.new("Fire glow", "POINT"))
    glow.data.energy, glow.data.color = 15, (1,.29,.035)
    glow.location = Vector((0,.30,.15))*SCALE

    distant = []
    direction = Vector((-.19,1,.095)).normalized()
    with tempfile.TemporaryDirectory(dir=OUT) as temp:
        for name, aim_z in [("Fire",.23),("Smoke",.71),("Thief",.135),("Fire+Smoke",.61)]:
            combined = name == "Fire+Smoke"
            active = instances["Fire" if combined else name]
            for obj in instances.values():
                obj.hide_render = obj != active
            child.hide_render = not combined
            glow.hide_render = active != instances["Fire"]
            bpy.context.view_layer.update()
            # Measure range from the optical centre to the nearest point on an incident.
            visible = [active, child] if combined else [active]
            clouds = [[obj.matrix_world @ v.co for v in obj.data.vertices] for obj in visible]
            trees = [BVHTree.FromPolygons(points, [p.vertices[:] for p in obj.data.polygons])
                     for points, obj in zip(clouds, visible)]
            aim = Vector((.035,.34,aim_z))*SCALE
            for distance in (3, 15, 30):
                lo, hi = 0, distance + 8
                for _ in range(25):
                    mid = (lo+hi)/2
                    eye = aim + direction*mid
                    if min(tree.find_nearest(eye)[3] for tree in trees) < distance:
                        lo = mid
                    else:
                        hi = mid
                camera.location = aim + direction*hi
                forward = -direction
                if distance == 3 and name in ("Smoke", "Fire+Smoke"):
                    # Centre the full column by pitching the camera in place.
                    up = (Vector((0,0,1)) - forward*forward.z).normalized()
                    rays = (v-camera.location for points in clouds for v in points)
                    angles = [math.atan2(ray.dot(up), ray.dot(forward)) for ray in rays]
                    pitch = (min(angles)+max(angles))/2
                    forward = forward*math.cos(pitch) + up*math.sin(pitch)
                camera.rotation_euler = forward.to_track_quat("-Z","Y").to_euler()
                path = (Path(temp) if distance == 30 else OUT) / f"{NAME}-{name.lower()}-{distance}m.png"
                studio.render.filepath = str(path)
                bpy.ops.render.render(scene=studio.name, write_still=True)
                if distance == 30:
                    distant.append(path)
        # Four full, uncropped FPV frames, row-major in the same order as the report.
        import OpenImageIO as oiio
        sheet = oiio.ImageBuf(oiio.ImageSpec(3200, 1800, 3, oiio.UINT8))
        for i, path in enumerate(distant):
            oiio.ImageBufAlgo.paste(sheet, (i%2)*1600, (i//2)*900, 0, 0, oiio.ImageBuf(str(path)))
        if not sheet.write(str(OUT / (NAME+"-30m.png"))):
            raise RuntimeError(sheet.geterror())


def report(bundle):
    lines = [
        "# Оконные происшествия · v1", "",
        "Границы указаны в локальных единицах здания. Начало всех моделей совпадает со слотом "
        "V2_WindowModule, +Y направлен наружу, +Z вверх. Игровой масштаб 3 / 0,72. "
        "В исходном модуле стекло высотой 0,40 центрировано на слоте. Копоть лежит при Y = 0,005 "
        "над верхней рамой. Верхние языки пламени огибают выступ балкона глубиной 0,35.", "",
        "| Ассет | X | Y | Z | Треугольники | Материалы |",
        "|---|---:|---:|---:|---:|---|",
    ]
    for name, parts in bundle["assets"].items():
        points = np.concatenate([np.array(p["position"]).reshape(-1,3) for p in parts])
        bounds = [f"{min(axis):.3f}…{max(axis):.3f}" for axis in points.T]
        count = sum(len(p["index"])//3 for p in parts)
        keys = ", ".join(p["material"] for p in parts)
        lines.append("| "+" | ".join([name,*bounds,str(count),keys])+" |")
    lines += ["", "## Материалы", "", "| Имя | RGB linear | Roughness | Metalness | Emission |",
              "|---|---|---:|---:|---:|"]
    for key, cfg in bundle["materials"].items():
        lines.append(f"| {key} | {', '.join(str(v) for v in cfg['color'])} | {cfg['roughness']} "
                     f"| {cfg['metalness']} | {cfg['emission']} |")
    lines += ["", "## Проверка с камеры", "",
              "Перспективная камера, вертикальный угол 80°, кадр 16:9. Дальность измерена от камеры "
              "до ближайшей поверхности очага. На всех дистанциях объектив один. В сцене установлены "
              "этажи, окна с перилами и крыша из training-props-v2.blend с игровым шагом этажей и окон. "
              "В Fire+Smoke дым дочерний, масштаб 0,65, смещение (0, 0,05, 0,35) в локальных осях Fire.", "",
              "| Сюжет | 3 м | 15 м |", "|---|---|---|"]
    for name in ("Fire","Smoke","Thief","Fire+Smoke"):
        links = [f"[{d} м]({NAME}-{name.lower()}-{d}m.png)" for d in (3,15)]
        lines.append(f"| {name} | {' | '.join(links)} |")
    lines += ["", f"[Четыре кадра с 30 м]({NAME}-30m.png). Слева направо сверху — Fire и Smoke, "
              "снизу — Thief и Fire+Smoke.", ""]
    (OUT / (NAME+"-report.md")).write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    if not bpy.app.background:
        raise RuntimeError("Run this build in a separate background Blender process.")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    bpy.context.scene.name = NAME
    OUT.mkdir(exist_ok=True, parents=True)
    materials = {key: material(key, *values) for key, values in PALETTE.items()}
    objects = [fire().object("Fire", materials), smoke(materials), thief().object("Thief", materials)]
    bundle = export_assets(objects)
    render_views(objects)
    report(bundle)
