"""kpreview: proxy board + pieces, game cameras, contact sheets, and the baked-look material swap.

Everything created here is named preview_* and is never exported.
"""
from __future__ import annotations

import math
import os

import bpy
import numpy as np
from mathutils import Vector

import bclib as B
import kcommon as K

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
PROXIES = []
TARGET = Vector((0, 0, 0.3))

# (label, azimuth from -Y toward +X, elevation, distance) -- game camera, vertical FOV 35
GAME_VIEWS = [
    ("mustard_seat", 0, 43, 14),
    ("ketchup_seat", 180, 43, 14),
    ("diagonal_45", 45, 43, 14),
    ("wide", None, None, None),
]
LOW_VIEWS = [
    ("mustard_low", 0, 22, 17),
    ("ketchup_low", 180, 22, 17),
    ("window_low", 262, 21, 18),
    ("diag_225", 225, 32, 15),
]


def _simple_mat(name, hex_color, rough=0.35):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*B.hex_to_linear(hex_color), 1)
    b.inputs["Roughness"].default_value = rough
    return m


def add_proxies():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT, "assets", "block.glb"))
    new = [o for o in bpy.data.objects if o not in before]
    blk = [o for o in new if o.type == "MESH"][0]
    red, yel = _simple_mat("preview_red", "#D8402E"), _simple_mat("preview_yellow", "#F2B705")
    for o in new:
        if o is not blk:
            bpy.data.objects.remove(o, do_unlink=True)
    me_r = blk.data.copy()
    me_r.materials.clear()
    me_r.materials.append(red)
    me_y = blk.data.copy()
    me_y.materials.clear()
    me_y.materials.append(yel)
    for i in range(8):
        for j in range(8):
            o = bpy.data.objects.new("preview_block", me_r if (i + j) % 2 == 0 else me_y)
            o.location = (i - 3.5, j - 3.5, 0)
            bpy.context.scene.collection.objects.link(o)
            PROXIES.append(o)
    bpy.data.objects.remove(blk, do_unlink=True)
    # pieces: bake each skinned mesh's rest pose into a plain mesh
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT, "assets", "pieces.glb"))
    new = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    meshes = {}
    for o in new:
        if o.type == "MESH" and o.name.startswith("mesh_"):
            key = o.name[5:].split(".")[0]          # e.g. K_mustard
            m = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
            m.transform(o.matrix_world)
            meshes[key] = m
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)
    back = "RNBQKBNR"
    for team, rank_back, rank_pawn, yaw in (("mustard", -3.5, -2.5, 180), ("ketchup", 3.5, 2.5, 0)):
        for f in range(8):
            for (kind, y) in ((back[f], rank_back), ("P", rank_pawn)):
                key = f"{kind}_{team}"
                if key not in meshes:
                    key = f"K_{team}" if kind != "P" else f"P_{team}"
                if key not in meshes:
                    continue
                o = bpy.data.objects.new("preview_piece", meshes[key])
                o.location = (f - 3.5, y, 0)
                o.rotation_euler = (0, 0, math.radians(yaw))
                bpy.context.scene.collection.objects.link(o)
                PROXIES.append(o)
    B.log("proxies:", len(PROXIES), "piece meshes:", sorted(meshes))


def set_proxies_hidden(hidden):
    for o in PROXIES:
        o.hide_render = hidden


def _cam(name, loc, look_at, fov_v=35.0):
    cd = bpy.data.cameras.new(name)
    cd.sensor_fit = "VERTICAL"
    cd.sensor_height = 24.0
    cd.lens = cd.sensor_height / (2 * math.tan(math.radians(fov_v) / 2))
    cd.clip_start = 0.1
    cd.clip_end = 1200.0
    cam = bpy.data.objects.new(name, cd)
    bpy.context.scene.collection.objects.link(cam)
    cam.location = Vector(loc)
    cam.rotation_mode = "QUATERNION"
    cam.rotation_quaternion = (Vector(look_at) - cam.location).to_track_quat("-Z", "Y")
    return cam


DEBUG_VIEWS = [
    ("blocks", "cam", ((2.5, 1.5, 4.0), (3.0, 10.0, -1.0)), 40.0),
    ("dog_grill", "cam", ((1.0, -2.0, 3.5), (1.5, -10.6, -2.0)), 45.0),
    ("window_out", "cam", ((8.0, 6.0, 4.0), (40.0, 18.0, 1.0)), 40.0),
    ("window_game", "cam", ((-16.8, -2.4, 6.75), (24.0, 13.0, 3.0)), 14.0),
    ("wide_east", "cam", ((-17.0, -13.0, 13.0), (5.0, 5.0, -3.0)), 64.0),
]


