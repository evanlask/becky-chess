"""Build every piece for both teams and export assets/pieces.glb.

    blender -b --factory-startup --python art/blender/build_assets.py [-- pawn king ... --out=path.glb]
"""
import importlib
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "lib"))
sys.path.insert(0, os.path.join(HERE, "pieces"))
import bclib as B  # noqa: E402

ALL = ["pawn", "king", "queen", "bishop", "knight", "rook", "corndog", "raindog"]
args = B.argv_after_dashes()
out = os.path.abspath(os.path.join(HERE, "..", "..", "assets", "pieces.glb"))
for a in list(args):
    if a.startswith("--out="):
        out = os.path.abspath(a.split("=", 1)[1])
        args.remove(a)
keys = args or [k for k in ALL if os.path.exists(os.path.join(HERE, "pieces", k + ".py"))]

t0 = time.time()
B.reset_scene()
roots = []
problems = []
mods = [importlib.import_module(key) for key in keys]  # import all first: modules register swatches at import
for mod in mods:
    for team in ("mustard", "ketchup"):
        root = mod.build(team)
        root.location = (40.0 * (len(roots) + 1), 0, 0)  # isolate from later AO bakes
        roots.append(root)
for root in roots:
    root.location = (0, 0, 0)
B.export_glb(out, {"export_meshopt_compression_enable": True, "export_skins": True})
B.log(f"built {len(roots)} roots from {keys} in {time.time() - t0:.1f}s")
