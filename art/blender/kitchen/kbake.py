"""kbake: lighting rig for design renders + the Cycles vertex-light bake into Col.

kitchen_baked:  Col = tint * L * 0.5 (clamped to 1), L = baked diffuse light (direct sun + sky + bounce,
                which includes AO). The runtime shows palette * Col * 2 unlit.
kitchen_lit:    Col = tint; FLOAT point attribute _AO baked with bclib.bake_ao.
"""
from __future__ import annotations

import bpy

import bclib as B
import kcommon as K
import preview as PV

RIG = PV.RIG
LIGHTS = []


def setup_lighting(sun_strength=3.4, world_strength=0.85, samples=24):
    scene = B.use_cycles(samples=samples)
    scene.cycles.use_denoising = True
    try:
        scene.view_settings.view_transform = "Khronos PBR Neutral"
    except TypeError:
        scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    world = scene.world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (*B.hex_to_linear(RIG["blender"]["worldColor"]), 1.0)
    bg.inputs["Strength"].default_value = world_strength
    key = RIG["key"]
    d = PV._light_dir(key["azimuthDeg"], key["elevationDeg"])
    sun = PV._sun("kitchen_key", d, sun_strength, RIG["blender"]["sunAngleDeg"], B.hex_to_linear(key["color"]))
    LIGHTS.append(sun)
    # a soft warm "window bounce" fill so the shadow side of the room is not dead (no shadows)
    rim = RIG["rim"]
    d2 = PV._light_dir(rim["azimuthDeg"], rim["elevationDeg"])
    fill = PV._sun("kitchen_rim", d2, 0.5, 30.0, B.hex_to_linear(rim["color"]))
    try:
        fill.data.use_shadow = False
    except Exception:
        pass
    LIGHTS.append(fill)
    return scene


def _vertex_average(me, attr):
    n = len(me.vertices)
    acc = [[0.0, 0.0, 0.0] for _ in range(n)]
    cnt = [0] * n
    for li, loop in enumerate(me.loops):
        c = attr.data[li].color
        a = acc[loop.vertex_index]
        a[0] += c[0]
        a[1] += c[1]
        a[2] += c[2]
        cnt[loop.vertex_index] += 1
    return [(a[0] / k, a[1] / k, a[2] / k) if k else (1.0, 1.0, 1.0) for a, k in zip(acc, cnt)]


def _smooth(me, vals, iters=1, w=0.5):
    nbr = [[] for _ in range(len(me.vertices))]
    for e in me.edges:
        a, b = e.vertices
        nbr[a].append(b)
        nbr[b].append(a)
    for _ in range(iters):
        out = []
        for i, v in enumerate(vals):
            nb = nbr[i]
            if not nb:
                out.append(v)
                continue
            m = [sum(vals[j][c] for j in nb) / len(nb) for c in range(3)]
            out.append(tuple(v[c] * (1 - w) + m[c] * w for c in range(3)))
        vals = out
    return vals


def bake_light(objs, samples=256, smooth_iters=1, ring_objs=(), exposure=1.0):
    """Bake DIFFUSE direct+indirect light to vertex colors and fold it into Col."""
    scene = bpy.context.scene
    scene.cycles.samples = samples
    scene.render.bake.target = "VERTEX_COLORS"
    scene.render.bake.use_pass_direct = True
    scene.render.bake.use_pass_indirect = True
    scene.render.bake.use_pass_color = False
    # metals have no diffuse response; bake them as plain diffuse so chrome reads as light grey
    for m in {o.data.materials[0] for o in objs}:
        b = m.node_tree.nodes.get("Principled BSDF")
        for l in list(b.inputs["Metallic"].links):
            m.node_tree.links.remove(l)
        b.inputs["Metallic"].default_value = 0.0
    for o in objs:
        me = o.data
        old = me.color_attributes.get("__light")
        if old:
            me.color_attributes.remove(old)
        a = me.color_attributes.new(name="__light", type="FLOAT_COLOR", domain="CORNER")
        me.color_attributes.active_color = a
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    B.log("baking", len(objs), "objects,", sum(len(o.data.vertices) for o in objs), "verts @", samples, "spp")
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, target="VERTEX_COLORS")
    stats = {}
    for o in objs:
        me = o.data
        la = me.color_attributes.get("__light")
        lv = _vertex_average(me, la)
        lv = _smooth(me, lv, smooth_iters)
        if o in ring_objs:
            groups = {}
            for v in me.vertices:
                groups.setdefault(round(v.co.x, 3), []).append(v.index)
            for idxs in groups.values():
                m = tuple(sum(lv[i][c] for i in idxs) / len(idxs) for c in range(3))
                for i in idxs:
                    lv[i] = m
        col = me.color_attributes.get("Col")
        lum = []
        for li, loop in enumerate(me.loops):
            t = col.data[li].color
            l = lv[loop.vertex_index]
            col.data[li].color = (min(1.0, t[0] * l[0] * 0.5 * exposure), min(1.0, t[1] * l[1] * 0.5 * exposure),
                                  min(1.0, t[2] * l[2] * 0.5 * exposure), 1.0)
            lum.append((l[0] + l[1] + l[2]) / 3)
        me.color_attributes.remove(me.color_attributes.get("__light"))
        me.color_attributes.active_color = me.color_attributes.get("Col")
        if lum:
            lum.sort()
            stats[o.name] = (lum[len(lum) // 20], lum[len(lum) // 2], lum[-len(lum) // 20 - 1])
            B.log(f"light {o.name}: p5 {stats[o.name][0]:.2f} median {stats[o.name][1]:.2f} p95 {stats[o.name][2]:.2f}")
    return stats


def procedural_vertical(obj, lo=0.62, hi=1.0):
    """Rotation-invariant (about Z) sunny shading for spinning props: Col = tint * L * 0.5."""
    me = obj.data
    col = me.color_attributes.get("Col")
    nm = obj.matrix_world.to_3x3()
    for poly in me.polygons:
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index]
            nz = (nm @ v.normal).normalized().z
            L = lo + (hi - lo) * (0.5 + 0.5 * nz)
            L *= 1.25
            t = col.data[li].color
            col.data[li].color = (min(1.0, t[0] * L * 0.5), min(1.0, t[1] * L * 0.5), min(1.0, t[2] * L * 0.5), 1.0)


def bake_lit_ao(objs, samples=96):
    # a proxy board slab so the table gets the board's contact AO
    slab = K.rbox("tmp_board_slab", (8.0, 8.0, 0.42), (0, 0, -0.21), r=0.04, seg=1)
    B.bake_ao(objs, samples=samples, distance=1.6, floor=0.5)
    bpy.data.objects.remove(slab, do_unlink=True)
