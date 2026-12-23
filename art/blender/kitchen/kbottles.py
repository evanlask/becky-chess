"""kbottles: the giant team squeeze bottles standing behind each side (Mustard near, Ketchup far).

Plain, real-life diner squeeze bottles, just giant: a soft-plastic cylinder with a small rounded heel and
gently rounded shoulders, a short screw cap with a softly domed top, and a slim cone nozzle with a rounded
tip. Red ketchup, yellow mustard, each with a cap in a deeper shade of its own colour (as on the diner
counter). One plain cream label band wraps the whole body, with the team name printed on it twice (front
and back), so it reads from any side.

kitchen_baked is unlit (final = palette * Col * 2, Col = tint * baked light * 0.5), so everything that
should look glossy has its highlight painted into the tint: the coloured plastic uses the "white" swatch
with the team colour in the tint, which lets the hot spot and the softbox streak run toward white
instead of only toward a brighter red/yellow.

Everything is built around the origin (base at z = 0, front word facing -Y), rotated/placed, and only then
painted, so the gloss is evaluated with world-space normals against the opposite seat's view.

It registers through kprops' helpers, so the node contract is unchanged: anchor_squirt_<team> (squirt
FX origin at the nozzle tip, +Z) and clickable_bottle_<team>. team_bottle() returns the nozzle tip.
"""
from __future__ import annotations

import math
import os

import bpy
from mathutils import Vector

import bclib as B
import kcommon as K
import kprops as P
from kcommon import FLOOR_Z

S = K.S
empty = P.empty

# The bottle is drawn in design units (the original 10.75-tall bottle) and scaled down uniformly, so its
# proportions, cap and label stay as designed. At 10.75 the nozzle cropped off the top of both seat views;
# the seats show the whole bottle with the tip at <= ~8.4 above the floor.
SCALE = 0.765
R0 = 2.26               # body radius, design units
BOTTLE_R = R0 * SCALE   # 1.73
TIP_Z = 10.75 * SCALE   # nozzle tip, 8.22 above the floor
BAND_Z0, BAND_Z1 = 4.55 * SCALE, 6.95 * SCALE   # the wrap label, upper-middle of the barrel
BAND_T = 0.03           # label thickness off the body (absolute)
TEXT_OFF = 0.035        # lettering off the band (the band facets and the long letter triangles both sag
                        # inward a little; 0.035 keeps every point >= 0.02 clear, so no depth fight)
TEXT_HALF = 0.62 * SCALE  # half height of the band area kept clear of rings around the lettering
# the game's display font (also used by the board coordinates and kitchen signs); stock font if missing
LABEL_FONT = os.path.join(os.path.dirname(os.path.abspath(__file__)), *([".."] * 3),
                          "node_modules", "@fontsource", "luckiest-guy", "files", "luckiest-guy-latin-400-normal.woff")

# degrees the front word turns off the seat line (r6b: both bottles now stand clear beside the table,
# so the word faces the opposite seat straight on)
WORD_TURN = {}
SEAT = (0.0, 11.74, 14.3)           # the default seat camera (|y|, z) in Blender; mirrored per side
_SUN = Vector((0.539, -0.196, 0.819))  # light-rig key (three (0.539, 0.819, 0.196) -> Blender (x, -z, y))

TEAM = {
    # body, cap (a deeper shade of the same plastic), label ink
    "ketchup": ("#DA2A1F", "#B3170E", "#B3170E"),
    "mustard": ("#F2B705", "#D68A00", "#A34F00"),
}

