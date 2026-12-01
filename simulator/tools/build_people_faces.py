"""Bake the civilian portraits from CC0 MakeHuman assets, in a factory-startup Blender.

blender --background --factory-startup --python tools/build_people_faces.py -- SOURCE_DIRECTORY

Put the GLBs listed below in SOURCE_DIRECTORY. Their pinned download location is
https://raw.githubusercontent.com/kblood/CharacterCreator/852e48f316b90a0937234886630e4fb4cdfd1f78/output/
The optional second argument is the output directory. Coordinates are +X forward, +Z up.
"""
import base64
import hashlib
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/assets/models/props"
FILES = {
    "base_body.glb": "b5b450af89f6fbf8debf387eda8da40cd0a8c3253a2d59871c730ce7e7f46469",
    "hair_bob01.glb": "e9c2561770cf806c17fc38d484c3d74238372a5f121d67f9c263bd0d211ba93c",
    "hair_bob02.glb": "6fda507823964a160c7552a9a8c283d6770a2944f1e24795026e42ba989aec7d",
    "hair_ponytail01.glb": "944efb6fb4bc223017697d4838ba27ec95c58866f2c98eac661e32f50467ebed",
    "hair_short04.glb": "ee2b27b2a004297ed5150edb7f6dc321e22cb87a30b5b7dcea582e1cf4789598",
    "hair_short02.glb": "eb341c197acf3948dac1f41f7722e9dad31018149541504a13ebcc8b6aa9d5aa",
}

# The five ages use independent shape keys, including sex-by-age corrections.
# Facial proportions vary independently of the size set by the animation rig.
AGES = {"Child": ("age_child", .98), "Schoolkid": ("age_child", .58),
        "Teen": ("age_child", .25), "Adult": ("age_old", .09), "Elder": ("age_old", .93)}
HAIR = {"Adult_SummerDress": "Hair_bob02",
        "Child_SnowsuitBeanie": "Hair_ponytail01", "Child_TeeShorts": "Hair_short02",
        "Schoolkid_SummerShirt": "Hair_short02", "Teen_Tracksuit": "Hair_short02",
        "Teen_BlouseFlaredSkirt": "Hair_ponytail01", "Schoolkid_UniformSkirt": "Hair_bob01",
        "Elder_BlouseStraightSkirt": "Hair_short02"}
PARTS = {"Skin": "Body", "Eye": "Eyes", "Iris": "Eyes", "Eyebrow": "Eyebrows",
         "Eyelash": "Eyelashes", **{key: key for key in
             ["Hair_bob01","Hair_bob02","Hair_short02","Hair_short04","Hair_ponytail01"]}}


def encoded(data, dtype):
    return base64.b64encode(np.ascontiguousarray(data, dtype=dtype).tobytes()).decode("ascii")


def coordinates(block):
    points = np.empty(len(block.data) * 3, np.float32)
    block.data.foreach_get("co", points)
    return points.reshape(-1, 3)


FEATURES=("jaw_width","nose_width","nose_length","chin","cheekbones","eye_spacing","lips","mouth_width")
LID_OPENING = .09


def portrait_weights(look):
    age_key, age = AGES[look["profile"]]
    adult = look["profile"] in ("Adult", "Elder")
    sex_key = "gender_" + look["silhouette"]
    sex = .96 if adult else (.70 if look["profile"] == "Teen" else .48)
    weights = {sex_key: sex, age_key: age, "corr_" + sex_key + "__" + age_key: sex*age}
    # Keep a relaxed mouth across the family bases, leaving room for the eight individual expression-independent traits.
    weights["face_mouth_width_incr"] = .26
    weights["face_lips_decr"] = .12
    weights.update(blink_left=-LID_OPENING, blink_right=-LID_OPENING, face_eye_size_incr=.11)
    if look["profile"] == "Child":
        weights.update(face_eye_size_incr=.22, face_nose_length_decr=.26, face_forehead_incr=.23)
    if look["profile"] == "Schoolkid":
        weights.update(face_eye_size_incr=.12, face_nose_length_decr=.14, face_forehead_incr=.11)
    return weights


