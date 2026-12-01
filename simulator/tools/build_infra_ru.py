"""Библиотека инфраструктуры. Из simulator/ запустить Blender в фоновом режиме:
blender -b --factory-startup --python-exit-code 1 -P tools/build_infra_ru.py
"""
import argparse
import json
import math
import random
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Vector

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
from build_town_ru import Geometry, box, circle, material, rect, rod, scale_person, turned
from build_street_ru import PALETTE, bounds, build_mesh, end_detail, mesh_parts, quad, wheel

NAME = "infra-ru-v1"
STAGING = TOOLS.parent / "pioneer-models-staging"
OLD = TOOLS.parent / "public/assets/models/props"
TAU = math.tau
ARMS = [(10.2, 5.4), (12.2, 4.2), (14., 3.)]
MOUNT = (0, -1.65, 19.4)
LABELS = {
    "WaterTower": "Водонапорная башня Рожновского", "PowerPylon": "Опора ЛЭП",
    "FireTruck": "Пожарная автоцистерна", "Hangar": "Арочный склад", "Silo": "Зерновой силос",
    "HayBales": "Рулоны и стог", "Rocks": "Ледниковые валуны", "SolarArray": "Солнечная установка",
    "WindTurbine": "Ветрогенератор", "WindTurbineTower": "Башня с гондолой",
    "TurbineRotor": "Ротор ветрогенератора", "RadioMast": "Вышка связи",
    "GantryCrane": "Козловой кран", "Windsock": "Ветроуказатель", "Airplane": "Лёгкий высокоплан",
}
SURFACES = {**PALETTE,
    "сталь": ((.15,.20,.22),.54,.55), "цинк": ((.48,.55,.54),.46,.52),
    "бак": ((.11,.29,.32),.58,.32), "фальц": ((.19,.38,.39),.55,.36),
    "фарфор": ((.195,.35,.285),.25,.12), "эмаль": ((.81,.835,.79),.44,.16),
    "красный": ((.68,.036,.019),.45,.22), "сигнальный": ((.87,.185,.038),.52,.12),
    "охра": ((.86,.41,.068),.53,.31), "тёмная охра": ((.48,.20,.038),.62,.32),
    "профлист": ((.30,.44,.44),.53,.40), "ворота": ((.115,.25,.265),.56,.32),
    "кремний": ((.027,.068,.12),.27,.35), "ячейки": ((.047,.105,.167),.30,.32),
    "плёнка": ((.56,.65,.52),.39,.04), "нахлёст": ((.46,.565,.44),.44,.04),
    "сено": ((.55,.34,.104),.92,0), "солома": ((.72,.51,.192),.95,0),
    "гранит": ((.34,.32,.295),.93,0), "гнейс": ((.26,.29,.28),.92,0),
    "лишайник": ((.365,.375,.30),.98,0), "борт": ((.075,.30,.35),.47,.15),
    "lights_beacon": ((.016,.19,1),.24,.04),
}


def open_beam(g, key, a, b, radius, sides=3, angle_section=False):
    # Открытые торцы утоплены в узлы фермы.
    a, b = Vector(a), Vector(b)
    axis = (b-a).normalized()
    ref = (0,1,0) if abs(axis.z) > .9 else (0,0,1)
    u = axis.cross(Vector(ref)).normalized()
    v = axis.cross(u)
    ring = [radius*(u*math.cos(i*TAU/sides)+v*math.sin(i*TAU/sides)) for i in range(sides)]
    if angle_section:
        flange=[radius*u,Vector((0,0,0)),radius*v]
        for l,r in zip(flange,flange[1:]):
            g.face(key,[a+l,a+r,b+r,b+l])
    else:
        g.loft(key, [[p+d for d in ring] for p in (a,b)], False, False)


def ladder(g, y, low, high, width, step, key="цинк"):
    for x in (-width/2,width/2):
        box(g,key,x,y,low,high,.045,.06)
    for i in range(1,math.ceil((high-low)/step)):
        open_beam(g,key,(-width/2,y,low+i*step),(width/2,y,low+i*step),.026,4)


def water():
    g = Geometry()
    turned(g,"concrete",0,0,[(0,1.28),(.24,1.28),(.33,1.17)],20, bottom=True)
    turned(g,"бак",0,0,[(.32,1.03),(.54,.96),(5.82,.96),(6.08,1.06),(7.02,2.16),
                         (7.16,2.22),(9.49,2.22),(9.73,2.05),(10.08,.45)],24, bottom=True)
    for z,r in ((2.45,.97),(4.62,.97),(7.18,2.25),(8.35,2.24),(9.49,2.25)):
        g.loft("фальц",[circle(0,0,h,r,24) for h in (z,z+.052)],False,False)
    turned(g,"сталь",0,0,[(10.07,.24),(10.25,.24),(10.29,.32),(10.34,.25)],12)
    ladder(g,-1.10,.35,5.99,.43,.35)
    for x in (-.215,.215):
        open_beam(g,"цинк",(x,-1.10,5.96),(x,-2.30,7.19),.028,4)
    for i in range(1,5):
        y=-1.10-.24*i
        open_beam(g,"цинк",(-.215,y,5.96+.246*i),(.215,y,5.96+.246*i),.026,4)
    ladder(g,-2.30,7.18,9.84,.43,.35)
    box(g,"сталь",0,-.97,.52,1.49,.50,.16)
    return g


def hangar():
    g=Geometry()
    box(g,"concrete",0,0,0,.22,22,16.4)
    angles=[i*math.pi/16 for i in range(17)]
    def arch(y,rise=0):
        return [( (10.57+rise)*math.cos(a),y,1.20+(7.61+rise)*math.sin(a)) for a in angles]
    for y in (-7.82,7.82):
        rim=arch(y)
        end=[(10.57,y,.22),*rim,(-10.57,y,.22)]
        g.face("профлист",end if y<0 else end[::-1])
    for x in (-10.57,10.57):
        box(g,"профлист",x,0,.21,1.2,.10,15.66)
    # Непрерывный профиль обшивки с выступающими кольцевыми фальцами.
    stations=[(-7.82,.09)]
    for i in range(1,7):
        y=-7.82+i*15.64/7
        stations.extend([(y-.085,0),(y-.035,.09),(y+.035,.09),(y+.085,0)])
    stations.append((7.82,.09))
    # Для широких пролётов используем основной лист, узкие рёбра имеют два ската.
    for (a,ra),(b,rb) in zip(stations,stations[1:]):
        aa,bb=arch(a,ra),arch(b,rb)
        for i in range(16):
            g.face("цинк" if ra==rb==.09 else "профлист",[aa[i],bb[i],bb[i+1],aa[i+1]])
    return g


