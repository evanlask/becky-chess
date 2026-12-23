"""kfurniture: the board table, near-ring furniture (island + stove, gingham side table, dog bench, bun rack,
crates) and the wall counter runs, fridge and shelving.

Middle layer = low free-standing props between the camera ring and the wall runs (footprints at r >= 13.24).
From the default seats only a ~3-unit band above the table's far edge shows, so this layer is what players
see behind the board; the wall runs show up at low orbit elevations.
"""
from __future__ import annotations

import math

from mathutils import Vector, noise

import kcommon as K
from kcommon import COUNTER_Z, FLOOR_Z, ROOM_X, ROOM_Y

S = K.S
ANCHORS = []   # (name, location, rot_euler_deg, props)

# ----------------------------------------------------------------------------------------------
# Board table (honey wood; the top is kitchen_lit)
# ----------------------------------------------------------------------------------------------
TABLE_X, TABLE_Y, TABLE_T = 8.0, 7.0, 0.9
PLANK = 1.75


def _wood_tint(co, n, seed=0, seams=True, axis="x"):
    along = co.x if axis == "x" else co.y
    across = co.y if axis == "x" else co.x
    pk = math.floor((across + 100.0) / PLANK)
    plank_v = 0.92 + 0.08 * noise.noise(Vector((pk * 3.7, seed, 0.5)))
    g = noise.noise(Vector((along * 0.12, across * 2.2 + pk * 5.0, seed + 0.3)))
    g2 = noise.noise(Vector((along * 0.5, across * 7.0, seed + 1.7)))
    ring = math.sin(across * 9.0 + 3.0 * noise.noise(Vector((along * 0.15, across * 0.8, seed + 4.1))))
    v = plank_v * (0.93 + 0.05 * g + 0.03 * g2 + 0.035 * ring)
    if seams:
        d = abs(((across + 100.0) % PLANK))
        d = min(d, PLANK - d)
        if d < 0.06 and abs(n.z) > 0.5:
            v *= 0.72
    return (v, v * 0.985, v * 0.97)




# ----------------------------------------------------------------------------------------------
# Cabinet runs (local frame: u along +x, front face at y=0 facing -y, back toward +y)
# ----------------------------------------------------------------------------------------------

DENSE = [True]


def _knob(hx, z, y=-0.22):
    """a turned mushroom knob (a 12-step lathe, domed; the 8-sided pucks read faceted)."""
    k = K.lathe_at("cab_knob", [(0.1, -0.03), (0.09, 0.11), (0.2, 0.18), (0.225, 0.25), (0.16, 0.35), (0.0, 0.385)],
                   (0, 0, 0), seg=16)   # 16 steps + a rounder cap
    S.transform(k, (0, 0, 0), (90, 0, 0))
    S.transform(k, (hx, y, z))
    return k


def _bar(a, b, fixed, along="x", y0=-0.2, y1=-0.43, rad=0.075, name="cab_pull"):
    """a round bar pull on two posts (they were flat 4-sided slabs). along x (drawers) or z (tall doors)."""
    def P(t, yy):
        return (t, yy, fixed) if along == "x" else (fixed, yy, t)
    pts = [P(a, y0), P(a, y1), P(b, y1), P(b, y0)]
    return K.tube(name, pts, rad, segments=8, caps=False)   # 8 sides (6 read hexagonal)



def _rrect(cx, cy, hw, hh, rc, n=5):
    """Rounded-rectangle loop (CCW from above), corner radius rc, n segments per corner."""
    rc = min(rc, hw - 1e-3, hh - 1e-3)
    pts = []
    for qi, (sx, sy, a0) in enumerate(((1, 1, 0.0), (-1, 1, 90.0), (-1, -1, 180.0), (1, -1, 270.0))):
        ox, oy = cx + sx * (hw - rc), cy + sy * (hh - rc)
        for k in range(n + 1):
            a = math.radians(a0 + 90.0 * k / n)
            pts.append((ox + rc * math.cos(a), oy + rc * math.sin(a)))
    return pts


def _tub_sweep(name, cx, cy, hw, hh, r0, prof, n=5, fill=False):
    """sweep a (d, z) profile round a rounded rectangle (half extents hw, hh, corner radius r0;
    d = outward offset, the corner radius follows it with a 0.12 floor). Faces wind so the profile's
    upper/inner side is the front. fill: close the last loop with a fan to its centre."""
    import bmesh
    bm = bmesh.new()
    loops = []
    for d, z in prof:
        loops.append([bm.verts.new((x, y, z)) for x, y in _rrect(cx, cy, hw + d, hh + d, max(0.12, r0 + d), n)])
    m = len(loops[0])
    for a, b in zip(loops, loops[1:]):
        for i in range(m):
            j = (i + 1) % m
            bm.faces.new((a[i], a[j], b[j], b[i]))
    if fill:
        c = bm.verts.new((cx, cy, prof[-1][1]))
        last = loops[-1]
        for i in range(m):
            bm.faces.new((last[i], last[(i + 1) % m], c))
    bm.normal_update()
    # orient: the sweep's top-most face (or the fill) must face up
    bm.faces.ensure_lookup_table()
    probe = bm.faces[-1] if fill else max(bm.faces, key=lambda f: f.calc_center_median().z)
    if probe.normal.z < 0:
        for f in bm.faces:
            f.normal_flip()
    return K._to_obj(name, bm)


def _door(parts, u0, w, z0, z1, sw, handle="knob", side=1):
    d = K.rbox("cab_door", (w - 0.35, 0.28, z1 - z0 - 0.35), (u0 + w / 2, -0.1, (z0 + z1) / 2), r=0.14, seg=2,
               step=1.2 if DENSE[0] else None)
    parts.append((d, sw, K.vary(0.03, 0.5, 11)))
    # a raised, bevelled centre field (the doors were flat slabs); front 0.08 proud of the door
    pw, ph = w - 0.35 - 1.1, z1 - z0 - 0.35 - 1.1
    if pw > 0.6 and ph > 1.2:
        p = K.rbox("cab_panel", (pw, 0.12, ph), (u0 + w / 2, -0.26, (z0 + z1) / 2), r=0.05, seg=1)
        parts.append((p, sw, lambda co, n: (1.0 + 0.07 * max(0.0, n.z) - 0.04 * max(0.0, -n.z),) * 3))
    if handle == "knob":
        hx = u0 + (w - 0.45 if side > 0 else 0.45)      # on the stile, clear of the raised field
        parts.append((_knob(hx, z1 - 1.2), "chrome", None))
    else:
        bx = u0 + (w - 0.8 if side > 0 else 0.8)
        parts.append((_bar(z1 - 2.4, z1 - 0.8, bx, "z", y0=-0.28, y1=-0.5, rad=0.09, name="cab_bar"), "chrome", None))


