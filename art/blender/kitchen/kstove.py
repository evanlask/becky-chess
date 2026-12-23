"""kstove: the retro enamel stove in the +Y wall run's stove block (kfurniture.ISLAND; cabinet_run calls stove()
for a "stove" section).

Appends (mesh, swatch, tint) parts in the cabinet-run local frame: u along +x, front face at y=0 facing -y.
The teapot (kkettle) sits on the front-right burner, so burner centres (w*0.28/0.72, depth*0.3/0.7) and
the grate-top height (top_z + 0.22) must stay where they are. The days-since placard (kfurniture.island)
hangs on the backguard's front face at y = depth - 0.6, so that face stays there. Nothing reaches further
forward than the oven-bar handle (y ~ -0.8): the string lights hang just in front of the run.

A 1950s enamel range in the vinyl-toy style: a soft rounded cream body ringed by a chrome cooktop rail,
four chrome drip bowls with cast-iron burner heads, glossy black caps and cast grates (big front
burners, small back ones so they clear the backguard), a raised control panel with chrome-skirted red
knobs and a chrome badge, an oven door with a chrome-framed window and a chrome bar handle on standoffs,
a red storage drawer, and an arched backguard crowned by a chrome-rimmed clock (hands at 10:10).

kitchen_baked is unlit at runtime, so gloss is faked in the Col tint (it survives the bake): a soft
specular lobe on the half vector between the key sun and the Mustard seat's view (the only seat that
sees the stove); chrome and the oven glass are painted as reflections and divided by a model of the baked
light (_lmodel) so the warm diffuse bake doesn't flatten them. cabinet_run places the parts before it
paints them, so the tints see world-space normals and positions (the glass tint finds its own frame).
"""
from __future__ import annotations

import math

import bmesh
from mathutils import Vector, noise

import kcommon as K

S = K.S

GRATE_TOP = 0.22      # grate tops at top_z + 0.22: the kettle's flat bottom rests there

# fake specular: half vector between the key sun and the Mustard seat's view of the stove
_SUN = Vector((0.539, -0.196, 0.819))
_VIEW = Vector((0.29, -0.90, 0.33))   # stove at x ~ -9.6 in the +Y run, seen from the Mustard seat
_H = (_SUN.normalized() + _VIEW.normalized()).normalized()


def _gloss(strength=0.4, power=12.0, sheen=0.08, base=1.0, var=0.0, seed=0):
    off = Vector((seed * 3.1, seed * 1.7, seed * 2.3))

    def fn(co, n):
        d = max(0.0, n.dot(_H))
        v = base + strength * d ** power + sheen * d ** 2
        if var:
            v *= 1.0 + var * noise.noise(co * 0.6 + off)
        return (v, v, v)
    return fn


# Baked light L by normal (measured on the stove in the kitchen bake): warm, ~1.4 on tops,
# ~1.0 on fronts, ~0.5 underneath. Display = swatch * tint * L, so a tint divided by this model paints a
# reflection that doesn't depend on the diffuse light (chrome / glass), and cancels the warm cast.
_LW = (1.0, 0.79, 0.54)


def _lmodel(n):
    m = 1.0 + 0.42 * max(0.0, n.z) - 0.5 * max(0.0, -n.z) + 0.25 * max(0.0, n.x) - 0.32 * max(0.0, -n.x) - 0.4 * max(0.0, n.y)
    m = max(0.35, m)
    return (m * _LW[0], m * _LW[1], m * _LW[2])


_PAL_CHROME = (0.584, 0.610, 0.637)       # "chrome" swatch #C9CDD1, linear


def _chrome(spec=1.6, power=36.0, lift=0.0, zg=None):
    """Toy chrome reads by its reflections, painted on the view-reflected direction R: a bright cool sky
    above, a crisp step down to a dark horizon core, a warmer floor bounce below, and a hot specular
    streak. The tint is divided by the light model so the warm diffuse bake doesn't turn it beige.
    zg=(z0, z1, amount): flat front faces (which would all sit in the dark core) get a top-bright gradient."""
    V = _VIEW.normalized()

    def fn(co, n):
        n = n.normalized()
        h = (2.0 * n.dot(V) * n - V).z
        if h >= 0.08:
            r = 0.16 + 0.9 * _smooth01((h - 0.08) / 0.4)
        elif h >= -0.5:
            r = 0.16 - 0.08 * _smooth01((0.08 - h) / 0.3)
        else:
            r = 0.08 + 0.34 * _smooth01((-0.5 - h) / 0.4)
        r += lift
        if zg and n.y < -0.5:
            r = max(0.03, r + zg[2] * (_smooth01((co.z - zg[0]) / (zg[1] - zg[0])) - 0.3))
        d = max(0.0, n.dot(_H))
        sp = spec * d ** power
        warm = 1.0 if h < -0.5 else 0.0
        tgt = ((r * (0.93 + 0.12 * warm) + sp), (r * (0.98 + 0.0 * warm) + sp), (r * (1.07 - 0.2 * warm) + sp))
        L = _lmodel(n)
        return tuple(tgt[k] / (_PAL_CHROME[k] * L[k]) for k in range(3))
    return fn


