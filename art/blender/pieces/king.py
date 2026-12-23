"""King: King Frank the Foot-Long.

A chunky grilled frank standing in a thick split bun that wraps around his back, with an onion-ring crown
worn low on his head. The face is sculpted into the frank (bulbous nose, brow ridge, cheeks, eye
sockets, chin): stern half-lidded eyes, angry brows, a plump handlebar mustache in the team condiment with
spiral curls, and a small smirk. Rubber-hose arms come out through the sides of the bun into white cartoon
gloves; the right hand holds an olive-on-a-toothpick scepter. A turned chess pedestal in the team base color
with team bands. Team cues: both teams share the grill slashes and the front zigzag; the
zigzag, mustache and bands take the team condiment colour. Height 1.42.
"""
from __future__ import annotations

import math

import bpy
from mathutils import Quaternion, Vector, noise

import bclib as B
import parts as PT
import piece_palette as PP
import shapes as S
from piece import PieceBuilder

PP.register({
    "king_bun": ("#F0D49E", 0.58, 0.0, None),   # baked bun: a soft, broken sheen on the crust, not a plastic gloss
    "king_onion": ("#E2A447", 0.42, 0.0, None),  # fried batter: the onion swatch with a crisp oily sheen
    "king_ketchup": ("#B8141C", 0.16, 0.0, None),  # deep glossy tomato red for the Ketchup King's mustache
})

H = 1.42
PED_H = 0.274                      # body pivot height (runtime contract) and pedestal top
FRANK_Z0, FRANK_Z1 = 0.240, 1.290
EYE_Z, EYE_X, EYE_R = 1.034, 0.073, 0.045
BUN_GROOVE_R = 0.194
GROOVE_MB = 0.28                   # metaball radius of the negative groove capsule (gives r ~0.195)
BUN_TRIS = 1880


# ----------------------------------------------------------------------------------------------
# Frank: a lathe with denser rings/segments on the face, sculpted by a displacement field
# ----------------------------------------------------------------------------------------------

def frank_radius(z):
    t = (z - FRANK_Z0) / (FRANK_Z1 - FRANK_Z0)
    base = 0.177 + 0.010 * S.smoothstep(0.0, 0.45, t)
    cap_h, foot_h, p = 0.170, 0.070, 2.3
    zc = FRANK_Z1 - cap_h
    if z > zc:
        d = min(1.0, (z - zc) / cap_h)
        return base * max(0.0, 1.0 - d ** p) ** (1.0 / p)
    zf = FRANK_Z0 + foot_h
    if z < zf:
        d = min(1.0, (zf - z) / foot_h)
        return base * max(0.0, 1.0 - d ** p) ** (1.0 / p)
    return base


def _g(q):
    return math.exp(-q)


def face_disp(a, z):
    """Radial displacement of the frank surface at arc position a (from the front, +a = character's
    left = +X) and height z. Sculpts the nose, brow ridge, eye sockets, cheeks and chin."""
    if abs(a) > 0.26 or z < 0.74 or z > 1.2:
        return 0.0
    d = 0.0
    # bulbous nose (super-gaussian: round bulb, soft fillet into the face)
    q = (a / 0.036) ** 2 + ((z - 0.936) / 0.037) ** 2
    d += 0.050 * math.exp(-q ** 1.15)
    # nose bridge, rising between the eyes
    d += 0.012 * math.exp(-(a / 0.024) ** 2) * S.smoothstep(0.94, 0.985, z) * (1.0 - S.smoothstep(1.03, 1.075, z))
    for sx in (-1.0, 1.0):
        s = a * sx
        # brow ridge along the angry brow line (inner end low)
        zb = 1.092 + 0.032 * S.smoothstep(0.0, 0.13, s)
        along = S.smoothstep(-0.015, 0.025, s) * (1.0 - S.smoothstep(0.13, 0.175, s))
        d += 0.020 * _g(((z - zb) / 0.023) ** 2) * along
        # eye sockets (the eyeballs seat into these) with a soft rim of flesh hugging each eyeball
        ex, ez = a - sx * EYE_X, (z - EYE_Z + 0.006) / 1.08
        de = math.hypot(ex, ez)
        d -= 0.030 * _g((de / 0.050) ** 3)      # a flatter-floored socket: the eyeball seats deeper, the iris stays open
        # rim: a broad upper fold that swallows the top of the lid dome, a light lower rim; the widths are kept well
        # above the face ring spacing (0.015) so the highlight sweeps cleanly instead of rippling
        up = S.smoothstep(EYE_Z - 0.03, EYE_Z + 0.04, z)
        d += 0.013 * _g(((de - 0.058) / 0.022) ** 2) * (0.30 + 0.70 * up)
        # cheeks, puffed under the eyes beside the nose
        d += 0.019 * _g(((a - sx * 0.088) / 0.040) ** 2 + ((z - 0.962) / 0.030) ** 2)
    # chin / lower lip
    d += 0.008 * _g((a / 0.046) ** 2 + ((z - 0.818) / 0.022) ** 2)
    return d


GRILL = (0.735, 0.615, 0.495)      # Mustard grill marks: centre heights of three slashes rising to the character's left
GRILL_SLOPE, GRILL_HALF = 0.357, 0.118


