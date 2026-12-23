"""Pawn: Pig in a Blanket.

A sausage capsule wrapped in crossing puff-pastry bands, with a pastry topknot and a sausage tip
on top. Bead eyes, rosy cheeks and an open smile. Little legs in white sneakers. Two-tier pedestal
(team base color on top, team band below). Team cues: base light or dark, band color, sausage
tone (brat or frank) and a condiment drizzle across the blanket.
Height 0.72 (art/piece-metrics.json).
"""
from __future__ import annotations

import math

from mathutils import Vector, noise

import bclib as B
import piece_palette as PP
import shapes as S
from piece import PieceBuilder

# pawn-only dough: pale golden cream with a soft egg-wash sheen; the bake is painted on in vertex colour
PP.register({"pawn_pastry": ("#F5DDA8", 0.44, 0.0, None)})

H = 0.72
BASE_TOP = 0.0665          # top of the pedestal; feet stand here
DROP = 0.079 - BASE_TOP   # shoes were authored on the r1 pedestal
BODY_R = 0.110
BODY_Z0, BODY_Z1 = 0.148, 0.672   # bottom 5 mm lower (shorter legs)
WRAP_R = BODY_R + 0.004
EYE_Z, EYE_X, EYE_R = 0.538, 0.047, 0.0185


def body_radius(z):
    """Radius of the sausage at height z (capsule)."""
    za, zb = BODY_Z0 + BODY_R, BODY_Z1 - BODY_R
    if z < za:
        d = za - z
        return math.sqrt(max(0.0, BODY_R * BODY_R - d * d))
    if z > zb:
        d = z - zb
        return math.sqrt(max(0.0, BODY_R * BODY_R - d * d))
    return BODY_R


def belly(z):
    """Radial scale of the sausage's gentle belly (see build_body)."""
    t = (z - BODY_Z0) / (BODY_Z1 - BODY_Z0)
    return 1.0 + 0.04 * math.sin(math.pi * min(1, max(0, t)))


def build_base(pb, team):
    """Two-tier pedestal: a team-colour disc on a base-colour foot disc (the pedestal shows
    the team colour; the foot on the board stays base colour so the team disc reads on any square)."""
    rb = pb.metrics["baseRadius"]
    rt = rb * 0.88
    # bottom band tier: rounded edges
    prof = [(rb - 0.006, 0.0), (rb, 0.010), (rb, 0.031), (rb - 0.005, 0.040), (rt - 0.006, 0.043)]
    band = S.lathe("p_band", prof, segments=28, cap_bottom=False, cap_top=False)
    pb.part(band, pb.team_sw["base"], "std", "root",
            color=lambda co, n: (0.82, 0.82, 0.82) if co.z < 0.004 else (1, 1, 1))
    prof = [(rt - 0.004, 0.041), (rt, 0.045), (rt, 0.057), (rt - 0.005, 0.0635),
            (rt - 0.014, 0.0665), (0.0, 0.0665)]
    top = S.lathe("p_top", prof, segments=28, cap_bottom=False, cap_top=False)
    pb.part(top, pb.team_sw["band"], "std", "root")
    return BASE_TOP


def build_body(pb, sausage):
    prof = S.capsule_profile(BODY_R, BODY_Z0, BODY_Z1, rings_cap=6, rings_mid=1)
    # 32 segments so the head silhouette is round, paid for by dropping the bottom-cap
    # ring hidden under the wrap (-15 deg) and the one next to the bottom pole (-75 deg)
    prof = [q for i, q in enumerate(prof) if i not in (1, 5)]
    body = S.lathe("p_body", prof, segments=32, cap_bottom=False, cap_top=False)
    # gentle belly and a slightly narrower head so it reads as a soft sausage, not a pill
    def shape(co, n):
        t = (co.z - BODY_Z0) / (BODY_Z1 - BODY_Z0)
        k = 1.0 + 0.04 * math.sin(math.pi * min(1, max(0, t)))
        return Vector((co.x * (k - 1), co.y * (k - 1), 0))
    S.displace(body, shape)
    S.noise_displace(body, 0.0012, 18.0, seed=3)

    def col(co, n):
        t = (co.z - BODY_Z0) / (BODY_Z1 - BODY_Z0)
        end = 1.0 - 0.10 * (abs(t - 0.5) * 2) ** 3       # darker ends
        top = 1.0 - 0.06 * max(0.0, n.z)                  # a touch of top-down toast
        v = end * top
        return (v, v * 0.97, v * 0.95)
    pb.part(body, sausage, "coat", "body", color=col)
    return body


