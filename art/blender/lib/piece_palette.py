"""The shared palette for every chess piece (one 64x64 texture, two materials: std + coat).

All piece scripts use swatches from here. A piece that needs its own colors calls register() at import
time (prefixed names). Don't create private palettes or materials, which would add textures and shader programs.
Values are sRGB hex. roughness and metallic follow the glTF convention. The optional emissive is a
faint warm glow that fakes subsurface scattering on franks.
"""
from __future__ import annotations

import bclib as B

SWATCHES = {
    # --- sausages -----------------------------------------------------------------------------
    "brat":          ("#BC5636", 0.36, 0.0, "#2A0904"),   # Team Mustard: darker grilled bratwurst
    "frank":         ("#C86A5E", 0.30, 0.0, "#3A0E06"),   # Team Ketchup: smooth pink frank
    "grill":         ("#4A1D10", 0.55, 0.0, None),        # grill marks
    "sausage_cut":   ("#E89A84", 0.45, 0.0, None),        # bitten / cut end
    # --- breads -------------------------------------------------------------------------------
    "bun_crumb":     ("#EECF95", 0.85, 0.0, None),        # base swatch for buns; Col darkens it to crust
    "pastry":        ("#F2CB7E", 0.70, 0.0, None),        # base swatch for pig-in-a-blanket dough
    "onion":         ("#E2A447", 0.78, 0.0, None),        # onion-ring batter
    "corn_batter":   ("#E0A040", 0.72, 0.0, None),
    "poppy":         ("#2B2320", 0.60, 0.0, None),
    # --- condiments (coat) --------------------------------------------------------------------
    "mustard":       ("#F2B705", 0.22, 0.0, None),
    "ketchup":       ("#C8190F", 0.18, 0.0, None),
    "relish":        ("#6FC23B", 0.25, 0.0, "#0A2004"),
    # --- garnish ------------------------------------------------------------------------------
    "olive":         ("#8DA533", 0.22, 0.0, None),
    "pimento":       ("#D2301C", 0.30, 0.0, None),
    "tomato":        ("#E2432C", 0.25, 0.0, None),
    "pickle":        ("#6E9B2F", 0.35, 0.0, None),
    "sport_pepper":  ("#B5C445", 0.30, 0.0, None),
    "onion_white":   ("#F4EEDC", 0.40, 0.0, None),
    "toothpick":     ("#E6C48E", 0.72, 0.0, None),
    # --- cartoon bits -------------------------------------------------------------------------
    "glove":         ("#F8F6F1", 0.55, 0.0, None),
    "glove_line":    ("#C9C3B8", 0.60, 0.0, None),
    "sneaker":       ("#F6F6F4", 0.48, 0.0, None),
    "sole":          ("#D8D4CC", 0.62, 0.0, None),
    "lace":          ("#FFFFFF", 0.50, 0.0, None),
    "eye_white":     ("#FFFFFF", 0.12, 0.0, None),
    "pupil":         ("#140C08", 0.08, 0.0, None),
    "iris_brown":    ("#6A3818", 0.15, 0.0, None),
    "blush":         ("#F08A7C", 0.50, 0.0, None),
    "mouth":         ("#5C130F", 0.45, 0.0, None),
    "tongue":        ("#E8606C", 0.35, 0.0, None),
    "tooth":         ("#FFF9EE", 0.30, 0.0, None),
    "brow":          ("#4E2414", 0.60, 0.0, None),
    "lips":          ("#D21F3C", 0.25, 0.0, None),
    "lash":          ("#1A0F0A", 0.50, 0.0, None),
    # --- pedestal bases -----------------------------------------------------------------------
    "base_cream":    ("#F3E7CE", 0.42, 0.0, None),        # Team Mustard (light side)
    "base_char":     ("#3B3431", 0.40, 0.0, None),        # Team Ketchup (dark side)
    "band_mustard":  ("#EDB40E", 0.35, 0.0, None),
    "band_ketchup":  ("#CD2A1E", 0.35, 0.0, None),
    "gold":          ("#E2B048", 0.30, 1.0, None),
    # --- bishop / chef ------------------------------------------------------------------------
    "chef_white":    ("#FBFAF6", 0.75, 0.0, None),
    "steel":         ("#BCC2C9", 0.32, 1.0, None),
    "handle_dark":   ("#3B2A22", 0.55, 0.0, None),
    "shaker_glass":  ("#E9EEF0", 0.15, 0.0, None),
    "shaker_cap":    ("#C8CDD2", 0.30, 1.0, None),
    # --- knight / dachshund -------------------------------------------------------------------
    "dog":           ("#9A4E2A", 0.55, 0.0, None),
    "dog_dark":      ("#5D2C17", 0.60, 0.0, None),
    "dog_nose":      ("#1C1210", 0.25, 0.0, None),
    "collar":        ("#C8281E", 0.40, 0.0, None),
    "spring":        ("#AEB3B9", 0.30, 1.0, None),
    # --- rook / squeeze bottles ---------------------------------------------------------------
    "bottle_mustard": ("#F2B705", 0.30, 0.0, None),
    "bottle_ketchup": ("#D7261E", 0.28, 0.0, None),
    "bottle_cap_m":   ("#E9A800", 0.35, 0.0, None),
    "bottle_cap_k":   ("#B81B14", 0.35, 0.0, None),
    "label_cream":    ("#FFF4DD", 0.55, 0.0, None),
    # --- queen --------------------------------------------------------------------------------
    "gown":          ("#D9924C", 0.62, 0.0, None),
    "earring":       ("#E8BE4A", 0.25, 1.0, None),
    # --- misc ---------------------------------------------------------------------------------
    "white":         ("#FFFFFF", 0.50, 0.0, None),       # neutral, for instance-colored meshes
    "wood":          ("#D2A770", 0.70, 0.0, None),
    "black":         ("#16100D", 0.40, 0.0, None),
}

