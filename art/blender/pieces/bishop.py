"""Bishop: Bishop Bratwurst, the head chef.

A tall, slender grilled sausage with a gentle banana bend, wearing a tall pleated chef's toque (his
"mitre") tilted jauntily to one side. Round cartoon eyes, friendly arched brows and a wide smile.
White rubber-hose arms and white cartoon gloves; the right fist holds a slotted spatula upright, the
left hand hangs open. Low bell pedestal (team base color, team band foot and collar bead).
Team cues: both share the scored, seared sculpt and a small condiment zigzag (mustard or
ketchup); Mustard = grilled brat, Ketchup = pink frank. "Cuts everything on the bias, which is why he only moves diagonally." Height 1.20.
"""
from __future__ import annotations

import math
import os

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

import bclib as B
import parts as PT
import piece_palette as PP
import shapes as S
from piece import PieceBuilder

H = 1.20
PED_H = 0.190
SZ0, SZ1 = 0.150, 1.030          # sausage bottom (sunk into the collar) and top (under the toque)
SR = 0.124                        # sausage radius
EYE_Z, EYE_X, EYE_R = 0.812, 0.0290, 0.0278
EYE_SINK = 0.34                   # eye centre sits this many radii under the skin (far eye stays inside the outline)
CAP_H = 0.195                     # rounded top dome height: the sausage end shows rounding in under the toque band
TOQUE_SXY = 0.95                  # toque footprint vs the sausage (the band sits on the dome, not flush with the sides)
TOQUE_SZ = 0.92                   # a slightly shorter crown lifts the band so the rounded top shows under it
SPAT_X, SPAT_Y = -0.248, -0.106   # spatula shaft axis (character's right = -X)
HAND_R = (-0.246, -0.108, 0.500)
TOQUE_BASE = (0.010, 0.004, 0.950)
TOQUE_TILT = (-4.0, 10.0)
TOQUE_TOP_LOCAL = [H]         # degrees about X (back) and Y (toward +X, his left)


# ----------------------------------------------------------------------------------------------
# Sausage
# ----------------------------------------------------------------------------------------------

def sausage_t(z):
    return (z - SZ0) / (SZ1 - SZ0)


def bend(z):
    """Axis offset in Y: an S/banana curve in profile. The belly pushes forward through the
    middle and the curve rolls back under the toque (negative = toward the front, -Y)."""
    t = max(0.0, min(1.0, sausage_t(z)))
    return -0.050 * math.sin(math.pi * t ** 0.85)


CHEEKS = ((0.067, 0.764), (-0.067, 0.764))   # front-view (x, z) of the two soft cheek swells
CHEEK_H, CHEEK_S = 0.0125, 0.023


def face_bump(x, z):
    """Extra radial lift of the face surface at front-view (x, z): soft rounded cheeks above the smile ends."""
    d = 0.0
    for (cx, cz) in CHEEKS:
        dd = ((x - cx) ** 2) / (CHEEK_S * 1.15) ** 2 + ((z - cz) ** 2) / CHEEK_S ** 2
        d += CHEEK_H * math.exp(-0.5 * dd)
    return d


def sausage_radius(z):
    t = sausage_t(z)
    tc = max(0.0, min(1.0, t))
    # mild belly fullness centred at ~40% of the height, easing back by the face
    base = SR * (1.0 + 0.025 * math.sin(math.pi * tc) + 0.075 * math.exp(-((tc - 0.36) / 0.21) ** 2))
    cap_h = CAP_H
    zc = SZ1 - cap_h
    if z > zc:
        d = min(1.0, (z - zc) / cap_h)
        return base * math.sqrt(max(0.0, 1.0 - d * d))
    # puckered bottom: narrows into the pedestal collar
    zb = SZ0 + 0.120
    if z < zb:
        d = (zb - z) / 0.120
        return base * (0.70 + 0.30 * math.sqrt(max(0.0, 1.0 - d * d)))
    return base


def on_sausage(x, z, offset=0.0, back=False):
    """Point on the sausage surface at front-view (x, z) (or back-view when back=True), lifted by offset."""
    r = sausage_radius(z)
    ay = bend(z)
    if abs(x) <= r:
        y = math.sqrt(max(0.0, r * r - x * x)) * (1 if back else -1)
        n = Vector((x, y, 0.0)).normalized()
        lift = 0.0 if back else face_bump(x, z)
        return Vector((x, ay + y, z)) + n * (offset + lift), n
    n = Vector((math.copysign(1.0, x), 0.0, 0.0))
    return Vector((x + math.copysign(offset, x), ay, z)), n


def sausage_path(pts_xz, offset, samples=24, back=False):
    dense = S.catmull_rom([Vector((x, 0, z)) for (x, z) in pts_xz], samples=samples)
    return [on_sausage(p.x, p.z, offset, back)[0] for p in dense]


def surf_tube(pb, pts_xz, thick, swatch, cls="coat", bone="body", offset=None, name="b_line", samples=24, flatten=0.8,
              taper=True, back=False, segments=7, end=0.6):
    pts = sausage_path(pts_xz, thick * 0.5 if offset is None else offset, samples, back)
    fn = (lambda t: end + (1 - end) * math.sin(math.pi * t) ** 0.5) if taper else None
    t = S.tube(name, pts, thick, segments=segments, flatten=flatten, up_hint=(0, -1 if not back else 1, 0), cap_rings=2,
               radius_fn=fn)
    return pb.part(t, swatch, cls, bone)


