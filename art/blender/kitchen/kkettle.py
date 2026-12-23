"""kkettle: the teapot (kettle) on the stove in the +Y wall run (kfurniture.ISLAND).

Split out of kprops.clutter() so it can be worked on on its own. kettle(x, y, zc) places it with
its base centred at (x, y) on the cooktop at counter height zc (Blender units, Z up).

A retro enamel stovetop kettle in the vinyl-toy style:
- body: one lathed mesh (steel foot ring, teal enamel, cream pin band, rolled chrome rim). The spout is
  part of the SAME mesh: a patch of body faces is opened and lofted (tangent to the body) into the spout
  tube, so the join is a continuous fillet with no crease or intersection;
- domed lid with a steel collar and a honey-wood knob;
- steel bullet whistle cap with a lip ring;
- bail handle: a smooth superellipse steel wire anchored in two sculpted lug plates just under the rim
  (on the spout/back axis), with a barrel-shaped honey-wood grip and steel ferrules.

Everything is built around the origin (base at z = 0, spout along +X), then rotated/placed, and only
then painted, so the Col tint (a fake specular highlight; kitchen_baked is unlit at runtime) is
evaluated with world-space normals.
"""
from __future__ import annotations

import math

import bmesh
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

import kcommon as K
import shapes as S

TAU = 2.0 * math.pi
# kstove keeps the front-right grate ring's top at top_z + 0.22 (its GRATE_TOP, ring radius 0.75), so the
# kettle's flat bottom rests exactly on it.
GRATE_TOP = 0.22
ROTZ = -22.0          # spout swung a little toward the Mustard seat (-Y) for a 3/4 read
SEG = 36              # lathe segments of the body; column 0 is the spout axis (+X)

# fake specular: half vector between the key sun and the Mustard seat's view of the stove
_SUN = Vector((0.539, -0.196, 0.819))           # three (0.539, 0.819, 0.196) -> Blender (x, -z, y)
_VIEW = Vector((0.27, -0.91, 0.33))   # kettle at x ~ -8.2 in the +Y run, seen from the Mustard seat
_H = (_SUN.normalized() + _VIEW.normalized()).normalized()


SPOT = (40.0, -68.0)   # world normal elevation / azimuth (deg) of the painted hot spot: the upper shoulder,
                       # on the seat side and clear of the spout root


def _gloss(broad=0.15, tight=0.7, p_broad=4.0, s_elev=3.6, s_az=14.0, sheen=0.06, white=(1.0, 1.0)):
    """Enamel: a broad sheen (n.H) plus ONE painted hot spot, a gaussian in normal space (elevation x
    azimuth) sized to the mesh so it interpolates cleanly per vertex (folded into Col; survives the bake)."""
    def fn(co, n):
        d = max(0.0, n.dot(_H))
        el = math.degrees(math.asin(max(-1.0, min(1.0, n.z))))
        az = math.degrees(math.atan2(n.y, n.x))
        daz = (az - SPOT[1] + 180.0) % 360.0 - 180.0
        spot = math.exp(-((el - SPOT[0]) / s_elev) ** 2 - (daz / s_az) ** 2) if n.z > 0 else 0.0
        v = 1.0 + broad * d ** p_broad + sheen * d
        sp = tight * spot          # white light: boost the channels the swatch is low in (white = (kr, kb) vs g)
        return (v + sp * white[0], v + sp, v + sp * white[1])
    return fn


def _metal(strength=0.7, power=18.0):
    """Steel/chrome reads by its reflections: bright sky above, a dark horizon band below, a hot spot."""
    def fn(co, n):
        d = max(0.0, n.dot(_H))
        v = 0.86 + 0.24 * max(0.0, n.z) - 0.30 * max(0.0, -n.z) ** 0.7 + strength * d ** power
        return (v, v, v)
    return fn


def _sample(ctrl, n, bend=0.6):
    """Smooth spline through ctrl [(r, z)], resampled to n points spaced by arc length + curvature
    (so rings cluster where the silhouette turns and the triangle budget goes where it shows)."""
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


