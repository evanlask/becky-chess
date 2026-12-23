"""kcommon: palette, materials, geometry helpers and the part registry for the kitchen environment.

Everything is built in world space (identity object transforms) in board units, Blender Z-up.
Parts are registered with a material class ("baked", "lit", "glow", "glass") and a region; kitchen.py
joins them per region/material at the end. Col holds the *tint* until the bake replaces it with
tint * light * 0.5 (kitchen_baked only).
"""
from __future__ import annotations

import math
import random

import bmesh
import bpy
from mathutils import Vector, noise

import bclib as B
import shapes as S

FLOOR_Z = -10.4
TABLE_Z = -0.42
COUNTER_Z = 1.6           # counter top surface (12 units above the floor)
CEIL_Z = FLOOR_Z + 33.0
ROOM_X = 24.0             # walls at x = +-ROOM_X
ROOM_Y = 21.0             # walls at y = +-ROOM_Y

# ----------------------------------------------------------------------------------------------
# Palette (sRGB hex, roughness, metallic)
# ----------------------------------------------------------------------------------------------
SWATCHES = {
    # shell
    "floor_a": ("#EADFC6", 0.55, 0.0), "floor_b": ("#A9C8BC", 0.55, 0.0),
    "wall": ("#F1E5CD", 0.85, 0.0), "wainscot": ("#B5D3CA", 0.6, 0.0), "trim": ("#F6EEDF", 0.5, 0.0),
    "baseboard": ("#E2D2B6", 0.55, 0.0),
    "tile_cream": ("#F3EAD7", 0.3, 0.0), "tile_pink": ("#EFC3B9", 0.3, 0.0), "tile_butter": ("#F1DA9C", 0.3, 0.0),
    "tile_mint": ("#BEDDCF", 0.3, 0.0), "tile_sky": ("#BCD6E2", 0.3, 0.0),
    # wood
    "wood_honey": ("#DCAF7A", 0.45, 0.0), "wood_light": ("#D8AC74", 0.55, 0.0), "wood_dark": ("#9C6A40", 0.6, 0.0),
    "wood_crate": ("#C99A62", 0.7, 0.0),
    # cabinets / appliances
    "cab_yellow": ("#EDC970", 0.4, 0.0), "cab_teal": ("#86BFB6", 0.4, 0.0), "cab_cream": ("#F0E6D1", 0.4, 0.0),
    "chrome": ("#C9CDD1", 0.25, 1.0), "steel": ("#A9AFB5", 0.35, 1.0), "steel_dark": ("#6F757B", 0.4, 1.0),
    "black_soft": ("#3D3835", 0.5, 0.0), "rubber": ("#4A4441", 0.7, 0.0),
    "enamel": ("#F1EBDF", 0.25, 0.0), "enamel_red": ("#D7685A", 0.3, 0.0), "fridge": ("#A8D3C5", 0.3, 0.0),
    "oven_glass": ("#4C4743", 0.1, 0.0), "toekick": ("#6E6158", 0.7, 0.0),
    # gingham
    "ging_red": ("#D65A4F", 0.8, 0.0), "ging_pink": ("#EBAA9F", 0.8, 0.0), "ging_white": ("#F7F0E6", 0.8, 0.0),
    # toys
    "toy_red": ("#DE6352", 0.35, 0.0), "toy_yellow": ("#F0C850", 0.35, 0.0), "toy_teal": ("#5FB5AD", 0.35, 0.0),
    "toy_blue": ("#6C9FD4", 0.35, 0.0), "toy_pink": ("#EC9CB0", 0.35, 0.0), "toy_letter": ("#FFF8EC", 0.35, 0.0),
    # jars, mugs, kitchenware
    "jar_glass": ("#E3E7DD", 0.12, 0.0), "lid_red": ("#CF4B3D", 0.35, 0.0), "relish": ("#7DB34A", 0.4, 0.0),
    "pickle": ("#97A84B", 0.4, 0.0), "mustard_jar": ("#E8B531", 0.4, 0.0), "paper": ("#FFF8EC", 0.8, 0.0),
    "mug_red": ("#D46B5B", 0.3, 0.0), "mug_teal": ("#6EB8B0", 0.3, 0.0), "mug_cream": ("#F4ECDC", 0.3, 0.0),
    "pot_red": ("#CF5A48", 0.3, 0.0), "plate": ("#F7F3EA", 0.25, 0.0),
    # team bottles
    "bottle_mustard": ("#F2B705", 0.3, 0.0), "bottle_ketchup": ("#D7261E", 0.28, 0.0),
    "cap_mustard": ("#E3A400", 0.35, 0.0), "cap_ketchup": ("#B81B14", 0.35, 0.0), "label": ("#FFF4DD", 0.55, 0.0),
    # dog
    "dog": ("#9A552F", 0.6, 0.0), "dog_dark": ("#5E3019", 0.6, 0.0), "dog_nose": ("#241714", 0.3, 0.0),
    "dog_bed": ("#C45B4F", 0.8, 0.0), "dog_cushion": ("#EFE0C4", 0.85, 0.0), "collar": ("#3F93A3", 0.4, 0.0),
    # food
    "frank": ("#D36A4F", 0.35, 0.0), "frank_grill": ("#7E3420", 0.5, 0.0), "bun": ("#EBC488", 0.8, 0.0),
    "bun_crust": ("#C98B4A", 0.7, 0.0), "onion": ("#E9D7A8", 0.6, 0.0), "tomato": ("#D9533F", 0.4, 0.0),
    # wall props
    "neon_board": ("#3B4E5A", 0.6, 0.0), "chalk": ("#3A4944", 0.9, 0.0), "clock_bun": ("#E2B06A", 0.5, 0.0),
    "clock_frank": ("#C9604A", 0.4, 0.0), "clock_face": ("#FBF6EA", 0.4, 0.0), "placard": ("#F4ECD8", 0.6, 0.0),
    "placard_red": ("#C9473B", 0.5, 0.0), "leaf": ("#77A766", 0.6, 0.0), "terracotta": ("#C9744F", 0.7, 0.0),
    # glow (emissive at runtime)
    "glow_heat": ("#FF7A35", 0.5, 0.0), "glow_bulb": ("#FFD58C", 0.5, 0.0), "glow_neon": ("#FF6650", 0.5, 0.0),
    "glow_sign": ("#FFE08A", 0.5, 0.0), "glow_teal": ("#7FF0E0", 0.5, 0.0),
    # glass
    "glass": ("#DDEFF2", 0.05, 0.0),
    # outside diorama
    "sky": ("#FFFFFF", 1.0, 0.0), "sand": ("#E4BD86", 0.9, 0.0), "sand_dark": ("#D2A06D", 0.9, 0.0),
    "mesa": ("#C87B54", 0.9, 0.0), "mesa_dark": ("#A65F46", 0.9, 0.0), "mesa_light": ("#DB9A6C", 0.9, 0.0),
    "road": ("#77706A", 0.9, 0.0), "road_line": ("#F2CB55", 0.8, 0.0), "cactus": ("#6E9D5B", 0.7, 0.0),
    "stand_wall": ("#F5EEDF", 0.7, 0.0), "stand_red": ("#D9473B", 0.6, 0.0), "sign_board": ("#2F6079", 0.6, 0.0),
    "pole": ("#9AA0A6", 0.4, 0.0),
    "white": ("#FFFFFF", 0.5, 0.0),
}

