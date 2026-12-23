"""Turnaround QA sheets: both teams, front / 3/4 / side / back / game-angle views.

    blender -b --factory-startup --python art/blender/render_turnarounds.py -- pawn king
Writes art/previews/<piece>/<piece>_sheet.png
"""
import importlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "lib"))
sys.path.insert(0, os.path.join(HERE, "pieces"))
import bclib as B  # noqa: E402
import preview as PV  # noqa: E402

args = B.argv_after_dashes()
samples = 48
keys = []
for a in args:
    if a.startswith("--samples="):
        samples = int(a.split("=", 1)[1])
    else:
        keys.append(a)
keys = keys or ["pawn"]

for key in keys:
    B.reset_scene()
    mod = importlib.import_module(key)
    importlib.reload(mod)
    roots = []
    for i, team in enumerate(("mustard", "ketchup")):
        root = mod.build(team)
        root.location = (40.0 * (i + 1), 0, 0)   # keep finished pieces out of the next AO bake
        roots.append((team, root))
    for _t, root in roots:
        root.location = (0, 0, 0)
        PV.add_preview_eyes(root)
    PV.setup_studio(samples=samples)
    import piece as P  # noqa: E402
    h = P.METRICS[roots[0][1].name.split("_")[0]]["height"] * P.ART_SCALE
    out = os.path.join(HERE, "..", "previews", key, f"{key}_sheet.png")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    PV.render_sheet(roots, os.path.abspath(out), height=h, samples=samples)
