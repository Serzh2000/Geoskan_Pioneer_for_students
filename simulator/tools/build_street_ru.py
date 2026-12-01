"""Build the street kit in Blender: blender -b --factory-startup -P tools/build_street_ru.py

Optional arguments after --: --out DIRECTORY, --no-views.
JSON positions are asset-relative. Moving parts share a mesh name across material
batches; subtract meta.pivots[name].position before attaching to a moving node.
"""
import argparse
import json
import math
import struct
import sys
from collections import defaultdict
from pathlib import Path

import bpy
from mathutils import Vector

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
from build_town_ru import Geometry, box, material, rect, rod, scale_person, turned

NAME = "street-ru-v1"
STAGING = TOOLS.parent / "pioneer-models-staging"
OLD = TOOLS.parent / "public/assets/models/props"
# Length, width, height, tyre radius, rear and front axles, triangle limit.
SPECS = {
    "Hatchback": (4.2, 1.75, 1.45, .31, -1.28, 1.30, 900),
    "Sedan": (4.7, 1.8, 1.45, .325, -1.40, 1.41, 900),
    "Suv": (4.6, 1.9, 1.75, .39, -1.37, 1.36, 900),
    "Van": (5., 1.9, 2.1, .35, -1.43, 1.52, 1200),
    "Truck": (7.2, 2.4, 3.1, .46, -1.99, 2.22, 1200),
    "Bus": (10.5, 2.5, 3.1, .465, -2.93, 2.86, 1500),
}
# Height of shoulder, then rear/front x stations at sill and at roof.
CABINS = {
    "Hatchback": (.84, -1.98, 1.02, -1.48, .38),
    "Sedan": (.84, -1.59, 1.17, -.81, .41),
    "Suv": (1.02, -2.17, 1.06, -1.98, .66),
    "Van": (1.05, -2.43, 1.97, -2.35, 1.17),
    "Truck": (1.32, 1.09, 3.50, 1.08, 3.14),
    "Bus": (1.12, -5.19, 5.19, -5.14, 5.09),
}
PALETTE = {
    "body": ((.83,.83,.83), .37,.18), "glass": ((.048,.103,.134),.19,.22),
    "trim": ((.028,.036,.039),.62,.12), "tyre": ((.017,.019,.021),.91,0),
    "rim": ((.43,.47,.47),.39,.57), "plate": ((.92,.92,.90),.55,.04),
    "lights_front": ((1,.84,.59),.28,0), "lights_rear": ((.72,.018,.012),.3,0),
    "route_led": ((1,.38,.035),.36,0), "sign_blue": ((.012,.084,.47),.52,.05),
    "sign_white": ((.96,.97,.96),.53,.03), "ink": ((.008,.01,.012),.72,0),
    "galvanized": ((.37,.42,.43),.53,.56), "enamel": ((.043,.19,.206),.49,.29),
    "concrete": ((.36,.37,.345),.95,0), "bench_wood": ((.46,.223,.091),.79,0),
    "glass_clear": ((.48,.78,.81),.18,.04), "net": ((.61,.65,.62),.91,0),
    "soil": ((.103,.054,.029),.99,0), "leaf": ((.092,.245,.075),.86,0),
}
GLOW = {"lights_front":1.25, "lights_rear":.8, "route_led":1.1}


def quad(g, key, corners, u0=0, u1=1, v0=0, v1=1, lift=0):
    """Inset a panel in a four-corner surface, preserving its rake and normal."""
    a,b,c,d = map(Vector,corners)
    n = (b-a).cross(d-a).normalized()*lift
    g.face(key,[a.lerp(b,u).lerp(d.lerp(c,u),v)+n
                for u,v in ((u0,v0),(u1,v0),(u1,v1),(u0,v1))])


def end_detail(g, key, x, y0, y1, z0, z1):
    corners = [(x,y0,z0),(x,y1,z0),(x,y1,z1),(x,y0,z1)]
    g.face(key,corners if x>0 else corners[::-1])


def wheel(side, radius, half):
    g = Geometry()
    n = 12
    def ring(r, offset):
        return [(r*math.cos(-side*i*math.tau/n),side*offset,
                 r*math.sin(-side*i*math.tau/n)) for i in range(n)]
    rings = [ring(radius,-half),ring(radius,half*.68),ring(radius*.59,half-.0005)]
    g.loft("tyre",rings,top=False)
    g.face("rim",rings[-1])
    # Recesses on the stamped wheel disc are visible when it rolls.
    for i in range(6):
        a = i*math.tau/6
        points = []
        for t,r in ((-.20,.34),(.20,.34),(.14,.46),(-.14,.46)):
            points.append((radius*r*math.cos(a+t),side*half,
                           radius*r*math.sin(a+t)))
        g.face("trim",points if side==1 else points[::-1])
    return g