def _enamel(strength=0.75, power=16.0, var=0.0, seed=0, base=0.95, zg=None, coat=0.3):
    """Glossy enamel: a crisp lobe on the edges that face the sun/seat half vector, a broad sheen, and a slight
    darkening where the surface turns away from the Mustard seat so rounded edges read as rounded.
    zg=(z0, z1, amount): flat front faces get a top-bright sky-reflection gradient between z0 and z1.
    coat: a clearcoat band where the view-reflected ray turns up to the bright sky (rounded top edges and corners),
    and tops are lifted by the ratio of front to top baked light so the cooktop deck matches the fronts."""
    off = Vector((seed * 3.1, seed * 1.7, seed * 2.3))
    V = _VIEW.normalized()

    def fn(co, n):
        d = max(0.0, n.dot(_H))
        f = 1.0 - max(0.0, n.dot(V))
        v = base + strength * d ** power + 0.12 * d ** 3 - 0.14 * f * f
        if coat:
            h = (2.0 * n.dot(V) * n - V).z
            v += coat * _smooth01((h - 0.42) / 0.4) + 0.35 * d ** 40
            v *= 1.0 + 0.3 * max(0.0, n.z) ** 2        # tops bake ~0.64 vs fronts ~0.86
        if zg and n.y < -0.3:
            k = _smooth01((co.z - zg[0]) / (zg[1] - zg[0]))
            v *= 1.0 + zg[2] * (k * k - 0.35) * min(1.0, -n.y)
        if var:
            v *= 1.0 + var * noise.noise(co * 0.6 + off)
        return (v, v, v)
    return fn


def _smooth01(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


ENAMEL = _enamel(var=0.02, seed=17)
RED = _enamel(0.8, 14.0, base=1.0)
_PAL_IRON = (0.159, 0.178, 0.198)          # "steel_dark" swatch #6F757B, linear: more headroom than black_soft
IRON_SW = "steel_dark"


def _iron():
    """Satin cast iron: dark warm grey, a thin sky sheen on the rounded tops and a crisp specular tick."""
    V = _VIEW.normalized()

    def fn(co, n):
        n = n.normalized()
        h = (2.0 * n.dot(V) * n - V).z
        d = max(0.0, n.dot(_H))
        sh = _smooth01((h - 0.2) / 0.45)
        sp = d ** 30
        tgt = (0.032 + 0.13 * sh + 0.4 * sp, 0.026 + 0.12 * sh + 0.4 * sp, 0.021 + 0.11 * sh + 0.4 * sp)
        L = _lmodel(n)
        return tuple(tgt[k] / (_PAL_IRON[k] * L[k]) for k in range(3))
    return fn


IRON = _iron()
CAP = _gloss(0.9, 14.0, 0.12)
CHROME = _chrome()
BOWL = _chrome(spec=1.2, power=24.0, lift=-0.08)     # drip bowls: a touch darker so the black grates read on them
CHROME_SW = "chrome"


# ----------------------------------------------------------------------------------------------
# small geometry helpers
# ----------------------------------------------------------------------------------------------
def _lathe_front(name, prof, center, seg=16, phase=0.0, face_front=False):
    """Lathe whose axis points to the front (-Y): profile z = distance out of the face at center.
    face_front: an open disc/dish whose normals must face the viewer (recalc can't tell on open shells)."""
    o = S.lathe(name, prof, segments=seg, cap_bottom=False, cap_top=False, phase=phase)
    S.transform(o, (0, 0, 0), (90, 0, 0))
    S.transform(o, center)
    if face_front:
        me = o.data
        if sum(p.normal.y * p.area for p in me.polygons) > 0:
            for p in me.polygons:
                p.flip()
            me.update()
    return o


def _face_front(o):
    """Open single-sided sheets facing the viewer (-Y): recalc can't orient open shells reliably."""
    me = o.data
    if sum(p.normal.y * p.area for p in me.polygons) > 0:
        for p in me.polygons:
            p.flip()
        me.update()
    return o


def _lathe_up(name, prof, center, seg=24):
    o = S.lathe(name, prof, segments=seg, cap_bottom=False, cap_top=False)
    S.transform(o, center)
    return o


def _rrect(x0, x1, z0, z1, r, n_arc=4, step=None):
    """Closed rounded-rectangle path (counter-clockwise in x/z), optional extra points on the straights."""
    pts = []
    corners = [((x1 - r, z0 + r), -90), ((x1 - r, z1 - r), 0), ((x0 + r, z1 - r), 90), ((x0 + r, z0 + r), 180)]
    for (cx, cz), a0 in corners:
        for i in range(n_arc + 1):
            a = math.radians(a0 + 90 * i / n_arc)
            pts.append((cx + r * math.cos(a), cz + r * math.sin(a)))
    if step:
        out = []
        for i, p in enumerate(pts):
            q = pts[(i + 1) % len(pts)]
            out.append(p)
            L = math.hypot(q[0] - p[0], q[1] - p[1])
            k = int(L / step)
            for j in range(1, k + 1):
                t = j / (k + 1)
                out.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
        pts = out
    return pts


def _densify(pts, step):
    out = [pts[0]]
    for p, q in zip(pts, pts[1:]):
        L = (q - p).length
        k = int(L / step)
        for j in range(1, k + 1):
            out.append(p.lerp(q, j / (k + 1)))
        out.append(q)
    return out


def _slab(name, outline, y0, y1, bevel=0.1, bseg=2, cut=0.6):
    """Extrude an x/z outline (counter-clockwise seen from the front) from y0 (front) to y1 (back) and
    round its silhouette edges. Bisected on a grid so the vertex-light bake has room for gradients."""
    bm = bmesh.new()
    vf = [bm.verts.new((x, y0, z)) for x, z in outline]
    face = bm.faces.new(vf)
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    nv = [g for g in ext["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=nv, vec=(0, y1 - y0, 0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.link_faces[0].normal.angle(e.link_faces[1].normal, 0) > 0.9]
    bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=bseg, profile=0.5, affect="EDGES", clamp_overlap=True)
    xs = [x for x, _ in outline]
    zs = [z for _, z in outline]
    for ax, lo, hi in ((0, min(xs), max(xs)), (2, min(zs), max(zs))):
        n = max(1, int((hi - lo) / cut))
        K._bisect_at(bm, ax, [lo + (hi - lo) * i / n for i in range(1, n)])
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4], quad_method="BEAUTY", ngon_method="BEAUTY")
    return K._to_obj(name, bm)