# (r, z) control points, bottom to top
_BODY_CTRL = [
    # small rounded heel on the floor, a straight soft-plastic barrel, then a gentle round shoulder that
    # runs up under the cap
    (1.90, 0.0), (2.08, 0.04), (2.19, 0.14), (2.245, 0.34), (R0, 0.7), (R0, 2.5), (R0, 4.5),
    (R0, 6.6), (2.25, 7.05), (2.22, 7.45), (2.14, 7.8), (2.0, 8.08), (1.80, 8.32), (1.62, 8.47),
    (1.50, 8.55), (1.42, 8.58),
]
# screw cap: short and snug, slightly tapered wall, rounded edges, a softly domed top; the lower lip sits
# where the shoulder has rolled in to the cap's radius, so only a thin even reveal shows
_CAP_CTRL = [
    (1.40, 8.47), (1.55, 8.49), (1.61, 8.54), (1.625, 8.62), (1.612, 8.85), (1.595, 9.06), (1.56, 9.19),
    (1.47, 9.29), (1.25, 9.35), (0.90, 9.385), (0.62, 9.395),
]
# the nozzle: a little boss ring on the cap, then a slim slightly concave cone with a rounded tip
_NOZ_CTRL = [
    (0.66, 9.33), (0.64, 9.42), (0.58, 9.50), (0.50, 9.56), (0.43, 9.68), (0.35, 9.92), (0.27, 10.22),
    (0.205, 10.50), (0.165, 10.66), (0.13, 10.735), (0.07, 10.75), (0.0, 10.74),
]
_BODY_CTRL, _CAP_CTRL, _NOZ_CTRL = ([(r * SCALE, z * SCALE) for r, z in c] for c in (_BODY_CTRL, _CAP_CTRL, _NOZ_CTRL))


def _sample(ctrl, n, bend=0.6):
    """Smooth spline through ctrl [(r, z)], resampled to n points spaced by arc length + curvature."""
    dense = S.catmull_rom([Vector((r, z, 0.0)) for r, z in ctrl], samples=40 * len(ctrl))
    w = [0.0]
    for i in range(1, len(dense)):
        seg = (dense[i] - dense[i - 1]).length
        turn = 0.0
        if 0 < i < len(dense) - 1:
            a, b = dense[i] - dense[i - 1], dense[i + 1] - dense[i]
            if a.length > 1e-9 and b.length > 1e-9:
                turn = a.angle(b)
        w.append(w[-1] + seg + bend * turn)
    out = []
    j = 0
    for k in range(n):
        target = w[-1] * k / (n - 1)
        while j < len(w) - 2 and w[j + 1] < target:
            j += 1
        span = (w[j + 1] - w[j]) or 1.0
        t = min(1.0, max(0.0, (target - w[j]) / span))
        p = dense[j].lerp(dense[j + 1], t)
        out.append((p.x, p.y))
    return out


def _lin(hx):
    return B.hex_to_linear(hx)


