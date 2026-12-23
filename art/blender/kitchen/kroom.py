"""kroom: the room shell.

floor     raised, bevelled checker tiles over a sunken grout bed (per-tile value jitter + glaze sheen)
walls     wainscot, raised bevelled backsplash tiles over grout, bullnose caps, striped upper wall,
          plate rail with plates, mint frieze, crown moulding
decor     framed posters, a "ROUTE 66" plaque, a pegboard with utensils, a fire extinguisher
ceiling   beams (unbaked "backdrop" region like koutside.ceiling, so they never block the bake's sky)
window    the +X window frame + casing (the outside diorama lives in koutside)
door      the -X teal kitchen back door (four-lite window, panels, knob, transom) + casing

Mount spots kept clear: neon (kprops.NEON, +Y wall), clock (kprops.CLOCK, -Y), ticket rail + menu board (-Y),
fridge (-Y), shelves (+X), cork board + cubby (-X). Wall decor sits above the tile band (z > 8.4).
"""
from __future__ import annotations

import math

import bmesh
from mathutils import Vector, noise

import kcommon as K
from kcommon import COUNTER_Z, FLOOR_Z, CEIL_Z, ROOM_X, ROOM_Y

S = K.S

TILE = 2.0          # backsplash tile size
TILE_Z0 = COUNTER_Z
TILE_Z1 = COUNTER_Z + 6.0
FLOOR_TILE = 4.0
RAIL_Z = 18.3       # plate-rail shelf top
CROWN_H = 2.0

WINDOW = dict(y0=4.0, y1=18.0, z0=COUNTER_Z + 0.6, z1=14.0)     # on the +X wall
DOOR = dict(y0=-5.0, y1=3.0, z1=FLOOR_Z + 27.0)                  # on the -X wall
DOOR_TINT = (0.72, 0.86, 0.9)    # leaf + panels, a deeper teal than the wainscot

# wall frames: u runs along the wall, z up, d = distance into the room. (u, z, d) is right-handed, so a
# CCW loop in (u, z) faces the room.
WALL_U = {"n": (-ROOM_X, ROOM_X), "s": (-ROOM_X, ROOM_X), "e": (-ROOM_Y, ROOM_Y), "w": (-ROOM_Y, ROOM_Y)}
WALL_ID = {"n": 0, "s": 1, "e": 2, "w": 3}
WALL_ROT = {"n": 0.0, "s": 180.0, "e": -90.0, "w": 90.0}
# u spans that must stay open (window/door reveals + casings, the fridge)
WIN_U = (-WINDOW["y1"] - 1.0, -WINDOW["y0"] + 1.0)
DOOR_U = (DOOR["y0"] - 1.0, DOOR["y1"] + 1.0)
FRIDGE_U = (16.6, 23.4)     # -Y wall, u = -x


def wpt(w, u, z, d=0.0):
    if w == "n":
        return Vector((u, ROOM_Y - d, z))
    if w == "s":
        return Vector((-u, -ROOM_Y + d, z))
    if w == "e":
        return Vector((ROOM_X - d, -u, z))
    return Vector((-ROOM_X + d, u, z))


UDIR = {"n": Vector((1, 0, 0)), "s": Vector((-1, 0, 0)), "e": Vector((0, -1, 0)), "w": Vector((0, 1, 0))}


def u_of(w, c):
    return {"n": c.x, "s": -c.x, "e": -c.y, "w": c.y}[w]


def _hash(*k):
    h = 0
    for i, v in enumerate(k):
        h ^= (int(v) * (73856093, 19349663, 83492791, 2654435761)[i % 4]) & 0xFFFFFFFF
    h = (h ^ (h >> 13)) * 1274126177 & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFF) / 65535.0


def _tile_swatch(iu, iz, wall_id):
    h = (iu * 73856093) ^ (iz * 19349663) ^ (wall_id * 83492791)
    h = (h ^ (h >> 13)) & 0xFFFF
    r = (h % 100) / 100.0
    if r < 0.42:
        return "tile_cream"
    if r < 0.60:
        return "tile_mint"
    if r < 0.75:
        return "tile_butter"
    if r < 0.90:
        return "tile_pink"
    return "tile_sky"


# ----------------------------------------------------------------------------------------------
# Mesh builders
# ----------------------------------------------------------------------------------------------

def _lin(a, b, n):
    return [a + (b - a) * i / n for i in range(n + 1)]


def ring_panel(bm, P, a0, a1, b0, b1, prof, na=1, nb=1, top=True):
    """A rectangular raised panel: concentric rectangle loops from prof[(inset, h), ...] (outer -> inner),
    capped by a top grid (na x nb) at the last loop. P(a, b, h) -> world point; (a, b, h) right-handed.
    Returns the bmesh faces created."""
    it, ht = prof[-1]
    A = _lin(a0 + it, a1 - it, na)
    B = _lin(b0 + it, b1 - it, nb)
    faces = []
    grid = [[bm.verts.new(P(A[i], B[j], ht)) for j in range(nb + 1)] for i in range(na + 1)]
    if top:
        for i in range(na):
            for j in range(nb):
                faces.append(bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1])))
    idx = [(i, 0) for i in range(na + 1)] + [(na, j) for j in range(1, nb + 1)] + \
          [(i, nb) for i in range(na - 1, -1, -1)] + [(0, j) for j in range(nb - 1, 0, -1)]
    st = [((A[i] - A[0]) / max(1e-6, A[-1] - A[0]), (B[j] - B[0]) / max(1e-6, B[-1] - B[0])) for i, j in idx]
    inner = [grid[i][j] for i, j in idx]
    for ins, h in reversed(prof[:-1]):
        outer = [bm.verts.new(P(a0 + ins + s * (a1 - a0 - 2 * ins), b0 + ins + t * (b1 - b0 - 2 * ins), h)) for s, t in st]
        m = len(outer)
        for k in range(m):
            k2 = (k + 1) % m
            faces.append(bm.faces.new((outer[k], outer[k2], inner[k2], inner[k])))
        inner = outer
    return faces


def sweep(bm, P, us, runs, cap=False):
    """Extrude a profile along u. runs: list of smooth runs [(d, z), ...] (each run gets its own verts, so
    the joints between runs stay crisp). Profile order: from the wall/bottom outward and up."""
    for run in runs:
        rows = [[bm.verts.new(P(u, z, d)) for (d, z) in run] for u in us]
        for i in range(len(us) - 1):
            for k in range(len(run) - 1):
                bm.faces.new((rows[i][k], rows[i + 1][k], rows[i + 1][k + 1], rows[i][k + 1]))
    if cap:
        pts = [p for run in runs for p in run]
        clean = []
        for p in pts:
            if not clean or (abs(p[0] - clean[-1][0]) + abs(p[1] - clean[-1][1])) > 1e-5:
                clean.append(p)
        for u, rev in ((us[0], False), (us[-1], True)):
            vs = [bm.verts.new(P(u, z, d)) for (d, z) in clean]
            if rev:
                vs.reverse()
            f = bm.faces.new(vs)
            bmesh.ops.triangulate(bm, faces=[f])


def mesh(name, build):
    bm = bmesh.new()
    build(bm)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    return K._to_obj(name, bm)


def _steps(u0, u1, step, extra=()):
    n = max(1, int(math.ceil((u1 - u0) / step)))
    us = sorted(set([round(x, 4) for x in _lin(u0, u1, n) + [e for e in extra if u0 < e < u1]]))
    return us


def _mount(objs, w, u):
    """Decor is built in a local frame (x along the wall, z absolute, local -y into the room)."""
    return K.place(objs, wpt(w, u, 0.0), WALL_ROT[w])


def _face_out(obj, axis=2, sign=1.0):
    """Make an open single-sided mesh face +axis (before placement)."""
    me = obj.data
    tot = sum(p.normal[axis] * p.area for p in me.polygons)
    if tot * sign < 0:
        for p in me.polygons:
            p.flip()
        me.update()


def _face_outward(obj):
    """Make a closed mesh's faces point away from its centroid."""
    me = obj.data
    c = sum((v.co for v in me.vertices), Vector()) / max(1, len(me.vertices))
    tot = sum((p.center - c).dot(p.normal) * p.area for p in me.polygons)
    if tot < 0:
        for p in me.polygons:
            p.flip()
        me.update()


# ----------------------------------------------------------------------------------------------
# Floor: raised bevelled checker tiles over a sunken grout bed
# ----------------------------------------------------------------------------------------------
GROUT_D = 0.07