def _resample(pts, n, power=1.0):
    """n points along a polyline at arc-length fractions (k/(n-1))**power (power > 1: denser at the start)."""
    acc = [0.0]
    for i in range(1, len(pts)):
        acc.append(acc[-1] + (pts[i] - pts[i - 1]).length)
    out, j = [], 0
    for k in range(n):
        target = acc[-1] * (k / (n - 1)) ** power
        while j < len(acc) - 2 and acc[j + 1] < target:
            j += 1
        span = (acc[j + 1] - acc[j]) or 1.0
        out.append(pts[j].lerp(pts[j + 1], min(1.0, max(0.0, (target - acc[j]) / span))))
    return out


def _lathe(name, prof, seg):
    obj = S.lathe(name, prof, segments=seg, cap_bottom=False, cap_top=False)
    return obj


def _orient(obj, origin, axis):
    """Map an object built around +Z at the origin onto `axis` at `origin`."""
    q = Vector(axis).normalized().to_track_quat("Z", "Y")
    obj.data.transform(Matrix.Translation(Vector(origin)) @ q.to_matrix().to_4x4())
    return obj


# ----------------------------------------------------------------------------------------------
# Body profile: foot / enamel / band / rim are face-painted on exact profile rings (crisp, no seams)
# ----------------------------------------------------------------------------------------------
FOOT_Z = 0.17         # steel foot ring below this
RIM_Z = 1.47          # chrome rolled rim above this
BAND = (0.30, 0.355)  # cream pin band just above the foot
HOLE_Z = (0.40, 1.04)  # body rings between these open into the spout
HOLE_COLS = 2         # columns -2..+2 (4 faces = 40 deg) open into the spout


EQ_R, EQ_Z = 1.12, 0.57   # belly equator
NECK_R = 0.665
WALL_RINGS = 15           # profile rings on the enamel wall (foot break -> rim), before the trim/hole rings
GLOSS_ELEV = (28.0, 46.0)  # normal elevations of the shoulder highlight: rings are packed a little denser there


def _wall_dense(n=700):
    """The outer enamel wall, foot break -> rim, as a dense list of (r, z, nr, nz). Both halves are
    analytic so the normal turns continuously: a full super-elliptic lower belly up to the equator (vertical
    tangent there), then an ogee shoulder that curves smoothly into a short vertical neck under the rim."""
    pts = []
    nl = n * 2 // 5
    for k in range(nl):
        v = k / nl
        q = 1.9
        r = 0.85 + (EQ_R - 0.85) * (1.0 - (1.0 - v) ** q) ** (1.0 / q)
        pts.append((r, FOOT_Z + (EQ_Z - FOOT_Z) * v))
    for k in range(n - nl + 1):
        u = k / (n - nl)
        w = u ** 1.35
        h = w * w * (3.0 - 2.0 * w)
        pts.append((NECK_R + (EQ_R - NECK_R) * (1.0 - h), EQ_Z + (RIM_Z - EQ_Z) * u))
    out = []
    for i, (r, z) in enumerate(pts):
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        dr, dz = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dr, dz) or 1.0
        out.append((r, z, dz / L, -dr / L))
    return out


WALL = _wall_dense()


def _wall_rings(n):
    """n rings along WALL spaced by arc length + curvature, a little denser in the highlight band."""
    w = [0.0]
    for i in range(1, len(WALL)):
        r0, z0, nr0, nz0 = WALL[i - 1]
        r1, z1, nr1, nz1 = WALL[i]
        seg = math.hypot(r1 - r0, z1 - z0)
        turn = math.acos(max(-1.0, min(1.0, nr0 * nr1 + nz0 * nz1)))
        el = math.degrees(math.asin(max(-1.0, min(1.0, nz1))))
        boost = 1.0 + 0.8 * (GLOSS_ELEV[0] < el < GLOSS_ELEV[1])
        w.append(w[-1] + seg * boost + 0.35 * turn)
    out, j = [], 0
    for k in range(n):
        target = w[-1] * k / (n - 1)
        while j < len(w) - 2 and w[j + 1] < target:
            j += 1
        span = (w[j + 1] - w[j]) or 1.0
        t = min(1.0, max(0.0, (target - w[j]) / span))
        out.append((WALL[j][0] + (WALL[j + 1][0] - WALL[j][0]) * t, WALL[j][1] + (WALL[j + 1][1] - WALL[j][1]) * t))
    return out


