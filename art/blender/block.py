"""Board block: one chunky painted wooden toy block, instanced 64x at runtime.

    blender -b --factory-startup --python art/blender/block.py [-- --preview]
Exports assets/block.glb with a mesh "block". Its top face is at z=0 (the playing surface is y=0 in
three.js) and the block extends down to z=-BLOCK_H. Attributes:
  Col    subtle paint streaks (the runtime multiplies in the per-instance red/yellow color)
  _WEAR  0 = paint, 1 = bare wood (worn edges and corners); the runtime blends to wood
  _AO    baked inside a 3x3 neighbourhood of blocks on a table, so the gaps darken
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "lib"))
import bmesh  # noqa: E402
import bpy  # noqa: E402
from mathutils import Vector, noise  # noqa: E402

import bclib as B  # noqa: E402
import piece_palette as PP  # noqa: E402
import shapes as S  # noqa: E402

SIZE = 0.965
BLOCK_H = 0.42
BEVEL = 0.055


def make_block(name):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * SIZE, v.co.y * SIZE, (v.co.z - 0.5) * BLOCK_H))
    # subdivide the top so it can carry gentle waviness
    top = [e for e in bm.edges if all(abs(v.co.z) < 1e-6 for v in e.verts)]
    bmesh.ops.subdivide_edges(bm, edges=top, cuts=2, use_grid_fill=True)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=BEVEL, segments=3, profile=0.55, affect="EDGES", clamp_overlap=True)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in me.polygons:
        p.use_smooth = True
    # hand-made irregularity: slightly soft, wavy faces
    off = Vector((3.1, 7.7, 1.3))
    for v in me.vertices:
        n = noise.noise(v.co * 3.0 + off)
        v.co += v.normal * (0.004 * n)
        if v.co.z > -0.02:
            v.co.z += 0.003 * noise.noise(v.co * 5.0 + off * 2)
    me.update()
    return obj


def wear_and_color(obj):
    me = obj.data
    wear = me.attributes.get("_WEAR") or me.attributes.new("_WEAR", "FLOAT", "POINT")
    half = SIZE / 2
    for v in me.vertices:
        c = v.co
        # distance to the nearest edge of the box (inside the bevel band -> worn)
        dx = half - abs(c.x)
        dy = half - abs(c.y)
        dz_top = -c.z
        dz_bot = BLOCK_H + c.z
        edges = sorted([dx, dy, dz_top, dz_bot])
        edge_d = edges[1]  # second-smallest: near an edge where two faces meet
        w = 1.0 - S.smoothstep(0.0, BEVEL * 0.9, edge_d)
        nz = noise.noise(c * 14.0 + Vector((5, 1, 2)))
        w = w * (0.55 + 0.6 * nz) + (0.35 if edges[2] < BEVEL * 1.2 else 0.0)  # corners wear most
        if c.z < -BLOCK_H + 0.05:
            w *= 0.4  # bottom edges are mostly hidden
        wear.data[v.index].value = max(0.0, min(1.0, w))

    def col(co, n):
        streak = 0.94 + 0.06 * noise.noise(Vector((co.x * 2.0, co.y * 30.0, co.z * 2.0)))  # brush strokes along X
        return (streak, streak, streak)
    B.set_color(obj, col)


def main():
    B.reset_scene()
    std, coat = PP.materials()
    pal = PP.palette()
    blk = make_block("block")
    blk.data.materials.append(std)
    B.set_swatch(blk, pal, "white")
    wear_and_color(blk)
    # AO in context: 8 neighbours + the table
    neighbours = []
    for ix in (-1, 0, 1):
        for iy in (-1, 0, 1):
            if ix == 0 and iy == 0:
                continue
            o = blk.copy()
            o.data = blk.data
            o.location = (ix * 1.0, iy * 1.0, 0.0)
            bpy.context.scene.collection.objects.link(o)
            neighbours.append(o)
    bpy.ops.mesh.primitive_plane_add(size=6, location=(0, 0, -BLOCK_H - 0.001))
    table = bpy.context.active_object
    B.bake_ao([blk], samples=96, distance=0.25, floor=0.45)
    for o in neighbours + [table]:
        bpy.data.objects.remove(o, do_unlink=True)
    B.log("block tris", S.triangulate_count(blk))
    out = os.path.abspath(os.path.join(HERE, "..", "..", "assets", "block.glb"))
    B.export_glb(out, {"export_meshopt_compression_enable": True})


main()
