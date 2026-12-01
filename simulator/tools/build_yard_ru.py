"""From simulator/: blender -b --factory-startup --python-exit-code 1 -P tools/build_yard_ru.py
Optional arguments after -- are --out DIRECTORY and --skip-photos.
"""
import argparse
import base64
import json
import math
import struct
import sys
import tempfile
import zlib
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_town_ru import Geometry, box, circle, facade, material, panel, rect, rod, scale_person
from build_housing_ru import mesh_parts
from build_civic_ru import bounds, front, mesh_object, prism, stroke

NAME = "yard-ru-v1"
OUT = Path(__file__).resolve().parents[1] / "pioneer-models-staging"
PI = math.pi
# Scene-linear colours. Related greens distinguish painted timber, profiled steel and enamel.
COLORS = {
    "wall": (.48,.40,.31), "trim": (.75,.72,.59), "roof": (.115,.135,.139),
    "metal": (.14,.18,.18), "zinc": (.44,.51,.50), "iron": (.054,.070,.066),
    "wood": (.34,.177,.078), "board": (.43,.303,.176), "weathered": (.275,.25,.195),
    "endgrain": (.63,.405,.207), "bark": (.18,.102,.060), "panel": (.107,.234,.166),
    "gate": (.19,.29,.302), "paint": (.226,.401,.316), "paint_light": (.305,.463,.369),
    "glass_clear": (.65,.84,.83), "net": (.42,.47,.45), "lamp_glow": (1,.83,.54),
    "blue": (.070,.28,.40), "red": (.59,.145,.090), "ochre": (.88,.52,.115),
    "sand": (.69,.50,.275), "plinth": (.31,.32,.295), "slate": (.30,.34,.33),
    "window": (.063,.165,.18), "paper": (.83,.775,.62), "sign": (.95,.65,.066),
}


class Model(Geometry):
    def __init__(self):
        super().__init__()
        self.collision = []

    def solid(self, l, f, z, r, b, h):
        self.collision.append([round(v,5) for v in (l,f,z,r,b,h)])


def block(g, key, l, r, f, b, z, h, hit=False):
    box(g,key,(l+r)/2,(f+b)/2,z,h,r-l,b-f)
    if hit:
        g.solid(l,f,z,r,b,h)


def tube(g,key,a,b,r,n=8,steps=0):
    rod(g,key,a,b,r,n)
    if steps:
        # Segment AABBs follow the diagonal and leave the space underneath open.
        a,b=Vector(a),Vector(b)
        direction=(b-a).normalized()
        margin=[r*math.sqrt(max(0,1-t*t)) for t in direction]
        for i in range(steps):
            u,v=a.lerp(b,i/steps),a.lerp(b,(i+1)/steps)
            lo=[min(u[j],v[j])-margin[j] for j in range(3)]
            hi=[max(u[j],v[j])+margin[j] for j in range(3)]
            g.solid(*lo,*hi)


def face_rect(g,key,p,l,r,z,h,offset=.004):
    panel(g,key,p,[(l,z),(r,z),(r,h),(l,h)],offset)


def window(g,p,x,z,w,h):
    face_rect(g,"trim",p,x-w/2,x+w/2,z,z+h,.012)
    face_rect(g,"window",p,x-w/2+.046,x+w/2-.046,z+.046,z+h-.046,.014)
    face_rect(g,"trim",p,x-.016,x+.016,z+.045,z+h-.045,.016)


FENCES={"FencePicket":1.2,"FenceProfile":1.8,"FenceMesh":1.5}
POST=.08


def fence_post(g,style,left):
    h=FENCES[style]
    if style=="FenceMesh":
        tube(g,"metal",(left+.04,0,0),(left+.04,0,h),.04,8)
    elif style=="FencePicket":
        g.loft("paint",[rect(left+.04,0,z,w,d) for z,w,d in
                        ((0,.08,.096),(h-.045,.08,.096),(h,.038,.054))])
    else:
        block(g,"metal",left,left+POST,-.047,.047,0,h)


def fence_leaf(g,style,l,r,standalone):
    h=FENCES[style]
    if style=="FencePicket":
        # Folded front arrises and peaked tops give each pale a highlight.
        for z in (.29,.85):
            if standalone:
                block(g,"wood",l,r,-.001,.028,z,z+.069)
            else:
                face_rect(g,"wood",front(0,.021),l,r,z,z+.069,0)
        count=round((r-l)/.204)
        pitch=(r-l)/count
        for i in range(count):
            x=l+(i+.5)*pitch
            w=pitch*.70
            if standalone:
                tip=1.16-.088*math.sin((i+.5)*PI/count)
            else:
                angle=x*PI if x<1 else (x-1)*PI/3
                tip=1.046+.127*math.sin(angle)
            key="paint_light" if i%5==1 else "paint"
            left,right=x-w/2,x+w/2
            g.face(key,[(left,-.021,.067),(right,-.021,.067),(right,-.021,tip-.055),
                        (x,-.021,tip),(left,-.021,tip-.055)])
            if standalone:
                g.face(key,[(right,-.021,.067),(right,-.002,.067),(right,-.002,tip-.055),
                            (right,-.021,tip-.055)])
    elif style=="FenceProfile":
        # One folded sheet, with broad flats and small trapezoidal ribs.
        count=max(2,round((r-l)/.36))
        pitch=(r-l)/count
        points=[(l,-.012)]
        for i in range(count):
            points.extend((l+(i+u)*pitch,y) for u,y in
                          ((.20,-.012),(.29,-.036),(.49,-.036),(.58,-.012)))
        points.append((r,-.012))
        for (x,y),(u,v) in zip(points,points[1:]):
            g.face("panel",[(x,y,.077),(u,v,.077),(u,v,h-.068),(x,y,h-.068)])
        face_rect(g,"metal",front(0,-.039),l,r,h-.086,h-.058,0)
    else:
        # UVs in metres are converted to repeats at export. The same tile is packed
        # inside both model formats so moving the package cannot break its links.
        face_rect(g,"net",front(0,0),l,r,.12,h-.085,0)
        for a,b,z,top in ((l,r,.095,.134),(l,r,h-.105,h-.066),
                          (l,l+.03,.134,h-.105),(r-.03,r,.134,h-.105)):
            if standalone:
                block(g,"metal",a,b,-.018,.018,z,top)
            else:
                face_rect(g,"metal",front(0,-.019),a,b,z,top,0)


def fence(style,kind):
    g=Model()
    h=FENCES[style]
    width={"Post":POST,"Span":2.5,"Gate":4.}[kind]
    fence_post(g,style,0)
    if kind=="Span":
        fence_leaf(g,style,POST,2.5,True)
    if kind=="Gate":
        # The 1 m wicket bay and two 1.5 m leaves share a centre jamb at x=1.
        for x in (1-POST/2,4-POST):
            fence_post(g,style,x)
        for l,r in ((POST,.95),(1.05,2.485),(2.515,4-POST)):
            fence_leaf(g,style,l,r,False)
            if style=="FencePicket":
                p=front(0,-.031)
                low,high=(l+.018,r-.018) if l<2.5 else (r-.018,l+.018)
                stroke(g,"paint_light",p,(low,.29),(high,.85),.079,.001)
                for z in (.24,.84):
                    face_rect(g,"paint",p,l,r,z,z+.073,.003)
            if style=="FenceProfile":
                p=front(0,-.040)
                for x in (l,r-.036):
                    face_rect(g,"metal",p,x,x+.036,.072,h-.066,0)
        for x in (.84,2.54):
            face_rect(g,"iron",front(0,-.045),x,x+.085,h*.54,h*.54+.035,0)
    g.solid(0,-.049,0,width,.049,h)
    return g


