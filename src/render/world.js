// World: the 3D scene. It owns the renderer, lights, table, board, pieces (actors), Doggy Bag trays,
// overlays, picking and every gameplay animation. The controller drives it; it never decides rules.
import * as THREE from 'three';
import { createLights, makeEnvironment, setShadowSize, SHADOW_BIAS } from './lights.js';
import { createBoard, squareCenter, squareIndex, SQUARE_NAMES } from './board3d.js';
import { CameraRig } from './cameraRig.js';
import { createMarkers, createBlobShadows } from './markers.js';
import { createHintArrow } from './hint.js';
import { makeTrays } from './trays.js';
import { makeCoords } from './coords.js';
import { parseGlb } from './assets.js';
import { buildPieceAssets, SHADOW_LAYER } from '../pieces/loadGlbAsset.js';
import { makeStandinAsset } from '../pieces/standins.js';
import { EyeSystem } from '../pieces/EyeSystem.js';
import { PieceActor } from '../pieces/PieceActor.js';
import { PIECE_METRICS, TEAM_OF_COLOR, ART_SCALE } from '../pieces/PieceAsset.js';
import { createBadgeKit } from './badges.js';
import { pickShape, raySilhouette } from './pickShapes.js';
import { createKitchen } from './kitchen.js';
import { Post, POST_TIERS } from './post.js';
import { MICRO } from './materials.js';

export const TABLE_Y = -0.42;
const BAG_SCALE = 0.64;
const TRAY_X = 5.3;
// key-light shadow map per tier: the frustum covers the board and both Doggy Bag trays (12.4 units;
// already tight in light space), so 2048 is 6 mm a texel. Softness comes from the filter, not the map:
// radius > 1.5 = 16-tap grid (Regular), > 3.9 = 25-tap tent (Footlong); see lights.js
const SHADOW_TIERS = { lite: { size: 2048, radius: 1.4 }, regular: { size: 2048, radius: 3.2 }, footlong: { size: 2048, radius: 4.4 } };
// Block tints are gentle colour lerps that keep each block's own paint; the shapes in markers.js carry
// the states: a glossy rim on the selected block (a lower echo of it on the hovered one), thin caramel
// inset lines on the last move's squares, and a throbbing ketchup starburst round a king in check.
const TINTS = {
  check: ['#9E0E08', 0.4],
  selected: ['#FFF3D6', 0.14],
  target: ['#FFF6DC', 0.34],
  hover: ['#FFFAEC', 0.22],
  hint: ['#7CC8FF', 0.45],
  lastMove: ['#FFE2B0', 0.05],
};
const TONE = __DEV__ && { neutral: THREE.NeutralToneMapping, agx: THREE.AgXToneMapping, aces: THREE.ACESFilmicToneMapping, none: THREE.NoToneMapping };

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _ndc = new THREE.Vector2();

/** Ray vs vertical cylinder (axis through (cx, cz), y in [y0, y1]). Returns t or Infinity. */
function rayCylinder(ray, cx, cz, y0, y1, r) {
  const ox = ray.origin.x - cx;
  const oz = ray.origin.z - cz;
  const dx = ray.direction.x;
  const dz = ray.direction.z;
  let best = Infinity;
  const a = dx * dx + dz * dz;
  if (a > 1e-9) {
    const b = 2 * (ox * dx + oz * dz);
    const c = ox * ox + oz * oz - r * r;
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      for (const t of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
        if (t <= 0) continue;
        const y = ray.origin.y + ray.direction.y * t;
        if (y >= y0 && y <= y1 && t < best) best = t;
      }
    }
  }
  // top cap
  if (Math.abs(ray.direction.y) > 1e-9) {
    const t = (y1 - ray.origin.y) / ray.direction.y;
    if (t > 0 && t < best) {
      const x = ox + dx * t;
      const z = oz + dz * t;
      if (x * x + z * z <= r * r) best = t;
    }
  }
  return best;
}

// eye detail switch (see World._eyeDetail): a 1512x982 window at 2x sits near 170 at the default zoom and 270
// at full zoom-in, so the closest board view and 4K/5K screens keep full detail
const EYE_FULL_PPU = 210;
const EYE_LITE_PPU = 185;

const TOUCH_PRIMARY = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
const TOUCH_MAX_PIXELS = 2.6e6;

