"""kprops: team bottles, toy blocks, clock + cuckoo, neon backing, roller grill + franks, the napping
dachshund, ticket rail, menu board, string lights and counter clutter.

Animated props are collected in ANIMS (joined into anim_* nodes by kitchen.py); anchors and clickables
are collected in EMPTIES.
"""
from __future__ import annotations

import math
import random

from mathutils import Vector

import kcommon as K
import kfurniture as F
from kcommon import COUNTER_Z, FLOOR_Z, ROOM_X, ROOM_Y

S = K.S
ANIMS = []     # dict(name, parts, pivot, props, light)
EMPTIES = []   # (name, loc, rot_deg, props)


def anim(name, parts, pivot, props, light="bake", bake_offset=(0, 0, 0)):
    ANIMS.append(dict(name=name, parts=parts, pivot=Vector(pivot), props=props, light=light,
                      bake_offset=Vector(bake_offset)))


def empty(name, loc, rot=(0, 0, 0), props=None):
    EMPTIES.append((name, tuple(loc), tuple(rot), dict(props or {})))


def part(obj, swatch, tint=None, mat="baked", faces=None):
    return K.add(obj, mat, None, swatch, tint=tint, faces=faces, register=False)


# ----------------------------------------------------------------------------------------------
# Giant team bottles (stand on the floor just past the table corners; cap + nozzle peek over the
# table edge from the opposite seat)
# ----------------------------------------------------------------------------------------------
# ----------------------------------------------------------------------------------------------
# B-E-C-K-Y toy blocks on the gingham table (letters face the Mustard seat, -Y)
# ----------------------------------------------------------------------------------------------

def toy_blocks():
    g = F.GINGHAM
    z0 = g["top"] + 0.08
    s = 1.35
    cols = {"B": "toy_red", "E": "toy_teal", "C": "toy_yellow", "K": "toy_blue", "Y": "toy_pink"}
    rots = {"B": -7, "E": 4, "C": -3, "K": 8, "Y": -5}
    centers = []
    for i, L in enumerate("BECKY"):
        x = g["x0"] + 0.85 + i * 1.47
        y = g["y0"] + 1.05 + (0.12 if i % 2 else -0.05)
        blk = K.rbox("block_" + L, (s, s, s), (0, 0, s / 2), r=0.2, seg=2, step=0.45)
        part(blk, cols[L], tint=K.vary(0.03, 1.5, i))
        let = K.text_mesh("letter_" + L, L, size=1.05, extrude=0.07, center=(0, -s / 2 - 0.03, s / 2 - 0.02), res=3)
        part(let, "toy_letter")
        # a second letter on the +Y face (seen from the Ketchup side)
        let2 = K.text_mesh("letter2_" + L, L, size=1.05, extrude=0.07, center=(0, s / 2 + 0.03, s / 2 - 0.02), rot=(90, 0, 180), res=3)
        part(let2, "toy_letter")
        for o in (blk, let, let2):
            S.transform(o, (x, y, z0), (0, 0, rots[L]))
        anim("anim_block_" + L, [blk, let, let2], (x, y, z0),
             {"wobble_deg": 14.0, "wobble_hz": 2.5, "wobble_decay": 1.8, "trigger": "clickable_blocks", "order": i})
        centers.append(Vector((x, y, z0 + s / 2)))
    c = sum(centers, Vector()) / len(centers)
    empty("clickable_blocks", c, (0, 0, 0), {"radius": 3.8})
    # jars + a mug + a potted cactus behind the blocks
    jx = [(g["x0"] + 1.2, "relish"), (g["x0"] + 3.4, "mustard_jar"), (g["x0"] + 5.6, "pickle")]
    for k, (x, sw) in enumerate(jx):
        y = g["y1"] - 1.1
        h = 1.9 + 0.3 * (k % 2)
        jar = K.rcyl("gt_jar", 0.75, h, (x, y, z0), r=0.32, seg=16, steps=2)
        K.add(jar, "baked", "north", sw, tint=K.vary(0.04, 2.0, k))
        lid = K.rcyl("gt_lid", 0.72, 0.4, (x, y, z0 + h - 0.08), r=0.12, seg=16, steps=2)
        K.add(lid, "baked", "north", "lid_red" if k != 1 else "toy_teal")
        lab = S.sleeve("gt_label", lambda zz: 0.77, lambda p: z0 + 0.5, lambda p: z0 + 1.3, segs=16, rings=1)
        S.transform(lab, (x, y, 0))
        K.add(lab, "baked", "north", "label")
    my = g["y1"] - 0.9                       # behind the Y block (in front of it the two overlapped)
    mug = K.rcyl("gt_mug", 0.55, 1.0, (g["x1"] - 0.6, my, z0), r=0.15, seg=14, steps=2)
    K.add(mug, "baked", "north", "mug_teal")
    hdl = S.torus("gt_mug_handle", 0.32, 0.09, seg_u=12, seg_v=6)
    S.transform(hdl, (g["x1"] - 0.02, my, z0 + 0.5), (90, 0, 0))
    K.add(hdl, "baked", "north", "mug_teal")


# ----------------------------------------------------------------------------------------------
# Hot-dog wall clock with a cuckoo frank (on the -Y wall, facing +Y)
# ----------------------------------------------------------------------------------------------
CLOCK = dict(x=-10.2, z=4.3)


