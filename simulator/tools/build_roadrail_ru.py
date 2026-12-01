"""Мосты, станция и организация движения. Запуск из simulator:

blender -b --factory-startup --python-exit-code 1 -P tools/build_roadrail_ru.py
После -- можно указать --out КАТАЛОГ. Все линейные размеры в метрах.
"""
import argparse
import json
import math
import random
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import build_town_ru as town
from build_town_ru import Geometry, box, rect, rod, turned


NAME = "roadrail-ru-v1"
STAGING = HERE.parent / "pioneer-models-staging"
# Линейные RGB. Сталь ферм и навеса окрашена, цинк ограждений открыт.
COLORS = {
    "Бетон": (.47, .46, .41), "Грань бетона": (.67, .65, .57),
    "Тёмный бетон": (.29, .31, .30), "Асфальт": (.085, .096, .10),
    "Щебень": (.26, .24, .21), "Откос": (.38, .36, .28),
    "Сталь фермы": (.16, .30, .29), "Торец балки": (.11, .19, .20),
    "Цинк": (.52, .57, .57), "Сталь": (.20, .25, .26),
    "Кровля": (.15, .30, .35), "Каркас": (.068, .15, .18),
    "Полоса": (.96, .62, .075), "Белый": (.93, .94, .90),
    "Чёрный": (.012, .016, .019), "Корпус": (.035, .047, .053),
    "Красный": (.77, .028, .022), "Синий": (.020, .135, .51),
    "Жёлтый": (.99, .67, .038), "Зелёный": (.018, .70, .24),
}
METAL = {"Цинк", "Сталь", "Сталь фермы", "Каркас", "Кровля", "Торец балки"}


class Model:
    def __init__(self, title, budget, **meta):
        self.meta = dict(title=title, pivot=[0, 0, 0], budget=budget, **meta)
        self.parts = {}

    def part(self, name, pivot=(0, 0, 0)):
        g = Geometry()
        self.parts[name] = (g, pivot)
        return g


def along(g, mat, start, end, section):
    """Замкнутый профиль (Y,Z) против часовой стрелки, выдавленный вдоль X."""
    g.loft(mat, [[(x, y, z) for y, z in section] for x in (start, end)])


def strip(g, mat, x0, x1, y0, y1, z):
    g.face(mat, [(x0,y0,z), (x1,y0,z), (x1,y1,z), (x0,y1,z)])


def span(road, w):
    side = 1.5 if road else .55
    half = w / 2 + side
    girder_z = -.73 if road else -.80
    m = Model("Автодорожный балочный пролёт" if road else "Пролёт путепровода",
              400, stepX=6, roadWidth=w, deckWidth=2*half, soffitZ=girder_z,
              sideModule="RoadBridge_Railing" if road else "Overpass_Barrier",
              sideY=[-half+.13, half-.13], sideZ=.14 if road else .06)
    g = m.part("Deck")
    along(g, "Бетон", 0, 6, [(-half+.18,-.31),(half-.18,-.31),
                             (half,-.17),(half,-.05),(-half,-.05),(-half,-.17)])
    box(g, "Асфальт", 3, 0, -.05, 0, 6, w)
    for sign in (-1, 1):
        y = sign*(w/2+side/2)
        box(g,"Грань бетона",3,y,-.05,m.meta["sideZ"],6,side)
    for i in range(4):
        y = (2*i/3-1)*(half-.65)
        profile = [(-.28,girder_z),(.28,girder_z),(.28,girder_z+.10),
                   (.095,girder_z+.17),(.095,-.39),(.32,-.32),(.32,-.31),
                   (-.32,-.31),(-.32,-.32),(-.095,-.39),(-.095,girder_z+.17),
                   (-.28,girder_z+.10)]
        along(g,"Тёмный бетон",0,6,[(y+dy,z) for dy,z in profile])
    return m


def rail_span():
    m = Model("Однопутная сквозная ферма",400,stepX=20,ballastWidth=3.2,
              soffitZ=-.65,trackAxisY=0,ballastTopZ=0)
    g = m.part("Truss")
    along(g,"Бетон",0,20,[(-2.2,-.65),(2.2,-.65),(2.35,-.39),
                           (2.35,-.22),(-2.35,-.22),(-2.35,-.39)])
    along(g,"Щебень",0,20,[(-1.6,-.22),(1.6,-.22),(1.45,0),(-1.45,0)])
    # Разрезная ферма с ездой понизу. Порталы оставляют место кузову поезда.
    for s in (-1,1):
        y = s*2.30
        box(g,"Сталь фермы",10,y,-.29,.09,20,.25)
        box(g,"Сталь фермы",10,y,4.98,5.20,19.72,.21)
        for i in range(5):
            x = .17+i*4.915
            box(g,"Сталь фермы",x,y,.085,4.99,.22,.20)
            if i < 4:
                z0,z1 = (.09,5.05) if i%2==0 else (5.05,.09)
                rod(g,"Сталь фермы",(x,y,z0),(x+4.915,y,z1),.145,4)
            if s == 1:
                box(g,"Торец балки",x,0,5.00,5.19,.19,4.62)
    return m


def support(family, kind, width, soffit):
    pier = kind == "Pier"
    over = family == "Overpass"
    neck = soffit-.34
    m = Model("Промежуточная опора" if pier else "Береговой устой" if not over
              else "Устой с обратными стенками",300,deckWidth=width,capTopZ=soffit,
              supportHeight=1,bodyTopZ=neck,bodyPart="Body",capPart="Cap",
              bankDirection=None if pier else [-1,0,0])
    cap = m.part("Cap")
    box(cap,"Тёмный бетон",0,0,neck,soffit-.09,1.1,width-.25)
    for s in (-1,1):
        box(cap,"Сталь",0,s*(width/2-.55),soffit-.09,soffit,.66,.66)
    body = m.part("Body",(0,0,neck))
    if pier:
        # Заострённые торцы стенки служат ледорезами.
        h = width/2-.36
        ring = [(-.36,-h+.56),(0,-h),(.36,-h+.56),(.36,h-.56),(0,h),(-.36,h-.56)]
        body.loft("Бетон",[[(x*k,y,z) for x,y in ring] for k,z in ((1.3,neck-1),(1,neck))])
    else:
        box(body,"Бетон",-.1,0,neck-1,neck,.85,width-.38)
        for s in (-1,1):
            y = s*(width/2-.34)
            if over:
                body.loft("Бетон",[rect(-1.35,y,neck-1,2.7,.28),
                                   rect(-1.25,y,neck,2.5,.23)])
            else:
                # Два закруглённых крыла конуса. Верх и подошва масштабируются вместе со стенкой.
                levels = []
                for z,r in ((neck-1,2.4),(neck,.61)):
                    arc = [(0,y,z)] + [(-r*math.sin(i*math.pi/12),
                                           y+s*r*math.cos(i*math.pi/12),z) for i in range(7)]
                    levels.append(arc if s==1 else arc[::-1])
                body.loft("Бетон",levels)
    return m