def door_front(g):
    box(g,"сталь",0,-7.865,.22,5.77,11.04,.09)
    for x in (-2.68,2.68):
        box(g,"ворота",x,-7.94,.25,5.55,5.27,.12)
        for i in range(12):
            u=x+(i-5.5)*.43
            g.face("профлист",[(u,-8.002,.31),(u+.035,-8.002,.31),
                                (u+.035,-8.002,5.50),(u,-8.002,5.50)])
        for i in range(3):
            u=x+(i-1)*1.48
            box(g,"цинк",u,-8.018,4.33,5.05,1.29,.025)
            box(g,"glass",u,-8.036,4.40,4.98,1.16,.019)
    box(g,"цинк",0,-7.98,5.67,5.83,12.25,.29)
    box(g,"сталь",3.80,-8.027,.25,2.47,1.03,.033)
    box(g,"ворота",3.80,-8.055,.27,2.39,.92,.028)
    box(g,"цинк",4.10,-8.08,1.26,1.32,.17,.05)
    return g


def silo():
    g=Geometry()
    turned(g,"concrete",0,0,[(0,2.60),(.32,2.60),(.44,2.40)],24,bottom=True)
    turned(g,"цинк",0,0,[(.43,2.24),(10.21,2.24),(10.31,2.33),(11.96,.29)],24)
    for i in range(10):
        z=.80+.97*i
        # Обод следует граням основного цилиндра.
        g.loft("сталь",[circle(0,0,h,rr,24) for h,rr in ((z,2.244),(z+.045,2.275))],False,False)
    for i in range(12):
        a=i*TAU/12
        open_beam(g,"эмаль",(2.31*math.cos(a),2.31*math.sin(a),10.32),
                  (.28*math.cos(a),.28*math.sin(a),11.96),.033,3)
    turned(g,"сталь",0,0,[(11.94,.26),(12.16,.26),(12.21,.38),(12.25,.26)],12)
    ladder(g,-2.39,.42,10.55,.46,.43)
    box(g,"сталь",.86,-2.1,.52,1.68,.63,.14)
    return g


def hay():
    g=Geometry()
    for x,y,z in [(-2.27,0,.70),(-.86,0,.70),(-1.565,0,1.90)]:
        def ring(d,r):
            return [(x+r*math.cos(i*TAU/12),y+d,z-r*math.sin(i*TAU/12)) for i in range(12)]
        profile=[(-.655,.59),(-.60,.68),(-.49,.715),(-.29,.72),(-.23,.714),
                 (.18,.717),(.26,.72),(.50,.711),(.60,.68),(.655,.59)]
        rings=[ring(d,r) for d,r in profile]
        for i,(a,b) in enumerate(zip(rings,rings[1:])):
            g.loft("нахлёст" if i in (0,3,6) else "плёнка",[a,b],i==0,i==len(rings)-2)
    # Стог с неравномерным свесом и короткими охапками на покатой поверхности.
    rng=random.Random(46)
    n=22
    rings=[]
    for z,rx,ry in [(0,1.32,1.0),(.35,1.46,1.15),(.86,1.43,1.10),
                      (1.38,1.21,.92),(1.93,.83,.69),(2.43,.40,.39),(2.675,.10,.12)]:
        ring=[]
        for i in range(n):
            a=TAU*i/n
            jitter=rng.uniform(.93,1.04)
            ring.append((1.47+rx*math.cos(a)*jitter+.07*z,1.02+ry*math.sin(a)*jitter,
                         z+(rng.uniform(-.058,.05) if .1<z<2.6 else 0)))
        rings.append(ring)
    g.loft("сено",rings)
    for a,b in zip(rings,rings[1:]):
        for i in range(n):
            j=(i+1)%n
            low=Vector(a[i]).lerp(Vector(a[j]),.37)
            high=Vector(b[i]).lerp(Vector(b[j]),.52)
            out=Vector((low.x-1.47,low.y-1.02,0)).normalized()*.028
            tangent=(Vector(a[j])-Vector(a[i]))*.14
            g.face("солома",[low+out,low+tangent+out,high+out])
    return g


def rocks():
    g=Geometry()
    rng=random.Random(139)
    stones=[(.1,.0,1.76,1.39,2.18,.4),(-1.80,.79,1.16,.87,1.33,-.5),
            (2.45,-.46,1.31,1.02,1.46,.2),(.78,1.68,.91,.70,.75,-.35),
            (-.70,-1.78,1.04,.64,.88,1.13),(3.15,1.17,.66,.59,.59,.34),
            (-2.47,-.81,.45,.37,.38,.1),(1.42,-1.71,.45,.31,.33,.4)]
    for k,(cx,cy,rx,ry,height,angle) in enumerate(stones):
        rings=[]
        phase=rng.random()
        for level,(z,r) in enumerate(((0,.60),(.13,.92),(.37,1),(.65,.94),(.86,.71),(.98,.34))):
            ring=[]
            for i in range(12):
                t=i*TAU/12+phase+.105*(level%2)
                f=r*(1+.07*math.sin(3*t+k)+.06*math.cos(2*t-level*.3)+rng.uniform(-.038,.038))
                x=rx*(f*math.cos(t)+.11*z)
                y=ry*(f*math.sin(t)-.14*z)
                ring.append((cx+x*math.cos(angle)-y*math.sin(angle),
                             cy+x*math.sin(angle)+y*math.cos(angle),
                             height*(z+(rng.uniform(-.048,.025) if level else 0))))
            rings.append(ring)
        key="гнейс" if k in (1,3,5) else "гранит"
        g.loft(key,rings,True,False)
        g.face("лишайник" if k%3==0 else key,rings[-1])
    return g


