"""Kitchen environment: "the back kitchen of Becky's Famous Franks".

    blender -b --factory-startup --python art/blender/kitchen.py [-- --preview --samples=24 --bake-samples=256 --out=path.glb]

Exports assets/kitchen.glb: one root "kitchen" with
  kitchen_static_baked_<region>   unlit, lighting baked into Col (Col = tint * light * 0.5)
  kitchen_static_lit              the board table top (live-lit, _AO attribute)
  kitchen_static_glow             heat strip, bulbs, sign letters
  kitchen_static_glass            window pane
  anim_*                          animated props (origin = pivot, extras describe the motion)
  anchor_* / clickable_*          empties for runtime-made elements and click targets
Helper modules live in art/blender/kitchen/.
"""
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "lib"))
sys.path.insert(0, os.path.join(HERE, "kitchen"))

import bpy  # noqa: E402

import bclib as B  # noqa: E402
import kcommon as K  # noqa: E402
import kroom  # noqa: E402
import kfurniture  # noqa: E402
import kprops  # noqa: E402
import koutside  # noqa: E402
import kbake  # noqa: E402
import kpreview  # noqa: E402

OUT = os.path.abspath(os.path.join(HERE, "..", "..", "assets", "kitchen.glb"))
PREV = os.path.abspath(os.path.join(HERE, "..", "previews", "kitchen"))
FAR_R = 15.0


def opts():
    a = B.argv_after_dashes()
    o = dict(debug=False, preview=False, samples=24, bake_samples=256, bake=True, export=True, low=True, tag="")
    for x in a:
        if x == "--preview":
            o["preview"] = True
        elif x == "--no-bake":
            o["bake"] = False
        elif x == "--no-export":
            o["export"] = False
        elif x == "--debug":
            o["debug"] = True
        elif x == "--no-low":
            o["low"] = False
        elif x.startswith("--samples="):
            o["samples"] = int(x.split("=")[1])
        elif x.startswith("--bake-samples="):
            o["bake_samples"] = int(x.split("=")[1])
        elif x.startswith("--tag="):
            o["tag"] = x.split("=")[1]
        elif x.startswith("--out="):
            o["out"] = os.path.abspath(x.split("=", 1)[1])
    return o


def build():
    kroom.build()
    kfurniture.build()
    kprops.build()
    koutside.build()


def finalize():
    """Join registered parts per (material, region); build anim nodes, empties and the root."""
    groups = {}
    for obj, mat, region in K.PARTS:
        key = (mat, region if mat == "baked" else mat)
        groups.setdefault(key, []).append(obj)
    statics = []
    procedural = []
    for (mat, region), objs in sorted(groups.items()):
        name = f"kitchen_static_baked_{region}" if mat == "baked" else f"kitchen_static_{mat}"
        o = B.join(objs, name)
        for k in list(o.keys()):
            del o[k]
        statics.append(o)
    anims = []
    for a in kprops.ANIMS:
        o = B.join(a["parts"], a["name"])
        for k in list(o.keys()):
            del o[k]
        piv = a["pivot"]
        o.data.transform(__import__("mathutils").Matrix.Translation(-piv))
        o.location = piv
        for k, v in a["props"].items():
            o[k] = v
        o["_light"] = a["light"]
        anims.append((o, a))
    root = B.make_empty("kitchen", None, (0, 0, 0), {"kitchen_version": 1, "units_per_m": 13.333, "extras_axes": "blender_z_up"}, size=1.0)
    empties = []
    for (name, loc, rot, props) in kfurniture.ANCHORS + kprops.EMPTIES:
        e = B.make_empty(name, None, loc, props, size=0.4)
        e.rotation_euler = tuple(math.radians(r) for r in rot)
        empties.append(e)
    bpy.context.view_layer.update()
    for o in statics + [a for a, _ in anims] + empties:
        B.parent_keep(o, root)
    return root, statics, anims, empties