def _body_profile():
    prof = [(0.74, 0.0)]                                        # open underneath (it sits on the grate)
    for i in range(1, 4):                                       # foot bevel up to the groove
        a = (math.pi / 2) * i / 3
        prof.append((0.74 + 0.12 * math.sin(a), 0.12 * (1 - math.cos(a))))
    prof += [(0.865, 0.155)]                                    # small groove = enamel/metal break
    prof += _wall_rings(WALL_RINGS)
    for i in range(1, 4):                                       # rolled rim, then down inside (lid hides it)
        a = math.pi * i / 3
        prof.append((0.62 + 0.045 * math.cos(a), RIM_Z + 0.05 + 0.05 * math.sin(a)))
    prof += [(0.55, RIM_Z - 0.10)]
    return _with_rings(prof, list(BAND) + list(HOLE_Z))


def _with_rings(prof, zs):
    """Insert rings at exact heights on the outer (rising) part of the profile (on the true wall curve)."""
    out = list(prof)
    for zr in zs:
        for i in range(len(out) - 1):
            (r0, z0), (r1, z1) = out[i], out[i + 1]
            if z0 < zr < z1 and r0 > 0.8 and r1 > 0.8:
                if min(zr - z0, z1 - zr) < 0.035:                 # snap to a ring that is already close
                    k = i if zr - z0 < z1 - zr else i + 1
                    out[k] = (_body_radius(zr), zr)
                    break
                out.insert(i + 1, (_body_radius(zr), zr))
                break
    return out


def _wall_at(z):
    z = min(max(z, WALL[0][1]), WALL[-1][1])
    lo, hi = 0, len(WALL) - 1
    while hi - lo > 1:
        m = (lo + hi) // 2
        if WALL[m][1] <= z:
            lo = m
        else:
            hi = m
    a, b = WALL[lo], WALL[hi]
    t = (z - a[1]) / ((b[1] - a[1]) or 1.0)
    return tuple(a[c] + (b[c] - a[c]) * t for c in range(4))


def _body_radius(z):
    """Outer radius of the body at height z (for placing parts on it)."""
    return _wall_at(z)[0]


def _body_normal_xz(z, sx=1.0):
    _r, _z, nr, nz = _wall_at(z)
    return Vector((sx * nr, 0.0, nz)).normalized()


PROFILE = _body_profile()


# ----------------------------------------------------------------------------------------------
# Body + spout as ONE mesh
# ----------------------------------------------------------------------------------------------
SPOUT_TIP = Vector((1.70, 0.0, 1.53))