def solar():
    g=Geometry()
    for cy in (-2.41,2.41):
        def point(x,y,h):
            return (x,cy+y,1.23+.48*y+h)
        for x in (-4.58,0,4.58):
            for s in (-1,1):
                y=s*.56
                box(g,"concrete",x,cy+y,0,.105,.34,.36)
                box(g,"цинк",x,cy+y,.1,point(x,y,-.14)[2],.105,.11)
            open_beam(g,"сталь",(x,cy-.56,.28),point(x,.56,-.13),.054,4)
        for y in (-.56,.56):
            box(g,"сталь",0,cy+y,point(0,y,-.16)[2],point(0,y,-.074)[2],10.08,.09)
        for i in range(6):
            x=(i-2.5)*1.73
            def tile(key,l,r,f,b,h):
                g.face(key,[point(l,f,h),point(r,f,h),point(r,b,h),point(l,b,h)])
            def outline(h):
                return [point(x+u,v,h) for u,v in ((-.825,-.88),(.825,-.88),(.825,.88),(-.825,.88))]
            g.loft("цинк",[outline(-.08),outline(0)])
            tile("кремний",x-.785,x+.785,-.84,.84,.002)
            for col in range(3):
                for row in range(5):
                    l=x-.775+col*.518
                    f=-.829+row*.332
                    tile("ячейки",l,l+.499,f,f+.311,.005)
    return g


def lattice(g, levels, sides, colors, radius):
    def points(z,r):
        if sides == 4:
            return [(sx*r,sy*r,z) for sx,sy in ((1,1),(-1,1),(-1,-1),(1,-1))]
        return circle(0,0,z,r,sides,math.pi/2)
    rings = [points(*level) for level in levels]
    for k,(a,b) in enumerate(zip(rings,rings[1:])):
        key = colors[k%len(colors)]
        for i in range(sides):
            j=(i+1)%sides
            open_beam(g,key,a[i],b[i],radius)
            open_beam(g,key,b[i],b[j],radius*.83,angle_section=sides==4)
            low,high = (a[i],b[j]) if k%2 else (a[j],b[i])
            open_beam(g,key,low,high,radius*.89,angle_section=sides==4)


def pylon():
    g=Geometry()
    for x in (-1.34,1.34):
        for y in (-1.34,1.34):
            box(g,"concrete",x,y,0,.44,.52,.52)
    lattice(g,[(.39,1.34),(3.4,.98),(6.5,.60),(9.65,.40),(12.25,.36),
               (14.42,.21)],4,["сталь"],.105)
    for height,span in ARMS:
        for sign in (-1,1):
            y=span*sign
            for x in (-.34,.34):
                open_beam(g,"цинк",(x,0,height),(0,y,height),.089)
            open_beam(g,"сталь",(0,sign*.28,height-.84),(0,y,height),.080)
            # Последняя точка является центром нижнего зажима провода.
            open_beam(g,"сталь",(0,y,height-1.05),(0,y,height),.060,4)
            for drop in (.25,.50,.75):
                z=height-drop
                g.loft("фарфор",[circle(0,y,h,r,4) for h,r in
                       ((z-.11,.065),(z-.043,.17),(z+.075,.074))],False,False)
            rod(g,"сталь",(-.15,y,height-1.05),(.15,y,height-1.05),.068,4)
    turned(g,"цинк",0,0,[(14.38,.13),(15.2,.028)],6)
    return g


def firetruck():
    g=Geometry()
    box(g,"trim",-.08,0,.52,1.14,8.55,1.93)
    box(g,"сталь",-4.37,0,.59,.82,.66,2.59)
    box(g,"красный",-.99,0,1.22,2.92,6.29,2.49)
    g.loft("красный",[rect(-1.0,0,2.89,6.24,2.49),rect(-1.03,0,3.04,6.06,2.28)])
    g.loft("красный",[rect(3.20,0,1.18,2.32,2.29),rect(3.20,0,1.55,2.40,2.49),
                       rect(3.20,0,2.26,2.40,2.49),rect(3.03,0,3.09,2.08,2.30)])
    g.loft("эмаль",[rect(3.03,0,3.09,2.12,2.34),rect(3.02,0,3.16,2.04,2.27)])
    quad(g,"glass",[(4.40,-1.245,2.26),(4.40,1.245,2.26),(4.07,1.15,3.09),(4.07,-1.15,3.09)],.045,.955,.05,.93,.008)
    box(g,"эмаль",4.27,0,.99,1.22,.36,2.50)
    end_detail(g,"trim",4.405,-.70,.70,1.52,1.99)
    for i in range(4):
        end_detail(g,"цинк",4.41,-.64,.64,1.56+i*.105,1.58+i*.105)
    for s in (-1,1):
        y=s*1.25
        window=[(2.0,y,2.26),(4.4,y,2.26),(4.07,s*1.15,3.09),(1.99,s*1.15,3.09)]
        for a,b in ((.07,.35),(.39,.92)):
            if s<0:
                quad(g,"glass",window,a,b,.09,.91,.009)
            else:
                quad(g,"glass",[window[1],window[0],window[3],window[2]],1-b,1-a,.09,.91,.009)
        box(g,"эмаль",3.20,y,1.95,2.20,2.35,.026)
        # Бортовой номер пожарной службы на белой полосе.
        for l,r,b,t in ((-.16,-.125,0,.18),(-.075,-.04,0,.18),(-.125,-.075,0,.031),
                        (-.125,-.075,.149,.18),(.032,.071,0,.18),(.002,.032,.12,.155)):
            g.face("красный",[(3.37-s*u,s*1.267,1.986+v) for u,v in
                             ((l,b),(r,b),(r,t),(l,t))])
        box(g,"trim",2.55,s*1.28,1.96,2.02,.22,.055)
        box(g,"сталь",3.85,s*1.38,2.49,2.55,.07,.30)
        box(g,"trim",3.85,s*1.48,2.48,2.84,.18,.14)
        end_detail(g,"lights_front",4.406,*sorted([s*.78,s*1.15]),1.60,1.87)
        for x in (-3.13,-1.2,.73):
            box(g,"trim",x,y,1.49,2.77,1.79,.044)
            box(g,"цинк",x,s*1.277,1.55,2.72,1.69,.027)
            for i in range(7):
                z=1.64+i*.149
                g.face("сталь",[(u,s*1.296,h) for u,h in
                      ((x-.83,z),(x+.83,z),(x+.83,z+.020),(x-.83,z+.020))][::(-s)])
            box(g,"trim",x,s*1.31,1.59,1.65,.37,.045)
        box(g,"эмаль",-1.0,y,1.28,1.46,6.18,.033)
        for x in (-3.,.2,3.):
            box(g,"trim",x,s*1.27,1.11,1.22,1.33,.38)
        end_detail(g,"lights_rear",-4.14,*sorted([s*.86,s*1.17]),1.57,1.83)
        turned(g,"trim",3.09,s*.82,[(3.16,.165),(3.22,.165)],12)
        turned(g,"lights_beacon",3.09,s*.82,[(3.22,.148),(3.42,.135),(3.47,.091)],12)
    for y in (-.36,.36):
        box(g,"цинк",-1.05,y,3.18,3.33,6.39,.075)
    for i in range(16):
        open_beam(g,"цинк",(-4.12+i*.405,-.36,3.255),(-4.12+i*.405,.36,3.255),.038,4)
    for x in (-3.35,1.26):
        box(g,"сталь",x,0,3.03,3.19,.16,1.02)
    return g