def floor():
    xs = [-ROOM_X + FLOOR_TILE * i for i in range(int(2 * ROOM_X / FLOOR_TILE))]
    ys = [-24.0 + FLOOR_TILE * j for j in range(12)]
    P = lambda a, b, h: Vector((a, b, FLOOR_Z + h))
    prof = [(0.05, -GROUT_D), (0.18, 0.0)]

    def build(bm):
        for x0 in xs:
            for y0 in ys:
                y1 = y0 + FLOOR_TILE
                if y0 < -ROOM_Y or y1 > ROOM_Y:
                    continue           # edge rows sit under the -Y/+Y counter runs (grout bed covers)
                if x0 >= ROOM_X - 4.0 - 1e-3 and y0 >= -1e-3:
                    continue           # under the sink run
                b0, b1 = y0, y1
                cx, cy = x0 + 2.0, (b0 + b1) / 2
                near = max(abs(cx), abs(cy)) < 12.0
                n = 4 if near else 2
                ring_panel(bm, P, x0, x0 + FLOOR_TILE, b0, b1, prof, na=n,
                           nb=max(1, int(round(n * (b1 - b0) / FLOOR_TILE))))
    obj = mesh("floor_tiles", build)

    def sw(c, n):
        i = math.floor(c.x / FLOOR_TILE)
        j = math.floor(c.y / FLOOR_TILE)
        return "floor_a" if (i + j) % 2 == 0 else "floor_b"

    def tint(co, n):
        i = math.floor(co.x / FLOOR_TILE + 1e-4 * n.x)
        j = math.floor(co.y / FLOOR_TILE + 1e-4 * n.y)
        fx = co.x / FLOOR_TILE - math.floor(co.x / FLOOR_TILE)
        fy = co.y / FLOOR_TILE - math.floor(co.y / FLOOR_TILE)
        jit = 1.0 + 0.05 * (_hash(i, j, 7) - 0.5)
        sheen = 1.0 + 0.035 * (0.5 - 0.5 * (fx + fy))          # soft glaze, brighter toward one corner
        low = 1.0 + 0.03 * noise.noise(co * 0.15 + Vector((3.1, 1.7, 0.4)))
        edge = 0.9 if co.z < FLOOR_Z - 0.01 else 1.0
        v = jit * sheen * low * edge
        return (v, v, v * 0.995)
    K.add(obj, "baked", "shell", faces=sw, tint=tint)
    # grout bed (sunken; shows between the tiles)
    gx = K.grid_lines(-ROOM_X, ROOM_X, lambda c: FLOOR_TILE)
    gy = K.grid_lines(-ROOM_Y, ROOM_Y, lambda c: FLOOR_TILE, extra=tuple(range(-20, 21, 4)))
    g = K.grid_plane("floor_grout", gx, gy, FLOOR_Z - GROUT_D + 0.005)
    K.add(g, "baked", "shell", "baseboard", tint=(0.93, 0.92, 0.9))
    return obj


# ----------------------------------------------------------------------------------------------
# Walls
# ----------------------------------------------------------------------------------------------

def _zs_low(extra=()):
    zs = [FLOOR_Z + i * 2.0 for i in range(0, 7)]  # -10.4 .. 1.6 (behind counters / wainscot)
    zs += [FLOOR_Z + 1.0, TILE_Z0 - 0.35, 3.6, 5.6, TILE_Z1]
    return K.grid_lines(FLOOR_Z, TILE_Z1, lambda c: 100.0, extra=tuple(zs) + tuple(extra))


# Upper wall rows: dense enough (~1.1) that the vertex-light bake can hold the soft contact shadows of
# the posters / plate rail / crown without smearing them over a whole 2 x 4 cell.
WALL_TOP = CEIL_Z - CROWN_H + 0.1          # the crown covers the wall above this
UPPER_ZS = [TILE_Z1, 8.6, 9.8, 11.0, 12.2, 13.4, 14.6, 15.8, 17.0, RAIL_Z - 0.62, RAIL_Z + 0.02, 19.5, WALL_TOP]


def _tile_cols(w):
    """Tile columns (u0 of each tile) on a wall, skipping openings and fully hidden spans."""
    u0, u1 = WALL_U[w]
    cols = []
    k = 0
    while u0 + (k + 1) * TILE <= u1 + 1e-6:
        a = u0 + k * TILE
        b = a + TILE
        k += 1
        if w == "e" and a >= WIN_U[0] - 0.01 and b <= WIN_U[1] + 0.01:
            continue
        if w == "w" and a >= DOOR_U[0] - 0.01 and b <= DOOR_U[1] + 0.01:
            continue
        if w == "s" and a >= FRIDGE_U[0] - 0.2 and b <= FRIDGE_U[1] + 0.8:
            continue
        cols.append(a)
    return cols


STRIPE = 1.5


def _upper_swatch(w, u, z):
    """Candy-stripe wallpaper: two cream bands + one mint band (ties to the frieze and tiles)."""
    if z < RAIL_Z - 0.3:
        u0 = WALL_U[w][0]
        k = math.floor((u - u0) / STRIPE + 1e-6) % 3
        return "tile_mint" if k == 2 else "wall"
    return "wainscot"


def _upper_tint(w, wid):
    base = K.vary(0.02, 0.4, wid + 3)
    u0 = WALL_U[w][0]

    def fn(co, n):
        v = base(co, n)[0]
        if co.z > TILE_Z1 + 0.01 and co.z < RAIL_Z - 0.3:
            v *= 1.06          # wallpaper reads a touch lighter/cleaner than the old plaster
        return (v, v, v)
    return fn


def walls():
    objs = []
    for w in ("n", "s", "e", "w"):
        u0, u1 = WALL_U[w]
        wid = WALL_ID[w]
        extra_u, extra_z = [], []
        keep = None
        if w == "e":
            a, b = -WINDOW["y1"], -WINDOW["y0"]
            extra_u, extra_z = [a, b], [WINDOW["z0"], WINDOW["z1"]]
            keep = lambda cu, cz, a=a, b=b: not (a < cu < b and WINDOW["z0"] < cz < WINDOW["z1"])
        elif w == "w":
            a, b = DOOR["y0"], DOOR["y1"]
            extra_u, extra_z = [a, b], [DOOR["z1"]]
            keep = lambda cu, cz, a=a, b=b: not (a < cu < b and cz < DOOR["z1"])
        if w == "w":       # the door wall's wainscot is in plain view: finer columns near the door
            sp_low = lambda c: 1.0 if -14.0 < c < 8.0 else 2.0
        else:
            sp_low = lambda c: 2.0
        us_lo = K.grid_lines(u0, u1, sp_low, extra=tuple(extra_u))
        us_hi = K.grid_lines(u0, u1, lambda c: STRIPE, extra=tuple(extra_u))
        frame = lambda u, z, w=w: wpt(w, u, z)
        lo = K.wall_plane("wall_lo_" + w, us_lo, _zs_low([z for z in extra_z if z <= TILE_Z1]), frame, keep)
        zs_hi = K.grid_lines(TILE_Z1, WALL_TOP, lambda c: 100.0,
                             extra=tuple(UPPER_ZS) + tuple(z for z in extra_z if z > TILE_Z1))
        hi = K.wall_plane("wall_hi_" + w, us_hi, zs_hi, frame, keep)
        cols = set(round(c, 3) for c in _tile_cols(w))

        def fn(c, n, w=w, u0=u0, wid=wid, cols=cols):
            z = c.z
            u = u_of(w, c)
            if z < TILE_Z0:
                return "wainscot"
            if z < TILE_Z1:
                k = math.floor((u - u0) / TILE)
                if round(u0 + k * TILE, 3) in cols:
                    return "trim"          # grout behind a raised tile
                cu = u0 + (k + 0.5) * TILE
                return _tile_swatch(math.floor(cu / TILE), math.floor((z - TILE_Z0) / TILE), wid)
            return _upper_swatch(w, u, z)

        def lo_tint(co, n, wid=wid):
            v = 1.0 + 0.03 * noise.noise(co * 0.4 + Vector((wid * 3.1 + 9.3, wid * 1.7, wid * 2.3)))
            if co.z > TILE_Z0 - 0.02:
                v *= 1.3       # grout: a clean light cream-grey, not the dark recess the bake makes it
            return (v, v, v * 0.98)
        K.add(lo, "baked", "shell", faces=fn, tint=lo_tint)
        K.add(hi, "baked", "shell", faces=fn, tint=_upper_tint(w, wid))
        objs += [lo, hi]
        backsplash(w)
        mouldings(w)
    return objs


TILE_PROF = [(0.07, 0.0), (0.12, 0.075), (0.25, 0.115)]