def _sausage_rings():
    """Ring heights: fine on the face (cheeks, smile, brows), coarser on the plain trunk, a dense pucker at the
    gathered bottom end and a rounded cap that hides under the toque."""
    zs = []
    z = SZ0
    while z < 1.0:
        zs.append(z)
        if z < 0.27:
            z += 0.0115
        elif z < 0.555:
            z += 0.025
        elif z < 0.72:
            z += 0.0190      # shoulders: even faces round the arm roots (refined further in _refine_slash_faces)
        elif z < 0.925:
            z += 0.0135
        else:
            z += 0.0185      # the visible rounded top above the brows, into the band
    zs.append(1.006)
    return zs


# Mustard grill scores: (u, z) end points, u = arc length round the frank from the front (front=True) or from the
# back (front=False), world +X positive. Front slashes rise to his left; back ones mirror.
SLASHES = ([(True, (-0.074, zc - 0.032), (0.074, zc + 0.032)) for zc in (0.600, 0.475, 0.350)] +
           [(False, (0.074, zc - 0.032), (-0.074, zc + 0.032)) for zc in (0.690, 0.565, 0.440, 0.315)])
GROOVE_D, GROOVE_W, GROOVE_LIP = 0.0085, 0.0098, 0.0020


def _slash_coords(co, bent):
    """(front_u, back_u): arc coordinates of a point round the sausage axis (bent or straight)."""
    ay = bend(co.z) if bent else 0.0
    x, y = co.x, co.y - ay
    rn = sausage_radius(co.z)
    return rn * math.atan2(x, -y), rn * math.atan2(x, y)


def slash_field(co, bent=True):
    """-> (core, halo, depth) for the nearest grill score: core/halo in 0..1 for colour, depth = radial offset."""
    uf, ub = _slash_coords(co, bent)
    core = halo = 0.0
    depth = 0.0
    for front, (u0, z0), (u1, z1) in SLASHES:
        u = uf if front else ub
        if abs(u) > 0.13:
            continue
        du, dz = u1 - u0, z1 - z0
        L2 = du * du + dz * dz
        s = ((u - u0) * du + (co.z - z0) * dz) / L2
        sc = max(0.0, min(1.0, s))
        d = math.hypot(u - (u0 + du * sc), co.z - (z0 + dz * sc))
        if d > 0.05:
            continue
        taper = math.sin(math.pi * max(0.0, min(1.0, s))) ** 0.55
        g = math.exp(-(d / GROOVE_W) ** 2)
        lip = math.exp(-((d - 1.8 * GROOVE_W) / (0.75 * GROOVE_W)) ** 2)
        depth += -GROOVE_D * taper * g + GROOVE_LIP * taper * lip
        core = max(core, min(1.0, 1.25 * taper * math.exp(-(d / (GROOVE_W * 0.90)) ** 2)))
        halo = max(halo, taper ** 0.7 * math.exp(-(d / (GROOVE_W * 3.0)) ** 2))
    return core, halo, depth


def _near_arm_root(co):
    """True where the (straight-lathe) skin point sits where an arm enters the body."""
    if abs(co.x) < 0.07 or not (0.56 < co.z < 0.72):
        return False
    return arm_root_dist(Vector((co.x, co.y + bend(co.z), co.z))) < 0.004