def along_y(x,y,z,rx,rz,n):
    return [(x+rx*math.cos(i*TAU/n),y,z-rz*math.sin(i*TAU/n)) for i in range(n)]


def tower(static=False):
    g=Geometry()
    turned(g,"concrete",0,0,[(0,1.8),(.27,1.8),(.42,1.55)],24,bottom=True)
    turned(g,"эмаль",0,0,[(.42,1.13),(1.05,1.09),(17.95,.60),(18.88,.55)],24)
    for z,r in ((.48,1.15),(6.3,.955),(12.45,.78)):
        g.loft("цинк",[circle(0,0,h,r,24) for h in (z,z+.055)],False,False)
    box(g,"сталь",0,-1.032,.43,2.23,.72,.18)
    box(g,"цинк",0,-1.13,.46,2.13,.59,.028)
    for i in range(3):
        box(g,"concrete",0,-1.57+i*.16,0,.13+i*.10,.84,.22)
    def nacelle(y,w,l,h):
        return [(x,y,z) for x,z in [(-w*.72,h),(-w,h-.18),(-w,l+.11),(-w*.73,l),
                                      (w*.73,l),(w,l+.11),(w,h-.18),(w*.72,h)]][::-1]
    rings=[nacelle(*s) for s in [(-1.90,.52,18.88,19.99),(-1.46,.85,18.62,20.23),
                                 (.96,.84,18.61,20.25),(2.07,.76,18.77,20.12),
                                 (2.55 if static else 2.30,.58,18.92,19.95)]]
    g.loft("эмаль",rings)
    for s in (-1,1):
        for i in range(6):
            y=-.12+i*.145
            g.face("сталь",[(s*.848,y,19.36),(s*.848,y+.068,19.36),
                            (s*.848,y+.068,19.78),(s*.848,y,19.78)][::s])
    return g


def rotor(static=False):
    g=Geometry()
    front=-.90 if static else -1.40
    back=.46 if static else .15
    g.loft("цинк",[along_y(0,y,0,r,r,16) for y,r in ((-.56,.53),(-.21,.61),(back,.43))])
    g.loft("эмаль",[along_y(0,y,0,r,r,16) for y,r in
                    ((front,.075),(front+.09,.26),(-.61,.53),(-.45,.57))])
    tip=9.55 if static else 10.1
    width=.11 if static else .105
    for i in range(3):
        a=i*TAU/3
        def section(r,left,right,depth,sweep):
            outline=[(left,0),(left*.73,depth*.73),(sweep,depth),(right,0),
                     (sweep,-depth*.65),(left*.74,-depth*.63)]
            return [(u*math.cos(a)+r*math.sin(a),-.32+y+.13*u,
                     -u*math.sin(a)+r*math.cos(a)) for u,y in outline][::-1]
        sections=[section(*s) for s in [(.40,-.19,.19,.18,0),(.97,-.26,.25,.19,0),
                  (2.1,-.70,.44,.14,-.23),(4.45,-.52,.37,.105,-.13),
                  (tip*.84,-.22,.18,.066,-.05),(tip,-width,width,.037,0)]]
        for k,(l,r) in enumerate(zip(sections,sections[1:])):
            g.loft("сигнальный" if k==4 else "эмаль",[l,r],k==0,k==4)
    return g


def mast():
    g=Geometry()
    turned(g,"concrete",0,0,[(0,2),(.31,2),(.47,1.63)],16,bottom=True)
    levels=[(.44,1.45),(3.7,1.30),(7.1,1.12),(10.55,.90),(14,.72),(17.5,.58),(20.8,.51),(24.10,.43)]
    lattice(g,levels,3,["эмаль","красный"],.102)
    for z in (18.41,22.05):
        turned(g,"цинк",0,0,[(z,1.01),(z+.11,1.01)],12, bottom=True)
    for i in range(3):
        a=i*TAU/3-math.pi/2
        n=Vector((math.cos(a),math.sin(a),0))
        u=Vector((-n.y,n.x,0))
        for z in (19.18,20.54):
            open_beam(g,"сталь",n*.39+Vector((0,0,z)),n*.92+Vector((0,0,z)),.069,4)
        rings=[]
        for z,w,d in ((18.73,.16,.078),(18.85,.24,.115),(20.95,.24,.115),(21.07,.16,.078)):
            rings.append([n*(.93+x*d)+u*(y*w)+Vector((0,0,z)) for x,y in ((-1,-1),(1,-1),(1,1),(-1,1))])
        g.loft("эмаль",rings)
    # Параболический радиорелейный отражатель и вынесенный облучатель.
    dish=[along_y(0,y,16.75,r,r,16) for y,r in ((-.46,.16),(-.64,.56),(-.98,.91))]
    g.loft("цинк",dish,True,False)
    g.loft("эмаль",[dish[-1],along_y(0,-.70,16.75,.30,.30,16)],False,True)
    for s in (-1,1):
        open_beam(g,"сталь",(s*.82,-.94,16.75),(0,-1.44,16.75),.025,4)
    turned(g,"цинк",0,0,[(24.08,.11),(26.05,.044)],8)
    turned(g,"красный",0,0,[(26.01,.085),(26.15,.058)],8)
    return g


