"""Rook: Castle Squeezy.

A cartoon condiment squeeze bottle with a peanut-shaped body (full belly, soft waist, round head),
a thick drip-edged mantle over the shoulders, a ribbed screw collar and a crenellated castle cap
with a pointy nozzle on top. Big round eyes, arched brows, a ball nose and a toothy open grin.
Stubby rubber arms with little three-fingered hands. A cream castle-shield emblem with a tower top
and an arched door on the belly. Two-tier pedestal (team base on top, team band below).
Team cues: the whole bottle is the team condiment (mustard yellow / ketchup red), the cap,
mantle and nozzle are the darker team cap color; pedestal cream + mustard or charcoal + ketchup.
Height 0.95 (art/piece-metrics.json).
"""
from __future__ import annotations

import math

import bmesh
import bpy
from mathutils import Vector

import bclib as B
import parts as PT
import piece_palette as PP
import shapes as S
from piece import PieceBuilder

H = 0.95
PED_H = 0.095
BODY_Z0, BODY_Z1 = PED_H, 0.690
COLLAR_Z0, COLLAR_Z1 = 0.660, 0.758
CAP_Z0, CAP_NOTCH, CAP_TOP, CAP_DECK = 0.750, 0.821, 0.865, 0.810
CAP_PIVOT, NOZZLE_PIVOT = 0.745, 0.792  # bone pivots (runtime contract; unchanged)
CAP_RO, CAP_RI = 0.164, 0.124
COLLAR_RO = 0.133
N_MERLONS = 8
CAP_CREASE = 0.75
EYE_Z, EYE_X, EYE_R = 0.577, 0.069, 0.054
EYE_SINK = 0.70  # sphere centre this many radii under the surface
MOUTH_Z = 0.500
MANTLE_Z = 0.660  # lower edge of the mantle at the front

# (r, z) control points of the bottle profile, bottom to top
_BODY_CTRL = [
    (0.165, 0.096), (0.196, 0.100), (0.205, 0.110), (0.204, 0.124), (0.193, 0.138), (0.189, 0.152),
    (0.196, 0.180), (0.204, 0.230), (0.200, 0.290), (0.185, 0.350), (0.170, 0.405), (0.167, 0.450),
    (0.175, 0.505), (0.183, 0.560), (0.180, 0.610), (0.165, 0.645), (0.138, 0.670), (0.100, 0.685),
    (0.045, 0.690),
]


def _dense_profile(samples=44):
    pts = S.catmull_rom([Vector((r, 0.0, z)) for (r, z) in _BODY_CTRL], samples=samples)
    return [(p.x, p.z) for p in pts]


_PROF = _dense_profile(200)


def _resample_profile(n, bend=0.03):
    """n points along the dense profile, spaced by arc length + bend * turning angle (denser at curves)."""
    P = [Vector(p) for p in _PROF]
    acc = [0.0]
    for i in range(1, len(P)):
        d = P[i] - P[i - 1]
        ang = 0.0
        if 1 < i:
            d0 = P[i - 1] - P[i - 2]
            if d0.length > 1e-9 and d.length > 1e-9:
                ang = d0.angle(d)
        acc.append(acc[-1] + d.length + bend * ang)
    out = []
    j = 0
    for k in range(n):
        t = acc[-1] * k / (n - 1)
        while j < len(acc) - 2 and acc[j + 1] < t:
            j += 1
        f = (t - acc[j]) / max(1e-9, acc[j + 1] - acc[j])
        p = P[j].lerp(P[j + 1], min(1.0, f))
        out.append((p.x, p.y))
    return out


def body_radius(z):
    """Radius of the bottle at height z (interpolated from the dense profile)."""
    if z <= _PROF[0][1]:
        return _PROF[0][0]
    for (r0, z0), (r1, z1) in zip(_PROF, _PROF[1:]):
        if z0 <= z <= z1:
            t = (z - z0) / max(1e-9, z1 - z0)
            return r0 + (r1 - r0) * t
    return 0.0


def body_normal(z):
    """Outward (nr, nz) normal of the profile at height z."""
    e = 0.004
    dr = (body_radius(z + e) - body_radius(z - e)) / (2 * e)
    n = Vector((1.0, -dr))
    n.normalize()
    return n.x, n.y


def _link_bm(name, bm):
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in me.polygons:
        p.use_smooth = True
    return obj


def _inside(p, poly):
    c = False
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        if (a.y > p.y) != (b.y > p.y):
            x = a.x + (p.y - a.y) * (b.x - a.x) / (b.y - a.y)
            if p.x < x:
                c = not c
    return c


def _dist_poly(p, poly):
    best = 1e9
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        ab = b - a
        t = max(0.0, min(1.0, (p - a).dot(ab) / max(1e-12, ab.length_squared)))
        best = min(best, (a + ab * t - p).length)
    return best


