// PieceActor: one chess piece in the scene. It owns its instance (object, bones, sockets), its face
// (an EyeSystem handle) and all of its procedural animation:
//   idle    breathing squash, sway, per-type part motion (pawn marching, king scepter, stache twitch)
//   look    lazy turn to face the camera (25° dead zone, ~0.3 s lag); knights stay 50° off-axis
//   lift    hover / selection lift (smoothed)
//   hop     anticipation crouch, arc with stretch, landing squash; hopTo() returns a promise
//   tween   tumble (into the Doggy Bag), poof (vanish) and pop (appear), each a promise
//   drag    the world positions the actor directly while it's dragged
//   moods   shake (in check), slump (draw), topple (checkmated king)
import * as THREE from 'three';
import { runIdle } from './idles.js';

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const TAU = Math.PI * 2;

function wrapAngle(a) {
  return ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
}
const smooth = (u) => u * u * (3 - 2 * u);
const backOut = (u, s = 1.8) => 1 + (s + 1) * Math.pow(u - 1, 3) + s * Math.pow(u - 1, 2);

export class PieceActor {
  /** opts.as: play this chess type while wearing another model (Corn Dog Mode); baseScale sizes it. */
  constructor(asset, eyes, { rng = Math.random, speed = 1, as = null, baseScale = 1 } = {}) {
    const inst = asset.instantiate();
    this.asset = asset;
    this.type = as || asset.type; // the chess type (game logic, metrics)
    this.model = asset.type; // the rig it wears (idles dispatch on this)
    this.baseScale = baseScale;
    this.team = asset.team;
    this.color = asset.team === 'mustard' ? 'w' : 'b';
    this.object = inst.object;
    this.object.rotation.order = 'YXZ';
    this.bones = inst.bones;
    this.sockets = inst.sockets;
    this.meshes = inst.meshes;
    this.rng = rng;
    this.speed = speed;
    this.reduced = false;
    this.face = eyes.addFace(inst.sockets, asset.eyes, { rng });
    this.eyes = eyes;
    this.phase = rng() * 100;
    this.yaw = 0;
    this.yawGoal = 0;
    // armies face off: Mustard (rank 1, +Z side) looks toward -Z, Ketchup toward +Z; every type,
    // knights included, faces straight ahead (yawOffset can angle a type toward the centre line)
    this.baseYaw = this.color === 'w' ? Math.PI : 0;
    this.yawOffset = 0;
    this.hop = null;
    this.tween = null;
    this.home = new THREE.Vector3();
    this.idle = { march: 0, marchUntil: 0, nextMarch: 4 + rng() * 8, twitch: 0, nextTwitch: 3 + rng() * 6 };
    this.lean = 0;
    this.lift = 0;
    this._lift = 0;
    this.scaleGoal = 1;
    this._scale = 1;
    this.dragging = false;
    this.shake = 0;
    this.tremble = 0;
    this.slump = 0;
    this._slump = 0;
    this.topple = 0;
    this._topple = 0;
    this.doze = 0; // 1 = nodding off after a long idle (world.doze); eased into _doze
    this._doze = 0;
    this.air = 0;
    this.slot = null; // 'board' | 'bag'
    this._cue = null; // one-frame reaction cue for idles.js ('capture', 'castle', 'promote', 'poke', 'cheer', 'spin')
  }

  /** Ask the per-type animation for a one-shot reaction (see src/pieces/idles.js). */
  cue(name) {
    this._cue = name;
  }

  setPosition(v) {
    this.home.copy(v);
    if (!this.hop && !this.tween && !this.dragging) this.object.position.copy(v);
  }

  /** Snap to a place with a scale (no animation). */
  place(v, scale = 1) {
    this.hop = null;
    this.tween = null;
    this.home.copy(v);
    this.object.position.copy(v);
    this.scaleGoal = this._scale = scale;
    this.object.scale.setScalar(scale * this.baseScale);
  }

  setVisible(on) {
    this.object.visible = on;
    this.face.visible = on;
  }

