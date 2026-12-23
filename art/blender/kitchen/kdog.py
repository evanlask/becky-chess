"""kdog: the napping dachshund curled up in its plush dog bed on the low bench (seen from the Ketchup seat).

Split out of kprops so it can be worked on on its own. Registers its parts through kprops' helpers
(part/anim/empty), so the node contract is unchanged: anim_dog_body (breathing, wakes on click; pivot on
the cushion under the body), anim_dog_tail (wag about Blender Z at the tail root) and the clickable_dog
empty.

Construction (same design language as the Knight, art/blender/pieces/knight.py):
  - body + neck + head + legs are one signed-distance field with smooth unions (numpy), meshed with OpenVDB
    and decimated toward the face and paws: filleted, seamless joins (neck into shoulders, muzzle into
    cheeks, toes into paws), a carved smile crease, a flat belly squashed on the liner and a jowl squashed
    on the bolster
  - the ears are thin cupped leaf SDFs that follow whatever they lie on (head, bolster); the tail is a
    tapered SDF; eyes, nose, smile line and collar are small parts conformed to the body
  - the bed is a tufted oval bolster (lower at the front, where the chin rests) around a domed liner that
    tucks under the bolster; both are dented by the dog's own field where it presses into them
  - colour zones (darker back ridge, lighter muzzle/chest/paws, a painted satin gloss) live in the Col tint
Local frame: origin on the bench top at the bed centre, X along the bench, +Y toward the board.
"""
from __future__ import annotations

import math

import bmesh
import numpy as np
from mathutils import Matrix, Vector

import bclib as B
import kcommon as K
import kfurniture as F
import kprops as P

S = K.S
part = P.part
anim = P.anim
empty = P.empty

# bed
BED_A, BED_B = 3.25, 2.02          # outer half extents (x, y)
RIM_W = 0.5                        # bolster half width
RIM_H_BACK, RIM_H_FRONT = 1.62, 1.04
CUSH_Z = 0.5                       # cushion top (centre, before the dent)
TUFTS = 12
HEAD_TRIS, PAW_TRIS = 2000, 180
BODY_QUADS = 1200                  # even quad flow on the body half (the head half is decimated)
# key light (Blender axes, toward the light) and the Ketchup seat direction -> painted highlight direction
KEY = Vector((0.539, -0.196, 0.819))
SEAT = Vector((-0.24, 0.82, 0.51))                # from the bed toward the Ketchup seat camera
HL = (KEY + SEAT).normalized()


def vinyl(c, n, strength=0.45, power=7.0, sheen=0.22, fres=0.18, hl=(0.6, 0.53, 0.45)):
    """Painted satin-vinyl response for the unlit kitchen material (c = linear albedo on the white
    swatch): a broad sheen, a soft cream specular toward the key-light / Ketchup-seat half vector, and a
    faint clearcoat rim where the surface turns away from the seat."""
    d = max(0.0, n.dot(HL))
    sp = strength * d ** power
    sh = 1.0 + sheen * d * d
    nv = n.dot(SEAT)
    rim = fres * (1.0 - nv) ** 3 if nv > 0.0 else 0.0
    return tuple(c[i] * (sh + rim) + sp * hl[i] for i in range(3))


def _se(c, p):
    return math.copysign(abs(c) ** (2.0 / p), c)


