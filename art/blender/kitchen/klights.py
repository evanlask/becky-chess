"""klights: festoon strings of glowing party bulbs along the island counter and the far-wall counters.

Festoon party lights in the vinyl-toy style: a soft rubber cord that swags (parabolic catenary) between
chrome eye brackets screwed into the counter-top lips, with round globe bulbs hanging plumb from rubber
socket caps. Each string is routed with clearance from the furniture around it (the island string is held
in front of the stove's knobs and oven bar; the wall strings clear the drawer pulls).

Bulb shading (kitchen_glow is unlit: palette x Col x intensity): the globes use the white swatch and carry
their whole colour in Col, so each bulb gets a pale hot core facing the players that deepens to a saturated
rim and dims towards the neck, plus a small white specular "window" patch, which reads as lit glass.

Materials: cord + sockets + brackets are kitchen_baked (rubber / chrome); bulbs are kitchen_glow (white).
Anchor positions come from kfurniture's fixed layout (ISLAND, wall counter runs).
"""
from __future__ import annotations

import math

from mathutils import Vector

import kcommon as K
import kfurniture as F
from kcommon import COUNTER_Z, ROOM_Y

S = K.S
UP = Vector((0.0, 0.0, 1.0))


def _lin(hx):
    def c(v):
        v = int(v, 16) / 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return Vector((c(hx[1:3]), c(hx[3:5]), c(hx[5:7])))


# bulb colour run: mostly warm white, with coral, amber and teal accents (the kitchen glow swatch hues)
HUES = {"bulb": _lin("#FFD58C"), "coral": _lin("#FF6650"), "amber": _lin("#FF8A3D"), "teal": _lin("#7FF0E0")}
RUN = ["bulb", "coral", "bulb", "amber", "bulb", "teal"]

# detail levels: globe radial segs / arc rings, socket segs, cord segs + sample step, bracket segs
DETAIL = {
    "hero": dict(bulb=18, arc=8, sock=10, wire=6, step=0.3, hook=5, eye=7, arm=4, ros=8, R=0.255, fillet=True, hl=8,
                 caps=True),
    "wall": dict(bulb=14, arc=5, sock=8, wire=4, step=0.6, hook=4, eye=4, arm=2, ros=5, R=0.27, fillet=False, hl=6,
                 caps=False),
}
WIRE_R = {"hero": 0.05, "wall": 0.055}
NECK_R = 0.078


def _globe_profile(det):
    """Round festoon globe (r, z) bottom -> top, z relative to the socket mouth; short neck tucks inside."""
    R = det["R"]
    th_max = math.pi - math.asin(1.3 * NECK_R / R)
    cz = -0.065 + R * math.cos(th_max)          # arc top sits just under the mouth
    prof = []
    n = det["arc"]
    for i in range(n + 1):
        th = th_max * i / n
        prof.append((R * math.sin(th), cz - R * math.cos(th)))
    prof[0] = (0.0, prof[0][1])
    if det["fillet"]:
        prof.append((NECK_R * 1.06, -0.035))
    prof.append((NECK_R, 0.035))
    return prof, cz


# Rubber socket cap (r, z) bottom -> top relative to the socket mouth; the dome hugs the cord.
_SOCKET = {
    "hero": [(0.07, 0.0), (0.114, 0.0), (0.114, 0.045), (0.098, 0.17), (0.06, 0.236), (0.0, 0.256)],
    "wall": [(0.07, 0.0), (0.118, 0.0), (0.106, 0.16), (0.0, 0.25)],
}
SOCKET_H = 0.25


