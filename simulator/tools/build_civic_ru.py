"""Build the standalone civic library. From simulator/ run
blender -b --factory-startup --python-exit-code 1 -P tools/build_civic_ru.py
Optional arguments after -- are --out DIRECTORY and --skip-photos.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_town_ru import Geometry, arch, box, facade, material, panel, rect, rectangle, rod, scale_person
from build_housing_ru import mesh_parts

SIM = Path(__file__).resolve().parents[1]
NAME = "civic-ru-v1"
PROPS = SIM / "public/assets/models/props"
WALL, TRIM, BASE, ROOF = "wall", "trim", "plinth", "roof"
LIT, DARK, METAL, DOOR = "glass_lit", "glass_dark", "metal", "door"
TEAL, BRICK = "tile_accent", "brick_accent"
BLUE, GREEN, WOOD, BOARD = "enamel_blue", "paint_sage", "timber", "board_grey"


def block(g, key, left, right, front, back, low, high):
    box(g, key, (left+right)/2, (front+back)/2, low, high, right-left, back-front)


def shell(g, extent, height, key=WALL, foot=.42):
    l, r, f, b = extent
    block(g, BASE, l,r,f,b,0,foot)
    block(g, key, l,r,f,b,foot,height)


def deck(g, extent, z, edge=TRIM, over=.13, thick=.25):
    l, r, f, b = extent
    block(g, edge, l-over,r+over,f-over,b+over,z,z+thick)
    block(g, ROOF, l-over+.065,r+over-.065,f-over+.065,b+over-.065,z+thick,z+thick+.07)


def prism(g, key, profile, a, b, along_y=True):
    """Extrude a counterclockwise elevation, seen from the front or right."""
    def ring(t):
        return [(u,t,z) if along_y else (t,u,z) for u,z in profile]
    near, far = (ring(b),ring(a)) if along_y else (ring(a),ring(b))
    g.loft(key, [near,far])


def pitched(g, extent, eave, peak, along_y=False, wall=WALL, roofing=ROOF, over=.24, seams=0):
    l,r,f,b = extent
    lo,hi,a,c = (l,r,f,b) if along_y else (f,b,l,r)
    mid = (lo+hi)/2
    prism(g, wall, [(lo,eave),(hi,eave),(mid,peak)],a,c,along_y)
    low = eave-over*(peak-eave)/(hi-mid)
    for p,q,h,k in ((lo-over,mid,low,peak),(mid,hi+over,peak,low)):
        prism(g,roofing,[(p,h),(q,k),(q,k+.12),(p,h+.12)],a-over,c+over,along_y)
    for i in range(seams):
        t = a+(i+.5)*(c-a)/seams
        for u in (lo-over,hi+over):
            def pt(v,h):
                return (v,t,h) if along_y else (t,v,h)
            rod(g,roofing,pt(mid,peak+.135),pt(u,low+.135),.024,4)


def front(x,y):
    return facade(x,y,0,-1)


def pane(g,key,p,l,r,z,h,depth=.025):
    panel(g,key,p,rectangle(l,r,z,h),depth)


def window(g,p,w,sill,h,n=2,glass=LIT,frame=TRIM,bar=.085,transom=True):
    """A projecting bevel around a recessed glass face and narrow muntins."""
    a = w/2
    outer = rectangle(-a-bar,a+bar,max(0,sill-bar),sill+h+bar)
    inner = rectangle(-a,a,sill,sill+h)
    for j in range(4):
        k = (j+1)%4
        g.face(frame,[p(*outer[j],.018),p(*outer[k],.018),p(*inner[k],.093),p(*inner[j],.093)])
    panel(g,glass,p,inner,.044)
    for j in range(1,n):
        x = -a+w*j/n
        pane(g,frame,p,x-bar*.38,x+bar*.38,sill,sill+h,.075)
    if transom:
        z = sill+.70*h
        pane(g,frame,p,-a,a,z,z+bar*.68,.078)


def entry(g,p,w,z=.14,h=2.35):
    window(g,p,w,z,h,2,DOOR,METAL)
    for side in (-1,1):
        center = side*w/4
        pane(g,DARK,p,center-w*.202,center+w*.202,z+.43,z+h-.22,.085)
        pane(g,TRIM,p,side*w*.072-.023,side*w*.072+.023,z+.76,z+1.16,.096)


def steps(g,x,y,w,n=3,rise=.14,run=.32):
    for j in range(n):
        block(g,BASE,x-w/2,x+w/2,y-(n-j)*run,y-(n-j-1)*run,0,(j+1)*rise)


def gate(g,p,w,z,h):
    window(g,p,w,z,h,1,ROOF,METAL,.13,False)
    for i in range(1,7):
        zh = z+h*i/7
        pane(g,METAL,p,-w/2,w/2,zh,zh+.045,.074)
    for i in range(4):
        x = (i-1.5)*w*.22
        pane(g,DARK,p,x-w*.088,x+w*.088,z+h*.59,z+h*.73,.08)


def roof_plant(g,x,y,z,w=2,d=1.3,h=.85):
    box(g,BASE,x,y,z,z+.12,w+.22,d+.22)
    box(g,METAL,x,y,z+.12,z+h,w,d)
    for i in range(3):
        pane(g,BASE,front(x,y-d/2),-w*.4,w*.4,z+h*(.31+i*.19),z+h*(.39+i*.19))
    box(g,TRIM,x,y,z+h,z+h+.07,w+.08,d+.08)


def parapet(g,extent,z,h=.24):
    l,r,f,b=extent
    for a,c in ((f,f+.13),(b-.13,b)):
        block(g,METAL,l,r,a,c,z,z+h)
    for a,c in ((l,l+.13),(r-.13,r)):
        block(g,METAL,a,c,f+.13,b-.13,z,z+h)


def flag(g,x,y,h):
    rod(g,METAL,(x,y,0),(x,y,h),.062,8)
    for i,key in enumerate(("signal_red",BLUE,TRIM)):
        z = h-1.15+i*.33
        for a,b,dy,ey,dz,ez in ((0,.84,0,.17,0,.06),(.84,1.68,.17,-.08,.06,-.07)):
            points=[(x+a,y+dy,z+dz),(x+b,y+ey,z+ez),(x+b,y+ey,z+ez+.33),(x+a,y+dy,z+dz+.33)]
            g.face(key,points)
            g.face(key,[(u,v+.012,w) for u,v,w in points[::-1]])


def school(g):
    main = (-15.84,16.08,-1.95,7.82)
    gym = (6.25,16.05,-9.12,-1.94)
    shell(g,main,10.68)
    deck(g,main,10.68,TEAL,.16,.47)
    shell(g,gym,5.6,TEAL)
    pitched(g,gym,5.6,6.55,False,TEAL,ROOF,.17)
    for side,y in ((-1,-1.95),(1,7.82)):
        for story in range(3):
            z = 1.05+3.23*story
            for x in (-12.4,-6.35,-.3,5.75,11.8):
                if side==-1 and ((story==0 and x in (-.3,5.75,11.8)) or (story==1 and x>=5.75)):
                    continue
                window(g,facade(x,y,0,side),4.92,z,1.82,3)
            if side==-1:
                pane(g,TEAL,front(-9.4,y),-.31,.31,z-.25,z+1.82)
    for y in (.65,5.4):
        for z in (1.05,4.28,7.51):
            window(g,facade(-15.84,y,-1,0),2.9,z,1.82)
            window(g,facade(16.08,y,1,0),2.9,z,1.82)
    for x in (8.0,11.15,14.3):
        window(g,front(x,-9.12),2.37,2.5,2.35,2,DARK)
    for y in (-7.4,-4.1):
        window(g,facade(16.05,y,1,0),2.3,2.5,2.35,2,DARK)
    entry(g,front(.6,-1.95),3.4,.42)
    steps(g,.6,-1.95,5.1)
    deck(g,(-2.3,5.95,-5.1,-1.95),3.24,TEAL)
    for x in (-2.05,5.68):
        box(g,BRICK,x,-4.83,0,3.24,.38,.38)
    for x in (-12.3,6.3):
        roof_plant(g,x,5.12,11.22,1.50,.81,.52)
    parapet(g,main,11.22,.14)
    for x in (-15.22,-3.58,15.47):
        box(g,METAL,x,7.89,.24,10.76,.12,.12)
    # Glazed ceramic mosaic beside the sheltered school entrance.
    p=front(-2.92,-1.95)
    for row in range(5):
        for col in range(3):
            u=col*.33
            z=.61+row*.47
            key=(TEAL,"ochre",BRICK)[(col+row//2)%3]
            pane(g,key,p,u,u+.315,z,z+.45,.035)
    flag(g,-4.4,-5.8,9.9)


def hospital(g):
    core = (-5.4,5.4,-6.3,11.8)
    shell(g,core,19.8)
    deck(g,core,19.8,METAL,.16,.5)
    for l,r in ((-17.8,-5.4),(5.4,17.8)):
        wing=(l,r,-3.6,10.55)
        shell(g,wing,13.42)
        deck(g,wing,13.42,TEAL)
        cx=(l+r)/2
        for floor in range(4):
            z=1.25+floor*3.18
            for side,y in ((-1,-3.6),(1,10.55)):
                for offset in (-3.85,0,3.85):
                    window(g,facade(cx+offset,y,0,side),2.55,z,1.65)
            s=-1 if l<0 else 1
            for y in (-.9,3.5,7.82):
                window(g,facade(l if s<0 else r,y,s,0),2.65,z,1.65)
        roof_plant(g,cx,6.8,13.74)
        parapet(g,wing,13.74)
    for y,s in ((-6.3,-1),(11.8,1)):
        window(g,facade(-1.8,y,0,s),4.05,1.0,18.22,3,DARK,METAL,.16,False)
        for i in range(6):
            z=1.25+i*3.07
            pane(g,TEAL,facade(-1.8,y,0,s),-2.05,2.05,z,z+.24,.082)
            # Opaque edges of the stair flights seen behind the curtain wall.
            a,b=(-1.94,1.94) if i%2 else (1.94,-1.94)
            stroke(g,METAL,facade(-1.8,y,0,s),(a,z+.25),(b,z+2.85),.095,.060)
            window(g,facade(3.0,y,0,s),2.42,z,1.64)
    for s in (-1,1):
        for y in (0,5.3,9.4):
            for z in (14.1,17.12):
                window(g,facade(s*5.4,y,s,0),2.4,z,1.64)
    vestibule=(-4.7,4.7,-9.15,-6.3)
    shell(g,vestibule,3.48,TEAL,.52)
    deck(g,(-5.15,5.15,-10,-6.3),3.48,METAL)
    entry(g,front(-.75,-9.15),3.65,.52,2.65)
    window(g,front(3,-9.15),1.65,1,1.87,1,DARK)
    pane(g,TRIM,front(-3.6,-9.15),-.63,.63,1.6,2.08,.05)
    block(g,BASE,-4.7,4.7,-10.77,-9.15,0,.52)
    steps(g,-.75,-10.77,3.7,4,.13,.3)
    # The wheelchair ramp joins the landing at the same height.
    prism(g,BASE,[(4.7,0),(11.5,0),(11.5,.04),(4.7,.52)],-10.77,-9.15)
    for y in (-10.7,-9.22):
        for x in (4.75,7.0,9.25,11.4):
            z=.52-(x-4.7)*.48/6.8
            rod(g,METAL,(x,y,z),(x,y,z+.90),.035)
        rod(g,METAL,(4.75,y,1.42),(11.4,y,.95),.045)
    for y in (5.7,8.6):
        roof_plant(g,.72,y,20.37,1.45,1.04,.56)
    parapet(g,core,20.37)


def disc(g,key,p,x,z,r,depth,n=32):
    panel(g,key,p,[(x+r*math.cos(i*math.tau/n),z+r*math.sin(i*math.tau/n)) for i in range(n)],depth)


def stroke(g,key,p,a,b,width,depth):
    dx,dz=b[0]-a[0],b[1]-a[1]
    s=width/(2*math.hypot(dx,dz))
    ox,oz=-dz*s,dx*s
    panel(g,key,p,[(a[0]-ox,a[1]-oz),(b[0]-ox,b[1]-oz),(b[0]+ox,b[1]+oz),(a[0]+ox,a[1]+oz)],depth)


def station(g):
    hall=(-2.38,2.38,-3.23,1.84)
    shell(g,hall,5.88,"ochre")
    pitched(g,hall,5.88,8.19,True,"ochre","roof_green",.17)
    for l,r in ((-6.2,-2.38),(2.38,6.2)):
        wing=(l,r,-2.31,1.68)
        shell(g,wing,3.56,"ochre")
        pitched(g,wing,3.56,4.48,False,"ochre","roof_green",.19)
        for x in (l+.95,r-.95):
            window(g,front(x,-2.31),1.12,.86,1.98)
            window(g,facade(x,1.68,0,1),1.12,.86,1.98)
        s=-1 if l<0 else 1
        window(g,facade(l if s<0 else r,-.3,s,0),1.6,.86,1.98)
    p=front(0,-3.23)
    for x in (-2.17,2.17):
        box(g,TRIM,x,-3.25,.42,5.91,.29,.24)
        box(g,TRIM,x,-3.25,5.62,5.95,.45,.33)
    block(g,TRIM,-2.4,2.4,-3.38,-3.22,5.76,5.94)
    entry(g,p,2.4,.42,2.58)
    steps(g,0,-3.23,3.48)
    panel(g,TRIM,p,arch(1.45,3.26,4.01,16),.047)
    panel(g,DARK,p,arch(1.30,3.38,4.01,16),.060)
    pane(g,TRIM,p,-1.31,1.31,3.98,4.06,.075)
    for deg in (32,61,90,119,148):
        a=math.radians(deg)
        stroke(g,TRIM,p,(0,4.02),(1.30*math.cos(a),4.02+1.30*math.sin(a)),.052,.084)
    for x in (-.64,0,.64):
        pane(g,TRIM,p,x-.026,x+.026,3.38,4.02,.080)
    for x in (-1.75,-1.25,-.75,-.25,.25,.75,1.25,1.75):
        box(g,TRIM,x,-3.35,5.55,5.78,.17,.14)
    for s in (-1,1):
        stroke(g,TRIM,p,(s*2.32,5.98),(0,8.14),.104,.17)
        for x in (3.37,5.25):
            box(g,TRIM,x*s,-2.37,.71,.82,1.55,.22)
    disc(g,"roof_green",p,0,6.65,.73,.12)
    disc(g,TRIM,p,0,6.65,.62,.13)
    for i in range(12):
        a=i*math.tau/12
        stroke(g,BASE,p,(.48*math.sin(a),6.65+.48*math.cos(a)),(.56*math.sin(a),6.65+.56*math.cos(a)),.043,.15)
    for end in ((-.27,6.85),(.37,6.98)):
        stroke(g,DOOR,p,(0,6.65),end,.062,.155)
    entry(g,facade(0,1.84,0,1),2.3,.14)
    deck(g,(-6.14,6.14,1.64,3.02),2.96,"roof_green",.12,.14)
    for x in (-5.85,-2,2,5.85):
        box(g,"roof_green",x,2.82,0,2.96,.11,.11)
        rod(g,"roof_green",(x,2.82,2.35),(x+.42,2.82,2.96),.044)


def cottage(g):
    body=(-2.70,2.70,-2.06,2.18)
    shell(g,body,2.73,"timber_honey",.28)
    pitched(g,body,2.73,4.32,True,"timber_honey","roof_green",.27,7)
    for y,s in ((-2.06,-1),(2.18,1)):
        p=facade(0,y,0,s)
        for i in range(12):
            z=.4+i*.194
            pane(g,WOOD,p,-2.7,2.7,z,z+.022)
        for x in ((-1.78,-.13) if s==-1 else (-1.75,0,1.75)):
            wp=facade(x,y,0,s)
            window(g,wp,.72,.87,1.17,2,LIT,TRIM,.09)
            for side in (-1,1):
                pane(g,GREEN,wp,side*.57-.11,side*.57+.11,.83,2.09,.08)
                for z in (.98,1.83):
                    pane(g,TRIM,wp,side*.57-.1,side*.57+.1,z,z+.035,.086)
            panel(g,TRIM,wp,[(-.59,2.09),(.59,2.09),(.54,2.22),(.29,2.22),(0,2.41),(-.29,2.22),(-.54,2.22)],.09)
            pane(g,GREEN,wp,-.47,.47,.69,.79,.11)
    for s in (-1,1):
        p=facade(2.70*s,.06,s,0)
        for i in range(12):
            pane(g,WOOD,p,-2.11,2.11,.4+i*.194,.422+i*.194)
        for y in (-.94,1.14):
            window(g,facade(2.70*s,y,s,0),.80,.86,1.18)
        for y in (-1.97,.48,2.08):
            box(g,WOOD,2.70*s,y,.29,2.74,.13,.16)
    p=front(0,-2.06)
    window(g,p,.65,3.01,.68,2,DARK)
    panel(g,TRIM,p,[(-.50,3.75),(.50,3.75),(0,4.06)],.07)
    door=front(1.62,-2.06)
    pane(g,WOOD,door,-.54,.54,.28,2.31,.08)
    pane(g,GREEN,door,-.44,.44,.30,2.22,.097)
    for z,h in ((.46,.58),(1.29,.66)):
        for x in (-.21,.21):
            pane(g,"roof_green",door,x-.15,x+.15,z,z+h,.105)
            pane(g,GREEN,door,x-.12,x+.12,z+.035,z+h-.035,.113)
    pane(g,TRIM,door,.30,.35,1.06,1.19,.12)
    block(g,WOOD,.82,2.46,-3.13,-2.06,0,.28)
    steps(g,1.64,-3.13,1.62,2,.14,.28)
    for x in (.89,2.38):
        box(g,GREEN,x,-3.12,.28,2.35,.12,.12)
    pitched(g,(.77,2.5,-3.28,-2.04),2.35,2.83,True,GREEN,"roof_green",.12)
    block(g,BRICK,1.21,1.57,.65,1.11,3.45,4.32)
    block(g,BASE,1.15,1.63,.59,1.17,4.32,4.45)


def fire_station(g):
    main=(-6.6,11.83,-6.53,6.95)
    shell(g,main,5.67,BRICK)
    pitched(g,main,5.67,7.13,False,BRICK,ROOF,.16,10)
    for x in (-3.35,2.52,8.42):
        p=front(x,-6.53)
        gate(g,p,4.55,.08,4.25)
        # Shallow segmental brick lintel with individually turned voussoirs.
        for i in range(13):
            a,b=math.radians(60+i*60/13),math.radians(60+(i+.94)*60/13)
            panel(g,"ochre",p,[(r*math.cos(t),.47+r*math.sin(t)) for r,t in
                                ((4.63,a),(4.87,a),(4.87,b),(4.63,b))],.11)
        block(g,BASE,x-2.43,x+2.43,-7.5,-6.53,0,.065)
        window(g,facade(x,6.95,0,1),3.3,1.6,2.19,3)
    for y in (-4.05,.12,4.29):
        window(g,facade(11.83,y,1,0),2.50,1.62,2.19)
    # A narrow masonry tower opens onto a four-post observation gallery.
    tower=(-11.48,-6.6,-5.14,.05)
    cx,cy=-9.04,-2.545
    shell(g,tower,10.45,BRICK)
    entry(g,front(cx,-5.14),1.32,.14,2.4)
    for s in (-1,1):
        for z in (3.63,6.9):
            window(g,facade(cx,-5.14 if s<0 else .05,0,s),1.0,z,1.92,1,DARK)
            window(g,facade(-11.48 if s<0 else -6.6,cy,s,0),1.0,z,1.92,1,DARK)
    for z in (3.18,9.86):
        box(g,"ochre",cx,cy,z,z+.15,4.99,5.28)
    # Stepped corner brickwork and projecting pilasters frame the engine bays.
    for x in (-11.32,-6.75):
        for row in range(18):
            z=.55+row*.52
            box(g,"brick_fired",x,-5.17,z,z+.23,.44 if row%2 else .62,.13)
    for x in (-.51,5.53,11.38):
        box(g,"brick_fired",x,-6.58,.42,5.53,.50,.31)
        for z in (.51,4.76,5.26):
            box(g,"ochre",x,-6.6,z,z+.11,.65,.35)
    for x in (-5.8,-3.7,-1.6,.53,2.66,4.79,6.92,9.05,11.18):
        box(g,"brick_fired",x,-6.58,5.38,5.62,.80,.23)
    box(g,TRIM,cx,cy,10.45,10.82,5.69,5.97)
    for x in (cx-2.22,cx+2.22):
        for y in (cy-2.38,cy+2.38):
            box(g,BRICK,x,y,10.82,12.78,.37,.37)
    for s in (-1,1):
        for z in (11.24,11.77):
            box(g,METAL,cx,cy+s*2.46,z,z+.075,4.76,.08)
            box(g,METAL,cx+s*2.32,cy,z,z+.075,.08,4.96)
        for offset in (-1.5,-.75,0,.75,1.5):
            box(g,METAL,cx+offset,cy+s*2.46,10.82,11.79,.052,.052)
            box(g,METAL,cx+s*2.32,cy+offset,10.82,11.79,.052,.052)
    box(g,"roof_green",cx,cy,12.74,12.94,5.88,6.10)
    ring=rect(cx,cy,12.94,5.88,6.1)
    for j in range(4):
        g.face("roof_green",[ring[j],ring[(j+1)%4],(cx,cy,14.52)])
    rear=(-11.75,-6.6,.05,7.34)
    shell(g,rear,4.43,BRICK)
    deck(g,rear,4.43)
    for y in (2.08,5.4):
        window(g,facade(-11.75,y,-1,0),1.83,1.2,1.73)


def police(g):
    main=(-6.48,11.82,-2.45,6.82)
    shell(g,main,8.32)
    pitched(g,main,8.32,10.25,False,WALL,ROOF,.16,9)
    for y,s in ((-2.45,-1),(6.82,1)):
        for x in (-4.72,-1.12,2.48,6.08,9.68):
            for z in (1.10,5.07):
                if s==-1 and z<2 and x<8:
                    continue
                window(g,facade(x,y,0,s),2.14,z,1.96)
    for y in (-.27,4.52):
        for z in (1.10,5.07):
            window(g,facade(11.82,y,1,0),2.28,z,1.96)
    annex=(-6.48,8.13,-5.74,-2.45)
    shell(g,annex,3.66)
    deck(g,annex,3.66,METAL)
    for x in (-4.56,-1.18):
        window(g,front(x,-5.74),2.69,1.0,1.79,3,DARK)
    for x in (2.2,7.14):
        box(g,BLUE,x,-6.65,0,3.87,.37,2.39)
    block(g,BLUE,1.93,7.42,-8,-5.68,3.48,3.97)
    pane(g,TRIM,front(4.68,-8),-.63,.63,3.62,3.81,.012)
    entry(g,front(4.68,-5.74),2.15,.42)
    steps(g,4.68,-5.74,3.54)
    garage=(-11.84,-6.48,-4.87,5.5)
    shell(g,garage,4.13,BASE)
    deck(g,garage,4.13,BLUE)
    gate(g,front(-9.17,-4.87),3.97,.1,3.2)
    for y in (-2.04,2.59):
        window(g,facade(-11.84,y,-1,0),2.12,2.55,.88,2,DARK)


def restaurant(g):
    hall=(-7.72,2.9,-4.25,6.82)
    kitchen=(2.9,7.82,.17,6.82)
    shell(g,hall,4.30,"ochre")
    shell(g,kitchen,4.54,"ochre")
    deck(g,hall,4.30,"roof_green")
    deck(g,kitchen,4.54,"roof_green")
    window(g,front(-3.82,-4.25),6.42,.78,2.66,5,DARK,"roof_green")
    entry(g,front(1.25,-4.25),1.70,.18)
    for i in range(3):
        window(g,facade(-7.72,-2.26+i*3.33,-1,0),2.55,.82,2.49,2)
    window(g,facade(2.9,-2.14,1,0),3.2,.78,2.66,3,DARK)
    entry(g,facade(5.36,6.82,0,1),1.08)
    for x in (-5.05,-.90):
        window(g,facade(x,6.82,0,1),2.48,1.72,1.43)
    roof_plant(g,5.01,4.1,4.86,1.77,1.21,1.32)
    box(g,METAL,6.65,4.98,4.86,6.12,.49,.48)
    box(g,BASE,6.65,4.98,6.12,6.29,.76,.75)
    terrace=(-.12,7.9,-6.91,.17)
    block(g,WOOD,*terrace,0,.18)
    # The L-shaped veranda wraps the glazed corner of the dining room.
    for l,r,f,b in ((-.12,7.78,-6.82,-4.25),(2.9,7.78,-4.25,.17)):
        deck(g,(l,r,f,b),3.10,"roof_green",.085,.15)
    for x,y in ((.08,-6.55),(3.96,-6.55),(7.60,-6.55),(7.60,-3.30),(7.60,-.02)):
        box(g,"roof_green",x,y,.18,3.10,.12,.12)
    for x,y in ((5.55,-4.88),(5.38,-1.8)):
        box(g,WOOD,x,y,.91,.99,1.43,.81)
        box(g,METAL,x,y,.18,.91,.14,.17)
        for dy in (-.72,.72):
            box(g,WOOD,x,y+dy,.53,.61,1.3,.35)
            for dx in (-.43,.43):
                box(g,METAL,x+dx,y+dy,.18,.53,.09,.12)
    for i in range(12):
        l=-7.48+i*.6
        k="awning" if i%2==0 else TRIM
        prism(g,k,[(-5.53,2.98),(-4.25,3.77),(-4.25,3.85),(-5.53,3.09)],l,l+.6,False)
        pane(g,k,front(l+.3,-5.53),-.30,.30,2.79,3.09,.003)


def mall(g):
    main=(-24.8,24.8,-12.5,14.70)
    shell(g,main,8.08)
    deck(g,main,8.08,METAL,.18,.57)
    # Ceramic pilasters and clerestory band follow the shop window bays.
    for s in (-1,1):
        for i in range(3):
            x=s*(11.14+i*5.35)
            window(g,front(x,-12.5),4.86,.48,5.35,3,DARK,METAL,.14)
            pane(g,BRICK,front(x,-12.5),-2.64,2.64,6.02,7.95,.085)
            for dx in (-1.78,-.89,0,.89,1.78):
                pane(g,"ochre",front(x+dx,-12.5),-.044,.044,6.04,7.94,.092)
        for y in (-8.56,-1.60,5.36):
            window(g,facade(s*24.8,y,s,0),5.61,1.08,4.3,4,DARK,METAL)
    lantern=(-7.75,7.75,-14.42,-4.12)
    shell(g,lantern,11.20,TEAL,.24)
    window(g,front(0,-14.42),14.45,3.49,7.28,10,DARK,METAL,.17)
    for x in (-4.94,0,4.94):
        entry(g,front(x,-14.42),3.63,.09,3.04)
    for s in (-1,1):
        window(g,facade(s*7.75,-9.27,s,0),9.28,8.89,1.93,6,DARK,METAL)
    pitched(g,lantern,11.2,13.74,False,TEAL,DARK,.18,12)
    deck(g,(-10.26,10.26,-19.65,-14.40),4.54,BRICK,.11,.44)
    for x in (-9.50,9.50):
        for dx in (-.62,.62):
            rod(g,METAL,(x,-18.58,.08),(x+dx,-18.58,4.54),.14,6)
    for x in (-14.2,-7.8,-1.4):
        gate(g,facade(x,14.7,0,1),4.47,.78,4.04)
        box(g,BASE,x,15.84,0,.78,5.69,2.27)
    for x in (7.5,14.17):
        roof_plant(g,x,8.8,8.72,4.26,2.27,1.55)
    parapet(g,main,8.72,.33)
    for x in (-18.5,-10.5):
        curb=(x-2.28,x+2.28,3.02,5.75)
        block(g,METAL,*curb,8.72,9.07)
        pitched(g,curb,9.07,9.63,False,METAL,DARK,.07,5)
    block(g,METAL,7.38,14.30,6.36,7.02,8.73,9.20)
    for x in (7.5,14.17):
        block(g,METAL,x-.32,x+.32,6.99,7.74,8.73,9.20)
    entry(g,facade(16.3,14.7,0,1),1.54)


def office(g):
    podium=(-8.99,8.99,-7.29,8.99)
    shell(g,podium,3.92,BASE,.21)
    deck(g,podium,3.92,METAL,.16,.24)
    glass=(-8.53,2.57,-6.75,5.37)
    pale=(1.72,8.49,-3.57,8.32)
    block(g,DARK,*glass,4.23,49.98)
    deck(g,glass,49.98,METAL,.10,.42)
    block(g,WALL,*pale,4.23,38.58)
    deck(g,pale,38.58,TRIM,.12,.23)
    for s in (-1,1):
        for p,w in ((facade(-2.98,-6.75 if s<0 else 5.37,0,s),11.1),
                    (facade(-8.53 if s<0 else 2.57,-.69,s,0),12.12)):
            for i in range(1,6):
                u=w*(i/6-.5)
                pane(g,METAL,p,u-.041,u+.041,4.23,49.98,.04)
            for i in range(13):
                z=4.23+i*3.48
                pane(g,METAL,p,-w/2,w/2,z,z+.33,.053)
                pane(g,TEAL,p,-w/2,w/2,z+.34,z+.43,.055)
        for p,w,n in ((facade(5.105,-3.57 if s<0 else 8.32,0,s),6.77,3),
                      (facade(1.72 if s<0 else 8.49,2.375,s,0),11.89,5)):
            for i in range(n):
                u=w*((i+.5)/n-.5)
                pane(g,LIT,p,u-.67,u+.67,4.65,38.12)
                for j in range(1,10):
                    z=4.24+j*3.43
                    pane(g,WALL,p,u-.68,u+.68,z-.38,z+.21,.037)
    # Set-back upper suite and accessible terrace on the lower volume.
    suite=(2.60,6.51,2.84,7.91)
    block(g,DARK,*suite,38.88,42.02)
    deck(g,suite,42.02,METAL)
    for s in (-1,1):
        for z in (39.34,39.96):
            box(g,METAL,5.15,2.37+s*5.74,z,z+.065,6.38,.075)
            box(g,METAL,5.15+s*3.16,2.37,z,z+.065,.075,11.48)
        for y in (-3.37,-.54,2.36,5.25,8.11):
            box(g,METAL,5.15+s*3.16,y,38.88,40.02,.069,.069)
        for x in (3.58,5.14,6.70):
            box(g,METAL,x,2.37+s*5.74,38.88,40.02,.069,.069)
    for x in (-6.58,-2.59,6.36):
        window(g,front(x,-7.29),3.24,.35,3.06,2,DARK,METAL)
    entry(g,front(1.80,-7.29),3.15,.08,3.02)
    deck(g,(-.37,4.15,-9.47,-7.29),3.37,METAL,.11,.19)
    for s in (-1,1):
        for y in (-4.48,1.02,6.32):
            window(g,facade(s*8.99,y,s,0),4.12,.38,2.97,3,DARK,METAL)
    roof_plant(g,-3.1,1.8,50.47,2.41,1.56,.68)


def warehouse(g):
    shed=(-7.14,3.84,-2.59,4.09)
    shell(g,shed,4.53,"sheet",.77)
    pitched(g,shed,4.53,5.95,False,"sheet",ROOF,.25,10)
    for y,s in ((-2.59,-1),(4.09,1)):
        p=facade(-1.65,y,0,s)
        for i in range(43):
            u=(i-21)*.25
            pane(g,METAL,p,u,u+.031,.78,4.51)
    for x,s in ((-7.14,-1),(3.84,1)):
        p=facade(x,.75,s,0)
        for i in range(26):
            u=(i-12.5)*.25
            pane(g,METAL,p,u,u+.032,.78,4.51)
    for x in (-4.76,.62):
        gate(g,front(x,-2.59),3.84,.77,3.12)
    block(g,BASE,-7.05,3.71,-4.38,-2.59,0,.77)
    for x in (-6.61,-2.96,-.99,2.46):
        box(g,DOOR,x,-4.36,.43,.70,.49,.08)
    prism(g,METAL,[(-4.38,3.99),(-2.57,4.35),(-2.57,4.47),(-4.38,4.11)],-7.12,3.71,False)
    for x in (-6.84,-1.99,3.37):
        rod(g,METAL,(x,-2.63,3.39),(x,-4.18,4.08),.055,4)
    office_end=(3.84,7.43,-2.18,3.89)
    shell(g,office_end,2.93,"ochre",.23)
    deck(g,office_end,2.93,METAL,.12,.14)
    entry(g,front(6.42,-2.18),.97,.14,2.13)
    window(g,front(4.84,-2.18),1.15,.94,1.32)
    for y in (-.65,2.18):
        window(g,facade(7.43,y,1,0),1.5,.94,1.32)


def barn(g):
    main=(-6.08,3.54,-4.14,4.06)
    shell(g,main,4.28,BOARD,.22)
    pitched(g,main,4.28,7.02,False,BOARD,"slate",.38,14)
    # Unequal-width silvered boards under a lower lean-to at the east end.
    lean=(3.54,6.32,-3.87,3.93)
    shell(g,lean,2.75,BOARD,.2)
    prism(g,BOARD,[(3.54,2.75),(6.32,2.75),(3.54,4.17)],-3.87,3.93)
    prism(g,"slate",[(3.54,4.17),(6.53,2.65),(6.53,2.79),(3.54,4.31)],-4.07,4.12)
    for extent,top in ((main,4.28),(lean,2.75)):
        l,r,f,b=extent
        for y,s in ((f,-1),(b,1)):
            p=facade((l+r)/2,y,0,s)
            count=round((r-l)/.24)
            for i in range(count):
                u=(r-l)*(i/count-.5)+.025
                pane(g,"board_shadow" if i%3 else "board_silver",p,u,u+(.067 if i%4==0 else .030),.24,top)
    for x,s,lo,hi,top in ((-6.08,-1,-4.14,4.06,4.28),(6.32,1,-3.87,3.93,2.75)):
        p=facade(x,(lo+hi)/2,s,0)
        for i in range(30):
            u=(hi-lo)*(i/30-.5)+.045
            h=top+(2.74*(1-2*abs(u)/(hi-lo)) if s==-1 else 0)
            pane(g,"board_shadow",p,u,u+.03,.24,h-.045)
    p=front(-1.39,-4.14)
    pane(g,WOOD,p,-2.57,2.57,.10,3.86,.05)
    for side in (-1,1):
        mid=1.22*side
        pane(g,"board_shadow",p,mid-1.16,mid+1.16,.16,3.67,.07)
        for i in range(8):
            u=mid+(i-3.5)*.285
            pane(g,BOARD,p,u-.13,u+.13,.18,3.65,.078)
        for z in (.58,3.08):
            pane(g,WOOD,p,mid-1.11,mid+1.11,z,z+.11,.093)
        stroke(g,WOOD,p,(mid-side*1.08,.66),(mid+side*1.08,3.11),.13,.10)
    box(g,METAL,-1.39,-4.23,3.78,3.88,6.24,.13)
    prism(g,"slate",[(-4.65,3.92),(-4.13,4.13),(-4.13,4.20),(-4.65,3.99)],-4.37,1.58,False)
    window(g,front(4.95,-3.87),1.03,1.27,.76,2,DARK,WOOD)
    window(g,facade(-6.08,-.04,-1,0),1.26,4.48,1.0,2,DARK,WOOD)


# Single-stroke sign painter's alphabet. The same geometry works in GLB and JSON.
STROKES = {
    "А":[[(0,0),(.5,1),(1,0)],[(.22,.42),(.78,.42)]],
    "И":[[(0,1),(0,0),(1,1),(1,0)]],
    "Д":[[(.05,.05),(.26,.25),(.36,1),(.87,1),(.87,.05)],[(0,-.16),(0,.05),(1,.05),(1,-.16)]],
    "Т":[[(0,1),(1,1)],[(.5,1),(.5,0)]],
    "-":[[(.14,.48),(.87,.48)]],
    "1":[[(.17,.74),(.56,1),(.56,0)]],
    "2":[[(0,.84),(.17,1),(.81,1),(1,.85),(1,.64),(0,.03),(1,.03)]],
    "3":[[(0,1),(.91,1),(.99,.82),(.55,.52),(.99,.41),(.99,.13),(.84,0),(0,0)]],
    "4":[[(.81,0),(.81,1),(0,.35),(1,.35)]],
    "5":[[(1,1),(0,1),(0,.54),(.78,.54),(1,.39),(1,.15),(.82,0),(0,0)]],
    "6":[[(.93,1),(.30,1),(0,.74),(0,.13),(.15,0),(.83,0),(1,.14),(1,.43),(.84,.54),(0,.54)]],
    "7":[[(0,1),(1,1),(.33,0)]],
    "8":[[(.15,.51),(0,.67),(0,.87),(.15,1),(.84,1),(1,.85),(1,.67),(.84,.51),(.15,.51),(0,.36),(0,.13),(.15,0),(.84,0),(1,.13),(1,.36),(.84,.51)]],
    "9":[[(0,0),(.68,0),(1,.29),(1,.86),(.85,1),(.14,1),(0,.85),(0,.60),(.16,.49),(1,.49)]],
    ".":[[(.46,.01),(.52,.05)]],
}


def lettering(g,p,label,left,z,height,key=TRIM,depth=.08):
    w=height*.60
    for i,char in enumerate(label):
        def point(pt):
            return left+i*w*1.43+pt[0]*w,z+pt[1]*height
        for path in STROKES[char]:
            for a,b in zip(path,path[1:]):
                stroke(g,key,p,point(a),point(b),height*.088,depth)


def gas_station(g):
    block(g,BASE,-8,8,-6,6.99,0,.095)
    shop=(-5.97,3.18,3.39,6.91)
    shell(g,shop,2.95,WALL,.20)
    deck(g,shop,2.95,TEAL,.14,.32)
    window(g,front(-.07,3.39),5.25,.64,1.87,4,DARK,METAL)
    entry(g,front(-4.32,3.39),1.29,.10,2.32)
    window(g,facade(-5.97,5.06,-1,0),2.05,.67,1.8)
    deck(g,(-7.54,4.53,-4.02,1.97),4.53,TEAL,.15,.44)
    for x in (-4.52,1.55):
        box(g,TRIM,x,-1.0,.095,.27,1.18,4.45)
        box(g,METAL,x,-1.0,.27,4.53,.43,.55)
        for dy in (-.66,.66):
            rod(g,METAL,(x,-1,3.74),(x,-1+dy,4.53),.087,4)
    for i,(x,y) in enumerate(((-4.52,-2.36),(1.55,-2.36),(-4.52,.36),(1.55,.36)),1):
        box(g,TEAL,x,y,.27,1.17,.77,.48)
        box(g,WALL,x,y,1.17,1.98,.94,.52)
        box(g,METAL,x,y,1.98,2.07,.99,.57)
        for s in (-1,1):
            p=facade(x,y+s*.26,0,s)
            pane(g,DARK,p,-.40,.40,1.32,1.83)
            lettering(g,p,str(i),-.094,1.39,.33,depth=.038)
        for a,b in (((.42,1.70),(.59,1.27)),((.59,1.27),(.62,.58)),((.62,.58),(.47,.50)),((.47,.50),(.38,1.19))):
            stroke(g,DOOR,front(x,y-.15),a,b,.062,.01)
    box(g,METAL,6.76,-4.52,.095,7.05,.46,.39)
    block(g,TEAL,5.24,8.30,-4.76,-4.27,3.46,7.3)
    for side in (-1,1):
        p=facade(6.77,-4.76 if side<0 else -4.27,0,side)
        for i,(label,price) in enumerate((("АИ-92","56.2"),("АИ-95","59.5"),("ДТ","67.8"))):
            z=6.25-i*.93
            pane(g,DARK,p,-1.42,1.42,z-.15,z+.55,.035)
            lettering(g,p,label,-1.30,z,.33,depth=.055)
            lettering(g,p,price,.18,z,.35,"ochre",.055)
        pane(g,TRIM,p,-1.40,1.40,6.95,7.04,.035)


BUILDERS = {
    "School":(school,3000), "Hospital":(hospital,4000), "Station":(station,1500),
    "Cottage":(cottage,1500), "FireStation":(fire_station,3000), "PoliceStation":(police,3000),
    "Restaurant":(restaurant,1500), "Mall":(mall,4000), "Office":(office,4000),
    "Warehouse":(warehouse,1500), "GasStation":(gas_station,1500), "Barn":(barn,1500)
}


def mesh_object(scene,name,g,mats):
    points,surfaces={},{}
    mesh=bpy.data.meshes.new(name)
    for key,polygons in g.faces.items():
        slot=len(mesh.materials)
        mesh.materials.append(mats[key])
        for poly in polygons:
            face=[points.setdefault(v,len(points)) for v in poly]
            assert len(face)==len(set(face)),(name,key,poly)
            signature=tuple(sorted(face))
            if signature in surfaces:
                # Joined solids share opposite caps. Omit both buried faces.
                previous,_=surfaces[signature]
                assert face[(face.index(previous[0])+1)%len(face)]==previous[-1],(name,key)
                del surfaces[signature]
            else:
                surfaces[signature]=(face,slot)
    faces,slots=zip(*surfaces.values())
    mesh.from_pydata(list(points),[],faces)
    mesh.polygons.foreach_set("material_index",slots)
    mesh.update()
    assert not mesh.validate(verbose=True) and not mesh.uv_layers,name
    ob=bpy.data.objects.new(name,mesh)
    scene.collection.objects.link(ob)
    return ob


def bounds(parts):
    coords=[p["position"] for p in parts]
    return [(min(min(v[i::3]) for v in coords),max(max(v[i::3]) for v in coords)) for i in range(3)]


def palette():
    shared=json.loads((PROPS/"housing-ru-v1.mesh.json").read_text())["materials"]
    custom={
        BLUE:(.034,.105,.31), GREEN:(.18,.33,.25), WOOD:(.215,.139,.087),
        BOARD:(.315,.289,.246), "board_shadow":(.198,.181,.152), "board_silver":(.413,.395,.345),
        "roof_green":(.077,.155,.131),
        "ochre":(.74,.503,.241), "timber_honey":(.58,.392,.219), "brick_fired":(.371,.132,.076),
        "awning":(.52,.195,.112), "sheet":(.404,.479,.467),
        "slate":(.274,.285,.279), "signal_red":(.57,.041,.032)
    }
    for key,color in custom.items():
        shared[key]=dict(color=color,roughness=.78,metalness=.07 if key in ("sheet","roof_green",BLUE) else 0)
    return shared


def bbox_text(bb):
    return " × ".join(f"{a+0.:.2f}…{b:.2f}" for a,b in bb)


def audit(assets):
    old={}
    for path in sorted(PROPS.glob("landscape-kit-v*.mesh.json")):
        for name,parts in json.loads(path.read_text())["assets"].items():
            if name in BUILDERS:
                old[name]=(path.name.split(".")[0],bounds(parts))
    rows=[]
    for name,parts in assets.items():
        kit,reference=old[name]
        bb=bounds(parts)
        count=sum(len(p["index"])//3 for p in parts)
        limit=BUILDERS[name][1]
        assert 0<count<=limit,(name,count,limit)
        assert abs(bb[2][0])<.0001 and abs(bb[2][1]/reference[2][1]-1)<=.15,(name,bb)
        for actual,expected in zip(bb[:2],reference[:2]):
            assert all(abs(a-b)<=.301 for a,b in zip(actual,expected)),(name,bb,reference)
        for p in parts:
            vectors=[Vector(v) for v in zip(*[iter(p["position"])]*3)]
            for a,b,c in zip(*[iter(p["index"])]*3):
                assert (vectors[b]-vectors[a]).cross(vectors[c]-vectors[a]).length>1e-8,(name,p["material"])
        rows.append(f"| {name} | {kit[-2:]} | {bbox_text(reference)} | {bbox_text(bb)} | {count} / {limit} | −Y |")
        print(name,count,bbox_text(bb),flush=True)
    return rows


LINEUP = "Cottage Barn Warehouse GasStation Station Restaurant PoliceStation FireStation School Hospital Mall Office".split()


def photographs(objects,directory):
    studio=bpy.data.scenes.new("Предметная съёмка")
    bpy.context.window.scene=studio
    studio.render.engine="CYCLES"
    studio.cycles.samples=5
    studio.cycles.use_denoising=True
    studio.render.resolution_percentage=100
    studio.render.image_settings.color_mode="RGB"
    studio.world=bpy.data.worlds.new("Мягкий дневной свет")
    if studio.world.node_tree is None:
        studio.world.use_nodes=True
    sky=next(n for n in studio.world.node_tree.nodes if n.type=="BACKGROUND")
    sky.inputs[0].default_value=(.79,.86,1,1)
    sky.inputs[1].default_value=.60
    def prop(name,data):
        obj=bpy.data.objects.new(name,data)
        studio.collection.objects.link(obj)
        return obj
    plane=bpy.data.meshes.new("Ground")
    plane.from_pydata(rect(0,0,-.02,2400,2400),[],[(0,1,2,3)])
    plane.materials.append(material("Ground",(.41,.414,.382),.96,0))
    prop("Ground",plane)
    light=bpy.data.lights.new("Sun","SUN")
    light.energy=2.4
    light.angle=math.radians(9)
    sun=prop("Sun",light)
    camera=bpy.data.cameras.new("Camera")
    camera.sensor_fit="HORIZONTAL"
    camera.clip_end=1800
    eye=prop("Camera",camera)
    studio.camera=eye
    directory.mkdir(parents=True,exist_ok=True)

    def shot(stem,copies,target,position,size,orthographic=False):
        aim=Vector(target)
        eye.location=position
        rot=(aim-eye.location).to_track_quat("-Z","Y")
        eye.rotation_euler=rot.to_euler()
        sun.rotation_euler=Vector((.5 if position[0]<0 else -.5,.76,-1.1)).to_track_quat("-Z","Y").to_euler()
        local=[rot.inverted() @ (v.co+ob.location-eye.location) for ob in copies for v in ob.data.vertices]
        assert all(v.z<0 for v in local)
        xy=[(p.x,p.y) if orthographic else (p.x/-p.z,p.y/-p.z) for p in local]
        xs,ys=zip(*xy)
        span=max(max(xs)-min(xs),(max(ys)-min(ys))*size[0]/size[1])*1.11
        camera.type="ORTHO" if orthographic else "PERSP"
        if orthographic:
            camera.ortho_scale=span
        else:
            camera.lens=camera.sensor_width/span
        camera.shift_x=(max(xs)+min(xs))/(2*span)
        camera.shift_y=(max(ys)+min(ys))/(2*span)
        studio.render.resolution_x,studio.render.resolution_y=size
        studio.render.filepath=str(directory/(stem+".png"))
        bpy.ops.render.render(write_still=True,scene=studio.name)

    for name,ob in objects.items():
        model=prop(name+" view",ob.data)
        small=BUILDERS[name][1]==1500
        h=max(v.co.z for v in ob.data.vertices)
        distance=20 if small else 40
        elevation=2.5 if small else 5.
        # Horizontal distance from the local origin. Elevation is independent.
        side=-1 if name in ("School","Hospital","Station","FireStation","GasStation","Barn","PoliceStation") else 1
        direction=Vector((.54*side,-1,0)).normalized()
        street=direction*distance
        street.z=elevation
        shot(name+f"-street-{distance}m",[model],(0,0,h*.44),street,(1100,880))
        altitude=20 if small else 80
        # The track canopy and rear docks read best from the far side. The
        # office steps down to the east, where its upper terrace is visible.
        ax=.54 if name=="Office" else -.54
        ay=-.70 if name in ("Office","School","Restaurant") else .70
        shot(name+f"-above-{altitude}m",[model],(0,0,h*.35),
             (altitude*ax,altitude*ay,altitude),(1100,880))
        bpy.data.objects.remove(model,do_unlink=True)
    copies=[]
    cursor=0
    for name in LINEUP:
        model=prop(name+" lineup",objects[name].data)
        xcoords=[v.co.x for v in model.data.vertices]
        model.location.x=cursor-min(xcoords)
        cursor+=max(xcoords)-min(xcoords)+3.8
        copies.append(model)
    colors={"boots":(.04,.038,.031),"trousers":(.08,.105,.13),"coat":(.53,.17,.055),
            "skin":(.58,.35,.23),"hair":(.10,.068,.045)}
    person=mesh_object(studio,"1.80 m",scale_person(),{k:material(k,c,.86,0) for k,c in colors.items()})
    person.location=(-1.4,-4.05,0)
    # The parallel projection preserves a common metre scale across the entire row.
    shot("All-scale",copies+[person],(cursor/2,0,18),(cursor/2-12,-470,88),(6200,1500),True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,default=SIM/"pioneer-models-staging")
    parser.add_argument("--skip-photos",action="store_true")
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    directory=args.out.resolve()
    directory.mkdir(parents=True,exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene
    scene.name=NAME
    scene.unit_settings.system="METRIC"
    colors=palette()
    mats={k:material(k,v["color"],v["roughness"],v["metalness"]) for k,v in colors.items()}
    objects={}
    for name,(build,limit) in BUILDERS.items():
        geometry=Geometry()
        build(geometry)
        ob=mesh_object(scene,name,geometry,mats)
        ob.asset_mark()
        ob["entrance"]="-Y"
        objects[name]=ob
    assets={name:mesh_parts(ob) for name,ob in objects.items()}
    rows=audit(assets)
    bundle=dict(version=1,coordinates="metres; Z up; ground at zero; entrance -Y",assets=assets,materials=colors)
    (directory/(NAME+".mesh.json")).write_text(json.dumps(bundle,separators=(",",":")),encoding="utf8")
    bpy.ops.export_scene.gltf(filepath=str(directory/(NAME+".glb")),export_format="GLB",use_active_scene=True,
                              export_texcoords=False,export_extras=True,export_yup=True)
    # Only the library sheet has display translations. Local vertices keep the lot origin.
    for i,name in enumerate(LINEUP):
        objects[name].location=(i%4*55-82.5,i//4*44-44,0)
    for area in bpy.context.screen.areas:
        if area.type=="VIEW_3D":
            space=area.spaces.active
            space.region_3d.view_location=(0,0,7)
            space.region_3d.view_distance=171
            space.region_3d.view_rotation=Vector((-.34,1,-.59)).to_track_quat("-Z","Y")
            space.shading.color_type="MATERIAL"
            space.overlay.show_overlays=False
            space.clip_end=1500
    bpy.context.preferences.filepaths.save_version=0
    bpy.context.preferences.filepaths.file_preview_type="NONE"
    bpy.ops.wm.save_as_mainfile(filepath=str(directory/(NAME+".blend")),compress=True)
    report=[
        "# Общественные и хозяйственные здания", "",
        "Габариты измерены по вершинам старых и новых mesh.json. В таблице указаны минимумы и максимумы X × Y × Z в метрах относительно точки установки. Число треугольников дано по индексным буферам всех материалов.", "",
        "| Модель | Старый пакет | Старый bbox, м | Новый bbox, м | Треугольников / лимит | Вход |",
        "|---|---|---|---|---:|---|", *rows, "",
        "Стороны проверены по входным группам исходных генераторов landscape-kit. У склада, сарая и депо на −Y выходят ворота, у АЗС — дверь магазина. У вокзала путевой навес выходит на +Y, у торгового центра там расположена разгрузка.", "",
        "В Blender каждое здание — отдельный меш с локальным началом на земле. Объекты расставлены на листе библиотеки. В GLB узлы экспортированы в общей точке установки со стандартной осью glTF Y вверх. При импорте GLB в Blender фасады снова ориентированы на −Y.", "",
        "Материалы glass_lit и glass_dark различают обычные окна и витражное остекление. Геометрия плоско затенена, UV и текстур нет.", ""
    ]
    if not args.skip_photos:
        photos=directory/(NAME+"-views")
        photographs(objects,photos)
        report += [
            "## Снимки", "",
            "Расстояние уличного вида измерено в плане от точки установки, высота верхнего вида — от земли. Для малых зданий обе величины составляют 20 м, для остальных — 40 и 80 м соответственно.", "",
            f"[Общий ряд в едином масштабе]({photos.name}/All-scale.png). Слева направо — человек ростом 1,80 м, "+", ".join(LINEUP)+".", "",
            "| Модель | Улица | Сверху |", "|---|---|---|"
        ]
        for name,(_,limit) in BUILDERS.items():
            d,h=(20,20) if limit==1500 else (40,80)
            report.append(f"| {name} | [ {d} м ]({photos.name}/{name}-street-{d}m.png) | [ {h} м ]({photos.name}/{name}-above-{h}m.png) |")
    (directory/(NAME+"-report.md")).write_text("\n".join(report)+"\n",encoding="utf8")


if __name__=="__main__":
    main()