def clock():
    cx, cz = CLOCK["x"], CLOCK["z"]
    wy = -ROOM_Y
    parts = []
    # local frame: wall at y=0, face toward -y; rotated 180 deg and moved onto the -Y wall at the end
    bun = K.sphere("clock_bun", (3.6, 0.9, 1.25), (0, -0.9, 0), seg=24, rings=10)
    parts.append((bun, "clock_bun", lambda co, n: (1.0, 1.0, 1.0)))
    frank = S.capsule("clock_frank", 0.78, -4.2, 4.2, segments=20, rings_cap=5, rings_mid=8)
    S.transform(frank, (0, -1.55, -0.35), (0, 90, 0))
    parts.append((frank, "clock_frank", None))
    sq = []
    for i in range(15):
        t = i / 14
        sq.append((-3.4 + 6.8 * t, -2.25, -0.1 + 0.35 * math.sin(t * math.pi * 6)))
    squig = K.tube("clock_mustard", S.catmull_rom(sq, samples=36), 0.13, segments=6)
    parts.append((squig, "bottle_mustard", None))
    # a rounder bezel (40 x 8: the 32-step ring read faceted) with a soft top-lit tint
    bez = S.torus("clock_bezel", 1.55, 0.22, seg_u=40, seg_v=8)
    S.transform(bez, (0, -2.45, 0.15), (90, 0, 0))
    parts.append((bez, "bun_crust", lambda co, n: (1.0 + 0.12 * max(0.0, n.z),) * 3))
    face = K.rcyl("clock_face", 1.5, 0.2, (0, -2.45, 0.15), r=0.05, seg=32, steps=1, axis="Y")
    parts.append((face, "clock_face", None))
    # cuckoo chalet on top.
    # the roof, ridge and gable start 0.6 off the wall, clear of the tile cap's moulding (local z >= 3.24,
    # up to 0.34 off the wall), with a 24 deg pitch and the ridge cap no longer than the slabs.
    HZ = 0.35
    RY0, RY1 = -0.6, -1.92                 # roof depth, wall side -> room side (local y)
    ry, rd = (RY0 + RY1) / 2, RY0 - RY1
    house = K.rbox("cuckoo_house", (2.0, 0.96, 1.42), (0, -1.12, 1.86 + HZ), r=0.15, seg=2)
    parts.append((house, "wood_crate", K.vary(0.03, 1.5, 61)))
    for sx in (-1, 1):
        slab = K.rbox("cuckoo_roof", (1.5, rd, 0.24), (0, 0, 0), r=0.1, seg=2)
        S.transform(slab, (0, 0, 0), (0, sx * 24.0, 0))
        S.transform(slab, (sx * 0.66, ry, 2.64 + HZ))
        parts.append((slab, "enamel_red", K.vary(0.03, 1.5, 63 + sx)))
    ridge = K.rcyl("cuckoo_ridge", 0.1, rd + 0.02, (0, ry, 3.0 + HZ), r=0.04, seg=12, steps=1, axis="Y")
    parts.append((ridge, "enamel_red", (0.85, 0.85, 0.85)))
    gable = K.rbox("cuckoo_gable", (0.78, 0.96, 0.78), (0, 0, 0), r=0.06, seg=1)   # fills the roof's pitch
    S.transform(gable, (0, 0, 0), (0, 45, 0))
    S.transform(gable, (0, -1.1, 2.5 + HZ))
    parts.append((gable, "wood_crate", (1.06, 1.04, 1.0)))
    # the door reads as an opening: a near-black recess in a raised dark-wood frame
    door = K.rbox("cuckoo_door", (0.86, 0.1, 0.94), (0, -1.62, 2.02 + HZ), r=0.08, seg=1)
    parts.append((door, "wood_dark", None))
    hole = K.rbox("cuckoo_door_hole", (0.62, 0.05, 0.7), (0, -1.655, 2.0 + HZ), r=0.12, seg=1)
    parts.append((hole, "black_soft", (0.5, 0.5, 0.5)))
    perch = K.rcyl("cuckoo_perch", 0.06, 0.5, (0, -1.8, 1.5 + HZ), r=0.02, seg=8, steps=1, axis="Y")
    parts.append((perch, "wood_dark", None))
    K.place([p for p, _s, _t in parts], (cx, wy, cz), 180.0)
    for p, sw, tint in parts:
        K.add(p, "baked", "south", sw, tint=tint)
    face_c = Vector((cx, wy + 2.56, cz + 0.15))
    empty("anchor_clock_face", face_c, (0, 0, 180), {"radius": 1.4})
    empty("clickable_clock", (cx, wy + 1.5, cz + 0.5), (0, 0, 0), {"radius": 3.6})
    # cuckoo: a tiny hot dog that hides inside the house, pops out along +Y. The built pose is the OUT pose (the
    # runtime slides it pop_distance back in to hide it), so it pops out whole at the door and bakes
    # where it's seen (no bake offset)
    hz = cz + 1.85 + HZ     # 0.15 lower: head-on its head now sits on the dark door, clear of the eave
    hy = wy + 2.3
    cb = S.capsule("cuckoo_bun", 0.28, -0.55, 0.55, segments=14, rings_cap=4, rings_mid=3)
    S.transform(cb, (0, 0, 0), (0, 90, 0), (1.0, 1.0, 0.75))
    cf = S.capsule("cuckoo_frank", 0.17, -0.72, 0.72, segments=12, rings_cap=4, rings_mid=3)
    S.transform(cf, (0, 0, 0.17), (0, 90, 0))
    eyes = []
    for sx in (-0.09, 0.09):
        # on the nose cap, facing the room. The frank's tip is at x 0.72 and its surface under each eye at about
        # x 0.70; a deeper ellipsoid sunk into it bulges ~0.03 and leaves no gap at its outer rim from the side
        e = K.sphere("cuckoo_eye", (0.06, 0.055, 0.055), (0.67, sx * 0.8, 0.2), seg=12, rings=6)
        eyes.append(e)
    for o in [cb, cf] + eyes:
        S.transform(o, (cx, hy, hz), (0, 0, 90))
    part(cb, "bun")
    part(cf, "frank")
    for e in eyes:
        part(e, "dog_nose")
    anim("anim_cuckoo", [cb, cf] + eyes, (cx, hy, hz),
         {"pop_dir": [0, 1, 0], "pop_distance": 1.5, "trigger": "clickable_clock", "hidden_at_rest": True},
         bake_offset=(0, 0, 0))


# ----------------------------------------------------------------------------------------------
# Neon "BECKY'S" backing board (runtime draws the glowing script) on the +Y wall
# ----------------------------------------------------------------------------------------------
NEON = dict(x=-0.75, z=4.1, w=10.5, h=3.8)   # centred on the +Y wall, right of the stove backguard (x -13.66..-6.06)


def neon_backing():
    n = NEON
    wy = ROOM_Y
    board = K.rbox("neon_board", (n["w"], 0.4, n["h"]), (n["x"], wy - 0.55, n["z"]), r=0.3, seg=2, step=1.3)
    K.add(board, "baked", "north", "neon_board", tint=K.vary(0.03, 0.6, 3))
    frame = K.rbox("neon_frame", (n["w"] + 0.7, 0.3, n["h"] + 0.7), (n["x"], wy - 0.2, n["z"]), r=0.35, seg=2)
    K.add(frame, "baked", "north", "trim")
    for sx in (-1, 1):
        for sz in (-1, 1):
            b = K.rcyl("neon_standoff", 0.18, 0.35, (n["x"] + sx * (n["w"] / 2 - 0.5), wy - 0.75, n["z"] + sz * (n["h"] / 2 - 0.45)),
                       r=0.06, seg=8, steps=1, axis="Y")
            K.add(b, "baked", "north", "chrome")
    # transformer box + cord
    tb = K.rbox("neon_xfmr", (1.2, 0.6, 0.8), (n["x"] + n["w"] / 2 - 1.0, wy - 0.4, n["z"] - n["h"] / 2 - 0.6), r=0.1, seg=1)
    K.add(tb, "baked", "north", "steel_dark")
    empty("anchor_neon", (n["x"], wy - 0.78, n["z"]), (0, 0, 0), {"width": n["w"] - 1.2, "height": n["h"] - 1.0})
    empty("clickable_neon", (n["x"], wy - 1.2, n["z"]), (0, 0, 0), {"radius": 4.0})   # any larger swallows clicks on the counter