def sculpt_portrait(xyz, look, height, eye_center):
    """Sculpt corresponding features in one head space, keeping the eyelids, eyes and hair fitted."""
    age = look["profile"]
    youth = {"Child": 1., "Schoolkid": .60, "Teen": .19, "Adult": 0., "Elder": 0.}[age]
    maturity = {"Child": .10, "Schoolkid": .21, "Teen": .63, "Adult": 1., "Elder": .87}[age]
    adult_shape = (1. if look["silhouette"] == "male" else -.69) * maturity
    x, y, z = (xyz / height).T.copy()
    front = np.clip((x-.035)/.19, 0, 1)
    attached = np.clip((z+.02)/.20,0,1)
    jaw = np.exp(-((z-.235)/.147)**2)
    cheek = np.exp(-((z-.405)/.19)**2)
    side = np.exp(-((np.abs(y)-.205)/.12)**2)
    nose = np.exp(-((y/.083)**2+((z-.405)/.112)**2))
    brow = np.exp(-(((np.abs(y)-.14)/.12)**2+((z-.61)/.068)**2))
    # Children keep a larger cranial vault and fuller cheeks, with a shorter bridge and a lower eye line.
    xyz[:,1] *= 1 + attached*(youth*(.105*cheek + .036*np.exp(-((z-.77)/.22)**2) - .055*jaw) + adult_shape*(.095*jaw-.014*cheek))
    xyz[:,0] += height*front*(youth*(.029*side*cheek-.044*nose-.019*jaw) + adult_shape*(.013*brow+.011*jaw))
    xyz[:,2] -= height*youth*attached*(.058*np.exp(-((z-.52)/.25)**2) + .018*np.exp(-((z-.29)/.14)**2))
    if age == "Elder":
        # A softer lower cheek and a shallower temple carry age into the profile, in addition to the painted wrinkles.
        temple = np.exp(-((z-.625)/.14)**2) * np.clip((np.abs(y)-.18)/.12,0,1)
        xyz[:,1] *= 1-.037*temple+.037*jaw
        xyz[:,2] -= height*.019*cheek*side
    # Enlarge the palpebral opening and globe together, preserving their common centre.
    # The falloff ends at the bridge and temples so the profile and eye spacing remain independent.
    eye_y,eye_z = eye_center
    socket = front*np.exp(-(((np.abs(y)-eye_y)/.125)**4+((z-eye_z)/.104)**4))
    xyz[:,2] += height*.075*(z-eye_z)*socket
    xyz[:,1] += height*.095*(y-np.sign(y)*eye_y)*socket
    mouth_z = {"Child":.209,"Schoolkid":.25,"Teen":.275,"Adult":.29,"Elder":.275}[age]
    px,py,pz = (xyz/height).T.copy()
    lips = np.clip((px-.22)/.10,0,1)*np.exp(-(((pz-mouth_z)/.069)**2+(py/.16)**4))
    xyz[:,1] += height*.13*py*lips
    corners = np.exp(-((np.abs(py)-.110)/.045)**2)
    xyz[:,2] += height*.009*corners*lips
    xyz[:,0] -= height*.011*np.exp(-(py/.063)**2)*lips


class Surface:
    def __init__(self, obj, material):
        mesh = obj.data
        mesh.calc_loop_triangles()
        self.material = bpy.data.materials[material]
        self.keys = mesh.shape_keys.key_blocks
        self.basis = coordinates(self.keys[0])
        verts, uvs, indices, lookup = [], [], [], {}
        lower_neck = 1.400
        uv_layer = mesh.uv_layers.active.data
        for tri in mesh.loop_triangles:
            if mesh.materials[tri.material_index].name != material:
                continue
            if material=="Skin" and min(self.basis[v,2] for v in tri.vertices) < lower_neck:
                continue
            for loop in tri.loops:
                v = mesh.loops[loop].vertex_index
                u, y = uv_layer[loop].uv
                uv = (round(u*65535),round((1-y)*65535))
                key = (v, *uv)
                if key not in lookup:
                    lookup[key] = len(verts)
                    verts.append(v)
                    uvs.append(uv)
                indices.append(lookup[key])
        self.verts = np.array(verts)
        self.index = np.array(indices).reshape(-1,3)
        self.uv = np.clip(np.array(uvs),0,65535)
        self.base = self.basis[self.verts]
        self.deltas = {}
        if material=="Skin":
            # OBJ/UV seam pairs occupy the same position, so count boundaries
            # after welding positions solely for this analysis.
            _,weld=np.unique(np.rint(self.base*100000).astype(np.int32),axis=0,return_inverse=True)
            tri=weld[self.index]
            edges=np.concatenate((tri[:,[0,1]],tri[:,[1,2]],tri[:,[2,0]]))
            edges,count=np.unique(np.sort(edges,axis=1),axis=0,return_counts=True)
            self.rim=np.isin(weld,edges[count==1]) & (self.base[:,2]<1.435)
        if not len(verts) or len(verts) > 65535:
            raise ValueError(f"{material}: invalid vertex count {len(verts)}")

    def pose(self, weights):
        p = self.base.copy()
        for key, weight in weights.items():
            shape = self.keys.get(key)
            if shape is None:
                continue
            if key not in self.deltas:
                self.deltas[key] = coordinates(shape)[self.verts] - self.base
            p += self.deltas[key] * weight
        return p

    def expression(self, keys, amplitude=1):
        delta=np.zeros_like(self.base)
        for key in keys:
            shape=self.keys.get(key)
            if shape is not None:
                delta+=coordinates(shape)[self.verts]-self.base
        xyz=np.column_stack((-delta[:,1],delta[:,0],delta[:,2]))*amplitude
        changed=np.flatnonzero(np.max(np.abs(xyz),axis=1)>.000007)
        return {"at":encoded(changed,"<u2"),"xyz":encoded(np.rint(xyz[changed]*100000),"<i2")}

    def native_mesh(self, coll, name, xyz, material, atlas, region, tint):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(xyz.tolist(), [], self.index.tolist())
        mesh.materials.append(material)
        layer = mesh.uv_layers.new(name="Portrait UV")
        uvs = self.uv[self.index.flatten()].astype(np.float32)/65535
        x,y,w,h=atlas["regions"][region]
        uvs[:,0]=(x+.5+uvs[:,0]*(w-1))/atlas["size"][0]
        uvs[:,1]=1-(y+.5+uvs[:,1]*(h-1))/atlas["size"][1]
        layer.data.foreach_set("uv", uvs.flatten())
        colors=mesh.color_attributes.new(name="Tint",type="FLOAT_COLOR",domain="POINT")
        colors.data.foreach_set("color",np.tile([*tint,1],(len(xyz),1)).astype(np.float32).flatten())
        mesh.polygons.foreach_set("use_smooth",np.ones(len(mesh.polygons),dtype=bool))
        obj = bpy.data.objects.new(name,mesh)
        coll.objects.link(obj)
        return obj


