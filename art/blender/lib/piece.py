"""piece: PieceBuilder, the one way to assemble a chess-piece asset that meets the PieceAsset contract.

    pb = PieceBuilder("P", "mustard")
    pb.joint("leg_L", (0.05, 0, 0.14), parent="root")
    pb.part(obj, "pastry", cls="std", bone="body", color=fn_or_rgb)
    pb.socket("eye_L", (x, y, z), bone="body", eye_radius=0.02, eye_style="bead")
    root = pb.finish()

finish() joins every part into ONE mesh (≤ 2 materials), bakes AO, builds the rig (root -> body
-> parts), skins, parents sockets to bones and checks the contract (height, tris, weights).
"""
from __future__ import annotations

import json
import math
import os

import bpy
from mathutils import Matrix, Vector

import bclib as B
import piece_palette as PP
import rig as R
import shapes as S

HERE = os.path.dirname(os.path.abspath(__file__))
_MJ = json.load(open(os.path.join(HERE, "..", "..", "piece-metrics.json")))
METRICS = {k: v for k, v in _MJ.items() if len(k) == 1}
ART_SCALE = float(_MJ.get("artScale", 1.0))  # applied to the finished piece at export (design units -> game units)
TRI_BUDGET = {"K": 15000, "Q": 16800, "B": 12000, "N": 12000, "R": 10000, "P": 6000, "C": 8000, "D": 3000}


class PieceBuilder:
    def __init__(self, type_, team, body_pivot=(0, 0, 0.1)):
        self.type, self.team = type_, team
        self.name = f"{type_}_{team}"
        self.metrics = METRICS[type_]
        self.pal = PP.palette()
        self.std, self.coat = PP.materials()
        self.team_sw = PP.TEAM[team]
        self.root = B.make_empty(self.name, size=0.2)
        self.parts = []
        self.joints = [("root", (0, 0, 0), None), ("body", tuple(body_pivot), "root")]
        self.sockets = []

    # -- authoring --------------------------------------------------------------------------
    def joint(self, name, head, parent="body"):
        self.joints.append((name, tuple(head), parent))

    def part(self, obj, swatch, cls="std", bone="body", color=None):
        """Register a mesh part. color: None (white), an rgb tuple (linear), or fn(co, n) -> rgb."""
        me = obj.data
        me.materials.clear()
        me.materials.append(self.coat if cls == "coat" else self.std)
        B.set_swatch(obj, self.pal, swatch)
        if callable(color):
            B.set_color(obj, color)
        elif color is None:
            B.set_color(obj)
        else:
            B.set_color(obj, lambda co, n, c=color: c)
        R.weight_all(obj, bone)
        self.parts.append(obj)
        return obj

    def socket(self, name, location, bone="body", yaw_deg=0.0, pitch_deg=0.0, **props):
        """Empty facing the character front (Blender -Y), optionally yawed/pitched."""
        e = B.make_empty(f"socket_{name}__{self.name}", location=location, props=props, size=0.03)
        e.rotation_mode = "XYZ"
        e.rotation_euler = (math.radians(pitch_deg), 0.0, math.radians(yaw_deg))
        self.sockets.append((e, bone))
        return e

    # -- assembly ---------------------------------------------------------------------------
    def finish(self, ao=True, ao_distance=0.12, ao_samples=64, ao_floor=0.35, ground=True):
        heavy = sorted(((S.triangulate_count(o), o.name.split(".")[0]) for o in self.parts), reverse=True)[:6]
        B.log(f"{self.name} heaviest parts:", ", ".join(f"{n}={t}" for t, n in heavy))
        mesh = B.join(self.parts, f"mesh_{self.name}")
        self.report(design=True, mesh=mesh)
        k = ART_SCALE
        if k != 1.0:
            mesh.data.transform(Matrix.Scale(k, 4))
            mesh.data.update()
            self.joints = [(n, tuple(c * k for c in h), p) for (n, h, p) in self.joints]
            for e, _bone in self.sockets:
                e.location = e.location * k
                if "eye_radius" in e:
                    e["eye_radius"] = float(e["eye_radius"]) * k
            ao_distance *= k
        if ao:
            tmp = None
            if ground:
                bpy.ops.mesh.primitive_plane_add(size=3, location=(0, 0, 0))
                tmp = bpy.context.active_object
                tmp.name = "tmp_ao_ground"
            B.bake_ao([mesh], samples=ao_samples, distance=ao_distance, floor=ao_floor)
            if tmp:
                bpy.data.objects.remove(tmp, do_unlink=True)
        else:
            B.fill_ao(mesh, 1.0)
        rig = R.make_rig(f"rig_{self.name}", self.root, self.joints)
        R.skin(mesh, rig)
        for e, bone in self.sockets:
            R.parent_to_bone(e, rig, bone)
        self.mesh, self.rig = mesh, rig
        return self.root

    def report(self, design=True, mesh=None):
        """Contract checks on the joined mesh in DESIGN units (before artScale)."""
        mesh = mesh or self.mesh
        me = mesh.data
        zs = [v.co.z for v in me.vertices]
        height = max(zs) - min(zs)
        tris = S.triangulate_count(mesh)
        groups = {vg.index for vg in mesh.vertex_groups}
        bad = sum(1 for v in me.vertices if not any(g.group in groups and g.weight > 0 for g in v.groups))
        target = self.metrics["height"]
        mats = [m.name for m in me.materials]
        rxy = max(math.hypot(v.co.x, v.co.y) for v in me.vertices if v.co.z < 0.08) if any(v.co.z < 0.08 for v in me.vertices) else 0
        msgs = []
        if abs(height - target) > target * 0.02:
            msgs.append(f"HEIGHT {height:.3f} != {target:.3f}")
        if min(zs) < -1e-3:
            msgs.append(f"below ground {min(zs):.4f}")
        if tris > TRI_BUDGET[self.type]:
            msgs.append(f"TRIS {tris} > {TRI_BUDGET[self.type]}")
        if bad:
            msgs.append(f"{bad} unweighted verts")
        if len(mats) > 2:
            msgs.append(f"{len(mats)} materials")
        B.log(f"{self.name}: h={height:.3f} (target {target}) baseR={rxy:.3f} tris={tris} mats={mats} "
              f"bones={[j[0] for j in self.joints]} sockets={len(self.sockets)} " + ("OK" if not msgs else "PROBLEMS: " + "; ".join(msgs)))
        self.problems = msgs
        return msgs


def fit_height(objs, target, z0=0.0):
    """Uniformly scale a list of parts about (0, 0, z0) so their combined top lands on `target`."""
    top = max(max(v.co.z for v in o.data.vertices) for o in objs)
    s = (target - z0) / (top - z0)
    for o in objs:
        for v in o.data.vertices:
            v.co = Vector((v.co.x * s, v.co.y * s, z0 + (v.co.z - z0) * s))
        o.data.update()
    return s
