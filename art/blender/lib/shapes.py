"""shapes: procedural geometry helpers for Becky Chess characters (Blender 5.3, bmesh based).

Everything is deterministic (seeded noise), Z-up, in board units (1 = one square).
Every function returns a linked mesh object. Material class, swatch and color are applied by the caller.
"""
from __future__ import annotations

import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

TAU = math.tau


def _link(name, bm):
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in me.polygons:
        p.use_smooth = True
    return obj


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0))) if e1 != e0 else (1.0 if x >= e1 else 0.0)
    return t * t * (3 - 2 * t)


# ----------------------------------------------------------------------------------------------
# Surfaces of revolution
# ----------------------------------------------------------------------------------------------

def lathe(name, profile, segments=48, cap_bottom=True, cap_top=True, phase=0.0):
    """Revolve a profile [(r, z), ...] (bottom to top) around +Z. r == 0 makes a pole."""
    bm = bmesh.new()
    rings = []
    for (r, z) in profile:
        if r <= 1e-7:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(phase + TAU * j / segments), r * math.sin(phase + TAU * j / segments), z))
                          for j in range(segments)])
    for i in range(len(rings) - 1):
        a, b = rings[i], rings[i + 1]
        if len(a) == 1 and len(b) == 1:
            continue
        for j in range(segments):
            j2 = (j + 1) % segments
            if len(a) == 1:
                bm.faces.new((a[0], b[j], b[j2]))
            elif len(b) == 1:
                bm.faces.new((a[j], a[j2], b[0]))
            else:
                bm.faces.new((a[j], a[j2], b[j2], b[j]))
    if cap_bottom and len(rings[0]) > 1:
        bm.faces.new(list(reversed(rings[0])))
    if cap_top and len(rings[-1]) > 1:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link(name, bm)


def capsule_profile(radius, z0, z1, cap0=None, cap1=None, rings_cap=8, rings_mid=10, radius_fn=None):
    """Profile for a sausage standing on +Z from z0 to z1. cap0/cap1 = cap heights (default = radius).

    radius_fn(t) in [0..1] along the straight part scales the radius (taper, belly)."""
    cap0 = radius if cap0 is None else cap0
    cap1 = radius if cap1 is None else cap1
    za, zb = z0 + cap0, z1 - cap1
    prof = []
    f0 = radius_fn(0.0) if radius_fn else 1.0
    f1 = radius_fn(1.0) if radius_fn else 1.0
    for i in range(rings_cap + 1):  # bottom cap, pole first
        th = -math.pi / 2 + (math.pi / 2) * i / rings_cap
        prof.append((radius * f0 * math.cos(th), za + cap0 * math.sin(th)))
    for i in range(1, rings_mid):
        t = i / rings_mid
        f = radius_fn(t) if radius_fn else 1.0
        prof.append((radius * f, za + (zb - za) * t))
    for i in range(rings_cap + 1):
        th = (math.pi / 2) * i / rings_cap
        prof.append((radius * f1 * math.cos(th), zb + cap1 * math.sin(th)))
    prof[0] = (0.0, z0)
    prof[-1] = (0.0, z1)
    return prof


def capsule(name, radius, z0, z1, segments=40, **kw):
    return lathe(name, capsule_profile(radius, z0, z1, **kw), segments=segments, cap_bottom=False, cap_top=False)


def ellipsoid(name, radii, center=(0, 0, 0), segments=32, rings=16):
    prof = []
    for i in range(rings + 1):
        th = -math.pi / 2 + math.pi * i / rings
        prof.append((math.cos(th), math.sin(th)))
    prof[0] = (0.0, -1.0)
    prof[-1] = (0.0, 1.0)
    obj = lathe(name, prof, segments=segments, cap_bottom=False, cap_top=False)
    for v in obj.data.vertices:
        v.co = Vector((v.co.x * radii[0] + center[0], v.co.y * radii[1] + center[1], v.co.z * radii[2] + center[2]))
    return obj