def _sat_tint(hx, k=0.8):
    """Per-channel multiplier that pushes a swatch away from grey (the warm bake light desaturates it)."""
    c = [int(hx[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]
    m = sum(c) / 3.0
    return tuple((ci / m) ** k for ci in c)


_SAT = {n: _sat_tint(K.SWATCHES[n][0]) for n in ("tile_cream", "tile_mint", "tile_butter", "tile_pink", "tile_sky")}
_SAT["tile_cream"] = (1.0, 1.0, 1.0)


def backsplash(w):
    """Raised, bevelled glazed tiles (grout shows between them on the wall plane behind)."""
    u0 = WALL_U[w][0]
    wid = WALL_ID[w]
    cols = _tile_cols(w)
    P = lambda a, b, h: wpt(w, a, b, h)

    def build(bm):
        for a in cols:
            for r in range(int(round((TILE_Z1 - TILE_Z0) / TILE))):
                b = TILE_Z0 + r * TILE
                ring_panel(bm, P, a, a + TILE, b, b + TILE, TILE_PROF)
    obj = mesh("tiles_" + w, build)

    def idx(c):
        u = u_of(w, c)
        k = math.floor((u - u0) / TILE)
        cu = u0 + (k + 0.5) * TILE
        return math.floor(cu / TILE), math.floor((c.z - TILE_Z0) / TILE)

    def sw(c, n):
        iu, iz = idx(c)
        return _tile_swatch(iu, iz, wid)

    def tint(co, n):
        u = u_of(w, co)
        fu = ((u - u0) / TILE) % 1.0
        fz = ((co.z - TILE_Z0) / TILE) % 1.0
        k = math.floor((u - u0) / TILE)
        iz = math.floor((co.z - TILE_Z0) / TILE)
        jit = 1.0 + 0.04 * (_hash(k, iz, wid, 11) - 0.5)
        # painted glaze (the material is unlit): a light band on the top + left pillow edges, a highlight
        # streak from the face's upper-left corner, the lower/right edges a shade darker
        nu = n.dot(UDIR[w])
        bev = 1.0 + 0.15 * max(0.0, n.z) + 0.12 * max(0.0, -nu) - 0.05 * max(0.0, -n.z) - 0.03 * max(0.0, nu)
        top = abs(n.z) < 0.5 and abs(nu) < 0.5           # the flat glazed face
        spot = 0.2 if (top and fz > 0.7 and fu < 0.3) else 0.0
        sheen = 1.0 + 0.06 * (fz - 0.5) - 0.04 * (fu - 0.5) + spot
        row = (1.16, 1.06, 1.0)[min(2, max(0, iz))]       # lower rows sit in the counter's shadow: lift them
        v = 1.22 * row * jit * sheen * bev      # lift out of the bake's dim/olive range into clean pastels
        sat = _SAT.get(sw(co, n), (1.0, 1.0, 1.0))
        cool = (0.97, 1.0, 1.06)                # cancel the warm bake cast so creams stay cream, not tan
        return (v * sat[0] * cool[0], v * sat[1] * cool[1], v * sat[2] * cool[2])
    K.add(obj, "baked", "shell", faces=sw, tint=tint)
    return obj


# profiles: (d, z) runs, from the wall/bottom outward and up
CAP_PROF = [[(0.0, -0.06), (0.17, -0.06), (0.2, -0.02)],
            [(0.2, -0.02), (0.3, 0.06), (0.34, 0.18), (0.3, 0.3), (0.18, 0.37), (0.0, 0.39)]]
SILL_PROF = [[(0.0, -0.3), (0.16, -0.3), (0.2, -0.24)],
             [(0.2, -0.24), (0.24, -0.12), (0.2, 0.0), (0.0, 0.02)]]
BASE_PROF = [[(0.0, 0.0), (0.32, 0.0)],
             [(0.32, 0.0), (0.32, 0.75), (0.28, 0.9)],
             [(0.28, 0.9), (0.2, 1.0), (0.12, 1.18), (0.0, 1.22)]]
_cove = [(1.05 + 0.75 * math.cos(math.radians(a)), -1.35 + 0.75 * math.sin(math.radians(a))) for a in (180, 160, 135, 112, 90)]
# two-step crown: a bold rounded bead, a small fillet, then the cove (casts a soft line onto the frieze)
CROWN_PROF = [[(0.0, -2.0), (0.22, -2.0), (0.3, -1.94), (0.34, -1.82), (0.31, -1.71), (0.24, -1.66)],
              [(0.24, -1.66), (0.31, -1.6), (0.31, -1.4)],
              [(0.3, -1.38)] + _cove[1:],
              [_cove[-1], (1.12, -0.48), (1.12, -0.3)],
              [(1.12, -0.3), (1.3, -0.24), (1.32, 0.0)]]
RAIL_PROF = [[(0.0, -0.62), (0.14, -0.57), (0.36, -0.38), (0.62, -0.25), (0.92, -0.2), (1.0, -0.06)],
             [(1.0, -0.06), (1.0, 0.18), (0.94, 0.27), (0.82, 0.25), (0.78, 0.16)],
             [(0.78, 0.16), (0.78, 0.0), (0.0, 0.0)]]


def _shift(runs, dz):
    return [[(d, z + dz) for (d, z) in run] for run in runs]


def _spans(w, holes):
    u0, u1 = WALL_U[w]
    spans = [(u0, u1)]
    for (a, b) in holes:
        out = []
        for (s0, s1) in spans:
            if b <= s0 or a >= s1:
                out.append((s0, s1))
                continue
            if a > s0:
                out.append((s0, a))
            if b < s1:
                out.append((b, s1))
        spans = out
    return [s for s in spans if s[1] - s[0] > 0.3]


def _lift_flat(prof, dz=0.025):
    """the same profile with its flat underside (the first run's lowest z) raised dz. The e/w mouldings use
    it, so in the corners, where both walls' sweeps overlap, their undersides no longer share a plane."""
    z0 = min(z for run in prof for _d, z in run)
    return [[(d, z + dz if abs(z - z0) < 1e-6 else z) for d, z in run] for run in prof]


def mouldings(w):
    P = lambda u, z, d: wpt(w, u, z, d)
    band_holes = []
    if w == "e":
        band_holes = [WIN_U]
    elif w == "w":
        band_holes = [DOOR_U]
    elif w == "s":
        band_holes = [(FRIDGE_U[0] + 0.3, WALL_U["s"][1])]
    base_holes = [DOOR_U] if w == "w" else ([(FRIDGE_U[0] + 0.3, WALL_U["s"][1])] if w == "s" else [])

    def build_band(bm):
        for (a, b) in _spans(w, band_holes):
            us = _steps(a, b, 8.0)
            sweep(bm, P, us, _shift(CAP_PROF if w in ("n", "s") else _lift_flat(CAP_PROF), TILE_Z1), cap=True)
            if w == "w":    # elsewhere the tile band starts on a counter top
                sweep(bm, P, us, _shift(SILL_PROF, TILE_Z0), cap=True)
    o = mesh("tile_caps_" + w, build_band)
    K.add(o, "baked", "shell", "trim", tint=K.vary(0.02, 0.5, 21))

    def build_base(bm):
        for (a, b) in _spans(w, base_holes):
            sweep(bm, P, _steps(a, b, 8.0), _shift(BASE_PROF, FLOOR_Z), cap=True)
    o = mesh("baseboard_" + w, build_base)
    K.add(o, "baked", "shell", "baseboard", tint=K.vary(0.02, 0.5, 22))

    u0, u1 = WALL_U[w]

    def build_top(bm):
        us = _steps(u0, u1, 8.0)
        sweep(bm, P, us, _shift(CROWN_PROF if w in ("n", "s") else _lift_flat(CROWN_PROF), CEIL_Z))
        # the n/s plate rails own the corners; e/w stop 0.01 short of their fronts (the shelf tops overlapped
        # coplanar in every corner)
        ru = us if w in ("n", "s") else _steps(u0 + 1.01, u1 - 1.01, 8.0)
        sweep(bm, P, ru, _shift(RAIL_PROF, RAIL_Z))
    o = mesh("crown_" + w, build_top)
    base = K.vary(0.02, 0.5, 23)

    def crown_tint(co, n):
        v = base(co, n)[0] * (1.0 + 0.10 * n.z)      # undersides/cove a shade darker, tops catch light
        return (v, v, v)
    K.add(o, "baked", "shell", "trim", tint=crown_tint)


# ----------------------------------------------------------------------------------------------
# Plates on the plate rail
# ----------------------------------------------------------------------------------------------
PLATE_PROF = [(0.0, 0.0), (0.55, 0.0), (0.84, 0.17), (1.0, 0.21), (0.98, 0.05)]   # dished well + raised rim
RIMS = ["mug_red", "mug_teal", "tile_butter", "fridge"]


def plates():
    """Evenly spaced plates (every 4.5, centred on each wall, clear of the corners), rims alternating."""
    spots = {
        "n": [4.5 * (i - 4) for i in range(9)],
        "s": [4.5 * (i - 4) for i in range(9)],
        "e": [4.5 * (i - 3) for i in range(7)],
        "w": [4.5 * (i - 3) for i in range(7)],
    }
    k = 0
    for w, us in spots.items():
        for u in us:
            R = 1.0 if k % 2 else 1.12
            pl = S.lathe("plate", [(r * R, z) for r, z in PLATE_PROF], segments=10, cap_bottom=False, cap_top=False)
            _face_out(pl, 2, 1.0)
            rim = RIMS[k % len(RIMS)]

            def face(c, n, R=R, rim=rim):
                r = math.hypot(c.x, c.y) / R
                return rim if r > 0.8 else "plate"
            def ptint(co, n, R=R):
                r = math.hypot(co.x, co.y) / R
                if r < 0.6:
                    v = 0.86 + 0.08 * (r / 0.6)            # darker dished well
                elif r < 0.9:
                    v = 0.94 + 0.2 * ((r - 0.6) / 0.3)     # rising to a light rim crest
                else:
                    v = 1.1
                return (v, v, v)
            K.add(pl, "baked", "shell", faces=face, tint=ptint, register=False)
            tilt = 86.0          # nearly upright: presents the dish to the room / the low cameras
            S.transform(pl, (0, -0.52 + R * math.cos(math.radians(tilt)), RAIL_Z + R * math.sin(math.radians(tilt)) + 0.01),
                        (tilt, 0, 0))
            _mount([pl], w, u)
            K.PARTS.append((pl, "baked", "shell"))
            k += 1


# ----------------------------------------------------------------------------------------------
# Wall decor (posters, plaque, pegboard, extinguisher)
# ----------------------------------------------------------------------------------------------
FRAME_PROF = [(0.0, 0.0), (0.04, 0.2), (0.13, 0.28), (0.26, 0.26), (0.34, 0.12), (0.4, 0.07)]


def _frame_poster(name, w, h, cz, frame_sw, panel_sw, na=2, nb=2, prof=FRAME_PROF):
    """Framed panel in the local frame (centered at x=0, panel facing local -y). Returns obj + panel depth."""
    P = lambda a, b, hh: Vector((a, -hh, b))
    obj = mesh(name, lambda bm: ring_panel(bm, P, -w / 2, w / 2, cz - h / 2, cz + h / 2, prof, na=na, nb=nb))
    ins = prof[-1][0] - 1e-3

    def face(c, n):
        e = min(c.x + w / 2, w / 2 - c.x, c.z - (cz - h / 2), (cz + h / 2) - c.z)
        return panel_sw if e > ins else frame_sw
    K.add(obj, "baked", "shell", faces=face, register=False)
    return obj, prof[-1][1]


def _fit(t, maxw, axis=0):
    """Scale a text mesh down (about its centre) so its extent along axis is <= maxw."""
    if not maxw:
        return t
    vs = t.data.vertices
    lo = min(v.co[axis] for v in vs)
    hi = max(v.co[axis] for v in vs)
    if hi - lo > maxw:
        k = maxw / (hi - lo)
        c = [sum(v.co[i] for v in vs) / len(vs) for i in range(3)]
        for v in vs:
            v.co = Vector(c) + (v.co - Vector(c)) * k
        t.data.update()
    return t


def _text(name, body, size, x, y, z, sw, spacing=1.0, maxw=None):
    t = K.text_mesh(name, body, size=size, extrude=0.0, center=(x, y, z), res=2, spacing=spacing)
    _fit(t, maxw)
    _face_out(t, 1, -1.0)
    K.add(t, "baked", "shell", sw, register=False)
    return t


def _sunburst(cx, cz, y, r, rays, sw_a, sw_b):
    def build(bm):
        c = bm.verts.new((cx, y, cz))
        ring = [bm.verts.new((cx + r * math.cos(math.tau * i / rays), y, cz + r * math.sin(math.tau * i / rays)))
                for i in range(rays)]
        for i in range(rays):
            bm.faces.new((c, ring[(i + 1) % rays], ring[i]))
    o = mesh("sunburst", build)
    _face_out(o, 1, -1.0)

    def face(cc, n):
        a = math.atan2(cc.z - cz, cc.x - cx) % math.tau
        return sw_a if int(a / (math.tau / rays)) % 2 == 0 else sw_b
    K.add(o, "baked", "shell", faces=face, register=False)
    return o


def _hotdog_art(cx, cz, y, s=1.0):
    parts = []
    bun = K.sphere("p_bun", (1.75 * s, 0.22 * s, 0.62 * s), (cx, y - 0.1, cz - 0.12 * s), seg=16, rings=6)
    K.add(bun, "baked", "shell", "bun", register=False)
    frank = S.capsule("p_frank", 0.3 * s, -2.05 * s, 2.05 * s, segments=10, rings_cap=3, rings_mid=1)
    S.transform(frank, (cx, y - 0.3, cz + 0.12 * s), (0, 90, 0), (1, 0.7, 1))
    K.add(frank, "baked", "shell", "frank", register=False)
    pts = [(cx - 1.6 * s + 3.2 * s * i / 10, y - 0.55, cz + 0.2 * s + 0.16 * s * math.sin(i * math.pi * 0.95)) for i in range(11)]
    mus = K.tube("p_mustard", S.catmull_rom(pts, samples=16), 0.085 * s, segments=5)
    K.add(mus, "baked", "shell", "bottle_mustard", register=False)
    return [bun, frank, mus]


def poster_hotdogs():
    """Vintage 'HOT DOGS' ad: sunburst + a hot dog, red frame (north wall, left of the neon)."""
    W, H, cz = 5.4, 7.0, 12.4
    fr, pd = _frame_poster("poster_hd", W, H, cz, "enamel_red", "placard")
    parts = [fr]
    # layers stepped >= 0.02 apart (closer, they z-fight at range)
    parts.append(_sunburst(0, cz - 0.6, -pd - 0.02, 2.25, 20, "tile_butter", "placard"))
    parts += _hotdog_art(0, cz - 0.6, -pd - 0.03, 0.95)
    parts.append(_text("p_txt1", "HOT DOGS", 0.95, 0, -pd - 0.045, cz + 2.4, "placard_red", maxw=4.2))
    parts.append(_text("p_txt2", "FRESH OFF THE GRILL", 0.4, 0, -pd - 0.045, cz - 2.75, "black_soft", spacing=1.05, maxw=4.0))
    _mount(parts, "n", -17.0)
    for p in parts:
        K.PARTS.append((p, "baked", "shell"))


def _dog_art(cx, cz, y):
    parts = []
    bun = K.sphere("d_bun", (1.9, 0.2, 0.55), (cx, y - 0.08, cz - 0.35), seg=16, rings=6)
    K.add(bun, "baked", "shell", "bun", register=False)
    body = S.capsule("d_body", 0.42, -1.5, 1.3, segments=10, rings_cap=3, rings_mid=1)
    S.transform(body, (cx - 0.1, y - 0.3, cz + 0.05), (0, 90, 0), (1, 0.6, 1))
    K.add(body, "baked", "shell", "dog", register=False)
    head = K.sphere("d_head", (0.55, 0.3, 0.5), (cx + 1.55, y - 0.38, cz + 0.45), seg=12, rings=6)
    K.add(head, "baked", "shell", "dog", register=False)
    snout = K.sphere("d_snout", (0.42, 0.25, 0.27), (cx + 2.05, y - 0.42, cz + 0.32), seg=10, rings=5)
    K.add(snout, "baked", "shell", "dog", register=False)
    nose = K.sphere("d_nose", (0.13, 0.1, 0.11), (cx + 2.45, y - 0.55, cz + 0.38), seg=8, rings=4)
    K.add(nose, "baked", "shell", "dog_nose", register=False)
    ear = K.sphere("d_ear", (0.22, 0.12, 0.45), (cx + 1.35, y - 0.6, cz + 0.25), seg=8, rings=5)
    S.transform(ear, (0, 0, 0))
    K.add(ear, "baked", "shell", "dog_dark", register=False)
    eye = K.sphere("d_eye", (0.08, 0.06, 0.1), (cx + 1.75, y - 0.66, cz + 0.6), seg=8, rings=4)
    K.add(eye, "baked", "shell", "dog_nose", register=False)
    tail = K.tube("d_tail", [(cx - 1.75, y - 0.3, cz + 0.1), (cx - 2.1, y - 0.3, cz + 0.4), (cx - 2.25, y - 0.3, cz + 0.75)], 0.09, segments=5)
    K.add(tail, "baked", "shell", "dog", register=False)
    pts = [(cx - 1.2 + 2.2 * i / 8, y - 0.58, cz + 0.42 + 0.12 * math.sin(i * math.pi * 0.9)) for i in range(9)]
    mus = K.tube("d_mustard", S.catmull_rom(pts, samples=12), 0.08, segments=5)
    K.add(mus, "baked", "shell", "bottle_mustard", register=False)
    return [bun, body, head, snout, nose, ear, eye, tail, mus]


def poster_topdog():
    """'TOP DOG' poster: a dachshund in a bun on mint, teal frame (south wall, above the ticket rail)."""
    W, H, cz = 6.2, 6.0, 12.2
    fr, pd = _frame_poster("poster_td", W, H, cz, "cab_teal", "fridge")
    parts = [fr]
    disc = K.rcyl("td_disc", 2.0, 0.04, (0, -pd - 0.02, cz - 0.35), r=0.0, seg=24, steps=1, axis="Y")
    K.add(disc, "baked", "shell", "placard", register=False)
    parts.append(disc)
    parts += _dog_art(-0.2, cz - 0.4, -pd - 0.05)
    # text 0.02+ clear of the disc's face
    parts.append(_text("td_txt1", "TOP DOG", 1.0, 0, -pd - 0.07, cz + 2.0, "placard_red", maxw=4.9))
    parts.append(_text("td_txt2", "EMPLOYEE OF THE MONTH", 0.36, 0, -pd - 0.07, cz - 2.45, "black_soft", spacing=1.05, maxw=4.9))
    _mount(parts, "s", 0.5)
    for p in parts:
        K.PARTS.append((p, "baked", "shell"))


def plaque_66():
    """A route shield plaque (north wall, right of the neon over the bread box)."""
    W, H, cz = 4.2, 4.6, 12.0
    prof = [(0.0, 0.0), (0.06, 0.16), (0.2, 0.22), (0.3, 0.2), (0.36, 0.14)]
    P = lambda a, b, hh: Vector((a, -hh, b))
    obj = mesh("plaque66", lambda bm: ring_panel(bm, P, -W / 2, W / 2, cz - H / 2, cz + H / 2, prof, na=2, nb=2))
    K.add(obj, "baked", "shell", faces=lambda c, n: "placard" if min(c.x + W / 2, W / 2 - c.x, c.z - cz + H / 2, cz + H / 2 - c.z) > 0.35 else "black_soft",
          register=False)
    parts = [obj]
    band = K.rbox("p66_band", (W - 0.75, 0.04, 0.85), (0, -0.16, cz + 1.25), r=0.0)
    K.add(band, "baked", "shell", "black_soft", register=False)
    parts.append(band)
    parts.append(_text("p66_a", "ROUTE", 0.55, 0, -0.2, cz + 1.25, "placard", maxw=2.6))   # 0.02 off the band
    parts.append(_text("p66_b", "66", 2.1, 0, -0.17, cz - 0.4, "black_soft", maxw=3.0))
    _mount(parts, "n", 9.0)
    for p in parts:
        K.PARTS.append((p, "baked", "shell"))


def poster_bout():
    """'MUSTARD VS KETCHUP' bout poster (west wall, above the cubby)."""
    W, H, cz = 5.6, 6.4, 12.0
    fr, pd = _frame_poster("poster_vs", W, H, cz, "wood_dark", "tile_butter")
    parts = [fr]
    y = -pd - 0.02
    for sx, body, cap in ((-1.3, "bottle_mustard", "cap_mustard"), (1.3, "bottle_ketchup", "cap_ketchup")):
        b = K.rcyl("vs_bottle", 0.62, 2.1, (sx, 0.0, cz - 1.6), r=0.3, seg=12, steps=2)
        S.transform(b, (0, 0, 0), (0, 0, 0), (1, 0.45, 1))
        S.transform(b, (0, y - 0.25, 0))
        K.add(b, "baked", "shell", body, register=False)
        c = K.lathe_at("vs_cap", [(0.5, 0.0), (0.45, 0.35), (0.12, 0.8), (0.0, 0.85)], (sx, y - 0.25, cz + 0.5), seg=12, scale=(1, 0.45, 1))
        K.add(c, "baked", "shell", cap, register=False)
        lab = K.rbox("vs_label", (0.9, 0.04, 0.6), (sx, y - 0.55, cz - 0.75), r=0.0)
        K.add(lab, "baked", "shell", "label", register=False)
        parts += [b, c, lab]
    parts.append(_text("vs_t1", "MUSTARD", 0.62, 0, y - 0.01, cz + 2.35, "cap_mustard", maxw=4.3))
    parts.append(_text("vs_t2", "VS", 0.7, 0, y - 0.01, cz + 1.55, "black_soft"))
    parts.append(_text("vs_t3", "KETCHUP", 0.62, 0, y - 0.01, cz - 2.4, "cap_ketchup", maxw=4.3))
    _mount(parts, "w", 10.5)
    for p in parts:
        K.PARTS.append((p, "baked", "shell"))


def pegboard():
    """Teal pegboard with utensils on the +X wall, above the open shelves."""
    W, H, cz = 10.0, 5.2, 11.4
    prof = [(0.0, 0.0), (0.05, 0.16), (0.14, 0.22)]
    P = lambda a, b, hh: Vector((a, -hh, b))
    board = mesh("pegboard", lambda bm: ring_panel(bm, P, -W / 2, W / 2, cz - H / 2, cz + H / 2, prof, na=4, nb=2))
    K.add(board, "baked", "shell", "cab_teal", tint=(0.95, 0.97, 0.97), register=False)
    parts = [board]

    def holes(bm):
        for i in range(12):
            for j in range(6):
                x = -W / 2 + 0.6 + i * (W - 1.2) / 11
                z = cz - H / 2 + 0.5 + j * (H - 1.0) / 5
                s = 0.07
                vs = [bm.verts.new((x + dx, -0.245, z + dz)) for dx, dz in ((-s, -s), (s, -s), (s, s), (-s, s))]   # 0.025 off
                bm.faces.new(vs)
    ho = mesh("peg_holes", holes)
    _face_out(ho, 1, -1.0)
    K.add(ho, "baked", "shell", "steel_dark", register=False)
    parts.append(ho)
    yf = -0.24

    def peg(x, z):
        p = K.rcyl("peg", 0.07, 0.35, (x, yf - 0.17, z), r=0.02, seg=6, steps=1, axis="Y")
        K.add(p, "baked", "shell", "steel", register=False)
        return p
    # spatula
    x = -3.6
    parts += [peg(x, cz + 2.0)]
    h = K.rcyl("spat_h", 0.13, 2.4, (x, yf - 0.25, cz + 0.6), r=0.06, seg=8, steps=1, axis="Z")
    S.transform(h, (0, 0, 0))
    K.add(h, "baked", "shell", "wood_dark", register=False)
    bl = K.rbox("spat_blade", (0.9, 0.08, 1.2), (x, yf - 0.25, cz + 0.05), r=0.04, seg=1)   # meets its handle (0.1 gap)
    K.add(bl, "baked", "shell", "steel", register=False)
    parts += [h, bl]
    # ladle
    x = -1.7
    parts += [peg(x, cz + 2.0)]
    lh = K.tube("ladle_h", [(x, yf - 0.25, cz + 2.0), (x, yf - 0.25, cz - 0.6)], 0.08, segments=6)
    K.add(lh, "baked", "shell", "chrome", register=False)
    bowl = K.sphere("ladle_bowl", (0.6, 0.35, 0.5), (x, yf - 0.4, cz - 1.0), seg=12, rings=6)
    K.add(bowl, "baked", "shell", "chrome", register=False)
    parts += [lh, bowl]
    # whisk
    x = 0.2
    parts += [peg(x, cz + 2.0)]
    wh = K.rcyl("whisk_h", 0.14, 1.3, (x, yf - 0.28, cz + 0.55), r=0.06, seg=8, steps=1)
    K.add(wh, "baked", "shell", "toy_red", register=False)
    for k in range(3):
        loop = S.torus("whisk_wire", 0.45, 0.035, seg_u=10, seg_v=3)
        S.transform(loop, (0, 0, 0), (90, 0, 0), (1.0, 1.0, 1.0))
        S.transform(loop, (0, 0, 0), (0, 0, 60 * k), (0.75, 1.0, 1.0))
        for v in loop.data.vertices:
            v.co.z *= 1.7 - 0.05 * k               # tips no longer coincide (coplanar)
        S.transform(loop, (x, yf - 0.3, cz - 0.15))
        K.add(loop, "baked", "shell", "chrome", register=False)
        parts.append(loop)
    parts.append(wh)
    # small red skillet
    x = 2.7
    parts += [peg(x, cz + 2.0)]
    pan = K.rcyl("skillet", 1.05, 0.3, (x, yf - 0.2, cz - 0.6), r=0.12, seg=18, steps=2, axis="Y")
    K.add(pan, "baked", "shell", "pot_red", register=False)
    ph = K.rbox("skillet_h", (0.28, 0.2, 1.8), (x, yf - 0.25, cz + 1.1), r=0.1, seg=1)
    K.add(ph, "baked", "shell", "black_soft", register=False)
    parts += [pan, ph]
    # rolling pin on two pegs
    parts += [peg(3.9, cz - 1.75), peg(4.6, cz - 1.75)]
    rp = K.rcyl("rolling_pin", 0.3, 2.0, (4.25, yf - 0.5, cz - 1.4), r=0.12, seg=10, steps=1, axis="X")
    K.add(rp, "baked", "shell", "wood_honey", register=False)
    parts.append(rp)
    _mount(parts, "e", 9.8)
    for p in parts:
        K.PARTS.append((p, "baked", "shell"))


def extinguisher():
    """Red fire extinguisher by the door (a nod to the 'days since last grill fire' placard)."""
    parts = []
    body = K.rcyl("ext_body", 0.55, 2.6, (0, -0.75, 0.0), r=0.35, seg=14, steps=2)
    K.add(body, "baked", "shell", "enamel_red", register=False)
    top = K.rcyl("ext_valve", 0.2, 0.45, (0, -0.75, 2.55), r=0.06, seg=8, steps=1)
    K.add(top, "baked", "shell", "chrome", register=False)
    hnd = K.rbox("ext_handle", (0.9, 0.18, 0.12), (0.15, -0.75, 3.0), r=0.05, seg=1)
    K.add(hnd, "baked", "shell", "black_soft", register=False)
    hose = K.tube("ext_hose", S.catmull_rom([(-0.15, -0.75, 2.8), (-0.6, -0.95, 2.4), (-0.62, -1.05, 1.2), (-0.45, -1.2, 0.6)], samples=10), 0.08, segments=5)
    K.add(hose, "baked", "shell", "black_soft", register=False)
    lab = K.rbox("ext_label", (0.7, 0.05, 0.9), (0, -1.29, 1.2), r=0.0)
    K.add(lab, "baked", "shell", "label", register=False)
    br = K.rbox("ext_bracket", (0.9, 0.25, 0.3), (0, -0.12, 1.8), r=0.06, seg=1)
    K.add(br, "baked", "shell", "steel", register=False)
    parts = [body, top, hnd, hose, lab, br]
    S.transform(lab, (0, 0, 0))
    K.place(parts, (0, 0, FLOOR_Z + 4.6))
    _mount(parts, "w", DOOR["y0"] - 2.6)
    for p in parts:
        K.PARTS.append((p, "baked", "shell"))


def decor():
    poster_hotdogs()
    plaque_66()
    poster_topdog()
    poster_bout()
    pegboard()
    extinguisher()
    plates()


# ----------------------------------------------------------------------------------------------
# Ceiling beams (backdrop: unbaked; Col = hand-painted soft light, matching koutside.ceiling's 0.4)
# ----------------------------------------------------------------------------------------------

def ceiling_beams():
    """Coffered ceiling: 3 x 3 chunky, rounded cream beams around recessed pale-mint panels, plus a centre
    schoolhouse light. Sits just under koutside's flat ceiling. Backdrop region = unbaked, so the soft light
    (beams brighter, recesses ~18% darker toward the beams) is hand-painted into Col."""
    P = lambda a, b, h: Vector((b, a, CEIL_Z - 0.03 - h))      # a = y, b = x, h = down into the room
    BD = 0.95        # beam depth below the ceiling
    prof = [(0.0, BD), (0.55, BD), (0.95, BD - 0.14), (1.2, BD - 0.45), (1.36, 0.14), (1.6, 0.04)]
    nx, ny = 3, 3
    E = 0.3          # the perimeter beams' outer edge dies into the crown cove at the same depth
    X, Y = ROOM_X - E, ROOM_Y - E
    dx, dy = 2 * X / nx, 2 * Y / ny
    cells = [(-X + i * dx, -X + (i + 1) * dx, -Y + j * dy, -Y + (j + 1) * dy) for i in range(nx) for j in range(ny)]

    def build(bm):
        for (x0, x1, y0, y1) in cells:
            ctr = x0 < 0.0 < x1 and y0 < 0.0 < y1
            ring_panel(bm, P, y0, y1, x0, x1, prof, na=8 if ctr else 3, nb=8 if ctr else 3)
    o = mesh("ceiling_coffers", build)
    pan_h = prof[-1][1] + 0.005

    def face(c, n):
        return "tile_mint" if (CEIL_Z - 0.03 - c.z) < pan_h + 0.01 else "trim"

    def tint(co, n):
        depth = (CEIL_Z - 0.03 - co.z)
        if depth < pan_h + 0.01:
            # recessed panel: an AO strip at the beam foot, lighter in the middle, plus the lamp's warm halo
            for (x0, x1, y0, y1) in cells:
                if x0 - 1e-3 <= co.x <= x1 + 1e-3 and y0 - 1e-3 <= co.y <= y1 + 1e-3:
                    e = min(co.x - x0, x1 - co.x, co.y - y0, y1 - co.y) - 1.6
                    break
            else:
                e = 0.0
            v = 0.345 + 0.115 * min(1.0, max(0.0, e / 3.0))
            r = math.hypot(co.x, co.y)
            halo = max(0.0, 1.0 - r / 6.5) ** 1.6
            return (v + 0.16 * halo, v * 0.99 + 0.13 * halo, v * 0.965 + 0.06 * halo)
        if depth < 0.2:
            v = 0.37                                     # beam foot meets the panel: tight contact shade
        else:
            v = 0.47 + 0.03 * (depth / BD)               # beams catch more bounce than the recesses
            if abs(n.z) < 0.95:
                v += 0.04 * (1.0 - abs(n.z))             # rounded bevels catch a light edge
        v *= 1.0 + 0.04 * (co.x / ROOM_X)                # a touch brighter toward the window
        v *= 1.0 - 0.08 * max(0.0, (max(abs(co.x) - ROOM_X + 5.0, abs(co.y) - ROOM_Y + 5.0)) / 5.0)
        return (v, v * 0.99, v * 0.965)
    K.add(o, "baked", "backdrop", faces=face, tint=tint)
    ceiling_light()


def ceiling_light():
    """Centre diner pendant: a moulded rosette + canopy, a short chrome stem, and a mint enamel dome shade
    (rolled lip, white enamel inside) around a glowing bulb. Backdrop region: unbaked, the glow is painted."""
    z0 = CEIL_Z - 0.06
    SEG = 32
    ros = K.lathe_at("ceil_rosette", [(2.6, 0.0), (2.55, -0.14), (2.3, -0.26), (1.9, -0.26), (1.7, -0.36),
                                      (0.0, -0.4)], (0, 0, z0), seg=SEG)
    _face_out(ros, 2, -1.0)
    K.add(ros, "baked", "backdrop", "trim",
          tint=lambda co, n: tuple([0.5 + 0.04 * max(0.0, 1.0 - abs(n.z))] * 3))
    can = K.lathe_at("ceil_canopy", [(0.0, -0.4), (0.85, -0.4), (0.8, -0.62), (0.45, -0.85), (0.14, -0.9), (0.0, -0.9)],
                     (0, 0, z0), seg=24)
    _face_outward(can)
    K.add(can, "baked", "backdrop", "chrome", tint=lambda co, n: tuple([0.42 + 0.14 * max(0.0, n.x)] * 3))
    stem = K.rcyl("ceil_stem", 0.13, 1.6, (0, 0, z0 - 2.45), r=0.04, seg=10, steps=1)
    K.add(stem, "baked", "backdrop", "chrome", tint=lambda co, n: tuple([0.42 + 0.14 * max(0.0, n.x)] * 3))
    sz = z0 - 2.4                                         # shade top
    outer = [(0.55, 0.0), (0.9, -0.12), (1.5, -0.45), (2.05, -0.95), (2.45, -1.5), (2.68, -1.95), (2.78, -2.12),
             (2.74, -2.24), (2.62, -2.24)]
    inner = [(2.62, -2.24), (2.5, -2.05), (2.25, -1.55), (1.8, -0.95), (1.2, -0.48), (0.55, -0.14)]
    sh = K.lathe_at("ceil_shade", outer, (0, 0, sz), seg=SEG)
    _face_out(sh, 2, 1.0)

    def shade_t(co, n):
        k = max(0.0, -n.z)
        return (0.47 + 0.05 * (1 - k), 0.47 + 0.05 * (1 - k), 0.47 + 0.05 * (1 - k))
    K.add(sh, "baked", "backdrop", faces=lambda c, n: "steel" if c.z < sz - 2.12 else "fridge", tint=shade_t)
    ins = K.lathe_at("ceil_shade_in", inner, (0, 0, sz), seg=SEG)
    _face_out(ins, 2, -1.0)
    K.add(ins, "baked", "backdrop", "white",
          tint=lambda co, n: (0.6, 0.57, 0.5))           # lit enamel inside the dome
    bulb = K.sphere("ceil_bulb", (0.75, 0.75, 0.8), (0, 0, sz - 1.25), seg=20, rings=10)

    def bulb_t(co, n):
        k = max(0.0, -n.z)
        return (0.62, 0.6 + 0.02 * k, 0.52 + 0.04 * k)
    K.add(bulb, "baked", "backdrop", "white", tint=bulb_t)


# ----------------------------------------------------------------------------------------------
# Window + door
# ----------------------------------------------------------------------------------------------

def _casing(w, a0, a1, b0, b1, width=1.0, region="shell", sw="trim", reveal=0.6, lift=1.0):
    """Profiled architrave around an opening [a0,a1] x [b0,b1] in wall w (open centre + a short reveal)."""
    # two-step: a flat back band, then a raised bevelled face with a rounded inner bead
    prof = [(0.0, 0.0), (0.03, 0.16), (0.1, 0.2), (0.3, 0.2), (0.36, 0.3), (0.45, 0.4), (0.62, 0.44),
            (width - 0.2, 0.42), (width - 0.08, 0.34), (width, 0.16), (width, -reveal)]
    P = lambda a, b, h: wpt(w, a, b, h)
    o = mesh("casing", lambda bm: ring_panel(bm, P, a0 - width, a1 + width, b0 - width, b1 + width, prof, top=False))
    base = K.vary(0.02, 0.6, 31)
    nrm = wpt(w, 0, 0, 1) - wpt(w, 0, 0, 0)

    def t(co, n):
        d = (co - wpt(w, 0, co.z, 0)).dot(nrm)
        v = base(co, n)[0] * lift
        if d < 0.02:
            v *= 0.78                                    # AO line where the casing meets the wallpaper
        f = n.dot(nrm)
        v *= 1.0 + 0.12 * max(0.0, 1.0 - abs(f)) * (1.0 if d > 0.25 else 0.4)   # bevel edges catch light
        return (v, v, v)
    K.add(o, "baked", region, sw, tint=t)
    return o


def window():
    """Frame, casing, sill, mullions and glass for the +X window (the outside diorama is in koutside)."""
    y0, y1, z0, z1 = WINDOW["y0"], WINDOW["y1"], WINDOW["z0"], WINDOW["z1"]
    x = ROOM_X
    fw = 0.7       # frame width
    depth = 1.6    # reveal depth (wall thickness look)
    parts = []
    parts.append(K.rbox("win_jamb_l", (depth, fw, z1 - z0 + 2 * fw), (x + depth / 2 - 0.3, y0 - fw / 2, (z0 + z1) / 2), r=0.2, seg=2))
    parts.append(K.rbox("win_jamb_r", (depth, fw, z1 - z0 + 2 * fw), (x + depth / 2 - 0.3, y1 + fw / 2, (z0 + z1) / 2), r=0.2, seg=2))
    # the head fits between the jambs (overlapping them, their front faces z-fought)
    parts.append(K.rbox("win_head", (depth, y1 - y0 - 0.02, fw), (x + depth / 2 - 0.3, (y0 + y1) / 2, z1 + fw / 2), r=0.2, seg=2))
    parts.append(K.rbox("win_sill", (depth + 1.46, y1 - y0 + 2 * fw + 0.8, 0.45), (x + depth / 2 - 0.97, (y0 + y1) / 2, z0 - 0.1), r=0.18, seg=2, step=1.0))
    # mullions (a cross). (A separate inner sash frame was tried: it kills the bounce light the mullions
    # get in the bake, so the cross went grey.)
    parts.append(K.rbox("win_mull_v", (0.6, 0.7, z1 - z0), (x + 0.6, (y0 + y1) / 2, (z0 + z1) / 2), r=0.27, seg=2))
    # the horizontal bar is 0.04 inside the vertical's faces (the cross's faces were coplanar)
    parts.append(K.rbox("win_mull_h", (0.52, y1 - y0, 0.7), (x + 0.6, (y0 + y1) / 2, z0 + (z1 - z0) * 0.42), r=0.27, seg=2))
    wv = K.vary(0.02, 1.0, 5)
    warm = (1.0, 0.985, 0.95)
    for i, p in enumerate(parts):
        # lifted + warmed: the reveal sits in the bake's shadow and read cool grey; it should read cream trim
        k = 1.5 if i < 3 else (1.22 if i == 3 else 1.3)
        K.add(p, "baked", "east", "trim", tint=lambda co, n, k=k: tuple(c * k * wm for c, wm in zip(wv(co, n), warm)))
    # wall-face casing around the reveal (head + sides; the sill closes the bottom)
    _casing("e", -y1 - fw, -y0 + fw, z0 + 0.04, z1 + fw, width=0.9, region="east", reveal=0.25, lift=1.12)
    # apron: a moulded cream band under the sill nose, sitting on the counter
    ap_z0, ap_z1 = COUNTER_Z, z0 - 0.1 - 0.225
    apron = K.rbox("win_apron", (0.55, y1 - y0 + 2 * fw + 0.4, ap_z1 - ap_z0 + 0.05),
                   (x - 0.3, (y0 + y1) / 2, (ap_z0 + ap_z1) / 2), r=0.1, seg=2)
    K.add(apron, "baked", "east", "trim", tint=lambda co, n: tuple([1.2 * (1.0 + 0.1 * n.z)] * 3))
    glass = K.rbox("win_glass", (0.05, y1 - y0, z1 - z0), (x + 0.75, (y0 + y1) / 2, (z0 + z1) / 2), r=0.0)
    K.add(glass, "glass", "glass", "glass")
    # little gingham cafe curtain rod + valance (top of the window; visible from low angles only)
    val = K.rbox("win_valance", (0.25, y1 - y0 + 1.6, 1.8), (x - 0.55, (y0 + y1) / 2, z1 - 0.6), r=0.1, seg=2,
                 cuts=(None, [k * 0.6 for k in range(-60, 60)], [z1 - 0.6 + k * 0.6 for k in range(-3, 4)]))

    def ging(c, n):
        a = math.floor(c.y / 0.6) % 2
        b = math.floor(c.z / 0.6) % 2
        return "ging_red" if a and b else ("ging_pink" if a or b else "ging_white")
    K.add(val, "baked", "east", faces=ging)
    rod = K.rcyl("win_rod", 0.1, y1 - y0 + 2.4, (x - 0.55, (y0 + y1) / 2, z1 + 0.42), r=0.05, seg=8, steps=1, axis="Y")
    K.add(rod, "baked", "east", "chrome")
    for yy in (y0 - 1.2, y1 + 1.2):      # cream finials + brackets, matching the trim
        f = K.sphere("win_finial", (0.24, 0.24, 0.24), (x - 0.55, yy, z1 + 0.42), seg=12, rings=6)
        K.add(f, "baked", "east", "trim", tint=(1.3, 1.28, 1.22))
        br = K.rbox("win_rod_bracket", (0.6, 0.18, 0.3), (x - 0.3, yy + (0.35 if yy < y0 else -0.35), z1 + 0.42), r=0.07, seg=1)
        K.add(br, "baked", "east", "trim", tint=(1.3, 1.28, 1.22))
    return parts


def door():
    """Teal kitchen back door on the -X wall: a leaf with a four-lite window, two raised
    lower panels, a kick plate, a chrome knob on a backplate and barrel hinges; a cream transom rail and a
    glazed transom fill the tall opening above it, inside the profiled casing.
    Every layer steps >= 0.02 off its neighbours (the baked materials are double-sided, so even hidden
    coplanar faces z-fight): leaf face x+0.40, panels/plates/glass start at x+0.41 or deeper."""
    y0, y1, z1 = DOOR["y0"], DOOR["y1"], DOOR["z1"]
    x = -ROOM_X
    cy = (y0 + y1) / 2
    D1 = FLOOR_Z + 21.5                       # leaf top (21.4 tall x 7.9 wide); the transom fills D1..z1
    _casing("w", y0, y1, FLOOR_Z - 1.2, z1, width=1.0, region="west", reveal=0.5, lift=1.05)
    slab = K.rbox("door_slab", (0.5, y1 - y0 - 0.1, D1 - FLOOR_Z - 0.05), (x + 0.15, cy, (FLOOR_Z + 0.05 + D1) / 2),
                  r=0.18, seg=1, steps=(None, 2.0, 1.0))      # fine grid: the bake keeps the sign/casing shadow tight
    # the leaf is a deeper teal than the mint wainscot round it, so it reads as a door
    K.add(slab, "baked", "west", "cab_teal", tint=K.vary(0.03, 0.5, 7, base=DOOR_TINT))
    # transom: a cream rail over the leaf, then glass with two glazing bars, up to the casing head
    rail = K.rbox("door_transom_rail", (0.75, y1 - y0 - 0.04, 0.7), (x + 0.075, cy, D1 + 0.03 + 0.35), r=0.12, seg=2)
    K.add(rail, "baked", "west", "trim", tint=(1.08, 1.06, 1.02))
    tz0, tz1 = D1 + 0.76, z1 - 0.04
    tg = K.rbox("door_transom_glass", (0.25, y1 - y0 - 0.1, tz1 - tz0), (x - 0.0, cy, (tz0 + tz1) / 2), r=0.0, steps=(None, 2.0, 1.0))
    tmid = (tz0 + tz1) / 2
    K.add(tg, "baked", "west", "glass",
          tint=lambda co, n: tuple([1.45 + 0.12 * (co.z - tmid) - 0.03 * abs(co.y - cy)] * 2 + [1.55 + 0.1 * (co.z - tmid)]))
    for dy in (-(y1 - y0) / 6, (y1 - y0) / 6):
        bar = K.rbox("door_transom_bar", (0.3, 0.3, tz1 - tz0 - 0.04), (x + 0.2, cy + dy, (tz0 + tz1) / 2), r=0.1, seg=1)
        K.add(bar, "baked", "west", "trim", tint=(1.08, 1.06, 1.02))
    # two raised lower panels (bevelled rings on the leaf face)
    P = lambda a, b, h: Vector((x + 0.4 + h, a, b))
    prof = [(0.0, 0.01), (0.12, 0.1), (0.35, 0.14), (0.55, 0.1), (0.65, 0.06)]
    pz0, pz1 = FLOOR_Z + 4.0, 1.4
    for a0, a1 in ((y0 + 0.85, cy - 0.25), (cy + 0.25, y1 - 0.85)):
        pan = mesh("door_panel", lambda bm, a0=a0, a1=a1: ring_panel(bm, P, a0, a1, pz0, pz1, prof, na=2, nb=3))
        K.add(pan, "baked", "west", "cab_teal", tint=lambda co, n: tuple(c * (1.0 + 0.1 * n.z) for c in DOOR_TINT))
    # four-lite window: bright glass, a cream frame bead (sides fit between the head and sill bars, so no
    # two bars share a face) and a glazing cross (the horizontal bar sits 0.03 behind the vertical one)
    wy0, wy1, wz0, wz1 = cy - 2.45, cy + 2.45, 3.4, 9.3
    wm = (wz0 + wz1) / 2
    gl = K.rbox("door_glass", (0.06, wy1 - wy0, wz1 - wz0), (x + 0.44, cy, wm), r=0.0, steps=(None, 1.2, 1.2))
    K.add(gl, "baked", "west", "glass",
          tint=lambda co, n: tuple([1.4 + 0.1 * (co.z - wm)] * 2 + [1.5 + 0.1 * (co.z - wm)]))
    fb, fd = 0.38, 0.26
    for zz in (wz0 - fb / 2 + 0.06, wz1 + fb / 2 - 0.06):
        bar = K.rbox("door_win_frame", (fd, wy1 - wy0 + 2 * fb - 0.12, fb), (x + 0.41 + fd / 2, cy, zz), r=0.1, seg=2)
        K.add(bar, "baked", "west", "trim", tint=(1.1, 1.08, 1.04))
    for yy in (wy0 - fb / 2 + 0.06, wy1 + fb / 2 - 0.06):
        bar = K.rbox("door_win_frame", (fd, fb, wz1 - wz0 - 0.62), (x + 0.41 + fd / 2, yy, wm), r=0.1, seg=2)
        K.add(bar, "baked", "west", "trim", tint=(1.1, 1.08, 1.04))
    mv = K.rbox("door_muntin", (0.2, 0.24, wz1 - wz0 - 0.1), (x + 0.45 + 0.1, cy, wm), r=0.08, seg=1)
    K.add(mv, "baked", "west", "trim", tint=(1.1, 1.08, 1.04))
    mh = K.rbox("door_muntin", (0.17, wy1 - wy0 - 0.1, 0.24), (x + 0.45 + 0.085, cy, wm), r=0.08, seg=1)
    K.add(mh, "baked", "west", "trim", tint=(1.1, 1.08, 1.04))
    # two short parallel glints in each upper lite (a cartoon "shine")
    for lc in (cy - 1.25, cy + 1.25):
        for (gy, gz, gl_, gw, gx) in ((-0.35, 8.1, 0.8, 0.2, 0.5), (0.12, 8.4, 0.42, 0.14, 0.53)):   # 2nd 0.03 out
            glint = K.rbox("door_port_glint", (0.04, gw, gl_), (x + gx, lc + gy, gz), r=0.0)
            gl_c = Vector((x + gx, lc + gy, gz))
            for v in glint.data.vertices:
                d = v.co - gl_c
                v.co = gl_c + Vector((d.x, d.y * 0.71 + d.z * 0.71, d.z * 0.71 - d.y * 0.71))
            K.add(glint, "baked", "west", "white", tint=(1.3, 1.3, 1.3))
    # brushed kick plate across the bottom (stops 0.8 under the panels), with a painted top-edge highlight
    kh = 3.05
    kick = K.rbox("door_kick", (0.14, y1 - y0 - 0.5, kh), (x + 0.48, cy, FLOOR_Z + 0.15 + kh / 2), r=0.06, seg=2,
                  steps=(None, 2.0, 1.0))
    K.add(kick, "baked", "west", "chrome",
          tint=lambda co, n: tuple([1.18 + 0.2 * max(0.0, n.z)] * 3))
    for zz in (FLOOR_Z + 0.15 + 0.35, FLOOR_Z + 0.15 + kh - 0.35):     # screw heads
        for yy in (y0 + 0.75, y1 - 0.75):
            sc = K.rcyl("door_kick_screw", 0.1, 0.06, (x + 0.58, yy, zz), r=0.03, seg=8, steps=1, axis="X")
            K.add(sc, "baked", "west", "steel")
    # knob on a rounded backplate, latch side (the hinges are on y0)
    hy, hz = y1 - 0.65, 0.7         # 0.2 nearer the edge, so the backplate clears the panel's raised field
    bp = K.rbox("door_backplate", (0.18, 0.75, 2.3), (x + 0.48, hy, hz - 0.35), r=0.12, seg=2)   # back in the leaf
    K.add(bp, "baked", "west", "chrome", tint=lambda co, n: tuple([1.12 + 0.22 * max(0.0, n.z) + 0.1 * max(0.0, n.x)] * 3))
    neck = K.rcyl("door_knob_neck", 0.14, 0.4, (x + 0.75, hy, hz), r=0.05, seg=10, steps=1, axis="X")
    K.add(neck, "baked", "west", "chrome")
    knob = K.sphere("door_knob", (0.3, 0.42, 0.42), (x + 1.1, hy, hz), seg=16, rings=8)
    K.add(knob, "baked", "west", "chrome", tint=lambda co, n: tuple([1.1 + 0.35 * max(0.0, n.z) + 0.15 * max(0.0, n.x)] * 3))
    ks = K.rcyl("door_keyhole", 0.09, 0.07, (x + 0.55, hy, hz - 1.0), r=0.02, seg=8, steps=1, axis="X")   # rooted in the plate
    K.add(ks, "baked", "west", "black_soft")
    # "STAFF ONLY" plate on the leaf's top rail
    plate = K.rbox("door_sign", (0.12, 4.4, 1.1), (x + 0.47, cy, 10.3), r=0.1, seg=2)
    K.add(plate, "baked", "west", "placard")
    t = _fit(K.text_mesh("door_sign_txt", "STAFF ONLY", size=0.66, extrude=0.0, center=(0, 0, 0), res=2), 3.8)
    S.transform(t, (x + 0.56, cy, 10.3), (0, 0, 90))   # 0.03 off the plate
    _face_out(t, 0, 1.0)
    K.add(t, "baked", "west", "placard_red")
    for zz in (FLOOR_Z + 4.8, D1 - 3.6):          # two rounded chrome barrel hinges (the low one clears the kick plate)
        hg = K.rcyl("door_hinge", 0.3, 2.0, (x + 0.62, y0 + 0.05, zz - 1.0), r=0.15, seg=12, steps=2)
        K.add(hg, "baked", "west", "chrome", tint=lambda co, n: tuple([1.15 + 0.2 * max(0.0, n.x)] * 3))
        for dz in (-1.15, 1.15):
            cap = K.sphere("door_hinge_cap", (0.22, 0.22, 0.16), (x + 0.62, y0 + 0.05, zz + dz), seg=12, rings=5)
            K.add(cap, "baked", "west", "chrome", tint=(1.2, 1.2, 1.2))
        lf = K.rbox("door_hinge_leaf", (0.1, 0.75, 1.8), (x + 0.46, y0 + 0.45, zz), r=0.05, seg=1)
        K.add(lf, "baked", "west", "chrome", tint=(1.1, 1.1, 1.1))
    return slab


def build():
    floor()
    walls()
    decor()
    ceiling_beams()
    window()
    door()