export class World {
  constructor({ canvas, params = null }) { // params: URL flags, debug build only (null in release)
    this.canvas = canvas;
    this.params = params;
    // antialiasing comes from the 4x MSAA scene target in post.js (?nopost renders straight to the canvas)
    const noPost = __DEV__ && !!params?.has('nopost');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: noPost, stencil: false, powerPreference: 'high-performance' });
    renderer.info.autoReset = false; // frame() resets, so renderInfo() counts every pass of a frame
    this.renderScale = Number((__DEV__ && params?.get('scale')) || 1); // ?scale= multiplies the tier's render scale
    this.quality = { tier: 'regular', scale: 1, bloom: true }; // scale: the safety net's step-down
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = __DEV__ ? TONE[params?.get('tm')] ?? THREE.NeutralToneMapping : THREE.NeutralToneMapping;
    renderer.toneMappingExposure = Number((__DEV__ && params?.get('exposure')) || 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.renderer = renderer;
    this.post = new Post(renderer);
    this.post.enabled = !noPost;
    this._css = { w: 0, h: 0 };
    this._applyPixelRatio();
    // a window moved to a screen with another pixel density may not resize: re-fit when the density changes
    // (the query list is kept on the World: an unreferenced one can be collected along with its listener)
    const watchDensity = () => {
      this._densityQuery = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      this._densityQuery?.addEventListener?.('change', () => { this._applyPixelRatio(); watchDensity(); }, { once: true });
    };
    watchDensity();

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#E9CFA8');
    this.scene = scene;
    // the prefiltered environment is built in load(), not here: its ~25 ms of shader work would hold back
    // the loading screen's first paint (this constructor runs inside the page's first script task)
    this.lights = createLights(scene, renderer, { shadowSize: Number((__DEV__ && params?.get('shadow')) || 2048), env: false });
    this.lights.key.shadow.camera.layers.enable(SHADOW_LAYER); // the pieces' merged shadow proxies (loadGlbAsset.js)

    const table = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: '#C08A55', roughness: 0.72 }));
    table.rotation.x = -Math.PI / 2;
    table.position.y = TABLE_Y;
    table.receiveShadow = true;
    table.name = 'table_placeholder';
    scene.add(table);
    this.table = table;

    // near as far out as the room allows (depth precision is set by near: with a 24-bit buffer the step at
    // distance z is ~z^2 / (near * 2^24), almost independent of far). Far reaches the desert backdrop
    // (230-340 units out); clipped, the window would show only the cream clear colour.
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.5, 400);
    this.rig = new CameraRig(this.camera);
    this.eyes = new EyeSystem(scene, { lod: true });
    this.markers = createMarkers(scene);
    this.hintArrow = createHintArrow(scene);
    this.blobs = createBlobShadows(scene);
    this.raycaster = new THREE.Raycaster();

    this.actors = new Map(); // square -> PieceActor on the board
    this.bagged = { w: [], b: [] }; // captured actors by their own color, in capture order
    this.dying = new Set(); // actors poofing away
    // reconcile() bumps the epoch: animations started before it (a move, the victory hops) must not
    // carry on against the new position (undo / new game mid-animation)
    this.epoch = 0;
    this._limbo = new Set(); // capture victims between "bitten" and "landed in the Doggy Bag"
    this.speed = 1;
    this.reduced = false;
    this.tint = { check: null, selected: null, target: null, hover: null, hint: [], lastMove: [] };
    this._tintDirty = true;
    this.time = 0;
    this.frames = 0;
    this.drag = null;
    this.coordsVisible = true;
    this.showcase = null; // set by main.js (src/render/showcase.js)
    this.fx = null; // set by main.js (src/render/fx/index.js)
  }

  // ------------------------------------------------------------------ setup
  async load(piecesGlb, blockGlb, kitchenGlb = null) {
    const [pg, bg, kg] = await Promise.all([parseGlb(piecesGlb), parseGlb(blockGlb), kitchenGlb && !(__DEV__ && this.params?.has('nokitchen')) ? parseGlb(kitchenGlb) : null]);
    if (!this.scene.environment) this._setEnvironment(makeEnvironment(this.renderer));
    this.assets = buildPieceAssets(pg);
    // click/hover silhouettes (~3 ms a model): traced one model per idle moment once loading is done, off
    // the path to the first frame. pickShape() caches, so a pick that comes first just traces its own.
    const todo = [...this.assets.values()];
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 30));
    this.pickShapeMs = 0;
    const trace = () => {
      const a = todo.shift();
      if (!a) return;
      const t0 = performance.now();
      pickShape(a);
      this.pickShapeMs += performance.now() - t0;
      idle(trace);
    };
    idle(trace);
    this.glbKeys = [...this.assets.keys()];
    this.board = createBoard(bg.scene.getObjectByName('block'));
    this.scene.add(this.board.mesh);
    if (kg) {
      this.kitchen = createKitchen(kg, { scene: this.scene });
      this.table.visible = false; // the kitchen brings its own honey-wood table
      this.scene.background = new THREE.Color('#EADFC6');
    }
    makeTrays(this.scene, this.renderer, { tableY: TABLE_Y, trayX: TRAY_X });
    const coords = await makeCoords(this.scene, { tableY: TABLE_Y });
    this.coords = coords.group;
    this.coordSets = coords.sets;
    this.coords.visible = this.coordsVisible;
  }

  /**
   * Compile every program before the first real frame, against the scene target (programs are keyed by
   * the target's colour space and tone mapping). Uses KHR_parallel_shader_compile where available.
   */
  async warmup() {
    const r = this.renderer;
    const t0 = performance.now();
    const jobs = [];
    // the pieces spawn after this, so stand one of each model in the scene while it compiles: otherwise
    // their skinned programs compile synchronously on the first frame they're drawn in (a ~35 ms stall)
    const stand = new THREE.Group();
    const detached = []; // [proxy, parent]
    for (const a of this.assets?.values() ?? []) {
      const o = a.instantiate().object;
      // the merged shadow proxies are only drawn by the shadow pass (layer 1), but compile() takes every
      // object in the tree, visible or not: leave them out or they add a main-pass program nobody uses
      const proxies = [];
      o.traverse((m) => { if (m.userData.shadowOnly) proxies.push(m); });
      for (const m of proxies) { detached.push([m, m.parent]); m.removeFromParent(); }
      stand.add(o);
    }
    this.scene.add(stand);
    r.setRenderTarget(this.post.enabled ? this.post.target : null);
    jobs.push(r.compileAsync(this.scene, this.camera));
    if (this.showcase?.scene) jobs.push(r.compileAsync(this.showcase.scene, this.showcase.camera));
    r.setRenderTarget(null);
    // (compileAsync gathers the scene's materials synchronously above, so the stand-ins can leave now
    // rather than show up in a frame drawn while the programs finish)
    this.scene.remove(stand);
    await Promise.all(jobs).catch(() => {});
    this._warmShadowPass(stand, detached);
    stand.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.dispose(); });
    this.warmupMs = Math.round(performance.now() - t0);
  }

  /**
   * compileAsync doesn't cover the shadow pass's depth programs (the skinned shadow proxies' above all), which
   * then compiled on the first frame with pieces. Draw the shadow map once with the stand-ins in place (their
   * proxies back on), from a camera that sees only the lights (all of them: light counts are part of every program's key), into a 1x1 target: the main pass draws
   * nothing and the canvas is untouched. Synchronous, so no frame sees the stand-ins; the next frame redraws
   * the map without them.
   */
  _warmShadowPass(stand, detached) {
    const r = this.renderer;
    const WARM_LAYER = 31;
    for (const [m, parent] of detached) parent.add(m);
    this.scene.add(stand);
    const cam = new THREE.PerspectiveCamera();
    cam.layers.set(WARM_LAYER); // the main pass collects lights only from the camera's layers
    const lights = [];
    this.scene.traverse((o) => { if (o.isLight) { lights.push([o, o.layers.mask]); o.layers.enable(WARM_LAYER); } });
    const rt = new THREE.WebGLRenderTarget(1, 1);
    const prev = r.getRenderTarget();
    try {
      r.setRenderTarget(rt);
      r.shadowMap.needsUpdate = true;
      r.render(this.scene, cam);
    } catch { /* only a head start: the first frame compiles whatever is left */ } finally {
      r.setRenderTarget(prev);
      for (const [l, mask] of lights) l.layers.mask = mask;
      this.scene.remove(stand);
      rt.dispose();
      r.shadowMap.needsUpdate = true;
    }
  }

  /** After a lost GPU context comes back: three re-creates GPU resources lazily; we redo the rest. */
  onContextRestored() {
    // the prefiltered environment lived only on the GPU
    const old = this.scene.environment;
    this._setEnvironment(makeEnvironment(this.renderer));
    old?.dispose();
    this.renderer.shadowMap.needsUpdate = true;
    this._tintDirty = true;
    this.post.onContextRestored();
    this._applyPixelRatio();
  }

  /** Image-based lighting for the table scene and the showcase studio (Meet the Dogs, portraits). */
  _setEnvironment(env) {
    this.scene.environment = env;
    if (this.showcase?.scene) this.showcase.scene.environment = env;
    this.lights.env = env;
  }

  /** The kitchen prop under a client point (dog, clock, neon…), or null. */
  pickProp(clientX, clientY) {
    if (!this.kitchen) return null;
    return this.kitchen.pick(this._ray(clientX, clientY));
  }

  getAsset(type, color) {
    const key = `${type}_${TEAM_OF_COLOR[color]}`;
    // stand-in pieces (no model for this key) exist only in the debug build
    if (__DEV__ && !this.assets.has(key)) this.assets.set(key, makeStandinAsset(type, TEAM_OF_COLOR[color]));
    return this.assets.get(key);
  }

  spawn(type, color) {
    // Corn Dog Mode (Konami egg): every chess piece wears the corndog, sized to its rank, with a badge
    const corn = this.cornDog && 'KQRBNP'.includes(type) && this.assets.has(`C_${TEAM_OF_COLOR[color]}`);
    const asset = this.getAsset(corn ? 'C' : type, color);
    const a = new PieceActor(asset, this.eyes, {
      speed: this.speed,
      as: corn ? type : null,
      baseScale: corn ? PIECE_METRICS[type].height / (asset.metrics?.height || 1.16) : 1,
    });
    a.reduced = this.reduced;
    // gesture puffs from the idles (rook squirt, bishop sizzle, queen kiss, king bonk)
    a.onIdleFx = (name, socket) => this.fx?.gesture?.(name, a, socket);
    if (corn) this._wearBadge(a);
    this.scene.add(a.object);
    return a;
  }
  /** A letter medallion on the corndog's badge socket, facing the way the piece faces. */
  _wearBadge(a) {
    const sock = a.sockets.badge;
    if (!sock) return;
    this._badges ??= createBadgeKit();
    a.object.updateWorldMatrix(true, true);
    const qs = sock.getWorldQuaternion(new THREE.Quaternion());
    const qr = a.object.getWorldQuaternion(new THREE.Quaternion());
    const rel = sock.getWorldScale(new THREE.Vector3()).x / Math.max(1e-6, a.object.getWorldScale(new THREE.Vector3()).x);
    const holder = new THREE.Object3D();
    holder.quaternion.copy(qs.invert().multiply(qr)); // root-aligned: +Z = the piece's front
    holder.scale.setScalar(1 / Math.max(1e-6, rel));
    const r = (sock.userData.badge_radius ?? 0.075) * ART_SCALE;
    // front, plus a twin on the back: armies face off, so you mostly see your own pieces from behind.
    // The badge socket sits ~0.153 (design) in front of the batter's axis.
    const axis = 0.153 * ART_SCALE;
    for (const back of [false, true]) {
      const m = new THREE.Mesh(this._badges.geo[a.color][a.type], this._badges.mat);
      m.scale.set(r, r, 1);
      m.position.z = back ? -2 * axis - 0.03 : 0.014; // just proud of the round batter
      if (back) m.rotation.y = Math.PI;
      holder.add(m);
    }
    sock.add(holder);
  }

  /** Corn Dog Mode on/off: every piece (board and Doggy Bag) pops into the other costume. */
  setCornDog(on) {
    if (!this.assets || !this.board) return false; // still loading
    on = !!on && this.assets.has('C_mustard') && this.assets.has('C_ketchup');
    if (on === !!this.cornDog || this.busy) return false;
    this.cornDog = on;
    if (on) this.cornFound = true; // unlocks the secret menu in Meet the Dogs (this session)
    const swap = (old) => {
      const n = this.spawn(old.type, old.color);
      n.slot = old.slot;
      n.place(old.home, old.scaleGoal);
      n.yaw = n.yawGoal = old.yaw;
      n.lift = old.lift;
      n.slump = old.slump;
      n.topple = old.topple;
      n.tremble = old.tremble;
      old._dozeFx?.stop();
      old.dispose(this.scene);
      n.popIn({ duration: 0.42, delay: Math.random() * 0.3, scale: old.scaleGoal });
      return n;
    };
    for (const [sq, a] of this.actors) this.actors.set(sq, swap(a));
    for (const c of ['w', 'b']) this.bagged[c] = this.bagged[c].map(swap);
    if (this._checkSq) this.setCheck(this._checkSq); // the sweat follows the new king
    this._tintDirty = true;
    this.renderer.shadowMap.needsUpdate = true;
    return true;
  }


  setSpeed(speed, reduced) {
    this.speed = speed;
    this.reduced = reduced;
    for (const a of this.allActors()) {
      a.speed = speed;
      a.reduced = reduced;
    }
  }

  *allActors() {
    yield* this.actors.values();
    yield* this.bagged.w;
    yield* this.bagged.b;
    yield* this.dying;
    yield* this._limbo;
  }

  squarePos(sq, out = new THREE.Vector3()) {
    return squareCenter(squareIndex(sq), out, this.board.squareTopY);
  }

  /** Slot in the Doggy Bag for the index-th captured piece of `color`. Trays sit on the capturer's right. */
  bagPos(color, index, out = new THREE.Vector3()) {
    const row = Math.floor(index / 2);
    const col = index % 2;
    if (color === 'b') return out.set(TRAY_X - 0.3 + col * 0.6, TABLE_Y + 0.05, 3.45 - row * 0.98);
    return out.set(-TRAY_X + 0.3 - col * 0.6, TABLE_Y + 0.05, -3.45 + row * 0.98);
  }

  setCoordsVisible(on) {
    this.coordsVisible = on;
    if (this.coords) this.coords.visible = on;
  }

  // ------------------------------------------------------------------ view <-> position
  /**
   * Make the view match a position.
   * pieces: [{square, type, color}]; captured: {w: [types], b: [types]} off-board pieces in capture order.
   * Moves the nearest matching actor, tumbles leftovers into the bag, poofs extras, pops in missing ones.
   */
  reconcile(pieces, captured = { w: [], b: [] }, { animate = true, stagger = true } = {}) {
    this.epoch++;
    // a victim caught mid-capture rejoins the pool (otherwise it would be stranded and duplicated)
    const pool = new Set([...this.actors.values(), ...this.bagged.w, ...this.bagged.b, ...this._limbo]);
    this._limbo.clear();
    const nextBoard = new Map();
    const nextBag = { w: [], b: [] };
    const jobs = [];
    const pendingBoard = [];
    for (const p of pieces) {
      const T = p.type.toUpperCase();
      const a = this.actors.get(p.square);
      if (a && pool.has(a) && a.type === T && a.color === p.color && !a.dragging) {
        pool.delete(a);
        nextBoard.set(p.square, a);
        if (a.slot !== 'board' || a._scale < 0.99 || a.home.distanceToSquared(this.squarePos(p.square, _v)) > 1e-6) {
          jobs.push({ a, kind: 'move', to: this.squarePos(p.square) });
        }
      } else pendingBoard.push({ ...p, T });
    }
    const pendingBag = [];
    for (const c of ['w', 'b']) {
      const want = (captured[c] || []).map((t) => t.toUpperCase());
      const have = this.bagged[c].filter((a) => pool.has(a));
      for (let i = 0; i < want.length; i++) {
        const j = have.findIndex((a) => a.type === want[i]);
        if (j >= 0) {
          const a = have.splice(j, 1)[0];
          pool.delete(a);
          nextBag[c][i] = a;
          const to = this.bagPos(c, i);
          if (a.home.distanceToSquared(to) > 1e-6) jobs.push({ a, kind: 'shuffle', to });
        } else pendingBag.push({ color: c, index: i, T: want[i] });
      }
    }
    for (const p of pendingBoard) {
      const to = this.squarePos(p.square);
      let best = null;
      let bestD = Infinity;
      for (const a of pool) {
        if (a.type !== p.T || a.color !== p.color) continue;
        const d = a.home.distanceTo(to) + (a.slot === 'bag' ? 50 : 0);
        if (d < bestD) { bestD = d; best = a; }
      }
      if (best) {
        pool.delete(best);
        nextBoard.set(p.square, best);
        jobs.push({ a: best, kind: best.slot === 'bag' ? 'unbag' : 'move', to });
      } else {
        const a = this.spawn(p.T, p.color);
        nextBoard.set(p.square, a);
        jobs.push({ a, kind: 'spawn', to, scale: 1 });
      }
    }
    for (const b of pendingBag) {
      const to = this.bagPos(b.color, b.index);
      let best = null;
      for (const a of pool) if (a.type === b.T && a.color === b.color) { best = a; break; }
      if (best) {
        pool.delete(best);
        nextBag[b.color][b.index] = best;
        jobs.push({ a: best, kind: 'bag', to });
      } else {
        const a = this.spawn(b.T, b.color);
        nextBag[b.color][b.index] = a;
        jobs.push({ a, kind: 'spawn', to, scale: BAG_SCALE });
      }
    }
    for (const a of pool) jobs.push({ a, kind: 'poof' });

    this.actors = nextBoard;
    this.bagged = nextBag;
    for (const a of this.actors.values()) a.slot = 'board';
    for (const c of ['w', 'b']) for (const a of this.bagged[c]) a.slot = 'bag';
    this._tintDirty = true;

    const ps = [];
    for (const j of jobs) {
      const { a } = j;
      a.dragging = false;
      a.lift = 0;
      const delay = animate && stagger && j.to ? Math.min(0.5, (Math.abs(j.to.x) + Math.abs(j.to.z)) * 0.02) * (j.kind === 'move' ? 1 : 0.5) : 0;
      if (j.kind === 'poof') {
        this.dying.add(a);
        const done = () => { this.dying.delete(a); a.dispose(this.scene); };
        if (animate) ps.push(a.poof().then(done)); else done();
        continue;
      }
      if (!animate) {
        a.place(j.to, j.kind === 'bag' || j.kind === 'shuffle' || (j.kind === 'spawn' && j.scale < 1) ? BAG_SCALE : (j.scale ?? 1));
        a.faceHome(true);
        continue;
      }
      if (j.kind === 'spawn') {
        a.place(j.to, j.scale);
        a.faceHome(true);
        ps.push(a.popIn({ scale: j.scale, delay }));
      } else if (j.kind === 'bag') {
        ps.push(a.tumbleTo(j.to, { scale: BAG_SCALE, delay }));
      } else if (j.kind === 'unbag') {
        ps.push(a.hopTo(j.to, { scale: 1, height: 1.3, delay }));
      } else if (j.kind === 'shuffle') {
        ps.push(a.hopTo(j.to, { scale: BAG_SCALE, height: 0.3, delay }));
      } else {
        ps.push(a.hopTo(j.to, { scale: 1, delay }));
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
    return Promise.all(ps);
  }

  /**
   * Animate one move that the rules already accepted. events(name, data) fires at key moments:
   * 'hop' {actor}, 'land' {actor, square}, 'capture' {square, victim, attacker}, 'castle', 'promote' {square}.
   */
  async animateMove(mi, events = () => {}, { small = false } = {}) {
    const a = this.actors.get(mi.from);
    if (!a) return false;
    const ep = this.epoch;
    const to = this.squarePos(mi.to);
    this.actors.delete(mi.from);
    let victim = null;
    if (mi.captured) {
      const capSq = mi.captureSquare || mi.to;
      victim = this.actors.get(capSq) || null;
      if (victim) {
        this.actors.delete(capSq);
        this._limbo.add(victim);
      }
    }
    this.actors.set(mi.to, a);
    this._tintDirty = true;
    const ps = [];
    const fromDrag = a.dragging || small;
    a.dragging = false;
    a.lift = 0;
    const dist = Math.hypot(to.x - a.object.position.x, to.z - a.object.position.z);
    const isKnight = a.type === 'N';
    const hopOpts = {
      spin: isKnight && !fromDrag ? Math.PI * 2 : 0,
      height: fromDrag ? 0.18 : isKnight ? 0.75 + dist * 0.12 : null,
      duration: fromDrag ? 0.2 : null,
      onLand: () => {
        if (ep !== this.epoch) return; // superseded (undo / new game): no bite, no effects
        events('land', { actor: a, square: mi.to });
        if (victim) {
          this._limbo.delete(victim);
          a.cue('capture');
          const c = victim.color;
          const idx = this.bagged[c].length;
          this.bagged[c].push(victim);
          victim.slot = 'bag';
          victim.tumbleTo(this.bagPos(c, idx), { scale: BAG_SCALE });
          events('capture', { square: mi.captureSquare || mi.to, victim, attacker: a });
        }
      },
    };
    events('hop', { actor: a, knight: isKnight });
    if (victim && !this.reduced) victim.tremble = 1;
    ps.push(a.hopTo(to, hopOpts));
    if (mi.castle && mi.rookFrom && mi.rookTo) {
      const r = this.actors.get(mi.rookFrom);
      if (r) {
        this.actors.delete(mi.rookFrom);
        this.actors.set(mi.rookTo, r);
        events('castle', { king: a, rook: r });
        a.cue('castle');
        r.cue('castle');
        ps.push(r.hopTo(this.squarePos(mi.rookTo), { height: 1.0, delay: 0.1 }));
      }
    }
    await Promise.all(ps);
    if (victim) victim.tremble = 0;
    if (ep !== this.epoch) return true;
    if (mi.promotion) {
      const T = mi.promotion.toUpperCase();
      this.dying.add(a);
      await a.poof({ duration: 0.22 });
      this.dying.delete(a);
      if (ep !== this.epoch) return true; // reconcile already re-homed this pawn
      a.dispose(this.scene);
      const n = this.spawn(T, mi.color);
      n.place(to, 1);
      n.faceHome(true);
      n.slot = 'board';
      this.actors.set(mi.to, n);
      events('promote', { square: mi.to, actor: n });
      n.cue('promote');
      await n.popIn({ duration: 0.5 });
    }
    this.renderer.shadowMap.needsUpdate = true;
    return true;
  }

  // ------------------------------------------------------------------ dragging
  beginDrag(sq) {
    const a = this.actors.get(sq);
    if (!a || a.busy) return false;
    a.dragging = true;
    this.drag = { a, sq };
    return true;
  }

  /** Move the dragged piece under the pointer; returns the board square under it (or null). */
  dragTo(clientX, clientY) {
    if (!this.drag) return null;
    const ray = this._ray(clientX, clientY);
    const y = 0.0;
    if (Math.abs(ray.direction.y) < 1e-6) return null;
    const t = (y - ray.origin.y) / ray.direction.y;
    if (t <= 0) return null;
    const x = THREE.MathUtils.clamp(ray.origin.x + ray.direction.x * t, -4.3, 4.3);
    const z = THREE.MathUtils.clamp(ray.origin.z + ray.direction.z * t, -4.3, 4.3);
    const a = this.drag.a;
    const p = a.object.position;
    const k = 0.55;
    p.x += (x - p.x) * k;
    p.z += (z - p.z) * k;
    p.y += (0.42 - p.y) * 0.4;
    const lean = THREE.MathUtils.clamp((x - p.x) * 0.6, -0.35, 0.35);
    a.lean = lean;
    return this.squareAt(x, z);
  }

  /** Drop without moving: the piece hops back home. */
  cancelDrag() {
    if (!this.drag) return;
    const { a } = this.drag;
    this.drag = null;
    a.dragging = false;
    a.lean = 0;
    a.hopTo(a.home.clone(), { height: 0.22, duration: 0.24 });
  }

  endDrag() {
    if (this.drag) this.drag.a.lean = 0;
    this.drag = null;
  }

  // ------------------------------------------------------------------ picking + projection
  _ray(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    _ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(_ndc, this.camera);
    return this.raycaster.ray;
  }

  squareAt(x, z) {
    const f = Math.floor(x + 4);
    const rk = Math.floor(4 - z);
    if (f < 0 || f > 7 || rk < 0 || rk > 7) return null;
    return SQUARE_NAMES[rk * 8 + f];
  }

  /**
   * What's under a client point: every piece whose silhouette the ray touches (nearest first),
   * plus the board square under it. pieceSq is the nearest piece of any team; the controller's
   * resolvePick() decides which of the hits count in the current state.
   */
  pick(clientX, clientY) {
    const ray = this._ray(clientX, clientY);
    const hits = [];
    for (const [sq, a] of this.actors) {
      if (a.dragging || !a.object.visible) continue;
      const t = a.asset.template ? raySilhouette(ray, a) : this._columnHit(ray, a);
      if (t < Infinity) hits.push({ sq, t });
    }
    hits.sort((x, y) => x.t - y.t);
    let planeSq = null;
    if (Math.abs(ray.direction.y) > 1e-6) {
      const t = (0 - ray.origin.y) / ray.direction.y;
      if (t > 0) planeSq = this.squareAt(ray.origin.x + ray.direction.x * t, ray.origin.z + ray.direction.z * t);
    }
    return { pieceSq: hits[0]?.sq ?? null, planeSq, hits };
  }

  /** Fallback for stand-in models (no mesh to trace): a pedestal disc and a slimmer body column. */
  _columnHit(ray, a) {
    const m = PIECE_METRICS[a.type];
    const p = a.object.position;
    const k = a._scale;
    return Math.min(
      rayCylinder(ray, p.x, p.z, p.y - 0.05, p.y + m.pedestalH * k, m.baseRadius * 1.05 * k),
      rayCylinder(ray, p.x, p.z, p.y + m.pedestalH * k, p.y + m.height * k, m.bodyRadius * 1.15 * k),
    );
  }

  projectToClient(v) {
    const r = this.canvas.getBoundingClientRect();
    _v2.copy(v).project(this.camera);
    return { x: r.left + ((_v2.x + 1) / 2) * r.width, y: r.top + ((1 - _v2.y) / 2) * r.height, visible: _v2.z < 1 };
  }

  squareToClient(sq) {
    return this.projectToClient(this.squarePos(sq, _v));
  }

  /** A visible client point on a piece (first unoccluded spot from its middle up), or the square center. */
  pieceToClient(sq) {
    const a = this.actors.get(sq);
    if (!a) return this.squareToClient(sq);
    const m = PIECE_METRICS[a.type];
    let first = null;
    for (const f of [0.45, 0.6, 0.75, 0.88, 0.3, 0.15]) {
      const p = this.projectToClient(_v.copy(a.object.position).setY(a.object.position.y + m.height * f));
      first ??= p;
      if (this.pick(p.x, p.y).pieceSq === sq) return p;
    }
    return first;
  }

  // ------------------------------------------------------------------ highlights + markers
  setTint(layer, value) {
    this.tint[layer] = value;
    this._tintDirty = true;
  }

  /** targets: MoveInfo[] for the selected piece */
  showTargets(fromSq, targets) {
    const items = [];
    const seen = new Set();
    for (const m of targets) {
      if (seen.has(m.to)) continue;
      seen.add(m.to);
      const p = this.squarePos(m.to);
      items.push({ sq: m.to, x: p.x, y: p.y, z: p.z, capture: !!m.captured });
    }
    const o = fromSq ? this.squarePos(fromSq) : null;
    this.markers.show(items, o);
  }

  clearTargets() {
    this.markers.clear();
  }

  setLift(sq, amount) {
    const a = sq && this.actors.get(sq);
    for (const b of this.actors.values()) if (b !== a && b.lift) b.lift = 0;
    if (a) a.lift = amount;
  }

  showHint(from, to) {
    // the trail adapts to the move: knights jump high, captures get a chomp and a hovering arrowhead,
    // promotions a crown, en passant a chomp round the pawn taken, castling a small hop for the rook
    // (the hinted move is the king's two-step)
    const a = this.actors.get(from);
    const victim = this.actors.get(to);
    const h = (x) => (x ? (PIECE_METRICS[x.type]?.height ?? 1) * (x._scale || 1) : 0);
    const opts = {
      type: a?.type ?? null, moverHeight: h(a) || 0.9, captureHeight: h(victim),
      captureRadius: victim ? (PIECE_METRICS[victim.type]?.baseRadius ?? 0.28) * (victim._scale || 1) : 0,
      promote: false, epVictim: null, rook: null, rookHeight: 0,
      // the pieces' head room: the arc climbs over the others, and the arrowhead rises on a stem when
      // any of them (the mover too) would hide the landing from the camera
      blockers: [],
    };
    for (const [sq, b] of this.actors) {
      const c = this.squarePos(sq);
      const m = PIECE_METRICS[b.type];
      opts.blockers.push({ x: c.x, z: c.z, top: c.y + h(b), r: (m?.hitRadius ?? 0.3) * (b._scale || 1), mover: b === a, skip: false });
    }
    if (a?.type === 'P') {
      if (to[1] === '8' || to[1] === '1') opts.promote = true;
      const ep = to[0] + from[1];
      if (!victim && from[0] !== to[0] && this.actors.get(ep)?.type === 'P') opts.epVictim = this.squarePos(ep);
    }
    if (a?.type === 'K' && from[1] === to[1] && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) {
      const r = from[1];
      const [rf, rt] = to[0] === 'g' ? ['h' + r, 'f' + r] : ['a' + r, 'd' + r];
      const rook = this.actors.get(rf);
      if (rook?.type === 'R') {
        opts.rook = { from: this.squarePos(rf), to: this.squarePos(rt) };
        opts.rookHeight = h(rook);
      }
    }
    this.hintArrow.show(this.squarePos(from), this.squarePos(to), opts);
    // no block tint: blue over the red/yellow squares turned purple/grey and read like a debug overlay;
    // the trail, collar and landing marks carry the hint on their own
    this.setTint('hint', []);
    a?.cue('hint');
  }

  hideHint() {
    this.hintArrow.hide();
    this.setTint('hint', []);
  }

  _updateTints() {
    if (!this.board) return;
    // static tints (the check burst in markers.js does the throbbing), so this only runs when dirty
    if (!this._tintDirty) return;
    this._tintDirty = false;
    const T = this.tint;
    const at = (sq, k = 0) => (sq ? this.squarePos(sq, ((this._tintPos ||= [new THREE.Vector3(), new THREE.Vector3()])[k])) : null);
    this.markers.setCheck(at(T.check));
    this.markers.setSelected(at(T.selected));
    this.markers.setHoverSquare(at(T.target || T.hover));
    this.markers.setLastMove(at(T.lastMove[0]), at(T.lastMove[1], 1));
    const layer = new Array(64).fill(null);
    const put = (sq, name, amount = null) => {
      if (!sq) return;
      const i = squareIndex(sq);
      if (!layer[i]) layer[i] = [TINTS[name][0], amount ?? TINTS[name][1]];
    };
    put(T.check, 'check');
    put(T.selected, 'selected');
    put(T.target, 'target');
    put(T.hover, 'hover');
    for (const s of T.hint) put(s, 'hint');
    for (const s of T.lastMove) put(s, 'lastMove');
    for (let i = 0; i < 64; i++) {
      const l = layer[i];
      this.board.setTint(i, l ? l[0] : null, l ? l[1] : 0, false);
    }
    this.board.commitTints();
  }

  // ------------------------------------------------------------------ moods
  setCheck(kingSq) {
    const prev = this._checkSq;
    this._checkSq = kingSq || null;
    this.setTint('check', kingSq || null);
    const k = kingSq ? this.actors.get(kingSq) : null;
    if (k) {
      if (!this.reduced) k.shake = 1;
      if (prev !== kingSq) k.cue('check');
      this.fx?.checkStart(k); // sweat drops until the check is resolved
    } else {
      this.fx?.checkStop();
    }
  }

  /** Everyone still standing on `color`'s side hangs their head (checkmate / resignation). */
  defeat(color) {
    for (const a of this.actors.values()) if (a.color === color && !a.topple) a.cue('defeat');
  }

  /** One-shot reaction on every piece on the board (optionally one side only). */
  cueAll(name, color = null) {
    for (const a of this.actors.values()) if (!color || a.color === color) a.cue(name);
  }

  /** Nod off (Zzz rising from the head) until wake(). Returns false if already dozing. */
  doze(a) {
    if (!a || a.doze || a.slot !== 'board') return false;
    a.doze = 1;
    a._dozeFx = this.fx?.doze(a) ?? null;
    return true;
  }

  /** Wake every dozer (a startled jolt). Returns how many were asleep. */
  wakeAll() {
    let n = 0;
    for (const a of this.allActors()) {
      if (!a.doze) continue;
      a.doze = 0;
      a._dozeFx?.stop();
      a._dozeFx = null;
      a.cue('wake'); // idles.js jolts the eyes (face.jiggle) on this cue
      n++;
    }
    if (n) this.fx?.wakeAll();
    return n;
  }

  get dozing() {
    for (const a of this.actors.values()) if (a.doze) return true;
    return false;
  }

  topple(kingSq) {
    const k = this.actors.get(kingSq);
    if (k) k.topple = 1;
  }

  celebrate(color) {
    let i = 0;
    for (const [sq, a] of this.actors) {
      if (a.color !== color || a.busy) continue;
      const delay = 0.08 * (i++ % 8) + Math.random() * 0.2;
      const home = this.squarePos(sq);
      a.cue('cheer');
      const ep = this.epoch;
      a.hopTo(home, { height: 0.5 + Math.random() * 0.3, delay, duration: 0.38 })
        .then(() => { if (ep === this.epoch && this.actors.get(sq) === a) a.hopTo(home, { height: 0.35, duration: 0.32 }); });
    }
  }

  slumpAll(on) {
    for (const a of this.actors.values()) a.slump = on ? 1 : 0;
  }

  resetMoods() {
    for (const a of this.allActors()) {
      a.slump = 0;
      a.topple = 0;
      a.shake = 0;
      a.tremble = 0;
      if (a.doze) {
        a.doze = 0;
        a._dozeFx?.stop();
        a._dozeFx = null;
      }
    }
    this._checkSq = null;
    this.setTint('check', null);
    this.fx?.checkStop();
  }

  /** Everyone looks at the piece on `sq` (null: back to the camera). */
  setGaze(sq) {
    const sel = sq && this.actors.get(sq);
    for (const a of this.actors.values()) {
      if (!sel || a === sel) a.face.look = null;
      else a.face.look = sel.socketWorld('chest', new THREE.Vector3());
    }
  }

  /** Illegal because of check: the king shakes and its block flashes. */
  flashKing(sq) {
    const k = this.actors.get(sq);
    if (k && !this.reduced) k.shake = 1;
    if (k) k.face.jiggle(1);
    this.setTint('check', sq);
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => {
      if (this.tint.check === sq && !this._checkSq) this.setTint('check', null);
    }, 900);
  }

  setThreatened(squares) {
    const set = new Set(squares || []);
    for (const [sq, a] of this.actors) {
      const on = set.has(sq);
      if (on && !a._threat) a.cue('threatened');
      a._threat = on;
      a.tremble = on && !this.reduced ? 0.6 : 0;
    }
  }

  // ------------------------------------------------------------------ per frame
  resize(width, height, slot, opts = {}) {
    const size = this.renderer.getSize(_ndc);
    const sizeChanged = size.x !== width || size.y !== height;
    this._css.w = width;
    this._css.h = height;
    if (sizeChanged) this.renderer.setSize(width, height, false);
    this._applyPixelRatio(); // also catches a new display scale at the same CSS size (returns early if nothing changed)
    // a pure layout change (same window, new slot) glides; window resizes snap
    this.rig.setViewport(width, height, slot, { animate: !sizeChanged && !!opts.animate });
  }

  // ------------------------------------------------------------------ quality (Grill Power)
  /** tier: 'lite' | 'regular' | 'footlong'; scale: extra render-scale factor (safety net); bloom on/off. */
  setQuality({ tier = this.quality.tier, scale = this.quality.scale, bloom = this.quality.bloom } = {}) {
    if (!POST_TIERS[tier]) tier = 'regular';
    const tierChanged = tier !== this.quality.tier;
    this.quality = { tier, scale, bloom };
    if (tierChanged) this.post.setTier(tier);
    this.fx?.setQuality(tier);
    this.post.bloomOn = bloom;
    MICRO.value = tier === 'lite' ? 0 : 1; // procedural wood grain: Regular and Footlong only
    this.lights.key.shadow.radius = SHADOW_TIERS[tier].radius; // > 1.5: smooth 16-tap penumbra (lights.js)
    // wider kernels reach further across a sloped receiver: scale both biases with the radius, or the
    // flat block tops pick up faint diagonal acne stripes under the 25-tap tent
    const T = SHADOW_TIERS[tier];
    const kb = Math.max(1, T.radius / 2.2);
    setShadowSize(this.lights.key, __DEV__ && this.params?.has('shadow') ? this.lights.key.shadow.mapSize.x : T.size, { biasTexels: SHADOW_BIAS.normal * kb, depthBias: SHADOW_BIAS.depth * kb });
    this.renderer.shadowMap.needsUpdate = true; // new map size and kernel
    this._applyPixelRatio();
  }

  /** Device pixel ratio x tier scale x safety-net scale, capped by the tier's pixel budget. */
  _applyPixelRatio() {
    const r = this.renderer;
    const dpr = window.devicePixelRatio || 1;
    const T = POST_TIERS[this.quality.tier] || POST_TIERS.regular;
    const cssW = this._css.w || window.innerWidth;
    const cssH = this._css.h || window.innerHeight;
    let ratio = Math.min(window.devicePixelRatio || 1, 2) * T.scale * this.quality.scale * this.renderScale;
    ratio = Math.min(ratio, Math.sqrt(T.maxPixels / Math.max(1, cssW * cssH)));
    // touch devices (phones, tablets): at most ~2.6 MP per target. The post chain keeps a 4x MSAA
    // half-float scene target plus a few more, and mobile browsers evict tabs that hold too much
    if (TOUCH_PRIMARY) ratio = Math.min(ratio, Math.sqrt(TOUCH_MAX_PIXELS / Math.max(1, cssW * cssH)));
    ratio = Math.max(0.35, ratio);
    if (Math.abs(r.getPixelRatio() - ratio) > 1e-3) r.setPixelRatio(ratio);
    const db = r.getDrawingBufferSize(new THREE.Vector2());
    // same ratio, buffer and display scale: nothing to redo, so a layout() that only moves the board
    // slot doesn't force a shadow pass
    const key = `${r.getPixelRatio()}|${db.x}x${db.y}|${dpr}`;
    if (key === this._pixelKey) return;
    this._pixelKey = key;
    // below native resolution the browser upscales the canvas: sharpen in the composite to compensate
    const native = r.getPixelRatio() / Math.min(dpr, 2);
    this.post.look.sharpen = native < 0.97 ? Math.min(1, (1 - native) * 1.75) : 0;
    this.post.setSize(db.x, db.y);
    this.renderer.shadowMap.needsUpdate = true;
  }

  frame(dt) {
    this.renderer.info.reset();
    this.time += dt;
    this.frames++;
    this.rig.update(dt);
    if (this.coordSets) {
      // only the labels that read upright from the current side of the table
      const seat = this.rig.nearestSeat();
      for (const m of this.coordSets.w) m.visible = seat === 'w';
      for (const m of this.coordSets.b) m.visible = seat === 'b';
    }
    let moving = false;
    for (const a of this.allActors()) {
      a.update(dt, this.time, this.camera);
      if (a.busy || a.dragging) moving = true;
    }
    this.scene.updateMatrixWorld();
    this.eyes.target.copy(this.camera.position);
    this._eyeDetail();
    this.eyes.update(dt);
    this.markers.update(dt, this.reduced);
    this.hintArrow.update(dt, this.reduced, this.camera);
    this.kitchen?.update(dt);
    this.fx?.update(dt);
    this._updateBlobs();
    this._updateTints();
    this.showcase?.beforeMain();
    if (moving || this.frames % 4 === 0) this.renderer.shadowMap.needsUpdate = true;
    this.post.render(this.scene, this.camera);
    this.showcase?.afterMain(dt);
    return moving;
  }

  /**
   * Eye meshes by on-screen scale (drawing-buffer px per world unit at the board centre): the lighter
   * ones at board scale, full detail once the board is zoomed right in on a big drawing buffer. With
   * a gap between the two thresholds so a slow zoom does not flip back and forth.
   */
  _eyeDetail() {
    const c = this.camera;
    const ppu = this.renderer.domElement.height / (2 * Math.tan(c.fov * Math.PI / 360) * Math.max(0.1, c.position.distanceTo(this.rig.target)));
    if (ppu > EYE_FULL_PPU) this.eyes.setDetail('full');
    else if (ppu < EYE_LITE_PPU) this.eyes.setDetail('lite');
  }

  _updateBlobs() {
    const list = [];
    for (const a of this.allActors()) {
      if (!a.object.visible || a._scale < 0.05) continue;
      const p = a.object.position;
      const onBoard = Math.abs(p.x) < 4.05 && Math.abs(p.z) < 4.05;
      const ground = onBoard ? this.board.squareTopY[squareIndex(this.squareAt(p.x, p.z) || 'a1')] : TABLE_Y + 0.03;
      list.push({ x: p.x, z: p.z, groundY: ground, radius: PIECE_METRICS[a.type].baseRadius * a._scale, height: p.y - ground });
    }
    this.blobs.update(list);
  }

  /** "Ready, set, grill!": every piece hops in place in a diagonal wave from a1. */
  wave() {
    const hops = [];
    for (const [sq, a] of this.actors) {
      const f = sq.charCodeAt(0) - 97;
      const r = Number(sq[1]) - 1;
      hops.push(a.hopTo(a.home.clone(), { height: 0.3, duration: 0.3, delay: (f + r) * 0.04 }));
    }
    return Promise.all(hops);
  }

  get busy() {
    for (const a of this.allActors()) if (a.busy) return true;
    return this.rig.swinging;
  }

  renderInfo() {
    const i = this.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, programs: i.programs?.length ?? 0, geometries: i.memory.geometries, textures: i.memory.textures };
  }
}
