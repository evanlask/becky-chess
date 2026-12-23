"""Queen: Queen Chicago Dog, "Her Royal Relish".

A tall team sausage wearing a poppy-seed-bun gown: the bun opens down the front like a robe, with
thick rolled lapels that flare at the hem, showing the sausage "dress" underneath. Team-condiment
zigzag trim runs down the dress, along both lapels and around the hem. A towering neon-green relish
beehive, studded with the full Chicago garnish (tomato wedges, pickle spears, sport peppers), is her
silhouette. Glam face: lash eyes, arched brows, red lips, blush and dangling gold earrings. Bare
rubber-hose arms akimbo, hands on hips (bare hands, not gloves). Low two-tier
pedestal in the team base and band colors. Team Ketchup's queen wears ketchup, which is a crime in
Chicago. Height 1.30 (art/piece-metrics.json).
"""
from __future__ import annotations

import inspect
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector, kdtree, noise

import bclib as B
import parts as PT
import piece_palette as PP
import shapes as S
from piece import PieceBuilder

PP.register({
    "queen_hive":       ("#A2E258", 0.30, 0.0, "#0A2004"),   # relish highlight; Col darkens it to the main green
    "queen_tomato_in":  ("#FFD6A6", 0.35, 0.0, None),         # tomato gel (lightest); Col darkens to the red wall
    "queen_pickle_in":  ("#D2E68E", 0.40, 0.0, None),         # pickle flesh; Col darkens to the skin
})

LASHLID_REST = -0.45  # radians, mirrors REST_LID.lashlid in src/pieces/EyeSystem.js


def _lashlid_preview(sock):
    """Preview-only lowered lid, lash-line and outer-corner flick lashes, mirroring EyeSystem's lashlid style."""
    r = float(sock.get("eye_radius", 0.03))
    mw = sock.matrix_world
    fwd = (mw.to_3x3() @ Vector((0, -1, 0))).normalized()
    up = (mw.to_3x3() @ Vector((0, 0, 1))).normalized()
    x3 = up.cross(fwd).normalized()          # three.js socket frame: +X, +Y up, +Z forward
    c = mw.translation.copy()
    W = lambda v: x3 * v.x + up * v.y + fwd * v.z
    tall = 1.1
    rx = Matrix.Rotation(LASHLID_REST, 3, "X")
    mat = PP.materials()[1]
    out = []
    R = 1.06 * r                   # STYLE_IRIS.lashlid.lidR
    lid = S.ellipsoid("preview_lid", (R, R, R), segments=20, rings=10)
    for v in lid.data.vertices:
        lx, ly, lz = v.co.x, v.co.y, max(0.0, v.co.z)       # keep the upper hemisphere (pole = +z)
        v.co = c + W(rx @ Vector((lx, lz * tall, -ly)))
    lid.data.update()
    lid.data.materials.append(mat)
    lsw = sock.get("lid_swatch", "brat")
    B.set_swatch(lid, PP.palette(), lsw)
    lhex = sock.get("eye_lid")
    tint = PP.ratio_hex(lhex, lsw) if lhex else (1.0, 1.0, 1.0)
    B.set_color(lid, lambda co, n, t=tint: t)
    out.append(lid)
    sd = -1 if "eye_R" in sock.name else 1
    # lash line (mirrors EyeSystem lashlid.liner): a dark inner lid shell turned 0.10 rad further shut and
    # rolled 0.13 rad down at the outer corner; only the crescent under the skin lid shows
    rl = Matrix.Rotation(-sd * 0.13, 3, "Z") @ Matrix.Rotation(LASHLID_REST + 0.10, 3, "X")
    RL = 1.04 * r                  # STYLE_IRIS.lashlid.liner[2]
    liner = S.ellipsoid("preview_liner", (RL, RL, RL), segments=20, rings=10)
    for v in liner.data.vertices:
        lx, ly, lz = v.co.x, v.co.y, max(0.0, v.co.z)
        v.co = c + W(rl @ Vector((lx, lz * tall, -ly)))
    liner.data.update()
    lashes = [liner]
    Rr = R
    rim = lambda phi: rx @ Vector((math.sin(phi) * Rr, 0.0, math.cos(phi) * Rr))
    for i in range(3):
        phi = sd * (0.72 + 0.27 * i)
        ln = r * (0.50 + 0.12 * i)
        d = (rx @ Vector((math.sin(phi) * (0.55 + 0.20 * i), 0.80, math.cos(phi) * 0.30))).normalized()
        b0 = c + W(rim(phi))
        lashes.append(S.tube("preview_lash", [b0, b0 + W(d) * ln], 0.05 * r, segments=6, cap_rings=1,
                             radius_fn=lambda t: 1.0 - 0.7 * t))
    for lash in lashes:
        lash.data.materials.append(mat)
        B.set_swatch(lash, PP.palette(), "lash")
        B.set_color(lash)
        out.append(lash)
    for o in out:
        B.parent_keep(o, sock)
    return out


def _install_lashlid_preview():
    """Wrap preview.add_preview_eyes (render runs only) so 'lashlid' sockets get their lid and lashes.
    Skipped when the shared preview already knows the style."""
    PV = sys.modules.get("preview")
    if PV is None or getattr(PV, "_queen_lashlid", False):
        return
    try:
        if "lashlid" in inspect.getsource(PV.add_preview_eyes):
            return
    except (OSError, TypeError):
        pass
    orig = PV.add_preview_eyes

    def add_preview_eyes(root):
        made = orig(root)
        bpy.context.view_layer.update()
        for sock in [o for o in root.children_recursive if o.name.startswith("socket_eye")]:
            if sock.get("eye_style") == "lashlid":
                made += _lashlid_preview(sock)
        return made
    PV.add_preview_eyes = add_preview_eyes
    PV._queen_lashlid = True


_install_lashlid_preview()

H = 1.30
PED_H = 0.072
SAUS_Z0, SAUS_Z1 = PED_H, 1.075
EYE_Z, EYE_X, EYE_R = 0.902, 0.057, 0.040
EYE_SINK = 0.68    # the lid dome sits deep in the face
HIVE_PIVOT = (0.0, 0.01, 1.0)
HIVE_K = 1.00      # hive mass z scale (about the pivot) that leaves room for the garnish crown under H
GARNISH_G = 0.92   # garnish size factor
ARM_PIVOT = (0.118, 0.005, 0.655)
# earring pivots are part of the runtime contract: frozen at their original positions
EAR_PIVOT = (0.10816, -0.05751, 0.845)
# skin: the shared team swatch (brat / frank). _SKIN is an optional tint over it (identity by default).
_SKIN = {"tint": (1.0, 1.0, 1.0), "hex": None}


def _skin(c):
    t = _SKIN["tint"]
    return tuple(c[i] * t[i] for i in range(3))

# sausage silhouette (z, r): flared dress at the hem, waist, bust, then the head
SAUS_KNOTS = [(0.072, 0.190), (0.12, 0.192), (0.20, 0.176), (0.32, 0.146), (0.44, 0.122), (0.52, 0.112),
              (0.60, 0.110), (0.68, 0.111), (0.74, 0.112), (0.80, 0.122), (0.88, 0.130), (0.96, 0.129),
              (1.00, 0.124)]
# bun gown outer silhouette (z, R): wide bell hem, soft waist, broad rounded shoulders
# the hem tucks in under its roll (0.236 at the bottom, inside the pedestal) so the team band shows below it
GOWN_KNOTS = [(0.078, 0.226), (0.092, 0.248), (0.112, 0.260), (0.135, 0.262), (0.17, 0.248), (0.22, 0.224), (0.29, 0.198),
              (0.37, 0.180), (0.45, 0.170), (0.53, 0.170), (0.60, 0.180), (0.645, 0.180), (0.685, 0.169),
              (0.715, 0.154), (0.738, 0.134), (0.752, 0.112)]
# beehive mass silhouette (z, r) before the hairline is carved and the back is stretched
HIVE_KNOTS = [(0.82, 0.122), (0.88, 0.143), (0.94, 0.150), (1.00, 0.150), (1.04, 0.142), (1.07, 0.124),
              (1.095, 0.106), (1.12, 0.104), (1.155, 0.112), (1.19, 0.113), (1.225, 0.104), (1.255, 0.082),
              (1.28, 0.045), (1.29, 0.0)]


# ----------------------------------------------------------------------------------------------
# small private helpers
# ----------------------------------------------------------------------------------------------

def _curve(knots, z):
    """Catmull-Rom through (z, r) knots, evaluated at z (clamped)."""
    if z <= knots[0][0]:
        return knots[0][1]
    if z >= knots[-1][0]:
        return knots[-1][1]
    for i in range(len(knots) - 1):
        if knots[i][0] <= z <= knots[i + 1][0]:
            break
    t = (z - knots[i][0]) / (knots[i + 1][0] - knots[i][0])
    p0 = knots[max(0, i - 1)][1]
    p1, p2 = knots[i][1], knots[i + 1][1]
    p3 = knots[min(len(knots) - 1, i + 2)][1]
    t2, t3 = t * t, t * t * t
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)


def saus_r(z):
    cap_h = 0.085
    zc = SAUS_Z1 - cap_h
    base = _curve(SAUS_KNOTS, min(z, zc))
    if z > zc:
        d = (z - zc) / cap_h
        return base * math.sqrt(max(0.0, 1.0 - d * d))
    return base


def gown_R(z):
    return _curve(GOWN_KNOTS, z)


