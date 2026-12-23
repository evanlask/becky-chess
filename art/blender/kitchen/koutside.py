"""koutside: the Route-66 desert diorama seen through the +X window: ground, road, the roadside stand
"Becky's Famous Franks", its sign with the giant spinning hot dog, cacti, mesas, clouds and a sky backdrop.

Layout notes (Blender axes, board units):
- The game camera's far plane is 160 units, so everything lives inside ~R 134 of the origin: the sky is a
  cylinder of radius 134 around the origin, then a far hazy ridge ribbon (R 124), near mesas (R ~104-114),
  the stand, sign and road. Anything farther would be clipped to the flat scene background.
- The ground rises gently away from the kitchen (a tilted diorama) so the road and stand clear the window sill.
- Near props (ground, road, stand, sign, cacti) are baked with the kitchen sun ("outside" region).
- Far props (sky, clouds, mesas, ridge) live in the unbaked "backdrop" region with procedural Col
  (Col = colour * 0.5; the runtime doubles it), so they get aerial-perspective haze and a soft toy-like
  shading that faces the viewer instead of being back-lit by the sun.
"""
from __future__ import annotations

import math

import bmesh
import bpy
from mathutils import Vector, noise

import kcommon as K
import kprops as P
from kcommon import FLOOR_Z, ROOM_X

S = K.S
B = K.B
ROAD = dict(x0=62.0, x1=70.0)
SIGN = dict(x=76.0, y=33.0)
STAND = dict(x=93.0, y=8.0, D=10.0, W=16.0, H=6.8)
SKY_R = 134.0
SKY_OBJS = []
_LOG = []


def _lin(h):
    return B.hex_to_linear(h)


def _mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def _smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def _half(c):
    return (c[0] * 0.5, c[1] * 0.5, c[2] * 0.5)


# ----------------------------------------------------------------------------------------------
# Ground height: flat by the kitchen, then a gentle tilt (0.1) so the far ground climbs into view.
# The stand sits on a level pad.
# ----------------------------------------------------------------------------------------------

def _rise(x, y):
    t = x - 30.0
    s = 0.0 if t < -8 else ((t + 8) ** 2 / 32.0 if t < 8 else t)
    und = 0.55 * math.sin(y * 0.045 + x * 0.03) * min(1.0, max(0.0, (x - 40.0) / 40.0))
    dune = 0.9 * noise.noise(Vector((x * 0.045, y * 0.05, 1.7))) * _smooth(73.0, 88.0, x)
    return FLOOR_Z - 0.25 + 0.1 * s + und + dune


def _pad_z():
    st = STAND
    return _rise(st["x"] - st["D"] / 2 - 2.0, st["y"])


def _gz(x, y):
    z = _rise(x, y)
    st = STAND
    dx = max(0.0, abs(x - st["x"]) - st["D"] / 2 - 2.5)
    dy = max(0.0, abs(y - st["y"]) - st["W"] / 2 - 2.5)
    w = 1.0 - _smooth(0.0, 7.0, math.hypot(dx, dy))
    return z + (_pad_z() - z) * w


# ----------------------------------------------------------------------------------------------
# Small geometry helpers
# ----------------------------------------------------------------------------------------------

def _dome(name, r, center, seg=8, rings=3, depth=1.0):
    """Front half of a sphere facing -X (bulbs, rivets)."""
    prof = [(r * math.cos(0.5 * math.pi * i / rings), r * depth * math.sin(0.5 * math.pi * i / rings)) for i in range(rings + 1)]
    prof[-1] = (0.0, prof[-1][1])
    o = S.lathe(name, prof, segments=seg, cap_bottom=False, cap_top=False)
    S.transform(o, center, (0, -90, 0))
    return o


_FIT = {}


def _bulb(name, r, center, seg=16):
    """Marquee bulb: a hemisphere facing -X with its equator at center (place it just in front of the rim)."""
    return _dome(name, r, center, seg=seg, rings=2)


def _text(name, body, height, width, extrude=0.0, offset=0.0, res=2, spacing=1.0, fit=None):
    """Bold text in the XY plane, scaled to fit width x height (cap height ~ height), centred at the origin.
    fit: name of an earlier _text whose scale/centre to reuse (so an outline is exactly concentric)."""
    cu = bpy.data.curves.new(name + "_crv", "FONT")
    cu.body = body
    cu.size = 1.0
    cu.extrude = extrude
    cu.offset = offset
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
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = False
    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    cx, cy = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    k = min(width / w, height / h)
    if fit is not None:
        k, cx, cy = _FIT[fit]
    _FIT[name] = (k, cx, cy)
    S.transform(obj, (-cx * k, -cy * k, 0), (0, 0, 0), (k, k, 1.0))
    return obj


def _place_front(obj, loc, rot_x=90):
    """Stand an XY-plane object up facing -X at loc."""
    S.transform(obj, (0, 0, 0), (rot_x, 0, 0))
    S.transform(obj, loc, (0, 0, -90))
    return obj


