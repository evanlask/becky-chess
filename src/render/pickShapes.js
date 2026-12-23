// Click/hover hit shapes that follow each model's real silhouette ("what you see is what you click").
//
// Built once per asset from its rest-pose mesh: the height is cut into thin bands, and each band's
// footprint becomes a 16-point star outline around the band's centre. Each spoke's length is the
// 92nd-percentile distance of the vertices in its 22.5° sector, so arms, the scepter, the spatula
// and the dachshund's nose count only where they actually are (no box corners, no fat columns).
// Picking moves the ray into the piece's local frame (so hops, lifts, yaw, leans and Corn Dog
// scale are all followed) and, for the bands above the pedestal, on into the body bone's frame, so
// the idle nod, sway and breathing squash are followed too. Cheap enough for hover on a phone.
import * as THREE from 'three';
import { baseName } from '../pieces/PieceAsset.js';

const SECTORS = 16;
const STEP = (Math.PI * 2) / SECTORS;
// band height (board units), spoke percentile, and forgiveness padding so tiny parts stay clickable
const OPTS = { bandH: 0.05, pct: 0.92, pad: 0.008, track: true };

let cache = new WeakMap(); // asset -> { bands, height }

/** Tuning hook (debug/tests): change the build options and drop cached shapes. */
export function configurePickShapes(opts = {}) {
  Object.assign(OPTS, opts);
  cache = new WeakMap();
  return { ...OPTS };
}
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _rootInv = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _o = new THREE.Vector3();
const _e = new THREE.Vector3();
const _ob = new THREE.Vector3();
const _eb = new THREE.Vector3();
const _d = new THREE.Matrix4();

/** The silhouette bands for an asset (built on first use, then cached). */
export function pickShape(asset) {
  let s = cache.get(asset);
  if (!s) {
    s = buildShape(asset);
    cache.set(asset, s);
  }
  return s;
}

function buildShape(asset) {
  const root = asset.template;
  root.updateMatrixWorld(true);
  _rootInv.copy(root.matrixWorld).invert();
  const xs = [];
  const ys = [];
  const zs = [];
  let bodyRestInv = null;
  root.traverse((o) => {
    if (o.isBone && !bodyRestInv && baseName(o.name) === 'body') {
      bodyRestInv = new THREE.Matrix4().multiplyMatrices(_rootInv, o.matrixWorld).invert();
    }
    const pos = o.isMesh && o.geometry?.attributes?.position;
    if (!pos) return;
    _m.multiplyMatrices(_rootInv, o.matrixWorld);
    const stride = pos.count > 9000 ? 2 : 1;
    for (let i = 0; i < pos.count; i += stride) {
      if (o.isSkinnedMesh) o.getVertexPosition(i, _v);
      else _v.fromBufferAttribute(pos, i);
      _v.applyMatrix4(_m);
      xs.push(_v.x);
      ys.push(_v.y);
      zs.push(_v.z);
    }
  });
  if (!ys.length) return { bands: [], height: 0, bodyRestInv: null };
  const pedestalTop = (asset.metrics?.pedestalH ?? 0.19) * 0.9;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const y of ys) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
  y0 = Math.min(y0, 0);
  const n = Math.max(6, Math.min(40, Math.round((y1 - y0) / OPTS.bandH)));
  const h = (y1 - y0) / n;
  const buckets = Array.from({ length: n }, () => []);
  for (let i = 0; i < ys.length; i++) buckets[Math.min(n - 1, Math.floor((ys[i] - y0) / h))].push(i);
  const bands = [];
  for (let b = 0; b < n; b++) {
    const idx = buckets[b];
    if (idx.length < 8) continue;
    // centre: the middle of the band's (trimmed) x and z ranges, so a scepter can't drag it off the body
    const sx = idx.map((i) => xs[i]).sort((p, q) => p - q);
    const sz = idx.map((i) => zs[i]).sort((p, q) => p - q);
    const q = (arr, f) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(f * (arr.length - 1))))];
    const cx = (q(sx, 0.1) + q(sx, 0.9)) / 2;
    const cz = (q(sz, 0.1) + q(sz, 0.9)) / 2;
    const per = Array.from({ length: SECTORS }, () => []);
    for (const i of idx) {
      const dx = xs[i] - cx;
      const dz = zs[i] - cz;
      let a = Math.atan2(dz, dx);
      if (a < 0) a += Math.PI * 2;
      per[Math.min(SECTORS - 1, Math.floor(a / STEP))].push(Math.hypot(dx, dz));
    }
    const r = per.map((d) => {
      if (d.length < 2) return -1;
      d.sort((p, q2) => p - q2);
      return q(d, OPTS.pct);
    });
    // empty sectors (a gap between legs, say) borrow the smaller neighbour so the outline stays closed
    for (let k = 0; k < SECTORS; k++) {
      if (r[k] >= 0) continue;
      let l = 1;
      while (l < SECTORS && r[(k - l + SECTORS) % SECTORS] < 0) l++;
      let rr = 1;
      while (rr < SECTORS && r[(k + rr) % SECTORS] < 0) rr++;
      r[k] = Math.min(Math.max(0, r[(k - l + SECTORS) % SECTORS]), Math.max(0, r[(k + rr) % SECTORS]));
    }
    // outline vertices sit at the sector middles
    const vx = new Float32Array(SECTORS);
    const vz = new Float32Array(SECTORS);
    let R = 0;
    for (let k = 0; k < SECTORS; k++) {
      const rad = r[k] + OPTS.pad;
      const a = (k + 0.5) * STEP;
      vx[k] = cx + Math.cos(a) * rad;
      vz[k] = cz + Math.sin(a) * rad;
      R = Math.max(R, rad);
    }
    bands.push({ y0: y0 + b * h, y1: y0 + (b + 1) * h, cx, cz, R, vx, vz, r: r.map((x) => x + OPTS.pad), body: y0 + b * h >= pedestalTop });
  }
  return { bands, height: y1, bodyRestInv };
}