def open_w(z):
    """Half-width of the gown's front opening."""
    return 0.058 + 0.066 * S.smoothstep(0.66, 0.10, z)


def lapel_r(z):
    # fatter, round bun rolls
    return 0.043 + 0.014 * S.smoothstep(0.70, 0.14, z)


def lapel_flare(z):
    # the lapels sweep out into the bell hem
    return 0.060 * S.smoothstep(0.46, 0.10, z) ** 1.5     # a flared bell opening


def front_flare(co):
    """extra outward push of the gown's front skirt (a flared bell), 0 at the back."""
    rl = math.hypot(co.x, co.y)
    if rl < 1e-6 or co.y >= 0:
        return 0.0
    return 0.030 * (-co.y / rl) ** 1.5 * S.smoothstep(0.38, 0.09, co.z) ** 1.3


def _basis(x_axis, z_axis):
    z = Vector(z_axis).normalized()
    x = Vector(x_axis)
    x = (x - z * x.dot(z)).normalized()
    y = z.cross(x)
    return Matrix((x, y, z)).transposed()


def _place(obj, origin, x_axis, z_axis):
    m = _basis(x_axis, z_axis).to_4x4()
    m.translation = Vector(origin)
    obj.data.transform(m)
    obj.data.update()
    return obj


def _decimate_to(obj, target):
    tris = S.triangulate_count(obj)
    if tris > target:
        S.decimate(obj, target / tris)


def _smooth(obj, iterations, factor=0.5):
    m = obj.modifiers.new("smooth", "SMOOTH")
    m.iterations = iterations
    m.factor = factor
    with bpy.context.temp_override(object=obj, active_object=obj, selected_objects=[obj]):
        bpy.ops.object.modifier_apply(modifier=m.name)