# --------------------------------------------------------------------------------------------
# Pastry wrap: separate strips of dough, each swept around the sausage along a closed curve
# z = c(phi). every strip has a rounded "bullnose" cross-section whose edges curl under and
# rest on whatever lies beneath them (the strip below, or the sausage), instead of thin fins that
# dive through the strip below. So each crossing reads as a soft rolled lip over a shadowed tuck,
# with no knife-edged slivers or jagged intersection lines. Layering is set by each strip's lift:
# B lies on A at the front X, A lies on B at the back right, each band laps over the one below.
# --------------------------------------------------------------------------------------------

def _loop(heights):
    """Smooth closed curve z(phi) through 8 heights at 45 deg steps, starting at the front (-Y)
    and going counter-clockwise seen from above: F, FR(+X), R, BR, B, BL, L(-X), FL."""
    n = len(heights)

    def f(phi):
        t = ((phi + math.pi / 2) % (2 * math.pi)) / (2 * math.pi) * n
        i = int(t) % n
        u = t - int(t)
        p0, p1, p2, p3 = (heights[(i + k) % n] for k in (-1, 0, 1, 2))
        return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u ** 3)
    return f


FRONT = -math.pi / 2
# name: centre heights (F, FR, R, BR, B, BL, L, FL), half-width, thickness, lift fn(phi), seed
# the whole wrap sits 5 mm lower (closer to the pedestal); B now lifts over A all the way round
# (no layer swap, which pinched the old back seam into a V notch); C and D tilt in opposite
# directions across the back (TILT), so the back reads as crossing strips, not a stack of rings.
WRAP_DZ = -0.005
STRIPS = [
    ("D", (0.268, 0.270, 0.272, 0.270, 0.268, 0.266, 0.264, 0.266), 0.040, 0.017, lambda p: 0.0, 4),
    ("C", (0.332, 0.322, 0.318, 0.330, 0.342, 0.344, 0.336, 0.334), 0.049, 0.017, lambda p: 0.005, 3),
    ("A", (0.404, 0.366, 0.374, 0.430, 0.476, 0.480, 0.466, 0.442), 0.052, 0.016,
     lambda p: 0.0095 - 0.0015 * math.cos(p - FRONT), 1),
    ("B", (0.404, 0.444, 0.466, 0.448, 0.414, 0.400, 0.378, 0.366), 0.052, 0.016,
     lambda p: 0.0170 + 0.0045 * math.cos(p - FRONT), 2),
]
# back tilt amplitude per strip: z += a * cos(phi) * ((1 + sin(phi)) / 2)^2 (zero at the front, full at the back)
TILT = {"C": 0.046, "D": -0.026}
STRIP_SEG = {"A": 44, "B": 44, "C": 38, "D": 34}   # segments around
# cross-section: (u across the width in half-widths, h = height between support (0) and crown (1)).
# The outermost lip point sits at |u| = 1; the last point curls back under onto the support.
SEC_AB = ((-0.88, -0.35), (-1.0, 0.18), (-0.93, 0.52), (-0.66, 0.82), (0.0, 1.0),
          (0.66, 0.82), (0.93, 0.52), (1.0, 0.18), (0.88, -0.35))
SEC_CD = ((-0.88, -0.35), (-1.0, 0.20), (-0.84, 0.60), (-0.40, 0.91),
          (0.40, 0.91), (0.84, 0.60), (1.0, 0.20), (0.88, -0.35))
# height-field version of the outer surface (used to find what a strip rests on)
_HF = ((0.0, 1.0), (0.40, 0.92), (0.66, 0.82), (0.93, 0.52), (1.0, 0.19), (1.03, 0.0))
SLEEVE_OFF = 0.0012
CROWN_MIN = 0.30     # a strip always stands at least this many thicknesses above what it rests on


def _hf(u):
    a = abs(u)
    for (u0, h0), (u1, h1) in zip(_HF, _HF[1:]):
        if a <= u1:
            return h0 + (h1 - h0) * (a - u0) / (u1 - u0)
    return None