def _rrect_path(cy, cz, w, h, rc, n_arc=5):
    """Rounded rectangle in the YZ plane (closed, counter-clockwise seen from -X)."""
    pts = []
    corners = [(cy - w / 2 + rc, cz - h / 2 + rc, 180), (cy + w / 2 - rc, cz - h / 2 + rc, 270),
               (cy + w / 2 - rc, cz + h / 2 - rc, 0), (cy - w / 2 + rc, cz + h / 2 - rc, 90)]
    for (ccy, ccz, a0) in corners:
        for i in range(n_arc + 1):
            a = math.radians(a0 + 90 * i / n_arc)
            pts.append((ccy + rc * math.cos(a), ccz + rc * math.sin(a)))
    return pts


# fake vinyl gloss folded into Col (kitchen_baked is unlit): half vector between the key sun and a view
# from the kitchen window looking out (+X)
_SUN = Vector((0.539, -0.196, 0.819)).normalized()
_VIEW = Vector((-0.97, -0.15, 0.2)).normalized()
_H = (_SUN + _VIEW).normalized()


def _gloss(broad=0.28, tight=0.5, pb=5.0, pt=26.0, base=None):
    def fn(co, n):
        d = max(0.0, n.dot(_H))
        v = 1.0 + broad * d ** pb + tight * d ** pt
        b = base(co, n) if callable(base) else (base or (1.0, 1.0, 1.0))
        return (b[0] * v, b[1] * v, b[2] * v)
    return fn


def _gloss_spin(strength=0.5, at=0.72, width=0.16, base=(1.0, 1.0, 1.0)):
    """Rotation-invariant gloss band for the spinning hot dog (depends on n.z only)."""
    def fn(co, n):
        v = 1.0 + strength * math.exp(-((n.z - at) / width) ** 2)
        b = base(co, n) if callable(base) else base
        return (b[0] * v, b[1] * v, b[2] * v)
    return fn


def _bulb_core(co, n):
    """Emissive core: bright centre, softer rim (glow Col = palette * Col * intensity)."""
    f = max(0.0, -n.x)
    v = 0.6 + 0.42 * f ** 1.5
    return (v, v, v)


def _shade_glow_letters(obj, side=0.6):
    """Channel-letter look: faces toward the viewer (-X) full bright, the extruded returns dimmer."""
    me = obj.data
    col = me.color_attributes.get("Col")
    for poly in me.polygons:
        f = max(0.0, -poly.normal.x)
        v = side + (1.0 - side) * f
        for li in poly.loop_indices:
            col.data[li].color = (v, v, v, 1.0)


def _add(obj, region="outside", swatch="white", tint=None, faces=None, mat="baked"):
    K.add(obj, mat, region if mat == "baked" else "glow", swatch, tint=tint, faces=faces)
    _LOG.append((region if mat == "baked" else "glow", obj))
    return obj


# ----------------------------------------------------------------------------------------------
# Ground and road
# ----------------------------------------------------------------------------------------------

def ground():
    xs = [ROOM_X + 0.5, 32.0, 42.0, 50.0, 56.0, 60.0, ROAD["x0"], ROAD["x1"], 71.5, 74.0, 78.0, 82.0, 86.0,
          91.0, 97.0, 104.0, 112.0, 121.0, 132.0]
    ys = [-60.0 + 10.0 * j for j in range(19)]
    g = K.grid_plane("ground", xs, ys, zfn=_gz)
    sand, dark = _lin("#E4BD86"), _lin("#D2A06D")
    ratio = tuple(dark[i] / sand[i] for i in range(3))
    rx = (ROAD["x0"] + ROAD["x1"]) / 2

    def tint(co, n):
        w = 0.5 + 0.5 * noise.noise(Vector((co.x * 0.035, co.y * 0.035, 3.1)))
        w = _smooth(0.45, 0.8, w) * 0.85
        w = max(w, 0.7 * (1.0 - _smooth(4.0, 9.0, abs(co.x - rx))))        # dusty road shoulders
        v = 1.0 + 0.05 * noise.noise(Vector((co.x * 0.12, co.y * 0.12, 7.3)))
        c = _mix((1.0, 1.0, 1.0), ratio, w)
        far = _mix((1.0, 0.96, 0.9), (1.05, 1.04, 1.03), _smooth(66.0, 125.0, co.x))
        return (c[0] * v * far[0], c[1] * v * far[1], c[2] * v * far[2])
    _add(g, "outside", "sand", tint=tint)
    # road: asphalt with solid cream edge lines and a dashed yellow centre line
    ys_r = [-70.0 + 10.0 * j for j in range(21)]
    x0, x1 = ROAD["x0"], ROAD["x1"]
    crown = {x0 - 0.4: -0.06, x0 + 0.25: 0.1, rx: 0.17, x1 - 0.25: 0.1, x1 + 0.4: -0.06}
    road = K.grid_plane("road", sorted(crown), ys_r, zfn=lambda x, y: _gz(x, y) + crown[x])
    _add(road, "outside", "road", tint=lambda co, n: (1.0 + 0.04 * noise.noise(co * 0.2),) * 3)
    for xe in (ROAD["x0"] + 0.7, ROAD["x1"] - 0.7):
        ln = K.grid_plane("road_edge", [xe - 0.2, xe + 0.2], ys_r, zfn=lambda x, y: _gz(x, y) + 0.15)
        _add(ln, "outside", "trim")
    bm = bmesh.new()
    for j in range(-7, 14):
        y = j * 10.0
        q = [bm.verts.new((rx + dx, y + dy, _gz(rx + dx, y + dy) + 0.2)) for (dx, dy) in
             ((-0.24, -2.3), (0.24, -2.3), (0.24, 2.3), (-0.24, 2.3))]
        bm.faces.new(q)
    _add(K._to_obj("road_dash", bm), "outside", "road_line")


