"""Sculpt preset bodies on the Quaternius UBC rest mesh (Blender Z up, forward −Y)."""

from dataclasses import dataclass
from math import exp, sin

import bpy
from mathutils import Vector


@dataclass(frozen=True)
class Figure:
    shoulder: float
    waist: float
    hip: float
    depth: float
    limbs: float
    nose: float
    cheek: float
    jaw: float
    brow: float
    seat_depth: float | None = None


FIGURES = {
    "UBC_Female_01": Figure(-.10, -.09, -.07, -.11, -.10, .011, -.09, -.13, .006),
    "UBC_Female_02": Figure(.03, .27, .16, .26, .09, -.008, .11, .095, -.005),
    "UBC_Female_03": Figure(-.035, .11, .03, .09, -.015, .016, .05, -.025, .001),
    "UBC_Male_01": Figure(-.12, -.07, -.085, -.09, -.11, -.012, -.08, -.115, -.004),
    "UBC_Male_02": Figure(.13, -.06, .02, .035, .073, .012, .085, .015, .006),
    "UBC_Male_03": Figure(.095, .18, .10, .165, .10, .003, .028, .13, .002),
}


def bell(value, center, half_width):
    return exp(-((value - center) / half_width) ** 2)


def transform_body(body, eyebrows, rig, figure):
    bones = rig.data.bones
    head_base = (rig.matrix_world @ bones["Head"].head_local).z
    pelvis = (rig.matrix_world @ bones["pelvis"].head_local)
    clavicle = (rig.matrix_world @ bones["clavicle_l"].head_local).z
    body_inverse = body.matrix_world.inverted()
    for vertex in body.data.vertices:
        point = body.matrix_world @ vertex.co
        x, y, z = point
        center = bell(x, 0, .33)
        shoulder = bell(z, clavicle - .045, .13)
        waist = bell(z, pelvis.z + .17, .22)
        hip = bell(z, pelvis.z - .035, .145)
        if figure.seat_depth is not None:
            # The waist and the side of the pelvis have separate profiles in the city cast.
            waist *= 1 - .64 * hip * min(1, max(0, figure.waist) / .17)
            rear = max(0, y - pelvis.y)
            point.y += rear * center * figure.seat_depth * bell(z, pelvis.z - .070, .138)
        point.x += x * center * (figure.shoulder * shoulder + figure.waist * waist + figure.hip * hip)
        point.y += y * center * figure.depth * bell(z, pelvis.z + .26, .29)

        # Shorten or broaden the cross-section of the upper arms and thighs at their midpoints.
        # Each falloff vanishes near hands, major joints and seams in the face.
        arm_depth = max(0.0, abs(x) - .20) / .39
        point.y += y * figure.limbs * bell(z, clavicle - .045, .10) * bell(arm_depth, .47, .39)
        thigh = bell(z, pelvis.z - .21, .19) * bell(abs(x), .145, .105)
        point.x += (abs(x) - .115) * (1 if x >= 0 else -1) * figure.limbs * thigh
        point.y += y * figure.limbs * thigh

        face_height = z - head_base
        front = bell(y, -.091, .067)
        jaw = bell(face_height, .034, .034) * bell(abs(x), .040, .034)
        cheek = bell(face_height, .082, .033) * bell(abs(x), .051, .027)
        nose = bell(face_height, .093, .026) * bell(x, 0, .014) * bell(y, -.125, .048)
        brow = bell(face_height, .116, .025) * bell(abs(x), .037, .047) * front
        point.x += x * front * (figure.jaw * jaw + figure.cheek * cheek)
        point.y -= figure.nose * nose
        point.y -= .03 * figure.cheek * cheek * front
        point.z += figure.brow * brow
        vertex.co = body_inverse @ point
    body.data.update()

    # The separately skinned brow mesh shares this vertical displacement with the facial skin.
    for item in eyebrows:
        inv = item.matrix_world.inverted()
        for vertex in item.data.vertices:
            point = item.matrix_world @ vertex.co
            x, y, z = point
            point.z += figure.brow * bell(z - head_base, .116, .025) * bell(abs(x), .037, .047) * bell(y, -.091, .067)
            vertex.co = inv @ point
        item.data.update()

def make_younger_chest(body, rig):
    """Give the child preset a flatter, age-appropriate chest before fitting clothes."""
    spine_height = rig.data.bones["spine_03"].head_local.z
    for vertex in body.data.vertices:
        x, y, z = vertex.co
        if y < -.024:
            weight = bell(z, spine_height + .026, .11) * bell(abs(x), .071, .059)
            vertex.co.y -= (y + .024) * .68 * weight
    body.data.update()