class Wrap:
    def __init__(self):
        self.strips = []
        self._cr = {}
        for name, key, hw, th, lift, seed in STRIPS:
            c0, a = _loop(key), TILT.get(name, 0.0)
            c = (lambda p, c0=c0, a=a: c0(p) + WRAP_DZ + a * math.cos(p) * (0.5 + 0.5 * math.sin(p)) ** 2)
            self.strips.append((name, c, hw, th, lift, seed))

    def core(self, z):
        return body_radius(z) * belly(z)

    def dims(self, st, phi):
        name, c, hw, th, lift, seed = st
        w = hw * (1.0 + 0.02 * math.sin(2 * phi + seed * 2.1))
        t = th * (1.0 + 0.04 * math.sin(phi * 2 + seed * 1.7))
        cz = c(phi) + 0.0008 * math.sin(3 * phi + seed * 1.3)
        return cz, w, t, lift(phi)

    def slope(self, st, phi):
        c = st[1]
        r0 = BODY_R
        return (c(phi + 0.01) - c(phi - 0.01)) / (0.02 * r0)

    def support(self, st, phi, z):
        """Radius a strip rests on at (phi, z): the outer surface of every strip lying under it
        there (lower lift), or the sleeve over the sausage."""
        own = st[4](phi)
        best = self.core(z) + SLEEVE_OFF
        base = best
        for o in self.strips:
            if o is st:
                continue
            # blend a strip in as support as it passes under this one, so the switch-over
            # where two strips' lifts cross is smooth (no steps or corners)
            wgt = S.smoothstep(0.0, 0.0012, own - o[4](phi))
            if wgt <= 0.0:
                continue
            r = self.outer(o, phi, z)
            if r is not None:
                best = max(best, base + (r - base) * wgt)
        return best

    def crown(self, st, phi):
        key = (st[0], round(phi, 4))
        if key in self._cr:
            return self._cr[key]
        cz, w, t, lf = self.dims(st, phi)
        sc = 0.0
        for k in (-2, -1, 0, 1, 2):
            p = phi + math.radians(7.0 * k)
            sc += self.support(st, p, self.dims(st, p)[0]) * (3 - abs(k))
        sc /= 9.0
        v = max(self.core(cz) + lf + t, sc + CROWN_MIN * t)
        self._cr[key] = v
        return v

    def outer(self, st, phi, z):
        cz, w, t, lf = self.dims(st, phi)
        dz = self.slope(st, phi)
        u = (z - cz) / (w * math.hypot(1.0, dz))
        h = _hf(u)
        if h is None:
            return None
        sup = self.support(st, phi, z)
        # plain crown here (no smoothing over neighbours) so support lookups never recurse
        cr = max(self.core(cz) + lf + t, sup + 0.35 * t)
        return sup + (cr - sup) * h

    def radius(self, phi, z):
        """Outer radius of the wrap at (phi, z)."""
        best = self.core(z) + SLEEVE_OFF
        for st in self.strips:
            r = self.outer(st, phi, z)
            if r is not None and r > best:
                best = r
        return best


WRAP = Wrap()


def _sweep(name, N, sec, frame, phase=0.0):
    """Sweep a cross-section around Z. frame(phi, u) -> (vertex, key) for section point u.
    Returns the object and {rounded co: key} for the colour pass."""
    import bmesh
    bm = bmesh.new()
    rows = []
    cols = {}
    for i in range(N):
        phi = 2 * math.pi * (i + phase) / N
        ring = []
        for k, (u, h) in enumerate(sec):
            co, key = frame(phi, u, h, k)
            v = bm.verts.new(co)
            cols[(round(co.x, 5), round(co.y, 5), round(co.z, 5))] = key
            ring.append(v)
        rows.append(ring)
    for i in range(N):
        a_, b_ = rows[i], rows[(i + 1) % N]
        for k in range(len(sec) - 1):
            bm.faces.new((a_[k], b_[k], b_[k + 1], a_[k + 1]))
    bm.normal_update()
    flip = [f for f in bm.faces if f.normal.dot(Vector((f.calc_center_median().x, f.calc_center_median().y, 0))) < 0]
    if flip:
        bmesh.ops.reverse_faces(bm, faces=flip)
    obj = S._link(name, bm)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    return obj, cols