def _refine_slash_faces(obj, grilled=True):
    """Subdivide only the faces under the grill scores (so the grooves and their halo can be sculpted) and round
    the arm roots (so the arm/skin junction follows a round body instead of the lathe's flat side facets)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    sel = set()
    for f in bm.faces:
        for v in f.verts:
            if _near_arm_root(v.co) or (grilled and slash_field(v.co, bent=False)[1] > 0.55):
                sel.add(f)
                break
    edges = set()
    for f in sel:
        edges.update(f.edges)
    bmesh.ops.subdivide_edges(bm, edges=list(edges), cuts=1, use_grid_fill=True, use_only_quads=False)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    # new midpoints lie on chords: push them back onto the round surface
    for v in bm.verts:
        r = math.hypot(v.co.x, v.co.y)
        if r > 1e-6 and SZ0 + 0.01 < v.co.z < SZ1 - 0.14:
            k = sausage_radius(v.co.z) / r
            v.co.x *= k
            v.co.y *= k
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def _cull_faces(obj, hidden):
    """Delete faces whose verts are all hidden (inside the pedestal cup / under the toque)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    dead = [f for f in bm.faces if all(hidden(v.co) for v in f.verts)]
    bmesh.ops.delete(bm, geom=dead, context="FACES")
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def build_sausage(pb, sausage, team):
    grilled = True                # one grilled brat on both teams
    scored = True                 # grill scores on both teams
    prof = [(sausage_radius(z), z) for z in _sausage_rings()]
    prof.append((0.0, SZ1))
    prof[0] = (sausage_radius(SZ0), SZ0)
    obj = S.lathe("b_sausage", prof, segments=28, cap_bottom=True, cap_top=False)
    # concentrate the ring segments on the front (face, cheeks, smile): phi' = phi - a sin(phi), phi from -Y
    for v in obj.data.vertices:
        x, y = v.co.x, v.co.y
        r = math.hypot(x, y)
        if r < 1e-7:
            continue
        phi = math.atan2(x, -y)
        phi2 = phi - 0.34 * math.sin(phi)
        v.co.x, v.co.y = r * math.sin(phi2), -r * math.cos(phi2)
    obj.data.update()
    _cull_faces(obj, lambda co: co.z < PED_H - 0.012 or co.z > 0.992)
    if not _ARM_ROOT_SEGS:
        _ARM_ROOT_SEGS.extend(_root_segs())
    # both teams are scored; only the condiment accents differ
    _refine_slash_faces(obj, scored)

    def shape(co, nrm):
        # evaluated on the straight lathe; the bend is added at the end
        x, y = co.x, co.y
        r = math.hypot(x, y)
        d = Vector((0, bend(co.z), 0))
        if r < 1e-6:
            return d
        radial = Vector((x / r, y / r, 0.0))
        # twisted casing tie: spiral folds gathering into the pedestal cup
        if co.z < 0.30:
            phi = math.atan2(y, x)
            w = 1.0 - S.smoothstep(0.215, 0.30, co.z)
            neck = math.exp(-((co.z - 0.222) / 0.024) ** 2)            # waist pinch right above the cup rim
            twist = 0.5 + 0.5 * math.cos(3 * phi + 38.0 * (co.z - 0.19))  # three spiral casing creases
            d += radial * (-0.0100 * neck - 0.0105 * w * twist ** 2)
        if y < 0:
            d += radial * face_bump(x, co.z)
        if scored:
            d += radial * slash_field(co, bent=False)[2]
        return d
    S.displace(obj, shape)
    S.noise_displace(obj, 0.0012, 14.0, seed=17)
    if scored:
        char = PP.ratio_hex("#2C0E06", sausage)
        caramel = PP.ratio_hex("#97401F", sausage)
    else:
        char = caramel = None

    def col(co, n):
        t = sausage_t(co.z)
        ay = bend(co.z)
        back = co.y - ay > 0
        v = 1.0 - 0.12 * max(0.0, t - 0.84) / 0.16 - 0.16 * (1 - S.smoothstep(0.0, 0.20, t))
        v *= 1.0 - 0.04 * max(0.0, n.z)
        v *= 1.0 + 0.05 * noise.noise(co * 11.0 + Vector((3.1, 0.7, 0.0)))   # faint toasted mottling
        rr, gg, bb = v, v * 0.97, v * 0.96
        if grilled:
            # caramel browning over the whole frank, heavier on the upper back where it sat on the grill
            brown = 0.10 + 0.10 * S.smoothstep(0.35, 0.95, t) * (1.0 if back else 0.35)
            brown += 0.10 * max(0.0, noise.noise(co * 7.0 + Vector((1.3, 5.1, 2.2))))
            rr *= 1.0 - brown * 0.55
            gg *= 1.0 - brown * 0.80
            bb *= 1.0 - brown * 0.85
        else:
            # frank: lighter, pinker belly; warmer brown-red toward the tied ends
            belly = math.exp(-((t - 0.40) / 0.26) ** 2) * (0.6 if back else 1.0)
            ends = 1.0 - S.smoothstep(0.0, 0.22, t) + S.smoothstep(0.80, 1.0, t)
            rr *= 1.0 - 0.12 * ends            # deeper, warmer tied ends; full brightness through the body
            gg *= 1.0 - 0.07 * belly - 0.18 * ends   # a touch less green on the belly = pinker
            bb *= 1.0 + 0.00 * belly - 0.14 * ends
        if scored:
            core, halo, _d = slash_field(co)
            for i, c in enumerate((caramel, char)):
                k = halo if i == 0 else core
                if k > 0:
                    rr, gg, bb = (rr + (c[0] - rr) * k, gg + (c[1] - gg) * k, bb + (c[2] - bb) * k)
        if co.y - ay < 0:   # a warm rosy flush on the cheeks
            k = min(1.0, face_bump(co.x, co.z) / CHEEK_H)
            rr *= 1.0 + 0.07 * k
            gg *= 1.0 - 0.05 * k
            bb *= 1.0 - 0.03 * k
            # soft contact shadow round each eye socket
            for sx in (-1, 1):
                de = math.hypot(co.x - sx * EYE_X, co.z - EYE_Z) / EYE_R
                a = 0.30 * math.exp(-((de - 1.02) / 0.22) ** 2)
                rr, gg, bb = rr * (1 - a), gg * (1 - a * 1.1), bb * (1 - a * 1.1)
        return (rr, gg, bb)
    if not _ARM_ROOT_SEGS:
        _ARM_ROOT_SEGS.extend(_root_segs())

    def col2(co, n):
        rr, gg, bb = col(co, n)
        if abs(co.x) > 0.06 and 0.52 < co.z < 0.76:   # soft contact shade where the arms enter the skin
            a = 0.34 * arm_contact(co)
            rr, gg, bb = rr * (1 - a), gg * (1 - a * 1.08), bb * (1 - a * 1.1)
        return (rr, gg, bb)
    pb.part(obj, sausage, "coat", "body", color=col2)
    return obj


