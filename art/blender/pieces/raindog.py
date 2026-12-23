"""Raindog: the "hot-dog rain" easter-egg prop (type D). Drawn as a three.js InstancedMesh.

A classic cartoon hot dog lying on its side: a soft split bun with a crust gradient (like the King's)
and a sausage whose ends curve up a little and poke out past the bun. Team cues: Mustard = grilled
brat with grill slashes and a mustard zigzag; Ketchup = pink frank with a ketchup zigzag.
Long axis along X, origin at the center of the bottom (lowest point z = 0). No eyes, no pedestal,
every part on `body` (instancing ignores skinning). Height 0.32, length ~0.80.
"""
from __future__ import annotations

import math

from mathutils import Vector, noise

import bclib as B
import piece_palette as PP
import shapes as S
from piece import PieceBuilder, fit_height

H = 0.32
SAUS_R = 0.064
SAUS_HALF = 0.400          # half length (tip to tip, before the bend)
SAUS_Z = 0.178             # sausage axis height at the middle
SAUS_BEND = 0.018          # ends rise by this much


def saus_axis_z(x):
    return SAUS_Z + SAUS_BEND * (x / SAUS_HALF) ** 2


BUN_L, BUN_W, BUN_H = 0.330, 0.162, 0.122   # half extents (X, Y, Z/2)


def build_bun(pb):
    """A clean UV-lathed bun (poles at the heels), its split carved by a smooth displacement rather than a
    boolean + remesh, so the lips stay round and the surface shades smoothly at a low triangle count."""
    seg, rings = 34, 20
    prof = []
    for i in range(rings + 1):
        th = -math.pi / 2 + math.pi * i / rings
        c = max(0.0, math.cos(th))
        prof.append((c ** 0.72, math.sin(th)))          # chunkier heels than an ellipsoid
    prof[0] = (0.0, -1.0)
    prof[-1] = (0.0, 1.0)
    bun = S.lathe("d_bun", prof, segments=seg, cap_bottom=False, cap_top=False)
    for v in bun.data.vertices:
        x, y, z = v.co
        # angle around the long axis, measured from the top; packed towards the top where the split is
        t = math.atan2(y, x)
        t = t - 0.45 * math.sin(t)
        r = math.hypot(x, y)
        cx, cy = r * math.cos(t), r * math.sin(t)
        X, Y, Z = z * BUN_L, -cy * BUN_W, cx * BUN_H + BUN_H   # a proper rotation (keeps the normals out)
        if Z < 0.03:                                      # flat-ish underside: it sits (and bounces) like a bun
            Z = 0.03 - (0.03 - Z) * 0.55
        top = S.smoothstep(BUN_H * 0.95, BUN_H * 1.75, Z)
        fade = 1.0 - 0.55 * S.smoothstep(0.20, 0.33, abs(X))
        drop = 0.098 * math.exp(-(Y / 0.060) ** 2) * top * fade
        lip = 0.034 * math.exp(-((abs(Y) - 0.092) / 0.032) ** 2) * top * fade
        v.co = Vector((X, Y, Z - drop + lip))
    bun.data.update()
    S.noise_displace(bun, 0.0030, 7.0, seed=31, octaves=2)
    crust = PP.ratio_hex("#D08C45", "bun_crumb")
    toast = PP.ratio_hex("#B06A2C", "bun_crumb")

    def col(co, n):
        # the cut faces inside the groove show crumb; the outside is crust, toasted on top
        rel = Vector((0.0, co.y, co.z - saus_axis_z(max(-SAUS_HALF, min(SAUS_HALF, co.x)))))
        d = rel.length
        facing_in = d > 1e-6 and n.dot(rel.normalized()) < -0.2
        inside = facing_in and d < SAUS_R + 0.030
        f = 0.0 if inside else 1.0
        # the flat-ish lip tops also show crumb, fading into the crust
        lip = S.smoothstep(0.55, 0.9, n.z) * (1.0 - S.smoothstep(0.080, 0.115, abs(co.y)))
        f = min(f, 1.0 - lip)
        base = [B.lerp(1.0, crust[c], f) for c in range(3)]
        t = max(0.0, n.z) * f * (0.5 + 0.25 * noise.noise(co * 9.0))
        t += 0.25 * f * S.smoothstep(0.24, 0.33, abs(co.x))        # darker heels
        t = min(1.0, t)
        return tuple(B.lerp(base[c], toast[c], t) for c in range(3))
    pb.part(bun, "bun_crumb", "std", "body", color=col)
    return bun