# ----------------------------------------------------------------------------------------------
# Roller grill with foot-long franks on the pass counter (-Y run, under the ticket rail)
# ----------------------------------------------------------------------------------------------
N_ROLLERS = 6


def roller_grill():
    c = F.GRILL
    x0, x1 = c["x0"], c["x1"]
    cx = (x0 + x1) / 2
    cy = c["y"]
    zb = c["top"]
    # things standing on the counter top sink SINK into it: a bottom face exactly on the counter's top face
    # z-fights (the baked materials are double-sided)
    SINK = 0.04
    base = K.rbox("grill_base", (x1 - x0, 2.9, 0.9 + SINK), (cx, cy, zb + (0.9 - SINK) / 2), r=0.2, seg=2, step=0.8)
    # brighter brushed steel with a hot band where the top edge rounds over (it read as grey plastic)
    K.add(base, "baked", "south", "chrome", tint=lambda co, n: (1.25 + 0.2 * max(0.0, n.z) + (0.35 if 0.35 < n.z < 0.9 else 0.0),) * 3)
    for sx in (-1, 1):
        cap = K.rbox("grill_end", (0.45, 3.0, 1.35 + SINK), (cx + sx * ((x1 - x0) / 2 - 0.1), cy, zb + 0.68 - SINK / 2), r=0.18, seg=2)
        K.add(cap, "baked", "south", "chrome", tint=lambda co, n: (1.3 + 0.2 * max(0.0, n.z) + (0.4 if 0.35 < n.z < 0.9 else 0.0),) * 3)
    heat = K.rbox("grill_heat", (x1 - x0 - 0.8, 2.5, 0.08), (cx, cy, zb + 0.92), r=0.03, seg=1)
    K.add(heat, "glow", "glow", "glow_heat")
    # a red enamel control fascia on the front (+Y, the room side) with a cream pin-stripe, round
    # knurled knobs with pointer ribs in chrome skirts, and a pilot lamp in a chrome bezel
    fy = cy + 1.45                           # base front face
    fas = K.rbox("grill_fascia", (x1 - x0 - 0.95, 0.12, 0.62), (cx, fy + 0.04, zb + 0.43), r=0.05, seg=2)
    K.add(fas, "baked", "south", "enamel_red", tint=lambda co, n: (1.05 + 0.12 * max(0.0, n.z),) * 3)
    pin = K.rbox("grill_pinstripe", (x1 - x0 - 1.25, 0.05, 0.035), (cx, fy + 0.1, zb + 0.66), r=0.0)   # thinner, lighter
    K.add(pin, "baked", "south", "mug_cream", tint=(1.35, 1.35, 1.35))
    lamp_x = cx + 1.8
    lamp = K.sphere("grill_lamp", (0.15, 0.09, 0.15), (lamp_x, fy + 0.12, zb + 0.42), seg=16, rings=6)
    K.add(lamp, "glow", "glow", "glow_neon")
    lb = S.torus("grill_lamp_bezel", 0.17, 0.045, seg_u=24, seg_v=5)
    S.transform(lb, (lamp_x, fy + 0.13, zb + 0.42), (90, 0, 0))
    K.add(lb, "baked", "south", "chrome")
    for k in (-1, 1):
        kx = cx + k * 0.9 - 0.6
        sk = K.rcyl("grill_knob_skirt", 0.27, 0.06, (kx, fy + 0.14, zb + 0.42), r=0.02, seg=24, steps=1, axis="Y")
        K.add(sk, "baked", "south", "chrome", tint=lambda co, n: (1.25 + 0.3 * max(0.0, n.z),) * 3)
        kn = K.rcyl("grill_knob", 0.2, 0.24, (kx, fy + 0.27, zb + 0.42), r=0.07, seg=20, steps=1, axis="Y")
        K.add(kn, "baked", "south", "black_soft", tint=lambda co, n: (1.0 + 0.5 * max(0.0, n.y) + 0.3 * max(0.0, n.z),) * 3)
        rib = K.rbox("grill_knob_rib", (0.07, 0.08, 0.3), (kx, fy + 0.4, zb + 0.42), r=0.03, seg=1)
        S.transform(rib, (0, 0, 0))
        K.add(rib, "baked", "south", "mug_cream")
    nrol = N_ROLLERS + 1
    sp = 0.42
    rz = zb + 1.12
    ys = [cy + (i - (nrol - 1) / 2) * sp for i in range(nrol)]
    for i, y in enumerate(ys):
        r = K.rcyl("grill_roller", 0.15, x1 - x0 - 0.5, (cx, y, rz), r=0.04, seg=10, steps=1, axis="X")
        K.add(r, "baked", "south", "chrome", tint=lambda co, n: (1.1 + 0.25 * max(0.0, n.z),) * 3)
    fr = 0.205
    fz = rz + math.sqrt((0.15 + fr) ** 2 - (sp / 2) ** 2)
    # Two normal hot dogs per row, end to end along the roller axis (~4.7x as long as thick), each a
    # little different: length, toast, roller-stripe count/phase, roll, and a couple more charred. Both
    # franks of a row share one anim node whose pivot sits on the row axis, so they roll in place.
    # a browned, toasted colour (they read as raw glossy orange-red), crisper darker roller stripes,
    # caramelised tips; 18 segments pay for the grill's new fascia.
    rng = random.Random(1907)
    gap = 0.16
    charred = {(1, 0), (4, 1)}
    for i in range(N_ROLLERS):
        y = (ys[i] + ys[i + 1]) / 2
        lens = [rng.uniform(1.86, 2.02), rng.uniform(1.86, 2.02)]
        shift = rng.uniform(-0.12, 0.12)
        franks = []
        for k, Lk in enumerate(lens):
            off = shift + (-(Lk / 2 + gap / 2) if k == 0 else (Lk / 2 + gap / 2))
            belly = rng.uniform(0.0, 0.04)
            f = S.capsule("roller_frank", fr, -Lk / 2, Lk / 2, segments=18, rings_cap=3, rings_mid=2,   # few rings: triangle budget
                          radius_fn=lambda t, b=belly: 1.0 - 0.09 * (2 * t - 1) ** 4 + b * (1 - (2 * t - 1) ** 2))
            S.transform(f, (0, 0, 0), (0, 90, 0))
            roll = rng.uniform(0, 360)
            S.transform(f, (0, 0, 0), (roll, 0, 0))
            S.transform(f, (cx + off, y, fz))
            burnt = (i, k) in charred
            base = rng.uniform(0.66, 0.72) if burnt else rng.uniform(0.84, 0.98)
            per = rng.choice((3, 4, 4)) if not burnt else 3   # a dark roller stripe on every per-th face column
            ph = rng.randrange(per)
            x_mid = cx + off

            # a vertex tint alone is clamped away by the bake light (G/B saturate at 1), so the stripes and
            # the toasted ends are painted per face in the darker
            # frank_grill swatch (crisp, a whole 20-degree face column each), plus a vertex tint that darkens the
            # last fifth of each end.
            def faces(c, n, y=y, fz=fz, roll=math.radians(roll), per=per, ph=ph, x_mid=x_mid, Lk=Lk):
                e = abs(c.x - x_mid) / (Lk / 2 + fr)
                if e > 0.8:
                    return "frank_grill"
                ang = (math.atan2(c.z - fz, c.y - y) - roll) % (2 * math.pi)
                col = int(ang / (2 * math.pi / 18) + 0.25) % 18
                return "frank_grill" if (col + ph) % per == 0 else "frank"

            def tint(co, n, base=base, x_mid=x_mid, Lk=Lk, burnt=burnt):
                v = base
                e = abs(co.x - x_mid) / (Lk / 2 + fr)
                if e > 0.6:   # caramelised tips
                    v *= 1.0 - 1.3 * (e - 0.6)
                # browned: the grill's heat glow bakes onto them orange-red, so the tint lifts green/blue (a cooked
                # brown-red) and darkens a touch
                r, g, b = 0.8 * v, 1.5 * v, 1.9 * v
                if burnt:
                    return (r * 0.92, g * 0.8, b * 0.7)
                return (r, g, b)
            part(f, "frank", tint=tint, faces=faces)
            franks.append(f)
        anim(f"anim_roller_{i + 1}", franks, (cx, y, fz),
             {"spin_axis": [1, 0, 0], "spin_rate": 1.1, "units": "rad/s"}, light="ring")
    empty("clickable_roller_grill", (cx, cy, zb + 1.0), (0, 0, 0), {"radius": 3.4})
    # condiment pumps in a row on the counter beside the grill (right of it from the Ketchup seat), held
    # toward the counter front so their heads clear the clock frank's tip (x > -5.2, z > 3.17, y < -18.67).
    # turned crocks with a shoulder and a chrome collar, a domed press cap and a spout that points
    # into the room (they were plain cylinders with blocky heads)
    prof = [(0.0, 0.0), (0.3, 0.0), (0.36, 0.06), (0.37, 0.25), (0.37, 1.05), (0.33, 1.25), (0.2, 1.36), (0.0, 1.36)]
    for k, sw in enumerate(["bottle_mustard", "bottle_ketchup", "relish"]):
        px, py = x0 - 0.8 - k * 0.9, cy + 0.6
        body = K.lathe_at("pump_body", [(r, z) for r, z in prof], (px, py, zb - SINK), seg=18)
        K.add(body, "baked", "south", sw, tint=lambda co, n: (1.0 + 0.18 * max(0.0, n.z) + 0.08 * max(0.0, n.y),) * 3)
        collar = K.rcyl("pump_collar", 0.22, 0.16, (px, py, zb + 1.28), r=0.05, seg=18, steps=1)
        K.add(collar, "baked", "south", "chrome")
        stem = K.tube("pump_stem", [(px, py, zb + 1.38), (px, py, zb + 1.7)], 0.06, segments=8, caps=False)   # rooted in the body
        K.add(stem, "baked", "south", "chrome")
        head = K.lathe_at("pump_head", [(0.0, 0.0), (0.2, 0.0), (0.24, 0.05), (0.235, 0.12), (0.2, 0.19), (0.12, 0.24), (0.0, 0.265)],
                          (px, py, zb + 1.66), seg=20)
        K.add(head, "baked", "south", "cab_cream", tint=lambda co, n: (1.0 + 0.15 * max(0.0, n.z),) * 3)
        spout = S.tube("pump_spout", [Vector((px, py + 0.1, zb + 1.76)), Vector((px, py + 0.5, zb + 1.78)),
                                      Vector((px, py + 0.66, zb + 1.68))], 0.055, segments=10, caps=True, cap_rings=2)
        K.add(spout, "baked", "south", "chrome")


