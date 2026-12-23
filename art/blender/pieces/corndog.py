"""Corn Dog (Corn Dog Mode easter egg; designed to sit with the Pawn and King).

A golden, lumpy battered corn dog on a chunky wooden stick that is planted in a two-tier pedestal
(team base on top, team band below). Toasted gradient with darker patches and speckles, a happy face
(round eyes, rosy cheeks, open grin) and a team-condiment zigzag drizzle looping around the crown of
the batter like a hairdo, so team color reads from the top-down game camera.
Corn Dog Mode swaps every piece for this model and scales it per type (about x0.76 for the Pawn up to
x1.5 for the King); the runtime sticks a chess-glyph disc on socket_badge, on the clean lower front of
the batter. Height 0.95 (art/piece-metrics.json).
"""
from __future__ import annotations

import math

import bmesh
import bpy
from mathutils import Vector, noise

import bclib as B
import piece_palette as PP
import shapes as S
from piece import PieceBuilder

H = 0.95
PED_H = 0.090
DOG_Z0, DOG_Z1 = 0.232, H
EYE_Z, EYE_X, EYE_R = 0.664, 0.060, 0.040
MOUTH_Z = 0.590
BADGE_Z, BADGE_R = 0.410, 0.075

# (r, z) control points of the batter profile, bottom to top
_DOG_CTRL = [
    (0.030, 0.236), (0.078, 0.250), (0.114, 0.276), (0.136, 0.313), (0.147, 0.365), (0.151, 0.445),
    (0.150, 0.545), (0.147, 0.645), (0.143, 0.735), (0.133, 0.815), (0.112, 0.874), (0.079, 0.917),
    (0.040, 0.942),
]


def _dense():
    pts = S.catmull_rom([Vector((r, 0.0, z)) for (r, z) in _DOG_CTRL], samples=200)
    return [(p.x, p.z) for p in pts]


_PROF = _dense()


def _resample(n, bend=0.03):
    P = [Vector(p) for p in _PROF]
    acc = [0.0]
    for i in range(1, len(P)):
        d = P[i] - P[i - 1]
        ang = 0.0
        if i > 1:
            d0 = P[i - 1] - P[i - 2]
            if d0.length > 1e-9 and d.length > 1e-9:
                ang = d0.angle(d)
        acc.append(acc[-1] + d.length + bend * ang)
    out, j = [], 0
    for k in range(n):
        t = acc[-1] * k / (n - 1)
        while j < len(acc) - 2 and acc[j + 1] < t:
            j += 1
        f = (t - acc[j]) / max(1e-9, acc[j + 1] - acc[j])
        p = P[j].lerp(P[j + 1], min(1.0, f))
        out.append((p.x, p.y))
    return out


# ----------------------------------------------------------------------------------------------
# Private helpers (decal plates projected onto the batter)
# ----------------------------------------------------------------------------------------------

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


def _densify(pts, step):
    out = []
    for i in range(len(pts)):
        a, b = Vector(pts[i]), Vector(pts[(i + 1) % len(pts)])
        n = max(1, int((b - a).length / step))
        for k in range(n):
            p = a.lerp(b, k / n)
            out.append((p.x, p.y))
    return out


def _inside(p, poly):
    c = False
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        if (a.y > p.y) != (b.y > p.y):
            if p.x < a.x + (p.y - a.y) * (b.x - a.x) / (b.y - a.y):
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