def _drawer(parts, u0, w, z0, z1, sw):
    # one bevel segment on the drawer fronts (the saved triangles pay for the sink tub and the smoother knobs;
    # the 0.14 round reads the same with smooth normals)
    d = K.rbox("cab_drawer", (w - 0.35, 0.28, z1 - z0 - 0.3), (u0 + w / 2, -0.1, (z0 + z1) / 2), r=0.14, seg=1,
               step=1.2 if DENSE[0] else None)
    parts.append((d, sw, K.vary(0.03, 0.5, 13)))
    L = min(1.8, w * 0.4)
    parts.append((_bar(u0 + w / 2 - L / 2, u0 + w / 2 + L / 2, (z0 + z1) / 2 + 0.25), "chrome", None))


def cabinet_run(sections, depth, region, loc, rotz, top_z=COUNTER_Z, top_sw="wood_light", height_tall=12.0, dense=True,
                end_trim=0.0):
    """sections: [(kind, width, swatch)], kinds: cab, cab2, drawers, sink, stove, blank, tall, gap.
    blank = open knee space under the counter top; gap = a bay with no counter, carcass or toe kick (the
    dog bench parks in gaps).
    dense=False (far wall runs) skips the extra grid cuts that only matter for close-up baked gradients.
    end_trim shortens the counter top at the run's far end (where it butts into a corner run's top)."""
    DENSE[0] = dense
    parts = []
    toe_h = 0.9
    top_t = 0.55
    body_z0 = FLOOR_Z + toe_h
    body_z1 = top_z - top_t
    L = sum(w for _, w, _ in sections)
    # toe kick under every span between gaps
    spans, u, a = [], 0.0, None
    for kind, w, _sw in sections:
        if kind == "gap":
            if a is not None:
                spans.append((a, u))
            a = None
        elif a is None:
            a = u
        u += w
    if a is not None:
        spans.append((a, u))
    for (a, b) in spans:
        e0 = 0.1 if a == 0 else 0.0
        e1 = 0.1 if b == L else 0.0
        parts.append((K.rbox("toe", (b - a - e0 - e1, depth - 0.8, toe_h + 0.1), ((a + b) / 2 + (e0 - e1) / 2, depth / 2 + 0.4, FLOOR_Z + toe_h / 2),
                             r=0.05, seg=1), "toekick", None))
    u = 0.0
    run_start = None
    tops = []
    holes = []     # sink cut-outs in the counter top (u0, u1, v0, v1), local frame
    for kind, w, sw in sections:
        if kind in ("stove", "tall", "gap"):
            if run_start is not None:
                tops.append((run_start, u))
                run_start = None
        elif run_start is None:
            run_start = u
        if kind == "stove":
            import kstove  # the stove lives in its own module
            kstove.stove(parts, u, w, depth, top_z, body_z0)
        elif kind == "tall":
            zt = FLOOR_Z + height_tall
            parts.append((K.rbox("tall_body", (w - 0.06, depth, zt - body_z0), (u + w / 2, depth / 2, (zt + body_z0) / 2),
                                 r=0.25, seg=1), "cab_cream", K.vary(0.03, 0.5, 21)))
            _door(parts, u, w, body_z0, body_z0 + (zt - body_z0) * 0.55, sw, "bar", 1)
            _door(parts, u, w, body_z0 + (zt - body_z0) * 0.55, zt, sw, "bar", 1)
        elif kind not in ("blank", "gap"):
            parts.append((K.rbox("carcass", (w - 0.06, depth, body_z1 - body_z0), (u + w / 2, depth / 2, (body_z0 + body_z1) / 2),
                                 r=0.15, seg=1), "cab_cream", K.vary(0.03, 0.5, 23)))
            if kind == "drawers":
                n = 3
                hz = (body_z1 - body_z0) / n
                for i in range(n):
                    _drawer(parts, u, w, body_z0 + i * hz, body_z0 + (i + 1) * hz, sw)
            elif kind in ("cab", "sink"):
                _drawer(parts, u, w, body_z1 - 2.0, body_z1, sw)
                if w > 4.6:
                    _door(parts, u, w / 2, body_z0, body_z1 - 2.0, sw, "knob", 1)
                    _door(parts, u + w / 2, w / 2, body_z0, body_z1 - 2.0, sw, "knob", -1)
                else:
                    _door(parts, u, w, body_z0, body_z1 - 2.0, sw, "knob", 1)
            if kind == "sink":
                # a real basin. The counter top gets a hole (below), and a cream enamel tub drops into it.
                # the tub was a box with square corners (and the hole's corners showed past its rounded
                # ones). Now a rounded-corner enamel tub (r 0.3) with a half-round rolled bead that overhangs the
                # rectangular hole by 0.2 (> 0.3 * (sqrt 2 - 1) + 0.05 at the corners), drafted walls, a coved
                # floor and a chrome drain ring with a dark throat. The hole's back edge sits 0.1 further forward
                # so the bead clears the faucet base and taps.
                hu0, hu1, hv0, hv1 = u + 0.9, u + w - 0.9, 0.6, depth - 2.5   # in front of the window sill's nose (x 22.3)
                holes.append((hu0, hu1, hv0, hv1))
                hz0 = body_z1 + 0.03                   # basin floor, just over the carcass top
                cu, cv = (hu0 + hu1) / 2, (hv0 + hv1) / 2
                hw, hh, T, Bz = (hu1 - hu0) / 2, (hv1 - hv0) / 2, top_z, hz0
                rim = _tub_sweep("sink_rim", cu, cv, hw, hh, 0.3,
                                 [(0.2, T - 0.03), (0.23, T + 0.05), (0.2, T + 0.14), (0.12, T + 0.19), (0.03, T + 0.16),
                                  (-0.02, T + 0.08), (-0.03, T - 0.05)])
                parts.append((rim, "enamel", lambda co, n: (1.12 + 0.12 * max(0.0, n.z),) * 3))
                tub = _tub_sweep("sink_basin", cu, cv, hw, hh, 0.3,
                                 [(-0.03, T - 0.05), (-0.09, Bz + 0.3), (-0.14, Bz + 0.1), (-0.22, Bz + 0.02),
                                  (-0.32, Bz), (-0.5, Bz - 0.02)], fill=True)
                # brightened: the tub's inside sits in the bake's shadow
                parts.append((tub, "enamel", lambda co, n, zt=top_z, zb=hz0: (1.45 + 0.45 * max(0.0, min(1.0, (co.z - zb) / (zt - zb))),) * 3))
                du = cu - 0.95                         # off-centre: right under the spout it hid behind the faucet
                drain = S.torus("sink_drain", 0.2, 0.045, seg_u=20, seg_v=5)
                S.transform(drain, (du, cv, hz0 - 0.005))
                parts.append((drain, "chrome", (0.9, 0.9, 0.9)))
                hole = K.rcyl("sink_drain_hole", 0.17, 0.02, (du, cv, hz0 - 0.012), r=0.0, seg=16, steps=1)
                parts.append((hole, "black_soft", (0.4, 0.4, 0.4)))
                fy = depth - 1.95                      # the faucet stands just in front of the sill nose (it ran through it)
                esc = K.rcyl("faucet_base", 0.28, 0.16, (cu, fy, top_z - 0.02), r=0.07, seg=20, steps=1)
                parts.append((esc, "chrome", None))
                path = S.catmull_rom([(cu, fy, top_z - 0.06), (cu, fy, top_z + 2.2), (cu, fy - 0.15, top_z + 2.85), (cu, fy - 0.65, top_z + 3.05),
                                      (cu, fy - 1.05, top_z + 2.7), (cu, fy - 1.15, top_z + 2.35)], samples=14)
                fau = K.tube("faucet", path, 0.15, segments=12, caps=False)
                parts.append((fau, "chrome", None))
                tip = K.rcyl("faucet_tip", 0.19, 0.22, (cu, fy - 1.15, top_z + 2.18), r=0.06, seg=16, steps=1)
                parts.append((tip, "chrome", None))
                for dx in (-1.0, 1.0):
                    h = K.rcyl("faucet_tap", 0.2, 0.45, (cu + dx, fy, top_z - 0.02), r=0.08, seg=16, steps=1)
                    parts.append((h, "chrome", None))
                    for ang, dz in ((45, 0.0), (-45, 0.035)):     # the two arms' faces sit 0.035 apart (coplanar)
                        arm = K.rbox("faucet_tap_arm", (0.62, 0.13, 0.13), (0, 0, 0), r=0.05, seg=1)
                        S.transform(arm, (0, 0, 0), (0, 0, ang))
                        S.transform(arm, (cu + dx, fy, top_z + 0.45 + dz))
                        parts.append((arm, "chrome", None))
                    cap = K.sphere("faucet_tap_cap", (0.12, 0.12, 0.09), (cu + dx, fy, top_z + 0.58), seg=16, rings=6)
                    parts.append((cap, "toy_red" if dx < 0 else "toy_blue", None))
        u += w
    if run_start is not None:
        tops.append((run_start, u))
    for (a, b) in tops:
        ext0 = 0.15 if a == 0 else 0.0
        ext1 = (0.15 - end_trim) if b == L else 0.0
        hs = [h for h in holes if a < h[0] < b]
        size = (b - a + ext0 + ext1, depth + 0.45, top_t)
        ctr = ((a + b) / 2 + (ext1 - ext0) / 2, depth / 2 - 0.22, top_z - top_t / 2)
        if hs:
            # the sink's hole: cut the slab on the hole's edges (plus the usual grid) and drop the faces inside
            sx_, sy_ = (1.0, 1.0) if dense else (2.0, 2.2)
            gx = [ctr[0] - size[0] / 2 + sx_ * k for k in range(1, int(size[0] / sx_) + 1)]
            gy = [ctr[1] - size[1] / 2 + sy_ * k for k in range(1, int(size[1] / sy_) + 1)]
            cx_ = sorted(set([round(v, 3) for v in gx if all(abs(v - e) > 0.3 for h in hs for e in h[:2])] + [e for h in hs for e in h[:2]]))
            cy_ = sorted(set([round(v, 3) for v in gy if all(abs(v - e) > 0.3 for h in hs for e in h[2:])] + [e for h in hs for e in h[2:]]))
            t = K.rbox("counter_top", size, ctr, r=0.2, seg=2, cuts=(cx_, cy_, None))
            import bmesh
            bm = bmesh.new()
            bm.from_mesh(t.data)
            dead = [f for f in bm.faces if abs(f.normal.z) > 0.9 and any(
                h[0] - 1e-3 < f.calc_center_median().x < h[1] + 1e-3 and h[2] - 1e-3 < f.calc_center_median().y < h[3] + 1e-3 for h in hs)]
            bmesh.ops.delete(bm, geom=dead, context="FACES")
            bm.to_mesh(t.data)
            bm.free()
            t.data.update()
        else:
            t = K.rbox("counter_top", size, ctr, r=0.2, seg=2, steps=(1.0, 1.0, None) if dense else (2.0, 2.2, None))
        parts.append((t, top_sw, lambda co, n: _wood_tint(co, n, 9, False)))
    K.place([p for p, _s, _t in parts], loc, rotz)
    for p, sw, tint in parts:
        K.add(p, "baked", region, sw, tint=tint)
    return parts