# ----------------------------------------------------------------------------------------------
# Wall details: ticket rail, menu board, string lights
# ----------------------------------------------------------------------------------------------

N_TICKETS = 5     # src/render/kitchen.js hangs this many tickets, evenly over the anchor's length


def ticket_rail():
    """a chrome ticket grabber. A back bar on the wall, a rounded front lip that the tickets' tops tuck
    behind (the decals hang at y -20.29, the lip's back face is at -20.28), ball bearings that pinch each ticket
    just under the lip, and rounded end brackets with screw heads."""
    x0, x1, z = F.RAIL[0], F.RAIL[1], 5.0   # over the roller grill (the pass)
    y = -ROOM_Y + 0.45
    xm = 0.5 * (x0 + x1)
    rail = K.tube("ticket_rail", [(x0 + 0.15, y, z), (x1 - 0.15, y, z)], 0.16, segments=10)
    K.add(rail, "baked", "south", "chrome")
    lip = K.rbox("ticket_lip", (x1 - x0 - 0.1, 0.18, 0.34), (xm, -20.19, z - 0.03), r=0.08, seg=2)
    K.add(lip, "baked", "south", "chrome", tint=lambda co, n: (1.08 + 0.3 * max(0.0, n.z) + 0.1 * max(0.0, n.y),) * 3)
    for xx in (x0 + 0.02, x1 - 0.02):
        br = K.rbox("ticket_bracket", (0.26, 0.9, 0.62), (xx, -ROOM_Y + 0.44, z - 0.03), r=0.1, seg=2)
        K.add(br, "baked", "south", "steel", tint=lambda co, n: (1.1 + 0.2 * max(0.0, n.z),) * 3)
        sc = K.sphere("ticket_screw", (0.07, 0.07, 0.07), (xx, -ROOM_Y + 0.88, z + 0.12), seg=8, rings=4)
        S.transform(sc, (0, 0, 0))
        K.add(sc, "baked", "south", "steel_dark")
    L = x1 - x0 - 0.8
    for i in range(N_TICKETS):
        bx = xm + (i - (N_TICKETS - 1) / 2) * (L / N_TICKETS)
        ball = K.sphere("ticket_ball", (0.1, 0.1, 0.1), (bx, -20.27, z - 0.2), seg=8, rings=4)
        K.add(ball, "baked", "south", "chrome", tint=(1.25, 1.25, 1.25))
    empty("anchor_ticket_rail", (xm, y + 0.2, z), (0, 0, 180), {"length": L, "count": N_TICKETS})


