"""ktable: the honey-wood board table (the top is kitchen_lit and takes live piece shadows; apron and legs
are baked). Its footprint and height (kfurniture TABLE_X/TABLE_Y/TABLE_T, kcommon TABLE_Z) are fixed:
the board, trays and camera framing sit on them.

The top is eight chunky planks of slightly varied width running along x, each a swept rounded section with
rounded ends, so the seams are real V-grooves and the edges a soft bullnose. The vertex rows across each
plank flow with its grain, and the dark figure lines sit on tight row pairs, so the grain stays crisp at a
modest vertex budget. The mesh is dense only where players see it (margins, edges, ends); under the board
it is coarse. Legs and apron are baked, with the same wood grain and a painted-in sheen.
"""
from __future__ import annotations

import math

import bmesh
from mathutils import Vector, noise

import kcommon as K
import shapes as S
from kcommon import FLOOR_Z, TABLE_Z
from kfurniture import TABLE_T, TABLE_X, TABLE_Y

# --- look ---------------------------------------------------------------------------------------
TOP_TINT = (0.65, 0.535, 0.36)    # honey/amber (the lit path is bright and saturating; kept a touch lighter and less red)
BAKED_TINT = (0.93, 0.88, 0.81)  # apron/legs: same wood, nudged toward the top's honey
R_EDGE = 0.36                    # bullnose on the table's outer edges and plank ends
R_GROOVE = 0.065                 # plank-to-plank V-groove
R_UNDER = 0.14                   # underside round on the outer edge
PLANK_W = [2.2, 1.4, 2.05, 1.4, 2.0, 1.35, 1.75, 1.85]   # sums to 2 * TABLE_Y; visibly varied
N_PLANK = len(PLANK_W)
EDGES = [-TABLE_Y + sum(PLANK_W[:i]) for i in range(N_PLANK + 1)]
KEY_H = Vector((0.94, -0.34, 0.0))   # key light, horizontal (light-rig azimuth 70)

# board footprint (|x|,|y| < 4.1) is hidden; the mesh is coarse there
HID = 3.85

GRAIN = {}       # rounded vertex position -> figure-line strength (filled by _plank, read by _grain)


def _smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def _key(co):
    return (round(co[0], 3), round(co[1], 3), round(co[2], 3))


PLANK_TONE = [1.03, 0.96, 1.0, 1.05, 0.97, 1.02, 0.95, 1.01]     # +-4-5% per board, so the boards read apart
PLANK_HUE = [0.02, -0.03, 0.0, -0.02, 0.03, -0.01, 0.025, -0.02]   # + warmer/redder, - more golden


def _plank_tone(pk):
    return PLANK_TONE[pk]


def _grain(co, n, pk):
    """Vertex colour for the top planks (linear rgb). Grain runs along x."""
    x, y, z = co.x, co.y, co.z
    pv = _plank_tone(pk)
    if abs(n.x) > 0.999 and abs(x) > TABLE_X - 1e-3:
        # flat end-grain cap: one even tone per plank (its triangles are long slivers)
        e = 0.8 * pv
        return (TOP_TINT[0] * e * 1.02, TOP_TINT[1] * e, TOP_TINT[2] * e * 0.95)
    seed = pk * 7.31
    hue = PLANK_HUE[pk]
    streak = GRAIN.get(_key(co), 0.0)
    # broad soft figure: long light/dark drifts along the board
    soft = noise.noise(Vector((x * 0.16, y * 1.1, seed)))
    v = pv * (1.0 - 0.24 * streak) * (1.0 + 0.05 * soft)
    # V-groove bottoms darker; outer bullnose and plank-end rounds lightly worn (lighter)
    u0, u1 = EDGES[pk], EDGES[pk + 1]
    gd = min(y - u0 if pk > 0 else 9.0, u1 - y if pk < N_PLANK - 1 else 9.0)
    if gd < R_GROOVE + 0.02 and z > TABLE_Z - R_GROOVE - 0.03:
        dark = 0.06 if n.x * math.copysign(1, x) > 0.5 else 0.25   # the joints on the end faces barely darken
        v *= 1.0 - dark + dark * _smooth(0.0, 0.8 * R_GROOVE, gd)
    on_round = n.z < 0.97 and z > TABLE_Z - R_EDGE
    if on_round and (abs(y) > TABLE_Y - R_EDGE - 0.02 or abs(x) > TABLE_X - R_EDGE - 0.02):
        v *= 1.0 + 0.04 * _smooth(0.2, 0.85, n.z)   # worn round: lightest where it turns off the top
    if n.z < 0.5:
        v *= 1.0 - 0.04 * _smooth(0.5, -0.2, n.z)  # faces: deepen gradually (no step along the curve)
    r = TOP_TINT[0] * v * (1 + hue + 0.04 * streak)
    g = TOP_TINT[1] * v * (1 - 0.01 * streak)
    b = TOP_TINT[2] * v * (1 - 2 * hue - 0.1 * streak)
    return (r, g, b)


