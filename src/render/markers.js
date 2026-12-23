// Board overlays, all instanced and built from code (the hint arrow lives in hint.js):
//  - legal-move "relish dollops" (quiet moves) with soft contact shadows
//  - "bite-mark" rings (captures): an open ring with big bites out of it (distinct by shape from the dollop)
//  - the selection frame: a glossy cream-and-mustard rim round the selected block
//  - the check burst: a spiky ketchup starburst round the king in check, throbbing at about 1.1 Hz
//  - blob shadows under pieces
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// relish: warm yellow-green, darker at the foot, diced pickle chunks and a few dark seeds
const RELISH_FOOT = new THREE.Color('#2E4E10');
const RELISH_LOW = new THREE.Color('#4B6E18');
const RELISH_TOP = new THREE.Color('#7C9A2C');
const RELISH_CHUNK = new THREE.Color('#C9D46E');
const PICKLE_SKIN = new THREE.Color('#2F5A12');
const RELISH_SEED = new THREE.Color('#2C440C');
// bite ring: toasted bun crust sides, a ketchup-red crown, cream piping on the edges
const CRUST_DARK = new THREE.Color('#5A2A0E');
const CRUST = new THREE.Color('#B4682A');
const KETCHUP = new THREE.Color('#C8261A');
const PIPING = new THREE.Color('#FFF3D8');
// selection frame: mustard sides, bright cream crown
const FRAME_SIDE = new THREE.Color('#C9781A');
const FRAME_TOP = new THREE.Color('#FFF6DE');
// check burst: deep crimson underside, hot ketchup top, white piping
const ALARM_DARK = new THREE.Color('#6E0A08');
const ALARM = new THREE.Color('#FF4630');
const ALARM_EDGE = new THREE.Color('#FFFFFF');
const ALARM_BACK = new THREE.Color('#FFEAA6');
const ALARM_BACK_SIDE = new THREE.Color('#D9921E');
// hover: four small cream corner brackets ("aim here"), caramel underside
const AIM_TOP = new THREE.Color('#FFF6E0');
const AIM_SIDE = new THREE.Color('#B8661E');
// last move: a thin caramel line with a pale toffee crown (reads darker on yellow, lighter on red)
const LAST_SIDE = new THREE.Color('#8A4114');
const LAST_TOP = new THREE.Color('#FFF1D2');

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 74.7 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
const TAU = Math.PI * 2;