# ----------------------------------------------------------------------------------------------
# Paint: gloss painted into the tint (kitchen_baked is unlit)
# ----------------------------------------------------------------------------------------------
class Gloss:
    """Painted highlights for the opposite seat's view: a vertical softbox streak where the key light
    reflects toward the seat, a fainter kicker on the other side, a broad hot spot and a skylight on the
    up-facing shoulders."""

    def __init__(self, center):
        cam = Vector((SEAT[0], -math.copysign(SEAT[1], center.y), SEAT[2]))
        self.V = (cam - center).normalized()
        self.H = (_SUN.normalized() + self.V).normalized()
        sh = Vector((_SUN.x, _SUN.y)).normalized()
        vh = Vector((self.V.x, self.V.y)).normalized()
        self.Hh = (sh + vh).normalized()
        # pull the streak a little toward the view so it sits inside the silhouette, not on the edge
        self.Hh = (self.Hh + 0.6 * vh).normalized()
        ang = math.atan2(vh.y, vh.x) - (math.atan2(self.Hh.y, self.Hh.x) - math.atan2(vh.y, vh.x)) * 2.2
        self.Hb = Vector((math.cos(ang), math.sin(ang)))

    def fn(self, base, hot=0.9, hp=80.0, streak=0.8, sp=60.0, sheen=0.1, rim=0.05, white=(2.45, 2.55, 2.7),
           shade=None, sky=0.08, band=0.22):
        """Tint = base colour (kept saturated: the broad sheen and rim only scale it) plus a narrow hot
        spot and a vertical softbox streak that blend toward an over-bright white (final = tint * light,
        so white > 1 survives the darker corners of the room)."""
        H, V, Hh, Hb = self.H, self.V, self.Hh, self.Hb

        def f(co, n):
            d = max(0.0, n.dot(H))
            nh = Vector((n.x, n.y))
            side = broad = 0.0
            if nh.length > 1e-6:
                nh.normalize()
                vert = max(0.0, 1.0 - abs(n.z)) ** 1.5
                c1, c2 = max(0.0, nh.dot(Hh)), max(0.0, nh.dot(Hb))
                core = lambda c: S.smoothstep(0.55, 1.0, c ** sp)  # noqa: E731  (a crisp white core)
                side = (streak * core(c1) + 0.4 * streak * core(c2)) * vert
                broad = max(0.0, nh.dot(Hh)) ** 6.0 * vert   # saturated glow around the streak
            k = min(0.95, hot * d ** hp + side + sky * S.smoothstep(0.45, 0.95, n.z))
            m = 1.0 + sheen * d ** 6 + band * broad + rim * (1.0 - max(0.0, n.dot(V))) ** 3
            if shade:
                m *= shade(co, n)
            c = [b * m for b in base]
            return tuple(ci + (wi - ci) * k for ci, wi in zip(c, white))
        return f


# ----------------------------------------------------------------------------------------------
# Geometry (local: base at the origin, front word facing -Y)
# ----------------------------------------------------------------------------------------------
def _body(team):
    prof = _sample(_BODY_CTRL, 19)
    # extra rings hugging the label edges: the bake darkens the body under the band, and without these
    # that shadow would bleed out across one long straight-barrel quad
    for z in (BAND_Z0 - 0.04, BAND_Z0 + 0.025, BAND_Z1 - 0.025, BAND_Z1 + 0.04):
        prof.append((BOTTLE_R, z))
    prof = sorted(prof, key=lambda p: p[1])
    prof = [(0.0, 0.0)] + prof + [(0.0, _BODY_CTRL[-1][1])]
    return K.lathe_at(team + "_bottle_body", prof, seg=56)


def _cap(team):
    prof = _sample(_CAP_CTRL, 12) + [(0.0, _CAP_CTRL[-1][1])]
    return K.lathe_at(team + "_bottle_cap", prof, seg=56)


def _nozzle(team):
    return K.lathe_at(team + "_bottle_nozzle", _sample(_NOZ_CTRL, 14), seg=28)


def _band(team):
    """A plain wrap label, slightly proud of the barrel, with softly rounded top and bottom edges."""
    z0, z1, t = BAND_Z0, BAND_Z1, BAND_T
    # no rings under the lettering (the letters would shadow those vertices in the bake and smudge the field):
    # rings only at the edges and just above/below the word, so the field shades as one even gradient
    zc = 0.5 * (z0 + z1)
    mid = [(BOTTLE_R + t, z) for z in (z0 + 0.035, z0 + 0.23, zc - TEXT_HALF, zc + TEXT_HALF, z1 - 0.23, z1 - 0.035)]
    prof = [(BOTTLE_R - 0.01, z0), (BOTTLE_R + 0.6 * t, z0 + 0.012)] + mid + [(BOTTLE_R + 0.6 * t, z1 - 0.012),
                                                                          (BOTTLE_R - 0.01, z1)]
    return K.lathe_at(team + "_bottle_band", prof, seg=56)


def _text_obj(name, body, size, spacing=1.0, res=2):
    """Flat (painted-on) text mesh, letters in XY."""
    cu = bpy.data.curves.new(name + "_crv", "FONT")
    if os.path.exists(LABEL_FONT):
        cu.font = bpy.data.fonts.load(LABEL_FONT, check_existing=True)
    cu.body = body
    cu.size = size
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
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    # weld the font's near-duplicate contour points (a few thousandths apart at this size) and drop the
    # zero-area slivers they leave, so no two letter triangles overlap or stack
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=0.004)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=1e-4)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = False
    return obj


