// EyeSystem: every cartoon eye in the game drawn with a handful of InstancedMeshes.
// Eyes sit at GLB eye sockets (socket local +Z = forward, +Y = up) and follow them through the
// skeleton, so bodies can bob and sway. Faces blink (2-6 s), look at a target with clamped,
// damped, saccading gaze, and can squint or jiggle.
//
// Styles: bead (black glossy bead), round (white + iris + pupil + lid in body color),
//         halflid (round with a droopy lid), lash (round + lashes, the Queen),
//         lashlid (lashes on a lowered, sultry lid).
import * as THREE from 'three';

const FWD = new THREE.Vector3(0, 0, 1);
const _UP = new THREE.Vector3(0, 1, 0); // lash cylinders point along +Y (lashlid orients them with this)
const _t2 = new THREE.Vector3(); // lashlid scratch
const SHINE_A = new THREE.Vector3(-0.38, 0.48, 0.79).normalize();
const SHINE_B = new THREE.Vector3(0.32, -0.28, 0.9).normalize();
const _m = new THREE.Matrix4();
const _l = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _t = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _e = new THREE.Euler();

const REST_LID = { round: -1.35, halflid: 0.0, lash: -1.2, lashlid: -0.45, bead: 0, puppy: -0.52 };
// Per-style iris layout (opt-in). A style listed here overrides the default round-eye layout:
//   tall   vertical stretch of the white and lid (default 1.1)
//   iris   [depth, sx, sy, sz]  iris centre at look * r * depth, scale r * (sx, sy, sz)
//   pupil  [depth, sx, sy, sz]  same for the pupil
//   shines [[dir Vector3 (unit, socket space), dist, size], ...]  catch-lights at dir * r * dist, radius r * size
//   lookY  [min, max]  clamps the vertical gaze component (socket space) before damping
// Unlisted styles use DEFAULT_IRIS. Colours are the shared part colours (iris #6a3818, pupil #100806).
const DEFAULT_IRIS = {
  tall: 1.1,
  iris: [0.84, 0.56, 0.6, 0.22],
  pupil: [0.95, 0.3, 0.33, 0.12],
  shines: [[SHINE_A, 1.02, 0.17], [SHINE_B, 1.05, 0.07]],
  lookY: null,
};
const STYLE_IRIS = {
  // halflid (the King): a heavy lid resting just below the eye's equator, the gaze held level-to-low and a larger
  // iris, so its lower half or so and the catch-lights stay visible under the lid.
  halflid: {
    tall: 1.0, // a round eye (a squat one let the iris cover the white and poke through the lid)
    lid: 1.03, // the lid stands just clear of the iris (tighter values let the iris show through it)
    // a smaller, darker iris (visible radius ~0.42 r) so a clear white shows either side of it under the lid,
    // and a round pupil standing on it
    iris: [0.84, 0.43, 0.45, 0.20],
    pupil: [0.97, 0.22, 0.23, 0.10],
    // one catch-light per eye, the same size, upper-outer on the iris, inside its rim and just under the lid
    shines: [[new THREE.Vector3(0.10, 0.14, 0.985).normalize(), 1.09, 0.11]],
    shinesOnLook: true, // catch-lights ride on the iris (same spot on both eyes) instead of fixed in the socket
    shinesMirror: true, // opt-in: shine x is mirrored per eye (x * side), so both sit toward the outer corner
    lookY: [-0.40, -0.28], // a gaze held low (looking down his nose), so the lid crosses only the iris top
    lookX: [-0.05, 0.05], // irises held near centre so the sclera reveal mirrors eye to eye
    irisColor: new THREE.Color('#3A2213'), // dark iris (opt-in per style)
  },
  // puppy (the Knight): a big dark-brown iris over most of the eye with a thin white rim.
  // The lid stays tucked behind the sculpted hood at rest and closes on blinks. irisColor is opt-in (see update()).
  puppy: {
    tall: 1.0,
    iris: [0.60, 0.97, 0.97, 0.42], // the iris fills ~90% of the eye front (only a sliver of white at the corners)
    pupil: [0.95, 0.50, 0.52, 0.12],
    // catch-lights ride on the iris and sit well inside it (no specks on the white); the upper one stays below the lid
    shines: [[new THREE.Vector3(-0.30, 0.30, 0.91).normalize(), 1.08, 0.15],
      [new THREE.Vector3(0.26, -0.26, 0.93).normalize(), 1.08, 0.065]],
    shinesOnLook: true,
    lookY: [-0.10, 0.04], // keeps the iris top under the lowered lid rim
    lookX: [-0.06, 0.06], // both irises held near centre, so they sit level and mirror eye to eye
    irisColor: new THREE.Color('#4E2C15'),
  },
  // lashlid (the Queen): a thin lid hugging the eyeball (lid scale 0.975 instead of 1.01) with a dark lash-line
  // along its rim that thickens into a wing, three tapered flick lashes at the outer corner (see update()), a larger
  // warm iris held level-to-low under the lowered lid, and a strong catch-light below the lid line.
  lashlid: {
    tall: 1.1,
    // a slightly deeper, flatter iris so the lid can hug the eye (lidR 1.06; checked numerically at every look)
    iris: [0.80, 0.58, 0.60, 0.21], // front 1.01 r
    pupil: [0.85, 0.29, 0.31, 0.17], // front 1.02 r: a clean round disc standing on the iris
    // catch-lights ride on the iris (shinesOnLook), so on a 3/4 far eye they stay inside the iris
    shines: [[new THREE.Vector3(-0.26, 0.04, 0.965).normalize(), 1.05, 0.15],
      [new THREE.Vector3(0.22, -0.30, 0.93).normalize(), 1.04, 0.06]],
    shinesOnLook: true,
    lookY: [-0.28, 0.0],
    irisColor: new THREE.Color('#5A2C12'),
    pupilColor: new THREE.Color('#100806'),
    poleFwd: true,
    lid: 1.04, // (lashlid uses lidR instead)
    lidR: 1.06, // lid radius (x r) on the lashlid-only round, soft-finish lid mesh
    liner: [0.10, 0.13, 1.04], // dark inner lid = the lash line: [extra close (rad), outer-corner roll (rad), radius x r]
    linerColor: new THREE.Color('#1A0F0A'),
  },
};
const IRIS_DEFAULT_COLOR = new THREE.Color('#6a3818');   // the shared iris colour, for styles without irisColor
const MAX_LOOK = THREE.MathUtils.degToRad(32);

