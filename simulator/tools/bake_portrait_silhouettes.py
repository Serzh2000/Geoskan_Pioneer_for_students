"""Fit the closed silhouette of a street-distance head to the actual posed Blender portrait.

The shared mesh samples the skin, haircut and headwear together. Thin eyelash
cards and disconnected pupils have no separate geometry at street distance.
"""
import base64
import json
import math
from pathlib import Path

import numpy as np
from mathutils.bvhtree import BVHTree


OLD_STYLES = {"Adult_JacketCap":"cap", "Adult_TrenchScarf":"kerchief", "Child_SnowsuitBeanie":"knit",
              "Child_TeeShorts":"short", "Elder_CoatScarf":"kerchief", "Elder_JacketHat":"hat"}


def decode(value, dtype):
    return np.frombuffer(base64.b64decode(value), dtype=dtype).reshape(-1,3)


def layers(kit, library, outfit):
    look = kit["meta"]["outfits"][outfit]
    profile, sex = look["profile"], look["silhouette"]
    height = kit["meta"]["profiles"][profile]["lengths"]["head"]
    style = look.get("headwear") or OLD_STYLES[outfit]
    covered = style not in ("short","bob")
    family = library["families"][profile+"/"+sex]
    hair = library["wardrobeHair"].get(outfit, "Hair_short04")
    if covered and hair.startswith("Hair_bob"):
        hair = "Hair_short04" if style=="kerchief" else "Hair_ponytail01"
    pieces = {}
    for key in ("Skin",hair):
        pieces[key] = decode(family[key],"<i2")*.00001/height
    crown = max(1., *(p[:,2].max() for p in pieces.values()))
    trees = []
    palette = [int(s,16) for s in kit["meta"]["models"][outfit]["paletteSRGB"]]
    for key,points in pieces.items():
        # Match the runtime fit under a cap and the measured height under loose hair.
        upper = points[:,2]>.66
        t = (points[upper,2]-.66)/(crown-.66)
        if covered:
            points[upper,:2] *= (1-.21*t)[:,None]
        points[upper,2] = .66+t*((.84 if covered else 1.)-.66)
        triangles = decode(library["surfaces"][key]["index"],"<u2")
        trees.append((BVHTree.FromPolygons(points.tolist(),triangles.tolist(),all_triangles=True),[palette[int(key!="Skin")]]))
    if covered:
        part = kit["assets"][outfit+"_head"][0]
        xyz = np.asarray(part["position"]).reshape(-1,3)/height
        triangles = np.asarray(part["index"]).reshape(-1,3)
        zone = np.asarray(part["zone"])[triangles[:,0]]
        keep = zone>=2
        if style=="hat":
            z = xyz[triangles,2].mean(axis=1)
            shade = np.asarray(part["color"]).reshape(-1,3)[triangles[:,0],0]
            keep |= (zone==1)&(z>=.74)&(z<=.79)&(shade<.15)
        faces = triangles[keep]
        rgb = np.asarray(part["color"]).reshape(-1,3)[faces[:,0]]
        srgb = np.rint(255*np.where(rgb<.0031308,12.92*rgb,1.055*rgb**(1/2.4)-.055)).clip(0,255).astype(int)
        colors = ((srgb[:,0]<<16)|(srgb[:,1]<<8)|srgb[:,2]).tolist()
        trees.append((BVHTree.FromPolygons(xyz.tolist(),faces.tolist(),all_triangles=True),colors))
    irises = decode(family["Iris"],"<i2")*.00001/height
    eye = irises[irises[:,1]>0].mean(axis=0)
    return trees,height,covered,palette,eye


def radial(trees, angle, z):
    dx,dy = math.cos(angle),math.sin(angle)
    origin = (2*dx,2*dy,z)
    best = None
    for layer,(tree,colors) in enumerate(trees):
        point,_,face,distance = tree.ray_cast(origin,(-dx,-dy,0))
        if point is not None and distance<1.98 and (best is None or distance<best[0]):
            best = (distance,layer,colors[0 if len(colors)==1 else face])
    return best


def outline(trees, angle, covered):
    # Locate the real hairline (or the brim) in each angular section. The lower
    # face can then use its triangles for the nose and chin instead of a black eye sliver.
    found = []
    for z in np.linspace(.22,.96,62):
        sample = radial(trees,angle,z)
        if sample and sample[1]==(2 if covered else 1):
            found.append((z,2-sample[0]))
    if not found:
        return .72,.76
    if covered:
        edge = max((item for item in found if item[0]<=found[0][0]+.23),key=lambda item:item[1])[0]
        return found[0][0],edge
    return found[0][0],found[0][0]