# ----------------------------------------------------------------------------------------------
# Near ring
# ----------------------------------------------------------------------------------------------
# Layout. The camera ring round the table (r ~ 11.74 from the centre) stays clear with a
# >= 1.5-unit margin: every free-standing footprint below starts at r >= 13.24. The appliances live in the wall
# runs; a middle layer of hero props stands between the ring and the runs, low enough to rise into the seat
# frames behind each back rank (a seat sees ~z -1 at r 13, ~z -2 at r 15). The dependents follow these dicts:
#   ISLAND   the stove block (cab 4.84 | stove 7.6 | drawers 4.8), a stretch of the +Y wall run left of centre as
#            the Mustard seat sees it (stove x -13.66..-6.06, sx0/sw); the neon hangs centred on the wall right of it.
#            the stove is 7.6 wide and placed so its front-right burner, and so the kettle, stay at
#            x -8.19, with whole cabinet modules either side.
#            kprops' stockpot/kettle/crock/shakers, the days-since placard and klights' hero strand read it.
#   GINGHAM  the gingham side table with the B-E-C-K-Y blocks + jars, free-standing in front of the +Y run,
#            front-right of the board from the Mustard seat. top = the cloth top (blocks sit at top + 0.08).
#   GRILL    the roller grill's spot on the -Y run's counter (the pass, under the ticket rail), right of centre
#            from the Ketchup seat; kprops' grill + condiment pumps stand on the counter top.
#   BENCH    the dog's bench (its bed + the dog stand on it), free-standing in the -Y/+X quadrant.
ISLAND = dict(x0=-18.5, x1=-1.26, sx0=-13.66, sw=7.6, y0=ROOM_Y - 4.5, depth=4.5)
GINGHAM = dict(x0=4.95, x1=12.55, y0=12.45, y1=16.0, top=-3.6)   # cloth hem clears the run's doors (16.26)
GRILL = dict(x0=-2.4, x1=3.4, y=-18.4, top=COUNTER_Z)    # roller grill on the pass counter (front face y -16.06); centre 0.5
BENCH = dict(x0=7.05, x1=14.45, y0=-16.1, y1=-11.9, top=-5.0)   # 1.3 lower (read as a low stand, bed inside seat_b)
BOTTLES = {"mustard": (-12.6, -13.6), "ketchup": (14.7, 14.3)}   # r6b: shorter bottles, each whole at its seat's right (mustard beside the table corner so its label clears it; ketchup clear of the gingham hem)
RAIL = (-5.9, 2.5)           # ticket rail over the grill (clear of the clock at x -13.8..-6.6)