def crane():
    g=Geometry()
    for s in (-1,1):
        x=s*8.05
        box(g,"сталь",x,0,0,.15,.22,14)
        for t in (-1,1):
            y=t*3.78
            box(g,"сталь",x,y,.32,.89,.74,2.05)
            for u in (-.59,.59):
                rod(g,"trim",(x-.30,y+u,.44),(x+.30,y+u,.44),.31,10)
            g.loft("охра",[rect(x,y,.84,.68,.90),rect(s*7.73,t*2.49,6.58,.59,.73),
                           rect(s*7.51,t*1.19,11.58,.54,.66)])
        box(g,"тёмная охра",s*7.86,0,4.32,4.58,.31,6.17)
        for t in (-1,1):
            open_beam(g,"охра",(s*7.85,t*3.01,4.51),(s*7.57,-t*1.65,9.96),.112,4)
        box(g,"охра",s*7.53,0,11.24,11.67,.86,3.26)
    for y in (-1.13,1.13):
        box(g,"охра",0,y,11.49,12.75,17.5,.46)
        box(g,"тёмная охра",0,y,11.47,11.58,17.49,.60)
        box(g,"цинк",0,y,12.75,12.84,17.46,.13)
        for i in range(11):
            box(g,"тёмная охра",-8.34+i*1.67,y,11.59,12.70,.068,.51)
    g.loft("охра",[rect(6.45,-1.24,9.62,1.29,1.14),rect(6.45,-1.37,10.16,1.50,1.43),
                    rect(6.45,-1.37,11.48,1.50,1.43)])
    box(g,"glass",6.45,-1.37,10.35,11.22,1.52,1.45)
    return g


def crane_tackle():
    carriage,cables,hook=Geometry(),Geometry(),Geometry()
    box(carriage,"сталь",0,0,.25,.59,2.15,2.93)
    rod(carriage,"цинк",(-.62,0,.11),(.61,0,.11),.34,12)
    for x in (-.24,.24):
        open_beam(cables,"сталь",(x,0,0),(x,0,-6.61),.04,6)
    box(hook,"охра",0,0,-.33,.15,.67,.32)
    path=[(0,-.31),(0,-.66),(-.16,-.86),(-.10,-1.09),(.13,-1.20),(.31,-1.06),(.33,-.92)]
    for a,b in zip(path,path[1:]):
        open_beam(hook,"сталь",(a[0],0,a[1]),(b[0],0,b[1]),.088,6)
    return carriage,cables,hook


def sock():
    g=Geometry()
    turned(g,"concrete",0,0,[(0,.5),(.22,.5),(.32,.38)],16,bottom=True)
    turned(g,"сталь",0,0,[(.32,.16),(.42,.16),(.43,.095),(6.13,.054)],12)
    return g


def sleeve():
    g=Geometry()
    open_beam(g,"цинк",(0,0,0),(0,-.45,0),.047,8)
    for s in (-1,1):
        open_beam(g,"цинк",(0,0,0),(s*.40,-.45,0),.021,5)
    profile=[(-.44,0,.42),(-.49,0,.419),(-.90,-.007,.381),(-1.32,-.039,.333),
             (-1.74,-.12,.279),(-2.15,-.27,.219),(-2.59,-.51,.151)]
    rings=[along_y(0,d,z,r,r,16) for d,z,r in profile]
    for i,(a,b) in enumerate(zip(rings,rings[1:])):
        key="цинк" if i==0 else ("красный" if i%2 else "эмаль")
        g.loft(key,[b,a],False,False)
    return g


def airplane():
    g=Geometry()
    def cross(x,w,z,h):
        return [(x,w*math.cos(i*TAU/12),z+h*math.sin(i*TAU/12)) for i in range(12)]
    sections=[(-3.84,.12,1.02,.17),(-3.34,.22,1.14,.29),(-1.61,.45,1.48,.49),
              (-.60,.63,1.74,.67),(1.25,.68,1.84,.69),(2.31,.55,1.91,.53),
              (2.87,.59,1.99,.57),(3.70,.61,2.03,.58),(4.01,.49,2.03,.47)]
    rings=[cross(*s) for s in sections]
    for i,(a,b) in enumerate(zip(rings,rings[1:])):
        for j in range(12):
            k=(j+1)%12
            key="борт" if i>=6 or j in (5,11) else "эмаль"
            g.face(key,[a[j],a[k],b[k],b[j]])
    g.face("эмаль",rings[0][::-1])
    g.face("trim",rings[-1])
    cab=[rect(.37,0,1.88,3.22,1.18),rect(.28,0,2.07,3.11,1.29),rect(.0,0,2.74,2.0,1.07)]
    g.loft("эмаль",cab)
    for side in (0,1,2,3):
        k=(side+1)%4
        face=[cab[1][side],cab[1][k],cab[2][k],cab[2][side]]
        for l,r in ((.05,.44),(.49,.95)) if side in (0,2) else ((.06,.94),):
            quad(g,"glass",face,l,r,.075,.94,.009)
    def wing(y,leading,trailing,z,h):
        chord=leading-trailing
        return [(x,y,z+off*h) for x,off in
                [(leading,0),(leading-.10*chord,.78),(leading-.30*chord,1),
                 (trailing,.04),(trailing+.22*chord,-.29),(leading-.13*chord,-.52)]][::-1]
    for s in (-1,1):
        sections=[wing(s*y,le,tr,z,h) for y,le,tr,z,h in
                  ((0,1.45,-.94,2.74,.20),(2.63,1.40,-.87,2.79,.18),
                   (4.42,1.18,-.70,2.86,.13),(4.75,1.09,-.58,2.87,.105),
                   (4.91,.79,-.30,2.88,.075))]
        if s<0:
            sections=[p[::-1] for p in sections]
        for i,(a,b) in enumerate(zip(sections,sections[1:])):
            g.loft("борт" if i>=2 else "эмаль",[a,b],False,i==3)
        for x in (-.43,1.07):
            open_beam(g,"сталь",(.27,s*.50,1.24),(x,s*3.19,2.79),.047,6)
        for x in (-.14,1.41):
            open_beam(g,"сталь",(x,s*.48,1.33),(.75,s*1.08,.42),.064,6)
        tail=[wing(s*y,le,tr,z,h) for y,le,tr,z,h in
              ((0,-2.56,-4.025,1.35,.12),(1.33,-2.83,-3.97,1.39,.09),(1.66,-3.21,-3.73,1.40,.05))]
        if s<0:
            tail=[p[::-1] for p in tail]
        g.loft("эмаль",tail,False,True)
    fin=[(-3.88,1.20),(-2.12,1.38),(-2.67,1.90),(-3.11,3.17),(-3.43,3.46587),
         (-3.81,3.40),(-3.95,2.98)]
    g.loft("борт",[[(x,y,z) for x,z in fin][::-1] for y in (-.075,.075)])
    open_beam(g,"сталь",(-3.36,0,.98),(-3.55,0,.21),.064,6)
    return g