# ----------------------------------------------------------------------------------------------
# burners: chrome drip bowl, cast-iron head, glossy black cap, cast grate (ring + fingers + legs)
# ----------------------------------------------------------------------------------------------
def _burner(parts, cx, cy, t, big, hidden=False, covered=False):
    """hidden: a pot/kettle stands on it (cheaper bowl; no cap under the kettle's flat base).
    covered: the stockpot (r 1.25) hides it completely, so only the drip bowl is kept (for the gap under the pot)."""
    R = 0.8 if big else 0.56          # drip bowl (back ones clear the backguard face at depth - 0.6)
    rg = 0.75 if big else 0.48        # grate ring (the kettle's base sits on the front-right one)
    rh = 0.24 if big else 0.17        # burner head
    rc = 0.28 if big else 0.2         # cap
    seg = (32 if big else 26) if not hidden else (18 if big else 16)
    bowl = [(0.0, t + 0.035), (R - 0.13, t + 0.045), (R - 0.06, t + 0.075),
            (R - 0.025, t + 0.098), (R + 0.005, t + 0.095), (R + 0.02, t + 0.05), (R + 0.02, t - 0.01)]
    if hidden:
        bowl = bowl[:-1]
    parts.append((_lathe_up("stove_bowl", bowl, (cx, cy, 0), 12 if covered else seg), CHROME_SW, BOWL))
    if covered:
        return
    if not hidden:
        # cast burner head flaring into a glossy cap that overhangs it (one lathe)
        cap = [(rh + 0.03, t + 0.03), (rh, t + 0.055), (rh, t + 0.09), (rc, t + 0.105), (rc - 0.015, t + 0.135),
               (rc * 0.68, t + 0.16), (0.0, t + 0.171)]
        parts.append((_lathe_up("stove_cap", cap, (cx, cy, 0), 16 if hidden else 24), "black_soft", CAP))
    # grate ring: a squarish cast section (6 sides), top exactly at the grate-top height
    ring = S.torus("stove_grate", rg, 0.08, seg_u=seg, seg_v=6)
    for v in ring.data.vertices:
        v.co.z *= 0.95
    S.transform(ring, (cx, cy, t + GRATE_TOP - 0.076), (0, 0, 30.0))
    parts.append((ring, IRON_SW, IRON))
    for k in range(4):
        a = 45.0 + 90.0 * k
        # fingers run from over the cap out past the ring as lugs, so the grate reads even half hidden
        r0, r1 = rc + 0.05, rg + 0.13
        fin = K.rbox("stove_grate_finger", (r1 - r0, 0.11, 0.085), ((r0 + r1) / 2, 0, t + GRATE_TOP - 0.0545), r=0.04, seg=1)   # 0.012 under the ring top
        # a slim leg turned 45 deg (an edge to the viewer reads rounder than a flat block face) tapering into the bowl
        leg = K.rbox("stove_grate_leg", (0.075, 0.075, 0.13), (0, 0, 0), r=0.0)
        for v in leg.data.vertices:
            if v.co.z < 0:
                v.co.x *= 0.6
                v.co.y *= 0.6
        S.transform(leg, (rg + 0.07, 0, t + 0.1), (0, 0, 45.0))
        for o in (fin, leg):
            S.transform(o, (cx, cy, 0), (0, 0, a))
            parts.append((o, IRON_SW, IRON))