def fit_neck_and_expression(surface, xyz, profile, width, head_height):
    base=surface.base
    # The source neck joins a full torso. Roll the cut edge into the existing
    # animated collar without touching the chin on the front of the head.
    direction=xyz[:,:2].copy()
    direction[:,0]+=.009
    direction/=np.maximum(np.linalg.norm(direction,axis=1)[:,None],.0001)
    throat=np.clip((1.444-base[:,2])/.043,0,1)
    target=direction*np.column_stack((.041+.015*throat,.043+.017*throat))*width
    t=np.clip((1.443-base[:,2])/.031,0,1)
    t=t*t*(3-2*t)
    t[base[:,1]<-.118]=0
    t[surface.rim]=1
    xyz[:,:2]+=t[:,None]*(target-xyz[:,:2])
    xyz[:,2]-=t*throat*.23*head_height
    xyz[surface.rim,2]=-.35*head_height
    # A resting expression with softly raised lip corners. The mask is in
    # landmark space, so it follows the actual mouth of every morphed head.
    x,y,z=base.T
    corner=np.exp(-(((np.abs(x)-.025)/.014)**2+((z-1.482)/.010)**2+((y+.140)/.022)**2))
    cheek=np.exp(-(((np.abs(x)-.045)/.022)**2+((z-1.508)/.019)**2+((y+.117)/.026)**2))
    young=profile in ("Child","Schoolkid")
    xyz[:,2]+=width*((.0047 if young else .0030)*corner+.0013*cheek)
    if young:
        xyz[:,1]+=np.sign(x)*width*.0028*cheek
        xyz[:,0]+=width*.002*cheek


def sweep_fringe(xyz, head_height):
    # Tuck the long, forward lock toward the temple to clear the near eye.
    h=xyz[:,2]/head_height
    front=np.clip((xyz[:,0]/head_height-.01)/.23,0,1)
    side=np.exp(-((xyz[:,1]/head_height+.10)/.24)**2)
    low=np.clip((.86-h)/.29,0,1)
    weight=front*side*low
    xyz[:,1]-=.23*head_height*weight
    xyz[:,2]+=.16*head_height*weight