def island():
    """The stove block is built by wall_runs() (north run); this adds the backguard's days-since placard."""
    i = ISLAND
    # the days-since placard stands on the stove backguard (runtime draws the text)
    sx = i["sx0"] + i["sw"] / 2
    # Layers step towards the Mustard seat (-Y) from the backguard's front face (yf), each ≥ 0.05 apart so
    # nothing is coplanar (the baked materials are double-sided, so even hidden faces can z-fight):
    #   rim    yf+0.03 … yf-0.05     placard  yf+0.01 … yf-0.11     anchor (decal plane is +0.03 in front) yf-0.11
    yf = i["y0"] + i["depth"] - 0.6
    ANCHORS.append(("anchor_days_sign", (sx, yf - 0.11, COUNTER_Z + 1.1), (0, 0, 0),
                    {"width": 4.6, "height": 1.5}))
    pl = K.rbox("days_placard", (4.9, 0.12, 1.8), (sx, yf - 0.05, COUNTER_Z + 1.1), r=0.08, seg=1)
    K.add(pl, "baked", "north", "placard")
    br = K.rbox("days_placard_rim", (5.2, 0.08, 2.1), (sx, yf - 0.01, COUNTER_Z + 1.1), r=0.08, seg=1)
    K.add(br, "baked", "north", "placard_red")


def _ging(c, n):
    a = abs(n.x) > max(abs(n.y), abs(n.z))
    b = abs(n.y) > max(abs(n.x), abs(n.z))
    if a:
        u, v = c.y, c.z
    elif b:
        u, v = c.x, c.z
    else:
        u, v = c.x, c.y
    p = math.floor(u / 0.6) % 2
    q = math.floor(v / 0.6) % 2
    return "ging_red" if p and q else ("ging_pink" if p or q else "ging_white")


def gingham_table():
    g = GINGHAM
    w, d = g["x1"] - g["x0"], g["y1"] - g["y0"]
    cx, cy = (g["x0"] + g["x1"]) / 2, (g["y0"] + g["y1"]) / 2
    drop = 2.8
    checks = [k * 0.6 for k in range(-40, 40)]
    cloth = K.rbox("gingham_cloth", (w + 0.3, d + 0.3, drop), (cx, cy, g["top"] - drop / 2 + 0.08), r=0.16, seg=2,
                   cuts=(checks, checks, checks), keep_bottom=False)
    # wavy hem
    for v in cloth.data.vertices:
        t = (v.co.z - (g["top"] - drop)) / drop
        if t < 0.5:
            k = (1.0 - t / 0.5)
            v.co.z += 0.12 * k * math.sin(v.co.x * 2.1 + v.co.y * 2.1)
            off = 0.08 * k * (1 + math.sin(v.co.x * 3.0 + v.co.y * 3.0))
            v.co.x += off * (1 if v.co.x > cx else -1) * (abs(v.co.x - cx) > w / 2 - 0.2)
            v.co.y += off * (1 if v.co.y > cy else -1) * (abs(v.co.y - cy) > d / 2 - 0.2)
    cloth.data.update()
    K.add(cloth, "baked", "near", faces=_ging, tint=K.vary(0.03, 0.8, 31))
    for sx in (-1, 1):
        for sy in (-1, 1):
            leg = K.rcyl("gtable_leg", 0.32, g["top"] - drop - FLOOR_Z + 0.2, (cx + sx * (w / 2 - 0.5), cy + sy * (d / 2 - 0.5), FLOOR_Z),
                         r=0.1, seg=10, steps=1, top=False)
            K.add(leg, "baked", "near", "wood_light")


