// Hint overlay ("Sniff a Hint"): a scent trail. A ring of little pearls collars the hinted piece, a
// raised arc of glossy teal beads rises from just above its head (climbing over any piece it passes)
// and lands as a puffy vinyl arrowhead whose tip touches the destination. An empty square gets a
// dachshund paw print under the tip; a capture gets crossed dog bones under the victim and the tip
// lands just in front of its base; a promotion lands on the square's near edge with a bead crown on
// its far half; castling adds a low rook trail (own arrowhead and paw) along the outer edge of the
// rank while the king's arc keeps to the inner half; en passant puts the bones under the pawn taken.
// When pieces would hide the landing from the camera, the arrowhead rises clear of them on a bead
// stem planted on the landing and points straight down it.
//
// Cost: three InstancedMeshes (every bead-built shape shares one sphere; the arrowhead; soft contact
// dots). The first two use the markers' material setup (MeshStandardMaterial + vertex colours,
// instanced), the dots the blob shadows' (MeshBasicMaterial + alphaMap), so they add no shader
// programs. Geometry is built once; show() only writes typed arrays and update() rewrites matrices
// with preallocated scratch objects. World.showHint/hideHint drive it; World ticks
// update(dt, reduced, camera) every frame.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// a deep blue-teal: kin to the kitchen's teal cabinets and toys, but darker and cooler so it holds its
// value against the ketchup and mustard squares
const TEAL = new THREE.Color('#2196B4');
const TEAL_LIGHT = new THREE.Color('#86DCE0');
const TEAL_DEEP = new THREE.Color('#145F80');

const BEAD_CAP = 176;
const HEAD_CAP = 2;
const SHADOW_CAP = 100; // soft contact dots under the trail beads + the arrowhead tip
const STEM_N = 14;
const INTRO = 0.46; // seconds: ring and beads draw on, then the arrowhead and the landing mark pop

// bead kinds
const TRAIL = 0, HEEL = 1, TOE = 2, RING = 3, BONE = 4, CROWN = 5, HOP = 6, STEM = 7;

const TAU = Math.PI * 2;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x) => x * x * (3 - 2 * x);
/** Pop-in curve with a little overshoot (0 -> ~1.1 -> 1). */
const pop = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : 1 + 2.7 * Math.pow(u - 1, 3) + 1.7 * Math.pow(u - 1, 2));

function colorize(geo, fn) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    fn(pos.getX(i), pos.getY(i), pos.getZ(i), c, nrm ? nrm.getY(i) : 0, nrm ? nrm.getZ(i) : 0);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Unit bead: a smooth sphere, light on top and a deeper teal underneath (painted-in vinyl shading). */
function beadGeometry() {
  const g = new THREE.SphereGeometry(1, 22, 16);
  colorize(g, (x, y, z, c) => {
    c.copy(TEAL_DEEP).lerp(TEAL, smooth(clamp01(y * 0.9 + 0.75))).lerp(TEAL_LIGHT, 0.55 * smooth(clamp01(y * 1.4 - 0.2)));
  });
  return g;
}

/**
 * Arrowhead pointing +Y with its tip at the origin: a puffy, pillow-inflated chevron (rounded corners,
 * soft notch at the back) lying in the XY plane, so it can turn its face to the camera around the
 * trail's axis. Lighter across the puffed face, deeper teal around the pinched seam.
 */
