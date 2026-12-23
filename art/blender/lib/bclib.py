"""bclib — shared Blender helpers for Becky Chess assets (Blender 5.3, headless).

Conventions:
  * 1 Blender unit == 1 board square. Blender is Z-up; glTF export converts to Y-up.
  * Characters face Blender -Y (front view), which becomes glTF +Z.
  * Root empty per piece variant, named e.g. "K_mustard"; children:
      static_<class>   joined static mesh per material class ("std" or "coat")
      anim_<name>      animated parts, origin at the joint
      socket_<name>    empties used by the runtime (eyes, effects); custom props -> glTF extras
  * Every static mesh carries:
      UVMap  -> points into the shared palette texture (base color + metal/rough)
      Col    -> COLOR_0 gradient (linear), multiplies base color
      _AO    -> FLOAT point attribute (baked AO), exported as custom attribute "_AO"
"""
from __future__ import annotations

import os
import sys

import bpy
from mathutils import Color, Vector

# ----------------------------------------------------------------------------
# Scene setup
# ----------------------------------------------------------------------------

def log(*args):
    print("[bclib]", *args, flush=True)


def argv_after_dashes():
    return sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


RESET_HOOKS = []  # callables run after the scene is wiped (module-level caches of datablocks)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _MATERIALS.clear()
    for hook in RESET_HOOKS:
        hook()
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    if scene.world is None:
        scene.world = bpy.data.worlds.new("World")
    return scene


def use_cycles(samples=64, gpu=True):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    if gpu:
        try:
            prefs = bpy.context.preferences.addons["cycles"].preferences
            prefs.compute_device_type = "METAL"
            prefs.refresh_devices()
            for d in prefs.devices:
                d.use = True
            scene.cycles.device = "GPU"
        except Exception as exc:  # pragma: no cover - fallback to CPU
            log("GPU unavailable, using CPU:", exc)
            scene.cycles.device = "CPU"
    return scene


# ----------------------------------------------------------------------------
# Color helpers
# ----------------------------------------------------------------------------

def hex_to_srgb(h: str):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(h: str):
    return tuple(srgb_to_linear(c) for c in hex_to_srgb(h))


def lerp(a, b, t):
    return a + (b - a) * t


# ----------------------------------------------------------------------------
# Palette texture (shared by every static mesh in an export)
# ----------------------------------------------------------------------------

class Palette:
    """A grid of 4x4-texel swatches. Base color image (sRGB) + metallicRoughness image (linear).

    glTF metallicRoughness convention: G = roughness, B = metallic.
    """

    def __init__(self, name="palette", cells=16, cell_px=4):
        self.name = name
        self.cells = cells
        self.cell_px = cell_px
        self.size = cells * cell_px
        self.entries = {}  # name -> (index, srgb, rough, metal)
        self._base_img = None
        self._mr_img = None
        self._emi_img = None

    def swatch(self, name, hex_color, roughness=0.5, metallic=0.0, emissive=None):
        if name not in self.entries:
            idx = len(self.entries)
            if idx >= self.cells * self.cells:
                raise RuntimeError("palette full")
            self.entries[name] = (idx, hex_to_srgb(hex_color), roughness, metallic, emissive)
            self._base_img = None  # invalidate
        return self.uv(name)

    def uv(self, name):
        idx = self.entries[name][0]
        cx = idx % self.cells
        cy = idx // self.cells
        u = (cx + 0.5) / self.cells
        v = (cy + 0.5) / self.cells
        return (u, v)

    def _build_images(self):
        n = self.size
        base = [0.0] * (n * n * 4)
        mr = [0.0] * (n * n * 4)
        emi = [0.0] * (n * n * 4)
        for (idx, srgb, rough, metal, emissive) in self.entries.values():
            cx = idx % self.cells
            cy = idx // self.cells
            e = hex_to_srgb(emissive) if emissive else (0.0, 0.0, 0.0)
            for py in range(self.cell_px):
                for px in range(self.cell_px):
                    x = cx * self.cell_px + px
                    y = cy * self.cell_px + py
                    o = (y * n + x) * 4
                    base[o:o + 4] = [srgb[0], srgb[1], srgb[2], 1.0]
                    mr[o:o + 4] = [1.0, rough, metal, 1.0]
                    emi[o:o + 4] = [e[0], e[1], e[2], 1.0]
        img = bpy.data.images.get(self.name + "_base") or bpy.data.images.new(self.name + "_base", n, n, alpha=False)
        img.colorspace_settings.name = "sRGB"
        img.pixels[:] = base
        img.pack()
        mimg = bpy.data.images.get(self.name + "_mr") or bpy.data.images.new(self.name + "_mr", n, n, alpha=False)
        mimg.colorspace_settings.name = "Non-Color"
        mimg.pixels[:] = mr
        mimg.pack()
        eimg = bpy.data.images.get(self.name + "_emi") or bpy.data.images.new(self.name + "_emi", n, n, alpha=False)
        eimg.colorspace_settings.name = "sRGB"
        eimg.pixels[:] = emi
        eimg.pack()
        self._base_img, self._mr_img, self._emi_img = img, mimg, eimg

    def images(self):
        if self._base_img is None:
            self._build_images()
        return self._base_img, self._mr_img, self._emi_img

    def has_emissive(self):
        return any(e[4] for e in self.entries.values())