def dog_bench():
    """a solid low platform (a plank-sided wooden box on a dark recessed plinth) instead of four legs and a
    rail, which read as a bar stool from the Ketchup seat. Same footprint and top (kdog reads BENCH)."""
    b = BENCH
    w, d = b["x1"] - b["x0"], b["y1"] - b["y0"]
    cx, cy = (b["x0"] + b["x1"]) / 2, (b["y0"] + b["y1"]) / 2
    top = K.rbox("bench_top", (w, d, 0.6), (cx, cy, b["top"] - 0.3), r=0.22, seg=2, step=1.0)
    K.add(top, "baked", "south", "wood_dark", tint=lambda co, n: _wood_tint(co, n, 51, False))
    pz = FLOOR_Z + 0.7                            # plinth top
    bz0, bz1 = pz - 0.05, b["top"] - 0.55         # box sides: tucked 0.05 under the top and into the plinth

    def planks(co, n):
        v = 0.86 if (abs(n.z) < 0.5 and ((co.z - bz0) % 1.05) < 0.1) else 1.0   # board seams round the sides
        g = _wood_tint(co, n, 53, False, "y" if abs(n.x) > 0.5 else "x")[0]
        return (v * g, v * g * 0.985, v * g * 0.97)
    box = K.rbox("bench_box", (w - 0.5, d - 0.5, bz1 - bz0), (cx, cy, (bz0 + bz1) / 2), r=0.15, seg=2, step=1.0)
    K.add(box, "baked", "south", "wood_dark", tint=planks)
    plinth = K.rbox("bench_plinth", (w - 1.1, d - 1.1, pz - FLOOR_Z + 0.012), (cx, cy, (pz + FLOOR_Z - 0.012) / 2),
                    r=0.08, seg=1)
    K.add(plinth, "baked", "south", "toekick")
    # a cream bone plaque on the face toward the Ketchup seat (+Y)
    fy = b["y1"] - 0.25 + 0.06
    bz = (bz0 + bz1) / 2 + 0.2
    bone = [K.rbox("bench_bone", (1.5, 0.08, 0.42), (cx, fy, bz), r=0.05, seg=1)]
    for dx in (-0.78, 0.78):
        for dz, ry in ((-0.22, 0.1), (0.22, 0.085)):      # different depths: the knobs' overlaps don't share faces
            bone.append(K.sphere("bench_bone", (0.27, ry, 0.27), (cx + dx, fy, bz + dz), seg=10, rings=5))
    for o in bone:
        K.add(o, "baked", "south", "mug_cream")


def bun_rack():
    """Rolling bun rack parked against the +X wall's sink run, south of the window."""
    x0, x1, y0, y1 = 16.4, 19.0, -4.0, 2.6
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    top_z = -1.0
    for sx in (-1, 1):
        for sy in (-1, 1):
            p = K.tube("rack_post", [(cx + sx * (x1 - x0) / 2, cy + sy * (y1 - y0) / 2, FLOOR_Z),
                                     (cx + sx * (x1 - x0) / 2, cy + sy * (y1 - y0) / 2, top_z + 0.4)], 0.14, segments=8)
            K.add(p, "baked", "near", "chrome")
    rnd = K.rng(61)
    for z in (FLOOR_Z + 1.0, FLOOR_Z + 4.8, top_z):
        sh = K.rbox("rack_shelf", (x1 - x0, y1 - y0, 0.16), (cx, cy, z), r=0.06, seg=1)
        K.add(sh, "baked", "near", "steel")
        # bun bags / buns
        yy = y0 + 0.4
        while yy < y1 - 1.2:
            L = rnd.uniform(1.2, 1.8)
            bag = K.rbox("bun_bag", (x1 - x0 - 0.5, L, rnd.uniform(1.1, 1.6)), (cx, yy + L / 2, z + 0.66), r=0.45, seg=2)   # 0.09 lower, onto the rack (they hovered 0.06-0.07)
            S.noise_displace(bag, 0.05, 1.5, seed=int(yy * 10))
            K.add(bag, "baked", "near", "paper" if rnd.random() < 0.6 else "bun", tint=(1.0, 0.98, 0.95))
            yy += L + 0.15