def _outward_faces(obj, inside_fn):
    """Flip faces whose normal points toward inside_fn(face_center) (a point inside the solid)."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.normal_update()
    flip = [f for f in bm.faces if f.normal.dot(f.calc_center_median() - inside_fn(f.calc_center_median())) < 0]
    if flip:
        bmesh.ops.reverse_faces(bm, faces=flip)
    bm.to_mesh(me)
    bm.free()
    me.update()


def _cavity(obj, iterations=24, factor=0.8):
    """Per-vertex signed height above a heavily smoothed copy (positive = ridge, negative = groove).
    Returns a function co -> height (nearest vertex lookup)."""
    tmp = obj.copy()
    tmp.data = obj.data.copy()
    bpy.context.scene.collection.objects.link(tmp)
    _smooth(tmp, iterations, factor)
    me, ms = obj.data, tmp.data
    kd = kdtree.KDTree(len(me.vertices))
    vals = []
    for i, (v, w) in enumerate(zip(me.vertices, ms.vertices)):
        vals.append((v.co - w.co).dot(v.normal))
        kd.insert(v.co, i)
    kd.balance()
    bpy.data.objects.remove(tmp, do_unlink=True)

    def h(co):
        _c, i, _d = kd.find(co)
        return vals[i]
    return h


def _trim(pb, pts, thick, swatch, name, bone="body", segments=5):
    t = S.tube(name, pts, thick, segments=segments, flatten=0.75, cap_rings=2,
               radius_fn=lambda u: 0.65 + 0.35 * math.sin(math.pi * u) ** 0.4)

    def col(co, n):   # the trim's flanks fall off to a deeper tone, so it separates from the bun under it
        rl = math.hypot(co.x, co.y)
        out = (n.x * co.x + n.y * co.y) / rl if rl > 1e-6 else 0.0
        k = 0.66 + 0.34 * S.smoothstep(0.05, 0.80, out)
        return (k, k * 0.94, k * 0.90)
    return pb.part(t, swatch, "coat", bone, color=col)


def _wave(x0, z0, x1, z1, amp, waves):
    """Control points of a squiggle from (x0, z0) to (x1, z1): amp sideways, `waves` full periods."""
    n = int(round(waves * 4))
    dx, dz = x1 - x0, z1 - z0
    L = math.hypot(dx, dz)
    px, pz = -dz / L, dx / L
    out = []
    for i in range(n + 1):
        t = i / n
        s = math.sin(2 * math.pi * waves * t) * amp
        out.append((x0 + dx * t + px * s, z0 + dz * t + pz * s))
    return out


# ----------------------------------------------------------------------------------------------
# pedestal + body
# ----------------------------------------------------------------------------------------------

def build_pedestal(pb, segs=24):
    """the pedestal shows the team colour. A base-colour foot on the board, a bold team-colour
    band (the plinth step, full radius so it reads from the seat under the bell hem), and a base-colour top step
    framing it above. King/Bishop are the reference."""
    rb = pb.metrics["baseRadius"]
    foot = [(0.0, 0.0), (rb - 0.010, 0.0), (rb - 0.002, 0.004), (rb, 0.012), (rb - 0.002, 0.019), (rb - 0.008, 0.022)]
    pb.part(S.lathe("q_ped_foot", foot, segments=segs, cap_bottom=False, cap_top=False), pb.team_sw["base"], "std",
            "root", color=lambda co, n: (0.8, 0.8, 0.8) if co.z < 0.003 else (1, 1, 1))
    band = [(rb - 0.010, 0.019), (rb - 0.006, 0.025), (rb - 0.004, 0.033), (rb - 0.004, 0.052), (rb - 0.006, 0.060),
            (rb - 0.018, 0.064)]
    pb.part(S.lathe("q_ped_band", band, segments=segs, cap_bottom=False, cap_top=False), pb.team_sw["band"], "std",
            "root")
    rt = rb * 0.91
    top = [(rb - 0.020, 0.061), (rt, 0.064), (rt - 0.007, PED_H), (0.165, PED_H)]
    pb.part(S.lathe("q_ped_top", top, segments=segs, cap_bottom=False, cap_top=False), pb.team_sw["base"], "std",
            "root")


def _cull_hidden_sausage(obj):
    """Delete sausage faces fully hidden inside the bun gown (the back and sides between hem and collar)."""
    def hidden(co):
        if not (0.105 < co.z < 0.715):
            return False
        return co.y > 0.015 or abs(co.x) > open_w(co.z) + 0.075
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    dead = [f for f in bm.faces if all(hidden(v.co) for v in f.verts)]
    bmesh.ops.delete(bm, geom=dead, context="FACES")
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def build_sausage(pb, sausage):
    prof = [(0.0, SAUS_Z0), (0.174, SAUS_Z0), (0.186, SAUS_Z0 + 0.006)]
    n = 28
    for i in range(1, n + 1):
        u = i / n
        z = (SAUS_Z0 + 0.012) + (SAUS_Z1 - SAUS_Z0 - 0.012) * (u if u < 0.7 else 0.7 + (1 - max(0.0, 1 - (u - 0.7) / 0.3) ** 1.6) * 0.3)
        prof.append((saus_r(z), z))
    # the body stops under the collar; the head is its own denser lathe (below)
    prof = [q for q in prof if q[1] <= HEAD_Z0 + 0.02]
    body = S.lathe("q_sausage", prof, segments=24, cap_bottom=False, cap_top=False)
    _cull_hidden_sausage(body)

    def col(co, n):
        t = (co.z - SAUS_Z0) / (SAUS_Z1 - SAUS_Z0)
        v = 1.0 - 0.06 * (1 - S.smoothstep(0.0, 0.12, t))
        k = skin_var(co, n, sausage)
        return _skin((v * k[0], v * 0.97 * k[1], v * 0.96 * k[2]))
    pb.part(body, sausage, "coat", "body", color=col)
    build_head(pb, sausage)
    return body


# warm face highlight per team (cheeks, forehead, nose bridge); the team swatch stays the base tone around it
FACE_LIGHT = {"brat": "#D67C58", "frank": "#E98E70"}
HEAD_Z0 = 0.722


def _face_weight(co, n):
    front = S.smoothstep(0.05, 0.90, -n.y)
    cheeks = sum(math.exp(-(((co.x - sx * 0.080) / 0.040) ** 2 + ((co.z - 0.856) / 0.035) ** 2)) for sx in (-1, 1))
    brow = math.exp(-((co.x / 0.07) ** 2 + ((co.z - 0.965) / 0.03) ** 2))
    snout = math.exp(-((co.x / 0.03) ** 2 + ((co.z - 0.87) / 0.05) ** 2))
    neck = S.smoothstep(0.74, 0.80, co.z)
    return min(1.0, front * (0.55 + 0.35 * cheeks + 0.25 * brow + 0.30 * snout)) * neck


def skin_var(co, n, sausage):
    """Multiplicative skin variation so the casing isn't a flat colour: faint toasted mottling, a darker turn
    toward the sides and back, and (brat) caramel browning / (frank) a lighter pink sear."""
    # King/Bishop-level variation only (stronger mottling + dark sides read as brick on the brat)
    m = 1.0 + 0.03 * noise.noise(co * 7.0 + Vector((3.1, 0.7, 0.0)))
    m *= 1.0 - 0.035 * S.smoothstep(0.0, 0.9, n.y)
    b = max(0.0, noise.noise(co * 6.0 + Vector((1.3, 5.1, 2.2))))
    return (m * (1.0 - 0.02 * b), m * (1.0 - 0.04 * b), m * (1.0 - 0.05 * b))


def _eye_shadow(co, n):
    """0..1 soft contact shadow ring round each eye socket (front only)."""
    if n.y > 0:
        return 0.0
    a = 0.0
    for sx in (-1, 1):
        de = math.hypot(co.x - sx * EYE_X, co.z - EYE_Z) / EYE_R
        a = max(a, math.exp(-((de - 1.08) / 0.32) ** 2))
    return a


def head_color(sausage):
    lo = PP.ratio(sausage, "sausage_cut")
    hi = PP.ratio_hex(FACE_LIGHT[sausage], "sausage_cut")

    def col(co, n):
        w = _face_weight(co, n)
        v = skin_var(co, n, sausage)
        e = 1.0 - 0.16 * _eye_shadow(co, n)
        c0 = [B.lerp(lo[c], hi[c], w) * v[c] * (e if c == 0 else e * e) for c in range(3)]
        bw = _blush_weight(co, n)
        return tuple(B.lerp(c0[c], blush[c], bw) for c in range(3))
    blush = PP.ratio_hex("#E26470", "sausage_cut")   # a rose that reads on the warm skin (the swatch is too close to it)
    return col, lo, hi


BLUSH = (0.084, 0.850, 0.030)   # cheek centre x, z and the gaussian radius


def _blush_weight(co, n):
    """0..~0.9 soft radial blush, painted straight into the head colour (no disc, so no edge)."""
    if n.y > 0.2:
        return 0.0
    cx, cz, rr = BLUSH
    d2 = min(((co.x - sx * cx) / rr) ** 2 for sx in (-1, 1)) + ((co.z - cz) / (rr * 0.8)) ** 2
    return 0.55 * math.exp(-1.4 * d2)


def _mix_hex(a, b, t):
    ca = [int(a[i:i + 2], 16) for i in (1, 3, 5)]
    cb = [int(b[i:i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{int(round(x + (y - x) * t)):02X}" for x, y in zip(ca, cb))


def build_head(pb, sausage):
    prof = []
    n = 26
    for i in range(n + 1):
        u = i / n
        z = HEAD_Z0 + (SAUS_Z1 - HEAD_Z0) * (1 - (1 - u) ** 1.25)
        prof.append((saus_r(z), z))
    prof[-1] = (0.0, SAUS_Z1)
    # 42 x 26 so the painted blush is a soft gradient and the eyes sit into a rounder face
    head = S.lathe("q_head", prof, segments=40, cap_bottom=False, cap_top=False)
    # drop the faces buried under the beehive
    bm = bmesh.new()
    bm.from_mesh(head.data)

    def buried(co):
        rl = math.hypot(co.x, co.y)
        dy = co.y / rl if rl > 1e-6 else 0.0
        return co.z > hairline(dy) + 0.035
    dead = [f for f in bm.faces if all(buried(v.co) for v in f.verts)]
    bmesh.ops.delete(bm, geom=dead, context="FACES")
    bm.to_mesh(head.data)
    bm.free()
    head.data.update()
    col, _lo, _hi = head_color(sausage)
    pb.part(head, "sausage_cut", "coat", "body", color=col)


# ----------------------------------------------------------------------------------------------
# poppy-seed bun gown
# ----------------------------------------------------------------------------------------------

def _prism_cutter(name, zs, half_w):
    bm = bmesh.new()
    rings = []
    for z in zs:
        w = half_w(z)
        rings.append([bm.verts.new(p) for p in ((-w, -0.6, z), (w, -0.6, z), (w, 0.0, z), (-w, 0.0, z))])
    for a, b in zip(rings, rings[1:]):
        for j in range(4):
            j2 = (j + 1) % 4
            bm.faces.new((a[j], a[j2], b[j2], b[j]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _lerp_list(vals, t):
    x = max(0.0, min(1.0, t)) * (len(vals) - 1)
    i = min(len(vals) - 2, int(x))
    return vals[i] + (vals[i + 1] - vals[i]) * (x - i)


def lapel_center(s, z):
    """Centre line of the rolled lapel on side s (+1 = her left) at height z, and its radius."""
    rr = lapel_r(z)
    x = s * (open_w(z) + rr * 0.80 + lapel_flare(z))
    R = gown_R(min(z, 0.70))
    R += front_flare(Vector((x, -R, z))) * 0.7
    y = -math.sqrt(max(0.0, R * R - x * x)) - rr * 0.08      # the roll stands proud of the shell
    return Vector((x, y, z)), rr


def build_gown(pb):
    prof = [(0.0, GOWN_KNOTS[0][0])]
    z0, z1 = GOWN_KNOTS[0][0], GOWN_KNOTS[-1][0]
    for i in range(30):
        z = z0 + (z1 - z0) * i / 29
        prof.append((gown_R(z), z))
    prof.append((0.0, z1 + 0.006))
    gown = S.lathe("q_gown", prof, segments=56, cap_bottom=False, cap_top=False)
    # broad, rounded shoulders: push the sides out where the bun rolls over the shoulder
    for v in gown.data.vertices:
        rl = math.hypot(v.co.x, v.co.y)
        if rl < 1e-6:
            continue
        side = (v.co.x / rl) ** 2
        k = 0.030 * side * S.smoothstep(0.50, 0.64, v.co.z) * (1 - S.smoothstep(0.70, 0.75, v.co.z))
        k += front_flare(v.co)
        v.co.x *= 1 + k / rl
        v.co.y *= 1 + k / rl
    gown.data.update()
    # cut out the inside (the sausage lives there)
    ip = [(0.0, -0.05)]
    for i in range(30):
        z = -0.04 + 0.92 * i / 29
        ip.append((max(saus_r(max(z, SAUS_Z0 + 0.01)), 0.10) + 0.006 - 0.0035 * S.smoothstep(0.55, 0.70, z), z))
    ip.append((0.0, 0.90))
    S.boolean(gown, S.lathe("q_gown_in", ip, segments=48, cap_bottom=False, cap_top=False))
    # cut the front opening
    S.boolean(gown, _prism_cutter("q_open", [-0.05 + 0.95 * i / 30 for i in range(31)], open_w))
    # rolled lapels, hem roll and the collar (voxel remesh unions them)
    rolls = [gown]
    for s in (-1, 1):
        pts, rads = [], []
        for i in range(26):
            z = 0.745 - (0.745 - 0.122) * i / 25      # lapel ends lifted above the tucked hem
            p, rr = lapel_center(s, z)
            pts.append(p)
            rads.append(rr)
        rolls.append(S.tube("q_lapel", pts, 1.0, segments=14, cap_rings=4, flatten=1.0,
                            radius_fn=lambda t, rads=rads: _lerp_list(rads, t)))
    collar = []
    for i in range(17):
        a = math.radians(-128 + 256 * i / 16)
        cz = 0.745 + 0.012 * max(0.0, math.cos(a))
        collar.append((0.128 * math.sin(a), 0.128 * math.cos(a) + 0.006, cz))
    rolls.append(S.tube("q_collar", collar, 0.030, segments=12, cap_rings=3,
                        radius_fn=lambda t: 0.85 + 0.15 * math.sin(math.pi * t)))
    # the rolled bun lip runs right round the hem, under the lapel ends, to the front opening
    hem = []
    xe = open_w(0.11) + 0.010
    a0 = math.pi - math.asin(min(0.99, xe / 0.26))
    for i in range(57):
        a = -a0 + 2 * a0 * i / 56
        d = Vector((math.sin(a), math.cos(a), 0.0))
        rr = 0.238 + front_flare(d * 0.25 + Vector((0, 0, 0.128)))
        hem.append((rr * d.x, rr * d.y, 0.128))     # lifted so the pedestal band shows
    rolls.append(S.tube("q_hem", hem, 0.033, segments=12, cap_rings=3))
    gown = B.join(rolls, "q_gown")
    S.remesh(gown, 0.0065, smooth_iter=12)
    def outer(co):    # keep the inner wall put; and keep the lapel rolls and collar smooth (no crumpled creases)
        w = S.smoothstep(0.004, 0.02, math.hypot(co.x, co.y) - saus_r(co.z))
        lap = co.y < 0 and abs(co.x) < open_w(co.z) + 2.4 * lapel_r(co.z) + lapel_flare(co.z)
        return w * (0.0 if lap or co.z > 0.66 else 1.0)
    S.noise_displace(gown, 0.0014, 5.0, seed=11, octaves=2, mask=outer)    # gentler bread undulation
    ghi = gown.copy()
    ghi.data = gown.data.copy()
    bpy.context.scene.collection.objects.link(ghi)
    _smooth(ghi, 12, 0.5)            # fewer passes leave crumpled shading on the lapel tops
    _decimate_to(gown, 2350)
    _beautify(gown)
    _smooth(gown, 2, 0.4)
    _transfer_normals(gown, ghi)      # smooth rolled lapels, no crumpled facets

    crust = PP.ratio_hex("#D89A52", "bun_crumb")
    toast = PP.ratio_hex("#B4733A", "bun_crumb")
    lapel = PP.ratio_hex("#F0CC8E", "bun_crumb")

    def col(co, n):
        radial = Vector((co.x, co.y, 0.0))
        rl = radial.length
        inward = rl > 1e-6 and n.dot(radial / rl) < -0.3
        if inward and rl < gown_R(co.z) - 0.012:
            return (1.0, 1.0, 1.0)                                       # crumb inside
        on_lapel = co.y < 0 and abs(co.x) < open_w(co.z) + 2.2 * lapel_r(co.z) + lapel_flare(co.z)
        f = 1.0
        if on_lapel:    # the lapel's cut face (toward the viewer) is pale crumb; its rolled outer edge browns
            f = 1.0 - S.smoothstep(-0.25, -0.75, n.y) * (1.0 - S.smoothstep(0.0, 0.5, -n.z))
        base = [B.lerp(lapel[c], crust[c], f) for c in range(3)]
        t = max(0.0, n.z) * (0.50 + 0.25 * noise.noise(co * 9.0)) * f
        t = max(t, 0.35 * S.smoothstep(0.62, 0.74, co.z) * f)          # toasty shoulders
        return tuple(B.lerp(base[c], toast[c], t) for c in range(3))
    pb.part(gown, "bun_crumb", "std", "body", color=col)
    return gown


def _seed_mesh(a, b, h):
    """A tiny raised poppy seed: a 4-triangle pyramid on an oval base (cheap relief)."""
    bm = bmesh.new()
    vs = [bm.verts.new(p) for p in ((a, 0, 0), (0, b, 0), (-a, 0, 0), (0, -b, 0))]
    tip = bm.verts.new((0, 0, h))
    for i in range(4):
        bm.faces.new((vs[i], vs[(i + 1) % 4], tip))
    me = bpy.data.meshes.new("q_seed")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new("q_seed", me)
    bpy.context.scene.collection.objects.link(o)
    for pl in me.polygons:
        pl.use_smooth = True
    return o


def build_poppy_seeds(pb, gown, count=112, seed=3):
    surf = S.Surface(gown)
    rnd = random.Random(seed)
    seeds = []
    tries = 0
    while len(seeds) < count and tries < count * 8:
        tries += 1
        z = rnd.uniform(0.15, 0.73)
        a = rnd.uniform(-math.pi, math.pi)
        d = Vector((math.sin(a), math.cos(a), 0.0))   # a = 0 is the back (+Y)
        p = d * 0.5 + Vector((0, 0, z))
        if p.y < 0 and abs(d.x * gown_R(z)) < open_w(z) + 0.4 * lapel_r(z):
            continue                                   # seeds on the lapels too, not at the opening
        hit, n = surf.project(p, -d)
        if hit is None or n.dot(d) < 0.15:
            continue
        sd = _seed_mesh(0.0048, 0.0028, 0.0022)
        tang = Vector((0, 0, 1)).cross(n)
        if tang.length < 1e-4:
            tang = Vector((1, 0, 0))
        tang = Matrix.Rotation(rnd.uniform(0, math.pi), 3, n) @ tang.normalized()
        _place(sd, hit + n * 0.0012, tang, n)
        seeds.append(sd)
    pb.part(B.join(seeds, "q_poppy"), "poppy", "std", "body")


def build_trims(pb, gown, condiment):
    surf = S.Surface(gown)
    # down the dress front
    pts = PT.face_path(saus_r, _wave(0.0, 0.645, 0.0, 0.175, 0.022, 4.5), 0.004, samples=26)
    _trim(pb, pts, 0.0120, condiment, "q_zig_dress")
    # scallop across the dress hem
    pts = PT.face_path(saus_r, _wave(-0.126, 0.128, 0.126, 0.128, 0.011, 3.5), 0.004, samples=18)
    _trim(pb, pts, 0.0105, condiment, "q_zig_hem_front")
    # neckline piping
    neck = [(-0.070, 0.712), (-0.042, 0.694), (-0.017, 0.684), (0.0, 0.690), (0.017, 0.684), (0.042, 0.694),
            (0.070, 0.712)]
    pts = PT.face_path(saus_r, neck, 0.005, samples=12)
    _trim(pb, pts, 0.0125, condiment, "q_neckline")
    # down each lapel's face
    for s in (-1, 1):
        ctrl = []
        for (x, z) in _wave(0.0, 0.700, 0.0, 0.150, 0.013, 4.0):
            c, rr = lapel_center(s, z)
            ctrl.append((c.x + x, z))
        dense = S.catmull_rom([Vector((x, 0, z)) for (x, z) in ctrl], samples=20)
        pts = S.conform_path(surf, [(p.x, p.z) for p in dense], 0.004)
        _trim(pb, pts, 0.0110, condiment, "q_zig_lapel")
    # around the back of the hem
    xe = open_w(0.15) + 0.030                    # the hem wave runs on round the lapel ends to the opening
    a0 = math.pi - math.asin(min(0.99, xe / 0.29))
    pts = []
    n = 28
    for i in range(n + 1):
        a = -a0 + 2 * a0 * i / n
        z = 0.152 + 0.013 * math.sin(i * math.pi / 2.0)
        d = Vector((math.sin(a), math.cos(a), 0.0))
        hit, nn = surf.project(d * 0.5 + Vector((0, 0, z)), -d, 0.004)
        if hit is not None:
            pts.append(hit)
    _trim(pb, pts, 0.0110, condiment, "q_zig_hem_back")


# ----------------------------------------------------------------------------------------------
# face
# ----------------------------------------------------------------------------------------------

def build_face(pb, sausage):
    r = saus_r
    for name, sx in (("eye_L", 1), ("eye_R", -1)):
        p, nrm = PT.on_front(r, sx * EYE_X, EYE_Z, 0.0)
        # sunk about half a radius so only a thin rim of the lid stands proud of the face
        center = p - nrm * (EYE_R * EYE_SINK)
        yaw = math.degrees(math.atan2(nrm.x, -nrm.y))
        # the blink lid takes the face colour around the eye (the head's highlight gradient)
        lid_hex = _mix_hex(PP.SWATCHES[sausage][0], FACE_LIGHT[sausage], 0.45 * _face_weight(p, nrm))
        # a soft dusty-rose eyeshadow, so the lid reads as made-up lid rather than a skin-coloured cap
        lid_hex = _mix_hex(lid_hex, "#6A3438", 0.32)    # deep and a touch darker (the satin lid has no dark coat rim; not a pink cap)
        pb.socket(name, center, "body", yaw_deg=yaw, eye_radius=EYE_R, eye_style="lashlid", eye_lid=lid_hex,
                  lid_swatch="sausage_cut")
    # glam arched brows: thick at the inner end, a high peak two-thirds out, tapering to a fine tail
    for sx in (-1, 1):
        ctrl = [(sx * 0.026, 0.960), (sx * 0.054, 0.975), (sx * 0.080, 0.980), (sx * 0.102, 0.966)]
        pts = PT.face_path(r, ctrl, 0.0045, samples=9)
        bw = S.tube("q_brow", pts, 0.0105, segments=6, flatten=0.55, up_hint=(0, -1, 0), cap_rings=2,
                    radius_fn=lambda t: (0.75 + 0.25 * S.smoothstep(0.0, 0.25, t)) * (1.0 - 0.72 * S.smoothstep(0.45, 1.0, t)))
        pb.part(bw, "brow", "std", "body")
    # a soft button nose: a gaussian dome whose base runs tangent into the snout (no edge, no box), in the face
    # colour with a faint warm highlight on the tip
    p, nrm = PT.on_front(r, 0.0, 0.861, 0.0)
    rb, ht = 0.0165, 0.0060
    # profile from the flush rim (rho = rb, height ~0) up to the pole at the tip (rho = 0, height ht)
    prof = [(rb * (1 - i / 7), ht * math.exp(-3.2 * (1 - i / 7) ** 2)) for i in range(8)]
    nose = S.lathe("q_nose", prof, segments=14, cap_bottom=False, cap_top=False)
    for v in nose.data.vertices:
        v.co.x *= 1.22
        v.co.y *= 0.90
    nose.data.update()
    _place(nose, p - nrm * 0.0009, (1, 0, 0), nrm)
    _outward_faces(nose, lambda c, p=p, nrm=nrm: p - nrm * 0.05)
    hcol, lo, hi = head_color(sausage)

    def ncol(co, n, p=p, nrm=nrm):
        base = hcol(co, nrm)
        tip = math.exp(-((co - p).length / 0.008) ** 2)
        return tuple(min(1.0, base[c] * (1.0 + 0.06 * tip)) for c in range(3))
    pb.part(nose, "sausage_cut", "coat", "body", color=ncol)
    # red lips: cupid's-bow upper lip, full lower lip, corners lifted in a knowing smile
    upper = [(-0.035, 0.829), (-0.018, 0.831), (-0.006, 0.835), (0.0, 0.832), (0.006, 0.835), (0.018, 0.831),
             (0.035, 0.829)]
    pts = PT.face_path(r, upper, 0.0055, samples=14)
    lu = S.tube("q_lip_up", pts, 0.0100, segments=7, flatten=0.62, up_hint=(0, -1, 0), cap_rings=2,
                radius_fn=lambda t: 0.30 + 0.70 * math.sin(math.pi * t) ** 0.6)
    pb.part(lu, "lips", "coat", "body")
    lower = [(-0.032, 0.828), (-0.018, 0.816), (0.0, 0.812), (0.018, 0.816), (0.032, 0.828)]
    pts = PT.face_path(r, lower, 0.0065, samples=12)
    ll = S.tube("q_lip_lo", pts, 0.0130, segments=7, flatten=0.62, up_hint=(0, -1, 0), cap_rings=2,
                radius_fn=lambda t: 0.28 + 0.72 * math.sin(math.pi * t) ** 0.7)
    pb.part(ll, "lips", "coat", "body")
    p, _n = PT.on_front(r, 0.0, 0.824, 0.0)
    pb.socket("mouth", p, "body")
    # the blush is painted into the head colour (head_color / _blush_weight): a soft gradient, no disc edge


def build_earrings(pb):
    for bone, sx in (("earring_L", 1), ("earring_R", -1)):
        # the bone pivot stays frozen; the mesh sits on the (wider) earlobe just outside it
        d = Vector((EAR_PIVOT[0], EAR_PIVOT[1], 0.0)).normalized()
        rr = saus_r(EAR_PIVOT[2]) + 0.006
        stud = Vector((sx * d.x * rr, d.y * rr, EAR_PIVOT[2]))
        # one smooth gold teardrop hanging from a short curved hook through the lobe
        out = Vector((sx * d.x, d.y, 0.0)).normalized()
        hook_pts = [stud - out * 0.004 + Vector((0, 0, 0.004)), stud + out * 0.002 + Vector((0, 0, 0.006)),
                    stud + out * 0.006 + Vector((0, 0, 0.001)), stud + out * 0.006 + Vector((0, 0, -0.008)),
                    stud + out * 0.004 + Vector((0, 0, -0.014))]
        link = S.tube("q_link", S.catmull_rom(hook_pts, samples=2), 0.0024, segments=4, cap_rings=1)
        dc = stud + out * 0.004 + Vector((0, 0, -0.031))
        drop = S.ellipsoid("q_drop", (0.0120, 0.0100, 0.0190), center=dc, segments=8, rings=7)
        for v in drop.data.vertices:  # teardrop: taper the top smoothly into the hook
            h = (v.co.z - dc.z) / 0.0190
            if h > 0:
                k = 1.0 - 0.78 * h ** 1.3
                v.co.x = dc.x + (v.co.x - dc.x) * k
                v.co.y = dc.y + (v.co.y - dc.y) * k
                v.co.z = dc.z + (v.co.z - dc.z) * (1.0 + 0.25 * h)
        drop.data.update()
        st = None
        pb.part(B.join([drop, link], "q_earring"), "earring", "std", bone)


# ----------------------------------------------------------------------------------------------
# arms (akimbo) + bare hands on hips
# ----------------------------------------------------------------------------------------------

def build_hand(pb, name, center, out_dir, wrist_dir, sx, sausage, bone, size=1.25):
    """A chunky cartoon hand: rounded palm flat against the hip, fingers curling forward over it, thumb up
    behind the wrist."""
    k = size
    palm = S.ellipsoid(name + "_palm", (0.027 * k, 0.014 * k, 0.029 * k), segments=10, rings=7)
    parts = [palm]
    for i in range(4):
        x = (-0.0180 + 0.0120 * i) * k
        ln = (0.028 if i in (1, 2) else 0.023) * k
        if i == 3:
            ln = 0.019 * k
        parts.append(S.tube(name + "_f", [(x, -0.003 * k, -0.010 * k), (x * 1.02, -0.001 * k, -0.010 * k - ln * 0.55),
                                          (x * 1.05, 0.008 * k, -0.010 * k - ln)], 0.0074 * k, segments=5, cap_rings=2,
                            radius_fn=lambda t: 1.0 - 0.12 * t))
    parts.append(S.tube(name + "_th", [(0.018 * k, -0.005 * k, 0.004 * k), (0.027 * k, -0.004 * k, 0.016 * k),
                                       (0.029 * k, 0.003 * k, 0.027 * k)], 0.0080 * k, segments=6, cap_rings=2,
                        radius_fn=lambda t: 1.0 - 0.15 * t))
    hand = B.join(parts, name)
    if sx < 0:  # mirror so the thumb always points toward the body's centerline
        for v in hand.data.vertices:
            v.co.x = -v.co.x
        bm = bmesh.new()
        bm.from_mesh(hand.data)
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.to_mesh(hand.data)
        bm.free()
    # canonical: -Y = back of hand (out), +Z = toward the wrist
    w = Vector(wrist_dir).normalized()
    o = Vector(out_dir)
    o = (o - w * o.dot(w)).normalized()
    y = -o
    x = y.cross(w)
    m = Matrix((x, y, w)).transposed().to_4x4()
    m.translation = Vector(center)
    hand.data.transform(m)
    hand.data.update()
    pb.part(hand, sausage, "coat", bone, color=_skin((0.95, 0.93, 0.92)))
    return hand


def build_arms(pb, sausage):
    for bone, sx in (("arm_L", 1), ("arm_R", -1)):
        px, py, pz = ARM_PIVOT
        ctrl = [(sx * px, py, pz), (sx * 0.205, 0.010, 0.625), (sx * 0.282, 0.004, 0.560),
                (sx * 0.270, -0.040, 0.500), (sx * 0.218, -0.088, 0.460), (sx * 0.180, -0.114, 0.446)]
        pts = S.catmull_rom([Vector(p) for p in ctrl], samples=14)
        arm = S.tube("q_" + bone, pts, 0.0300, segments=10, cap_rings=2,
                     radius_fn=lambda t: 1.0 - 0.34 * S.smoothstep(0.0, 1.0, t))
        pb.part(arm, sausage, "coat", bone, color=_skin((0.93, 0.91, 0.9)))
        build_hand(pb, "q_hand", (sx * 0.160, -0.136, 0.430), (sx * 0.35, -0.94, 0.0), (sx * 0.80, 0.30, 0.52),
                   -sx, sausage, bone)


# ----------------------------------------------------------------------------------------------
# relish beehive + Chicago garnish
# ----------------------------------------------------------------------------------------------

def hairline(dy):
    """Bottom edge of the hive vs direction (dy = -1 front, 0 sides, +1 back)."""
    return 0.905 + 0.112 * S.smoothstep(0.15, 0.62, -dy) - 0.080 * S.smoothstep(0.10, 0.90, dy)


def front_limit(z):
    """Most-forward y the hive may reach at height z so the eyes stay visible from the opponent's seat
    (sight line from the lash tips, about (y -0.13, z 0.94), rising at 50 degrees, with a margin)."""
    return -0.126 - 0.66 * (z - 0.97)


def _limit_front(obj, keep=0.22):
    for v in obj.data.vertices:
        lim = front_limit(v.co.z)
        if v.co.y < lim and abs(v.co.x) < 0.15:
            v.co.y = lim - (lim - v.co.y) * keep
    obj.data.update()


def hive_ridge(co):
    """Groove depth 0..1: strands sweeping up and back on the bouffant, swirling round the dome."""
    phi = math.atan2(co.x, -co.y)
    lo = 1 - S.smoothstep(1.08, 1.13, co.z)
    up = S.smoothstep(1.10, 1.15, co.z)
    a = (0.5 + 0.5 * math.cos(10 * abs(phi) - 34 * co.z)) ** 4
    b = (0.5 + 0.5 * math.cos(8 * phi + 26 * co.z)) ** 4
    return a * lo + b * up


def _hive_dir(az_deg):
    a = math.radians(az_deg)
    return Vector((math.sin(a), -math.cos(a), 0.0))


def _snail(surf, az, z, r0, turns, tube_r, hand=1, phase=0.0, n=30, rise=1.1, name="q_curl", tilt=(0.0, 0.0)):
    """A fat rolled 'snail' curl lying on the hive surface: the coils touch and climb toward the centre, so after
    the voxel union it reads as a sculpted roll, not a tube stuck on. tilt = (dx, dz) shifts where it faces."""
    d = _hive_dir(az)
    c, nrm = surf.project(d * 0.7 + Vector((0, 0, z)), -d)
    if c is None:
        c, nrm = surf.nearest(d * 0.2 + Vector((0, 0, z)))
    nrm = (nrm + Vector((tilt[0] * d.y * -1, tilt[0] * d.x, tilt[1]))).normalized()
    t1 = Vector((0, 0, 1)).cross(nrm)
    t1 = t1.normalized() if t1.length > 1e-4 else Vector((1, 0, 0))
    t2 = nrm.cross(t1)
    pts = []
    n = 40
    for k in range(n + 1):
        s = k / n
        a = phase + hand * 2 * math.pi * turns * s
        rr = r0 * (1 - 0.86 * s)
        p = c + (t1 * math.cos(a) + t2 * math.sin(a)) * rr
        q, qn = surf.nearest(p)
        pts.append(q + qn * (tube_r * (0.05 + rise * S.smoothstep(0.0, 0.8, s))))
    tube = S.tube(name, pts, tube_r, segments=12, cap_rings=3,
                  radius_fn=lambda t: (0.45 + 0.55 * S.smoothstep(0.0, 0.18, t)) * (1.0 - 0.42 * t))
    # fill the eye of the curl with a rounded knob so it reads as one rolled lock, not a spiral with a hole
    kr = max(r0 * 0.36, tube_r * 0.9)
    knob = S.ellipsoid(name + "_eye", (kr, kr, kr * 0.75), segments=10, rings=6)
    _place(knob, c + nrm * (tube_r * 0.55), t1, nrm)
    # keep the curl's analytic spiral frame, so its grooves can be carved after the voxel union (_hive_grooves)
    _CURLS.append((c.copy(), t1.copy(), t2.copy(), nrm.copy(), r0, turns, hand, phase, tube_r))
    return B.join([tube, knob], name)


def _sweep(surf, pts_az_z, tube_r, lift=0.4, name="q_roll", samples=30, taper=(0.5, 0.5)):
    """A fat combed roll following the hive surface through (az, z) control points."""
    ctrl = []
    for az, z in pts_az_z:
        d = _hive_dir(az)
        c, _n = surf.project(d * 0.7 + Vector((0, 0, z)), -d)
        ctrl.append(c)
    pts, nrms = [], []
    for p in S.catmull_rom(ctrl, samples=samples):
        q, qn = surf.nearest(p)
        pts.append(q + qn * tube_r * lift)
        nrms.append(qn.copy())
    a, b = taper
    rfn = lambda t: (a + (1 - a) * S.smoothstep(0.0, 0.25, t)) * (b + (1 - b) * S.smoothstep(1.0, 0.75, t))
    _ROLLS.append((pts, nrms, [tube_r * rfn(i / (len(pts) - 1)) for i in range(len(pts))]))
    return S.tube(name, pts, tube_r, segments=10, cap_rings=3, radius_fn=rfn)


_CURLS = []   # (centre, t1, t2, normal, r0, turns, hand, phase, tube_r) per snail curl
_ROLLS = []   # (centreline points, surface normals, radii) per combed roll
GROOVE_D = 0.0050   # depth of the spiral gap groove between a curl's coils (and round its outline)
GROOVE_W = 0.0062   # its gaussian half-width (broad enough for the decimated hive to hold it without facets)
STRAND_D = 0.0      # narrow strand grooves broke into facets on the 5.4k-tri hive; off
STRAND_W = 0.0045


def _groove(co):
    """carved groove depth at co (pre-fit hive coordinates) and how much co lies on a curl or roll (0..1).
    Curls: a spiral gap groove between the coils (and round the outline), plus a strand groove splitting each coil
    along its crown. Rolls: three combed strand lines along the roll and a gap where it meets the mass."""
    g, cover = 0.0, 0.0
    for (c, t1, t2, nrm, r0, turns, hand, phase, tr) in _CURLS:
        o = co - c
        h = o.dot(nrm)
        if h < -0.03 or h > 0.09:
            continue
        u, v = o.dot(t1), o.dot(t2)
        rho = math.hypot(u, v)
        if rho > r0 + 1.4 * tr:
            continue
        span = 0.86 * r0
        pitch = span / turns
        w = (r0 - rho) / pitch - hand * (math.atan2(v, u) - phase) / (2 * math.pi)
        f = w - math.floor(w)                          # 0 on a coil's centre line, 0.5 in the gap between coils
        sp = (r0 - rho) / span                         # 0 at the outer coil, 1 at the eye of the curl
        fade = S.smoothstep(-0.62, -0.42, sp) * S.smoothstep(0.98, 0.78, sp) * S.smoothstep(-0.03, 0.0, h)
        gap = math.exp(-((abs(f - 0.5) * pitch) / GROOVE_W) ** 2)
        crown = math.exp(-((min(f, 1.0 - f) * pitch) / STRAND_W) ** 2) * S.smoothstep(-0.05, 0.15, sp)
        g = max(g, (GROOVE_D * gap + STRAND_D * crown) * fade)
        cover = max(cover, S.smoothstep(r0 + 1.4 * tr, r0 + 0.6 * tr, rho))
    kd = _ROLL_KD.get("kd")
    if kd is None and _ROLLS:
        flat = [(ri, i) for ri, (pts, _n, _r) in enumerate(_ROLLS) for i in range(len(pts))]
        kd = kdtree.KDTree(len(flat))
        for k, (ri, i) in enumerate(flat):
            kd.insert(_ROLLS[ri][0][i], k)
        kd.balance()
        _ROLL_KD["kd"], _ROLL_KD["flat"] = kd, flat
    if kd is not None:
        _p, k, _d = kd.find(co)
        ri, i = _ROLL_KD["flat"][k]
        pts, nrms, rads = _ROLLS[ri]
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        T = (b - a).normalized()
        o = co - pts[i]
        o -= T * o.dot(T)
        d, rr = o.length, rads[i]
        if d < 1.7 * rr and d > 1e-6:
            U = (nrms[i] - T * nrms[i].dot(T)).normalized()
            th = math.atan2(o.dot(T.cross(U)), o.dot(U))
            end = S.smoothstep(0.0, 0.12, i / (len(pts) - 1)) * S.smoothstep(1.0, 0.88, i / (len(pts) - 1))
            st = sum(math.exp(-(((th - tk) * rr) / STRAND_W) ** 2) for tk in (-0.85, 0.0, 0.85))
            gp = math.exp(-(((abs(th) - 1.75) * rr) / GROOVE_W) ** 2)
            g = max(g, (STRAND_D * min(1.0, st) + 0.7 * GROOVE_D * gp) * end)
            cover = max(cover, S.smoothstep(1.7 * rr, 1.1 * rr, d))
    return g, cover


_ROLL_KD = {}


def _hive_grooves(obj):
    """carve the curl and roll grooves (and the combed strands on the bare mass) into a dense hive mesh,
    after it was relaxed, so they stay crisp; the decimated hive gets its normals from this copy."""
    me = obj.data
    me.update()
    for v in me.vertices:
        g, cover = _groove(v.co)
        if g > 1e-5:
            v.co -= v.normal * g
    me.update()


# (az, z, r0, turns, tube_r, hand, phase): rolled curls all over the hive
SNAILS = [
    # temple curls framing the face
    (76, 1.000, 0.062, 1.6, 0.021, -1, 3.6), (-76, 1.000, 0.062, 1.6, 0.021, 1, -0.5),
    # sides and the back of the bouffant
    (118, 0.965, 0.074, 1.6, 0.023, -1, 2.0), (-118, 0.965, 0.074, 1.6, 0.023, 1, 1.1),
    (160, 0.920, 0.068, 1.6, 0.022, -1, 1.0), (-160, 0.920, 0.068, 1.6, 0.022, 1, 2.1),
    (150, 1.070, 0.064, 1.6, 0.021, 1, 0.8), (-150, 1.070, 0.064, 1.6, 0.021, -1, 2.3),
    (180, 0.985, 0.060, 1.6, 0.021, 1, 1.6),
    # the upper tier (the crown garnish stands on its front)
    (92, 1.165, 0.050, 1.5, 0.019, -1, 1.4), (-92, 1.165, 0.050, 1.5, 0.019, 1, 1.7),
    (148, 1.170, 0.052, 1.5, 0.019, 1, 0.6), (-148, 1.170, 0.052, 1.5, 0.019, -1, 2.5),
]


def build_hive(pb):
    _CURLS.clear()
    _ROLLS.clear()
    _ROLL_KD.clear()
    prof = [(0.0, 0.93)]
    z0, z1 = HIVE_KNOTS[0][0], HIVE_KNOTS[-1][0]
    for i in range(40):
        z = z0 + (z1 - z0) * (i / 39) ** 0.95
        prof.append((_curve(HIVE_KNOTS, z), z))
    prof[-1] = (0.0, z1)
    mass = S.lathe("q_hive", prof, segments=72, cap_bottom=False, cap_top=False)
    zk = 1.10
    for v in mass.data.vertices:
        rl = math.hypot(v.co.x, v.co.y)
        dy = v.co.y / rl if rl > 1e-6 else 0.0
        if v.co.z < zk:
            hl = hairline(dy)
            v.co.z = hl + (v.co.z - z0) * (zk - hl) / (zk - z0)
        if v.co.y > 0:
            v.co.y *= 1.20
            v.co.z -= 0.012 * (v.co.y / 0.24) * S.smoothstep(1.2, 0.95, v.co.z)
    mass.data.update()
    _limit_front(mass)
    surf = S.Surface(mass)
    # combed strands between the curls: narrow grooves, broad rounded ridges (displace after the Surface is taken
    # so the curls still sit on the smooth mass and bury their feet in the ridges)
    S.displace(mass, lambda co, n: n * (HIVE_INFLATE - HIVE_RIDGE * hive_ridge(co)))
    parts = [mass]
    # the forehead: curtain-bang rolls arching from a soft centre part down into the temple curls
    for sx in (-1, 1):
        parts.append(_sweep(surf, [(sx * 3, 1.122), (sx * 20, 1.106), (sx * 40, 1.074), (sx * 56, 1.040), (sx * 68, 1.015)],
                            0.031, lift=0.40, name="q_roll_lo", taper=(0.55, 0.6)))
        # a waved roll down each side of the dome, behind the garnish
        parts.append(_sweep(surf, [(sx * 40, 1.205), (sx * 62, 1.160), (sx * 85, 1.110), (sx * 118, 1.095)], 0.022,
                            name="q_roll_side", taper=(0.5, 0.5)))
    for (az, z, r0, turns, tr, hand, ph) in SNAILS:
        # fat, tightly packed locks: big enough that neighbours touch and the voxel union sculpts them together
        parts.append(_snail(surf, az, z, r0 * 1.16, turns * SNAIL_TURNS, tr * SNAIL_FAT, hand=hand, phase=ph))
    # a crowning swirl on top of the dome
    top_c = Vector((0, 0.045, 1.235))
    pts = []
    for k in range(25):
        s = k / 24
        a = 0.6 + 2 * math.pi * 1.4 * s
        rr = 0.060 * (1 - 0.85 * s)
        p = top_c + Vector((math.cos(a) * rr, math.sin(a) * rr, 0.10))
        q, qn = surf.project(p, Vector((0, 0, -1)))
        if q is not None:
            pts.append(q + qn * 0.017 * (0.05 + 0.8 * s))
    parts.append(S.tube("q_curl_top", pts, 0.0175, segments=8, cap_rings=2,
                        radius_fn=lambda t: (0.45 + 0.55 * S.smoothstep(0.0, 0.18, t)) * (1.0 - 0.42 * t)))
    hive = B.join(parts, "q_hive")
    # voxel union (fillets where curls meet the mass), as coarse as the curls allow so decimation has less to
    # remove (fewer slivers breaking the glossy highlights), then relax the result
    S.remesh(hive, HIVE_VOXEL, smooth_iter=HIVE_PRE_SMOOTH)
    _limit_front(hive, keep=0.4)
    cav = _cavity(hive)
    B.log(f"queen hive remesh tris {S.triangulate_count(hive)}")
    _hive_grooves(hive)        # spiral gap grooves, softened by the relax below so decimation can hold them
    _smooth(hive, 6, 0.6)      # relax away voxel-scale ripples first, so decimation keeps only real forms
    # keep the dense, relaxed surface: its normals are transferred onto the decimated hive at the end of build(),
    # so the glossy highlights follow the smooth sculpt instead of breaking on the decimated facets
    hi = hive.copy()
    hi.data = hive.data.copy()
    hi.name = "q_hive_hi"
    bpy.context.scene.collection.objects.link(hi)
    _smooth(hi, 20, 0.6)       # the in-engine env reflections show any voxel ripple left
    # the normal source gets the same soft spiral gap grooves after its long relax (which would melt them)
    _hive_grooves(hi)
    _smooth(hi, 9, 0.6)
    _HIVE_HI["obj"] = hi
    _decimate_to(hive, HIVE_TRIS)
    _beautify(hive)
    _smooth(hive, 3, 0.5)
    # relish greens: bright yellow-green ridges, deep grooves (cavity measured before decimation)
    hi = PP.ratio_hex("#A6D454", "queen_hive")
    main = PP.ratio_hex("#6EAE34", "queen_hive")
    groove = PP.ratio_hex("#2E6416", "queen_hive")

    def col(co, n):
        h = cav(co)
        r = S.smoothstep(-0.003, 0.005, h)                        # 0 in grooves and between curls, 1 on roll tops
        gv, _cv = _groove(co)
        r *= 1.0 - 0.80 * S.smoothstep(0.0008, 0.0040, gv)       # the carved grooves read as dark relish seams
        base = [B.lerp(groove[c], main[c], 0.40 + 0.60 * r) for c in range(3)]
        base = [B.lerp(base[c], hi[c], 0.75 * S.smoothstep(0.003, 0.010, h)) for c in range(3)]
        base = [B.lerp(base[c], groove[c], 0.30 * max(0.0, -n.z)) for c in range(3)]
        # a soft low-frequency tone drift instead of per-vertex flecks (those showed as bright triangles)
        k = 0.12 * noise.noise(co * 14.0 + Vector((2.0, 7.0, 1.0)))
        base = [B.lerp(base[c], hi[c], max(0.0, k)) if k > 0 else base[c] * (1 + k) for c in range(3)]
        return tuple(base)
    pb.part(hive, "queen_hive", "coat", "hive", color=col)
    return hive


def _tomato(name, rho, beta_deg, nu=10, nv=3):
    """Tomato wedge, canonical: core edge along X, skin arcing over +Z, cut faces toward -Y / +Y.
    Returns (skin, flesh)."""
    beta = math.radians(beta_deg)
    vmin, vmax = math.pi / 2 - beta, math.pi / 2 + beta
    bm = bmesh.new()
    p0 = bm.verts.new((rho, 0, 0))
    p1 = bm.verts.new((-rho, 0, 0))
    rows = []
    for i in range(1, nu):
        u = math.pi * i / nu
        x, s = rho * math.cos(u), rho * math.sin(u)
        rows.append([bm.verts.new((x, s * math.cos(vmin + (vmax - vmin) * j / nv), s * math.sin(vmin + (vmax - vmin) * j / nv)))
                     for j in range(nv + 1)])
    for j in range(nv):
        bm.faces.new((p0, rows[0][j], rows[0][j + 1]))
        bm.faces.new((p1, rows[-1][j + 1], rows[-1][j]))
    for a, b in zip(rows, rows[1:]):
        for j in range(nv):
            bm.faces.new((a[j], b[j], b[j + 1], a[j + 1]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    skin = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(skin)
    for p in me.polygons:
        p.use_smooth = True
    _outward_faces(skin, lambda c: Vector((c.x, 0, 0)))
    # flesh: the two cut faces, polar grids so the gel and seeds can be painted per vertex
    bm = bmesh.new()
    rings_f = (0.0, 0.30, 0.55, 0.78, 1.0)
    for side, v in ((-1, vmin), (1, vmax)):
        outward = Vector((0, -math.sin(v), math.cos(v))) * side
        grid = []
        ctr = bm.verts.new((0, 0, 0))
        for f in rings_f[1:]:
            grid.append([bm.verts.new((f * rho * math.cos(math.pi * i / nu), f * rho * math.sin(math.pi * i / nu) * math.cos(v),
                                       f * rho * math.sin(math.pi * i / nu) * math.sin(v))) for i in range(nu + 1)])
        faces = []
        for i in range(nu):
            faces.append(bm.faces.new((ctr, grid[0][i], grid[0][i + 1])))
        for a, b in zip(grid, grid[1:]):
            for i in range(nu):
                faces.append(bm.faces.new((a[i], b[i], b[i + 1], a[i + 1])))
        bm.normal_update()
        flip = [fc for fc in faces if fc.normal.dot(outward) < 0]
        if flip:
            bmesh.ops.reverse_faces(bm, faces=flip)
    me = bpy.data.meshes.new(name + "_in")
    bm.to_mesh(me)
    bm.free()
    flesh = bpy.data.objects.new(name + "_in", me)
    bpy.context.scene.collection.objects.link(flesh)
    for p in me.polygons:
        p.use_smooth = False
    return skin, flesh


def place_garnish(pb, hive, g=1.0):
    surf = S.Surface(hive)
    wall = PP.ratio_hex("#D8301E", "queen_tomato_in")
    gel = PP.ratio_hex("#F48660", "queen_tomato_in")
    core = PP.ratio_hex("#F6C29A", "queen_tomato_in")
    seedc = PP.ratio_hex("#FBE7A6", "queen_tomato_in")
    pk_skin = PP.ratio_hex("#5A9A32", "queen_pickle_in")     # lighter dill green
    pk_seed = PP.ratio_hex("#A9C460", "queen_pickle_in")
    Z = Vector((0, 0, 1))

    def anchor(az_deg, z, depth):
        """z < 0 means: on the crown of the upper tier, at -z times the dome radius, dropped from above."""
        a = math.radians(az_deg)
        d = Vector((math.sin(a), -math.cos(a), 0.0))
        if z < 0:
            hit, n = surf.project(d * (-z) * 0.135 + Vector((0, 0, 1.6)), Vector((0, 0, -1)))
            t = Vector((math.cos(a), math.sin(a), 0.0))
            return hit - Vector((0, 0, depth)), d, t
        hit, n = surf.project(d * 0.6 + Vector((0, 0, z)), -d)
        t = Vector((math.cos(a), math.sin(a), 0.0))
        return hit - d * depth, d, t

    def tomato(az, z, rho, depth=0.0, elev=0.0, side=False, roll=0.0, lean=0.0, beta=28):
        p, d, t = anchor(az, z, depth)
        skin, flesh = _tomato("q_tomato", rho, beta, nu=12, nv=4)
        if side:    # sticking out sideways from the hive's widest point, cut face to the front, tipped up by elev
            o = Vector((math.copysign(math.cos(math.radians(15)), az), -math.sin(math.radians(15)), 0.0))
            e = math.radians(elev)
            x_ax, z_ax = o * math.cos(e) + Z * math.sin(e), Z * math.cos(e) - o * math.sin(e)
        else:       # standing up in the tangent plane, a cut face toward the viewer, tipped outward by roll/lean
            z_ax = Matrix.Rotation(math.radians(-math.copysign(roll, az) if az else 0.0), 3, d) @ Z
            x_ax, z_ax = t, Matrix.Rotation(math.radians(lean), 3, t) @ z_ax
        for o in (skin, flesh):
            _place(o, p, x_ax, z_ax)
        mi = _basis(x_ax, z_ax).inverted()
        pb.part(skin, "tomato", "coat", "hive")

        def fcol(co, nn, p=p, mi=mi):
            c = mi @ (co - p)
            f = c.length / rho
            u = math.atan2(math.hypot(c.y, c.z), c.x)  # 0..pi along the arc
            septa = abs(math.sin(3 * u))  # three locules
            # red skin rim + flesh wall, three jelly pockets between the septa, seeds in the jelly, pale core
            g = S.smoothstep(0.80, 0.68, f) * S.smoothstep(0.24, 0.36, f) * S.smoothstep(0.25, 0.60, septa)
            seed = S.smoothstep(0.08, 0.0, abs(f - 0.53)) * S.smoothstep(0.70, 0.92, septa)
            base = [B.lerp(wall[k], gel[k], g) for k in range(3)]
            base = [B.lerp(base[k], core[k], S.smoothstep(0.30, 0.12, f)) for k in range(3)]
            return tuple(B.lerp(base[k], seedc[k], 0.9 * seed) for k in range(3))
        pb.part(flesh, "queen_tomato_in", "coat", "hive", color=fcol)

    def pickle(az, z, lean_side, lean_back=6.0, depth=0.012, length=0.15, twist=0.0):
        p, d, t = anchor(az, z, depth)
        t = Matrix.Rotation(math.radians(twist), 3, Z) @ t
        d = Matrix.Rotation(math.radians(twist), 3, Z) @ d
        pk = S.ellipsoid("q_pickle", (0.028, 0.021, length / 2), center=(0, 0, length / 2), segments=10, rings=8)
        for v in pk.data.vertices:
            if v.co.y < -0.007:      # a wider pale cut face, so it reads as a spear
                v.co.y = -0.007 + (v.co.y + 0.007) * 0.15
        pk.data.update()
        S.noise_displace(pk, 0.0010, 60.0, seed=int(abs(az)) % 7)
        up = Matrix.Rotation(math.radians(-lean_back), 3, t) @ Z   # negative lean_back leans outward
        up = Matrix.Rotation(math.radians(lean_side), 3, d) @ up
        _place(pk, p, t, up)
        mloc = _basis(t, up)
        mi = mloc.inverted()
        yv = mloc @ Vector((0, -1, 0))

        def pcol(co, nn, yv=yv, p=p, mi=mi):
            c = mi @ (co - p)
            flat = S.smoothstep(0.55, 0.85, nn.dot(yv))
            seeds = S.smoothstep(0.007, 0.0, abs(c.x)) * (0.5 + 0.5 * math.sin(c.z * 200.0))
            flesh = [B.lerp(1.0, pk_seed[k], 0.8 * seeds) for k in range(3)]
            return tuple(B.lerp(pk_skin[k], flesh[k], flat) for k in range(3))
        pb.part(pk, "queen_pickle_in", "coat", "hive", color=pcol)

    def pepper(az, z, elev, curl, depth=0.010, length=0.095, r=0.0185):
        p, d, t = anchor(az, z, depth)
        pts = []
        for i in range(10):
            s = i / 9
            pts.append(Vector((length * s, curl * math.sin(math.pi * s) * 0.5, -curl * s * s)))
        # a plump pod with a rounded shoulder at the stem and a long taper to a pointed tip
        pep = S.tube("q_pepper", pts, r, segments=7, cap_rings=2,
                     radius_fn=lambda u: (0.62 + 0.38 * S.smoothstep(0.0, 0.22, u)) * (1.0 - 0.78 * S.smoothstep(0.40, 1.0, u) ** 1.3))
        stem = S.tube("q_pstem", [(0.002, 0, 0.0), (-0.010, 0, 0.005), (-0.015, 0, 0.012)], 0.0036, segments=5, cap_rings=1)
        e = math.radians(elev)
        x_ax, z_ax = d * math.cos(e) + Z * math.sin(e), Z * math.cos(e) - d * math.sin(e)
        _place(pep, p, x_ax, z_ax)
        _place(stem, p, x_ax, z_ax)
        pb.part(pep, "sport_pepper", "coat", "hive", color=lambda co, nn: (1.0, 1.0, 0.92))
        pb.part(stem, "pickle", "std", "hive")

    # the garnish crown sits in the band between the forehead rolls and the upper dome:
    # a centre tomato wedge standing up, pickle spears in a V, sport peppers, tomato wedges fanning at the sides
    # an upright tiara on the front of the upper tier: three tomato wedges, two pickle spears between them,
    # sport pepper pods curving out at the ends and one at the back
    # the flat front cut face of each wedge faces the viewer (lean about -50 for the narrower 56-degree wedge)
    # set into the front of the upper tier rather than stacked on top of it, so the tier
    # itself can stand tall: anchors are horizontal projections onto the tier front (z > 0)
    tomato(0, 1.160, 0.088 * g, depth=-0.014, lean=-40)
    tomato(-60, 1.150, 0.078 * g, depth=-0.012, roll=30, lean=-38)
    tomato(60, 1.150, 0.078 * g, depth=-0.012, roll=30, lean=-38)
    # tipped back 12 degrees so the pale cut faces also show from above (the seat)
    pickle(-31, 1.195, 10, lean_back=12.0, depth=0.016, length=0.128 * g, twist=-12)
    pickle(31, 1.195, -10, lean_back=12.0, depth=0.016, length=0.128 * g, twist=12)
    # the sport peppers tuck in low between the tomatoes and pickles, pointing out of the tiara front (elev 36) rather than
    # standing out of the sides as horns; no pepper at the back (only curls show there)
    pepper(-48, 1.118, 36, 0.030 * g, depth=0.018, length=0.092 * g, r=0.022 * g)
    pepper(48, 1.118, 36, 0.030 * g, depth=0.018, length=0.092 * g, r=0.022 * g)


_HIVE_HI = {"obj": None}
HIVE_TRIS = 5450        # fits the Queen's 16.8k budget (tools/glb-check.mjs)
HIVE_RIDGE = 0.003      # combed-groove depth on the mass
SNAIL_FAT = 1.38        # curl tube radius factor
SNAIL_TURNS = 0.85      # curl turns factor
HIVE_VOXEL = 0.006
HIVE_PRE_SMOOTH = 12    # relax voxel ripples before decimation
HIVE_INFLATE = 0.006    # push the mass out after the curls are placed on it: buries their feet, fills the pits


def _beautify(obj):
    """Edge-flip the decimated triangles toward even shapes (fewer slivers breaking the glossy highlight)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.beautify_fill(bm, faces=bm.faces, edges=bm.edges, use_restrict_tag=False, method="AREA")
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def _transfer_normals(obj, src, keep=0.25):
    """Per-vertex custom normals taken from a dense smoothed copy (average of its nearest vertex normals, blended
    `keep` toward obj's own), then delete the copy. One normal per vertex, so no per-corner splits (facets)."""
    sm = src.data
    kd = kdtree.KDTree(len(sm.vertices))
    for i, v in enumerate(sm.vertices):
        kd.insert(v.co, i)
    kd.balance()
    me = obj.data
    out = []
    for v in me.vertices:
        acc = Vector((0, 0, 0))
        for (_co, i, d) in kd.find_n(v.co, 8):
            acc += sm.vertices[i].normal / (d + 1e-4)
        n = acc.normalized() if acc.length > 1e-9 else v.normal.copy()
        n = (n * (1 - keep) + v.normal * keep).normalized()
        out.append(n)
    for p in me.polygons:
        p.use_smooth = True
    me.normals_split_custom_set_from_vertices(out)
    me.update()
    bpy.data.objects.remove(src, do_unlink=True)