_MATERIALS = {}


def palette_material(palette: Palette, cls="std", coat=0.0, coat_roughness=0.08, emission_strength=0.0):
    """Principled material driven by the palette: base = palette * Col, MR from palette."""
    key = (palette.name, cls)
    if key in _MATERIALS:
        return _MATERIALS[key]
    base_img, mr_img, emi_img = palette.images()
    mat = bpy.data.materials.new(f"{palette.name}_{cls}")
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (300, 0)
    out.location = (600, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    uv = nt.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "UVMap"
    uv.location = (-900, 0)

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = base_img
    tex.interpolation = "Closest"
    tex.location = (-600, 200)
    nt.links.new(uv.outputs["UV"], tex.inputs["Vector"])

    col = nt.nodes.new("ShaderNodeVertexColor")
    col.layer_name = "Col"
    col.location = (-600, 450)

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    mix.location = (-300, 250)
    nt.links.new(tex.outputs["Color"], mix.inputs[6])   # A (color)
    nt.links.new(col.outputs["Color"], mix.inputs[7])   # B (color)
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])

    mtex = nt.nodes.new("ShaderNodeTexImage")
    mtex.image = mr_img
    mtex.interpolation = "Closest"
    mtex.location = (-600, -150)
    nt.links.new(uv.outputs["UV"], mtex.inputs["Vector"])
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.location = (-300, -150)
    nt.links.new(mtex.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    if emission_strength > 0 and palette.has_emissive():
        etex = nt.nodes.new("ShaderNodeTexImage")
        etex.image = emi_img
        etex.interpolation = "Closest"
        etex.location = (-600, -450)
        nt.links.new(uv.outputs["UV"], etex.inputs["Vector"])
        nt.links.new(etex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    if coat > 0:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    _MATERIALS[key] = mat
    return mat


# ----------------------------------------------------------------------------
# Mesh attribute helpers
# ----------------------------------------------------------------------------

def ensure_uv(obj, name="UVMap"):
    me = obj.data
    if name not in me.uv_layers:
        me.uv_layers.new(name=name)
    return me.uv_layers[name]


def set_swatch(obj, palette: Palette, swatch_name: str):
    """Point every UV of obj at the given palette swatch."""
    u, v = palette.uv(swatch_name)
    uvl = ensure_uv(obj)
    for loop_uv in uvl.data:
        loop_uv.uv = (u, v)


def set_color(obj, fn=None, name="Col"):
    """Fill a FLOAT_COLOR corner attribute. fn(world_co, world_normal) -> linear rgb. Default white."""
    me = obj.data
    attr = me.color_attributes.get(name) or me.color_attributes.new(name=name, type="FLOAT_COLOR", domain="CORNER")
    mw = obj.matrix_world
    nmat = mw.to_3x3().inverted().transposed()
    verts = me.vertices
    for poly in me.polygons:
        for li in poly.loop_indices:
            if fn is None:
                c = (1.0, 1.0, 1.0)
            else:
                vi = me.loops[li].vertex_index
                co = mw @ verts[vi].co
                nrm = (nmat @ verts[vi].normal).normalized()
                c = fn(co, nrm)
            attr.data[li].color = (c[0], c[1], c[2], 1.0)
    me.color_attributes.active_color = attr
    try:
        me.color_attributes.render_color_index = me.color_attributes.find(name)
    except Exception:
        pass
    return attr


def join(objs, name):
    objs = [o for o in objs if o is not None]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = name
    return obj


def make_empty(name, parent=None, location=(0, 0, 0), props=None, size=0.05):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = size
    e.location = location
    bpy.context.scene.collection.objects.link(e)
    if parent is not None:
        e.parent = parent
    for k, v in (props or {}).items():
        e[k] = v
    return e


def parent_keep(child, parent):
    mw = child.matrix_world.copy()
    child.parent = parent
    child.matrix_world = mw


# ----------------------------------------------------------------------------
# AO bake -> float point attribute "_AO"
# ----------------------------------------------------------------------------

def bake_ao(objs, samples=64, distance=0.25, floor=0.35, gamma=1.0):
    """Bake Cycles AO into each object's color attribute, then store it as FLOAT point attr '_AO'.

    floor: minimum AO value (keeps crevices from going black). Values are remapped to [floor, 1].
    """
    scene = bpy.context.scene
    prev_engine = scene.render.engine
    use_cycles(samples=samples)
    scene.render.bake.target = "VERTEX_COLORS"
    scene.world.light_settings.distance = distance
    for obj in objs:
        me = obj.data
        tmp = me.color_attributes.new(name="__ao_tmp", type="FLOAT_COLOR", domain="CORNER")
        me.color_attributes.active_color = tmp
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        try:
            bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
        except Exception as exc:
            log("AO bake failed for", obj.name, exc)
            me.color_attributes.remove(tmp)
            continue
        # average corners -> points
        acc = [0.0] * len(me.vertices)
        cnt = [0] * len(me.vertices)
        tmp = me.color_attributes.get("__ao_tmp")
        for li, loop in enumerate(me.loops):
            c = tmp.data[li].color
            acc[loop.vertex_index] += (c[0] + c[1] + c[2]) / 3.0
            cnt[loop.vertex_index] += 1
        ao_attr = me.attributes.get("_AO") or me.attributes.new(name="_AO", type="FLOAT", domain="POINT")
        for vi in range(len(me.vertices)):
            a = acc[vi] / cnt[vi] if cnt[vi] else 1.0
            a = max(0.0, min(1.0, a)) ** gamma
            ao_attr.data[vi].value = floor + (1.0 - floor) * a
        vals = [ao_attr.data[vi].value for vi in range(len(me.vertices))]
        if vals:
            log(f"AO {obj.name}: min {min(vals):.3f} mean {sum(vals)/len(vals):.3f} max {max(vals):.3f} ({len(vals)} verts)")
        me.color_attributes.remove(me.color_attributes.get("__ao_tmp"))
        col = me.color_attributes.get("Col")
        if col is not None:
            me.color_attributes.active_color = col
    scene.render.engine = prev_engine
    return objs


def fill_ao(obj, value=1.0):
    me = obj.data
    ao_attr = me.attributes.get("_AO") or me.attributes.new(name="_AO", type="FLOAT", domain="POINT")
    for vi in range(len(me.vertices)):
        ao_attr.data[vi].value = value


# ----------------------------------------------------------------------------
# Stats + export
# ----------------------------------------------------------------------------

def tri_count(obj):
    me = obj.data
    return sum(len(p.vertices) - 2 for p in me.polygons)


def export_glb(path, extra_opts=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    opts = dict(
        filepath=path,
        export_format="GLB",
        export_apply=True,
        export_yup=True,
        export_extras=True,
        export_attributes=True,
        export_vertex_color="NAME",
        export_vertex_color_name="Col",
        export_all_vertex_colors=False,
        export_normals=True,
        export_texcoords=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        use_selection=False,
    )
    if extra_opts:
        opts.update(extra_opts)
    bpy.ops.export_scene.gltf(**opts)
    log("exported", path, os.path.getsize(path), "bytes")