def build_face(pb, sausage):
    # friendly arched brows: chunky, tapered, slightly raised at the outer ends
    for sx in (-1, 1):
        pts = sausage_path([(sx * 0.013, 0.868), (sx * 0.035, 0.888), (sx * 0.059, 0.892), (sx * 0.080, 0.879)],
                           0.0085, samples=9)
        b = S.tube("b_brow", pts, 0.0145, segments=6, flatten=0.62, up_hint=(0, -1, 0), cap_rings=2,
                   radius_fn=lambda t: 0.50 + 0.50 * math.sin(math.pi * min(1.0, t * 1.04)) ** 0.6)
        pb.part(b, "brow", "std", "brow")
    # wide smile: one clean curve whose ends tuck up into the cheeks
    surf_tube(pb, [(-0.055, 0.755), (-0.047, 0.741), (-0.027, 0.727), (0.0, 0.721), (0.027, 0.727), (0.047, 0.741),
                   (0.055, 0.755)], 0.0092, "mouth", "coat", name="b_smile", samples=20, offset=0.0016, segments=6,
              flatten=0.75, end=0.30)
    # eyes (drawn at runtime by the EyeSystem)
    lid_hex = PP.SWATCHES[sausage][0]
    for name, sx in (("eye_L", 1), ("eye_R", -1)):
        p, nrm = on_sausage(sx * EYE_X, EYE_Z, 0.0)
        center = p - nrm * (EYE_R * EYE_SINK)   # seated a little into the skin: the far eye stays inside the head outline
        yaw = 0.45 * math.degrees(math.atan2(nrm.x, -nrm.y))   # face mostly forward: no edge-riding
        pb.socket(name, center, "body", yaw_deg=yaw, eye_radius=EYE_R, eye_style="round", eye_lid=lid_hex,
                  lid_swatch=sausage)
    p, _n = on_sausage(0.0, 0.722, 0.0)
    pb.socket("mouth", p, "body")


def _rounded_polyline(pts, corner, step):
    """2D polyline with each interior corner filleted (quadratic Bezier, radius ~corner) and the straight runs
    subdivided to <= step, so a piped bead keeps one steady cross-section round the turns."""
    P = [Vector((x, z)) for (x, z) in pts]
    out = [P[0]]
    for i in range(1, len(P)):
        a, b = P[i - 1], P[i]
        last = i == len(P) - 1
        dab = (b - a).normalized()
        start = out[-1]
        end = b if last else b - dab * min(corner, 0.45 * (b - a).length)
        n = max(1, int(math.ceil((end - start).length / step)))
        out.extend(start.lerp(end, k / n) for k in range(1, n + 1))
        if not last:
            c = P[i + 1]
            q = b + (c - b).normalized() * min(corner, 0.45 * (c - b).length)
            for k in range(1, 4):
                t = k / 4
                out.append(end * (1 - t) ** 2 + b * 2 * t * (1 - t) + q * t * t)
            out.append(q)
    return out


