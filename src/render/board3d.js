// The board: 64 instances of the Blender block, painted mustard / ketchup with per-block jitter.
import * as THREE from 'three';
import { makeBlockMaterial } from './materials.js';

export const SQUARE_NAMES = Array.from({ length: 64 }, (_, i) => 'abcdefgh'[i & 7] + ((i >> 3) + 1));

export function squareIndex(name) {
  return (name.charCodeAt(1) - 49) * 8 + (name.charCodeAt(0) - 97);
}

export function squareCenter(sq, out = new THREE.Vector3(), topY = null) {
  const f = sq & 7;
  const r = sq >> 3;
  return out.set(f - 3.5, topY ? topY[sq] : 0, 3.5 - r);
}

function mulberry(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// light: lemon-butter #F9DA40 (#F6C431 graded amber and swallowed the mustard pieces)
/**
 * @param {THREE.Mesh} blockMesh   mesh "block" from block.glb (top at y=0)
 * @returns {{mesh: THREE.InstancedMesh, squareTopY: Float32Array, setTint(sq, color|null): void}}
 */
export function createBoard(blockMesh, { light = '#F9DA40', dark = '#D63A2C', seed = 42 } = {}) {
  const rng = mulberry(seed);
  const mat = makeBlockMaterial(blockMesh.material);
  const im = new THREE.InstancedMesh(blockMesh.geometry, mat, 64);
  im.name = 'board';
  im.castShadow = true;
  im.receiveShadow = true;
  const squareTopY = new Float32Array(64);
  const base = new Array(64);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3(1, 1, 1);
  const cLight = new THREE.Color(light);
  const cDark = new THREE.Color(dark);
  for (let sq = 0; sq < 64; sq++) {
    const f = sq & 7;
    const r = sq >> 3;
    const isDark = (f + r) % 2 === 0; // a1 is dark
    const y = (rng() - 0.5) * 0.022;
    squareTopY[sq] = y;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.floor(rng() * 4) * Math.PI / 2 + (rng() - 0.5) * 0.03);
    p.set(f - 3.5, y, 3.5 - r);
    m.compose(p, q, s);
    im.setMatrixAt(sq, m);
    const c = (isDark ? cDark : cLight).clone();
    const hsl = {};
    c.getHSL(hsl);
    c.setHSL(hsl.h + (rng() - 0.5) * 0.012, hsl.s * (0.95 + rng() * 0.08), hsl.l * (0.94 + rng() * 0.1));
    base[sq] = c;
    im.setColorAt(sq, c);
  }
  im.instanceMatrix.needsUpdate = true;
  im.instanceColor.needsUpdate = true;
  const tmp = new THREE.Color();
  const tint = new THREE.Color();
  return {
    mesh: im,
    squareTopY,
    baseColor: base,
    /** Tint one block (selection / last move / check). null restores the paint. */
    setTint(sq, color, amount = 0.45, commit = true) {
      if (color == null) im.setColorAt(sq, base[sq]);
      else im.setColorAt(sq, tmp.copy(base[sq]).lerp(tint.set(color), amount));
      if (commit) im.instanceColor.needsUpdate = true;
    },
    commitTints() {
      im.instanceColor.needsUpdate = true;
    },
  };
}
