"""rig: armatures, rigid skinning and bone-parented sockets for piece assets (Blender 5.3).

Conventions (see src/pieces/PieceAsset.js):
  * Bones point straight up (+Z) with roll 0, so their rest orientation in glTF is identity and the
    runtime can rotate them in the piece's own axes (x = pitch, y = twist, z = sway).
    A bone's head is the joint / pivot; its length is irrelevant (use 0.05).
  * root (base) -> body (everything above the base) -> part bones.
  * Rigid parts are weighted 1.0 to one bone via a vertex group with the bone's name.
"""
from __future__ import annotations

import bpy
from mathutils import Vector

BONE_LEN = 0.05


def weight_all(obj, group, weight=1.0):
    """Assign every vertex of obj to vertex group `group` (call before joining parts)."""
    vg = obj.vertex_groups.get(group) or obj.vertex_groups.new(name=group)
    vg.add(list(range(len(obj.data.vertices))), weight, "REPLACE")
    return vg


def make_rig(name, parent, joints):
    """joints: list of (bone_name, head_xyz, parent_bone_or_None). Bones point +Z, roll 0."""
    arm = bpy.data.armatures.new(name)
    rig = bpy.data.objects.new(name, arm)
    bpy.context.scene.collection.objects.link(rig)
    rig.parent = parent
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    made = {}
    for bname, head, pbone in joints:
        eb = arm.edit_bones.new(bname)
        h = Vector(head)
        eb.head = h
        eb.tail = h + Vector((0, 0, BONE_LEN))
        eb.roll = 0.0
        eb.use_deform = True
        if pbone:
            eb.parent = made[pbone]
            eb.use_connect = False
        made[bname] = eb
    bpy.ops.object.mode_set(mode="OBJECT")
    rig.select_set(False)
    return rig


def skin(mesh_obj, rig):
    """Bind mesh to rig (rig and mesh must both sit at identity transforms)."""
    mesh_obj.parent = rig
    mod = mesh_obj.modifiers.new("rig", "ARMATURE")
    mod.object = rig
    mod.use_vertex_groups = True
    return mod


def parent_to_bone(obj, rig, bone_name):
    """Parent an object (socket empty) to a bone, keeping its world transform."""
    bpy.context.view_layer.update()
    mw = obj.matrix_world.copy()
    obj.parent = rig
    obj.parent_type = "BONE"
    obj.parent_bone = bone_name
    bpy.context.view_layer.update()
    obj.matrix_world = mw
    bpy.context.view_layer.update()
    return obj