def shed(g):
    # Overlapping boards stop at the rake of the roof.
    prism(g,"weathered",[(-1,0),(1,0),(1,1.97),(-1,2.20)],-1.43,1.43,False)
    for side in (-1,1):
        p=facade(0,side,0,side)
        for i in range(19):
            x=-1.43+i*.15
            face_rect(g,("board","wood","weathered","board")[i%4],p,x,x+.143,.055,
                      2.18 if side<0 else 1.95)
        p=facade(1.43*side,0,side,0)
        for i in range(13):
            a=-1+i*2/13
            panel(g,("weathered","board","wood")[i%3],p,[(a,.055),(a+.145,.055),
                  (a+.145,2.08-(a+.145)*side*.115),(a,2.08-a*side*.115)],.004)
    p=front(0,-1.014)
    face_rect(g,"iron",p,-.98,.04,.05,1.91)
    for i in range(6):
        face_rect(g,"wood" if i%3 else "board",p,-.94+i*.156,-.79+i*.156,.08,1.87,.008)
    for z in (.27,1.62):
        face_rect(g,"weathered",p,-.95,0,z,z+.095,.015)
    stroke(g,"board",p,(-.89,.38),(-.065,1.6),.116,.019)
    window(g,p,.76,1.03,.67,.61)
    for i in range(30):
        x=-1.5+i*.1
        a,b=(.0,.024) if i%2==0 else (.024,.0)
        g.face("slate",[(x,-1.1,2.276+a),(x+.1,-1.1,2.276+b),
                        (x+.1,1.1,2.02+b),(x,1.1,2.02+a)])
    for y,top in ((-1.074,2.27),(1.074,2.017)):
        block(g,"weathered",-1.485,1.485,y-.018,y+.018,top-.10,top)
    g.solid(-1.435,-1.04,0,1.435,1.005,2.0)
    for i in range(4):
        g.solid(-1.5,-1.1+i*.55,1.915,1.5,-.55+i*.55,2.30-i*.064)


def bathhouse(g):
    block(g,"plinth",-1.57,1.57,-1.30,1.30,0,.18)
    # Broad facets on the hewn logs. Exposed alternating crowns at the corners.
    for i in range(9):
        z=.165+i*.202
        for y in (-1.28,1.28):
            key="wood" if i%3 else "board"
            profile=[(y-.115,z+.044),(y,z),(y+.115,z+.044),
                     (y+.115,z+.16),(y,z+.205),(y-.115,z+.16)]
            length=1.64 if i%2 else 1.60
            prism(g,key,profile,-length,length,False)
        for x in (-1.49,1.49):
            # One broad board along each flank with end grain on the facade.
            end=1.434 if i%2==0 else 1.406
            for y in (-end,end):
                face_rect(g,"endgrain",facade(x,y,0,1 if y>0 else -1),-.099,.099,z+.012,z+.181)
            p=facade(x+math.copysign(.10,x),0,1 if x>0 else -1,0)
            face_rect(g,"board" if i%4==0 else "wood",p,-end,end,z+.005,z+.201)
    # Closed core behind the log courses.
    block(g,"bark",-1.49,1.49,-1.28,1.28,.17,1.99)
    prism(g,"board",[(-1.6,1.98),(1.6,1.98),(0,2.63)],-1.38,1.38)
    for l,r,z,h in ((-1.75,0,1.999,2.67),(0,1.75,2.67,1.999)):
        prism(g,"roof",[(l,z),(r,h),(r,h+.044),(l,z+.044)],-1.5,1.5)
    p=front(0,-1.401)
    face_rect(g,"trim",p,-1.12,-.23,.155,1.90)
    face_rect(g,"weathered",p,-1.065,-.283,.18,1.85,.009)
    for z in (.53,1.49):
        face_rect(g,"wood",p,-1.035,-.313,z,z+.07,.014)
    face_rect(g,"iron",p,-.425,-.375,1,1.17,.02)
    window(g,p,.69,.96,.65,.59)
    block(g,"metal",.64,.91,.54,.83,2.26,2.78)
    block(g,"iron",.605,.945,.51,.86,2.76,2.8)
    g.solid(-1.64,-1.44,0,1.64,1.44,2.0)
    for i,top in enumerate((2.28,2.50,2.714,2.714,2.50,2.28)):
        g.solid(-1.75+i*3.5/6,-1.5,1.99,-1.75+(i+1)*3.5/6,1.5,top)
    g.solid(.605,.51,2.26,.945,.86,2.80)


def greenhouse(g):
    arc=[(1.48*math.cos(i*PI/12),.63+1.45*math.sin(i*PI/12)) for i in range(13)]
    curve=[(1.48,.055),*arc,(-1.48,.055)]
    for (x,z),(u,h) in zip(curve,curve[1:]):
        g.face("glass_clear",[(x,-2.978,z),(x,2.978,z),(u,2.978,h),(u,-2.978,h)])
    for y in (-2.98,-1.5,0,1.5,2.98):
        for (x,z),(u,h) in zip(curve,curve[1:]):
            # Stamped flat arches follow the outside of the translucent shell.
            g.face("zinc",[(x*1.006,y-.02,z+.008),(x*1.006,y+.02,z+.008),
                           (u*1.006,y+.02,h+.008),(u*1.006,y-.02,h+.008)])
    for side in (-1,1):
        block(g,"metal",side*1.466-.034,side*1.466+.034,-3,3,0,.085)
        y=side*2.977
        g.face("glass_clear",[(x,y,z) for x,z in (curve if side<0 else curve[::-1])])
        p=facade(0,y,0,side)
        for x in (-.48,.48):
            face_rect(g,"zinc",p,x-.02,x+.02,.054,1.88,.011)
        for z in (.083,1.36,1.84):
            face_rect(g,"zinc",p,-.5,.5,z,z+.04,.012)
        face_rect(g,"metal",p,.32,.43,.97,1.01,.014)
    block(g,"zinc",-.026,.026,-3,3,2.074,2.1)
    for i in range(8):
        a,b=-1.5+i*.375,-1.5+(i+1)*.375
        x=min(abs(a),abs(b))
        g.solid(a,-3,0,b,3,min(2.1,.66+1.45*math.sqrt(1-(x/1.5)**2)))


def well(g):
    for i in range(5):
        half=.62 if i%2 else .65
        block(g,"wood" if i%2 else "board",-half,half,-half,half,i*.145,(i+1)*.145-.005)
    block(g,"bark",-.49,.49,-.48,.48,.72,.734)
    for x in (-.54,.54):
        block(g,"weathered",x-.06,x+.06,-.07,.07,.71,1.92,True)
    tube(g,"wood",(-.63,0,1.13),(.69,0,1.13),.105,12,1)
    tube(g,"iron",(.69,0,1.13),(.69,-.08,.94),.027,6,1)
    tube(g,"wood",(.69,-.08,.94),(.80,-.08,.94),.032,8,1)
    tube(g,"iron",(0,-.09,.73),(0,-.09,1.12),.015,6,1)
    for a,b,z,h in ((-.67,0,1.63,2.06),(0,.67,2.06,1.63)):
        prism(g,"paint",[(a,z),(b,h),(b,h+.055),(a,z+.055)],-.77,.77,False)
    g.solid(-.65,-.65,0,.65,.65,.735)
    for a,b,h in ((-.67,-.335,1.9),(-.335,.335,2.115),(.335,.67,1.9)):
        g.solid(-.77,a,1.63,.77,b,h)


def woodpile(g):
    for x in (-.93,.93):
        block(g,"weathered",x-.07,x+.07,-.29,.29,0,.085)
    for row,n in enumerate((8,8,7,5)):
        for i in range(n):
            x=(i-(n-1)/2)*.245+(.016 if row==1 else 0)
            z=.194+row*.218
            radius=.12 if row!=3 else .152
            y=-.30+((row+2*i)%4)*.014
            points=[(x+radius*math.cos(k*PI/3),z+radius*math.sin(k*PI/3)) for k in range(6)]
            rings=[[(u,t,h) for u,h in points] for t in (.30,y)]
            g.loft("bark" if (i+row)%3 else "wood",rings,bottom=False,top=False)
            for ring in (rings[0][::-1],rings[1]):
                g.face("endgrain" if i%3 else "board",ring)
    # Splits lie across the top course.
    prism(g,"wood",[(-.51,.941),(.52,.941),(.47,1),(-.47,.995)],-.23,.19)
    g.solid(-1,-.30,0,1,.30,.64)
    g.solid(-.87,-.30,.64,.87,.30,1)