def chassis(g, kind, length, width, radius, rear, front, belt):
    end = length/2-.018
    bottom = {"Suv":.33,"Truck":.51,"Bus":.34}.get(kind,.23)
    arch = radius+.045
    stations = [(-end,bottom),(-end+.14,bottom),(end-.14,bottom),(end,bottom)]
    for axle in (rear,front):
        stations.extend([(axle-arch-.018,bottom),(axle+arch+.018,bottom)])
        for i in range(7):
            a = math.pi*i/6
            stations.append((axle+arch*math.cos(a),radius+arch*math.sin(a)))
    rings = []
    for x,low in sorted(stations):
        corner = max(0,1-(end-abs(x))/.14)
        w = width/2-.028-.087*corner
        if kind == "Truck" and x<.9:
            w = width/2-.38-.08*corner
        shoulder = belt
        if kind in ("Sedan","Hatchback","Suv","Van") and x>0:
            shoulder -= .10*max(0,(x-CABINS[kind][2])/(end-CABINS[kind][2]))
        shoulder -= .042*corner
        rings.append([(x,-w+.045,low),(x,w-.045,low),(x,w,low+.035),
                      (x,w,shoulder-.045),(x,w-.062,shoulder),
                      (x,-w+.062,shoulder),(x,-w,shoulder-.045),(x,-w,low+.035)])
    if kind=="Truck":
        for a,b in zip(rings,rings[1:]):
            g.loft("trim" if b[0][0]<1.08 else "body",[a,b],bottom=False,top=False)
        g.face("trim",rings[0][::-1])
        g.face("body",rings[-1])
    else:
        g.loft("body",rings)
    for s in (-1,1):
        x = s*(length/2-.045)
        box(g,"trim",x,0,bottom+.008,bottom+.116,.09,width*.86)
        plane = s*(end+.005)
        end_detail(g,"trim",plane+.002*s,-.244,.244,bottom+.140,bottom+.276)
        end_detail(g,"plate",plane+.004*s,-.23,.23,bottom+.152,bottom+.265)
        for y in (-1,1):
            centre = y*width*.327
            spread = width*(.093 if s>0 else .066)
            z = belt-(.28 if s>0 else .20)
            end_detail(g,"lights_front" if s>0 else "lights_rear",plane,
                       centre-spread,centre+spread,z,z+.106)
        if s>0:
            end_detail(g,"trim",plane,-width*.207,width*.207,belt-.28,belt-.165)
            if kind=="Suv":
                for y in (-.24,-.08,.08,.24):
                    end_detail(g,"rim",plane+.002,y,y+.017,belt-.268,belt-.177)
            else:
                for z in (belt-.25,belt-.20):
                    end_detail(g,"rim",plane+.002,-width*.19,width*.19,z,z+.011)


def cabin(g,kind,width,height):
    belt,r0,f0,r1,f1 = CABINS[kind]
    h = 2.64 if kind=="Truck" else height
    w = width/2-.099
    roofw = w-(.033 if kind in ("Bus","Van","Truck") else .117)
    bottom = [(r0,-w,belt-.008),(f0,-w,belt-.008),(f0,w,belt-.008),(r0,w,belt-.008)]
    top = [(r1,-roofw,h-.075),(f1,-roofw,h-.075),(f1,roofw,h-.075),(r1,roofw,h-.075)]
    peak = [(x+(.048 if x==r1 else -.048),y*.954,h) for x,y,z in top]
    g.loft("body",[bottom,top,peak])
    for side in (-1,1):
        i,j = (0,1) if side<0 else (2,3)
        corners = [bottom[i],bottom[j],top[j],top[i]]
        panes = {"Hatchback":[(.045,.45),(.48,.96)],"Sedan":[(.05,.44),(.47,.96)],
                 "Suv":[(.035,.25),(.28,.56),(.59,.96)],
                 "Van":[(.70,.975)],"Truck":[(.085,.94)]}.get(kind,[])
        if kind=="Bus":
            panes = [(k/8+.012,(k+1)/8-.01) for k in range(8)]
        for u,v in panes:
            if side>0:
                u,v = 1-v,1-u
            if kind=="Bus" and side<0 and any(a<u<b for a,b in ((.49,.62),(.86,1))):
                continue
            quad(g,"trim",corners,u,v,.042,.947,.002)
            quad(g,"glass",corners,u+.009,v-.009,.083,.90,.006)
        if kind=="Van":
            u,v = (.04,.66) if side<0 else (.34,.96)
            quad(g,"galvanized",corners,u,v,.16,.84,.002)
            quad(g,"body",corners,u+.008,v-.008,.18,.819,.005)
    for i,j in ((1,2),(3,0)):
        corners = [bottom[i],bottom[j],top[j],top[i]]
        if i==3 and kind in ("Truck","Van"):
            if kind=="Van":
                quad(g,"trim",corners,.496,.504,0,1,.004)
            continue
        quad(g,"trim",corners,.022,.978,.023,.97,.003)
        quad(g,"glass",corners,.045,.955,.072,.92,.007)
        if kind=="Bus" and i==1:
            quad(g,"trim",corners,.03,.97,.75,.96,.014)
            # Two amber dot-matrix route digits, no lettering or branding.
            for offset,pattern in ((.405,("010","110","010","010","111")),
                                   (.51,("111","001","111","100","111"))):
                for row,bits in enumerate(pattern):
                    for col,bit in enumerate(bits):
                        if bit=="1":
                            u,v = offset+col*.022,.896-row*.023
                            quad(g,"route_led",corners,u,u+.015,v,v+.018,.019)
    if kind=="Bus":
        # The two folding entrances are on the kerb side in the +X forward frame.
        for cx in (.54,4.48):
            x0,x1 = cx-.54,cx+.54
            def door_level(x,z):
                t=max(0,(z-belt)/(h-.075-belt))
                y= -(width/2-.018)+t*(w-roofw)
                return (x,y,z)
            for low,high in ((.34,belt),(belt,2.75)):
                quad(g,"trim",[door_level(x,z) for x,z in
                               ((x0,low),(x1,low),(x1,high),(x0,high))])
            for x in (cx-.268,cx+.268):
                for low,high in ((.49,1.04),(1.21,2.65)):
                    panel=[door_level(u,z) for u,z in
                           ((x-.222,low),(x+.222,low),(x+.222,high),(x-.222,high))]
                    quad(g,"glass",panel,lift=.009)
    return belt