def make_younger_face(body, eyebrows, rig, age):
    """Soften the lower face and neck while preserving eye and joint positions."""
    bones = rig.data.bones
    head_base = (rig.matrix_world @ bones["Head"].head_local).z
    neck_base = rig.matrix_world @ bones["neck_01"].head_local
    youth = .79 + .0525 * (11 - age)
    into_body = body.matrix_world.inverted()
    for vertex in body.data.vertices:
        point = body.matrix_world @ vertex.co
        x, y, z = point
        level = z - head_base
        if level < -.100 or level > .157:
            continue
        front = bell(y, -.100, .052)
        lower_face = bell(y, -.089, .087) * bell(level, .022, .046)
        cheeks = front * bell(level, .066, .038) * bell(abs(x), .047, .036)
        nose = bell(level, .087, .024) * bell(x, 0, .020) * bell(y, -.139, .038)
        brow = front * bell(level, .118, .023) * bell(abs(x), .027, .025)
        neck = bell(level, -.051, .042) * bell(x, 0, .115)
        # A wide falloff keeps both lips and the chin on the same continuous
        # surface. Keep the cheeks full and taper the neck independently.
        point.x += x * youth * (.052 * cheeks - .098 * lower_face - .105 * neck)
        point.y += youth * (.010 * nose - .003 * cheeks + .003 * lower_face - .09 * (y - neck_base.y) * neck)
        point.z += youth * (.006 * lower_face + .004 * brow)
        vertex.co = into_body @ point
    body.data.update()
    for mesh in eyebrows:
        inverse = mesh.matrix_world.inverted()
        for vertex in mesh.data.vertices:
            point = mesh.matrix_world @ vertex.co
            brow = bell(point.y, -.100, .052) * bell(point.z - head_base, .118, .023)
            point.z += youth * .004 * brow * bell(abs(point.x), .027, .025)
            vertex.co = inverse @ point
        mesh.data.update()


def age_shape(body, meshes, rig, persona):
    """Retarget both rest skin and bind joints into the same height and proportion profile."""
    age = persona["ageGroup"]
    target_height = persona["height"]
    bones = rig.data.bones
    pelvis = bones["pelvis"].head_local.z
    neck = bones["neck_01"].head_local.z
    head = bones["Head"].head_local.z
    bottom = min(vertex.co.z for vertex in body.data.vertices)
    top = max((mesh.matrix_world @ v.co).z for mesh in meshes for v in mesh.data.vertices)
    factor = target_height / (top - bottom)
    leg_target = target_height * {"child": .465, "teen": .500, "adult": .518, "elder": .496}[age]
    head_length = (top - head) * {"child": .95, "teen": .96, "adult": 1.00, "elder": .98}[age]
    head_target = target_height - head_length
    head_width = {"child": .93, "teen": .96, "adult": 1.00, "elder": .98}[age]
    neck_reduction = .020 - .002 * (persona["age"] - 7) if age == "child" and persona.get("wardrobeStyle") else 0

    def blend(start, end, value):
        amount = max(0.0, min(1.0, (value - start) / (end - start)))
        return amount * amount * (3 - 2 * amount)

    def deform(point):
        x, y, z = point
        if z <= pelvis:
            height = (z - bottom) * leg_target / (pelvis - bottom)
        elif z <= head:
            height = leg_target + (z - pelvis) * (head_target - leg_target) / (head - pelvis)
        else:
            height = head_target + (z - head) * head_length / (top - head)
        if neck_reduction:
            # Carry two centimeters from the neck into the growing torso,
            # keeping the head and hair at their declared stature and shape.
            height += neck_reduction * blend(pelvis, neck, z) * (1 - blend(neck, head - .005, z))
        head_blend = min(1.0, max(0.0, (z - head + .075) / .09))
        stretch = factor * (1 - head_blend) + head_width * head_blend
        if age == "child" and abs(x) > .19:
            stretch *= .94
        lean = -.055 * max(0.0, (height - leg_target) / (target_height - leg_target)) ** 1.55 if age == "elder" else 0.0
        return (x * stretch, y * stretch + lean, height)

    if age == "elder":
        for vertex in body.data.vertices:
            x, y, z = vertex.co
            level = z - head
            front = bell(y, -.087, .046)
            forehead = bell(level, .157, .018) * bell(x, 0, .052)
            cheek = bell(level, .069, .043) * bell(abs(x), .044, .018)
            vertex.co.y += front * (.00155 * sin(level * 690) * forehead
                                     + .00135 * sin((abs(x) - level * .23) * 590) * cheek)

    for mesh in meshes:
        inverse = mesh.matrix_world.inverted()
        for vertex in mesh.data.vertices:
            changed = deform(mesh.matrix_world @ vertex.co)
            vertex.co = inverse @ Vector(changed)
        mesh.data.update()

    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    endpoints = [(bone, deform(bone.head), deform(bone.tail)) for bone in rig.data.edit_bones]
    for bone, new_head, new_tail in endpoints:
        bone.head, bone.tail = new_head, new_tail
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()
    return leg_target / (pelvis - bottom)