def _body_and_spout():
    bm = bmesh.new()
    rings = []
    for (r, z) in PROFILE:
        if r <= 1e-7:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(TAU * j / SEG), r * math.sin(TAU * j / SEG), z))
                          for j in range(SEG)])
    ra = next(i for i, (r, z) in enumerate(PROFILE) if r > 0.8 and abs(z - HOLE_Z[0]) < 1e-6)
    rb = next(i for i, (r, z) in enumerate(PROFILE) if r > 0.8 and abs(z - HOLE_Z[1]) < 1e-6)
    hole = {(i, j % SEG) for i in range(ra, rb) for j in range(-HOLE_COLS, HOLE_COLS)}
    for i in range(len(rings) - 1):
        a, b = rings[i], rings[i + 1]
        for j in range(SEG):
            if (i, j) in hole:
                continue
            j2 = (j + 1) % SEG
            if len(a) == 1:
                bm.faces.new((a[0], b[j], b[j2]))
            elif len(b) == 1:
                bm.faces.new((a[j], a[j2], b[0]))
            else:
                bm.faces.new((a[j], a[j2], b[j2], b[j]))
    # hole boundary loop (vertices) and the body normal at each
    cols = list(range(-HOLE_COLS, HOLE_COLS + 1))
    loop = [(ra, j) for j in cols] + [(i, cols[-1]) for i in range(ra + 1, rb + 1)] + \
           [(rb, j) for j in reversed(cols[:-1])] + [(i, cols[0]) for i in range(rb - 1, ra, -1)]

    def vnormal(i, j):
        z = PROFILE[i][1]
        nxz = _body_normal_xz(z)
        a = TAU * j / SEG
        return Vector((nxz.x * math.cos(a), nxz.x * math.sin(a), nxz.z)).normalized()
    B = [rings[i][j % SEG].co.copy() for i, j in loop]
    NB = [vnormal(i, j) for i, j in loop]
    zc = 0.5 * (HOLE_Z[0] + HOLE_Z[1])
    C0 = Vector((_body_radius(zc), 0.0, zc))
    n0 = _body_normal_xz(zc)
    side = Vector((0.0, 1.0, 0.0))
    tm = side.cross(n0) * -1.0                                   # meridian "up" tangent at C0
    if tm.z < 0:
        tm = -tm
    phis = [math.atan2((b - C0).dot(tm), (b - C0).dot(side)) for b in B]
    # order counter-clockwise (seen from outside) and unwrap
    if sum(((phis[(k + 1) % len(phis)] - phis[k] + math.pi) % TAU) - math.pi for k in range(len(phis))) < 0:
        loop.reverse()
        B.reverse()
        NB.reverse()
        phis.reverse()
    k0 = min(range(len(phis)), key=lambda k: phis[k])
    order = list(range(k0, len(phis))) + list(range(0, k0))
    loop = [loop[k] for k in order]
    B = [B[k] for k in order]
    NB = [NB[k] for k in order]
    phis = [phis[k] for k in order]
    for k in range(1, len(phis)):
        while phis[k] < phis[k - 1]:
            phis[k] += TAU
    N = len(loop)
    base = sum(phis[k] - TAU * k / N for k in range(N)) / N
    uni = [base + TAU * k / N for k in range(N)]
    # spout centreline: starts a little off the body, swan-necks up to the tip
    P1 = C0 + n0 * 0.30 + Vector((0, 0, 0.10))
    ctrl = [P1, P1 + Vector((0.11, 0, 0.17)), Vector((1.60, 0, 1.27)), SPOUT_TIP]
    path = _resample(S.catmull_rom(ctrl, samples=240), 9, power=1.15)
    T1 = (path[1] - path[0]).normalized()

    def radius(t):
        lip = 0.028 * max(0.0, (t - 0.86) / 0.14) ** 1.5
        return 0.185 - 0.05 * min(1.0, t / 0.6) ** 0.8 + lip

    def ring_at(p, t_dir, r, phi_list):
        u = t_dir.cross(side).normalized()
        if u.z < 0:
            u = -u
        return [p + side * (r * math.cos(f)) + u * (r * math.sin(f)) for f in phi_list]

    Q = ring_at(path[0], T1, radius(0.0), phis)
    # fillet: cubic Hermite from each boundary vertex (leaving tangent to the body, heading for C0) to Q
    loft = []
    nf = 3
    for s in range(1, nf + 1):
        u = s / (nf + 1)
        h00, h10, h01, h11 = 2 * u ** 3 - 3 * u ** 2 + 1, u ** 3 - 2 * u ** 2 + u, -2 * u ** 3 + 3 * u ** 2, u ** 3 - u ** 2
        ring = []
        for k in range(N):
            d = C0 - B[k]
            d = d - NB[k] * d.dot(NB[k])
            L0 = (C0 - B[k]).length * 1.05
            D0 = d.normalized() * L0
            D1 = T1 * 0.42
            ring.append(B[k] * h00 + D0 * h10 + Q[k] * h01 + D1 * h11)
        loft.append(ring)
    # spout rings
    acc = [0.0]
    for i in range(1, len(path)):
        acc.append(acc[-1] + (path[i] - path[i - 1]).length)
    spout = []
    for i, p in enumerate(path):
        t = acc[i] / acc[-1]
        td = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        w = min(1.0, i / 4.0)
        w = w * w * (3 - 2 * w)
        ph = [phis[k] * (1 - w) + uni[k] * w for k in range(N)]
        spout.append(ring_at(p, td, radius(t), ph))
    vrings = [[rings[i][j % SEG] for i, j in loop]]
    for ring in loft + spout:
        vrings.append([bm.verts.new(c) for c in ring])
    for r0, r1 in zip(vrings, vrings[1:]):
        for k in range(N):
            k2 = (k + 1) % N
            bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = K._to_obj("kettle_body", bm)
    tip_dir = (path[-1] - path[-2]).normalized()
    return obj, path[-1], tip_dir, radius(1.0)