export class EyeSystem {
  /**
   * `lod`: also build lighter meshes for board-scale views (see setDetail). The showcase (portraits, Meet the
   * Dogs) keeps the full meshes only.
   */
  constructor(scene, { max = 96, lod = false } = {}) {
    this.max = max;
    this.faces = new Set();
    this.target = new THREE.Vector3(0, 6, 10);
    // Full detail: close-ups (portraits, the turntable, the board zoomed right in on a large screen).
    // lidSoft (lashlid, the Queen) has its own round-rimmed, 40-segment lid with a soft satin finish, so the
    // lid reads as skin, not a glossy cap with a stepped rim. Same material type: no new shader program.
    const full = eyeGeometries([22, 14], [16, 10], [12, 8], [8, 6], [22, 7], [40, 10]);
    // Board scale (eyes ~10-40 px across): the same shapes with fewer segments, ~46% fewer eye triangles. Only
    // single edge pixels of the eye outlines move; the silhouettes stay within half a pixel.
    this.geo = { full, lite: lod ? eyeGeometries([16, 10], [12, 8], [10, 6], [6, 4], [16, 6], [24, 8]) : full };
    this.detail = 'full';
    const lash = new THREE.CylinderGeometry(0.06, 0.02, 1, 5, 1);
    lash.translate(0, 0.5, 0);
    // Every part shares ONE shader program: the same material type and features (clearcoat, instance
    // colours, front faces); only uniforms differ. Colours live in the instance colours.
    const glossy = (rough = 0.16, coat = 1, coatRough = 0.04, emissive = 0) => new THREE.MeshPhysicalMaterial({
      color: '#ffffff', roughness: rough, clearcoat: coat, clearcoatRoughness: coatRough,
      emissive: emissive ? '#ffffff' : '#000000', emissiveIntensity: emissive,
    });
    const G = full;
    const dyn = THREE.DynamicDrawUsage;
    this.parts = {
      white: this._im(G.white, glossy(0.22), '#ffffff'),
      iris: this._im(G.iris, glossy(), '#6a3818', dyn), // colour per style, rewritten every frame
      pupil: this._im(G.pupil, glossy(), '#100806'),
      bead: this._im(G.bead, glossy(0.1), '#120a06'),
      lid: this._im(G.lid, glossy(0.34, 1, 0.08), '#ffffff', dyn),
      lidSoft: this._im(G.lidSoft, glossy(0.55, 0.35, 0.42), '#ffffff', dyn, 2), // lashlid lid + liner
      lash: this._im(lash, glossy(0.5, 0.05, 0.5), '#1a0f0a', THREE.StaticDrawUsage, 3), // 3 per eye (lash, lashlid)
      shine: this._im(G.shine, glossy(1, 0.001, 1, 1.6), '#000000'), // unlit-looking catch light
    };
    for (const im of Object.values(this.parts)) scene.add(im);
  }