  dispose(scene) {
    scene.remove(this.object);
    this.eyes.removeFace(this.face);
    // each instance owns its skeletons (geometry and materials are shared with the asset): free their bone
    // textures, or every promotion, poof and Corn Dog swap leaves GPU textures behind
    const skeletons = new Set();
    this.object.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) skeletons.add(o.skeleton); });
    for (const sk of skeletons) sk.dispose();
    if (this.hop) this.hop.resolve();
    if (this.tween) this.tween.resolve();
    this.hop = this.tween = null;
  }

  get busy() {
    return !!(this.hop || this.tween);
  }

  /** The resting yaw: facing the other army (knights angled inward); in the Doggy Bag, facing the board. */
  homeYaw() {
    const p = this.home;
    if (this.slot === 'bag') return Math.atan2(-p.x, 0.0001);
    if (!this.yawOffset) return this.baseYaw;
    const side = p.x < 0 ? 1 : -1; // turn toward the centre line
    return this.color === 'w' ? this.baseYaw - side * this.yawOffset : side * this.yawOffset;
  }

  /** Turn to the resting yaw; immediate=true snaps. */
  faceHome(immediate = false) {
    const y = this.homeYaw();
    this.yawGoal = this.yaw + wrapAngle(y - this.yaw);
    if (immediate) this.yaw = this.yawGoal;
  }

  /** Face a world point (yaw only) with a dead zone. immediate=true snaps. */
  lookToward(point, immediate = false) {
    const p = this.object.position;
    const desired = Math.atan2(point.x - p.x, point.z - p.z) + this.yawOffset;
    if (immediate) {
      this.yaw = this.yawGoal = desired;
      return;
    }
    if (Math.abs(wrapAngle(desired - this.yawGoal)) > THREE.MathUtils.degToRad(25)) this.yawGoal = desired;
  }

  /** Hop to a world position. opts: {height, duration, spin, scale, onLand} -> Promise */
  hopTo(to, { height = null, duration = null, spin = 0, scale = null, onLand = null, delay = 0 } = {}) {
    this._finishMotion();
    const from = this.object.position.clone();
    const dist = Math.hypot(to.x - from.x, to.z - from.z);
    const sp = this.speed;
    const reduced = this.reduced;
    const h = reduced ? 0 : (height ?? 0.35 + dist * 0.12);
    const flight = (duration ?? 0.32 + dist * 0.07) / sp;
    this.home.copy(to);
    // turn toward where we're headed (unless that means turning around); faceHome() after landing
    if (dist > 0.5 && !spin) {
      const travel = Math.atan2(to.x - from.x, to.z - from.z);
      if (Math.abs(wrapAngle(travel - this.homeYaw())) < THREE.MathUtils.degToRad(100)) this.yawGoal = this.yaw + wrapAngle(travel - this.yaw);
    }
    return new Promise((resolve) => {
      this.hop = {
        from, to: to.clone(), h, flight, t: -delay / sp, crouch: reduced ? 0 : 0.11 / sp, land: reduced ? 0.05 : 0.2 / sp,
        spin: reduced ? 0 : spin, scale0: this._scale, scale1: scale ?? this.scaleGoal, onLand, resolve,
      };
      this.scaleGoal = scale ?? this.scaleGoal;
    });
  }

  /** Tumble along an arc to a spot (e.g. into the Doggy Bag), spinning, ending at `scale`. */
  tumbleTo(to, { scale = 0.6, duration = 0.75, height = 1.4, delay = 0 } = {}) {
    this._finishMotion();
    const sp = this.speed;
    this.home.copy(to);
    return new Promise((resolve) => {
      this.tween = {
        kind: 'tumble', t: -delay / sp, dur: (this.reduced ? 0.3 : duration) / sp, from: this.object.position.clone(), to: to.clone(),
        h: this.reduced ? 0 : height, s0: this._scale, s1: scale, spinAxis: this.rng() < 0.5 ? 1 : -1, resolve,
      };
      this.scaleGoal = scale;
    });
  }

  /** Shrink away to nothing (promotion swap, despawn). */
  poof({ duration = 0.28, delay = 0 } = {}) {
    this._finishMotion();
    const sp = this.speed;
    return new Promise((resolve) => {
      this.tween = { kind: 'poof', t: -delay / sp, dur: duration / sp, s0: this._scale, resolve };
    });
  }

  /** Grow in from nothing with an overshoot. */
  popIn({ duration = 0.42, delay = 0, scale = 1 } = {}) {
    this._finishMotion();
    const sp = this.speed;
    this._scale = 0.001;
    this.object.scale.setScalar(0.001);
    this.scaleGoal = scale;
    return new Promise((resolve) => {
      this.tween = { kind: 'pop', t: -delay / sp, dur: duration / sp, s1: scale, resolve };
    });
  }

  _finishMotion() {
    if (this.hop) {
      const H = this.hop;
      this.hop = null;
      this.object.position.copy(H.to);
      this._scale = H.scale1;
      if (H.onLand && !H.landed) H.onLand();
      H.resolve();
    }
    if (this.tween) {
      const T = this.tween;
      this.tween = null;
      if (T.to) this.object.position.copy(T.to);
      if (T.kind === 'tumble') this._scale = T.s1;
      if (T.kind === 'poof') this._scale = 0.001;
      if (T.kind === 'pop') this._scale = T.s1;
      this.object.rotation.x = this.object.rotation.z = 0;
      T.resolve();
    }
  }

  _bone(name) {
    return this.bones[name];
  }

  _pose(name, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, px = 0, py = 0, pz = 0) {
    const b = this.bones[name];
    if (!b) return;
    const rest = b.userData.rest;
    b.quaternion.copy(rest.q).multiply(_q.setFromEuler(_e.set(rx, ry, rz)));
    b.scale.set(rest.s.x * sx, rest.s.y * sy, rest.s.z * sz);
    b.position.set(rest.p.x + px, rest.p.y + py, rest.p.z + pz);
  }

  update(dt, t, camera) {
    const ph = this.phase;
    const obj = this.object;
    // ---- hop / tween / position
    let squash = 0; // -1 crouch .. +1 stretch
    let air = 0;
    let spinning = false;
    let landedNow = false;
    let hopStarted = false;
    if (this.hop) {
      const H = this.hop;
      H.t += dt;
      if (H.t < 0) {
        // waiting out a stagger delay
      } else if (H.t < H.crouch) {
        squash = -0.55 * Math.sin((H.t / H.crouch) * Math.PI * 0.5);
      } else if (H.t < H.crouch + H.flight) {
        if (!H.launched) {
          H.launched = true;
          hopStarted = true;
        }
        const u = (H.t - H.crouch) / H.flight;
        const e = smooth(u);
        obj.position.lerpVectors(H.from, H.to, e);
        obj.position.y = THREE.MathUtils.lerp(H.from.y, H.to.y, e) + H.h * 4 * u * (1 - u);
        this._scale = THREE.MathUtils.lerp(H.scale0, H.scale1, e);
        squash = H.h > 0 ? 0.35 * Math.sin(u * Math.PI) - 0.1 : 0;
        air = Math.sin(u * Math.PI);
        if (H.spin) {
          obj.rotation.y = this.yaw + H.spin * e;
          spinning = true;
        }
      } else if (H.t < H.crouch + H.flight + H.land) {
        if (!H.landed) {
          H.landed = true;
          obj.position.copy(H.to);
          this._scale = H.scale1;
          this.face.jiggle(1);
          landedNow = true;
          if (H.onLand) H.onLand();
        }
        const u = (H.t - H.crouch - H.flight) / H.land;
        squash = H.h > 0 ? -0.6 * Math.exp(-u * 4) * Math.cos(u * 9) : 0;
      } else {
        obj.position.copy(H.to);
        this.hop = null;
        if (!H.landed && H.onLand) H.onLand();
        H.resolve();
      }
    } else if (this.tween) {
      const T = this.tween;
      T.t += dt;
      const u = Math.min(1, Math.max(0, T.t / T.dur));
      if (T.kind === 'tumble') {
        if (T.t >= 0) {
          const e = smooth(u);
          obj.position.lerpVectors(T.from, T.to, e);
          obj.position.y = THREE.MathUtils.lerp(T.from.y, T.to.y, e) + T.h * 4 * u * (1 - u);
          this._scale = THREE.MathUtils.lerp(T.s0, T.s1, e);
          obj.rotation.z = T.spinAxis * Math.sin(u * Math.PI) * 1.1;
          obj.rotation.x = Math.sin(u * Math.PI) * 0.6;
          air = Math.sin(u * Math.PI);
        }
      } else if (T.kind === 'poof') {
        if (T.t >= 0) this._scale = T.s0 * Math.max(0.001, 1 - smooth(u)) * (1 + 0.25 * Math.sin(u * Math.PI));
        squash = 0.4 * Math.sin(u * Math.PI);
      } else if (T.kind === 'pop') {
        if (T.t >= 0) this._scale = Math.max(0.001, T.s1 * backOut(u));
      }
      if (T.t >= T.dur) {
        this.tween = null;
        if (T.kind === 'tumble') {
          obj.position.copy(T.to);
          obj.rotation.x = obj.rotation.z = 0;
          this.face.jiggle(0.8);
          landedNow = true;
        }
        T.resolve();
      }
    } else if (!this.dragging) {
      const k = 1 - Math.exp(-dt / 0.08);
      this._lift += (this.lift - this._lift) * k;
      obj.position.set(this.home.x, this.home.y + this._lift, this.home.z);
    }
    this.air = air;
    if (!this.tween || this.tween.kind !== 'poof') {
      // ease toward the resting scale when nothing else drives it
      if (!this.hop && !this.tween) this._scale += (this.scaleGoal - this._scale) * (1 - Math.exp(-dt / 0.1));
    }
    obj.scale.setScalar(this._scale * this.baseScale);

    // ---- facing
    if (camera && !this.hop && !this.dragging && !this.tween) this.faceHome();
    const k = 1 - Math.exp(-dt / 0.3);
    this.yaw += wrapAngle(this.yawGoal - this.yaw) * k;
    if (!spinning) obj.rotation.y = this.yaw;

    // ---- moods: shake (check), tremble (threatened), slump (draw), topple (mated king)
    this.shake = Math.max(0, this.shake - dt * 0.9);
    this._slump += (this.slump - this._slump) * (1 - Math.exp(-dt / 0.35));
    this._topple += (this.topple - this._topple) * (1 - Math.exp(-dt / 0.18));
    // dozing: drift off slowly (~1.5 s), snap awake fast
    this._doze += (this.doze - this._doze) * (1 - Math.exp(-dt / (this.doze > this._doze ? 0.5 : 0.07)));
    if (this._doze < 1e-3 && !this.doze) this._doze = 0;
    if (!this.tween) {
      if (this._topple > 0.001) {
        // fall backward around the pedestal rim, with a little bounce at the end
        const a = this._topple * 1.45;
        obj.rotation.x = -a;
        obj.position.y = this.home.y + Math.sin(a) * 0.22;
      } else if (!this.hop) {
        obj.rotation.x = 0;
        obj.rotation.z = 0;
      }
    }

    // ---- body: breath + sway + hop squash + moods
    // dozing swaps the quick breath for slow, deep snores and tips the body into a nod
    const dz = this._doze;
    const breath = Math.sin(t * 2.2 + ph) * 0.012 * (1 - dz) + (dz ? Math.sin(t * 2.6 + ph) * 0.03 * dz : 0);
    const sy = 1 + breath + squash * 0.22 - this._slump * 0.08;
    const sxz = 1 / Math.sqrt(Math.max(0.5, sy));
    const shakeX = this.shake > 0 ? Math.sin(t * 38) * 0.05 * this.shake : 0;
    const trem = this.tremble > 0 ? Math.sin(t * 52 + ph) * 0.025 * this.tremble : 0;
    const sway = Math.sin(t * 0.83 + ph * 1.7) * 0.022 * (1 - dz * 0.6) + this.lean + shakeX + trem;
    const nod = dz ? dz * (0.14 + Math.sin(t * 0.9 + ph) * 0.035) : 0;
    this._pose('body', Math.sin(t * 0.61 + ph) * 0.012 + this._slump * 0.32 + nod, 0, sway, sxz, sy, sxz);
    if (this.face) this.face.squint = dz > 0.002 ? Math.min(1, dz * 1.15) : 0;

    // ---- per-type parts (src/pieces/idles.js)
    const ctx = this._idleCtx || (this._idleCtx = {});
    ctx.t = t;
    ctx.dt = dt;
    ctx.ph = ph;
    ctx.air = air;
    ctx.squash = squash;
    ctx.landed = landedNow;
    ctx.launched = hopStarted;
    ctx.hopping = !!this.hop;
    ctx.tumbling = this.tween?.kind === 'tumble';
    ctx.cue = this._cue;
    this._cue = null;
    runIdle(this, ctx);
  }

  /** World position of a socket (or the piece's mid-height if missing). */
  socketWorld(name, out = _v) {
    const s = this.sockets[name];
    if (s) return s.getWorldPosition(out);
    return out.copy(this.object.position).setY(this.object.position.y + (this.asset.metrics?.height ?? 1) * 0.6);
  }
}