function headGeometry() {
  const L = 0.27; // tip to back corners (before the puff grows it)
  const W = 0.165; // half width
  const notch = 0.08;
  const fil = 0.05;
  const pts = [new THREE.Vector2(0, 0), new THREE.Vector2(W, -L), new THREE.Vector2(0, -L + notch), new THREE.Vector2(-W, -L)];
  const shape = new THREE.Shape();
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[(i + pts.length - 1) % pts.length];
    const cur = pts[i];
    const next = pts[(i + 1) % pts.length];
    const f = i === 2 ? fil * 1.3 : i === 0 ? fil * 0.8 : fil;
    const a = cur.clone().add(prev.clone().sub(cur).setLength(f));
    const b = cur.clone().add(next.clone().sub(cur).setLength(f));
    if (i === 0) shape.moveTo(a.x, a.y); else shape.lineTo(a.x, a.y);
    shape.quadraticCurveTo(cur.x, cur.y, b.x, b.y);
  }
  shape.closePath();
  const puff = 0.05; // how far the pillow swells out of the outline (and out of the plane)
  let g = new THREE.ExtrudeGeometry(shape, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.062, bevelSize: puff, bevelOffset: -0.012, bevelSegments: 9, curveSegments: 14 });
  g.translate(0, 0, -0.002);
  // the bevel grew the outline: shift so the rounded tip sits on the origin
  g.computeBoundingBox();
  g.translate(0, -g.boundingBox.max.y, 0);
  // weld the extrusion so the puff shades as one smooth pillow (no facets along the bevel rings)
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-4);
  g.computeVertexNormals();
  colorize(g, (x, y, z, c, ny, nz) => {
    const face = Math.abs(nz); // 1 on the puffed faces, 0 on the seam
    c.copy(TEAL_DEEP).lerp(TEAL, smooth(clamp01(face * 1.5))).lerp(TEAL_LIGHT, 0.45 * smooth(clamp01((face - 0.55) * 2.2)) * clamp01(1 + y * 2.2));
  });
  g.computeBoundingSphere();
  return g;
}