def build_sausage(pb, sausage):
    s = S.capsule("d_sausage", SAUS_R, -SAUS_HALF, SAUS_HALF, segments=16, rings_cap=5, rings_mid=9)
    S.transform(s, rot_deg=(0, 90, 0))
    S.displace(s, lambda co, n: Vector((0, 0, saus_axis_z(co.x))))
    S.noise_displace(s, 0.0012, 16.0, seed=5)

    def col(co, n):
        end = 1.0 - 0.12 * S.smoothstep(0.30, 0.40, abs(co.x))
        v = end * (1.0 - 0.05 * max(0.0, n.z))
        return (v, v * 0.97, v * 0.96)
    pb.part(s, sausage, "coat", "body", color=col)
    return s


def on_top(x, y, offset):
    """Point on the sausage's top surface at plan-view (x, y)."""
    yy = max(-SAUS_R * 0.97, min(SAUS_R * 0.97, y))
    h = math.sqrt(max(0.0, SAUS_R * SAUS_R - yy * yy))
    n = Vector((0.0, yy, h)).normalized()
    return Vector((x, 0.0, saus_axis_z(x))) + n * (SAUS_R + offset)


def build_zigzag(pb, condiment):
    ctrl = []
    n = 9
    for i in range(n):
        x = -0.290 + 0.580 * i / (n - 1)
        ctrl.append(Vector((x, 0.034 if i % 2 else -0.034, 0.0)))
    dense = S.catmull_rom(ctrl, samples=30)
    pts = [on_top(p.x, p.y, 0.004) for p in dense]
    z = S.tube("d_zigzag", pts, 0.0135, segments=5, cap_rings=2, up_hint=(0, 0, 1), flatten=0.8,
               radius_fn=lambda t: 0.65 + 0.35 * math.sin(math.pi * t) ** 0.5)
    pb.part(z, condiment, "coat", "body")


def build_grill(pb):
    """Three grill slashes on the front flank of the brat (Mustard only)."""
    for xc in (-0.17, 0.0, 0.17):
        pts = []
        for k in range(5):
            u = k / 4
            x = xc - 0.034 + 0.068 * u
            a = math.radians(18 + 46 * u)         # diagonal across the upper front flank, above the bun lip
            rr = SAUS_R - 0.0025                  # sunk in so it reads as a sear, not a stick
            p = Vector((x, -math.cos(a) * rr, saus_axis_z(x) + math.sin(a) * rr))
            pts.append(p)
        g = S.tube("d_grill", pts, 0.0060, segments=6, cap_rings=1, up_hint=(0, -1, 1.0), flatten=2.2)
        pb.part(g, "grill", "std", "body")


def build(team):
    pb = PieceBuilder("D", team, body_pivot=(0, 0, 0.0))
    sausage = pb.team_sw["sausage"]
    build_bun(pb)
    build_sausage(pb, sausage)
    if team == "mustard":
        build_grill(pb)
    build_zigzag(pb, pb.team_sw["condiment"])
    # exact height: scale about the floor so the top lands on H (bottom stays at z = 0)
    zmin = min(min(v.co.z for v in o.data.vertices) for o in pb.parts)
    for o in pb.parts:
        S.transform(o, loc=(0, 0, -zmin), scale=(0.84, 1, 1))   # authored long; land ~0.80 long after the fit
    fit_height(pb.parts, H, 0.0)
    return pb.finish(ao_distance=0.06)