SHIELD = [(-1.0, 0.85), (-0.85, 1.0), (-0.32, 1.0), (0.0, 0.88), (0.32, 1.0), (0.85, 1.0), (1.0, 0.85), (0.96, 0.4),
          (0.86, 0.0), (0.62, -0.45), (0.32, -0.76), (0.0, -0.96), (-0.32, -0.76), (-0.62, -0.45), (-0.86, 0.0),
          (-0.96, 0.4)]


def _slab(name, pts2d, scale, depth):
    """Extruded flat outline in the XY plane (centred on z = 0)."""
    bm = bmesh.new()
    vs = [bm.verts.new((u * scale, v * scale, -depth / 2)) for (u, v) in pts2d]
    f = bm.faces.new(vs)
    ex = bmesh.ops.extrude_face_region(bm, geom=[f])
    top = [e for e in ex["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=top, vec=(0, 0, depth))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    o = K._to_obj(name, bm)
    for p in o.data.polygons:
        p.use_smooth = False
    return o


def route_shield(x, y):
    """A little US-66 highway shield on a post at the roadside."""
    g = _gz(x, y)
    post = K.rcyl("shield_post", 0.16, 5.0, (x + 0.3, y, g - 0.4), r=0.05, seg=8, steps=1)
    _add(post, "outside", "pole")
    cz = g + 4.6
    back = _slab("shield_border", SHIELD, 1.25, 0.16)
    _place_front(back, (x, y, cz))
    _add(back, "outside", "black_soft")
    face = _slab("shield_face", SHIELD, 1.08, 0.12)
    _place_front(face, (x - 0.06, y, cz))
    _add(face, "outside", "label")
    t = _text("shield_66", "66", 1.05, 1.5, extrude=0.04, offset=0.02, res=2)
    _place_front(t, (x - 0.2, y, cz - 0.1))
    _add(t, "outside", "black_soft")


# ----------------------------------------------------------------------------------------------
# The roadside stand: "FAMOUS FRANKS"
# ----------------------------------------------------------------------------------------------

def stand():
    st = STAND
    x, y, D, W, H = st["x"], st["y"], st["D"], st["W"], st["H"]
    z0 = _pad_z()
    f = x - D / 2                       # front face (toward the road and the kitchen)
    plinth = K.rbox("stand_plinth", (D + 0.7, W + 0.7, 1.1), (x, y, z0 + 0.35), r=0.3, seg=2)
    _add(plinth, "outside", "stand_red", tint=_gloss(0.25, 0.45))
    body = K.rbox("stand_body", (D, W, H), (x, y, z0 + H / 2), r=0.6, seg=3, step=3.4)
    _add(body, "outside", "stand_wall", tint=_gloss(0.12, 0.15, base=(1.03, 1.0, 0.94)))
    # side door (the -Y wall) so it reads as a building
    door = K.rbox("stand_door", (2.6, 0.24, 4.6), (x + 1.4, y - W / 2 - 0.08, z0 + 3.0), r=0.12, seg=2)
    _add(door, "outside", "cab_teal", tint=_gloss(0.2, 0.3))
    # service window: red frame, warm dark interior, chunky counter
    wz = z0 + 3.9
    frame = K.rbox("stand_winframe", (0.3, W - 4.0, 3.9), (f - 0.02, y, wz), r=0.3, seg=2)
    _add(frame, "outside", "stand_red", tint=_gloss(0.25, 0.45))
    inner = K.rbox("stand_window", (0.3, W - 5.0, 3.1), (f - 0.1, y, wz + 0.05), r=0.2, seg=2, steps=(None, None, 0.8))
    _add(inner, "outside", "wood_honey", tint=lambda co, n: (0.78 - 0.3 * _smooth(wz - 1.2, wz + 1.5, co.z),) * 3)
    ctr = K.rbox("stand_counter", (1.7, W - 3.4, 0.45), (f - 0.6, y, wz - 1.75), r=0.18, seg=2)
    _add(ctr, "outside", "cab_cream", tint=_gloss(0.2, 0.3))
    # counter props: squeeze bottles and a napkin box
    cz = wz - 1.75 + 0.22
    for (dy, sw) in ((-4.2, "bottle_mustard"), (-3.5, "bottle_ketchup")):
        bt = K.rcyl("stand_bottle", 0.26, 0.95, (f - 0.6, y + dy, cz), r=0.12, seg=10, steps=2)
        _add(bt, "outside", sw, tint=_gloss(0.3, 0.5))
        nz = K.rcyl("stand_nozzle", 0.09, 0.3, (f - 0.6, y + dy, cz + 0.95), r=0.04, seg=6, steps=1)
        _add(nz, "outside", sw)
    nb = K.rbox("stand_napkins", (0.6, 0.9, 0.6), (f - 0.6, y + 4.0, cz + 0.3), r=0.08, seg=1)
    _add(nb, "outside", "chrome", tint=_gloss(0.3, 0.6))
    # striped awning sloping down toward the road, with a scalloped valance
    n = 12
    sw = (W - 1.0) / n
    y0 = y - (W - 1.0) / 2
    ax0, ax1 = f + 0.2, f - 3.0
    az1, az0 = z0 + H - 0.9, z0 + H - 2.1
    aw = K.rbox("stand_awning", (abs(ax1 - ax0), W - 1.0, 0.3), ((ax0 + ax1) / 2, y, (az0 + az1) / 2), r=0.1, seg=1,
                cuts=(None, [y0 + k * sw for k in range(1, n)], None))
    for v in aw.data.vertices:
        tt = (ax0 - v.co.x) / (ax0 - ax1)
        v.co.z += (az0 - az1) * (tt - 0.5)
    aw.data.update()
    stripe = lambda c, nn: "stand_red" if math.floor((c.y - y0) / sw) % 2 == 0 else "stand_wall"
    _add(aw, "outside", faces=stripe)
    bm = bmesh.new()
    for k in range(n):
        cy = y0 + (k + 0.5) * sw
        ctr_v = bm.verts.new((ax1 - 0.02, cy, az0 - 0.1))
        ring = []
        for i in range(13):
            a = math.pi + math.pi * i / 12
            ring.append(bm.verts.new((ax1 - 0.02, cy + 0.5 * sw * math.cos(a), az0 - 0.1 + 0.62 * math.sin(a) * 0.9)))
        for i in range(12):
            bm.faces.new((ctr_v, ring[i + 1], ring[i]))
    sc = K._to_obj("stand_scallops", bm)
    _add(sc, "outside", faces=stripe)
    # roof with overhang
    roof = K.rbox("stand_roof", (D + 1.8, W + 1.8, 1.2), (x, y, z0 + H + 0.45), r=0.45, seg=2)
    _add(roof, "outside", "stand_red", tint=_gloss(0.25, 0.45))
    # roof sign: framed board with bold glowing letters and a row of bulbs
    sz = z0 + H + 2.45
    sb_w, sb_h = W - 1.5, 3.0
    sb = K.rbox("stand_signboard", (0.7, sb_w, sb_h), (f + 1.2, y, sz), r=0.4, seg=2)
    _add(sb, "outside", "sign_board")
    rim = S.tube("stand_signrim", [Vector((f + 1.2, py, pz)) for (py, pz) in _rrect_path(y, sz, sb_w + 0.3, sb_h + 0.3, 0.6, 3)],
                 0.42, segments=12, closed=True)
    _add(rim, "outside", "stand_red", tint=_gloss(0.25, 0.45))
    for sx in (-1, 1):
        leg = K.rbox("stand_signleg", (0.5, 0.6, 1.4), (f + 1.5, y + sx * (sb_w / 2 - 1.5), z0 + H + 0.8), r=0.15, seg=1)
        _add(leg, "outside", "pole")
    t = _text("stand_text", "FAMOUS FRANKS", 1.4, sb_w - 1.6, extrude=0.0, offset=0.035, res=6)
    _place_front(t, (f + 1.2 - 0.42, y, sz))
    _add(t, mat="glow", swatch="glow_sign")
    for k in range(9):
        by = y - (sb_w - 1.2) / 2 + (sb_w - 1.2) * k / 8
        bl = _bulb("stand_bulb", 0.2, (f + 1.2 - 0.44, by, sz + sb_h / 2 + 0.2), seg=12)
        _add(bl, mat="glow", swatch="glow_bulb", tint=_bulb_core)
    # a low front deck (a step off the plinth) that the two red stools stand on
    dk = K.rbox("stand_deck", (3.6, W - 1.6, 0.7), (f - 1.75, y, z0 - 0.05), r=0.25, seg=2)
    _add(dk, "outside", "cab_cream", tint=_gloss(0.15, 0.25, base=(0.95, 0.93, 0.9)))
    dz = z0 + 0.3
    for sy in (-3.2, 3.2):
        foot = K.rcyl("stool_foot", 0.5, 0.14, (f - 2.0, y + sy, dz - 0.02), r=0.06, seg=12, steps=1)
        _add(foot, "outside", "pole", tint=_gloss(0.3, 0.5))
        pole = K.rcyl("stool_pole", 0.14, 1.75, (f - 2.0, y + sy, dz + 0.1), r=0.05, seg=8, steps=1)
        _add(pole, "outside", "pole", tint=_gloss(0.3, 0.5))
        seat = K.rcyl("stool_seat", 0.75, 0.42, (f - 2.0, y + sy, z0 + 2.0), r=0.18, seg=14, steps=2)
        _add(seat, "outside", "stand_red", tint=_gloss(0.3, 0.55))


# ----------------------------------------------------------------------------------------------
# The pole sign: "BECKY'S" with a bulb-rimmed board, an EAT arrow and the giant spinning hot dog
# ----------------------------------------------------------------------------------------------

def sign_hotdog_parts(L=11.6):
    """Giant hot dog for the sign, centred at the origin, long axis along X: a split bun (two soft lobes hugging
    the frank's sides), an evenly capped glossy frank poking out of both ends and a smooth mustard squiggle
    that follows the frank's top."""
    parts = []
    bun_tint = lambda co, n: _mix((1.0, 0.97, 0.92), (0.93, 0.73, 0.5), _smooth(0.5, -0.25, n.z))
    for side in (-1, 1):
        lobe = S.capsule("sh_bun", 1.38, -L / 2, L / 2, segments=16, rings_cap=5, rings_mid=4)
        S.transform(lobe, (0, side * 1.02, -0.35), (0, 90, 0))
        parts.append((lobe, "bun", bun_tint))
    R, zf = 1.12, 0.72
    fr = S.capsule("sh_frank", R, -L / 2 - 1.6, L / 2 + 1.6, segments=18, rings_cap=5, rings_mid=4)
    S.transform(fr, (0, 0, zf), (0, 90, 0))
    parts.append((fr, "frank", _gloss_spin(0.5, 0.42, 0.2)))
    pts = []
    n = 40
    for i in range(n + 1):
        t = i / n
        xx = -L / 2 + 0.2 + (L - 0.4) * t
        yy = 0.5 * math.sin(t * math.pi * 2 * 3.5)
        pts.append(Vector((xx, yy, zf + math.sqrt(max(0.0, R * R - yy * yy)) + 0.1)))
    sq = S.tube("sh_mustard", pts, 0.28, segments=8, cap_rings=2)
    parts.append((sq, "bottle_mustard", _gloss_spin(0.35, 0.8, 0.2)))
    return parts


def sign():
    x, y = SIGN["x"], SIGN["y"]
    g = _gz(x, y)
    bw, bh, bd = 12.0, 4.6, 0.8
    bz = g + 4.3
    # twin posts behind the board, capped with red balls
    for sy in (-1, 1):
        py = y + sy * (bw / 2 - 2.2)
        post = K.rcyl("sign_post", 0.36, bz + bh / 2 - 0.8 - g + 0.8, (x + bd / 2 + 0.3, py, g - 0.8), r=0.2, seg=10, steps=2)
        _add(post, "outside", "pole", tint=_gloss(0.3, 0.6))
    board = K.rbox("sign_board", (bd, bw, bh), (x, y, bz), r=0.35, seg=2)
    _add(board, "outside", "sign_board")
    rim = S.tube("sign_rim", [Vector((x, py, pz)) for (py, pz) in _rrect_path(y, bz, bw + 0.1, bh + 0.1, 0.9, 4)],
                 0.55, segments=16, closed=True)
    _add(rim, "outside", "stand_red", tint=_gloss(0.3, 0.55))
    # BECKY'S: chunky glowing letters on a red outline
    t = _text("sign_text", "BECKY'S", 2.3, bw - 2.6, extrude=0.08, offset=0.015, res=8)
    _place_front(t, (x - bd / 2 - 0.2, y, bz - 0.05))
    _add(t, mat="glow", swatch="glow_sign")
    _shade_glow_letters(t)
    ol = _text("sign_text_ol", "BECKY'S", 2.3, bw - 2.6, extrude=0.03, offset=0.062, res=8, fit="sign_text")
    _place_front(ol, (x - bd / 2 - 0.07, y, bz - 0.05))
    _add(ol, "outside", "stand_red")
    # marquee bulbs around the rim
    path = _rrect_path(y, bz, bw + 0.1, bh + 0.1, 0.9, 12)
    seglen = [math.dist(path[i], path[(i + 1) % len(path)]) for i in range(len(path))]
    per = sum(seglen)
    nb = 22
    acc, i = 0.0, 0
    for k in range(nb):
        target = per * (k + 0.5) / nb
        while acc + seglen[i] < target:
            acc += seglen[i]
            i += 1
        u = (target - acc) / seglen[i]
        a, b = path[i], path[(i + 1) % len(path)]
        py, pz = a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u
        bl = _bulb("sign_bulb", 0.28, (x - 0.57, py, pz), seg=16)
        _add(bl, mat="glow", swatch="glow_bulb", tint=_bulb_core)
    # spindle + the giant spinning hot dog
    top = bz + bh / 2 + 0.55
    sp = K.rcyl("sign_spindle", 0.26, 1.2, (x, y, top - 0.2), r=0.08, seg=10, steps=1)
    _add(sp, "outside", "pole")
    cup = K.rcyl("sign_cup", 0.7, 0.35, (x, y, top + 0.8), r=0.15, seg=16, steps=2)
    _add(cup, "outside", "stand_red", tint=_gloss(0.3, 0.55))
    pivot = Vector((x, y, top + 2.85))
    parts = sign_hotdog_parts()
    for p, sw, tint in parts:
        S.transform(p, pivot, (0, 0, 20))
        P.part(p, sw, tint=tint)
    P.anim("anim_sign_hotdog", [p for p, _s, _t in parts], pivot, {"spin_axis": [0, 0, 1], "spin_rate": 0.7, "units": "rad/s"},
           light="vertical")
    for p, _s, _t in parts:
        _LOG.append(("anim", p))


# ----------------------------------------------------------------------------------------------
# Cacti: soft ribbed saguaros with rounded tips (detail scales with distance)
# ----------------------------------------------------------------------------------------------

def _saguaro(x, y, h, r, arms, seg, ribs, flower=False):
    z0 = _gz(x, y) - 0.6
    prof = S.capsule_profile(r, z0 - r, z0 + h, rings_cap=4 if seg > 12 else 2, rings_mid=4,
                             radius_fn=lambda t: 1.0 - 0.1 * t)
    tr = S.lathe("cactus", prof, segments=seg, cap_bottom=False, cap_top=False)
    if ribs:
        for v in tr.data.vertices:
            th = math.atan2(v.co.y, v.co.x)
            k = 1.0 + 0.085 * math.cos(ribs * th) * min(1.0, math.hypot(v.co.x, v.co.y) / (0.6 * r))
            v.co.x *= k
            v.co.y *= k
        tr.data.update()
    S.transform(tr, (x, y, 0))
    _add(tr, "outside", "cactus", tint=_gloss(0.18, 0.3, base=lambda co, n: (0.9, 0.93, 0.88) if co.z < z0 + 0.8 else (1.0, 1.0, 1.0)))
    for (ang, hf, out, up, ar) in arms:
        a = math.radians(ang)
        d = Vector((math.cos(a), math.sin(a), 0))
        hz = z0 + h * hf
        base = Vector((x, y, hz))
        pts = [base, base + d * (r + out * 0.55) + Vector((0, 0, 0.05)), base + d * (r + out) + Vector((0, 0, ar * 1.2)),
               base + d * (r + out) + Vector((0, 0, up))]
        arm = S.tube("cactus_arm", S.catmull_rom(pts, samples=7 if seg > 12 else 6), ar,
                     segments=10 if seg > 12 else 8, radius_fn=lambda t: 1.0 - 0.1 * t, cap_rings=3 if seg > 12 else 2)
        _add(arm, "outside", "cactus", tint=_gloss(0.18, 0.3))
    if flower:
        fl = K.sphere("cactus_flower", (0.36, 0.36, 0.24), (x + 0.12, y - 0.1, z0 + h + 0.02), seg=10, rings=4)
        _add(fl, "outside", "toy_pink")


def cacti():
    hero = dict(seg=16, ribs=8)
    mid = dict(seg=10, ribs=5)
    lo = dict(seg=8, ribs=0)
    specs = [
        (87.0, 54.0, 8.0, 0.76, [(-80, 0.5, 1.2, 3.0, 0.48), (100, 0.36, 1.1, 2.5, 0.45)], hero, True),
        (81.0, -9.0, 8.5, 0.78, [(-100, 0.42, 1.3, 3.4, 0.48), (80, 0.55, 1.2, 2.6, 0.45)], hero, True),
        (104.0, 30.0, 7.0, 0.68, [(80, 0.5, 1.1, 2.6, 0.42)], mid, True),
        (106.0, -16.0, 7.0, 0.68, [(-90, 0.45, 1.1, 2.6, 0.42)], mid, False),
        (118.0, 46.0, 6.0, 0.62, [(90, 0.5, 1.0, 2.2, 0.4)], lo, True),
        (114.0, 6.0, 5.5, 0.6, [(-90, 0.5, 1.0, 2.0, 0.4)], lo, False),
    ]
    for (x, y, h, r, arms, q, fl) in specs:
        _saguaro(x, y, h, r, arms, q["seg"], q["ribs"], flower=fl)
    # a few smooth desert boulders
    rnd = K.rng(77)
    for i, (x, y, s) in enumerate([(73.0, 20.0, 0.9), (71.0, 45.0, 1.2), (86.0, 22.0, 0.8), (101.0, 20.0, 1.3)]):
        rk = K.sphere("rock", (s * 1.4, s * 1.1, s * 0.75), (0, 0, 0), seg=12, rings=6)
        for v in rk.data.vertices:
            v.co *= 1.0 + 0.12 * noise.noise(v.co * 0.9 + Vector((i * 4.0, 0, 0)))
        rk.data.update()
        S.transform(rk, (x, y, _gz(x, y) + s * 0.12), (0, 0, rnd.uniform(0, 180)))
        _add(rk, "outside", "mesa_light", tint=(0.95 + 0.1 * rnd.random(),) * 3)
    # little round barrel cacti for rhythm in the midground
    for (x, y, s) in [(73.0, 11.0, 0.8), (100.0, 43.0, 1.0), (108.0, 19.0, 0.9)]:
        bc = S.ellipsoid("barrel", (s, s, s * 1.15), segments=10, rings=6)
        for v in bc.data.vertices:
            th = math.atan2(v.co.y, v.co.x)
            k = 1.0 + 0.08 * math.cos(5 * th)
            v.co.x *= k
            v.co.y *= k
        bc.data.update()
        S.transform(bc, (x, y, _gz(x, y) + s * 0.7))
        _add(bc, "outside", "cactus", tint=_gloss(0.18, 0.3, base=(0.92, 1.0, 0.9)))


# ----------------------------------------------------------------------------------------------
# Backdrop: mesas, ridge, clouds, sky (procedural colour, unbaked)
# ----------------------------------------------------------------------------------------------
LDIR = Vector((-0.5, 0.42, 0.76)).normalized()     # soft "toy" light from the viewer's upper left
HAZE = _lin("#F3D9C0")


MESA_BANDS = [(0.0, "#C27650"), (0.255, "#A7593C"), (0.315, "#D68F62"), (0.575, "#AE6141"), (0.635, "#CA8257"),
              (0.885, "#E1A878")]
MESA_PROF = [(1.14, -0.25), (1.0, 0.1), (0.86, 0.22), (0.81, 0.255), (0.8, 0.315),
             (0.765, 0.575), (0.76, 0.635), (0.74, 0.885), (0.72, 0.95), (0.67, 0.99), (0.55, 1.0),
             (0.0, 1.0)]


def _mesa_col(z0, h, haze):
    bands = [(u, _lin(c)) for (u, c) in MESA_BANDS]

    def fn(co, n):
        u = (co.z - z0) / h
        c = bands[0][1]
        for (u0, cc) in bands:
            if u >= u0 - 1e-3:
                c = cc
        lam = 0.62 + 0.52 * max(0.0, n.dot(LDIR)) + 0.08 * n.z
        c = (c[0] * lam, c[1] * lam, c[2] * lam)
        c = _mix(c, HAZE, haze + 0.12 * (1.0 - max(0.0, min(1.0, u))))
        return _half(c)
    return fn


def mesas():
    """Near layer of flat-topped buttes with soft rounded rims and darker strata stripes."""
    specs = [(-22.0, 116.0, 22.0, 11.0, 13.0), (-3.0, 114.0, 26.0, 12.0, 18.0), (17.0, 118.0, 30.0, 13.0, 21.0),
             (37.0, 112.0, 20.0, 10.0, 14.0), (56.0, 116.0, 28.0, 12.0, 19.0)]
    for i, (ang, R, w, d, h) in enumerate(specs):
        a = math.radians(ang)
        cx, cy = R * math.cos(a), R * math.sin(a)
        z0 = _rise(cx, cy) - 1.0
        prof = [(rr, z0 + zz * h) for (rr, zz) in MESA_PROF]
        m = S.lathe("mesa", prof, segments=12, cap_bottom=False, cap_top=False)
        for v in m.data.vertices:
            k = 1.0 + 0.07 * noise.noise(Vector((v.co.x * 0.9 + i * 3.0, v.co.y * 0.9, 0.5)))
            v.co.x *= k
            v.co.y *= k
        S.transform(m, (0, 0, 0), (0, 0, 0), (d * 0.5, w * 0.5, 1.0))
        S.transform(m, (cx, cy, 0), (0, 0, ang))
        _add(m, "backdrop", "sky", tint=_mesa_col(z0, h, 0.06 + 0.005 * (R - 112)))


def ridge():
    """Far hazy skyline ribbon (flat-topped mesas and soft hills) hiding the ground/sky seam."""
    R = 127.0
    a0, a1, n = -60.0, 100.0, 70
    mes = [(-40.0, 9.0, 7.0), (-14.0, 6.0, 9.0), (6.0, 12.0, 6.0), (28.0, 8.0, 10.0), (62.0, 10.0, 8.0), (86.0, 7.0, 9.0)]

    def top(a):
        hgt = 2.2 + 1.1 * math.sin(math.radians(a) * 7.0) + 0.8 * math.sin(math.radians(a) * 17.0 + 1.0)
        for (c, half, H) in mes:
            dd = abs(a - c)
            hgt = max(hgt, H * (1.0 - _smooth(half - 1.6, half + 1.2, dd)))
        return hgt
    bm = bmesh.new()
    cols = []
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n
        ar = math.radians(a)
        cx, cy = R * math.cos(ar), R * math.sin(ar)
        base = _rise(cx, cy)
        zs = [base - 22.0, base - 1.0, base + top(a)]
        cols.append([bm.verts.new((cx, cy, z)) for z in zs])
    for i in range(n):
        for j in range(2):
            bm.faces.new((cols[i][j], cols[i + 1][j], cols[i + 1][j + 1], cols[i][j + 1]))
    obj = K._to_obj("ridge", bm)
    lo_c, hi_c = _lin("#D8A58E"), _lin("#E7BFA6")

    def fn(co, n_):
        b = _rise(co.x, co.y)
        u = max(0.0, min(1.0, (co.z - b) / 12.0))
        return _half(_mix(lo_c, hi_c, u))
    _add(obj, "backdrop", "sky", tint=fn)


def clouds():
    """Soft cartoon clouds: overlapping puff discs facing the room, flat-bottomed, white tops."""
    Rc = 130.0
    puffs = [(-1.7, 0.0, 0.95), (-0.6, 0.55, 1.3), (0.75, 0.42, 1.15), (1.75, 0.0, 0.85), (0.05, -0.2, 1.05)]
    specs = [(-18.0, 20.0, 5.0), (4.0, 30.0, 6.5), (22.0, 17.0, 5.5), (40.0, 27.0, 6.0), (58.0, 15.0, 4.6),
             (76.0, 24.0, 5.5), (-40.0, 26.0, 5.0)]
    top_c, bot_c = _lin("#FFFDF8"), _lin("#F1D9CC")
    for ci, (ang, zc, s) in enumerate(specs):
        bm = bmesh.new()
        a = math.radians(ang)
        t = Vector((-math.sin(a), math.cos(a), 0.0))
        nrm = Vector((-math.cos(a), -math.sin(a), 0.0))
        base_z = zc - 0.45 * s
        for k, (u, v, r) in enumerate(puffs):
            c = Vector((Rc * math.cos(a), Rc * math.sin(a), 0.0)) + t * (u * s * 1.15) + nrm * (k * 0.25)
            cz = zc + v * s
            ctr_v = bm.verts.new((c.x, c.y, max(base_z, cz)))
            ring = []
            for i in range(14):
                p = 2 * math.pi * i / 14
                rr = r * s
                ring.append(bm.verts.new(c + t * (rr * math.cos(p)) + Vector((0, 0, max(base_z, cz + rr * math.sin(p)) ))))
            for i in range(14):
                bm.faces.new((ctr_v, ring[i], ring[(i + 1) % 14]))
        obj = K._to_obj("cloud", bm)
        for p in obj.data.polygons:
            p.use_smooth = True
        span = 1.9 * s

        def fn(co, n_, zc=zc, span=span, base_z=base_z):
            u = max(0.0, min(1.0, (co.z - base_z) / span))
            c = _mix(bot_c, top_c, _smooth(0.0, 0.75, u))
            return _half(c)
        _add(obj, "backdrop", "sky", tint=fn)


def sky():
    """Cylindrical sky around the room (inside the camera's far plane) with a warm-horizon gradient."""
    cx, cy, R = 0.0, 0.0, SKY_R
    segs = 20
    zs = [-40.0, -4.0, 0.0, 4.0, 9.0, 15.0, 22.0, 30.0, 40.0, 54.0, 110.0]
    bm = bmesh.new()
    grid = []
    for i in range(segs + 1):
        a = math.radians(-65 + 170 * i / segs)
        grid.append([bm.verts.new((cx + R * math.cos(a), cy + R * math.sin(a), z)) for z in zs])
    for i in range(segs):
        for j in range(len(zs) - 1):
            bm.faces.new((grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]))
    obj = K._to_obj("sky", bm)
    stops = [(-4.0, _lin("#F9DDB9")), (6.0, _lin("#F8E7CC")), (16.0, _lin("#D9EBEA")), (30.0, _lin("#B5DAEC")),
             (55.0, _lin("#97C9E8")), (100.0, _lin("#86BDE4"))]

    def grad(co, n):
        z = co.z
        if z <= stops[0][0]:
            return _half(stops[0][1])
        for (z0, c0), (z1, c1) in zip(stops, stops[1:]):
            if z <= z1:
                return _half(_mix(c0, c1, _smooth(z0, z1, z)))
        return _half(stops[-1][1])
    _add(obj, "backdrop", "sky", tint=grad)
    obj["k_procedural"] = True
    SKY_OBJS.append(obj)


def ceiling():
    """Flat ceiling (never seen by the game camera; here for free/debug cameras). Unbaked, casts nothing."""
    from kcommon import CEIL_Z, ROOM_Y
    xs = [-ROOM_X + 8.0 * i for i in range(7)]
    ys = [-ROOM_Y + 7.0 * j for j in range(7)]
    c = K.grid_plane("ceiling", xs, list(reversed(ys)), CEIL_Z)
    K.add(c, "baked", "backdrop", "wall", tint=(0.4, 0.38, 0.35))
    SKY_OBJS.append(c)


def build():
    _LOG.clear()
    ceiling()
    ground()
    stand()
    sign()
    route_shield(ROAD["x0"] - 1.4, 17.0)
    cacti()
    mesas()
    ridge()
    clouds()
    sky()
    tot = {}
    for reg, o in _LOG:
        tot[reg] = tot.get(reg, 0) + K.tri_count(o)
    B.log("koutside tris: " + ", ".join(f"{k} {v}" for k, v in sorted(tot.items())) + f"  total {sum(tot.values())}")
