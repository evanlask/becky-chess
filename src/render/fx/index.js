// FX layer: confetti, capture crumbs, sweat, condiment squirts, roller-grill smoke, hot-dog rain, Zzz.
// Integration notes: ./README.md.
//
// Budget: 2 shader programs (fx_particles ShaderMaterial; the raindogs' instanced piece material),
// ≤ 4 draws at peak (solid + soft particles, 2 raindog teams), 0 when idle, no per-frame allocations.
import * as THREE from 'three';
import { createAtlas, CELL, MAX_WORDS } from './atlas.js';
import { COPY } from '../../content/copy.js';
import { createParticleMeshes } from './particles.js';
import { createRaindogs } from './raindogs.js';

const N = 1280; // particle ring capacity (shared by both layers)
const TABLE_Y = -0.42;
const TAU = Math.PI * 2;
const SQ = Math.SQRT1_2;

// kinds
const K_CRUMB = 1, K_CONFETTI = 2, K_SPLAT = 3, K_STREAM = 4, K_SPARK = 5, K_POP = 6, K_SWEAT = 7;
const K_SMOKE = 8, K_Z = 9, K_CAP = 10, K_DROPLET = 11, K_RING = 12, K_GLOW = 13, K_HEART = 14;
// flags
const F_REST = 1, F_SPLATS = 2, F_FLAT = 4, F_BLOB = 8;
// layers
const SOLID = 0, SOFT = 1;
// modes
const M_BILL = 0, M_ORIENT = 1, M_STRETCH = 2, M_CHOC = 4;

const col = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const PAL = {
  mustard: col('#F2B705'), ketchup: col('#D63A2C'), relish: col('#7DBA3C'), bun: col('#E8B36A'),
  crumb: col('#C98A45'), cream: col('#FFF4DC'), sweat: col('#9FD8FF'), white: col('#FFFAF0'),
  poppy: col('#3A302C'), grey: col('#A39A90'), steam: col('#A9B6BF'), smoke: col('#FFF7EA'),
  lipstick: col('#E3244F'), gold: col('#FFD54A', 1.9), spark: col('#FFF3D0', 2.2), toast: col('#B9783C'), foil: col('#FFD54A', 1.3),
};
const TEAM_OF = { w: 'mustard', b: 'ketchup', mustard: 'mustard', ketchup: 'ketchup' };
const QUALITY = { lite: 0.5, regular: 1, footlong: 1.25 };

const backOut = (u, s) => (u >= 1 ? 1 : 1 + (s + 1) * (u - 1) ** 3 + s * (u - 1) ** 2);
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

/**
 * @param {{ world: import('../world.js').World, onEvent?: (name: string, info?: object) => void }} opts
 */