# Team-specific swatch choices, so piece scripts can write TEAM[team]["sausage"].
TEAM = {
    "mustard": {"sausage": "brat", "condiment": "mustard", "base": "base_cream", "band": "band_mustard",
                "bottle": "bottle_mustard", "cap": "bottle_cap_m"},
    # one grilled brat on both teams; only the condiment accents and pedestal base differ
    "ketchup": {"sausage": "brat", "condiment": "ketchup", "base": "base_char", "band": "band_ketchup",
                "bottle": "bottle_ketchup", "cap": "bottle_cap_k"},
}

_PAL = None


def _reset():
    global _PAL
    _PAL = None


B.RESET_HOOKS.append(_reset)


def register(swatches):
    """Add piece-private swatches: {name: (hex, roughness, metallic, emissive_hex_or_None)}.

    Call at MODULE LEVEL of a piece script (import time), before any PieceBuilder exists, and prefix
    names with the piece key (e.g. "queen_hive_hi"). Re-registering the same values is a no-op.
    """
    for name, spec in swatches.items():
        spec = tuple(spec)
        if len(spec) != 4:
            raise ValueError(f"swatch {name}: expected (hex, roughness, metallic, emissive|None)")
        if name in SWATCHES and SWATCHES[name] != spec:
            raise ValueError(f"swatch {name} already exists with different values")
        if _PAL is not None and name not in _PAL.entries:
            raise RuntimeError(f"swatch {name} registered after the palette was built; register at import time")
        SWATCHES[name] = spec


def palette():
    global _PAL
    if _PAL is None:
        _PAL = B.Palette("pieces", cells=16, cell_px=4)
        for name, (hx, rough, metal, emi) in SWATCHES.items():
            _PAL.swatch(name, hx, roughness=rough, metallic=metal, emissive=emi)
    return _PAL


def materials():
    """(std, coat) materials shared by every piece."""
    pal = palette()
    std = B.palette_material(pal, "std", emission_strength=1.0)
    coat = B.palette_material(pal, "coat", coat=1.0, coat_roughness=0.14, emission_strength=1.0)  # sharper coat streaks read as ripples/facets in-engine
    return std, coat


def srgb(name):
    return B.hex_to_srgb(SWATCHES[name][0])


def linear(name):
    return B.hex_to_linear(SWATCHES[name][0])


def ratio(target, base):
    """Per-channel linear multiplier that turns swatch `base` into the color of `target` via Col."""
    t, b = linear(target), linear(base)
    return tuple(min(1.0, t[i] / max(1e-4, b[i])) for i in range(3))


def ratio_hex(target_hex, base):
    """Like ratio(), but the target is a hex color instead of a swatch name."""
    t, b = B.hex_to_linear(target_hex), linear(base)
    return tuple(min(1.0, t[i] / max(1e-4, b[i])) for i in range(3))