def _bake_colour(cols):
    """r7 pastry bake, driven by which way the dough faces: the upward- and outward-facing crown of
    each strip is golden-brown (with darker toast patches where it faces the oven top), while the
    tucks, the curled lips and the undersides stay pale cream. The AO is remapped after the bake
    (_soften_pastry_ao) so only the deepest crease keeps a narrow shadow line."""
    gold = PP.ratio_hex("#CF8A35", "pawn_pastry")
    deep = PP.ratio_hex("#A9622A", "pawn_pastry")
    base = PP.ratio_hex("#FBEDCB", "pawn_pastry")

    def col(co, n):
        _h, u = cols.get((round(co.x, 5), round(co.y, 5), round(co.z, 5)), (0.5, 0.0))
        rl = math.hypot(co.x, co.y) or 1.0
        out = (co.x * n.x + co.y * n.y) / rl
        face = 0.62 * out + 0.80 * n.z
        patch = 0.5 + 0.5 * noise.noise(co * 11.0 + Vector((3.1, 0, 0)))
        blot = max(0.0, min(1.0, 0.5 + 0.9 * noise.noise(co * 30.0)))
        # crown: faces up/out, and not in the tuck under the strip above (u near +1)
        g = S.smoothstep(0.18, 0.80, face) * (1.0 - S.smoothstep(0.62, 0.95, u)) * (0.85 + 0.25 * patch)
        d = S.smoothstep(0.45, 0.95, face) * (1.0 - S.smoothstep(0.35, 0.80, abs(u))) * blot * patch
        cc = tuple(B.lerp(base[k], gold[k], min(1.0, g)) for k in range(3))
        return tuple(B.lerp(cc[k], deep[k], min(1.0, 0.85 * d)) for k in range(3))
    return col, base


def _tag_pastry(obj):
    """Mark dough vertices (a temporary point attribute) for the AO remap after the bake."""
    me = obj.data
    at = me.attributes.get("pw_dough") or me.attributes.new(name="pw_dough", type="FLOAT", domain="POINT")
    for i in range(len(me.vertices)):
        at.data[i].value = 1.0


def _soften_pastry_ao(mesh):
    """Baked AO darkens every strip's underside into a brown band. On dough, keep only the deepest
    crease (raw AO below about 0.6) and lift the rest to 1, so the recesses read pale cream."""
    me = mesh.data
    tag, ao = me.attributes.get("pw_dough"), me.attributes.get("_AO")
    if tag is None:
        return
    if ao is not None:
        for i in range(len(me.vertices)):
            if tag.data[i].value > 0.5:
                a = ao.data[i].value
                k = 1.0 - S.smoothstep(0.50, 0.82, a)
                ao.data[i].value = 1.0 - (1.0 - a) * k
    me.attributes.remove(tag)


def build_wraps(pb):
    wr = WRAP
    objs = []
    base = None
    for st in wr.strips:
        name, c, hw, th, lift, seed = st
        sec = SEC_AB if name in ("A", "B") else SEC_CD
        # the lower lip of each band is a touch fuller (it rolls over the band below)

        def frame(phi, u, h, k, st=st, sec=sec):
            cz, w, t, lf = wr.dims(st, phi)
            r0 = wr.core(cz)
            dz = wr.slope(st, phi)
            ba, bz = -dz / math.hypot(1.0, dz), 1.0 / math.hypot(1.0, dz)
            a = u * w * ba
            z = cz + u * w * bz
            ph = phi + a / r0
            sup = wr.support(st, ph, z)
            cr = max(wr.crown(st, phi), sup + 0.35 * t)
            if u < 0 and h > 0:
                cr += 0.08 * t * min(1.0, 2.5 * (1 - abs(u)))
            r = sup + (cr - sup) * h
            co = Vector((r * math.cos(ph), r * math.sin(ph), z))
            sv = (k / (len(sec) - 1)) * 2 - 1
            return co, (max(0.0, h), u)
        obj, cols = _sweep(f"p_strip{name}", STRIP_SEG[name], sec, frame, phase=0.5 * (seed % 2))
        col, base = _bake_colour(cols)
        pb.part(obj, "pawn_pastry", "std", "body", color=col)
        _tag_pastry(obj)
        objs.append(obj)
    objs.append(_build_sleeve(pb, wr, base))
    return objs


def _build_sleeve(pb, wr, base):
    """Thin dough sleeve under the strips, so the gaps between them show shadowed dough, never sausage."""
    import bmesh
    A = next(st for st in wr.strips if st[0] == "A")
    Bs = next(st for st in wr.strips if st[0] == "B")
    D = next(st for st in wr.strips if st[0] == "D")
    NP, NR = 16, 2
    bm = bmesh.new()
    rows = []
    for i in range(NP):
        phi = 2 * math.pi * i / NP
        za, wa = wr.dims(A, phi)[:2]
        zb, wb = wr.dims(Bs, phi)[:2]
        zd = wr.dims(D, phi)[0]
        z0, z1 = zd, max(za + wa, zb + wb) - 0.016
        ring = []
        for k in range(NR + 1):
            z = z0 + (z1 - z0) * k / NR
            r = (wr.core(z) + SLEEVE_OFF) / math.cos(math.pi / NP)   # chords stay outside the sausage
            ring.append(bm.verts.new((r * math.cos(phi), r * math.sin(phi), z)))
        rows.append(ring)
    for i in range(NP):
        a_, b_ = rows[i], rows[(i + 1) % NP]
        for k in range(NR):
            bm.faces.new((a_[k], b_[k], b_[k + 1], a_[k + 1]))
    bm.normal_update()
    flip = [f for f in bm.faces if f.normal.dot(Vector((f.calc_center_median().x, f.calc_center_median().y, 0))) < 0]
    if flip:
        bmesh.ops.reverse_faces(bm, faces=flip)
    obj = S._link("p_sleeve", bm)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    pb.part(obj, "pawn_pastry", "std", "body", color=tuple(0.82 * c for c in base))
    return obj