PAL = None
MATS = {}
PARTS = []      # (obj, mat_class, region)


def palette():
    global PAL
    if PAL is None:
        PAL = B.Palette("kitchen", cells=16, cell_px=4)
        for name, (hx, rough, metal) in SWATCHES.items():
            PAL.swatch(name, hx, rough, metal)
    return PAL


def materials():
    if MATS:
        return MATS
    pal = palette()
    for cls in ("baked", "lit", "glow", "glass"):
        MATS[cls] = B.palette_material(pal, cls)
    # glow: emission = palette * Col (design renders); the runtime replaces it by name anyway
    glow = MATS["glow"]
    nt = glow.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    mix = [n for n in nt.nodes if n.type == "MIX"][0]
    nt.links.new(mix.outputs[2], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 4.0
    glass = MATS["glass"]
    gb = glass.node_tree.nodes.get("Principled BSDF")
    gb.inputs["Alpha"].default_value = 0.18
    try:
        glass.surface_render_method = "BLENDED"
    except Exception:
        pass
    return MATS


def _reset():
    global PAL
    PAL = None
    MATS.clear()
    PARTS.clear()


B.RESET_HOOKS.append(_reset)

# ----------------------------------------------------------------------------------------------
# Registry
# ----------------------------------------------------------------------------------------------


def paint_faces(obj, fn):
    """fn(center, normal) -> swatch name, evaluated per face."""
    pal = palette()
    uvl = B.ensure_uv(obj)
    me = obj.data
    cache = {}
    for p in me.polygons:
        name = fn(p.center, p.normal)
        if name not in cache:
            cache[name] = pal.uv(name)
        uv = cache[name]
        for li in p.loop_indices:
            uvl.data[li].uv = uv


def add(obj, mat="baked", region="near", swatch="white", tint=None, faces=None, register=True):
    """Assign material + swatch (or per-face swatch fn) + Col tint and register for joining."""
    mats = materials()
    me = obj.data
    me.materials.clear()
    me.materials.append(mats[mat])
    if faces is not None:
        paint_faces(obj, faces)
    else:
        B.set_swatch(obj, palette(), swatch)
    if callable(tint) or tint is None:
        B.set_color(obj, tint)
    else:
        c = tuple(tint)
        B.set_color(obj, lambda co, n: c)
    obj["kmat"] = mat
    if register:
        PARTS.append((obj, mat, region))
    return obj


def vary(amount=0.05, scale=0.6, seed=0, base=(1.0, 1.0, 1.0)):
    """Tint: gentle low-frequency value variation so large surfaces aren't flat."""
    off = Vector((seed * 3.1, seed * 1.7, seed * 2.3))

    def fn(co, n):
        v = 1.0 + amount * noise.noise(co * scale + off)
        return (base[0] * v, base[1] * v, base[2] * v)
    return fn


# ----------------------------------------------------------------------------------------------
# Geometry
# ----------------------------------------------------------------------------------------------


def _to_obj(name, bm):
    bm.normal_update()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in me.polygons:
        p.use_smooth = True
    return obj


def _bisect_at(bm, axis, coords):
    for c in coords:
        co = Vector((0, 0, 0))
        co[axis] = c
        no = Vector((0, 0, 0))
        no[axis] = 1.0
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=co, plane_no=no)