def guard(which):
    length = 4 if which=="RoadBarrier" else 6
    m = Model({"RoadBarrier":"Металлическое дорожное ограждение",
               "Overpass_Barrier":"Бетонный парапет", "RoadBridge_Railing":"Мостовые перила"}[which],
              300,stepX=length)
    g = m.part("Guard")
    if which=="Overpass_Barrier":
        along(g,"Грань бетона",0,length,[(-.13,0),(.13,0),(.13,.21),(.077,.49),
                                          (.072,.82),(-.072,.82),(-.077,.49),(-.13,.21)])
    elif which=="RoadBarrier":
        for x in (1,3):
            box(g,"Сталь",x,.085,0,.75,.11,.10)
        # Двухволновая балка, открытый тыльный профиль с загнутыми кромками.
        profile=[(.065,.48),(-.025,.50),(-.085,.56),(-.025,.63),(-.085,.70),(-.025,.77),(.065,.79)]
        along(g,"Цинк",0,4,profile+[(y+.018,z) for y,z in profile[::-1]])
    else:
        for x in (.5,2.5,4.5):
            g.loft("Каркас",[rect(x,0,z,.082,.095) for z in (0,1.06)],False,False)
        for z,d in ((.30,.045),(.68,.045),(1.04,.095)):
            g.loft("Сталь фермы",[[(x,-d/2,z),(x,d/2,z),(x,d/2,z+.06),(x,-d/2,z+.06)]
                                  for x in (0,6)],False,False)
        for x in (1.16,1.84,3.16,3.84,5.16,5.84):
            g.loft("Сталь фермы",[[(x-.022,-.020,z),(x+.022,-.020,z),(x,.021,z)]
                                  for z in (.34,1.04)],False,False)
    return m


def platform(w, h, end=False):
    # В торце высокая платформа завершается лестницей, низкая — цельным пандусом.
    length = (2.1 if h>1 else 2.4) if end else 6
    m = Model("Торцевой сход" if end else "Посадочная платформа",250,stepX=length,
              width=w,platformHeight=h,railSide=[0,-1,0],railheadZ=0,
              connectionZ=h, **({"highEndX":0,"groundEndX":length} if end else {}))
    g = m.part("Platform")
    if not end:
        box(g,"Тёмный бетон",3,0,0,h*.78,6,w-.22)
        box(g,"Грань бетона",3,0,h*.78,h,6,w)
        for x in (.045,2,4):
            strip(g,"Бетон",x,x+.018,-w/2,w/2,h+.001)
        strip(g,"Полоса",0,6,-w/2+.24,-w/2+.38,h+.003)
        for x in (.40,2.40,4.40):
            g.face("Белый",[(x,-w/2,h*.81),(x+.62,-w/2,h*.81),
                             (x+.62,-w/2,h*.96),(x,-w/2,h*.96)])
    elif h>1:
        for i in range(7):
            z=h*(7-i)/7
            box(g,"Бетон",.30*i+.15,0,0,z,.30,w)
            strip(g,"Полоса",.30*i+.238,.30*i+.288,-w/2+.05,w/2-.05,z+.002)
    else:
        profile = [(0,0),(length,0),(0,h)]
        g.loft("Бетон",[[(x,y,z) for x,z in profile[::-1]] for y in (-w/2,w/2)])
        g.face("Полоса",[(x,y,h*(1-x/length)+.002) for x,y in
                         ((0,-w/2+.24),(length,-w/2+.24),(length,-w/2+.38),(0,-w/2+.38))])
    return m


def canopy(w):
    m = Model("Станционный навес",250,stepX=6,roofWidth=w+.30,base="На поверхности платформы")
    g = m.part("Canopy")
    half=(w+.30)/2
    for x in (1.5,4.5):
        box(g,"Тёмный бетон",x,0,0,.16,.28,.32)
        box(g,"Каркас",x,0,.16,2.62,.13,.16)
        for s in (-1,1):
            rod(g,"Каркас",(x,0,2.04),(x,s*(half-.14),2.68),.069,4)
    # Двускатный «обратный» профиль, водосбор по оси навеса.
    along(g,"Кровля",0,6,[(-half,2.74),(0,2.53),(half,2.74),(half,2.85),(0,2.64),(-half,2.85)])
    for y in (-half,half):
        box(g,"Цинк",3,y,2.74,2.86,6,.038)
    return m


def ring2(rx, ry, n=16, phase=0):
    return [(rx*math.cos(phase+i*math.tau/n),ry*math.sin(phase+i*math.tau/n))
            for i in range(n)]


def quad2(x0,x1,y0,y1):
    return [(x0,y0),(x1,y0),(x1,y1),(x0,y1)]


def decal(g, mat, project, pts):
    area = sum(x*v-u*y for (x,y),(u,v) in zip(pts,pts[1:]+pts[:1]))
    g.face(mat,[project(x,y) for x,y in (pts if area>0 else pts[::-1])])


def stroke(g, mat, project, a, b, width):
    dx,dy=b[0]-a[0],b[1]-a[1]
    k=width/(2*math.hypot(dx,dy))
    nx,ny=-dy*k,dx*k
    decal(g,mat,project,[(a[0]+nx,a[1]+ny),(a[0]-nx,a[1]-ny),
                          (b[0]-nx,b[1]-ny),(b[0]+nx,b[1]+ny)])


def figure(g, mat, project, walk):
    if walk:
        silhouette=[(-.16,.44),(.12,.46),(.27,.16),(.57,.05),(.52,-.06),
                    (.18,.02),(.06,.16),(-.02,-.10),(.18,-.27),(.48,-.60),
                    (.32,-.69),(-.03,-.38),(-.17,-.26),(-.36,-.50),(-.60,-.64),
                    (-.69,-.51),(-.47,-.32),(-.27,-.02),(-.18,.21),
                    (-.37,.07),(-.48,-.11),(-.60,-.05),(-.49,.20)]
    else:
        silhouette=[(-.18,.42),(.18,.42),(.25,.31),(.27,-.08),(.17,-.08),
                    (.13,.18),(.13,-.67),(.024,-.67),(0,-.16),(-.024,-.67),
                    (-.13,-.67),(-.13,.18),(-.17,-.08),(-.27,-.08),(-.25,.31)]
    decal(g,mat,project,silhouette)
    decal(g,mat,project,[(x,y+.63) for x,y in ring2(.16,.16,8)])