def _body_faces(z0):
    def fn(c, n):
        z = c.z - z0
        r = (c.xy - _CENTER[0].xy).length if _CENTER else 1.0
        if r > _body_radius(min(max(z, 0.2), RIM_Z)) + 0.01 and z > HOLE_Z[0] - 0.05:
            return "mug_teal"                                 # fillet + spout
        if z < FOOT_Z - 1e-3:
            return "steel"
        if z > RIM_Z - 1e-3 or r < 0.64:
            return "chrome"
        if BAND[0] < z < BAND[1]:
            return "mug_cream"
        return "mug_teal"
    return fn


_CENTER = []


# ----------------------------------------------------------------------------------------------
# Lid + knob
# ----------------------------------------------------------------------------------------------
def _lid():
    z = RIM_Z + 0.13          # lid edge sits just above the rolled rim (top at RIM_Z + 0.10)
    ctrl = [(0.645, z), (0.625, z + 0.045), (0.56, z + 0.11), (0.44, z + 0.17), (0.28, z + 0.21),
            (0.14, z + 0.228), (0.0, z + 0.232)]
    prof = [(0.53, RIM_Z + 0.02), (0.60, z - 0.02), (0.645, z - 0.005)]
    prof += _sample(ctrl, 7)
    prof[-1] = (0.0, z + 0.232)
    lid = _lathe("kettle_lid", prof, 28)
    top = z + 0.232
    col = _lathe("kettle_knob_collar", [(0.13, top - 0.03), (0.158, top - 0.01), (0.16, top + 0.012),
                                        (0.135, top + 0.04), (0.0, top + 0.05)], 20)
    kz = top + 0.035
    kctrl = [(0.075, kz), (0.12, kz + 0.035), (0.165, kz + 0.11), (0.162, kz + 0.18), (0.12, kz + 0.245),
             (0.06, kz + 0.275), (0.0, kz + 0.283)]
    kprof = _sample(kctrl, 10)
    kprof[-1] = (0.0, kz + 0.283)
    knob = _lathe("kettle_knob", kprof, 18)
    return lid, col, knob


# ----------------------------------------------------------------------------------------------
# Whistle cap: a clean steel bullet with a lip ring
# ----------------------------------------------------------------------------------------------
def _whistle(tip, d, r_tip):
    r = r_tip + 0.03
    prof = [(r_tip - 0.01, -0.07), (r + 0.012, -0.055), (r + 0.022, -0.03), (r + 0.012, -0.005),
            (r - 0.004, 0.005), (r - 0.006, 0.07), (r - 0.03, 0.135), (r - 0.075, 0.175), (0.05, 0.195), (0.0, 0.2)]
    cap = _lathe("kettle_whistle", prof, 16)
    return _orient(cap, tip, d)


# ----------------------------------------------------------------------------------------------
# Bail handle
# ----------------------------------------------------------------------------------------------
LUG_Z = 1.40          # bail pivots just under the rolled rim, on the spout/back axis
WIRE_R = 0.068
GRIP_HALF = 0.46


def _wire_xz(theta, A, z0, Bh):
    c, s = math.cos(theta), math.sin(theta)
    return Vector((A * math.copysign(abs(c) ** 0.75, c), 0.0, z0 + Bh * abs(s) ** 0.5))


