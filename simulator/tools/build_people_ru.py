"""Build the modular people kit with Blender in background mode."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import struct
import sys

import bpy
from mathutils import Quaternion, Vector
from mathutils.bvhtree import BVHTree


NAME = "people-ru-v1"
STAGING = Path(__file__).resolve().parents[1] / "pioneer-models-staging"
ZONES = ("skin", "hair", "top", "bottom", "shoes", "accent")
SIDES = (("L", 1), ("R", -1))
SEGMENTS = ("torso", "head", "upperArm_L", "upperArm_R", "foreArm_L", "foreArm_R",
            "thigh_L", "thigh_R", "shin_L", "shin_R", "foot_L", "foot_R")
OUTFITS = {
    "Adult_JacketCap": ("Куртка и кепка", "B58265 392F2C 426465 384653 493E38 CB9B59"),
    "Adult_TrenchScarf": ("Плащ и платок", "D9A689 46332D 89755E 34465D 4E3835 547F78"),
    "Child_SnowsuitBeanie": ("Комбинезон и шапка", "DBA787 664939 438C88 356965 3A4650 D7A739"),
    "Child_TeeShorts": ("Футболка и шорты", "C69171 59382B F0D9A5 506C82 57645E BA514A"),
    "Elder_CoatScarf": ("Пальто и платок", "C59176 B8B2A9 783E49 48505A 4E3D39 927A91"),
    "Elder_JacketHat": ("Пиджак и шляпа", "C49576 99918B 48505A 6C6257 473934 82664F"),
}
PROPS = "8B7766 292C33 465E68 2C3540 292D32 BF6447"

# Label, palette, silhouette, season, top, bottom, headwear, shoes, backpack.
WARDROBE = {
    "Adult_ShortPuffer": ("Короткий пуховик", "BD876B 44332E 314C66 55595B 343835 C39457", "male", "winter", "puffer", "trousers", "knit", "boots", None),
    "Adult_SummerDress": ("Летнее платье", "D3A480 4E3329 C56F67 B65D55 574038 F2CC94", "female", "summer", "dress", "dress", "bob", "loafers", None),
    "Elder_QuiltUshanka": ("Стёганка и ушанка", "BD987D B4ABA1 62694F 4D5056 4E4036 8F735B", "male", "winter", "quilt", "trousers", "ushanka", "boots", None),
    "Elder_BlouseStraightSkirt": ("Блуза и прямая юбка", "CF9D80 B3A49A E1C5A5 56536B 54413D A36566", "female", "summer", "blouse", "straight", "bob", "loafers", None),
    "Child_WindbreakerSkirt": ("Ветровка и юбка", "D7A082 553A30 D5A24A 535F7D 454553 9F594E", "female", "midseason", "windbreaker", "flared", "cap", "sneakers", None),
    "Schoolkid_UniformTrouser": ("Форма с брюками", "C79273 4C3327 DDE5E9 323D57 393637 7D473E", "male", "school", "uniform", "trousers", "short", "loafers", "BackpackSmall"),
    "Schoolkid_UniformSkirt": ("Форма с юбкой", "D1A188 4F3933 E4E3D8 3D4E64 443D3D 883F55", "female", "school", "uniform", "pleated", "bob", "loafers", "BackpackSmall"),
    "Schoolkid_LongPuffer": ("Длинный пуховик", "D6A488 6D4A39 725C80 4C5265 453F4D E2A870", "female", "winter", "puffer", "longPuffer", "knit", "boots", None),
    "Schoolkid_SummerShirt": ("Рубашка и шорты", "C89778 45332B AECBC4 576364 4B4D48 C48051", "male", "summer", "shirt", "shorts", "short", "sneakers", None),
    "Teen_Tracksuit": ("Спортивный костюм", "AA765E 352F2B 465C73 394952 4A4A4C E1B34C", "male", "midseason", "track", "track", "short", "sneakers", None),
    "Teen_BlouseFlaredSkirt": ("Блуза и клёш", "D8AC91 59362F E5BF8D 735366 493E41 9B6957", "female", "summer", "blouse", "flared", "bob", "loafers", None),
    "Teen_SchoolBlazer": ("Школьный пиджак", "B48870 564239 495169 505660 38353D D4DCE3", "male", "school", "blazer", "trousers", "short", "loafers", "BackpackLarge"),
    "Teen_TrenchKerchief": ("Плащ и косынка", "C38C72 48352D 687957 4C5265 413D38 CE9160", "female", "midseason", "trench", "longCoat", "kerchief", "boots", None),
    "Adult_LinenShirt": ("Льняная рубашка и брюки", "C79575 47382D B2C2B0 596772 554435 86927A", "male", "summer", "shirt", "trousers", "short", "loafers", None),
    "Adult_WinterCoat": ("Стёганое пальто и сапоги", "C99777 5A443B 596A78 434650 4D3E39 AAB5B9", "female", "winter", "puffer", "longPuffer", "knit", "boots", None),
    "Elder_SummerShirt": ("Летняя сорочка и слаксы", "BF927A A59E91 BCC4C0 776D5E 594A3E 818F8B", "male", "summer", "shirt", "trousers", "short", "loafers", None),
    "Elder_WinterCoat": ("Длинное зимнее пальто", "C49A82 B3A99F 756473 504B52 554946 B8A4AA", "female", "winter", "puffer", "longPuffer", "knit", "boots", None),
    "Child_SummerDress": ("Летнее платье с коротким рукавом", "CFA48A 695044 8990B1 707997 D5BA9D A8ADB9", "female", "summer", "dress", "dress", "bob", "sneakers", None),
    "Child_WinterPuffer": ("Тёплая куртка и утеплённые брюки", "CEA280 63462F 6487A3 526473 4A4D4E C3AE86", "male", "winter", "puffer", "trousers", "knit", "boots", None),
    "Child_SpringJacket": ("Ветровка и брюки", "C99C80 644733 79978F 4F6170 4D5554 BDA362", "male", "midseason", "windbreaker", "trousers", "cap", "sneakers", None),
    "Schoolkid_SpringParka": ("Ветровка и джинсы", "C99B80 624C39 82977A 50657E 54554D BCA670", "male", "midseason", "windbreaker", "trousers", "cap", "sneakers", None),
    "Schoolkid_SpringCoat": ("Плащ со штанами", "CDA087 5B4439 A9857D 556C78 61534B BEA99B", "female", "midseason", "trench", "trousers", "bob", "sneakers", None),
    "Schoolkid_SummerBlouse": ("Блуза и летняя юбка", "CDA388 614738 C8C4B4 708FA0 B49C82 B0B2A6", "female", "summer", "blouse", "flared", "bob", "sneakers", None),
    "Schoolkid_WinterPuffer": ("Пуховик и ботинки", "C3977A 5D4536 697F95 465664 544F49 BDA887", "male", "winter", "puffer", "trousers", "knit", "boots", None),
    "Teen_SummerShirt": ("Рубашка с коротким рукавом и шорты", "BD9278 45352E 99B2AE 657582 A09281 BED0C2", "male", "summer", "shirt", "shorts", "short", "sneakers", None),
    "Teen_WinterParka": ("Утеплённая парка и ботинки", "BF9277 4B392F 566C63 475365 51473F C0AB7B", "male", "winter", "puffer", "trousers", "knit", "boots", None),
    "Teen_WinterPuffer": ("Длинный пуховик и сапоги", "CFA085 5C4137 8A7286 4A5162 524545 B6A8B1", "female", "winter", "puffer", "longPuffer", "knit", "boots", None),
    "Teen_SchoolUniform": ("Школьный жакет и юбка", "C69B83 503D34 C8C3B8 535767 4B4545 987C80", "female", "school", "uniform", "pleated", "bob", "loafers", "BackpackLarge"),
}

LEGACY_LOOKS = {
    "Adult_JacketCap": ("male", "midseason", "куртка, кепка"),
    "Adult_TrenchScarf": ("female", "midseason", "плащ, платок"),
    "Child_SnowsuitBeanie": ("female", "winter", "комбинезон, шапка"),
    "Child_TeeShorts": ("male", "summer", "футболка, шорты"),
    "Elder_CoatScarf": ("female", "midseason", "пальто, платок"),
    "Elder_JacketHat": ("male", "midseason", "пиджак, шляпа"),
}
PHOTOS_V2 = {
    "Adult": "Взрослые на сетке", "Elder": "Пожилые на сетке", "Schoolkid": "Школьники на сетке",
    "Teen": "Подростки на сетке", "Child": "Дошкольники на сетке", "dogs": "Обе собаки с поводками",
    "rides": "Ребёнок на самокате и велосипеде", "poses": "Длинный шаг и посадка",
    "accessories": "Школьные рюкзаки, зонт и телефон",
}


def linear(hex_color):
    channels = [int(hex_color[i:i+2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c < .04045 else ((c + .055) / 1.055) ** 2.4 for c in channels)


def palette(values):
    return dict(zip(ZONES, (linear(value) for value in values.split())))


def rounded(coords):
    return [round(float(c), 6) for c in coords]


class Geometry:
    def __init__(self):
        self.vertices = []
        self.faces = []
        self.colors = []
        self.zones = []
        self.shells = []

    def loft(self, sections, sides, zone, shade=1, bands=None, transform=lambda v: v, angles=None):
        """Closed elliptical rings, ascending along their local Z axis."""
        self.shells.append(len(self.faces))
        start = len(self.vertices)
        if angles is None:
            angles = [math.tau*i/sides for i in range(sides)]
        for z, x, y, rx, ry in sections:
            for a in angles:
                self.vertices.append(tuple(transform((x + rx * math.cos(a), y + ry * math.sin(a), z))))
        for row in range(len(sections) - 1):
            here = start + row * sides
            for i in range(sides):
                j = (i + 1) % sides
                face_zone, tone = bands(row, i) if bands else (zone, shade)
                self.face((here+i, here+j, here+j+sides), face_zone, tone)
                self.face((here+i, here+j+sides, here+i+sides), face_zone, tone)
        top = start + (len(sections) - 1) * sides
        for i in range(1, sides - 1):
            self.face((start, start+i+1, start+i), zone, shade)
            self.face((top, top+i, top+i+1), zone, shade)

    def face(self, indices, zone, shade):
        self.faces.append(indices)
        self.zones.append(zone)
        self.colors.append(shade)

    def extend(self, source, transform):
        vertex_start = len(self.vertices)
        face_start = len(self.faces)
        self.vertices.extend(tuple(transform(p)) for p in source.vertices)
        self.shells.extend(face_start+i for i in source.shells)
        for face,zone,shade in zip(source.faces,source.zones,source.colors):
            self.face(tuple(vertex_start+i for i in face),zone,shade)

    def orb(self, center, radii, zone, sides=10, rows=5, shade=1, bands=None, rotation=None):
        rx, ry, rz = radii
        sections = []
        for i in range(rows):
            theta = math.radians(-78 + 156 * i / (rows - 1))
            sections.append((rz*math.sin(theta), 0, 0, rx*math.cos(theta), ry*math.cos(theta)))

        def place(point):
            offset = Vector(point)
            if rotation is not None:
                offset = rotation @ offset
            return Vector(center) + offset

        self.loft(sections, sides, zone, shade, bands, place)

    def rod(self, a, b, radius, zone, sides=8, shade=1, end=None):
        axis = Vector(b) - Vector(a)
        rotation = axis.to_track_quat("Z", "Y")
        self.loft([(0, 0, 0, radius, radius), (axis.length, 0, 0, end or radius, end or radius)],
                  sides, zone, shade, transform=lambda v: Vector(a) + rotation @ Vector(v))

    def plate(self, points, thickness, zone, shade=1):
        """A convex panel on the front of an outfit, with a closed edge."""
        self.shells.append(len(self.faces))
        start = len(self.vertices)
        n = len(points)
        self.vertices.extend(tuple(p) for p in points)
        self.vertices.extend((x-thickness, y, z) for x, y, z in points)
        for i in range(1, n-1):
            self.face((start, start+i, start+i+1), zone, shade)
            self.face((start+n, start+n+i+1, start+n+i), zone, shade)
        for i in range(n):
            a, b = start+i, start+(i+1) % n
            self.face((a, a+n, b+n), zone, shade)
            self.face((a, b+n, b), zone, shade)


def profile(height, head_ratio, leg_ratio, arm_ratio, shoulder_ratio, foot_ratio, hip, lean):
    thigh, shin = .41 * leg_ratio, .33 * leg_ratio
    arm, forearm = .29 * arm_ratio, .25 * arm_ratio
    ankle = hip - thigh - shin
    neck = height - .233 * head_ratio
    shoulder = neck - .087 * shoulder_ratio
    joints = {"torso": (0, 0, hip), "head": (lean, 0, neck)}
    parents = {"torso": "root", "head": "torso"}
    axes = {"torso": (0, 1, 0), "head": (0, 0, 1)}
    for side, sign in SIDES:
        sy, hy = sign * .205 * shoulder_ratio, sign * .095 * shoulder_ratio
        chain = {
            "upperArm": ((lean*.68, sy, shoulder), "torso", (0, -1, 0)),
            "foreArm": ((lean*.68, sy, shoulder-arm), f"upperArm_{side}", (0, -1, 0)),
            "thigh": ((0, hy, hip), "root", (0, -1, 0)),
            "shin": ((0, hy, hip-thigh), f"thigh_{side}", (0, 1, 0)),
            "foot": ((0, hy, ankle), f"shin_{side}", (0, 1, 0)),
        }
        for name, (point, parent, axis) in chain.items():
            key = f"{name}_{side}"
            joints[key], parents[key], axes[key] = point, parent, axis
    return dict(height=height, lengths={"torso": neck-hip, "head": height-neck, "upperArm": arm,
                                              "foreArm": forearm, "thigh": thigh, "shin": shin,
                                              "foot": .24 * foot_ratio, "ankleToSole": ankle},
                jointPositions=joints, parents=parents, axes=axes, width=shoulder_ratio,
                footScale=foot_ratio, legScale=leg_ratio, armScale=arm_ratio, lean=lean)


PROFILES = {
    "Adult": profile(1.75, 1, 1, 1, 1, 1, .82, 0),
    "Child": profile(1.15, .85, .59, .63, .66, .68, .49, 0),
    "Elder": profile(1.66, .98, .94, .95, .94, .96, .77, .069),
}
PROFILES_V2 = {**PROFILES,
    "Schoolkid": profile(1.45,.93,.79,.80,.79,.84,.65,0),
    "Teen": profile(1.64,.98,.94,.93,.90,.96,.77,0),
}


def garment(spec, outfit):
    g = Geometry()
    h, w, lean = spec["lengths"]["torso"], spec["width"], spec["lean"]
    coat = outfit in {"TrenchScarf", "CoatScarf"}
    tee = outfit == "TeeShorts"
    warm = outfit == "SnowsuitBeanie"
    sections = [(-.045*w, -.006, .109, .151), (0, -.004, .122, .165),
                (.12, -.004, .125, .170), (.33, -.007, .113, .151),
                (.53, .002, .123, .157), (.72, .006, .143, .180),
                (.84, .008, .130, .180), (.92, .004, .104, .163),
                (.98, .002, .075, .080)]
    rings = []
    for z, x, rx, ry in sections:
        if coat and z in (.33,.53):
            ry -= .010
        rings.append((z*h if z > 0 else z, x*w + max(0, z)**1.55*lean, 0,
                      rx*w*(.91 if tee else 1), ry*w*(1.05 if coat else 1)))

    def cloth(row, sector):
        if row == 0 and not coat:
            return ("bottom", .95)
        if row == 3 and warm:
            return ("accent", .85)
        return ("top", .91 if sector in (3, 8) else 1.0)

    g.loft(rings, 12, "top", bands=cloth)
    front = BVHTree.FromPolygons(g.vertices,g.faces,all_triangles=True)

    def fabric(y, z, offset):
        hit, _, _, _ = front.ray_cast((1,y*w,z*h),(-1,0,0))
        return (hit.x+offset*w,y*w,z*h)

    collar_zone = "accent" if coat or warm else "top"
    g.loft([(h-.055*w, lean, 0, .062*w, .070*w), (h-.022*w, lean, 0, .058*w, .064*w),
            (h+.027*w, lean, 0, .045*w, .048*w)], 10, "skin", .92,
           bands=lambda row, i: (collar_zone, .81) if row == 0 else ("skin", .95))

    if coat or outfit == "JacketHat":
        for sign in (-1, 1):
            points = [fabric(sign*y,z,.010) for y,z in ((.021,.54),(.076,.72),(.093,.84),(.054,.88))]
            if sign < 0:
                points.reverse()
            g.plate(points, .018*w, "top", 1.23)
        for z in ((.36, .55) if outfit == "TrenchScarf" else (.24, .40, .57)):
            for y in ((-.034, .034) if outfit == "TrenchScarf" else (.01,)):
                g.rod(fabric(y,z,-.003),fabric(y,z,.007),.007*w,"accent",5,.64)
        if coat:
            g.plate([fabric(y,z,.011) for y,z in ((-.023,.819),(.027,.798),(.029,.922),(-.018,.967))],
                    .015*w, "accent", .91)
    elif tee:
        for z in (.59, .67):
            for a,b in ((-.081,0),(0,.081)):
                points = [fabric(y,t,.003) for y,t in ((a,z-.017),(b,z-.017),(b,z+.018),(a,z+.018))]
                g.plate(points,.006*w,"accent",.95)
    else:
        for z0, z1, x0, x1 in ((.11,.34,.126,.116), (.34,.71,.116,.148), (.71,.89,.148,.114)):
            g.rod((x0*w, 0, z0*h), (x1*w, 0, z1*h), .0045*w, "accent", 6, .9)
        for sign in (-1, 1):
            g.rod((.115*w, sign*.072*w, .25*h), (.086*w, sign*.128*w, .37*h),
                  .0053*w, "top", 6, .63)
    return g


def sleeves(spec, outfit, side):
    w, scale = spec["width"], spec["armScale"]
    a, f = (spec["lengths"][name] for name in ("upperArm", "foreArm"))
    short = outfit == "TeeShorts"
    padded = outfit == "SnowsuitBeanie"
    sign = dict(SIDES)[side]
    upper, fore = Geometry(), Geometry()
    # Both caps enclose the hinge center. Their tips carry the axial overlap.
    sections = [(-a-.015*scale, 0, 0, .028, .030), (-a, 0, 0, .043, .046),
                (-a*.79, -.004, .004, .047, .047), (-a*.39, -.004, .008, .053, .054),
                (-a*.29, -.003, .005, .060, .059), (-.027*scale, 0, -.005, .076, .065),
                (.022*scale, 0, -.024, .058, .047)]
    upper.loft([(z, x*w, y*w*sign, rx*w, ry*w) for z,x,y,rx,ry in sections], 8, "top",
               bands=lambda row, i: ("skin", .99) if short and row < 4 else
               (("accent", .81) if padded and row == 1 else ("top", .94 if i in (3,4) else 1.02)))
    sections = [(-f-.006*scale, .003, 0, .029, .032), (-f+.008*scale,.004,0,.034,.036),
                (-f*.82,.001,0,.036,.039), (-f*.54,-.001,0,.041,.044),
                (-f*.23,-.003,0,.049,.048), (0,0,0,.043,.045), (.015*scale,0,0,.028,.031)]
    fore.loft([(z,x*w,y*w,rx*w,ry*w) for z,x,y,rx,ry in sections], 8, "skin" if short else "top",
              bands=lambda row, i: ("skin", .98) if short else
              (("accent" if padded else "top", .70) if row < 2 else ("top", .93 if i in (3,4) else 1)))
    grip = (.014*w, 0, -f-.041*w)
    skin = "accent" if padded else "skin"
    fore.loft([(-f-.076*w,.012*w,0,.018*w,.029*w), (-f-.066*w,.015*w,0,.025*w,.034*w),
               (-f-.043*w,.013*w,0,.026*w,.038*w), (-f-.021*w,.006*w,0,.028*w,.036*w),
               (-f+.005*w,0,0,.026*w,.030*w)], 8, skin,
              bands=lambda row, i: (skin, .86 if row == 0 else 1))
    fore.orb((.028*w, -sign*.025*w, -f-.029*w), (.016*w,.016*w,.023*w), skin, 6, 3, 1.04,
             rotation=Quaternion((1, 0, 0), sign*.46))
    return upper, fore, grip


def trousers(spec, outfit, side, pockets=True):
    thigh, shin = Geometry(), Geometry()
    w, k = spec["width"], spec["legScale"]
    t, s = (spec["lengths"][key] for key in ("thigh", "shin"))
    short = outfit == "TeeShorts"
    warm = outfit == "SnowsuitBeanie"
    coat = outfit in {"CoatScarf", "TrenchScarf"}
    sign = dict(SIDES)[side]
    sections = [(-t-.017*k,.003,0,.044,.043), (-t,.005,0,.056,.055),
                (-t*.79,.002,0,.066,.063), (-t*.58,-.003,0,.072,.069),
                (-t*.51,-.004,0,.079,.075), (-t*.20,-.007,0,.090,.078),
                (0,-.006,0,.098,.081), (.022*k,-.005,0,.081,.068)]
    thigh.loft([(z,x*w,0,rx*w,ry*w) for z,x,y,rx,ry in sections], 8, "bottom",
               bands=lambda row, i: ("skin", .96) if short and row < 3 else
               ("bottom", .76 if short and row == 3 else (1.11 if i in (0, 7) else 1)))
    if coat:
        # A closed half-hem on each leg opens along the center line in a stride.
        long = .94 if outfit == "TrenchScarf" else .86
        g = thigh
        shift = .004*w*sign
        flare = .008 if outfit == "TrenchScarf" else 0
        g.loft([(-t*long,.001*w+shift,.004*w*sign,.090*w,(.105+flare)*w),
                (-t*(long-.04),.003*w+shift,.004*w*sign,.095*w,(.108+flare)*w),
                (-t*.48,.003*w+shift,.002*w*sign,.112*w,.105*w),
                (-t*.17,shift,0,.127*w,.103*w), (.014*k,-.003*w+shift,0,.124*w,.099*w)], 8, "top",
               bands=lambda row, i: ("top", .85 if row == 0 else (.94 if i in (3, 4) else 1)))
    elif pockets:
        # Side seam and pocket stay with the upper leg.
        g = thigh
        g.rod((.045*w, sign*.069*w, -t*.12), (.020*w, sign*.079*w, -t*.43),
              .004*w, "bottom", 6, .77)
    sections = [(-s-.012*k,0,0,.036,.038), (-s+.002*k,0,0,.043,.043),
                (-s*.80,-.007,0,.043,.045), (-s*.62,-.011,0,.049,.052),
                (-s*.36,-.009,0,.058,.055), (-s*.21,-.004,0,.056,.053),
                (0,.004,0,.053,.053), (.017*k,.003,0,.036,.037)]
    shin.loft([(z,x*w,0,rx*w,ry*w) for z,x,y,rx,ry in sections], 8, "skin" if short else "bottom",
              bands=lambda row, i: (("shoes", .91) if warm and row < 2 else
                                    (("accent", .74) if short and row < 3 else
                                     ("skin" if short else "bottom", .96 if i in (3,4) else 1))))
    return thigh, shin


def footwear(spec, outfit):
    g = Geometry()
    f, a = spec["footScale"], spec["lengths"]["ankleToSole"]
    padded = outfit == "SnowsuitBeanie"
    rows = [(-a,.060,.120,.055), (-a+.015*f,.060,.120,.057), (-a+.024*f,.061,.118,.056),
            (-a+.040*f,.057,.110,.055), (-a+.054*f,.027,.084,.053),
            (-.012*f,.003,.057,.049), (.014*f,0,.044,.045)]
    g.loft([(z,x*f,0,rx*f,ry*f) for z,x,rx,ry in rows], 12, "shoes",
           bands=lambda row, i: ("shoes", .53) if row == 0 else
           (("accent" if padded or outfit == "TeeShorts" else "shoes", .72 if row == 1 else 1.03)))
    for x, z in ((.066,.048), (.033,.060)):
        g.rod((x*f,-.025*f,-a+z*f),(x*f,.025*f,-a+z*f),.0026*f,"shoes",5,1.38)
    return g


def character(key):
    profile_name, outfit = key.split("_", 1)
    spec = PROFILES[profile_name]
    parts = {"torso": garment(spec, outfit), "head": head(spec, outfit)}
    grips = {}
    for side, _ in SIDES:
        upper, fore, grip = sleeves(spec, outfit, side)
        thigh, shin = trousers(spec, outfit, side)
        for segment, shape in (("upperArm", upper), ("foreArm", fore), ("thigh", thigh),
                               ("shin", shin), ("foot", footwear(spec, outfit))):
            parts[f"{segment}_{side}"] = shape
        grips[f"foreArm_{side}"] = grip
    return parts, grips


def wheel(radius, half_width):
    g = Geometry()
    w, r = half_width, radius
    g.loft([(-w,0,0,r*.76,r*.76),(-w*.62,0,0,r,r),
            (w*.62,0,0,r,r),(w,0,0,r*.76,r*.76)],
           12, "top", bands=lambda row, i: ("shoes", .78) if row == 1 else ("top", 1.28),
           transform=lambda v: (v[0],v[2],-v[1]))
    return g


def stroller():
    g = Geometry()
    g.loft([(.411,.042,0,.226,.156), (.458,.042,0,.288,.202),
            (.53,.055,0,.313,.226), (.636,.074,0,.386,.239), (.667,.079,0,.381,.241)], 14, "top",
           bands=lambda row, i: ("bottom", .94) if row == 0 else ("top", 1.18 if row == 3 else .95))
    hood = ((.185,.231,.246,.079), (.086,.236,.262,.025), (-.030,.229,.217,0),
            (-.134,.179,.140,0), (-.215,.098,.038,0))
    start = len(g.vertices)
    row_size = 9
    sheet = len(hood)*row_size
    for skin in (0,1):
        for x, half_width, rise, overhang in hood:
            for i in range(row_size):
                angle = i*math.pi/(row_size-1)
                g.vertices.append((x+(overhang-.006*skin)*math.sin(angle),
                                   (half_width-.008*skin)*math.cos(angle),
                                   .662+(rise-.008*skin)*math.sin(angle)))
    for skin in (0,1):
        for row in range(len(hood)-1):
            for i in range(row_size-1):
                a = start+skin*sheet+row*row_size+i
                b = a+row_size
                faces = ((a,b,a+1),(a+1,b,b+1))
                for face in faces:
                    g.face(face[::-1] if skin else face,"bottom" if skin else "accent",.66 if skin else 1+.06*(row%2))
    rim = [*range(row_size), *(row*row_size+row_size-1 for row in range(1,len(hood))),
           *range(sheet-2,sheet-row_size-1,-1), *(row*row_size for row in range(len(hood)-2,-1,-1))]
    for i,j in zip(rim,rim[1:]):
        a,b = start+i,start+j
        g.face((a,b,b+sheet),"accent",.72)
        g.face((a,b+sheet,a+sheet),"accent",.72)
    g.loft([(.281,-.018,0,.171,.121), (.378,-.014,0,.215,.152)], 10, "bottom", .72)
    for _, sign in SIDES:
        for a,b in (((-.445,sign*.235,.98),(.095,sign*.225,.332)),
                    ((-.276,sign*.257,.123),(.205,sign*.217,.626)),
                    ((.095,sign*.225,.332),(.319,sign*.257,.098)),
                    ((.095,sign*.225,.332),(-.276,sign*.257,.123))):
            g.rod(a,b,.014,"hair",6,1.37)
    g.rod((-.445,-.245,.98),(-.445,.245,.98),.015,"shoes",8)
    wheels = {}
    for label,x,rad in (("Rear",-.276,.123), ("Front",.336,.098)):
        for side, sign in SIDES:
            wheels[f"Stroller_{label}_{side}"] = (wheel(rad,.032), (x,sign*.258,rad))
    return g, wheels


def prop_shapes():
    body, stroller_wheels = stroller()
    cane, ball, bag, trolley, handle = (Geometry() for _ in range(5))
    cane.rod((0,0,.026),(.010,0,.838),.011,"skin",10,.89,end=.009)
    cane.loft([(0,0,0,.012,.012),(.007,0,0,.015,.015),(.042,0,0,.013,.013)], 10, "shoes")
    cane.rod((-.059,0,.845),(.037,0,.845),.016,"hair",10,1.53)
    cane.orb((-.058,0,.845),(.024,.016,.016),"hair",10,4,1.53)
    ball.loft([(.100*math.sin(math.radians(angle if abs(angle)<89 else math.copysign(90,angle))),0,0,.100*math.cos(math.radians(angle)),
                .100*math.cos(math.radians(angle))) for angle in (-89,-60,-30,0,30,60,89)],
              16, "accent", bands=lambda row,i: (("accent", 1), ("top", 1.72), ("skin", 1.26),
                                                    ("top", 1.72))[(i//2+row//2)%4])
    bag.loft([(0,0,0,.065,.124),(.03,0,0,.080,.150),(.19,0,0,.077,.145),
              (.265,0,0,.064,.127)], 12, "skin", 1.12,
             bands=lambda row,i: ("accent", 1) if row == 1 and i in (0,5,6,11) else ("skin",1.11))
    for s in (-1,1):
        bag.rod((0,s*.086,.252),(0,s*.035,.350),.010,"skin",8)
    bag.rod((0,-.035,.350),(0,.035,.350),.010,"skin",8)
    trolley.loft([(.130,.005,0,.104,.121),(.174,.005,0,.123,.141),
                  (.573,-.024,0,.119,.140),(.632,-.042,0,.102,.135)], 12, "top",
                 bands=lambda row,i: ("accent",.80) if row == 2 else ("top",1.08))
    for s in (-1,1):
        handle.rod((0,s*.130,0),(-.161,s*.130,.783),.013,"hair",8,1.36)
    handle.rod((-.161,-.130,.783),(-.161,.130,.783),.017,"shoes",10)
    shapes = {"Stroller": body, "Cane": cane, "Ball": ball, "ShoppingBag": bag, "ShoppingTrolley": trolley}
    wheels = dict(stroller_wheels)
    for side, sign in SIDES:
        wheels[f"ShoppingTrolley_Wheel_{side}"] = (wheel(.085,.021), (-.039,sign*.169,.085))
    wheels["ShoppingTrolley_Handle"] = (handle, (-.045,0,.111))
    return shapes, wheels


def head(spec, outfit, ears=True):
    g = Geometry()
    hz = spec["lengths"]["head"]
    s = min(1, hz/.233 + .055)
    scarf = outfit in {"TrenchScarf", "CoatScarf"}
    hat = outfit in {"JacketCap", "JacketHat", "SnowsuitBeanie"}
    hairline = .80 if not scarf else .73
    rings = [(-.01, .006, .042, .043), (.13, .012, .052, .049), (.23, .019, .061, .058),
             (.36, .009, .077, .075), (.50, .001, .085, .081), (.65, .001, .085, .082),
             (.76, -.002, .079, .078), (.84, -.005, .067, .070),
             (.92, -.008, .048, .054), (1, -.010, .021, .028)]
    dome = .90 if hat or scarf else 1

    def scalp(row, sector):
        back = 3 <= sector <= 10
        if (back and row >= 5) or rings[row][0] >= hairline or (row == 8 and not hat):
            return ("hair", .88 if sector % 5 == 0 else 1.0)
        return ("skin", 1.03 if row == 3 and sector in (1, 2, 11, 12) else 1)

    g.loft([(z*hz*dome, x*s, 0, rx*s, ry*s) for z, x, rx, ry in rings], 14, "hair", bands=scalp)
    for sign in (-1, 1):
        if ears and not scarf and outfit != "SnowsuitBeanie":
            g.orb((-.004*s, sign*.078*s, .43*hz), (.020*s, .013*s, .027*s), "skin", 6, 3, .93)
        g.orb((.080*s, sign*.034*s, .56*hz), (.0065*s, .014*s, .0050*s), "hair", 6, 3, .36)
        g.rod((.069*s, sign*.048*s, .625*hz), (.084*s, sign*.024*s, .638*hz),
              .0030*s, "hair", 5, .71)
    g.loft([(.407*hz,.081*s,0,.008*s,.015*s), (.45*hz,.089*s,0,.021*s,.017*s),
            (.51*hz,.084*s,0,.015*s,.012*s), (.60*hz,.076*s,0,.007*s,.008*s)], 8, "skin", 1.035)
    g.orb((.079*s, 0, .318*hz), (.007*s, .021*s, .0035*s), "skin", 6, 3, .53)
    if scarf:
        g.loft([(.66*hz,-.023*s,0,.063*s,.069*s), (.75*hz,-.015*s,0,.083*s,.085*s),
                (.86*hz,-.013*s,0,.073*s,.078*s), (.94*hz,-.016*s,0,.056*s,.060*s),
                (hz,-.019*s,0,.022*s,.026*s)], 12, "accent", bands=lambda j,i: ("accent", .80 if j == 0 else 1))
        for sign in (-1, 1):
            g.loft([(.085*hz,.012*s,sign*.044*s,.030*s,.024*s),
                    (.24*hz,-.018*s,sign*.060*s,.050*s,.027*s),
                    (.52*hz,-.026*s,sign*.067*s,.058*s,.023*s),
                    (.77*hz,-.023*s,sign*.061*s,.065*s,.021*s)], 8, "accent", .92)
        g.orb((.043*s, 0, .094*hz), (.025*s,.037*s,.021*s), "accent", 8, 3, .75)
    elif outfit == "JacketCap":
        g.loft([(.71*hz,.002,0,.083,.080), (.78*hz,.007,0,.092,.086), (.90*hz,.006,0,.088,.082),
                (.97*hz,.009,0,.065,.067), (hz,.012,0,.031,.039)], 12, "top", .72)
        g.loft([(.692*hz,.076,0,.071,.068), (.730*hz,.072,0,.076,.070)], 10, "top", .60)
    elif outfit == "JacketHat":
        g.loft([(.695*hz,-.006,0,.119,.113), (.73*hz,-.006,0,.122,.115),
                (.76*hz,-.006,0,.112,.106)], 12, "accent", .82)
        g.loft([(.74*hz,-.012,0,.083,.079), (.79*hz,-.012,0,.082,.076),
                (.95*hz,-.019,0,.065,.065), (hz,-.022,0,.050,.054)], 12, "accent",
               bands=lambda j,i: ("hair", .36) if j == 0 else ("accent", .96))
    elif outfit == "SnowsuitBeanie":
        g.loft([(.58*hz,-.004,0,.083*s,.081*s), (.69*hz,-.007,0,.092*s,.090*s),
                (.76*hz,-.009,0,.090*s,.088*s), (.89*hz,-.014,0,.077*s,.075*s),
                (.95*hz,-.018,0,.054*s,.057*s), (hz,-.018,0,.023*s,.027*s)], 12, "accent",
               bands=lambda j,i: ("accent", .78 if j < 2 else (1.09 if i % 3 == 0 else 1)))
    return g


def backpack(size):
    g = Geometry()
    w,h,d = (.22,.28,.10) if size == "BackpackSmall" else (.28,.36,.135)
    g.loft([(.005,-.041,0,.037,w*.36),(.031,-d*.46,0,d*.46,w*.49),
            (h*.58,-d*.46,0,d*.49,w*.50),(h*.84,-d*.42,0,d*.40,w*.45),
            (h,-d*.32,0,d*.22,w*.27)],10,"bottom",
           bands=lambda j,i: ("accent",.79) if j==0 else ("bottom",1.1 if i in (4,5) else 1))
    g.loft([(.036,-d*.82,0,d*.14,w*.34),(.052,-d*.90,0,d*.19,w*.38),
            (h*.43,-d*.89,0,d*.19,w*.37),(h*.50,-d*.83,0,d*.12,w*.32)],8,"accent",.91)
    for a,b in (((-d*.31,-w*.15,h*.93),(-d*.31,-w*.12,h*1.06)),
                ((-d*.31,-w*.12,h*1.06),(-d*.31,w*.12,h*1.06)),
                ((-d*.31,w*.12,h*1.06),(-d*.31,w*.15,h*.93))):
        g.rod(a,b,.007, "hair",5,.88)
    return g


SKIRT_HEMS = {"dress": (.91,.247), "straight": (.91,.203), "pleated": (.65,.219), "flared": (.75,.257),
              "longCoat": (.91,.218), "longPuffer": (.95,.213)}


def wardrobe_torso(spec, cut, female, pack, lower):
    g = Geometry()
    h,w,lean = spec["lengths"]["torso"],spec["width"],spec["lean"]
    padded = cut in ("puffer","quilt")
    zlevels = (-.052,0,.15,.30,.44,.54,.64,.73,.83,.91,.98)
    if cut == "dress":
        zlevels = (-.052,0,.15,.352,.398,.54,.64,.73,.83,.91,.98)
    widths = [.155,.173,.174,.150,.146,.157,.173,.180,.179,.164,.081]
    depths = [.106,.116,.122,.114,.103,.111,.130,.138,.126,.110,.071]
    rings = []
    for i,(z,ry,rx) in enumerate(zip(zlevels,widths,depths)):
        if female and i in (3,4,5):
            ry -= .012
        if female and i in (0,1,2):
            ry += .009
        if padded and i < 10:
            extra = (.014 if cut=="puffer" else .007)*(1 if i%2==0 else .47)
            ry,rx = ry+extra,rx+extra
        front = .014 if female and i in (6,7,8) else 0
        rings.append((z*h,lean*max(0,z)**1.55+front*w,0,rx*w,ry*w))

    def finish(row,i):
        if cut in ("uniform","blazer") and (row<8 or (row==8 and i not in (0,11))):
            return ("bottom" if cut=="uniform" else "top", .89 if i in (5,6) else 1.04)
        if cut == "windbreaker" and row == 7:
            return ("accent",.91)
        if cut == "dress" and row == 3:
            return ("accent",1)
        if cut == "track" and row in (6,7,8) and i in (1,10,2,9):
            return ("accent", .91)
        shade = .87 if padded and row in (1,3,5,7) else (1.04 if i not in (4,5,6,7) else .94)
        if cut=="quilt" and row%2==i%2:
            shade *= .92
        return "top",shade

    if lower in SKIRT_HEMS:
        # A continuous sewn skirt follows the hips. At runtime the lower rings follow both
        # hips with blended displacements, so there is no seam between independently rotating legs.
        hem, span = SKIRT_HEMS[lower]
        drop = spec["lengths"]["thigh"]*hem
        rings[0] = (*rings[0][:4], max(rings[0][4], .184*w))
        skirt = [(-drop, 0, 0, .155*w, span*w), (-drop+.018*w, 0, 0, .157*w, span*w),
                 (-.58*drop, 0, 0, .151*w, (span*.55+.186*.45)*w),
                 (-.22*drop, -.003*w, 0, .139*w, (.185+.11*(span-.185))*w)]
        zone = "top" if lower in ("dress","longCoat","longPuffer") else "bottom"
        def finish_skirt(row, sector):
            if row >= len(skirt):
                return finish(row-len(skirt),sector)
            shade = .91 if row == 0 else .96 if lower == "pleated" and sector%2 == 0 else 1
            return zone,shade
        g.loft(skirt+rings, 16 if lower == "pleated" else 12, "top", bands=finish_skirt)
    else:
        g.loft(rings,12,"top",bands=finish)
    surface = BVHTree.FromPolygons(g.vertices,g.faces,all_triangles=True)

    def at(y,z,offset=.003):
        hit,_,_,_ = surface.ray_cast((1,y*w,z*h),(-1,0,0))
        return (hit.x+offset*w,y*w,z*h)

    g.loft([(h-.057*w,lean,0,.067*w,.074*w),(h-.027*w,lean,0,.056*w,.060*w),
            (h+.027*w,lean,0,.044*w,.046*w)],10,"skin",
           bands=lambda row,i: ("top",.76) if row==0 else ("skin",1))
    if cut in ("uniform","blazer","blouse","shirt","trench"):
        for sign in (-1,1):
            ys = ((.008,.76),(.073,.865),(.054,.95),(.020,.948))
            points = [at(sign*y,z,.009) for y,z in ys]
            if sign < 0:
                points.reverse()
            g.plate(points,.013*w,"accent" if cut=="blazer" else "top",1.11 if cut!="trench" else 1.24)
        if cut in ("uniform","blazer"):
            tie_zone = "accent" if cut=="uniform" else "bottom"
            knot = ((0,.824),(.023,.885),(0,.925),(-.023,.885))
            blade = ((0,.617),(.023,.671),(.011,.829),(-.011,.829),(-.023,.671))
            for outline in (knot,blade):
                g.plate([at(y,z,.013) for y,z in outline],.018*w,tie_zone,.86)
        else:
            for z in (.35,.53,.70):
                g.rod(at(-.013,z,-.002),at(-.013,z,.006),.006*w,"accent",5,.82)
    elif cut != "dress":
        for a,b in ((.13,.41),(.41,.64),(.64,.86)):
            g.rod(at(0,a,.009),at(0,b,.009),.0047*w,"accent",5,1.02)
    if pack:
        mount = backpack_mount(spec)
        g.extend(backpack(pack),lambda v: Vector(v)+Vector(mount))
        for _,sign in SIDES:
            y = .105*sign
            back = (-.098*w,y*w,h*.76)
            crest = (-.011*w,y*w,h*.938)
            front = at(y,.80,.012)
            g.rod(back,crest,.014*w,"accent",5,.79)
            g.rod(crest,front,.014*w,"accent",5,.79)
            g.rod(front,at(y,.46,.010),.014*w,"accent",5,.79)
    return g


def backpack_mount(spec):
    return (-.106*spec["width"],0,.30*spec["lengths"]["torso"])


def wardrobe_head(spec, style):
    g = head(spec,"TeeShorts",ears=style in ("short","cap","bob"))
    h = spec["lengths"]["head"]
    s = min(1,h/.233+.055)
    if style == "short":
        return g
    if style == "bob":
        for sign in (-1,1):
            g.loft([(.22*h,-.029*s,.049*s*sign,.036*s,.019*s),
                    (.35*h,-.022*s,.063*s*sign,.046*s,.024*s),
                    (.64*h,-.020*s,.066*s*sign,.059*s,.025*s),
                    (.82*h,-.018*s,.046*s*sign,.043*s,.026*s)],8,"hair",.91)
        return g

    g.vertices = [(x,y,z if z<.58*h else .58*h+(z-.58*h)*.74) for x,y,z in g.vertices]
    if style == "kerchief":
        g.loft([(.68*h,-.020*s,0,.074*s,.087*s),(.79*h,-.019*s,0,.082*s,.084*s),
                (.91*h,-.028*s,0,.065*s,.068*s),(h,-.033*s,0,.027*s,.032*s)],12,"accent",.95)
        g.loft([(.17*h,-.080*s,0,.026*s,.035*s),(.36*h,-.074*s,0,.031*s,.066*s),
                    (.68*h,-.052*s,0,.046*s,.088*s)],8,"accent",.83)
        return g

    dome = [(.68,.091,.089),(.76,.096,.094),(.85,.092,.089),(.94,.075,.076),(1,.028,.033)]
    zone = "accent" if style=="knit" else "top"
    g.loft([(z*h,-.009*s,0,rx*s,ry*s) for z,rx,ry in dome],12,zone,
           bands=lambda row,i: (zone,.75 if row==0 else (1.07 if i%3==0 and style=="knit" else 1)))
    if style == "cap":
        g.loft([(.666*h,.068*s,0,.069*s,.073*s),(.704*h,.067*s,0,.074*s,.074*s)],10,"top",.76)
    elif style == "ushanka":
        for sign in (-1,1):
            g.loft([(.24*h,-.027*s,.076*s*sign,.032*s,.014*s),
                    (.42*h,-.027*s,.081*s*sign,.039*s,.019*s),
                    (.72*h,-.022*s,.074*s*sign,.062*s,.024*s)],8,"accent",.70)
        g.loft([(.63*h,.064*s,0,.026*s,.071*s),(.80*h,.064*s,0,.030*s,.071*s)],10,"accent",.91)
    return g


def wardrobe_legs(spec, style, boots, side):
    base = "TeeShorts" if style in ("shorts","dress","straight","pleated","flared") else "JacketCap"
    panels = style in SKIRT_HEMS
    thigh,shin = trousers(spec,base,side,pockets=not panels)
    w,k = spec["width"],spec["legScale"]
    t,s = spec["lengths"]["thigh"],spec["lengths"]["shin"]
    sign = dict(SIDES)[side]
    if panels:
        # Cloth already encloses these rings. Taper the hidden hip volume so that rotating the
        # rigid thigh never sends its cap through the moving skirt in a long stride or on a bench.
        covered = SKIRT_HEMS[style][0] * t
        def inner_thigh(v):
            x,y,z = v
            u = min(1,max(0,(-z/covered-.45)/.45))
            girth = .29+.71*u*u*(3-2*u)
            return x*girth,y*girth,z
        thigh.vertices = [inner_thigh(point) for point in thigh.vertices]
        if base=="TeeShorts":
            thigh.zones = ["skin" if z=="bottom" else z for z in thigh.zones]
            shin.zones = ["shoes" if z=="accent" else z for z in shin.zones]
    elif style == "track":
        for g,end,a,b in ((thigh,t,.10,.85),(shin,s,.09,.84)):
            g.rod((.005*w,sign*.060*w,-end*a),(.005*w,sign*.054*w,-end*b),.006*w,"accent",5,.91)
    if boots:
        shin.loft([(-s-.012*k,0,0,.044*w,.047*w),(-s+.044*k,-.004*w,0,.051*w,.050*w),
                   (-s+.126*k,-.008*w,0,.053*w,.054*w),(-s+.143*k,-.008*w,0,.055*w,.055*w)],8,"shoes",
                  bands=lambda j,i: ("shoes",1.20 if j==2 else .97))
    return thigh,shin


def wardrobe_character(key):
    spec = PROFILES_V2[key.split("_")[0]]
    _,_,sex,_,top,bottom,hat,shoes,pack = WARDROBE[key]
    parts = {"torso":wardrobe_torso(spec,top,sex=="female",pack,bottom),"head":wardrobe_head(spec,hat)}
    hands = {}
    for side,sign in SIDES:
        sleeve_style = "TeeShorts" if top in ("dress","shirt","blouse") else (
            "SnowsuitBeanie" if top=="puffer" else "JacketCap")
        upper,fore,hand = sleeves(spec,sleeve_style,side)
        if top in ("track","windbreaker"):
            a,f,w = spec["lengths"]["upperArm"],spec["lengths"]["foreArm"],spec["width"]
            upper.rod((-.008*w,sign*.051*w,-a*.13),(-.008*w,sign*.047*w,-a*.86),.006*w,"accent",5)
            fore.rod((.002*w,sign*.041*w,-f*.15),(.002*w,sign*.035*w,-f*.83),.005*w,"accent",5)
        thigh,shin = wardrobe_legs(spec,bottom,shoes=="boots",side)
        shoe = footwear(spec,"TeeShorts" if shoes=="sneakers" else "JacketCap")
        for stem,shape in (("upperArm",upper),("foreArm",fore),("thigh",thigh),("shin",shin),("foot",shoe)):
            parts[f"{stem}_{side}"] = shape
        hands[f"foreArm_{side}"] = hand
    return parts,hands


def dog_shapes(large):
    height,length = (.60,.80) if large else (.30,.43)
    width = .18 if large else .105
    h,l,w = height,length,width
    dog = "DogLarge" if large else "DogSmall"
    g = Geometry()
    g.loft([(-l*.50,-h*.79,0,h*.10,w*.26),(-l*.43,-h*.79,0,h*.16,w*.43),
            (-l*.23,-h*.79,0,h*.18,w*.51),(.09*l,-h*.80,0,h*.19,w*.47),
            (.27*l,-h*.79,0,h*.21,w*.54),(.43*l,-h*.81,0,h*.16,w*.43),
            (.50*l,-h*.85,0,h*.112,w*.29)],8,"top",
           bands=lambda j,i: ("bottom",1.16) if i in (0,7) else ("top",.91 if j in (0,5) else 1),
           transform=lambda p:(p[2],p[1],-p[0]))
    g.loft([(.64*h,.184*l,0,.045*l,.36*w),(.74*h,.184*l,0,.050*l,.49*w),
            (.91*h,.197*l,0,.047*l,.51*w),(h,.207*l,0,.030*l,.34*w)],6,"accent",.77)
    muzzle = Geometry()
    muzzle.loft([(-.063*l,-h*.095,0,h*.102,w*.34),(-.024*l,-h*.13,0,h*.17,w*.48),
                 (.092*l,-h*.12,0,h*.174,w*.42),(.154*l,-h*.071,0,h*.114,w*.35),
                 (.234*l,-h*.033,0,h*.073,w*.255)],8,"top",
                bands=lambda j,i: ("skin",1.04) if j>=2 and i in (0,1,6,7) else ("top",1),
                transform=lambda p:(p[2],p[1],-p[0]))
    muzzle.orb((.242*l,0,.047*h),(.026*l,.253*w,.068*h),"hair",6,3,.70)
    for _,sign in SIDES:
        y = .33*w*sign
        muzzle.orb((.10*l,y,.175*h),(.018*l,.088*w,.023*h),"hair",5,2,.45)
        ear = [(h*.16,-.008*l,y,.064*l,.117*w),(h*.28,-.022*l,y*1.1,.061*l,.108*w),
               (h*.455,-.042*l,y*1.09,.022*l,.034*w)] if large else [
                    (-h*.018,-.008*l,y*1.38,.053*l,.105*w),(h*.079,-.016*l,y*1.28,.075*l,.14*w),
                    (h*.218,-.030*l,y*.99,.066*l,.13*w)]
        muzzle.loft(ear,5,"bottom",.74)
    tail = Geometry()
    tail.loft([(-.32*l,-.23*h,0,.022*h,.024*h),(-.23*l,-.20*h,0,.046*h,.044*h),
               (-.10*l,-.07*h,0,.066*h,.061*h),(.012*l,0,0,.083*h,.077*h)],6,"top",
              transform=lambda p:(p[2],p[1],-p[0]))
    children = {
        f"{dog}_Head": (muzzle,dog,(.414*l,0,.887*h),(0,0,1)),
        f"{dog}_Tail": (tail,dog,(-.466*l,0,.885*h),(0,1,0)),
    }
    contacts = {}
    for end,x in (("Fore",.276*l),("Hind",-.319*l)):
        for side,sign in SIDES:
            length_z = h*(.750 if end=="Fore" else .76)
            bend_x = 0 if end=="Fore" else -.051*l
            leg = Geometry()
            leg.loft([(-length_z,.028*l,0,.071*l,.208*w),(-length_z+.091*h,.028*l,0,.071*l,.214*w),
                      (-length_z*.60,bend_x,0,.042*l,.162*w),
                      (-length_z*.25,.018*l,0,.056*l,.218*w),(.063*h,0,0,.072*l,.24*w)],6,"top",
                     bands=lambda j,i: ("skin",.92) if j<=1 else ("bottom",.94))
            key = f"{dog}_{end}_{side}"
            children[key] = (leg,dog,(x,.316*w*sign,length_z),(0,1,0))
            contacts[key] = [.028*l,0,-length_z]
    return g,children,contacts, (.187*l,0,h)


def leash_shape(points):
    g = Geometry()
    for a,b in zip(points,points[1:]):
        g.rod(a,b,.006,"accent",6,.93)
    return g


def leash_points(length):
    points = [Vector((i/10,0,-.28*(i/10)*(1-i/10))) for i in range(11)]
    scale = length/sum((b-a).length for a,b in zip(points,points[1:]))
    return [p*scale for p in points]


def cycle_wheel(r):
    g = Geometry()
    # The tire is a closed annulus so the frame is visible through the spokes.
    rings = [(r-.022,-.012),(r-.007,-.017),(r,0),(r-.007,.017),(r-.022,.012),(r-.025,0)]
    n = 12
    for rad,y in rings:
        for i in range(n):
            angle = math.tau*i/n
            g.vertices.append((rad*math.cos(angle),y,rad*math.sin(angle)))
    for j in range(len(rings)):
        for i in range(n):
            a,b = j*n+i,j*n+(i+1)%n
            c,d = ((j+1)%len(rings))*n+i,((j+1)%len(rings))*n+(i+1)%n
            g.face((a,c,b),"shoes",.75 if j in (1,2) else 1)
            g.face((b,c,d),"shoes",.75 if j in (1,2) else 1)
    for i in range(6):
        a = math.tau*i/6
        g.rod((0,0,0),((r-.020)*math.cos(a),0,(r-.020)*math.sin(a)),.004,"skin",4,1.31)
    g.rod((0,-.022,0),(0,.022,0),.023,"hair",6,1.1)
    return g


def ride_shapes(bicycle):
    g,steer = Geometry(),Geometry()
    name = "Bicycle" if bicycle else "Scooter"
    stem_name = f"{name}_Steer"
    children = {}
    if bicycle:
        radius = .225
        rear,front,bottom = (-.39,0,radius),(.39,0,radius),(-.090,0,.243)
        steer_pivot,bar_x,bar_z,bar_y = (.302,0,.544),.228,.775,.151
        seat = (-.232,0,.562)
        for a,b,radius_mm,zone in ((rear,bottom,12,"top"),(rear,(-.198,0,.484),11,"accent"),
                (bottom,(-.198,0,.484),19,"top"),((-.198,0,.484),steer_pivot,16,"accent"),
                (bottom,steer_pivot,24,"top"),((-.198,0,.484),seat,11,"hair"),
                ((.276,0,.540),(.324,0,.475),22,"top")):
            g.rod(a,b,radius_mm/1000,zone,6)
        g.loft([(.538,-.229,0,.073,.037),(.552,-.230,0,.092,.046),(.562,-.230,0,.089,.042)],8,"shoes",.9)
        g.rod(tuple(Vector(bottom)+Vector((0,-.032,0))),tuple(Vector(bottom)+Vector((0,.032,0))),.029,"hair",8)
        crank = Geometry()
        for _,sign in SIDES:
            crank.rod((0,.048*sign,0),(.081*sign,.074*sign,0),.012,"skin",5,1.14)
        crank_name = f"{name}_Crank"
        children[crank_name]=(crank,name,bottom,(0,1,0))
        for side,sign in SIDES:
            pedal = Geometry()
            pedal.loft([(-.011,0,0,.034,.027),(.011,0,0,.036,.029)],6,"shoes",.84)
            children[f"{name}_Pedal_{side}"] = (pedal,crank_name,(.081*sign,.095*sign,0),(0,1,0))
        support = {"seat": [*seat], "pedalTop": [.022,0,.011]}
    else:
        radius = .0825
        rear,front = (-.262,0,radius),(.321,0,radius)
        steer_pivot,bar_x,bar_z,bar_y = (.225,0,.223),.165,.80,.141
        g.loft([(.089,-.012,0,.232,.054),(.104,-.012,0,.240,.060),(.125,-.012,0,.240,.060)],12,"top",
               bands=lambda j,i: ("accent",.99) if j==1 else ("top",.91))
        g.loft([(.125,-.018,0,.204,.051),(.129,-.018,0,.204,.051)],8,"shoes",.88)
        g.rod((-.20,0,.101),rear,.020,"top",6)
        g.rod((.182,0,.101),steer_pivot,.022,"top",6)
        g.rod((-.228,0,.136),(-.285,0,.131),.017,"accent",6)
        support = {"deck": [-.012,0,.129],"deckSize": [.48,.12]}

    lower = Vector(front)-Vector(steer_pivot)
    up = Vector((bar_x,0,bar_z))-Vector(steer_pivot)
    join = up*(-.095)
    steer.rod(join,up,.015 if bicycle else .018,"accent",8)
    for _,sign in SIDES:
        fork = Vector((0,sign*(.029 if bicycle else .021),0))
        steer.rod(join+fork*.52,lower+fork,.011 if bicycle else .009,"top",6)
    steer.rod(up+Vector((0,-bar_y-.022,0)),up+Vector((0,bar_y+.022,0)),.012,"hair",8)
    for _,sign in SIDES:
        steer.rod(up+Vector((0,(bar_y-.036)*sign,0)),up+Vector((0,(bar_y+.025)*sign,0)),.015,"shoes",8)
    steer_axis = (up-join).normalized()
    children[stem_name]=(steer,name,steer_pivot,steer_axis)
    children[f"{name}_Front"] = (cycle_wheel(radius) if bicycle else wheel(radius,.022),stem_name,lower,(0,1,0))
    children[f"{name}_Rear"] = (cycle_wheel(radius) if bicycle else wheel(radius,.022),name,rear,(0,1,0))
    grips = {s:grip(up+Vector((0,sign*bar_y,0)),(0,1,0),stem_name) for s,sign in SIDES}
    contacts = {n:[0,0,-radius] for n in (f"{name}_Front",f"{name}_Rear")}
    support["wheelRadius"] = radius
    return g,children,grips,contacts,support


def handheld():
    umbrella,phone = Geometry(),Geometry()
    umbrella.loft([(.435,0,0,.48,.48),(.456,0,0,.48,.48),(.538,0,0,.392,.392),
                   (.619,0,0,.245,.245),(.656,0,0,.024,.024)],16,"top",
                  bands=lambda j,i: ("accent",.78) if j==0 else ("top",1.15 if (i//2)%2 else .96))
    umbrella.rod((0,0,-.061),(0,0,.671),.008,"hair",8,1.19)
    umbrella.rod((0,0,-.060),(0,0,.075),.017,"shoes",8)
    umbrella.rod((0,0,-.060),(-.044,0,-.092),.017,"shoes",8)
    phone.plate([(.004,-.032,-.075),(.004,.032,-.075),(.004,.036,-.070),(.004,.036,.070),
                 (.004,.032,.075),(.004,-.032,.075),(.004,-.036,.070),(.004,-.036,-.070)],.011,"hair",1.03)
    phone.plate([(.0047,-.032,-.064),(.0047,.032,-.064),(.0047,.032,.066),(.0047,-.032,.066)],.001,"top",1.1)
    phone.plate([(.0051,-.009,-.058),(.0051,.009,-.058),(.0051,.009,-.056),(.0051,-.009,-.056)],.0005,"accent",1.1)
    return umbrella,phone


def person_material():
    mat = bpy.data.materials.new("Person")
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .85
    shader.inputs["Metallic"].default_value = 0
    attr = mat.node_tree.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "COLOR_0"
    mat.node_tree.links.new(attr.outputs["Color"], shader.inputs["Base Color"])
    return mat


def mesh_for(name, shape, colors, material):
    original = bpy.data.meshes.new("Source normals")
    original.from_pydata(shape.vertices, [], shape.faces)
    original.update()
    for polygon in original.polygons:
        polygon.use_smooth = True
    points, faces, normals, tint, zone_ids, shades = [], [], [], [], [], []
    remap = {}
    for face, zone, shade in zip(shape.faces, shape.zones, shape.colors):
        new_face = []
        for i in face:
            key = i, zone, shade
            if key not in remap:
                remap[key] = len(points)
                points.append(shape.vertices[i])
                normals.append(original.vertex_normals[i].vector.copy())
                tint.append(tuple(min(1, c*shade) for c in colors[zone]))
                zone_ids.append(ZONES.index(zone))
                shades.append(shade)
            new_face.append(remap[key])
        faces.append(new_face)
    bpy.data.meshes.remove(original)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.update()
    mesh.materials.append(material)
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    mesh.normals_split_custom_set_from_vertices(normals)
    color = mesh.color_attributes.new(name="COLOR_0", type="FLOAT_COLOR", domain="POINT")
    color.data.foreach_set("color", [c for rgb in tint for c in (*rgb, 1)])
    mesh.color_attributes.active_color = color
    mesh.attributes.new("_ZONE", "FLOAT", "POINT").data.foreach_set("value", zone_ids)
    mesh.attributes.new("_SHADE", "FLOAT", "POINT").data.foreach_set("value", shades)
    for a, b, c in faces:
        normal = (Vector(points[b])-Vector(points[a])).cross(Vector(points[c])-Vector(points[a]))
        assert normal.length > 1e-9, (name, a, b, c)
    part = dict(name=name, material="Person", position=[v for xyz in points for v in rounded(xyz)],
                normal=[c for n in normals for c in rounded(n)], index=[i for f in faces for i in f],
                color=[c for rgb in tint for c in rounded(rgb)], zone=zone_ids, shade=shades)
    return mesh, part


def object_in(scene, name, data=None, parent=None, xyz=(0, 0, 0)):
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    ob.parent = parent
    ob.location = xyz
    return ob


def local_joint(spec, segment):
    parent = spec["parents"][segment]
    points = spec["jointPositions"]
    return Vector(points[segment]) - Vector(points.get(parent, (0, 0, 0)))


def character_instance(scene, key, meshes, xyz=(0, 0, 0), title=None):
    root = object_in(scene, title or key, xyz=xyz)
    root.empty_display_size = .045
    root["profile"] = key.split("_")[0]
    root["outfit"] = key
    spec = PROFILES_V2[root["profile"]]
    parts = {"root": root}
    for segment in SEGMENTS:
        asset = f"{key}_{segment}"
        ob = object_in(scene, asset if title is None else f"{title}.{segment}", meshes[asset],
                       parts[spec["parents"][segment]], local_joint(spec, segment))
        ob["axis"] = spec["axes"][segment]
        ob["segment"] = segment
        ob.rotation_mode = "QUATERNION"
        parts[segment] = ob
    return parts


def grip(position, axis, part):
    return dict(part=part, position=rounded(position), axis=list(axis), space="local")


def prop_instance(scene, key, meshes, pivots, xyz=(0, 0, 0), title=None):
    primary = title or key
    root = object_in(scene, primary, meshes[key], xyz=xyz)
    def add_children(parent_key, parent):
        for part,data in pivots.items():
            if data.get("parent") != parent_key or part not in meshes:
                continue
            ob = object_in(scene,part if title is None else f"{title}.{part}",meshes[part],parent,data["position"])
            ob["axis"] = data["axis"]
            add_children(part,ob)

    add_children(key,root)
    return root


def bounds(points):
    return [rounded(f(p[i] for p in points) for i in range(3)) for f in (min, max)]


def extended_props(scene, add, meshes, meta):
    equipment = {}
    leash_lengths = {"DogSmall":1.2,"DogLarge":1.6}
    local_contacts = {}

    def register(name, shape, children, grips, colors, budget=None):
        add(name,shape,palette(colors))
        meta["pivots"][name] = dict(position=[0,0,0],axis=[0,0,1],space="root")
        counts = {name:len(shape.faces)}
        offsets = {name:Vector((0,0,0))}
        points = list(shape.vertices)
        for key,(geometry,parent,position,axis) in children.items():
            add(key,geometry,palette(colors))
            meta["pivots"][key] = dict(parent=parent,position=rounded(position),axis=rounded(axis),space="parent")
            counts[key] = len(geometry.faces)
            offsets[key] = offsets[parent]+Vector(position)
            points.extend(Vector(p)+offsets[key] for p in geometry.vertices)
        total = sum(counts.values())
        if budget is not None:
            assert budget[0] <= total <= budget[1], (name,total,budget)
        meta["grips"][name] = grips
        meta["models"][name] = dict(triangles=total,segments=counts,bbox=bounds(points))
        root = prop_instance(scene,name,meshes,meta["pivots"])
        root["grips"] = json.dumps(grips)
        if name in local_contacts:
            contacts = {key:rounded(offsets[key]+Vector(point)) for key,point in local_contacts[name].items()}
            assert all(abs(p[2]) < 1e-6 for p in contacts.values()),(name,contacts)
            meta["contacts"][name] = contacts
            root["contacts"] = json.dumps(contacts)
        return root

    for large in (False,True):
        name = "DogLarge" if large else "DogSmall"
        leash = "LeashLarge" if large else "LeashSmall"
        h,l = (.60,.80) if large else (.30,.43)
        shape,children,local_contacts[name],harness = dog_shapes(large)
        colors = "866951 2C2928 725744 453832 45322D 535E68" if large else "C9A477 302A2A B8814F 724935 523B34 528683"
        register(name,shape,children,{"harness":grip(harness,(0,0,1),name)},colors,(350,650))
        body_bounds = bounds(shape.vertices)
        assert abs(body_bounds[1][0]-body_bounds[0][0]-l)<1e-6 and abs(body_bounds[1][2]-h)<1e-6, (name,body_bounds)
        points = leash_points(leash_lengths[name])
        register(leash,leash_shape(points),{}, {"hand":grip(points[0],(1,0,0),leash),
                 "dog":grip(points[-1],(1,0,0),leash)}, "9E8266 242D30 65777B 514445 3C3E41 A17451")
        equipment[name] = dict(withers=h,bodyLength=l,leash=leash,leashLength=leash_lengths[name],
                               gaitOrder=["Fore_L","Hind_R","Fore_R","Hind_L"])
        equipment[leash] = dict(length=leash_lengths[name],centerline=[rounded(v) for v in points])

    for bicycle in (False,True):
        name = "Bicycle" if bicycle else "Scooter"
        shape,children,grips,local_contacts[name],support = ride_shapes(bicycle)
        colors = "AAB5B3 343941 415B68 384755 31343A CD784B" if bicycle else "A8ADBA 323641 3B8480 315B63 34343A D1AE62"
        register(name,shape,children,grips,colors,(650,950) if bicycle else (350,550))
        equipment[name] = support
        if bicycle:
            for side,_ in SIDES:
                part = f"Bicycle_Pedal_{side}"
                meta["grips"][name][f"pedal_{side}"] = grip(support["pedalTop"],(0,1,0),part)
            meta["grips"][name]["seat"] = grip(support["seat"],(1,0,0),name)
        else:
            meta["grips"][name]["deck"] = grip(support["deck"],(1,0,0),name)
        bpy.data.objects[name]["grips"] = json.dumps(meta["grips"][name])

    umbrella,phone = handheld()
    register("Umbrella",umbrella,{}, {"handle":grip((0,0,0),(0,0,1),"Umbrella")}, "CCAE99 514655 80495B 54475E 392F38 D39078")
    register("Phone",phone,{}, {"hand":grip((0,0,-.026),(0,1,0),"Phone")}, "7F7B78 404754 526D7F 2A3444 2F343F 97BDCA")
    equipment["Umbrella"] = dict(diameter=.96,canopyCenter=[0,0,.55])
    equipment["Phone"] = dict(size=[.15,.072],screenNormal=[1,0,0])
    for size,h in (("BackpackSmall",.28),("BackpackLarge",.36)):
        register(size,backpack(size),{}, {"carry":grip((-.036,0,h*1.06),(0,1,0),size)},
                 "B58F79 463A39 507180 485A73 493D3B A76554")
        equipment[size] = dict(bodyHeight=h,mountAxis=[-1,0,0])
    meta["equipment"] = equipment
    meta["contactAnchors"] = {name:{part:dict(part=part,position=rounded(pt),space="local")
                                  for part,pt in points.items()} for name,points in local_contacts.items()}


def library(scene, version=1):
    material = person_material()
    assets, meshes, grips, pivots, models, surfaces = {}, {}, {}, {}, {}, {}
    profiles = PROFILES_V2 if version==2 else PROFILES
    outfits = {**OUTFITS, **WARDROBE} if version==2 else OUTFITS

    def add(name, shape, colors):
        mesh, part = mesh_for(name, shape, colors, material)
        assets[name], meshes[name] = [part], mesh
        if name.split("_")[0] in profiles:
            stops = shape.shells[1:] + [len(shape.faces)]
            surfaces[name] = [BVHTree.FromPolygons(shape.vertices,shape.faces[a:b],all_triangles=True)
                              for a,b in zip(shape.shells,stops)]

    for key, look in outfits.items():
        shapes,hands = wardrobe_character(key) if key in WARDROBE else character(key)
        spec = profiles[key.split("_")[0]]
        colors = palette(look[1])
        for segment, shape in shapes.items():
            asset = f"{key}_{segment}"
            parent = spec["parents"][segment]
            pivots[asset] = dict(position=rounded(local_joint(spec, segment)),
                                 parent=key if parent == "root" else f"{key}_{parent}",
                                 axis=list(spec["axes"][segment]), space="parent")
            add(asset, shape, colors)
        parts = character_instance(scene, key, meshes)
        grips[key] = {s[-1]: grip(pt,(0,1,0),f"{key}_{s}") for s, pt in hands.items()}
        for hand in grips[key].values():
            bpy.data.objects[hand["part"]]["grip"] = hand["position"]
            bpy.data.objects[hand["part"]]["gripAxis"] = hand["axis"]
        root = parts["root"]
        root["height"] = spec["height"]
        root["paletteSRGB"] = look[1]
        bbox = bounds([Vector(v)+Vector(spec["jointPositions"][s]) for s,g in shapes.items() for v in g.vertices])
        counts = {s: len(shapes[s].faces) for s in SEGMENTS}
        total = sum(counts.values())
        limit = 3200 if key in WARDROBE and look[8] else 2800
        assert 2200 <= total <= limit, (key,total,limit)
        assert abs(bbox[0][2]) < 1e-6 and abs(bbox[1][2]-spec["height"]) < 1e-6, (key, bbox)
        models[key] = dict(triangles=total, segments=counts, bbox=bbox, paletteSRGB=look[1].split())

    shapes, wheels = prop_shapes()
    contacts = {"Cane": {"tip": [0,0,0]}, "Ball": {"ground": [0,0,-.1]}}
    grips.update({
        "Stroller": {s: grip((-.445,sign*.200,.98),(0,1,0),"Stroller") for s,sign in SIDES},
        "Cane": {"handle": grip((-.018,0,.845),(1,0,0),"Cane")},
        "Ball": {s: grip((0,sign*.1,0),(0,0,1),"Ball") for s,sign in SIDES},
        "ShoppingBag": {"handle": grip((0,0,.350),(0,1,0),"ShoppingBag")},
        "ShoppingTrolley": {"handle": grip((-.161,0,.783),(0,1,0),"ShoppingTrolley_Handle")},
    })
    for key, shape in shapes.items():
        add(key, shape, palette(PROPS))
        pivots[key] = dict(position=[0,0,0], axis=[0,0,1], space="root")
    for key, (shape, position) in wheels.items():
        add(key, shape, palette(PROPS))
        parent = key.split("_")[0]
        pivots[key] = dict(parent=parent, position=list(position), axis=[0,1,0], space="parent")
        if key != "ShoppingTrolley_Handle":
            contacts.setdefault(parent, {})[key] = [*position[:2], 0]
    for key, shape in shapes.items():
        root = prop_instance(scene,key,meshes,pivots)
        root["grips"] = json.dumps(grips[key])
        if key in contacts:
            root["contacts"] = json.dumps(contacts[key])
        children = {name: (g,p) for name,(g,p) in wheels.items() if pivots[name]["parent"] == key}
        points = shape.vertices + [Vector(v)+Vector(p) for g,p in children.values() for v in g.vertices]
        counts = {key: len(shape.faces), **{name: len(g.faces) for name,(g,_) in children.items()}}
        models[key] = dict(triangles=sum(counts.values()), segments=counts, bbox=bounds(points))
    bb = models["Stroller"]["bbox"]
    assert abs(bb[1][0] - bb[0][0] - .92) < .001 and abs(bb[1][1] - bb[0][1] - .58) < 1e-6, bb
    assert 700 <= models["Stroller"]["triangles"] <= 1000, models["Stroller"]
    meta = dict(partSpace="pivot-local", profiles=profiles, grips=grips, pivots=pivots, contacts=contacts,
                zones=list(ZONES), colorSpace="linear-sRGB", models=models,
                mountPresets={"Stroller": {"offset": [.60,0,0], "parkingOrigin": [0,0,0],
                                           "footprint": [.92,.58]}})
    if version==2:
        meta["outfits"] = {}
        for key,look in outfits.items():
            pid = key.split("_")[0]
            if key in WARDROBE:
                _,_,sex,season,top,bottom,hat,shoes,pack = look
                info = dict(top=top,bottom=bottom,headwear=hat,footwear=shoes)
                if pack:
                    info["backpack"] = dict(asset=pack,part=f"{key}_torso",embedded=True,
                                            position=rounded(backpack_mount(profiles[pid])))
            else:
                sex,season,description = LEGACY_LOOKS[key]
                info = dict(pieces=description)
            info.update(profile=pid,silhouette=sex,season=season,label=look[0])
            meta["outfits"][key] = info
        extended_props(scene,add,meshes,meta)
    bundle = dict(version=version, coordinates="meters; +X forward, +Y left, +Z up",
                  materials={"Person": dict(color=[1,1,1], vertexColors=True, roughness=.85, metalness=0)},
                  assets=assets, meta=meta)
    return bundle, meshes, surfaces


def verify_glb(path, bundle):
    raw = path.read_bytes()
    assert struct.unpack_from("<4sII", raw) == (b"glTF", 2, len(raw))
    size, tag = struct.unpack_from("<I4s", raw, 12)
    assert tag == b"JSON"
    doc = json.loads(raw[20:20+size])
    nodes = {n["name"]: n for n in doc["nodes"]}
    assert [m["name"] for m in doc["materials"]] == ["Person"]
    assert math.isclose(doc["materials"][0]["pbrMetallicRoughness"]["roughnessFactor"], .85, abs_tol=1e-6)
    for key, (part,) in bundle["assets"].items():
        node = nodes[key]
        primitive, = doc["meshes"][node["mesh"]]["primitives"]
        assert doc["accessors"][primitive["indices"]]["count"] == len(part["index"]), key
        attributes = primitive["attributes"]
        assert {"POSITION", "NORMAL", "COLOR_0", "_ZONE", "_SHADE"} <= attributes.keys(), (key,attributes)
        xyz = list(zip(*[iter(part["position"])]*3))
        expected = bounds([(x,z,-y) for x,y,z in xyz])
        access = doc["accessors"][attributes["POSITION"]]
        assert all(abs(a-b) < 2e-6 for p,q in zip((access["min"], access["max"]),expected) for a,b in zip(p,q)), key
        data = bundle["meta"]["pivots"][key]
        x,y,z = data["position"]
        assert (Vector(node.get("translation",(0,0,0))) - Vector((x,z,-y))).length < 2e-6, key
        if data.get("parent"):
            assert node in [doc["nodes"][i] for i in nodes[data["parent"]]["children"]], key


def aim_segment(ob, vector, parent_rotation, rest=(0, 0, -1)):
    rotation = Vector(rest).normalized().rotation_difference(vector.normalized())
    ob.rotation_quaternion = parent_rotation.inverted() @ rotation
    return rotation


def bend_chain(origin, target, upper_length, lower_length, pole):
    delta = target - origin
    d = delta.length
    assert abs(upper_length-lower_length) < d < upper_length+lower_length, (origin,target,d)
    forward = delta.normalized()
    bend = Vector(pole) - forward * Vector(pole).dot(forward)
    offset = (d*d + upper_length*upper_length - lower_length*lower_length) / (2*d)
    reach = math.sqrt(upper_length*upper_length - offset*offset)
    return origin + forward * offset + bend.normalized() * reach


def reach_for(parts, side, grip_local, target, pole=(-1, 0, -.15)):
    upper, fore = parts[f"upperArm_{side}"], parts[f"foreArm_{side}"]
    parent = upper.parent.matrix_world
    origin = parent @ upper.location
    rest = Vector(grip_local)
    elbow = bend_chain(origin, target, fore.location.length, rest.length, pole)
    orient = aim_segment(upper, elbow-origin, parent.to_quaternion())
    aim_segment(fore, target-elbow, orient, rest)


def feet_at(parts, targets):
    root = parts["root"]
    for side, target in targets.items():
        thigh, shin, foot = (parts[f"{s}_{side}"] for s in ("thigh", "shin", "foot"))
        hip = root.location + thigh.location
        target = Vector(target)
        knee = bend_chain(hip,target,shin.location.length,foot.location.length,(1,0,0))
        orient = aim_segment(thigh,knee-hip,Quaternion())
        orient = aim_segment(shin,target-knee,orient)
        foot.rotation_quaternion = orient.inverted()


def rotate_y(ob, degrees):
    ob.rotation_quaternion = Quaternion((0,1,0), math.radians(degrees))


def plain(name, hex_color, emission=False):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    rgb = linear(hex_color)
    mat.diffuse_color = (*rgb,1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb,1)
    shader.inputs["Roughness"].default_value = .88
    if emission:
        shader.inputs["Emission Color"].default_value = (*rgb,1)
        shader.inputs["Emission Strength"].default_value = .75
    return mat


def block(scene, name, center, dims, mat):
    dx,dy,dz = (v*.5 for v in dims)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(-dx,-dy,-dz),(dx,-dy,-dz),(dx,dy,-dz),(-dx,dy,-dz),
                      (-dx,-dy,dz),(dx,-dy,dz),(dx,dy,dz),(-dx,dy,dz)],[],
                     [(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])
    mesh.materials.append(mat)
    return object_in(scene,name,mesh,xyz=center)


def caption(scene, text, location, scale, align="LEFT", material=None, rotation=None):
    data = bpy.data.curves.new(text,"FONT")
    data.body = text
    data.align_x = align
    data.size = scale
    font = bpy.data.fonts.get("People Labels")
    if font:
        data.font = font
    data.materials.append(material or plain("Подписи", "30475A", True))
    ob = object_in(scene,text,data,xyz=location)
    ob.rotation_mode = "QUATERNION"
    ob.rotation_quaternion = rotation or scene.camera.rotation_quaternion
    return ob


def stage(name, target, eye, frame, resolution):
    scene = bpy.data.scenes.new(name)
    scene.unit_settings.system = "METRIC"
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.render.resolution_x, scene.render.resolution_y = resolution
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.view_settings.view_transform = "AgX"
    scene.world = bpy.data.worlds.get("Мягкий свет") or bpy.data.worlds.new("Мягкий свет")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background")
    background.inputs[0].default_value = (.79,.87,1,1)
    background.inputs[1].default_value = .37
    camera = object_in(scene,"Камера",bpy.data.cameras.new(name),xyz=Vector(target)+Vector(eye))
    camera.rotation_mode = "QUATERNION"
    camera.rotation_quaternion = (-Vector(eye)).to_track_quat("-Z","Y")
    camera.data.type = "ORTHO"
    camera.data.sensor_fit = "HORIZONTAL"
    camera.data.ortho_scale = frame
    scene.camera = camera
    block(scene,"Пол",(0,0,-.027),(200,200,.05),plain("Пол", "BFCDD1"))
    for label, pos, color, power, size in (
        ("Ключ", (4,-3,6), (1,.92,.82), 950, 5),
        ("Подсветка",(-2,3,4), (.78,.87,1), 600, 4),
    ):
        light = bpy.data.lights.new(label, "AREA")
        light.energy,light.color,light.size = power,color,size
        lamp = object_in(scene,label,light,xyz=pos)
        lamp.rotation_euler = (-Vector(pos)).to_track_quat("-Z","Y").to_euler()
    return scene


def title_card(scene, title, details):
    rotation = scene.camera.rotation_quaternion
    span = scene.camera.data.ortho_scale
    height = span * scene.render.resolution_y / scene.render.resolution_x
    def attach(text, y, size):
        pos = scene.camera.location + rotation @ Vector((-span*.450, y*height, -.85))
        caption(scene,text,pos,span*size,rotation=rotation)
    attach(title,.394,.034)
    attach(details,.326,.015)


def lineup(meshes, meta, surfaces):
    scene = stage("01 · Рост и нейтральная поза", (0,0,.944), (7,0,0), 5.56, (1900,905))
    wall = plain("Фон сетки", "CBD6DA")
    grid = plain("Сетка 10 см", "AEC1C7")
    bold = plain("Сетка 50 см", "91A8B3")
    block(scene,"Фон размерной сетки",(-.72,0,1.01),(.10,22,7),wall)
    scene.objects["Пол"].hide_render = True
    scene.objects["Пол"].hide_viewport = True
    block(scene,"Полоса подписей",(-.652,0,-.30),(.010,22,.59),plain("Полоса подписей", "D8E1E3"))
    for i in range(19):
        block(scene,f"Высота {i*10} см",(-.662,0,i*.10),(.004,4.66,.004 if i%5==0 else .0017),
              bold if i%5==0 else grid)
        if i % 5 == 0:
            caption(scene,f"{i/10:.2f}",(-.629,-2.42,max(0,i*.10-.025)),.064,"RIGHT")
    for i in range(-23,24):
        block(scene,"Вертикаль сетки",(-.664,i*.10,.90),(.004,.0018,1.80),grid)
    order = tuple(OUTFITS)
    for i,key in enumerate(order):
        y = (i-2.5)*.77
        parts = character_instance(scene,key,meshes,(0,y,0),key+".neutral")
        verify_pose(scene,key+".neutral",parts,meta,surfaces)
        spec = PROFILES[key.split("_")[0]]
        caption(scene,OUTFITS[key][0],(.36,y,-.119),.055,"CENTER")
        caption(scene,f"{spec['height']:.2f} м".replace(".",","),(.36,y,-.198),.061,"CENTER")
    marker_blue = plain("Правая ладонь", "348DB3", True)
    marker_toe = plain("Носок вперёд", "D88439", True)
    y = -2.5*.77
    block(scene,"Маркер правой ладони",(.042,y-.205,.849),(.009,.018,.018),marker_blue)
    block(scene,"Маркер носка +X",(.165,y+.095,.034),(.012,.022,.014),marker_toe)
    title_card(scene,"Люди · шесть нарядов", "Сетка 0,10 м · синий маркер на правой ладони · охра на носке +X")
    return scene


def pose_scenes(meshes, meta, surfaces):
    poses = stage("02 · Длинный шаг и посадка",(.06,0,.82),(2,-6,2.45),4.22,(1560,935))
    title_card(poses,"Длинный шаг и посадка", "Размах шага 0,79 м · оба носка и обе пятки на плоскости")
    walker = character_instance(poses,"Adult_TrenchScarf",meshes,(-.93,-.09,-.14),"Длинный шаг")
    feet_at(walker,{"L":(-.515,.005,.08),"R":(-1.305,-.185,.08)})
    for segment,angle in (("upperArm_L",24),("foreArm_L",-23),("upperArm_R",-25),("foreArm_R",-34),
                          ("torso",3)):
        rotate_y(walker[segment],angle)
    sit = character_instance(poses,"Elder_CoatScarf",meshes,(.72,.24,0),"Посадка")
    sp = PROFILES["Elder"]
    lengths = sp["lengths"]
    sit_height = lengths["ankleToSole"]+lengths["shin"]+lengths["thigh"]*math.cos(math.radians(80))
    sit["root"].location.z = sit_height-sp["jointPositions"]["torso"][2]
    for side,_ in SIDES:
        rotate_y(sit[f"thigh_{side}"],-80)
        rotate_y(sit[f"shin_{side}"],80)
    rotate_y(sit["torso"],4)
    poses.view_layers[0].update()
    for side,sign in SIDES:
        hand = meta["grips"]["Elder_CoatScarf"][side]["position"]
        reach_for(sit,side,hand,Vector((.965,.24+sign*.108,.53)),(-1,sign*.22,-.15))
    timber, steel = plain("Рейки лавки","9D745B"),plain("Опоры лавки","596D70")
    seat = sit_height-.096
    for x in (.48,.575,.67,.765,.860,.955):
        block(poses,"Рейка сиденья",(x,.24,seat-.013),(.086,.85,.026),timber)
    for y in (-.08,.56):
        for x in (.52,.91):
            block(poses,"Ножка лавки",(x,y,seat/2),(.04,.04,seat),steel)
        block(poses,"Стойка спинки",(.49,y,(seat+.83)/2),(.034,.034,.83-seat),steel)
    for z in (.65,.74,.82):
        block(poses,"Рейка спинки",(.475,.24,z),(.034,.85,.065),timber)
    for key,person in (("step",walker),("sitting",sit)):
        verify_pose(poses,key,person,meta,surfaces)

    scenarios = (
        ("03 · Мама с коляской","stroller","Мама с коляской","Ручка 0,98 м · хват двумя руками",
         "Adult_TrenchScarf","Stroller",(.60,0,0),(.36,0,.86),(3,-5,2.08),2.56),
        ("04 · Дедушка с тростью","cane","Дедушка с тростью","Наконечник касается плоскости · высота хвата 0,845 м",
         "Elder_JacketHat","Cane",(.20,-.245,0),(.08,0,.81),(3.3,-5,1.85),2.24),
        ("05 · Ребёнок с мячом","ball","Ребёнок с мячом","Диаметр мяча 0,20 м · хват двумя руками",
         "Child_TeeShorts","Ball",(.245,0,.70),(.08,0,.585),(3.8,-4.5,1.85),1.72),
    )
    views = {"poses": poses}
    for name,view,title,details,outfit,prop,prop_location,center,eye,span in scenarios:
        scene = stage(name,center,eye,span,(1280,1330))
        title_card(scene,title,details)
        parts = character_instance(scene,outfit,meshes,title=title)
        item = prop_instance(scene,prop,meshes,meta["pivots"],prop_location,title=prop+".photo")
        if view == "cane":
            item.rotation_euler.z = math.pi/2
            rotate_y(parts["upperArm_L"],7)
            rotate_y(parts["foreArm_L"],-13)
        if view == "ball":
            # Slightly tuck the chin while keeping the neck attachment fixed.
            rotate_y(parts["head"],12)
        scene.view_layers[0].update()
        errors = {}
        for side in ("R",) if view == "cane" else ("L","R"):
            point = meta["grips"][prop]["handle" if view == "cane" else side]["position"]
            target = item.matrix_world @ Vector(point)
            hand = meta["grips"][outfit][side]["position"]
            pole = (-1,0,-.15) if view != "ball" else (-.55,.50 if side=="L" else -.50,-.7)
            reach_for(parts,side,hand,target,pole)
            scene.view_layers[0].update()
            error = (parts[f"foreArm_{side}"].matrix_world @ Vector(hand)-target).length
            assert error < .0001, (view,side,error)
            errors[side] = round(error*1000,5)
        verify_pose(scene,view,parts,meta,surfaces,errors)
        views[view] = scene
    return views


def verify_pose(scene, key, parts, meta, surfaces, errors=None, support=None):
    scene.view_layers[0].update()
    spec = PROFILES_V2[parts["root"]["profile"]]
    maximum = 0
    for segment in SEGMENTS:
        ob = parts[segment]
        target = ob.parent.matrix_world @ local_joint(spec,segment)
        maximum = max(maximum,(ob.matrix_world.translation-target).length)
    def clearance_at(objects, point):
        margins = []
        for ob in objects:
            local = ob.matrix_world.inverted() @ point
            interior = []
            for tree in surfaces[ob.data.name]:
                nearest, normal, _, distance = tree.find_nearest(local)
                if normal.dot(local-nearest) < -1e-6:
                    interior.append(distance)
            margins.append(max(interior,default=0))
        return min(margins)

    clearance = math.inf
    for segment in SEGMENTS[1:]:
        child = parts[segment]
        parent = child.parent if spec["parents"][segment] != "root" else parts["torso"]
        point = child.matrix_world.translation.copy()
        if segment.startswith("upperArm"):
            sign = dict(SIDES)[segment[-1]]
            w = spec["width"]
            rotation = parent.matrix_world.to_quaternion()
            overlap = clearance_at((parent,child),point+rotation@Vector((0,-sign*.043*w,0)))
            if not overlap:
                # When the arm rolls across the torso the overlap can move below the socket.
                samples = [point+rotation@Vector((x*w,-sign*y*w,-z*w))
                           for x in (0,.018,-.018) for y in (.035,.043,.052,.064) for z in (.012,.024,.035)]
                overlap = max(clearance_at((parent,child),p) for p in samples)
        else:
            overlap = clearance_at((parent,child),point)
        assert overlap, (key,segment,parent.name,child.name)
        clearance = min(clearance,overlap)
    sole = {side: min((parts[f"foot_{side}"].matrix_world @ v.co).z for v in parts[f"foot_{side}"].data.vertices)
            for side,_ in SIDES}
    support = support or dict.fromkeys(sole,0)
    assert maximum < .0001 and max(abs(z-support[s]) for s,z in sole.items()) < .001, (key,maximum,sole,support)
    meta.setdefault("poseChecks",{})[key] = dict(pivotErrorMM=round(maximum*1000,5),
                                                  soleZMM={s:round(z*1000,5) for s,z in sole.items()},
                                                  gripErrorMM=errors or {}, jointProbeClearanceMM=round(clearance*1000,5))


def profile_lineup(profile_name, meshes, meta, surfaces):
    spec = PROFILES_V2[profile_name]
    title = PHOTOS_V2[profile_name].removesuffix(" на сетке")
    size = spec["height"]
    scene = stage(f"Профиль · {title}",(0,0,size*.5+.12),(7,-.14,0),4.10,(1540,950))
    floor = next(ob for ob in scene.objects if ob.name.startswith("Пол"))
    floor.hide_render = True
    floor.hide_viewport = True
    wall = plain("Фон сетки", "CBD6DA")
    grid = plain("Сетка 10 см", "AEC1C7")
    bold = plain("Сетка 50 см", "91A8B3")
    block(scene,"Фон размерной сетки",(-.72,0,1.01),(.10,22,7),wall)
    block(scene,"Полоса подписей",(-.652,0,-.30),(.010,22,.59),plain("Полоса подписей","D8E1E3"))
    grid_top = math.ceil(size*10)/10
    for i in range(round(grid_top*10)+1):
        block(scene,"Горизонталь сетки",(-.662,0,i*.10),(.003,3.30,.0035 if i%5==0 else .0016),bold if i%5==0 else grid)
        if i%5==0:
            caption(scene,f"{i/10:.2f}",(-.625,-1.72,max(0,i*.10-.02)),.049,"RIGHT")
    for i in range(-16,17):
        block(scene,"Вертикаль сетки",(-.664,i*.1,grid_top*.5),(.003,.0015,grid_top),grid)
    outfits = [(k,v) for k,v in meta["outfits"].items() if v["profile"]==profile_name]
    for i,(key,look) in enumerate(outfits):
        y = (i-(len(outfits)-1)*.5)*.78
        parts = character_instance(scene,key,meshes,(0,y,0),key+".lineup")
        verify_pose(scene,key+".neutral",parts,meta,surfaces)
        caption(scene,look["label"],(.28,y,-.126),.049,"CENTER")
        season = {"midseason":"весна / осень","winter":"зима","summer":"лето","school":"школа"}[look["season"]]
        caption(scene,season,(.28,y,-.194),.036,"CENTER")
    age = {"Schoolkid":" · 10–12 лет","Child":" · 5–7 лет"}.get(profile_name,"")
    title_card(scene,title,f"Рост {size:.2f} м · сетка 0,10 м{age}".replace(".",","))
    return scene


def world_anchor(ob, data):
    member = next(p for p in (ob,*ob.children_recursive) if p.data.name==data["part"])
    return member.matrix_world @ Vector(data["position"])


def posed_hands(scene, key, parts, item, meta, holds=("L","R")):
    scene.view_layers[0].update()
    errors = {}
    outfit = parts["root"]["outfit"]
    for side in holds:
        target = world_anchor(item,meta["grips"][key][side])
        hand = meta["grips"][outfit][side]["position"]
        reach_for(parts,side,hand,target,(-1,dict(SIDES)[side]*.26,-.14))
        scene.view_layers[0].update()
        error = (parts[f"foreArm_{side}"].matrix_world@Vector(hand)-target).length
        assert error < .0001,(key,side,error)
        errors[side] = round(error*1000,5)
    return errors


def verify_prop_contacts(scene, key, root, meta):
    scene.view_layers[0].update()
    checks = {}
    for part_name, data in meta["contactAnchors"][key].items():
        part = next(ob for ob in root.children_recursive if ob.data.name==part_name)
        anchor = world_anchor(root,data)
        sole = min((part.matrix_world@v.co).z for v in part.data.vertices)
        assert abs(anchor.z) < .0001 and abs(sole) < .0001,(key,part_name,anchor,sole)
        checks[part_name] = round(sole*1000,5)
    meta.setdefault("equipmentChecks",{})[key] = checks


def ride_scene(meshes, meta, surfaces):
    scene = stage("Детский транспорт",(.06,0,.65),(1.8,-6,2.3),3.75,(1580,970))
    title_card(scene,"Детский транспорт","Самокат · стопа на деке и опорная нога   /   Велосипед · хват, седло и педали")
    spec = PROFILES["Child"]
    for name,x,y,outfit in (("Scooter",-.84,-.14,"Child_WindbreakerSkirt"),("Bicycle",.73,.18,"Child_TeeShorts")):
        vehicle = prop_instance(scene,name,meshes,meta["pivots"],(x,y,0),name+" в позе")
        if name=="Bicycle":
            parts = character_instance(scene,outfit,meshes,(x-.232,y,.128),"На велосипеде")
            rotate_y(parts["torso"],27)
            for ob in vehicle.children_recursive:
                if ob.data.name=="Bicycle_Crank":
                    ob.rotation_euler.y = math.radians(-32)
                if ob.data.name.startswith("Bicycle_Pedal_"):
                    ob.rotation_euler.y = math.radians(32)
            scene.view_layers[0].update()
            supports = {s:world_anchor(vehicle,meta["grips"][name][f"pedal_{s}"]) for s,_ in SIDES}
        else:
            parts = character_instance(scene,outfit,meshes,(x-.198,y-.014,-.035),"На самокате")
            rotate_y(parts["torso"],22)
            supports = {"L":Vector((x-.042,y+.039,.129)),"R":Vector((x-.318,y-.112,0))}
        ankle = spec["lengths"]["ankleToSole"]
        feet_at(parts,{s:pt-Vector((.061*spec["footScale"],0,-ankle)) for s,pt in supports.items()})
        errors = posed_hands(scene,name,parts,vehicle,meta)
        verify_pose(scene,name,parts,meta,surfaces,errors,{s:p.z for s,p in supports.items()})
        verify_prop_contacts(scene,name,vehicle,meta)
    return scene


def suspended_leash(start, end, length):
    assert (end-start).length < length,(start,end,length)

    def curve(sag):
        # The dip lies closer to the hand to keep the last stretch over the dog's back.
        return [start.lerp(end,t)-Vector((0,0,sag*6.75*t*(1-t)**2)) for t in (i/12 for i in range(13))]

    low,high = 0,length
    for _ in range(28):
        mid = (low+high)*.5
        points = curve(mid)
        if sum((b-a).length for a,b in zip(points,points[1:])) < length:
            low = mid
        else:
            high = mid
    return curve((low+high)*.5)


def dogs_scene(meshes, meta, surfaces):
    scene = stage("Прогулка с собаками",(-.06,0,.82),(2.65,-6,2.05),3.70,(1580,1010))
    title_card(scene,"Прогулка с собаками","В холке 0,30 / 0,60 м · поводки 1,20 / 1,60 м")
    outfit = "Elder_BlouseStraightSkirt"
    person = character_instance(scene,outfit,meshes,(-.79,0,0),"Хозяйка")
    verify_pose(scene,"DogWalker",person,meta,surfaces)
    for name,side,x,y,tone in (("DogSmall","R",.20,-.33,"588C85"),("DogLarge","L",.57,.60,"B17752")):
        animal = prop_instance(scene,name,meshes,meta["pivots"],(x,y,0),name+" на прогулке")
        verify_prop_contacts(scene,name,animal,meta)
        start = person[f"foreArm_{side}"].matrix_world @ Vector(meta["grips"][outfit][side]["position"])
        end = world_anchor(animal,meta["grips"][name]["harness"])
        expected = meta["equipment"][name]["leashLength"]
        points = suspended_leash(start,end,expected)
        assert min(pt.z for pt in points)>0,(name,points)
        length = sum((b-a).length for a,b in zip(points,points[1:]))
        assert abs(length-expected) < 1e-6,(name,length)
        g = leash_shape(points)
        mesh,_ = mesh_for(name+" · поводок",g,palette(f"9E8266 242D30 65777B 514445 3C3E41 {tone}"),bpy.data.materials["Person"])
        object_in(scene,name+" · поводок",mesh)
        meta["equipmentChecks"][name]["leadLengthM"] = round(length,6)
    return scene


def wardrobe_poses(meshes, meta, surfaces):
    scene = stage("Шаг и посадка",(.09,0,.76),(2,-6,2.2),3.55,(1550,900))
    title_card(scene,"Шаг и посадка","Длинный пуховик в шаге 0,56 м · юбка клёш при посадке")
    walker = character_instance(scene,"Schoolkid_LongPuffer",meshes,(-.80,-.06,-.114),"Шаг в пуховике")
    sp = PROFILES_V2["Schoolkid"]
    a = sp["lengths"]["ankleToSole"]
    y = sp["jointPositions"]["foot_L"][1]
    feet_at(walker,{"L":(-.49,-.06+y,a),"R":(-1.05,-.06-y,a)})
    for segment,angle in (("upperArm_L",19),("foreArm_L",-19),("upperArm_R",-19),("foreArm_R",-26)):
        rotate_y(walker[segment],angle)
    outfit = "Teen_BlouseFlaredSkirt"
    sit = character_instance(scene,outfit,meshes,(.57,.22,0),"Посадка в юбке")
    tp = PROFILES_V2["Teen"]
    lengths = tp["lengths"]
    hip = lengths["ankleToSole"]+lengths["shin"]+lengths["thigh"]*math.cos(math.radians(80))
    sit["root"].location.z = hip-tp["jointPositions"]["torso"][2]
    for side,_ in SIDES:
        rotate_y(sit[f"thigh_{side}"],-80)
        rotate_y(sit[f"shin_{side}"],80)
    rotate_y(sit["torso"],5)
    scene.view_layers[0].update()
    for side,sign in SIDES:
        hand = meta["grips"][outfit][side]["position"]
        reach_for(sit,side,hand,Vector((.80,.22+sign*.105,.544)),(-1,sign*.26,-.15))
    timber,metal = plain("Рейки лавки","9D745B"),plain("Опоры лавки","596D70")
    seat = hip-.087
    for x in (.37,.46,.55,.64,.73,.82):
        block(scene,"Рейка сиденья",(x,.22,seat-.012),(.081,.72,.024),timber)
    for y in (-.05,.49):
        for x in (.42,.78):
            block(scene,"Ножка лавки",(x,y,seat/2),(.04,.04,seat),metal)
        block(scene,"Стойка спинки",(.40,y,(seat+.76)/2),(.034,.034,.76-seat),metal)
    for z in (.61,.69,.765):
        block(scene,"Рейка спинки",(.379,.22,z),(.034,.72,.052),timber)
    verify_pose(scene,"PufferStep",walker,meta,surfaces)
    verify_pose(scene,"FlaredSkirtSit",sit,meta,surfaces)
    return scene


def accessory_scene(meshes, meta):
    scene = stage("Рюкзаки, зонт и телефон",(-.09,0,.90),(-4.9,-3,1.5),3.37,(1470,980))
    title_card(scene,"Рюкзаки и предметы","Малый рюкзак 0,28 м · большой 0,36 м · зонт Ø 0,96 м · телефон 0,15 × 0,072 м")
    character_instance(scene,"Schoolkid_UniformSkirt",meshes,(0,.58,0),"Малый рюкзак на форме")
    character_instance(scene,"Teen_SchoolBlazer",meshes,(.16,-.03,0),"Большой рюкзак на форме")
    pivot = prop_instance(scene,"Umbrella",meshes,meta["pivots"],(.03,-.86,.739),"Раскрытый зонт")
    support = plain("Подставки","95A6AC")
    block(scene,"Подставка телефона",(-.55,-.65,.34),(.27,.22,.68),support)
    screen = prop_instance(scene,"Phone",meshes,meta["pivots"],(-.55,-.65,.755),"Телефон на подставке")
    screen.rotation_euler.z = math.pi-.24
    pivot.rotation_euler.y = .10
    scene.view_layers[0].update()
    tip = min((pivot.matrix_world@v.co for v in pivot.data.vertices),key=lambda p:p.z)
    block(scene,"Подставка зонта",(tip.x,tip.y,tip.z/2),(.12,.12,tip.z),support)
    return scene


def report(directory, bundle, photos):
    meta = bundle["meta"]
    models = meta["models"]
    lines = [
        "# Люди и предметы · этап 1", "",
        "Шесть нарядов, три профиля, пять предметов. Размеры указаны в метрах. "
        "Геометрия фигур разбита на 12 мешей. В сценах Blender позы собраны из тех же мешей, которые идут в экспорт.",
        "", "## Треугольники", "",
        "| Профиль и наряд | Торс | Голова | Плечо L/R | Предплечье L/R | Бедро L/R | Голень L/R | Стопа L/R | Всего |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for key in OUTFITS:
        count = models[key]["segments"]
        limbs = [f"{count[s+'_L']} / {count[s+'_R']}" for s in ("upperArm", "foreArm", "thigh", "shin", "foot")]
        figures = [count["torso"], count["head"], *limbs, models[key]["triangles"]]
        lines.append("| `"+key+"` | "+" | ".join(map(str,figures))+" |")
    lines += ["", "| Предмет | Корпус | Подвижные части | Всего |", "|---|---:|---|---:|"]
    for key in ("Stroller", "Cane", "Ball", "ShoppingBag", "ShoppingTrolley"):
        count = models[key]["segments"]
        parts = ", ".join(f"{s.removeprefix(key+'_')} {n}" for s,n in count.items() if s != key) or "—"
        lines.append(f"| `{key}` | {count[key]} | {parts} | {models[key]['triangles']} |")

    lines += ["", "## Профили и подвижные узлы", "",
              "| Профиль | Рост | Таз Z | Основание головы X / Z | Плечо X / ±Y / Z | Плечо / предплечье | Бедро / голень | Голеностоп Z |",
              "|---|---:|---:|---|---|---|---|---:|"]
    def num(value):
        return f"{value:.6f}".rstrip("0").rstrip(".") or "0"
    def vec(values):
        return " / ".join(num(v) for v in values)
    for name,spec in PROFILES.items():
        j,l = spec["jointPositions"],spec["lengths"]
        dims = [num(spec["height"]),num(j["torso"][2]),vec(j["head"][::2]),vec(j["upperArm_L"]),
                vec((l["upperArm"],l["foreArm"])),vec((l["thigh"],l["shin"])),num(l["ankleToSole"])]
        lines.append("| "+name+" | "+" | ".join(dims)+" |")
    lines += [
        "", "- `L` лежит на +Y, `R` на −Y. Торс и обе ноги прикреплены к корню на плоскости. "
        "Голова и плечи прикреплены к торсу. В `profiles.jointPositions` хранятся точки в системе корня, "
        "в `pivots` — смещения узлов в системе родителя.",
        "- Для движения вперёд плечо, локоть и бедро вращаются вокруг −Y, колено и голеностоп вокруг +Y. "
        "Поворот головы задаётся по +Z, наклон торса по +Y. "
        "В пожилом профиле плечи смещены вперёд на 46,92 мм, основание головы на 69 мм.",
        "- У взрослого торцы заходят за плоскости сустава у локтя на 15 мм, колена на 17 мм, плеча и бедра на 22 мм, "
        "голеностопа на 12 и 14 мм. У ребёнка нахлёст рукавов масштабирован по длине рук, штанин по длине ног, обуви по стопе. "
        "Разрез подола проходит между двумя деталями, которые закреплены на бёдрах.",
        "- Рост профиля измерен до верхней точки готового наряда вместе с головным убором. "
        "В нейтральной позе подошва лежит на Z = 0. Взрослая стопа занимает X от −0,06 до +0,18 м, "
        "её границы соответствуют передней и задней точкам контактной модели из контракта.",
        "", "## Хваты и контакты", "",
        "Точки даны в локальных координатах указанной детали. Оси описывают направление рукоятки либо ориентацию точки хвата мяча.",
        "", "| Хват | Деталь | Точка X / Y / Z | Ось |", "|---|---|---|---|",
    ]
    for key in PROFILES:
        outfit = next(k for k in OUTFITS if k.startswith(key+"_"))
        hand = meta["grips"][outfit]["R"]
        lines.append(f"| {key}, L и R | `foreArm_L` / `foreArm_R` | {vec(hand['position'])} | +Y |")
    for key, holds in meta["grips"].items():
        if key in OUTFITS:
            continue
        for side, hand in holds.items():
            lines.append(f"| `{key}` {side} | `{hand['part']}` | {vec(hand['position'])} | {vec(hand['axis'])} |")
    lines += ["", "| Подвижная деталь предмета | Центр в системе родителя X / Y / Z | Ось |", "|---|---|---|"]
    for key,p in meta["pivots"].items():
        if key.startswith(("Stroller_","ShoppingTrolley_")):
            lines.append(f"| `{key}` | {vec(p['position'])} | +Y |")
    lines += [
        "", "Коляска занимает 0,92 × 0,58 м. Ручка находится на высоте 0,98 м, расстояние между хватами 0,40 м. "
        "У каждой оси колеса есть точка на земле под её центром. Смещение коляски от корня взрослого равно +0,60 м по X. "
        "Наконечник трости находится в (0, 0, 0). Мяч диаметром 0,20 м вращается вокруг центра. "
        "Точки опоры перечислены в `meta.contacts`.",
        "", "## Импорт", "",
        "- **mesh.json и Blender.** Метры, +X вперёд, +Y влево, +Z вверх. "
        "У каждого `assets[Profile_Outfit_Segment]` один элемент, вершины уже относительно начала сегмента. "
        "Подпишите геометрию материалом `Person`, подсоедините узел к `meta.pivots[key].parent` и задайте `position` из того же поля. "
        "Корень наряда создаётся в точке поверхности. Имена колёс и рукоятки тележки следуют той же схеме.",
        "- **GLB.** Стандартный экспорт Blender записывает `(x, z, −y)`. Для данных в осях симулятора примените "
        "`(x, −z, y)` к корню GLB один раз, либо к координатам и локальным точкам при разворачивании иерархии. "
        "После импорта GLB в Blender конвертация уже выполнена Blender. В GLB корни хранятся в начале координат, "
        "выберите нужный узел наряда или предмета по имени. Копии координат и осей в `extras` сохранены в базисе Blender. "
        "В `.blend` все исходные узлы собраны в сцене `00 · Библиотека`.",
        "- **Цвет и перекраска.** GLB содержит `COLOR_0`, JSON хранит те же линейные RGB в `color`. "
        "`zone` в JSON и `_ZONE` в GLB индексируют `meta.zones` от 0 до 5. `shade` и `_SHADE` содержат множитель оттенка. "
        "Для новой палитры переведите цвет зоны из sRGB в линейный, затем умножьте на `shade` и ограничьте значением 1. "
        "Материал один, `vertexColors: true`, `roughness: 0.85`, `metalness: 0`.",
        "", "## Контрольные сцены", "",
        "Проверены число треугольников, преобразование границ и смещений GLB, общий материал и атрибуты цвета. "
        "В сценах ниже расхождение центров хвата и высота подошвы относительно плоскости меньше 0,1 мм. "
        "В каждом суставе контрольная точка лежит внутри обеих сопрягаемых деталей. "
        "Для плеча контрольная точка смещена от оси к торсу, где пересекаются корпус и рукав. "
        "Точные результаты сохранены в `meta.poseChecks`.", "",
    ]
    for view, label in (("neutral","Нейтральные фигуры с сеткой 0,10 м"), ("poses","Длинный шаг и сидение"),
                        ("stroller","Мама с коляской"), ("cane","Дедушка с тростью"), ("ball","Ребёнок с мячом")):
        if view in photos:
            lines.append(f"- [{label}]({NAME}-views/{view}.png)")
    lines += ["", "## Пересборка", "", "```powershell",
              "& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' --factory-startup -b --python-exit-code 1 --python simulator/tools/build_people_ru.py -- --version 1",
              "```", ""]
    (directory / f"{NAME}-report.md").write_text("\n".join(lines),encoding="utf8")


def check_v1(bundle):
    baseline = STAGING/"people-ru-v1.mesh.json"
    if not baseline.is_file():
        return
    data = baseline.read_bytes()
    old = json.loads(data)
    assert old["materials"] == bundle["materials"] and old["coordinates"] == bundle["coordinates"]
    for name,asset in old["assets"].items():
        assert bundle["assets"][name] == asset, ("v1 asset",name)
    for field in ("profiles","grips","pivots","contacts","models","mountPresets"):
        for key,entry in old["meta"][field].items():
            # JSON serializes in-memory tuples as arrays.
            assert json.loads(json.dumps(bundle["meta"][field][key])) == entry,("v1 metadata",field,key)
    bundle["meta"]["compatibility"] = dict(source=baseline.name,assetCount=len(old["assets"]),
                                           sha256=hashlib.sha256(data).hexdigest())


def report_v2(directory, name, bundle, photos):
    meta = bundle["meta"]
    models = meta["models"]
    lines = [
        "# Люди и предметы · этап 2", "",
        "19 нарядов на пять профилей. Рост измерен от подошвы до верхней точки головы или головного убора. "
        "Женские и мужские фасоны различаются кроем торса, подолами, головными уборами и обувью. "
        "Одежда и надетые рюкзаки входят в 12 мешей фигуры. Центры вращения остаются в суставах.",
        "", "## Профили", "",
        "| Профиль | Рост | Таз Z | Голова | Плечо / предплечье | Бедро / голень | Подошва — голеностоп | Нарядов |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]

    def values(vec):
        return " / ".join(f"{n:.6f}".rstrip("0").rstrip(".") for n in vec)

    for profile_name in list(PHOTOS_V2)[:5]:
        spec = meta["profiles"][profile_name]
        dims = spec["lengths"]
        stats = [values((spec["height"],)),values((spec["jointPositions"]["torso"][2],)),values((dims["head"],)),
                 values((dims["upperArm"],dims["foreArm"])),values((dims["thigh"],dims["shin"])),
                 values((dims["ankleToSole"],)),str(sum(o["profile"]==profile_name for o in meta["outfits"].values()))]
        lines.append("| "+profile_name+" | "+" | ".join(stats)+" |")
    lines += ["", "## Наряды и треугольники", "",
              "| Имя | Наряд | Силуэт | Торс | Голова | Плечи L/R | Предплечья L/R | Бёдра L/R | Голени L/R | Стопы L/R | Всего |",
              "|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for profile_name in list(PHOTOS_V2)[:5]:
        for key,look in meta["outfits"].items():
            if look["profile"]!=profile_name:
                continue
            st = models[key]
            counts = st["segments"]
            segments = [str(counts["torso"]),str(counts["head"])]
            segments += [f"{counts[stem+'_L']} / {counts[stem+'_R']}" for stem in ("upperArm","foreArm","thigh","shin","foot")]
            desc = "женский" if look["silhouette"]=="female" else "мужской"
            lines.append("| "+" | ".join((f"`{key}`",look["label"],desc,*segments,str(st["triangles"])))+" |")

    lines += ["", "## Предметы и треугольники", "", "| Модель | Основа | Подвижные детали | Всего |", "|---|---:|---|---:|"]
    for key,model in models.items():
        if key in meta["outfits"]:
            continue
        counts = model["segments"]
        children = ", ".join(f"{part.removeprefix(key+'_')} {n}" for part,n in counts.items() if part!=key) or "—"
        lines.append(f"| `{key}` | {counts[key]} | {children} | {model['triangles']} |")
    lines += [
        "", "Собаки имеют корпус, голову, хвост и четыре отдельные ноги. Высота в холке 0,30 / 0,60 м, "
        "длина корпуса 0,43 / 0,80 м, длина поводка 1,20 / 1,60 м. Длина отмерена по осевой линии. "
        "Концы поводка связываются с ладонью и шлейкой. Опорные точки лап хранятся относительно подвижных ног.",
        "", "У самоката дека 0,48 × 0,12 м и руль на отметке 0,80 м. У велосипеда колёса диаметром 0,45 м, "
        "седло на 0,562 м, руль на 0,775 м. Переднее колесо следует за вилкой. Кривошип вращается вокруг +Y, "
        "две педали вращаются относительно кривошипа вокруг +Y. Встроенный рюкзак закреплён на торсе по `meta.outfits[key].backpack.position`. "
        "Отдельные модели малого и большого рюкзаков используют те же точки крепления. Зонт имеет купол Ø 0,96 м. "
        "Телефон имеет корпус 0,15 × 0,072 м и экран по +X.",
        "", "## Точки хвата и оси", "", "| Хват | Деталь | Точка X / Y / Z, м | Ось |", "|---|---|---|---|",
    ]
    for profile_name in meta["profiles"]:
        outfit = next(k for k,v in meta["outfits"].items() if v["profile"]==profile_name)
        hand = meta["grips"][outfit]["L"]
        lines.append(f"| {profile_name} L/R | `foreArm_L` / `foreArm_R` | {values(hand['position'])} | +Y |")
    for key,points in meta["grips"].items():
        if key not in meta["outfits"]:
            for label,point in points.items():
                lines.append(f"| `{key}` {label} | `{point['part']}` | {values(point['position'])} | {values(point['axis'])} |")
    lines += ["", "| Подвижный узел | Родитель | Центр X / Y / Z относительно родителя | Ось |", "|---|---|---|---|"]
    for key,pivot in meta["pivots"].items():
        if pivot.get("parent") and key.split("_")[0] not in meta["profiles"]:
            lines.append(f"| `{key}` | `{pivot['parent']}` | {values(pivot['position'])} | {values(pivot['axis'])} |")
    lines += [
        "", "## Импорт и совместимость", "",
        "Для фигур L находится на +Y, R на −Y. Плечо, локоть и бедро сгибаются вперёд вокруг −Y, колено и голеностоп вращаются вокруг +Y. Ось поворота головы +Z, ось наклона торса +Y. Полные координаты суставов в системе корня хранятся в `meta.profiles[profile].jointPositions`.",
        "",
        "- JSON и Blender используют метры, +X вперёд, +Y влево и +Z вверх. Каждая запись `assets[key]` содержит меш в локальных координатах. "
        "Для сборки используйте смещение `meta.pivots[key].position` и имя `parent`. `grips` и `contactAnchors` хранят локальные точки своей детали. "
        "`contacts` хранит точки опоры в системе корня для нейтральной стойки.",
        "- GLB использует преобразование Blender `(x, z, −y)`. В симуляторе верните корень GLB в `(x, −z, y)` один раз. "
        "Blender делает это при импорте GLB. Пользовательские точки и оси в `extras` записаны в базисе Blender. "
        "В GLB выберите корень наряда или предмета по имени. Все корни GLB находятся в начале координат.",
        "- `COLOR_0` в GLB и `color` в JSON хранят линейный RGB. Используйте `_ZONE` / `zone` как индекс `meta.zones`. "
        "Для перекраски умножьте линейный цвет зоны на `_SHADE` / `shade` и ограничьте результат единицей. Материал `Person` имеет roughness 0,85 и metalness 0.",
    ]
    if meta.get("compatibility"):
        n = meta["compatibility"]["assetCount"]
        lines += [f"- Все {n} записей `assets` из v1 совпадают по геометрии, цветам и именам. Профили, хваты, pivots и контакты v1 сверены с исходным JSON."]
    lines += ["", "## Контрольные сцены", "",
              "На длинном шаге и при посадке проверены нахлёсты в суставах и контакт подошв. В сцене транспорта проверены хваты, опорные точки подошв и контакт колёс. "
              "В сцене собак проверен контакт всех четырёх лап с поверхностью и длина поводка с провисом. Результаты сохранены в `meta.poseChecks` и `meta.equipmentChecks`.", ""]
    for key in photos:
        lines.append(f"- [{PHOTOS_V2[key]}]({name}-views/{key}.png)")
    lines += ["", "## Пересборка", "", "```powershell",
              "& 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe' --factory-startup -b --python-exit-code 1 --python simulator/tools/build_people_ru.py -- --version 2",
              "```", "", "Ключ `--version 1` выбирает исходный пакет v1.", ""]
    (directory/f"{name}-report.md").write_text("\n".join(lines),encoding="utf8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=STAGING)
    parser.add_argument("--skip-photos", action="store_true")
    parser.add_argument("--version", type=int, choices=(1,2), default=1)
    options = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    directory = options.out.resolve()
    name = NAME if options.version==1 else "people-ru-v2"
    directory.mkdir(parents=True,exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = "00 · Библиотека"
    scene.unit_settings.system = "METRIC"
    bundle, meshes, surfaces = library(scene,options.version)
    if options.version==2:
        check_v1(bundle)
    glb = directory / f"{name}.glb"
    bpy.ops.export_scene.gltf(filepath=str(glb), export_format="GLB", use_active_scene=True,
                              export_extras=True, export_attributes=True)
    verify_glb(glb,bundle)
    outfits = bundle["meta"].get("outfits",OUTFITS)
    for i,key in enumerate(outfits):
        bpy.data.objects[key].location = (-(i//6)*1.2,(i%6-2.5)*.77,0)
    props = [key for key in bundle["meta"]["models"] if key not in outfits]
    for i,key in enumerate(props):
        bpy.data.objects[key].location = (.82+(i//5)*1.3,(i%5-2)*.88,.1 if key=="Ball" else 0)
    font_path = Path(bpy.utils.system_resource("DATAFILES",path="fonts"))/"Inter.woff2"
    if font_path.is_file():
        font = bpy.data.fonts.load(str(font_path))
        font.name = "People Labels"
        font.pack()
    meta = bundle["meta"]
    if options.version==1:
        neutral = lineup(meshes,meta,surfaces)
        photos = {"neutral":neutral, **pose_scenes(meshes,meta,surfaces)}
    else:
        photos = {profile_name:profile_lineup(profile_name,meshes,meta,surfaces) for profile_name in list(PHOTOS_V2)[:5]}
        photos.update(dogs=dogs_scene(meshes,meta,surfaces),rides=ride_scene(meshes,meta,surfaces),
                      poses=wardrobe_poses(meshes,meta,surfaces),accessories=accessory_scene(meshes,meta))
        neutral = photos["Adult"]
    views = directory / f"{name}-views"
    for label, photo_scene in photos.items():
        photo_scene.render.filepath = f"//{views.name}/{label}.png"
    scene["bundle_meta"] = json.dumps(bundle["meta"],ensure_ascii=False)
    (directory / f"{name}.mesh.json").write_text(json.dumps(bundle,ensure_ascii=False,separators=(",",":")),encoding="utf8")
    bpy.context.window.scene = neutral
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.region_3d.view_perspective = "CAMERA"
            area.spaces.active.shading.color_type = "VERTEX"
            area.spaces.active.overlay.show_overlays = False
    bpy.context.preferences.filepaths.save_version = 0
    bpy.context.preferences.filepaths.file_preview_type = "NONE"
    bpy.ops.wm.save_as_mainfile(filepath=str(directory/f"{name}.blend"),compress=True)
    if not options.skip_photos:
        views.mkdir(exist_ok=True)
        for photo_scene in photos.values():
            bpy.ops.render.render(scene=photo_scene.name,write_still=True)
    rendered = [label for label in photos if (views/f"{label}.png").is_file()]
    if options.version==1:
        report(directory,bundle,rendered)
    else:
        report_v2(directory,name,bundle,rendered)
    print("People asset verified:", {k:v["triangles"] for k,v in bundle["meta"]["models"].items()})


if __name__ == "__main__":
    main()