def signal(style):
    cant = style=="TrafficLightCantilever"
    ped = style=="PedestrianLight"
    centre = 5.74 if cant else 2.75
    y = 6 if cant else 0
    m = Model({"TrafficLight":"Транспортный светофор Т.1",
               "TrafficLightCantilever":"Транспортный светофор на консоли",
               "PedestrianLight":"Двухсекционный пешеходный светофор"}[style],300,
              front=[1,0,0],lamps={},lampRadius=.115,housingCentre=[0,y,centre],
              armReach=6 if cant else 0)
    g=m.part("Housing")
    pole_h=6.45 if cant else 3.3
    turned(g,"Цинк",0,0,[(0,.15 if cant else .086),(.22,.15 if cant else .086),
                          (.26,.099 if cant else .067),(pole_h,.075 if cant else .055)],8)
    if cant:
        rod(g,"Цинк",(0,0,6.35),(0,6.10,6.35),.082,8)
        rod(g,"Сталь",(0,.04,5.60),(0,1.75,6.35),.047,4)
        box(g,"Корпус",0,y,6.20,6.38,.085,.09)
    height=.64 if ped else 1.
    box(g,"Корпус",0,y,centre-height/2,centre+height/2,.28,.34)
    box(g,"Чёрный",.105,y,centre-height/2-.045,centre+height/2+.045,.029,.435)
    states=[("Red","Красный",.145),("Green","Зелёный",-.145)] if ped else [
        ("Red","Красный",.25),("Yellow","Жёлтый",0),("Green","Зелёный",-.25)]
    for name,mat,dz in states:
        z=centre+dz
        key="Lamp_"+name
        pivot=(.17,y,z)
        lamp=m.part(key,pivot)
        m.meta["lamps"][key]=list(pivot)
        # Верхний полуцилиндр козырька, нижняя кромка открыта для обзора.
        arc=[(y+.129*math.cos(i*math.pi/8),z+.129*math.sin(i*math.pi/8)) for i in range(9)]
        for (a,b),(c,d) in zip(arc,arc[1:]):
            g.face("Корпус",[(.139,a,b),(.33,a,b),(.33,c,d),(.139,c,d)][::-1])
        if ped:
            decal(g,"Чёрный",lambda u,v:(.158,y+u,z+v),ring2(.121,.121))
            figure(lamp,mat,lambda u,v:(.17,y+u*.136,z+v*.136),name=="Green")
        else:
            lamp.loft(mat,[[(x,y+u,z+v) for u,v in ring2(r,r,14)]
                           for x,r in ((.145,.115),(.195,.108))],bottom=False)
    return m


def sign(name,code):
    m=Model("Дорожный знак "+code,120,front=[0,-1,0],code=code,panelBottomZ=2.10)
    g=m.part("Sign")
    if name in ("Children","GiveWay"):
        pts=[(-.345,-.295),(.345,-.295),(0,.30)]
        if name=="GiveWay":
            pts=[(-x,-z) for x,z in pts]
    elif name=="MainRoad":
        pts=[(0,-.345),(.345,0),(0,.345),(-.345,0)]
    elif name=="ParkingSign":
        pts=quad2(-.31,.31,-.34,.34)
    elif name=="StopSign":
        pts=ring2(.345,.345,8,math.pi/8)
    else:
        pts=ring2(.335,.335,16)
    centre=2.1-min(z for x,z in pts)
    m.meta["panelCentre"]=[0,-.051,centre]
    turned(g,"Цинк",0,.012,[(0,.030),(centre+.07,.030)],6)
    # Борт и оборот серые; лицевая сторона многослойная, рисунок целиком в геометрии.
    area=sum(x*v-u*z for (x,z),(u,v) in zip(pts,pts[1:]+pts[:1]))
    if area<0:
        pts.reverse()
    g.loft("Цинк",[[(x,y,centre+z) for x,z in pts] for y in (-.021,-.051)],top=False)
    def paint(col, points, depth):
        decal(g,col,lambda x,z:(x,-.051-depth,centre+z),points)
    inner = "Белый" if name in ("Children","GiveWay","SpeedLimit40") else {
        "MainRoad":"Жёлтый","ParkingSign":"Синий","StopSign":"Красный","NoEntry":"Красный"}.get(name)
    outer = "Красный" if name in ("Children","GiveWay","SpeedLimit40","NoEntry") else "Белый"
    paint(outer,pts,0)
    if name!="NoEntry":
        scale={"MainRoad":.78,"ParkingSign":.93,"StopSign":.93}.get(name,.80)
        paint(inner,[(x*scale,z*scale) for x,z in pts],.0018)
    face=lambda x,z:(x,-.055,centre+z)
    if name=="NoEntry":
        paint("Белый",quad2(-.235,.235,-.056,.056),.003)
    if name=="Children":
        for x,z,k in ((-.067,-.085,.121),(.075,-.119,.086)):
            figure(g,"Чёрный",lambda u,v:(x+u*k,-.055,centre+z+v*k),True)
        stroke(g,"Чёрный",face,(-.013,-.090),(.061,-.105),.014)
    if name=="SpeedLimit40":
        # Наклонная четвёрка и овальный ноль с настоящим просветом.
        paint("Чёрный",[(-.106,.127),(-.068,.127),(-.068,-.033),(-.037,-.033),
                        (-.037,-.071),(-.068,-.071),(-.068,-.127),(-.111,-.127),
                        (-.111,-.071),(-.207,-.071),(-.207,-.031)],.004)
        paint("Белый",[(-.111,.057),(-.111,-.033),(-.165,-.033)],.005)
        # У овала общие сегменты кольца, чтобы уложиться в бюджет знака.
        outer_ring=ring2(.085,.134,10)
        inner_ring=ring2(.043,.093,10)
        for i in range(10):
            j=(i+1)%10
            paint("Чёрный",[(.081+x,z) for x,z in
                            (outer_ring[i],outer_ring[j],inner_ring[j],inner_ring[i])],.004)
    if name in ("StopSign","ParkingSign"):
        # Ломаные осевых линий обязательных символов STOP и P.
        glyphs={
            "S":[[(.92,.87),(.76,1),(.22,1),(.04,.82),(.06,.60),(.89,.39),
                  (.92,.19),(.76,0),(.18,0),(.04,.13)]],
            "T":[[(0,1),(1,1)],[(.5,1),(.5,0)]],
            "O":[[(.20,0),(0,.17),(0,.82),(.20,1),(.79,1),(1,.82),
                  (1,.17),(.79,0),(.20,0)]],
            "P":[[(.08,0),(.08,1),(.73,1),(.95,.84),(.95,.65),(.73,.49),(.08,.49)]],
        }
        parking=name=="ParkingSign"
        word="P" if parking else "STOP"
        w,h,gap=(.22,.37,0) if parking else (.095,.151,.028)
        for i,ch in enumerate(word):
            x0=-(len(word)*w+(len(word)-1)*gap)/2+i*(w+gap)
            for path in glyphs[ch]:
                for a,b in zip(path,path[1:]):
                    stroke(g,"Белый",face,(x0+w*a[0],h*(a[1]-.5)),
                           (x0+w*b[0],h*(b[1]-.5)),.039 if parking else .017)
    return m


