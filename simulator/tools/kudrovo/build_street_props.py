"""Run with Blender in background from the simulator root; output goes to staging."""
import bpy
import json
from pathlib import Path
from mathutils import Vector

stage = Path.cwd() / 'pioneer-models-staging' / 'kudrovo-street-v1'
stage.mkdir(parents=True, exist_ok=True)
palette = {'steel': (.24,.27,.28), 'lens': (.80,.76,.55), 'case': (.065,.080,.082),
           'amber': (.52,.31,.09), 'green': (.12,.35,.25), 'brick': (.38,.21,.17)}
bpy.ops.wm.read_factory_settings(use_empty=True)
materials = {}
for name, color in palette.items():
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*color, 1)
    materials[name] = material
assets = {}
def rod(a, b, radius, material):
    axis = Vector(b)-Vector(a)
    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=radius, depth=axis.length,
        location=(Vector(a)+Vector(b))/2)
    obj = bpy.context.object
    obj.rotation_euler = axis.to_track_quat('Z','Y').to_euler()
    obj.data.materials.append(materials[material])
def box(pos, dims, material):
    bpy.ops.mesh.primitive_cube_add(size=1,location=pos)
    obj=bpy.context.object
    obj.scale=dims
    obj.data.materials.append(materials[material])
def collect(name):
    parts=[]
    objects=[o for o in bpy.context.scene.objects if o.type=='MESH' and not o.get('exported')]
    for obj in objects:
        obj['exported']=True
        obj.name=name+'.'+obj.data.materials[0].name
        mesh=obj.data
        mesh.calc_loop_triangles()
        pos=[]; norm=[]; idx=[]
        mat=obj.matrix_world
        nmat=mat.to_3x3().inverted().transposed()
        for tri in mesh.loop_triangles:
            n=(nmat@tri.normal).normalized()
            for j in tri.vertices:
                v=mat@mesh.vertices[j].co
                idx.append(len(pos)//3);pos.extend(round(a,4) for a in v);norm.extend(round(a,4) for a in n)
        parts.append({'material':obj.data.materials[0].name,'position':pos,'normal':norm,'index':idx})
    assets[name]=parts
    collection=bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(collection)
    for obj in objects:
        for c in list(obj.users_collection): c.objects.unlink(obj)
        collection.objects.link(obj)
rod((0,0,0),(0,0,7),.105,'steel')
for side in [-1,1]:
    rod((0,0,6.4),(side*1.6,0,7.2),.066,'steel')
    box((side*1.65,0,7.18),(.72,.35,.14),'lens')
bpy.context.view_layer.update();collect('DoubleLamp')
rod((0,0,0),(0,0,4.8),.115,'steel')
rod((0,0,4.7),(2.6,0,4.7),.09,'steel')
box((2.25,0,4.05),(.38,.31,1.04),'case')
for i,m in enumerate(['green','amber','brick']):
    rod((2.25,-.16,3.73+i*.31),(2.25,-.22,3.73+i*.31),.115,m)
bpy.context.view_layer.update();collect('TrafficLight')
for x in [-.7,0,.7]:
    rod((x,-.32,0),(x,-.32,.74),.045,'steel')
    rod((x,-.32,.74),(x,.32,.74),.045,'steel')
    rod((x,.32,.74),(x,.32,0),.045,'steel')
bpy.context.view_layer.update();collect('BikeRack')
rod((0,0,0),(0,0,.7),.095,'steel')
bpy.context.view_layer.update();collect('Bollard')
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(stage/'kudrovo-street-v1.blend'))
data={'materials':{k:{'color':v} for k,v in palette.items()},'assets':assets}
(stage/'kudrovo-street-v1.mesh.json').write_text(json.dumps(data,separators=(',',':')),'utf8')