def torus(name, major, minor, seg_u=48, seg_v=16, minor_fn=None):
    """Torus in the XY plane around +Z. minor_fn(u, v) -> radius multiplier for lumpy rings."""
    bm = bmesh.new()
    grid = []
    for i in range(seg_u):
        u = TAU * i / seg_u
        row = []
        for j in range(seg_v):
            v = TAU * j / seg_v
            r = minor * (minor_fn(u, v) if minor_fn else 1.0)
            x = (major + r * math.cos(v)) * math.cos(u)
            y = (major + r * math.cos(v)) * math.sin(u)
            z = r * math.sin(v)
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)
    for i in range(seg_u):
        for j in range(seg_v):
            a, b = grid[i][j], grid[(i + 1) % seg_u][j]
            c, d = grid[(i + 1) % seg_u][(j + 1) % seg_v], grid[i][(j + 1) % seg_v]
            bm.faces.new((a, b, c, d))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link(name, bm)


# ----------------------------------------------------------------------------------------------
# Tubes along paths (arms, mustaches, drizzles, sticks, laces)
# ----------------------------------------------------------------------------------------------

def catmull_rom(points, samples=32, closed=False):
    """Resample control points with a centripetal-ish Catmull-Rom spline."""
    pts = [Vector(p) for p in points]
    if len(pts) < 2:
        return pts
    out = []
    n = len(pts)
    segs = n if closed else n - 1
    for s in range(segs):
        p0 = pts[(s - 1) % n] if (closed or s > 0) else pts[0] * 2 - pts[1]
        p1 = pts[s % n]
        p2 = pts[(s + 1) % n]
        p3 = pts[(s + 2) % n] if (closed or s + 2 < n) else pts[-1] * 2 - pts[-2]
        steps = max(2, samples // segs)
        for k in range(steps):
            t = k / steps
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    if not closed:
        out.append(pts[-1].copy())
    return out


def _frames(pts, closed=False, up_hint=None):
    """Parallel-transport frames (tangent, normal, binormal) along a polyline."""
    n = len(pts)
    tans = []
    for i in range(n):
        if closed:
            t = pts[(i + 1) % n] - pts[(i - 1) % n]
        elif i == 0:
            t = pts[1] - pts[0]
        elif i == n - 1:
            t = pts[-1] - pts[-2]
        else:
            t = pts[i + 1] - pts[i - 1]
        tans.append(t.normalized())
    up = Vector(up_hint) if up_hint else Vector((0, 0, 1))
    if abs(up.dot(tans[0])) > 0.95:
        up = Vector((1, 0, 0))
    nrm = (up - tans[0] * up.dot(tans[0])).normalized()
    frames = []
    for i in range(n):
        if i > 0:
            axis = tans[i - 1].cross(tans[i])
            if axis.length > 1e-8:
                ang = math.acos(max(-1.0, min(1.0, tans[i - 1].dot(tans[i]))))
                nrm = Matrix.Rotation(ang, 3, axis.normalized()) @ nrm
            nrm = (nrm - tans[i] * nrm.dot(tans[i])).normalized()
        frames.append((tans[i], nrm, tans[i].cross(nrm)))
    return frames


def tube(name, points, radius, segments=12, caps=True, radius_fn=None, closed=False, flatten=1.0, up_hint=None, cap_rings=4):
    """Sweep a circle (optionally flattened along the binormal) along points.

    radius_fn(t) -> multiplier along the path, t in [0, 1]. Round hemispherical caps when caps=True."""
    pts = [Vector(p) for p in points]
    frames = _frames(pts, closed=closed, up_hint=up_hint)
    n = len(pts)
    # arc length param
    acc = [0.0]
    for i in range(1, n):
        acc.append(acc[-1] + (pts[i] - pts[i - 1]).length)
    total = acc[-1] or 1.0
    bm = bmesh.new()
    rings = []

    def ring(center, t_, n_, b_, r):
        return [bm.verts.new(center + (n_ * math.cos(TAU * j / segments) + b_ * math.sin(TAU * j / segments) * flatten) * r)
                for j in range(segments)]

    radii = [radius * (radius_fn(acc[i] / total) if radius_fn else 1.0) for i in range(n)]
    start_cap, end_cap = [], []
    if caps and not closed:
        t_, n_, b_ = frames[0]
        for k in range(cap_rings, 0, -1):
            th = (math.pi / 2) * k / cap_rings
            c = pts[0] - t_ * radii[0] * math.sin(th)
            start_cap.append(ring(c, t_, n_, b_, radii[0] * math.cos(th)) if k < cap_rings else None)
    for i in range(n):
        t_, n_, b_ = frames[i]
        rings.append(ring(pts[i], t_, n_, b_, radii[i]))
    if caps and not closed:
        t_, n_, b_ = frames[-1]
        for k in range(1, cap_rings + 1):
            th = (math.pi / 2) * k / cap_rings
            c = pts[-1] + t_ * radii[-1] * math.sin(th)
            end_cap.append(ring(c, t_, n_, b_, radii[-1] * math.cos(th)) if k < cap_rings else None)
    all_rings = [r for r in start_cap if r] + rings + [r for r in end_cap if r]

    def bridge(a, b):
        for j in range(segments):
            j2 = (j + 1) % segments
            bm.faces.new((a[j], a[j2], b[j2], b[j]))

    for i in range(len(all_rings) - 1):
        bridge(all_rings[i], all_rings[i + 1])
    if closed:
        bridge(rings[-1], rings[0])
    elif caps:
        t0 = frames[0][0]
        p0 = bm.verts.new(pts[0] - t0 * radii[0])
        first = all_rings[0]
        for j in range(segments):
            bm.faces.new((p0, first[(j + 1) % segments], first[j]))
        t1 = frames[-1][0]
        p1 = bm.verts.new(pts[-1] + t1 * radii[-1])
        last = all_rings[-1]
        for j in range(segments):
            bm.faces.new((last[j], last[(j + 1) % segments], p1))
    else:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link(name, bm)


# ----------------------------------------------------------------------------------------------
# Wraps around bodies (pastry blankets, collars, bands)
# ----------------------------------------------------------------------------------------------


# ----------------------------------------------------------------------------------------------
# Deformers
# ----------------------------------------------------------------------------------------------

def displace(obj, fn):
    """Move every vertex: co += fn(co, normal) (object space)."""
    me = obj.data
    me.calc_loop_triangles()
    for v in me.vertices:
        d = fn(v.co.copy(), v.normal.copy())
        if d is not None:
            v.co += d
    me.update()


def noise_displace(obj, strength, scale, seed=0, octaves=3, along_normal=True, mask=None):
    """Fractal noise bumps along normals. mask(co) -> 0..1 weight."""
    off = Vector((seed * 17.31, seed * 3.77, seed * 9.13))

    def fn(co, nrm):
        w = mask(co) if mask else 1.0
        if w <= 0:
            return None
        h = noise.fractal(co * scale + off, 0.5, 2.0, octaves)
        return (nrm if along_normal else Vector((0, 0, 1))) * (h * strength * w)
    displace(obj, fn)


def subdivide(obj, levels=1, simple=False):
    m = obj.modifiers.new("subd", "SUBSURF")
    m.levels = levels
    m.render_levels = levels
    if simple:
        m.subdivision_type = "SIMPLE"
    _apply(obj, m)


def bevel(obj, width, segments=3, limit_angle=30.0):
    m = obj.modifiers.new("bevel", "BEVEL")
    m.width = width
    m.segments = segments
    m.limit_method = "ANGLE"
    m.angle_limit = math.radians(limit_angle)
    m.profile = 0.5
    _apply(obj, m)


def decimate(obj, ratio):
    m = obj.modifiers.new("dec", "DECIMATE")
    m.ratio = ratio
    _apply(obj, m)


def remesh(obj, voxel, smooth_iter=0):
    m = obj.modifiers.new("remesh", "REMESH")
    m.mode = "VOXEL"
    m.voxel_size = voxel
    m.use_smooth_shade = True
    _apply(obj, m)
    if smooth_iter:
        s = obj.modifiers.new("smooth", "SMOOTH")
        s.iterations = smooth_iter
        s.factor = 0.5
        _apply(obj, s)


def boolean(obj, cutter, op="DIFFERENCE", remove_cutter=True):
    m = obj.modifiers.new("bool", "BOOLEAN")
    m.operation = op
    m.object = cutter
    m.solver = "EXACT"
    _apply(obj, m)
    if remove_cutter:
        bpy.data.objects.remove(cutter, do_unlink=True)


def triangulate_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def _apply(obj, mod):
    with bpy.context.temp_override(object=obj, active_object=obj, selected_objects=[obj]):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def transform(obj, loc=(0, 0, 0), rot_deg=(0, 0, 0), scale=(1, 1, 1)):
    """Bake a transform into the mesh data (object stays at identity)."""
    m = (Matrix.Translation(Vector(loc)) @ Matrix.Rotation(math.radians(rot_deg[2]), 4, "Z")
         @ Matrix.Rotation(math.radians(rot_deg[1]), 4, "Y") @ Matrix.Rotation(math.radians(rot_deg[0]), 4, "X")
         @ Matrix.Diagonal(Vector((scale[0], scale[1], scale[2], 1.0))))
    obj.data.transform(m)
    obj.data.update()
    return obj


# ----------------------------------------------------------------------------------------------
# Surface queries (put features ON a body)
# ----------------------------------------------------------------------------------------------

class Surface:
    """BVH wrapper around an object (object space == world space for our identity-transform parts)."""

    def __init__(self, obj):
        dg = bpy.context.evaluated_depsgraph_get()
        self.tree = BVHTree.FromObject(obj, dg)

    def project(self, p, direction, offset=0.0):
        """Raycast from p along direction; returns (hit + n*offset, n) or (None, None)."""
        d = Vector(direction).normalized()
        hit, n, _i, _d = self.tree.ray_cast(Vector(p) - d * 2.0, d, 10.0)
        if hit is None:
            return None, None
        return hit + n * offset, n

    def nearest(self, p, offset=0.0):
        hit, n, _i, _d = self.tree.find_nearest(Vector(p))
        return hit + n * offset, n

    def onto_front(self, x, z, offset=0.0, axis_y=-1.0):
        """Project a front-view (x, z) point onto the surface from the front (Blender -Y side)."""
        return self.project((x, axis_y * 3.0, z), (0, -axis_y, 0), offset)


def conform_path(surface, pts_xz, offset, axis_y=-1.0):
    """Front-view 2D path -> 3D points lying `offset` above the surface."""
    out = []
    for (x, z) in pts_xz:
        p, _n = surface.onto_front(x, z, offset, axis_y)
        if p is not None:
            out.append(p)
    return out


def rng(seed):
    return random.Random(seed)


def face_toward(obj, direction=(0, -1, 0)):
    """Flip faces so their normals point along `direction` (decals must face outward)."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    d = Vector(direction)
    bm.normal_update()
    flip = [f for f in bm.faces if f.normal.dot(d) < 0]
    if flip:
        bmesh.ops.reverse_faces(bm, faces=flip)
    bm.to_mesh(me)
    bm.free()
    me.update()


def sleeve(name, radius_fn, bottom_fn, top_fn, segs=32, rings=5, offset=0.0):
    """An open tube hugging a surface of revolution between two height curves z = f(phi)."""
    bm = bmesh.new()
    grid = []
    for i in range(segs):
        phi = TAU * i / segs
        z0, z1 = bottom_fn(phi), top_fn(phi)
        col = []
        for k in range(rings + 1):
            z = z0 + (z1 - z0) * k / rings
            r = radius_fn(z) + offset
            col.append(bm.verts.new((r * math.cos(phi), r * math.sin(phi), z)))
        grid.append(col)
    for i in range(segs):
        a, b = grid[i], grid[(i + 1) % segs]
        for k in range(rings):
            bm.faces.new((a[k], b[k], b[k + 1], a[k + 1]))
    bm.normal_update()
    # make normals point outward
    out = [f for f in bm.faces if f.normal.dot(Vector((f.calc_center_median().x, f.calc_center_median().y, 0))) < 0]
    if out:
        bmesh.ops.reverse_faces(bm, faces=out)
    return _link(name, bm)
