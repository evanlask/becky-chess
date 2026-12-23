"""Knight: Sir Wiener Dog.

A cartoon dachshund on four stubby legs, wearing a hot-dog bun on its flanks like a saddle, with a
team-condiment zigzag squiggled along its back. Big round head with a broad brow, a soft rounded
muzzle with puffy cheeks, a big glossy nose and a smile; long floppy leaf ears; an ornate collar
(carved brown band with rolled rims, gold arches and a gold tag with a team gem) and a coiled metal
spring for a tail with a ball tip. "Moves in an L because he's chasing his tail. The tail is a
spring. Nobody knows why."

Faces -Y (head toward -Y, body along Y). Stands on a low two-tier pedestal (team base + band).
Team cues: pedestal, zigzag, collar gem. The dog stays dachshund-brown on both teams. Height 0.90.

The organic forms (head, body, legs, ears, bun, nose) are sculpted as signed-distance fields with
smooth unions (numpy), meshed with OpenVDB (bundled with Blender), then decimated to budget. That
gives filleted, seamless joins (cheek into muzzle, neck into chest) that voxel-unioned primitives
can't.
"""
from __future__ import annotations

import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, noise

import bclib as B
import piece_palette as PP
import shapes as S
from piece import PieceBuilder

PP.register({
    "knight_fur": ("#E6A16E", 0.40, 0.0, "#1A0602"),   # lightest dachshund tan; darkened per-vertex
})

H = 0.90
PED_H = 0.066
FUR = "knight_fur"
DY = -0.035   # the dog is authored rump-heavy; shift it so both paw pairs sit on the pedestal

# head
HEAD_C = Vector((0.0, -0.072, 0.762))
EYE_X, EYE_Z, EYE_R = 0.074, 0.752, 0.041
EYE_STYLE = "puppy"     # runtime style: big dark-brown iris, thin white rim, lid tucked behind the sculpted hood
NOSE_C = Vector((0.0, -0.350, 0.670))
# collar
COLLAR_C = Vector((0.0, -0.120, 0.520))
COLLAR_TILT = 14.0
# tail
TAIL_BASE = Vector((0.0, 0.300, 0.405))
TAIL_DIR = Vector((0.0, 0.50, 0.866))
TAIL_LEN = 0.130
LEG_X = 0.076

C_MAIN = "#B25A32"
C_TOP = "#9A4527"
C_BACK = "#8C1A14"
C_LIGHT = "#E6A16E"
C_MUZZLE = "#DD9862"
C_EAR = "#8C3B20"
C_EAR_IN = "#702D18"
C_COLLAR = "#5E2610"
C_RIM = "#8E4724"
C_GROOVE = "#4E1E0C"
C_ARCH = "#BE8C34"     # antique gold embossing on the collar (fur darkened per vertex)


def _c(hx, base=FUR):
    return PP.ratio_hex(hx, base)


def _mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(B.lerp(a[i], b[i], t) for i in range(3))


# ----------------------------------------------------------------------------------------------
# SDF sculpting (numpy fields -> OpenVDB quads -> Blender mesh)
# ----------------------------------------------------------------------------------------------

def f_ell(P, c, r):
    """Ellipsoid (iq's bound): good near the surface, which is all the mesher needs."""
    x, y, z = (P[0] - c[0]) / r[0], (P[1] - c[1]) / r[1], (P[2] - c[2]) / r[2]
    k0 = np.sqrt(x * x + y * y + z * z)
    k1 = np.sqrt((x / r[0]) ** 2 + (y / r[1]) ** 2 + (z / r[2]) ** 2) + 1e-9
    return k0 * (k0 - 1.0) / k1


def f_cone(P, a, b, ra, rb, scale=(1.0, 1.0, 1.0)):
    """Capsule from a to b with linearly varying radius; optional anisotropic scale about the axis."""
    sx, sy, sz = scale
    px, py, pz = P[0] / sx, P[1] / sy, P[2] / sz
    ax, ay, az = a[0] / sx, a[1] / sy, a[2] / sz
    bx, by, bz = b[0] / sx - ax, b[1] / sy - ay, b[2] / sz - az
    qx, qy, qz = px - ax, py - ay, pz - az
    bb = bx * bx + by * by + bz * bz
    h = np.clip((qx * bx + qy * by + qz * bz) / bb, 0.0, 1.0)
    dx, dy, dz = qx - bx * h, qy - by * h, qz - bz * h
    return (np.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * h)) * min(scale)


def f_super(P, c, a, b, cc, p=2.4, q=3.2):
    """Superellipsoid: round (exponent p) in the x-z section, boxier (q) along y. Approximate distance."""
    x = np.abs(P[0] - c[0]) / a
    y = np.abs(P[1] - c[1]) / b
    z = np.abs(P[2] - c[2]) / cc
    xz = (x ** p + z ** p) ** (1.0 / p)
    f = (xz ** q + y ** q) ** (1.0 / q)
    return (f - 1.0) * min(a, b, cc)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b + (a - b) * h - k * h * (1.0 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def sdf_mesh(name, field, lo, hi, voxel, smooth=4):
    """Mesh the zero level of field(P) over the box lo..hi with OpenVDB quads (smooth shaded)."""
    import openvdb as vdb
    lo = np.array(lo, dtype=np.float64)
    hi = np.array(hi, dtype=np.float64)
    n = np.ceil((hi - lo) / voxel).astype(int) + 1
    axes = [lo[i] + np.arange(n[i]) * voxel for i in range(3)]
    X, Y, Z = np.meshgrid(*axes, indexing="ij")
    d = field((X, Y, Z)).astype(np.float32)
    d = np.clip(d, -4 * voxel, 4 * voxel)
    g = vdb.FloatGrid(float(4 * voxel))
    g.copyFromArray(d)
    g.transform = vdb.createLinearTransform(voxelSize=voxel)
    pts, quads = g.convertToQuads(isovalue=0.0)
    pts = pts + lo
    bm = bmesh.new()
    vs = [bm.verts.new(tuple(p)) for p in pts]
    for q in quads:
        try:
            bm.faces.new([vs[i] for i in q])
        except ValueError:
            pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=voxel * 0.05)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # recalc_face_normals can choose inward for a closed shell; check against the field gradient side
    bm.normal_update()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    _orient_outward(obj, field, voxel)
    for p in me.polygons:
        p.use_smooth = True
    relax(obj, smooth, 0.5)   # iron out the voxel ripple before decimation
    me.validate()
    return obj


def _orient_outward(obj, field, eps):
    me = obj.data
    if not len(me.polygons):
        return
    k = min(64, len(me.polygons))
    idx = np.linspace(0, len(me.polygons) - 1, k).astype(int)
    out = 0
    for i in idx:
        p = me.polygons[int(i)]
        c, n = p.center, p.normal
        q = c + n * eps * 2
        v = field((np.array([q.x]), np.array([q.y]), np.array([q.z])))[0]
        out += 1 if v > 0 else -1
    if out < 0:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        me.update()