def menu_board():
    """a chalkboard in a moulded frame (four bevelled rails over corner blocks), hung on two chrome
    hooks, with a chalk ledge holding two sticks of chalk and a felt eraser. The runtime draws the chalk."""
    x0, x1, z0, z1 = 6.5, 15.5, 2.3, 6.7      # over the dog's bench
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    y = -ROOM_Y
    wt = lambda co, n: F._wood_tint(co, n, 7, False)
    back = K.rbox("menu_back", (x1 - x0 - 0.3, 0.3, z1 - z0 - 0.3), (cx, y + 0.17, cz), r=0.1, seg=1)
    K.add(back, "baked", "south", "wood_dark", tint=wt)
    ch = K.rbox("menu_chalk", (x1 - x0 - 0.8, 0.2, z1 - z0 - 0.8), (cx, y + 0.43, cz), r=0.06, seg=1, step=0.9)
    K.add(ch, "baked", "south", "chalk", tint=K.vary(0.06, 0.7, 3))
    fw, fd = 0.5, 0.36                         # frame rail width / depth (front at y + 0.62)
    for zz in (z0 + fw / 2, z1 - fw / 2):
        r_ = K.rbox("menu_frame", (x1 - x0 - 2 * fw + 0.06, fd, fw), (cx, y + 0.44, zz), r=0.12, seg=2)
        K.add(r_, "baked", "south", "wood_dark", tint=lambda co, n: (lambda t: (t[0] * (1 + 0.12 * n.z), t[1] * (1 + 0.12 * n.z), t[2] * (1 + 0.12 * n.z)))(F._wood_tint(co, n, 7, False)))
    for xx in (x0 + fw / 2, x1 - fw / 2):
        r_ = K.rbox("menu_frame", (fw, fd - 0.04, z1 - z0 - 2 * fw + 0.06), (xx, y + 0.42, cz), r=0.12, seg=2)
        K.add(r_, "baked", "south", "wood_dark", tint=lambda co, n: F._wood_tint(co, n, 8, False, "y"))
    for xx in (x0 + fw / 2, x1 - fw / 2):
        for zz in (z0 + fw / 2, z1 - fw / 2):
            cb = K.rbox("menu_corner", (fw + 0.08, fd + 0.06, fw + 0.08), (xx, y + 0.45, zz), r=0.12, seg=1)
            K.add(cb, "baked", "south", "wood_dark", tint=(0.82, 0.8, 0.78))
    # chalk ledge under the board, with chalk + eraser on it
    led = K.rbox("menu_ledge", (x1 - x0 - 1.4, 0.75, 0.2), (cx, y + 0.72, z0 + 0.12), r=0.07, seg=2)
    K.add(led, "baked", "south", "wood_dark", tint=wt)
    lt = z0 + 0.22
    for k, (xx, sw, L) in enumerate(((cx - 2.4, "paper", 0.7), (cx - 1.55, "toy_pink", 0.5))):
        st = K.rcyl("menu_chalkstick", 0.07, L, (xx, y + 0.8, lt + 0.06), r=0.03, seg=6, steps=1, axis="X")
        S.transform(st, (0, 0, 0))
        K.add(st, "baked", "south", sw)
    er = K.rbox("menu_eraser", (1.0, 0.42, 0.26), (cx + 2.6, y + 0.78, lt + 0.14), r=0.06, seg=1)
    K.add(er, "baked", "south", "wood_light", tint=lambda co, n: F._wood_tint(co, n, 9, False))
    felt = K.rbox("menu_eraser_felt", (1.06, 0.48, 0.1), (cx + 2.6, y + 0.78, lt + 0.035), r=0.03, seg=1)
    K.add(felt, "baked", "south", "chalk", tint=(1.5, 1.5, 1.5))
    # two chrome hooks over the frame's top corners
    for xx in (x0 + 1.4, x1 - 1.4):
        hk = K.tube("menu_hook", [(xx, y + 0.02, z1 + 0.45), (xx, y + 0.5, z1 + 0.4), (xx, y + 0.5, z1 - 0.05)], 0.06, segments=6)
        K.add(hk, "baked", "south", "chrome")
    empty("anchor_menu_board", (cx, y + 0.54, cz), (0, 0, 180), {"width": x1 - x0 - 1.0, "height": z1 - z0 - 1.0})


# ----------------------------------------------------------------------------------------------
# Counter clutter
# ----------------------------------------------------------------------------------------------

def _mug(x, y, z, sw, region, rot=0):
    m = K.rcyl("mug", 0.62, 1.15, (x, y, z), r=0.15, seg=14, steps=2)
    h = S.torus("mug_handle", 0.36, 0.1, seg_u=10, seg_v=5)
    S.transform(h, (0.62, 0, 0.58), (90, 0, 0))
    S.transform(h, (x, y, z), (0, 0, rot))
    K.add(m, "baked", region, sw)
    K.add(h, "baked", region, sw)


def _crock(x, y, z, region):
    c = K.rcyl("crock", 0.85, 1.7, (x, y, z), r=0.25, seg=16, steps=2)
    K.add(c, "baked", region, "mug_cream")
    for k, (dx, dy, tilt) in enumerate([(-0.3, 0.1, -12), (0.25, -0.15, 10), (0.05, 0.3, 4), (0.3, 0.25, 16)]):
        st = K.tube("utensil", [(x + dx, y + dy, z + 0.6), (x + dx + 0.04 * tilt, y + dy, z + 3.0)], 0.08, segments=6)
        K.add(st, "baked", region, "wood_light" if k % 2 else "toy_red")
        hd = K.sphere("utensil_head", (0.28, 0.12, 0.42), (x + dx + 0.04 * tilt, y + dy, z + 3.25), seg=8, rings=5)
        K.add(hd, "baked", region, "wood_light" if k % 2 else "steel")


