"""parts: reusable character parts shared by every piece script, for a consistent style.

All functions build geometry and register it on a PieceBuilder (pb.part), returning the objects.
Positions are in board units, Blender Z-up, character facing -Y.
"""
from __future__ import annotations

import math

from mathutils import Matrix, Vector, noise

import bclib as B
import piece_palette as PP
import shapes as S


# ----------------------------------------------------------------------------------------------
# Limbs
# ----------------------------------------------------------------------------------------------

def glove_fist(pb, name, center, wrist_dir, front=(0, -1, 0), size=1.0, bone="body", swatch="glove", grip=False):
    """Cartoon glove (fist). wrist_dir points from the hand toward the forearm.
    grip=True leaves a vertical channel for a held stick (the stick passes through the knuckles)."""
    s = size
    parts = []
    palm = S.ellipsoid(name + "_palm", (0.040 * s, 0.036 * s, 0.044 * s), segments=16, rings=10)
    parts.append(palm)
    for i in range(4):  # knuckles across the front
        x = (-0.024 + 0.016 * i) * s
        kn = S.ellipsoid(name + "_kn", (0.0125 * s, 0.013 * s, 0.014 * s), center=(x, -0.030 * s, -0.004 * s - abs(x) * 0.2),
                         segments=10, rings=6)
        parts.append(kn)
    thumb = S.tube(name + "_thumb", [(-0.034 * s, -0.012 * s, 0.006 * s), (-0.030 * s, -0.030 * s, 0.020 * s), (-0.012 * s, -0.040 * s, 0.026 * s)],
                   0.012 * s, segments=8, cap_rings=2)
    parts.append(thumb)
    cuff = S.lathe(name + "_cuff", [(0.026 * s, 0.026 * s), (0.036 * s, 0.040 * s), (0.039 * s, 0.050 * s), (0.032 * s, 0.056 * s),
                                    (0.024 * s, 0.052 * s)], segments=16, cap_bottom=False, cap_top=False)
    parts.append(cuff)
    joined = B.join(parts, name)
    # canonical: wrist toward +Z, knuckles toward -Y. Rotate +Z onto wrist_dir with front ~ front
    w = Vector(wrist_dir).normalized()
    f = Vector(front)
    f = (f - w * f.dot(w)).normalized()
    _orient_basis(joined, center, f, w)
    pb.part(joined, swatch, "std", bone, color=lambda co, n: (0.96, 0.96, 0.97))
    return joined


def _orient_basis(obj, origin, front, up):
    """Canonical (front=-Y, up=+Z) -> world front/up."""
    y = -Vector(front).normalized()
    z = Vector(up).normalized()
    x = y.cross(z)
    m = Matrix((x, y, z)).transposed().to_4x4()
    m.translation = Vector(origin)
    obj.data.transform(m)
    obj.data.update()


# ----------------------------------------------------------------------------------------------
# Face features on a surface of revolution (r = radius_fn(z), axis at x=0, y=axis_y)
# ----------------------------------------------------------------------------------------------

def on_front(radius_fn, x, z, offset=0.0, axis_y=0.0, wrap_back=0.75):
    """Point on the front of a surface of revolution at front-view coords (x, z), lifted by offset.
    Beyond the silhouette it continues around the side (useful for mustache tips)."""
    r = radius_fn(z)
    if abs(x) <= r:
        y = -math.sqrt(max(0.0, r * r - x * x))
        n = Vector((x, y, 0.0)).normalized()
        return Vector((x, axis_y + y, z)) + n * offset, n
    over = abs(x) - r
    n = Vector((math.copysign(1.0, x), 0.0, 0.0))
    return Vector((x + math.copysign(offset, x), axis_y + over * wrap_back - offset * 0.3, z)), n


def face_path(radius_fn, pts_xz, offset, axis_y=0.0, samples=40):
    ctrl = [Vector((x, 0, z)) for (x, z) in pts_xz]
    dense = S.catmull_rom(ctrl, samples=samples)
    return [on_front(radius_fn, p.x, p.z, offset, axis_y)[0] for p in dense]


def brow(pb, radius_fn, inner, outer, arch, thick, swatch="brow", bone="body", axis_y=0.0, name="brow"):
    mid = ((inner[0] + outer[0]) / 2, (inner[1] + outer[1]) / 2 + arch)
    pts = face_path(radius_fn, [inner, mid, outer], thick * 0.6, axis_y, samples=14)
    b = S.tube(name, pts, thick, segments=8, flatten=0.7, up_hint=(0, -1, 0), cap_rings=2,
               radius_fn=lambda t: 0.55 + 0.45 * math.sin(math.pi * min(1.0, t * 1.15)) ** 0.5)
    return pb.part(b, swatch, "std", bone)


# ----------------------------------------------------------------------------------------------
# Food props
# ----------------------------------------------------------------------------------------------

def onion_ring(pb, center, major, minor, tilt_xy_deg=(0, 0), bone="body", seed=5):
    ring = S.torus("onion_ring", major, minor, seg_u=44, seg_v=13,
                   minor_fn=lambda u, v: 1.0 + 0.10 * noise.noise(Vector((math.cos(u) * 3, math.sin(u) * 3, v * 0.5 + seed))))
    S.noise_displace(ring, 0.0065, 48.0, seed=seed, octaves=2)
    S.noise_displace(ring, 0.004, 16.0, seed=seed + 1, octaves=2)
    S.transform(ring, loc=center, rot_deg=(tilt_xy_deg[0], tilt_xy_deg[1], 0))
    dark = PP.ratio_hex("#A85E1C", "onion")

    def col(co, n):
        h = noise.noise(co * 55.0 + Vector((seed, 0, 0)))
        f = S.smoothstep(0.05, 0.55, h) * 0.85 + 0.15 * max(0.0, n.z)
        return tuple(B.lerp(1.0, dark[c], max(0.0, min(1.0, f))) for c in range(3))
    return pb.part(ring, "onion", "std", bone, color=col)