def _transfer_hive_normals(hive):
    """Custom split normals from the dense hive onto the decimated one, then drop the dense copy."""
    hi = _HIVE_HI["obj"]
    if hi is None:
        return
    _transfer_normals(hive, hi, keep=0.2)
    _HIVE_HI["obj"] = None


def _scale_hive(hive, k):
    """Squash the hive mass in z about its pivot before the garnish is dropped onto it, so the garnish keeps
    its proportions (only the residual fit below scales it, by a few percent)."""
    pz = HIVE_PIVOT[2]
    for o in (hive, _HIVE_HI["obj"]):
        if o is None:
            continue
        for v in o.data.vertices:
            v.co.z = pz + (v.co.z - pz) * k
        o.data.update()


def _fit_hive_height(pb, n0):
    """Scale the hive group (about its pivot height) so the tallest point of the piece is exactly H."""
    objs = pb.parts[n0:]
    top = max(max(v.co.z for v in o.data.vertices) for o in objs)
    dome = max(v.co.z for v in objs[0].data.vertices)
    k = (H - HIVE_PIVOT[2]) / (top - HIVE_PIVOT[2])
    for o in objs + ([_HIVE_HI["obj"]] if _HIVE_HI["obj"] is not None else []):
        for v in o.data.vertices:
            v.co.z = HIVE_PIVOT[2] + (v.co.z - HIVE_PIVOT[2]) * k
        o.data.update()
    B.log(f"queen hive: top {top:.4f} (dome {dome:.4f}) -> {H:.3f} (residual z scale {k:.4f})")