def slab(name, outline, proj, lift, thick, bev=0.004, step=0.010, sink=0.004, edge=0.35):
    """Pillow-edged plate from a front-view outline [(x, z)...]; proj(x, z, offset) -> surface point."""
    from mathutils import geometry
    pts = [Vector(p) for p in _densify(outline, step * 0.6)]
    if sum(a.x * b.y - b.x * a.y for a, b in zip(pts, pts[1:] + pts[:1])) < 0:
        pts.reverse()
    n = len(pts)
    extra = []
    for k in (0.45, 1.0):
        for i in range(n):
            t = (pts[(i + 1) % n] - pts[i - 1]).normalized()
            q = pts[i] + Vector((-t.y, t.x)) * bev * k
            if _inside(q, pts) and _dist_poly(q, pts) > 0.3 * bev * k:
                extra.append(q)
    xs, zs = [p.x for p in pts], [p.y for p in pts]
    gz, row = min(zs) + step * 0.5, 0
    while gz < max(zs):
        gx = min(xs) + step * (0.5 + 0.5 * (row % 2))
        while gx < max(xs):
            q = Vector((gx, gz))
            if _inside(q, pts) and _dist_poly(q, pts) > bev * 1.3:
                extra.append(q)
            gx += step
        gz += step * 0.87
        row += 1
    ov, _oe, of, *_ = geometry.delaunay_2d_cdt(pts + extra, [(i, (i + 1) % n) for i in range(n)], [list(range(n))], 1,
                                               1e-7)

    def depth(q):
        u = min(1.0, _dist_poly(q, pts) / bev)
        return thick * (edge + (1.0 - edge) * math.sqrt(max(0.0, 1.0 - (1.0 - u) ** 2)))
    bm = bmesh.new()
    bv = [bm.verts.new((q.x, -depth(q), q.y)) for q in ov]
    for f in of:
        try:
            bm.faces.new([bv[i] for i in f])
        except ValueError:
            pass
    bm.edges.ensure_lookup_table()
    ret = bmesh.ops.extrude_edge_only(bm, edges=[e for e in bm.edges if e.is_boundary])
    for g in ret["geom"]:
        if isinstance(g, bmesh.types.BMVert):
            g.co.y = sink
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.normal_update()
    front = [f for f in bm.faces if all(v.co.y < -thick * 0.9 for v in f.verts)]
    if front and sum(f.normal.y for f in front) > 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    for v in bm.verts:
        v.co = proj(v.co.x, v.co.z, lift - v.co.y)
    return _link_bm(name, bm)


def _lin_to_hex(rgb):
    def enc(c):
        c = max(0.0, min(1.0, c))
        return 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055
    return "#" + "".join(f"{round(enc(c) * 255):02X}" for c in rgb)


# ----------------------------------------------------------------------------------------------
# Parts
# ----------------------------------------------------------------------------------------------

def build_pedestal(pb):
    rb = pb.metrics["baseRadius"]
    prof = [(0.0, 0.0), (rb - 0.014, 0.0), (rb - 0.003, 0.004), (rb, 0.015), (rb, 0.031),
            (rb - 0.005, 0.042), (rb - 0.014, 0.048), (0.0, 0.048)]
    band = S.lathe("c_band", prof, segments=36, cap_bottom=False, cap_top=False)
    pb.part(band, pb.team_sw["band"], "std", "root",
            color=lambda co, n: (0.82, 0.82, 0.82) if co.z < 0.004 else (1, 1, 1))
    rt = rb - 0.016
    prof = [(0.0, 0.044), (rt - 0.006, 0.044), (rt, 0.051), (rt, PED_H - 0.012), (rt - 0.005, PED_H - 0.003),
            (rt - 0.016, PED_H), (0.075, PED_H), (0.060, PED_H + 0.006), (0.046, PED_H + 0.016),
            (0.034, PED_H + 0.022), (0.0, PED_H + 0.024)]
    top = S.lathe("c_ped", prof, segments=36, cap_bottom=False, cap_top=False)
    pb.part(top, pb.team_sw["base"], "std", "root")


def build_stick(pb):
    pts = [(0.0, 0.0, PED_H - 0.01), (0.0, 0.0, 0.20), (0.0, 0.0, 0.34)]
    stick = S.tube("c_stick", pts, 0.028, segments=12, cap_rings=2)
    dark = PP.ratio_hex("#B88A55", "wood")

    def col(co, n):
        g = 0.5 + 0.5 * math.sin(co.z * 160.0 + 3.0 * noise.noise(co * 40.0))  # faint grain
        return tuple(B.lerp(1.0, dark[c], 0.25 * g) for c in range(3))
    pb.part(stick, "wood", "std", "body", color=col)