def slab(name, outline, radius_fn, lift, thick, bev=0.004, step=0.010, sink=0.004, edge=0.35, proj=None):
    """A flat, pillow-edged plate (front-view outline [(x, z)...]) hugging a surface: the top sits at
    lift + thick above the surface, the rim rounds down to edge * thick, and side walls sink into the body.
    Interior points come from a constrained Delaunay triangulation, so shading stays clean.
    proj(x, z, offset) -> point overrides the surface-of-revolution mapping."""
    from mathutils import geometry
    pts = [Vector(p) for p in _densify(outline, step * 0.6)]
    area = sum(a.x * b.y - b.x * a.y for a, b in zip(pts, pts[1:] + pts[:1]))
    if area < 0:
        pts.reverse()
    n = len(pts)
    extra = []
    for k in (0.45, 1.0):  # two inset rings round the rim
        for i in range(n):
            a, c = pts[i - 1], pts[(i + 1) % n]
            t = (c - a).normalized()
            q = pts[i] + Vector((-t.y, t.x)) * bev * k
            if _inside(q, pts) and _dist_poly(q, pts) > 0.3 * bev * k:
                extra.append(q)
    xs, zs = [p.x for p in pts], [p.y for p in pts]
    gz = min(zs) + step * 0.5
    row = 0
    while gz < max(zs):
        gx = min(xs) + step * (0.5 + 0.5 * (row % 2))
        while gx < max(xs):
            q = Vector((gx, gz))
            if _inside(q, pts) and _dist_poly(q, pts) > bev * 1.3:
                extra.append(q)
            gx += step
        gz += step * 0.87
        row += 1
    allv = pts + extra
    ov, oe, of, *_ = geometry.delaunay_2d_cdt(allv, [(i, (i + 1) % n) for i in range(n)], [list(range(n))], 1, 1e-7)

    def depth(q):
        d = _dist_poly(q, pts)
        u = min(1.0, d / bev)
        return thick * (edge + (1.0 - edge) * math.sqrt(max(0.0, 1.0 - (1.0 - u) ** 2)))
    bm = bmesh.new()
    bv = [bm.verts.new((q.x, -depth(q), q.y)) for q in ov]
    for f in of:
        try:
            bm.faces.new([bv[i] for i in f])
        except ValueError:
            pass
    bm.edges.ensure_lookup_table()
    boundary = [e for e in bm.edges if e.is_boundary]
    ret = bmesh.ops.extrude_edge_only(bm, edges=boundary)
    for g in ret["geom"]:
        if isinstance(g, bmesh.types.BMVert):
            g.co.y = sink
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.normal_update()
    front = [f for f in bm.faces if all(v.co.y < -thick * 0.9 for v in f.verts)]
    if front and sum(f.normal.y for f in front) > 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    for v in bm.verts:
        if proj:
            v.co = proj(v.co.x, v.co.z, lift - v.co.y)
        else:
            v.co = PT.on_front(radius_fn, v.co.x, v.co.z, lift - v.co.y)[0]
    return _link_bm(name, bm)


# ----------------------------------------------------------------------------------------------
# Body, pedestal, mantle, collar, cap, nozzle
# ----------------------------------------------------------------------------------------------

def build_pedestal(pb):
    rb = pb.metrics["baseRadius"]
    prof = [(0.0, 0.0), (rb - 0.014, 0.0), (rb - 0.003, 0.004), (rb, 0.016), (rb, 0.032),
            (rb - 0.005, 0.044), (rb - 0.014, 0.050), (0.0, 0.050)]
    # the pedestal shows the team colour. The foot on the board is base colour, then a bold
    # team-colour band, then a thin base-colour top rim, so the band reads on any square and against the bottle.
    band = S.lathe("r_band", prof, segments=28, cap_bottom=False, cap_top=False)
    pb.part(band, pb.team_sw["base"], "std", "root",
            color=lambda co, n: (0.82, 0.82, 0.82) if co.z < 0.004 else (1, 1, 1))
    rt = rb - 0.016
    zb = PED_H - 0.016   # top of the team band on the upper tier
    prof = [(0.0, 0.046), (rt - 0.006, 0.046), (rt, 0.053), (rt, zb)]
    pb.part(S.lathe("r_ped_band", prof, segments=28, cap_bottom=False, cap_top=False), pb.team_sw["band"], "std",
            "root")
    prof = [(rt, zb), (rt, PED_H - 0.012), (rt - 0.005, PED_H - 0.003), (rt - 0.016, PED_H), (0.0, PED_H)]
    top = S.lathe("r_ped", prof, segments=28, cap_bottom=False, cap_top=False)
    pb.part(top, pb.team_sw["base"], "std", "root")


CHEEKS = [(sx * 0.100, 0.514, 0.050, 0.036) for sx in (-1, 1)]  # front-view (x, z) centre and radii of the blush
# eye sockets. A soft dish pressed into the bottle round each eye (depth SOCKET_D at the centre, gone at
# SOCKET_R), and the eyeball sunk with it, so the eyes sit in the surface instead of standing proud in profile.
SOCKET_D, SOCKET_R = 0.026, 0.080  # deeper, the eye crown now sits about flush with the head line
_EYE_VIS = EYE_R * math.sqrt(1.0 - EYE_SINK ** 2)  # radius of the visible white