def clutter():
    zc = COUNTER_Z
    # stove block (+Y run): stockpot on the stove, crock on the teal drawers, salt + pepper on the yellow end
    i = F.ISLAND
    sx0, swd = i["sx0"], i["sw"]               # the stove is 7.6 wide; the kettle's burner stays at x -8.19
    # the stockpot moved off the stove's rear-left burner onto the yellow cab's counter left of the
    # stove (it hid the backguard's "DAYS SINCE LAST GRILL FIRE" placard); the crock steps 0.7 toward the pantry
    px_, py_ = i["x0"] + 3.45, i["y0"] + 2.6
    pot = K.rcyl("stockpot", 1.15, 1.8, (px_, py_, zc), r=0.25, seg=20, steps=2)
    K.add(pot, "baked", "north", "pot_red")
    for sx in (-1, 1):
        ear = K.rbox("stockpot_handle", (0.32, 0.7, 0.2), (px_ + sx * 1.22, py_, zc + 1.5), r=0.09, seg=1)
        K.add(ear, "baked", "north", "black_soft")
    lid = K.sphere("stockpot_lid", (1.12, 1.12, 0.32), (px_, py_, zc + 1.82), seg=18, rings=6)
    K.add(lid, "baked", "north", "pot_red", tint=(0.92, 0.9, 0.9))
    knob = K.sphere("stockpot_knob", (0.24, 0.24, 0.19), (px_, py_, zc + 2.16), seg=10, rings=4)
    K.add(knob, "baked", "north", "black_soft")
    import kkettle  # the teapot on the stove lives in its own module
    kkettle.kettle(sx0 + swd * 0.72, i["y0"] + i["depth"] * 0.3, zc)
    _crock(i["x0"] + 1.1, i["y0"] + 2.2, zc, "north")
    for k, sw in enumerate(["mug_cream", "black_soft"]):
        sh = K.rcyl("shaker", 0.32, 0.95, (sx0 + swd + 1.0 + k * 0.75, i["y0"] + 1.6, zc), r=0.14, seg=12, steps=2)
        K.add(sh, "baked", "north", sw)
    # +Y wall run
    y = ROOM_Y - 2.4
    # the mug row stands under the neon's left end, right of the stove block
    # handles turn out toward the room and away from the neighbours (they ran through the next mug / jar)
    for k, (x, sw, rot) in enumerate([(-2.6, "mug_red", -135), (-1.2, "mug_teal", -95), (0.2, "mug_cream", -50)]):
        _mug(x, y - 0.6, zc, sw, "north", rot=rot)
    bbx = 7.4                                 # right of the neon
    bb = K.rbox("bread_box", (4.2, 3.0, 2.6), (bbx, y + 0.3, zc + 1.3), r=0.9, seg=3)
    K.add(bb, "baked", "north", "enamel_red")
    bbl = K.rbox("bread_box_handle", (1.4, 0.2, 0.3), (bbx, y - 1.25, zc + 1.9), r=0.08, seg=1)
    K.add(bbl, "baked", "north", "chrome")
    cb = K.rbox("cutting_board", (3.6, 0.35, 4.4), (17.0, ROOM_Y - 0.6, zc + 2.2), r=0.3, seg=2)   # the +X end
    S.transform(cb, (0, 0, 0))
    K.add(cb, "baked", "north", "wood_light", tint=lambda co, n: F._wood_tint(co, n, 13, False, "y"))
    # stand mixer (retro)
    mx, my = -21.6, y + 0.3                   # on the tall pantry at the -X end
    base = K.rbox("mixer_base", (2.8, 2.2, 0.6), (mx, my, zc + 0.3), r=0.25, seg=2)
    K.add(base, "baked", "north", "fridge")
    col = K.rbox("mixer_col", (0.9, 1.2, 2.6), (mx + 1.0, my, zc + 1.8), r=0.4, seg=2)
    K.add(col, "baked", "north", "fridge")
    head = S.capsule("mixer_head", 0.7, -1.4, 1.2, segments=16, rings_cap=5, rings_mid=3)
    S.transform(head, (mx + 0.3, my, zc + 3.3), (0, -90, 0))
    K.add(head, "baked", "north", "fridge")
    bowl = K.lathe_at("mixer_bowl", [(0.0, 0.0), (0.6, 0.0), (1.0, 0.4), (1.15, 1.3), (1.05, 1.32), (0.0, 1.32)], (mx - 0.3, my, zc + 0.6), seg=18)
    K.add(bowl, "baked", "north", "chrome")
    # -Y wall run (the pass): bun steamer, coffee maker, paper boats, mug row
    y = -ROOM_Y + 2.3
    stx = 17.25                               # the cab next to the corner
    st = K.rbox("steamer", (4.4, 3.0, 3.0), (stx, y, zc + 1.5), r=0.35, seg=2, step=1.0)
    K.add(st, "baked", "south", "steel")
    sw_ = K.rbox("steamer_win", (3.4, 0.15, 1.6), (stx, y + 1.5, zc + 1.8), r=0.1, seg=1)
    K.add(sw_, "baked", "south", "tile_butter", tint=(1.1, 1.05, 0.95))
    cmx = ROOM_X - 2.3                        # the -Y/+X corner counter, beside the pantry shelves
    cm = K.rbox("coffee", (2.2, 2.4, 3.6), (cmx, y, zc + 1.8), r=0.4, seg=2)
    K.add(cm, "baked", "south", "black_soft")
    pot2 = K.rcyl("coffee_pot", 0.7, 1.2, (cmx, y + 0.6, zc + 0.15), r=0.3, seg=14, steps=2)
    K.add(pot2, "baked", "south", "oven_glass")
    # a nested stack of open paper boats (tapered trays) instead of three flat slabs
    for k in range(3):
        bz = zc - 0.01 + k * 0.14
        bt = K.rbox("paper_boats", (1.6, 1.0, 0.34), (4.9 + 0.03 * k, y + 0.5 - 0.02 * k, bz + 0.17), r=0.06, seg=1,
                    keep_top=False)
        for v in bt.data.vertices:
            t = (v.co.z - bz) / 0.34
            sc = 0.78 + 0.22 * t
            v.co.x = 4.9 + 0.03 * k + (v.co.x - 4.9 - 0.03 * k) * sc
            v.co.y = y + 0.5 - 0.02 * k + (v.co.y - y - 0.5 + 0.02 * k) * sc
        bt.data.update()
        K.add(bt, "baked", "south", "paper" if k % 2 == 0 else "toy_red",
              tint=lambda co, n: (0.82 if n.z > 0.6 else 1.0,) * 3)
    # the mug row stands under the clock, right of the grill + pumps from the Ketchup seat
    # handles fan out toward the room, away from the neighbours (two ran through the next mug)
    # the gap sits under the clock (the bezel's bottom dipped 0.07 into the cream mug at x -10.0)
    for k, (x, sw, rot) in enumerate([(-12.6, "mug_teal", 130), (-11.3, "mug_red", 100), (-8.7, "mug_cream", 75),
                                      (-7.4, "mug_teal", 45)]):
        _mug(x, y + 0.2, zc, sw, "south", rot=rot)
    # sink run: dish rack + plates, window-sill plants
    rx = ROOM_X - 2.3
    rack = K.rbox("dish_rack", (3.0, 3.2, 0.5), (rx, 17.8, zc + 0.25), r=0.15, seg=1)
    K.add(rack, "baked", "east", "chrome")
    for k in range(5):
        pl = K.rcyl("plate", 1.15, 0.12, (rx, 16.6 + k * 0.6, zc + 1.4), r=0.05, seg=14, steps=1, axis="Y")
        K.add(pl, "baked", "east", "plate" if k % 2 else "tile_mint")
    for (yy, kind) in [(5.6, "cactus"), (16.4, "herb")]:
        pz = 2.2 + 0.15
        pot = K.rcyl("sill_pot", 0.7, 1.0, (ROOM_X + 0.1, yy, pz), r=0.15, seg=12, steps=1)
        K.add(pot, "baked", "east", "terracotta")
        if kind == "cactus":
            c = S.capsule("sill_cactus", 0.42, pz + 0.8, pz + 2.6, segments=10, rings_cap=3, rings_mid=3)
            S.transform(c, (ROOM_X + 0.1, yy, 0))
            K.add(c, "baked", "east", "cactus")
        else:
            for k in range(5):
                a = k * math.tau / 5
                lf = K.sphere("herb", (0.35, 0.35, 0.6), (ROOM_X + 0.1 + 0.3 * math.cos(a), yy + 0.3 * math.sin(a), pz + 1.4), seg=8, rings=4)
                K.add(lf, "baked", "east", "leaf")