def garage_box(g):
    block(g,"wall",-1.498,1.498,-2.91,2.91,0,2.48)
    # Shallow fascia and bituminous rolls project along Y only (3 m row pitch).
    block(g,"plinth",-1.5,1.5,-2.98,2.98,2.42,2.53)
    block(g,"roof",-1.5,1.5,-3,3,2.53,2.59)
    for x in (-.97,0,.97):
        block(g,"iron",x-.016,x+.016,-2.99,2.99,2.589,2.60)
    p=front(0,-2.91)
    face_rect(g,"iron",p,-1.32,1.32,.025,2.275)
    for s in (-1,1):
        cx=s*.647
        block(g,"gate",cx-.627,cx+.627,-2.951,-2.919,.052,2.23)
        for z in (.38,1.81):
            face_rect(g,"metal",p,s*1.21-.08,s*1.21+.08,z,z+.055,.049)
        for x in (cx-.40,cx+.40):
            stroke(g,"gate",p,(x,.14),(x,2.10),.035,.045)
    face_rect(g,"metal",p,.22,1.035,.12,1.91,.047)
    face_rect(g,"gate",p,.246,1.009,.15,1.88,.050)
    face_rect(g,"iron",p,.31,.43,1.03,1.08,.054)
    for i in range(9):
        z=.16+i*.255
        for l,r in ((-1.5,-1.33),(1.33,1.5)):
            face_rect(g,"plinth",p,l,r,z,z+.012)
    for s in (-1,1):
        side=facade(s*1.5,0,s,0)
        # Flush mortar (in plane at the nominal lot boundary).
        for i in range(7):
            z=.22+i*.32
            face_rect(g,"plinth",side,-2.91,2.91,z,z+.018,0)
            for j in range(4):
                x=-2.85+j*1.45+(i%2)*.64
                face_rect(g,"plinth",side,x,x+.019,z+.018,z+.32,0)
    g.solid(-1.5,-2.965,0,1.5,2.91,2.48)
    g.solid(-1.5,-3,2.42,1.5,3,2.6)


def garage_shell(g):
    # Folding steel shell: fan-shaped cheeks turn around a low side pivot.
    profile=[(-2.75,0),(2.75,0),(2.75,1.57),(2.53,1.88),(1.98,2.08),
             (-.96,2.091),(-1.57,2.02),(-2.09,1.81),(-2.48,1.48),(-2.70,1.04)]
    prism(g,"zinc",profile,-1.475,1.475,False)
    pivot=(-1.17,.27)
    for s in (-1,1):
        p=facade(s*1.475,0,s,0)
        for y,z in profile[5:]:
            stroke(g,"metal",p,(pivot[0]*s,pivot[1]),(y*s,z-.02),.025,.005)
        panel(g,"metal",p,[(pivot[0]*s+.091*math.cos(i*PI/4),
                             .27+.091*math.sin(i*PI/4)) for i in range(8)],.025)
    for (y,z),(b,h) in zip(profile[4:9],profile[5:10]):
        g.face("metal",[(-1.48,b,h+.002),(1.48,b,h+.002),(1.48,b+.014,h+.009),
                        (-1.48,b+.014,h+.009)])
    face_rect(g,"iron",front(0,-2.732),-.135,.135,.39,.43,.014)
    g.solid(-1.5,-2.75,0,1.5,2.75,1.045)
    for y,b,h in ((-2.70,-2.48,1.50),(-2.48,-2.09,1.83),(-2.09,-1.57,2.035),
                  (-1.57,1.98,2.10),(1.98,2.53,2.09),(2.53,2.75,1.89)):
        g.solid(-1.49,y,1.04,1.49,b,h)


def swing(g):
    for x in (-1.58,1.58):
        for y in (-.93,.93):
            tube(g,"blue",(x,y,.03),(x,0,2.55),.061,8,5)
            tube(g,"plinth",(x,y,0),(x,y,.115),.11,8,1)
        tube(g,"ochre",(x,-.57,1.03),(x,.57,1.03),.038,6,1)
    tube(g,"ochre",(-1.69,0,2.55),(1.69,0,2.55),.078,10,1)
    for x in (-.77,.77):
        block(g,"red",x-.32,x+.32,-.184,.184,.49,.565,True)
        for s in (-1,1):
            u=x+s*.267
            tube(g,"metal",(u,0,2.52),(u,0,.76),.017,6,1)
            for y in (-.145,.145):
                tube(g,"metal",(u,0,.77),(u,y,.54),.018,5,2)


def chute(g,x,stations,width):
    for (y,z),(v,h) in zip(stations,stations[1:]):
        g.face("zinc",[(x-width/2,v,h),(x+width/2,v,h),(x+width/2,y,z),(x-width/2,y,z)])
        for s in (-1,1):
            u=x+s*width/2
            prism(g,"red",[(y,z-.025),(v,h-.025),(v,h+.115),(y,z+.115)]
                  if y<v else [(v,h-.025),(y,z-.025),(y,z+.115),(v,h+.115)],
                  u-.02,u+.02,False)
        g.solid(x-width/2-.02,min(y,v),min(z,h)-.025,
                x+width/2+.02,max(y,v),max(z,h)+.115)


def slide(g):
    block(g,"ochre",-.49,.49,.64,1.29,1.42,1.51,True)
    for s in (-1,1):
        x=s*.448
        tube(g,"blue",(x,.71,0),(x,.71,2.13),.049,8,1)
        tube(g,"blue",(x,1.24,0),(x,1.24,2.13),.049,8,1)
        tube(g,"ochre",(x,.71,2.12),(x,1.24,2.12),.056,8,1)
        tube(g,"blue",(x,2.10,.025),(x,1.24,1.57),.043,8,5)
    for i in range(5):
        t=(i+1)/6
        y=2.10-.86*t
        block(g,"wood",-.45,.45,y-.07,y+.07,1.50*t,1.50*t+.051,True)
    chute(g,0,[(.65,1.48),(.35,1.43),(-1.33,.37),(-1.58,.26),(-1.94,.24)],.80)