function colorize(geo, colorFn) {
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    colorFn(pos.getX(i), pos.getY(i), pos.getZ(i), c, i);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

const flat = (g) => (g.index ? g.toNonIndexed() : g);

/**
 * A rounded band swept round a closed path. path(i) -> [ix, iz, ox, oz] gives the inner and outer edge
 * points of station i (0..N, last = first). The cross-section is a squircle of height H, so edges are
 * soft and glossy. color(c, yN, edge, i) paints it: yN = height / H, edge = 0 mid-band .. 1 at the rims.
 */
function sweepBand(N, path, H, color, { M = 16 } = {}) {
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  const sp = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
  for (let i = 0; i <= N; i++) {
    const [ix, iz, ox, oz] = path(i % N);
    const mx = (ix + ox) / 2, mz = (iz + oz) / 2, hx = (ox - ix) / 2, hz = (oz - iz) / 2;
    for (let j = 0; j <= M; j++) {
      const phi = Math.PI + 0.55 - (j / M) * (Math.PI + 1.1); // inner foot -> crown -> outer foot
      const cx = Math.cos(phi), sy = Math.sin(phi);
      const k = sp(cx, 0.55);
      const y = H / 2 + (H / 2) * sp(sy, 0.55);
      pos.push(mx + hx * k, Math.max(0, y), mz + hz * k);
      color(c, Math.max(0, y) / H, Math.abs(cx), i, cx);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const k0 = i * (M + 1) + j, k1 = k0 + M + 1;
    idx.push(k0, k1, k0 + 1, k1, k1 + 1, k0 + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * A dollop of relish: a soft, slightly lopsided wet mound (about 0.38 across) with diced pickle chunks
 * standing proud of the surface and a few dark seeds. Glossy, so the top picks up a crisp highlight.
 */
function dollopGeometry() {
  // a soft dome with a broad, slightly flattened top (no pinched peak)
  const P = [
    [0.19, 0.0], [0.193, 0.008], [0.189, 0.02], [0.18, 0.034], [0.166, 0.05], [0.146, 0.068],
    [0.12, 0.084], [0.092, 0.096], [0.064, 0.104], [0.036, 0.108], [0.012, 0.11], [0.0005, 0.11],
  ];
  const blob = new THREE.LatheGeometry(P.map(([r, y]) => new THREE.Vector2(r, y)), 44);
  const p = blob.attributes.position;
  const chunk = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = Math.hypot(x, z);
    const a = r < 1e-6 ? 0 : Math.atan2(z, x);
    // irregular, lopsided mound: low-frequency lumps (seam-safe in angle), two soft summits
    const lump = 1 + 0.07 * Math.sin(a * 3 + 0.6) * smooth(0.0, 0.05, y) + 0.045 * Math.sin(a * 5 - 1.1 + y * 30) * smooth(0.02, 0.08, y);
    const hgt = 1.12 + 0.14 * Math.sin(a * 2 + 0.3) * smooth(0.03, 0.1, y) + 0.08 * Math.cos(r * 40) * smooth(0.06, 0.11, y);
    x *= lump; z *= lump; y *= hgt;
    // wet ripples: tiny ridges that break up the highlight
    const ripple = 0.0055 * Math.sin(x * 90 + z * 40) * Math.sin(z * 80 - x * 30) * smooth(0.02, 0.06, y);
    const n = r < 1e-6 ? 0 : 1 / r;
    x += x * n * ripple; z += z * n * ripple; y += ripple * 0.6;
    const cell = hash3(Math.floor(x * 30 + 50), Math.floor(y * 30 + 50), Math.floor(z * 30 + 50));
    chunk[i] = y > 0.025 && cell > 0.82 ? 1 : cell < 0.06 && y > 0.02 ? -1 : 0;
    p.setXYZ(i, x, y, z);
  }
  blob.computeVertexNormals();
  colorize(blob, (x, y, z, c, i) => {
    const t = smooth(0.0, 0.12, y);
    c.copy(RELISH_FOOT).lerp(RELISH_LOW, smooth(0.0, 0.03, y)).lerp(RELISH_TOP, t);
    if (chunk[i] > 0) c.lerp(RELISH_CHUNK, 0.45);
    else if (chunk[i] < 0) c.lerp(RELISH_SEED, 0.5);
  });
  // diced pickle cubes sitting in the relish (small rounded-ish boxes, pale and dark)
  const parts = [flat(blob)];
  const cubes = [[0.06, 0.03, 0.0], [-0.06, 0.07, 0.7], [-0.02, -0.09, 1.3], [0.11, -0.05, 2.1], [-0.11, -0.03, 2.9], [0.03, 0.12, 3.7]];
  cubes.forEach(([cx, cz, rot], k) => {
    const sz = 0.036 + 0.006 * ((k * 37) % 3) / 2;
    const g = new THREE.BoxGeometry(sz, sz * 0.85, sz);
    g.rotateY(rot);
    g.rotateX(0.3 + rot * 0.4);
    // sit it on the mound surface (approximate the dome height at radius)
    const rr = Math.hypot(cx, cz);
    const h = 0.123 * Math.max(0, Math.cos(Math.min(1, rr / 0.19) * Math.PI / 2)) ** 0.8;
    g.translate(cx, h + sz * 0.2, cz);
    // dice: dark pickle skin on most, pale flesh on two; the top faces catch a little more light
    const base = k % 3 === 1 ? RELISH_CHUNK : PICKLE_SKIN;
    colorize(g, (x, y, z, c) => c.copy(base).multiplyScalar(y > h + sz * 0.45 ? 1.25 : 1));
    parts.push(flat(g));
  });
  const cap = new THREE.CircleGeometry(0.19, 44);
  cap.rotateX(Math.PI / 2);
  colorize(cap, (x, y, z, c) => c.copy(RELISH_FOOT));
  parts.push(flat(cap));
  for (const g of parts) for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
  const merged = mergeGeometries(parts);
  merged.translate(0, 0.004, 0);
  merged.computeBoundingSphere();
  return merged;
}

/** Signed angular distance helper: |a - b| wrapped to [0, PI]. */
const angDist = (a, b) => Math.abs(((a - b + Math.PI) % TAU + TAU) % TAU - Math.PI);

/**
 * The bite ring round a capturable piece: a chunky crust band with a ketchup crown and cream piping,
 * with three big scalloped bites taken out of it (each nearly through the band) so it reads as
 * "bitten" from the seat.
 */
function biteRingGeometry() {
  const R = 0.47, r = 0.33, H = 0.064, N = 192;
  const bites = [0.4, 0.4 + TAU / 3, 0.4 + (2 * TAU) / 3];
  const W = 0.5;
  const outerAt = (a) => {
    let rr = R;
    for (const b of bites) {
      const d = angDist(a, b);
      if (d < W) {
        const u = d / W;
        const scoop = Math.sqrt(Math.max(0, 1 - u * u));
        const teeth = 0.2 * Math.abs(Math.sin(u * Math.PI * 3)) * smooth(1, 0.6, u); // tooth scallops along the bite
        rr = Math.min(rr, R - 0.112 * Math.pow(scoop, 0.7) * (1 - teeth));
      }
    }
    return rr;
  };
  return sweepBand(N, (i) => {
    const a = (i / N) * TAU, ca = Math.cos(a), sa = Math.sin(a), ro = outerAt(a);
    return [ca * r, sa * r, ca * ro, sa * ro];
  }, H, (c, yN, edge) => {
    c.copy(CRUST_DARK).lerp(CRUST, smooth(0.05, 0.6, yN)).lerp(KETCHUP, smooth(0.72, 0.9, yN));
    c.lerp(PIPING, smooth(0.62, 0.86, edge) * smooth(0.55, 0.85, yN));
  });
}

/** Rounded-square path helper: station i of N on a square of half-size h with corner radius rc. */
function roundSquare(N, h, rc) {
  const per = 4 * (2 * (h - rc)) + TAU * rc;
  return (i, off) => {
    let s = (i / N) * per;
    const side = 2 * (h - rc), arc = (Math.PI / 2) * rc;
    for (let k = 0; k < 4; k++) {
      const a0 = (k * Math.PI) / 2; // outward normal of side k: +x, +z, -x, -z
      const nx = Math.cos(a0), nz = Math.sin(a0);
      const tx = -nz, tz = nx; // along the side (CCW)
      if (s <= side) {
        const u = s - side / 2;
        return [nx * (h + off) + tx * u, nz * (h + off) + tz * u];
      }
      s -= side;
      if (s <= arc) {
        const a = a0 + s / rc;
        const cx = nx * (h - rc) + tx * (h - rc), cz = nz * (h - rc) + tz * (h - rc);
        return [cx + Math.cos(a) * (rc + off), cz + Math.sin(a) * (rc + off)];
      }
      s -= arc;
    }
    return [h + off - rc, -(h - rc)];
  };
}

/** The selection frame: a glossy cream-crowned mustard rim that sits on the top edge of the block. */
function frameGeometry() {
  const N = 160, rs = roundSquare(N, 0.44, 0.1);
  return sweepBand(N, (i) => { const a = rs(i, -0.075), b = rs(i, 0); return [a[0], a[1], b[0], b[1]]; }, 0.04, (c, yN, edge) => {
    c.copy(FRAME_SIDE).multiplyScalar(0.75 + 0.25 * smooth(0.0, 0.5, yN)).lerp(FRAME_TOP, smooth(0.55, 0.92, yN) * (1 - 0.35 * smooth(0.7, 1, edge)));
  });
}

/** Thin caramel inset line for the last move's from/to squares (thinner and dimmer than the selection frame). */
function lastMoveGeometry() {
  const N = 160, rs = roundSquare(N, 0.4, 0.09);
  return sweepBand(N, (i) => { const a = rs(i, -0.05), b = rs(i, 0); return [a[0], a[1], b[0], b[1]]; }, 0.024, (c, yN, edge, i, cx) => {
    // inner half cream (reads on red), outer half dark caramel (reads on yellow), a soft blend at the crown
    c.copy(LAST_SIDE).lerp(LAST_TOP, smooth(0.15, -0.25, cx) * smooth(0.2, 0.7, yN));
  }, { M: 12 });
}

/** Hover: four small rounded corner brackets just inside the block corners (not a closed frame). */
function aimGeometry() {
  const parts = [];
  const C = 0.385, L = 0.12, rad = 0.014;
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    for (const along of ['x', 'z']) {
      const g = new THREE.CapsuleGeometry(rad, L, 4, 8);
      g.rotateZ(Math.PI / 2); // along x
      if (along === 'z') g.rotateY(Math.PI / 2);
      g.scale(1, 0.7, 1);
      const ox = along === 'x' ? sx * (C - L / 2) : sx * C;
      const oz = along === 'z' ? sz * (C - L / 2) : sz * C;
      g.translate(ox, rad * 0.7, oz);
      colorize(g, (x, y, z, c) => c.copy(AIM_SIDE).lerp(AIM_TOP, smooth(rad * 0.3, rad * 1.2, y)));
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
      parts.push(flat(g));
    }
  }
  const m = mergeGeometries(parts);
  m.computeBoundingSphere();
  return m;
}

/**
 * The check burst: a glossy ketchup starburst (12 points, white piping) over a wider, lower mustard-cream
 * burst whose points sit between the red ones, so it pops on red squares as well as yellow, and the points
 * reach the block edges past the king's base.
 */
function burstGeometry() {
  const N = 240, SP = 12;
  const star = (r0, base, amp, phase) => (a) => {
    const u = ((a / TAU) * SP + phase) % 1;
    const tri = 1 - Math.abs(u - 0.5) * 2;
    return base + amp * Math.pow(tri, 1.5);
  };
  const red = star(0.31, 0.44, 0.15, 0);
  const back = star(0.3, 0.5, 0.15, 0.5);
  const front = sweepBand(N, (i) => {
    const a = (i / N) * TAU, ca = Math.cos(a), sa = Math.sin(a), ro = red(a);
    return [ca * 0.31, sa * 0.31, ca * ro, sa * ro];
  }, 0.075, (c, yN, edge, i, cx) => {
    c.copy(ALARM_DARK).lerp(ALARM, smooth(0.1, 0.75, yN));
    c.lerp(ALARM_EDGE, cx > 0 ? smooth(0.45, 0.8, edge) * smooth(0.4, 0.8, yN) : 0);
  }, { M: 14 });
  const rear = sweepBand(N, (i) => {
    const a = (i / N) * TAU, ca = Math.cos(a), sa = Math.sin(a), ro = back(a);
    return [ca * 0.3, sa * 0.3, ca * ro, sa * ro];
  }, 0.04, (c, yN) => {
    c.copy(ALARM_BACK_SIDE).lerp(ALARM_BACK, smooth(0.3, 0.9, yN));
  }, { M: 10 });
  const g = mergeGeometries([front, rear]);
  g.computeBoundingSphere();
  return g;
}

// One shared soft-shadow material (blob shadows under pieces + contact shadows under the dollops),
// so both share one shader program and one texture.
let blobMat = null;
function blobShadowMaterial() {
  if (blobMat) return blobMat;
  const size = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  // alphaMap reads the green channel: bright center, black edge
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  grd.addColorStop(0, 'rgb(150,150,150)');
  grd.addColorStop(0.45, 'rgb(88,88,88)');
  grd.addColorStop(1, 'rgb(0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  blobMat = new THREE.MeshBasicMaterial({ color: '#2a1408', alphaMap: tex, transparent: true, depthWrite: false, opacity: 0.55, toneMapped: false });
  return blobMat;
}

// Contact shadow under each piece: the blob spans 1.35x the base radius (the base edge
// sits at 0.74), so the dark part is the ring just outside the base: ~40% darkening at the edge, gone by
// 1.35x (the shadow map does the cast shadow). Same material type as blobShadowMaterial: no new program.
let contactMat = null;
function contactShadowMaterial() {
  if (contactMat) return contactMat;
  const size = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  grd.addColorStop(0, 'rgb(200,200,200)');
  grd.addColorStop(0.7, 'rgb(190,190,190)');
  grd.addColorStop(0.76, 'rgb(160,160,160)');
  grd.addColorStop(0.86, 'rgb(70,70,70)');
  grd.addColorStop(0.95, 'rgb(14,14,14)');
  grd.addColorStop(1, 'rgb(0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  contactMat = new THREE.MeshBasicMaterial({ color: '#341807', alphaMap: tex, transparent: true, depthWrite: false, opacity: 0.62, toneMapped: false });
  return contactMat;
}

function blobGeometry() {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

// Reduced motion: World passes its setting to update(dt, reduced); fall back to the OS setting.
const reducedQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

export function createMarkers(scene, { capacity = 32 } = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0 });
  const dollops = new THREE.InstancedMesh(dollopGeometry(), mat, capacity);
  const rings = new THREE.InstancedMesh(biteRingGeometry(), mat, capacity);
  const frame = new THREE.InstancedMesh(frameGeometry(), mat, 1); // the selected block
  const aim = new THREE.InstancedMesh(aimGeometry(), mat, 1); // the hovered block: corner brackets
  const burst = new THREE.InstancedMesh(burstGeometry(), mat, 1);
  const lines = new THREE.InstancedMesh(lastMoveGeometry(), mat, 2);
  for (const m of [dollops, rings, frame, aim, burst, lines]) {
    m.count = 0;
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = true;
    m.renderOrder = 1;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(m);
  }
  dollops.name = 'markers_dollops';
  rings.name = 'markers_rings';
  frame.name = 'markers_selected';
  burst.name = 'markers_check';
  lines.name = 'markers_lastmove';
  aim.name = 'markers_hover';
  frame.visible = aim.visible = burst.visible = lines.visible = false;
  // soft contact shadows under the dollops (same material + program as the piece blob shadows)
  const shadows = new THREE.InstancedMesh(blobGeometry(), blobShadowMaterial(), capacity);
  shadows.name = 'markers_shadows';
  shadows.count = 0;
  shadows.frustumCulled = false;
  shadows.renderOrder = 0;
  shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(shadows);
  const items = []; // {sq, x, y, z, capture, t0, rot}
  let hover = null;
  let time = 0;
  const sel = { on: false, x: 0, y: 0, z: 0, t0: 0 };
  const chk = { on: false, x: 0, y: 0, z: 0, t0: 0 };
  const hov = { on: false, x: 0, y: 0, z: 0, t0: 0 };
  const last = [{ on: false, x: 0, y: 0, z: 0, t0: 0 }, { on: false, x: 0, y: 0, z: 0, t0: 0 }];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const q0 = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const pop = (u) => (u <= 0 ? 0.001 : u >= 1 ? 1 : 1 + 2.4 * Math.pow(u - 1, 3) + 1.4 * Math.pow(u - 1, 2));
  const place = (slot, pos) => {
    if (!pos) { slot.on = false; return; }
    if (!slot.on || slot.x !== pos.x || slot.z !== pos.z) slot.t0 = time;
    slot.on = true; slot.x = pos.x; slot.y = pos.y; slot.z = pos.z;
  };

  return {
    /** targets: [{sq, x, y, z, capture}] ; origin: {x, z} for the pop-in stagger */
    show(targets, origin = null) {
      items.length = 0;
      for (const tg of targets) {
        const d = origin ? Math.hypot(tg.x - origin.x, tg.z - origin.z) : 0;
        items.push({ ...tg, t0: time + d * 0.025, rot: (tg.x * 7.1 + tg.z * 3.3) % TAU });
      }
    },
    clear() {
      items.length = 0;
      hover = null;
    },
    setHover(sq) {
      hover = sq;
    },
    /** Selected block's top-centre ({x, y, z}) or null. */
    setSelected(pos) { place(sel, pos); },
    /** The checked king's block top-centre ({x, y, z}) or null. */
    setCheck(pos) { place(chk, pos); },
    /** The hovered block (a piece or a legal target) or null: gets four small corner brackets. */
    setHoverSquare(pos) { place(hov, pos); },
    /** The last move's from / to blocks (each {x, y, z} or null): thin caramel inset lines. */
    setLastMove(a, b) { place(last[0], a); place(last[1], b); },
    get count() {
      return items.length;
    },
    update(dt, reduced = reducedQuery ? reducedQuery.matches : false) {
      time += dt;
      let nd = 0;
      let nr = 0;
      for (const it of items) {
        const u = Math.max(0, Math.min(1, (time - it.t0) / 0.24));
        let k = reduced ? 1 : pop(u);
        const isHov = it.sq === hover;
        // hovered target: bigger, and (motion allowed) a soft little hop at about 1.6 Hz
        const hop = isHov && !reduced ? Math.max(0, Math.sin(time * TAU * 1.6)) : 0;
        if (isHov) k *= 1.26;
        p.set(it.x, it.y + 0.002 + (it.capture ? 0 : hop * 0.035), it.z);
        if (it.capture) {
          q.setFromAxisAngle(up, it.rot + (reduced ? 0 : time * 0.5));
          s.setScalar(Math.max(0.001, k));
          m4.compose(p, q, s);
          rings.setMatrixAt(nr++, m4);
        } else {
          q.setFromAxisAngle(up, it.rot);
          const bob = reduced ? 1 : 1 + Math.sin(time * 2.6 + it.rot) * 0.035 + (isHov ? 0.12 * hop - 0.06 : 0);
          s.set(k, k * bob, k);
          m4.compose(p, q, s);
          dollops.setMatrixAt(nd, m4);
          const ks = Math.max(0.001, k) * 0.84;
          s.set(ks, 1, ks);
          p.y = it.y + 0.006;
          m4.compose(p, q0, s);
          shadows.setMatrixAt(nd++, m4);
        }
      }
      dollops.count = nd;
      shadows.count = nd;
      rings.count = nr;
      dollops.instanceMatrix.needsUpdate = true;
      shadows.instanceMatrix.needsUpdate = true;
      rings.instanceMatrix.needsUpdate = true;
      // selection frame (pops on, then holds still)
      let nf = 0;
      if (sel.on) {
        const k = reduced ? 1 : pop(Math.min(1, (time - sel.t0) / 0.2));
        p.set(sel.x, sel.y + 0.002, sel.z);
        s.set(k, 1, k);
        m4.compose(p, q0, s);
        frame.setMatrixAt(nf++, m4);
      }
      frame.count = nf;
      frame.visible = nf > 0;
      if (nf) frame.instanceMatrix.needsUpdate = true;
      // hover: corner brackets that pop in and breathe gently inward (scale only, 1.2 Hz)
      const showAim = hov.on && !(sel.on && hov.x === sel.x && hov.z === sel.z);
      aim.visible = showAim;
      aim.count = showAim ? 1 : 0;
      if (showAim) {
        let k = reduced ? 1 : pop(Math.min(1, (time - hov.t0) / 0.18));
        if (!reduced) k *= 1 - 0.035 * (0.5 - 0.5 * Math.cos((time - hov.t0) * TAU * 1.2));
        p.set(hov.x, hov.y + 0.001, hov.z);
        s.set(k, 1, k);
        m4.compose(p, q0, s);
        aim.setMatrixAt(0, m4);
        aim.instanceMatrix.needsUpdate = true;
      }
      // last-move lines
      let nl = 0;
      for (const L of last) {
        if (!L.on) continue;
        // a capture ring on this square already marks it; the square line under it read as a backing plate
        let ringed = false;
        for (const it of items) if (it.capture && it.x === L.x && it.z === L.z) { ringed = true; break; }
        if (ringed) continue;
        const k = reduced ? 1 : pop(Math.min(1, (time - L.t0) / 0.22));
        p.set(L.x, L.y + 0.001, L.z);
        s.set(k, 1, k);
        m4.compose(p, q0, s);
        lines.setMatrixAt(nl++, m4);
      }
      lines.count = nl;
      lines.visible = nl > 0;
      if (nl) lines.instanceMatrix.needsUpdate = true;
      // check burst: pops on, then throbs at 1.1 Hz (scale only, no flashing) with a slow turn
      burst.visible = chk.on;
      burst.count = chk.on ? 1 : 0;
      if (chk.on) {
        const age = time - chk.t0;
        let k = reduced ? 1.04 : pop(Math.min(1, age / 0.26));
        if (!reduced) k *= 1 + 0.09 * (0.5 - 0.5 * Math.cos(age * TAU * 1.1));
        q.setFromAxisAngle(up, reduced ? 0 : age * 0.35);
        p.set(chk.x, chk.y + 0.012, chk.z);
        s.set(k, 1 + (k - 1) * 2, k);
        m4.compose(p, q, s);
        burst.setMatrixAt(0, m4);
        burst.instanceMatrix.needsUpdate = true;
      }
    },
  };
}

/** Soft dark blobs under pieces (contact shadows). */
export function createBlobShadows(scene, { capacity = 72 } = {}) {
  const mesh = new THREE.InstancedMesh(blobGeometry(), contactShadowMaterial(), capacity);
  mesh.name = 'blob_shadows';
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;
  scene.add(mesh);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  return {
    mesh,
    /** entries: iterable of {x, z, groundY, radius, height (above ground), fade} */
    update(entries) {
      let n = 0;
      for (const e of entries) {
        if (n >= capacity) break;
        const lift = Math.max(0, e.height);
        const k = Math.max(0.35, 1 - lift * 0.45);
        s.set(e.radius * 2.7 * k, 1, e.radius * 2.7 * k);
        p.set(e.x, e.groundY + 0.004, e.z);
        m4.compose(p, q, s);
        mesh.setMatrixAt(n++, m4);
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