// Is (px, pz) inside the band's star outline? (the triangle fan from the centre)
function inside(B, px, pz) {
  const dx = px - B.cx;
  const dz = pz - B.cz;
  if (dx * dx + dz * dz > B.R * B.R) return false;
  for (let k = 0; k < SECTORS; k++) {
    const k2 = (k + 1) % SECTORS;
    const ax = B.vx[k] - B.cx;
    const az = B.vz[k] - B.cz;
    const bx = B.vx[k2] - B.cx;
    const bz = B.vz[k2] - B.cz;
    // inside the wedge between spokes k and k2 (counter-clockwise), then the edge's side
    if (ax * dz - az * dx >= 0 && dx * bz - dz * bx >= 0) {
      return (bx - ax) * (dz - az) - (bz - az) * (dx - ax) >= 0;
    }
  }
  return false;
}

// Ray parameter where the ray enters one band's prism, or Infinity.
function hitBand(B, ox, oy, oz, dx, dy, dz) {
  let tIn = 0;
  let tOut = Infinity;
  if (Math.abs(dy) < 1e-9) {
    if (oy < B.y0 || oy > B.y1) return Infinity;
  } else {
    let ta = (B.y0 - oy) / dy;
    let tb = (B.y1 - oy) / dy;
    if (ta > tb) [ta, tb] = [tb, ta];
    tIn = Math.max(0, ta);
    tOut = tb;
  }
  if (tOut < tIn) return Infinity;
  // quick reject: the ray's ground track never comes within the outline's reach
  const ddx = dx;
  const ddz = dz;
  const len2 = ddx * ddx + ddz * ddz;
  if (len2 > 1e-12) {
    const s = ((B.cx - ox) * ddx + (B.cz - oz) * ddz) / len2;
    const ts = Math.min(tOut, Math.max(tIn, s));
    const ex = ox + ddx * ts - B.cx;
    const ez = oz + ddz * ts - B.cz;
    if (ex * ex + ez * ez > B.R * B.R) return Infinity;
  }
  // entering through a cap (or already inside at the slab entry)
  if (inside(B, ox + dx * tIn, oz + dz * tIn)) return tIn;
  if (len2 <= 1e-12) return Infinity;
  // else the first crossing of a side face within the slab
  let best = Infinity;
  for (let k = 0; k < SECTORS; k++) {
    const k2 = (k + 1) % SECTORS;
    const ax = B.vx[k];
    const az = B.vz[k];
    const ex = B.vx[k2] - ax;
    const ez = B.vz[k2] - az;
    const den = ddx * ez - ddz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((ax - ox) * ez - (az - oz) * ex) / den;
    const u = ((ax - ox) * ddz - (az - oz) * ddx) / den;
    if (u >= 0 && u <= 1 && t > tIn && t <= tOut && t < best) best = t;
  }
  return best;
}

/**
 * Where the world-space ray first touches the actor's silhouette (ray parameter), or Infinity.
 * The ray is moved into the actor's local frame without renormalising, so the parameter stays in
 * world units and hits on different pieces compare directly.
 */
export function raySilhouette(ray, actor) {
  const shape = pickShape(actor.asset);
  if (!shape.bands.length) return Infinity;
  _inv.copy(actor.object.matrixWorld).invert();
  _o.copy(ray.origin).applyMatrix4(_inv);
  _e.copy(ray.origin).add(ray.direction).applyMatrix4(_inv);
  // the body bone's motion since rest (actor frame): bands above the pedestal ride on it
  const body = OPTS.track && shape.bodyRestInv && actor.bones?.body;
  if (body) {
    _d.multiplyMatrices(_inv, body.matrixWorld).multiply(shape.bodyRestInv).invert();
    _ob.copy(_o).applyMatrix4(_d);
    _eb.copy(_e).applyMatrix4(_d).sub(_ob);
  }
  _e.sub(_o);
  let best = Infinity;
  for (const B of shape.bands) {
    const t = body && B.body
      ? hitBand(B, _ob.x, _ob.y, _ob.z, _eb.x, _eb.y, _eb.z)
      : hitBand(B, _o.x, _o.y, _o.z, _e.x, _e.y, _e.z);
    if (t < best) best = t;
  }
  return best;
}