def sandbox(g):
    block(g,"sand",-1.26,1.26,-1.26,1.26,0,.16,True)
    for s in (-1,1):
        block(g,"wood",-1.40,1.40,s*1.30-.05,s*1.30+.05,0,.27,True)
        block(g,"wood",s*1.30-.05,s*1.30+.05,-1.25,1.25,0,.27,True)
        block(g,"paint",-1.42,1.42,s*1.28-.135,s*1.28+.135,.27,.32,True)
        block(g,"ochre",s*1.28-.135,s*1.28+.135,-1.14,1.14,.27,.32,True)
    tube(g,"wood",(0,0,.15),(0,0,2.04),.095,12,1)
    n=16
    rings=[circle(0,0,z,r,n) for z,r in ((1.79,1.02),(1.856,1.04),(2.13,.78),(2.39,.24))]
    for i in range(n):
        j=(i+1)%n
        key=("red","ochre","paint","blue")[(i//2)%4]
        for a,b in zip(rings,rings[1:]):
            g.face(key,[a[i],a[j],b[j],b[i]])
        g.face(key,[rings[-1][i],rings[-1][j],(0,0,2.43)])
        g.face("board",[rings[0][j],rings[0][i],(0,0,2.0)])
    # Follow the circular canopy in plan rather than filling its four corners.
    for i in range(8):
        l=-1.04+i*.26
        r=l+.26
        depth=math.sqrt(max(0,1.04**2-min(abs(l),abs(r))**2))
        g.solid(l,-depth,1.79,r,depth,2.24)
    g.solid(-.60,-.60,1.90,.60,.60,2.43)
    tube(g,"ochre",(0,0,1.72),(0,0,1.99),.132,10,1)


def carousel(g):
    tube(g,"iron",(0,0,0),(0,0,.51),.15,12,1)
    n=16
    low=circle(0,0,.23,1.23,n)
    high=circle(0,0,.32,1.23,n)
    for i in range(n):
        j=(i+1)%n
        g.face("blue",[low[i],low[j],high[j],high[i]])
        g.face(("board","wood")[(i//2)%2],[high[i],high[j],(0,0,.32)])
    for i in range(4):
        a=i*PI/2
        def polar(r,t,z):
            return (r*math.cos(a)-t*math.sin(a),r*math.sin(a)+t*math.cos(a),z)
        for t in (-.29,.29):
            tube(g,"red",polar(.84,t,.32),polar(.84,t,.78),.043,6,1)
            tube(g,"ochre",polar(.34,t,.32),polar(.34,t,1.03),.038,6,1)
        tube(g,"ochre",polar(.34,-.29,1.03),polar(.34,.29,1.03),.044,6,1)
        g.loft("paint",[[polar(r,t,z) for r,t in ((.67,-.35),(1.0,-.35),(1.0,.35),(.67,.35))]
                        for z in (.67,.735)])
        u,v=polar(.67,-.35,.67),polar(1,.35,.735)
        g.solid(min(u[0],v[0]),min(u[1],v[1]),.67,max(u[0],v[0]),max(u[1],v[1]),.735)
    for i in range(8):
        a,b=-1.23+i*2.46/8,-1.23+(i+1)*2.46/8
        depth=math.sqrt(max(0,1.23**2-min(abs(a),abs(b))**2))
        g.solid(a,-depth,.23,b,depth,.32)


def horizontal_bar(g):
    for x,h in ((-1.86,2.36),(-.32,2.36),(1.18,1.90)):
        tube(g,"blue",(x,.61,0),(x,.61,h),.061,10,1)
        tube(g,"plinth",(x,.61,0),(x,.61,.105),.121,8,1)
        tube(g,"ochre",(x,.61,h-.11),(x,.61,h+.015),.068,8,1)
    for a,b,z in ((-1.86,-.32,2.30),(-.32,1.18,1.83)):
        tube(g,"zinc",(a,.61,z),(b,.61,z),.029,10,1)
    for y in (-.55,-1.12):
        for x in (-.72,.81):
            tube(g,"blue",(x,y,0),(x,y,1.12),.049,8,1)
        tube(g,"ochre",(-1.08,y,1.13),(1.17,y,1.13),.043,10,1)


def playground_set(g):
    # Four timber posts, a hip roof, a ladder, slide and a low climbing wing.
    for x in (-.71,.44):
        for y in (.14,1.32):
            block(g,"wood",x-.066,x+.066,y-.066,y+.066,0,2.53,True)
    block(g,"board",-.79,.52,.055,1.405,1.085,1.18,True)
    roof=rect(-.135,.73,2.47,1.65,1.72)
    for i,key in enumerate(("red","ochre","red","ochre")):
        g.face(key,[roof[i],roof[(i+1)%4],(-.135,.73,3.05)])
    g.solid(-.96,-.13,2.47,.69,1.59,2.70)
    g.solid(-.69,.13,2.70,.42,1.33,2.89)
    g.solid(-.41,.43,2.89,.14,1.03,3.05)
    for x in (-.71,.44):
        for j in range(4):
            y=.27+j*.291
            block(g,"paint" if j%2 else "blue",x-.024,x+.024,y-.079,y+.079,1.17,1.82,True)
        block(g,"ochre",x-.053,x+.053,.095,1.366,1.80,1.875,True)
    for x in (-.53,.22):
        tube(g,"blue",(x,1.97,.03),(x,1.35,1.21),.032,6,4)
    block(g,"wood",-.57,.26,1.85,2,0,.068,True)
    for i in range(4):
        t=(i+1)/5
        y=1.97-.62*t
        tube(g,"ochre",(-.53,y,1.21*t),(.22,y,1.21*t),.035,5,1)
    chute(g,-.13,[(.084,1.15),(-.24,1.07),(-1.50,.29),(-1.75,.21),(-2,.21)],.69)
    for x in (1.21,1.94):
        tube(g,"blue",(x,.77,0),(x,.77,1.60),.06,6,1)
    for h in (.36,.73,1.09,1.46):
        tube(g,"ochre",(1.21,.77,h),(1.94,.77,h),.034,6,1)
    tube(g,"red",(.44,.77,1.55),(1.94,.77,1.55),.045,8,1)
    # A second balance beam gives the 4 m pad a low approach on the left.
    block(g,"wood",-2,-.77,.61,.83,.32,.44,True)
    for x in (-1.87,-.92):
        block(g,"blue",x-.065,x+.065,.64,.80,0,.32,True)


def street_lamp(g):
    profile=[(0,.18),(.09,.18),(.17,.125),(.72,.089),(8.08,.046)]
    g.loft("zinc",[circle(0,0,z,r,8) for z,r in profile])
    g.solid(-.18,-.18,0,.18,.18,.72)
    g.solid(-.09,-.09,.72,.09,.09,8.08)
    tube(g,"zinc",(0,0,7.95),(0,-.87,8.39),.048,6,4)
    tube(g,"zinc",(0,-.87,8.39),(0,-1.34,8.43),.047,6,2)
    # Flattened elliptical luminaire flares out over the carriageway.
    for key,sections in (("lamp_glow",[(8.32,.125,.20),(8.35,.17,.27)]),
                         ("metal",[(8.35,.17,.27),(8.42,.183,.28),(8.49,.107,.19)])):
        rings=[[(w*math.cos(i*PI/4),-1.46+d*math.sin(i*PI/4),z) for i in range(8)]
               for z,w,d in sections]
        g.loft(key,rings)
    g.solid(-.183,-1.74,8.32,.183,-1.18,8.49)


def bench(g):
    # Pierced cast side frames: splayed feet, curved arms and a raked back.
    for x in (-.71,.71):
        def casting(outline):
            prism(g,"iron",outline,x-.038,x+.038,False)
        casting([(-.365,0),(-.255,0),(-.15,.335),(.14,.335),(.256,0),(.364,0),
                 (.234,.397),(.194,.455),(-.215,.455)])
        casting([(.125,.41),(.216,.395),(.366,.95),(.315,.967)])
        casting([(-.249,.425),(-.185,.43),(-.236,.559),(-.206,.603),(.138,.62),
                 (.232,.55),(.25,.626),(.16,.689),(-.206,.673),(-.303,.612)])
        g.solid(x-.04,-.365,0,x+.04,-.14,.455)
        g.solid(x-.04,.12,0,x+.04,.366,.97)
        g.solid(x-.04,-.215,.335,x+.04,.234,.455)
        g.solid(x-.04,-.304,.4,x+.04,.25,.69)
    for y in (-.303,-.135,.024,.183):
        block(g,"wood",-.9,.9,y-.075,y+.075,.433,.489,True)
    for z,y in ((.614,.247),(.788,.291)):
        prism(g,"board",[(y,z),(y+.044,z-.009),(y+.091,z+.181),(y+.047,z+.192)],
              -.9,.9,False)
        g.solid(-.9,y,z-.009,.9,y+.091,z+.192)


def trash(g):
    # Open tilt-bin with a contrasting liner and two side pivots.
    for x in (-.223,.223):
        block(g,"iron",x-.025,x+.025,-.16,.16,0,.049,True)
        block(g,"metal",x-.022,x+.022,-.028,.028,.049,.61,True)
    exterior=[circle(0,0,z,r,10) for z,r in ((.16,.142),(.22,.16),(.66,.213),(.69,.212))]
    interior=[circle(0,0,z,r,10) for z,r in ((.69,.187),(.204,.12))]
    g.loft("paint",exterior,top=False)
    g.loft("iron",[exterior[-1],*interior],bottom=False)
    for i in range(10):
        a=i*2*PI/10
        tube(g,"metal",(.156*math.cos(a),.156*math.sin(a),.23),
             (.209*math.cos(a),.209*math.sin(a),.642),.009,4)
    g.solid(-.219,-.215,.16,.219,.215,.69)


def transformer(g):
    block(g,"plinth",-1.19,1.19,-.95,.95,0,.18)
    block(g,"slate",-1.19,1.19,-.94,.94,.18,2.42)
    p=front(0,-.94)
    for x in (-.565,.565):
        face_rect(g,"metal",p,x-.53,x+.53,.22,2.34)
        face_rect(g,"zinc",p,x-.502,x+.502,.254,2.30,.01)
        for z in (.42,1.83):
            face_rect(g,"metal",p,x-.38,x+.38,z,z+.33,.017)
            for i in range(4):
                face_rect(g,"slate",p,x-.36,x+.36,z+.024+i*.079,z+.070+i*.079,.019)
        face_rect(g,"iron",p,x+.343,x+.389,.98,1.19,.023)
    p=front(.46,-.963)
    panel(g,"iron",p,[(-.225,1.21),(.225,1.21),(0,1.599)],.002)
    panel(g,"sign",p,[(-.193,1.23),(.193,1.23),(0,1.562)],.004)
    panel(g,"iron",p,[(.035,1.50),(-.042,1.377),(.001,1.377),(-.047,1.257),
                      (.078,1.414),(.023,1.414)],.006)
    for side in (-1,1):
        p=facade(side*1.19,0,side,0)
        face_rect(g,"metal",p,-.48,.48,.57,1.88,.008)
        for i in range(11):
            face_rect(g,"slate",p,-.46,.46,.61+i*.112,.685+i*.112,.014)
    block(g,"metal",-1.25,1.25,-1,1,2.42,2.52)
    g.loft("slate",[rect(0,0,2.52,2.50,2),rect(0,0,2.60,2.24,1.74)],bottom=False)
    g.solid(-1.205,-.971,0,1.205,.95,2.42)
    g.solid(-1.25,-1,2.42,1.25,1,2.60)


def kiosk(g):
    block(g,"plinth",-1.34,1.34,-.82,.82,0,.15)
    block(g,"paint",-1.37,1.37,-.84,.84,.15,2.33)
    p=front(0,-.84)
    # Low enamel kick panels, newspaper display windows and a serving hatch.
    for x in (-.89,0,.89):
        face_rect(g,"blue",p,x-.422,x+.422,.19,.87)
        face_rect(g,"trim",p,x-.422,x+.422,.93,2.23)
        face_rect(g,"window",p,x-.392,x+.392,.968,2.19,.01)
    for x in (-.89,.89):
        for j in range(3):
            for i in range(3):
                a=x-.357+i*.241
                z=1.019+j*.299
                key=("paper","ochre","paint_light","red")[(i+2*j+(x>0))%4]
                face_rect(g,key,p,a,a+.196,z,z+.249,.013)
                face_rect(g,"paper" if key!="paper" else "blue",p,a+.019,a+.172,z+.165,z+.200,.015)
            face_rect(g,"metal",p,x-.378,x+.378,1.012+j*.299,1.03+j*.299,.018)
    face_rect(g,"trim",p,-.39,.39,1.59,1.637,.017)
    block(g,"zinc",-.49,.49,-1,-.83,.894,.952)
    for s in (-1,1):
        side=facade(s*1.37,0,s,0)
        window(g,side,-.20,1.00,.94,1.14)
        face_rect(g,"blue",side,-.75,.75,.19,.87)
    door=facade(.38,.84,0,1)
    face_rect(g,"metal",door,-.43,.43,.16,2.17)
    face_rect(g,"paint",door,-.39,.39,.19,2.13,.01)
    rings=[rect(0,0,z,w,d) for z,w,d in ((2.31,2.76,1.72),(2.40,3,2),
           (2.453,3,2),(2.49,3,2),(2.66,3,2),(2.8,2.77,1.77))]
    for i,(a,b) in enumerate(zip(rings,rings[1:])):
        g.loft("trim" if i==2 else "blue",[a,b],bottom=i==0,top=i==4)
    g.solid(-1.388,-1,0,1.388,.86,2.34)
    g.solid(-1.5,-1.001,2.31,1.5,1.001,2.8)


BUILDERS={
    "YardShed":(shed,600), "YardBathhouse":(bathhouse,600), "YardGreenhouse":(greenhouse,600),
    "YardWell":(well,600), "WoodPile":(woodpile,600), "GarageBox":(garage_box,300),
    "GarageShell":(garage_shell,300), "Swing":(swing,600), "Slide":(slide,600),
    "Sandbox":(sandbox,600), "Carousel":(carousel,600), "HorizontalBar":(horizontal_bar,600),
    "PlaygroundSet":(playground_set,600), "StreetLamp":(street_lamp,200), "Bench":(bench,250),
    "Trash":(trash,600), "Transformer":(transformer,600), "Kiosk":(kiosk,600),
}
TILE=(.14,.205)


def net_png(size=128):
    """Seamless alpha tile. Two offset bends distinguish woven wire from a grille."""
    def chunk(tag,data):
        return struct.pack(">I",len(data))+tag+data+struct.pack(">I",zlib.crc32(tag+data))
    data=bytearray()
    for y in range(size):
        data.append(0)
        for x in range(size):
            u,v=(x+.5)/size,(y+.5)/size
            dx=.018*math.sin(2*PI*v)
            distance=min(abs((u+dx+v+.5)%1-.5),abs((u-dx-v+.5)%1-.5))
            alpha=round(255*max(0,min(1,(.035-distance)*size)))
            data.extend((255,255,255,alpha))
    header=struct.pack(">2I5B",size,size,8,6,0,0,0)
    return b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",header)+chunk(b"IDAT",zlib.compress(data,9))+chunk(b"IEND",b"")


def palette():
    mats,configs={},{}
    for key,rgb in COLORS.items():
        metallic=.48 if key in ("zinc","iron","metal","net") else .11 if key in ("gate","panel","roof") else 0
        roughness=.41 if key in ("glass_clear","window","lamp_glow") else .72
        cfg=configs[key]=dict(color=rgb,roughness=roughness,metalness=metallic)
        cfg["doubleSided"]=True
        mat=mats[key]=material(key,rgb,roughness,metallic)
        bsdf=next(n for n in mat.node_tree.nodes if n.type=="BSDF_PRINCIPLED")
        if key=="lamp_glow":
            bsdf.inputs["Emission Color"].default_value=(*rgb,1)
            bsdf.inputs["Emission Strength"].default_value=cfg["emission"]=2.6
        if key in ("glass_clear","net"):
            cfg["doubleSided"]=True
            cfg["opacity"]=.32 if key=="glass_clear" else .94
            mat.diffuse_color=(*rgb,cfg["opacity"])
            bsdf.inputs["Alpha"].default_value=cfg["opacity"]
            mat.surface_render_method="BLENDED"
        if key=="net":
            data=net_png()
            cfg["baseColorTexture"]="data:image/png;base64,"+base64.b64encode(data).decode()
            with tempfile.TemporaryDirectory() as tmp:
                path=Path(tmp)/"woven-wire.png"
                path.write_bytes(data)
                image=bpy.data.images.load(str(path))
                image.pack()
            tex=mat.node_tree.nodes.new("ShaderNodeTexImage")
            tex.image=image
            opacity=mat.node_tree.nodes.new("ShaderNodeMath")
            opacity.operation="MULTIPLY"
            opacity.inputs[1].default_value=cfg["opacity"]
            mat.node_tree.links.new(tex.outputs["Alpha"],opacity.inputs[0])
            mat.node_tree.links.new(opacity.outputs[0],bsdf.inputs["Alpha"])
    return mats,configs


def texture_net(ob,parts):
    uv=ob.data.uv_layers.new(name="UVMap")
    for loop in ob.data.loops:
        v=ob.data.vertices[loop.vertex_index].co
        uv.data[loop.index].uv=(v.x/TILE[0],v.z/TILE[1])
    for part in parts:
        if part["material"]=="net":
            pos=part["position"]
            part["uv"]=[round(t,6) for x,_,z in zip(*[iter(pos)]*3) for t in (x/TILE[0],z/TILE[1])]


def make_library(scene):
    mats,configs=palette()
    models,limits={},{}
    for style in FENCES:
        for kind in ("Span","Post","Gate"):
            name=style+"_"+kind
            models[name],limits[name]=fence(style,kind),150
    for name,(build,limit) in BUILDERS.items():
        g=Model()
        build(g)
        models[name],limits[name]=g,limit
    assets,collision,meta,objects={},{},{},{}
    for name,g in models.items():
        ob=mesh_object(scene,name,g,mats)
        ob.asset_mark()
        if not name.startswith("Fence") and name!="StreetLamp":
            # Centre the installation envelope, including asymmetric hardware.
            bb=ob.bound_box
            offsets=[(min(v[j] for v in bb)+max(v[j] for v in bb))/2 for j in (0,1)]
            for v in ob.data.vertices:
                v.co.x-=offsets[0]
                v.co.y-=offsets[1]
            for box_ in g.collision:
                for i in (0,1,3,4):
                    box_[i]=round(box_[i]-offsets[i%3],5)
            ob.data.update()
        parts=assets[name]=mesh_parts(ob)
        if "net" in g.faces:
            texture_net(ob,parts)
        boxes=collision[name]=g.collision
        ob["collision"]=json.dumps(boxes,separators=(",",":"))
        ob["front"]="-Y"
        objects[name]=ob
        bb=bounds(parts)
        tris=sum(len(p["index"])//3 for p in parts)
        print(name,tris,bb,flush=True)
        assert 0<tris<=limits[name],(name,tris,limits[name])
        assert abs(bb[2][0])<.0001,(name,bb)
        assert boxes and all(all(b[i]<b[i+3] for i in range(3)) for b in boxes),name
        for p in parts:
            vertices=[Vector(v) for v in zip(*[iter(p["position"])]*3)]
            samples=list(vertices)
            for a,b,c in zip(*[iter(p["index"])]*3):
                u,v,w=vertices[a],vertices[b],vertices[c]
                assert (v-u).cross(w-u).length>1e-8,(name,p["material"])
                samples.extend(((u+v+w)/3,(u+v)/2,(v+w)/2,(w+u)/2))
            for v in samples:
                assert any(all(b[i]-.002<=v[i]<=b[3+i]+.002 for i in range(3)) for b in boxes),(name,tuple(v))
        info=meta[name]=dict(bbox=[a for a,b in bb]+[b for a,b in bb],triangles=tris,limit=limits[name])
        if name.startswith("Fence"):
            style,kind=name.split("_")
            width={"Span":2.5,"Gate":4.,"Post":POST}[kind]
            assert abs(bb[0][0])+abs(bb[0][1]-width)<.0001 and bb[1][1]-bb[1][0]<=.10001
            assert abs(bb[2][1]-FENCES[style])<.0001
            info.update(width=width,postWidth=POST,postStarts={"Span":[0],"Post":[0],"Gate":[0,.96,3.92]}[kind])
            if kind=="Span":
                # Optional draw ranges allow a gate jamb to serve as the next post.
                # mesh_parts preserves insertion order inside each material group.
                post=fence(style,"Post")
                prefix={key:sum(3*(len(f)-2) for f in faces) for key,faces in post.faces.items()}
                for part in parts:
                    count=prefix.get(part["material"],0)
                    assert all(part["position"][3*j]<=POST+.00001 for j in part["index"][:count])
                info["leadingPostIndexCount"]=prefix
    return objects,dict(version=1,coordinates="metres; Z up; front -Y; ground Z=0",assets=assets,
                       materials=configs,collision=collision,meta=meta)


def run_lengths(distance):
    n=int(distance//2.5)
    tail=distance-2.5*n
    if tail<1e-8:
        return [2.5]*n
    if n and tail<1.25:
        return [2.5]*(n-1)+[(2.5+tail)/2]*2
    return [2.5]*n+[tail]


def preview_source(scene,kit,name):
    path=OUT.parent/"public/assets/models/props"/(kit+".mesh.json")
    bundle=json.loads(path.read_bytes())
    g=Geometry()
    mats={}
    for part in bundle["assets"][name]:
        key=part["material"]
        cfg=bundle["materials"][key]
        mats[key]=material("preview."+key,cfg["color"],cfg["roughness"],cfg["metalness"])
        p=part["position"]
        coords=list(zip(*[iter(p)]*3))
        for a,b,c in zip(*[iter(part["index"])]*3):
            g.face(key,[coords[a],coords[b],coords[c]])
    # Source kits may contain paired double-sided faces. Retain their authored topology.
    mesh=bpy.data.meshes.new("preview."+name)
    coords,faces,slots=[],[],[]
    for slot,(key,polygons) in enumerate(g.faces.items()):
        mesh.materials.append(mats[key])
        for tri in polygons:
            faces.append(tuple(range(len(coords),len(coords)+3)))
            coords.extend(tri)
            slots.append(slot)
    mesh.from_pydata(coords,[],faces)
    mesh.polygons.foreach_set("material_index",slots)
    mesh.update()
    return mesh


def photographs(objects,directory):
    studio=bpy.data.scenes.new("Двор и улица")
    bpy.context.window.scene=studio
    studio.render.engine="CYCLES"
    studio.cycles.samples=12
    studio.cycles.use_denoising=True
    studio.render.resolution_percentage=100
    studio.render.image_settings.color_mode="RGB"
    studio.world=bpy.data.worlds.new("Дневной свет")
    studio.world.use_nodes=True
    sky=next(n for n in studio.world.node_tree.nodes if n.type=="BACKGROUND")
    sky.inputs[0].default_value=(.83,.90,1,1)
    sky.inputs[1].default_value=.54

    def link(name,data):
        ob=bpy.data.objects.new(name,data)
        studio.collection.objects.link(ob)
        return ob
    light=bpy.data.lights.new("Солнце","SUN")
    light.energy=3.1
    light.angle=math.radians(7)
    sun=link("Солнце",light)
    sun.rotation_euler=Vector((.67,.75,-1.31)).to_track_quat("-Z","Y").to_euler()
    camera=bpy.data.cameras.new("Обзор")
    eye=link("Обзор",camera)
    studio.camera=eye
    pool={name:ob.data for name,ob in objects.items()}
    for kind,name in (("housing-ru-v1","Gable_A"),("trees-ru-v2","Birch"),("trees-ru-v2","Shrub")):
        pool[name]=preview_source(studio,kind,name)
    actor_colors={"boots":(.048,.043,.034),"trousers":(.058,.095,.13),
                  "coat":(.60,.193,.056),"skin":(.65,.39,.24),"hair":(.095,.065,.04)}
    person=mesh_object(studio,"Человек 1,80 м",scale_person(),
                       {k:material(k,c,.85,0) for k,c in actor_colors.items()})
    pool["person"]=person.data
    bpy.data.objects.remove(person,do_unlink=True)
    terrain_colors={"backdrop":(.40,.439,.409),"edge":(.251,.267,.222),
                    "grass":(.30,.397,.201),"earth":(.213,.137,.091),
                    "gravel":(.494,.465,.379),"concrete":(.49,.49,.445),
                    "asphalt":(.206,.227,.225),"curb":(.61,.60,.52),
                    "rubber":(.42,.255,.161),"grass_dark":(.21,.31,.15)}
    terrain={k:material("set."+k,c,.94,0) for k,c in terrain_colors.items()}
    for k in ("grass","earth","gravel","asphalt","rubber"):
        mat=terrain[k]
        tree=mat.node_tree
        bsdf=next(n for n in tree.nodes if n.type=="BSDF_PRINCIPLED")
        nodes=tree.nodes
        noise=nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value=3 if k=="grass" else 15
        tree.links.new(nodes.new("ShaderNodeTexCoord").outputs["Object"],noise.inputs["Vector"])
        ramp=nodes.new("ShaderNodeValToRGB")
        for el,gain in zip(ramp.color_ramp.elements,(.82,1.13)):
            el.color=(*(v*gain for v in terrain_colors[k]),1)
        tree.links.new(noise.outputs["Fac"],ramp.inputs[0])
        tree.links.new(ramp.outputs["Color"],bsdf.inputs["Base Color"])
    active=[]

    def tile(key,x,y,w,d,top=0,bottom=-.045):
        g=Geometry()
        box(g,key,x,y,bottom,top,w,d)
        ob=mesh_object(studio,key,g,terrain)
        active.append(ob)
        return ob
    tile("backdrop",0,0,420,420,-.34,-.38)
    active.clear()

    def put(name,x,y,angle=0,scale=(1,1,1),color=None):
        ob=link(name,pool[name])
        ob.location=(x,y,0)
        ob.rotation_euler.z=angle
        ob.scale=scale
        active.append(ob)
        if color:
            key,rgb=color
            slot=next(s for s in ob.material_slots if s.name==key)
            mat=slot.material.copy()
            slot.link="OBJECT"
            mat.diffuse_color=(*rgb,1)
            next(n for n in mat.node_tree.nodes if n.type=="BSDF_PRINCIPLED").inputs["Base Color"].default_value=(*rgb,1)
            slot.material=mat
        return ob

    def shot(stem,center,direction,scale,aspect=(1440,960)):
        target=Vector(center)
        eye.location=target+Vector(direction).normalized()*65
        eye.rotation_euler=(target-eye.location).to_track_quat("-Z","Y").to_euler()
        camera.type="ORTHO"
        camera.ortho_scale=scale
        studio.render.resolution_x,studio.render.resolution_y=aspect
        studio.render.filepath=str(directory/(stem+".png"))
        bpy.ops.render.render(write_still=True,scene=studio.name)
    def clear():
        for ob in active:
            bpy.data.objects.remove(ob,do_unlink=True)
        active.clear()

    directory.mkdir(exist_ok=True,parents=True)
    for style in FENCES:
        # Skip precisely the initial post of the first span after the gate.
        # Its reserved 8 cm occupy the right jamb of the gate instead.
        leaf=Model()
        fence_leaf(leaf,style,POST,2.5,True)
        ob=mesh_object(studio,"Shared jamb",leaf,{k:bpy.data.materials[k] for k in leaf.faces})
        if style=="FenceMesh":
            texture_net(ob,[])
        pool["shared"]=ob.data
        bpy.data.objects.remove(ob,do_unlink=True)
        def run(x,y,angle,length):
            for w in run_lengths(length):
                put(style+"_Span",x,y,angle,(w/2.5,1,1))
                x+=w*math.cos(angle)
                y+=w*math.sin(angle)
        tile("edge",0,-.8,21.5,27.9,-.04,-.30)
        tile("grass",0,0,20.9,25.9,-.014)
        tile("gravel",0,-13.62,21.46,2.13,-.011)
        tile("gravel",-1.96,-8.10,3.98,8.77,-.005)
        tile("gravel",-1.96,.40,.93,11,-.004)
        tile("gravel",2.28,4.76,8.46,.83,-.003)
        for i in range(8):
            tile("concrete",-1.91,-12.28+i*.93,.86,.73,.004)
        run(-10,-12.5,0,6)
        put(style+"_Gate",-4,-12.5)
        put("shared",-POST,-12.5)
        run(2.5-POST,-12.5,0,10-(2.5-POST))
        run(10,-12.5,PI/2,25)
        run(10,12.5,PI,20)
        run(-10,12.5,-PI/2,25)
        put("Gable_A",-6.10,7.52)
        put("YardShed",-6.45,.15)
        put("WoodPile",-3.65,.44,.05)
        tile("gravel",-4.12,3.80,4.42,.79,-.003)
        put("YardBathhouse",-.61,8.65)
        put("YardGreenhouse",6.84,6.35)
        put("YardWell",3.06,-2.96)
        for x in (4.81,6.22,7.64):
            tile("earth",x,-4.17,.93,4.82,-.002)
            for j in range(6):
                put("Shrub",x,-6.12+.77*j,j*.8,(.54,.62,.48))
        put("Birch",-8.1,-5.73,-.4,(2.15,2.15,2.15))
        for j in range(4):
            put("Shrub",-7.49+j*1.01,-9.13,.4*j)
        put("person",-4.67,-13.24,-.18)
        shot(style+"-lot",(0,-.9,.45),(13,-29,19.5),36.4)
        shot(style+"-gate",(-2.10,-12.40,1.13),(1.8,-10,3.25),9.8,(1440,720))
        clear()

    tile("edge",0,0,29,15.5,-.06,-.30)
    tile("asphalt",0,0,28.92,15.42,-.009,-.09)
    tile("gravel",0,3.02,27.7,7.05,-.003)
    gates=[(.145,.25,.249),(.301,.16,.102),(.262,.29,.24),(.12,.197,.244),
           (.36,.26,.149),(.235,.307,.226),(.317,.168,.119),(.166,.239,.272)]
    for i,rgb in enumerate(gates):
        put("GarageBox",-10.5+3*i,3.25,color=("gate",rgb))
    for x in (5.37,8.84):
        put("GarageShell",x,-4.26)
    put("person",-2.24,-1.04,.32)
    shot("Garages",(.24,0,1.0),(10,-29,14),34.8)
    clear()

    tile("edge",0,0,20,13.6,-.08,-.30)
    tile("grass",0,0,19.94,13.54,-.038,-.085)
    tile("rubber",-.16,0,16.7,11.26,-.018)
    for name,x,y,angle in (("Swing",-5.36,3.14,0),("PlaygroundSet",.0,3,.12),
                           ("HorizontalBar",5.51,3.13,-.08),("Sandbox",-5.60,-2.7,0),
                           ("Carousel",-.52,-2.90,0),("Slide",5.09,-2.37,-.31)):
        put(name,x,y,angle)
    put("person",2.54,-4.11,-.26)
    put("Birch",-8.77,4.82,.73,(2,2,2))
    for x in (-7,-4,3.4,6.8):
        put("Shrub",x,6.27)
    shot("Playground",(0,0,1.08),(8.4,-22,12.3),25.6)
    clear()

    tile("edge",0,0,19,11,-.07,-.30)
    tile("grass",0,2.33,18.9,6.25,-.027,-.08)
    tile("asphalt",0,-3.69,18.92,3.55,-.066,-.09)
    tile("concrete",0,-.75,18.92,2.28,-.01)
    tile("curb",0,-1.95,18.94,.17,.012)
    tile("gravel",-4.21,1.58,3.62,2.87,-.005)
    tile("concrete",4.56,2.55,3.04,3.67,-.005)
    for x in (-7,-2.1,2.8,7.7):
        tile("curb",x,-4.13,2.52,.088,-.059,-.067)
    put("Kiosk",-4.21,1.61)
    put("Transformer",4.56,2.71)
    put("Bench",-.42,-.17)
    put("Trash",1.02,-.27)
    for x in (-7.18,7.26):
        put("StreetLamp",x,-1.48)
    put("Birch",-.34,3.35,.64,(2.6,2.6,2.6))
    put("Shrub",2.1,3.54,.2,(1.5,1.4,1.3))
    put("person",-2.03,-.80,.31)
    shot("Street",(0,.21,3.07),(7.1,-28,12.3),24.4)
    clear()


SIZES={"YardShed":(3,2.2,2.3),"YardBathhouse":(3.5,3,2.8),"YardGreenhouse":(3,6,2.1),
       "WoodPile":(2,.6,1),"GarageBox":(3,6,2.6),"GarageShell":(3,5.5,2.1),
       "PlaygroundSet":(4,4,3.05),"Bench":(1.8,.76,.98),
       "Transformer":(2.5,2,2.6),"Kiosk":(3,2,2.8)}


def verify(directory):
    bundle=json.loads((directory/(NAME+".mesh.json")).read_bytes())
    data=(directory/(NAME+".glb")).read_bytes()
    assert data[:4]==b"glTF" and struct.unpack_from("<II",data,4)==(2,len(data))
    size,kind=struct.unpack_from("<I4s",data,12)
    assert kind==b"JSON"
    gltf=json.loads(data[20:20+size])
    nodes={n["name"]:n for n in gltf["nodes"]}
    mats={m["name"]:m for m in gltf["materials"]}
    assert set(nodes)==set(bundle["assets"])==set(bundle["collision"])==set(bundle["meta"])
    assert len(nodes)==27
    for name,node in nodes.items():
        assert not any(k in node for k in ("matrix","translation","rotation","scale"))
        prims=gltf["meshes"][node["mesh"]]["primitives"]
        actual=sum(gltf["accessors"][p["indices"]]["count"]//3 for p in prims)
        assert actual==bundle["meta"][name]["triangles"]
        assert json.loads(node["extras"]["collision"])==bundle["collision"][name]
        if name in SIZES:
            bb=bundle["meta"][name]["bbox"]
            assert all(abs(bb[i+3]-bb[i]-t)<.0001 for i,t in enumerate(SIZES[name])),(name,bb)
        if name.startswith("FenceMesh") and not name.endswith("Post"):
            net=next(p for p in prims if gltf["materials"][p["material"]]["name"]=="net")
            assert "TEXCOORD_0" in net["attributes"]
        if name=="StreetLamp":
            bb=bundle["meta"][name]["bbox"]
            assert -1.8<=bb[1]<=-1.5 and 8<=bb[5]<=9
    assert mats["glass_clear"]["alphaMode"]==mats["net"]["alphaMode"]=="BLEND"
    assert "baseColorTexture" in mats["net"]["pbrMetallicRoughness"]
    assert all("bufferView" in image for image in gltf["images"])
    assert max(mats["lamp_glow"]["emissiveFactor"])>0
    for length in (10,10.01,12.49,20,25,29.99,30):
        widths=run_lengths(length)
        assert abs(sum(widths)-length)<1e-7 and all(1.25<=w<=2.5 for w in widths)
    return bundle


def report(directory,bundle,photos):
    lines=["# Двор и улица", "",
           "27 моделей. Единица длины — метр, земля на Z = 0, фасад обращён к −Y. "
           "Начало обычной модели находится в центре основания, у фонаря — на оси опоры. "
           "В GLB применяется стандартная ось glTF Y вверх. В Blender объекты расставлены на обзорном листе, "
           "их локальные координаты совпадают с координатами mesh.json.", "",
           "## Стыковка заборов", "",
           "1. Локальная ось пролёта идёт по +X, линия установки — Y = 0. "
           "У модуля `_Span` левая грань начального столба лежит на X = 0. Столб занимает первые 0,08 м. "
           "Полотно заканчивается на X = 2,5, следующий пролёт начинается там же. "
           "У замкнутой ломаной новый участок начинается в вершине с поворотом вокруг Z.",
           "2. У открытой цепочки поставьте `_Post` в её конечную точку. Если внешний габарит "
           "должен включать замыкающий столб, заранее вычтите из длины цепочки 0,08 м.",
           "3. У `_Gate` ширина 4,0 м по внешним граням. Калитка занимает первый метр, затем идут "
           "две створки по 1,5 м. Это номинальные размеры секций вместе с опорами. "
           "Последний слева пролёт заканчивается на X = 0 ворот.",
           "4. Справа можно приставить целый пролёт в X = 4,0 — рядом окажутся две самостоятельные стойки. "
           "Для общей стойки, как на снимках, поставьте первый полный пролёт в X = 3,92 и пропустите "
           "начальные индексы столба. Их число для каждого материала дано в `meta[Span].leadingPostIndexCount`. "
           "Остальные материалы рисуются с индекса 0. Полотно начнётся ровно на X = 4,0. "
           "Коллизии ворот и этого пролёта перекрываются только на ширину стойки.",
           "5. Для остатка длиной d задайте scaleX = d / 2,5. Если остаток короче 1,25 м, "
           "разделите его и предыдущие 2,5 м на два равных пролёта. Например, на 6 м идут "
           "2,5 + 1,75 + 1,75 м. Тем же масштабом преобразуйте локальные коробки, затем "
           "примените поворот и перенос к их восьми углам.", "",
           "## Геометрия", "",
           "Границы измерены по позициям вершин в mesh.json. Треугольники подсчитаны по индексам "
           "и сверены с примитивами GLB. Каждая коробка в `collision[имя]` содержит "
           "`[x0, y0, z0, x1, y1, z1]`. Для стоек, перекладин, навесов и игровой мебели "
           "используются раздельные приближённые коробки.", "",
           "| Модель | X, м | Y, м | Z, м | Треугольники | Коробки |",
           "|---|---:|---:|---:|---:|---:|"]
    for name,info in bundle["meta"].items():
        bb=info["bbox"]
        axes=[f"{bb[i]:.3f} … {bb[i+3]:.3f}" for i in range(3)]
        lines.append("| "+" | ".join([name,*axes,str(info["triangles"]),str(len(bundle["collision"][name]))])+" |")
    lines+=["", "## Материалы и размещение", "",
            "- `panel` задаёт окраску профлиста, `gate` — металлических ворот бокса. "
            "Перекрашивайте материал экземпляра. У ряда из восьми боксов шаг 3 м по X и общая длина 24 м.",
            "- `glass_clear.opacity` задаёт прозрачность поликарбоната. У рабицы плоская двусторонняя "
            "геометрия с UV и встроенным повторяемым RGBA PNG в `materials.net.baseColorTexture`. "
            "Для mesh.json используйте атрибут `uv`, повтор по обеим осям и альфа-канал изображения. "
            "Для тонких окрашенных листов учитывайте `doubleSided`. В GLB и Blender эти материалы уже настроены.",
            "- У фонаря край плафона находится в Y = −1,74 м, верх — на высоте 8,49 м. "
            "Материал `lamp_glow` содержит цвет и коэффициент свечения.", ""]
    if photos:
        views=NAME+"-views/"
        lines+=["## Снимки", "",
                "Рост человека на каждом снимке — 1,80 м. Три участка имеют размер 20 × 25 м по осевым "
                "линиям оград. Жилой дом и зелень в кадре взяты из библиотек housing и trees.", "",
                "| Ограда | Весь участок | Калитка и ворота |","|---|---|---|"]
        for style,label in zip(FENCES,("Штакетник","Профлист","Рабица")):
            lines.append(f"| {label} | [Обзор]({views}{style}-lot.png) | [Вблизи]({views}{style}-gate.png) |")
        lines.extend(["",f"[Гаражный ряд]({views}Garages.png) · [Площадка]({views}Playground.png) · [Улица]({views}Street.png)", ""])
    (directory/(NAME+"-report.md")).write_text("\n".join(lines)+"\n",encoding="utf8")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,default=OUT)
    parser.add_argument("--skip-photos",action="store_true")
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    directory=args.out.resolve()
    directory.mkdir(parents=True,exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene
    scene.name=NAME
    scene.unit_settings.system="METRIC"
    objects,bundle=make_library(scene)
    scene["meta"]=json.dumps(bundle["meta"],separators=(",",":"))
    (directory/(NAME+".mesh.json")).write_text(json.dumps(bundle,separators=(",",":")),encoding="utf8")
    bpy.ops.export_scene.gltf(filepath=str(directory/(NAME+".glb")),export_format="GLB",export_extras=True,
                              use_active_scene=True,export_yup=True)
    # The .blend is an editable library sheet, while every GLB node has an identity transform.
    for i,ob in enumerate(objects.values()):
        ob.location=((i%6-2.5)*6.5,(i//6-2)*8,0)
    for area in bpy.context.screen.areas:
        if area.type=="VIEW_3D":
            space=area.spaces.active
            space.region_3d.view_location=(0,0,.8)
            space.region_3d.view_distance=51
            space.region_3d.view_rotation=Vector((-.28,1,-.77)).to_track_quat("-Z","Y")
            space.shading.color_type="MATERIAL"
            space.overlay.show_overlays=False
    bpy.context.preferences.filepaths.save_version=0
    bpy.context.preferences.filepaths.file_preview_type="NONE"
    bpy.ops.wm.save_as_mainfile(filepath=str(directory/(NAME+".blend")),compress=True)
    bundle=verify(directory)
    if not args.skip_photos:
        photographs(objects,directory/(NAME+"-views"))
    report(directory,bundle,not args.skip_photos)


if __name__=="__main__":
    main()