def _ss(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def _ssn(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


# ----------------------------------------------------------------------------------------------
# SDF sculpting (numpy fields -> OpenVDB quads -> Blender mesh), as in the Knight
# ----------------------------------------------------------------------------------------------

def f_ell(P, c, r):
    """Ellipsoid (iq's bound): good near the surface, which is all the mesher needs."""
    x, y, z = (P[0] - c[0]) / r[0], (P[1] - c[1]) / r[1], (P[2] - c[2]) / r[2]
    k0 = np.sqrt(x * x + y * y + z * z)
    k1 = np.sqrt((x / r[0]) ** 2 + (y / r[1]) ** 2 + (z / r[2]) ** 2) + 1e-9
    return k0 * (k0 - 1.0) / k1


def f_ellf(P, c, r, ax):
    """Ellipsoid with radii r along the frame axes ax = (a, b, c) (orthonormal Vectors)."""
    dx, dy, dz = P[0] - c[0], P[1] - c[1], P[2] - c[2]
    q = tuple(dx * a[0] + dy * a[1] + dz * a[2] for a in ax)
    return f_ell(q, (0.0, 0.0, 0.0), r)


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


def f_chain(P, pts, radii, k=0.0, scale=(1.0, 1.0, 1.0)):
    d = None
    for i in range(len(pts) - 1):
        s = f_cone(P, pts[i], pts[i + 1], radii[i], radii[i + 1], scale)
        d = s if d is None else (smin(d, s, k) if k else np.minimum(d, s))
    return d


def f_leaf(P, pts, nrms, widths, thick, cup=0.0):
    """A thin cupped leaf along pts: elliptical section, half-width widths[i] in the plane normal to nrms[i],
    half-thickness thick[i] along it; the edges curl toward -n by cup * lateral^2."""
    d = None
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        ab = b - a
        L2 = max(1e-9, ab.length_squared)
        qx, qy, qz = P[0] - a.x, P[1] - a.y, P[2] - a.z
        h = np.clip((qx * ab.x + qy * ab.y + qz * ab.z) / L2, 0.0, 1.0)
        cx, cy, cz = qx - ab.x * h, qy - ab.y * h, qz - ab.z * h
        n0, n1 = nrms[i], nrms[i + 1]
        nx, ny, nz = n0.x + (n1.x - n0.x) * h, n0.y + (n1.y - n0.y) * h, n0.z + (n1.z - n0.z) * h
        vn = cx * nx + cy * ny + cz * nz
        lat2 = np.maximum(0.0, cx * cx + cy * cy + cz * cz - vn * vn)
        w = widths[i] + (widths[i + 1] - widths[i]) * h
        th = thick[i] + (thick[i + 1] - thick[i]) * h
        vn = vn + cup * lat2
        e = np.sqrt((vn / th) ** 2 + lat2 / (w * w))
        s = (e - 1.0) * th
        d = s if d is None else smin(d, s, 0.015)
    return d


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b + (a - b) * h - k * h * (1.0 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def _grid(lo, hi, voxel):
    lo = np.array(lo, dtype=np.float64)
    hi = np.array(hi, dtype=np.float64)
    n = np.ceil((hi - lo) / voxel).astype(int) + 1
    axes = [lo[i] + np.arange(n[i]) * voxel for i in range(3)]
    return lo, axes


def sdf_grid(field, lo, hi, voxel, patches=()):
    """Sample field(P) over the box lo..hi. patches: [(lo, hi, fn(P, d) -> d)] local edits applied on a
    sub-box of the grid only (cheap carving)."""
    lo, axes = _grid(lo, hi, voxel)
    X, Y, Z = np.meshgrid(*axes, indexing="ij")
    d = field((X, Y, Z))
    for plo, phi, fn in patches:
        sl = []
        for i in range(3):
            i0 = max(0, int(math.floor((plo[i] - lo[i]) / voxel)))
            i1 = min(len(axes[i]), int(math.ceil((phi[i] - lo[i]) / voxel)) + 1)
            sl.append(slice(i0, i1))
        sl = tuple(sl)
        d[sl] = fn((X[sl], Y[sl], Z[sl]), d[sl])
    return d, lo, axes


def grid_mesh(name, d, lo, voxel, field, smooth=4):
    """Mesh the zero level of a sampled grid with OpenVDB quads (smooth shaded); field orients the normals."""
    import openvdb as vdb
    d = np.clip(d, -4 * voxel, 4 * voxel).astype(np.float32)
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
    obj = K._to_obj(name, bm)
    _orient_outward(obj, field, voxel)
    relax(obj, smooth, 0.5)
    obj.data.validate()
    return obj


def sdf_mesh(name, field, lo, hi, voxel, smooth=4, patches=()):
    d, lo, _axes = sdf_grid(field, lo, hi, voxel, patches)
    return grid_mesh(name, d, lo, voxel, field, smooth)


def quads(obj, faces):
    """Retopologise to an even quad flow: the kitchen bakes light per vertex, so even spacing is what reads
    smooth (a decimated soup shows its big flat triangles). Returns False if QuadriFlow is unavailable."""
    import bpy
    for ob in list(bpy.context.selected_objects):
        ob.select_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    n0 = len(obj.data.polygons)
    ok = False
    with bpy.context.temp_override(object=obj, active_object=obj, selected_objects=[obj], selected_editable_objects=[obj]):
        try:
            bpy.ops.object.quadriflow_remesh(mode="FACES", target_faces=faces, use_mesh_symmetry=False,
                                             use_preserve_sharp=False, use_preserve_boundary=False,
                                             smooth_normals=False, seed=3)
            ok = len(obj.data.polygons) != n0
        except Exception as exc:
            B.log("kdog: quadriflow failed", exc)
    obj.select_set(False)
    for p in obj.data.polygons:
        p.use_smooth = True
    return ok


class Surfaces:
    """Nearest / ray queries over several meshes (the dog's head and body halves)."""

    def __init__(self, objs):
        self.s = [S.Surface(o) for o in objs]

    def nearest(self, p, off=0.0):
        best = None
        for sf in self.s:
            q, n, _i, dd = sf.tree.find_nearest(Vector(p))
            if q is not None and (best is None or dd < best[2]):
                best = (q, n, dd)
        return best[0] + best[1] * off, best[1]

    def ray_cast(self, o, dv, dist):
        best = (None, None, None, None)
        for sf in self.s:
            h = sf.tree.ray_cast(o, dv, dist)
            if h[0] is not None and (best[0] is None or h[3] < best[3]):
                best = h
        return best


def _orient_outward(obj, field, eps):
    me = obj.data
    if not len(me.polygons):
        return
    k = min(64, len(me.polygons))
    idx = np.linspace(0, len(me.polygons) - 1, k).astype(int)
    out = 0
    for i in idx:
        p = me.polygons[int(i)]
        q = p.center + p.normal * eps * 2
        v = field((np.array([q.x]), np.array([q.y]), np.array([q.z])))[0]
        out += 1 if v > 0 else -1
    if out < 0:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        me.update()


def relax(obj, iters=2, factor=0.5):
    if iters:
        s = obj.modifiers.new("smooth", "SMOOTH")
        s.iterations = iters
        s.factor = factor
        S._apply(obj, s)


def to_tris(obj, target, keep=None, keep_factor=0.5):
    """Decimate to ~target triangles; keep(co) in 0..1 spends more of them where it shows."""
    t = S.triangulate_count(obj)
    if keep is not None and t > target * 2.5:        # even pre-pass, so the weighted pass can't starve the body
        S.decimate(obj, target * 2.5 / t)
        t = S.triangulate_count(obj)
    if t > target:
        d = obj.modifiers.new("dec", "DECIMATE")
        d.ratio = target / t
        if keep is not None:
            vg = obj.vertex_groups.new(name="keep")
            for v in obj.data.vertices:
                vg.add([v.index], max(0.0, min(1.0, keep(v.co))), "REPLACE")
            d.vertex_group = "keep"
            d.vertex_group_factor = keep_factor
            d.invert_vertex_group = True
        S._apply(obj, d)
        obj.vertex_groups.clear()
        t = S.triangulate_count(obj)
        if t > target * 1.04:
            S.decimate(obj, target / t)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.validate()
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def _pts_eval(field, pts):
    a = np.array([[p.x, p.y, p.z] for p in pts], dtype=np.float64)
    return field((a[:, 0], a[:, 1], a[:, 2]))


def _grad(field, pts, eps=0.01):
    a = np.array([[p.x, p.y, p.z] for p in pts], dtype=np.float64)
    g = np.zeros_like(a)
    for i in range(3):
        o = np.zeros(3)
        o[i] = eps
        hp, hm = a + o, a - o
        g[:, i] = (field((hp[:, 0], hp[:, 1], hp[:, 2])) - field((hm[:, 0], hm[:, 1], hm[:, 2]))) / (2 * eps)
    n = np.linalg.norm(g, axis=1, keepdims=True) + 1e-9
    return g / n


def _onto(field, pts, off=0.0, it=8):
    """Sphere-trace points onto the field's level set `off` (along the gradient)."""
    pts = [Vector(p) for p in pts]
    for _ in range(it):
        d = _pts_eval(field, pts) - off
        g = _grad(field, pts)
        pts = [p - Vector(g[i]) * float(d[i]) for i, p in enumerate(pts)]
    return pts, [Vector(v) for v in _grad(field, pts)]


# ----------------------------------------------------------------------------------------------
# Bed geometry helpers
# ----------------------------------------------------------------------------------------------

def _bm_obj(name, verts, faces):
    bm = bmesh.new()
    vs = [bm.verts.new(v) for v in verts]
    for f in faces:
        bm.faces.new([vs[i] for i in f])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return K._to_obj(name, bm)


def _oval_path(a, b, p, n):
    """n points evenly spaced by arc length on a superellipse (CCW from +X), with outward normals."""
    fine = []
    N = 2000
    for i in range(N):
        u = math.tau * i / N
        fine.append(Vector((a * _se(math.cos(u), p), b * _se(math.sin(u), p), 0.0)))
    acc = [0.0]
    for i in range(1, N + 1):
        acc.append(acc[-1] + (fine[i % N] - fine[i - 1]).length)
    total = acc[-1]
    out = []
    j = 0
    for k in range(n):
        s = total * k / n
        while acc[j + 1] < s:
            j += 1
        t = (s - acc[j]) / max(1e-9, acc[j + 1] - acc[j])
        pt = fine[j].lerp(fine[(j + 1) % N], t)
        tg = (fine[(j + 1) % N] - fine[j - 1]).normalized()
        out.append((pt, Vector((tg.y, -tg.x, 0.0)), k / n))
    return out


_RIN = {}


def _rin_table():
    """Inner wall of the bolster (at the base of its cross-section) as radius vs angle about the bed centre."""
    if not _RIN:
        path = _oval_path(BED_A - RIM_W, BED_B - RIM_W, 2.8, 720)
        pts = [c - n * RIM_W for c, n, _s in path]
        ang = np.array([math.atan2(p.y, p.x) for p in pts])
        rad = np.array([p.length for p in pts])
        o = np.argsort(ang)
        _RIN["a"], _RIN["r"] = ang[o], rad[o]
    return _RIN["a"], _RIN["r"]


def _liner_s(x, y):
    a, r = _rin_table()
    th = np.arctan2(y, x)
    return np.hypot(x, y) / np.interp(th, a, r, period=math.tau)


def cushion_z(x, y):
    """Liner top before the dent: a soft dome that rolls down and tucks under the bolster (s = 1 at its inner wall)."""
    s = _liner_s(x, y)
    z = CUSH_Z - 0.09 * np.minimum(s, 1.0) ** 2 - 0.34 * _ssn(0.86, 1.1, s)
    return float(z) if np.ndim(z) == 0 else z


def _rim_height(y):
    yn = max(-1.0, min(1.0, y / (BED_B - RIM_W)))
    return RIM_H_FRONT + (RIM_H_BACK - RIM_H_FRONT) * _ss(0.75, -0.75, yn)


def bed_rim(field=None, seg_u=108, seg_v=11):
    """Tufted bolster; where field (the dog + ears) is near, the surface gives way smoothly around it."""
    verts, crease = [], []
    path = _oval_path(BED_A - RIM_W, BED_B - RIM_W, 2.8, seg_u)
    for (c, n, s) in path:
        h = _rim_height(c.y)
        ph = (s * TUFTS) % 1.0
        pinch = math.exp(-((ph) / 0.16) ** 2) + math.exp(-((ph - 1.0) / 0.16) ** 2)
        bulge = math.sin(math.pi * ph)
        for j in range(seg_v):
            t = math.tau * j / seg_v
            v = t + 0.55 * math.cos(t - 0.15 * math.pi)   # rings packed over the crest and inner shoulder, few underneath
            cv, sv = _se(math.cos(v), 2.3), _se(math.sin(v), 2.3)
            top = max(0.0, sv) ** 0.7 + max(0.0, cv) * 0.5         # pinch the top/outside, not the base
            m = 1.0 - 0.11 * pinch * min(1.0, top) + 0.03 * bulge
            r = RIM_W * cv * (m if cv > 0 or sv > 0 else 1.0)
            z = h * 0.5 + h * 0.5 * sv * (1.0 - 0.07 * pinch * max(0.0, sv))
            z = max(0.0, z)
            verts.append(c + n * r + Vector((0, 0, z)))
            crease.append(pinch * min(1.0, top))
    if field is not None:
        # soft contact: new distance = smax(d, -C, Kd): the bolster wraps a touch inside the dog where it is
        # pressed (a clean contact line) and eases back to its own shape about Kd away
        C, Kd = 0.12, 0.4
        d = _pts_eval(field, verts)
        g = _grad(field, verts)
        nd = -smin(-d, np.full_like(d, C), Kd) + 0.05 * np.exp(-((d - 0.3) / 0.15) ** 2)   # + displaced stuffing
        for i, p in enumerate(verts):
            if d[i] < 0.55 and p.z > 0.05:
                verts[i] = p + Vector(g[i]) * float(nd[i] - d[i]) * min(1.0, p.z / 0.3)
    faces = []
    for i in range(seg_u):
        for j in range(seg_v):
            a, b = i * seg_v + j, ((i + 1) % seg_u) * seg_v + j
            c2, d2 = ((i + 1) % seg_u) * seg_v + (j + 1) % seg_v, i * seg_v + (j + 1) % seg_v
            faces.append((a, b, c2, d2))
    rim = _bm_obj("dog_bed_rim", verts, faces)
    contact = _pts_eval(field, verts) if field is not None else np.full(len(verts), 9.0)
    return rim, crease, contact


# (s, segments): coarse under the dog's middle, fine toward the visible edge
CUSH_RINGS = [(0.16, 24), (0.33, 48), (0.47, 60), (0.58, 72), (0.66, 84), (0.73, 84), (0.79, 84), (0.84, 84), (0.88, 84),
              (0.915, 84), (0.945, 84), (0.97, 84), (0.99, 84), (1.01, 84), (1.04, 84), (1.08, 84), (1.13, 84)]


def _zip(r0, r1, faces):
    """Triangulate between two closed rings with different vertex counts (walk both by fraction)."""
    n0, n1 = len(r0), len(r1)
    i = j = 0
    while i < n0 or j < n1:
        if j >= n1 or (i < n0 and (i + 1) / n0 <= (j + 1) / n1):
            faces.append((r0[i % n0], r1[j % n1], r0[(i + 1) % n0]))
            i += 1
        else:
            faces.append((r0[i % n0], r1[j % n1], r1[(j + 1) % n1]))
            j += 1


def bed_cushion(field):
    """Domed liner on the inner wall's own outline (so its edge runs parallel to the bolster and rolls under it),
    with the dog sunk into it: a dent under the body, a puffy lip of displaced stuffing hugging it, and folds
    fanning out from the belly. Returns (obj, contact) with contact = the dog's distance per vertex."""
    verts = [Vector((0, 0, 0))]
    rings = []
    for s_, seg in CUSH_RINGS:
        wall = [c - n * RIM_W for c, n, _s in _oval_path(BED_A - RIM_W, BED_B - RIM_W, 2.8, seg)]
        rings.append(list(range(len(verts), len(verts) + seg)))
        for w in wall:
            verts.append(Vector((w.x * s_, w.y * s_, 0.0)))
    xs = np.array([v.x for v in verts])
    ys = np.array([v.y for v in verts])
    zs = cushion_z(xs, ys)
    for v, z in zip(verts, zs):
        v.z = float(z)
    d = _pts_eval(field, verts)
    for i, v in enumerate(verts):
        di = float(d[i])
        dent = 0.2 * (1.0 - _ss(-0.3, 0.22, di))
        lip = 0.12 * math.exp(-((di - 0.12) / 0.15) ** 2)
        fold = 0.025 * math.sin(math.atan2(v.y + 0.9, v.x) * 7.0) * math.exp(-((di - 0.45) / 0.4) ** 2) * _ss(0.0, 0.25, di)
        v.z = v.z - dent + (lip + fold) * (1.0 - _ss(0.93, 1.02, float(_liner_s(v.x, v.y))))
    faces = []
    for i in range(len(rings[0])):
        faces.append((0, rings[0][i], rings[0][(i + 1) % len(rings[0])]))
    for k in range(len(rings) - 1):
        _zip(rings[k], rings[k + 1], faces)
    # soften the heights over the mesh (the liner is lit per vertex: no steps), keeping the tucked edge
    nbr = [set() for _ in verts]
    for f_ in faces:
        for a in f_:
            for b in f_:
                if a != b:
                    nbr[a].add(b)
    edge = set(rings[-1]) | set(rings[-2]) | set(rings[-3])
    for _it in range(3):
        zs = [v.z for v in verts]
        for i, v in enumerate(verts):
            if i in edge or not nbr[i]:
                continue
            v.z = 0.5 * zs[i] + 0.5 * sum(zs[j] for j in nbr[i]) / len(nbr[i])
    return _bm_obj("dog_cushion", verts, faces), _pts_eval(field, verts)


# ----------------------------------------------------------------------------------------------
# Dog
# ----------------------------------------------------------------------------------------------

def _frame(f, up=(0, 0, 1)):
    f = Vector(f).normalized()
    s = f.cross(Vector(up)).normalized()
    u = s.cross(f).normalized()
    return f, s, u, Matrix((f, s, u)).transposed()


def _bump(t, c, w):
    return math.exp(-((t - c) / w) ** 2)


def dog():
    b = F.BENCH
    O = Vector(((b["x0"] + b["x1"]) / 2, (b["y0"] + b["y1"]) / 2, b["top"]))

    # ---------------- spine (rump -> chest), lying on its belly in a C that opens toward the board
    spine_ctrl = [Vector((1.5, 0.1)), Vector((1.1, -0.38)), Vector((0.15, -0.58)), Vector((-0.86, -0.46)),
                  Vector((-1.42, -0.04))]
    spine2 = S.catmull_rom([Vector((p.x, p.y, 0)) for p in spine_ctrl], samples=8)
    ZS = 0.86                                        # body section: a touch wider than tall

    def body_r(t):                                   # t: 0 rump .. 1 chest: round haunch, clear waist tuck, deep chest
        return 0.5 * (1.0 + 0.12 * _bump(t, 0.1, 0.12) - 0.23 * _bump(t, 0.42, 0.22) + 0.34 * _bump(t, 0.86, 0.2))
    nsp = len(spine2)
    spine, radii = [], []
    for i, p in enumerate(spine2):
        t = i / (nsp - 1)
        r = body_r(t)
        floor = cushion_z(p.x, p.y) - 0.08
        spine.append(Vector((p.x, p.y, floor + r * ZS * 0.86)))
        radii.append(r)
    chest = spine[-1]
    rump = spine[0]
    cdir = (spine[-1] - spine[-4]).normalized()
    cf, cs, cu, _CM = _frame(cdir)
    # ---------------- head pose: chin resting on the front-left of the bolster, face 3/4 to the seat
    f, s, u, M = _frame(Vector((-0.58, 0.78, -0.2)))
    H = Vector((-2.0, 0.6, 0.0))
    H.z = _rim_height(0.9) + 0.42                    # rests on the low front bolster
    RF, RS, RU = 0.47, 0.46, 0.44                    # cranium radii (along face, side, up)
    SN = 0.44                                        # snout tip centre along f
    tip = H + f * SN - u * 0.09
    nk = S.catmull_rom([chest - cf * 0.02 + Vector((0, 0, 0.16)), chest.lerp(H, 0.5) + Vector((0, 0, 0.14)) - f * 0.05,
                        H - f * 0.2 - u * 0.06], samples=6)
    # haunch + hind leg (+Y side, the visible one)
    hz = cushion_z(1.2, 0.25) + 0.16
    th_c = Vector((1.1, 0.16, hz + 0.18))
    th_ax = (Vector((math.cos(math.radians(-38)), math.sin(math.radians(-38)), 0)),
             Vector((-math.sin(math.radians(-38)), math.cos(math.radians(-38)), 0)), Vector((0, 0, 1)))
    hk0 = Vector((1.0, 0.46, hz - 0.02))
    hk1 = Vector((0.52, 0.74, cushion_z(0.52, 0.74) + 0.06))
    hd = hk1 - hk0
    hd.z = 0
    hd.normalize()
    hpaw = hk1 + hd * 0.05
    # front legs reaching forward under the chin
    flegs = []
    for (lx, ly), (px, py) in (((-1.6, 0.06), (-1.93, 0.52)), ((-1.2, 0.18), (-1.4, 0.8))):
        sh = Vector((lx, ly, cushion_z(lx, ly) + 0.42))
        a = Vector((lx + (px - lx) * 0.25, ly + (py - ly) * 0.3, cushion_z(lx, ly) + 0.14))
        bpt = Vector((px, py, cushion_z(px, py) + 0.08))
        pd = bpt - a
        pd.z = 0
        pd.normalize()
        flegs.append((S.catmull_rom([sh, a, a.lerp(bpt, 0.5) + Vector((0, 0, -0.01)), bpt], samples=3), bpt + pd * 0.07, pd))
    paws = [(q, d_, 0.23, 0.175) for _l, q, d_ in flegs] + [(hpaw, hd, 0.22, 0.16)]

    def floor_np(x, y):
        return cushion_z(x, y) - 0.07

    def paw_field(P, c, d_, rl, rw):
        sd = Vector((-d_.y, d_.x, 0.0))
        ax = (d_, sd, Vector((0, 0, 1)))
        p = f_ellf(P, c + Vector((0, 0, -0.01)), (rl, rw, 0.12), ax)
        for k in (-1, 0, 1):                         # three toe lobes across the front
            tc = c + d_ * (rl * 0.66 - 0.03 * abs(k)) + sd * (k * rw * 0.55) + Vector((0, 0, -0.02))
            p = smin(p, f_ell(P, tc, (0.085, 0.075, 0.075)), 0.02)
        for k in (-0.5, 0.5):                        # soft grooves between the toes
            g0 = c + d_ * (rl * 1.0) + sd * (k * rw * 0.55) + Vector((0, 0, 0.05))
            g1 = c + d_ * (rl * 0.35) + sd * (k * rw * 0.45) + Vector((0, 0, 0.1))
            p = smax(p, -f_cone(P, g0, g1, 0.022, 0.012), 0.02)
        return p

    def head_field(P):
        h = f_ellf(P, H, (RF, RS, RU), (f, s, u))
        h = smin(h, f_ellf(P, H + f * 0.2 + u * 0.15, (0.24, 0.36, 0.22), (f, s, u)), 0.1)            # broad brow
        # a short, round, blunt muzzle: as wide at the nose as at the stop (no greyhound wedge)
        h = smin(h, f_ellf(P, H + f * 0.3 - u * 0.08, (0.3, 0.3, 0.26), (f, s, u)), 0.12)
        h = smin(h, f_ellf(P, H + f * 0.42 - u * 0.12, (0.16, 0.28, 0.2), (f, s, u)), 0.08)            # blunt front pad
        for sd in (-1, 1):
            h = smin(h, f_ellf(P, H + f * 0.36 - u * 0.21 + s * sd * 0.16, (0.2, 0.2, 0.18), (f, s, u)), 0.08)   # flews / jowls
            h = smin(h, f_ellf(P, H + f * 0.18 - u * 0.12 + s * sd * 0.22, (0.26, 0.22, 0.22), (f, s, u)), 0.1)   # cheeks
        h = smin(h, f_ellf(P, H + f * 0.34 - u * 0.24, (0.3, 0.24, 0.14), (f, s, u)), 0.08)           # jaw
        # chin + jowls squash onto the bolster: flatten the underside so the sides bulge out over it
        return smax(h, (H.z - 0.38) - P[2], 0.12)

    def body_field(P):
        d = f_chain(P, spine, radii, k=0.06, scale=(1.0, 1.0, ZS))
        mi = nsp // 2
        bt = (spine[mi + 2] - spine[mi - 2]).normalized()
        bs_ = Vector((-bt.y, bt.x, 0)).normalized()
        bc = spine[mi] + bs_ * 0.06
        bc.z = cushion_z(bc.x, bc.y) + 0.04
        d = smin(d, f_ellf(P, bc, (1.15, 0.6, 0.2), (bt, bs_, Vector((0, 0, 1)))), 0.22)           # belly spreads on the liner
        kc = chest + cf * 0.16 + Vector((0, 0, -0.1))
        d = smin(d, f_ellf(P, kc, (0.5, 0.52, 0.44), (cf, cs, cu)), 0.16)                          # chest keel / prow
        for sd in (-1, 1):
            d = smin(d, f_ellf(P, chest + cs * sd * 0.26 + Vector((0, 0, 0.08)) - cf * 0.05, (0.36, 0.26, 0.38), (cf, cs, cu)), 0.14)  # shoulders
        d = smin(d, f_chain(P, nk, [0.42 - 0.11 * i / (len(nk) - 1) for i in range(len(nk))]), 0.24)                                      # neck, big fillet
        d = smin(d, f_ellf(P, th_c, (0.62, 0.42, 0.46), th_ax), 0.16)                             # haunch
        d = smin(d, f_ellf(P, Vector((1.0, -0.46, hz + 0.12)), (0.5, 0.3, 0.38), th_ax), 0.16)    # far haunch
        tax = (Vector((-0.8, 0.6, 0.0)), Vector((0.6, 0.8, 0.0)), Vector((0, 0, 1)))
        d = smin(d, f_ellf(P, Vector((0.95, 0.4, hz + 0.1)), (0.42, 0.24, 0.3), tax), 0.07)          # thigh muscle
        d = smin(d, f_ell(P, hk0 + Vector((0.1, -0.02, -0.02)), (0.15, 0.14, 0.14)), 0.05)          # heel (hock point)
        d = smin(d, f_chain(P, [hk0 + Vector((0.08, -0.02, -0.02)), hk0.lerp(hk1, 0.5) + Vector((0, 0.03, -0.02)), hk1],
                            [0.14, 0.13, 0.13]), 0.05)                                             # shin
        for pts, _q, _d in flegs:
            rr = [0.2 * (1.0 - 0.2 * i / (len(pts) - 1)) for i in range(len(pts))]
            d = smin(d, f_chain(P, pts, rr), 0.1)
        for c, d_, rl, rw in paws:
            d = smin(d, paw_field(P, c, d_, rl, rw), 0.06)
        # the belly, chest and paws flatten where they press on the liner
        return smax(d, floor_np(P[0], P[1]) - P[2], 0.08)

    def base_field(P):
        return smin(body_field(P), head_field(P), 0.08)

    # ---------------- smile: a soft carved crease, from under the nose along the lip to an up-curled corner
    mouths = []
    for sd in (1, -1):
        ctrl = [H + f * 0.57 - u * 0.27, H + f * 0.53 - u * 0.29 + s * sd * 0.11, H + f * 0.46 - u * 0.26 + s * sd * 0.22,
                H + f * 0.41 - u * 0.21 + s * sd * 0.29, H + f * 0.39 - u * 0.15 + s * sd * 0.31, H + f * 0.4 - u * 0.1 + s * sd * 0.31]
        pts, nrm = _onto(base_field, S.catmull_rom(ctrl, samples=5))
        mouths.append((pts, nrm))

    def carve_mouth(P, d):
        for pts, _n in mouths:
            d = smax(d, -(f_chain(P, pts, [0.026] * len(pts))), 0.02)
        return d
    mlo = [min(p[i] for pts, _n in mouths for p in pts) - 0.1 for i in range(3)]
    mhi = [max(p[i] for pts, _n in mouths for p in pts) + 0.1 for i in range(3)]

    def dog_field(P):
        return base_field(P)

    # ---------------- ears: broad, thin, cupped leaf flaps (one smooth surface each), laid out before the head is
    # meshed: they are welded into the head SDF with a broad root fillet (no slot where the ear goes in). The
    # near one hangs over the cheek; the far one flops over the bolster crest
    import bpy
    rim0, _cr, _ct = bed_rim(None)
    rim_surf = S.Surface(rim0)
    path = _oval_path(BED_A - RIM_W, BED_B - RIM_W, 2.8, 400)
    target = H - s * 0.8
    cpt, cn, _s = min(path, key=lambda e: (e[0].x - target.x) ** 2 + (e[0].y - target.y) ** 2)
    hh = _rim_height(cpt.y)
    ears = []
    for side in (1, -1):
        if side > 0:
            ctrl = [H + u * 0.28 + s * 0.22 - f * 0.1, H + u * 0.1 + s * 0.48 - f * 0.12,
                    H - u * 0.2 + s * 0.58 - f * 0.07, H - u * 0.42 + s * 0.58 + f * 0.03]
        else:
            ctrl = [H + u * 0.28 - s * 0.22 - f * 0.1, H + u * 0.08 - s * 0.5 - f * 0.16,
                    cpt + Vector((0, 0, hh + 0.1)) - cn * 0.1,
                    cpt + cn * (RIM_W * 0.42) + Vector((0, 0, hh * 0.93))]
        raw = S.catmull_rom(ctrl, samples=6)
        qbs, nbs = _onto(base_field, raw)
        pts, nrms = [], []
        nraw = len(raw)
        for k, q in enumerate(raw):
            t = k / (nraw - 1)
            qb, nb = qbs[k], nbs[k]
            qr, nr = rim_surf.nearest(q, 0.0)
            use_rim = side < 0 and (qr - q).length < (qb - q).length and t > 0.3
            qq, nn = (qr, nr) if use_rim else (qb, nb)
            if side > 0 and t > 0.55:                  # the hanging part: keep it clear of the cheek, facing out
                nn = (nn + s * 0.8).normalized()
            off = 0.035 + 0.02 * (1.0 - t) + (0.05 * _ss(0.15, 0.45, t) if side > 0 else 0.0)   # the near flap stands off the cheek
            pts.append(qq + nn * off if t > 0.08 else qb - nb * 0.04)
            nrms.append(nn)
        for _it in range(3):                          # relax kinks
            pts = [pts[0]] + [(pts[i - 1] + pts[i] * 2 + pts[i + 1]) / 4 for i in range(1, len(pts) - 1)] + [pts[-1]]
            nrms = [nrms[0]] + [(nrms[i - 1] + nrms[i] * 2 + nrms[i + 1]).normalized() for i in range(1, len(nrms) - 1)] + [nrms[-1]]
        n = len(pts)
        ts = [i / (n - 1) for i in range(n)]
        # a flat leaf: narrow rolled root, broad middle, tapering to a soft rounded point; thin toward the edge
        widths = [0.07 + 0.25 * math.sin(math.pi * (0.1 + 0.8 * t)) ** 0.6 for t in ts]      # round spoon tip
        thick = [0.08 - 0.042 * _ss(0.0, 0.35, t) for t in ts]
        fld = (lambda pts_, nr_, w_, t_, cu: (lambda P_: f_leaf(P_, pts_, nr_, w_, t_, cup=cu)))(pts, nrms, widths, thick, 0.25 if side > 0 else 0.5)
        ears.append(dict(side=side, pts=pts, nrms=nrms, field=fld,
                         lo=[min(p[i] for p in pts) - 0.35 for i in range(3)], hi=[max(p[i] for p in pts) + 0.35 for i in range(3)]))
    bpy.data.objects.remove(rim0, do_unlink=True)

    def ears_on(P_, d_):
        """Weld the ears into the skull: a broad fillet at the root, a gentle fold where a flap lies on the cheek."""
        for e in ears:
            r0 = e["pts"][0]
            dr = np.sqrt((P_[0] - r0.x) ** 2 + (P_[1] - r0.y) ** 2 + (P_[2] - r0.z) ** 2)
            k = 0.025 + 0.085 * np.exp(-(dr / 0.28) ** 2)
            d_ = smin(d_, e["field"](P_), k)
        return d_

    # ---------------- split into meshes: the head (decimated detail) and body (even quad flow) meet along the
    # collar line, which hides the join; each paw is its own finely meshed piece (toes), cut out of the others
    # by a sphere. Every piece runs on past its join, tucked 0.02 under its neighbour, so its rounded end hides.
    kc_ = len(nk) // 2
    cc = nk[kc_]
    ct = (nk[kc_ + 1] - nk[kc_ - 1]).normalized()
    OV, TK = 0.18, 0.02
    PR, POV, PTK = 0.3, 0.09, 0.04             # paw sphere, overrun, tuck (the quad-flow body relaxes inward a bit)
    paw_cs = [c + d_ * 0.06 for c, d_, _a, _b in paws]

    def cutf(P_):
        return (P_[0] - cc.x) * ct.x + (P_[1] - cc.y) * ct.y + (P_[2] - cc.z) * ct.z

    def hdist(P_):
        return np.sqrt((P_[0] - H.x) ** 2 + (P_[1] - H.y) ** 2 + (P_[2] - H.z) ** 2)

    def paw_cut(P_, d_):
        for pc in paw_cs:
            r = np.sqrt((P_[0] - pc.x) ** 2 + (P_[1] - pc.y) ** 2 + (P_[2] - pc.z) ** 2)
            d_ = smax(d_ + PTK * _ssn(0.0, 0.06, PR - r), (PR - POV) - r, 0.004)
        return d_

    def split_head(P_, d_):
        c_, hd_ = cutf(P_), hdist(P_)
        d_ = d_ + TK * np.maximum(_ssn(0.0, 0.08, -c_), _ssn(0.86, 0.94, hd_))
        d_ = smax(d_, -(c_ + OV), 0.004)
        d_ = smax(d_, hd_ - 1.0, 0.004)
        return paw_cut(P_, d_)

    def split_body(P_, d_):
        c_ = cutf(P_)
        d_ = d_ + TK * _ssn(0.0, 0.08, c_) * (1.0 - _ssn(0.86, 0.94, hdist(P_)))
        d_ = smax(d_, c_ - OV, 0.004)
        return paw_cut(P_, d_)

    lo = (min(H.x - 0.95, -3.0), -1.15, -0.05)
    hi = (2.25, 1.45, H.z + 0.6)
    VOX = 0.02
    dgrid, glo, gax = sdf_grid(dog_field, lo, hi, VOX)
    GP = (gax[0][:, None, None], gax[1][None, :, None], gax[2][None, None, :])
    body = grid_mesh("dog_body", split_body(GP, dgrid), glo, VOX, lambda P_: split_body(P_, dog_field(P_)), smooth=4)
    del dgrid, GP

    def head_full(P_):                               # ears welded on after the head is cut free of body and paws
        return ears_on(P_, split_head(P_, dog_field(P_)))
    hlo = [min([H[i] - 1.05] + [e["lo"][i] for e in ears]) for i in range(3)]
    hhi = [max([H[i] + 1.05] + [e["hi"][i] for e in ears]) for i in range(3)]
    hlo[2] = max(hlo[2], -0.05)
    HVOX = 0.013
    hgrid, hglo, hax = sdf_grid(head_full, hlo, hhi, HVOX, patches=[(mlo, mhi, carve_mouth)])
    head = grid_mesh("dog_head", hgrid, hglo, HVOX, head_full, smooth=4)
    del hgrid
    pawm = []
    for k, pc in enumerate(paw_cs):
        def split_paw(P_, d_, pc=pc):
            r = np.sqrt((P_[0] - pc.x) ** 2 + (P_[1] - pc.y) ** 2 + (P_[2] - pc.z) ** 2)
            return smax(d_ + PTK * _ssn(0.0, 0.06, r - PR), r - PR - POV, 0.004)
        pm = sdf_mesh("dog_paw", lambda P_, sp=split_paw: sp(P_, dog_field(P_)), pc - Vector((0.5, 0.5, 0.5)),
                      pc + Vector((0.5, 0.5, 0.5)), 0.011, smooth=3)
        to_tris(pm, PAW_TRIS)
        relax(pm, 1, 0.3)
        pawm.append(pm)

    paw_pts = [c for c, _d, _a, _b in paws]

    ear_kd = []
    for e in ears:
        ear_kd += e["pts"]

    def keep(co):                                    # the face, the ear outlines, an even neck at the body join
        w = max(_ss(1.05, 0.55, (co - (H + f * 0.25)).length), 0.8 * _ss(0.4, 0.15, abs((co - cc).dot(ct))))
        return max(w, 0.85 * _ss(0.4, 0.2, min((co - q).length for q in ear_kd)))
    to_tris(head, HEAD_TRIS, keep=keep, keep_factor=0.5)
    relax(head, 2, 0.3)
    if quads(body, BODY_QUADS):
        relax(body, 2, 0.3)
    else:
        to_tris(body, 2 * BODY_QUADS)
        relax(body, 2, 0.3)
    surf = Surfaces([head, body])
    body_surf = S.Surface(body)

    def on(p, off):
        q, _n = surf.nearest(p, off)
        return q

    # ---------------- colour: knight-like warm tan, darker back ridge, light muzzle/chest/belly/paws,
    # painted satin-vinyl gloss
    FUR = (0.33, 0.09, 0.032)                        # linear albedo; the parts use the white swatch
    base = FUR
    dark = (0.8, 0.66, 0.62)
    light = (0.62, 0.25, 0.105)                      # warm tan muzzle / chest / belly / paws
    lo_ = O.copy()

    def dog_tint(co, n):
        p = co - lo_
        c = base
        back = _ss(0.4, 0.92, n.z) * _ss(0.6, 1.0, (p - H).length) * _ss(0.6, 0.8, p.z)
        c = _mix(c, (c[0] * dark[0], c[1] * dark[1], c[2] * dark[2]), back * 0.85)
        rel = p - H
        along = rel.dot(f)
        muz = _ss(0.2, 0.4, along) * (1.0 - _ss(0.08, 0.26, rel.dot(u)) * 0.45)
        chest_l = _ss(0.65, 0.15, (p - (chest + Vector((0, 0.38, -0.08)))).length) * 0.75
        paw = sum(_ss(0.32, 0.12, (p - q).length) for q in paw_pts)
        under = _ss(-0.05, -0.6, n.z) * 0.6
        c = _mix(c, light, max(muz * 0.85, chest_l, min(1.0, paw) * 0.6, under))
        return vinyl(c, n, strength=0.5 * (1.0 - back * 0.35))

    from mathutils import kdtree
    hv = [v.co.copy() for v in head.data.vertices]
    hkd = kdtree.KDTree(len(hv))
    for i_, v in enumerate(hv):
        hkd.insert(v, i_)
    hkd.balance()
    ear_w = np.zeros(len(hv))
    for e in ears:
        ear_w = np.maximum(ear_w, _ssn(0.05, 0.0, _pts_eval(e["field"], hv)))
    ear_n = [nn for e in ears for nn in e["nrms"]]

    def head_tint(co, n):
        c = dog_tint(co, n)
        p = co - lo_
        _q, i_, _d = hkd.find(p)
        w = float(ear_w[i_])
        if w <= 0.0:
            return c
        k = min(range(len(ear_kd)), key=lambda j: (p - ear_kd[j]).length_squared)
        under = _ss(0.1, -0.6, n.dot(ear_n[k]))
        ec = vinyl(tuple(base[j] * (0.72, 0.58, 0.52)[j] * (1.0 - 0.22 * under) for j in range(3)), n, strength=0.38)
        return _mix(c, ec, w)

    parts = [(head, "white", head_tint), (body, "white", dog_tint)] + [(pm, "white", dog_tint) for pm in pawm]
    ear_fields = [e["field"] for e in ears]

    # ---------------- bed: dented by the dog and the far ear
    def press_field(P):
        return np.minimum(dog_field(P), ear_fields[1](P))
    rim, crease, rim_ct = bed_rim(press_field)
    cush, cush_ct = bed_cushion(dog_field)

    # ---------------- closed eyes: soft downward arcs, set low and close to the stop
    for side in (1, -1):
        E = H + f * 0.33 + u * 0.09 + s * side * 0.225
        E, en = surf.nearest(E, 0.0)
        e = (s * side * 0.75 - f * 0.66)
        e = (e - en * e.dot(en)).normalized()
        dn = (-u - en * (-u).dot(en)).normalized()
        pts = []
        for k in range(9):
            x = -1.0 + 2.0 * k / 8
            pts.append(E + e * (0.105 * x) + dn * (0.032 * (1.0 - x * x) - 0.011) + en * 0.014)
        arc = S.tube("dog_eye", pts, 0.021, segments=6, cap_rings=2, radius_fn=lambda t: 0.72 + 0.28 * math.sin(math.pi * t))
        parts.append((arc, "dog_nose", lambda co, n: (1.15, 1.1, 1.05)))
        if side > 0:
            peek = (E, en, e, dn)
    # ---------------- nose: a rounded dark-brown bean (SDF: fuller top, narrower bottom, soft nostrils)
    nc = on(tip + f * 0.24, 0.0) + f * 0.03 + u * 0.03

    def nose_field(P):
        dx, dy, dz = P[0] - nc.x, P[1] - nc.y, P[2] - nc.z
        lf, ls, lu = dx * f.x + dy * f.y + dz * f.z, dx * s.x + dy * s.y + dz * s.z, dx * u.x + dy * u.y + dz * u.z
        t = np.clip(-lu / 0.12, 0.0, 1.0)
        ls = ls / (1.0 - 0.25 * t)
        nd = f_ell((lf, ls, lu), (0, 0, 0), (0.13, 0.185, 0.13))
        nd = smax(nd, lu - 0.1, 0.06)
        for sd in (-1, 1):
            nd = smax(nd, -f_ell((lf, ls, lu), (0.12, sd * 0.07, -0.015), (0.03, 0.035, 0.022)), 0.02)
        return nd
    nose = sdf_mesh("dog_nose", nose_field, nc - Vector((0.3, 0.3, 0.3)), nc + Vector((0.3, 0.3, 0.3)), 0.006, smooth=4)
    to_tris(nose, 400)
    relax(nose, 1, 0.3)

    def nose_tint(co, n):
        r = co - lo_ - nc
        k = 1.0 - 0.45 * _ss(0.0, -0.08, r.dot(u))
        return vinyl((0.04 * k, 0.022 * k, 0.016 * k), n, strength=0.75, power=10.0, sheen=0.6, fres=0.3,
                     hl=(0.5, 0.46, 0.42))
    parts.append((nose, "white", nose_tint))
    # dark line deep in the carved smile crease
    for pts, nrm in mouths:
        mp = [on(p, -0.006) for p in pts][1:]           # sits in the carved crease of the final surface
        parts.append((S.tube("dog_mouth", mp, 0.025, segments=5, cap_rings=2,
                             radius_fn=lambda t: 0.6 + 0.4 * math.sin(math.pi * min(1.0, t * 1.15))),
                      "dog_dark", lambda co, n: (0.55, 0.5, 0.5)))
    # ---------------- collar: a flat brown leather band hugging the neck, with a little mustard tag
    a1 = ct.cross(Vector((0, 0, 1))).normalized()
    a2 = a1.cross(ct).normalized()
    ring = []
    for i in range(26):
        th = math.tau * i / 26
        dv = a1 * math.cos(th) + a2 * math.sin(th)
        q, _n, _i, _d = body_surf.tree.ray_cast(cc - ct * 0.03, dv, 2.0)     # just body-side of the join (not its cap)
        ring.append((q + ct * 0.03 if q is not None else cc + dv * 0.38) + dv * 0.038)   # 0.038: band clear of the neck skin
    parts.append((S.tube("dog_collar", ring, 0.1, segments=6, closed=True, caps=False, flatten=0.4, up_hint=tuple(ct)),
                  "white", lambda co, n: vinyl((0.13, 0.045, 0.02), n, strength=0.4)))
    low = min(ring, key=lambda q: q.z - 0.6 * q.dot(Vector((0, 1, 0))))
    od = (low - cc).normalized()
    tag = S.ellipsoid("dog_tag", (0.035, 0.1, 0.1), center=(0, 0, 0), segments=10, rings=5)
    tag.data.transform(Matrix.Translation(low + od * 0.05 - Vector((0, 0, 0.1))) @ _frame(od)[3].to_4x4())
    tag.data.update()
    parts.append((tag, "toy_yellow", lambda co, n: vinyl((1.0, 1.0, 1.0), n, strength=0.6)))

    # ---------------- register the bed
    # contact occlusion painted into the tint: a soft shadowed crease wherever the dog sinks into the bed
    def contact_ao(dd):
        return 1.0 - 0.5 * math.exp(-(max(0.0, dd) / 0.11) ** 2)
    from mathutils import kdtree
    ckd = kdtree.KDTree(len(cush.data.vertices))
    for v in cush.data.vertices:
        ckd.insert(v.co, v.index)
    ckd.balance()

    def cush_tint(co, n):
        _q, i_, _d = ckd.find(co)
        a = contact_ao(float(cush_ct[i_]))
        return (0.97 * a, 0.95 * a, 0.93 * a)
    K.add(cush, "baked", "near", "dog_cushion", tint=cush_tint)
    for o in (rim, cush):
        S.transform(o, O)
    K.add(rim, "baked", "near", "toy_blue", tint=None)
    col = rim.data.color_attributes.get("Col")
    for li, loop in enumerate(rim.data.loops):
        cr = crease[loop.vertex_index]
        t = (1.0 - 0.16 * cr) * contact_ao(float(rim_ct[loop.vertex_index]))
        col.data[li].color = (0.86 * t, 0.9 * t, 0.92 * t, 1.0)

    for p_, sw, tint in parts:
        S.transform(p_, O)
    for p_, sw, tint in parts:
        part(p_, sw, tint=tint)
    pivot = O + Vector((0.0, -0.2, cushion_z(0, -0.2) - 0.1))
    anim("anim_dog_body", [p_ for p_, _s, _t in parts], pivot,
         {"breathe_scale": [0.0, 0.03, 0.06], "breathe_hz": 0.22, "trigger_wake": "clickable_dog"})

    # ---------------- wake beat: the near eye peeks open under a drowsy lid (hidden until then; kitchen.js shows
    # it and opens it along three-y). The ears are welded into the head, so there is no ear node any more
    E, en, e, dn = peek
    EYE_SINK = 0.004   # open eye (and its lid) proud enough to swallow the closed-eye arc instead of grazing it
    eye = S.ellipsoid("dog_eye_open", (0.085, 0.072, 0.05), center=(0, 0, 0), segments=12, rings=7)
    eye.data.transform(Matrix.Translation(E - en * EYE_SINK) @ Matrix((e, -dn, en)).transposed().to_4x4())
    if Matrix((e, -dn, en)).transposed().determinant() < 0:
        eye.data.flip_normals()
    eye.data.update()
    S.transform(eye, O)
    part(eye, "white", tint=lambda co, n: vinyl((0.018, 0.012, 0.01), n, strength=1.1, power=28.0, sheen=0.4, fres=0.25,
                                                 hl=(0.9, 0.88, 0.85)))
    # a drowsy upper lid over the top of the open eye
    lid = S.ellipsoid("dog_eye_lid", (0.094, 0.08, 0.06), center=(0, 0, 0), segments=14, rings=8)
    bm = bmesh.new()
    bm.from_mesh(lid.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y < 0.042], context="VERTS")
    bm.to_mesh(lid.data)
    bm.free()
    lid.data.transform(Matrix.Translation(E - en * EYE_SINK) @ Matrix((e, -dn, en)).transposed().to_4x4())
    if Matrix((e, -dn, en)).transposed().determinant() < 0:
        lid.data.flip_normals()
    lid.data.update()
    S.transform(lid, O)
    part(lid, "white", tint=dog_tint)
    anim("anim_dog_eye", [eye, lid], O + E, {"peek": 1}, bake_offset=tuple(en * 0.35))

    # ---------------- tail: thick root buried in the rump, tapering to a rounded tip, curled forward along the
    # outside of the haunch, where the seat can see it
    tdir = (spine[0] - spine[2]).normalized()
    tb = rump + tdir * 0.38 + Vector((0, 0, 0.08))
    tctrl = [tb - tdir * 0.28, tb, Vector((2.03, 0.34, tb.z - 0.04)), Vector((1.9, 0.6, cushion_z(1.9, 0.6) + 0.17)),
             Vector((1.62, 0.76, cushion_z(1.62, 0.76) + 0.12)), Vector((1.32, 0.84, cushion_z(1.32, 0.84) + 0.1)),
             Vector((1.06, 0.86, cushion_z(1.06, 0.86) + 0.09))]
    tpts = S.catmull_rom(tctrl, samples=4)
    tpts = [Vector((q.x, q.y, max(q.z, cushion_z(q.x, q.y) + 0.07))) for q in tpts]
    nt = len(tpts)
    trad = [0.16 * (1.0 - 0.66 * (i / (nt - 1)) ** 0.8) for i in range(nt)]
    tfield = lambda P_: f_chain(P_, tpts, trad, k=0.02)
    tlo = [min(p[i] for p in tpts) - 0.3 for i in range(3)]
    thi = [max(p[i] for p in tpts) + 0.3 for i in range(3)]
    tail = sdf_mesh("dog_tail", tfield, tlo, thi, 0.016, smooth=3)
    to_tris(tail, 420)
    relax(tail, 1, 0.3)
    S.transform(tail, O)
    tail_c = _mix(base, (base[0] * dark[0], base[1] * dark[1], base[2] * dark[2]), 0.45)
    part(tail, "white", tint=lambda co, n: vinyl(tail_c, n, strength=0.4))
    anim("anim_dog_tail", [tail], O + tb, {"wag_axis": [0, 0, 1], "wag_deg": 18.0, "wag_hz": 1.1})
    empty("clickable_dog", O + Vector((-0.2, 0.0, 0.9)), (0, 0, 0), {"radius": 3.2})