def vehicle(kind):
    length,width,height,r,rear,front,_ = SPECS[kind]
    g = Geometry()
    chassis(g,kind,length,width,r,rear,front,CABINS[kind][0])
    belt = cabin(g,kind,width,height)
    if kind=="Truck":
        # Insulated delivery body: extruded corner rails, latches and split rear doors.
        box(g,"body",-1.27,0,1.33,height,4.48,width-.11)
        for z in (1.35,3.045):
            box(g,"rim",-1.27,0,z,z+.045,4.50,width-.095)
        for x in (-3.49,.95):
            for s in (-1,1):
                box(g,"rim",x,s*(width/2-.054),1.36,3.08,.043,.038)
        for y in (-.72,-.018,.72):
            box(g,"trim",-3.524,y,1.42,3.02,.022,.027)
        for y in (-.72,.72):
            box(g,"rim",-3.547,y,1.73,1.78,.04,.23)
        for s in (-1,1):
            box(g,"trim",rear,s*(width/2-.195),1.01,1.09,1.37,.34)
            box(g,"tyre",rear-.65,s*(width/2-.195),.31,1.03,.035,.32)
        box(g,"rim",-.14,-.90,.56,.98,1.08,.33)
        for x in (-.51,.23):
            box(g,"trim",x,-.90,.55,.99,.052,.35)
    if kind=="Van":
        box(g,"trim",-.52,-(width/2-.025),.82,.854,2.26,.019)
        box(g,"trim",.43,-(width/2-.026),.92,.975,.157,.03)
    if kind=="Suv":
        for s in (-1,1):
            box(g,"trim",-.08,s*(width/2-.068),.285,.35,1.68,.13)
    if kind not in ("Bus","Truck"):
        for s in (-1,1):
            for x in ([.56] if kind=="Van" else [-.66,.42]):
                box(g,"trim",x,s*(width/2-.029),belt-.106,belt-.074,.146,.024)
    # Small mirrors tuck within the specified road envelope. The glass front
    # of the cab is narrower here, leaving room for the stalks and housings.
    _,_,front_sill,_,front_roof=CABINS[kind]
    for s in (-1,1):
        mx=front_sill*.65+front_roof*.35-.13
        mz=belt+(.41 if kind in ("Bus","Truck") else .15)
        box(g,"trim",mx,s*(width/2-.103),mz,mz+.041,.058,.15)
        box(g,"trim",mx+.025,s*(width/2-.060),mz+.025,mz+.133,.17,.117)
        sy=s*(width/2-.059)
        g.face("rim",[(mx-.061,y,z) for y,z in ((sy+.041,mz+.046),(sy-.041,mz+.046),
                                                (sy-.041,mz+.108),(sy+.041,mz+.108))])
        if kind in ("Hatchback","Sedan","Suv","Van"):
            sy=s*(width/2-.026)
            seam=.15 if kind=="Van" else -.11
            corners=[(seam-.008,sy,.31),(seam+.005,sy,.31),
                     (seam+.045,sy,belt-.057),(seam+.031,sy,belt-.057)]
            g.face("trim",corners if s<0 else corners[::-1])
        if kind=="Bus":
            for x in (-4.95,-1.2,1.3,4.94):
                box(g,"route_led",x,s*(width/2-.028),.62,.66,.085,.022)
    half=.118 if kind in ("Bus","Truck","Suv") else .094
    moving = {}
    for axle,x in (("F",front),("R",rear)):
        for letter,s in (("L",1),("R",-1)):
            pos=(x,s*(width/2-half),r)
            moving[f"{kind}_Wheel_{axle}{letter}"]=(wheel(s,r,half),pos,dict(axis=[0,1,0]))
    return g,moving


def sign_board(g, origin, symbol, normal=(0,-1)):
    """0.6 m enamel plate with a clipped rim. All markings are mesh faces."""
    x,y,z = origin
    nx,ny = normal
    def face(key, outline, depth):
        g.face(key,[(x-ny*u+nx*depth,y+nx*u+ny*depth,z+v) for u,v in outline])
    def rounded(half,cut):
        a,b=half,half-cut
        return [(-b,-a),(b,-a),(a,-b),(a,b),(b,a),(-b,a),(-a,b),(-a,-b)]
    def disk(key,u,v,r,depth):
        face(key,[(u+r*math.cos(i*math.tau/14),v+r*math.sin(i*math.tau/14))
                  for i in range(14)],depth)
    outline=rounded(.3,.023)
    face("galvanized",outline[::-1],-.018)
    face("sign_white",outline,.003)
    for a,b in zip(outline,outline[1:]+outline[:1]):
        pts=[(x-ny*u+nx*t,y+nx*u+ny*t,z+v)
             for (u,v),t in ((a,-.018),(b,-.018),(b,.003),(a,.003))]
        g.face("galvanized",pts)
    face("sign_blue",rounded(.282,.016),.004)
    if symbol=="cross":
        face("sign_white",[(-.254,-.207),(.254,-.207),(0,.24)],.005)
        for i in range(5):
            u=-.196+i*.081
            face("ink",[(u-.025,-.184),(u+.023,-.184),(u+.048,-.155),(u+.002,-.155)],.006)
        # A striding figure in profile, including a bent knee and swinging arms.
        outline=[(-.012,.092),(.017,.075),(.051,.016),(.103,-.007),(.091,-.026),
                 (.030,-.006),(.006,.020),(-.002,-.014),(.046,-.063),
                 (.072,-.130),(.044,-.139),(.013,-.08),(-.032,-.048),
                 (-.066,-.10),(-.127,-.136),(-.142,-.114),(-.087,-.074),
                 (-.052,-.011),(-.033,.049),(-.063,.022),(-.077,-.018),
                 (-.099,-.010),(-.085,.043),(-.044,.081)]
        face("ink",outline[::-1],.007)
        disk("ink",.008,.122,.030,.007)
    else:
        face("sign_white",[(-.208,-.079),(.208,-.079),(.208,.054),(.182,.103),
                           (-.168,.103),(-.208,.077)],.006)
        for u in (-.168,-.088,-.008,.072,.148):
            face("sign_blue",[(u,.008),(u+.050,.008),(u+.050,.069),(u,.069)],.007)
        for u in (-.13,.135):
            disk("sign_white",u,-.077,.044,.008)
            disk("sign_blue",u,-.077,.018,.009)