export function createFX({ world, onEvent = () => {} } = {}) {
  // ?nofx: the inert stub (used by tools/e2e/fx.mjs to measure the program delta A/B)
  if (__DEV__ && typeof location !== 'undefined' && new URLSearchParams(location.search).has('nofx')) return createNoopFX();
  const scene = world?.scene;
  const WORDS = COPY.pop.capture.slice(0, MAX_WORDS);
  const atlas = createAtlas({ words: WORDS });
  const layers = createParticleMeshes(atlas.texture, N);
  const L = [layers.solid, layers.soft];
  let frameDraws = 0;
  for (const l of [...L, layers.softDepth]) {
    l.mesh.onAfterRender = () => { frameDraws++; };
    scene?.add(l.mesh);
  }
  const rain = createRaindogs({ world, scene, onBounce: bounceEvent });

  // ------------------------------------------------------------------ particle pool (SoA ring)
  const px = new Float32Array(N), py = new Float32Array(N), pz = new Float32Array(N);
  const vx = new Float32Array(N), vy = new Float32Array(N), vz = new Float32Array(N);
  const age = new Float32Array(N), life = new Float32Array(N);
  const size = new Float32Array(N), asp = new Float32Array(N), rot = new Float32Array(N), rotV = new Float32Array(N);
  const qx = new Float32Array(N), qy = new Float32Array(N), qz = new Float32Array(N), qw = new Float32Array(N);
  const ax = new Float32Array(N), ay = new Float32Array(N), az = new Float32Array(N), rate = new Float32Array(N);
  const cr = new Float32Array(N), cg = new Float32Array(N), cb = new Float32Array(N), ca = new Float32Array(N);
  const cell = new Float32Array(N), mode = new Float32Array(N), span = new Float32Array(N);
  const grav = new Float32Array(N), drag = new Float32Array(N), ph = new Float32Array(N), sq = new Float32Array(N);
  const aux = new Float32Array(N), aux2 = new Float32Array(N);
  const kind = new Uint8Array(N), layer = new Uint8Array(N), bnc = new Uint8Array(N), flag = new Uint8Array(N);
  const owner = new Int16Array(N);
  let head = 0;
  let live = 0;

  // ------------------------------------------------------------------ state
  let qMul = 1;
  let reduced = false;
  let clock = 0;
  let inited = false;
  let primeFrames = 0;
  let lastBounce = -1;
  let lastDraws = 0;
  let lastMs = 0;
  let peakMs = 0;
  let smokeLive = 0;
  const camRight = new THREE.Vector3(1, 0, 0);
  const camPos = new THREE.Vector3();
  const _v = new THREE.Vector3();
  const _v2 = new THREE.Vector3();
  const smokeOrigin = new THREE.Vector3(-3.8, -0.45, 10.6);
  let hasSmokeOrigin = false;

  const n = (base) => Math.max(1, Math.round(base * qMul * (reduced ? 0.4 : 1)));
  const ms = () => (reduced ? 0.6 : 1);

  function ground(x, z) {
    const b = world?.board;
    if (b && x > -4 && x < 4 && z > -4 && z < 4) {
      const f = Math.floor(x + 4);
      const r = Math.floor(4 - z);
      return b.squareTopY[r * 8 + f];
    }
    if (x > -8 && x < 8 && z > -7 && z < 7) {
      if (Math.abs(Math.abs(x) - 5.3) < 0.71 && Math.abs(z) < 4.15) return TABLE_Y + 0.03;
      return TABLE_Y;
    }
    return -30;
  }

  function alloc(k, lay) {
    const i = head;
    head = (head + 1) % N;
    if (kind[i] === 0) live++;
    kind[i] = k; layer[i] = lay;
    age[i] = 0; life[i] = 1; size[i] = 0.1; asp[i] = 1; rot[i] = 0; rotV[i] = 0;
    qx[i] = 0; qy[i] = 0; qz[i] = 0; qw[i] = 1;
    vx[i] = 0; vy[i] = 0; vz[i] = 0;
    cr[i] = 1; cg[i] = 1; cb[i] = 1; ca[i] = 1;
    cell[i] = 0; mode[i] = M_BILL; span[i] = 1;
    grav[i] = 0; drag[i] = 0; ph[i] = Math.random() * TAU; sq[i] = 0; aux[i] = 0; aux2[i] = 0;
    bnc[i] = 0; flag[i] = 0; owner[i] = -1; rate[i] = 0; ax[i] = 0; ay[i] = 1; az[i] = 0;
    return i;
  }

  function kill(i) {
    if (kind[i] !== 0) { kind[i] = 0; live--; }
  }

  function setPos(i, x, y, z) { px[i] = x; py[i] = y; pz[i] = z; }
  function setVel(i, x, y, z) { vx[i] = x; vy[i] = y; vz[i] = z; }
  function setCol(i, c, vary = 0, a = 1) {
    const k = vary ? 1 + (Math.random() * 2 - 1) * vary : 1;
    cr[i] = c.r * k; cg[i] = c.g * k; cb[i] = c.b * k; ca[i] = a;
  }
  function setFlat(i, yaw) {
    const s = Math.sin(yaw * 0.5), c = Math.cos(yaw * 0.5);
    qx[i] = -c * SQ; qy[i] = s * SQ; qz[i] = s * SQ; qw[i] = c * SQ;
  }
  function randomQuat(i) {
    // uniform random rotation (Shoemake)
    const u1 = Math.random(), u2 = Math.random() * TAU, u3 = Math.random() * TAU;
    const a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
    qx[i] = a * Math.sin(u2); qy[i] = a * Math.cos(u2); qz[i] = b * Math.sin(u3); qw[i] = b * Math.cos(u3);
  }
  function randomAxis(i) {
    const z = Math.random() * 2 - 1, t = Math.random() * TAU, r = Math.sqrt(1 - z * z);
    ax[i] = r * Math.cos(t); ay[i] = r * Math.sin(t); az[i] = z;
  }

  // ------------------------------------------------------------------ spawners (allocation-free)
  function crumb(x, y, z, speed, c, cellIdx, sz) {
    const i = alloc(K_CRUMB, SOLID);
    const a = Math.random() * TAU;
    const h = rand(0.35, 1) * speed * ms();
    setPos(i, x, y, z);
    setVel(i, Math.cos(a) * h, rand(2.2, 4.4) * ms(), Math.sin(a) * h);
    size[i] = sz; asp[i] = rand(0.85, 1.1);
    grav[i] = 13; drag[i] = 0.4;
    rot[i] = Math.random() * TAU; rotV[i] = rand(-9, 9) * ms();
    cell[i] = cellIdx;
    setCol(i, c, 0.12);
    life[i] = rand(1.0, 1.4);
    return i;
  }

  function splat(x, z, sz, c, lifeS, cellIdx = CELL.SPLAT_A + ((Math.random() * 2) | 0)) {
    const i = alloc(K_SPLAT, SOFT);
    const g = ground(x, z);
    setPos(i, x, g + 0.006 + (i & 7) * 0.0007, z);
    setFlat(i, Math.random() * TAU);
    mode[i] = M_ORIENT;
    cell[i] = Math.random() < 0.33 ? CELL.SPLAT_C : cellIdx;
    size[i] = sz; aux[i] = sz;
    setCol(i, c, 0.04);
    life[i] = lifeS;
    return i;
  }

  function droplet(x, y, z, vxx, vyy, vzz, sz, c, splats, splatSize = 0.3) {
    const i = alloc(K_DROPLET, SOLID);
    setPos(i, x, y, z);
    setVel(i, vxx, vyy, vzz);
    size[i] = sz; asp[i] = 1;
    grav[i] = 10; drag[i] = 0.6;
    mode[i] = M_STRETCH; cell[i] = CELL.BLOB; aux2[i] = 0.07;
    aux[i] = splatSize;
    if (splats) flag[i] |= F_SPLATS;
    setCol(i, c, 0.06);
    life[i] = 3;
    return i;
  }

  function spark(x, y, z, speed, c, sz, lifeS = 0.7, up = 1.5) {
    const i = alloc(K_SPARK, SOFT);
    randomAxis(i);
    const s = rand(0.4, 1) * speed * ms();
    setPos(i, x, y, z);
    setVel(i, ax[i] * s, ay[i] * s + up * ms(), az[i] * s);
    size[i] = sz * rand(0.7, 1.2);
    grav[i] = 2.5; drag[i] = 3.2;
    rot[i] = Math.random() * TAU; rotV[i] = rand(-3, 3);
    cell[i] = CELL.STAR;
    setCol(i, c);
    life[i] = lifeS * rand(0.75, 1.15);
    return i;
  }

  const CONF_CELLS = [CELL.CONF_RECT, CELL.CONF_RECT, CELL.CONF_RECT, CELL.CONF_RECT, CELL.CONF_SQUIGGLE, CELL.CONF_SQUIGGLE, CELL.CONF_DOG, CELL.CONF_DOT];
  function confetti(x, y, z, vxx, vyy, vzz, c, scale = 1) {
    const i = alloc(K_CONFETTI, SOLID);
    setPos(i, x, y, z);
    const m = ms();
    setVel(i, vxx * m, vyy * m, vzz * m);
    const cl = pick(CONF_CELLS);
    cell[i] = cl;
    mode[i] = M_ORIENT;
    let ribbon = false;
    if (cl === CELL.CONF_RECT) {
      // a third of the paper strips are long curling-ribbon streamers
      ribbon = scale < 1.3 && Math.random() < 0.34;
      if (ribbon) { size[i] = rand(0.13, 0.16) * scale; asp[i] = rand(3.6, 4.6); }
      else { size[i] = rand(0.22, 0.28) * scale; asp[i] = rand(0.5, 0.68); }
    } else if (cl === CELL.CONF_SQUIGGLE) { size[i] = rand(0.36, 0.44) * scale; asp[i] = 0.62; }
    else if (cl === CELL.CONF_DOG) { size[i] = rand(0.36, 0.42) * scale; asp[i] = 1; }
    else { size[i] = rand(0.15, 0.19) * scale; asp[i] = 1; }
    randomQuat(i);
    randomAxis(i);
    rate[i] = rand(5, 11) * (reduced ? 0.4 : 1) * (ribbon ? 0.6 : 1);
    grav[i] = 5.5; drag[i] = rand(2.2, 2.9) * (ribbon ? 1.15 : 1);
    aux[i] = Math.random() * TAU; // landing yaw
    aux2[i] = rand(0.35, 0.8); // flutter amplitude
    setCol(i, c, 0.06);
    life[i] = 9;
    return i;
  }

  function pop(x, y, z, cellIdx, w, h, c, lifeS, choc, sp = 1) {
    const i = alloc(K_POP, SOFT);
    setPos(i, x, y, z);
    vy[i] = 0.35 * ms();
    cell[i] = cellIdx; span[i] = sp;
    mode[i] = choc ? M_BILL + M_CHOC : M_BILL;
    size[i] = w; asp[i] = h / w;
    aux[i] = rand(-0.12, 0.12); // base tilt
    setCol(i, c);
    life[i] = lifeS;
    return i;
  }

  function ringFx(x, y, z, sz, c, a, lifeS, flat) {
    const i = alloc(K_RING, SOFT);
    setPos(i, x, y, z);
    cell[i] = CELL.RING;
    size[i] = sz;
    if (flat) { mode[i] = M_ORIENT; setFlat(i, 0); }
    setCol(i, c, 0, a);
    aux2[i] = a;
    life[i] = lifeS;
    return i;
  }

  function glow(x, y, z, sz, c, a, lifeS) {
    const i = alloc(K_GLOW, SOFT);
    setPos(i, x, y, z);
    cell[i] = CELL.GLOW;
    size[i] = sz;
    setCol(i, c, 0, a);
    aux2[i] = a;
    life[i] = lifeS;
    return i;
  }

  function puff(x, y, z, sz, c, a, lifeS, rise, own = -1) {
    const i = alloc(K_SMOKE, SOFT);
    setPos(i, x, y, z);
    vy[i] = rise * ms();
    cell[i] = Math.random() < 0.5 ? CELL.PUFF : CELL.PUFF_B;
    size[i] = sz;
    rot[i] = Math.random() * TAU; rotV[i] = rand(-0.4, 0.4);
    setCol(i, c, 0.03, a);
    aux2[i] = a;
    life[i] = lifeS;
    owner[i] = own;
    return i;
  }

  // ------------------------------------------------------------------ streams (squirt)
  // Both bottles squirt the same way (only the colour differs): every bead leaves the nozzle with the same
  // velocity under one constant gravity, so the whole rope lies on one true parabola from the nozzle up to a
  // clear apex and down onto the target square, where it builds one glossy puddle.
  const S = 6;
  const sOn = new Uint8Array(S), sTeam = new Uint8Array(S);
  const sX = new Float32Array(S), sY = new Float32Array(S), sZ = new Float32Array(S);
  const tX = new Float32Array(S), tY = new Float32Array(S), tZ = new Float32Array(S);
  const sVx = new Float32Array(S), sVy = new Float32Array(S), sVz = new Float32Array(S);
  const sT = new Float32Array(S), sDur = new Float32Array(S), sAge = new Float32Array(S), sAcc = new Float32Array(S);
  const sEmit = new Int16Array(S), sTotal = new Int16Array(S), sLanded = new Int16Array(S), sSplat = new Int16Array(S);
  const sShadow = new Int16Array(S);
  const sResolve = new Array(S).fill(null);
  // one gravity for every stream: a squirt from either bottle to any square flies about 0.9 to 1.35 s
  const STREAM_G = 45;

  function finishStream(s) {
    sOn[s] = 0;
    const r = sResolve[s];
    sResolve[s] = null;
    if (r) r();
  }

  // ---- pieces on the board (top heights), refreshed once per squirt so arcs can clear them
  const PC = 40;
  const pcX = new Float32Array(PC), pcZ = new Float32Array(PC), pcTop = new Float32Array(PC);
  let pcN = 0;
  function collectPieces() {
    pcN = 0;
    if (!world?.allActors) return;
    for (const a of world.allActors()) {
      if (pcN >= PC || !a.object?.visible || !a.socketWorld) continue;
      const p = a.object.position;
      if (Math.abs(p.x) > 4.6 || Math.abs(p.z) > 4.6) continue;
      a.socketWorld('top', _p3);
      pcX[pcN] = p.x; pcZ[pcN] = p.z; pcTop[pcN] = Math.max(_p3.y, p.y + 0.4) + 0.38; // the top socket sits below crowns/hats; keep a clear gap
      pcN++;
    }
  }
  function nearPiece(x, z, r) {
    for (let k = 0; k < pcN; k++) if ((pcX[k] - x) ** 2 + (pcZ[k] - z) ** 2 < r * r) return true;
    return false;
  }
  /** Moves a landing point off any piece: the nearest spot on a few rings around it with room to land
   *  (a wide gap first, so the stream can come down without grazing a neighbour; then a narrower one). */
  function freeTarget(v) {
    if (!nearPiece(v.x, v.z, 0.8)) return;
    const a0 = Math.random() * TAU;
    for (let pass = 0; pass < 2; pass++) {
      const room = pass ? 0.55 : 0.8;
      for (let ring = 1; ring <= 6; ring++) {
        const r = 0.42 * ring;
        for (let k = 0; k < 10; k++) {
          const a = a0 + (k / 10) * TAU;
          const x = v.x + Math.cos(a) * r, z = v.z + Math.sin(a) * r;
          if (Math.abs(x) > 3.7 || Math.abs(z) > 3.7) continue;
          if (!nearPiece(x, z, room)) { v.x = x; v.z = z; return; }
        }
      }
    }
  }

  // ---- launch: the lowest elevation from 65 deg up (steep: up out of the nozzle, down almost from above) that clears every piece on the way; the speed is solved
  // so the parabola under STREAM_G lands exactly on the target. Writes the flight into stream s.
  const _p3 = new THREE.Vector3();
  const ELEV = [65, 68, 71, 74, 77, 80];
  function aimStream(s, a, b) {
    const ddx = b.x - a.x, ddz = b.z - a.z;
    const d = Math.max(0.3, Math.hypot(ddx, ddz)), ux = ddx / d, uz = ddz / d;
    const h = a.y - b.y; // the drop from the nozzle to the target
    let pick = -1, bestHits = 1e9;
    for (let e = 0; e < ELEV.length; e++) {
      const tn = Math.tan(ELEV[e] * Math.PI / 180);
      const T = Math.sqrt(2 * Math.max(0.05, d * tn + h) / STREAM_G);
      const vh = d / T, vy = vh * tn;
      let hits = 0;
      for (let k = 1; k <= 32 && pcN; k++) {
        const tt = T * k / 32, x = a.x + ux * vh * tt, z = a.z + uz * vh * tt;
        // the last stretch comes down onto the (free) target square; everything before must clear the pieces
        if ((x - b.x) ** 2 + (z - b.z) ** 2 < 0.3 * 0.3) continue;
        const y = a.y + vy * tt - 0.5 * STREAM_G * tt * tt;
        for (let p = 0; p < pcN; p++) {
          if ((pcX[p] - x) ** 2 + (pcZ[p] - z) ** 2 < 0.52 * 0.52 && y < pcTop[p]) { hits++; break; }
        }
      }
      if (hits < bestHits) { bestHits = hits; pick = e; }
      if (!hits) break;
    }
    const tn = Math.tan(ELEV[pick] * Math.PI / 180);
    const T = Math.sqrt(2 * Math.max(0.05, d * tn + h) / STREAM_G);
    const vh = d / T;
    sVx[s] = ux * vh; sVz[s] = uz * vh; sVy[s] = vh * tn; sT[s] = T;
  }

  const squirtInfo = { team: 'mustard' };
  function squirtStart(team, to) {
    const tm = TEAM_OF[team] || 'mustard';
    let s = -1;
    for (let k = 0; k < S; k++) if (!sOn[k]) { s = k; break; }
    if (s < 0) { // all busy: recycle the oldest
      let best = 0;
      for (let k = 1; k < S; k++) if (sAge[k] > sAge[best]) best = k;
      s = best;
      finishStream(s);
    }
    const anchor = world?.kitchen?.squirtAnchor?.(tm);
    if (anchor) {
      anchor.getWorldPosition(_v);
      _v.y += 0.12;
    } else {
      _v.set(tm === 'mustard' ? -3 : 3, 6, tm === 'mustard' ? 4.4 : -4.4);
    }
    collectPieces();
    if (to) _v2.copy(to); else _v2.set(rand(-2.4, 2.4), 0, rand(-2.4, 2.4));
    freeTarget(_v2);
    _v2.y = ground(_v2.x, _v2.z);
    const ket = tm === 'ketchup';
    sOn[s] = 1; sTeam[s] = ket ? 1 : 0;
    sX[s] = _v.x; sY[s] = _v.y; sZ[s] = _v.z;
    tX[s] = _v2.x; tY[s] = _v2.y; tZ[s] = _v2.z;
    aimStream(s, _v, _v2);
    sShadow[s] = -1;
    sDur[s] = reduced ? 0.55 : 0.7;
    sAge[s] = 0; sAcc[s] = 0; sEmit[s] = 0; sLanded[s] = 0; sSplat[s] = -1;
    // enough beads that the rope stays continuous along the whole arc, even close to the camera
    sTotal[s] = reduced ? 26 : 84;
    // the squeeze: a cream pop and a few drops at the nozzle so the start reads even at the frame edge
    if (anchor) {
      ringFx(_v.x, _v.y + 0.1, _v.z, 0.9, PAL.cream, 0.8, 0.3, false);
      for (let k = 0, m = n(5); k < m; k++) {
        const a = Math.random() * TAU, sp = rand(0.6, 1.3);
        droplet(_v.x, _v.y + 0.05, _v.z, Math.cos(a) * sp, rand(2.2, 3.4), Math.sin(a) * sp, rand(0.09, 0.13), ket ? PAL.ketchup : PAL.mustard, false);
      }
    }
    squirtInfo.team = tm;
    onEvent('squirt:start', squirtInfo); // every stream, including the ones win() fires
    return new Promise((res) => { sResolve[s] = res; });
  }

  function updateStreams(dt) {
    for (let s = 0; s < S; s++) {
      if (!sOn[s]) continue;
      sAge[s] += dt;
      const c = sTeam[s] ? PAL.ketchup : PAL.mustard;
      if (sEmit[s] < sTotal[s]) {
        sAcc[s] += dt;
        const every = sDur[s] / sTotal[s];
        while (sAcc[s] >= every && sEmit[s] < sTotal[s]) {
          sAcc[s] -= every;
          const f = sEmit[s] / sTotal[s];
          // alpha-blended (soft) beads: overlapping edges blend into one rope instead of cutting seams
          const i = alloc(K_STREAM, SOFT);
          // every bead starts from the nozzle with the same velocity; a bead emitted part-way through this
          // frame is moved on along the parabola by the time it has already flown, so the rope stays smooth
          const t0 = sAcc[s], vy0 = sVy[s] - STREAM_G * t0;
          setPos(i, sX[s] + sVx[s] * t0, sY[s] + sVy[s] * t0 - 0.5 * STREAM_G * t0 * t0, sZ[s] + sVz[s] * t0);
          setVel(i, sVx[s], vy0, sVz[s]);
          grav[i] = STREAM_G;
          // a fat rounded leading blob, then a heavy rope with a slow necking wobble and a thin tail
          const head = f < 0.07 ? 1.45 - f * 4 : 1;
          const tail = f > 0.86 ? 1 - (f - 0.86) * 4.2 : 1;
          const sz = 0.62 * head * tail * (1 + 0.1 * Math.sin(f * TAU * 4.5));
          setCol(i, c, 0.04);
          size[i] = (reduced ? 0.36 / 0.5 : 1) * sz; asp[i] = 1.05;
          mode[i] = M_STRETCH; cell[i] = CELL.ROPE; aux2[i] = 0.08;
          owner[i] = 100 + s;
          life[i] = sT[s] + 1.5;
          sEmit[s]++;
        }
      }
      // done when everything landed (or got recycled away), with a timeout guard
      if ((sLanded[s] >= sTotal[s] && sEmit[s] >= sTotal[s]) || sAge[s] > sDur[s] + sT[s] + 1.2) finishStream(s);
    }
  }

  const DEP_LIFE = 5.0;
  const SHADOW = col('#3A2414');
  function contactShadow(x, z, sz, lifeS) {
    const i = splat(x, z, sz, SHADOW, lifeS);
    cell[i] = CELL.GLOW; ca[i] = 0.3;
    return i;
  }

  function streamLanded(i) {
    const s = owner[i] - 100;
    if (s < 0 || s >= S || !sOn[s]) return;
    sLanded[s]++;
    const team = sTeam[s] ? 'ketchup' : 'mustard';
    const c = sTeam[s] ? PAL.ketchup : PAL.mustard;
    const k = sLanded[s] / sTotal[s];
    let si = sSplat[s];
    const first = si < 0 || kind[si] !== K_SPLAT || owner[si] !== 100 + s;
    if (first) {
      onEvent('squirt:splat', { team });
      ringFx(px[i], py[i] + 0.02, pz[i], 1.3, PAL.cream, 0.75, 0.4, true);
      sShadow[s] = contactShadow(px[i], pz[i], 1.5, DEP_LIFE);
      si = splat(px[i], pz[i], 0.35, c, DEP_LIFE, CELL.SPLAT_C);
      owner[si] = 100 + s;
      sSplat[s] = si;
    }
    // one big glossy puddle that grows as the rope lands, plus a few round satellite dollops
    aux[si] = (reduced ? 0.9 : 1.55) * (0.4 + 0.6 * Math.min(1, k * 1.3));
    px[si] += (px[i] - px[si]) * 0.05;
    pz[si] += (pz[i] - pz[si]) * 0.05;
    const sh = sShadow[s];
    if (sh >= 0 && kind[sh] === K_SPLAT) { px[sh] = px[si]; pz[sh] = pz[si]; aux[sh] = aux[si] * 1.25; }
    if (sLanded[s] % 14 === 7) {
      const a = Math.random() * TAU, d = rand(0.55, 0.85);
      const j = splat(px[si] + Math.cos(a) * d, pz[si] + Math.sin(a) * d, rand(0.22, 0.32), c, DEP_LIFE - 0.4);
      cell[j] = CELL.BLOB;
    }
    life[si] = Math.max(life[si], age[si] + 4.0);
    if (!reduced && sLanded[s] % 14 === 1) {
      const a = Math.random() * TAU;
      const j = droplet(px[i], py[i] + 0.05, pz[i], Math.cos(a) * 1.5, rand(2, 3), Math.sin(a) * 1.5, 0.12, c, true, 0.22);
      flag[j] |= F_BLOB;
    }
  }

  // ------------------------------------------------------------------ continuous emitters
  let sweatActor = null;
  let sweatAcc = 0;
  let sweatSide = 1;

  function sweatDrop() {
    const a = sweatActor;
    if (!a?.object?.visible) return;
    a.socketWorld('top', _v);
    const h = a.asset?.metrics?.height ?? 1;
    const side = (sweatSide = -sweatSide);
    const off = 0.16 + h * 0.06;
    const i = alloc(K_SWEAT, SOLID);
    setPos(i, _v.x + camRight.x * side * off, _v.y - 0.08, _v.z + camRight.z * side * off);
    const out = rand(1.1, 1.6) * ms();
    setVel(i, camRight.x * side * out, rand(2.6, 3.2) * ms(), camRight.z * side * out);
    grav[i] = 9;
    size[i] = 0.23; asp[i] = 1.25;
    mode[i] = M_STRETCH; cell[i] = CELL.DROP; aux2[i] = -0.05;
    setCol(i, PAL.sweat);
    life[i] = 2.2;
  }

  const DZ = 32;
  const dozeActor = new Array(DZ).fill(null);
  const dozeAcc = new Float32Array(DZ), dozeN = new Uint16Array(DZ);

  function zLetter(slot) {
    const a = dozeActor[slot];
    if (!a?.object?.visible) return;
    a.socketWorld('top', _v);
    const big = dozeN[slot]++ % 3;
    const i = alloc(K_Z, SOFT);
    setPos(i, _v.x + camRight.x * 0.14, _v.y + 0.2, _v.z + camRight.z * 0.14);
    vy[i] = (reduced ? 0.2 : 0.32);
    ax[i] = camRight.x; az[i] = camRight.z;
    size[i] = 0.3 + big * 0.1;
    cell[i] = CELL.Z; mode[i] = M_BILL + M_CHOC;
    setCol(i, PAL.cream);
    life[i] = 2.6;
    owner[i] = slot;
  }

  function fadeOwner(slot) {
    for (let i = 0; i < N; i++) if (kind[i] === K_Z && owner[i] === slot) life[i] = Math.min(life[i], age[i] + 0.25);
  }

  let smokeLevel = 1;
  let smokeAcc = 0;
  function findSmokeOrigin() {
    const k = world?.kitchen;
    if (!k) return false;
    const rollers = k.anims ? Object.keys(k.anims).filter((nm) => nm.startsWith('anim_roller_')) : [];
    if (rollers.length) {
      smokeOrigin.set(0, 0, 0);
      for (const nm of rollers) smokeOrigin.add(k.anims[nm].getWorldPosition(_v));
      smokeOrigin.multiplyScalar(1 / rollers.length);
      smokeOrigin.y += 0.15;
    } else {
      const c = k.clickables?.find((cl) => cl.name === 'roller_grill');
      if (!c) return false;
      c.node.getWorldPosition(smokeOrigin);
      smokeOrigin.y += 0.6;
    }
    return true;
  }

  function smokePuff(burst) {
    const x = smokeOrigin.x + rand(-1.3, 1.3), z = smokeOrigin.z + rand(-1, 1);
    // ambient grill smoke is tagged (owner -2): clear() keeps it and stats() reports it apart
    if (burst) puff(x, smokeOrigin.y + rand(0, 0.3), z, rand(0.55, 0.85), PAL.smoke, 0.38, rand(2.2, 3), rand(0.9, 1.4), -2);
    else puff(x, smokeOrigin.y, z, rand(0.4, 0.6), PAL.smoke, 0.24, rand(3, 3.8), rand(0.28, 0.42), -2);
  }

  // ------------------------------------------------------------------ scheduler (win sequence)
  const later = [];
  function after(t, fn) { later.push({ t: clock + t, fn }); }

  // ------------------------------------------------------------------ events
  const bounceInfo = { speed: 0 };
  function bounceEvent(speed, x, y, z, first) {
    // the first thump knocks a few crumbs and a little dust ring off the bun
    if (first && x !== undefined && !reduced) {
      ringFx(x, y + 0.02, z, 0.9, PAL.cream, 0.55, 0.3, true);
      // three sizes of small, light toasted flakes that fade fast (big dark crumbs read as tiny potatoes)
      for (let k = 0, m = n(3); k < m; k++) {
        const i = crumb(x, y + 0.12, z, 1.6, k % 2 ? PAL.cream : PAL.bun, k % 2 ? CELL.CRUMB_B : CELL.CRUMB_A, [0.045, 0.065, 0.085][k % 3]);
        life[i] = rand(0.45, 0.6);
      }
    }
    if (clock - lastBounce < 1 / 12) return;
    lastBounce = clock;
    bounceInfo.speed = speed;
    onEvent('rain:bounce', bounceInfo);
  }

  // ------------------------------------------------------------------ per-frame
  const tmpCounts = [0, 0, 0];
  const bmin = new Float32Array(6), bmax = new Float32Array(6);

  // soft particles lying on the ground (splats, flat rings) are staged apart and drawn first, so
  // airborne soft particles (text, puffs, sparkles) always draw over them
  const groundStage = new Float32Array(N * 16);
  function write(l, i, x, y, z, r0, r1, r2, r3, w, h, a) {
    const o = tmpCounts[l] * 16;
    const d = l === 2 ? groundStage : L[l].data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z;
    d[o + 3] = r0; d[o + 4] = r1; d[o + 5] = r2; d[o + 6] = r3;
    d[o + 7] = w; d[o + 8] = h;
    d[o + 9] = cr[i]; d[o + 10] = cg[i]; d[o + 11] = cb[i]; d[o + 12] = a;
    d[o + 13] = cell[i]; d[o + 14] = mode[i]; d[o + 15] = span[i];
    tmpCounts[l]++;
    const b = (l === 2 ? 1 : l) * 3;
    const m = w > h ? w : h;
    if (x - m < bmin[b]) bmin[b] = x - m; if (x + m > bmax[b]) bmax[b] = x + m;
    if (y - m < bmin[b + 1]) bmin[b + 1] = y - m; if (y + m > bmax[b + 1]) bmax[b + 1] = y + m;
    if (z - m < bmin[b + 2]) bmin[b + 2] = z - m; if (z + m > bmax[b + 2]) bmax[b + 2] = z + m;
  }

  function simulate(dt) {
    tmpCounts[0] = 0; tmpCounts[1] = 0; tmpCounts[2] = 0;
    bmin.fill(1e9); bmax.fill(-1e9);
    smokeLive = 0;
    for (let i = 0; i < N; i++) {
      const k = kind[i];
      if (k === 0) continue;
      age[i] += dt;
      const t = age[i];
      if (t >= life[i]) { kill(i); continue; }
      const u = t / life[i];
      const left = life[i] - t;
      let w = size[i], h = size[i] * asp[i], a = ca[i];
      let r0 = rot[i], r1 = 0, r2 = 0, r3 = 0;
      switch (k) {
        case K_CRUMB: {
          if (!(flag[i] & F_REST)) {
            vy[i] -= grav[i] * dt;
            const d = 1 - drag[i] * dt;
            vx[i] *= d; vz[i] *= d;
            px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
            rot[i] += rotV[i] * dt;
            const g = ground(px[i], pz[i]) + size[i] * 0.36;
            if (py[i] <= g && vy[i] < 0) {
              if (py[i] < g - 0.35) { /* fell off an edge: keep falling */ }
              else if (bnc[i] === 0 && vy[i] < -1) {
                py[i] = g; vy[i] = -vy[i] * 0.36; vx[i] *= 0.55; vz[i] *= 0.55; rotV[i] *= 0.4; sq[i] = 1; bnc[i] = 1;
              } else {
                py[i] = g; vy[i] = vx[i] = vz[i] = 0; rotV[i] = 0; sq[i] = Math.max(sq[i], 0.6); flag[i] |= F_REST;
              }
            }
            if (py[i] < -8) { kill(i); continue; }
          }
          if (sq[i] > 0) sq[i] = Math.max(0, sq[i] - dt * 6);
          const f = Math.min(1, left / 0.22, t / 0.05);
          w *= (1 + 0.45 * sq[i]) * f;
          h *= (1 - 0.35 * sq[i]) * f;
          r0 = rot[i];
          break;
        }
        case K_DROPLET:
        case K_SWEAT:
        case K_STREAM: {
          if (k === K_STREAM) {
            // exact ballistic step (no drag): every bead stays on its stream's one parabola whatever the dt
            const gd = grav[i] * dt;
            px[i] += vx[i] * dt; py[i] += (vy[i] - 0.5 * gd) * dt; pz[i] += vz[i] * dt;
            vy[i] -= gd;
          } else {
            vy[i] -= grav[i] * dt;
            if (drag[i]) { const d = 1 - drag[i] * dt; vx[i] *= d; vz[i] *= d; }
            px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
          }
          const g = ground(px[i], pz[i]);
          if (py[i] <= g + 0.03 && vy[i] < 0 && py[i] > g - 0.4) {
            if (k === K_STREAM) { streamLanded(i); kill(i); continue; }
            if (k === K_SWEAT || flag[i] & F_SPLATS) {
              // become a little flat splash right here
              const ss = k === K_SWEAT ? 0.2 : aux[i];
              kind[i] = K_SPLAT; layer[i] = SOFT; mode[i] = M_ORIENT;
              cell[i] = k === K_SWEAT ? CELL.SPLAT_C : flag[i] & F_BLOB ? CELL.BLOB : CELL.SPLAT_A + (i & 1);
              py[i] = g + 0.006 + (i & 7) * 0.0007;
              setFlat(i, ph[i]);
              size[i] = ss; aux[i] = ss; asp[i] = 1;
              age[i] = 0; life[i] = k === K_SWEAT ? 0.5 : rand(1.1, 1.6);
              continue; // drawn next frame
            }
            kill(i); continue;
          }
          if (py[i] < -8) { kill(i); continue; }
          const f = Math.min(1, t / 0.06);
          w *= f; h *= f;
          r0 = vx[i]; r1 = vy[i]; r2 = vz[i]; r3 = aux2[i];
          if (k === K_SWEAT) a = Math.min(1, left / 0.2);
          break;
        }
        case K_SPLAT: {
          size[i] += (aux[i] - size[i]) * Math.min(1, dt * 12);
          const pu = Math.min(1, t / 0.22);
          const e = backOut(pu, 1.9); // pop: 0 → ~1.15 → 1
          const fade = Math.min(1, left / 0.55);
          w = size[i] * e * (0.8 + 0.2 * fade);
          h = w * asp[i];
          a = ca[i] * fade;
          r0 = qx[i]; r1 = qy[i]; r2 = qz[i]; r3 = qw[i];
          break;
        }
        case K_CONFETTI: {
          if (!(flag[i] & F_REST)) {
            vy[i] -= grav[i] * dt;
            const d = Math.exp(-drag[i] * dt);
            vx[i] *= d; vy[i] *= d; vz[i] *= d;
            const fl = aux2[i] * (reduced ? 0.5 : 1);
            px[i] += (vx[i] + Math.cos(t * 3.1 + ph[i]) * fl) * dt;
            py[i] += vy[i] * dt;
            pz[i] += (vz[i] + Math.sin(t * 2.3 + ph[i]) * fl * 0.7) * dt;
            // tumble: q = q · Δq(axis, rate·dt)
            const ha = 0.5 * rate[i] * dt, s = Math.sin(ha), c = Math.cos(ha);
            const bx = ax[i] * s, by = ay[i] * s, bz = az[i] * s;
            const x0 = qx[i], y0 = qy[i], z0 = qz[i], w0 = qw[i];
            qx[i] = w0 * bx + x0 * c + y0 * bz - z0 * by;
            qy[i] = w0 * by - x0 * bz + y0 * c + z0 * bx;
            qz[i] = w0 * bz + x0 * by - y0 * bx + z0 * c;
            qw[i] = w0 * c - x0 * bx - y0 * by - z0 * bz;
            const g = ground(px[i], pz[i]);
            if (py[i] <= g + 0.012 && vy[i] < 0 && py[i] > g - 0.4) {
              py[i] = g + 0.007 + (i & 7) * 0.0006;
              setFlat(i, aux[i]);
              flag[i] |= F_REST;
              life[i] = t + rand(2.0, 3.2);
            }
            if (py[i] < -8) { kill(i); continue; }
          }
          const f = Math.min(1, (life[i] - age[i]) / 0.3, t / 0.05);
          w *= f; h *= f;
          r0 = qx[i]; r1 = qy[i]; r2 = qz[i]; r3 = qw[i];
          break;
        }
        case K_SPARK: {
          vy[i] -= grav[i] * dt;
          const d = Math.exp(-drag[i] * dt);
          vx[i] *= d; vy[i] *= d; vz[i] *= d;
          px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
          rot[i] += rotV[i] * dt;
          const tw = reduced ? 1 : 0.8 + 0.3 * Math.sin(t * 26 + ph[i]);
          const e = Math.sin(Math.min(1, u * 1.15) * Math.PI);
          w *= e * tw; h *= e * tw;
          r0 = rot[i];
          break;
        }
        case K_POP: {
          py[i] += vy[i] * dt;
          const pu = Math.min(1, t / 0.24);
          const e = reduced ? pu : backOut(pu, 2.4);
          const out = left < 0.16 ? left / 0.16 : 1;
          const s2 = e * (0.4 + 0.6 * out);
          w *= s2; h *= s2;
          a = ca[i] * (out < 1 ? out : 1);
          r0 = aux[i] + (reduced ? 0 : Math.sin(t * 15) * 0.06 * Math.max(0, 1 - t * 2));
          break;
        }
        case K_RING: {
          const e = 1 - Math.pow(1 - u, 3);
          w = h = size[i] * (0.25 + 0.95 * e);
          a = aux2[i] * Math.pow(1 - u, 1.6);
          if (mode[i] === M_ORIENT) { r0 = qx[i]; r1 = qy[i]; r2 = qz[i]; r3 = qw[i]; }
          break;
        }
        case K_GLOW: {
          const e = 1 - Math.pow(1 - u, 2);
          w = h = size[i] * (0.5 + 0.7 * e);
          a = aux2[i] * (1 - u) * (1 - u);
          break;
        }
        case K_SMOKE: {
          if (owner[i] === -2) smokeLive++;
          vy[i] = vy[i] * (1 - 0.35 * dt) - grav[i] * dt;
          px[i] += Math.sin(t * 1.1 + ph[i]) * 0.12 * dt;
          py[i] += vy[i] * dt;
          rot[i] += rotV[i] * dt;
          const e = 1 - Math.pow(1 - u, 2);
          w = h = size[i] * (0.45 + 1.15 * e);
          a = aux2[i] * Math.min(1, u / 0.12) * Math.pow(1 - u, 1.4);
          r0 = rot[i];
          break;
        }
        case K_HEART: // floats like a Z (wakeAll() only touches real Zs)
        case K_Z: {
          py[i] += vy[i] * dt;
          // drift up and off to one side (camera right), swaying, growing as it goes
          const dr = (0.2 + Math.cos(t * 2.2 + ph[i]) * 0.22) * dt * (reduced ? 0.6 : 1);
          px[i] += ax[i] * dr; pz[i] += az[i] * dr;
          const pu = Math.min(1, t / 0.35);
          const e = reduced ? pu : backOut(pu, 2);
          const g = 0.5 + 0.75 * Math.min(1, t / 2.4);
          w *= e * g; h *= e * g;
          a = Math.min(1, t / 0.2) * Math.min(1, left / 0.7);
          r0 = 0.22 * Math.sin(t * 1.7 + ph[i]) - 0.15;
          break;
        }
        case K_CAP: {
          vy[i] -= grav[i] * dt;
          px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
          rot[i] += rotV[i] * dt;
          const pu = Math.min(1, t / 0.12);
          const out = Math.min(1, left / 0.25);
          w *= pu * out; h *= pu * out;
          a = out;
          r0 = rot[i];
          break;
        }
        default: break;
      }
      // a generic quick fade for soft particles cut short (wakeAll, doze stop)
      if (layer[i] === SOFT && left < 0.25 && k !== K_POP) a *= left / 0.25;
      const wl = layer[i] === SOFT && (k === K_SPLAT || (k === K_RING && mode[i] === M_ORIENT)) ? 2 : layer[i];
      write(wl, i, px[i], py[i], pz[i], r0, r1, r2, r3, w, h, a);
    }
  }

  function upload() {
    const priming = primeFrames < 12;
    const gc = tmpCounts[2];
    if (gc) {
      const d = L[1].data;
      d.copyWithin(gc * 16, 0, tmpCounts[1] * 16);
      d.set(groundStage.subarray(0, gc * 16), 0);
      tmpCounts[1] += gc;
    }
    for (let l = 0; l < 2; l++) {
      const ly = L[l];
      const c = tmpCounts[l];
      ly.geo.instanceCount = c;
      ly.n = c;
      if (c) {
        ly.buf.clearUpdateRanges();
        ly.buf.addUpdateRange(0, c * 16);
        ly.buf.needsUpdate = true;
        const b = l * 3;
        const bs = ly.geo.boundingSphere;
        bs.center.set((bmin[b] + bmax[b]) * 0.5, (bmin[b + 1] + bmax[b + 1]) * 0.5, (bmin[b + 2] + bmax[b + 2]) * 0.5);
        bs.radius = 0.5 * Math.hypot(bmax[b] - bmin[b], bmax[b + 1] - bmin[b + 1], bmax[b + 2] - bmin[b + 2]) + 0.01;
      } else if (priming) {
        ly.geo.boundingSphere.center.set(0, 0, 0);
        ly.geo.boundingSphere.radius = 12;
      }
      // empty meshes stay visible for the first frames so their program compiles during loading
      ly.mesh.visible = c > 0 || priming;
    }
    layers.softDepth.mesh.visible = L[1].mesh.visible;
    primeFrames++;
  }

  // ------------------------------------------------------------------ api
  const doneP = Promise.resolve();

  const api = {
    timeScale: 1,

    /** Builds what needs loaded assets (raindog meshes, smoke origin). Call once after world.load(). */
    init() {
      if (!world?.assets) return false;
      rain.init();
      hasSmokeOrigin = findSmokeOrigin();
      inited = true;
      return true;
    },

    update(dtIn) {
      const t0 = performance.now();
      const dt = Math.min(0.05, Math.max(0, dtIn || 0)) * api.timeScale;
      clock += dt;
      if (!inited && world?.assets && world?.board) api.init();
      lastDraws = frameDraws;
      frameDraws = 0;
      const cam = world?.camera;
      if (cam) {
        const e = cam.matrixWorld.elements;
        camRight.set(e[0], 0, e[2]);
        const l = Math.hypot(e[0], e[2]) || 1;
        camRight.multiplyScalar(1 / l);
        camPos.set(e[12], e[13], e[14]);
      }
      // scheduled beats
      for (let k = later.length - 1; k >= 0; k--) {
        if (later[k].t <= clock) { const fn = later[k].fn; later.splice(k, 1); fn(); }
      }
      // emitters
      if (sweatActor) {
        sweatAcc += dt;
        const every = reduced ? 0.6 : 0.4;
        while (sweatAcc >= every) { sweatAcc -= every; sweatDrop(); }
        if (!sweatActor.object?.parent) sweatActor = null;
      }
      for (let s = 0; s < DZ; s++) {
        if (!dozeActor[s]) continue;
        dozeAcc[s] += dt;
        if (dozeAcc[s] >= 1.2) { dozeAcc[s] -= 1.2; zLetter(s); }
      }
      if (hasSmokeOrigin && smokeLevel > 0) {
        smokeAcc += dt;
        const every = reduced ? 0.8 : 0.5 / Math.max(0.5, qMul);
        while (smokeAcc >= every) { smokeAcc -= every; smokePuff(false); }
      }
      updateStreams(dt);
      simulate(dt);
      upload();
      const rd = rain.update(dt);
      if (rain.active && world?.renderer) world.renderer.shadowMap.needsUpdate = true;
      api._rainDraws = rd;
      lastMs = performance.now() - t0;
      if (lastMs > peakMs) peakMs = lastMs;
    },

    /** word: one of COPY.pop.capture (default: random), or false for no comic word (e.g. en passant). */
    capture({ at, attackerColor, victimType, victimColor, word } = {}) {
      void attackerColor; void victimType;
      if (!at) return;
      let wi = word === false ? -1 : WORDS.indexOf(word);
      if (word !== false && wi < 0) wi = Math.floor(Math.random() * WORDS.length);
      const team = TEAM_OF[victimColor] || 'ketchup';
      const tc = PAL[team];
      const g = ground(at.x, at.z);
      const x = at.x, z = at.z;
      // comic "CHOMP!" pop, nudged towards the camera so the attacker's head can't hide it
      _v.set(camPos.x - x, 0, camPos.z - z).normalize();
      const ty = g + 2.35;
      if (wi >= 0) {
        pop(x + _v.x * 0.5, ty - 0.03, z + _v.z * 0.5, CELL.BURST, 2.0, 1.55, PAL.cream, 0.75, true);
        pop(x + _v.x * 0.6, ty, z + _v.z * 0.6, CELL.WORDS + wi * 2, 1.9, 0.95, tc, 0.75, true, 2);
      }
      ringFx(x, g + 0.02, z, 1.8, PAL.cream, 0.85, 0.4, true);
      // bun crumbs + seeds that bounce once on the blocks
      const cy = g + 0.45;
      for (let k = 0, m = n(14); k < m; k++) crumb(x, cy, z, 2.6, Math.random() < 0.55 ? PAL.bun : PAL.toast, Math.random() < 0.5 ? CELL.CRUMB_A : CELL.CRUMB_B, rand(0.17, 0.27));
      for (let k = 0, m = n(6); k < m; k++) crumb(x, cy, z, 2.4, PAL.cream, CELL.SESAME, rand(0.1, 0.13));
      for (let k = 0, m = n(3); k < m; k++) crumb(x, cy, z, 2.2, PAL.poppy, CELL.BLOB, 0.065);
      // condiment splat in the victim's colour + flung droplets
      splat(x, z, 0.95, tc, 1.6);
      for (let k = 0, m = n(5); k < m; k++) {
        const a = Math.random() * TAU, s = rand(1.4, 2.4) * ms();
        droplet(x, g + 0.3, z, Math.cos(a) * s, rand(2.4, 3.6) * ms(), Math.sin(a) * s, rand(0.07, 0.1), tc, true, rand(0.14, 0.22));
      }
    },

    checkStart(actor) {
      if (!actor?.socketWorld) return;
      if (sweatActor === actor) return; // already sweating: repeated calls are no-ops
      sweatAcc = 0.25;
      sweatActor = actor;
      sweatDrop(); sweatDrop();
    },

    checkStop() {
      sweatActor = null;
    },

    promote(actor) {
      if (!actor?.socketWorld) return;
      actor.socketWorld('top', _v);
      const x = _v.x, y = _v.y, z = _v.z;
      const tc = PAL[TEAM_OF[actor.color] || actor.team] || PAL.mustard;
      if (!reduced) glow(x, y - 0.25, z, 2.4, PAL.gold, 0.5, 0.45);
      ringFx(x, y - 0.2, z, 2.6, PAL.gold, 1, 0.55, false);
      for (let k = 0, m = n(24); k < m; k++) spark(x, y - 0.25, z, 4, k % 3 === 0 ? tc : k % 3 === 1 ? PAL.gold : PAL.spark, 0.32, 0.9);
      // the mortarboard toss
      const i = alloc(K_CAP, SOFT);
      setPos(i, x, y + 0.08, z);
      setVel(i, camRight.x * 0.35, (reduced ? 3 : 4.6), camRight.z * 0.35);
      grav[i] = 7; rotV[i] = reduced ? 1 : 7.5;
      size[i] = 0.72; asp[i] = 1; cell[i] = CELL.CAP; mode[i] = M_BILL + M_CHOC;
      setCol(i, tc);
      life[i] = 1.15;
      for (let k = 0, m = n(14); k < m; k++) {
        const a = Math.random() * TAU, s = rand(0.6, 1.8);
        confetti(x, y, z, Math.cos(a) * s, rand(3, 5.5), Math.sin(a) * s, k % 3 === 2 ? PAL.cream : tc, 0.8);
      }
    },

    win(color) {
      const team = TEAM_OF[color] || 'mustard';
      const winC = PAL[team];
      const confColors = [PAL.mustard, PAL.ketchup, PAL.white, PAL.relish, PAL.foil, winC];
      const cannon = (cx, cz, count) => {
        const g = ground(cx * 0.98, cz * 0.98);
        for (let k = 0; k < count; k++) {
          const s = rand(3, 7);
          const i = confetti(cx, g + 0.25, cz, -Math.sign(cx) * s + rand(-1.6, 1.6), rand(6.5, 10), -Math.sign(cz) * s + rand(-1.6, 1.6), pick(confColors));
          drag[i] = rand(1.6, 2.1);
        }
        for (let k = 0, m = n(6); k < m; k++) spark(cx, g + 0.5, cz, 3, PAL.spark, 0.26, 0.7, 4);
        if (!reduced) glow(cx, g + 0.4, cz, 1.6, PAL.gold, 0.5, 0.35);
      };
      const firework = (x, y, z, c) => {
        if (!reduced) glow(x, y, z, 2.6, c, 0.55, 0.45);
        ringFx(x, y, z, 2.6, c, 0.95, 0.55, false);
        const m = n(28);
        for (let k = 0; k < m; k++) {
          const a = (k / m) * TAU + rand(-0.15, 0.15);
          const el = rand(-0.35, 0.9);
          const s = rand(3.6, 5.2) * ms();
          droplet(x, y, z, Math.cos(a) * Math.cos(el) * s, Math.sin(el) * s + 1.2, Math.sin(a) * Math.cos(el) * s, rand(0.17, 0.24), c, k % 3 === 0, rand(0.22, 0.36));
        }
        for (let k = 0, m = n(10); k < m; k++) spark(x, y, z, 5, PAL.spark, 0.38, 0.8, 0.5);
        onEvent('confetti:pop', { kind: 'firework' });
      };
      const shower = (count) => {
        for (let k = 0; k < count; k++) confetti(rand(-4.5, 4.5), rand(6, 8.5), rand(-4.5, 4.5), rand(-0.4, 0.4), rand(-1, 0), rand(-0.4, 0.4), pick(confColors));
      };
      // hero pieces: a few big ones tumbling right through the player's view, between the camera and the board
      const heroColors = [PAL.ketchup, PAL.white, PAL.relish, PAL.foil, winC];
      const hero = (count) => {
        const cam = world?.camera;
        if (!cam) return;
        const e = cam.matrixWorld.elements;
        for (let k = 0; k < count; k++) {
          const f = rand(0.42, 0.66);
          const x = camPos.x * f + e[0] * rand(-2.6, 2.6) + e[4] * rand(0.6, 2.2);
          const y = 0.8 + (camPos.y - 0.8) * f + e[5] * rand(0.6, 2.2);
          const z = camPos.z * f + e[2] * rand(-2.6, 2.6) + e[6] * rand(0.6, 2.2);
          confetti(x, y, z, rand(-0.5, 0.5), rand(-0.6, 0.2), rand(-0.5, 0.5), pick(heroColors), rand(1.15, 1.45));
        }
      };
      const c1 = n(54);
      cannon(-4.25, 4.25, c1); cannon(4.25, 4.25, c1); cannon(-4.25, -4.25, c1); cannon(4.25, -4.25, c1);
      onEvent('confetti:pop', { kind: 'cannon' });
      after(0.2, () => { api.squirt('mustard', _v2.set(rand(-2.2, -0.6), 0, rand(-1.6, 1.6))); });
      after(0.35, () => { api.squirt('ketchup', _v2.set(rand(0.6, 2.2), 0, rand(-1.6, 1.6))); });
      after(0.95, () => firework(rand(-2.4, -1), rand(2.7, 3.2), rand(-2.4, -0.6), PAL.mustard));
      after(1.35, () => firework(rand(1, 2.4), rand(2.8, 3.3), rand(-2.2, -0.4), PAL.ketchup));
      after(0.55, () => hero(n(8)));
      after(1.5, () => shower(n(96)));
      after(1.7, () => hero(n(8)));
      after(1.9, () => { api.squirt(team, _v2.set(rand(-1.2, 1.2), 0, rand(-1.2, 1.2))); });
      after(2.2, () => firework(rand(-0.8, 0.8), rand(3.1, 3.5), rand(-1.6, -0.4), winC));
      after(2.5, () => {
        const c2 = n(22);
        cannon(-4.25, 4.25, c2); cannon(4.25, -4.25, c2); cannon(4.25, 4.25, c2); cannon(-4.25, -4.25, c2);
        onEvent('confetti:pop', { kind: 'cannon' });
      });
    },

    draw() {
      const g = ground(0, 0);
      for (let k = 0, m = n(9); k < m; k++) {
        // soggy: it rises a little, then sags
        const i = puff(rand(-0.9, 0.9), g + rand(0.3, 0.8), rand(-0.7, 0.7), rand(0.6, 0.9), PAL.steam, 0.85, rand(2.4, 3), rand(0.45, 0.6));
        grav[i] = 0.32;
      }
      for (let k = 0, m = n(7); k < m; k++) {
        const i = crumb(rand(-1, 1), g + rand(1.6, 2.2), rand(-1, 1), 0.4, PAL.grey, Math.random() < 0.5 ? CELL.CRUMB_A : CELL.CRUMB_B, rand(0.14, 0.2));
        vy[i] = rand(-0.5, 0.2); grav[i] = 6; life[i] = 2.2;
      }
      // a couple of soggy drips
      for (let k = 0, m = n(3); k < m; k++) {
        const i = alloc(K_SWEAT, SOLID);
        setPos(i, rand(-0.6, 0.6), g + rand(0.9, 1.2), rand(-0.5, 0.5));
        setVel(i, 0, rand(-0.3, 0.3), 0);
        grav[i] = 3.5; size[i] = 0.17; asp[i] = 1.3;
        mode[i] = M_STRETCH; cell[i] = CELL.DROP; aux2[i] = -0.05;
        setCol(i, PAL.steam);
        life[i] = 2.4;
      }
    },

    doze(actor) {
      if (!actor?.socketWorld) return { stop() {} };
      let s = dozeActor.indexOf(actor);
      if (s < 0) s = dozeActor.indexOf(null);
      if (s < 0) { s = 0; fadeOwner(0); }
      dozeActor[s] = actor;
      dozeAcc[s] = 0.85; // the first Z shows up ~0.35 s in
      dozeN[s] = 0;
      const slot = s;
      return {
        stop() {
          if (dozeActor[slot] !== actor) return;
          dozeActor[slot] = null;
          fadeOwner(slot);
        },
      };
    },

    /**
     * Small idle-gesture puffs at actor.socketWorld(socket): 'squirt' (rook, top), 'sizzle' (bishop, hand_R),
     * 'kiss' (queen, mouth), 'bonk' (king, hand_R). Anything else is a no-op. ≤ ~12 particles each.
     */
    gesture(name, actor, socket) {
      if (!actor?.socketWorld) return;
      const tc = PAL[TEAM_OF[actor.color] || actor.team] || PAL.mustard;
      switch (name) {
        case 'squirt': {
          actor.socketWorld(socket || 'top', _v);
          for (let k = 0, m = n(6); k < m; k++) {
            const a = Math.random() * TAU, s = rand(0.35, 0.9) * ms();
            droplet(_v.x, _v.y + 0.03, _v.z, Math.cos(a) * s, rand(1.8, 2.8) * ms(), Math.sin(a) * s, rand(0.06, 0.085), tc, false);
          }
          return;
        }
        case 'sizzle': {
          actor.socketWorld(socket || 'hand_R', _v);
          for (let k = 0, m = n(5); k < m; k++) spark(_v.x, _v.y, _v.z, 2.8, k % 2 ? PAL.gold : PAL.spark, 0.2, 0.55, 1.4);
          for (let k = 0, m = n(2); k < m; k++) {
            puff(_v.x + rand(-0.06, 0.06), _v.y + 0.08, _v.z + rand(-0.06, 0.06), rand(0.26, 0.34), PAL.smoke, 0.62, rand(0.9, 1.15), rand(0.55, 0.75));
          }
          return;
        }
        case 'kiss': {
          actor.socketWorld(socket || 'mouth', _v);
          const i = alloc(K_HEART, SOFT);
          // a little in front of the face (towards the camera) so the hair can't swallow it
          const tx = camPos.x - _v.x, tz = camPos.z - _v.z, tl = Math.hypot(tx, tz) || 1;
          setPos(i, _v.x + camRight.x * 0.12 + (tx / tl) * 0.18, _v.y + 0.04, _v.z + camRight.z * 0.12 + (tz / tl) * 0.18);
          vy[i] = reduced ? 0.3 : 0.45;
          ax[i] = camRight.x * 0.5; az[i] = camRight.z * 0.5;
          size[i] = 0.24;
          cell[i] = CELL.HEART; mode[i] = M_BILL + M_CHOC;
          setCol(i, PAL.lipstick);
          life[i] = 1.3;
          for (let k = 0, m = n(2); k < m; k++) spark(_v.x, _v.y + 0.05, _v.z, 1.4, PAL.spark, 0.11, 0.5, 0.9);
          return;
        }
        case 'bonk': {
          actor.socketWorld(socket || 'hand_R', _v);
          ringFx(_v.x, _v.y, _v.z, 0.75, PAL.gold, 1, 0.3, false);
          for (let k = 0; k < 3; k++) {
            const i = spark(_v.x, _v.y, _v.z, 0, PAL.gold, 0.22, 0.55, 0);
            const a = (k / 3) * TAU + rand(-0.3, 0.3), s = 1.6 * ms();
            setVel(i, camRight.x * Math.cos(a) * s, Math.sin(a) * s + 0.6, camRight.z * Math.cos(a) * s);
          }
          return;
        }
        default:
      }
    },

    wakeAll() {
      for (let s = 0; s < DZ; s++) dozeActor[s] = null;
      for (let i = 0; i < N; i++) if (kind[i] === K_Z) life[i] = Math.min(life[i], age[i] + 0.25);
    },

    squirt(team, to) {
      if (!scene) return doneP;
      return squirtStart(team, to);
    },

    rain({ count = 48, duration = 6 } = {}) {
      if (!world?.assets || !rain.init()) return doneP;
      const m = Math.max(1, Math.round(count * qMul * (reduced ? 0.6 : 1)));
      return rain.spawn(pickRainSpots(m), duration);
    },

    smoke(level = 1) {
      if (level >= 2) {
        if (hasSmokeOrigin) for (let k = 0, m = n(12); k < m; k++) smokePuff(true);
        // a burst doesn't change the ambient level
        return;
      }
      smokeLevel = level > 0 ? 1 : 0;
    },

    clear() {
      for (let i = 0; i < N; i++) if (kind[i] && !(kind[i] === K_SMOKE && owner[i] === -2)) kill(i);
      for (let s = 0; s < S; s++) if (sOn[s]) finishStream(s);
      sweatActor = null;
      for (let s = 0; s < DZ; s++) dozeActor[s] = null;
      later.length = 0;
      rain.clear();
      for (const l of L) { l.geo.instanceCount = 0; l.n = 0; }
    },

    setReduced(on) {
      reduced = !!on;
      rain.setReduced(reduced);
    },

    setQuality(tier) {
      qMul = QUALITY[tier] ?? 1;
    },

    stats() {
      return {
        particles: live - smokeLive,
        smoke: smokeLive,
        raindogs: rain.count,
        draws: lastDraws + (api._rainDraws || 0),
        solid: L[0].n,
        soft: L[1].n,
        ms: lastMs,
        peakMs,
      };
    },

    resetPeak() { peakMs = 0; },
    _rainDraws: 0,
    atlas,
    meshes: { solid: L[0].mesh, soft: L[1].mesh, raindogs: rain.meshes },
  };

  function pickRainSpots(count) {
    const occ = [];
    if (world?.allActors) for (const a of world.allActors()) if (a.object?.visible) occ.push(a.object.position.x, a.object.position.z);
    const spots = [];
    for (let k = 0; k < count; k++) {
      for (let tries = 0; tries < 60; tries++) {
        let x, z;
        if (Math.random() < 0.55) { x = rand(-3.6, 3.6); z = rand(-3.6, 3.6); }
        else { x = rand(-7.3, 7.3); z = rand(-6.3, 6.3); }
        const ax0 = Math.abs(x), az0 = Math.abs(z);
        if (ax0 < 4.5 && az0 < 4.5 && (ax0 > 3.55 || az0 > 3.55)) continue; // would straddle the board edge
        if (ax0 > 4.1 && ax0 < 6.5 && az0 < 4.6) continue; // Doggy Bag trays
        let bad = false;
        for (let j = 0; j < occ.length; j += 2) {
          const dx = occ[j] - x, dz = occ[j + 1] - z;
          if (dx * dx + dz * dz < 0.75 * 0.75) { bad = true; break; }
        }
        if (!bad) for (const s of spots) if ((s.x - x) ** 2 + (s.z - z) ** 2 < 0.66 * 0.66) { bad = true; break; }
        if (bad) continue;
        const onBoard = ax0 < 4 && az0 < 4;
        const yaw = onBoard ? (Math.random() < 0.5 ? 0 : Math.PI / 2) + rand(-0.3, 0.3) : Math.random() * TAU;
        const cx = Math.cos(yaw) * 0.36, cz = -Math.sin(yaw) * 0.36;
        const gnd = Math.max(ground(x, z), ground(x + cx, z + cz), ground(x - cx, z - cz));
        spots.push({ x, z, yaw, ground: gnd });
        break;
      }
    }
    return spots;
  }

  return api;
}

/** Inert FX with the same API (?nofx). */
function createNoopFX() {
  const done = Promise.resolve();
  const handle = { stop() {} };
  const zero = { particles: 0, smoke: 0, raindogs: 0, draws: 0, solid: 0, soft: 0, ms: 0, peakMs: 0 };
  return {
    timeScale: 1, init() { return false; }, update() {}, capture() {}, checkStart() {}, checkStop() {}, promote() {},
    win() {}, draw() {}, doze() { return handle; }, wakeAll() {}, squirt() { return done; }, rain() { return done; },
    smoke() {}, clear() {}, setReduced() {}, setQuality() {}, stats() { return zero; }, resetPeak() {}, meshes: {},
  };
}