def rbox(name, size, center=(0, 0, 0), r=0.1, seg=2, step=None, steps=None, cuts=None, profile=0.5,
         keep_bottom=True, keep_top=True):
    """Rounded box. step: target grid spacing on the flat faces (for smooth baked gradients).
    steps: per-axis (sx, sy, sz) spacing overriding step. cuts: per-axis lists of WORLD coordinates
    to bisect at (for seams/checks). keep_bottom/keep_top=False drop the -Z/+Z flat face."""
    sx, sy, sz = size
    c = Vector(center)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * sx, v.co.y * sy, v.co.z * sz))
    rr = min(r, 0.49 * min(size))
    if rr > 1e-4:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=rr, segments=seg, profile=profile, affect="EDGES",
                        clamp_overlap=True)
    bmesh.ops.translate(bm, verts=bm.verts, vec=c)
    st = steps or (step, step, step)
    for ax in range(3):
        lo, hi = c[ax] - size[ax] / 2 + rr, c[ax] + size[ax] / 2 - rr
        coords = []
        if cuts and cuts[ax]:
            coords = [x for x in cuts[ax] if lo + 0.02 < x < hi - 0.02]
        elif st[ax] and size[ax] > st[ax] * 1.5:
            n = max(1, int(round((hi - lo) / st[ax])))
            coords = [lo + (hi - lo) * i / n for i in range(1, n)]
        _bisect_at(bm, ax, coords)
    drop = []
    if not keep_bottom:
        drop += [f for f in bm.faces if f.normal.z < -0.99 and all(v.co.z < c.z - sz / 2 + 1e-4 for v in f.verts)]
    if not keep_top:
        drop += [f for f in bm.faces if f.normal.z > 0.99 and all(v.co.z > c.z + sz / 2 - 1e-4 for v in f.verts)]
    if drop:
        bmesh.ops.delete(bm, geom=drop, context="FACES")
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    return _to_obj(name, bm)


def rcyl_profile(radius, h, r=0.1, steps=3, z0=0.0, top=True, bottom=True):
    """Lathe profile of a cylinder with rounded rims, standing on z0."""
    rr = min(r, radius * 0.95, h * 0.49)
    prof = []
    if bottom:
        prof.append((0.0, z0))
        for i in range(steps + 1):
            a = -math.pi / 2 + (math.pi / 2) * i / steps
            prof.append((radius - rr + rr * math.cos(a), z0 + rr + rr * math.sin(a)))
    else:
        prof.append((radius, z0))
    if top:
        for i in range(steps + 1):
            a = (math.pi / 2) * i / steps
            prof.append((radius - rr + rr * math.cos(a), z0 + h - rr + rr * math.sin(a)))
        prof.append((0.0, z0 + h))
    else:
        prof.append((radius, z0 + h))
    return prof