def station_sign():
    m=Model("Станционная табличка",120,front=[0,-1,0])
    g=m.part("Board")
    for x in (-.78,.78):
        box(g,"Цинк",x,0,0,2.03,.072,.075)
    box(g,"Синий",0,-.06,1.53,2.07,2.16,.065)
    decal(g,"Белый",lambda x,z:(x,-.094,z),quad2(-1.035,1.035,1.57,2.03))
    return m


def blocks(length):
    m=Model("Фундаментный блок ФБС",200,length=length,width=.60,height=.58)
    g=m.part("Block")
    w,h=.60,.58
    # Фаски и паз под раствор на обоих торцах.
    a=length/2
    outline=[(-a,-w/2+.035),(-a+.035,-w/2),(a-.035,-w/2),(a,-w/2+.035),
             (a,-.083),(a-.045,-.069),(a-.045,.069),(a,.083),
             (a,w/2-.035),(a-.035,w/2),(-a+.035,w/2),(-a,w/2-.035),
             (-a,.083),(-a+.045,.069),(-a+.045,-.069),(-a,-.083)]
    g.loft("Бетон",[[(x*k,y*k,z) for x,y in outline]
                    for k,z in ((.985,0),(1,.025),(1,h-.033),(.977,h))])
    for x in (-length*.24,length*.24):
        rings=[]
        for i in range(5):
            t=i*math.pi/4
            centre=Vector((x+.084*math.cos(t),0,h-.016+.083*math.sin(t)))
            radial=Vector((math.cos(t)*.011,0,math.sin(t)*.011))
            lateral=Vector((0,.011,0))
            rings.append([centre+offset for offset in (radial,lateral,-radial,-lateral)])
        g.loft("Сталь",rings,False,False)
    return m


def catalogue():
    models={}
    for family in ("RoadBridge","Overpass","RailBridge"):
        for w in ([3.2] if family=="RailBridge" else [7,8,10]):
            rail=family=="RailBridge"
            suffix="" if rail else "_"+str(w)
            deck=rail_span() if rail else span(family=="RoadBridge",w)
            width=4.72 if rail else deck.meta["deckWidth"]
            models[family+"_SpanSegment"+suffix]=deck
            for kind in ("Pier","Abutment"):
                models[family+"_"+kind+suffix]=support(family,kind,width,deck.meta["soffitZ"])
    for key in ("RoadBridge_Railing","Overpass_Barrier","RoadBarrier"):
        models[key]=guard(key)
    for w,tag in ((2.6,"26"),(4,"40")):
        for h,level in ((.2,"Low"),(1.1,"High")):
            for end,kind in ((False,"Segment"),(True,"End")):
                models[f"Platform{kind}_{level}_{tag}"]=platform(w,h,end)
        models["PlatformCanopy_"+tag]=canopy(w)
    models["StationSign"]=station_sign()
    for name in ("TrafficLight","TrafficLightCantilever","PedestrianLight"):
        models[name]=signal(name)
    for name,code in (("StopSign","2.5"),("GiveWay","2.4"),("MainRoad","2.1"),
                      ("SpeedLimit40","3.24"),("NoEntry","3.1"),("Children","1.23"),
                      ("ParkingSign","6.4")):
        models[name]=sign(name,code)
    for tag,length in (("12",1.18),("24",2.38)):
        models["FBS_"+tag]=blocks(length)
    return models


def mesh_object(scene,name,g,mats,pivot=(0,0,0)):
    table,faces,slots={},[],[]
    keys=list(g.faces)
    for slot,key in enumerate(keys):
        for polygon in g.faces[key]:
            faces.append([table.setdefault(tuple(p),len(table)) for p in polygon])
            slots.append(slot)
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(p[i]-pivot[i] for i in range(3)) for p in table],[],faces)
    for key in keys:
        mesh.materials.append(mats[key])
    mesh.polygons.foreach_set("material_index",slots)
    mesh.update()
    ob=bpy.data.objects.new(name,mesh)
    scene.collection.objects.link(ob)
    ob.location=pivot
    return ob


def encode(ob):
    mesh=ob.data
    mesh.calc_loop_triangles()
    result=[]
    for i,mat in enumerate(mesh.materials):
        part=dict(name=ob["partName"],node=ob.name,material=mat.name,position=[],normal=[],index=[])
        lookup={}
        for tri in mesh.loop_triangles:
            if tri.material_index!=i:
                continue
            assert tri.area>1e-9,(ob.name,tri.index)
            for vertex,loop in zip(tri.vertices,tri.loops):
                p=tuple(round(v,6) for v in mesh.vertices[vertex].co+ob.location)
                n=tuple(round(v,6) for v in mesh.corner_normals[loop].vector)
                if (p,n) not in lookup:
                    lookup[p,n]=len(lookup)
                    part["position"].extend(p)
                    part["normal"].extend(n)
                part["index"].append(lookup[p,n])
        result.append(part)
    return result


def bounds(parts):
    return [[round(fn(fn(p["position"][axis::3]) for p in parts),6) for axis in range(3)]
            for fn in (min,max)]