# --- plank sweep ----------------------------------------------------------------------------------

def _arc(cx, cz, r, a0, a1, n):
    return [(cx + r * math.cos(a0 + (a1 - a0) * i / n), cz + r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


def _section(u0, u1, z0, z1, rad, segs, ts, warp, eros):
    """Closed loop (u, z) of a rounded rectangle, counter-clockwise from the top-left corner's end.
    rad/segs: corner radii and segment counts keyed tl,tr,br,bl. ts: top-face row parameters 0..1,
    warped by warp(t) -> t'. eros: per-side inset (t, r, b, l). Returns (points, top-face point count)."""
    et, er, eb, el = eros
    a, b, c, d = u0 + el, u1 - er, z0 + eb, z1 - et
    tl, tr, br, bl = (max(rad[k], 0.003) for k in ("tl", "tr", "br", "bl"))
    tl, tr, br, bl = [min(v, 0.49 * (b - a), 0.49 * (d - c)) for v in (tl, tr, br, bl)]
    left, right = a + tl, b - tr
    pts = [(left + (right - left) * warp(t), d) for t in ts]
    pts += _arc(b - tr, d - tr, tr, math.pi / 2, 0.0, segs["tr"])[1:]
    pts.append((b, (d - tr + c + br) / 2))
    pts += _arc(b - br, c + br, br, 0.0, -math.pi / 2, segs["br"])
    pts += _arc(a + bl, c + bl, bl, -math.pi / 2, -math.pi, segs["bl"])
    pts.append((a, (c + bl + d - tl) / 2))
    pts += _arc(a + tl, d - tl, tl, math.pi, math.pi / 2, segs["tl"])[:-1]
    return pts


def _rows(pk):
    """Top-face rows for a plank: (t, line index or -1, wobble group or -1), plus per-line wobble/strength.
    Lines are irregular on purpose: 2-3 per board, uneven spacing (up to ~3x), varied width and strength."""
    rnd = K.rng(200 + pk * 7)
    w = PLANK_W[pk]
    n_fig = 3 if w > 1.8 else (2 if w < 1.6 else rnd.choice((2, 3)))
    lo, hi = 0.13, 0.87                    # clear of the seams (a line beside a groove reads as a crease)
    gaps = [rnd.uniform(0.55, 1.65) for _ in range(n_fig + 1)]
    gaps[0] *= 0.5
    gaps[-1] *= 0.5
    sc = (hi - lo) / sum(gaps)
    centres, c = [], lo
    for g in gaps[:-1]:
        c += g * sc
        centres.append(c)
    halves = []
    for k, cj in enumerate(centres):
        left = cj - (centres[k - 1] if k else 0.0)
        right = (centres[k + 1] if k + 1 < n_fig else 1.0) - cj
        halves.append(min(rnd.uniform(0.025, 0.08), 0.38 * min(left, right)))
    fig, lines = [], []
    for k, cj in enumerate(centres):
        # wobble stays well inside the clear gap to the neighbouring guard rows (rows must never cross)
        gl = cj - halves[k] - (centres[k - 1] + halves[k - 1] if k else 0.025)
        gr = (centres[k + 1] - halves[k + 1] if k + 1 < n_fig else 0.975) - (cj + halves[k])
        amp = max(0.0, min(0.035, 0.4 * min(gl, gr)))
        lines.append((amp, rnd.uniform(0.25, 0.55), rnd.uniform(0, 6.28), rnd.uniform(0.6, 1.0)))
        fig += [(cj - halves[k], -1, k), (cj, k, k), (cj + halves[k], -1, k)]
    edge = [(0.0, -1, -1), (1.0, -1, -1)]
    # seam sides: one guard row just inside the lip, so the baked seam AO and groove tone stay in the lip
    if pk > 0:
        edge.append((0.025, -1, -1))
    if pk < N_PLANK - 1:
        edge.append((0.975, -1, -1))
    return sorted(edge + fig), rnd.uniform(0, 6.28), lines


def _plank(pk, top_z):
    u0, u1 = EDGES[pk], EDGES[pk + 1]
    z0, z1 = top_z - TABLE_T, top_z
    lo_out, hi_out = pk == 0, pk == N_PLANK - 1
    rad = {"tl": R_EDGE if lo_out else R_GROOVE, "tr": R_EDGE if hi_out else R_GROOVE,
           "bl": R_UNDER if lo_out else 0.0, "br": R_UNDER if hi_out else 0.0}
    segs = {"tl": 9 if lo_out else 2, "tr": 9 if hi_out else 2, "bl": 2 if lo_out else 1, "br": 2 if hi_out else 1}
    # side erosion at the rounded ends: outer sides follow the bullnose, seam sides barely move (shallow notch)
    rho = (R_EDGE, R_EDGE if hi_out else 0.4 * R_GROOVE, R_UNDER, R_EDGE if lo_out else 0.4 * R_GROOVE)
    rows, phase, lines = _rows(pk)
    # each figure line also wanders on its own, so the lines drift together and apart like real grain
    def ts_at(x):
        return [t + (lines[g][0] * math.sin(x * lines[g][1] + lines[g][2]) if g >= 0 else 0.0) for (t, _, g) in rows]
    # stations along x: the grain flows with the rows, so x can be sparse; coarse under the board
    hidden = max(abs(u0), abs(u1)) < HID
    xe = TABLE_X - R_EDGE
    step = 1.0

    def run(lo, hi):
        n = max(1, int(math.ceil((hi - lo) / step - 1e-6)))
        return [lo + (hi - lo) * i / n for i in range(n + 1)]
    xs = run(-xe, -HID) + [-HID / 3, HID / 3] + run(HID, xe) if hidden else run(-xe, xe)
    xs = sorted(set(round(v, 4) for v in xs))
    n_end = 7
    # the end round stops at 77 deg (stretched to land on TABLE_X): a full 90 deg sweep leaves its last strip
    # within 6 deg of the end cap, which the unwelded cap edge depth-fights with while the camera orbits
    th_max = (math.pi / 2) * (n_end - 1) / n_end
    stations = []   # (x, theta)
    for i in range(n_end, 0, -1):
        th = th_max * i / n_end
        stations.append((-xe - R_EDGE * math.sin(th) / math.sin(th_max), th))
    stations += [(v, 0.0) for v in xs]
    for i in range(1, n_end + 1):
        th = th_max * i / n_end
        stations.append((xe + R_EDGE * math.sin(th) / math.sin(th_max), th))

    def wave(x):
        return 0.65 * math.sin(x * 0.28 + phase) + 0.6 * noise.noise(Vector((x * 0.13, pk * 1.9, 0.7)))

    def strength(j, x):
        # each figure line fades in and out along its length (some nearly vanish for a stretch)
        s = 0.5 + 0.5 * math.sin(x * (0.17 + 0.07 * j) + phase * (1.7 + j)) * (0.7 + 0.3 * math.sin(x * 0.43 + j))
        return lines[j][3] * (0.15 + 0.85 * _smooth(0.1, 0.9, s))

    bm = bmesh.new()
    rings = []
    for (x, th) in stations:
        k = 1.0 - math.cos(th)
        # seam sides open fast (sqrt(sin)): neighbouring planks' end-notch faces part at once instead of
        # sharing a plane for the first few stations
        ks = math.sqrt(math.sin(th))
        eros = (rho[0] * k, rho[1] * (k if hi_out else ks), rho[2] * k, rho[3] * (k if lo_out else ks))
        # outer rounds follow the plank-end bullnose; the seam grooves get half as deep toward the end face
        # (groove rounds shrink with the seam-side opening and slower than it, so the end strips never fold)
        rd = {key: (rad[key] * math.cos(th) if rad[key] >= R_UNDER - 1e-6 else rad[key] * (1 - 0.3 * ks)) for key in rad}
        w = 0.13 * wave(x)
        sec = _section(u0, u1, z0, z1, rd, segs, ts_at(x), lambda t: t + w * math.sin(math.pi * t), eros)
        ring = [bm.verts.new((x, uu, zz)) for (uu, zz) in sec]
        rings.append(ring)
        for (t, j, _), v in zip(rows, ring):
            if j >= 0:
                GRAIN[_key(v.co)] = strength(j, x)
    m = len(rings[0])
    for i in range(len(rings) - 1):
        a, b = rings[i], rings[i + 1]
        for j in range(m):
            j2 = (j + 1) % m
            bm.faces.new((a[j], b[j], b[j2], a[j2]))
    caps = []
    for ring, rev in ((rings[0], False), (rings[-1], True)):
        # fan from the centre: the loop is convex, so no cap triangle overlaps another (ear-clipping the
        # long runs of collinear top points folded triangles onto each other)
        # an inset loop at half size first, so no fan triangle spans the whole end; the long fan slivers
        # interpolated the baked AO from the dark seam corners to the bright centre and showed as a diagonal crease
        cv = [bm.verts.new(v.co) for v in ring]
        cv = list(reversed(cv)) if rev else cv
        cen = sum((v.co for v in cv), Vector()) / len(cv)
        mid = bm.verts.new(cen)
        iv = [bm.verts.new(cen + (v.co - cen) * 0.5) for v in cv]
        for j in range(len(cv)):
            j2 = (j + 1) % len(cv)
            caps.append(bm.faces.new((cv[j], cv[j2], iv[j2], iv[j])))
            caps.append(bm.faces.new((mid, iv[j], iv[j2])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in caps:
        f.normal_update()
        if f.normal.x * f.calc_center_median().x < 0:
            f.normal_flip()
        f.smooth = False
    # drop faces nobody can see: inner-plank undersides inside the apron and the plank sides in the seams
    # (kept near the ends, where the rounded ends open a small notch)
    drop = []
    for f in bm.faces:
        c = f.calc_center_median()
        if abs(c.x) > xe - 0.02:
            continue
        if f.normal.z < -0.9 and not (lo_out or hi_out) and abs(c.x) < TABLE_X - 1.8:
            drop.append(f)
        elif abs(f.normal.y) > 0.9 and c.z < z1 - R_GROOVE + 1e-3:
            edge = (lo_out and f.normal.y < 0) or (hi_out and f.normal.y > 0)
            if not edge:
                drop.append(f)
    if drop:
        bmesh.ops.delete(bm, geom=drop, context="FACES")
    o = K._to_obj("table_top", bm)
    for p in o.data.polygons:
        if abs(p.normal.x) > 0.999 and abs(p.center.x) > TABLE_X - 1e-3:
            p.use_smooth = False
    return o


# --- base (baked) ---------------------------------------------------------------------------------

def _baked(base=1.0, kind="x", centre=(0.0, 0.0), band=None):
    """Baked wood tint: grain (along x / along y / around a vertical leg) and a painted sheen that the
    unlit runtime can't give (a soft highlight on the faces turned toward the key light)."""
    def fn(co, n):
        bevel = 0.0
        if kind == "leg":
            # fine, straight vertical streaks (one per three lathe segments), each a little different
            ang = math.atan2(co.y - centre[1], co.x - centre[0]) % (2 * math.pi)
            f = ang * 7.0 / (2 * math.pi)
            streak = 0.5 + 0.5 * math.cos(2 * math.pi * f)
            lv = 1.0 - (0.05 + 0.03 * math.sin(math.floor(f + 0.5) * 2.3 + centre[0])) * streak
        else:
            along, across = (co.x, co.z) if kind == "x" else (co.y, co.z)
            f = across * 0.95 + 0.25 * math.sin(along * 0.35) + 0.3 * noise.noise(Vector((along * 0.12, 3.3, 0.0)))
            streak = _smooth(0.35, 1.0, math.cos(2 * math.pi * f))
            lv = 1.0 - 0.12 * streak
            # clear-coat: a broad soft reflection band across the upper part of the vertical faces
            if band is not None and abs(n.z) < 0.5:
                lv *= 1.0 + 0.1 * math.exp(-((co.z - band) / 0.35) ** 2)
            # rounded edges catch the light (thin bevel highlight)
            ax = max(abs(n.x), abs(n.y), abs(n.z))
            bevel = _smooth(0.02, 0.2, 1.0 - ax)
        hn = Vector((n.x, n.y, 0.0))
        sheen = 0.0
        if hn.length > 1e-3:
            sheen = _smooth(0.55, 0.95, hn.normalized().dot(KEY_H)) * min(1.0, hn.length)
        v = base * lv * (1.0 + (0.22 if kind == "leg" else 0.1) * sheen) * (1.0 + 0.28 * bevel)
        return (BAKED_TINT[0] * v, BAKED_TINT[1] * v, BAKED_TINT[2] * v)
    return fn


# leg turning (radius, height above the floor): fat toy turning with a bun foot, an onion belly, round
# beads and soft coves, flaring into the square block
LEG_PROFILE = [
    (0.0, 0.0), (0.5, 0.0), (0.66, 0.04), (0.76, 0.14), (0.8, 0.28), (0.78, 0.42), (0.71, 0.54), (0.61, 0.62),
    (0.54, 0.7), (0.53, 0.8), (0.6, 0.88), (0.665, 1.03), (0.6, 1.18), (0.53, 1.26),
    (0.5, 1.45), (0.52, 1.9), (0.59, 2.45), (0.68, 3.0), (0.74, 3.5), (0.75, 3.85), (0.72, 4.25),
    (0.64, 4.7), (0.55, 5.1), (0.5, 5.38), (0.53, 5.55), (0.63, 5.68), (0.70, 5.885),
    (0.63, 6.08), (0.53, 6.18), (0.46, 6.28), (0.45, 6.38), (0.5, 6.46), (0.6, 6.52), (0.645, 6.6),
    (0.645, 6.68), (0.6, 6.76), (0.5, 6.82), (0.47, 6.9), (0.54, 7.08), (0.64, 7.26), (0.68, 7.36), (0.0, 7.4),
]


def table():
    GRAIN.clear()
    top_z = TABLE_Z
    under = top_z - TABLE_T
    # ---- top: planks (lit, live shadows)
    for pk in range(N_PLANK):
        o = _plank(pk, top_z)
        K.add(o, "lit", "lit", "wood_honey", tint=lambda co, n, pk=pk: _grain(co, n, pk))

    # ---- legs: square blocks flush with the apron, fat turned legs below
    LX, LY = TABLE_X - 1.35, TABLE_Y - 1.35
    BW = 0.76                       # block half-width
    ap_h = 1.5
    blk_z0 = under - ap_h - 0.38   # the square block shows below the apron before the turning starts
    H = blk_z0 - FLOOR_Z
    top_h = LEG_PROFILE[-2][1]
    prof = [(r, FLOOR_Z + h * (H / top_h if h > 1.3 else 1.0)) for (r, h) in LEG_PROFILE[:-1]]
    prof.append((0.0, blk_z0 + 0.05))
    for sx in (-1, 1):
        for sy in (-1, 1):
            cx, cy = sx * LX, sy * LY
            leg = K.lathe_at("table_leg", prof, (cx, cy, 0), seg=16)
            K.add(leg, "baked", "near", "wood_honey", tint=_baked(1.15, "leg", (cx, cy)))
            blk = K.rbox("table_legblock", (2 * BW, 2 * BW, under - blk_z0 + 0.02), (cx, cy, (under + blk_z0) / 2 + 0.01),
                         r=0.1, seg=2, step=None)
            K.add(blk, "baked", "near", "wood_honey", tint=_baked(1.45, "y"))

    # ---- apron: boards between the blocks with a bead along the bottom; a cutlery drawer in each end
    at = 0.34
    az = under - ap_h / 2 + 0.01
    oy = LY + BW - 0.03 - at / 2      # aprons: outer face a hair inside the block faces (flush corner)
    ox = LX + BW - 0.03 - at / 2
    lift = 1.42                      # under the overhang the bake is dim; lift the albedo toward the top's honey
    for s in (-1, 1):
        a = K.rbox("table_apron", (2 * LX, at, ap_h), (0, s * oy, az), r=0.09, seg=2, steps=(1.4, None, 0.25))
        K.add(a, "baked", "near", "wood_honey", tint=_baked(lift, "x", band=az + 0.3))
        b = K.rbox("table_apron", (at, 2 * LY, ap_h), (s * ox, 0, az), r=0.09, seg=2, steps=(None, 1.4, 0.25))
        K.add(b, "baked", "near", "wood_honey", tint=_baked(lift, "y", band=az + 0.3))
        # bead moulding along the bottom outer edge
        fy = s * (oy + at / 2)
        bead = K.rcyl("table_bead", 0.075, 2 * LX - 2 * BW + 0.1, (0, fy - s * 0.01, under - ap_h + 0.07), r=0.03, seg=8,
                      steps=1, axis="X")
        K.add(bead, "baked", "near", "wood_honey", tint=_baked(lift * 1.05, "x"))
        fx = s * (ox + at / 2)
        bead = K.rcyl("table_bead", 0.075, 2 * LY - 2 * BW + 0.1, (fx - s * 0.01, 0, under - ap_h + 0.07), r=0.03, seg=8,
                      steps=1, axis="Y")
        K.add(bead, "baked", "near", "wood_honey", tint=_baked(lift * 1.05, "y"))
        # cutlery drawer in the end apron: front proud of the apron, fielded panel, mushroom knob
        dw, dh = 3.6, 0.98
        dfx = fx + s * 0.06
        d = K.rbox("table_drawer", (0.16, dw, dh), (dfx, 0, az + 0.02), r=0.07, seg=2, step=0.6)
        K.add(d, "baked", "near", "wood_honey", tint=_baked(lift, "y", band=az + 0.25))
        pnl = K.rbox("table_drawer", (0.1, dw - 0.42, dh - 0.36), (dfx + s * 0.07, 0, az + 0.02), r=0.06, seg=2, step=1.2)
        K.add(pnl, "baked", "near", "wood_honey", tint=_baked(lift * 1.04, "y", band=az + 0.2))
        kprof = [(0.1, 0.0), (0.085, 0.07), (0.12, 0.13), (0.18, 0.18), (0.21, 0.24), (0.2, 0.29), (0.15, 0.33), (0.0, 0.35)]
        knob = K.lathe_at("table_knob", kprof, (0, 0, 0), seg=18)
        S.transform(knob, (0, 0, 0), (0, 90 * s, 0))
        S.transform(knob, (dfx + s * 0.12, 0, az + 0.02))
        K.add(knob, "baked", "near", "wood_honey", tint=_baked(lift * 0.78, "leg", (0.0, 0.0)))