def stats(statics, anims):
    total = 0
    far = 0
    rows = []
    for o in statics + [a for a, _ in anims]:
        me = o.data
        mw = o.matrix_world
        t = 0
        f = 0
        for p in me.polygons:
            n = len(p.vertices) - 2
            c = mw @ p.center
            t += n
            if math.hypot(c.x, c.y) > FAR_R:
                f += n
        total += t
        far += f
        rows.append((o.name, t, f, len(me.vertices)))
    for r in rows:
        B.log(f"  {r[0]:36s} tris {r[1]:7d}  far {r[2]:7d}  verts {r[3]:7d}")
    draws = len(statics) + len(anims)
    B.log(f"TOTAL tris {total}  far {far} ({100.0 * far / max(1, total):.1f}%)  draw calls {draws}")
    return rows, total, far, draws


def main():
    t0 = time.time()
    o = opts()
    B.reset_scene()
    K.materials()
    build()
    root, statics, anims, empties = finalize()
    B.log(f"built in {time.time() - t0:.1f}s")
    rows, total, far, draws = stats(statics, anims)
    kbake.setup_lighting(samples=o["samples"])
    # the backdrop (sky + ceiling) keeps its procedural Col and must not block sun/sky; glass lets light in
    for s in statics:
        if s.data.materials[0].name == "kitchen_glass" or s.name.endswith("_backdrop"):
            s.visible_shadow = False
            s.visible_diffuse = False
    tag = o["tag"]
    if o["preview"]:
        os.makedirs(PREV, exist_ok=True)
        kpreview.add_proxies()
        kpreview.render_sheet(kpreview.GAME_VIEWS, os.path.join(PREV, f"design{tag}.png"), samples=o["samples"])
        if o["low"] and not o["bake"]:
            kpreview.render_sheet(kpreview.LOW_VIEWS, os.path.join(PREV, f"design_low{tag}.png"), samples=o["samples"])
    if o["bake"]:
        t1 = time.time()
        kpreview.set_proxies_hidden(True)
        bake_objs = [s for s in statics if s.data.materials[0].name == "kitchen_baked" and not s.name.endswith("_backdrop")]
        ring = []
        for a, spec in anims:
            if spec["light"] in ("bake", "ring"):
                bake_objs.append(a)
                if spec["light"] == "ring":
                    ring.append(a)
            a.location = a.location + spec["bake_offset"]
        kbake.bake_light(bake_objs, samples=o["bake_samples"], ring_objs=ring)
        for a, spec in anims:
            a.location = a.location - spec["bake_offset"]
            if spec["light"] == "vertical":
                kbake.procedural_vertical(a)
        lit = [s for s in statics if s.data.materials[0].name == "kitchen_lit"]
        kbake.bake_lit_ao(lit, samples=96)
        kpreview.set_proxies_hidden(False)
        B.log(f"bake done in {time.time() - t1:.1f}s")
    for ob in statics + [a for a, _ in anims]:
        me = ob.data
        for nm in [c.name for c in me.color_attributes if c.name != "Col"]:
            me.color_attributes.remove(me.color_attributes[nm])
        if "_light" in ob.keys():
            del ob["_light"]
    if o["export"]:
        bpy.ops.object.select_all(action="DESELECT")
        for ob in [root] + statics + [a for a, _ in anims] + empties:
            ob.select_set(True)
        # meshopt's exponential filter defaults to a 12-bit mantissa with a shared exponent per vector,
        # which snaps far geometry (64-128 units out) to a 1/16-unit grid. 16 bits keeps it precise.
        try:
            import io_scene_gltf2.io.exp.meshopt as _meshopt
            _meshopt.EXP_FILTER_BITS = 16
        except Exception as e:  # exporter layout changed: keep exporting at the default precision
            print("[kitchen] could not raise meshopt EXP_FILTER_BITS:", e)
        B.export_glb(o.get("out") or OUT, {"export_meshopt_compression_enable": True, "use_selection": True})
    if o["preview"] and o["bake"]:
        kpreview.baked_look_materials()
        kpreview.render_sheet(kpreview.GAME_VIEWS, os.path.join(PREV, f"baked{tag}.png"), samples=o["samples"])
        if o["low"]:
            kpreview.render_sheet(kpreview.LOW_VIEWS, os.path.join(PREV, f"baked_low{tag}.png"), samples=o["samples"])
        if o["debug"]:
            kpreview.render_sheet(kpreview.DEBUG_VIEWS, os.path.join(PREV, f"debug{tag}.png"), samples=o["samples"])
    B.log(f"done in {time.time() - t0:.1f}s")


main()