def facial_planes(vertices,faces,colors,trees,palette,eye):
    """Reconstruct the nose profile and the broad shadows that survive at the first street LOD."""
    skin = trees[0][0]
    hull = BVHTree.FromPolygons(vertices,faces,all_triangles=True)
    eye_y,eye_z = eye[1:]
    def point(y,z,depth=0.,on_skin=False):
        tree = skin if on_skin else hull
        location = tree.ray_cast((2,y,z),(-1,0,0))[0]
        if location is None:
            location = hull.ray_cast((2,y,z),(-1,0,0))[0]
        x = location.x if location is not None else .25
        vertices.append((x+depth,y,z))
        return len(vertices)-1
    def tone(scale):
        return sum(round(((palette[0]>>shift)&255)*scale)<<shift for shift in (16,8,0))
    def patches(indices,swatches):
        faces.extend(indices)
        colors.extend(swatches)
    bridge=point(0,eye_z,.003,True)
    left=point(-.052,eye_z-.155,.003)
    right=point(.052,eye_z-.155,.003)
    tip=point(0,eye_z-.164,.005,True)
    base=point(0,eye_z-.203,.006)
    patches([(bridge,left,tip),(bridge,tip,right),(tip,left,base),(tip,base,right)],
            [tone(.985),palette[0],tone(.88),tone(.90)])
    for sign in (-1,1):
        y = sign*eye_y
        inner=point(y-.048,eye_z-.001,.0035)
        upper=point(y,eye_z+.015,.004)
        outer=point(y+.048,eye_z+.001,.0035)
        lower=point(y,eye_z-.008,.004)
        patches([(inner,lower,outer),(inner,outer,upper)],[tone(.76),tone(.71)])
    middle=eye_z-.279
    left=point(-.083,middle+.004,.004)
    right=point(.083,middle+.004,.004)
    top=point(0,middle+.005,.004)
    bottom=point(0,middle-.008,.004)
    patches([(left,bottom,right),(left,right,top)],[tone(.85),tone(.82)])


def bake_level(trees,height,covered,palette,eye_landmark,level):
    sides = (7 if covered else 8) if level==0 else (5 if covered else 6)
    stride = 2*math.pi/sides
    rings = []
    for j in range(sides):
        a = j*stride
        hairline,brim = outline(trees,a,covered)
        # A long side lock can reach the jaw, while the front edge leaves the brow clear.
        edge = min(.91,max(.28,hairline))
        jaw = min(.16,edge*.35)
        nose = jaw+(edge-jaw)*.45
        eye = jaw+(edge-jaw)*.73
        if covered:
            levels = [-.25,jaw,nose,max(nose+.018,edge-.025),max(edge,brim),brim+.46*(1-brim),.973]
            if level: levels = [levels[i] for i in (0,1,3,4,6)]
        else:
            levels = [-.25,jaw,nose,eye,edge,.885+.08*edge]
            if level: levels = [levels[i] for i in (0,1,4,5)]
        column = []
        for z in levels:
            hit = radial(trees,a,z)
            if not hit:
                # At an eye opening or just over a cap edge the adjacent horizontal section continues the contour.
                hit = next((h for dz in (-.012,.012,-.03,.03,-.065,.065) if (h:=radial(trees,a,z+dz))),None)
            radius = 2-hit[0] if hit else (.17 if z<.1 else .27)
            column.append((radius*math.cos(a),radius*math.sin(a),z))
        rings.append(column)
    rows = len(rings[0])
    vertices = [rings[j][r] for r in range(rows) for j in range(sides)]
    top = len(vertices)
    vertices.append((0,0,1.))
    faces,colors = [],[]
    for r in range(rows):
        for j in range(sides):
            a,b = r*sides+j,r*sides+(j+1)%sides
            quad = [(a,b,top)] if r==rows-1 else [(a,b,b+sides),(a,b+sides,a+sides)]
            z = np.mean([vertices[i][2] for i in {i for face in quad for i in face}])
            sample = radial(trees,(j+.5)*stride,z)
            # A patch spans both triangles of its quad, preserving the hairline during filtering.
            if not covered and r>=rows-2: color=palette[1]
            elif not covered and r<rows-2: color=palette[0]
            else: color=sample[2] if sample else palette[0]
            faces.extend(quad)
            colors.extend([color]*len(quad))
    if not level:
        facial_planes(vertices,faces,colors,trees,palette,eye_landmark)
    return {"xyz":np.rint(np.asarray(vertices)*height*1000).astype(int).flatten().tolist(),
            "index":np.asarray(faces).flatten().tolist(),"color":colors}


def portrait_heads(kit, directory):
    library = json.loads((Path(directory)/"people-face-close.json").read_text("utf-8"))
    result = {}
    for outfit in kit["meta"]["outfits"]:
        arguments = layers(kit,library,outfit)
        result[outfit+"_head"] = [bake_level(*arguments,i) for i in range(2)]
    return result