def _face_mask(co):
    """Weight of the batter lumps: calmer on the face and the badge area so features sit clean."""
    r = math.hypot(co.x, co.y) or 1.0
    front = S.smoothstep(0.35, 0.8, -co.y / r)
    face = S.smoothstep(0.53, 0.58, co.z) * (1.0 - S.smoothstep(0.72, 0.76, co.z))
    badge = S.smoothstep(0.31, 0.34, co.z) * (1.0 - S.smoothstep(0.49, 0.53, co.z))
    return 1.0 - front * max(0.8 * face, 0.7 * badge)


def _batter_color():
    toast = PP.ratio_hex("#A5581C", "corn_batter")
    deep = PP.ratio_hex("#7E3E12", "corn_batter")

    def col(co, n):
        r = math.hypot(co.x, co.y) or 1.0
        calm = 1.0 - 0.45 * (1.0 - _face_mask(co))
        patch = S.smoothstep(0.0, 0.35, noise.noise(co * 7.0 + Vector((3.1, 0.7, 1.9))))
        fine = S.smoothstep(-0.3, 0.6, noise.noise(co * 16.0 + Vector((1.3, 5.1, 0.2))))
        f = (0.50 * patch + 0.22 * fine) * calm
        f += 0.45 * max(0.0, n.z) * S.smoothstep(0.72, 0.92, co.z)        # toasted crown
        f += 0.30 * (1.0 - S.smoothstep(DOG_Z0 + 0.01, DOG_Z0 + 0.09, co.z))  # toasted bottom
        f += 0.10 * S.smoothstep(0.2, 1.0, co.y / r)                       # a bit darker at the back
        f = max(0.0, min(1.0, f))
        base = [B.lerp(1.0, toast[c], f) for c in range(3)]
        sp = S.smoothstep(0.50, 0.62, noise.noise(co * 70.0)) * 0.55 * calm  # corn speckles
        return tuple(B.lerp(base[c], deep[c], sp) for c in range(3))
    return col


def build_batter(pb):
    prof = [(0.0, DOG_Z0)] + _resample(34)[:] + [(0.0, DOG_Z1)]
    dog = S.lathe("c_batter", prof, segments=36, cap_bottom=False, cap_top=False)
    S.noise_displace(dog, 0.0075, 7.0, seed=31, octaves=2, mask=_face_mask)
    S.noise_displace(dog, 0.0025, 24.0, seed=32, octaves=2, mask=_face_mask)
    col = _batter_color()
    pb.part(dog, "corn_batter", "std", "body", color=col)
    return dog, col


def build_drizzle(pb, surf):
    """A team-condiment zigzag looping around the crown of the batter."""
    zigs, z_hi, z_lo = 7, 0.876, 0.778
    ctrl = []
    for i in range(zigs * 2):
        phi = -math.pi / 2 + math.pi * i / zigs
        z = z_hi if i % 2 == 0 else z_lo
        ctrl.append(Vector((math.cos(phi), math.sin(phi), z)))
    dense = S.catmull_rom(ctrl, samples=98, closed=True)
    pts = []
    for p in dense:
        d = Vector((p.x, p.y, 0.0)).normalized()
        hit, _n = surf.project((0.0, 0.0, p.z), -d, 0.006)
        pts.append(hit)
    tube = S.tube("c_drizzle", pts, 0.0125, segments=7, closed=True,
                  radius_fn=lambda t: 1.0 + 0.14 * math.sin(t * math.tau * 9.0 + 1.0))
    pb.part(tube, pb.team_sw["condiment"], "coat", "body")
    # a single drip hanging off the back
    p0, _n = surf.project((0.0, 0.0, z_lo + 0.005), Vector((-0.30, -1.0, 0.0)), 0.004)
    drip = S.ellipsoid("c_drip", (0.016, 0.012, 0.032), center=p0 - Vector((0, 0, 0.022)), segments=10, rings=7)
    pb.part(drip, pb.team_sw["condiment"], "coat", "body")