def dress_short_hair(xyz, height, style, look):
    """Comb the front from the part towards the temple, retaining the original textured hair cards."""
    x,y,z = (xyz/height).T.copy()
    front = np.clip((x-.025)/.19,0,1)
    if style == "Hair_short02":
        fringe = front*np.exp(-((z-.73)/.17)**2)
        side = np.clip(y/.32,-1,1)
        xyz[:,2] += height*fringe*(.023+.085*side)
        xyz[:,1] += height*.057*fringe*(1-side**2)
        # A clipped temple follows the ear instead of sticking out sideways.
        xyz[:,1] *= 1-.085*np.exp(-((z-.62)/.12)**2)
        if look["profile"] in ("Child","Schoolkid"):
            upper = np.clip((z-.58)/.24,0,1)
            xyz[:,1] *= 1-.062*upper
            xyz[:,0] *= 1-.038*upper
    else:
        # A swept-back cut lifts at the part, with a rounder outline at the nape.
        swept = front*np.exp(-((z-.83)/.18)**2)
        xyz[:,0] += height*(.033*swept + (.032 if look["profile"]=="Elder" else .02)*np.minimum(x,0))
        xyz[:,2] += height*.048*swept*np.exp(-((y+.08)/.19)**2)
        if look["silhouette"]=="female":
            # A softly tapered pixie. Length follows one temple and sweeps away from the opposite eye.
            side = np.exp(-((y-.17)/.17)**2)
            ends = np.clip((.97-z)/.20,0,1)
            xyz[:,2] -= height*.19*swept*side*ends
            xyz[:,1] += height*.065*swept*side*ends
            xyz[:,0] += height*.085*swept*side*ends


def seat_brows(xyz, face_tree, height):
    # Fine brow fibres sit on a nearly flush card. Fit it to the actual posed forehead to avoid
    # disappearing centre sections and floating tails when the forehead is changed by a family sculpt.
    for point in xyz:
        surface = face_tree.ray_cast((height,point[1],point[2]),(-1,0,0))[0]
        if surface is not None:
            point[0] = surface.x + .0035*height


def atlas_material():
    material=bpy.data.materials.new("Civilian · shared portrait atlas")
    material.use_nodes=True
    tree=material.node_tree
    shader=tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value=.8
    texture=tree.nodes.new("ShaderNodeTexImage")
    texture.image=bpy.data.images.load(str(OUT/"people-face-atlas.webp"))
    texture.image.pack()
    tint=tree.nodes.new("ShaderNodeVertexColor")
    tint.layer_name="Tint"
    multiply=tree.nodes.new("ShaderNodeMixRGB")
    multiply.blend_type="MULTIPLY"
    multiply.inputs[0].default_value=1
    tree.links.new(texture.outputs["Color"],multiply.inputs[1])
    tree.links.new(tint.outputs["Color"],multiply.inputs[2])
    tree.links.new(multiply.outputs[0],shader.inputs["Base Color"])
    tree.links.new(texture.outputs["Alpha"],shader.inputs["Alpha"])
    return material


def swatch(hex_color):
    rgb=np.array([int(hex_color[i:i+2],16)/255 for i in (0,2,4)])
    return np.where(rgb>.04045,((rgb+.055)/1.055)**2.4,rgb/12.92)


