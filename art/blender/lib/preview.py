"""preview: turnaround sheets for QA (Cycles). Preview-only geometry is named preview_* and is never exported.

render_sheet(rows, out_png): rows = [(label, root), ...]; one row per team, columns = views.
"""
from __future__ import annotations

import json
import math
import os

import bpy
import numpy as np
from mathutils import Euler, Vector

import bclib as B
import piece_palette as PP
import shapes as S

HERE = os.path.dirname(os.path.abspath(__file__))
RIG = json.load(open(os.path.join(HERE, "..", "..", "light-rig.json")))

VIEWS = [  # (label, piece yaw degrees, camera elevation degrees)
    ("front", 0, 4),
    ("3/4", -35, 4),
    ("side", -90, 4),
    ("back", 180, 4),
    ("game", -28, 42),
]


def _preview_mat():
    return PP.materials()[1]


def _sphere(name, r, center, swatch, segs=24, rings=12, scale=(1, 1, 1)):
    o = S.ellipsoid(name, (r * scale[0], r * scale[1], r * scale[2]), center=center, segments=segs, rings=rings)
    o.data.materials.append(_preview_mat())
    B.set_swatch(o, PP.palette(), swatch)
    B.set_color(o)
    return o


def add_preview_eyes(root):
    """Build cartoon eyes at every socket_eye_* under root (mirrors the runtime EyeSystem styles)."""
    made = []
    bpy.context.view_layer.update()
    for sock in [o for o in root.children_recursive if o.name.startswith("socket_eye")]:
        r = float(sock.get("eye_radius", 0.03))
        style = sock.get("eye_style", "round")
        mw = sock.matrix_world.copy()
        fwd = (mw.to_3x3() @ Vector((0, -1, 0))).normalized()
        up = (mw.to_3x3() @ Vector((0, 0, 1))).normalized()
        side = fwd.cross(up).normalized()
        c = mw.translation
        parts = []
        if style == "bead":
            parts.append(_sphere("preview_eye", r, c, "pupil"))
            parts.append(_sphere("preview_hl", r * 0.3, c + fwd * r * 0.78 + up * r * 0.4 - side * r * 0.3, "eye_white", 10, 6))
        else:
            parts.append(_sphere("preview_eye", r, c, "eye_white", scale=(1, 1, 1.12)))
            iris_c = c + fwd * r * 0.80
            iris = _sphere("preview_iris", r * 0.55, iris_c, "iris_brown", 16, 8, scale=(1, 1, 1))
            parts.append(iris)
            parts.append(_sphere("preview_pupil", r * 0.32, c + fwd * r * 0.98, "pupil", 12, 6))
            parts.append(_sphere("preview_hl", r * 0.16, c + fwd * r * 1.08 + up * r * 0.25 - side * r * 0.2, "eye_white", 8, 4))
            if style == "halflid":
                lid = _sphere("preview_lid", r * 1.08, c, sock.get("lid_swatch", "brat"), 20, 10, scale=(1, 1, 1.12))
                # keep only the upper ~45%: squash the lower half up into a lid shape
                for v in lid.data.vertices:
                    rel = v.co - c
                    h = rel.dot(up)
                    if h < r * 0.05:
                        v.co = v.co - up * (h - r * 0.05)
                lid.rotation_mode = "XYZ"
                parts.append(lid)
            if style == "lash":
                for k in (-1, 0, 1):
                    a = math.radians(25 * k)
                    base = c + up * r * 0.95 + side * (r * 0.45 * k) + fwd * r * 0.3
                    tip = base + up * r * 0.5 + side * (r * 0.35 * k) + fwd * r * 0.25
                    lash = S.tube("preview_lash", [base, tip], r * 0.07, segments=6)
                    lash.data.materials.append(_preview_mat())
                    B.set_swatch(lash, PP.palette(), "lash")
                    B.set_color(lash)
                    parts.append(lash)
        for p in parts:
            B.parent_keep(p, sock)
        made += parts
    return made


def _cyc():
    """Grey studio sweep: floor, quarter-circle cove, back wall."""
    import bmesh
    R = 1.6
    pts = [(-6.0, 0.0)]
    for i in range(13):
        a = (math.pi / 2) * i / 12
        pts.append((R + R * math.sin(a), R - R * math.cos(a)))
    pts.append((2 * R, 6.0))
    bm = bmesh.new()
    left = [bm.verts.new((-8, y, z)) for (y, z) in pts]
    right = [bm.verts.new((8, y, z)) for (y, z) in pts]
    for i in range(len(pts) - 1):
        bm.faces.new((left[i], right[i], right[i + 1], left[i + 1]))
    me = bpy.data.meshes.new("preview_cyc")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("preview_cyc", me)
    bpy.context.scene.collection.objects.link(obj)
    for p in me.polygons:
        p.use_smooth = True
    mat = bpy.data.materials.new("preview_cyc_mat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.42, 0.42, 0.42, 1)
    bsdf.inputs["Roughness"].default_value = 0.9
    me.materials.append(mat)
    return obj


def _light_dir(az_deg, el_deg):
    """light-rig direction (three.js, toward light) -> Blender vector."""
    az, el = math.radians(az_deg), math.radians(el_deg)
    tx, ty, tz = math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)
    return Vector((tx, -tz, ty))