# ----------------------------------------------------------------------------------------------
# control panel bits
# ----------------------------------------------------------------------------------------------
def _knob(parts, x, yf, z, turn):
    # chrome skirt (its centre hides under the knob, so the lathe stops at r 0.22)
    skirt = [(0.33, -0.01), (0.353, 0.016), (0.33, 0.046), (0.22, 0.063)]
    parts.append((_lathe_front("stove_knob_skirt", skirt, (x, yf, z), 40), CHROME_SW, CHROME))
    # a flared base under a domed grip
    body = [(0.25, 0.035), (0.255, 0.075), (0.205, 0.12), (0.2, 0.27), (0.175, 0.33), (0.0, 0.352)]
    kb = S.lathe("stove_knob", body, segments=28, cap_bottom=False, cap_top=False)
    S.transform(kb, (0, 0, 0), (90, 0, 0))
    S.transform(kb, (x, yf, z))
    parts.append((kb, "enamel_red", RED))
    # raised grip bar across the face, turned a little per knob
    bar = K.rbox("stove_knob_bar", (0.07, 0.07, 0.3), (0, 0, 0), r=0.03, seg=1)
    S.transform(bar, (0, 0, 0), (0, turn, 0))
    S.transform(bar, (x, yf - 0.36, z))
    parts.append((bar, "mug_cream", _gloss(0.4, 10.0, 0.05)))


def _clock(parts, x, yf, z, r):
    """Chrome-rimmed backguard clock, hands at 10:10."""
    bez = [(r + 0.02, -0.01), (r + 0.07, 0.03), (r + 0.075, 0.08), (r + 0.04, 0.125), (r - 0.02, 0.12),
           (r - 0.06, 0.07)]
    parts.append((_lathe_front("stove_clock_bezel", bez, (x, yf, z), 32), CHROME_SW, CHROME))
    # extra rings: the bake samples light at vertices, and the pin / bezel lip shade the centre and rim ones
    face = [(0.0, 0.06), (0.1, 0.06), (r * 0.5, 0.06), (r - 0.12, 0.06), (r - 0.05, 0.06), (r - 0.04, 0.045)]
    parts.append((_lathe_front("stove_clock_face", face, (x, yf, z), 24, face_front=True), "clock_face", _gloss(0.25, 10.0, 0.05)))
    yh = yf - 0.08                       # ticks 0.01 off the face, hands stepped 0.005 apart
    for k in range(12):
        a = math.radians(90 - 30 * k)
        big = k % 3 == 0
        rr = r - (0.13 if big else 0.11)
        L = 0.09 if big else 0.045
        tk = K.rbox("stove_clock_tick", (0.035 if big else 0.03, 0.02, L), (0, 0, 0), r=0.0)
        S.transform(tk, (0, 0, 0), (0, 90 - math.degrees(a), 0))
        S.transform(tk, (x + rr * math.cos(a), yh, z + rr * math.sin(a)))
        parts.append((tk, "black_soft" if big else "toekick", None))
    for ang, L, wd, sw, hy in ((-60.0, r * 0.52, 0.06, "black_soft", yf - 0.1), (60.0, r * 0.74, 0.045, "black_soft", yf - 0.13)):
        # 10:10 -> hour hand up-left, minute hand up-right
        hd = K.rbox("stove_clock_hand", (wd, 0.025, L), (0, 0, L / 2 - 0.04), r=0.012, seg=1)
        S.transform(hd, (0, 0, 0), (0, ang, 0))
        S.transform(hd, (x, hy, z))
        parts.append((hd, sw, None))
    pin = _lathe_front("stove_clock_pin", [(0.0, 0.0), (0.05, 0.0), (0.05, 0.03), (0.0, 0.05)], (x, yf - 0.1, z), 10)
    parts.append((pin, "enamel_red", RED))