def socket_depth(rho):
    """Depth of the eye socket at distance rho from the eye's surface point."""
    if rho >= SOCKET_R:
        return 0.0
    return SOCKET_D * (1.0 - (rho / SOCKET_R) ** 2) ** 2


def eye_surface_points():
    return [PT.on_front(body_radius, sx * EYE_X, EYE_Z, 0.0)[0] for sx in (1, -1)]


def blush_rgb(team):
    return (1.0, 0.74, 0.55) if team == "mustard" else (0.92, 0.62, 0.74)


def _lathe_front_dense(name, profile, segments, a):
    """Lathe with the azimuth packed toward the front (-Y): spacing a * uniform there, (3 - 2a) * uniform at
    the back. The face (eye sockets, blush) gets a finer grid without paying for it all the way round."""
    bm = bmesh.new()
    phis = []
    for j in range(segments):
        u = -1.0 + 2.0 * j / segments
        phis.append(-math.pi / 2 + math.pi * (a * u + (1.0 - a) * u ** 3))
    rings = []
    for (r, z) in profile:
        if r <= 1e-7:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(f), r * math.sin(f), z)) for f in phis])
    for i in range(len(rings) - 1):
        ra, rb = rings[i], rings[i + 1]
        for j in range(segments):
            j2 = (j + 1) % segments
            if len(ra) == 1:
                bm.faces.new((ra[0], rb[j], rb[j2]))
            elif len(rb) == 1:
                bm.faces.new((ra[j], ra[j2], rb[0]))
            else:
                bm.faces.new((ra[j], ra[j2], rb[j2], rb[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.normal_update()
    out = [f for f in bm.faces if f.normal.dot(f.calc_center_median() - Vector((0, 0, f.calc_center_median().z))) < 0]
    if len(out) > len(bm.faces) // 2:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    return _link_bm(name, bm)


def _resample_face_dense(n):
    """Like _resample_profile, with extra rings through the face band (eye sockets and cheeks)."""
    P = [Vector(p) for p in _PROF]
    acc = [0.0]
    for i in range(1, len(P)):
        d = P[i] - P[i - 1]
        ang = 0.0
        if 1 < i:
            d0 = P[i - 1] - P[i - 2]
            if d0.length > 1e-9 and d.length > 1e-9:
                ang = d0.angle(d)
        zc = 0.5 * (P[i].y + P[i - 1].y)
        w = 1.0 + 0.85 * S.smoothstep(0.43, 0.49, zc) * (1.0 - S.smoothstep(0.63, 0.67, zc))
        acc.append(acc[-1] + (d.length + 0.03 * ang) * w)
    out = []
    j = 0
    for k in range(n):
        t = acc[-1] * k / (n - 1)
        while j < len(acc) - 2 and acc[j + 1] < t:
            j += 1
        f = (t - acc[j]) / max(1e-9, acc[j + 1] - acc[j])
        p = P[j].lerp(P[j + 1], min(1.0, f))
        out.append((p.x, p.y))
    return out


def _cheek_k(co):
    k = 0.0
    if co.y < 0.0:
        for cx, cz, ax, az in CHEEKS:
            rho = math.hypot((co.x - cx) / ax, (co.z - cz) / az)
            k = max(k, 1.0 - S.smoothstep(0.0, 1.0, rho))
    return k


def build_body(pb, bottle, team):
    prof = [(0.0, BODY_Z0 + 0.001)] + _resample_face_dense(26)[:-1] + [(0.0, BODY_Z1)]
    body = _lathe_front_dense("r_body", prof, 36, 0.70)
    eyes = eye_surface_points()

    def dent(co, nrm):
        if co.y > -0.05:
            return None
        d = max(socket_depth((co - e).length) for e in eyes)
        if d <= 0.0:
            return None
        nr, nz = body_normal(co.z)
        rxy = math.hypot(co.x, co.y)
        return -Vector((co.x / rxy * nr, co.y / rxy * nr, nz)) * d
    S.displace(body, dent)
    S.noise_displace(body, 0.0010, 16.0, seed=4)

    def shade(co):
        t = (co.z - BODY_Z0) / (BODY_Z1 - BODY_Z0)
        return 0.90 + 0.10 * S.smoothstep(0.05, 0.6, t)

    if team == "mustard":
        def col(co, n):
            # blush painted straight into the bottle's vertex colour (no extra geometry, so no rim or seam)
            k = _cheek_k(co)
            return tuple(shade(co) * (1.0 + (b - 1.0) * k) for b in blush_rgb(team))
        pb.part(body, bottle, "coat", "body", color=col)
        return body

    # Ketchup: a multiply-only tint can't lighten red, so the cheek faces of the same mesh point at the shared
    # `blush` swatch and their vertex colour fades from the exact bottle red (at the patch edge) to a rosy pink.
    # One mesh, shared smooth normals: no decal, no rim, no z-fight.
    pb.part(body, bottle, "coat", "body")
    me = body.data
    me.calc_loop_triangles()
    kv = [_cheek_k(v.co) for v in me.vertices]
    # the shared `tongue` swatch (roughness 0.35, close to the bottle's 0.28) instead of `blush` (0.50): a
    # gloss step at the patch edge would draw hard pale boxes. Colour is continuous at the edge (exact
    # bottle red), and the falloff k is the same round ellipse as Mustard's painted blush, so the shape matches.
    red = PP.ratio_hex(PP.SWATCHES[bottle][0], "tongue")
    pink = (1.0, 1.0, 1.0)  # the full `tongue` rose at the centre (a saturated coral-pink, darker than a highlight)
    uvl = B.ensure_uv(body)
    ub = pb.pal.uv("tongue")
    attr = me.color_attributes.active_color
    for poly in me.polygons:
        if max(kv[i] for i in poly.vertices) <= 0.0:
            for li in poly.loop_indices:
                c = shade(me.vertices[me.loops[li].vertex_index].co)
                attr.data[li].color = (c, c, c, 1.0)
            continue
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            k, sh = kv[vi] ** 0.6, shade(me.vertices[vi].co)  # same round falloff as Mustard, eased
            uvl.data[li].uv = ub
            attr.data[li].color = tuple(sh * (red[c] + (pink[c] - red[c]) * k) for c in range(3)) + (1.0,)
    me.update()
    return body


# drips on the mantle's lower edge: (azimuth from the front, length, half width); none over the face
_DRIPS = [(1.55, 0.030, 0.30), (2.35, 0.042, 0.34), (3.20, 0.028, 0.28), (3.95, 0.040, 0.34), (4.75, 0.030, 0.30)]


def _drip(phi):
    front = -math.pi / 2
    best = 0.0
    for c, L, w in _DRIPS:
        d = math.atan2(math.sin(phi - front - c), math.cos(phi - front - c))
        if abs(d) < w:
            best = max(best, L * math.cos(0.5 * math.pi * d / w) ** 1.3)
    return best


def build_mantle(pb, cap_sw, shade):
    """The thick cap-colored band over the bottle's shoulders: a rounded bead edge with a few soft drips
    at the sides and back (the kitchen team bottles use the same language)."""
    segs, z_top = 40, 0.688
    lip = [(-0.003, 0.004), (0.007, -0.005), (0.015, -0.0045), (0.0195, 0.003), (0.0205, 0.012)]  # (thickness, dz)
    bm = bmesh.new()
    grid = []
    for i in range(segs):
        phi = math.tau * i / segs
        c, s = math.cos(phi), math.sin(phi)
        side = c * c  # 0 at front/back, 1 at the sides
        back = max(0.0, s)
        zb = MANTLE_Z - 0.016 * side - 0.006 * back - _drip(phi)
        rows = [(t, zb + dz) for (t, dz) in lip]
        z1 = zb + 0.012
        n_up = 3
        for k in range(1, n_up + 1):
            f = k / n_up
            z = z1 + (z_top - z1) * f
            rows.append((0.0205 - 0.010 * f ** 1.6, z))
        col = []
        for (t, z) in rows:
            nr, nz = body_normal(z)
            rr, zz = body_radius(z) + nr * t, z + nz * t
            col.append(bm.verts.new((rr * c, rr * s, zz)))
        grid.append(col)
    for i in range(segs):
        a, b = grid[i], grid[(i + 1) % segs]
        for k in range(len(a) - 1):
            bm.faces.new((a[k], b[k], b[k + 1], a[k + 1]))
    bm.normal_update()
    flip = [f for f in bm.faces if f.normal.dot(Vector((f.calc_center_median().x, f.calc_center_median().y, 0.0))) < 0]
    if flip:
        bmesh.ops.reverse_faces(bm, faces=flip)
    m = _link_bm("r_mantle", bm)
    pb.part(m, cap_sw, "coat", "body", color=lambda co, n: tuple(c * (0.90 + 0.10 * max(0.0, n.z)) for c in shade))


COLLAR_RIBS = 21


def build_collar(pb, bottle):
    """Ribbed screw collar in the bottle color: 26 bold square ribs with dark grooves, round rims."""
    z0, z1, ro = COLLAR_Z0, COLLAR_Z1, COLLAR_RO
    # the top flares out into a lip that runs up under the crown, so the cap reads screwed on, not stacked
    prof = [(0.112, z0), (ro, z0 + 0.016), (ro, z1 - 0.024),
            (ro + 0.005, z1 - 0.014), (ro + 0.012, z1 - 0.006), (ro + 0.016, z1)]
    n = 4 * COLLAR_RIBS
    collar = S.lathe("r_collar", prof, segments=n, cap_bottom=False, cap_top=False, phase=math.pi / n)
    depth = 0.0034

    def rib(co, nrm):
        r = math.hypot(co.x, co.y)
        if r < ro - 0.0015:
            return None
        phi = math.atan2(co.y, co.x)
        w = S.smoothstep(z0 + 0.008, z0 + 0.016, co.z) * (1.0 - S.smoothstep(z1 - 0.030, z1 - 0.022, co.z))
        d = (depth if math.cos(COLLAR_RIBS * phi) > 0 else -depth) * w
        return Vector((co.x / r * d, co.y / r * d, 0.0))
    S.displace(collar, rib)

    def col(co, nrm):
        r = math.hypot(co.x, co.y)
        k = 0.66 + 0.26 * S.smoothstep(ro - depth * 0.8, ro + depth * 0.8, r)  # grooves dark, ribs bright
        return (k, k, k)
    pb.part(collar, bottle, "coat", "body", color=col)


def _merlon_cols():
    """Coarse cage columns (u in merlon periods, merlon height factor): a tight pair at every merlon side,
    so the subdivided cap gets square merlons with soft vinyl edges and flat crenel floors."""
    F, e = 0.54, 0.014
    per = [(-e, 0.0), (e, 1.0), (F - e, 1.0), (F + e, 0.0)]
    return [(m + u, h) for m in range(N_MERLONS) for (u, h) in per]


def build_cap(pb, cap_sw, shade):
    """Crenellated castle cap: a thick ring with 8 square, flat-topped merlons and a recessed deck.
    Built as a coarse cage, Catmull-Clark subdivided once, then the walls are snapped back to true
    cylinders so the silhouette stays round while every edge gets an even, smooth bevel."""
    phase = -math.pi / 2 - (0.27 * math.tau / N_MERLONS)  # a merlon centered on the front
    ro, ri = CAP_RO, CAP_RI
    bm = bmesh.new()
    grid = []
    for (u, hf) in _merlon_cols():
        phi = phase + math.tau * u / N_MERLONS
        h = CAP_NOTCH + (CAP_TOP - CAP_NOTCH) * hf
        prof = [
            (0.110, CAP_Z0 + 0.004), (ro - 0.007, CAP_Z0), (ro, CAP_Z0 + 0.007), (ro, h - 0.007), (ro - 0.007, h),
            (ri + 0.007, h), (ri, h - 0.007), (ri, CAP_DECK + 0.006), (0.074, CAP_DECK),
        ]
        c, s = math.cos(phi), math.sin(phi)
        grid.append([bm.verts.new((r * c, r * s, z)) for (r, z) in prof])
    n = len(grid)
    for i in range(n):
        a, b = grid[i], grid[(i + 1) % n]
        for k in range(len(a) - 1):
            bm.faces.new((a[k], b[k], b[k + 1], a[k + 1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.normal_update()
    test = [f for f in bm.faces if math.hypot(*f.calc_center_median().xy) > CAP_RO - 0.001]
    if test and sum(f.normal.dot(Vector((*f.calc_center_median().xy, 0)).normalized()) for f in test) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    cap = _link_bm("r_cap_cage", bm)
    # semi-sharp creases keep the merlons square through the subdivision (only the edges soften)
    me = cap.data
    cr = me.attributes.new("crease_edge", "FLOAT", "EDGE")
    for e in me.edges:
        cr.data[e.index].value = CAP_CREASE
    S.subdivide(cap, levels=1)
    # CC pulls the walls inward between columns; scale each column back so the outer wall is a true cylinder
    key = lambda co: round(math.atan2(co.y, co.x), 3)  # noqa: E731
    wall = {}
    for v in cap.data.vertices:
        r = math.hypot(v.co.x, v.co.y)
        if CAP_Z0 + 0.02 < v.co.z < CAP_NOTCH - 0.015 and r > 0.5 * (ro + ri):
            wall[key(v.co)] = max(wall.get(key(v.co), 0.0), r)
    ks = sorted(wall)
    for v in cap.data.vertices:
        ph = key(v.co)
        if ph in wall:
            f = ro / wall[ph]
        else:  # nearest measured column
            j = min(ks, key=lambda q: abs(math.atan2(math.sin(q - ph), math.cos(q - ph))))
            f = ro / wall[j]
        v.co.x *= f
        v.co.y *= f
    cap.data.update()
    cap.name = "r_cap"

    def col(co, n):
        k = 0.88 + 0.12 * max(0.0, n.z)
        r = math.hypot(co.x, co.y)
        if co.z < CAP_Z0 + 0.006:
            k *= 0.93  # any darker reads as a seam above the collar
        elif r < ri + 0.002 and co.z < CAP_DECK + 0.014:
            k *= 0.82  # the deck sits in shadow inside the ring
        return tuple(c * k for c in shade)
    pb.part(cap, cap_sw, "coat", "cap", color=col)


def build_nozzle(pb, cap_sw, shade):
    d = CAP_DECK
    prof = [(0.0, d - 0.004), (0.078, d - 0.004), (0.077, d + 0.006), (0.069, d + 0.020), (0.057, 0.838),
            (0.044, 0.872), (0.031, 0.902), (0.020, 0.926), (0.012, 0.940), (0.006, 0.947), (0.0, H)]
    noz = S.lathe("r_nozzle", prof, segments=16, cap_bottom=False, cap_top=False)
    pb.part(noz, cap_sw, "coat", "nozzle",
            color=lambda co, n: tuple(c * (0.90 + 0.10 * S.smoothstep(0.80, 0.94, co.z)) for c in shade))


# ----------------------------------------------------------------------------------------------
# Face, emblem, arms
# ----------------------------------------------------------------------------------------------


def build_face(pb, team, bottle):
    r = body_radius
    # nose: a round bottle-colored ball
    p, nrm = PT.on_front(r, 0.0, 0.535, 0.012)
    nose = S.ellipsoid("r_nose", (0.025, 0.023, 0.023), center=p, segments=14, rings=8)
    pb.part(nose, bottle, "coat", "body", color=(0.93, 0.90, 0.90))
    # brows: friendly arches, thick in the middle
    for sx in (-1, 1):
        pts = PT.face_path(r, [(sx * 0.030, 0.634), (sx * 0.070, 0.649), (sx * 0.110, 0.635)], 0.0075,
                           samples=10)
        b = S.tube("r_brow", pts, 0.0125, segments=6, flatten=0.65, up_hint=(0, -1, 0), cap_rings=2,
                   radius_fn=lambda t: 0.55 + 0.45 * math.sin(math.pi * min(1.0, t * 1.05)) ** 0.5)
        pb.part(b, "brow", "std", "body")
    # open grin: dark mouth, upper teeth, tongue
    W, D = 0.064, 0.050
    top = lambda x: MOUTH_Z + 0.011 * (x / W) ** 2 - 0.002  # noqa: E731  (corners up)
    pts = []
    for i in range(21):
        a = math.pi * i / 20
        x = -W * math.cos(a)
        pts.append((x, top(x) - D * math.sin(a) ** 1.15 * (1 - 0.15 * (x / W) ** 2)))
    for i in range(1, 12):
        x = W * (1 - 2 * i / 12)
        pts.append((x, top(x)))
    pb.part(slab("r_mouth", pts, r, 0.0008, 0.0030, bev=0.003), "mouth", "coat", "body")
    tw = W * 0.86
    tpts = []
    for i in range(13):
        x = -tw + 2 * tw * i / 12
        tpts.append((x, top(x) - 0.003 - 0.016 * max(0.0, 1 - (x / tw) ** 4) ** 0.5))
    for i in range(12, -1, -1):
        x = -tw + 2 * tw * i / 12
        tpts.append((x, top(x) - 0.002))
    pb.part(slab("r_teeth", tpts[:-1], r, 0.0028, 0.0030, bev=0.0025), "tooth", "coat", "body")
    gpts = [(0.031 * math.cos(math.pi * i / 16), MOUTH_Z - 0.040 + 0.016 * math.sin(math.pi * i / 16)) for i in range(17)]
    gpts += [(0.031 * math.cos(math.pi + math.pi * i / 10), MOUTH_Z - 0.040 + 0.004 * math.sin(math.pi + math.pi * i / 10))
             for i in range(1, 10)]
    pb.part(slab("r_tongue", gpts, r, 0.0026, 0.0028, bev=0.003), "tongue", "coat", "body")
    # eye sockets: big round eyes; the blink lid uses the bottle color
    lid_hex = PP.SWATCHES[bottle][0]
    for name, sx in (("eye_L", 1), ("eye_R", -1)):
        p, nrm = PT.on_front(r, sx * EYE_X, EYE_Z, 0.0)
        # sunk with the socket dish (by its depth at the white's rim), so the visible white keeps its size
        center = p - nrm * (EYE_R * EYE_SINK + socket_depth(_EYE_VIS))
        yaw = math.degrees(math.atan2(nrm.x, -nrm.y))
        pb.socket(name, center, "body", yaw_deg=yaw, eye_radius=EYE_R, eye_style="round", eye_lid=lid_hex,
                  lid_swatch=bottle)
    p, _n = PT.on_front(r, 0.0, MOUTH_Z - 0.015, 0.0)
    pb.socket("mouth", p, "body")


def _round_corners(pts, rad, seg=2, concave_only=True):
    """Fillet the corners of a closed 2D outline (quadratic arcs, radius ~rad, clamped to the edges).
    Concave corners pinch the slab's rim shading, so by default only those are filleted (cheap)."""
    P = [Vector(p) for p in pts]
    n = len(P)
    area = sum(p.x * q.y - q.x * p.y for p, q in zip(P, P[1:] + P[:1]))
    out = []
    for i in range(n):
        a, b, c = P[i - 1], P[i], P[(i + 1) % n]
        turn = (b - a).x * (c - b).y - (b - a).y * (c - b).x
        if (a - b).length < 1e-9 or (c - b).length < 1e-9 or (concave_only and turn * area >= 0):
            out.append((b.x, b.y))
            continue
        da = min(rad, (a - b).length * 0.45)
        dc = min(rad, (c - b).length * 0.45)
        p0 = b + (a - b).normalized() * da
        p2 = b + (c - b).normalized() * dc
        for k in range(seg + 1):
            t = k / seg
            q = p0 * (1 - t) ** 2 + b * 2 * t * (1 - t) + p2 * t * t
            out.append((q.x, q.y))
    return out


def _offset_poly(pts, d):
    """Offset a closed 2D outline outward by d (miter joins, clamped)."""
    P = [Vector(p) for p in pts]
    area = sum(a.x * b.y - b.x * a.y for a, b in zip(P, P[1:] + P[:1]))
    sgn = 1.0 if area > 0 else -1.0  # CCW: outward normal of edge t is (t.y, -t.x)
    out = []
    n = len(P)
    for i in range(n):
        a, b, c = P[i - 1], P[i], P[(i + 1) % n]
        t0 = (b - a).normalized()
        t1 = (c - b).normalized()
        n0 = Vector((t0.y, -t0.x)) * sgn
        n1 = Vector((t1.y, -t1.x)) * sgn
        m = (n0 + n1)
        if m.length < 1e-6:
            m = n0
        m.normalize()
        k = 1.0 / max(0.5, m.dot(n0))
        q = b + m * d * k
        out.append((q.x, q.y))
    return out


def build_emblem(pb, team):
    """Castle-shield badge on the belly: a crenellated tower top over a heater shield with an arched door,
    printed in cream with a team-ink rim (the kitchen team bottles carry the same mark)."""
    r = body_radius
    ink_hex = "#C26A00" if team == "mustard" else "#9A140E"
    ink_sw = pb.team_sw["condiment"]
    ink = PP.ratio_hex(ink_hex, ink_sw)
    zt = 0.398  # top of the tower crenellations
    tw, mw, md, th = 0.052, 0.026, 0.017, 0.040
    gw = (2 * tw - 3 * mw) / 2
    sw, L = 0.068, 0.132
    sz0 = zt - th  # the tower grows straight out of the shield's top edge: one fused badge
    side = []
    for i in range(1, 17):
        t = i / 16
        f = 1.0 if t < 0.30 else 1.0 - ((t - 0.30) / 0.70) ** 1.8
        side.append((sw * f, sz0 - L * t))
    tower = [(-tw, zt), (-tw + mw, zt), (-tw + mw, zt - md), (-tw + mw + gw, zt - md), (-tw + mw + gw, zt),
             (tw - mw - gw, zt), (tw - mw - gw, zt - md), (tw - mw, zt - md), (tw - mw, zt), (tw, zt)]
    outline = ([(-sw, sz0), (-tw, sz0)] + tower + [(tw, sz0), (sw, sz0)] + side
               + [(-x, z) for (x, z) in reversed(side[:-1])])
    outline = _round_corners(outline, 0.0045)
    dense = _densify(outline, 0.011)
    pb.part(slab("r_badge_rim", _offset_poly(outline, 0.0060), r, 0.0008, 0.0045, bev=0.0028, step=0.038),
            ink_sw, "coat", "body", color=ink)
    pb.part(slab("r_badge", outline, r, 0.0030, 0.0048, bev=0.0042, step=0.030, sink=0.0015), "label_cream",
            "coat", "body")
    # arched door in team ink
    dw, dz1, dz0 = 0.021, sz0 - 0.026, sz0 - 0.098
    door = [(dw, dz0), (dw, dz1 - dw)]
    for i in range(1, 12):
        a = math.pi * i / 12
        door.append((dw * math.cos(a), dz1 - dw + dw * 1.15 * math.sin(a)))
    door += [(-dw, dz1 - dw), (-dw, dz0 + 0.008), (-dw * 0.6, dz0 + 0.001), (0.0, dz0 - 0.002), (dw * 0.6, dz0 + 0.001),
             (dw, dz0 + 0.008)]
    door = _densify(door[1:] + door[:1], 0.008)
    pb.part(slab("r_door", door, r, 0.0080, 0.0014, bev=0.0016, sink=0.0068, step=0.013), ink_sw, "coat",
            "body", color=ink)
    pb.socket("chest", PT.on_front(r, 0.0, sz0 - 0.04, 0.01)[0], "body")


def _densify(pts, step):
    out = []
    for i in range(len(pts)):
        a, b = Vector(pts[i]), Vector(pts[(i + 1) % len(pts)])
        n = max(1, int((b - a).length / step))
        for k in range(n):
            p = a.lerp(b, k / n)
            out.append((p.x, p.y))
    return out


ARM_SHOULDER_Z = 0.425  # the arm leaves the bottle on the upper belly, below the mouth
_ARM_PATH = [  # (z, offset out from the bottle surface, azimuth forward of the side) shoulder -> elbow -> wrist
    (0.462, -0.040, 0.10), (0.440, -0.014, 0.10), (ARM_SHOULDER_Z, 0.000, 0.11), (0.400, 0.022, 0.13),
    (0.372, 0.036, 0.17),  # elbow: the upper arm swings out, the forearm drops and leans forward
    (0.338, 0.042, 0.28), (0.300, 0.043, 0.46),
]
ARM_WRIST_PH = 0.46


def _arm_point(sx, z, d, ph):
    rr = body_radius(z) + d
    return Vector((sx * rr * math.cos(ph), -rr * math.sin(ph), z))


def build_arms(pb, bottle):
    """short, stubby cartoon arms. Each grows out of the bottle just below the mouth line (it starts
    buried under the surface and peels away, so the junction is a soft fillet with no crease), swings out round the
    belly with a slight elbow bend, tapers from 1.0 to about 0.72 at the wrist and ends in a mitten hand held off
    the body: a soft palm, three fat fused finger lobes and a thumb."""
    tint = (0.93, 0.92, 0.92)
    for name, sx in (("arm_L", 1), ("arm_R", -1)):
        ctrl = [_arm_point(sx, z, d, ph) for (z, d, ph) in _ARM_PATH]
        pts = S.catmull_rom(ctrl, samples=12)
        arm = S.tube("r_" + name, pts, 0.037, segments=12, cap_rings=2,
                     radius_fn=lambda t: (0.60 + 0.40 * S.smoothstep(0.0, 0.30, t))
                     * (1.0 - 0.22 * S.smoothstep(0.30, 1.0, t)))
        pb.part(arm, bottle, "coat", name, color=tint)
        wrist = ctrl[-1]
        tang = (ctrl[-1] - ctrl[-2]).normalized()
        out = Vector((sx * math.cos(ARM_WRIST_PH), -math.sin(ARM_WRIST_PH), 0.0))  # away from the bottle at the hand
        fwd = Vector((-sx * math.sin(ARM_WRIST_PH), -math.cos(ARM_WRIST_PH), 0.0))  # the hand's front (thumb side)
        hc = wrist + tang * 0.028 + out * 0.003
        # mitten palm, flattened against the body direction
        palm = S.ellipsoid("r_palm", (0.032, 0.037, 0.037), center=hc, segments=10, rings=7)
        pb.part(palm, bottle, "coat", name, color=tint)
        # three fat, rounded finger lobes side by side (front to back), curling in toward the body
        for k, dy in enumerate((-0.0122, 0.0, 0.0122)):
            ln = 0.026 - 0.004 * abs(k - 1)
            base = hc + fwd * dy + Vector((0, 0, -0.018))
            mid = base + out * 0.001 + Vector((0, 0, -ln * 0.55))
            tip = base - out * 0.006 + Vector((0, 0, -ln))
            f = S.tube("r_finger", [base, mid, tip], 0.0150, segments=7, cap_rings=2,
                       radius_fn=lambda t: 1.0 - 0.10 * t)
            pb.part(f, bottle, "coat", name, color=tint)
        # thumb on the front, angled forward, in and down
        tb = hc + fwd * 0.025 - out * 0.004 + Vector((0, 0, 0.002))
        tt = tb + fwd * 0.012 - out * 0.008 + Vector((0, 0, -0.018))
        thumb = S.tube("r_thumb", [tb, tb.lerp(tt, 0.5), tt], 0.0142, segments=7, cap_rings=2,
                       radius_fn=lambda t: 1.0 - 0.10 * t)
        pb.part(thumb, bottle, "coat", name, color=tint)


def build(team):
    pb = PieceBuilder("R", team, body_pivot=(0, 0, PED_H))
    bottle, cap_sw = pb.team_sw["bottle"], pb.team_sw["cap"]
    # the cap swatches sit very close to the bottle colors; darken them so the castle cap reads
    if team == "mustard":
        shade = PP.ratio_hex("#E68000", cap_sw)  # brighter, more saturated orange
    else:
        # a mustard-gold cap and overflow on the red bottle: a clear light trim that separates from
        # the red. Existing swatch, no new colors.
        cap_sw = "bottle_cap_m"
        shade = PP.ratio_hex("#E6A400", cap_sw)
    pb.joint("cap", (0.0, 0.0, CAP_PIVOT))
    pb.joint("nozzle", (0.0, 0.0, NOZZLE_PIVOT), parent="cap")
    # the arm pivots sit at the true shoulder, where the arm leaves the bottle,
    # so idle lifts and cheers swing the whole arm from the shoulder instead of opening a gap at the root
    sh = _arm_point(1, ARM_SHOULDER_Z, 0.0, 0.11)
    pb.joint("arm_L", (sh.x, sh.y, sh.z))
    pb.joint("arm_R", (-sh.x, sh.y, sh.z))
    build_pedestal(pb)
    build_body(pb, bottle, team)
    build_mantle(pb, cap_sw, shade)
    build_collar(pb, bottle)
    build_cap(pb, cap_sw, shade)
    build_nozzle(pb, cap_sw, shade)
    build_face(pb, team, bottle)
    build_emblem(pb, team)
    build_arms(pb, bottle)
    pb.socket("top", (0.0, 0.0, H), "nozzle")
    return pb.finish(ao_distance=0.10)