def _handle():
    rl = _body_radius(LUG_Z)
    A = rl + 0.075                              # the wire's ends sit in the pivot barrels
    z0, Bh = LUG_Z, 1.20
    dense = [_wire_xz(math.pi * k / 600, A, z0, Bh) for k in range(601)]
    legs = []
    for sgn in (1.0, -1.0):
        pts = [p for p in dense if sgn * p.x >= GRIP_HALF - 0.08]
        if sgn < 0:
            pts = list(reversed(pts))
        pts = _resample(pts, 9, power=1.0)
        legs.append(S.tube("kettle_handle_wire", pts, WIRE_R, segments=8, caps=False, up_hint=(0, 1, 0)))
    # grip: a straight barrel over the flat top of the arc
    zt = z0 + Bh
    zs = _wire_xz(math.acos((GRIP_HALF / A) ** (1 / 0.75)), A, z0, Bh).z
    zg = 0.5 * (zt + zs)
    h = GRIP_HALF
    gprof = [(0.0, -h), (0.05, -h + 0.006), (0.09, -h + 0.024), (0.118, -h + 0.055), (0.13, -h + 0.1),
             (0.145, -h + 0.25), (0.15, 0.0), (0.145, h - 0.25), (0.13, h - 0.1), (0.118, h - 0.055),
             (0.09, h - 0.024), (0.05, h - 0.006), (0.0, h)]
    grip = _lathe("kettle_handle_grip", gprof, 12)
    _orient(grip, (0, 0, zg), (1, 0, 0))
    # ferrules where the wire leaves the grip
    ferrules = []
    for sgn in (1.0, -1.0):
        th = math.acos(((GRIP_HALF + 0.015) / A) ** (1 / 0.75))
        p = _wire_xz(th if sgn > 0 else math.pi - th, A, z0, Bh)
        q = _wire_xz((th - 0.02) if sgn > 0 else math.pi - th + 0.02, A, z0, Bh)
        d = (q - p).normalized()
        f = _lathe("kettle_ferrule", [(0.075, -0.035), (0.098, -0.022), (0.1, 0.02), (0.08, 0.04), (0.068, 0.045)], 8)
        ferrules.append(_orient(f, p, d))
    # lugs: a sculpted shield plate hugging the shoulder right under the rim, carrying a horizontal
    # pivot barrel that the bail wire turns into
    plates = []
    for sgn in (1.0, -1.0):
        zp = LUG_Z - 0.075
        n = _body_normal_xz(zp, sgn)
        c = Vector((sgn * _body_radius(zp), 0.0, zp))
        pl = S.ellipsoid("kettle_lug", (0.135, 0.125, 0.06), (0, 0, 0), segments=12, rings=5)
        _orient(pl, c - n * 0.012, n)
        plates.append(pl)
        bprof = [(0.0, -0.115), (0.05, -0.112), (0.075, -0.098), (0.085, -0.075), (0.085, 0.075), (0.075, 0.098),
                 (0.05, 0.112), (0.0, 0.115)]
        bar = _lathe("kettle_lug_pivot", bprof, 8)
        _orient(bar, Vector((sgn * A, 0, z0)), (0, 1, 0))
        plates.append(bar)
    return legs, grip, ferrules, plates