def propeller():
    g=Geometry()
    a=.34
    for s in (-1,1):
        sections=[]
        for r,left,right in ((.09,-.071,.085),(.47,-.16,.088),(1.11,-.12,.061),(1.26,-.058,.032)):
            sections.append([(x,s*(u*math.cos(a)+r*math.sin(a)),
                              s*(r*math.cos(a)-u*math.sin(a))) for x,u in
                             ((-.042,left),(-.028,right),(.046,right),(.029,left))][::s])
        for i,(l,r) in enumerate(zip(sections,sections[1:])):
            g.loft("охра" if i==2 else "trim",[l,r],i==0,i==2)
    for x,r,next_x,next_r in ((-.12,.21,.06,.24),(.06,.24,.24,.16),(.24,.16,.36,.055)):
        g.loft("эмаль",[[(d,rr*math.cos(i*TAU/16),rr*math.sin(i*TAU/16)) for i in range(16)]
                        for d,rr in ((x,r),(next_x,next_r))],x<0,next_x==.36)
    return g


def reference_bounds():
    found={}
    for v in range(1,5):
        source=json.loads((OLD/f"landscape-kit-v{v}.mesh.json").read_bytes())
        for name in LABELS.keys() & source["assets"].keys():
            found[name]=(v,bounds(source["assets"][name]))
    assert found.keys()==LABELS.keys()
    return found


def fit_static(g,target):
    # Подгонка небольших асимметрий природных групп и наклона солнечного стола.
    points=[p for faces in g.faces.values() for face in faces for p in face]
    low,high=([fn(p[i] for p in points) for i in range(3)] for fn in (min,max))
    for faces in g.faces.values():
        for face in faces:
            for j,p in enumerate(face):
                face[j]=tuple(target[0][i]+(p[i]-low[i])/(high[i]-low[i])*
                              (target[1][i]-target[0][i]) for i in range(3))
    return g


def library(scene,legacy):
    roots,assets,pivots,mats,configs={},{},{},{},{}
    assembly={
        "WaterTower":water(),"PowerPylon":pylon(),"FireTruck":firetruck(),"Hangar":door_front(hangar()),
        "Silo":silo(),"HayBales":hay(),"Rocks":rocks(),"SolarArray":solar(),"WindTurbine":tower(True),
        "WindTurbineTower":tower(),"TurbineRotor":rotor(),"RadioMast":mast(),
        "GantryCrane":crane(),"Windsock":sock(),"Airplane":airplane(),
    }
    for name in ("HayBales","Rocks","SolarArray"):
        fit_static(assembly[name],legacy[name][1])
    def add(name,obname,g,position=(0,0,0),axis=None):
        for key in g.faces:
            if key not in mats:
                rgb,rough,metal=SURFACES[key]
                mat=mats[key]=material(key,rgb,rough,metal)
                cfg=configs[key]=dict(color=rgb,roughness=rough,metalness=metal)
                if key in ("lights_beacon","lights_front","lights_rear"):
                    strength=3.2 if key=="lights_beacon" else .8
                    shader=next(n for n in mat.node_tree.nodes if n.type=="BSDF_PRINCIPLED")
                    shader.inputs["Emission Color"].default_value=(*rgb,1)
                    shader.inputs["Emission Strength"].default_value=cfg["emission"]=strength
                if key in ("эмаль","красный","цинк","сталь"):
                    cfg["doubleSided"]=True
        ob=build_mesh(scene,roots[name],obname,g,mats,position)
        if name=="Rocks":
            for poly in ob.data.polygons:
                poly.use_smooth=True
        if axis:
            pivots[obname]=dict(asset=name,position=list(position),axis=list(axis))
            ob["axis"]=axis
        assets[name].extend(mesh_parts(ob))
    for name,g in assembly.items():
        root=roots[name]=bpy.data.objects.new(name,None)
        scene.collection.objects.link(root)
        root["название"]=LABELS[name]
        root.empty_display_size=.15
        assets[name]=[]
        add(name,name+"_Корпус",g)
    for x,axle in ((3.0,"F"),(.2,"M"),(-3.0,"R")):
        for side,letter in ((1,"L"),(-1,"R")):
            add("FireTruck","FireTruck_Wheel_"+axle+letter,wheel(side,.55,.18),
                (x,side*1.32,.55),(0,1,0))
    add("WindTurbine","WindTurbine_Ротор",rotor(True),(0,-2.2,19.4),(0,1,0))
    pivots["TurbineRotor"]=dict(asset="TurbineRotor",position=[0,0,0],axis=[0,1,0],
                               parentAsset="WindTurbineTower",mountPosition=list(MOUNT))
    roots["TurbineRotor"]["axis"]=[0,1,0]
    roots["TurbineRotor"]["mountPosition"]=MOUNT
    add("Windsock","Windsock_Рукав",sleeve(),(0,0,6.10),(0,0,1))
    carriage,cables,hook=crane_tackle()
    for key,g,z,axis,motion in (("Тележка",carriage,12.51,(1,0,0),"translation"),
                                 ("Канаты",cables,12.51,(0,0,1),"scale"),
                                 ("Крюк",hook,5.90,(0,0,1),"translation")):
        key="GantryCrane_"+key
        add("GantryCrane",key,g,(-2.17,0,z),axis)
        pivots[key]["motion"]=motion
        bpy.data.objects[key]["motion"]=motion
    add("Airplane","Airplane_Винт",propeller(),(4.14,0,2.03),(1,0,0))
    for s,letter in ((1,"L"),(-1,"R")):
        add("Airplane","Airplane_Wheel_"+letter,wheel(s,.41,.128),(.75,s*1.08,.41),(0,1,0))
    add("Airplane","Airplane_Wheel_T",wheel(1,.20,.077),(-3.55,0,.20),(0,1,0))
    clamps=[[0,s*span,round(h-1.05,2)] for h,span in ARMS for s in (-1,1)]
    roots["PowerPylon"]["wirePoints"]=json.dumps(clamps)
    meta=dict(partSpace="asset",pivots=pivots,wirePoints={"PowerPylon":clamps})
    return roots,dict(version=1,coordinates="Метры, Z вверх. Локальные координаты старых ассетов.",
                      assets=assets,materials=configs,meta=meta)