def decor_r5():
    """colour that doesn't touch the floor ring or the back door's swing.
    Back door (-X wall, y -5..3): a flat doormat the door sweeps over, and a gingham apron on a hook on the door's
    hinge side. +Y counter right of the mugs: three lidded jars (the gingham's jars) and a striped tea towel over
    the cab knob below them, for lowzoom_w's right half."""
    zc = COUNTER_Z
    x = -ROOM_X
    # doormat: 0.14 thick (the door's kick plate clears the floor by 0.15), red with a cream inset
    mat = K.rbox("door_mat", (4.0, 6.0, 0.14), (x + 2.8, -1.0, FLOOR_Z + 0.07), r=0.06, seg=1)
    K.add(mat, "baked", "west", "toy_red", tint=K.vary(0.04, 1.2, 141))
    ins = K.rbox("door_mat_inset", (3.2, 5.2, 0.06), (x + 2.8, -1.0, FLOOR_Z + 0.15), r=0.03, seg=1)
    K.add(ins, "baked", "west", "ging_white", tint=K.vary(0.04, 1.5, 143))
    for dy in (-1.6, 0.0, 1.6):
        st = K.rbox("door_mat_stripe", (2.4, 0.5, 0.05), (x + 2.8, -1.0 + dy, FLOOR_Z + 0.19), r=0.02, seg=1)
        K.add(st, "baked", "west", "toy_red")
    # apron on a chrome hook on the door's lock rail, hinge side (leaf face x -23.6, lower panels top z 1.4,
    # window frame bottom z 3.08). hook 0.45 higher, just under the window, and the skirt 0.5 shorter,
    # so most of the left lower panel shows
    fy, fz = -2.75, 2.9
    hook = K.rbox("apron_hook", (0.45, 0.22, 0.22), (x + 0.62, fy, fz + 0.05), r=0.08, seg=1)
    K.add(hook, "baked", "west", "chrome")
    bib = K.rbox("apron_bib", (0.1, 1.5, 1.5), (x + 0.86, fy, fz - 0.95), r=0.05, seg=1, steps=(None, 0.3, 0.3))
    K.add(bib, "baked", "west", faces=F._ging, tint=K.vary(0.03, 0.8, 145))
    skirt = K.rbox("apron_skirt", (0.1, 2.5, 2.4), (x + 0.9, fy, fz - 3.05), r=0.06, seg=1, steps=(None, 0.6, 0.6))
    K.add(skirt, "baked", "west", faces=F._ging, tint=K.vary(0.03, 0.8, 147))
    band = K.rbox("apron_band", (0.16, 2.7, 0.32), (x + 0.95, fy, fz - 1.83), r=0.07, seg=1)   # back 0.02 off the skirt's
    K.add(band, "baked", "west", "toy_red")
    pk = K.rbox("apron_pocket", (0.08, 1.1, 0.8), (x + 0.98, fy + 0.35, fz - 3.2), r=0.04, seg=1)
    K.add(pk, "baked", "west", "toy_red")
    strap = K.tube("apron_strap", [(x + 0.86, fy - 0.65, fz - 0.2), (x + 0.76, fy - 0.2, fz + 0.12), (x + 0.76, fy + 0.2, fz + 0.12),
                                   (x + 0.86, fy + 0.65, fz - 0.2)], 0.06, segments=6)
    K.add(strap, "baked", "west", "toy_red")
    # +Y counter between the mug row (x <= 0.2) and the bread box (x >= 5.3): three lidded jars
    y = ROOM_Y - 2.6
    for k, (jx, sw, lsw) in enumerate([(1.75, "relish", "lid_red"), (3.05, "mustard_jar", "toy_teal"), (4.35, "tomato", "lid_red")]):
        h = 1.6 + 0.3 * (k % 2)
        jar = K.rcyl("ctr_jar", 0.58, h, (jx, y, zc), r=0.26, seg=14, steps=2)
        K.add(jar, "baked", "north", sw, tint=K.vary(0.04, 2.0, 150 + k))
        lid = K.rcyl("ctr_jar_lid", 0.56, 0.32, (jx, y, zc + h - 0.06), r=0.1, seg=14, steps=1)
        K.add(lid, "baked", "north", lsw)
        lab = S.sleeve("ctr_jar_label", lambda zz: 0.6, lambda p: zc + 0.4, lambda p: zc + 1.0, segs=14, rings=1)
        S.transform(lab, (jx, y, 0))
        K.add(lab, "baked", "north", "label")
    # tea towel over the left door knob of the cab under the jars (the knobs moved onto the door
    # stiles and became mushrooms: knob at x 0.97, z -2.15, tip y 15.9)
    tx, ty = 0.99, 15.78
    fold = K.rcyl("towel_fold", 0.16, 1.36, (tx, ty + 0.02, -1.85), r=0.08, seg=8, steps=1, axis="X")   # ends clear the towel's sides
    K.add(fold, "baked", "north", "paper")
    tw = K.rbox("towel", (1.3, 0.1, 2.6), (tx, ty, -3.3), r=0.05, seg=1, steps=(0.7, None, 0.7))
    K.add(tw, "baked", "north", "paper", tint=K.vary(0.03, 1.0, 155))
    for dz in (-0.75, -1.15, -2.25):   # the hem stripe hung 1.0 below the towel (z -5.6)
        st = K.rbox("towel_stripe", (1.32, 0.04, 0.2 if dz != -2.25 else 0.35), (tx, ty - 0.06, -2.0 + dz), r=0.01, seg=1)
        K.add(st, "baked", "north", "toy_red" if dz != -1.15 else "toy_teal")


