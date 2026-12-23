// Build PieceAssets from the parsed pieces.glb (see src/pieces/PieceAsset.js for the contract).
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PIECE_METRICS, baseName } from './PieceAsset.js';
import { fixPaletteTextures, patchAO } from '../render/materials.js';

const ROOT_RE = /^([KQBNRPCD])_(mustard|ketchup)$/;
/** Layer of the shadow-only proxies: the key light's shadow camera sees it, the view camera doesn't. */
export const SHADOW_LAYER = 1;

/** @returns {Map<string, import('./PieceAsset.js').PieceAsset>} keyed "K_mustard" */
export function buildPieceAssets(gltf) {
  const assets = new Map();
  for (const root of [...gltf.scene.children]) {
    const m = ROOT_RE.exec(root.name);
    if (!m) continue;
    const [, type, team] = m;
    root.updateMatrixWorld(true);
    const eyes = [];
    const bones = [];
    root.traverse((o) => {
      const n = baseName(o.name);
      if (o.isMesh) {
        for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
          fixPaletteTextures(mat);
          patchAO(mat, { piece: true });
        }
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
      } else if (o.isBone) {
        bones.push(n);
      } else if (n.startsWith('socket_eye')) {
        eyes.push({
          name: n.slice('socket_'.length),
          radius: o.userData.eye_radius ?? 0.03,
          style: o.userData.eye_style ?? 'round',
          lid: o.userData.eye_lid ?? null,
        });
      }
    });
    assets.set(`${type}_${team}`, {
      type, team, template: root, metrics: PIECE_METRICS[type], bones, eyes,
      instantiate: () => instantiate(root, shadowGeometry(root)),
    });
  }
  return assets;
}

/**
 * The body and the clear-coated parts of a piece are two skinned meshes over the same bones, but the
 * clone gives each its own Skeleton, so every frame uploads two identical bone textures per piece.
 * Meshes with the same bones, bind pose and inverses share the first one's Skeleton instead.
 */
function shareSkeletons(meshes) {
  const skinned = meshes.filter((m) => m.isSkinnedMesh);
  for (let i = 1; i < skinned.length; i++) {
    const m = skinned[i];
    const s = m.skeleton;
    const host = skinned.slice(0, i).find((h) => h.skeleton !== s && h.bindMatrix.equals(m.bindMatrix) &&
      h.skeleton.bones.length === s.bones.length &&
      h.skeleton.bones.every((b, k) => b === s.bones[k] && h.skeleton.boneInverses[k].equals(s.boneInverses[k])));
    if (host) m.bind(host.skeleton, m.bindMatrix);
  }
}

/**
 * One depth-only geometry per model: the skinned meshes of a piece (body + clear-coated parts) use two
 * materials, so they're two draws in the view pass, but in the shadow pass they share the depth program
 * and the skeleton, so one merged draw writes the same depths. Skinned vertices in "attached" mode
 * land at sum(w * bone * inverse * p) whatever the mesh's own transform, so the raw positions merge as is.
 */
const _shadowGeo = new WeakMap();
function shadowGeometry(template) {
  if (_shadowGeo.has(template)) return _shadowGeo.get(template);
  const parts = [];
  let side = null;
  let ok = true;
  template.traverse((o) => {
    if (!o.isMesh) return;
    const m = Array.isArray(o.material) ? null : o.material;
    if (!o.isSkinnedMesh || !m || o.bindMode !== 'attached' || m.alphaTest > 0 || m.shadowSide !== null || (side !== null && m.side !== side)) ok = false;
    side = m?.side ?? side;
    parts.push(o);
  });
  let geo = null;
  const sig = (o) => ['position', 'skinIndex', 'skinWeight'].map((k) => { const a = o.geometry.attributes[k]; return a ? `${a.array.constructor.name}/${a.itemSize}/${a.normalized}/${a.isInterleavedBufferAttribute ? 'il' : ''}` : '-'; }).join() + (o.geometry.index ? '' : '/true');
  if (parts.some((o) => sig(o) !== sig(parts[0]) || sig(o).includes('-') || sig(o).endsWith('/true'))) ok = false;
  if (ok && parts.length > 1) {
    const g = parts.map((o) => {
      const b = new THREE.BufferGeometry();
      for (const k of ['position', 'skinIndex', 'skinWeight']) b.setAttribute(k, o.geometry.attributes[k]);
      b.setIndex(o.geometry.index);
      return b;
    });
    geo = mergeGeometries(g, false);
  }
  _shadowGeo.set(template, geo);
  return geo;
}

/** A shadow-only skinned mesh for the merged depth geometry; the visible meshes stop casting. */
function addShadowProxy(meshes, geo) {
  const skinned = meshes.filter((m) => m.isSkinnedMesh);
  const host = skinned[0];
  if (!host || skinned.some((m) => m.skeleton !== host.skeleton || m.parent !== host.parent || !m.castShadow)) return;
  const proxy = new THREE.SkinnedMesh(geo, host.material);
  proxy.name = host.name + '_shadow';
  proxy.position.copy(host.position);
  proxy.quaternion.copy(host.quaternion);
  proxy.scale.copy(host.scale);
  proxy.bind(host.skeleton, host.bindMatrix);
  proxy.layers.set(SHADOW_LAYER);
  proxy.castShadow = true;
  proxy.receiveShadow = false;
  proxy.frustumCulled = false;
  proxy.userData.shadowOnly = true;
  host.parent.add(proxy);
  for (const m of skinned) m.castShadow = false;
}

export function instantiate(template, shadowGeo = null) {
  const object = SkeletonUtils.clone(template);
  object.position.set(0, 0, 0);
  object.quaternion.identity();
  object.scale.set(1, 1, 1);
  const bones = {};
  const sockets = {};
  const meshes = [];
  object.traverse((o) => {
    const n = baseName(o.name);
    if (o.isBone) bones[n] = o;
    else if (n.startsWith('socket_')) sockets[n.slice('socket_'.length)] = o;
    if (o.isMesh) meshes.push(o);
  });
  shareSkeletons(meshes);
  if (shadowGeo) addShadowProxy(meshes, shadowGeo);
  for (const b of Object.values(bones)) {
    b.userData.rest = { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() };
  }
  return { object, bones, sockets, meshes };
}