def _word(team, word, zc, size, width, phase, tag):
    """The team name printed on the band, wrapped onto the cylinder, centred at azimuth phase."""
    t = _text_obj(team + "_label_text_" + tag, word, size, spacing=1.06)
    me = t.data
    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    sx = width / (max(xs) - min(xs))
    yc = 0.5 * (max(ys) + min(ys))
    r = BOTTLE_R + BAND_T + TEXT_OFF
    for v in me.vertices:
        phi = phase + v.co.x * sx / r
        v.co = (r * math.cos(phi), r * math.sin(phi), zc + v.co.y - yc)
    me.update()
    return t


# ----------------------------------------------------------------------------------------------
def team_bottle(team, x, y, region):
    body_hx, cap_hx, ink_hx = TEAM.get(team, TEAM["mustard"])
    body_c, cap_c, ink_c = _lin(body_hx), _lin(cap_hx), _lin(ink_hx)
    if team == "ketchup":
        # the far corner gets less baked light than the mustard's; lift the red so it matches the Rook
        body_c, cap_c = [c * 1.18 for c in body_c], [c * 1.18 for c in cap_c]
    z0 = FLOOR_Z

    body, cap, noz, band = _body(team), _cap(team), _nozzle(team), _band(team)
    zc = 0.5 * (BAND_Z0 + BAND_Z1)
    words = [_word(team, team.upper(), zc, 0.86 * SCALE, 3.35 * SCALE, ph, tag) for ph, tag in ((-math.pi / 2, "f"), (math.pi / 2, "b"))]
    parts = [body, cap, noz, band] + words

    # the front word faces the opposite seat
    seat = Vector((0.0, -math.copysign(SEAT[1], y)))
    to = seat - Vector((x, y))
    yaw = math.degrees(math.atan2(to.y, to.x)) + 90.0 + WORD_TURN.get(team, 0.0)
    K.place(parts, (x, y, z0), yaw)

    g = Gloss(Vector((x, y, z0 + 6.0 * SCALE)))
    low = lambda co, n: 0.86 + 0.14 * S.smoothstep(z0 + 0.2 * SCALE, z0 + 3.0 * SCALE, co.z)  # noqa: E731
    K.add(body, "baked", region, "white", tint=g.fn(body_c, shade=low))

    def cap_shade(co, n):
        # the lower lip, tucked over the shoulder, sits in its own shadow
        return 0.8 + 0.2 * S.smoothstep(z0 + 8.47 * SCALE, z0 + 8.6 * SCALE, co.z)
    K.add(cap, "baked", region, "white", tint=g.fn(cap_c, hot=1.0, hp=90.0, streak=0.75, sky=0.05, shade=cap_shade))
    K.add(noz, "baked", region, "white", tint=g.fn(cap_c, hot=1.0, hp=70.0, streak=0.75, sp=40.0))
    cream = (1.0, 1.0, 1.0)
    K.add(band, "baked", region, "label", tint=g.fn(cream, hot=0.25, hp=40.0, streak=0.25, sp=30.0, sheen=0.05,
                                                    rim=0.0, white=(1.6, 1.6, 1.6), band=0.0))
    for w in words:
        K.add(w, "baked", region, "white", tint=g.fn(ink_c, hot=0.0, streak=0.0, rim=0.0, band=0.0, sheen=0.0, sky=0.0))

    tip = Vector((x, y, z0 + TIP_Z))
    empty("anchor_squirt_" + team, tip, (-90, 0, 0), {"radius": 0.2, "dir": [0, 0, 1]})
    empty("clickable_bottle_" + team, (x, y, z0 + 7.0 * SCALE), (0, 0, 0), {"radius": 3.2 * SCALE})
    return tip