  /** 'full' or 'lite' meshes for every part (instances, materials and programs are unchanged). */
  setDetail(detail) {
    if (detail === this.detail || !this.geo[detail]) return;
    this.detail = detail;
    const G = this.geo[detail];
    for (const k in G) this.parts[k].geometry = G[k];
  }

  _im(geo, mat, color, colorUsage = THREE.StaticDrawUsage, perEye = 3) {
    const n = this.max * perEye;
    const im = new THREE.InstancedMesh(geo, mat, n);
    im.count = 0;
    im.frustumCulled = false;
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) im.setColorAt(i, c);
    im.instanceColor.setUsage(colorUsage);
    return im;
  }

  /**
   * Register a face. sockets: {eye_L: Object3D, ...}; specs: asset.eyes.
   * Returns a handle: {visible, squint, look (Vector3|null), blinkNow(), jiggle(amount)}
   */
  addFace(sockets, specs, { rng = Math.random } = {}) {
    const eyes = [];
    for (const sp of specs) {
      const socket = sockets[sp.name];
      if (!socket) continue;
      eyes.push({
        socket, r: sp.radius, style: sp.style,
        side: /_R$/.test(sp.name) ? -1 : 1, // +1 = the character's left eye (socket +X is its outer corner)
        lid: new THREE.Color(sp.lid || '#A9482C'),
        look: FWD.clone(),
      });
    }
    const face = {
      eyes, visible: true, squint: 0, look: null, rng,
      nextBlink: 1 + rng() * 4, blinkT: 0, doubleBlink: false,
      saccade: new THREE.Vector3(), nextSaccade: rng() * 2,
      jiggleV: 0, jiggleX: 0,
      blinkNow() { this.blinkT = 1e-4; },
      jiggle(a = 1) { this.jiggleV += 7 * a; },
    };
    this.faces.add(face);
    return face;
  }

  removeFace(face) { this.faces.delete(face); }

  update(dt) {
    const P = this.parts;
    const c = { white: 0, iris: 0, pupil: 0, bead: 0, lid: 0, lidSoft: 0, lash: 0, shine: 0 };
    const k = 1 - Math.exp(-dt * 10);
    for (const f of this.faces) {
      if (!f.visible || f.eyes.length === 0) continue;
      // blink
      f.nextBlink -= dt;
      if (f.nextBlink <= 0 && f.blinkT === 0) {
        f.blinkT = 1e-4;
        f.doubleBlink = f.rng() < 0.18;
        f.nextBlink = 2 + f.rng() * 4;
      }
      let closed = 0;
      if (f.blinkT > 0) {
        f.blinkT += dt / 0.17;
        closed = Math.sin(Math.min(1, f.blinkT) * Math.PI);
        if (f.blinkT >= 1) {
          f.blinkT = f.doubleBlink ? 1e-4 : 0;
          f.doubleBlink = false;
        }
      }
      // gaze saccades
      f.nextSaccade -= dt;
      if (f.nextSaccade <= 0) {
        f.nextSaccade = 0.8 + f.rng() * 2.4;
        f.saccade.set((f.rng() - 0.5) * 1.6, (f.rng() - 0.5) * 0.8, (f.rng() - 0.5) * 1.6);
      }
      // landing jiggle spring
      f.jiggleV += (-f.jiggleX * 260 - f.jiggleV * 14) * dt;
      f.jiggleX += f.jiggleV * dt;
      const jig = THREE.MathUtils.clamp(f.jiggleX, -0.35, 0.35);
      const target = _t.copy(f.look || this.target).add(f.saccade);
      const lidClose = Math.max(closed, f.squint);

      for (const e of f.eyes) {
        const base = e.socket.matrixWorld;
        _inv.copy(base).invert();
        _v.copy(target).applyMatrix4(_inv).normalize();
        const ang = _v.angleTo(FWD);
        if (ang > MAX_LOOK) _v.lerpVectors(FWD, _v, MAX_LOOK / ang).normalize();
        const L = STYLE_IRIS[e.style] || DEFAULT_IRIS;
        if (L.lookY) { _v.y = THREE.MathUtils.clamp(_v.y, L.lookY[0], L.lookY[1]); _v.normalize(); }
        if (L.lookX) { _v.x = THREE.MathUtils.clamp(_v.x, L.lookX[0], L.lookX[1]); _v.normalize(); } // opt-in (halflid, puppy)
        e.look.lerp(_v, k).normalize();
        const r = e.r;
        const sy = 1 + jig * 0.6;
        const sxz = 1 - jig * 0.3;
        if (e.style === 'bead') {
          // beads have no lid: they squash shut for blinks and for squint (dozing)
          this._put(P.bead, c.bead++, base, _p.set(0, 0, 0), null, _s.set(r * sxz, r * sy * (1 - 0.9 * lidClose), r * sxz));
          if (lidClose < 0.5) {
            this._put(P.shine, c.shine++, base, _p.copy(SHINE_A).multiplyScalar(r * 0.86), null, _s.setScalar(r * 0.27));
            this._put(P.shine, c.shine++, base, _p.copy(SHINE_B).multiplyScalar(r * 0.93), null, _s.setScalar(r * 0.11));
          }
          continue;
        }
        const tall = L.tall;
        this._put(P.white, c.white++, base, _p.set(0, 0, 0), null, _s.set(r * sxz, r * tall * sy, r * sxz));
        _q.setFromUnitVectors(FWD, e.look);
        const I = L.iris, U = L.pupil;
        const ii = c.iris++;
        // opt-in (lashlid): turn the sphere poles onto the look axis, so the iris and pupil outlines are round rings
        if (L.poleFwd) _q.multiply(_q3.setFromEuler(_e.set(Math.PI / 2, 0, 0)));
        const pf = !!L.poleFwd;
        this._put(P.iris, ii, base, _p.copy(e.look).multiplyScalar(r * I[0]), _q, _s.set(r * I[1], r * (pf ? I[3] : I[2]), r * (pf ? I[2] : I[3])));
        // instance slots move between faces, so every iris writes its colour (the shared one unless the style opts in)
        if (ii < P.iris.instanceMatrix.count) P.iris.setColorAt(ii, L.irisColor || IRIS_DEFAULT_COLOR);
        _s.set(r * U[1], r * (pf ? U[3] : U[2]), r * (pf ? U[2] : U[3]));
        if (L.pupilColor) { // opt-in (lashlid): the pupil drawn with the finer iris sphere, in its own colour
          const pi = c.iris++;
          this._put(P.iris, pi, base, _p.copy(e.look).multiplyScalar(r * U[0]), _q, _s);
          if (pi < P.iris.instanceMatrix.count) P.iris.setColorAt(pi, L.pupilColor);
        } else this._put(P.pupil, c.pupil++, base, _p.copy(e.look).multiplyScalar(r * U[0]), _q, _s);
        if (L.shinesOnLook) _q2.copy(_q); // keep the look rotation (_put with a null quat resets _q)
        if (L.shinesOnLook && pf) _q2.setFromUnitVectors(FWD, e.look); // lashlid: the look only, not the pole turn
        for (const [dir, dist, size] of L.shines) {
          _p.copy(dir);
          if (L.shinesMirror) _p.x *= e.side; // opt-in (halflid): mirrored per eye, toward the outer corner
          if (L.shinesOnLook) _p.applyQuaternion(_q2); // opt-in: catch-lights ride on the iris
          this._put(P.shine, c.shine++, base, _p.multiplyScalar(r * dist), null, _s.setScalar(r * size));
        }
        // lid: upper hemisphere rotated about local X; rest angle per style, closes on blink
        const rest = REST_LID[e.style] ?? -1.35;
        const ang2 = THREE.MathUtils.lerp(rest, 1.62, lidClose);
        _q.setFromEuler(_e.set(ang2, 0, 0));
        if (e.style === 'lashlid') {
          // the lid and liner use the lashlid-only round, satin lid mesh (radius 1), hugging the eye at lidR
          const lr = L.lidR;
          const li = c.lidSoft++;
          this._put(P.lidSoft, li, base, _p.set(0, 0, 0), _q, _s.set(r * sxz * lr, r * tall * sy * lr, r * sxz * lr));
          if (li < P.lidSoft.instanceMatrix.count) P.lidSoft.setColorAt(li, e.lid);
          // lash line: a dark inner lid shell (radius 1.075 r * liner[2], inside the skin lid, outside the pupil)
          // turned liner[0] rad further shut and rolled liner[1] rad down at the outer corner. Only the crescent
          // below the skin lid's rim shows: one smooth continuous line, hidden at the inner corner, thickening into
          // a wing at the outer corner, and it closes with the lid on blinks. (Was 16 overlapping cones: beaded.)
          const sd = e.side;
          const LN = L.liner;
          _q.setFromAxisAngle(FWD, -sd * LN[1]).multiply(_q3.setFromEuler(_e.set(ang2 + LN[0], 0, 0)));
          const lj = c.lidSoft++;
          this._put(P.lidSoft, lj, base, _p.set(0, 0, 0), _q, _s.set(r * sxz * LN[2], r * tall * sy * LN[2], r * sxz * LN[2]));
          if (lj < P.lidSoft.instanceMatrix.count) P.lidSoft.setColorAt(lj, L.linerColor);
          // flick lashes: three single tapered cones at the outer corner, thick end on the liner, sweeping up/out
          const lidQ = _q2.setFromEuler(_e.set(ang2, 0, 0));
          const R = r * lr;
          for (let i = 0; i < 3; i++) {
            const phi = sd * (0.72 + 0.27 * i);
            const len = r * (0.50 + 0.12 * i);
            _p.set(Math.sin(phi) * R, -0.02 * r, Math.cos(phi) * R).applyQuaternion(lidQ); // on the rim
            _v.set(Math.sin(phi) * (0.55 + 0.20 * i), 0.80, Math.cos(phi) * 0.30).normalize().applyQuaternion(lidQ);
            _p.addScaledVector(_v, len);                           // the cone's thin end is the tip
            _q.setFromUnitVectors(_UP, _t2.copy(_v).negate());
            this._put(P.lash, c.lash++, base, _p, _q, _s.set(r * 0.85, len, r * 0.85));
          }
          continue;
        }
        const li = c.lid++;
        const ls = L.lid ?? 1.01; // per-style lid scale
        this._put(P.lid, li, base, _p.set(0, 0, 0), _q, _s.set(r * sxz * ls, r * tall * sy * ls, r * sxz * ls));
        P.lid.setColorAt(li, e.lid);
        if (e.style === 'lash') {
          // three lashes on the lid's front rim, flicking up and out
          const lidQ = _q2.setFromEuler(_e.set(ang2, 0, 0));
          for (let i = -1; i <= 1; i++) {
            const phi = i * 0.55;
            _p.set(Math.sin(phi) * r * 1.07, 0, Math.cos(phi) * r * 1.07).applyQuaternion(lidQ);
            _p.y *= tall;
            _q.copy(lidQ).multiply(_q3.setFromEuler(_e.set(0.55, 0, -i * 0.5)));
            this._put(P.lash, c.lash++, base, _p, _q, _s.set(r * 0.9, r * 0.6, r * 0.9));
          }
        }
      }
    }
    for (const [name, im] of Object.entries(P)) {
      im.count = Math.min(c[name], im.instanceMatrix.count); // never draw past the buffer
      if (!im.count) continue;
      // upload only the instances drawn this frame (the buffers hold room for every piece on the board)
      upload(im.instanceMatrix, im.count * 16);
      if (im === P.lid || im === P.lidSoft || im === P.iris) upload(im.instanceColor, im.count * 3); // per-frame colours (lid; iris per style)
    }
  }

  _put(im, i, base, pos, quat, scale) {
    if (i >= im.instanceMatrix.count) return;
    _l.compose(pos, quat || _q.identity(), scale);
    _m.multiplyMatrices(base, _l);
    im.setMatrixAt(i, _m);
  }
}

function upload(attr, n) {
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, n);
  attr.needsUpdate = true;
}

/** Unit-radius eye meshes: [widthSegments, heightSegments] per part. iris and bead share one mesh. */
function eyeGeometries(white, mid, small, shine, lid, soft) {
  const S = THREE.SphereGeometry;
  const m = new S(1, ...mid);
  return {
    white: new S(1, ...white),
    iris: m,
    bead: m,
    pupil: new S(1, ...small),
    shine: new S(1, ...shine),
    lid: new S(1.075, ...lid, 0, Math.PI * 2, 0, Math.PI / 2),
    lidSoft: new S(1, ...soft, 0, Math.PI * 2, 0, Math.PI / 2),
  };
}