def crates():
    """Produce crates. The cubby stack: two high at the cubby's south end. The grill station's delivery, centred on
    the floor in front of the pass (-Y run), behind the board from the Ketchup seat (a deliberate stepped
    pile instead of one plain box: two crates side by side, one across them, and a small tomato crate turned 15
    degrees on top, so the top rises into seat_b's frame)."""
    rnd = K.rng(71)

    def crate(cx, cy, z0, size, rot, produce, n_prod, region="west"):
        """reads as a slatted produce crate, not a plain block: three slats per side with dark gaps,
        lighter corner posts and a dark open interior on top (vertex tone on cuts at the post edges; the gaps
        are thin dark strips; the hidden bottom face is dropped)."""
        sx, sy, sz = size
        zs = [z0 + sz * k / 3 for k in (1, 2)]
        gap = 0.07
        post = 0.34
        xc_ = [-sx / 2 + post, sx / 2 - post]
        yc_ = [-sy / 2 + post, sy / 2 - post]
        ca, sa = math.cos(math.radians(rot)), math.sin(math.radians(rot))

        def tone(co, n):
            lx = (co.x - cx) * ca + (co.y - cy) * sa
            ly = -(co.x - cx) * sa + (co.y - cy) * ca
            lnx = n.x * ca + n.y * sa
            lny = -n.x * sa + n.y * ca
            z = co.z
            if n.z > 0.5:
                if abs(lx) < sx / 2 - 0.3 and abs(ly) < sy / 2 - 0.3:
                    return (0.42, 0.38, 0.34)          # the open crate's shadowed inside
                return (1.08,) * 3
            if n.z < -0.5:
                return (1.0,) * 3
            side_x = abs(lnx) > abs(lny)           # an end (faces +-x local)
            along = ly if side_x else lx
            half = (sy if side_x else sx) / 2
            if abs(along) > half - post:
                return (1.1, 1.08, 1.04)             # corner post
            return (0.97,) * 3
        objs = [(K.rbox("crate", (sx, sy, sz), (0, 0, z0 + sz / 2), r=0.18, seg=2, cuts=(xc_, yc_, None), keep_bottom=False),
                 "wood_crate", tone)]
        # the gaps between the slats: thin dark strips 0.02 proud of each side, between the corner posts
        for zz in zs:
            for (px, py, w_, d_) in ((0, -sy / 2 - 0.005, sx - 2 * post, 0.05), (0, sy / 2 + 0.005, sx - 2 * post, 0.05),
                                     (-sx / 2 - 0.005, 0, 0.05, sy - 2 * post), (sx / 2 + 0.005, 0, 0.05, sy - 2 * post)):
                objs.append((K.rbox("crate_gap", (w_, d_, 2 * gap), (px, py, zz), r=0.0), "wood_dark", (0.5, 0.47, 0.45)))
        # produce: a packed layer on a grid that fits inside the walls (no two touch by more than a hair; the
        # old random scatter merged into one red ball), plus a couple more on top in the hollows between them
        if produce:
            iw, ih = sx - 0.3, sy - 0.3
            cols = max(1, round(math.sqrt(n_prod * iw / ih)))
            rows = max(1, -(-n_prod // cols))
            cw, chh = iw / cols, ih / rows
            r = 0.5 * min(cw, chh)
            cells = [((i + 0.5) * cw - iw / 2, (j + 0.5) * chh - ih / 2, 0.0) for i in range(cols) for j in range(rows)]
            tops = [(((i + 1) * cw - iw / 2), ((j + 1) * chh - ih / 2), 1.1 * r) for i in range(cols - 1) for j in range(rows - 1)]
            for (px, py, dz) in cells + tops[:2]:
                o = K.sphere("crate_produce", (r * 0.98, r * 0.98, r * 0.88),
                             (px + rnd.uniform(-0.03, 0.03), py + rnd.uniform(-0.03, 0.03), z0 + sz - 0.35 * r + dz),
                             seg=9, rings=5)
                objs.append((o, produce, (rnd.uniform(0.9, 1.08),) * 3))
        K.place([o for o, _s, _t in objs], (cx, cy, 0), rot)
        for o, sw_, tint in objs:
            K.add(o, "baked", region, sw_, tint=tint)

    # cubby stack (unchanged): two crates, tomatoes on top
    # (each crate sits 0.01 into the one below / the floor: the old 0.1 gap floated, a flush face z-fights)
    crate(-19.3 + rnd.uniform(-0.1, 0.1), 5.9, FLOOR_Z - 0.01, (2.9, 3.0, 2.8), 0.0, None, 0)
    crate(-19.3 + rnd.uniform(-0.1, 0.1), 5.9, FLOOR_Z + 2.78, (2.9, 3.0, 2.8), 0.0, "tomato", 6)
    # pass delivery (y strip -16.07 .. -13.17 between the run's doors and the ring)
    y = -14.62
    crate(-0.95, y, FLOOR_Z - 0.01, (3.0, 2.9, 2.8), 0.0, None, 0)
    crate(2.2, y + 0.04, FLOOR_Z - 0.01, (3.0, 2.9, 2.8), 0.0, None, 0)
    crate(0.55, y, FLOOR_Z + 2.78, (3.0, 2.9, 2.8), 0.0, None, 0)
    crate(1.2, y + 0.1, FLOOR_Z + 5.57, (2.2, 1.8, 1.6), 15.0, "tomato", 4)   # a full packed layer
    # buns on the middle crate's open end, tomatoes on the bottom crates' exposed ends
    for (px, py, sw) in ((-0.45, y - 0.65, "bun"), (-0.5, y + 0.55, "bun"),
                         (-1.9, y - 0.4, "tomato"), (-1.85, y + 0.5, "tomato"), (3.05, y + 0.1, "tomato")):
        bun = sw == "bun"
        zt = FLOOR_Z + (5.58 if bun else 2.79)
        o = K.sphere("crate_produce", (0.42 if bun else 0.5, 0.8 if bun else 0.5, 0.45), (px, py, zt - 0.1), seg=9, rings=5)
        K.add(o, "baked", "west", sw)


# ----------------------------------------------------------------------------------------------
# Walls: counter runs, fridge, shelves
# ----------------------------------------------------------------------------------------------
D_WALL = 4.5


def wall_runs():
    # +Y wall (seen past the island from the Mustard side at low elevations)
    # u from x = -ROOM_X; the ISLAND block (drawers | stove | cab) sits at x ISLAND x0..x1
    i = ISLAND
    # whole modules only (no sliver cabinets). Pantry 5.5 | cab 4.84 | stove | drawers 4.8 | cab 5.4 |
    # drawers 4.8 | cab 5.4 | drawers 5.16 to the +X corner. Section edges at x -24, -18.5, -13.66, -6.06, -1.26,
    # 4.14, 8.94, 14.34, 19.5 (klights hangs the +Y festoon over their centres).
    sx1 = i["sx0"] + i["sw"]
    rest = (ROOM_X - D_WALL) - i["x1"]            # 20.76, behind the neon and the gingham table
    north = [("tall", 5.5, "cab_teal"), ("cab", i["sx0"] - i["x0"], "cab_yellow"),
             ("stove", i["sw"], None), ("drawers", i["x1"] - sx1, "cab_teal"),
             ("cab", 5.4, "cab_yellow"), ("drawers", 4.8, "cab_teal"), ("cab", 5.4, "cab_yellow"),
             ("drawers", rest - 15.6, "cab_teal")]
    assert abs(i["x0"] + ROOM_X - 5.5) < 1e-6
    # the +X end stops 0.01 short of the east run's corner top (they overlapped coplanar: z-fighting)
    cabinet_run(north, D_WALL, "north", (-ROOM_X, ROOM_Y - D_WALL, 0), 0.0, dense=False, end_trim=0.605)
    # +X wall: sink run under the window (u runs toward -y)
    east = [("blank", 4.5, None), ("cab", 2.5, "cab_teal"), ("sink", 6.0, "cab_yellow"), ("drawers", 4.5, "cab_teal"),
            ("cab", 6.5, "cab_yellow")]
    cabinet_run(east, D_WALL, "east", (ROOM_X - D_WALL, ROOM_Y, 0), -90.0, dense=False)
    # -Y wall: the pass (u runs toward -x)
    # u from x = +ROOM_X toward -x: corner, cab (steamer), drawers, cab, cab, cab + drawers under the roller grill
    # (GRILL, x -2.4..3.4) and its pumps, drawers, cab up to the fridge. Section edges at x 19.5, 15, 10.5, 5.5, 1.0, -3.7, -8.4,
    # -12.4, -16.5 (klights hangs the -Y festoon over their centres).
    south = [("blank", 4.5, None), ("cab", 4.5, "cab_yellow"), ("drawers", 4.5, "cab_teal"), ("cab", 5.0, "cab_yellow"),
             ("cab", 4.5, "cab_teal"), ("cab", 4.7, "cab_yellow"), ("drawers", 4.7, "cab_teal"), ("drawers", 4.0, "cab_yellow"),
             ("cab", 4.1, "cab_teal")]
    cabinet_run(south, D_WALL, "south", (ROOM_X, -ROOM_Y + D_WALL, 0), 180.0, dense=False)
    fridge()
    shelves_east()
    cubby_west()


def fridge():
    x0, x1 = -23.3, -16.7
    y0, y1 = -ROOM_Y, -ROOM_Y + 5.6
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    zt = FLOOR_Z + 25.0
    body = K.rbox("fridge_body", (x1 - x0, y1 - y0, zt - FLOOR_Z - 0.6), (cx, cy, (zt + FLOOR_Z + 0.6) / 2), r=1.2, seg=3, step=2.5)
    K.add(body, "baked", "south", "fridge", tint=K.vary(0.02, 0.4, 81))
    # a real door split (a dark groove with a chrome trim strip over it), D-handles on posts (they were
    # flat slats), a chrome badge with a red enamel inset, and a few notes under magnets on the lower door
    # seam / trim shortened to the door's flat front + 0.4 of the r 1.2 corner round (their ends stuck out
    # past the rounded corners into the air) and the trim now sits on the door (it hovered 0.02 off it)
    seam = K.rbox("fridge_seam", (x1 - x0 - 1.6, 0.2, 0.24), (cx, y1 - 0.04, FLOOR_Z + 17.0), r=0.08, seg=2)
    K.add(seam, "baked", "south", "steel_dark", tint=(0.6, 0.6, 0.62))
    trim = K.rbox("fridge_trim", (x1 - x0 - 2.2, 0.1, 0.12), (cx, y1 + 0.03, FLOOR_Z + 17.26), r=0.04, seg=1)
    K.add(trim, "baked", "south", "chrome", tint=(1.2, 1.2, 1.2))
    hx = x1 - 1.0
    for z0, z1 in [(FLOOR_Z + 8.6, FLOOR_Z + 12.6), (FLOOR_Z + 18.2, FLOOR_Z + 21.0)]:
        pts = [(hx, y1 - 0.1, z0), (hx, y1 + 0.38, z0), (hx, y1 + 0.55, z0 + 0.2), (hx, y1 + 0.55, z1 - 0.2),
               (hx, y1 + 0.38, z1), (hx, y1 - 0.1, z1)]
        h = K.tube("fridge_handle", pts, 0.15, segments=8, caps=False)
        K.add(h, "baked", "south", "chrome", tint=lambda co, n: (1.1 + 0.25 * max(0.0, n.z) + 0.1 * max(0.0, n.y),) * 3)
    badge = K.rbox("fridge_badge", (2.2, 0.1, 0.7), (cx, y1 + 0.03, FLOOR_Z + 15.6), r=0.06, seg=2)
    K.add(badge, "baked", "south", "chrome", tint=(1.15, 1.15, 1.15))
    inset = K.rbox("fridge_badge_inset", (1.8, 0.06, 0.38), (cx, y1 + 0.08, FLOOR_Z + 15.6), r=0.04, seg=1)
    K.add(inset, "baked", "south", "enamel_red")
    for k, (nx, nz, sw, rot, mag) in enumerate([(-1.3, 12.6, "paper", -6, "toy_red"), (0.2, 13.4, "tile_butter", 4, "toy_teal"),
                                                (-0.6, 10.4, "tile_pink", 9, "toy_yellow")]):
        note = K.rbox("fridge_note", (1.3, 0.04, 1.55), (0, 0, 0), r=0.02, seg=1)
        S.transform(note, (0, 0, 0), (0, rot, 0))
        S.transform(note, (cx + nx, y1 + 0.01, FLOOR_Z + nz))   # flat on the door (k=2 hung 0.07 off it; no two notes overlap)
        K.add(note, "baked", "south", sw)
        m = K.sphere("fridge_magnet", (0.17, 0.09, 0.17), (cx + nx, y1 + 0.1, FLOOR_Z + nz + 0.62), seg=10, rings=4)
        K.add(m, "baked", "south", mag)
    base = K.rbox("fridge_kick", (x1 - x0 - 0.4, y1 - y0 - 0.6, 0.7), (cx, cy, FLOOR_Z + 0.35), r=0.1, seg=1)
    K.add(base, "baked", "south", "steel_dark")


def shelves_east():
    """Open pantry shelves on the +X wall between the sink run and the -Y corner."""
    x0, x1 = ROOM_X - 3.6, ROOM_X
    y0, y1 = -ROOM_Y + D_WALL + 0.3, -3.4
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    rnd = K.rng(91)
    for yy in (y0 + 0.25, y1 - 0.25):
        side = K.rbox("shelf_side", (3.6, 0.5, 18.0), (cx, yy, FLOOR_Z + 9.0), r=0.15, seg=1, step=3.0)
        K.add(side, "baked", "east", "wood_light", tint=lambda co, n: _wood_tint(co, n, 93, False, "y"))
    for k, z in enumerate([FLOOR_Z + 0.4, FLOOR_Z + 4.4, FLOOR_Z + 8.6, FLOOR_Z + 12.8, FLOOR_Z + 17.6]):
        # 0.1 shy of the side panels' fronts and 0.03 inside their outer faces (coplanar faces z-fought)
        sh = K.rbox("shelf_board", (3.5, y1 - y0 - 0.06, 0.4), (cx + 0.05, cy, z), r=0.12, seg=1, steps=(None, 3.0, None))
        K.add(sh, "baked", "east", "wood_light", tint=lambda co, n: _wood_tint(co, n, 95, False, "y"))
        if k >= 4:
            continue
        yy = y0 + 0.8
        while yy < y1 - 1.0:
            kind = rnd.random()
            if kind < 0.5:
                r, h = rnd.uniform(0.55, 0.75), rnd.uniform(1.4, 2.4)
                o = K.rcyl("shelf_can", r, h, (cx - 0.2, yy + r, z + 0.2), r=0.1, seg=8, steps=1)
                K.add(o, "baked", "east", rnd.choice(["toy_red", "mustard_jar", "toy_teal", "label", "tomato"]))
                yy += 2 * r + 0.15
            elif kind < 0.8:
                r, h = rnd.uniform(0.6, 0.85), rnd.uniform(1.6, 2.6)
                o = K.rcyl("shelf_jar", r, h, (cx - 0.2, yy + r, z + 0.2), r=0.3, seg=8, steps=1)
                K.add(o, "baked", "east", rnd.choice(["pickle", "relish", "mustard_jar", "jar_glass"]))
                lid = K.rcyl("shelf_lid", r * 0.92, 0.35, (cx - 0.2, yy + r, z + 0.2 + h - 0.05), r=0.1, seg=8, steps=1)
                K.add(lid, "baked", "east", "lid_red")
                yy += 2 * r + 0.15
            else:
                w = rnd.uniform(1.2, 1.8)
                bh = rnd.uniform(2.0, 3.2)   # stands on the shelf (centred at z + 1.4 it hovered or sank)
                o = K.rbox("shelf_box", (2.4, w, bh), (cx - 0.2, yy + w / 2, z + 0.2 - 0.012 + bh / 2), r=0.12, seg=1)
                K.add(o, "baked", "east", rnd.choice(["cab_cream", "toy_yellow", "toy_blue", "paper"]))
                yy += w + 0.15


def cubby_west():
    """Low bookcase/cubby on the -X wall right of the door, plus a cork board left of it."""
    x0, x1 = -ROOM_X, -ROOM_X + 3.2
    y0, y1 = 5.0, 16.0
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    top_z = FLOOR_Z + 11.0
    # an open bookcase: back panel, two sides, a top, a kick plinth and a middle
    # shelf; every book stands on a shelf plank (sunk 0.012, like settle()), inside the case.
    SW, BT, TT, KH, ST = 0.4, 0.3, 0.45, 0.9, 0.32    # side, back, top thickness; kick height; shelf thickness
    case = K.vary(0.03, 0.5, 101)
    # (back faces 0.02 off the wall, no two case parts share a face plane: coplanar check)
    for yy in (y0 + SW / 2, y1 - SW / 2):
        sd = K.rbox("cubby_body", (x1 - x0 - 0.02, SW, top_z - 0.1 - FLOOR_Z), (cx + 0.01, yy, (top_z - 0.1 + FLOOR_Z) / 2), r=0.12, seg=1)
        K.add(sd, "baked", "west", "cab_yellow", tint=case)
    back = K.rbox("cubby_back", (BT, y1 - y0 - 0.4, top_z - 0.2 - FLOOR_Z - 0.5), (x0 + 0.05 + BT / 2, cy, (top_z - 0.2 + FLOOR_Z + 0.5) / 2), r=0.05, seg=1)
    K.add(back, "baked", "west", "cab_yellow", tint=(0.78, 0.74, 0.7))
    kick = K.rbox("cubby_kick", (x1 - x0 - 0.19, y1 - y0 - 0.2, KH + 0.03), (cx - 0.035, cy, FLOOR_Z - 0.03 + (KH + 0.03) / 2), r=0.08, seg=1)
    K.add(kick, "baked", "west", "cab_yellow", tint=(0.92, 0.9, 0.86))
    top = K.rbox("cubby_top", (x1 - x0 + 0.11, y1 - y0 + 0.2, TT), (cx + 0.095, cy, top_z - TT / 2), r=0.15, seg=1)
    K.add(top, "baked", "west", "cab_yellow", tint=case)
    shelf_z = [FLOOR_Z + KH, FLOOR_Z + 5.9]            # the surfaces the two rows stand on
    sh = K.rbox("cubby_shelf", (x1 - x0 - 0.35, y1 - y0 - 0.3, ST), (cx - 0.05, cy, shelf_z[1] - ST / 2), r=0.08, seg=1)
    K.add(sh, "baked", "west", "cab_yellow", tint=(0.96, 0.94, 0.9))
    rnd = K.rng(103)
    for row in range(2):
        z = shelf_z[row] - 0.012
        hmax = (shelf_z[1] - ST - shelf_z[0] if row == 0 else top_z - TT - shelf_z[1]) - 0.35
        yy = y0 + SW + 0.08
        while True:
            t = rnd.uniform(0.45, 0.8)
            h = min(rnd.uniform(2.6, 3.8), hmax)
            if yy + t > y1 - SW - 0.08:
                break
            bk = K.rbox("book", (2.2, t, h), (x0 + BT + 0.1 + 1.1, yy + t / 2, z + h / 2), r=0.08, seg=1)
            K.add(bk, "baked", "west", rnd.choice(["toy_red", "toy_teal", "toy_yellow", "toy_blue", "cab_cream", "toy_pink"]))
            yy += t + 0.06
    # potted plant + cookie jar on top
    pot = K.rcyl("plant_pot", 1.0, 1.4, (cx + 0.3, y0 + 2.0, top_z), r=0.2, seg=14, steps=2)
    K.add(pot, "baked", "west", "terracotta")
    for i in range(6):
        a = i * math.tau / 6
        lf = K.sphere("plant_leaf", (0.45, 0.45, 1.3), (cx + 0.3 + 0.5 * math.cos(a), y0 + 2.0 + 0.5 * math.sin(a), top_z + 2.4), seg=8, rings=5)
        S.transform(lf, (0, 0, 0))
        K.add(lf, "baked", "west", "leaf", tint=(0.9 + 0.1 * (i % 2),) * 3)
    jar = K.rcyl("cookie_jar", 1.1, 2.0, (cx + 0.3, y1 - 2.5, top_z), r=0.5, seg=16, steps=3)
    K.add(jar, "baked", "west", "mug_teal")
    lid = K.sphere("cookie_lid", (0.9, 0.9, 0.5), (cx + 0.3, y1 - 2.5, top_z + 2.0), seg=14, rings=6)
    K.add(lid, "baked", "west", "mug_cream")
    # cork board with paper notes
    cb = K.rbox("cork_board", (0.3, 7.0, 4.6), (x0 + 0.15, -11.5, 3.63), r=0.12, seg=2)   # bottom 0.03 off the tile cap
    K.add(cb, "baked", "west", "wood_crate", tint=(0.95, 0.9, 0.85))
    for i, (yy, zz, sw) in enumerate([(-13.6, 4.4, "paper"), (-11.8, 3.2, "tile_butter"), (-10.0, 4.6, "tile_pink"),
                                      (-12.8, 2.4, "tile_sky"), (-9.6, 2.6, "paper")]):
        nt = K.rbox("note", (0.08, 1.4, 1.6), (x0 + (0.32 if i == 4 else 0.34 + 0.025 * i), yy, zz), r=0.02, seg=1)   # overlapping notes stepped
        S.transform(nt, (0, 0, 0))
        K.add(nt, "baked", "west", sw)


def build():
    import ktable  # the board table lives in its own module
    ktable.table()
    island()
    gingham_table()
    dog_bench()
    bun_rack()
    crates()
    wall_runs()