def post_sign(symbol):
    g=Geometry()
    turned(g,"galvanized",0,0,[(0,.046),(.10,.046),(.13,.034),(2.65,.034)],10,bottom=True)
    for z in (2.26,2.52):
        box(g,"galvanized",0,-.031,z,z+.035,.17,.04)
    sign_board(g,(0,-.059,2.4),symbol)
    return g


def shelter():
    g=Geometry()
    box(g,"concrete",0,0,0,.095,3.84,1.93)
    for x in (-1.73,0,1.73):
        for y in ((-.78,.78) if x else (.78,)):
            box(g,"enamel",x,y,.095,2.51,.069,.069)
            box(g,"galvanized",x,y,.095,.16,.13,.13)
    # Clear panes are independent sheets. Small frit marks make the glazing visible.
    for a,b in ((-1.68,-.038),(.038,1.68)):
        pane=[(a,.78,.32),(b,.78,.32),(b,.78,2.42),(a,.78,2.42)]
        quad(g,"glass_clear",pane)
        for j in range(7):
            u=a+.12+j*.23
            box(g,"sign_white",u,.778,1.20,1.226,.083,.005)
    for x in (-1.73,1.73):
        quad(g,"glass_clear",[(x,-.735,.32),(x,.735,.32),(x,.735,2.42),(x,-.735,2.42)])
        box(g,"enamel",x,0,.26,.32,.06,1.60)
    for y in (-.88,.89):
        box(g,"enamel",0,y,2.45,2.54,3.90,.075)
    # Slightly barrelled canopy with a rolled fascia and transverse supports.
    section=[(-1.025,2.52),(-1.025,2.61),(-.52,2.72),(.12,2.76),
             (.67,2.72),(1.03,2.65),(1.03,2.55),(.60,2.62),(.12,2.65),(-.49,2.61)]
    for a,b in zip(section,section[1:]+section[:1]):
        g.face("enamel",[(x,y,z) for (y,z),x in ((a,1.95),(b,1.95),(b,-1.95),(a,-1.95))])
    for x in (-1.95,1.95):
        g.face("galvanized",[(x,y,z) for y,z in (section if x<0 else section[::-1])])
    for x in (-1.04,1.04):
        box(g,"galvanized",x,.40,.095,.54,.08,.37)
        box(g,"galvanized",x,.62,.48,.97,.07,.055)
    for j in range(4):
        box(g,"bench_wood",0,.18+j*.098,.50,.557,2.72,.086)
    for z in (.72,.86):
        box(g,"bench_wood",0,.616,z,z+.111,2.72,.05)
    # Flag mounted at the end of the shelter, face towards the approach.
    box(g,"enamel",1.78,.11,2.54,3.23,.065,.065)
    box(g,"enamel",2.045,.11,3.13,3.20,.54,.06)
    sign_board(g,(2.30,.066,3.15),"bus")
    return g


def goal():
    g=Geometry()
    # The regulation opening is measured between the posts and below the bar.
    for x in (-1.54,1.54):
        box(g,"sign_white",x,0,0,2.08,.08,.08)
        rod(g,"galvanized",(x,.03,2.04),(x,.65,1.94),.022,8)
        rod(g,"galvanized",(x,.65,1.94),(x,1.08,.023),.022,8)
        rod(g,"galvanized",(x,.025,.023),(x,1.08,.023),.022,8)
    box(g,"sign_white",0,0,2,2.08,3.0,.08)
    for y,z in ((.65,1.94),(1.08,.023)):
        rod(g,"galvanized",(-1.54,y,z),(1.54,y,z),.019,8)
    def knot(x,t):
        return (x,1.08-.43*t,.026+1.914*t)
    for i in range(1,20):
        x=-1.54+i*3.08/20
        rod(g,"net",knot(x,0),knot(x,1),.006,4)
        rod(g,"net",knot(x,1),(x,.035,2.035),.006,4)
    for i in range(1,13):
        t=i/13
        rod(g,"net",knot(-1.54,t),knot(1.54,t),.006,4)
        for x in (-1.54,1.54):
            rod(g,"net",(x,.034,.026+2.009*t),knot(x,t),.006,4)
    for j in range(1,5):
        t=j/5
        for x in (-1.54,1.54):
            rod(g,"net",(x,.03+1.05*t,.026),(x,.035+.615*t,2.035-.095*t),.006,4)
        rod(g,"net",(-1.54,.035+.615*t,2.035-.095*t),
            (1.54,.035+.615*t,2.035-.095*t),.006,4)
    return g