def _smooth(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def _shade(hue, view):
    """Glass shading for a globe: pale hot core facing `view`, saturated deeper rim, dim neck."""
    mx = max(hue)
    sat = Vector([(c / mx) ** 1.25 for c in hue])
    core = hue.lerp(Vector((1.0, 1.0, 1.0)), 0.38)
    rim = sat * 0.66

    def fn(n, zf):
        f = max(0.0, n.dot(view))
        w = f ** 0.9
        c = rim.lerp(core, w)
        # a touch brighter low in the belly, dimming into the neck
        c = c * (1.0 - 0.42 * _smooth(0.62, 1.0, zf)) * (1.0 + 0.06 * (1.0 - zf))
        return Vector([min(1.0, x) for x in c])
    return fn


def _bulb(top, k, region, det, view, offset=0):
    """Socket + globe hanging plumb, the socket's dome touching the cord point `top`."""
    mouth = top - UP * SOCKET_H
    hue = HUES[RUN[(k + offset) % len(RUN)]]
    shade = _shade(hue, view)
    prof, cz = _globe_profile(det)
    blen = -prof[0][1]
    g = S.lathe("bulb", prof, segments=det["bulb"], cap_bottom=False, cap_top=False, phase=0.37 * k)
    S.transform(g, mouth)
    K.add(g, "glow", "glow", "white", tint=lambda co, n: tuple(shade(n, (co.z - (mouth.z - blen)) / blen)))
    # specular window: a small patch on the globe up and to the left of the view direction, white at its
    # centre and matching the glass shading at its edge so it blends in
    c = mouth + UP * cz
    side = view.cross(UP).normalized()
    hd = (view + UP * 0.62 + side * 0.32).normalized()
    u = side
    v = (UP - hd * hd.dot(UP)).normalized()
    R = det["R"] * 1.05                   # floats clear of the globe facets
    nr = det["hl"]
    rings = [(0.13, 0.2, 0.78), (0.27, 0.38, 0.0)] if det["fillet"] else [(0.2, 0.3, 0.0)]
    verts = [c + hd * R]
    cols = [Vector((1.0, 1.0, 1.0))]
    for ex, ey, wmix in rings:
        for j in range(nr):
            ps = math.tau * j / nr
            dvec = (hd + u * (ex * math.cos(ps)) + v * (ey * math.sin(ps))).normalized()
            verts.append(c + dvec * R)
            base = shade(dvec, ((c + dvec * R).z - (mouth.z - blen)) / blen)
            cols.append(base.lerp(Vector((1.0, 1.0, 1.0)), wmix))
    faces = [(0, 1 + j, 1 + (j + 1) % nr) for j in range(nr)]
    for r in range(len(rings) - 1):
        a0, b0 = 1 + r * nr, 1 + (r + 1) * nr
        faces += [(a0 + j, b0 + j, b0 + (j + 1) % nr, a0 + (j + 1) % nr) for j in range(nr)]
    hl = _mesh("bulb_hl", verts, faces)
    lut = [(vv.copy(), cc) for vv, cc in zip(verts, cols)]

    def hl_col(co, n):
        return tuple(min(lut, key=lambda e: (e[0] - co).length_squared)[1])
    K.add(hl, "glow", "glow", "white", tint=hl_col)
    s = S.lathe("lights_socket", _SOCKET["hero" if det["fillet"] else "wall"], segments=det["sock"],
                cap_bottom=False, cap_top=False)
    S.transform(s, mouth)
    K.add(s, "baked", region, "rubber", tint=_cord_tint)


def _mesh(name, verts, faces):
    import bpy
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in me.polygons:
        p.use_smooth = True
    return obj


def _cord_tint(co, n):
    """Soft roundness on the rubber: a little lighter on top, darker underneath."""
    v = 0.74 + 0.26 * (0.5 + 0.5 * n.z)
    return (v, v, v)


def _hook(a, region, det, wr):
    """Chrome eye bracket: a rosette on the counter lip, a gently drooping arm out to the cord, and an eye
    that loops round the cord (the cord threads through it)."""
    w, n, d = a["w"], a["n"], a["d"]
    re = wr + 0.04
    h0 = 0.19 if det["caps"] else 0.15          # arm root height above the cord (a swan-neck droop)
    base = w - n * d + UP * h0

    def P(out, up):
        return w - n * d + n * out + UP * up

    pts = [P(-0.02, h0), P(0.06, h0)]
    # cubic from the root (heading out) down onto the top of the eye (heading out)
    p0, p1, p2, p3 = Vector((0.06, h0)), Vector((0.06 + (d - 0.06) * 0.45, h0)), Vector((d - (d - 0.06) * 0.45, re)), Vector((d, re))
    ns = det["arm"]
    for i in range(1, ns + 1):
        t = i / ns
        q = p0 * (1 - t) ** 3 + p1 * 3 * t * (1 - t) ** 2 + p2 * 3 * t * t * (1 - t) + p3 * t ** 3
        pts.append(P(q.x, q.y))
    ne = det["eye"]
    for i in range(1, ne + 1):
        th = math.radians(330.0 * i / ne)
        pts.append(w + (n * math.sin(th) + UP * math.cos(th)) * re)
    hk = S.tube("lights_hook", pts, 0.029, segments=det["hook"], caps=det["caps"], cap_rings=2,
                radius_fn=lambda t: 1.3 - 0.5 * t)
    K.add(hk, "baked", region, "chrome")
    # the rosette stands out of the lip along n (it was built along +Y, so on the +Y runs it sat buried in
    # the counter and its face shared the hook's plane)
    ros = K.rcyl("lights_rosette", 0.085, 0.045, base + n * (0.045 if n.y < 0 else 0.0), r=0.02, seg=det["ros"],
                 steps=1, axis="Y", bottom=n.y < 0, top=n.y >= 0)   # open end against the lip
    K.add(ros, "baked", region, "chrome")


def string_lights(anchors, sags=0.6, spacing=1.0, region="near", detail="hero", view=None, offset=0, tail=0.4,
                  skip=(), counts=None, no_hook=()):
    """Festoon string through `anchors` [{w: cord point, n: outward normal of the mounting face, d: standoff}],
    swagging `sags` (one value or one per span) between them, a bulb every ~`spacing` along each span (never
    near a bracket; `counts` overrides the number per span). `skip` lists span indices that carry no bulbs.
    `tail` is one length or (start, end); 0 ends the cord at the eye (where it joins another strand).
    `no_hook` lists anchor indices whose bracket another strand already draws (a shared eye)."""
    det = DETAIL[detail]
    wr = WIRE_R[detail]
    view = (view or Vector((0.15, -0.85, 0.5))).normalized()
    ws = [Vector(a["w"]) for a in anchors]
    for a, w in zip(anchors, ws):
        a["w"] = w
        a["n"] = Vector(a.get("n", (0, -1, 0)))
    if not isinstance(sags, (list, tuple)):
        sags = [sags] * (len(ws) - 1)
    wire = []
    bulbs = []
    for si, (a, b, sag) in enumerate(zip(ws[:-1], ws[1:], sags)):
        L = (b - a).length
        seg_n = max(8, int(math.ceil(L / det["step"])))
        for i in range(0 if not wire else 1, seg_n + 1):
            t = i / seg_n
            p = a.lerp(b, t)
            p.z -= sag * 4.0 * t * (1.0 - t)
            wire.append(p)
        if si in skip:
            continue
        # bulbs keep `clear` from a bracket that has one (e.g. over a drawer pull), else half a pitch
        ca, cb = anchors[si].get("clear"), anchors[si + 1].get("clear")
        use = L - (ca or 0.0) - (cb or 0.0)
        k_free = (ca is None) + (cb is None)          # ends that take a half pitch
        nb = counts[si] if counts else max(1, int(round(use / spacing + (1.0, 0.5, 0.0)[k_free])))
        if ca is None and cb is None:
            pos = [L * (i + 0.5) / nb for i in range(nb)]
        elif ca is not None and cb is not None:
            pos = [ca + use * (i / (nb - 1) if nb > 1 else 0.5) for i in range(nb)]
        else:
            pitch = use / (nb - 0.5)
            pos = [(ca + i * pitch) if ca is not None else (pitch * 0.5 + i * pitch) for i in range(nb)]
        for sp in pos:
            t = sp / L
            p = a.lerp(b, t)
            p.z -= sag * 4.0 * t * (1.0 - t)
            bulbs.append(p)
    # short tails past the end brackets, drooping in a smooth curve
    def tail_pts(w0, w1, tail):
        d0 = w0 - w1
        d0.z = 0.0
        d0.normalize()
        out = []
        for i in range(1, 6):
            s = tail * i / 5
            out.append(w0 + d0 * s - UP * (s * s * 1.1))
        return out
    t0, t1 = tail if isinstance(tail, (list, tuple)) else (tail, tail)
    wire = (list(reversed(tail_pts(ws[0], ws[1], t0))) if t0 else []) + wire + (tail_pts(ws[-1], ws[-2], t1) if t1 else [])
    cord = S.tube("lights_wire", wire, wr, segments=det["wire"], caps=True, cap_rings=2)
    K.add(cord, "baked", region, "rubber", tint=_cord_tint)
    for k, p in enumerate(bulbs):
        _bulb(p - UP * wr * 0.35, k, region, det, view, offset)
    for k, a in enumerate(anchors):
        if k not in no_hook:
            _hook(a, region, det, wr)
    return len(bulbs)


def _row(xs, y, z, n, d, clear=None):
    clear = clear or {}
    return [dict(w=(x, y, z), n=n, d=d, clear=clear.get(k)) for k, x in enumerate(xs)]


def lights_all():
    # Stove block (the +Y run, seen from the Mustard seat): eye brackets in the counter lips either side of
    # the stove; the cord is held 0.45 in front of the lips so the globes clear the stove's knobs (0.43 proud
    # of the run front) and hang above its oven bar (0.8 proud, top z -0.52).
    i = F.ISLAND
    lip = i["y0"] - 0.445                  # counter-top front face
    yw = i["y0"] - 0.9                     # cord line
    zh = COUNTER_Z - 0.27
    # the stove is 7.6 wide (sx0..sx0+sw); brackets at the pantry end, either side of the stove
    sx0, sx1 = i["sx0"], i["sx0"] + i["sw"]
    string_lights(_row([i["x0"] + 0.3, sx0 - 0.35, sx1 + 0.35], yw, zh, (0, -1, 0), lip - yw),
                  sags=[0.38, 0.78], counts=[3, 8], detail="hero", offset=0, region="north", tail=(0.14, 0.0))
    # the hero strand ends without a drooping tail right of the stove (it would read as plugged into the
    # drawer front); the +Y festoon starts from the same eye, so the string runs on unbroken to the +X end.
    join = (sx1 + 0.35, yw, zh)
    # Wall festoons along the counters' front lips, either side of the stove block on +Y and along the pass
    # on -Y, over the pass. Drawer pulls stand 0.05 proud of the lips, so
    # the cord is held 0.42 out; brackets sit right above top-drawer pulls (section centres) or at bay edges.
    lip_n = (ROOM_Y - F.D_WALL) - 0.445
    lip_s = -lip_n
    zw = COUNTER_Z - 0.27
    walls = [
        # region, x of the brackets, which of them sit over a pull (clearance), cord y, facing, view, colour offset
        # +Y: right of the stove block, over the section centres (the neon hangs above the first two spans)
        # starts at the hero strand's stove-right eye (index 0, drawn by the hero strand)
        ("north", [join[0], -3.66, 1.44, 6.54, 11.64, 16.92], {1: 1.4, 2: 1.4, 3: 1.4, 4: 1.4, 5: 1.4}, lip_n - 0.42, (0, -1, 0),
         Vector((0.1, -0.9, 0.35)), 2),
        # -Y: section centres (edges -16.5, -12.4, -8.4, -3.7, 1.0, 5.5, 10.5, 15, 19.5)
        ("south", [-14.45, -10.4, -6.05, -1.35, 3.25, 8.0, 12.75, 17.25], {k: 1.4 for k in range(8)},
         lip_s + 0.42, (0, 1, 0), Vector((0.1, 0.9, 0.35)), 1),
    ]
    for region, xs, clear, yw, nrm, view, off in walls:
        sags = [0.085 * abs(b - a) for a, b in zip(xs[:-1], xs[1:])]
        row = _row(xs, yw, zw, nrm, 0.42, clear)
        joined = region == "north"
        if joined:
            row[0]["w"] = join                    # the shared eye (same cord point as the hero strand's end)
        # short tucks past the end brackets (the 0.35 droops ended in mid-air in front of the doors)
        string_lights(row, sags=sags, spacing=1.35, region=region, detail="wall", view=view, offset=off,
                      tail=(0.0 if joined else 0.14, 0.14), no_hook=(0,) if joined else ())