def to_tris(obj, target, sym=False):
    t = S.triangulate_count(obj)
    if t > target:
        if sym:
            # mirrored collapse: both halves of the face decimate the same way (no one-sided facets)
            m = obj.modifiers.new("dec", "DECIMATE")
            m.ratio = target / t
            m.use_symmetry = True
            m.symmetry_axis = "X"
            S._apply(obj, m)
        else:
            S.decimate(obj, target / t)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.validate()
    return obj


def relax(obj, iters=2, factor=0.5):
    if iters:
        s = obj.modifiers.new("smooth", "SMOOTH")
        s.iterations = iters
        s.factor = factor
        S._apply(obj, s)


def _verts_np(obj):
    me = obj.data
    co = np.empty(len(me.vertices) * 3, dtype=np.float64)
    me.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def field_grad(field, co, h):
    """Central-difference gradient of field at points co (n, 3), normalized. A larger h blurs the normal field."""
    g = np.zeros_like(co)
    for k in range(3):
        a, b = co.copy(), co.copy()
        a[:, k] += h
        b[:, k] -= h
        g[:, k] = field((a[:, 0], a[:, 1], a[:, 2])) - field((b[:, 0], b[:, 1], b[:, 2]))
    ln = np.linalg.norm(g, axis=1, keepdims=True) + 1e-12
    return g / ln


def field_normals(obj, field, h=0.0025):
    """shade the decimated mesh with the sculpt's analytic normals (the SDF gradient), so the glossy highlight
    runs in one unbroken band over the decimation facets and voxel ripple instead of following them."""
    me = obj.data
    co = _verts_np(obj)
    if not len(co):
        return obj
    n = field_grad(field, co, h)
    for p in me.polygons:
        p.use_smooth = True
    me.normals_split_custom_set_from_vertices([tuple(v) for v in n])
    return obj


def dense_copy(obj, extra_smooth=0, factor=0.5):
    """A copy of the dense (pre-decimation) mesh, optionally relaxed further, used as the normal source."""
    src = obj.copy()
    src.data = obj.data.copy()
    bpy.context.collection.objects.link(src)
    relax(src, extra_smooth, factor)
    return src


def transfer_normals(obj, src):
    """shade the decimated mesh with the dense sculpt's smooth normals (a normal bake by nearest-face
    interpolation), so the glossy highlight runs in one unbroken band over decimation facets. Removes src."""
    for p in obj.data.polygons:
        p.use_smooth = True
    m = obj.modifiers.new("nt", "DATA_TRANSFER")
    m.object = src
    m.use_loop_data = True
    m.data_types_loops = {"CUSTOM_NORMAL"}
    m.loop_mapping = "POLYINTERP_NEAREST"
    S._apply(obj, m)
    bpy.data.objects.remove(src, do_unlink=True)
    return obj


def cull_inside(obj, fields, margin=0.003):
    """drop faces buried inside another solid (flanks under the bun, neck inside the collar, leg tops in the
    body, the ear roots in the skull). Nobody sees them, so the triangle budget goes to visible surface."""
    co = _verts_np(obj)
    if not len(co):
        return obj
    inside = np.zeros(len(co), dtype=bool)
    for f in fields:
        inside |= f((co[:, 0], co[:, 1], co[:, 2])) < -margin
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    dead = [f for f in bm.faces if all(inside[v.index] for v in f.verts)]
    bmesh.ops.delete(bm, geom=dead, context="FACES")
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return obj


# ----------------------------------------------------------------------------------------------
# Pedestal: low two-tier disc (like the Pawn), team base on top of a team band
# ----------------------------------------------------------------------------------------------

def build_pedestal(pb):
    """A base-colour foot on the board, and a bold team-colour (band) plinth tier above it,
    framed by the foot so it reads even on a square of the same colour. Height and radius unchanged."""
    rb = pb.metrics["baseRadius"]
    prof = [(rb - 0.012, 0.0), (rb - 0.003, 0.003), (rb, 0.011), (rb, 0.027),
            (rb - 0.003, 0.035), (rb - 0.010, 0.040), (rb * 0.92 - 0.004, 0.040)]   # hidden underside/centre dropped
    foot = S.lathe("n_band", prof, segments=32, cap_bottom=False, cap_top=False)
    pb.part(foot, pb.team_sw["base"], "std", "root",
            color=lambda co, n: (0.80, 0.80, 0.80) if co.z < 0.004 else (1, 1, 1))
    rt = rb * 0.92
    prof = [(rt - 0.006, 0.036), (rt, 0.042), (rt, PED_H - 0.011), (rt - 0.004, PED_H - 0.003),
            (rt - 0.013, PED_H), (0.0, PED_H)]
    top = S.lathe("n_top", prof, segments=32, cap_bottom=False, cap_top=False)
    pb.part(top, pb.team_sw["band"], "std", "root",
            color=lambda co, n: (0.93, 0.93, 0.93) if math.hypot(co.x, co.y) > rt - 0.002 and co.z < PED_H - 0.006 else (1, 1, 1))


# ----------------------------------------------------------------------------------------------
# Body: torso + deep chest + flared neck + shoulders + haunches, one SDF
# ----------------------------------------------------------------------------------------------

COLLAR_HH = 0.052
COLLAR_NA = 8          # big embossed arches round the band (the front one sits over the tag)


def _collar_frame():
    return Matrix.Translation(COLLAR_C) @ Matrix.Rotation(math.radians(COLLAR_TILT), 4, "X")


def body_field_base(P):
    tor = f_cone(P, (0, -0.110, 0.338), (0, 0.200, 0.332), 0.128, 0.126, scale=(1.0, 1.0, 1.08))
    chest = f_ell(P, (0, -0.146, 0.350), (0.126, 0.118, 0.150))
    d = smin(tor, chest, 0.07)
    neck = f_cone(P, (0, -0.136, 0.430), (0, -0.118, 0.668), 0.100, 0.072, scale=(1.0, 0.92, 1.0))
    d = smin(d, neck, 0.07)
    # the neck flares into the chest and shoulders under the collar
    d = smin(d, f_ell(P, (0, -0.128, 0.455), (0.118, 0.108, 0.075)), 0.05)
    for sx in (-1, 1):
        d = smin(d, f_ell(P, (sx * 0.064, -0.116, 0.296), (0.060, 0.072, 0.088)), 0.05)    # shoulders
        d = smin(d, f_ell(P, (sx * 0.070, -0.205, 0.300), (0.046, 0.050, 0.068)), 0.04)    # shoulder masses over the front legs
        d = smin(d, f_ell(P, (sx * 0.058, 0.212, 0.312), (0.074, 0.098, 0.100)), 0.08)    # haunches (one smooth rump)
    d = smin(d, f_ell(P, (0, -0.236, 0.360), (0.050, 0.034, 0.092)), 0.05)              # soft chest keel
    return d