RULES=[
    "Единица — метр. JSON и Blender используют Z вверх. В GLB выполнен стандартный переход glTF: (x, y, z) → (x, z, −y). Координаты meta всегда указаны в исходном базисе.",
    "Центр моста и угол берутся из layout. Начало первого пролёта в системе моста — (−L/2, 0, 0). Для номинального шага S взять N=max(1, round(L/S)), поставить корни в −L/2+i·L/N и задать scale.x=L/(N·S). Перила и парапеты повторяют тот же шаг и масштаб.",
    "Полотно автодорожного моста лежит на z=0. Для речного перехода совместить его с поверхностью дороги (подъём дороги в roads.ts — 0,6 м). Ширину проезда брать у пути: в road-network.ts ширина речного моста уже содержит прибавку 0,8 м. Выбрать суффикс 7, 8 или 10. Если нужна иная ширина, масштаб Y всего поперечника и привязок равен требуемой ширине проезда / roadWidth; при этом изменится и тротуар. Для тротуара ровно 1,5 м пересобрать вариант функцией span.",
    "У RoadBridge с обеих сторон есть тротуары по 1,5 м. Ось съёмных перил ставится в sideY на высоте sideZ. У Overpass парапет ставится так же. Металлический RoadBarrier имеет собственный шаг 4 м и основание по оси стоек.",
    "Во избежание наложения поверхностей участок асфальта должен отрисовать один владелец: у модуля удалить материал Асфальт при сохранении штатной дорожной ленты. Разметку наложить поверх полотна. На ж/д мосту z=0 — верх балласта, структура включает ложе и фермы. Шпалы и рельсы продолжить из существующего пути, штатный балласт под модулем пропустить. Ось пути y=0, балласт по основанию 3,2 м.",
    "Опоры ставятся по оси поперечного шва. Устой в начале смотрит береговой стороной в −X, противоположный развернуть вокруг Z на π. Оголовок Cap неподвижен. У Body начало в (0,0,bodyTopZ), геометрия в локальном диапазоне z от −1 до 0. Задать только Body.scale.z = Zполотна + bodyTopZ − Zподошвы при положительном результате. Подошву назначить ниже воды или на грунте. Если для заданной отметки результат неположительный, опору заглубляют либо пропускают.",
    "В JSON позиции всех частей уже в системе корня. Для изменения высоты Body преобразовать z в bodyTopZ+(z−bodyTopZ)·H. Поле partPivots задаёт начала объектов Blender/GLB. По partName в extras или name в части JSON можно выбрать тело, оголовок или отдельную лампу.",
    "Путепровод ставится на overpassHeight(bridge), максимум 5,2 м. Использовать уточнённую длину из overpassSpans. Устои ставить на 0,7 м внутрь от концов, обратными стенками к насыпи. Промежуточную опору ставить лишь вне габарита проходящих путей. Подходы и парапеты на уклонах строит код, штатная длина подхода — 40 м.",
    "У платформы y=0 на продольной оси, z=0 на уровне головки рельса. Ближняя к поезду сторона — −Y. На отражённой карте развернуть всю сборку и поменять порядок сегментов. Для прежних 28 м применить пять секций с шагом 5,6 м и scale.x=5,6/6. Торцы не входят в эти 28 м. PlatformEnd стыкуется высоким торцом x=0. У противоположного конца задать торцу scale.x=−1, сохранив полосу на стороне пути. Высокий сход — семь ступеней, низкий — пандус. Навес ставится основанием на z=platformHeight. Три секции дают штатные 18 м.",
    "У знаков начало под стойкой, лицо в −Y, низ щита на 2,10 м. У светофоров лицо в +X, как в signal-lights.ts: вращать на heading+π. Консоль тянется на 6 м в +Y. Если нужен вылет в другую сторону, отразить Y модели и координаты ламп.",
    "Центры ламп заданы относительно основания стойки. У Т.1 порядок Lamp_Red, Lamp_Yellow, Lamp_Green, радиус 0,115 м. При окраске инстансами использовать координаты meta.lamps модели и её ориентацию. У пешеходного две цветные геометрические пиктограммы на тёмных подложках; менять цвет только именованных пиктограмм.",
]


def unpack_glb(path):
    blob=path.read_bytes()
    assert struct.unpack_from("<4sII",blob)==(b"glTF",2,len(blob))
    size,kind=struct.unpack_from("<I4s",blob,12)
    assert kind==b"JSON"
    return json.loads(blob[20:20+size]),blob[20+size:]


def finish_glb(path,bundle):
    doc,tail=unpack_glb(path)
    nodes=doc["nodes"]
    by_name={n["name"]:n for n in nodes}
    for key,parts in bundle["assets"].items():
        total=0
        root=by_name[key]
        for idx in root["children"]:
            node=nodes[idx]
            name=node["extras"]["partName"]
            mesh=doc["meshes"][node["mesh"]]
            for prim in mesh["primitives"]:
                total+=doc["accessors"][prim["indices"]]["count"]//3
            # В glTF имена локальных дочерних узлов могут повторяться между корнями.
            node["name"]=mesh["name"]=name
        assert total==bundle["meta"]["models"][key]["triangles"],(key,total)
    content=json.dumps(doc,ensure_ascii=False,separators=(",",":")).encode()
    content+=b" "*(-len(content)%4)
    path.write_bytes(struct.pack("<4sIII4s",b"glTF",2,20+len(content)+len(tail),
                                 len(content),b"JSON")+content+tail)