def build_face(pb, surf, col):
    def proj(x, z, off):
        p, _n = surf.onto_front(x, z, off)
        return p
    # open grin: dark mouth, upper teeth, tongue
    W, D = 0.052, 0.044
    top = lambda x: MOUTH_Z + 0.010 * (x / W) ** 2 - 0.002  # noqa: E731
    pts = []
    for i in range(21):
        a = math.pi * i / 20
        x = -W * math.cos(a)
        pts.append((x, top(x) - D * math.sin(a) ** 1.15 * (1 - 0.15 * (x / W) ** 2)))
    for i in range(1, 12):
        pts.append((W * (1 - 2 * i / 12), top(W * (1 - 2 * i / 12))))
    pb.part(slab("c_mouth", pts, proj, 0.0010, 0.0030, bev=0.003), "mouth", "coat", "body")
    tw = W * 0.76
    tpts = [(-tw + 2 * tw * i / 12, top(-tw + 2 * tw * i / 12) - 0.004 - 0.012 * (1 - ((-tw + 2 * tw * i / 12) / tw) ** 2) ** 0.5)
            for i in range(13)]
    tpts += [(-tw + 2 * tw * i / 12, top(-tw + 2 * tw * i / 12) - 0.002) for i in range(11, 0, -1)]
    pb.part(slab("c_teeth", tpts, proj, 0.0030, 0.0030, bev=0.0025), "tooth", "coat", "body")
    tr = 0.025
    gpts = [(tr * math.cos(math.pi * i / 16), MOUTH_Z - 0.034 + 0.014 * math.sin(math.pi * i / 16)) for i in range(17)]
    gpts += [(tr * math.cos(math.pi + math.pi * i / 10), MOUTH_Z - 0.034 + 0.004 * math.sin(math.pi + math.pi * i / 10))
             for i in range(1, 10)]
    pb.part(slab("c_tongue", gpts, proj, 0.0028, 0.0028, bev=0.003), "tongue", "coat", "body")
    # rosy cheeks
    for sx in (-1, 1):
        cx, cz = sx * 0.094, 0.612
        cpts = [(cx + 0.022 * math.cos(math.tau * i / 18), cz + 0.016 * math.sin(math.tau * i / 18)) for i in range(18)]
        pb.part(slab("c_cheek", cpts, proj, 0.0006, 0.0016, bev=0.005, step=0.012), "blush", "coat", "body",
                color=(1.0, 0.92, 0.9))
    # round eyes; the blink lid matches the batter color around the eyes
    for name, sx in (("eye_L", 1), ("eye_R", -1)):
        p, nrm = surf.onto_front(sx * EYE_X, EYE_Z, 0.0)
        lid_hex = _lin_to_hex([PP.linear("corn_batter")[c] * col(p, nrm)[c] for c in range(3)])
        center = p - nrm * (EYE_R * 0.30)
        yaw = math.degrees(math.atan2(nrm.x, -nrm.y))
        pb.socket(name, center, "body", yaw_deg=yaw, eye_radius=EYE_R, eye_style="round", eye_lid=lid_hex,
                  lid_swatch="corn_batter")
    pb.socket("mouth", surf.onto_front(0.0, MOUTH_Z - 0.015, 0.0)[0], "body")
    pb.socket("chest", surf.onto_front(0.0, 0.50, 0.01)[0], "body")
    # badge: the runtime glyph disc sits on the calm lower front of the batter, facing -Y
    p, _n = surf.onto_front(0.0, BADGE_Z, 0.004)
    pb.socket("badge", p, "body", badge_radius=BADGE_R)


def build(team):
    pb = PieceBuilder("C", team, body_pivot=(0, 0, PED_H))
    build_pedestal(pb)
    build_stick(pb)
    dog, col = build_batter(pb)
    surf = S.Surface(dog)
    build_drizzle(pb, surf)
    build_face(pb, surf, col)
    pb.socket("top", (0.0, 0.0, H), "body")
    return pb.finish(ao_distance=0.10)