def _collar_local(P):
    m = _collar_frame().inverted()
    lx = m[0][0] * P[0] + m[0][1] * P[1] + m[0][2] * P[2] + m[0][3]
    ly = m[1][0] * P[0] + m[1][1] * P[1] + m[1][2] * P[2] + m[1][3]
    lz = m[2][0] * P[0] + m[2][1] * P[1] + m[2][2] * P[2] + m[2][3]
    return lx, ly, lz


def collar_t(lz):
    """Band face height above the neck surface (slightly conical: thicker toward the chest)."""
    return 0.0160 + 0.0 * lz     # straight-sided (no flare toward the chest)


# (height, half-height, proud): a chunky rolled rim at the bottom and a rounded one at the top
COLLAR_ROLLS = ((-COLLAR_HH + 0.0085, 0.0085, 0.0058), (COLLAR_HH - 0.0085, 0.0085, 0.0058))   # matching rims
COLLAR_RX, COLLAR_RY = 0.100, 0.104   # the band is a straight elliptic cylinder (the neck mid-band radii)


_NECK_R = {}


def collar_relief(lx, ly, lz):
    """0..1 relief amount of the embossed motif on the band face: a row of big rounded arches (inverted U's)
    with a domed boss inside each. Smooth bead profile, flush at the base."""
    r0 = min(COLLAR_RX, COLLAR_RY) + 0.017
    phi = np.arctan2(ly, lx) + math.pi / 2           # 0 at the front (-Y)
    step = math.tau / COLLAR_NA
    k = np.round(phi / step)
    s = (phi - k * step) * r0                         # arc length from the nearest arch centre
    a, w = 0.0190, 0.0058                             # arch radius and stroke half-width
    zb, zc = -COLLAR_HH + 0.0175, 0.0060
    top = np.abs(np.sqrt(s * s + (lz - zc) ** 2) - a)
    leg = np.sqrt((np.abs(s) - a) ** 2 + np.maximum(zb - lz, 0.0) ** 2)
    d = np.where(lz > zc, top, leg)
    arch = np.clip(1.0 - (d / w) ** 2, 0.0, 1.0) ** 0.75
    bd = np.sqrt(s * s + (lz - (zc - 0.006)) ** 2)
    boss = np.clip(1.0 - (bd / 0.0092) ** 2, 0.0, 1.0) ** 0.6
    return arch, boss


def collar_field(P):
    """The collar as its own solid: an upright thick-walled band (elliptic, following the neck, a little wider
    toward the chest) with rolled rims and the embossed arch motif. Its inner wall and caps sit inside the neck."""
    lx, ly, lz = _collar_local(P)
    rx, ry = COLLAR_RX, COLLAR_RY
    rm = min(rx, ry)
    rr = np.sqrt((lx / rx) ** 2 + (ly / ry) ** 2) * rm                # ~distance from the axis, elliptic
    t = collar_t(lz)
    arch, boss = collar_relief(lx, ly, lz)
    face = rr - (rm + t + 0.0050 * arch + 0.0062 * boss)
    band = smax(face, np.abs(lz) - COLLAR_HH, 0.0050)
    for h0, hr, ex in COLLAR_ROLLS:
        roll = smax(rr - (rm + t + ex), np.abs(lz - h0) - hr, hr * 0.95)
        band = smin(band, roll, 0.0035)
    return smax(band, -(rr - (rm - 0.025)), 0.002)                  # hollow: the wall ends inside the neck


def body_field(P):
    """Body with the neck fitted to the straight collar: inside the band the neck is a snug cylinder just under the
    band (filled where the neck is thinner, trimmed where the chest flare would poke through); below the band the
    chest swells out from under its bottom rim. A soft roll of skin is squeezed up just above the band."""
    base = body_field_base(P)
    lx, ly, lz = _collar_local(P)
    rm = min(COLLAR_RX, COLLAR_RY)
    rr = np.sqrt((lx / COLLAR_RX) ** 2 + (ly / COLLAR_RY) ** 2) * rm
    hh = COLLAR_HH
    sleeve = smax(rr - (rm + 0.006), np.abs(lz - 0.010) - (hh + 0.006), 0.008)
    base = smin(base, sleeve, 0.020)
    allow = (rm - 0.003) + 1.4 * np.maximum(0.0, -(hh - 0.004) - lz) + 10.0 * np.maximum(0.0, lz)
    base = smax(base, rr - allow, 0.008)
    near = np.clip((np.sqrt(lx * lx + ly * ly) - 0.15) / 0.02, 0.0, 1.0)
    return base - 0.0045 * np.exp(-((lz - COLLAR_HH - 0.004) / 0.0075) ** 2) * (1.0 - near)


def build_torso(pb):
    body = sdf_mesh("n_body", body_field, (-0.17, -0.29, 0.14), (0.17, 0.37, 0.70), 0.0034, smooth=4)
    cull_inside(body, [buns_field], 0.006)       # the flanks under the bun halves
    cull_inside(body, [collar_field], 0.004)     # the neck sleeve inside the band
    src = dense_copy(body, 2, 0.5)
    to_tris(body, 1500)
    relax(body, 1, 0.25)
    transfer_normals(body, src)
    main, top, back, light = _c(C_MAIN), _c(C_TOP), _c(C_BACK), _c(C_LIGHT)
    leather, rim = _c(C_COLLAR), _c(C_RIM)
    minv = _collar_frame().inverted()

    def col(co, n):
        # deep red "sausage" saddle on top between the bun halves, lighter chest and belly
        saddle = S.smoothstep(0.25, 0.65, n.z) * (1.0 - S.smoothstep(0.46, 0.51, co.z)) * S.smoothstep(-0.14, -0.07, co.y)
        c = _mix(main, top, S.smoothstep(0.2, 0.9, n.z) * 0.6)
        c = _mix(c, back, saddle)
        chest = S.smoothstep(0.2, 0.8, -n.y) * S.smoothstep(-0.05, -0.20, co.y) * (1.0 - S.smoothstep(0.46, 0.50, co.z))
        belly = S.smoothstep(0.2, 0.9, -n.z)
        return _mix(c, light, chest * 0.70 + belly * 0.50)
    pb.part(body, FUR, "std", "body", color=col)
    return body


# ----------------------------------------------------------------------------------------------
# Head: skull + brow + muzzle + cheeks + chin, sculpted eye sockets with lids and brows, a carved
# smile with an upper-lip fold, dimples and cheek mounds; nose, mouth crease, tongue
# ----------------------------------------------------------------------------------------------

SKULL_RY_BACK = 0.074   # occiput pulled in


SKULL_RX_BACK = 0.118   # and a little narrower behind, so from the seat it is an egg, not a ball