def assemble(scene):
    mats={k:town.material(k,rgb,.57 if k in METAL else .83,.35 if k in METAL else 0)
          for k,rgb in COLORS.items()}
    bundle=dict(version=1,coordinates="Метры, Z вверх, X вдоль пролёта",assets={},
                materials={k:dict(color=COLORS[k],roughness=m.roughness,metalness=m.metallic)
                           for k,m in mats.items()},meta=dict(rules=RULES,models={}))
    roots={}
    for name,model in catalogue().items():
        root=bpy.data.objects.new(name,None)
        scene.collection.objects.link(root)
        root.empty_display_size=.24
        root["название"]=model.meta["title"]
        parts=[]
        pivots={}
        for key,(g,pivot) in model.parts.items():
            title=key if name=="TrafficLight" and key.startswith("Lamp_") else name+"."+key
            ob=mesh_object(scene,title,g,mats,pivot)
            ob.parent=root
            ob["partName"]=key
            pivots[key]=list(pivot)
            parts.extend(encode(ob))
        meta=model.meta
        count=sum(len(p["index"])//3 for p in parts)
        meta.update(bbox=bounds(parts),triangles=count,partPivots=pivots)
        assert count<=meta["budget"],(name,count,meta["budget"])
        if "stepX" in meta:
            assert abs(meta["bbox"][0][0])<1e-5 and abs(meta["bbox"][1][0]-meta["stepX"])<1e-5,name
        if "bodyPart" in meta:
            ext=bounds([p for p in parts if p["name"]=="Body"])
            assert abs(ext[1][2]-meta["bodyTopZ"])<1e-6 and abs(ext[1][2]-ext[0][2]-1)<1e-6
        for lamp,point in meta.get("lamps",{}).items():
            assert pivots[lamp]==point
        roots[name]=root
        bundle["assets"][name]=parts
        bundle["meta"]["models"][name]=meta
    for model in bundle["meta"]["models"].values():
        if "sideModule" in model:
            side=bundle["meta"]["models"][model["sideModule"]]
            model["assembledTriangles"]=model["triangles"]+2*side["triangles"]
            assert model["assembledTriangles"]<=400
    return mats,roots,bundle


SCENES=[("river","Речные мосты"),("overpass","Путепровод"),("station","Пригородная платформа"),
        ("junction","Регулируемый перекрёсток")]


class Diorama:
    """Образцы из каталога инстанцируются с теми же привязками, что получит игра."""
    def __init__(self,title,roots,mats):
        self.scene=bpy.data.scenes.new(title)
        self.scene.unit_settings.system="METRIC"
        self.roots=roots
        self.mats=mats
        self.g=Geometry()

    def place(self,key,x,y,z,angle=0,sx=1,body_height=None):
        root=bpy.data.objects.new(key+" · вид",None)
        self.scene.collection.objects.link(root)
        root.location=(x,y,z)
        root.scale.x=sx
        root.rotation_euler.z=angle
        for original in self.roots[key].children:
            ob=bpy.data.objects.new(original.name+" · вид",original.data)
            self.scene.collection.objects.link(ob)
            ob.parent=root
            ob.location=original.location
            if original.get("partName")=="Body" and body_height is not None:
                ob.scale.z=body_height
        return root

    def plinth(self,w,d,top):
        a,b=w/2,d/2
        cut=.67
        outline=[(-a+cut,-b),(a-cut,-b),(a,-b+cut),(a,b-cut),
                 (a-cut,b),(-a+cut,b),(-a,b-cut),(-a,-b+cut)]
        for mat,low,high,factor in (("Кромка",-.92,-.79,.993),
                                    ("Срез грунта",-.79,-.20,1),("Дёрн",-.20,top,1)):
            self.g.loft(mat,[[(x*scale,y*scale,z) for x,y in outline]
                            for scale,z in ((factor,low),(1,high))])

    def track(self,cx,cy,angle,length,z,bed=True):
        c,s=math.cos(angle),math.sin(angle)
        def xyz(x,y,h):
            return (cx+x*c-y*s,cy+x*s+y*c,z+h)
        def prism(mat,x,y,w,d,low,high):
            self.g.loft(mat,[[xyz(px,py,h) for px,py,_ in rect(x,y,0,w,d)]
                             for h in (low,high)])
        if bed:
            self.g.loft("Гравий",[[xyz(x,y,h) for x,y,_ in rect(0,0,0,length,w)]
                                  for w,h in ((3.52,-.2),(2.90,0))])
        for i in range(int(length/.63)):
            prism("Шпала",(i+.5)*.63-length/2,0,.225,2.54,0,.067)
        for y in (-.76,.76):
            prism("Сталь",0,y,length,.115,.065,.094)
            prism("Сталь",0,y,length,.046,.094,.162)
            prism("Цинк",0,y,length,.074,.162,.19)

    def tree(self,x,y,z,size,seed):
        rng=random.Random(seed)
        rod(self.g,"Кора",(x,y,z),(x+.07*size,y,z+size*.72),.055*size,7)
        for dx,dy,h,r in ((0,0,.72,.31),(-.16,.03,.63,.20),(.13,-.09,.74,.22)):
            levels=[]
            phase=rng.random()
            for elevation,radius in ((-.91,.38),(-.50,.89),(.17,1),(.79,.63),(1.03,.22)):
                levels.append([(x+size*(dx+radius*r*math.cos(phase+i*math.tau/8)),
                                y+size*(dy+radius*r*math.sin(phase+i*math.tau/8)),
                                z+size*(h+r*elevation)) for i in range(8)])
            self.g.loft(rng.choice(["Листва","Ива","Крона"]),levels)

    def person(self,x,y,z,angle=0):
        p=mesh_object(self.scene,"Человек 1,8 м",town.scale_person(),self.mats)
        # У исходной масштабной фигуры подошвы начинаются на отметке 0,002.
        p.scale.z=1.8/1.798
        p.location=(x,y,z-.002*p.scale.z)
        p.rotation_euler.z=angle

    def stripes(self,x0,x1,y,z):
        x=x0+.65
        while x<x1-.4:
            strip(self.g,"Разметка",x,min(x+1.25,x1),y-.052,y+.052,z)
            x+=3

    def finish(self,eye,target,scale):
        scene=self.scene
        mesh_object(scene,"Окружение макета",self.g,self.mats)
        floor=Geometry()
        strip(floor,"Фон",-500,500,-500,500,-.93)
        mesh_object(scene,"Фон макета",floor,self.mats)
        scene.world=bpy.data.worlds.new(scene.name+" · небо")
        scene.world.use_nodes=True
        bg=next(n for n in scene.world.node_tree.nodes if n.type=="BACKGROUND")
        bg.inputs[0].default_value=(.81,.88,1,1)
        bg.inputs[1].default_value=.62
        sun=bpy.data.lights.new("Дневной свет","SUN")
        sun.energy=2.6
        sun.angle=math.radians(13)
        light=bpy.data.objects.new(sun.name,sun)
        scene.collection.objects.link(light)
        light.rotation_euler=Vector((-.54,.75,-1.35)).to_track_quat("-Z","Y").to_euler()
        camdata=bpy.data.cameras.new(scene.name)
        camdata.type="ORTHO"
        camdata.ortho_scale=scale
        cam=bpy.data.objects.new("Камера · "+scene.name,camdata)
        scene.collection.objects.link(cam)
        cam.location=eye
        cam.rotation_euler=(Vector(target)-Vector(eye)).to_track_quat("-Z","Y").to_euler()
        scene.camera=cam
        scene.render.engine="CYCLES"
        scene.cycles.samples=14
        scene.view_settings.look="AgX - Medium High Contrast"
        scene.cycles.use_denoising=True
        scene.render.resolution_x=1600
        scene.render.resolution_y=1000
        scene.render.resolution_percentage=100
        scene.render.image_settings.file_format="PNG"
        scene.render.image_settings.color_mode="RGB"
        return scene


def river(v):
    v.plinth(33,26,-.06)
    g=v.g
    box(g,"Вода",0,0,-.06,.04,22,25.90)
    for s in (-1,1):
        # Поперечный срез берега с пологой бровкой и узкой полосой отмели.
        section=[(s*x,z) for x,z in [(7.7,-.05),(16.40,-.05),(16.4,2.98),
                                      (10.25,2.98),(8.9,1.1),(8.3,.27)]]
        if s==1:
            section.reverse()
        g.loft("Дёрн",[[(x,y,z) for x,z in section] for y in (-12.32,12.32)])
        bank=s*13.45
        box(g,"Асфальт",s*12.70,-4,2.92,3,7.4,8)
        v.track(s*13.20,6,0,6.40,3)
        v.tree(bank,10.1,2.98,3.3,920+s)
        v.tree(s*14.6,1.9,2.98,2.25,830+s)
    v.track(0,6,0,20,3,False)
    for x in (-9,-3,3):
        v.place("RoadBridge_SpanSegment_8",x,-4,3)
        for dy in (-5.37,5.37):
            v.place("RoadBridge_Railing",x,-4+dy,3.14)
    v.stripes(-16.35,16.35,-4,3.008)
    for x in (-9,-3,3,9):
        kind="Abutment" if abs(x)==9 else "Pier"
        v.place("RoadBridge_"+kind+"_8",x,-4,3,math.pi if x==9 else 0,body_height=2.25)
    v.place("RailBridge_SpanSegment",-10,6,3)
    for x in (-10,10):
        v.place("RailBridge_Abutment",x,6,3,math.pi if x>0 else 0,body_height=2.25)
    rng=random.Random(832)
    for i in range(85):
        x,y=rng.uniform(-8.7,8.7),rng.uniform(-12.6,12.6)
        w=rng.uniform(.09,.8)
        g.face("Рябь",[(x-w*.18,y,.045),(x+w,y+.025,.045),(x,y+.055,.045)])
    v.person(1.7,-8.68,3.14,-.58)
    return v.finish((21,-33,21),(0,0,1.65),44)


def overpass(v):
    v.plinth(39,22,0)
    g=v.g
    v.track(.15,0,math.pi/2,21.75,.20)
    for x in (-9,-3,3):
        v.place("Overpass_SpanSegment_7",x,0,5.2)
        for y in (-3.92,3.92):
            v.place("Overpass_Barrier",x,y,5.26)
    for s in (-1,1):
        v.place("Overpass_Abutment_7",s*8.3,0,5.2,math.pi if s==1 else 0,body_height=4.06)
        # Срез макета показывает первые десять метров штатного 40-метрового подхода.
        for i in range(10):
            coords=[]
            for x in (9+i,10+i):
                t=1-(x-9)/40
                coords.append((s*x,5.2*t*t*(3-2*t)))
            coords.sort()
            for mat,w,low,hi in (("Откос",8.10,None,-.055),("Асфальт",7,-.055,0)):
                rings=[]
                for x,z in coords:
                    base=.002 if low is None else z+low
                    rings.append([(x,-w/2,base),(x,w/2,base),(x,w/2,z+hi),(x,-w/2,z+hi)])
                g.loft(mat,rings)
            for y in (-3.92,3.92):
                g.loft("Грань бетона",[[(x,y-.12,z-.055),(x,y+.12,z-.055),
                                       (x,y+.085,z+.86),(x,y-.085,z+.86)] for x,z in coords])
    v.stripes(-8.97,8.97,0,5.207)
    for x,y,k in ((-14,7,3.4),(-16,8.7,2.8),(11,-8,2.6),(15,8,3.2)):
        v.tree(x,y,.001,k,int(x*7))
    v.person(3,-2.86,5.2)
    return v.finish((21,-36,16),(0,0,2.15),47)


def station(v):
    v.plinth(34,15,0)
    g=v.g
    v.track(0,2.20,0,33.48,.20)
    # Ближняя к поезду кромка при повороте секций на π оказывается на +Y.
    cy=-1.60
    for x in (12,6,0,-6):
        v.place("PlatformSegment_High_40",x,cy,.39,math.pi)
    v.place("PlatformEnd_High_40",12,cy,.39)
    v.place("PlatformEnd_High_40",-12,cy,.39,math.pi)
    for x in (-11,-5,1):
        v.place("PlatformCanopy_40",x,cy,1.49)
    v.place("StationSign",10.45,cy-1.45,1.49)
    # Засыпка под платформой и тротуар к нижним ступеням.
    box(g,"Гравий",0,cy,0,.39,28.35,4.12)
    box(g,"Бетон",0,-4.56,0,.06,32,1.50)
    townfile=HERE.parent/"public/assets/models/props/town-ru-v1.blend"
    with bpy.data.libraries.load(str(townfile)) as (source,dest):
        dest.objects=[n for n in source.objects if n=="EmuHead" or n.startswith("EmuHead.")]
    head=next(o for o in dest.objects if o and o.name=="EmuHead")
    for ob in dest.objects:
        if ob:
            v.scene.collection.objects.link(ob)
    head.location=(3.45,2.20,.39)
    v.person(7.9,-2.83,1.49,-.65)
    v.person(-4.2,-.44,1.49,2.3)
    for x,y,k in ((-14.4,5.6,3.0),(13.25,5.7,2.8),(-6.3,6,2.5)):
        v.tree(x,y,0,k,int(x*31))
    return v.finish((23,-32,15.8),(0,0,2),39)


def junction(v):
    v.plinth(25,24,0)
    g=v.g
    # Единая проезжая часть с четырьмя скруглёнными тротуарными углами.
    box(g,"Асфальт",0,0,0,.04,24.05,23)
    for sx in (-1,1):
        for sy in (-1,1):
            arc=[(6.4-2.4*math.cos(i*math.pi/12),6.4-2.4*math.sin(i*math.pi/12))
                 for i in range(7)]
            outline=arc+[(12.05,4),(12.05,11.52),(4,11.52)]
            points=[(x*sx,y*sy) for x,y in outline]
            if sx*sy<0:
                points.reverse()
            g.loft("Грань бетона",[[(x,y,z) for x,y in points] for z in (.04,.19)])
            box(g,"Дёрн",sx*9.65,sy*9.5,.19,.225,4.60,3.64)
    for s in (-1,1):
        for i in range(7):
            a=-3.48+i*1.04
            strip(g,"Разметка",a,a+.54,s*5-.76,s*5+.76,.047)
        x=s*7.15
        strip(g,"Разметка",x-.13,x+.13,-3.6 if s<0 else .15,-.15 if s<0 else 3.6,.048)
        yy=s*6.4
        strip(g,"Разметка",.15 if s<0 else -3.55,3.55 if s<0 else -.15,yy-.13,yy+.13,.048)
    v.stripes(6.3,12,0,.048)
    v.stripes(-12,-6,0,.048)
    cant=v.place("TrafficLightCantilever",4.62,-6.6,.19,-math.pi/2)
    cant.scale.y=-1
    opposite=v.place("TrafficLight",-4.85,6.45,.19,math.pi/2)
    side=v.place("TrafficLight",6.55,4.85,.19,0)
    pedestrian=v.place("PedestrianLight",-4.70,-5.70,.19)
    for root,lit in ((cant,"Lamp_Green"),(opposite,"Lamp_Green"),(side,"Lamp_Red"),
                     (pedestrian,"Lamp_Red")):
        for ob in root.children:
            if "Lamp_" in ob.name and lit not in ob.name:
                ob.material_slots[0].link="OBJECT"
                ob.material_slots[0].material=v.mats["Линза выключена"]
    v.place("MainRoad",4.45,-8.45,.19)
    v.place("StopSign",8.55,4.48,.19,math.pi/2)
    v.place("Children",-7.4,-4.70,.19,-.32)
    v.place("ParkingSign",9.2,-5.6,.19,-.18)
    v.person(-5.3,-6.10,.19,-1.2)
    v.person(6.40,5.80,.19,2.4)
    for x,y,k in ((-9,9.1,3.8),(9.8,9.25,3.15),(-10.2,-9.0,2.65)):
        v.tree(x,y,.225,k,int(x*18))
    return v.finish((19,-30,16.3),(0,0,1),36)


def write_report(out,bundle):
    meta=bundle["meta"]["models"]
    lines=["# Дорожные и железнодорожные модули", "",
           f"В комплекте {len(meta)} моделей. Габариты ниже даны в метрах в локальных координатах корня. Числа треугольников проверяются по буферам JSON и индексам экспортированного GLB.",
           "", "## Снимки",""]
    for key,title in SCENES:
        lines.append(f"- [{title}]({NAME}-views/{key}.png)")
    lines.extend(["","На каждом макете есть человек ростом 1,80 м. В станционной сцене использована модель EmuHead из town-ru-v1. В GLB входят только перечисленные ниже модули. В Blender отдельно доступны каталог и четыре видовые сцены.",
                  "", "Автодорожная секция с двумя рядами перил занимает 400 треугольников. Секция путепровода с двумя парапетами занимает 288 треугольников.",
                  "","## Контракт стыковки",""])
    lines.extend(f"{i}. {rule}" for i,rule in enumerate(RULES,1))
    lines.extend(["","## Габариты и сетка","","| Модель | Минимум XYZ, м | Максимум XYZ, м | Треугольники | Бюджет |",
                  "|---|---|---|---:|---:|"])
    for key,m in meta.items():
        lo,hi=(" / ".join(f"{v:.3f}".replace(".",",") for v in point) for point in m["bbox"])
        lines.append(f"| {key} | {lo} | {hi} | {m['triangles']} | {m['budget']} |")
    lines.extend(["","## Привязки ламп","","| Модель | Меш | Центр XYZ, м |","|---|---|---|"])
    for key,m in meta.items():
        for lamp,pt in m.get("lamps",{}).items():
            point=" / ".join(f"{v:.3f}".replace(".",",") for v in pt)
            lines.append(f"| {key} | {lamp} | {point} |")
    (out/(NAME+"-report.md")).write_text("\n".join(lines)+"\n",encoding="utf8")


def build(out):
    if not bpy.app.background:
        raise RuntimeError("Запустите генератор в отдельном фоновом процессе Blender.")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    out.mkdir(parents=True,exist_ok=True)
    scene=bpy.context.scene
    scene.name="Каталог"
    scene.unit_settings.system="METRIC"
    mats,roots,bundle=assemble(scene)
    glb=out/(NAME+".glb")
    bpy.ops.export_scene.gltf(filepath=str(glb),export_format="GLB",use_active_scene=True,
                              export_texcoords=False,export_extras=True)
    finish_glb(glb,bundle)
    (out/(NAME+".mesh.json")).write_text(json.dumps(bundle,ensure_ascii=False,separators=(",",":")),
                                         encoding="utf8")
    studio_colors={
        "Кромка":(.20,.23,.22),"Срез грунта":(.40,.34,.26),"Дёрн":(.34,.41,.245),
        "Фон":(.74,.73,.66),"Вода":(.065,.28,.32),"Рябь":(.21,.45,.45),
        "Гравий":(.29,.28,.25),"Шпала":(.26,.25,.21),"Разметка":(.86,.83,.69),
        "Кора":(.21,.16,.105),"Листва":(.18,.30,.16),"Ива":(.30,.40,.20),
        "Крона":(.23,.36,.19),"Линза выключена":(.025,.031,.032),
        "boots":(.042,.046,.048),"trousers":(.08,.13,.18),"coat":(.72,.21,.064),
        "skin":(.59,.37,.24),"hair":(.097,.066,.043)}
    mats.update({k:town.material(k,rgb,.32 if k=="Вода" else .87,0)
                 for k,rgb in studio_colors.items()})
    views=out/(NAME+"-views")
    views.mkdir(exist_ok=True)
    shots=[]
    for (key,title),stage in zip(SCENES,(river,overpass,station,junction)):
        view=stage(Diorama(title,roots,mats))
        view.render.filepath="//"+views.name+"/"+key+".png"
        shots.append(view)
    # Пространственная раскладка только в редактируемом каталоге, корни GLB уже в нуле.
    for i,root in enumerate(roots.values()):
        root.location=((i%6)*23,(i//6)*15,0)
    bpy.context.window.scene=scene
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=="VIEW_3D":
                space=area.spaces.active
                space.shading.color_type="MATERIAL"
                space.overlay.show_floor=False
                space.overlay.show_extras=False
                space.region_3d.view_location=(57,53,0)
                space.region_3d.view_distance=178
                space.region_3d.view_rotation=Euler((math.radians(38),0,math.radians(-15))).to_quaternion()
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(out/(NAME+".blend")),compress=True)
    for view in shots:
        bpy.ops.render.render(scene=view.name,write_still=True)
    write_report(out,bundle)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,default=STAGING)
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    build(args.out.resolve())