def grill_field(a, z):
    """(groove, char, caramel) at arc position a, height z: three shallow seared grooves, widest in the middle
    and fading out at the ends, with a soft char falloff and a faint caramel band just below each."""
    if abs(a) > 0.14 or z < 0.40 or z > 0.83:
        return 0.0, 0.0, 0.0
    s = a / GRILL_HALF
    if abs(s) >= 1.0:
        return 0.0, 0.0, 0.0
    env = math.sin(0.5 * math.pi * (s + 1.0)) ** 0.85
    sig = 0.0105 * (0.45 + 0.55 * env)
    g = ch = car = 0.0
    for zc in GRILL:
        dz = (z - zc - GRILL_SLOPE * a) * 0.942
        g += env * _g((dz / sig) ** 2)
        ch += env ** 0.7 * _g((dz / (1.9 * sig)) ** 2)
        car += env * _g(((dz + 2.6 * sig) / (1.1 * sig)) ** 2)
    return min(1.0, g), min(1.0, ch), min(1.0, car)


def surf(a, z, off=0.0):
    """Point on the sculpted frank at arc position a and height z, lifted radially by off."""
    r = frank_radius(z)
    phi = a / max(r, 1e-4)
    rr = r + face_disp(a, z) + off
    return Vector((rr * math.sin(phi), -rr * math.cos(phi), z))


def surf_normal(a, z):
    e = 0.0015
    ta = surf(a + e, z) - surf(a - e, z)
    tz = surf(a, z + e) - surf(a, z - e)
    return ta.cross(tz).normalized()


def on_face(x, z, off=0.0):
    """Front-view coordinates (x, z) -> (point lifted by off along the normal, normal)."""
    r = frank_radius(z)
    a = r * math.asin(max(-1.0, min(1.0, x / r)))
    n = surf_normal(a, z)
    return surf(a, z) + n * off, n


def _frank_profile(grill=False):
    """(r, z) rings: arc-length sampling with dense rings across the face."""
    m = 3000
    zs = [FRANK_Z0 + (FRANK_Z1 - FRANK_Z0) * i / m for i in range(m + 1)]
    pts = [(frank_radius(z), z) for z in zs]

    def spacing(z):
        face = S.smoothstep(0.77, 0.81, z) * (1.0 - S.smoothstep(1.14, 1.18, z))
        cap = S.smoothstep(1.10, 1.16, z)          # forehead and cap: finer rings so the coat's reflections stay smooth
        sp = min(0.046 - (0.046 - 0.0150) * face, 0.046 - (0.046 - 0.024) * cap)
        if grill:   # Mustard: fine rings across the grill marks so the grooves and char are carried by the mesh
            gz = S.smoothstep(0.40, 0.43, z) * (1.0 - S.smoothstep(0.79, 0.82, z))
            sp = min(sp, 0.046 - (0.046 - 0.0165) * gz)
        return sp
    w = [0.0]
    for i in range(1, len(pts)):
        ds = math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
        w.append(w[-1] + ds / spacing(0.5 * (pts[i][1] + pts[i - 1][1])))
    n = max(8, round(w[-1]))
    out = []
    k = 0
    for j in range(n + 1):
        tw = w[-1] * j / n
        while k < len(w) - 2 and w[k + 1] < tw:
            k += 1
        f = (tw - w[k]) / max(1e-9, w[k + 1] - w[k])
        z = zs[k] + (zs[k + 1] - zs[k]) * f
        out.append((frank_radius(z), z))
    out[0] = (0.0, FRANK_Z0)
    out[-1] = (0.0, FRANK_Z1)
    return out