def greenhouse():
    frame,glass,garden=Geometry(),Geometry(),Geometry()
    box(frame,"concrete",0,0,0,.18,12.20,5.20)
    box(frame,"concrete",-6.20,0,0,.12,.35,1.5)
    for s in (-1,1):
        y=s*2.50
        box(frame,"concrete",0,y,.18,.51,12.1,.13)
        box(frame,"galvanized",0,y,.49,.55,12.08,.11)
        box(frame,"galvanized",0,y,2.01,2.09,12.08,.10)
        box(frame,"galvanized",0,s*2.62,1.97,2.04,12.20,.14)
        for x in range(-6,7,2):
            box(frame,"galvanized",x,y,.51,2.06,.065,.065)
            rod(frame,"galvanized",(x,y,2.05),(x,0,3.53),.045,4)
        for a in range(-6,6,2):
            b=a+2
            quad(glass,"glass_clear",[(a,y,.53),(b,y,.53),(b,y,2.05),(a,y,2.05)])
            quad(glass,"glass_clear",[(a,y,2.05),(b,y,2.05),(b,0,3.52),(a,0,3.52)])
    box(frame,"galvanized",0,0,3.48,3.58,12.12,.12)
    for x in (-6,6):
        for a,b in ((-2.5,-.56),(-.56,.56),(.56,2.5)):
            quad(glass,"glass_clear",[(x,a,.20),(x,b,.20),(x,b,2.05),(x,a,2.05)])
            box(frame,"galvanized",x,a,.18,2.05,.066,.062)
        box(frame,"galvanized",x,0,2.01,2.09,.074,5.08)
        glass.face("glass_clear",[(x,-2.5,2.05),(x,2.5,2.05),(x,0,3.52)])
    box(frame,"trim",-6.047,.39,1.04,1.085,.065,.16)
    for y in (-1.66,0,1.66):
        box(garden,"soil",0,y,.18,.39,10.86,.97)
        for s in (-1,1):
            box(garden,"bench_wood",0,y+s*.50,.18,.41,10.98,.055)
        for j in range(22):
            x=-5.13+j*.49
            for s in (-1,1):
                yy=y+s*.21
                for a in (0,2.1,4.2):
                    dx,dy=.145*math.cos(a),.145*math.sin(a)
                    garden.face("leaf",[(x,yy,.39),(x+dx*.55-dy*.39,yy+dy*.55+dx*.39,.50),
                                        (x+dx,yy+dy,.54),(x+dx*.55+dy*.39,yy+dy*.55-dx*.39,.495)])
    return {"Frame":frame,"Glazing":glass,"Beds":garden}


def islands(part):
    """Recover disconnected solids from a legacy material batch's triangle soup."""
    xyz=list(zip(*[iter(part["position"])]*3))
    faces=[]
    shared=defaultdict(list)
    for ids in zip(*[iter(part["index"])]*3):
        f=tuple(xyz[i] for i in ids)
        for p in f:
            shared[p].append(len(faces))
        faces.append(f)
    remaining=set(range(len(faces)))
    while remaining:
        stack=[min(remaining)]
        remaining.remove(stack[0])
        component=[]
        while stack:
            f=faces[stack.pop()]
            component.append(f)
            for p in f:
                for i in shared[p]:
                    if i in remaining:
                        remaining.remove(i)
                        stack.append(i)
        yield component


def corrected_legacy(bundle,kind):
    g=Geometry()
    supports={}
    for part in bundle["assets"][kind]:
        key=part["material"]
        cfg=bundle["materials"][key]
        PALETTE[key]=(cfg["color"],cfg["roughness"],cfg["metalness"])
        for faces in islands(part):
            lo,hi=zip(*[(min(p[i] for f in faces for p in f),
                         max(p[i] for f in faces for p in f)) for i in range(3)])
            x,y,z=[(a+b)/2 for a,b in zip(lo,hi)]
            dx,dy,dz=0,0,0
            dest=g
            if kind=="ContainerStack" and lo[2]>=2.5899:
                dy=1.35
            if kind=="RepairTruck":
                s=1 if y>0 else -1
                if abs(x+3.5)<.001 and abs(y)>1.55:
                    name="RepairTruck_Outrigger_"+("L" if s>0 else "R")
                    pivot=(-3.5,s*.44,.76)
                    dest,_,_=supports.setdefault(name,(Geometry(),pivot,
                                            dict(workingOffset=[0,s*.76,-.31])))
                    # Move from the original deployed pose to transport, then to node-local.
                    dx,dy,dz=-pivot[0],-s*.76-pivot[1],.31-pivot[2]
                elif abs(z-.60)<.001 and abs(abs(y)-1.25)<.001:
                    dy=-s*.24  # Arch behind wheel.
                elif abs(z-.55)<.001 and abs(abs(y)-1.30)<.001:
                    dy=-s*.25  # Leave the hub proud of the tyre.
                elif max(abs(lo[1]),abs(hi[1]))>1.275:
                    dy=-s*(max(abs(lo[1]),abs(hi[1]))-1.255)
            for f in faces:
                # Set the shell skin just inside the rims of the corner castings.
                # The legacy roof and castings otherwise have coplanar top faces.
                shell=kind=="ContainerStack" and abs(hi[0]-lo[0]-6.06)<.001 and hi[2]-lo[2]>2.58
                dest.face(key,[(a+dx,b+dy,c+dz+(.003 if c<z else -.003)*shell) for a,b,c in f])
    return g,supports


def build_mesh(scene, parent, name, geometry, mats, pos=(0,0,0)):
    mesh=bpy.data.meshes.new(name)
    table,polygons={},[]
    indices=[]
    for slot,(key,faces) in enumerate(geometry.faces.items()):
        mesh.materials.append(mats[key])
        for f in faces:
            polygons.append([table.setdefault(p,len(table)) for p in f])
            indices.append(slot)
    mesh.from_pydata(list(table),[],polygons)
    mesh.polygons.foreach_set("material_index",indices)
    mesh.update()
    ob=bpy.data.objects.new(name,mesh)
    scene.collection.objects.link(ob)
    ob.parent=parent
    ob.location=pos
    return ob