# Sun-shadow compensation for the hard shadows the kettle's OWN thin parts throw on its enamel: the key sun
# runs along the spout/handle plane, so the bail wire and grip lay a stripe across the lid dome (it read
# as a dent) and the spout fills its crook with a smudge. Per vertex: factor = L(no sun shadow) / L(baked),
# measured in the real kitchen bake (with and without the sun's shadow). Contact
# shadows (foot, lid lip, rim) and the sky occlusion stay, so the crook keeps a gentle core shadow.
# Regenerate whenever the body or lid mesh changes; a table whose vertex counts don't match is ignored.
SHADOW_FIX = """n=1176,253
b409:1.08 b410:1.12 b411:1.15 b412:1.19 b413:1.21 b414:1.20 b415:1.19 b416:1.18 b417:1.14 b418:1.14
b419:1.12 b420:1.12 b421:1.13 b422:1.12 b423:1.13 b424:1.16 b425:1.17 b426:1.11 b427:1.09 b447:1.08
b448:1.10 b449:1.13 b450:1.13 b451:1.12 b452:1.09 b456:1.09 b457:1.10 b458:1.11 b459:1.10 b460:1.11
b461:1.10 b591:1.10 b592:1.13 b593:1.12 b594:1.08 b595:1.10 b596:1.10 b597:1.10 b627:1.21 b628:1.20
b629:1.18 b630:1.15 b631:1.14 b632:1.16 b633:1.16 b634:1.09 b662:1.20 b663:1.25 b664:1.17 b665:1.13
b666:1.13 b667:1.12 b668:1.15 b669:1.17 b670:1.16 b671:1.09 b684:2.42 b685:1.15 b697:1.16 b698:1.18
b699:1.14 b702:1.13 b705:1.08 b706:1.12 b707:1.13 b719:1.25 b720:2.60 b721:1.08 b732:1.10 b733:1.10
b734:1.08 b737:1.11 b738:1.19 b739:1.08 b755:1.12 b756:2.47 b766:1.13 b767:1.14 b768:1.16 b769:1.13
b770:1.12 b771:1.11 b772:1.12 b773:1.23 b774:1.37 b775:1.16 b776:1.12 b777:1.09 b778:1.10 b779:1.12
b780:1.10 b781:1.12 b782:1.13 b783:1.12 b900:1.72 b901:1.80 b902:1.82 b903:1.93 b904:2.12 b905:2.40
b906:2.60 b907:2.60 b908:2.60 b909:2.60 b910:2.60 b911:2.60 b912:2.60 b913:2.60 b914:2.60 b915:2.60
b916:2.60 b917:2.60 b918:2.60 b919:2.60 b920:2.60 b921:2.60 b922:2.60 b923:2.60 b924:2.60 b925:2.60
b926:2.60 b927:2.60 b928:2.60 b929:2.23 b930:2.04 b931:1.86 b932:1.81 b933:1.81 b934:1.86 b935:1.80
b938:1.09 b956:1.11 b958:1.09 b968:1.11 b969:1.66 b970:1.99 b971:1.83 b972:1.24 b973:1.25 b974:1.31
b975:1.22 b976:1.13 b977:1.13 b978:1.14 b979:1.08 b986:1.38 b987:1.67 b988:1.75 b989:2.00 b990:1.97
b991:2.01 b992:1.73 b993:1.67 b994:1.57 b995:1.32 b996:1.12 b997:1.13 b998:1.15 b999:1.11 b1006:1.36
b1007:1.50 b1008:1.50 b1009:1.45 b1010:1.42 b1011:1.43 b1012:1.45 b1013:1.40 b1014:1.36 b1015:1.24
b1016:1.13 b1017:1.11 b1018:1.12 b1019:1.09 b1025:1.09 b1026:1.28 b1027:1.30 b1028:1.28 b1029:1.23
b1030:1.19 b1031:1.20 b1032:1.23 b1033:1.25 b1034:1.26 b1035:1.23 b1036:1.13 b1038:1.10 b1039:1.08
b1045:1.14 b1046:1.22 b1047:1.19 b1048:1.18 b1049:1.12 b1052:1.11 b1053:1.14 b1054:1.18 b1055:1.21
b1056:1.19 b1057:1.10 b1064:1.10 b1065:1.20 b1066:1.17 b1074:1.11 b1075:1.20 b1076:1.33 b1077:1.25
b1078:1.14 b1079:1.12 b1080:1.12 b1081:1.09 b1083:1.12 b1084:1.28 b1085:1.25 b1086:1.12 b1095:1.20
b1096:1.33 b1097:1.44 b1098:1.50 b1099:1.57 b1100:1.61 b1101:1.57 b1102:1.53 b1103:1.48 b1104:1.36
b1105:1.19 b1106:1.08 b1115:1.16 b1116:1.28 b1117:1.42 b1118:1.51 b1119:1.59 b1120:1.60 b1121:1.58
b1122:1.56 b1123:1.47 b1124:1.28 b1125:1.12 b1134:1.10 b1135:1.16 b1136:1.25 b1137:1.32 b1138:1.35
b1139:1.40 b1140:1.40 b1141:1.41 b1142:1.36 b1143:1.27 b1144:1.16 b1152:1.09 b1153:1.12 b1154:1.13
b1155:1.17 b1156:1.96 b1157:1.92 b1158:1.76 b1159:1.82 b1160:1.84 b1161:1.85 b1162:1.84 b1163:2.06
b1164:2.29 b1165:1.73 b1166:1.65 b1167:1.52 b1168:1.52 b1169:1.48 b1170:1.55 b1171:1.57 b1172:1.72
b1173:1.86 b1174:1.97 b1175:2.05 l84:2.04 l97:1.12 l98:1.23 l111:1.11 l112:2.09 l125:1.11 l126:1.20
l127:1.08 l140:1.97 l153:1.22 l154:1.42 l155:1.33 l168:1.89 l181:1.43 l182:1.73 l183:1.57 l196:1.92
l197:1.11 l208:1.13 l209:1.70 l210:1.97 l211:1.82 l212:1.33 l223:1.30 l224:2.60 l225:1.65 l226:1.13
l233:1.20 l234:1.87 l235:2.15 l236:2.14 l237:2.47 l238:2.38 l239:2.31 l240:2.20 l241:2.05 l242:1.76
l243:1.15 l249:1.08 l250:1.39 l251:2.19"""