# ----------------------------------------------------------------------------------------------
def stove(parts, u0, w, depth, top_z, body_z0, backguard=True):
    cx = u0 + w / 2
    # body: soft rounded enamel box (front at y = 0.05). Its front is almost all covered by the panel, door
    # and drawer, so it only gets bake grid cuts across x and y (top + rails), not up the height.
    body = K.rbox("stove_body", (w - 0.1, depth - 0.1, top_z - body_z0), (cx, depth / 2, (top_z + body_z0) / 2),
                  r=0.4, seg=4, steps=(1.7, 1.6, 4.0))
    parts.append((body, "enamel", ENAMEL))

    # chrome cooktop rail: a U round the front and sides, back ends die into the backguard
    ins, rr = 0.24, 0.42
    xa, xb, yb = u0 + 0.05 + ins, u0 + w - 0.05 - ins, depth - 0.62
    yf = 0.05 + ins
    path = [Vector((xa, yb, 0)), Vector((xa, yf + rr, 0))]
    for i in range(1, 6):
        a = math.radians(180 + 90 * i / 6)
        path.append(Vector((xa + rr + rr * math.cos(a), yf + rr + rr * math.sin(a), 0)))
    path += [Vector((xa + rr, yf, 0)), Vector((xb - rr, yf, 0))]
    for i in range(1, 6):
        a = math.radians(270 + 90 * i / 6)
        path.append(Vector((xb - rr + rr * math.cos(a), yf + rr + rr * math.sin(a), 0)))
    path += [Vector((xb, yf + rr, 0)), Vector((xb, yb, 0))]
    path = [p + Vector((0, 0, top_z - 0.005)) for p in _densify(path, 1.2)]
    parts.append((S.tube("stove_rail", path, 0.075, segments=8, caps=False, flatten=1.0), CHROME_SW, CHROME))

    # burners (centres fixed: the stockpot stands on the back-left one, the kettle on the front-right)
    for (fx, fy) in [(0.28, 0.3), (0.72, 0.3), (0.28, 0.7), (0.72, 0.7)]:
        _burner(parts, u0 + w * fx, depth * fy, top_z, big=fy < 0.5, hidden=(fx, fy) in ((0.72, 0.3), (0.28, 0.7)),
                covered=(fx, fy) == (0.28, 0.7))

    # raised control panel with chrome trim strip beneath, red knobs, chrome badge
    cp0, cp1 = top_z - 1.55, top_z - 0.3
    panel = K.rbox("stove_panel", (w - 0.8, 0.16, cp1 - cp0), (cx, 0.0, (cp0 + cp1) / 2), r=0.07, seg=2, step=1.2)
    parts.append((panel, "enamel", _enamel(var=0.02, seed=17, zg=(cp0, cp1, 0.22))))
    trim = S.tube("stove_trim", [Vector((x, -0.03, cp0 - 0.1)) for x in
                                 [u0 + 0.5 + (w - 1.0) * i / 6 for i in range(7)]], 0.06, segments=10, caps=True, cap_rings=2)
    parts.append((trim, CHROME_SW, CHROME))
    kz = (cp0 + cp1) / 2
    for fx, turn in ((0.12, -25.0), (0.27, 10.0), (0.73, -10.0), (0.88, 30.0)):
        _knob(parts, u0 + w * fx, -0.08, kz, turn)
    # a flat-faced plate (a thin rbox is all bevel, so its chrome had no front to paint a gradient on)
    badge = _slab("stove_badge", _rrect(cx - 0.65, cx + 0.65, kz - 0.25, kz + 0.25, 0.12, 3), -0.14, -0.05,
                  bevel=0.035, bseg=2, cut=0.7)
    parts.append((badge, CHROME_SW, _chrome(lift=0.04, zg=(kz - 0.22, kz + 0.25, 0.6))))
    inlay = K.rbox("stove_badge_inlay", (1.1, 0.06, 0.32), (cx, -0.13, kz), r=0.08, seg=2)
    parts.append((inlay, "enamel_red", RED))
    for dx in (-0.33, 0.0, 0.33):                     # three little chrome studs on the inlay
        st = _lathe_front("stove_badge_stud", [(0.0, 0.0), (0.062, 0.0), (0.05, 0.032), (0.0, 0.048)],
                          (cx + dx, -0.148, kz), 22)   # base 0.012 into the inlay (coplanar)
        parts.append((st, CHROME_SW, CHROME))

    # oven door: a pillowed enamel panel (its face swells 0.05 forward inside a 0.6 roll-off from the edges)
    dz0, dz1 = body_z0 + 2.4, cp0 - 0.22
    dx0, dx1 = u0 + 0.375, u0 + w - 0.375
    dback, dfront = 0.07, -0.22
    PIL, ROLL = 0.07, 0.6

    def pillow(x, z):
        return PIL * _smooth01(min(x - dx0, dx1 - x, z - dz0, dz1 - z) / ROLL)

    def ladder(a, b, inner=2.2):
        pts = [a + 0.3, a + 0.6, b - 0.6, b - 0.3]
        n = max(1, int((b - a - 1.6) / inner))
        pts += [a + 0.8 + (b - a - 1.6) * k / n for k in range(n + 1)]
        return sorted(pts)
    door = K.rbox("stove_door", (dx1 - dx0, dback - dfront, dz1 - dz0), (cx, (dback + dfront) / 2, (dz0 + dz1) / 2),
                  r=0.22, seg=2, cuts=(ladder(dx0, dx1), None, ladder(dz0, dz1)))
    for v in door.data.vertices:
        if v.co.y < dfront + 1e-4:
            v.co.y -= pillow(v.co.x, v.co.z)
    door_en = _enamel(var=0.02, seed=17, zg=(dz0, dz1, 0.22))
    hz = dz1 - 0.45                          # handle height

    def door_tint(co, n):
        # the bar's cast shadow is lit only by the bluish sky; warm it back toward the enamel
        r, g, b = door_en(co, n)
        r, g, b = r * 1.03, g * 1.03, b * 1.04       # a hair cleaner than the body so the door separates
        k = math.exp(-((co.z - (hz - 0.2)) / 0.3) ** 2) if n.y < -0.3 else 0.0
        return (r * (1.0 + 0.1 * k), g * (1.0 + 0.04 * k), b * (1.0 - 0.14 * k))
    parts.append((door, "enamel", door_tint))

    # shadow reveal: a dark gap ring just proud of the body round the door, so the door reads as a separate panel
    outer = _rrect(dx0 - 0.1, dx1 + 0.1, dz0 - 0.1, dz1 + 0.1, 0.32, 4)
    inner = _rrect(dx0 + 0.06, dx1 - 0.06, dz0 + 0.06, dz1 - 0.06, 0.16, 4)
    bm = bmesh.new()
    vo = [bm.verts.new((x, 0.025, z)) for x, z in outer]      # 0.025 proud of the body front
    vi = [bm.verts.new((x, 0.025, z)) for x, z in inner]
    for k in range(len(vo)):
        k2 = (k + 1) % len(vo)
        bm.faces.new((vo[k], vo[k2], vi[k2], vi[k]))
    parts.append((_face_front(K._to_obj("stove_door_reveal", bm)), "toekick", (0.36, 0.33, 0.32)))

    # window: a proud chrome frame, a rounded black gasket stepping 0.14 back to smoked amber glass
    wz0, wz1 = dz0 + (dz1 - dz0) * 0.3, dz0 + (dz1 - dz0) * 0.74
    wx0, wx1 = u0 + 1.25, u0 + w - 1.25
    face = dfront - PIL                     # door face on the pillow plateau
    gy = face - 0.03                        # the glass sits just proud of the door face, deep inside the frame
    fy = face - 0.09                        # frame tube centre (its back touches the door)
    W, H = wx1 - wx0, wz1 - wz0
    # glass: a coarse single-sided grid (its edge hides under the gasket). It only carries slow gradients; the
    # vertex bake's light varies a little per vertex, and a dense grid turned that into blotches
    gx0, gx1, gz0, gz1 = wx0 + 0.15, wx1 - 0.15, wz0 + 0.15, wz1 - 0.15
    NX, NZ = 8, 6
    bm = bmesh.new()
    gv = [[bm.verts.new((gx0 + (gx1 - gx0) * i / NX, gy, gz0 + (gz1 - gz0) * j / NZ)) for j in range(NZ + 1)]
          for i in range(NX + 1)]
    for i in range(NX):
        for j in range(NZ):
            bm.faces.new((gv[i][j], gv[i + 1][j], gv[i + 1][j + 1], gv[i][j + 1]))
    glass = _face_front(K._to_obj("stove_win", bm))
    # local frame of the glass from three corner vertices, so the tints work wherever cabinet_run places it
    i00, i10, i01 = 0, NX * (NZ + 1), NZ
    ref = {}

    def local_xz(co):
        if not ref:
            vs = glass.data.vertices
            mw = glass.matrix_world
            o, ex, ez = (mw @ vs[i00].co), (mw @ vs[i10].co), (mw @ vs[i01].co)
            ref.update(o=o, ex=ex - o, ez=ez - o)
        d = co - ref["o"]
        return (gx0 + d.dot(ref["ex"]) / ref["ex"].length_squared * (gx1 - gx0),
                gz0 + d.dot(ref["ez"]) / ref["ez"].length_squared * (gz1 - gz0))

    def pane(x, z):
        """Target display colour of the bare glass: deep smoked amber, the room faintly reflected toward the
        top, and a warm oven glow low in the middle (under the rack)."""
        s, t = (x - wx0) / W, max(0.0, min(1.0, (z - wz0) / H))
        room = t * t * 0.05
        glow = math.exp(-((s - 0.5) / 0.34) ** 2) * math.exp(-((t - 0.16) / 0.26) ** 2)
        return (0.032 + room + 0.24 * glow, 0.02 + room * 0.95 + 0.09 * glow, 0.011 + room * 0.9 + 0.022 * glow)

    LG = (0.98, 0.78, 0.53)                   # baked light on the door front (see _LW)

    def glass_tint(co, n):
        x, z = local_xz(co)
        c = pane(x, z)
        return tuple(c[k] / LG[k] for k in range(3))
    parts.append((glass, "white", glass_tint))

    # one soft diagonal highlight across the upper-left corner: a strip of 5 parallel lines laid on the glass;
    # its outer lines carry the bare-glass colour, so it fades into the pane, and its ends hide under the gasket
    zL, xT, a_ = gz1 - 1.35, gx0 + 1.75, 0.27
    lines = []
    bm = bmesh.new()
    for k in (-2, -1, 0, 1, 2):
        p0 = Vector((gx0, gy - 0.012, zL + k * a_))       # 0.012 off the pane (0.004 z-fought at range)
        p1 = Vector((xT - k * a_ * 1.7 / 1.3, gy - 0.012, gz1))
        lines.append([bm.verts.new(p0.lerp(p1, j / 3)) for j in range(4)])
    for la, lb in zip(lines, lines[1:]):
        for j in range(3):
            bm.faces.new((la[j], la[j + 1], lb[j + 1], lb[j]))
    hl = _face_front(K._to_obj("stove_win_glint", bm))
    dirv = Vector((1.7, 1.3)).normalized()
    nrm = Vector((-dirv.y, dirv.x))
    pitch = a_ * 1.3 / Vector((1.7, 1.3)).length   # perpendicular spacing of the lines

    def glint_tint(co, n):
        x, z = local_xz(co)
        q = Vector((x - gx0, z - zL))
        kk = q.dot(nrm) / pitch                      # -2 .. 2 across the strip
        along = q.dot(dirv) / Vector((1.7, 1.3)).length
        prof = (0.0, 0.35, 1.0, 0.35, 0.0)[max(0, min(4, int(round(kk)) + 2))]
        fade = 0.65 + 0.35 * math.sin(math.pi * max(0.0, min(1.0, along)))
        c = pane(x, z)
        hi = 0.2 * prof * fade
        return ((c[0] + hi * 0.92) / LG[0], (c[1] + hi * 0.97) / LG[1], (c[2] + hi * 1.05) / LG[2])
    parts.append((hl, "white", glint_tint))

    # oven rack seen through the glass: two chrome rods, dimmed and warmed by the smoked glass and the glow
    for t_ in (0.36, 0.24):
        zr = wz0 + H * t_
        rod = S.tube("stove_win_rack", [Vector((gx0 + 0.01, gy - 0.06, zr)), Vector((gx1 - 0.01, gy - 0.06, zr))],   # 0.02 clear of the glint
                     0.028, segments=6, caps=False)

        def rod_tint(co, n):
            c = CHROME(co, n)
            return (c[0] * 0.5, c[1] * 0.34, c[2] * 0.2)
        parts.append((rod, CHROME_SW, rod_tint))

    # gasket: two rounded steps from inside the chrome frame back down to the glass edge
    rings = [(0.035, fy - 0.06, 0.25), (0.1, face - 0.075, 0.2), (0.17, gy - 0.004, 0.13)]
    bm = bmesh.new()
    loops = [[bm.verts.new((x, yy, z)) for x, z in _rrect(wx0 + ins_, wx1 - ins_, wz0 + ins_, wz1 - ins_, rad, 4)]
             for ins_, yy, rad in rings]
    for la, lb in zip(loops, loops[1:]):
        for k in range(len(la)):
            k2 = (k + 1) % len(la)
            bm.faces.new((la[k], la[k2], lb[k2], lb[k]))
    parts.append((_face_front(K._to_obj("stove_win_gasket", bm)), IRON_SW, IRON))
    frame = S.tube("stove_win_frame", [Vector((x, fy, z)) for x, z in _rrect(wx0, wx1, wz0, wz1, 0.28, 5)],
                   0.085, segments=9, closed=True, caps=False)
    parts.append((frame, CHROME_SW, CHROME))

    # chrome bar handle on flared standoffs with rosettes
    hz = dz1 - 0.45
    ha, hb = u0 + 0.85, u0 + w - 0.85
    bar = S.tube("stove_bar", [Vector((ha + (hb - ha) * i / 5, -0.7, hz)) for i in range(6)], 0.1, segments=18, caps=True,
                 cap_rings=3)
    parts.append((bar, CHROME_SW, CHROME))
    for xx in (ha + 0.35, hb - 0.35):
        yd = dfront - pillow(xx, hz)
        post = S.tube("stove_bar_post", [Vector((xx, yd + 0.03, hz)), Vector((xx, -0.42, hz)), Vector((xx, -0.62, hz))],
                      0.065, segments=10, caps=False, radius_fn=lambda t: 1.0 + 0.25 * t)
        parts.append((post, CHROME_SW, CHROME))
        ros = _lathe_front("stove_bar_rosette", [(0.0, -0.07), (0.165, -0.07), (0.165, -0.02), (0.15, 0.035), (0.0, 0.065)],
                           (xx, yd, hz), 32)
        parts.append((ros, CHROME_SW, CHROME))

    # chrome kick strip between door and drawer
    rz0, rz1 = body_z0 + 0.3, dz0 - 0.25
    kick = S.tube("stove_kick", [Vector((u0 + 0.5 + (w - 1.0) * i / 4, -0.05, (dz0 + rz1) / 2)) for i in range(5)],
                  0.07, segments=10, caps=True, cap_rings=2)
    parts.append((kick, CHROME_SW, CHROME))
    # red storage drawer with a chrome pull
    dr = K.rbox("stove_drawer", (w - 0.75, 0.26, rz1 - rz0), (cx, -0.06, (rz0 + rz1) / 2), r=0.2, seg=3, steps=(1.2, None, None))
    parts.append((dr, "enamel_red", _enamel(0.8, 14.0, base=1.0, zg=(rz0, rz1, 0.16))))
    pz = (rz0 + rz1) / 2 + 0.2
    pull = S.tube("stove_pull", [Vector((cx - 1.0, -0.2, pz)), Vector((cx - 0.9, -0.42, pz)),
                                 Vector((cx + 0.9, -0.42, pz)), Vector((cx + 1.0, -0.2, pz))],
                  0.075, segments=10, caps=True, cap_rings=2)
    parts.append((pull, CHROME_SW, CHROME))

    if backguard:
        # arched backguard: front face stays at depth - 0.6 (the placard hangs there), 0.1 narrower than
        # the body so their side faces aren't coplanar; a chrome cap rail runs over the top and the crown
        hw = (w - 0.2) / 2
        zb, zt = top_z - 0.2, top_z + 2.4
        crown = [(-1.75, zt), (-1.45, zt + 0.07), (-1.22, zt + 0.36), (-0.95, zt + 0.74), (-0.6, zt + 0.95),
                 (-0.25, zt + 1.04), (0.0, zt + 1.05)]
        top = S.catmull_rom([Vector((x, z, 0)) for x, z in crown] +
                            [Vector((-x, z, 0)) for x, z in reversed(crown[:-1])], samples=20)
        rc = 0.32
        left = [(-hw, zb)] + [(-hw + rc - rc * math.cos(math.radians(90 * i / 4)), zt - rc + rc * math.sin(math.radians(90 * i / 4)))
                              for i in range(5)]
        right = [(hw - rc + rc * math.sin(math.radians(90 * i / 4)), zt - rc + rc * math.cos(math.radians(90 * i / 4)))
                 for i in range(5)] + [(hw, zb)]
        outline = left + [(p.x, p.y) for p in top] + right
        outline = [(cx + x, z) for x, z in reversed(outline)]       # counter-clockwise seen from the front
        bg = _slab("stove_backguard", outline, depth - 0.6, depth - 0.02, bevel=0.12, bseg=2, cut=1.9)
        parts.append((bg, "enamel", _enamel(var=0.02, seed=17, zg=(zb, zt + 1.05, 0.14))))
        # chrome cap rail following the top edge (outline minus the bottom corners)
        edge = [Vector((cx + x, depth - 0.52, z + 0.02)) for x, z in (left[1:] + [(p.x, p.y) for p in top] + right[:-1])]
        parts.append((S.tube("stove_cap_rail", edge, 0.095, segments=8, caps=True, cap_rings=2), CHROME_SW, CHROME))
        # chrome frame round the days-since placard (kfurniture: rim 5.2 x 2.1 centred at top_z + 1.1), open at the
        # bottom where it dies into the cooktop, so the placard reads as an inset backguard panel
        yfb = depth - 0.6
        fx0, fx1, fz1 = cx - 2.72, cx + 2.72, top_z + 1.1 + 1.05 + 0.12
        fr = 0.3
        fpath = [Vector((fx0, yfb - 0.04, top_z - 0.02)), Vector((fx0, yfb - 0.04, fz1 - fr))]
        for k in range(1, 5):
            a = math.radians(180 - 90 * k / 5)
            fpath.append(Vector((fx0 + fr + fr * math.cos(a), yfb - 0.04, fz1 - fr + fr * math.sin(a))))
        fpath += [Vector((fx0 + fr, yfb - 0.04, fz1)), Vector((fx1 - fr, yfb - 0.04, fz1))]
        for k in range(1, 5):
            a = math.radians(90 - 90 * k / 5)
            fpath.append(Vector((fx1 - fr + fr * math.cos(a), yfb - 0.04, fz1 - fr + fr * math.sin(a))))
        fpath += [Vector((fx1, yfb - 0.04, fz1 - fr)), Vector((fx1, yfb - 0.04, top_z - 0.02))]
        parts.append((S.tube("stove_sign_frame", _densify(fpath, 1.4), 0.07, segments=7, caps=False), CHROME_SW, CHROME))
        # raised enamel moulding just outside the chrome bead: the placard sits two steps down inside it
        mo, mr = 0.13, 0.1
        mpath = [Vector((fx0 - mo, yfb, top_z - 0.05)), Vector((fx0 - mo, yfb, fz1 - fr))]   # ends off the frame's plane
        for k in range(1, 5):
            a = math.radians(180 - 90 * k / 5)
            mpath.append(Vector((fx0 + fr + (fr + mo) * math.cos(a), yfb, fz1 - fr + (fr + mo) * math.sin(a))))
        mpath += [Vector((fx0 + fr, yfb, fz1 + mo)), Vector((fx1 - fr, yfb, fz1 + mo))]
        for k in range(1, 5):
            a = math.radians(90 - 90 * k / 5)
            mpath.append(Vector((fx1 - fr + (fr + mo) * math.cos(a), yfb, fz1 - fr + (fr + mo) * math.sin(a))))
        mpath += [Vector((fx1 + mo, yfb, fz1 - fr)), Vector((fx1 + mo, yfb, top_z - 0.05))]
        mould = S.tube("stove_sign_mould", _densify(mpath, 1.8), mr, segments=6, caps=False, flatten=1.0)
        for v in mould.data.vertices:              # squash it into a low half-round ridge (0.15 proud)
            v.co.y = yfb + (v.co.y - yfb) * 1.5
        parts.append((mould, "enamel", _enamel(var=0.02, seed=17)))
        _clock(parts, cx, depth - 0.6, zt + 0.57, 0.37)
    return parts