def sauce_bead(name, pts_xz, half_w, height, sink, back=False, corner=0.012, step=0.024):
    """Piped condiment bead lying on the sausage: a domed cross-section (half_w wide each side, standing `height`
    proud, its foot `sink` under the skin) built in a surface frame (skin normal x path tangent), so it never
    twists or pinches at the turns. Low enough to stay inside the profile silhouette."""
    poly = _rounded_polyline(pts_xz, corner, step)
    P, N = [], []
    for q in poly:
        p, nrm = on_sausage(q.x, q.y, 0.0006, back)   # lifted by the chord sag between stations
        P.append(p)
        N.append(nrm)
    n = len(P)
    acc = [0.0]
    for i in range(1, n):
        acc.append(acc[-1] + (P[i] - P[i - 1]).length)
    prof = [(math.cos(math.pi * j / 4), math.sin(math.pi * j / 4)) for j in range(5)] + [(0.0, -1.0)]
    bm = bmesh.new()
    rings = []
    for i in range(n):
        tng = (P[min(n - 1, i + 1)] - P[max(0, i - 1)]).normalized()
        nn = (N[i] - tng * N[i].dot(tng)).normalized()
        lat = tng.cross(nn).normalized()
        u = acc[i] / acc[-1]
        e = min(1.0, min(acc[i], acc[-1] - acc[i]) / 0.016)       # rounded ends over the last 16 mm
        w = half_w * (0.35 + 0.65 * math.sqrt(e))
        hgt = height * (0.25 + 0.75 * math.sqrt(e))
        hgt *= 0.55 + 0.45 * S.smoothstep(0.010, 0.040, abs(poly[i].x))   # flush where it crosses the profile line
        ring = []
        for (cx, cy) in prof:
            off = lat * (cx * w) + nn * ((cy * (hgt + sink) - sink) if cy >= 0 else -sink * 1.8)
            ring.append(bm.verts.new(P[i] + off))
        rings.append(ring)
    m = len(prof)
    for i in range(n - 1):
        for j in range(m):
            j2 = (j + 1) % m
            bm.faces.new((rings[i][j], rings[i][j2], rings[i + 1][j2], rings[i + 1][j]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for poly_ in me.polygons:
        poly_.use_smooth = True
    return obj


def build_team_marks(pb, team):
    """The team's condiment hint: the same small zigzag on both teams (mustard or ketchup), front and back,
    piped across the grill scores. The scores themselves are sculpted into the sausage (see SLASHES)."""
    cond = pb.team_sw["condiment"]
    for back, z0, n, a in ((False, 0.655, 6, 0.052), (True, 0.66, 4, 0.046)):
        zz = [(0.0, z0)]
        for i in range(1, n):
            zz.append(((a if i % 2 else -a) * (1 - 0.1 * i / n), z0 - 0.018 - 0.056 * i))
        t = sauce_bead("b_zigzag", zz, 0.0150, 0.0028, 0.0030, back=back)
        pb.part(t, cond, "coat", "body")


# ----------------------------------------------------------------------------------------------
# Toque
# ----------------------------------------------------------------------------------------------

def _toque_xf():
    return (Matrix.Translation(Vector(TOQUE_BASE)) @ Matrix.Rotation(math.radians(TOQUE_TILT[1]), 4, "Y")
            @ Matrix.Rotation(math.radians(TOQUE_TILT[0]), 4, "X"))


def build_toque(pb):
    N = 11            # pleats
    seg = N * 4
    crown_prof = [(0.0, 0.020), (0.104, 0.020), (0.108, 0.050), (0.112, 0.090), (0.118, 0.135),
                  (0.124, 0.176), (0.126, 0.198), (0.126, 0.210), (0.121, 0.221), (0.110, 0.231), (0.092, 0.238),
                  (0.058, 0.244), (0.0, 0.247)]
    crown = S.lathe("b_toque", crown_prof, segments=seg, cap_bottom=False, cap_top=False, phase=math.pi / N)

    def puff(phi):
        return abs(math.sin(N * phi / 2)) ** 0.55   # 0 in the creases, 1 on the puffs

    def pleat(co, nrm):
        r = math.hypot(co.x, co.y)
        if r < 1e-6:
            return None
        phi = math.atan2(co.y, co.x)
        side = S.smoothstep(0.050, 0.090, co.z)
        rim = S.smoothstep(0.03, 0.11, r)          # pleats fade toward the top center
        p = puff(phi) - 0.62
        radial = Vector((co.x / r, co.y / r, 0.0))
        d = radial * (0.0120 * p * side * rim)
        if co.z > 0.205:                          # scalloped puffy top edge
            d += Vector((0, 0, 0.006 * (p + 0.3) * rim))
        return d
    S.displace(crown, pleat)

    final = {}

    def crown_col(co, n):
        # undo the toque transform to evaluate the pleat phase in local space
        lc = final["inv"] @ co
        phi = math.atan2(lc.y, lc.x)
        r = math.hypot(lc.x, lc.y)
        side = S.smoothstep(0.050, 0.090, lc.z) * S.smoothstep(0.03, 0.11, r)
        v = 1.0 - 0.16 * (1.0 - puff(phi)) * side
        return (v, v, v * 0.99)
    band_prof = [(0.090, 0.004), (0.108, -0.004), (0.118, -0.002), (0.1225, 0.008), (0.1235, 0.040), (0.1225, 0.056), (0.118, 0.063),
                 (0.110, 0.066)]
    band = S.lathe("b_toque_band", band_prof, segments=30, cap_bottom=False, cap_top=False)
    xf = _toque_xf() @ Matrix.Diagonal((TOQUE_SXY, TOQUE_SXY, 1.0, 1.0))
    crown.data.transform(Matrix.Diagonal((1.0, 1.0, TOQUE_SZ, 1.0)))
    for o in (crown, band):
        o.data.transform(xf)
        o.data.update()
    top = max(v.co.z for v in crown.data.vertices)
    TOQUE_TOP_LOCAL[0] = top
    for o in (crown, band):
        S.transform(o, loc=(0, 0, H - top))
    final["inv"] = (Matrix.Translation(Vector((0, 0, H - top))) @ xf).inverted()
    pb.part(crown, "chef_white", "std", "hat", color=crown_col)
    pb.part(band, "chef_white", "std", "hat", color=(0.985, 0.985, 0.98))
    tv = max(crown.data.vertices, key=lambda v: v.co.z).co
    return Vector((tv.x, tv.y, H))


# ----------------------------------------------------------------------------------------------
# Pedestal
# ----------------------------------------------------------------------------------------------

def build_pedestal(pb, segs=24):
    """Stepped, lathe-turned chess foot: a base-colour foot disc, a team-colour plinth step with a rounded edge,
    a deep concave cove, a crisp team-band bead, a short neck, then a flared cup hugging the tied frank end."""
    rb = pb.metrics["baseRadius"]
    foot = [(0.0, 0.0), (rb - 0.011, 0.0), (rb - 0.002, 0.004), (rb, 0.012), (rb, 0.027), (rb - 0.005, 0.035),
            (0.0, 0.035)]
    pb.part(S.lathe("b_ped_foot", foot, segments=segs, cap_bottom=False, cap_top=False), pb.team_sw["base"], "std",
            "root", color=lambda co, n: (0.8, 0.8, 0.8) if co.z < 0.003 else (1, 1, 1))
    # the pedestal shows the team colour: a bold team-colour plinth step, framed by the
    # base-colour foot below so it still reads on a square of the same colour
    plinth = [(0.0, 0.031), (0.212, 0.031), (0.2190, 0.042), (0.217, 0.057), (0.205, 0.064), (0.190, 0.066)]
    pb.part(S.lathe("b_ped_plinth", plinth, segments=segs, cap_bottom=False, cap_top=False), pb.team_sw["band"],
            "std", "root")
    prof = [(0.190, 0.066),                                   # base colour from the plinth ledge up
            (0.168, 0.073), (0.153, 0.086), (0.145, 0.103),   # concave cove
            (0.134, 0.126), (0.124, 0.138),                   # neck under the bead
            (0.130, 0.156), (0.143, 0.175), (0.147, 0.186), (0.141, PED_H), (0.112, PED_H),
            (0.0, PED_H)]                                     # flared cup with a rounded rim
    pb.part(S.lathe("b_ped_body", prof, segments=segs, cap_bottom=False, cap_top=False), pb.team_sw["base"], "std",
            "root", color=lambda co, n: (0.90, 0.90, 0.90) if 0.068 < co.z < 0.112 else (1, 1, 1))
    bead = S.torus("b_ped_bead", 0.141, 0.0115, seg_u=segs, seg_v=4)
    S.transform(bead, loc=(0, 0, 0.118))
    pb.part(bead, pb.team_sw["band"], "std", "root")


# ----------------------------------------------------------------------------------------------
# Arms, gloves, spatula
# ----------------------------------------------------------------------------------------------

def _orient(obj, origin, front, up):
    """Canonical (front=-Y, up=+Z) -> world front/up (same convention as parts.glove_fist)."""
    z = Vector(up).normalized()
    f = Vector(front)
    f = (f - z * f.dot(z)).normalized()
    y = -f
    x = y.cross(z)
    m = Matrix((x, y, z)).transposed().to_4x4()
    m.translation = Vector(origin)
    obj.data.transform(m)
    obj.data.update()


def open_glove(pb, name, center, wrist_dir, front=(0, -1, 0), size=1.0, bone="body"):
    """Relaxed open cartoon glove: palm, four fat fingers hanging away from the wrist, a thumb, a cuff.
    Canonical: wrist toward +Z, palm facing -Y, thumb toward -X."""
    s = size
    parts = [S.ellipsoid(name + "_palm", (0.034 * s, 0.017 * s, 0.033 * s), center=(0, 0, -0.002 * s), segments=12,
                         rings=7)]
    for i, (x, ln, curl) in enumerate(((-0.019, 0.034, 0.010), (-0.0065, 0.040, 0.012), (0.0065, 0.038, 0.012),
                                       (0.019, 0.030, 0.010))):
        x *= s
        p0 = Vector((x, 0.0, -0.020 * s))
        p1 = Vector((x * 1.22, -curl * 0.4 * s, -(0.020 + ln * 0.6) * s))
        p2 = Vector((x * 1.45, -curl * s, -(0.020 + ln) * s))   # spread fingers
        f = S.tube(name + "_finger", [p0, p1, p2], 0.0095 * s, segments=7, cap_rings=2)
        parts.append(f)
    thumb = S.tube(name + "_thumb", [(-0.026 * s, -0.004 * s, 0.004 * s), (-0.040 * s, -0.010 * s, -0.012 * s),
                                     (-0.045 * s, -0.016 * s, -0.026 * s)], 0.0105 * s, segments=8, cap_rings=2)
    parts.append(thumb)
    cuff = S.lathe(name + "_cuff", [(0.025 * s, 0.018 * s), (0.029 * s, 0.028 * s), (0.030 * s, 0.040 * s),
                                    (0.027 * s, 0.046 * s)], segments=16, cap_bottom=False, cap_top=False)
    parts.append(cuff)
    joined = B.join(parts, name)
    _orient(joined, center, front, wrist_dir)
    pb.part(joined, "glove", "std", bone, color=lambda co, n: (0.96, 0.96, 0.97))
    return joined


ARM_T = (0.0, 0.06, 0.13, 0.21, 0.30, 0.40, 0.50, 0.60, 0.70, 0.80, 0.90, 1.0)   # ring stations: dense through the shoulder flare, where the arm leaves the body


def _resample(points, ts):
    """Catmull-Rom through points, then re-stationed at arc-length fractions ts."""
    dense = S.catmull_rom([Vector(p) for p in points], samples=160)
    acc = [0.0]
    for i in range(1, len(dense)):
        acc.append(acc[-1] + (dense[i] - dense[i - 1]).length)
    out, j = [], 0
    for t in ts:
        target = t * acc[-1]
        while j < len(acc) - 2 and acc[j + 1] < target:
            j += 1
        seg = (acc[j + 1] - acc[j]) or 1.0
        out.append(dense[j].lerp(dense[j + 1], max(0.0, min(1.0, (target - acc[j]) / seg))))
    return out


def body_clearance(co):
    """Distance of a point outside the sausage skin (negative = inside)."""
    return math.hypot(co.x, co.y - bend(co.z)) - sausage_radius(co.z)


def hose_arm(pb, name, points, r_sh, r_wr, bone, sides=26):
    """Chunky white rubber-hose arm: full at the shoulder with a soft flare that sinks into the body, easing to the
    wrist, with a soft swell through the forearm. The spatula arm, which the face close-ups look straight down, gets 36 sides so
    its outline stays round; the far arm 20; a baked contact shade where it meets the skin seats it in the body."""
    pts = _resample(points, ARM_T)
    k = r_wr / r_sh

    def rf(t):
        base = 1.0 + (k - 1.0) * t
        flare = 0.16 * (1.0 - S.smoothstep(0.0, 0.30, t)) ** 1.5
        swell = 0.05 * math.sin(math.pi * min(1.0, t * 1.25))
        return base + flare + swell
    arm = S.tube(name, pts, r_sh, segments=sides, cap_rings=2, radius_fn=rf)

    def col(co, n):
        h = body_clearance(co)
        a = 0.30 * math.exp(-(max(0.0, h) / 0.016) ** 2)     # contact shade fading off the skin
        return (0.94 * (1 - a), 0.93 * (1 - a * 1.04), 0.92 * (1 - a * 1.08))
    return pb.part(arm, "glove", "std", bone, color=col)


def _cuff_roll(pb, name, center, wrist_dir, along, major, minor, bone):
    """Thick rolled cuff lip (a torus) round a glove wrist."""
    w = Vector(wrist_dir).normalized()
    t = S.torus(name, major, minor, seg_u=18, seg_v=6)
    q = Vector((0, 0, 1)).rotation_difference(w)
    t.data.transform(Matrix.Translation(Vector(center) + w * along) @ q.to_matrix().to_4x4())
    t.data.update()
    pb.part(t, "glove", "std", bone, color=(0.97, 0.97, 0.975))


ARM_R0, ARM_RW = 0.040, 0.031     # hose radius at the shoulder and the wrist


def _arm_ctrl():
    zs = 0.634
    ys = bend(zs) - 0.004
    yl = bend(0.40)
    right = [(-0.090, ys, zs + 0.018), (-0.150, ys - 0.012, 0.616), (-0.197, ys - 0.038, 0.570),
             (-0.223, HAND_R[1] + 0.012, 0.530)]
    left = [(0.090, ys, zs + 0.018), (0.156, ys + 0.003, 0.592), (0.188, yl + 0.004, 0.500),
            (0.196, yl - 0.030, 0.436)]
    return right, left


def arm_contact(co):
    """0..1 contact shade on the skin round the two arm roots (distance to the upper-arm tube surface)."""
    return math.exp(-(max(0.0, arm_root_dist(co)) / 0.016) ** 2)


def arm_root_dist(co):
    """Distance from co to the upper-arm tube surfaces (negative = inside an arm)."""
    best = 1.0
    for ctrl in _ARM_ROOT_SEGS:
        for (a, b, ra, rb) in ctrl:
            ab = b - a
            t = max(0.0, min(1.0, (co - a).dot(ab) / ab.length_squared))
            d = (co - (a + ab * t)).length - (ra + (rb - ra) * t)
            best = min(best, d)
    return best


def _root_segs():
    out = []
    for ctrl in _arm_ctrl():
        pts = _resample(ctrl, [i / 10 for i in range(5)])
        out.append([(pts[i], pts[i + 1], ARM_R0 * 1.16, ARM_R0 * 1.03) for i in range(len(pts) - 1)])
    return out


_ARM_ROOT_SEGS = []


def build_arms(pb):
    # right arm: leaves the body angled down (no shoulder knob), elbow out, fist in front holding the spatula upright
    right, left = _arm_ctrl()
    hose_arm(pb, "b_arm_R", right, ARM_R0, ARM_RW, "arm_R", sides=36)
    fist_w = (0.75, 0.05, 0.66)
    fist = PT.glove_fist(pb, "b_glove_R", HAND_R, wrist_dir=fist_w, front=(-0.25, -1, 0), size=1.28, bone="arm_R")

    def grip_col(co, n):   # a soft contact shade where the spatula shaft passes through the fist
        d = math.hypot(co.x - SPAT_X, co.y - SPAT_Y) - 0.0072
        a = 0.38 * math.exp(-(max(0.0, d) / 0.010) ** 2)
        return (0.96 * (1 - a), 0.96 * (1 - a * 1.03), 0.97 * (1 - a * 1.06))
    B.set_color(fist, grip_col)
    _cuff_roll(pb, "b_cuff_R", HAND_R, fist_w, 0.052 * 1.28, 0.037 * 1.28, 0.0125, "arm_R")
    # left arm: hangs down and a little out; big relaxed open hand flaring outward
    yl = bend(0.40)
    # elbow bent ~15 deg: the forearm swings forward so the hand sits in front of the hip, not at the floor
    hose_arm(pb, "b_arm_L", left, ARM_R0, ARM_RW, "arm_L", sides=20)
    hand_L = (0.222, yl - 0.056, 0.384)
    wl = (-0.45, 0.50, 1.0)
    open_glove(pb, "b_glove_L", hand_L, wrist_dir=wl, front=(-0.55, -0.75, 0.35), size=1.85, bone="arm_L")
    _cuff_roll(pb, "b_cuff_L", hand_L, wl, 0.044 * 1.85, 0.029 * 1.85, 0.0120, "arm_L")


def _blade(name, w, h, thick, z0, neck_len, neck_w):
    """Slotted spatula blade (flat plate in XZ facing -Y) from z0 (bottom of the neck) up."""
    bm = bmesh.new()
    pts = []
    zb = z0 + neck_len          # bottom edge of the blade
    zt = zb + h
    rt, rbm = 0.022, 0.012      # corner radii (top, bottom)
    # neck (left side going up), bottom-left corner, left edge, top-left corner, top, ... clockwise in XZ
    pts.append((-neck_w * 0.5, z0))
    pts.append((-w * 0.22, zb - 0.002))
    for i in range(4):
        a = math.pi * 1.5 - (math.pi / 2) * (i / 3)
        pts.append((-w / 2 + rbm + rbm * math.cos(a), zb + rbm + rbm * math.sin(a)))
    for i in range(6):
        a = math.pi - (math.pi / 2) * (i / 5)
        pts.append((-w / 2 + rt + rt * math.cos(a), zt - rt + rt * math.sin(a)))
    for i in range(6):
        a = math.pi / 2 - (math.pi / 2) * (i / 5)
        pts.append((w / 2 - rt + rt * math.cos(a), zt - rt + rt * math.sin(a)))
    for i in range(4):
        a = 0.0 - (math.pi / 2) * (i / 3)
        pts.append((w / 2 - rbm + rbm * math.cos(a), zb + rbm + rbm * math.sin(a)))
    pts.append((w * 0.22, zb - 0.002))
    pts.append((neck_w * 0.5, z0))
    vf = [bm.verts.new((x, -thick / 2, z)) for (x, z) in pts]
    face = bm.faces.new(vf)
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    for v in [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]:
        v.co.y += thick
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    # a small chamfer round the outline (smooth-shaded) so the steel edge catches a bright rim highlight
    S.bevel(obj, 0.0022, segments=1, limit_angle=60.0)
    # four slots
    cutters = []
    for i in range(4):
        x = (-0.0285 + 0.019 * i) * (w / 0.10)
        c = S.capsule("b_slot", 0.0060, zb + 0.028, zt - 0.026, segments=8, rings_cap=2, rings_mid=1)
        S.transform(c, scale=(1, 4, 1))
        S.transform(c, loc=(x, 0, 0))
        cutters.append(c)
    S.boolean(obj, B.join(cutters, "b_slots"))
    for p in obj.data.polygons:      # flat stamped faces, smooth chamfered rim
        p.use_smooth = abs(p.normal.y) < 0.9
    return obj


def build_spatula(pb):
    x, y = SPAT_X, SPAT_Y
    # dark handle with rounded end, steel ferrule, steel shaft
    handle = S.tube("b_spat_handle", [(x, y, 0.068), (x, y, 0.140), (x, y, 0.215)], 0.0135, segments=10, cap_rings=2,
                    radius_fn=lambda t: 0.92 + 0.08 * math.sin(math.pi * t))
    pb.part(handle, "handle_dark", "std", "arm_R", color=(1.0, 0.98, 0.96))
    ferrule = S.tube("b_spat_ferrule", [(x, y, 0.212), (x, y, 0.236)], 0.0145, segments=10, cap_rings=2)
    pb.part(ferrule, "steel", "std", "arm_R")
    zf = HAND_R[2]
    shaft = S.tube("b_spat_shaft", [(x, y, 0.230), (x, y, zf - 0.055), (x, y, zf - 0.035),
                                    (x, y, zf + 0.035), (x, y, zf + 0.055), (x, y, 0.648)],
                   0.0072, segments=8, cap_rings=1, flatten=0.75, up_hint=(1, 0, 0))

    def shaft_col(co, n):   # the steel darkens where it enters and leaves the fist, so the grip reads as holding it
        e = abs(co.z - zf) - 0.035
        v = 0.55 if e < 0 else 1.0 - 0.45 * math.exp(-(e / 0.016) ** 2)
        return (v, v, v)
    pb.part(shaft, "steel", "std", "arm_R", color=shaft_col)
    blade = _blade("b_spat_blade", 0.112, 0.150, 0.0075, 0.636, 0.034, 0.016)
    S.transform(blade, rot_deg=(0, 0, -18))   # angled a little toward the key light so the steel catches it
    S.transform(blade, loc=(x, y, 0))
    pb.part(blade, "steel", "std", "arm_R")


# ----------------------------------------------------------------------------------------------

def build(team):
    pb = PieceBuilder("B", team, body_pivot=(0, 0, PED_H))
    sausage = pb.team_sw["sausage"]
    pb.joint("arm_R", (-0.112, -0.010, 0.628))
    pb.joint("arm_L", (0.112, -0.010, 0.628))
    pb.joint("brow", (0.0, -0.13, 0.88))
    build_pedestal(pb)
    build_sausage(pb, sausage, team)
    build_face(pb, sausage)
    build_team_marks(pb, team)
    top = build_toque(pb)
    pb.joint("hat", (TOQUE_BASE[0], TOQUE_BASE[1], TOQUE_BASE[2] + (H - TOQUE_TOP_LOCAL[0])))
    build_arms(pb)
    build_spatula(pb)
    pb.socket("top", top, "hat")
    pb.socket("hand_R", HAND_R, "arm_R")
    pb.socket("chest", on_sausage(0.0, 0.54, 0.0)[0], "body")
    if os.environ.get("BISHOP_DEBUG"):
        tally = {}
        for o in pb.parts:
            k = o.name.split(".")[0]
            tally[k] = tally.get(k, 0) + S.triangulate_count(o)
        B.log("bishop tris by part:", ", ".join(f"{k}={v}" for k, v in sorted(tally.items(), key=lambda kv: -kv[1])))
    return pb.finish(ao_distance=0.10)