def write_output(src, destination):
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Run in a separate factory-startup Blender process.")
    for filename, digest in FILES.items():
        path = src / filename
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Unexpected source revision for {filename}")
        bpy.ops.import_scene.gltf(filepath=str(path))
    sources = list(bpy.data.objects)
    surfaces = {mat:Surface(bpy.data.objects[obj],mat) for mat,obj in PARTS.items()}
    atlas=json.loads((OUT/"people-face-atlas.json").read_text(encoding="utf-8"))
    material=atlas_material()
    library = {"features":FEATURES,"surfaces":{key:{"index":encoded(s.index,"<u2"),"uv":encoded(s.uv,"<u2"),
                         "expressions":[s.expression(("blink_left","blink_right"),1+LID_OPENING),s.expression(("look_left",))],
                         "traits":[[s.expression(("face_"+feature+"_"+direction,)) for direction in ("decr","incr")]
                                   for feature in FEATURES]} for key,s in surfaces.items()},
               "families":{},"scales":{}, "wardrobeHair":{}}
    kit=json.loads((OUT/"people-ru-v2.mesh.json").read_text(encoding="utf-8"))["meta"]
    scene=bpy.context.scene
    scene.name="Civilian portrait studies"
    for outfit,look in kit["outfits"].items():
        default_hair = HAIR.get(outfit,"Hair_bob02" if look.get("headwear")=="bob" else "Hair_short04")
        library["wardrobeHair"][outfit]=default_hair
        name=look["profile"]+"/"+look["silhouette"]
        if name in library["families"]:
            continue
        i=len(library["families"])
        weights = portrait_weights(look)
        positions = {key:surface.pose(weights) for key,surface in surfaces.items()}
        skin = positions["Skin"]
        zmin,zmax=skin[:,2].min(),skin[:,2].max()
        cy=(skin[:,1].min()+skin[:,1].max())*.5
        profile=kit["profiles"][look["profile"]]
        head_height=profile["lengths"]["head"]
        # Wardrobe-independent face scale. The browser fits only the hair crown
        # and upper scalp to the chosen hat, keeping the facial landmarks fixed.
        scale=(head_height+.015)/(zmax-zmin)
        library["scales"][name]=float(scale)
        coll=bpy.data.collections.new(name)
        scene.collection.children.link(coll)
        portrait={}
        iris=positions["Iris"]
        eye_center=(np.abs(iris[:,0]).mean()*scale/head_height,
                    ((iris[:,2].mean()-zmin)*scale-.015)/head_height)
        for key,source in positions.items():
            xyz=np.column_stack(((cy-source[:,1])*scale,source[:,0]*scale,(source[:,2]-zmin)*scale-.015))
            sculpt_portrait(xyz,look,head_height,eye_center)
            if key=="Skin":
                fit_neck_and_expression(surfaces[key],xyz,look["profile"],profile["width"],head_height)
                face_tree = BVHTree.FromPolygons(xyz.tolist(),surfaces[key].index.tolist(),all_triangles=True)
            elif key=="Eyebrow":
                seat_brows(xyz,face_tree,head_height)
            elif key in ("Hair_bob01","Hair_bob02"):
                sweep_fringe(xyz,head_height)
            elif key in ("Hair_short02","Hair_short04"):
                dress_short_hair(xyz,head_height,key,look)
            elif key=="Hair_ponytail01":
                # The gathered tail rests beside the nape, visibly distinct from a short haircut in three-quarter view.
                x,y,z = (xyz/head_height).T.copy()
                tail = np.clip((-x-.24)/.17,0,1)*np.clip((.83-z)/.27,0,1)
                xyz[:,1] += head_height*.185*tail
                xyz[:,2] -= head_height*.055*tail
            vals=np.rint(xyz*100000)
            if abs(vals).max()>32767:
                raise ValueError(f"{name}/{key} outside portrait encoding")
            portrait[key]=encoded(vals,"<i2")
            region=key
            if key=="Skin" and look["profile"]=="Elder":
                region="SkinElderMale" if look["silhouette"]=="male" else "SkinElderFemale"
            palette=kit["models"][outfit]["paletteSRGB"]
            skin_color,hair_color=swatch(palette[0]),swatch(palette[1])
            tint=skin_color if key=="Skin" else hair_color if key.startswith("Hair") else np.ones(3)
            if key=="Eyebrow":
                tint=.82*hair_color+.18*skin_color
            if key=="Eyelash":
                tint=.58*hair_color+.42*skin_color
            tint=tint*atlas["materials"][region].get("tint",{}).get("gain",1)
            obj=surfaces[key].native_mesh(coll,name+" "+key,xyz,material,atlas,region,tint)
            if key.startswith("Hair") and key!=default_hair:
                obj.hide_viewport=True
                obj.hide_render=True
            if key=="Skin":
                obj.shape_key_add(name="Basis")
                for feature in FEATURES:
                    for direction in ("decr","incr"):
                        shape_name="face_"+feature+"_"+direction
                        shape=obj.shape_key_add(name=shape_name)
                        delta=surfaces[key].pose({shape_name:1})-surfaces[key].base
                        local=np.column_stack((-delta[:,1],delta[:,0],delta[:,2]))
                        shape.data.foreach_set("co",(xyz+local*scale).astype(np.float32).flatten())
            obj.location=(0,(i%5-2)*.34,(i//5)*.32)
        library["families"][name]=portrait
    for obj in sources:
        bpy.data.objects.remove(obj,do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=="VIEW_3D":
                view=area.spaces.active
                view.shading.type='MATERIAL'
                view.overlay.show_overlays=False
                view.clip_start=.001
                view.region_3d.view_distance=2.7
                view.region_3d.view_location=(0,0,.53)
                view.region_3d.view_rotation=Vector((1,-.10,.08)).to_track_quat('Z','Y')
    destination.mkdir(parents=True,exist_ok=True)
    (destination/"people-face-close.json").write_text(json.dumps(library,separators=(",",":"))+"\n",encoding="utf-8")
    bpy.context.preferences.filepaths.file_preview_type='NONE'
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(destination/"people-face-close.blend"),compress=True)
    print("Baked",len(library["families"]),"portrait families", {k:len(v.index) for k,v in surfaces.items()}, flush=True)


if __name__=="__main__":
    args=sys.argv[sys.argv.index("--")+1:]
    write_output(Path(args[0]),Path(args[1]) if len(args)>1 else OUT)