def f_skull(P):
    """the cranium as an egg that is full size in front (brow, muzzle root) but shorter and a little narrower
    behind the centre, so the back of the head is pulled in level with the ear roots. The scale eases in over
    0.09 behind the centre, so the crown stays one gentle dome with no ridge where the back flattens."""
    c = HEAD_C
    t = np.clip((P[1] - c[1]) / 0.09, 0.0, 1.0)
    t = t * t * (3.0 - 2.0 * t)
    ry = 0.134 + (SKULL_RY_BACK - 0.134) * t
    rx = 0.128 + (SKULL_RX_BACK - 0.128) * t
    return f_ell((c[0] + (P[0] - c[0]) * 0.128 / rx, c[1] + (P[1] - c[1]) * 0.134 / ry, P[2]), c, (0.128, 0.134, 0.134))


def head_field_base(P):
    skull = f_skull(P)
    # nape. The back of the skull flows down into the back of the neck (no ledge under the occiput)
    nape = f_cone(P, (0, -0.050, 0.760), (0, -0.094, 0.636), 0.080, 0.066, scale=(1.2, 1.0, 1.0))
    skull = smin(skull, nape, 0.07)
    brow = f_ell(P, (0, -0.124, 0.768), (0.112, 0.090, 0.094))
    d = smin(skull, brow, 0.07)
    # snout bridge, tapering to the nose
    muz = f_cone(P, (0, -0.150, 0.688), (0, -0.322, 0.666), 0.063, 0.047, scale=(1.0, 1.0, 0.90))
    d = smin(d, muz, 0.06)
    for sx in (-1, 1):
        d = smin(d, f_ell(P, (sx * 0.056, -0.182, 0.662), (0.048, 0.058, 0.046)), 0.065)   # cheeks
        d = smin(d, f_ell(P, (sx * 0.036, -0.266, 0.628), (0.041, 0.062, 0.038)), 0.038)   # upper lips (flews), puffy lobes
    # lower jaw tucked under the lips: a crisp fold at the front, filleted wide into the throat
    jaw = f_ell(P, (0, -0.222, 0.597), (0.038, 0.076, 0.025))     # recessed behind the lip roll
    k = 0.006 + 0.045 * np.clip((P[1] + 0.25) / 0.10, 0.0, 1.0)
    return smin(d, jaw, k)


_GEOM = {}
EYE_SINK = 0.66     # fraction of the eye radius sunk below the head surface


def face_geom():
    """Eye centres/frames and the smile path, measured once on the base head surface."""
    if _GEOM:
        return _GEOM
    tmp = sdf_mesh("n_tmp_head", head_field_base, (-0.15, -0.37, 0.57), (0.15, 0.08, 0.92), 0.004, smooth=2)
    surf = S.Surface(tmp)
    eyes = {}
    for sx in (1, -1):
        p, n = surf.onto_front(sx * EYE_X, EYE_Z, 0.0)
        fwd = (n + Vector((0, -1.4, 0))).normalized()       # mostly forward, splayed a touch
        c = p - fwd * (EYE_R * EYE_SINK)                      # sunk into the socket
        side = Vector((0, 0, 1)).cross(fwd).normalized()      # toward the character's left (+X)
        up = fwd.cross(side).normalized()
        eyes[sx] = (c, fwd, up, side)
    # smile: front part projected from the front, the corners swept back along the cheek (side rays)
    front = [(0.000, 0.617), (0.017, 0.610), (0.034, 0.611), (0.049, 0.619)]
    sidep = [(-0.240, 0.629), (-0.227, 0.638), (-0.216, 0.651)]
    half = []
    for (x, z) in front:
        half.append(surf.onto_front(x, z, 0.0)[0])
    for (y, z) in sidep:
        h, _n = surf.project((0.4, y, z), (-1, 0, 0), 0.0)
        half.append(h)
    ctrl = [Vector((-q.x, q.y, q.z)) for q in reversed(half[1:])] + [q.copy() for q in half]
    path = []
    pts = [surf.nearest(q, 0.0)[0] for q in S.catmull_rom(ctrl, samples=24)]
    # iron out the voxel wobble: Laplacian-smooth the path (ends fixed), re-seat it, smooth the normals
    for _it in range(2):
        pts = [pts[0]] + [(pts[i - 1] + pts[i] * 2 + pts[i + 1]) / 4 for i in range(1, len(pts) - 1)] + [pts[-1]]
        pts = [surf.nearest(q, 0.0)[0] for q in pts]
    nrm = [surf.nearest(q, 0.0)[1] for q in pts]
    for _it in range(4):
        nrm = [nrm[0]] + [(nrm[i - 1] + nrm[i] * 2 + nrm[i + 1]).normalized() for i in range(1, len(nrm) - 1)] + [nrm[-1]]
    path = list(zip(pts, nrm))
    ph = []
    for k in range(4):
        hit, nn = surf.onto_front(0.0, 0.641 - 0.0072 * k, 0.0)
        ph.append((hit, nn))
    bpy.data.objects.remove(tmp, do_unlink=True)
    _GEOM.update(eyes=eyes, mouth=path, philtrum=ph)
    return _GEOM


def _f_path(P, pts, r):
    d = None
    for i in range(len(pts) - 1):
        s = f_cone(P, pts[i], pts[i + 1], r, r)
        d = s if d is None else np.minimum(d, s)
    return d


def _dot(P, c, v):
    return (P[0] - c.x) * v.x + (P[1] - c.y) * v.y + (P[2] - c.z) * v.z