KNOT_Z = 0.676


def build_topknot(pb, sausage):
    """a fat, soft dough knot. A thick rounded roll of pastry (as chunky as the body strips) rings
    the base of the sausage tip, swelling a little where it is tied, and a second short roll crosses
    over its front-right shoulder with both ends tucked down into the ring (no tails). Same crown bake
    as the wrap: golden on top and outside, cream underneath. The pink tip stands clearly above it."""
    toast = PP.ratio_hex("#CF8A35", "pawn_pastry")
    cream = PP.ratio_hex("#FBEDCB", "pawn_pastry")
    deep = PP.ratio_hex("#A9622A", "pawn_pastry")

    def col(co, n):
        rl = math.hypot(co.x, co.y) or 1.0
        out = (co.x * n.x + co.y * n.y) / rl
        f = S.smoothstep(0.10, 0.85, 0.55 * out + 0.85 * n.z)
        cc = tuple(B.lerp(cream[k], toast[k], f) for k in range(3))
        blot = max(0.0, min(1.0, 0.5 + 0.9 * noise.noise(co * 40.0)))
        return tuple(B.lerp(cc[k], deep[k], 0.55 * f * blot) for k in range(3))

    KA = math.radians(-60)            # where the knot is tied (front-right)
    R0, rr, rz, zc = 0.0300, 0.0132, 0.0122, KNOT_Z - 0.002

    def ring_minor(u, v):
        # swell toward the tie, and a slightly flattened, wider-than-tall section
        return 1.0 + 0.16 * max(0.0, math.cos(u - KA)) ** 3
    ring = S.torus("p_knot0", R0, rr, seg_u=18, seg_v=8, minor_fn=ring_minor)
    for v in ring.data.vertices:
        v.co.z *= rz / rr
        u = math.atan2(v.co.y, v.co.x)
        v.co.z += zc + 0.0022 * math.sin(u - KA)       # the ring rides a touch higher at the tie
    ring.data.update()
    for poly in ring.data.polygons:
        poly.use_smooth = True
    pb.part(ring, "pawn_pastry", "std", "knot", color=col)
    _tag_pastry(ring)
    # the crossing roll: wraps once around the ring's own tube, diagonally, like the turn of dough
    # that ties the knot. It starts tucked into the ring's outer underside, crosses over its top and
    # ends tucked against the tip on the inside, so no end sticks out.
    pts = []
    for i in range(10):
        t = i / 9
        ph = KA + math.radians(-26 + 52 * t)
        v = math.radians(-35 + 205 * t)
        off = rr * 0.80 + 0.0062 * math.sin(math.pi * t) ** 0.7
        rc = R0 + off * math.cos(v)
        z = zc + 0.0022 * math.sin(ph - KA) + off * math.sin(v) * (rz / rr)
        pts.append((rc * math.cos(ph), rc * math.sin(ph), z))
    roll = S.tube("p_knot1", pts, 0.0100, segments=8, cap_rings=2,
                  flatten=0.75, radius_fn=lambda t: 0.62 + 0.38 * math.sin(math.pi * t) ** 0.6)
    for poly in roll.data.polygons:
        poly.use_smooth = True
    pb.part(roll, "pawn_pastry", "std", "knot", color=col)
    _tag_pastry(roll)
    tip = S.ellipsoid("p_tip", (0.0205, 0.0205, 0.029), center=(0, 0, H - 0.029), segments=12, rings=6)
    pb.part(tip, sausage, "coat", "knot", color=lambda co, n: (0.93, 0.89, 0.87))