def _frank_mesh(name, segs=36, warp=0.34, grill=False):   # a lower warp packs more segments across the face
    import bmesh
    prof = _frank_profile(grill)
    phis = []
    for j in range(segs):
        u = -1.0 + 2.0 * j / segs
        phis.append(math.pi * (warp * u + (1.0 - warp) * u ** 3))
    bm = bmesh.new()
    # the face displacement, sampled on the ring grid and relaxed with one mild [1 6 1]/8 pass along both grid
    # directions, so its curvature is even at the mesh's resolution (no rippled highlight on the glossy coat).
    # Mild on purpose: the brows, mustache and eye sockets are placed on the analytic surface (surf()).
    D = [[(face_disp(r * ph, z) if (r > 1e-7 and abs(ph) < 1.6) else 0.0) for ph in phis] for (r, z) in prof]
    if grill:   # shallow seared grooves (softened further by the relax pass below)
        D = [[D[i][j] - (0.0042 * grill_field(r * ph, z)[0] if r > 1e-7 else 0.0) for j, ph in enumerate(phis)]
             for i, (r, z) in enumerate(prof)]
    for _ in range(2):   # two passes (one still left a rippled highlight on the Ketchup cheek)
        D = [[0.125 * D[i][(j - 1) % segs] + 0.75 * D[i][j] + 0.125 * D[i][(j + 1) % segs] for j in range(segs)]
             for i in range(len(D))]
        D = [D[0]] + [[0.125 * D[i - 1][j] + 0.75 * D[i][j] + 0.125 * D[i + 1][j] for j in range(segs)]
                      for i in range(1, len(D) - 1)] + [D[-1]]
    rings = []
    for i, (r, z) in enumerate(prof):
        if r <= 1e-7:
            rings.append([bm.verts.new((0.0, 0.0, z))])
            continue
        ring = []
        for j, ph in enumerate(phis):
            rr = r + D[i][j]
            ring.append(bm.verts.new((rr * math.sin(ph), -rr * math.cos(ph), z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        lo, hi = rings[i], rings[i + 1]
        for j in range(segs):
            j2 = (j + 1) % segs
            if len(lo) == 1:
                bm.faces.new((lo[0], hi[j], hi[j2]))
            elif len(hi) == 1:
                bm.faces.new((lo[j], lo[j2], hi[0]))
            else:
                bm.faces.new((lo[j], lo[j2], hi[j2], hi[j]))
    hidden = [f for f in bm.faces if all(v.co.y > 0.10 and 0.36 < v.co.z < 0.90 for v in f.verts)]
    bmesh.ops.delete(bm, geom=hidden, context="FACES")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return S._link(name, bm)


def build_frank(pb, sausage, team):
    grill = True   # both teams carry the grill marks; only the condiment accents differ
    frank = _frank_mesh("k_frank", grill=grill)
    char = PP.ratio_hex("#2E1408", sausage)
    sear = PP.ratio_hex("#7E3418", sausage)
    caramel = PP.ratio_hex("#D8784A", sausage)

    def col(co, n):
        t = (co.z - FRANK_Z0) / (FRANK_Z1 - FRANK_Z0)
        v = 1.0 - 0.09 * S.smoothstep(0.80, 1.0, t) - 0.06 * (1.0 - S.smoothstep(0.0, 0.18, t))
        v *= 1.0 + 0.03 * noise.noise(co * 7.0)
        c = (v, v * 0.975, v * 0.965)
        if grill:
            r = frank_radius(co.z)
            a = r * math.atan2(co.x, -co.y)
            g, ch, car = grill_field(a, co.z)
            if ch > 0.0 or car > 0.0:
                # seared falloff -> charred core, with a little noise so the char isn't a printed stripe
                k = 1.0 + 0.25 * noise.noise(co * 60.0)
                c = tuple(B.lerp(c[i], caramel[i] * v, 0.45 * car) for i in range(3))
                c = tuple(B.lerp(c[i], sear[i] * v, min(1.0, 0.85 * ch * k)) for i in range(3))
                c = tuple(B.lerp(c[i], char[i], min(1.0, g ** 1.3 * k)) for i in range(3))
        return c
    pb.part(frank, sausage, "coat", "body", color=col)
    return frank


# ----------------------------------------------------------------------------------------------
# Bun: a metaball rounded loaf with a soft groove; crust/crumb by vertex color
# ----------------------------------------------------------------------------------------------

def _metaball_mesh(name, elements, resolution, threshold=0.6):
    mb = bpy.data.metaballs.new(name + "_mb")
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = threshold
    for e in elements:
        el = mb.elements.new(type=e["type"])
        el.co = e["co"]
        el.radius = e["radius"]
        el.stiffness = e.get("stiffness", 2.0)
        if "size" in e:
            el.size_x, el.size_y, el.size_z = e["size"]
        if "rotation" in e:
            el.rotation = e["rotation"]
        el.use_negative = bool(e.get("negative", False))
    holder = bpy.data.objects.new(name + "_mbobj", mb)
    bpy.context.scene.collection.objects.link(holder)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(holder.evaluated_get(dg))
    bpy.data.objects.remove(holder, do_unlink=True)
    bpy.data.metaballs.remove(mb)
    me.name = name
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in me.polygons:
        p.use_smooth = True
    return obj


# The bun wraps the frank: the loaf is rotated about the groove axis so each half comes round the frank's sides
# |theta| is measured from the back (+Y); 0.70..1.90 rad (40..110 deg)
# is swung forward by up to 0.5 rad, so the cut lips sit at about 125 deg, in front of the frank's widest point.
# Fades back to identity by the front (pi), so nothing folds over.
def _wrap_theta(t):
    return t + 0.50 * S.smoothstep(0.70, 1.90, t) * (1.0 - S.smoothstep(2.20, math.pi, t))


def _unwrap_theta(tp):
    lo, hi = 0.0, math.pi
    for _ in range(28):
        mid = 0.5 * (lo + hi)
        if _wrap_theta(mid) < tp:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


def _wrap_point(co, inverse=False):
    """(wrapped point, signed change of the angle from the back) for an unwrapped point; inverse=True maps a
    wrapped point back to the loaf's unwrapped frame."""
    r = math.hypot(co.x, co.y)
    ts = math.atan2(co.x, co.y)
    t = abs(ts)
    t2 = _unwrap_theta(t) if inverse else _wrap_theta(t)
    ts2 = math.copysign(t2, ts)
    return Vector((r * math.sin(ts2), r * math.cos(ts2), co.z)), ts2 - ts


def _rot_by_theta(v, d):
    """Rotate a vector the way a change d of the angle-from-back (atan2(x, y)) moves a point."""
    c, s = math.cos(-d), math.sin(-d)
    return Vector((v.x * c - v.y * s, v.x * s + v.y * c, v.z))


def bun_lobe(u):
    """0 in the creases and at the rim, 1 on the crest of each of the three lengthwise lobes."""
    return 0.5 + 0.5 * math.cos(3.0 * math.pi * u)


def build_bun(pb):
    z_up = Quaternion((0.0, 1.0, 0.0), -math.pi / 2)
    rnd = 0.28   # rounder loaf: no flat side slab
    k = 0.575 * (rnd - 0.10)
    bun = _metaball_mesh("k_bun", [
        dict(type="CUBE", co=(0.0, 0.10, 0.6175), size=(0.2275 - k, 0.1525 - k, 0.31 - k), radius=rnd, stiffness=2.0),
        dict(type="CAPSULE", co=(0.0, 0.0, 0.6175), size=(0.7, 0.0, 0.0), radius=GROOVE_MB, stiffness=10.0,
             rotation=z_up, negative=True),
    ], resolution=0.0085)
    # fit the loaf to its design box (x +-0.285, y -0.10..0.31, z 0.25..0.985) without moving the groove axis
    vs = bun.data.vertices
    x1 = max(abs(v.co.x) for v in vs)
    y1 = max(v.co.y for v in vs)
    z0, z1 = min(v.co.z for v in vs), max(v.co.z for v in vs)
    for v in vs:
        c = v.co
        v.co = Vector((c.x * 0.285 / x1, c.y * (0.31 / y1 if c.y > 0 else 1.0), 0.29 + (c.z - z0) * 0.695 / (z1 - z0)))
    # pillow it: arched ends and sides, a fuller back (a soft loaf, not a slab)
    zc, hz = 0.6375, 0.3475
    for v in vs:
        c = v.co
        u, w = c.x / 0.285, (c.z - zc) / hz
        back = max(0.0, c.y) / 0.31
        outer = S.smoothstep(0.215, 0.27, math.hypot(c.x, c.y))      # the crust wall, not the groove
        taper = 1.0 - outer * (0.10 * S.smoothstep(0.45, 1.0, w) + 0.20 * S.smoothstep(0.20, 1.0, -w))
        side_puff = 1.0 + 0.07 * outer * max(0.0, 1.0 - w * w) * S.smoothstep(-0.05, 0.20, c.y)   # domed sides
        nx = c.x * (1.0 - 0.10 * w ** 4) * (1.0 - 0.05 * back) * taper * side_puff
        nz = zc + (c.z - zc) * (1.0 - 0.10 * u ** 4)
        # three lengthwise lobes across the back (a split-top loaf) with soft creases between them, and the
        # top edge rolled over into a lip
        lobe = bun_lobe(u)
        env = max(0.0, 1.0 - u * u) ** 0.7 * max(0.0, 1.0 - w * w) ** 0.8
        roll = _g(((w - 0.84) / 0.085) ** 2) * max(0.0, 1.0 - u * u) ** 0.5
        crease = _g(((w - 0.68) / 0.05) ** 2) * max(0.0, 1.0 - u * u) ** 0.5    # a soft step under the lip
        # one plump loaf: a broad dome across the back that rolls off evenly at the top and bottom edges
        env = max(0.0, 1.0 - u * u) ** 0.55 * max(0.0, 1.0 - abs(w) ** 3) ** 0.75
        ny = c.y + back * env * (0.062 + 0.014 * lobe ** 1.4)
        # a rolled top lip across the back (a soft bulge with a shallow crease under it), and the top edge
        # behind the frank lifted so the back's silhouette has no centre dent
        ny += back * (0.024 * roll - 0.009 * crease)
        nz = nz + 0.010 * roll * back + 0.020 * back * _g((u / 0.40) ** 2) * S.smoothstep(0.55, 1.0, w)
        v.co = Vector((nx, ny, nz))
    # wrap the loaf round the frank's sides (see _wrap_theta); radius about the groove axis is kept, so the
    # groove stays round and clear of the frank
    for v in vs:
        v.co = _wrap_point(v.co)[0]
    bun.data.update()
    mid = [v.co for v in vs if abs(v.co.z - 0.62) < 0.012]
    B.log(f"k_bun raw x1={x1:.3f} y1={y1:.3f} z={z0:.3f}..{z1:.3f} fit: groove r={min(math.hypot(c.x, c.y) for c in mid):.3f} front y={min(v.co.y for v in vs):.3f}")
    # soft loaf lumps, stronger on the crust than in the groove
    def lump(co):
        co = _wrap_point(co, inverse=True)[0]
        d = math.hypot(co.x, co.y)
        w = (co.z - 0.6375) / 0.3475
        edge = 1.0 - S.smoothstep(0.72, 0.95, abs(w))     # keep the rolled top and tucked bottom clean
        return S.smoothstep(0.20, 0.25, d) * edge

    def inner(co):   # the crumb in the groove and on the cut lips: small soft lumps
        co = _wrap_point(co, inverse=True)[0]
        d = math.hypot(co.x, co.y)
        return (1.0 - S.smoothstep(0.20, 0.23, d)) + S.smoothstep(0.30, 0.0, co.y + 0.07) * 0.6
    S.noise_displace(bun, 0.0024, 5.0, seed=11, octaves=2, mask=lump)   # softer (0.004 read as a crumpled sack)
    S.noise_displace(bun, 0.0010, 16.0, seed=12, octaves=2, mask=lump)
    S.noise_displace(bun, 0.0026, 34.0, seed=13, octaves=2, mask=inner)
    S.decimate(bun, BUN_TRIS / max(1, S.triangulate_count(bun)))   # the crumb (groove + lips) keeps ~half the faces

    crumb_c = PP.ratio_hex("#F4DFAE", "king_bun")
    crumb_d = PP.ratio_hex("#C9A46A", "king_bun")     # crumb pores
    golden = PP.ratio_hex("#E6B060", "king_bun")      # pale rim: sides and ends of the loaf
    crust = PP.ratio_hex("#B86A28", "king_bun")       # the baked back
    toast = PP.ratio_hex("#8E4C1C", "king_bun")       # deepest browning on the lobes and top
    under = PP.ratio_hex("#E4B46E", "king_bun")
    toastc = PP.ratio_hex("#E0B46E", "king_bun")     # toasted crumb near the lips and the loaf's ends
    off = Vector((3.0, 1.0, 2.0))

    def col(co, n):
        # colour in the loaf's unwrapped frame (the crumb/lip tests below were written for it)
        co, dth = _wrap_point(co, inverse=True)
        n = _rot_by_theta(n, dth)
        rad = Vector((co.x, co.y, 0.0))
        d = rad.length
        rn = n.dot(rad / d) if d > 1e-6 else 0.0
        # crumb: the groove (faces the frank) and the cut faces of the lips (face front)
        groove = S.smoothstep(-0.05, -0.35, rn) * (1.0 - S.smoothstep(0.215, 0.235, d))
        lip = S.smoothstep(0.30, 0.80, -n.y) * (1.0 - S.smoothstep(-0.04, 0.0, co.y))
        crumb = max(groove, lip)
        # crust: golden at the sides and ends, browning towards the middle of the back and the top
        u, w = abs(co.x) / 0.285, abs(co.z - 0.62) / 0.37
        wz = (co.z - 0.62) / 0.37
        uu = max(-1.0, min(1.0, co.x / 0.285))
        crest = bun_lobe(uu) * (1.0 - S.smoothstep(0.55, 1.0, w)) * S.smoothstep(-0.2, 0.6, n.y)
        body = S.smoothstep(-0.2, 0.5, n.y) * (1.0 - S.smoothstep(0.7, 1.05, w))
        c = [B.lerp(golden[i], crust[i], 0.22 + 0.50 * body + 0.18 * crest) for i in range(3)]
        # broken-up bake: patchy browning plus fine pore speckle (lighter pits) across the crust
        mott = noise.fractal(co * 7.0 + off, 0.55, 2.0, 3) + 0.5 * noise.noise(co * 22.0 + off)
        # the crust darkens toward the top of the back and over the rolled lip
        topband = S.smoothstep(0.15, 0.85, wz) * S.smoothstep(-0.3, 0.4, n.y + 0.3 * n.z)
        t = 0.30 * crest + 0.38 * S.smoothstep(0.3, 0.95, n.z) + 0.34 * topband + 0.26 * mott
        c = [B.lerp(c[i], toast[i], max(0.0, min(0.85, t))) for i in range(3)]
        speck = S.smoothstep(0.35, 0.75, noise.noise(co * 60.0 + off * 2.0))
        c = [c[i] * (1.0 + 0.16 * speck) for i in range(3)]
        lo = S.smoothstep(0.2, 0.9, -n.z)
        c = [B.lerp(c[i], under[i], lo) for i in range(3)]
        # a toasted rim where the crust meets the crumb
        rim = 4.0 * crumb * (1.0 - crumb)
        c = [B.lerp(c[i], toast[i], 0.80 * rim) for i in range(3)]
        # crumb: open pores (dark pits) in a pale crumb at two scales, plus a few big air holes
        p1 = S.smoothstep(0.10, 0.55, noise.noise(co * 48.0 + off))
        p2 = S.smoothstep(0.05, 0.60, noise.noise(co * 95.0 + off * 1.7))
        hole = S.smoothstep(0.45, 0.70, noise.noise(co * 22.0 + off * 0.6, noise_basis="VORONOI_F1") * -1.0 + 1.0)
        pore = max(0.0, min(1.0, 0.55 * p1 + 0.45 * p2 + 0.5 * hole))
        cc = [B.lerp(crumb_c[i], crumb_d[i], 0.10 + 0.90 * pore) for i in range(3)]
        # toasted gradient: the crumb warms from pale in the groove's depth to toasted gold on the cut lips and
        # toward the loaf's ends, with a golden band along each lip's outer 2-3 cm
        deep = groove * (1.0 - S.smoothstep(0.55, 1.0, w))
        warm = max(0.0, min(1.0, 0.30 + 0.55 * lip + 0.45 * S.smoothstep(0.55, 1.0, w) - 0.30 * deep))
        cc = [B.lerp(cc[i], toastc[i], 0.55 * warm) for i in range(3)]
        band = S.smoothstep(0.215, 0.27, d) * lip
        cc = [B.lerp(cc[i], golden[i], 0.85 * band) for i in range(3)]
        return tuple(B.lerp(c[i], cc[i], crumb) for i in range(3))
    pb.part(bun, "king_bun", "std", "body", color=col)
    return bun


# ----------------------------------------------------------------------------------------------
# Face
# ----------------------------------------------------------------------------------------------

def _face_tube(name, ctrl_xz, radius, radius_fn, off, samples, segments=10, flatten=0.7, push=None):
    pts = []
    dense = S.catmull_rom([Vector((x, 0.0, z)) for (x, z) in ctrl_xz], samples=samples)
    for p in dense:
        q, _n = on_face(p.x, p.z, off)
        if push:
            q = q + Vector((0.0, -push(p.x), 0.0))
        pts.append(q)
    return S.tube(name, pts, radius, segments=segments, radius_fn=radius_fn, flatten=flatten, up_hint=(0, 0, 1),
                  cap_rings=3)


def build_mustache(pb, swatch):
    # the right half in front-view coords, from under the nose out to a spiral curl
    half = [(0.000, 0.896), (0.035, 0.892), (0.075, 0.888), (0.115, 0.891), (0.150, 0.900), (0.178, 0.912),
            (0.200, 0.928), (0.210, 0.946), (0.204, 0.961), (0.190, 0.966), (0.177, 0.959), (0.175, 0.946),
            (0.184, 0.940), (0.193, 0.946)]
    ctrl = [(-x, z) for (x, z) in reversed(half[1:])] + half
    dense = S.catmull_rom([Vector((x, 0.0, z)) for (x, z) in ctrl], samples=74)
    thick = 0.040
    pts = []
    for p in dense:
        x, z = p.x, p.z
        r = frank_radius(z)
        ax = abs(x)
        # on the face near the middle; the curls stand off the cheeks like waxed wire, outside the silhouette
        if ax < r * 0.80:
            q, _n = on_face(x, z, thick * 0.70)
        else:
            q, _n = on_face(math.copysign(r * 0.80, x), z, thick * 0.70)
            q = Vector((x, q.y, z))
        q.y -= 0.016 * S.smoothstep(0.11, 0.17, ax)
        pts.append(q)
    # relax the sweep so the nose and cheek sculpt don't kink it (ends stay put)
    for _ in range(4):
        pts = [pts[0]] + [pts[i - 1] * 0.25 + pts[i] * 0.5 + pts[i + 1] * 0.25 for i in range(1, len(pts) - 1)] + [pts[-1]]

    def rad(t):
        s = abs(2.0 * t - 1.0)          # 0 at the center, 1 at the tips
        bump = 0.90 + 0.10 * math.exp(-((s - 0.13) / 0.10) ** 2)   # a soft double bump either side of the middle
        tip = 1.0 - 0.66 * S.smoothstep(0.12, 1.0, s)              # fat centre (~1.6x mid-span) to thin tips
        return bump * tip
    m = S.tube("k_stache", pts, thick, segments=9, radius_fn=rad, flatten=0.62, up_hint=(0, 0, 1), cap_rings=3)
    under = (0.62, 0.55, 0.55) if swatch == "king_ketchup" else (0.86, 0.82, 0.76)

    def scol(co, n):
        f = S.smoothstep(-0.55, 0.05, n.z)
        return tuple(B.lerp(under[i], 1.0, f) for i in range(3))
    pb.part(m, swatch, "coat", "stache", color=scol)
    return m


def build_face(pb, sausage, team):
    build_mustache(pb, "king_ketchup" if team == "ketchup" else pb.team_sw["condiment"])
    # thick angry brows on the brow ridge (inner ends low)
    for sx in (-1, 1):
        ctrl = [(sx * 0.020, 1.094), (sx * 0.050, 1.108), (sx * 0.090, 1.124), (sx * 0.128, 1.130)]
        br = _face_tube("k_brow", ctrl, 0.0165, lambda t: (0.70 + 0.30 * math.sin(math.pi * min(1.0, 0.25 + t * 0.95)) ** 0.6)
                        * (1.0 - 0.45 * S.smoothstep(0.6, 1.0, t)), 0.010, samples=14, segments=8, flatten=0.55)
        pb.part(br, "brow", "std", "brow")
    # a small smirk under the mustache
    mouth = _face_tube("k_mouth", [(-0.030, 0.853), (-0.008, 0.848), (0.018, 0.851), (0.038, 0.861)], 0.0068,
                       lambda t: 0.55 + 0.45 * math.sin(math.pi * t) ** 0.5, 0.002, samples=10, segments=6, flatten=0.6)
    pb.part(mouth, "mouth", "std", "body")
    # eyes: half-lidded, seated in the sockets (the runtime EyeSystem draws them)
    hx = PP.SWATCHES[sausage][0]
    rgb = [int(hx[i:i + 2], 16) for i in (1, 3, 5)]
    lid_hex = "#" + "".join(f"{int(c * 0.93):02X}" for c in rgb)
    for name, sx in (("eye_L", 1), ("eye_R", -1)):
        a = sx * EYE_X
        p = surf(a, EYE_Z)
        n = surf_normal(a, EYE_Z)
        center = p - n * (EYE_R * 0.50)   # 0.80 (behind the socket floor) hid the white; the deeper socket + fold keep it seated
        yaw = math.degrees(math.atan2(n.x, -n.y))
        pb.socket(name, center, "body", yaw_deg=yaw, eye_radius=EYE_R, eye_style="halflid", eye_lid=lid_hex,
                  lid_swatch=sausage)
    p, _n = on_face(0.0, 0.852, 0.0)
    pb.socket("mouth", p, "body")


def build_team_marks(pb, team):
    # the same zigzag on both teams, piped over the grill marks in the team condiment
    zz = [(0.0, 0.745)]
    for i in range(1, 8):
        zz.append(((0.070 if i % 2 else -0.070) * (1 - 0.08 * i / 7), 0.732 - 0.047 * i))
    t = _face_tube("k_zigzag", zz, 0.0102, lambda u: 0.6 + 0.4 * math.sin(math.pi * u) ** 0.5, 0.006,
                   samples=32, segments=7, flatten=0.8)
    pb.part(t, pb.team_sw["condiment"], "coat", "body")


# ----------------------------------------------------------------------------------------------
# Arms, gloves and the scepter
# ----------------------------------------------------------------------------------------------

HAND_R = (-0.350, -0.074, 0.600)


def stub_arm(pb, name, points, radius, swatch, bone):
    """Stubby frank-coloured arm: a soft flared root at the bun, tapering toward the cuff."""
    pts = S.catmull_rom([Vector(p) for p in points], samples=16)
    arm = S.tube(name, pts, radius, segments=12, cap_rings=3,
                 radius_fn=lambda t: (1.0 + 0.22 * (1.0 - S.smoothstep(0.0, 0.25, t))) * (1.0 - 0.30 * S.smoothstep(0.1, 1.0, t)))
    return pb.part(arm, swatch, "coat", bone, color=(0.93, 0.91, 0.9))


def build_arms(pb, sausage):
    # short stubby arms that come out of the sides of the bun, hands low and close to the body; the right
    # arm (-X) holds the scepter upright beside the bun
    stub_arm(pb, "k_arm_R", [(-0.236, -0.004, 0.748), (-0.288, -0.026, 0.730), (-0.326, -0.050, 0.688),
                             (-0.342, -0.062, 0.646)], 0.048, sausage, "arm_R")
    glove_fist(pb, "k_glove_R", HAND_R, wrist_dir=(0.10, 0.18, 0.98), front=(-0.25, -1, 0),
               size=1.45, bone="arm_R", grip=True)
    build_scepter(pb, (-0.354, -0.080, 0.315), (-0.354, -0.080, 0.985), 0.862, 0.060, "arm_R")
    stub_arm(pb, "k_arm_L", [(0.236, -0.004, 0.748), (0.288, -0.024, 0.726), (0.322, -0.044, 0.680),
                             (0.334, -0.054, 0.636)], 0.048, sausage, "arm_L")
    glove_fist(pb, "k_glove_L", (0.340, -0.060, 0.592), wrist_dir=(-0.10, 0.16, 0.98), front=(0.3, -1, 0),
               size=1.45, bone="arm_L")


def glove_fist(pb, name, center, wrist_dir, front=(0, -1, 0), size=1.0, bone="body", grip=False):
    """Cartoon glove fist (PT.glove_fist's design at a lighter tessellation, with a rolled cuff)."""
    s = size
    parts = [S.ellipsoid(name + "_palm", (0.040 * s, 0.036 * s, 0.044 * s), segments=12, rings=8)]
    for i in range(4):
        x = (-0.024 + 0.016 * i) * s
        parts.append(S.ellipsoid(name + "_kn", (0.0128 * s, 0.0135 * s, 0.0145 * s),
                                 center=(x, -0.030 * s, -0.004 * s - abs(x) * 0.2), segments=8, rings=5))
    parts.append(S.tube(name + "_thumb", [(-0.034 * s, -0.012 * s, 0.006 * s), (-0.030 * s, -0.030 * s, 0.020 * s),
                                          (-0.012 * s, -0.040 * s, 0.026 * s)], 0.012 * s, segments=7, cap_rings=2))
    cuff = S.lathe(name + "_cuff", [(0.026 * s, 0.024 * s), (0.036 * s, 0.038 * s), (0.041 * s, 0.047 * s),
                                    (0.040 * s, 0.054 * s), (0.033 * s, 0.058 * s), (0.025 * s, 0.054 * s)],
                   segments=14, cap_bottom=False, cap_top=False)
    parts.append(cuff)
    joined = B.join(parts, name)
    w = Vector(wrist_dir).normalized()
    f = Vector(front)
    f = (f - w * f.dot(w)).normalized()
    PT._orient_basis(joined, center, f, w)
    pb.part(joined, "glove", "std", bone, color=lambda co, n: (0.96, 0.96, 0.97))
    return joined


def build_scepter(pb, bottom, top, olive_z, olive_r, bone):
    b, t = Vector(bottom), Vector(top)
    pts = [b.lerp(t, i / 7) for i in range(8)]
    stick = S.tube("k_pick", pts, 0.0105, segments=8, cap_rings=2,
                   radius_fn=lambda u: 1.0 if u < 0.84 else max(0.12, 1.0 - (u - 0.84) / 0.16 * 0.88))
    pb.part(stick, "toothpick", "std", bone, color=lambda co, n: (0.97, 0.95, 0.92))
    f = (olive_z - b.z) / (t.z - b.z)
    o = b.lerp(t, f)
    olive = S.ellipsoid("k_olive", (olive_r, olive_r * 0.96, olive_r * 1.10), center=o, segments=20, rings=12)
    front = Vector((0.05, -1.0, 0.0)).normalized()

    def ocol(co, nrm):
        rel = (co - o).normalized()
        dark = S.smoothstep(0.80, 0.93, rel.dot(front))       # darker olive flesh round the pimento hole
        v = 1.0 - 0.10 * S.smoothstep(0.2, 0.9, -nrm.z)
        return (v * (1 - 0.25 * dark), v * (1 - 0.18 * dark), v * (1 - 0.25 * dark))
    pb.part(olive, "olive", "coat", bone, color=ocol)
    pim = S.ellipsoid("k_pimento", (olive_r * 0.40, olive_r * 0.22, olive_r * 0.40), center=o + front * (olive_r * 0.90),
                      segments=12, rings=6)
    pb.part(pim, "pimento", "coat", bone)


# ----------------------------------------------------------------------------------------------
# Crown: a chunky battered onion ring worn low on the head
# ----------------------------------------------------------------------------------------------

def build_crown(pb):
    from mathutils import kdtree
    major, minor, seed = 0.142, 0.060, 5   # a plumper, rounder tube (it read as a flat patty side-on)
    ring = S.torus("k_onion", major, minor, seg_u=54, seg_v=14,
                   minor_fn=lambda u, v: 1.0 + 0.05 * noise.noise(Vector((math.cos(u) * 2.6, math.sin(u) * 2.6, v * 0.4 + seed))))
    off = Vector((seed * 1.7, 2.3, 0.7))
    heights = []

    def crunch(co, nrm):
        # craggy batter: fractal lumps plus sharp voronoi crumb peaks (about 2x the r1 amplitude)
        h = noise.fractal(co * 26.0 + off, 0.55, 2.0, 2)
        c = 1.0 - noise.noise(co * 52.0 + off, noise_basis="VORONOI_F1")
        # small crumb bumps within a clean, round torus surface (no spikes: the silhouette stays smooth)
        d = 0.0042 * h + 0.0030 * max(0.0, c - 0.40)
        heights.append(d)
        return nrm * d
    S.displace(ring, crunch)
    S.transform(ring, rot_deg=(12, -10, 0))          # jaunty tilt toward the front so the hole reads at eye level
    top = max(v.co.z for v in ring.data.vertices)
    S.transform(ring, loc=(-0.010, 0.006, H - top))
    vs = ring.data.vertices
    kd = kdtree.KDTree(len(vs))
    for i, v in enumerate(vs):
        kd.insert(v.co, i)
    kd.balance()
    if len(heights) != len(vs):
        heights = [0.0] * len(vs)
    lo_h, hi_h = min(heights), max(heights)
    valley = PP.ratio_hex("#7A3A10", "king_onion")  # dark gold-brown in the crags
    mid = PP.ratio_hex("#C98A35", "king_onion")
    peak = (1.0, 1.0, 1.0)                         # bright crumb peaks (the full batter swatch)

    def col(co, n):
        _c, i, _d = kd.find(co)
        t = (heights[i] - lo_h) / max(1e-6, hi_h - lo_h)
        t = max(0.0, min(1.0, t + 0.10 * noise.noise(co * 25.0 + off) + 0.12 * noise.noise(co * 70.0 + off)))
        if t < 0.5:
            c = [B.lerp(valley[k], mid[k], S.smoothstep(0.0, 0.5, t)) for k in range(3)]
        else:
            c = [B.lerp(mid[k], peak[k], S.smoothstep(0.5, 1.0, t)) for k in range(3)]
        under = S.smoothstep(0.2, 0.9, -n.z) * 0.18
        return tuple(c[k] * (1.0 - under) for k in range(3))
    pb.part(ring, "king_onion", "std", "crown", color=col)
    return ring


# ----------------------------------------------------------------------------------------------
# Pedestal: a turned chess foot in the team base color with team bands
# ----------------------------------------------------------------------------------------------

def build_pedestal(pb, segs=24):
    rb, h = pb.metrics["baseRadius"], PED_H
    foot = [(0.0, 0.0), (rb - 0.012, 0.0), (rb - 0.003, 0.004), (rb, 0.013), (rb, 0.032), (rb - 0.004, 0.041),
            (rb - 0.012, 0.046), (0.0, 0.046)]
    pb.part(S.lathe("ped_foot", foot, segments=segs, cap_bottom=False, cap_top=False), pb.team_sw["base"], "std", "root",
            color=lambda co, n: (0.8, 0.8, 0.8) if co.z < 0.003 else (1, 1, 1))
    # the pedestal shows the team colour: a bold team-colour plinth ring, framed by the
    # base-colour foot below so it still reads on a square of the same colour
    plinth = [(rb - 0.014, 0.042), (rb - 0.009, 0.052), (rb - 0.009, 0.064), (rb - 0.016, 0.076),
              (rb - 0.034, 0.086), (rb - 0.046, 0.095), (rb - 0.054, 0.107)]
    pb.part(S.lathe("ped_plinth", plinth, segments=segs, cap_bottom=False, cap_top=False), pb.team_sw["band"], "std",
            "root")
    body = [(rb - 0.054, 0.107),
            (0.168, 0.117), (0.146, 0.129), (0.130, 0.145), (0.121, 0.163), (0.121, 0.188),
            (0.130, 0.203), (0.145, 0.220), (0.159, 0.240), (0.167, 0.257), (0.166, h - 0.006),
            (0.150, h), (0.0, h)]
    pb.part(S.lathe("ped_body", body, segments=segs, cap_bottom=False, cap_top=False), pb.team_sw["base"], "std", "root")
    bead = S.torus("ped_bead", 0.121, 0.0115, seg_u=segs, seg_v=6)
    S.transform(bead, loc=(0, 0, 0.176))
    pb.part(bead, pb.team_sw["band"], "std", "root")
    lip = S.torus("ped_lip", 0.163, 0.0075, seg_u=segs, seg_v=5)
    S.transform(lip, loc=(0, 0, h - 0.012))
    pb.part(lip, pb.team_sw["band"], "std", "root")
    return h


def build(team):
    pb = PieceBuilder("K", team, body_pivot=(0, 0, PED_H))
    sausage = pb.team_sw["sausage"]
    pb.joint("arm_R", (-0.240, -0.005, 0.748))
    pb.joint("arm_L", (0.240, -0.005, 0.748))
    pb.joint("crown", (0.0, 0.0, 1.30))
    pb.joint("brow", (0.0, -0.15, 1.10))
    pb.joint("stache", (0.0, -0.17, 0.93))
    build_pedestal(pb)
    build_frank(pb, sausage, team)
    build_bun(pb)
    build_face(pb, sausage, team)
    build_team_marks(pb, team)
    build_arms(pb, sausage)
    build_crown(pb)
    pb.socket("top", (0, 0, H), "crown")
    pb.socket("hand_R", HAND_R, "arm_R")
    pb.socket("chest", (0, -0.18, 0.62), "body")
    B.log("K parts:", ", ".join(f"{o.name.split('.')[0]}={S.triangulate_count(o)}" for o in pb.parts))
    return pb.finish(ao_distance=0.11)