def mesh_parts(ob):
    mesh=ob.data
    mesh.calc_loop_triangles()
    batches={}
    for tri in mesh.loop_triangles:
        key=mesh.materials[tri.material_index].name
        if key not in batches:
            batches[key]=(dict(name=ob.name,material=key,position=[],normal=[],index=[]),{})
        part,seen=batches[key]
        for vertex,loop in zip(tri.vertices,tri.loops):
            p=tuple(round(v,6) for v in mesh.vertices[vertex].co+ob.location)
            n=tuple(round(v,6) for v in mesh.corner_normals[loop].vector)
            if (p,n) not in seen:
                seen[p,n]=len(seen)
                part["position"].extend(p)
                part["normal"].extend(n)
            part["index"].append(seen[p,n])
    return [part for part,seen in batches.values()]


def bounds(parts):
    return [[min(min(p["position"][i::3]) for p in parts) for i in range(3)],
            [max(max(p["position"][i::3]) for p in parts) for i in range(3)]]


def check(bundle,old_bounds):
    stats={}
    for name,parts in bundle["assets"].items():
        lo,hi=bounds(parts)
        dims=[b-a for a,b in zip(lo,hi)]
        count=sum(len(p["index"])//3 for p in parts)
        stats[name]=(lo,hi,dims,count)
        for part in parts:
            xyz=[Vector(p) for p in zip(*[iter(part["position"])]*3)]
            for a,b,c in zip(*[iter(part["index"])]*3):
                assert (xyz[b]-xyz[a]).cross(xyz[c]-xyz[a]).length>1e-9,(name,part["name"])
        if name in SPECS:
            spec=SPECS[name]
            print(name,dims,count,flush=True)
            assert count<=spec[-1],(name,count,spec[-1])
            assert max(abs(a-b) for a,b in zip(dims,spec))<.0001,(name,dims)
            assert max(abs(lo[0]+hi[0]),abs(lo[1]+hi[1]),abs(lo[2]))<.0001
            assert {"body","glass","tyre","rim","plate","trim","lights_front","lights_rear"} <= {p["material"] for p in parts}
        if name in old_bounds:
            for i in range(3):
                if name=="RepairTruck" and i==1:
                    assert dims[i]<=2.55
                else:
                    assert max(abs(b[i]-ref[i]) for b,ref in zip((lo,hi),old_bounds[name]))<.0001,(name,lo,hi)
    pivots=bundle["meta"]["pivots"]
    assert len(pivots)==26
    for key,motion in pivots.items():
        ob=bpy.data.objects[key]
        assert ob.type=="MESH" and ob.parent.name==motion["asset"]
        group=[p for p in bundle["assets"][motion["asset"]] if p["name"]==key]
        assert group and max(abs(a-b) for a,b in zip(ob.location,motion["position"]))<1e-5
        lo,hi=bounds(group)
        if "axis" in motion:
            assert max(abs((a+b)/2-c) for a,b,c in zip(lo,hi,motion["position"]))<.0001
        else:
            assert abs(lo[2]+motion["workingOffset"][2])<1e-5 and abs(hi[2]-lo[2]-.55)<1e-5
    return stats


def report(directory,stats,pivots):
    def vec(values):
        return " × ".join(f"{v:.4f}".rstrip("0").rstrip(".").replace("-","−").replace(".",",") for v in values)
    lines=["# Улица и транспорт","",
           "Единицы — метры. В таблице границы по X, Y, Z даны в локальных координатах ассета.",
           "Начало транспорта на земле, нос направлен в +X. Правая сторона по ходу — −Y.",
           "Стойки знаков стоят в начале координат, лицевая сторона смотрит в −Y.",
           "У ворот начало в центре линии, поле лежит в −Y. Чистый проём 3 × 2 м, профиль рамы 0,08 м.","",
           "| Ассет | bbox min | bbox max | Габарит X × Y × Z, м | Треугольники | Лимит |",
           "|---|---|---|---|---:|---:|"]
    for name,(lo,hi,dims,n) in stats.items():
        limit=SPECS[name][-1] if name in SPECS else "—"
        lines.append(f"| {name} | {vec(lo)} | {vec(hi)} | {vec(dims)} | {n} | {limit} |")
    lines+=["","## Подвижные меши","",
            "В JSON все вершины заданы относительно корня ассета, как в town-ru-v1. "
            "Поле name объединяет материальные части одного меша. При сборке подвижного узла "
            "вычтите meta.pivots[name].position из его вершин и поставьте узел в эту точку. "
            "В .blend и .glb это уже сделано. В GLB действует стандартное преобразование осей glTF.",
            "Правое колесо имеет отрицательный Y. Ось вращения каждого колеса в исходной системе — (0, 1, 0).",
            "Нижняя кромка обоих дорожных знаков находится на высоте 2,10 м. "
            "Цвет body нейтральный. Значения emission в JSON — множители для цвета материала.",
            "","| Опора | Pivot в транспортном положении, м | Сдвиг до рабочего положения ΔX × ΔY × ΔZ, м |",
            "|---|---|---|"]
    for name,p in pivots.items():
        if "workingOffset" in p:
            lines.append(f"| {name} | {vec(p['position'])} | {vec(p['workingOffset'])} |")
    lines+=["","У грузовика сохранены длина и высота v4. В рабочем положении наружная кромка каждой задней опоры "
            "доходит до |Y| = 2 м, подошва касается земли. Верхний контейнер смещён на +1,35 м по Y. "
            "У теплицы каркас, остекление и грядки доступны как отдельные меши.",""]
    (directory/(NAME+"-report.md")).write_text("\n".join(lines),encoding="utf8")


def verify_glb(path,stats,pivots):
    with path.open("rb") as f:
        magic,version,length=struct.unpack("<4sII",f.read(12))
        assert (magic,version,length)==(b"glTF",2,path.stat().st_size)
        size,kind=struct.unpack("<I4s",f.read(8))
        assert kind==b"JSON"
        gltf=json.loads(f.read(size))
    nodes={n["name"]:n for n in gltf["nodes"]}
    for name,(_,_,_,expected) in stats.items():
        count=0
        for index in nodes[name]["children"]:
            mesh=gltf["meshes"][gltf["nodes"][index]["mesh"]]
            count+=sum(gltf["accessors"][p["indices"]]["count"]//3 for p in mesh["primitives"])
        assert count==expected,(name,count,expected)
    for key,p in pivots.items():
        x,y,z=p["position"]
        assert max(abs(a-b) for a,b in zip(nodes[key]["translation"],(x,z,-y)))<.0001
    materials={m["name"]:m for m in gltf["materials"]}
    assert materials["glass_clear"]["alphaMode"]=="BLEND"
    assert all(max(materials[m]["emissiveFactor"])>0 for m in GLOW)


def build(directory):
    directory.mkdir(parents=True,exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene
    scene.name=NAME
    scene.unit_settings.system="METRIC"
    models={}
    pivots={}
    def add(name,g,motion=None):
        models[name]={"Shell":g} if isinstance(g,Geometry) else g
        for key,(geometry,pos,params) in (motion or {}).items():
            models[name][key]=geometry
            pivots[key]=dict(asset=name,position=list(pos),**params)
    for name in SPECS:
        add(name,*vehicle(name))
    add("SignCrosswalk",post_sign("cross"))
    add("SignBusStop",post_sign("bus"))
    add("BusStop",shelter())
    add("FootballGoal",goal())
    legacy={}
    for v,names in ((2,("ContainerStack","Greenhouse","BusStop")),(4,("RepairTruck",))):
        source=json.loads((OLD/f"landscape-kit-v{v}.mesh.json").read_bytes())
        for name in names:
            legacy[name]=bounds(source["assets"][name])
            if name in ("ContainerStack","RepairTruck"):
                add(name,*corrected_legacy(source,name))
            elif name=="Greenhouse":
                add(name,greenhouse())
    used={k for group in models.values() for g in group.values() for k in g.faces}
    mats={}
    configs={}
    for k in sorted(used):
        color,rough,metal=PALETTE[k]
        mat=mats[k]=material(k,color,rough,metal)
        cfg=configs[k]=dict(color=color,roughness=rough,metalness=metal)
        shader=next(n for n in mat.node_tree.nodes if n.type=="BSDF_PRINCIPLED")
        if k in GLOW:
            shader.inputs["Emission Color"].default_value=(*color,1)
            shader.inputs["Emission Strength"].default_value=cfg["emission"]=GLOW[k]
        if k=="glass_clear":
            shader.inputs["Alpha"].default_value=cfg["opacity"]=.19
            mat.diffuse_color=(*color,.19)
            mat.surface_render_method="BLENDED"
    roots,assets={},{}
    for name,group in models.items():
        root=roots[name]=bpy.data.objects.new(name,None)
        scene.collection.objects.link(root)
        root.empty_display_size=.20
        parts=assets[name]=[]
        for key,g in group.items():
            pivot=pivots.get(key,{})
            ob=build_mesh(scene,root,key if pivot else name+"_"+key,g,mats,pivot.get("position",(0,0,0)))
            parts.extend(mesh_parts(ob))
    bundle=dict(version=1,coordinates="metres; Z up; +X vehicle nose; ground at zero",
                assets=assets,materials=configs,meta=dict(pivots=pivots,
                partSpace="asset",vehicleKinds={k.lower():k for k in SPECS}))
    stats=check(bundle,legacy)
    (directory/(NAME+".mesh.json")).write_text(json.dumps(bundle,separators=(",",":")),encoding="utf8")
    glb=directory/(NAME+".glb")
    bpy.ops.export_scene.gltf(filepath=str(glb),export_format="GLB",use_active_scene=True,
                              export_texcoords=False,export_extras=True)
    verify_glb(glb,stats,pivots)
    layout={"Bus":(0,0),"Truck":(0,3.4),"Van":(-3,7),"Suv":(3,7),"Sedan":(-3,10),"Hatchback":(3,10),
            "SignCrosswalk":(-7,-4),"SignBusStop":(-5.8,-4),"BusStop":(-2,-4),"FootballGoal":(4,-4),
            "ContainerStack":(-11,5),"RepairTruck":(12,5),"Greenhouse":(0,16)}
    for name,(x,y) in layout.items():
        roots[name].location=(x,y,0)
    for area in bpy.context.screen.areas:
        if area.type=="VIEW_3D":
            view=area.spaces.active
            view.region_3d.view_location=(0,5,1.2)
            view.region_3d.view_distance=38
            view.region_3d.view_rotation=Vector((-.45,.90,-.72)).to_track_quat("-Z","Y")
            view.shading.color_type="MATERIAL"
            view.overlay.show_overlays=False
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(directory/(NAME+".blend")),compress=True)
    report(directory,stats,pivots)
    return scene,roots


def render_views(scene,roots,directory):
    """Photograph the exported meshes after saving the model-only blend."""
    out=directory/(NAME+"-views")
    out.mkdir(exist_ok=True)
    scene.render.engine="CYCLES"
    scene.cycles.samples=7
    scene.cycles.use_denoising=True
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format="PNG"
    scene.render.image_settings.color_mode="RGB"
    scene.render.film_transparent=False
    def prop(name,data):
        ob=bpy.data.objects.new(name,data)
        scene.collection.objects.link(ob)
        return ob
    sky=bpy.data.worlds.new("Overcast daylight")
    scene.world=sky
    sky.use_nodes=True
    bg=next(n for n in sky.node_tree.nodes if n.type=="BACKGROUND")
    bg.inputs[0].default_value=(.77,.85,1,1)
    bg.inputs[1].default_value=.63
    sunlight=bpy.data.lights.new("Warm sun","SUN")
    sunlight.energy=2.4
    sunlight.angle=math.radians(9)
    sunlight.color=(1,.947,.84)
    prop("Warm sun",sunlight).rotation_euler=Vector((-.45,.55,-1)).to_track_quat("-Z","Y").to_euler()
    floor=Geometry()
    floor.face("asphalt",rect(0,0,-.004,4000,4000))
    build_mesh(scene,None,"Survey ground",floor,{"asphalt":material("asphalt",(.175,.198,.201),.94,0)})
    clothes={"coat":(.55,.19,.063),"boots":(.033,.031,.029),"trousers":(.064,.09,.12),
             "skin":(.63,.37,.225),"hair":(.067,.044,.027)}
    person=prop("Scale figure",None)
    build_mesh(scene,person,"Surveyor",scale_person(),{k:material(k,c,.88,0) for k,c in clothes.items()})
    groups={**roots,"person":person}
    camera=bpy.data.cameras.new("Survey camera")
    cam=prop("Survey camera",camera)
    camera.sensor_fit="HORIZONTAL"
    camera.clip_end=3000
    scene.camera=cam
    def place(layout):
        for name,root in groups.items():
            for child in root.children:
                child.hide_render=name not in layout
            if name in layout:
                x,y,angle=layout[name]
                root.location=(x,y,0)
                root.rotation_euler.z=math.radians(angle)
        bpy.context.view_layer.update()
    def shot(name,eye,aim,size,lens=38,span=None):
        cam.location=eye
        cam.rotation_euler=(Vector(aim)-Vector(eye)).to_track_quat("-Z","Y").to_euler()
        camera.type="ORTHO" if span else "PERSP"
        if span:
            inverse=cam.rotation_euler.to_quaternion().inverted()
            points=[inverse @ ((child.matrix_world @ v.co)-Vector(aim))
                    for root in groups.values() for child in root.children if not child.hide_render
                    for v in child.data.vertices]
            x0,x1=min(p.x for p in points),max(p.x for p in points)
            y0,y1=min(p.y for p in points),max(p.y for p in points)
            camera.ortho_scale=max(span,1.12*(x1-x0),1.12*(y1-y0)*size[0]/size[1])
            cam.location+=cam.rotation_euler.to_quaternion() @ Vector(((x0+x1)/2,(y0+y1)/2,0))
        else:
            camera.lens=lens
        scene.render.resolution_x,scene.render.resolution_y=size
        scene.render.filepath=str(out/(name+".png"))
        bpy.ops.render.render(write_still=True)
    layout={}
    start=0
    for kind,(length,width,*_) in SPECS.items():
        angle=math.radians(26)
        extent=length*math.cos(angle)+width*math.sin(angle)
        layout[kind]=(start+extent/2,0,-26)
        start+=extent+.53
    layout["person"]=(-.30,-1.0,12)
    place(layout)
    shot("vehicles-scale",(start/2,-35,10),(start/2,0,1.12),(3200,530),span=start+2.7)
    for title,names,span in (("passenger-detail",("Hatchback","Sedan","Suv"),16),
                             ("commercial-detail",("Van","Truck","Bus"),25)):
        spacing=[SPECS[k][0]*.87+SPECS[k][1]*.49 for k in names]
        pos=-sum(spacing)/2-.50
        layout={}
        for kind,w in zip(names,spacing):
            layout[kind]=(pos+w/2,0,-29)
            pos+=w+.5
        place(layout)
        shot(title,(0,-24,6.3),(0,0,1.12),(2000,570),span=span+1.5)
    # Identical physical lens and target for near/far readings of each subject.
    for label,layout,aim,az in (
        ("signs",{"SignCrosswalk":(-.65,0,0),"SignBusStop":(.65,0,0)},(0,0,1.45),2),
        ("shelter",{"BusStop":(0,0,0)},(.20,0,1.54),19)):
        place(layout)
        for dist in (5,20):
            dz=1.68-aim[2]
            horizontal=math.sqrt(dist**2-dz**2)
            angle=math.radians(az)
            eye=(aim[0]+math.sin(angle)*horizontal,aim[1]-math.cos(angle)*horizontal,1.68)
            shot(f"{label}-{dist}m",eye,aim,(1100,790),lens=26 if label=="shelter" else 30)
    for name,eye,aim,span in (
        ("FootballGoal",(3.8,-7.9,3.3),(0,.35,1.01),4.4),
        ("ContainerStack",(10,-13,9.1),(0,0,2.39),10.0),
        ("Greenhouse",(-10.4,-13,8),(0,0,1.40),15.3),
        ("RepairTruck",(-7.3,-10.5,5.3),(0,0,1.40),9.5)):
        place({name:(0,0,0)})
        shot(name,eye,aim,(1100,720),span=span)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--out",type=Path,default=STAGING)
    parser.add_argument("--no-views",action="store_true")
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    directory=args.out.resolve()
    scene,roots=build(directory)
    if not args.no_views:
        render_views(scene,roots,directory)