def build_face(pb, body, sausage):
    surf = S.Surface(body)
    # cheeks: blush discs whose rim fades into the sausage color
    rim = PP.ratio(sausage, "blush")
    for sx in (-1, 1):
        cx, cz, r = sx * 0.077, 0.512, 0.0175
        disc = S.lathe("p_cheek", [(0.0, 0.0), (r * 0.5, 0.0), (r, 0.0)], segments=18, cap_bottom=False, cap_top=False)
        # lathe made a flat disc in XY; stand it up facing -Y and push it onto the body
        S.transform(disc, rot_deg=(90, 0, 0))
        S.face_toward(disc, (0, -1, 0))
        for v in disc.data.vertices:
            p, _n = surf.onto_front(cx + v.co.x, cz + v.co.z, 0.0010)
            if p is not None:
                v.co = p
        disc.data.update()
        pb.part(disc, "blush", "coat", "body",
                color=lambda co, n, cx=cx, cz=cz, r=r: tuple(
                    B.lerp(1.0, rim[c], S.smoothstep(0.35 * r, 1.0 * r, math.hypot(co.x - cx, co.z - cz))) for c in range(3)))
    # mouth: an open smile (flat-ish top, round bottom), with a tongue
    pts = []
    W, D = 0.021, 0.019
    for i in range(17):
        a = math.pi * i / 16
        pts.append((-W * math.cos(a), -D * math.sin(a) ** 0.9))   # bottom arc, left to right
    for i in range(1, 8):
        t = i / 8
        pts.append((W * (1 - 2 * t), 0.0035 * math.sin(math.pi * t)))  # top lip, slight smile curve
    mouth = _decal(pts, surf, (0.0, 0.506), 0.0012, "p_mouth")
    pb.part(mouth, "mouth", "coat", "body")
    tpts = []
    for i in range(13):
        a = math.pi + math.pi * i / 12
        tpts.append((0.0115 * math.cos(a), -0.0105 + 0.0075 * math.sin(a)))
    tongue = _decal(tpts, surf, (0.002, 0.506), 0.0020, "p_tongue")
    pb.part(tongue, "tongue", "coat", "body")
    # eye sockets on the surface (EyeSystem draws bead eyes here)
    for name, sx in (("eye_L", 1), ("eye_R", -1)):
        p, n = surf.onto_front(sx * EYE_X, EYE_Z, 0.0)
        center = p - n * (EYE_R * 0.25)
        yaw = math.degrees(math.atan2(n.x, -n.y))
        pb.socket(name, center, "body", yaw_deg=yaw, eye_radius=EYE_R, eye_style="bead")
    p, n = surf.onto_front(0.0, 0.506, 0.0)
    pb.socket("mouth", p, "body")


