// PieceAsset contract: the one swap point between Blender output and everything that renders,
// animates, frames or picks a piece. Change it only together with the Blender scripts
// (art/blender/lib) and the runtime that reads it.
//
// ── World frame (shared by Blender scripts, runtime and light rig) ─────────────────────────────
//   three.js: +Y up, 1 unit = 1 board square. The board is centered at the origin.
//   Files a..h run along +X; ranks 1..8 run along -Z. The Mustard (white) player sits at +Z.
//   Square center: x = file - 3.5, z = 3.5 - rank   (file, rank are 0-based)
//   Blender is Z-up: three (x, y, z) == Blender (x, -z, y). glTF export with +Y up handles this.
//
// ── GLB layout (assets/pieces.glb) ────────────────────────────────────────────────────────────
//   One root empty per piece type and team:  <T>_<team>   T ∈ K Q B N R P (plus C = corndog,
//   D = raindog), team ∈ mustard | ketchup.   e.g. K_mustard, P_ketchup, C_mustard
//   • Origin at the center of the base bottom, at rest on y = 0. Faces glTF +Z (Blender -Y).
//     The front of the character is what the camera sees when the piece is "facing the camera".
//   • Height from y=0 to the top of the silhouette == PIECE_METRICS[T].height (±2%).
//   • Under the root:
//       rig_<T>_<team>       armature. Bones (names WITHOUT the suffix; see findPart):
//                            root  base and pedestal; never animated except by the actor transform
//                            body  child of root, head at the top of the pedestal. Breath, squash,
//                                  sway and lean all happen here. Everything above the base hangs
//                                  off it.
//                            optional part bones, children of body (or of each other):
//                              arm_L arm_R hand_R leg_L leg_R tail ear_L ear_R prop hat brow lid …
//                            Each bone's head sits at the part's joint. Rest pose = the authored pose.
//       mesh_<T>_<team>      ONE mesh skinned to the rig, with ≤ 2 materials, i.e. ≤ 2 draw calls:
//                            "<palette>_std" (MeshStandard) and "<palette>_coat" (clearcoat).
//                            Rigid parts are weighted 1.0 to their bone; soft blends are allowed.
//                            Vertex attributes: POSITION NORMAL TEXCOORD_0 (palette swatch)
//                            COLOR_0 ("Col", gradient multiplier) _AO (float, baked, 0.35..1)
//                            JOINTS_0 WEIGHTS_0.
//       socket_<name>__<T>_<team>   empties parented to bones (they follow the animation). The
//                            "__<T>_<team>" suffix keeps Blender object names unique; use findPart():
//                            socket_eye_L / socket_eye_R   required (except raindog D). Extras:
//                              eye_radius (world units), eye_style ∈ bead | round | lash | halflid,
//                              eye_look  (optional, degrees the eye is turned from straight ahead)
//                            socket_top     FX anchor at the top of the silhouette (sweat, Zzz, crowns)
//                            socket_hand_R  held-prop anchor          socket_chest  badge/FX anchor
//                            socket_mouth   speech-pop anchor
//   • Preview-only geometry (Blender turnaround eyes etc.) is named preview_* and is never exported.
//
// ── Runtime naming note ─────────────────────────────────────────────────────────────────────────
//   GLTFLoader de-duplicates node names across the file ("body", "body_1", …). Always look parts
//   up with findPart(root, 'body') or findPart(root, 'socket_eye_L'). It strips both suffixes and
//   searches only within the given root. Authored names must not end in _<digits>.

/** @typedef {'K'|'Q'|'B'|'N'|'R'|'P'|'C'|'D'} PieceType */
/** @typedef {'mustard'|'ketchup'} Team */

import METRICS from '../../art/piece-metrics.json';

/**
 * Per-type runtime metrics in board units (square = 1): art/piece-metrics.json design values × artScale.
 * Blender scripts scale models to `height` and place eyes near `eyeY`. The runtime uses them for
 * framing, hit boxes, effects and hop arcs, so swapping a model never changes the layout.
 * @type {Record<PieceType, {height:number, baseRadius:number, eyeY:number, hitRadius:number, bodyRadius:number, pedestalH:number, name:string}>}
 */
export const ART_SCALE = METRICS.artScale ?? 1;
export const PIECE_METRICS = Object.freeze(Object.fromEntries(Object.entries(METRICS)
  .filter(([k]) => k.length === 1)
  .map(([k, m]) => [k, Object.freeze({
    ...m, height: m.height * ART_SCALE, baseRadius: m.baseRadius * ART_SCALE, eyeY: m.eyeY * ART_SCALE, hitRadius: m.hitRadius * ART_SCALE, bodyRadius: (m.bodyRadius ?? m.hitRadius * 0.6) * ART_SCALE, pedestalH: 0.16 * ART_SCALE,
  })])));

export const PIECE_TYPES = /** @type {const} */ (['K', 'Q', 'B', 'N', 'R', 'P']);
export const TEAMS = /** @type {const} */ (['mustard', 'ketchup']);

/** Engine color → team. 'w' = Mustard (moves first), 'b' = Ketchup. */
export const TEAM_OF_COLOR = Object.freeze({ w: 'mustard', b: 'ketchup' });

/** Engine piece letter (any case) → PieceType. */
export function pieceTypeOf(letter) {
  return /** @type {PieceType} */ (letter.toUpperCase());
}

export function rootName(type, team) {
  return `${type}_${team}`;
}

/** Contract name of a node: strips the Blender uniqueness suffix ("socket_eye_L__P_mustard")
 *  and GLTFLoader's de-duplication suffix ("body_3"). */
export function baseName(name) {
  return name.replace(/__.*$/, '').replace(/_\d+$/, '');
}

/** Find a named node (bone, socket or mesh) inside one piece root, ignoring GLTFLoader suffixes. */
export function findPart(root, name) {
  let hit = null;
  root.traverse((o) => {
    if (!hit && baseName(o.name) === name) hit = o;
  });
  return hit;
}

/**
 * The runtime asset handed to the renderer. Built by src/pieces/loadGlbAsset.js from the
 * template root, or by any stand-in factory with the same shape.
 * @typedef {object} PieceAsset
 * @property {PieceType} type
 * @property {Team} team
 * @property {import('three').Object3D} template   do not add this to the scene; instantiate() it
 * @property {(typeof PIECE_METRICS)[PieceType]} metrics
 * @property {string[]} bones                      part bone names present (contract names, no suffix)
 * @property {{name:string, radius:number, style:string, look:number}[]} eyes
 * @property {() => PieceInstance} instantiate     a deep clone with its own skeleton; geometry and materials are shared
 */

/**
 * @typedef {object} PieceInstance
 * @property {import('three').Object3D} object     add this to the scene; its origin is the base center
 * @property {Record<string, import('three').Bone>} bones   by contract name (root, body, arm_L, …)
 * @property {Record<string, import('three').Object3D>} sockets   by contract name (eye_L, top, …)
 * @property {import('three').Mesh[]} meshes        meshes to flag castShadow, tint or highlight
 */