# ----------------------------------------------------------------------------------------------

def build(team):
    pb = PieceBuilder("Q", team, body_pivot=(0, 0, PED_H))
    sausage = pb.team_sw["sausage"]
    _SKIN["hex"], _SKIN["tint"] = None, (1.0, 1.0, 1.0)
    pb.joint("hive", HIVE_PIVOT)
    pb.joint("arm_L", ARM_PIVOT)
    pb.joint("arm_R", (-ARM_PIVOT[0], ARM_PIVOT[1], ARM_PIVOT[2]))
    pb.joint("earring_L", EAR_PIVOT)
    pb.joint("earring_R", (-EAR_PIVOT[0], EAR_PIVOT[1], EAR_PIVOT[2]))
    build_pedestal(pb)
    build_sausage(pb, sausage)
    gown = build_gown(pb)
    build_poppy_seeds(pb, gown)
    build_trims(pb, gown, pb.team_sw["condiment"])
    build_face(pb, sausage)
    build_earrings(pb)
    build_arms(pb, sausage)
    n0 = len(pb.parts)
    hive = build_hive(pb)
    _scale_hive(hive, HIVE_K)
    place_garnish(pb, hive, GARNISH_G)
    _fit_hive_height(pb, n0)
    _transfer_hive_normals(hive)
    if os.environ.get("QUEEN_DEBUG"):
        tally = {}
        for o in pb.parts:
            k = o.name.split(".")[0]
            tally[k] = tally.get(k, 0) + S.triangulate_count(o)
        B.log("queen tris by part:", ", ".join(f"{k}={v}" for k, v in sorted(tally.items(), key=lambda kv: -kv[1])))
    pb.socket("top", (0, -0.03, H), "hive")
    pb.socket("chest", (0, -saus_r(0.58) - 0.01, 0.58), "body")
    return pb.finish(ao_distance=0.10)