def _sun(name, direction, strength, angle_deg, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, "SUN")
    ld.energy = strength
    ld.angle = math.radians(angle_deg)
    ld.color = color
    lo = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(lo)
    lo.rotation_mode = "QUATERNION"
    lo.rotation_quaternion = direction.normalized().to_track_quat("Z", "Y")
    return lo


def setup_studio(samples=48):
    scene = B.use_cycles(samples=samples)
    scene.cycles.use_denoising = True
    try:
        scene.view_settings.view_transform = "Khronos PBR Neutral"
    except TypeError:
        scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.render.film_transparent = False
    world = scene.world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.55, 0.55, 0.56, 1)
    bg.inputs["Strength"].default_value = 0.65
    _cyc()
    # studio key from upper front-left, as in a studio turnaround; warm color from the rig
    key_rgb = B.hex_to_linear(RIG["key"]["color"])
    _sun("preview_key", Vector((-0.55, -1.0, 1.05)), 3.2, 12, key_rgb)
    _sun("preview_rim", Vector((0.7, 1.0, 0.6)), 1.2, 20, (0.85, 0.92, 1.0))
    return scene


def _camera(target_z, height, elev_deg, aspect):
    cam_d = bpy.data.cameras.new("preview_cam")
    cam_d.lens = 85
    cam_d.sensor_fit = "VERTICAL"
    cam = bpy.data.objects.new("preview_cam", cam_d)
    bpy.context.scene.collection.objects.link(cam)
    fov = 2 * math.atan(cam_d.sensor_height / (2 * cam_d.lens))
    dist = (height * 0.62) / math.tan(fov / 2)
    el = math.radians(elev_deg)
    tgt = Vector((0, 0, target_z))
    cam.location = tgt + Vector((0, -math.cos(el), math.sin(el))) * dist
    cam.rotation_mode = "QUATERNION"
    cam.rotation_quaternion = (tgt - cam.location).to_track_quat("-Z", "Y")
    bpy.context.scene.camera = cam
    return cam


def render_sheet(rows, out_png, height, tile=(300, 560), samples=48):
    """rows: [(label, root_object)], every root at the origin, rendered one at a time."""
    scene = bpy.context.scene
    scene.render.resolution_x, scene.render.resolution_y = tile
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    tmp = os.path.join(os.path.dirname(out_png), "_tiles")
    os.makedirs(tmp, exist_ok=True)
    cams = {}
    tiles = []
    for ri, (label, root) in enumerate(rows):
        for other_label, other in rows:
            _set_hidden(other, other is not root)
        row = []
        for vi, (vname, yaw, elev) in enumerate(VIEWS):
            key = elev
            if key not in cams:
                cams[key] = _camera(height * (0.5 if elev < 20 else 0.42), height * (1.0 if elev < 20 else 1.1), elev, tile[0] / tile[1])
            scene.camera = cams[key]
            root.rotation_mode = "XYZ"
            root.rotation_euler = Euler((0, 0, math.radians(yaw)))
            bpy.context.view_layer.update()
            path = os.path.join(tmp, f"r{ri}_v{vi}.png")
            scene.render.filepath = path
            bpy.ops.render.render(write_still=True)
            img = bpy.data.images.load(path)
            px = np.empty(tile[0] * tile[1] * 4, dtype=np.float32)
            img.pixels.foreach_get(px)
            row.append(px.reshape(tile[1], tile[0], 4))
            bpy.data.images.remove(img)
        tiles.append(row)
        root.rotation_euler = Euler((0, 0, 0))
    for _l, other in rows:
        _set_hidden(other, False)
    nrows, ncols = len(tiles), len(VIEWS)
    sheet = np.ones((nrows * tile[1], ncols * tile[0], 4), dtype=np.float32)
    for r in range(nrows):
        for c in range(ncols):
            y0 = (nrows - 1 - r) * tile[1]
            sheet[y0:y0 + tile[1], c * tile[0]:(c + 1) * tile[0]] = tiles[r][c]
    img = bpy.data.images.new("sheet", ncols * tile[0], nrows * tile[1], alpha=True)
    img.pixels.foreach_set(sheet.ravel())
    img.filepath_raw = out_png
    img.file_format = "PNG"
    img.save()
    B.log("sheet", out_png)


def _set_hidden(root, hidden):
    for o in [root] + list(root.children_recursive):
        o.hide_render = hidden