def _decal(pts2d, surf, center, offset, name):
    """Fan-triangulated flat polygon projected onto a surface from the front."""
    import bmesh
    import bpy
    bm = bmesh.new()
    c = bm.verts.new((center[0], 0, center[1]))
    ring = [bm.verts.new((center[0] + x, 0, center[1] + z)) for (x, z) in pts2d]
    for i in range(len(ring)):
        bm.faces.new((c, ring[i], ring[(i + 1) % len(ring)]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for v in me.vertices:
        p, _n = surf.onto_front(v.co.x, v.co.z, offset)
        if p is not None:
            v.co = p
    for poly in me.polygons:
        poly.use_smooth = True
    me.update()
    S.face_toward(obj, (0, -1, 0))
    return obj


def build_drizzle(pb, condiment, wraps):
    """a piped condiment bead lying on the front crown of the middle band (C), so it never
    crosses a fold or reaches the silhouette: it spans only +-21 deg of the front. The path is
    seated on the real strip mesh (ray cast inward); the bead is flat (about 3x wider than it
    stands), sunk slightly into the dough, with ends tapering to points."""
    import bmesh
    from mathutils.bvhtree import BVHTree
    vs, fs = [], []
    for o in wraps:
        off = len(vs)
        vs += [v.co.copy() for v in o.data.vertices]
        fs += [[off + k for k in poly.vertices] for poly in o.data.polygons]
    bvh = BVHTree.FromPolygons(vs, fs)

    def surf(phi, z):
        d = Vector((-math.cos(phi), -math.sin(phi), 0.0))
        best = None
        for dz in (-0.002, 0.0, 0.002):
            hit = bvh.ray_cast(Vector((0.3 * math.cos(phi), 0.3 * math.sin(phi), z + dz)), d)
            if hit[0] is not None:
                r = math.hypot(hit[0].x, hit[0].y)
                best = r if best is None else max(best, r)
        return best if best is not None else WRAP.radius(phi, z)

    Cst = next(st for st in WRAP.strips if st[0] == "C")
    n = 7
    zig = []
    for i in range(n):
        t = i / (n - 1)
        phi = FRONT + math.radians(-21 + 42 * t)
        z = WRAP.dims(Cst, phi)[0] - 0.008 + (0.0150 if i % 2 == 0 else -0.0150)
        zig.append(Vector((phi, 0.0, z)))
    path = S.catmull_rom(zig, samples=27)
    W, Ht, Hb, M = 0.0060, 0.0040, 0.0016, 6
    pts = []
    raw = [surf(q.x, q.z) for q in path]
    # light smoothing of the seat radius so the bead glides over tiny bumps
    seat = [(raw[max(0, k - 1)] + 2 * raw[k] + raw[min(len(raw) - 1, k + 1)]) / 4 for k in range(len(raw))]
    for q, r in zip(path, seat):
        r = r + 0.0004
        pts.append((q.x, q.z, Vector((r * math.cos(q.x), r * math.sin(q.x), q.z))))
    bm = bmesh.new()
    rings = []
    L = len(pts)
    for k, (phi, z, c) in enumerate(pts):
        a, b = pts[max(0, k - 1)][2], pts[min(L - 1, k + 1)][2]
        tg = (b - a).normalized()
        u = Vector((math.cos(phi), math.sin(phi), 0.0))
        u = (u - tg * u.dot(tg)).normalized()
        w = tg.cross(u).normalized()
        t = k / (L - 1)
        f = 0.25 + 0.75 * math.sin(math.pi * t) ** 0.45
        ring = []
        for j in range(M):
            ang = 2 * math.pi * j / M + math.pi / M
            ca, sa = math.cos(ang), math.sin(ang)
            h = Ht * f if sa > 0 else Hb
            ring.append(bm.verts.new(c + w * (ca * W * f) + u * (sa * h)))
        rings.append(ring)
    for k in range(L - 1):
        for j in range(M):
            j2 = (j + 1) % M
            bm.faces.new((rings[k][j], rings[k + 1][j], rings[k + 1][j2], rings[k][j2]))
    for ring, k in ((rings[0], 0), (rings[-1], L - 1)):
        tip = bm.verts.new(pts[k][2] + (pts[k][2] - pts[1 if k == 0 else L - 2][2]).normalized() * 0.0025)
        for j in range(M):
            bm.faces.new((ring[j], ring[(j + 1) % M], tip))
    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    d = S._link("p_drizzle", bm)
    for poly in d.data.polygons:
        poly.use_smooth = True
    pb.part(d, condiment, "coat", "body")


def build_legs_and_shoes(pb, sausage):
    """short sausage legs with a clear ankle (thick at the hip, pinched at the ankle, then a
    soft flare into the shoe collar) in chunky white sneakers. Each sneaker has a thick grey-white
    rubber sole with a darker tread stripe, a rubber toe cap, a round toe box, a taller padded heel
    and collar, and three lace bars. Toes splay outward and one foot is set slightly forward,
    so the two legs read separately in profile."""
    Z0 = BASE_TOP
    for name, sx in (("leg_L", 1), ("leg_R", -1)):
        x = sx * 0.055
        yaw = sx * 14.0                      # toes out
        fy = -0.019 if sx > 0 else 0.015     # stagger: left foot forward, right foot back, so the
        sx0, sy0 = x + sx * 0.004, -0.012 + fy   # legs splay apart in profile (an inverted V)
        # a tapered leg, full at the hip, slim at the ankle, flaring softly into the sneaker cuff
        LZ0, LZ1 = 0.116, 0.205
        lpts = []
        for i in range(6):
            t = i / 5
            z = LZ0 + (LZ1 - LZ0) * t
            k = S.smoothstep(0.0, 1.0, t)
            lpts.append((x * (1.03 - 0.09 * k), (0.006 + fy) * (1.0 - k), z))

        def leg_r(t):
            z = LZ0 + (LZ1 - LZ0) * t
            r = 0.0150 + 0.0080 * S.smoothstep(0.136, 0.172, z)     # ankle -> thigh
            return (r + 0.0045 * (1.0 - S.smoothstep(0.118, 0.134, z))) / 0.0230   # cuff flare
        leg = S.tube("p_leg", lpts, 0.0230, segments=10, cap_rings=2, radius_fn=leg_r)
        pb.part(leg, sausage, "coat", name, color=(0.92, 0.9, 0.9))
        parts = []
        # sole: a thick rounded rubber slab, flat on the pedestal, with a darker tread stripe
        sole = S.ellipsoid("p_sole", (0.0385, 0.066, 0.017), center=(sx0, sy0, Z0 + 0.012), segments=14, rings=5)
        for v in sole.data.vertices:
            v.co.z = max(v.co.z, Z0)
            if v.co.z > Z0 + 0.012:
                v.co.z = Z0 + 0.012 + (v.co.z - Z0 - 0.012) * 0.5
        sole.data.update()
        parts.append((sole, "sole", lambda co, n: (0.60, 0.60, 0.62) if co.z < Z0 + 0.006 else (0.84, 0.84, 0.85)))
        # upper: round toe box that dips toward the toe, taller padded heel
        base_z = Z0 + 0.017
        cy, rx, ry, rz, cz = sy0 + 0.004, 0.0335, 0.056, 0.046, base_z

        def shape_z(px, py, z):
            dy = py - cy
            if dy < -0.010:
                z -= (-dy - 0.010) * 0.40 * max(0.0, (z - base_z) / rz)
            elif dy > 0.016:
                z += (dy - 0.016) * 0.32 * max(0.0, (z - base_z) / rz)
            return z
        upper = S.ellipsoid("p_shoe", (rx, ry, rz), center=(sx0, cy, cz), segments=16, rings=7)
        for v in upper.data.vertices:
            if v.co.z < base_z:
                v.co.z = base_z - (base_z - v.co.z) * 0.12
            v.co.z = shape_z(v.co.x, v.co.y, v.co.z)
        upper.data.update()
        parts.append((upper, "sneaker", None))
        # rubber toe cap wrapping the front of the toe box
        cap = S.ellipsoid("p_toecap", (0.0335, 0.024, 0.016), center=(sx0, sy0 - 0.040, base_z + 0.002), segments=10, rings=4)
        for v in cap.data.vertices:
            v.co.z = max(v.co.z, base_z - 0.002)
        cap.data.update()
        parts.append((cap, "sole", (0.90, 0.90, 0.91)))

        def top_z(px, py):
            u = 1.0 - ((px - sx0) / rx) ** 2 - ((py - cy) / ry) ** 2
            return shape_z(px, py, cz + rz * math.sqrt(max(0.0, u)))
        for k in range(3):
            yy = cy - 0.031 + 0.0105 * k
            hw = 0.0140
            pts = [(sx0 + hw * t, yy, top_z(sx0 + hw * t, yy) + 0.0010) for t in (-1.0, 0.0, 1.0)]
            lace = S.tube("p_lace", pts, 0.0027, segments=3, cap_rings=1)
            parts.append((lace, "lace", (0.97, 0.97, 0.98)))
        cuff = S.torus("p_cuff", 0.0200, 0.0070, seg_u=10, seg_v=4)
        S.transform(cuff, loc=(x * 1.03, 0.008 + fy, top_z(sx0, cy + 0.014) - 0.003), rot_deg=(-8, 0, 0))
        parts.append((cuff, "sneaker", (0.93, 0.93, 0.93)))
        for obj, sw, colr in parts:
            # splay the toes outward about the ankle
            S.transform(obj, loc=(-x, -fy, 0))
            S.transform(obj, rot_deg=(0, 0, yaw))
            S.transform(obj, loc=(x, fy, 0))
            if colr is None:
                pb.part(obj, sw, "std", name)
            elif callable(colr):
                pb.part(obj, sw, "std", name, color=colr)
            else:
                pb.part(obj, sw, "std", name, color=colr)


def build(team):
    pb = PieceBuilder("P", team, body_pivot=(0, 0, 0.17))
    sausage = pb.team_sw["sausage"]
    pb.joint("leg_L", (0.05, 0.0, 0.215), parent="root")
    pb.joint("leg_R", (-0.05, 0.0, 0.215), parent="root")
    pb.joint("knot", (0.0, 0.0, 0.645), parent="body")
    build_base(pb, team)
    body = build_body(pb, sausage)
    wraps = build_wraps(pb)
    build_drizzle(pb, pb.team_sw["condiment"], wraps)
    build_topknot(pb, sausage)
    build_face(pb, body, sausage)
    build_legs_and_shoes(pb, sausage)
    pb.socket("top", (0, 0, H), "knot")
    pb.socket("chest", (0, -0.15, 0.36), "body")
    root = pb.finish(ao_distance=0.08)
    _soften_pastry_ao(pb.mesh)
    return root