def verify_geometry(bundle,legacy):
    stats={}
    for name,parts in bundle["assets"].items():
        bb=bounds(parts)
        count=sum(len(p["index"])//3 for p in parts)
        budget={"PowerPylon":900,"FireTruck":1500}.get(name,1200)
        error=max(abs(a-b) for u,v in zip(bb,legacy[name][1]) for a,b in zip(u,v))
        assert count<=budget and error<.0001,(name,count,budget,bb,legacy[name],error)
        for p in parts:
            verts=[Vector(xyz) for xyz in zip(*[iter(p["position"])]*3)]
            for i,j,k in zip(*[iter(p["index"])]*3):
                assert (verts[j]-verts[i]).cross(verts[k]-verts[i]).length>1e-9,(name,p["name"])
        stats[name]=dict(bbox=bb,triangles=count,limit=budget,label=LABELS[name])
    for pt in bundle["meta"]["wirePoints"]["PowerPylon"]:
        # Ось цилиндрического зажима проходит через точку провода по X.
        for x in (-.15,.15):
            points=[v for p in bundle["assets"]["PowerPylon"] if p["material"]=="сталь"
                    for v in zip(*[iter(p["position"])]*3) if abs(v[0]-x)<.00001
                    and math.hypot(v[1]-pt[1],v[2]-pt[2])<.070]
            assert len(set(points))==4
            assert all(abs(sum(v[i] for v in set(points))/4-pt[i])<1e-5 for i in (1,2))
    return stats


def verify_glb(path,bundle):
    raw=path.read_bytes()
    assert struct.unpack_from("<4sII",raw)==(b"glTF",2,len(raw))
    size,kind=struct.unpack_from("<I4s",raw,12)
    assert kind==b"JSON"
    doc=json.loads(raw[20:20+size])
    nodes={n["name"]:n for n in doc["nodes"]}
    assert {doc["nodes"][i]["name"] for i in doc["scenes"][0]["nodes"]}==set(LABELS)
    for name,stats in bundle["meta"]["models"].items():
        meshes=[doc["meshes"][doc["nodes"][i]["mesh"]] for i in nodes[name]["children"]]
        count=sum(doc["accessors"][p["indices"]]["count"]//3 for m in meshes for p in m["primitives"])
        assert count==stats["triangles"],(name,count)
        xyz=[]
        for index in nodes[name]["children"]:
            node=doc["nodes"][index]
            off=node.get("translation",(0,0,0))
            for p in doc["meshes"][node["mesh"]]["primitives"]:
                acc=doc["accessors"][p["attributes"]["POSITION"]]
                for b in ("min","max"):
                    x,y,z=[a+d for a,d in zip(acc[b],off)]
                    xyz.append((x,-z,y))
        assert max(abs(f(p[i] for p in xyz)-stats["bbox"][k][i]) for k,f in enumerate((min,max))
                   for i in range(3))<.0001,name
    for key,p in bundle["meta"]["pivots"].items():
        x,y,z=p["position"]
        assert max(abs(a-b) for a,b in zip(nodes[key].get("translation",(0,0,0)),(x,z,-y)))<.0001,key
    beacon=next(m for m in doc["materials"] if m["name"]=="lights_beacon")
    assert max(beacon["emissiveFactor"])>0


def pictures(scene,roots,directory,selected):
    directory.mkdir(exist_ok=True)
    def object_data(name,data):
        ob=bpy.data.objects.new(name,data)
        scene.collection.objects.link(ob)
        return ob
    scene.render.engine="CYCLES"
    scene.cycles.samples=8
    scene.cycles.use_denoising=True
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format="PNG"
    scene.render.image_settings.color_mode="RGB"
    sky=scene.world=bpy.data.worlds.new("Дневной свет")
    sky.use_nodes=True
    bg=next(n for n in sky.node_tree.nodes if n.type=="BACKGROUND")
    bg.inputs[0].default_value=(.77,.86,1,1)
    bg.inputs[1].default_value=.61
    sun=bpy.data.lights.new("Солнце","SUN")
    sun.energy=2.65
    sun.angle=math.radians(12)
    sun.color=(1,.93,.81)
    object_data("Солнце",sun).rotation_euler=Vector((-.61,.42,-1)).to_track_quat("-Z","Y").to_euler()
    floor=Geometry()
    floor.face("грунт",rect(0,0,-.018,3000,3000))
    build_mesh(scene,None,"Площадка",floor,{"грунт":material("грунт",(.225,.249,.233),.96,0)})
    clothes={"coat":(.73,.22,.06),"boots":(.035,.039,.036),"trousers":(.067,.10,.14),
             "skin":(.62,.35,.21),"hair":(.075,.045,.025)}
    person=build_mesh(scene,None,"Человек",scale_person(),{k:material(k,c,.8,0) for k,c in clothes.items()})
    person.scale.z=1.8/(1.8-.002)
    person.rotation_euler.z=.22
    cam=object_data("Камера",bpy.data.cameras.new("Камера"))
    scene.camera=cam
    cam.data.type="ORTHO"
    cam.data.sensor_fit="HORIZONTAL"
    cam.data.clip_end=2500
    eyes={"PowerPylon":(1,-.21,.10),"RadioMast":(.79,-1,.13),"GantryCrane":(.49,-1,.32),
          "TurbineRotor":(.18,-1,.09),"WindTurbine":(.25,-1,.13),"WindTurbineTower":(.98,-.56,.18),
          "Silo":(.57,-1,.32),"Windsock":(1,-.25,.18),"Rocks":(.47,-1,.58),
          "SolarArray":(.48,-1,.66),"HayBales":(.41,-1,.37),"Airplane":(.62,-1,.38),
          "FireTruck":(.64,-1,.34)}
    for name,root in roots.items():
        if name not in selected:
            continue
        for other in roots.values():
            for child in other.children:
                child.hide_render=other!=root
        root.location=(0,0,0)
        local=[v.co+child.location for child in root.children for v in child.data.vertices]
        lowest=min(p.z for p in local)
        root.location.z=-lowest
        model=[p+root.location for p in local]
        eye=Vector(eyes.get(name,(.55,-1,.31))).normalized()
        rotation=(-eye).to_track_quat("-Z","Y")
        right=rotation @ Vector((1,0,0))
        plane=max(right.dot(p) for p in model)
        person.location=right*(plane+max(.85,min(2.0,plane*.20)))+Vector((eye.x,eye.y,0))*.66
        person.location.z=-.002*person.scale.z
        bpy.context.view_layer.update()
        projected=[rotation.inverted() @ p for p in model+[person.matrix_world @ v.co for v in person.data.vertices]]
        l,r=min(p.x for p in projected),max(p.x for p in projected)
        b,t=min(p.y for p in projected),max(p.y for p in projected)
        w,h=(900,1120) if (t-b)>(r-l)*1.16 else (1200,850)
        scene.render.resolution_x,scene.render.resolution_y=w,h
        cam.data.ortho_scale=max(r-l,(t-b)*w/h)*1.18
        cam.rotation_euler=rotation.to_euler()
        cam.location=rotation @ Vector(((l+r)/2,(b+t)/2,85))
        scene.render.filepath=str(directory/(name+".png"))
        bpy.ops.render.render(write_still=True)


def report(directory,bundle,legacy,photos):
    def number(n):
        return (f"{n:.5f}".rstrip("0").rstrip(".") if n else "0").replace(".",",").replace("-","−")
    def extent(bb):
        return " / ".join("…".join(number(p[i]) for p in bb) for i in range(3))
    lines=["# Инфраструктура и окраины", "",
           "15 моделей. Границы указаны в метрах по осям X / Y / Z, в локальной системе Blender и симулятора. "
           "Исходные значения измерены по вершинам landscape-kit-v1…v4. Новые измерены по mesh.json и сверены с GLB. "
           "Число треугольников включает все детали, в том числе колёса, зажимы и лопасти.", "",
           "| Модель | Исходный набор | Старые границы X / Y / Z, м | Новые границы X / Y / Z, м | Треугольники / предел |",
           "|---|---|---|---|---:|"]
    for name,label in LABELS.items():
        v,old=legacy[name]
        st=bundle["meta"]["models"][name]
        caption=f"[{label}]({NAME}-views/{name}.png)" if name in photos else label
        lines.append(f"| {caption} · `{name}` | v{v} | {extent(old)} | {extent(st['bbox'])} | {st['triangles']} / {st['limit']} |")
    lines+=["","## Подвесы ЛЭП","",
        "В `public/modules/world/incidents.ts` функция `powerWirePoint` вычитает 1,05 м из высоты траверсы. "
        "При нулевом повороте и единичном масштабе ось каждого зажима идёт по X. "
        "Центры вписаны в `meta.wirePoints.PowerPylon`. Пары координат ниже относятся к двум сторонам опоры.","",
        "| Высота траверсы, м | X, м | Y, м | Z провода, м |","|---:|---:|---:|---:|"]
    for h,y in ARMS:
        lines.append(f"| {number(h)} | 0 | ±{number(y)} | {number(h-1.05)} |")
    lines+=["","## Установка и вращение","",
        "- Ворота ангара, лестницы водонапорной башни и силоса обращены к −Y. Носы самолёта и автоцистерны смотрят в +X. Рукав ветроуказателя вытянут в −Y.",
        "- В mesh.json вершины всех мешей даны в системе ассета (`meta.partSpace = asset`). Для анимации вокруг точки P вычтите P из вершин и поместите узел обратно в P. В GLB и Blender начало подвижного меша уже находится в центре вращения.",
        "- Отдельный ротор ставится в (0 / −1,65 / 19,4) относительно башни, как в `environment/training/mesh.ts`. Его локальный центр — (0 / 0 / 0), код в `world/runtime.ts` вращает его вокруг +Y. У цельной версии v2 ступица находится в (0 / −2,2 / 19,4), размах лопастей другой.",
        "- Колёса автоцистерны следуют схеме street-ru-v1. F, M, R обозначают переднюю, среднюю и заднюю оси, L и R — стороны. Материал маячков `lights_beacon` имеет коэффициент свечения 3,2.",
        "- Тележка крана, канаты и крюк перемещаются по X вместе. Для подъёма крюка на h метров прибавьте h к Z крюка и задайте канатам масштаб по Z, равный (6,61 − h) / 6,61. Начало канатов находится у барабана. Виды движения указаны в поле `motion`.",
        "- При экспорте в GLB координаты преобразованы в (X, Z, −Y). В файле Blender корни расставлены для обзора, их дочерние меши сохраняют локальные координаты.",
        "", "| Подвижный узел | Центр X / Y / Z, м | Ось X / Y / Z |","|---|---|---|"]
    for key,m in bundle["meta"]["pivots"].items():
        lines.append("| `"+key+"` | "+" / ".join(map(number,m["position"]))+" | "+" / ".join(map(number,m["axis"]))+" |")
    if photos:
        lines+=["","Ссылки в таблице открывают отдельные снимки. Рост фигуры — 1,80 м. Для фотографии отдельный ротор поставлен концами нижних лопастей на площадку. Это положение применяется только при съёмке."]
    (directory/(NAME+"-report.md")).write_text("\n".join(lines)+"\n",encoding="utf8")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,default=STAGING)
    group=parser.add_mutually_exclusive_group()
    group.add_argument("--skip-photos",action="store_true")
    group.add_argument("--views",choices=list(LABELS),nargs="+",help="Переснять выбранные модели.")
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    directory=args.out.resolve()
    directory.mkdir(exist_ok=True,parents=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene
    scene.name="Инфраструктура и окраины"
    scene.unit_settings.system="METRIC"
    legacy=reference_bounds()
    roots,bundle=library(scene,legacy)
    bundle["meta"]["models"]=verify_geometry(bundle,legacy)
    packed=directory/(NAME+".mesh.json")
    packed.write_text(json.dumps(bundle,ensure_ascii=False,separators=(",",":")),encoding="utf8")
    glb=directory/(NAME+".glb")
    bpy.ops.export_scene.gltf(filepath=str(glb),export_format="GLB",use_active_scene=True,export_extras=True)
    verify_glb(glb,json.loads(packed.read_bytes()))
    for i,root in enumerate(roots.values()):
        root.location=((i%5-2)*25,(i//5-1)*24,0)
    scene["meta"]=json.dumps(bundle["meta"],ensure_ascii=False)
    for area in bpy.context.screen.areas:
        if area.type=="VIEW_3D":
            view=area.spaces.active
            view.region_3d.view_location=(0,0,6.5)
            view.region_3d.view_distance=104
            view.region_3d.view_rotation=Vector((-.28,1,-.64)).to_track_quat("-Z","Y")
            view.shading.color_type="MATERIAL"
            view.overlay.show_overlays=False
    bpy.context.preferences.filepaths.save_version=0
    bpy.context.preferences.filepaths.file_preview_type="NONE"
    bpy.ops.wm.save_as_mainfile(filepath=str(directory/(NAME+".blend")),compress=True)
    view_dir=directory/(NAME+"-views")
    if not args.skip_photos:
        pictures(scene,roots,view_dir,args.views or LABELS)
    report(directory,bundle,legacy,{name for name in LABELS if (view_dir/(name+".png")).is_file()})


if __name__=="__main__":
    main()