def game_cam(label, az, el, d):
    if az == "top":
        c = _cam("preview_cam_top", (0, 0, 80.0), (0, 0.001, 0), 35.0)
        c.data.type = "ORTHO"
        c.data.ortho_scale = 2 * 24.5 * 16 / 9 * 0.62
        return c
    if az == "cam":
        return _cam("preview_cam_" + label, el[0], el[1], d)
    if az is None:
        return _cam("preview_cam_" + label, (20.5, -17.5, 15.5), (-3.0, 3.5, -3.5), 64.0)
    a, e = math.radians(az), math.radians(el)
    loc = TARGET + Vector((d * math.cos(e) * math.sin(a), -d * math.cos(e) * math.cos(a), d * math.sin(e)))
    return _cam("preview_cam_" + label, loc, TARGET, 35.0)


def render_sheet(views, out_png, tile=(800, 450), cols=2, samples=24):
    scene = bpy.context.scene
    scene.cycles.samples = samples
    scene.render.resolution_x, scene.render.resolution_y = tile
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    tmpdir = os.path.join(os.path.dirname(out_png), "_tiles")
    os.makedirs(tmpdir, exist_ok=True)
    tiles = []
    for (label, az, el, d) in views:
        cam = game_cam(label, az, el, d)
        scene.camera = cam
        path = os.path.join(tmpdir, f"{os.path.basename(out_png)[:-4]}_{label}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        px = np.empty(tile[0] * tile[1] * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        tiles.append(px.reshape(tile[1], tile[0], 4))
        bpy.data.images.remove(img)
        bpy.data.objects.remove(cam, do_unlink=True)
    rows = (len(tiles) + cols - 1) // cols
    sheet = np.ones((rows * tile[1], cols * tile[0], 4), dtype=np.float32)
    for k, t in enumerate(tiles):
        r, c = k // cols, k % cols
        y0 = (rows - 1 - r) * tile[1]
        sheet[y0:y0 + tile[1], c * tile[0]:(c + 1) * tile[0]] = t
    img = bpy.data.images.new("sheet", cols * tile[0], rows * tile[1], alpha=True)
    img.pixels.foreach_set(sheet.ravel())
    img.filepath_raw = out_png
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    B.log("sheet", out_png)


def baked_look_materials():
    """Swap kitchen materials to what the runtime shows: baked = palette*Col*2 (unlit), glow emissive,
    glass faint, lit = Principled with Col*_AO."""
    pal = K.palette()
    base_img = pal.images()[0]

    def _nodes(mat_name):
        m = bpy.data.materials.new(mat_name)
        m.use_nodes = True
        nt = m.node_tree
        for n in list(nt.nodes):
            nt.nodes.remove(n)
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        uv = nt.nodes.new("ShaderNodeUVMap")
        uv.uv_map = "UVMap"
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = base_img
        tex.interpolation = "Closest"
        nt.links.new(uv.outputs["UV"], tex.inputs["Vector"])
        col = nt.nodes.new("ShaderNodeVertexColor")
        col.layer_name = "Col"
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        nt.links.new(tex.outputs["Color"], mix.inputs[6])
        nt.links.new(col.outputs["Color"], mix.inputs[7])
        return m, nt, out, mix

    baked, nt, out, mix = _nodes("preview_baked")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = 2.0
    nt.links.new(mix.outputs[2], em.inputs["Color"])
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])

    glow, nt, out, mix = _nodes("preview_glow")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = 3.0
    nt.links.new(mix.outputs[2], em.inputs["Color"])
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])

    lit, nt, out, mix = _nodes("preview_lit")
    ao = nt.nodes.new("ShaderNodeAttribute")
    ao.attribute_name = "_AO"
    mul = nt.nodes.new("ShaderNodeMix")
    mul.data_type = "RGBA"
    mul.blend_type = "MULTIPLY"
    mul.inputs["Factor"].default_value = 1.0
    nt.links.new(mix.outputs[2], mul.inputs[6])
    nt.links.new(ao.outputs["Fac"], mul.inputs[7])
    bs = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bs.inputs["Roughness"].default_value = 0.45
    nt.links.new(mul.outputs[2], bs.inputs["Base Color"])
    nt.links.new(bs.outputs["BSDF"], out.inputs["Surface"])

    glass, nt, out, mix = _nodes("preview_glass")
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = 1.0
    nt.links.new(mix.outputs[2], em.inputs["Color"])
    ms = nt.nodes.new("ShaderNodeMixShader")
    ms.inputs["Fac"].default_value = 0.12
    nt.links.new(tr.outputs["BSDF"], ms.inputs[1])
    nt.links.new(em.outputs["Emission"], ms.inputs[2])
    nt.links.new(ms.outputs["Shader"], out.inputs["Surface"])

    swap = {"kitchen_baked": baked, "kitchen_glow": glow, "kitchen_lit": lit, "kitchen_glass": glass}
    for o in bpy.data.objects:
        if o.type != "MESH" or o.name.startswith("preview_"):
            continue
        for slot in o.material_slots:
            if slot.material and slot.material.name in swap:
                slot.material = swap[slot.material.name]