def _shadow_fix(nbody, nlid):
    head, _, rest = SHADOW_FIX.strip().partition("\n")
    if head != f"n={nbody},{nlid}":
        return {}, {}
    body, lid = {}, {}
    for tok in rest.split():
        i, f = tok[1:].split(":")
        (body if tok[0] == "b" else lid)[int(i)] = float(f)
    return body, lid


def _index(obj):
    """vertex lookup by local position (the tint callback only gets world co/normal)."""
    kd = KDTree(len(obj.data.vertices))
    for v in obj.data.vertices:
        kd.insert(v.co, v.index)
    kd.balance()

    def find(p):
        _co, i, d = kd.find(p)
        return i if d is not None and d < 1e-3 else -1
    return find


# ----------------------------------------------------------------------------------------------
def kettle(x, y, zc):
    z0 = zc + GRATE_TOP
    body, tip, tip_dir, r_tip = _body_and_spout()
    lid, collar, knob = _lid()
    vidx, lidx = _index(body), _index(lid)
    fix, lfix = _shadow_fix(len(body.data.vertices), len(lid.data.vertices))
    cap = _whistle(tip, tip_dir, r_tip)
    legs, grip, ferrules, plates = _handle()
    top = RIM_Z + 0.13 + 0.232
    metal = [collar, cap] + legs + ferrules + plates
    parts = [body, lid, knob, grip] + metal
    K.place(parts, (x, y, z0), ROTZ)
    loc = Vector((x, y, z0))
    _CENTER[:] = [loc]
    R = Matrix.Rotation(math.radians(ROTZ), 3, "Z")
    rot = R.inverted()
    enamel = _gloss(white=(2.4, 1.1))
    satin = _gloss(0.18, 0.2, 4.0, 6.0, 24.0, 0.05)

    def body_tint(co, n):
        p = rot @ (co - loc)
        rr = math.hypot(p.x, p.y)
        gap = rr - _body_radius(min(max(p.z, 0.2), RIM_Z))
        if abs(gap) < 0.004 and FOOT_Z < p.z < RIM_Z and rr > 1e-6:
            # on the surface of revolution: use its exact normal so the highlight falls off cleanly
            nxz = _body_normal_xz(p.z)
            n = R @ Vector((nxz.x * p.x / rr, nxz.x * p.y / rr, nxz.z))
        trim = (p.z > RIM_Z - 0.01 or p.z < FOOT_Z + 0.01 or BAND[0] - 0.01 < p.z < BAND[1] + 0.01) and gap < 0.01
        v = (satin if trim else enamel)(co, n)
        f = fix.get(vidx(p), 1.0)
        # and lift the sky occlusion in the concave spout fillet so the join reads as a soft cast fillet
        if p.x > 0.5 and HOLE_Z[0] - 0.1 < p.z < HOLE_Z[1] + 0.25 and gap > -0.01:
            f += 0.2 * math.exp(-((gap - 0.09) / 0.16) ** 2) * (1.0 - 0.7 * max(0.0, n.z))
        return (v[0] * f, v[1] * f, v[2] * f)

    def lid_tint(co, n):
        v = enamel(co, n)
        f = lfix.get(lidx(rot @ (co - loc)), 1.0)
        return (v[0] * f, v[1] * f, v[2] * f)
    K.add(body, "baked", "near", faces=_body_faces(z0), tint=body_tint)
    K.add(lid, "baked", "near", faces=lambda c, n: "chrome" if c.z < z0 + RIM_Z + 0.125 else "mug_teal", tint=lid_tint)
    for p in metal:
        K.add(p, "baked", "near", "steel", tint=_metal())
    K.add(knob, "baked", "near", "wood_honey", tint=_gloss(0.25, 0.35, 4.0, 10.0, 30.0, 0.05))
    K.add(grip, "baked", "near", "wood_honey", tint=_gloss(0.25, 0.3, 4.0, 10.0, 30.0, 0.05))
    return parts