def head_field(P):
    g = face_geom()
    d = head_field_base(P)
    r = EYE_R
    for sx, (c, fwd, up, side) in g["eyes"].items():
        out = side * sx                                       # toward the outer corner
        # upper-lid hood: a thin shell over the top of the eyeball
        hood = smax(f_ell(P, c, (r + 0.0042, r + 0.0042, r + 0.0042)), (0.50 * r) - _dot(P, c, up + fwd * 0.10), 0.004)
        d = smin(d, hood, 0.014)
        # a sculpted brow mound was tried twice more (it read as a frown, then as horn nubs from the front);
        # the brow stays the soft hood plus the tan marking
        # the socket: room for the eyeball (a hair of clearance)
        d = smax(d, -f_ell(P, c, (r + 0.0015, r + 0.0015, r + 0.0015)), 0.005)
    # smile: a clean carved crease with soft dimpled corners, a little chin, a philtrum groove
    mp = [h for (h, _n) in g["mouth"]]
    mn = [n for (_h, n) in g["mouth"]]
    # a real upper-lip roll: a fat soft bead riding just above and in front of the crease, thickest under the nose
    # and thinning into the corners, so it overhangs the line and throws a shadow onto the recessed lower jaw
    nl = len(mp)
    lip, lr = [], []
    for i, (p, n) in enumerate(zip(mp, mn)):
        u = i / (nl - 1)
        w = math.sin(math.pi * u) ** 0.6
        lip.append(p + Vector((0, 0, 0.0085)) + n * (0.0030 + 0.0038 * w))
        lr.append(0.0050 + 0.0062 * w)
    lip, lr = lip[1:nl - 1], lr[1:nl - 1]
    roll = None
    for i in range(len(lip) - 1):
        sgm = f_cone(P, lip[i], lip[i + 1], lr[i], lr[i + 1])
        roll = sgm if roll is None else np.minimum(roll, sgm)
    d = smin(d, roll, 0.0065)
    under = [p - n * 0.0030 + Vector((0, 0, -0.0042)) for p, n in zip(mp, mn)]
    d = smax(d, -_f_path(P, under, 0.0060), 0.0020)                    # undercut: the lower jaw steps back under the roll
    d = smax(d, -_f_path(P, mp, 0.0030), 0.0016)                       # crisp crease
    for end in (mp[0], mp[-1]):
        sx = 1 if end.x > 0 else -1
        d = smax(d, -f_ell(P, end, (0.0058, 0.0058, 0.0058)), 0.004)       # dimple
        d = smin(d, f_ell(P, end + Vector((sx * 0.006, 0.010, 0.014)), (0.016, 0.018, 0.012)), 0.012)   # cheek corner
    mid = mp[len(mp) // 2]
    d = smin(d, f_ell(P, mid + Vector((0, 0.020, -0.019)), (0.017, 0.016, 0.009)), 0.012)    # chin, tucked back
    php = [h for (h, _n) in g["philtrum"]]
    d = smax(d, -_f_path(P, php, 0.0028), 0.003)
    return d


def build_head(pb):
    head = sdf_mesh("n_head", head_field, (-0.15, -0.37, 0.57), (0.15, 0.08, 0.92), 0.0030, smooth=6)
    cull_inside(head, [body_field], 0.014)        # the head's underside buried in the neck (margin covers head tilt)
    src = dense_copy(head, 4, 0.5)
    to_tris(head, 2850, sym=True)
    relax(head, 4, 0.35)  # even out voxel ripple and decimation facets on the glossy muzzle and brow
    transfer_normals(head, src)
    main, top, light, muz = _c(C_MAIN), _c(C_TOP), _c(C_LIGHT), _c(C_MUZZLE)
    g = face_geom()

    def col(co, n):
        c = _mix(main, top, S.smoothstep(0.3, 0.95, n.z) * S.smoothstep(-0.12, 0.02, co.y) * 0.7)
        m = S.smoothstep(-0.23, -0.31, co.y) * 0.65 + S.smoothstep(0.662, 0.612, co.z) * 0.75
        c = _mix(c, muz, m)
        # tan brow mounds (dachshund markings)
        b = 0.0
        for sx, (ec, fwd, up, side) in g["eyes"].items():
            bc = ec + up * (1.70 * EYE_R) + fwd * (0.65 * EYE_R) - side * sx * 0.10 * EYE_R
            b = max(b, 1.0 - (co - bc).length / 0.030)
        return _mix(c, light, S.smoothstep(0.0, 0.6, b) * 1.0)
    pb.part(head, FUR, "std", "head", color=col)
    return head


def nose_field(P):
    c = NOSE_C
    # heart-ish: narrower at the bottom, flatter on top, with two nostril dents
    t = np.clip((c[2] - P[2]) / 0.032, 0.0, 1.0)
    Pw = (c[0] + (P[0] - c[0]) / (1.0 - 0.30 * t), P[1], P[2])
    d = f_ell(Pw, c, (0.047, 0.033, 0.031))
    d = smax(d, P[2] - (c[2] + 0.024), 0.012)
    for sx in (-1, 1):
        nn = f_ell(P, (c[0] + sx * 0.017, c[1] - 0.030, c[2] - 0.010), (0.009, 0.012, 0.0065))
        d = smax(d, -nn, 0.005)
    return d


def build_face(pb, head):
    nose = sdf_mesh("n_nose", nose_field, (-0.06, -0.40, 0.62), (0.06, -0.30, 0.71), 0.0016)
    to_tris(nose, 260)
    field_normals(nose, nose_field, 0.0012)
    pb.part(nose, "dog_nose", "coat", "head",
            color=lambda co, n: (1, 1, 1) if n.z > -0.2 else (0.70, 0.70, 0.70))
    g = face_geom()
    # dark line deep in the carved crease (reads as the mouth's shadowed inside)
    pts = [h - n * 0.0026 for (h, n) in g["mouth"]]
    m = S.tube("n_mouth", pts, 0.0038, segments=5, cap_rings=2,
               radius_fn=lambda t: 0.60 + 0.40 * math.sin(math.pi * t) ** 0.5)
    pb.part(m, FUR, "std", "head", color=_c(C_GROOVE))   # soft dark-brown crease shade, not a painted stroke
    pb.socket("mouth", pts[len(pts) // 2], "head")
    # tongue tip peeking out of the smile, off to one side
    mp = g["mouth"]
    th, tn = mp[int(len(mp) * 0.62)]
    tc = th - tn * 0.0035 + Vector((0, 0, -0.0072))
    tg = S.ellipsoid("n_tongue", (0.0150, 0.0095, 0.0185), center=(0, 0, 0), segments=12, rings=7)
    S.transform(tg, rot_deg=(-18, 0, 12))
    S.transform(tg, loc=tc)
    pb.part(tg, "tongue", "coat", "head", color=lambda co, n: (0.84, 0.84, 0.84) if abs(co.x - tc.x) < 0.0020 else (1, 1, 1))


# ----------------------------------------------------------------------------------------------
# Ears: broad, thin leaf flaps draping from the side of the crown
# ----------------------------------------------------------------------------------------------

EAR_PTS = [(0.104, -0.034, 0.816), (0.142, -0.038, 0.800), (0.160, -0.046, 0.760), (0.158, -0.054, 0.712),
           (0.146, -0.062, 0.676)]   # ~17% shorter; the flap stands off the skull (shadow gap behind it)
EAR_W = [0.016, 0.023, 0.030, 0.032, 0.026]     # ~15% narrower leaf (narrow root, rounded tapered tip)
EAR_T = [0.40, 0.31, 0.25, 0.21, 0.19]          # thickness / width at the spine: fat root fold, thin toward the tip
EAR_LENS = 0.64                                  # how much the flap thins from the spine to the edges (lens section)
EAR_TWIST = 22.0                                 # degrees the broad face turns toward the front
EAR_CUP = 5.5                                    # inward cup (edges curl toward the head)


def ear_field_factory(sx):
    path = S.catmull_rom([Vector((sx * x, y, z)) for (x, y, z) in EAR_PTS], samples=16)

    def lerp_list(vals, i):
        f = i / (len(path) - 1) * (len(vals) - 1)
        k = min(len(vals) - 2, int(f))
        return B.lerp(vals[k], vals[k + 1], f - k)

    ang = math.radians(EAR_TWIST) * sx
    ca, sa = math.cos(ang), math.sin(ang)
    o = path[0]

    def rot(x, y):
        return o.x + ca * (x - o.x) + sa * (y - o.y), o.y - sa * (x - o.x) + ca * (y - o.y)
    lpath = [Vector((*rot(p.x, p.y), p.z)) for p in path]

    def field(P):
        # the lower tip turns in toward the face
        X, Y = rot(P[0] + sx * 0.016 * np.clip((0.760 - P[2]) / 0.085, 0.0, 1.0) ** 1.5, P[1])
        # cup the flap: the edges curl in toward the head a little
        zs = [-p.z for p in lpath]
        cy = np.interp(-P[2], zs, [p.y for p in lpath])
        cx = np.interp(-P[2], zs, [p.x for p in lpath])
        wz = np.interp(-P[2], zs, [lerp_list(EAR_W, i) for i in range(len(lpath))])
        X = X + sx * EAR_CUP * (Y - cy) ** 2
        # lens section: full thickness along the spine, thinning toward the soft edges (no uniform thick rim)
        e = np.clip(np.abs(Y - cy) / wz, 0.0, 1.0)
        X = cx + (X - cx) / (1.0 - EAR_LENS * e * e)
        Q = (X, Y, P[2])
        d = None
        for i in range(len(lpath) - 1):
            t0, t1 = lerp_list(EAR_T, i), lerp_list(EAR_T, i + 1)
            seg = f_cone(Q, lpath[i], lpath[i + 1], lerp_list(EAR_W, i), lerp_list(EAR_W, i + 1),
                         scale=(0.5 * (t0 + t1), 1.0, 1.0))
            d = seg if d is None else smin(d, seg, 0.010)
        return d
    return field


def build_ears(pb):
    ear, inner = _c(C_EAR), _c(C_EAR_IN)
    for name, sx in (("ear_L", 1), ("ear_R", -1)):
        lo = (min(sx * 0.04, sx * 0.25), -0.16, 0.52)
        hi = (max(sx * 0.04, sx * 0.25), 0.06, 0.91)
        ef = ear_field_factory(sx)
        e = sdf_mesh("n_ear", ef, lo, hi, 0.0018, smooth=6)
        cull_inside(e, [head_field_base], 0.012)   # the root buried in the skull
        src = dense_copy(e, 3, 0.5)
        to_tris(e, 500)
        relax(e, 2, 0.3)     # iron out decimation lumps on the lens-section flap
        transfer_normals(e, src)

        def col(co, n, sx=sx):
            c = _mix(ear, inner, 0.90 * S.smoothstep(0.0, 0.7, -n.x * sx))
            c = _mix(c, _c(C_MAIN), 0.55 * S.smoothstep(0.70, 0.97, n.x * sx))    # lit convex spine: reads as volume
            return _mix(c, _c(C_TOP), S.smoothstep(0.82, 0.87, co.z) * 0.4)
        pb.part(e, FUR, "std", name, color=col)


# ----------------------------------------------------------------------------------------------
# Legs: stubby and tapered, hind thighs, clean domed paws with three modelled toes
# ----------------------------------------------------------------------------------------------

LEG_Y = {True: -0.108, False: 0.222}   # front / back paw pairs (pivots stay at -0.118 / 0.222)


def legs_field_factory(front):
    y = LEG_Y[front]

    def field(P):
        d = None
        for sx in (-1, 1):
            x = sx * LEG_X
            if front:
                leg = f_cone(P, (x, y + 0.005, 0.300), (x * 1.04, y - 0.004, PED_H + 0.036), 0.053, 0.042)
            else:
                up = f_cone(P, (x, y + 0.012, 0.300), (x, y + 0.022, 0.150), 0.062, 0.045)
                lo = f_cone(P, (x, y + 0.022, 0.150), (x, y + 0.004, PED_H + 0.036), 0.045, 0.042)
                leg = smin(up, lo, 0.025)
                leg = smin(leg, f_ell(P, (x * 1.06, y + 0.010, 0.235), (0.056, 0.070, 0.078)), 0.03)   # thigh
            px = x * 1.03
            paw = f_ell(P, (px, y - 0.022, PED_H + 0.024), (0.051, 0.060, 0.034))
            leg = smin(leg, paw, 0.035)
            for dx in (-0.0115, 0.0115):    # two soft grooves -> three toes
                g = f_ell(P, (px + dx, y - 0.074, PED_H + 0.030), (0.0032, 0.030, 0.024))
                leg = smax(leg, -g, 0.0045)
            d = leg if d is None else np.minimum(d, leg)
        return smax(d, (PED_H + 0.001) - P[2], 0.006)   # flat soles on the pedestal
    return field


def build_legs(pb):
    main, light = _c(C_MAIN), _c(C_LIGHT)
    for bone, front in (("legs_F", True), ("legs_B", False)):
        y = LEG_Y[front]
        lf = legs_field_factory(front)
        legs = sdf_mesh("n_" + bone, lf, (-0.15, y - 0.11, PED_H - 0.01), (0.15, y + 0.10, 0.36), 0.0028)
        cull_inside(legs, [body_field, buns_field], 0.012)   # leg tops inside the body (margin covers the trot pitch)
        src = dense_copy(legs, 2, 0.5)
        to_tris(legs, 380)
        transfer_normals(legs, src)
        pb.part(legs, FUR, "std", bone, color=lambda co, n: _mix(main, light, S.smoothstep(0.16, 0.09, co.z) * 0.35))


# ----------------------------------------------------------------------------------------------
# Bun (two halves on the flanks): toasted crown, rolled crumb lip along the inner top edge
# ----------------------------------------------------------------------------------------------

BUN_CX = 0.142


def bun_field(P, sx):
    cx = sx * BUN_CX
    d = f_super(P, (cx, 0.056, 0.330), 0.074, 0.238, 0.098, p=2.3, q=2.7)
    d = smax(d, -(sx * (P[0] - cx)) - 0.052, 0.03)    # flatter side pressed into the dog
    lip = f_super(P, (cx - sx * 0.044, 0.056, 0.352), 0.028, 0.226, 0.080, p=2.2, q=2.7)
    return smin(d, lip, 0.014)


def buns_field(P):
    return np.minimum(bun_field(P, -1), bun_field(P, 1))


def build_bun(pb):
    halves = []
    crust = PP.ratio_hex("#E9BC6E", "bun_crumb")
    toast = PP.ratio_hex("#B4722E", "bun_crumb")
    under = PP.ratio_hex("#A9662B", "bun_crumb")
    for sx in (-1, 1):
        cx = sx * BUN_CX

        def field(P, sx=sx):
            return bun_field(P, sx)
        lo = (min(cx - 0.11, cx + 0.11), -0.20, 0.21)
        hi = (max(cx - 0.11, cx + 0.11), 0.31, 0.46)
        b = sdf_mesh("n_bun", field, lo, hi, 0.0038)
        S.noise_displace(b, 0.0030, 9.0, seed=13 + sx, octaves=2)
        to_tris(b, 400)

        def col(co, n, sx=sx, cx=cx):
            # pale crumb on the faces turned to the dog and on the inner lip; toasted crown on the outer top
            inner = S.smoothstep(0.0, 0.6, -n.x * sx) + S.smoothstep(-0.010, -0.040, sx * (co.x - cx)) * S.smoothstep(0.1, 0.6, n.z)
            f = 1.0 - min(1.0, inner)
            base = [B.lerp(1.0, crust[k], f) for k in range(3)]
            crown = S.smoothstep(0.15, 0.85, n.z) * S.smoothstep(-0.03, 0.02, sx * (co.x - cx))
            t = (crown * 1.10 + S.smoothstep(0.55, 0.95, abs(n.y)) * 0.55) * f
            t *= 0.82 + 0.28 * noise.noise(co * 11.0)
            c = tuple(B.lerp(base[k], toast[k], min(1.0, t)) for k in range(3))
            return tuple(B.lerp(c[k], under[k], S.smoothstep(-0.2, -0.8, n.z) * f) for k in range(3))
        pb.part(b, "bun_crumb", "std", "body", color=col)
        halves.append(b)
    return halves


ZIG_R = 0.0160          # tube radius (constant along the whole squiggle; only the very ends round off)
ZIG_A = 0.052           # half-width of the zigzag across the back (reaches down onto each flank)
ZIG_Y = (0.018, 0.262)  # collar to tail
ZIG_SWINGS = 4          # 4 crossings over the top of the back -> 4 rounded crests in profile


def drape_field(P):
    return np.minimum(body_field(P), buns_field(P))


def build_zigzag(pb, body, buns=()):
    """one continuous constant-radius tube, the classic hot-dog zigzag draped over the round of the back.
    The path is seated on the analytic body/bun field (not ray hits on the decimated mesh, whose facets put kinks
    and "link" pinches in r7's tube): each swing runs down a flank and comes back over the top, so in profile it
    reads as rounded crests and from above and behind (the player's seat) as a zigzag. Identical on both teams."""
    m = 52
    u = np.linspace(0.0, 1.0, m)
    ph = math.pi * ZIG_SWINGS * u
    # softened triangle wave: straight-ish runs over the top, round turns low on the flanks
    tri = np.arcsin(0.80 * np.cos(ph)) / math.asin(0.80)   # between a sine and a triangle: round turns
    xs = ZIG_A * tri
    ys = ZIG_Y[0] + (ZIG_Y[1] - ZIG_Y[0]) * u
    zs_grid = np.arange(0.62, 0.36, -0.0004)
    X = np.repeat(xs[:, None], len(zs_grid), axis=1)
    Y = np.repeat(ys[:, None], len(zs_grid), axis=1)
    Z = np.repeat(zs_grid[None, :], m, axis=0)
    v = drape_field((X, Y, Z))
    k = np.argmax(v < 0.0, axis=1)
    za, zb = zs_grid[k - 1], zs_grid[k]
    va, vb = v[np.arange(m), k - 1], v[np.arange(m), k]
    zh = za + (zb - za) * va / (va - vb + 1e-12)
    hit = np.stack([xs, ys, zh], axis=1)
    nrm = field_grad(drape_field, hit, 0.006)
    seat = 0.84 - 0.16 * np.abs(tri)[:, None]   # sunk a little deeper on the flanks: a clearer dip, no float
    cen = hit + nrm * (ZIG_R * seat)       # seated: a little sunk into the skin, so it reads as piped on
    for _it in range(3):                    # iron out tiny field ripple; the ends stay put
        cen[1:-1] = (cen[:-2] + 2.0 * cen[1:-1] + cen[2:]) / 4.0
    pts = [Vector(tuple(p)) for p in cen]
    z = S.tube("n_zigzag", pts, ZIG_R, segments=8, cap_rings=3, up_hint=(0, 0, 1),
               radius_fn=lambda t: 0.80 + 0.20 * S.smoothstep(0.0, 0.03, min(t, 1.0 - t)))
    pb.part(z, pb.team_sw["condiment"], "coat", "body")
    a = z.data.attributes.new(name="_kzig", type="FLOAT", domain="POINT")
    a.data.foreach_set("value", [1.0] * len(z.data.vertices))


def _lift_zig_ao(mesh, floor=0.78):
    """The baked AO greyed the glossy sauce where it lies in the hollow by the bun lips (it read as dark joins
    between links). Keep the sauce bright: floor its AO. Only the tagged squiggle vertices change."""
    me = mesh.data
    tag, ao = me.attributes.get("_kzig"), me.attributes.get("_AO")
    if tag is None:
        return
    if ao is not None:
        n = len(me.vertices)
        t = np.empty(n, dtype=np.float32); tag.data.foreach_get("value", t)
        v = np.empty(n, dtype=np.float32); ao.data.foreach_get("value", v)
        v = np.where(t > 0.5, np.maximum(v, floor), v)
        ao.data.foreach_set("value", v)
    me.attributes.remove(me.attributes.get("_kzig"))


# ----------------------------------------------------------------------------------------------
# Collar: carved band fitted to the neck, rolled rims, gold arches, gold tag with a team gem
# ----------------------------------------------------------------------------------------------

def build_collar(pb, body):
    """A chunky leather band (its own sculpted solid, collar_field) with rolled rims and a row of big embossed
    arches with domed bosses in antique gold, plus a bronze medallion holding a glossy team-condiment cabochon."""
    m = _collar_frame()
    axis = (m.to_3x3() @ Vector((0, 0, 1))).normalized()
    hh = COLLAR_HH
    c0 = m @ Vector((0, 0, 0))
    lo = (-0.15, c0.y - 0.15, c0.z - 0.11)
    hi = (0.15, c0.y + 0.15, c0.z + 0.11)
    band = sdf_mesh("n_collar", collar_field, lo, hi, 0.0017, smooth=3)
    cull_inside(band, [body_field], 0.004)       # the inner wall inside the neck
    to_tris(band, 1150)
    relax(band, 1, 0.2)
    field_normals(band, collar_field, 0.0012)
    leather, rim, gold = _c(C_COLLAR), _c(C_RIM), _c(C_ARCH)
    minv = m.inverted()

    def col(co, n):
        q = minv @ co
        arch, boss = collar_relief(np.array([q.x]), np.array([q.y]), np.array([q.z]))
        g = float(max(arch[0], boss[0]))
        c = _mix(leather, rim, S.smoothstep(hh - 0.026, hh - 0.017, abs(q.z)))
        return _mix(c, gold, S.smoothstep(0.02, 0.30, g))
    pb.part(band, FUR, "std", "body", color=col)

    def band_pt(a, h, extra):
        # march the collar field outward from the collar axis at angle a (0 = front is -pi/2) and height h
        dirv = (m.to_3x3() @ Vector((math.cos(a), math.sin(a), 0))).normalized()
        c = m @ Vector((0, 0, h))
        ts = np.arange(0.03, 0.22, 0.0002)
        v = collar_field((c.x + dirv.x * ts, c.y + dirv.y * ts, c.z + dirv.z * ts))
        inside = v < 0
        k = len(ts) - 1 - int(np.argmax(inside[::-1]))      # last inside sample = the outer face
        return c + dirv * (float(ts[k]) + extra)

    # medallion: a bronze-toned gold setting hanging from the bottom rim, with a big glossy condiment cabochon
    front = band_pt(-math.pi / 2, -hh + 0.008, 0.004)
    down = -axis
    fwd = (m.to_3x3() @ Vector((0, -1, 0))).normalized()
    tc = front + down * 0.034
    hit, _n = S.Surface(body).project(tc + fwd * 0.25, -fwd, 0.0)
    if hit is not None:
        tc = Vector((tc.x, tc.y, tc.z)) + fwd * max(0.0, (hit - tc).dot(fwd) + 0.0085)   # rests on the chest
    tag = S.lathe("n_tag", [(0.0, -0.0070), (0.026, -0.0070), (0.033, -0.0045), (0.035, 0.0), (0.033, 0.0045),
                            (0.028, 0.0072), (0.024, 0.0080), (0.0, 0.0064)], segments=20, cap_bottom=False, cap_top=False)
    S.transform(tag, rot_deg=(90 - COLLAR_TILT * 0.6, 0, 0))
    S.transform(tag, loc=tc)
    pb.part(tag, "gold", "std", "body", color=(0.66, 0.54, 0.40))
    gem = S.ellipsoid("n_gem", (0.0215, 0.0115, 0.0225), center=tc + fwd * 0.0085, segments=14, rings=7)
    pb.part(gem, pb.team_sw["condiment"], "coat", "body")
    bail = S.torus("n_bail", 0.0095, 0.0036, seg_u=12, seg_v=5)
    # the bail lies in the disc's plane (flat on the chest), seen face-on from the front and as a thin
    # flat link in profile, touching both the collar's bottom rim and the disc
    S.transform(bail, loc=tc - down * 0.0370 - fwd * 0.003, rot_deg=(90 - COLLAR_TILT * 0.6, 0, 0))
    pb.part(bail, "gold", "std", "body", color=(0.66, 0.54, 0.40))


# ----------------------------------------------------------------------------------------------
# Tail: coiled spring with a ball tip, rising from a fur nub on the rump
# ----------------------------------------------------------------------------------------------

def build_tail(pb):
    d = TAIL_DIR.normalized()
    u = Vector((1, 0, 0))
    v = d.cross(u).normalized()
    turns, rc = 5.5, 0.030
    pts = [TAIL_BASE - d * 0.02]
    N = int(turns * 8)
    for i in range(N + 1):
        t = i / N
        th = math.tau * turns * t
        r = rc * min(1.0, 0.30 + t * 7.0) * (1.0 - 0.18 * t)
        pts.append(TAIL_BASE + d * (TAIL_LEN * t) + (u * math.cos(th) + v * math.sin(th)) * r)
    end = TAIL_BASE + d * TAIL_LEN
    pts.append(end + d * 0.012)
    sp = S.tube("n_spring", pts, 0.0066, segments=5, cap_rings=1)
    pb.part(sp, "spring", "std", "tail", color=(0.55, 0.56, 0.60))
    ball = S.ellipsoid("n_ball", (0.028, 0.028, 0.028), center=end + d * 0.035, segments=14, rings=8)
    pb.part(ball, FUR, "coat", "tail", color=_c(C_MAIN))
    nub = S.ellipsoid("n_nub", (0.026, 0.026, 0.020), center=TAIL_BASE - d * 0.006, segments=12, rings=6)
    S.transform(nub, loc=(0, 0, 0))
    pb.part(nub, FUR, "std", "body", color=_c(C_TOP))


# ----------------------------------------------------------------------------------------------
# Build
# ----------------------------------------------------------------------------------------------

def _shift_dog(pb, dy):
    """Move everything except the pedestal (and the root joint) along Y."""
    for o in pb.parts:
        if o.name.startswith(("n_band", "n_top")):
            continue
        o.data.transform(Matrix.Translation((0, dy, 0)))
        o.data.update()
    pb.joints = [(n, h if n == "root" else (h[0], h[1] + dy, h[2]), par) for (n, h, par) in pb.joints]
    for e, _bone in pb.sockets:
        e.location.y += dy


def build(team):
    pb = PieceBuilder("N", team, body_pivot=(0, 0.0, 0.30))
    pb.joint("head", (0.0, -0.120, 0.640))
    pb.joint("ear_L", (0.110, -0.036, 0.818), parent="head")
    pb.joint("ear_R", (-0.110, -0.036, 0.818), parent="head")
    pb.joint("tail", tuple(TAIL_BASE))
    pb.joint("legs_F", (0.0, -0.118, 0.240))
    pb.joint("legs_B", (0.0, 0.222, 0.240))
    build_pedestal(pb)
    body = build_torso(pb)
    head = build_head(pb)
    build_face(pb, head)
    build_ears(pb)
    build_legs(pb)
    buns = build_bun(pb)
    build_zigzag(pb, body, buns)
    build_collar(pb, body)
    build_tail(pb)
    for name, sx in (("eye_L", 1), ("eye_R", -1)):
        c, fwd, _up, _side = face_geom()["eyes"][sx]
        yaw = math.degrees(math.atan2(fwd.x, -fwd.y))
        props = dict(eye_radius=EYE_R, eye_style=EYE_STYLE)
        if EYE_STYLE != "bead":
            props.update(eye_lid=C_MAIN, lid_swatch=FUR)
        pb.socket(name, c, "head", yaw_deg=yaw, pitch_deg=-4.0, **props)
    top = max(v.co.z for v in head.data.vertices)
    pb.socket("top", (0, HEAD_C.y, top), "head")
    pb.socket("chest", (0, -0.262, 0.40), "body")
    _shift_dog(pb, DY)
    tally = {}
    for o in pb.parts:
        k = o.name.split(".")[0]
        tally[k] = tally.get(k, 0) + S.triangulate_count(o)
    B.log("knight tris by part:", ", ".join(f"{k}={v}" for k, v in sorted(tally.items(), key=lambda kv: -kv[1])))
    out = pb.finish(ao_distance=0.10)
    _lift_zig_ao(pb.mesh)
    return out