def mop_bucket():
    """a yellow mop bucket on casters with a wringer and a mop, on the floor just south of the back door's
    swing (hinge (-24, -5)): it fills the title shot's lower-left floor, and stays off seat_b's right edge."""
    bx, by = -16.2, -6.9
    z0 = FLOOR_Z + 0.32                      # casters lift the tub
    tub = K.lathe_at("mop_tub", [(0.0, 0.0), (0.82, 0.0), (0.9, 0.06), (1.05, 1.55), (1.13, 1.62), (1.13, 1.72),
                                 (1.0, 1.72), (0.95, 1.3), (0.0, 1.3)], (bx, by, z0), seg=20)
    K.add(tub, "baked", "west", "toy_yellow", tint=K.vary(0.03, 1.0, 171))
    water = K.rcyl("mop_water", 0.96, 0.05, (bx, by, z0 + 1.36), r=0.0, seg=18, steps=1)
    K.add(water, "baked", "west", "toy_blue", tint=(0.8, 0.85, 0.95))
    for k in range(4):
        a = math.radians(45 + 90 * k)
        cx, cy = bx + 0.62 * math.cos(a), by + 0.62 * math.sin(a)
        wh = K.sphere("mop_caster", (0.16, 0.16, 0.16), (cx, cy, FLOOR_Z + 0.15), seg=8, rings=4)
        K.add(wh, "baked", "west", "black_soft")
        st = K.rcyl("mop_caster_stem", 0.07, 0.2, (cx, cy, FLOOR_Z + 0.22), r=0.0, seg=6, steps=1)
        K.add(st, "baked", "west", "steel")
    # wringer: a grey press over the west half of the tub, with a lever handle
    wr = K.rbox("mop_wringer", (0.9, 1.5, 0.9), (bx - 0.45, by, z0 + 1.95), r=0.18, seg=2)
    K.add(wr, "baked", "west", "steel_dark")
    lev = K.tube("mop_lever", [(bx - 0.95, by + 0.5, z0 + 2.1), (bx - 1.15, by + 0.5, z0 + 3.0), (bx - 1.05, by + 0.5, z0 + 3.9)],
                 0.07, segments=6)
    K.add(lev, "baked", "west", "steel")
    grip = K.rcyl("mop_lever_grip", 0.12, 0.6, (bx - 1.05, by + 0.5, z0 + 3.7), r=0.05, seg=8, steps=1)
    K.add(grip, "baked", "west", "toy_red")
    # mop: head in the water on the east side, handle leaning back toward the wall
    hx, hy = bx + 0.4, by + 0.1
    for k in range(9):
        a = k * math.tau / 9
        strand = K.sphere("mop_head", (0.22, 0.22, 0.42), (hx + 0.28 * math.cos(a), hy + 0.28 * math.sin(a), z0 + 1.45),
                          seg=6, rings=4)
        K.add(strand, "baked", "west", "paper", tint=(0.95, 0.93, 0.88))
    top = Vector((hx - 2.0, hy + 0.6, z0 + 8.6))
    h = K.tube("mop_handle", [(hx, hy, z0 + 1.5), tuple(top)], 0.1, segments=8)
    K.add(h, "baked", "west", "wood_light")
    cap = K.sphere("mop_handle_cap", (0.13, 0.13, 0.13), tuple(top), seg=8, rings=4)
    K.add(cap, "baked", "west", "toy_red")


# Parts that stand on a surface (counter, floor, shelf, cloth, cubby top): settle() sinks their bottom-most vertices 0.012
# into it. Flat bottoms coplanar with the surface they stand on would show through the crevice under a
# rounded heel (double-sided bake materials).
SETTLE = {"mug", "stockpot", "ctr_jar", "coffee", "steamer", "cutting_board", "dish_rack", "shaker", "bread_box", "mixer_base",
          "cookie_jar", "plant_pot", "crock", "shelf_can", "shelf_jar", "door_mat", "cubby_body", "gtable_leg",
          "baseboard_n", "baseboard_s", "baseboard_e", "baseboard_w", "gt_jar", "gt_mug", "sill_pot", "fridge_kick",
          "rack_post", "block_B", "block_E", "block_C", "block_K", "block_Y"}


def settle(depth=0.012):
    import re
    objs = [o for o, _m, _r in K.PARTS] + [p for a in ANIMS for p in a["parts"]]
    seen = set()
    n = 0
    for o in objs:
        try:
            nm = re.sub(r"(\.\d+)+$", "", o.name)
        except ReferenceError:
            continue
        if id(o) in seen or nm not in SETTLE or o.type != "MESH":
            continue
        seen.add(id(o))
        mw = o.matrix_world
        inv = mw.inverted()
        ws = [mw @ v.co for v in o.data.vertices]
        z0 = min(w.z for w in ws)
        for v, w in zip(o.data.vertices, ws):
            if w.z < z0 + 1e-4:
                v.co = inv @ (w - Vector((0, 0, depth)))
        o.data.update()
        n += 1
    return n


def build():
    decor_r5()
    import kbottles  # the giant team bottles live in their own module
    for team, (bx, by) in F.BOTTLES.items():
        kbottles.team_bottle(team, bx, by, "near")
    toy_blocks()
    clock()
    neon_backing()
    roller_grill()
    import kdog  # the napping dachshund lives in its own module (imported here: it uses kprops' helpers)
    kdog.dog()
    ticket_rail()
    menu_board()
    import klights  # the string lights live in their own module
    klights.lights_all()
    clutter()
    mop_bucket()
    settle()