def rcyl(name, radius, h, center=(0, 0, 0), r=0.1, seg=24, steps=3, axis="Z", rings=0, top=True, bottom=True):
    """Rounded cylinder; center = base center for axis Z. axis 'X'/'Y' lays it down (center = middle)."""
    prof = rcyl_profile(radius, h, r, steps, 0.0, top, bottom)
    if rings:
        # extra rings along the straight side for gradients
        a = [p for p in prof if p[1] <= r + 1e-6]
        b = [p for p in prof if p[1] >= h - r - 1e-6]
        mid = [(radius, r + (h - 2 * r) * i / (rings + 1)) for i in range(1, rings + 1)]
        prof = a + mid + b
    obj = S.lathe(name, prof, segments=seg, cap_bottom=False, cap_top=False)
    if axis == "X":
        S.transform(obj, (0, 0, 0), (0, 90, 0))
        S.transform(obj, (-h / 2, 0, 0))
        S.transform(obj, center)
    elif axis == "Y":
        S.transform(obj, (0, 0, 0), (-90, 0, 0))
        S.transform(obj, (0, -h / 2, 0))
        S.transform(obj, center)
    else:
        S.transform(obj, center)
    return obj


def lathe_at(name, profile, center=(0, 0, 0), seg=24, scale=(1, 1, 1)):
    obj = S.lathe(name, profile, segments=seg, cap_bottom=False, cap_top=False)
    S.transform(obj, center, (0, 0, 0), scale)
    return obj


def sphere(name, radii, center=(0, 0, 0), seg=16, rings=8):
    return S.ellipsoid(name, radii, center=center, segments=seg, rings=rings)


def grid_lines(lo, hi, spacing_fn, extra=()):
    """Monotone list of coordinates from lo to hi; spacing_fn(c) gives the local spacing."""
    pts = [lo]
    c = lo
    while c < hi - 1e-6:
        c = min(hi, c + spacing_fn(c))
        pts.append(c)
    pts = sorted(set([round(p, 4) for p in pts + [e for e in extra if lo <= e <= hi]]))
    # drop near-duplicates
    out = [pts[0]]
    for p in pts[1:]:
        if p - out[-1] > 0.08:
            out.append(p)
        else:
            out[-1] = p if p in extra else out[-1]
    return out


def grid_plane(name, xs, ys, z=0.0, keep=None, zfn=None):
    """Rectilinear grid in XY at height z (or zfn(x, y)). keep(cx, cy) -> bool drops cells."""
    bm = bmesh.new()
    vs = {}

    def vert(i, j):
        k = (i, j)
        if k not in vs:
            x, y = xs[i], ys[j]
            vs[k] = bm.verts.new((x, y, zfn(x, y) if zfn else z))
        return vs[k]
    for i in range(len(xs) - 1):
        for j in range(len(ys) - 1):
            cx, cy = (xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2
            if keep and not keep(cx, cy):
                continue
            bm.faces.new((vert(i, j), vert(i + 1, j), vert(i + 1, j + 1), vert(i, j + 1)))
    return _to_obj(name, bm)


def wall_plane(name, us, zs, frame, keep=None):
    """Vertical grid: u along the wall, z up. frame(u, z) -> world Vector. keep(cu, cz) drops cells."""
    bm = bmesh.new()
    vs = {}

    def vert(i, j):
        k = (i, j)
        if k not in vs:
            vs[k] = bm.verts.new(frame(us[i], zs[j]))
        return vs[k]
    for i in range(len(us) - 1):
        for j in range(len(zs) - 1):
            cu, cz = (us[i] + us[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2
            if keep and not keep(cu, cz):
                continue
            bm.faces.new((vert(i, j), vert(i + 1, j), vert(i + 1, j + 1), vert(i, j + 1)))
    return _to_obj(name, bm)


def text_mesh(name, body, size=1.0, extrude=0.05, bevel=0.0, res=2, center=(0, 0, 0), rot=(90, 0, 0), spacing=1.0):
    """Extruded text converted to a mesh. Default rot stands it up facing -Y."""
    cu = bpy.data.curves.new(name + "_crv", "FONT")
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.bevel_depth = bevel
    cu.bevel_resolution = 1
    cu.resolution_u = res
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    cu.space_character = spacing
    ob = bpy.data.objects.new(name + "_tmp", cu)
    bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.curves.remove(cu)
    me.name = name
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = False
    S.transform(obj, center, rot)
    return obj


def place(objs, loc=(0, 0, 0), rotz=0.0):
    """Bake a rotation about Z then a translation into each object's mesh."""
    for o in objs:
        S.transform(o, loc, (0, 0, rotz))
    return objs


def tube(name, pts, radius, segments=10, caps=True, radius_fn=None):
    return S.tube(name, [Vector(p) for p in pts], radius, segments=segments, caps=caps, radius_fn=radius_fn)


def rng(seed):
    return random.Random(seed)


def tri_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)