/** Radial soft-dot alpha map (green channel), like the blob shadows' own. */
function blobTexture() {
  const size = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgb(190,190,190)');
  grd.addColorStop(0.5, 'rgb(90,90,90)');
  grd.addColorStop(1, 'rgb(0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Cubic Bezier point and tangent. */
function bez(out, p0, c1, c2, p1, t) {
  const s = 1 - t;
  const a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
  return out.set(
    a * p0.x + b * c1.x + c * c2.x + d * p1.x,
    a * p0.y + b * c1.y + c * c2.y + d * p1.y,
    a * p0.z + b * c1.z + c * c2.z + d * p1.z,
  );
}
function bezTan(out, p0, c1, c2, p1, t) {
  const s = 1 - t;
  const a = -3 * s * s, b = 3 * s * s - 6 * s * t, c = 6 * s * t - 3 * t * t, d = 3 * t * t;
  return out.set(
    a * p0.x + b * c1.x + c * c2.x + d * p1.x,
    a * p0.y + b * c1.y + c * c2.y + d * p1.y,
    a * p0.z + b * c1.z + c * c2.z + d * p1.z,
  ).normalize();
}

export function createHintArrow(scene) {
  // same program as the markers (MeshStandardMaterial, vertexColors, instanced); roughness is only a
  // uniform, so the hint can be a touch glossier than the relish without compiling anything new
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0 });
  const beads = new THREE.InstancedMesh(beadGeometry(), mat, BEAD_CAP);
  const heads = new THREE.InstancedMesh(headGeometry(), mat, HEAD_CAP);
  for (const m of [beads, heads]) {
    m.count = 0;
    m.visible = false;
    m.frustumCulled = false;
    m.castShadow = false; // an instanced shadow caster would compile a new depth program
    m.receiveShadow = true;
    m.renderOrder = 1;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(m);
  }
  beads.name = 'hint_beads';
  heads.name = 'hint_heads';

  // Soft contact shadows: a dotted shadow of the arc on the board (and one under the arrowhead tip),
  // so the trail reads as an object in the air with a clear ground path at any tilt. Same material
  // setup as the piece blob shadows in markers.js (MeshBasicMaterial + alphaMap, transparent, no depth
  // write, untonemapped, instanced) so it shares their shader program; only uniforms differ.
  const shadowMat = new THREE.MeshBasicMaterial({ color: '#2a1810', alphaMap: blobTexture(), transparent: true, depthWrite: false, opacity: 0.5, toneMapped: false });
  const shadowGeo = new THREE.PlaneGeometry(1, 1);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, SHADOW_CAP);
  shadows.name = 'hint_shadows';
  shadows.count = 0;
  shadows.visible = false;
  shadows.frustumCulled = false;
  shadows.renderOrder = 0;
  shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(shadows);

  // per-bead rest data (filled by show), typed arrays so update() never allocates
  const F = () => new Float32Array(BEAD_CAP);
  const B = { n: 0, x: F(), y: F(), z: F(), by: F(), r: F(), sy: F(), sx: F(), yaw: F(), t0: F(), u: F(), kind: new Uint8Array(BEAD_CAP) };
  const H = { n: 0, pos: [new THREE.Vector3(), new THREE.Vector3()], dir: [new THREE.Vector3(), new THREE.Vector3()], s: new Float32Array(HEAD_CAP), t0: new Float32Array(HEAD_CAP), lift: new Float32Array(HEAD_CAP) };
  const ring = { x: 0, z: 0 }; // source collar centre (it turns slowly around it)
  const goal = new THREE.Vector3(); // destination square centre (for the low-camera lift)
  const crownC = new THREE.Vector3(); // promotion crown centre (it grows a little at board distance)

  let blockers = []; // other pieces: { x, z, top, r } (set by show)
  let liftS = 0; // smoothed landing lift (the arrowhead rises on a stem when pieces hide the target)
  let snapLift = true;
  let shortHop = false;
  let time = 0;
  let shownAt = 0;
  let active = false;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const v = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const p0 = new THREE.Vector3(), c1 = new THREE.Vector3(), c2 = new THREE.Vector3(), p1 = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const X = new THREE.Vector3(), Z = new THREE.Vector3(), off = new THREE.Vector3(), Yv = new THREE.Vector3(), lean = new THREE.Vector3();
  const camPos = new THREE.Vector3(0, 10, 10);

  function addBead(kind, x, y, z, r, t0, { sy = 1, sx = 1, yaw = 0, u = 1, by = y } = {}) {
    if (B.n >= BEAD_CAP) return;
    const i = B.n++;
    B.kind[i] = kind; B.x[i] = x; B.y[i] = y; B.z[i] = z; B.by[i] = by; B.r[i] = r; B.sy[i] = sy; B.sx[i] = sx; B.yaw[i] = yaw; B.t0[i] = t0; B.u[i] = u;
  }

  /** Collar of small pearls around the hinted piece's base. x/z are stored as polar (angle, radius). */
  function addRing(c, radius, t0) {
    ring.x = c.x; ring.z = c.z;
    const n = 14;
    for (let j = 0; j < n; j++) addBead(RING, (j / n) * TAU, c.y + 0.03, radius, 0.034, t0 + j * 0.012);
  }

  /** A dachshund paw print (trefoil heel pad + four toe beans) centred on c, toes toward `yaw`. */
  function addPaw(c, yaw, k, t0) {
    const fx = Math.cos(yaw), fz = Math.sin(yaw);
    const rx = -fz, rz = fx;
    const y = c.y + 0.012;
    addBead(HEEL, c.x - fx * 0.085 * k, y, c.z - fz * 0.085 * k, 0.1 * k, t0, { sy: 0.64, sx: 1 / 1.08, yaw });
    for (const sd of [-1, 1]) {
      addBead(HEEL, c.x + (rx * sd * 0.075 - fx * 0.125) * k, y, c.z + (rz * sd * 0.075 - fz * 0.125) * k, 0.082 * k, t0 + 0.02, { sy: 0.6, sx: 1 / 1.08, yaw });
    }
    const toes = [[-0.17, 0.075], [-0.066, 0.165], [0.066, 0.165], [0.17, 0.075]];
    toes.forEach(([a, b], j) => {
      addBead(TOE, c.x + (rx * a + fx * b) * k, y, c.z + (rz * a + fz * b) * k, 0.058 * k, t0 + 0.05 + j * 0.025, { sy: 0.86, sx: 1.2, yaw: yaw + Math.atan2(a, b + 0.12) });
    });
  }

  /**
   * Crossed dog bones under a victim ("X marks the spot"): two bead bones on the square's diagonals,
   * their shafts tucked under the piece and the knobbly ends poking out at the four corners. A clean,
   * symmetric X, so it can't be mistaken for a ring (the source collar, the legal-move bite rings).
   */
  function addBones(c, t0) {
    const y = c.y + 0.035;
    for (const a of [Math.PI / 4, -Math.PI / 4]) {
      const ax = Math.cos(a), az = Math.sin(a);
      const px = -az, pz = ax; // across the bone
      // one long smooth shaft (a stretched bead: a capsule-like rod), mostly tucked under the victim
      addBead(BONE, c.x, y, c.z, 0.042, t0, { sx: 0.5 / 0.042, sy: 0.85, yaw: a });
      for (const sd of [-1, 1]) {
        for (const kn of [-1, 1]) {
          addBead(BONE, c.x + ax * 0.5 * sd + px * kn * 0.05, y + 0.004, c.z + az * 0.5 * sd + pz * kn * 0.05, 0.062, t0 + 0.08, { sy: 0.8 });
        }
      }
    }
  }

  /** A little crown of beads on the promotion square: a pearl band and five points with ball tips. */
  function addCrown(cx, cy, cz, k, t0, turn = 0.3) {
    const n = 12;
    for (let j = 0; j < n; j++) {
      const a = (j / n) * TAU;
      addBead(CROWN, cx + Math.cos(a) * 0.2 * k, cy + 0.055 * k, cz + Math.sin(a) * 0.2 * k, 0.052 * k, t0 + j * 0.01);
    }
    for (let j = 0; j < 5; j++) {
      const a = (j / 5) * TAU + turn;
      const x = cx + Math.cos(a) * 0.19 * k, z = cz + Math.sin(a) * 0.19 * k;
      addBead(CROWN, x, cy + 0.18 * k, z, 0.048 * k, t0 + 0.06 + j * 0.02, { sy: 2.4 });
      addBead(CROWN, x + Math.cos(a) * 0.02 * k, cy + 0.35 * k, z + Math.sin(a) * 0.02 * k, 0.05 * k, t0 + 0.1 + j * 0.02);
    }
  }

  /** A short stem of beads from the landing spot up to the arrowhead tip; it only shows when the
   * camera is low and the arrowhead lifts clear of the pieces in front (so it never floats). */
  function addStem(x, y, z, t0) {
    for (let j = 0; j < STEM_N; j++) addBead(STEM, x, y, z, 0.072, t0, { u: j }); // u = index up the stem
  }

  /** Bezier handles for one trail (into p0, c1, c2, p1) with a given rise. */
  function shapeTrail(from, to, o, rise) {
    dir.set(to.x - from.x, 0, to.z - from.z);
    const len = dir.length();
    dir.multiplyScalar(1 / len);
    const sx = o.shift ? o.shift.x : 0, sz = o.shift ? o.shift.z : 0;
    const ex = o.endShift ? o.endShift.x : 0, ez = o.endShift ? o.endShift.z : 0;
    p0.set(from.x + dir.x * o.startIn + sx, o.startY, from.z + dir.z * o.startIn + sz);
    p1.set(to.x - dir.x * o.endBack + sx + ex, o.endY, to.z - dir.z * o.endBack + sz + ez);
    const span = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    const hx = (p1.x - p0.x) / span, hz = (p1.z - p0.z) / span;
    const a0 = o.a0 * Math.PI / 180, a1 = o.a1 * Math.PI / 180;
    // handles: the start one sets the rise, the end one the landing; capped so hops never loop back
    const cap = span / (Math.cos(a0) + Math.cos(a1)) * 0.98;
    const d0 = Math.min(cap, rise / Math.sin(a0));
    const d1 = Math.min(cap, Math.max(0.25, (o.startY - o.endY) * 0.5 + rise * 0.8) / Math.sin(a1));
    c1.set(p0.x + hx * Math.cos(a0) * d0, p0.y + Math.sin(a0) * d0, p0.z + hz * Math.cos(a0) * d0);
    c2.set(p1.x - hx * Math.cos(a1) * d1, p1.y + Math.sin(a1) * d1, p1.z - hz * Math.cos(a1) * d1);
    if (o.bow) { // sideways bow (castling: the two trails swing round opposite sides, like a swap icon)
      c1.x += o.bow.x; c1.z += o.bow.z;
      c2.x += o.bow.x; c2.z += o.bow.z;
    }
  }

  /** How far (world units) the current curve's beads dip into any other piece's head room (0 = clear). */
  function intrusion(k) {
    let worst = 0;
    const br = 0.1 * k + 0.05; // biggest bead + a little air
    for (let i = 1; i < 40; i++) {
      bez(v, p0, c1, c2, p1, i / 40);
      for (const b of blockers) {
        if (b.skip) continue;
        const d = Math.hypot(v.x - b.x, v.z - b.z);
        if (d > b.r + br) continue;
        // a rounded cap: full height over the middle, easing down toward the rim
        const e = d < b.r ? 0 : (d - b.r) / br;
        worst = Math.max(worst, b.top + br * Math.sqrt(1 - e * e) - v.y);
      }
    }
    return worst;
  }

  function addTrail(from, to, o) {
    const k = o.scale;
    // the pieces standing on this trail's own squares (the mover, a victim, the castling rook) don't count
    for (const b of blockers) b.skip = Math.hypot(b.x - from.x, b.z - from.z) < 0.3 || Math.hypot(b.x - to.x, b.z - to.z) < 0.3;
    // raise the arc until it clears the heads of the pieces it passes over (never through a neighbour)
    let rise = o.rise;
    for (let it = 0; it < 10; it++) {
      shapeTrail(from, to, o, rise);
      const w = intrusion(k);
      if (w <= 0.002) break;
      rise += w * 1.2 + 0.04;
    }
    let arc = 0;
    p.copy(p0);
    for (let i = 1; i <= 48; i++) {
      bez(v, p0, c1, c2, p1, i / 48);
      arc += v.distanceTo(p);
      p.copy(v);
    }
    const headLen = o.head ? 0.44 * k : 0;
    const usable = Math.max(0.1, arc - headLen - 0.05);
    // beads grow from the source to the arrowhead; the gap between them follows their size, so the
    // small ones near the mover read as a close dotted line rather than loose strays
    const rad = (u) => (0.05 + 0.047 * Math.pow(u, 0.85)) * k;
    const gap = 1.8;
    // scale the spacing so the last bead lands exactly at the end of the usable length
    let nb = 0, run = 0;
    while (run < usable && nb < 44) { run += gap * rad(run / usable); nb++; }
    const fit = usable / run;
    let acc = 0;
    let next = rad(0) * 0.6;
    let placed = 0;
    p.copy(p0);
    for (let i = 1; i <= 300 && placed < 44; i++) {
      bez(v, p0, c1, c2, p1, i / 300);
      acc += v.distanceTo(p);
      p.copy(v);
      while (acc >= next && placed < 44 && next <= usable + 1e-4) {
        const u = clamp01(next / usable);
        const r = rad(u);
        // never draw a bead inside a piece (e.g. where a trail starts beside or lands by one)
        let inside = false;
        for (const b of blockers) {
          if (Math.hypot(v.x - b.x, v.z - b.z) < b.r * 0.95 + r * 0.5 && v.y < b.top + r * 0.3) { inside = true; break; }
        }
        if (!inside) addBead(o.kind, v.x, v.y, v.z, r, o.t0 + u * 0.26, { u, by: p0.y + (p1.y - p0.y) * (i / 300) });
        placed++;
        next += gap * r * fit;
      }
    }
    if (o.head) {
      const h = H.n++;
      H.pos[h].copy(p1);
      bezTan(H.dir[h], p0, c1, c2, p1, 1);
      H.s[h] = 1.55 * k;
      H.lift[h] = o.lift === false ? 0 : 1;
      H.t0[h] = o.t0 + 0.27;
    }
  }

  /** How high the landing must rise for the arrowhead to be seen over the pieces in front of it. */
  function occlusionLift() {
    if (!H.n || !H.lift[0]) return 0;
    const cx = camPos.x, cy = camPos.y, cz = camPos.z;
    const gx = H.pos[0].x, gz = H.pos[0].z, g0 = H.pos[0].y;
    const dx = gx - cx, dz = gz - cz;
    const L2 = dx * dx + dz * dz;
    if (L2 < 1e-6) return 0;
    const L = Math.sqrt(L2);
    let lift = 0;
    for (const b of blockers) {
      // a one-square hop lands right behind the mover; hiding there is fine (it would only stack up)
      if (b.mover && shortHop) continue;
      const t = ((b.x - cx) * dx + (b.z - cz) * dz) / L2;
      if (t <= 0.05 || t >= 1 - 0.3 / L) continue; // only pieces between the camera and the landing
      const lat = Math.abs((b.x - cx) * dz - (b.z - cz) * dx) / L;
      const w = smooth(clamp01((b.r + 0.2 - lat) / 0.16));
      if (w <= 0) continue;
      // the sight line that just grazes this piece's top reaches yAt above the landing
      const yAt = cy + (b.top + 0.05 - cy) / t;
      const need = yAt - g0;
      if (need <= 0) continue;
      // clear it, plus a stretch of stem so the arrowhead visibly stands on something
      lift = Math.max(lift, w * (need + 0.14 * smooth(clamp01(need / 0.1))));
    }
    return Math.min(1.5, lift);
  }

  function writeMatrices(reduced, dt = 0) {
    const age = time - shownAt;
    const flow = (time * 0.85) % 1; // idle: a soft swell rides down the trail toward the target
    // Pieces hiding the landing (low camera, tall pieces in front): the arrowhead rises clear of them
    // and points straight down a bead stem planted on the landing, so the target is never lost.
    const want = occlusionLift();
    liftS = snapLift || reduced ? want : liftS + (want - liftS) * Math.min(1, dt * 5);
    snapLift = false;
    const low = smooth(clamp01(liftS / 0.45)); // 0 = grounded, 1 = standing on the stem
    lean.set(0, 0, 0);
    off.set(0, liftS, 0);
    // a low camera sees arcs side-on: flatten them a little so a long one doesn't wall off the back rank
    v.copy(camPos).sub(goal);
    const sinEl = v.y / Math.max(1e-3, v.length());
    const flat = 0.32 * smooth(clamp01((0.55 - sinEl) / 0.25));
    const spin = reduced ? 0 : time * 0.9;
    const gy = 0.03; // above every block top (the blocks sit at slightly jittered heights round y = 0)
    let tipY = 0;
    if (H.n) {
      const bob = reduced || age < INTRO ? 0 : 0.035 * (0.5 - 0.5 * Math.cos(age * TAU * 0.9));
      tipY = H.pos[0].y + off.y - bob * (1 - low) * 0.5;
    }
    let ns = 0;
    for (let i = 0; i < B.n; i++) {
      const kind = B.kind[i];
      const k = reduced ? 1 : pop(clamp01((age - B.t0[i]) / 0.16));
      let r = B.r[i] * Math.max(0.0001, k);
      if (kind === RING) {
        const a = B.x[i] + spin * 0.35;
        p.set(ring.x + Math.cos(a) * B.z[i], B.y[i], ring.z + Math.sin(a) * B.z[i]);
        if (!reduced && age > INTRO) r *= 1 + 0.12 * Math.max(0, Math.sin(B.x[i] * 2 - time * 3.2)) ** 3;
        q.identity();
        s.setScalar(r);
      } else if (kind === TRAIL || kind === HOP) {
        // lifted: the trail climbs a little higher than the tip so it feeds the arrowhead's back
        const w = kind === TRAIL ? B.u[i] * B.u[i] : 0;
        const y = B.by[i] + (B.y[i] - B.by[i]) * (1 - flat);
        p.set(B.x[i] + off.x * w, y + (off.y + 0.12 * low) * w, B.z[i] + off.z * w);
        // close-ups: cap the big beads' size on screen, so the arc stays a dotted string, not a tube
        r = Math.min(r, (0.04 + 0.0115 * p.distanceTo(camPos)) * Math.max(0.0001, k));
        if (!reduced && age > INTRO) {
          let d = Math.abs(B.u[i] - flow);
          d = Math.min(d, 1 - d);
          r *= 1 + 0.22 * Math.max(0, 1 - d * 7) ** 2;
        }
        q.identity();
        s.setScalar(r);
        // its soft shadow dot on the board: wider and fainter-looking the higher the bead
        if (ns < SHADOW_CAP && k > 0.01) {
          const hgt = Math.max(0, p.y - gy);
          const w2 = r * (2.6 + hgt * 0.9) * Math.max(0.45, 1 - hgt * 0.28);
          m4.makeScale(w2, 1, w2).setPosition(p.x, gy, p.z);
          shadows.setMatrixAt(ns++, m4);
        }
      } else if (kind === STEM) {
        // evenly spaced pearls up to the tip: as many as the height needs, so it never bunches up
        const y0 = B.y[i];
        const hs = Math.max(0, tipY - 0.03 - y0);
        // spaced like the arc's own big beads (just touching), so it reads as part of the same string
        const nv = Math.min(STEM_N, Math.max(1, Math.round(hs / 0.13)));
        p.set(B.x[i] + lean.x, y0 + hs * (B.u[i] + 0.5) / nv, B.z[i] + lean.z);
        r = Math.min(r, (0.03 + 0.009 * p.distanceTo(camPos)) * Math.max(0.0001, k));
        r *= low > 0.02 && B.u[i] < nv ? Math.min(1, low * 2) : 0.0001;
        q.identity();
        s.setScalar(r);
      } else {
        const paw = kind === HEEL || kind === TOE;
        p.set(B.x[i] + (paw ? lean.x : 0), B.y[i], B.z[i] + (paw ? lean.z : 0));
        if (kind === CROWN) {
          // from the far seat a small crown blurs into a teal lump: let it grow up to a third bigger
          const cs = Math.min(1.33, Math.max(1, crownC.distanceTo(camPos) / 8));
          p.sub(crownC).multiplyScalar(cs).add(crownC);
          r *= cs;
        }
        q.setFromAxisAngle(up, -B.yaw[i]);
        s.set(r * B.sx[i], r * B.sy[i], r);
      }
      m4.compose(p, q, s);
      beads.setMatrixAt(i, m4);
    }
    for (let h = 0; h < H.n; h++) {
      const k = reduced ? 1 : pop(clamp01((age - H.t0[h]) / 0.2));
      const bob = reduced || age < INTRO ? 0 : 0.035 * (0.5 - 0.5 * Math.cos(age * TAU * 0.9));
      const lo = low * H.lift[h];
      // lifted: point straight down the stem
      const Y = Yv.copy(H.dir[h]).multiplyScalar(1 - lo);
      Y.y -= lo;
      Y.normalize();
      p.copy(H.pos[h]).addScaledVector(off, H.lift[h]).addScaledVector(Y, -bob * 0.5);
      // face the camera, turning only around the arrow's own axis
      v.copy(camPos).sub(p);
      const camD = v.length();
      Z.copy(v).addScaledVector(Y, -Y.dot(v));
      if (Z.lengthSq() < 1e-8) Z.set(0, 1, 0).addScaledVector(Y, -Y.y);
      Z.normalize();
      X.crossVectors(Y, Z);
      m4.makeBasis(X, Y, Z);
      q.setFromRotationMatrix(m4);
      // close-ups: keep the arrowhead from ballooning on screen (down to 62% up close)
      const near = Math.min(1, Math.max(0.62, camD / 10));
      const sc = Math.max(0.0001, k * H.s[h] * near);
      s.setScalar(sc);
      m4.compose(p, q, s);
      heads.setMatrixAt(h, m4);
      // a contact shadow under the arrowhead's body
      if (ns < SHADOW_CAP && k > 0.01) {
        const hgt = Math.max(0, p.y - gy);
        const w2 = sc * 0.26 * (1 + hgt * 0.5);
        m4.makeScale(w2, 1, w2).setPosition(p.x - Y.x * 0.08 * sc, gy, p.z - Y.z * 0.08 * sc);
        shadows.setMatrixAt(ns++, m4);
      }
    }
    shadows.count = ns;
    beads.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    shadows.instanceMatrix.needsUpdate = true;
  }

  let lastReduced = false;
  return {
    /**
     * from/to: square centres (y = block top). opts:
     *   type          the mover's chess type ('N' jumps high)
     *   moverHeight   its height (the trail rises from its shoulders, so the mover never hides it)
     *   captureHeight the victim's height on `to` (0 = empty square)
     *   captureRadius the victim's base radius (the arrowhead lands just in front of it)
     *   rookHeight    the castling rook's height
     *   promote       pawn reaching the last rank (a crown behind the landing instead of the paw)
     *   epVictim      square centre of a pawn taken en passant (gets the bones)
     *   rook          { from, to } square centres when castling (a small secondary hop)
     */
    show(from, to, opts = {}) {
      B.n = 0;
      H.n = 0;
      goal.copy(to);
      blockers = opts.blockers || [];
      snapLift = true;
      const base = Math.max(from.y, to.y);
      const len = Math.hypot(to.x - from.x, to.z - from.z);
      const mh = opts.moverHeight || 0.9;
      const vh = opts.captureHeight || 0;
      const yaw = Math.atan2(to.z - from.z, to.x - from.x);
      addRing(from, 0.37, 0);
      const knight = opts.type === 'N';
      const fx = (to.x - from.x) / len, fz = (to.z - from.z) / len;
      // The trail rises from just above the mover's head (so it never comes out of a neighbour's
      // head in a close-up); taller pieces get a smaller rise so the arc doesn't tower.
      const startY = base + mh + 0.15;
      const short = len < 1.6;
      shortHop = short;
      // a high arch, rising with the move's length
      let rise = knight ? 1.3 : short ? 0.62 : Math.min(1.4, 0.62 + 0.11 * len);
      rise = Math.max(0.22, rise - Math.max(0, mh - 0.9) * 0.6);
      // landing: the tip touches the near part of the destination square, the paw's heel right under
      // it with the toes fanned out ahead; a capture lands just in front of the victim's base
      const vr = opts.captureRadius || 0.28;
      // capture: the tip sits on the near bevel of the victim's square, between the bones' ends, below
      // its base, so nothing covers its face. Promotion: no arrowhead; the arc drops into the crown.
      const endBack = vh ? vr + 0.2 : opts.promote ? 0 : 0.12;
      const edge = Math.sign(from.z) || 1;
      const castle = !!opts.rook;
      addTrail(from, to, {
        startY, endY: to.y + (opts.promote ? 0.3 : vh ? 0.07 : 0.1), startIn: 0, endBack, scale: 1, kind: TRAIL,
        head: !opts.promote, lift: !vh, t0: 0.05,
        rise: castle ? 0.6 : rise, a0: 84, a1: opts.promote ? 82 : vh ? 40 : short ? 62 : 58, // steeper landings
        // castling: the king's arc bows inward and lands on the inner half of its square
        bow: castle ? { x: 0, z: -edge * 0.5 } : null,
        endShift: castle ? { x: 0, z: -edge * 0.14 } : null,
      });
      if (opts.promote) {
        // the crown is the arrival marker: centred on the square, raised a touch, the arc's last big
        // bead landing in its middle like a gem
        crownC.set(to.x, to.y + 0.05, to.z);
        addCrown(to.x, to.y + 0.05, to.z, 1.15, 0.3, Math.atan2(-fz, -fx) + TAU / 10); // a gap faces the arc
      } else {
        const lx = H.pos[0].x, lz = H.pos[0].z;
        if (vh) addBones(to, 0.33);
        else addPaw({ x: lx + fx * 0.12, y: to.y, z: lz + fz * 0.12 }, yaw, castle ? 1.0 : 1.25, 0.33);
        if (!vh) addStem(lx, to.y + 0.05, lz, 0.3);
      }
      if (opts.epVictim) addBones(opts.epVictim, 0.36);
      if (castle) {
        // the rook scoots low along the outer edge of the rank (the king's arc stays on the inner
        // half), so the paths never cross. It gets a small arrowhead and its own small paw on its square.
        const rf = opts.rook.from, rt = opts.rook.to;
        const rlen = Math.hypot(rt.x - rf.x, rt.z - rf.z);
        const rfx = (rt.x - rf.x) / rlen, rfz = (rt.z - rf.z) / rlen;
        const sh = { x: 0, z: edge * 0.3 };
        addTrail(rf, rt, { startY: base + 0.18, endY: base + 0.08, startIn: 0.0, endBack: 0.06, scale: 0.8, kind: HOP, head: true, lift: false, t0: 0.2, rise: 0.16, a0: 55, a1: 38, shift: sh, bow: { x: 0, z: edge * 0.1 } });
        const ryaw = Math.atan2(rt.z - rf.z, rt.x - rf.x);
        addPaw({ x: H.pos[1].x + rfx * 0.06, y: rt.y, z: H.pos[1].z + rfz * 0.06 }, ryaw, 0.88, 0.42);
      }
      beads.count = B.n;
      heads.count = H.n;
      shownAt = time;
      active = true;
      beads.visible = heads.visible = shadows.visible = true;
      writeMatrices(lastReduced);
    },
    hide() {
      active = false;
      beads.visible = heads.visible = shadows.visible = false;
      beads.count = heads.count = shadows.count = 0;
    },
    get visible() {
      return active;
    },
    update(dt, reduced = false, camera = null) {
      time += dt;
      lastReduced = reduced;
      if (camera) camPos.copy(camera.position);
      if (active) writeMatrices(reduced, dt);
    },
    dispose() {
      for (const m of [beads, heads, shadows]) {
        scene.remove(m);
        m.geometry.dispose();
        m.dispose();
      }
      mat.dispose();
      shadowMat.alphaMap.dispose();
      shadowMat.dispose();
    },
  };
}
